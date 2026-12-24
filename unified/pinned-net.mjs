import crypto from 'node:crypto';
import dns from 'node:dns';
import fs from 'node:fs';
import http from 'node:http';
import http2 from 'node:http2';
import https from 'node:https';
import net from 'node:net';
import path from 'node:path';
import { Readable } from 'node:stream';
import tls from 'node:tls';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

export function parseIpv6Groups(raw) {
  let s = String(raw || '').replace(/^\[|\]$/g, '').toLowerCase().split('%')[0];
  if (!s) return null;
  const lastColon = s.lastIndexOf(':');
  if (lastColon >= 0 && s.slice(lastColon + 1).includes('.')) {
    const v4 = s.slice(lastColon + 1).split('.').map(Number);
    if (v4.length !== 4 || v4.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
    const hi = ((v4[0] << 8) | v4[1]).toString(16);
    const lo = ((v4[2] << 8) | v4[3]).toString(16);
    s = s.slice(0, lastColon + 1) + hi + ':' + lo;
  }
  const parts = s.split('::');
  if (parts.length > 2) return null;
  const left = parts[0] ? parts[0].split(':') : [];
  const right = parts.length === 2 && parts[1] ? parts[1].split(':') : [];
  const missing = 8 - (left.length + right.length);
  if (parts.length === 1 ? missing !== 0 : missing < 0) return null;
  const full = [...left, ...Array(Math.max(0, missing)).fill('0'), ...right];
  if (full.length !== 8) return null;
  const groups = [];
  for (const h of full) {
    if (!/^[0-9a-f]{1,4}$/.test(h)) return null;
    groups.push(parseInt(h, 16));
  }
  return groups;
}

export function isPrivV4(ip) {
  const parts = String(ip || '').split('.');
  if (parts.length !== 4 || parts.some((s) => !/^(?:0|[1-9]\d{0,2})$/.test(s))) return true;
  const p = parts.map(Number);
  return p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)
    || p[0] === 0 || p[0] === 10 || p[0] === 127
    || (p[0] === 100 && p[1] >= 64 && p[1] <= 127)
    || (p[0] === 169 && p[1] === 254)
    || (p[0] === 172 && p[1] >= 16 && p[1] <= 31)
    || (p[0] === 192 && p[1] === 0 && p[2] === 0)
    || (p[0] === 192 && p[1] === 0 && p[2] === 2)
    || (p[0] === 192 && p[1] === 168)
    || (p[0] === 198 && (p[1] === 18 || p[1] === 19))
    || (p[0] === 198 && p[1] === 51 && p[2] === 100)
    || (p[0] === 203 && p[1] === 0 && p[2] === 113)
    || p[0] >= 224;
}

export function isPrivV6(raw) {
  const g = parseIpv6Groups(raw);
  if (!g) return true;
  if (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0) return true;
  if (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0xffff) return true;
  if (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0xffff && g[5] === 0) return true;
  if (g[0] === 0x0064 && g[1] === 0xff9b && ((g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0) || g[2] === 0x0001)) return true;
  if (g[0] === 0x2002) return true;
  if (g[0] === 0x2001 && g[1] === 0x0000) return true;
  if (g[0] === 0x2001 && g[1] === 0x0002 && g[2] === 0) return true;
  if (g[0] === 0x2001 && g[1] === 0x0db8) return true;
  if (g[0] === 0x0100 && g[1] === 0 && g[2] === 0 && g[3] === 0) return true;
  if ((g[0] & 0xfe00) === 0xfc00 || (g[0] & 0xffc0) === 0xfe80 || (g[0] & 0xffc0) === 0xfec0 || (g[0] & 0xff00) === 0xff00) return true;
  return false;
}

export function isPrivIp(raw) {
  const s = String(raw || '').replace(/^\[|\]$/g, '').toLowerCase();
  const v = net.isIP(s);
  if (v === 4) return isPrivV4(s);
  if (v === 6) return isPrivV6(s);
  return true;
}

export function isBlockedHostname(rawHost) {
  const host = String(rawHost || '').replace(/^\[|\]$/g, '').replace(/\.+$/, '').toLowerCase();
  if (!host) return true;
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal') || host === 'metadata.google.internal' || host === 'metadata') return true;
  return false;
}

const PINNED_DNS_POS_TTL_MS = 60_000;
const PINNED_DNS_NEG_TTL_MS = 25_000;
const PINNED_DNS_TIMEOUT_MS = 3_500;
const DOH_TIMEOUT_MS = 2_500;
const pinnedDnsCache = new Map();
const pinnedDnsInflight = new Map();
const VALID_DOH_MODES = new Set(['off', 'cloudflare', 'quad9', 'google', 'custom']);
const DOH_PROVIDERS = {
  cloudflare: { kind: 'json', ips: ['1.1.1.1', '1.0.0.1'], sni: 'cloudflare-dns.com', pathPrefix: '/dns-query?type=A&name=' },
  google: { kind: 'json', ips: ['8.8.8.8', '8.8.4.4'], sni: 'dns.google', pathPrefix: '/resolve?type=A&name=' },
  quad9: { kind: 'h2wire', ips: ['9.9.9.9', '149.112.112.112'], sni: 'dns.quad9.net', pathPrefix: '/dns-query?dns=' },
};
let explicitDohMode = null;
let explicitDohCustomUrl = null;
let dohFileState = { checkedAt: 0, mtimeMs: -1, mode: 'off', customUrl: '' };
const PINNED_NET_DIR = path.dirname(fileURLToPath(import.meta.url));

export function normalizeDohMode(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'cf' || s === '1.1.1.1') return 'cloudflare';
  if (s === 'q9' || s === '9.9.9.9') return 'quad9';
  if (s === '8.8.8.8') return 'google';
  return VALID_DOH_MODES.has(s) ? s : 'off';
}

export function sanitizeCustomDohUrl(raw) {
  const s = String(raw || '').trim();
  if (!s || s.length > 256) return '';
  let u;
  try { u = new URL(s); } catch { return ''; }
  if (u.protocol !== 'https:') return '';
  if (u.username || u.password) return '';
  const host = String(u.hostname || '').replace(/^\[|\]$/g, '').toLowerCase();
  if (!host || isBlockedHostname(host)) return '';
  const ipV = net.isIP(host);
  if (ipV && isPrivIp(host)) return '';
  u.hash = '';
  return u.href;
}

function readDohModeFromSavedFile() {
  const now = Date.now();
  if (now - dohFileState.checkedAt < 3000) return dohFileState;
  dohFileState.checkedAt = now;
  try {
    const dataDir = process.env.NUVIO_DATA_DIR || path.resolve(PINNED_NET_DIR, '..', 'mega-bridge');
    const cfgPath = path.join(dataDir, 'saved-config.json');
    if (!fs.existsSync(cfgPath)) { dohFileState.mode = 'off'; dohFileState.customUrl = ''; return dohFileState; }
    const st = fs.statSync(cfgPath);
    if (st.mtimeMs === dohFileState.mtimeMs) return dohFileState;
    const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    dohFileState.mtimeMs = st.mtimeMs;
    dohFileState.mode = normalizeDohMode(parsed && parsed.dohMode);
    dohFileState.customUrl = sanitizeCustomDohUrl(parsed && parsed.dohCustomUrl);
  } catch {}
  return dohFileState;
}

export function getDohMode() {
  const envRaw = String(process.env.LANETTIRR_DOH || '').trim();
  if (envRaw) return normalizeDohMode(envRaw);
  if (explicitDohMode !== null) return explicitDohMode;
  return readDohModeFromSavedFile().mode;
}

export function getDohCustomUrl() {
  const envUrl = String(process.env.LANETTIRR_DOH_URL || '').trim();
  if (envUrl) return sanitizeCustomDohUrl(envUrl);
  if (explicitDohCustomUrl !== null) return explicitDohCustomUrl;
  return readDohModeFromSavedFile().customUrl;
}

export function isDohEnvLocked() {
  return Boolean(String(process.env.LANETTIRR_DOH || '').trim());
}

export function clearPinnedDnsCache() {
  pinnedDnsCache.clear();
}

export function setDohMode(mode, customUrl) {
  const norm = mode === null ? null : normalizeDohMode(mode);
  const cleanUrl = customUrl === undefined ? explicitDohCustomUrl : (customUrl === null ? null : sanitizeCustomDohUrl(customUrl));
  if (explicitDohMode !== norm || explicitDohCustomUrl !== cleanUrl) {
    explicitDohMode = norm;
    explicitDohCustomUrl = cleanUrl;
    pinnedDnsCache.clear();
  }
  return getDohMode();
}

export function encodeDnsQueryA(domain) {
  const labels = String(domain || '').replace(/\.+$/, '').split('.').filter(Boolean);
  const parts = [Buffer.from([0x12, 0x34, 0x01, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00])];
  for (const lb of labels) {
    const b = Buffer.from(lb, 'ascii');
    if (!b.length || b.length > 63) return null;
    parts.push(Buffer.from([b.length]), b);
  }
  parts.push(Buffer.from([0x00, 0x00, 0x01, 0x00, 0x01]));
  return Buffer.concat(parts);
}

export function decodeDnsResponseA(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return [];
  const rcode = buf[3] & 0x0f;
  if (rcode !== 0) return [];
  const qdcount = buf.readUInt16BE(4);
  const ancount = buf.readUInt16BE(6);
  let off = 12;
  const skipName = () => {
    let steps = 0;
    while (off < buf.length && steps++ < 64) {
      const len = buf[off];
      if (len === 0) { off += 1; return true; }
      if ((len & 0xc0) === 0xc0) { off += 2; return true; }
      off += 1 + len;
    }
    return false;
  };
  for (let i = 0; i < qdcount; i++) {
    if (!skipName()) return [];
    off += 4;
    if (off > buf.length) return [];
  }
  const ips = [];
  for (let i = 0; i < ancount && off + 10 <= buf.length; i++) {
    if (!skipName() || off + 10 > buf.length) break;
    const type = buf.readUInt16BE(off);
    const rdlen = buf.readUInt16BE(off + 8);
    off += 10;
    if (off + rdlen > buf.length) break;
    if (type === 1 && rdlen === 4) {
      ips.push([buf[off], buf[off + 1], buf[off + 2], buf[off + 3]].join('.'));
    }
    off += rdlen;
  }
  return ips;
}

function queryDohJsonDirect(ip, sni, reqPath, timeoutMs = DOH_TIMEOUT_MS) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    const req = https.request({
      host: ip,
      port: 443,
      path: reqPath,
      method: 'GET',
      servername: sni,
      timeout: timeoutMs,
      headers: { Host: sni, Accept: 'application/dns-json', 'User-Agent': 'Lanettirr-DoH/1.0' },
    }, (res) => {
      if (res.statusCode !== 200) { res.resume(); return finish(null); }
      let raw = '';
      res.on('data', (c) => { if (raw.length < 32768) raw += c.toString('utf8'); });
      res.on('error', () => finish(null));
      res.on('end', () => {
        try {
          const j = JSON.parse(raw);
          if (!j || j.Status !== 0 || !Array.isArray(j.Answer)) return finish([]);
          const ips = j.Answer
            .filter((a) => a && Number(a.type) === 1 && typeof a.data === 'string' && net.isIP(a.data) === 4)
            .map((a) => a.data);
          finish(ips);
        } catch { finish(null); }
      });
    });
    req.on('error', () => finish(null));
    req.on('timeout', () => { try { req.destroy(); } catch {} finish(null); });
    req.end();
  });
}

function queryDohH2WireDirect(ip, sni, domain, timeoutMs = DOH_TIMEOUT_MS) {
  return new Promise((resolve) => {
    const q = encodeDnsQueryA(domain);
    if (!q) return resolve(null);
    let done = false;
    let client = null;
    const finish = (v) => {
      if (done) return;
      done = true;
      try { if (client) client.close(); } catch {}
      resolve(v);
    };
    const timer = setTimeout(() => {
      try { if (client) client.destroy(); } catch {}
      finish(null);
    }, timeoutMs);
    if (timer.unref) timer.unref();
    try {
      client = http2.connect('https://' + ip + ':443', { servername: sni });
      client.on('error', () => { clearTimeout(timer); finish(null); });
      const req = client.request({
        ':method': 'GET',
        ':path': '/dns-query?dns=' + q.toString('base64url'),
        ':authority': sni,
        accept: 'application/dns-message',
        'user-agent': 'Lanettirr-DoH/1.0',
      });
      let status = 0;
      const chunks = [];
      let totalLen = 0;
      req.on('response', (hdrs) => { status = Number(hdrs[':status'] || 0); });
      req.on('data', (c) => {
        if (totalLen < 16384) { chunks.push(c); totalLen += c.length; }
      });
      req.on('end', () => {
        clearTimeout(timer);
        if (status !== 200) return finish(null);
        finish(decodeDnsResponseA(Buffer.concat(chunks)));
      });
      req.on('error', () => { clearTimeout(timer); finish(null); });
      req.on('aborted', () => { clearTimeout(timer); finish(null); });
      req.on('close', () => { if (!done) { clearTimeout(timer); finish(null); } });
      req.end();
    } catch {
      clearTimeout(timer);
      finish(null);
    }
  });
}

function queryDohCustomDirect(rawUrl, domain, timeoutMs = DOH_TIMEOUT_MS) {
  const clean = sanitizeCustomDohUrl(rawUrl);
  if (!clean) return Promise.resolve(null);
  const q = encodeDnsQueryA(domain);
  if (!q) return Promise.resolve(null);
  return (async () => {
    let u;
    try { u = new URL(clean); } catch { return null; }
    const host = String(u.hostname || '').replace(/^\[|\]$/g, '').toLowerCase();
    const port = Number(u.port) || 443;
    let targetIp = '';
    const ipV = net.isIP(host);
    if (ipV) {
      if (isPrivIp(host)) return null;
      targetIp = host;
    } else {
      let addrs = null;
      let tm = null;
      try {
        addrs = await Promise.race([
          dns.promises.lookup(host, { all: true, verbatim: true }),
          new Promise((_, rej) => { tm = setTimeout(() => rej(new Error('doh_host_timeout')), Math.min(timeoutMs, 2000)); if (tm.unref) tm.unref(); }),
        ]);
      } catch { return null; } finally { if (tm) clearTimeout(tm); }
      if (!Array.isArray(addrs) || !addrs.length || !addrs.every((a) => a && a.address && !isPrivIp(a.address))) return null;
      const pick = addrs.find((a) => a.family === 4) || addrs[0];
      targetIp = pick.address;
    }
    const reqPath = (u.pathname || '/dns-query') + (u.search || '');
    const doWire = (method) => new Promise((resolve) => {
      let done = false;
      const finish = (v) => { if (!done) { done = true; resolve(v); } };
      const pathWithQ = method === 'GET'
        ? (reqPath + (reqPath.includes('?') ? '&' : '?') + 'dns=' + q.toString('base64url'))
        : reqPath;
      const headers = {
        host: u.host,
        accept: 'application/dns-message',
        'user-agent': 'Lanettirr-DoH/1.0',
        ...(method === 'POST' ? { 'content-type': 'application/dns-message', 'content-length': String(q.length) } : {}),
      };
      const req = https.request({
        host: targetIp,
        port,
        path: pathWithQ,
        method,
        servername: ipV ? undefined : host,
        headers,
        timeout: timeoutMs,
      }, (res) => {
        if (res.statusCode === 405 && method === 'POST') {
          res.resume();
          return finish({ retryGet: true });
        }
        if (res.statusCode !== 200) {
          res.resume();
          return finish(null);
        }
        const chunks = [];
        let totalLen = 0;
        res.on('data', (c) => { if (totalLen < 16384) { chunks.push(c); totalLen += c.length; } });
        res.on('end', () => finish(decodeDnsResponseA(Buffer.concat(chunks))));
        res.on('error', () => finish(null));
      });
      req.on('timeout', () => { try { req.destroy(); } catch {} finish(null); });
      req.on('error', () => finish(null));
      if (method === 'POST') req.write(q);
      req.end();
    });
    const r1 = await doWire('POST');
    if (r1 && r1.retryGet) return await doWire('GET');
    return Array.isArray(r1) ? r1 : null;
  })();
}

export async function resolveHostViaDoh(host, mode, timeoutMs = DOH_TIMEOUT_MS, customUrlOverride) {
  const norm = normalizeDohMode(mode);
  if (norm === 'custom') {
    const url = customUrlOverride !== undefined ? sanitizeCustomDohUrl(customUrlOverride) : getDohCustomUrl();
    if (!url) return null;
    const ips = await queryDohCustomDirect(url, host, timeoutMs);
    if (Array.isArray(ips) && ips.length > 0) return ips.map((addr) => ({ address: addr, family: 4 }));
    if (Array.isArray(ips) && ips.length === 0) return [];
    return null;
  }
  const prov = DOH_PROVIDERS[norm];
  if (!prov) return null;
  for (const ip of prov.ips) {
    const ips = prov.kind === 'h2wire'
      ? await queryDohH2WireDirect(ip, prov.sni, host, timeoutMs)
      : await queryDohJsonDirect(ip, prov.sni, prov.pathPrefix + encodeURIComponent(host), timeoutMs);
    if (Array.isArray(ips) && ips.length > 0) {
      return ips.map((addr) => ({ address: addr, family: 4 }));
    }
    if (Array.isArray(ips) && ips.length === 0) {
      return [];
    }
  }
  return null;
}

export async function testDohResolver(mode, testHost = 'api.themoviedb.org', customUrlOverride) {
  const norm = normalizeDohMode(mode);
  const started = Date.now();
  if (norm === 'off') {
    try {
      const addrs = await dns.promises.lookup(testHost, { all: true, verbatim: true });
      const pub = (addrs || []).filter((a) => a && a.address && !isPrivIp(a.address));
      return { ok: pub.length > 0, mode: 'off', ms: Math.max(1, Date.now() - started), ip: pub[0] ? pub[0].address : '' };
    } catch (e) {
      return { ok: false, mode: 'off', ms: Math.max(1, Date.now() - started), error: e && e.message ? e.message : 'dns_failed' };
    }
  }
  const addrs = await resolveHostViaDoh(testHost, norm, DOH_TIMEOUT_MS, customUrlOverride);
  const pub = Array.isArray(addrs) ? addrs.filter((a) => a && a.address && !isPrivIp(a.address)) : [];
  return {
    ok: pub.length > 0,
    mode: norm,
    ms: Math.max(1, Date.now() - started),
    ip: pub[0] ? pub[0].address : '',
    ...(pub.length ? {} : { error: 'DoH yanıt vermedi' }),
  };
}

function dnsCacheKey(host) {
  const dohMode = getDohMode();
  return dohMode + '|' + (dohMode === 'custom' ? getDohCustomUrl() : '') + '|' + host;
}
function isUnresolvedHost(rawHost) {
  const host = String(rawHost || '').replace(/^\[|\]$/g, '').replace(/\.+$/, '').toLowerCase();
  return Boolean(pinnedDnsCache.get(dnsCacheKey(host))?.unresolved);
}

export async function resolvePublicHost(rawHost) {
  const host = String(rawHost || '').replace(/^\[|\]$/g, '').replace(/\.+$/, '').toLowerCase();
  if (isBlockedHostname(host)) return null;
  const v = net.isIP(host);
  if (v === 4 || v === 6) {
    if (isPrivIp(host)) return null;
    return { address: host, family: v };
  }
  const now = Date.now();
  const dohMode = getDohMode();
  const cacheKey = dnsCacheKey(host);
  const cached = pinnedDnsCache.get(cacheKey);
  if (cached && now < cached.exp) return cached.val;
  const inflight = pinnedDnsInflight.get(cacheKey);
  if (inflight) return inflight;
  const job = (async () => {
    let timer = null;
    try {
      let addrs = null;
      if (dohMode !== 'off') {
        const dohAddrs = await resolveHostViaDoh(host, dohMode, DOH_TIMEOUT_MS);
        if (Array.isArray(dohAddrs) && dohAddrs.length > 0) {
          addrs = dohAddrs;
        }
      }
      if (!Array.isArray(addrs) || addrs.length === 0) {
        const lookupP = dns.promises.lookup(host, { all: true, verbatim: true });
        lookupP.catch(() => {});
        addrs = await Promise.race([
          lookupP,
          new Promise((_, rej) => {
            timer = setTimeout(() => rej(new Error('dns_timeout')), PINNED_DNS_TIMEOUT_MS);
            timer.unref?.();
          }),
        ]);
      }
      if (!Array.isArray(addrs) || addrs.length === 0) {
        pinnedDnsCache.set(cacheKey, { val: null, exp: Date.now() + PINNED_DNS_NEG_TTL_MS });
        return null;
      }
      if (!addrs.every((a) => a && a.address && !isPrivIp(a.address))) {
        pinnedDnsCache.set(cacheKey, { val: null, exp: Date.now() + PINNED_DNS_NEG_TTL_MS });
        return null;
      }
      const pick = addrs.find((a) => a.family === 4) || addrs[0];
      const val = { address: pick.address, family: pick.family || net.isIP(pick.address) || 4 };
      pinnedDnsCache.set(cacheKey, { val, exp: Date.now() + PINNED_DNS_POS_TTL_MS });
      while (pinnedDnsCache.size > 512) pinnedDnsCache.delete(pinnedDnsCache.keys().next().value);
      return val;
    } catch {
      pinnedDnsCache.set(cacheKey, { val: null, unresolved: true, exp: Date.now() + PINNED_DNS_NEG_TTL_MS });
      while (pinnedDnsCache.size > 512) pinnedDnsCache.delete(pinnedDnsCache.keys().next().value);
      return null;
    } finally {
      if (timer) clearTimeout(timer);
      pinnedDnsInflight.delete(cacheKey);
    }
  })();
  pinnedDnsInflight.set(cacheKey, job);
  return job;
}

export function makePinnedLookup(pinned) {
  return (_hostname, opts, cb) => {
    if (typeof opts === 'function') {
      cb = opts;
      opts = {};
    }
    if (opts && opts.all) {
      return cb(null, [{ address: pinned.address, family: pinned.family }]);
    }
    return cb(null, pinned.address, pinned.family);
  };
}

function stripSensitiveHeaders(headers) {
  const out = {};
  for (const [k, v] of Object.entries(headers || {})) {
    const lk = k.toLowerCase();
    if (lk === 'authorization' || lk === 'cookie' || lk === 'proxy-authorization' || lk === 'x-auth-token' || lk === 'x-egress-token' || lk === 'x-cs-host-token') continue;
    out[k] = v;
  }
  return out;
}

function makeHeadersFacade(rawHeaders) {
  const map = new Map();
  for (const [k, v] of Object.entries(rawHeaders || {})) {
    map.set(k.toLowerCase(), Array.isArray(v) ? v.join(', ') : String(v));
  }
  return {
    get(name) { const v = map.get(String(name || '').toLowerCase()); return v === undefined ? null : v; },
    has(name) { return map.has(String(name || '').toLowerCase()); },
    entries() { return map.entries(); },
    [Symbol.iterator]() { return map.entries(); },
  };
}

function isUnableToGetLocalIssuerError(err) {
  if (!err) return false;
  if (err.code === 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY') return true;
  const msg = String(err.message || '').toLowerCase();
  return msg.includes('unable to get local issuer certificate');
}

function verifyIncompleteChainCert(cleanHost, cert) {
  if (!cert || typeof cert !== 'object' || Object.keys(cert).length === 0) {
    return new Error('incomplete_chain_missing_cert');
  }
  let identityErr;
  try { identityErr = tls.checkServerIdentity(cleanHost, cert); } catch (e) { identityErr = e || new Error('hostname_check_failed'); }
  if (identityErr !== undefined) {
    return identityErr instanceof Error ? identityErr : new Error('incomplete_chain_hostname_mismatch');
  }
  const validFrom = Date.parse(cert.valid_from);
  const validTo = Date.parse(cert.valid_to);
  const now = Date.now();
  if (!Number.isFinite(validFrom) || !Number.isFinite(validTo) || now < validFrom || now > validTo) {
    return new Error('incomplete_chain_invalid_validity_window');
  }
  if (!cert.issuer || !cert.subject || JSON.stringify(cert.issuer) === JSON.stringify(cert.subject)) {
    return new Error('incomplete_chain_self_signed');
  }
  if (cert.issuerCertificate && (!cert.fingerprint256 || cert.fingerprint256 === cert.issuerCertificate.fingerprint256)) {
    return new Error('incomplete_chain_self_signed_issuer');
  }
  return null;
}

function performSinglePinnedRequest(u, pinned, opts, allowIncompleteRetry = false) {
  return new Promise((resolve, reject) => {
    const isHttps = u.protocol === 'https:';
    const cleanHost = u.hostname.replace(/^\[|\]$/g, '');
    const reqOpts = {
      protocol: u.protocol,
      hostname: cleanHost,
      port: u.port || (isHttps ? 443 : 80),
      path: u.pathname + u.search,
      method: opts.method || 'GET',
      headers: { ...(opts.headers || {}) },
      lookup: makePinnedLookup(pinned),
      agent: false,
    };
    if (isHttps && !net.isIP(cleanHost)) reqOpts.servername = cleanHost;
    if (allowIncompleteRetry) reqOpts.rejectUnauthorized = false;
    if (opts.signal) reqOpts.signal = opts.signal;
    let settled = false;
    let certVerified = !allowIncompleteRetry;
    const fail = (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    };
    const req = (isHttps ? https : http).request(reqOpts, (res) => {
      if (allowIncompleteRetry && !certVerified) {
        const sock = res.socket;
        const cert = sock && typeof sock.getPeerCertificate === 'function' ? sock.getPeerCertificate(true) : null;
        const certErr = verifyIncompleteChainCert(cleanHost, cert);
        if (certErr) {
          try { res.destroy(certErr); } catch {}
          try { req.destroy(certErr); } catch {}
          return fail(certErr);
        }
        certVerified = true;
      }
      if (settled) { try { res.destroy(); } catch {} return; }
      const headers = makeHeadersFacade(res.headers);
      let webBody = null;
      const cancel = async () => {
        try { res.destroy(); } catch {}
      };
      const defaultMaxBytes = opts.maxBytes !== undefined ? Number(opts.maxBytes) : 16 * 1024 * 1024;
      const readAll = async (maxBytes = defaultMaxBytes) => {
        const chunks = [];
        let total = 0;
        for await (const chunk of res) {
          total += chunk.length;
          if (maxBytes > 0 && total > maxBytes) {
            res.destroy();
            throw Object.assign(new Error('response too large'), { status: 413 });
          }
          chunks.push(chunk);
        }
        const raw = Buffer.concat(chunks);
        if (opts.rawEncoding || raw.length === 0) return raw;
        const ce = String(res.headers['content-encoding'] || '').split(',')[0].trim().toLowerCase();
        if (!ce || ce === 'identity') return raw;
        const zOpts = maxBytes > 0 ? { maxOutputLength: maxBytes } : undefined;
        try {
          if (ce === 'gzip' || ce === 'x-gzip') return zlib.gunzipSync(raw, zOpts);
          if (ce === 'deflate') return zlib.inflateSync(raw, zOpts);
          if (ce === 'br') return zlib.brotliDecompressSync(raw, zOpts);
        } catch (err) {
          if (err && err.code === 'ERR_BUFFER_TOO_LARGE') {
            throw Object.assign(new Error('response too large'), { status: 413 });
          }
          return raw;
        }
        return raw;
      };
      settled = true;
      resolve({
        ok: res.statusCode >= 200 && res.statusCode < 300,
        status: res.statusCode || 0,
        statusText: res.statusMessage || '',
        url: u.href,
        headers,
        rawHeaders: res.headers,
        nodeStream: res,
        get body() {
          if (!webBody) webBody = Object.assign(Readable.toWeb(res), { cancel });
          return webBody;
        },
        async arrayBuffer() { const b = await readAll(); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); },
        async text() { return (await readAll()).toString('utf8'); },
        async json() { return JSON.parse((await readAll()).toString('utf8')); },
        cancel,
      });
    });
    if (allowIncompleteRetry) {
      req.on('socket', (socket) => {
        socket.once('secureConnect', () => {
          const cert = typeof socket.getPeerCertificate === 'function' ? socket.getPeerCertificate(true) : null;
          const certErr = verifyIncompleteChainCert(cleanHost, cert);
          if (certErr) {
            try { socket.destroy(certErr); } catch {}
            try { req.destroy(certErr); } catch {}
            fail(certErr);
            return;
          }
          certVerified = true;
        });
      });
    }
    const timeoutMs = Number(opts.timeoutMs || 0);
    if (timeoutMs > 0) {
      req.setTimeout(timeoutMs, () => req.destroy(Object.assign(new Error('request timeout'), { code: 'ETIMEDOUT' })));
    }
    req.once('error', fail);
    if (opts.body !== undefined && opts.body !== null) req.write(opts.body);
    req.end();
  });
}

async function singlePinnedRequest(u, pinned, opts) {
  try {
    return await performSinglePinnedRequest(u, pinned, opts, false);
  } catch (err) {
    const methodUpper = String(opts.method || 'GET').toUpperCase();
    const canRetry = opts.allowIncompleteChain === true
      && (methodUpper === 'GET' || methodUpper === 'HEAD')
      && u.protocol === 'https:'
      && opts._isPublic === true
      && !isPrivIp(pinned.address)
      && !opts.signal?.aborted
      && isUnableToGetLocalIssuerError(err);
    if (!canRetry) throw err;
    const retryHeaders = stripSensitiveHeaders(opts.headers);
    return await performSinglePinnedRequest(u, pinned, { ...opts, headers: retryHeaders }, true);
  }
}

export async function pinnedFetch(rawUrl, opts = {}) {
  const maxRedirects = opts.maxRedirects ?? 5;
  const allowLocal = typeof opts.isAllowedLocal === 'function' ? opts.isAllowedLocal : null;
  let cur = String(rawUrl || '').trim();
  let curHeaders = { ...(opts.headers || {}) };
  let curMethod = opts.method || 'GET';
  let curBody = opts.body;
  let prevOrigin = null;
  let startedLocal = false;
  let localChainAllowed = false;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    let u;
    try { u = new URL(cur); } catch { throw Object.assign(new Error('invalid url'), { status: 400 }); }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') {
      throw Object.assign(new Error('forbidden protocol'), { status: 403 });
    }
    if (hop === 0) {
      startedLocal = Boolean(allowLocal && allowLocal(u));
      localChainAllowed = startedLocal;
    }
    if (prevOrigin && u.origin !== prevOrigin) {
      curHeaders = stripSensitiveHeaders(curHeaders);
    }
    let pinned = null;
    const isLocalHop = Boolean(allowLocal && allowLocal(u) && (hop === 0 ? startedLocal : localChainAllowed));
    if (isLocalHop) {
      const ch = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
      pinned = ch === '::1' ? { address: '::1', family: 6 } : { address: '127.0.0.1', family: 4 };
    } else {
      localChainAllowed = false;
      pinned = await resolvePublicHost(u.hostname);
    }
    if (!pinned) {
      // Both cases fail closed; only the report differs.
      if (isUnresolvedHost(u.hostname)) throw Object.assign(new Error('dns lookup failed'), { status: 502 });
      throw Object.assign(new Error('forbidden target'), { status: 403 });
    }
    const res = await singlePinnedRequest(u, pinned, { ...opts, method: curMethod, body: curBody, headers: curHeaders, allowIncompleteChain: Boolean(opts.allowIncompleteChain), _isPublic: !startedLocal && !isLocalHop });
    if (opts.redirect === 'manual') return res;
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (loc) {
        await res.cancel();
        let nxt;
        try { nxt = new URL(loc, cur).href; } catch { throw Object.assign(new Error('forbidden redirect'), { status: 403 }); }
        if (res.status === 303 || ((res.status === 301 || res.status === 302) && String(curMethod).toUpperCase() === 'POST')) {
          curMethod = 'GET';
          curBody = undefined;
          for (const k of Object.keys(curHeaders)) {
            const lk = k.toLowerCase();
            if (lk === 'content-length' || lk === 'content-type' || lk === 'transfer-encoding') delete curHeaders[k];
          }
        }
        prevOrigin = u.origin;
        cur = nxt;
        continue;
      }
    }
    return res;
  }
  throw Object.assign(new Error('too many redirects'), { status: 502 });
}

// Ephemeral local IP-pinned proxy for FFmpeg/ffprobe external inputs so FFmpeg never resolves DNS or follows redirects directly.
const MEDIA_PROXY_SECRET = crypto.randomBytes(32);
const MAX_MEDIA_PLAYLIST_BYTES = 2 * 1024 * 1024;
const SAFE_MEDIA_HEADERS = new Set(['range', 'user-agent', 'referer', 'origin', 'accept', 'accept-language']);
let mediaProxyServer = null;
let mediaProxyPort = 0;
let mediaProxyStartP = null;

function sanitizeHeaderValue(raw, joiner = ', ') {
  if (raw === undefined || raw === null) return null;
  const s = Array.isArray(raw) ? raw.join(joiner) : String(raw);
  const trimmed = s.trim();
  if (!trimmed || trimmed.length > 8192) return null;
  if (/[\r\n\0]/.test(trimmed)) return null;
  return trimmed;
}

function sanitizeMediaHeaders(rawHeaders, { includeCookie = false } = {}) {
  if (!rawHeaders || typeof rawHeaders !== 'object') return null;
  const out = {};
  for (const [k, v] of Object.entries(rawHeaders)) {
    const lk = String(k || '').trim().toLowerCase();
    if (!lk) continue;
    if (!SAFE_MEDIA_HEADERS.has(lk) && !(includeCookie && lk === 'cookie')) continue;
    const clean = sanitizeHeaderValue(v, lk === 'cookie' ? '; ' : ', ');
    if (clean !== null) out[lk] = clean;
  }
  return Object.keys(out).length > 0 ? out : null;
}

function signMediaUrl(targetUrl, expMs, initialOrigin, headers = null) {
  const origin = typeof initialOrigin === 'string' && initialOrigin ? initialOrigin : new URL(targetUrl).origin;
  const obj = { u: targetUrl, e: expMs, o: origin };
  if (headers && Object.keys(headers).length > 0) obj.h = headers;
  const payload = Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', MEDIA_PROXY_SECRET).update(payload).digest('base64url');
  return payload + '.' + sig;
}

function verifyMediaToken(tok) {
  const i = String(tok || '').indexOf('.');
  if (i <= 0) return null;
  const payload = tok.slice(0, i);
  const sig = tok.slice(i + 1);
  const expected = crypto.createHmac('sha256', MEDIA_PROXY_SECRET).update(payload).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const obj = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!obj || typeof obj.u !== 'string' || typeof obj.e !== 'number' || Date.now() > obj.e) return null;
    let origin = typeof obj.o === 'string' && obj.o ? obj.o : null;
    if (!origin) {
      try { origin = new URL(obj.u).origin; } catch { return null; }
    }
    const headers = obj.h && typeof obj.h === 'object' && !Array.isArray(obj.h) ? obj.h : null;
    return { url: obj.u, exp: obj.e, origin, headers };
  } catch {
    return null;
  }
}

function hasExtM3uMagic(buf) {
  if (!buf || buf.length < 7) return false;
  let idx = 0;
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) idx = 3;
  while (idx < buf.length && (buf[idx] === 0x20 || buf[idx] === 0x09 || buf[idx] === 0x0a || buf[idx] === 0x0d)) idx++;
  if (buf.length - idx < 7) return false;
  return buf.subarray(idx, idx + 7).toString('latin1') === '#EXTM3U';
}

function peekStream(stream, minBytes = 64) {
  return new Promise((resolve, reject) => {
    if (stream.readableEnded) return resolve({ buf: Buffer.alloc(0), ended: true });
    if (stream.destroyed) return reject(new Error('stream closed before peek'));
    const chunks = [];
    let total = 0;
    let done = false;
    const cleanup = () => {
      stream.off('data', onData);
      stream.off('end', onEnd);
      stream.off('error', onErr);
      stream.off('close', onClose);
    };
    const onData = (chunk) => {
      chunks.push(chunk);
      total += chunk.length;
      if (total >= minBytes) {
        stream.pause();
        cleanup();
        done = true;
        resolve({ buf: Buffer.concat(chunks), ended: Boolean(stream.readableEnded) });
      }
    };
    const onEnd = () => {
      if (done) return;
      cleanup();
      done = true;
      resolve({ buf: Buffer.concat(chunks), ended: true });
    };
    const onErr = (err) => {
      if (done) return;
      cleanup();
      done = true;
      reject(err);
    };
    const onClose = () => {
      if (done) return;
      cleanup();
      done = true;
      reject(new Error('stream closed before peek'));
    };
    stream.on('data', onData);
    stream.on('end', onEnd);
    stream.on('error', onErr);
    stream.on('close', onClose);
  });
}

function readRemainingBounded(stream, initialBuf, maxBytes) {
  return new Promise((resolve, reject) => {
    if (initialBuf.length > maxBytes) {
      try { stream.destroy(); } catch {}
      return reject(Object.assign(new Error('playlist too large'), { status: 413 }));
    }
    if (stream.readableEnded) return resolve(initialBuf);
    if (stream.destroyed) return reject(new Error('stream closed prematurely'));
    const chunks = [initialBuf];
    let total = initialBuf.length;
    let done = false;
    const cleanup = () => {
      stream.off('data', onData);
      stream.off('end', onEnd);
      stream.off('error', onErr);
      stream.off('close', onClose);
    };
    const onData = (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        done = true;
        cleanup();
        try { stream.destroy(); } catch {}
        reject(Object.assign(new Error('playlist too large'), { status: 413 }));
        return;
      }
      chunks.push(chunk);
    };
    const onEnd = () => {
      if (done) return;
      done = true;
      cleanup();
      resolve(Buffer.concat(chunks));
    };
    const onErr = (err) => {
      if (done) return;
      done = true;
      cleanup();
      reject(err);
    };
    const onClose = () => {
      if (done) return;
      done = true;
      cleanup();
      reject(new Error('stream closed prematurely'));
    };
    stream.on('data', onData);
    stream.on('end', onEnd);
    stream.on('error', onErr);
    stream.on('close', onClose);
    stream.resume();
  });
}

async function rewriteHlsPlaylist(text, baseUrl, port, token) {
  const hostOkCache = new Map();
  const rewriteUri = async (rawUri) => {
    const trimmed = String(rawUri || '').trim();
    if (!trimmed) throw Object.assign(new Error('forbidden playlist uri'), { status: 403 });
    let resolved;
    try { resolved = new URL(trimmed, baseUrl); } catch { throw Object.assign(new Error('forbidden playlist uri'), { status: 403 }); }
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') {
      throw Object.assign(new Error('forbidden playlist scheme'), { status: 403 });
    }
    const hostKey = resolved.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    let ok = hostOkCache.get(hostKey);
    if (ok === undefined) {
      ok = Boolean(await resolvePublicHost(resolved.hostname));
      hostOkCache.set(hostKey, ok);
    }
    if (!ok) throw Object.assign(new Error('forbidden playlist target'), { status: 403 });
    const childTok = signMediaUrl(resolved.href, token.exp, token.origin, token.headers);
    return 'http://127.0.0.1:' + port + '/m/' + childTok;
  };
  const lines = text.split(/\r?\n/);
  const outLines = [];
  const uriAttrRe = /([,:\s]URI=)(?:"([^"]*)"|'([^']*)'|([^,\s]+))/gi;
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      outLines.push(line);
      continue;
    }
    if (!trimmed.startsWith('#')) {
      outLines.push(await rewriteUri(trimmed));
      continue;
    }
    if (/^#EXT-X-/i.test(trimmed) && uriAttrRe.test(line)) {
      uriAttrRe.lastIndex = 0;
      const matches = [...line.matchAll(uriAttrRe)];
      let rebuilt = '';
      let lastIdx = 0;
      for (const m of matches) {
        rebuilt += line.slice(lastIdx, m.index);
        const rawUri = m[2] !== undefined ? m[2] : (m[3] !== undefined ? m[3] : (m[4] || ''));
        const rewritten = await rewriteUri(rawUri);
        rebuilt += m[1] + '"' + rewritten + '"';
        lastIdx = m.index + m[0].length;
      }
      rebuilt += line.slice(lastIdx);
      outLines.push(rebuilt);
      continue;
    }
    outLines.push(line);
  }
  return outLines.join('\n');
}

async function ensureMediaProxy() {
  if (mediaProxyServer && mediaProxyPort) return mediaProxyPort;
  if (mediaProxyStartP) return mediaProxyStartP;
  mediaProxyStartP = new Promise((resolve, reject) => {
    const srv = http.createServer(async (req, res) => {
      try {
        const u = new URL(req.url, 'http://127.0.0.1');
        if (!u.pathname.startsWith('/m/')) { res.writeHead(404); return res.end(); }
        const tok = u.pathname.slice(3);
        const token = verifyMediaToken(tok);
        if (!token) { res.writeHead(403); return res.end('forbidden'); }
        let targetUrlObj;
        try { targetUrlObj = new URL(token.url); } catch { res.writeHead(403); return res.end('forbidden'); }
        if (targetUrlObj.protocol !== 'http:' && targetUrlObj.protocol !== 'https:') {
          res.writeHead(403); return res.end('forbidden');
        }
        const reqSafe = sanitizeMediaHeaders(req.headers, { includeCookie: false }) || {};
        const tokSafe = sanitizeMediaHeaders(token.headers, { includeCookie: false }) || {};
        const fwdHeaders = { ...reqSafe, ...tokSafe };
        if (reqSafe.range) fwdHeaders.range = reqSafe.range;
        if (targetUrlObj.origin === token.origin) {
          const tokCookie = sanitizeHeaderValue(token.headers && (token.headers.cookie ?? token.headers.Cookie), '; ');
          const reqCookie = sanitizeHeaderValue(req.headers.cookie, '; ');
          const cookieVal = tokCookie || reqCookie;
          if (cookieVal) fwdHeaders.cookie = cookieVal;
        }
        fwdHeaders['accept-encoding'] = 'identity';
        const ac = new AbortController();
        let up = null;
        let stream = null;
        res.on('close', () => {
          ac.abort();
          if (stream && stream !== up?.nodeStream) { try { stream.destroy(); } catch {} }
          if (up && up.nodeStream) { try { up.nodeStream.destroy(); } catch {} }
        });
        up = await pinnedFetch(token.url, {
          method: req.method === 'HEAD' ? 'HEAD' : 'GET',
          headers: fwdHeaders,
          signal: ac.signal,
          timeoutMs: 30000,
          maxRedirects: 5,
          allowIncompleteChain: true,
        });
        const rawCe = String(up.headers.get('content-encoding') || '').split(',')[0].trim().toLowerCase();
        const outH = {
          'x-content-type-options': 'nosniff',
          'content-type': up.headers.get('content-type') || 'application/octet-stream',
        };
        for (const k of ['content-length', 'content-range', 'accept-ranges']) {
          const v = up.headers.get(k);
          if (v) outH[k] = v;
        }
        if (rawCe && rawCe !== 'identity') delete outH['content-length'];
        if (req.method === 'HEAD') {
          res.writeHead(up.status, outH);
          await up.cancel();
          return res.end();
        }
        const wrapDecompress = (resp, ce) => {
          if (ce === 'gzip' || ce === 'x-gzip' || ce === 'deflate' || ce === 'br') {
            const dec = ce === 'br'
              ? zlib.createBrotliDecompress()
              : ce === 'deflate'
                ? zlib.createInflate()
                : zlib.createGunzip();
            resp.nodeStream.on('error', (err) => {
              if (!dec.destroyed && !dec.readableEnded) {
                try { dec.destroy(err); } catch {}
              }
            });
            resp.nodeStream.pipe(dec);
            return dec;
          }
          return resp.nodeStream;
        };
        stream = wrapDecompress(up, rawCe);
        if (stream !== up.nodeStream) {
          delete outH['content-encoding'];
          delete outH['content-length'];
        }
        if (up.status >= 200 && up.status < 300) {
          const { buf: firstChunk, ended } = await peekStream(stream, 1024);
          if (hasExtM3uMagic(firstChunk)) {
            let fullBuf;
            let replyStatus = up.status;
            let baseUrl = up.url || token.url;
            if (up.status === 206) {
              const refetchUrl = up.url || token.url;
              const prevUp = up;
              const prevStream = stream;
              if (prevStream && prevStream !== prevUp.nodeStream) {
                prevStream.on('error', () => {});
                try { prevStream.destroy(); } catch {}
              }
              prevUp.nodeStream?.on?.('error', () => {});
              try { await prevUp.cancel(); } catch {}
              const refetchHeaders = { ...fwdHeaders };
              delete refetchHeaders.range;
              try {
                if (new URL(refetchUrl).origin !== token.origin) delete refetchHeaders.cookie;
              } catch {
                delete refetchHeaders.cookie;
              }
              const up2 = await pinnedFetch(refetchUrl, {
                method: 'GET',
                headers: refetchHeaders,
                signal: ac.signal,
                timeoutMs: 30000,
                maxRedirects: 5,
                allowIncompleteChain: true,
              });
              up = up2;
              const rawCe2 = String(up2.headers.get('content-encoding') || '').split(',')[0].trim().toLowerCase();
              stream = wrapDecompress(up2, rawCe2);
              if (up2.status < 200 || up2.status >= 300) {
                const outH2 = {
                  'x-content-type-options': 'nosniff',
                  'content-type': up2.headers.get('content-type') || 'application/octet-stream',
                };
                for (const k of ['content-length', 'content-range', 'accept-ranges']) {
                  const v = up2.headers.get(k);
                  if (v) outH2[k] = v;
                }
                if (rawCe2 && rawCe2 !== 'identity') delete outH2['content-length'];
                res.writeHead(up2.status, outH2);
                stream.on('error', () => { try { res.destroy(); } catch {} });
                stream.pipe(res);
                return;
              }
              fullBuf = await readRemainingBounded(stream, Buffer.alloc(0), MAX_MEDIA_PLAYLIST_BYTES);
              replyStatus = up2.status;
              baseUrl = up2.url || refetchUrl;
              outH['content-type'] = up2.headers.get('content-type') || outH['content-type'];
            } else {
              fullBuf = (ended || stream.readableEnded)
                ? firstChunk
                : await readRemainingBounded(stream, firstChunk, MAX_MEDIA_PLAYLIST_BYTES);
            }
            if (fullBuf.length > MAX_MEDIA_PLAYLIST_BYTES) {
              throw Object.assign(new Error('playlist too large'), { status: 413 });
            }
            stream.on('error', () => {});
            const rewritten = await rewriteHlsPlaylist(fullBuf.toString('utf8'), baseUrl, mediaProxyPort, token);
            delete outH['content-encoding'];
            delete outH['content-range'];
            delete outH['accept-ranges'];
            outH['content-length'] = String(Buffer.byteLength(rewritten, 'utf8'));
            res.writeHead(replyStatus, outH);
            return res.end(rewritten, 'utf8');
          }
          res.writeHead(up.status, outH);
          if (firstChunk.length > 0) res.write(firstChunk);
          if (ended || stream.readableEnded) return res.end();
          stream.on('error', () => { try { res.destroy(); } catch {} });
          stream.pipe(res);
          return;
        }
        res.writeHead(up.status, outH);
        stream.on('error', () => { try { res.destroy(); } catch {} });
        stream.pipe(res);
      } catch (e) {
        const code = e && (e.status === 403 || e.status === 413) ? e.status : 502;
        if (!res.headersSent) { res.writeHead(code); res.end('proxy error'); }
        else { try { res.destroy(); } catch {} }
      }
    });
    srv.unref();
    srv.once('error', (e) => { mediaProxyStartP = null; reject(e); });
    srv.listen(0, '127.0.0.1', () => {
      mediaProxyServer = srv;
      mediaProxyPort = srv.address().port;
      resolve(mediaProxyPort);
    });
  });
  return mediaProxyStartP;
}

export async function toPinnedFfmpegUrl(rawUrl, isAllowedLocal, extraHeaders = null) {
  let u;
  try { u = new URL(String(rawUrl || '').trim()); } catch { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (typeof isAllowedLocal === 'function' && isAllowedLocal(u)) return u.href;
  const pinned = await resolvePublicHost(u.hostname);
  if (!pinned) return null;
  const port = await ensureMediaProxy();
  const signedHeaders = extraHeaders ? sanitizeMediaHeaders(extraHeaders, { includeCookie: true }) : null;
  const tok = signMediaUrl(u.href, Date.now() + 2 * 60 * 60 * 1000, u.origin, signedHeaders);
  return 'http://127.0.0.1:' + port + '/m/' + tok;
}
