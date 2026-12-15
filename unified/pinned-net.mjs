import crypto from 'node:crypto';
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { Readable } from 'node:stream';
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
  const p = String(ip || '').split('.').map(Number);
  return p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)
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
const pinnedDnsCache = new Map();
const pinnedDnsInflight = new Map();

export async function resolvePublicHost(rawHost) {
  const host = String(rawHost || '').replace(/^\[|\]$/g, '').replace(/\.+$/, '').toLowerCase();
  if (isBlockedHostname(host)) return null;
  const v = net.isIP(host);
  if (v === 4 || v === 6) {
    if (isPrivIp(host)) return null;
    return { address: host, family: v };
  }
  const now = Date.now();
  const cached = pinnedDnsCache.get(host);
  if (cached && now < cached.exp) return cached.val;
  const inflight = pinnedDnsInflight.get(host);
  if (inflight) return inflight;
  const job = (async () => {
    let timer = null;
    try {
      const lookupP = dns.promises.lookup(host, { all: true, verbatim: true });
      lookupP.catch(() => {});
      const addrs = await Promise.race([
        lookupP,
        new Promise((_, rej) => {
          timer = setTimeout(() => rej(new Error('dns_timeout')), PINNED_DNS_TIMEOUT_MS);
          timer.unref?.();
        }),
      ]);
      if (!Array.isArray(addrs) || addrs.length === 0) {
        pinnedDnsCache.set(host, { val: null, exp: Date.now() + PINNED_DNS_NEG_TTL_MS });
        return null;
      }
      if (!addrs.every((a) => a && a.address && !isPrivIp(a.address))) {
        pinnedDnsCache.set(host, { val: null, exp: Date.now() + PINNED_DNS_NEG_TTL_MS });
        return null;
      }
      const pick = addrs.find((a) => a.family === 4) || addrs[0];
      const val = { address: pick.address, family: pick.family || net.isIP(pick.address) || 4 };
      pinnedDnsCache.set(host, { val, exp: Date.now() + PINNED_DNS_POS_TTL_MS });
      while (pinnedDnsCache.size > 512) pinnedDnsCache.delete(pinnedDnsCache.keys().next().value);
      return val;
    } catch {
      pinnedDnsCache.set(host, { val: null, exp: Date.now() + PINNED_DNS_NEG_TTL_MS });
      while (pinnedDnsCache.size > 512) pinnedDnsCache.delete(pinnedDnsCache.keys().next().value);
      return null;
    } finally {
      if (timer) clearTimeout(timer);
      pinnedDnsInflight.delete(host);
    }
  })();
  pinnedDnsInflight.set(host, job);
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

function singlePinnedRequest(u, pinned, opts) {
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
    if (opts.signal) reqOpts.signal = opts.signal;
    const req = (isHttps ? https : http).request(reqOpts, (res) => {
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
    const timeoutMs = Number(opts.timeoutMs || 0);
    if (timeoutMs > 0) {
      req.setTimeout(timeoutMs, () => req.destroy(Object.assign(new Error('request timeout'), { code: 'ETIMEDOUT' })));
    }
    req.once('error', reject);
    if (opts.body !== undefined && opts.body !== null) req.write(opts.body);
    req.end();
  });
}

export async function pinnedFetch(rawUrl, opts = {}) {
  const maxRedirects = opts.maxRedirects ?? 5;
  const allowLocal = typeof opts.isAllowedLocal === 'function' ? opts.isAllowedLocal : null;
  let cur = String(rawUrl || '').trim();
  let curHeaders = { ...(opts.headers || {}) };
  let curMethod = opts.method || 'GET';
  let curBody = opts.body;
  let prevOrigin = null;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    let u;
    try { u = new URL(cur); } catch { throw Object.assign(new Error('invalid url'), { status: 400 }); }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') {
      throw Object.assign(new Error('forbidden protocol'), { status: 403 });
    }
    if (prevOrigin && u.origin !== prevOrigin) {
      curHeaders = stripSensitiveHeaders(curHeaders);
    }
    let pinned = null;
    if (allowLocal && allowLocal(u)) {
      const ch = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
      pinned = ch === '::1' ? { address: '::1', family: 6 } : { address: '127.0.0.1', family: 4 };
    } else {
      pinned = await resolvePublicHost(u.hostname);
    }
    if (!pinned) throw Object.assign(new Error('forbidden target'), { status: 403 });
    const res = await singlePinnedRequest(u, pinned, { ...opts, method: curMethod, body: curBody, headers: curHeaders });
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
let mediaProxyServer = null;
let mediaProxyPort = 0;
let mediaProxyStartP = null;

function signMediaUrl(targetUrl, expMs) {
  const payload = Buffer.from(JSON.stringify({ u: targetUrl, e: expMs }), 'utf8').toString('base64url');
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
    return obj.u;
  } catch {
    return null;
  }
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
        const target = verifyMediaToken(tok);
        if (!target) { res.writeHead(403); return res.end('forbidden'); }
        const fwdHeaders = {};
        if (req.headers.range) fwdHeaders.range = req.headers.range;
        if (req.headers['user-agent']) fwdHeaders['user-agent'] = req.headers['user-agent'];
        fwdHeaders['accept-encoding'] = 'identity';
        const ac = new AbortController();
        let up = null;
        res.on('close', () => {
          ac.abort();
          if (up && up.nodeStream) { try { up.nodeStream.destroy(); } catch {} }
        });
        up = await pinnedFetch(target, {
          method: req.method === 'HEAD' ? 'HEAD' : 'GET',
          headers: fwdHeaders,
          signal: ac.signal,
          timeoutMs: 30000,
          maxRedirects: 5,
        });
        const outH = {
          'x-content-type-options': 'nosniff',
          'content-type': up.headers.get('content-type') || 'application/octet-stream',
        };
        for (const k of ['content-length', 'content-range', 'accept-ranges']) {
          const v = up.headers.get(k);
          if (v) outH[k] = v;
        }
        if (up.headers.get('content-encoding')) delete outH['content-length'];
        res.writeHead(up.status, outH);
        if (req.method === 'HEAD') { await up.cancel(); return res.end(); }
        up.nodeStream.on('error', () => { try { res.destroy(); } catch {} });
        up.nodeStream.pipe(res);
      } catch (e) {
        const code = e && e.status === 403 ? 403 : 502;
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

export async function toPinnedFfmpegUrl(rawUrl, isAllowedLocal) {
  let u;
  try { u = new URL(String(rawUrl || '').trim()); } catch { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (typeof isAllowedLocal === 'function' && isAllowedLocal(u)) return u.href;
  const pinned = await resolvePublicHost(u.hostname);
  if (!pinned) return null;
  const port = await ensureMediaProxy();
  const tok = signMediaUrl(u.href, Date.now() + 2 * 60 * 60 * 1000);
  return 'http://127.0.0.1:' + port + '/m/' + tok;
}
