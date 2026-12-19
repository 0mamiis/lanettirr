// Egress forward proxy. Roles:
//  - EGRESS_UPSTREAMS empty  -> plain forward proxy (run locally, e.g. 127.0.0.1:7301)
//  - EGRESS_UPSTREAMS set    -> chooser: sends traffic through the first reachable upstream, falls back to direct
import http from 'node:http';
import https from 'node:https';
import crypto from 'node:crypto';
import net from 'node:net';
import dns from 'node:dns';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolvePublicHost, makePinnedLookup, pinnedFetch } from '../unified/pinned-net.mjs';

const IS_TERMUX = Boolean(process.env.IS_TERMUX === '1' || process.env.TERMUX_VERSION || (process.env.PREFIX && String(process.env.PREFIX).includes('com.termux')));
function detectLowMem() {
  const envVal = String(process.env.IS_LOW_MEM ?? '').trim().toLowerCase();
  if (envVal === '1' || envVal === 'true') return true;
  if (envVal === '0' || envVal === 'false') return false;
  if (IS_TERMUX) return true;
  let effMem = os.totalmem();
  if (process.platform === 'linux') {
    for (const p of ['/sys/fs/cgroup/memory.max', '/sys/fs/cgroup/memory/memory.limit_in_bytes']) {
      try {
        const raw = fs.readFileSync(p, 'utf8').trim();
        if (raw && raw !== 'max') {
          const cgBytes = Number(raw);
          if (Number.isFinite(cgBytes) && Number.isInteger(cgBytes) && cgBytes > 0 && cgBytes < 1125899906842624) {
            effMem = Math.min(effMem, cgBytes);
            break;
          }
        }
      } catch {}
    }
  }
  return effMem > 0 && effMem <= 4.5 * 1024 * 1024 * 1024;
}
const IS_LOW_MEM = detectLowMem();

const HOST = process.env.EGRESS_HOST || '127.0.0.1';
const PORT = Number(process.env.EGRESS_PORT || 7301);
const isLoopbackBind = (h) => { const c = String(h || '').replace(/^\[|\]$/g, '').toLowerCase(); return c === '127.0.0.1' || c === 'localhost' || c === '::1'; };
const EGRESS_AUTH_TOKEN = process.env.EGRESS_AUTH_TOKEN || (isLoopbackBind(HOST) ? '' : crypto.randomBytes(24).toString('hex'));
function isEgressAuthorized(req) {
  if (isLoopbackBind(HOST) && !EGRESS_AUTH_TOKEN) return true;
  const hdr = String(req.headers['x-egress-token'] || '').trim();
  const pauth = String(req.headers['proxy-authorization'] || '').trim();
  const bearer = pauth.toLowerCase().startsWith('bearer ') ? pauth.slice(7).trim() : '';
  const cand = hdr || bearer;
  if (!cand || !EGRESS_AUTH_TOKEN) return false;
  const a = Buffer.from(cand), b = Buffer.from(EGRESS_AUTH_TOKEN);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
export function parseUpstreams(raw = '') {
  const out = [];
  for (const item of String(raw || '').split(',')) {
    const s = item.trim();
    if (!s) continue;
    try {
      const u = new URL('http://' + s);
      const host = u.hostname.replace(/^\[|\]$/g, '');
      const port = Number(u.port);
      if (!host || !u.port || !Number.isInteger(port) || port < 1 || port > 65535) continue;
      if (u.pathname !== '/' || u.search || u.hash || u.username || u.password) continue;
      out.push({ host, port, ok: false, at: 0, probing: null });
    } catch {}
  }
  return out;
}
const ups = parseUpstreams(process.env.EGRESS_UPSTREAMS || '');
const log = (...a) => console.log(new Date().toISOString(), ...a);

const probe = (u) => new Promise((res) => {
  const s = net.connect({ host: u.host, port: u.port });
  const done = (v) => { s.destroy(); res(v); };
  s.setTimeout(1500, () => done(false));
  s.once('connect', () => done(true));
  s.once('error', () => done(false));
});
async function pick() {
  for (const u of ups) {
    if (Date.now() - u.at > 8000) {
      if (!u.probing) {
        u.probing = probe(u).then((ok) => {
          u.ok = ok;
          u.at = Date.now();
          log('upstream', u.host + ':' + u.port, u.ok ? 'UP' : 'DOWN');
          return ok;
        }).finally(() => { u.probing = null; });
      }
      await u.probing;
    }
    if (u.ok) return u;
  }
  return null;
}
const bad = (u) => { if (u) { u.ok = false; u.at = Date.now(); } };

// Local segment proxy: video parcasini dogrudan bu cihazin kendi internetinden ceker
const PX_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const DEFAULT_CACHE_MB = IS_TERMUX ? 20 : IS_LOW_MEM ? 24 : 64;
const PX_MAX_BYTES = Math.max(8, Number(process.env.EGRESS_CACHE_MB || DEFAULT_CACHE_MB) || DEFAULT_CACHE_MB) * 1024 * 1024;
const PX_MAX_ITEM_BYTES = Math.min(12 * 1024 * 1024, Math.floor(PX_MAX_BYTES / 2));
const PX_TTL_MS = Math.max(15000, Number(process.env.EGRESS_CACHE_TTL_MS || 90000));
const DEFAULT_PREFETCH = (IS_TERMUX || IS_LOW_MEM) ? 0 : 2;
const RAW_PREFETCH = (process.env.EGRESS_PREFETCH === undefined || process.env.EGRESS_PREFETCH === '') ? DEFAULT_PREFETCH : Number(process.env.EGRESS_PREFETCH);
const PX_PREFETCH = Math.max(0, Math.min(3, Number.isFinite(RAW_PREFETCH) ? RAW_PREFETCH : DEFAULT_PREFETCH));
const MAX_INFLIGHT_PX = IS_LOW_MEM ? 4 : 6;
const MAX_PROXY_REQ_BYTES = 16 * 1024 * 1024;
const PROXY_HEADER_TIMEOUT_MS = 30000;
const PROXY_STREAM_IDLE_TIMEOUT_MS = Math.max(60000, Number(process.env.EGRESS_STREAM_TIMEOUT_MS || 300000));
const HOP_BY_HOP_HEADERS = new Set([
  'connection',
  'keep-alive',
  'transfer-encoding',
  'proxy-connection',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'upgrade',
  'trailer',
]);
function stripHopByHopHeaders(rawHeaders) {
  const out = {};
  const extraHop = new Set();
  for (const [k, v] of Object.entries(rawHeaders || {})) {
    if (k.toLowerCase() !== 'connection' || !v) continue;
    const list = Array.isArray(v) ? v.join(',') : String(v);
    for (const token of list.split(',')) {
      const name = token.trim().toLowerCase();
      if (name) extraHop.add(name);
    }
  }
  for (const [k, v] of Object.entries(rawHeaders || {})) {
    const lk = k.toLowerCase();
    if (HOP_BY_HOP_HEADERS.has(lk) || extraHop.has(lk)) continue;
    out[k] = v;
  }
  return out;
}
const pxCache = new Map(); let pxBytes = 0; let inflightPx = 0;
function isPriv4(ip) {
  const p = String(ip || '').split('.').map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b, c] = p;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
  if (a === 192 && b === 168) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a === 198 && b === 51 && c === 100) return true;
  if (a === 203 && b === 0 && c === 113) return true;
  if (a >= 224) return true;
  return false;
}
function parseIpv6Groups(raw) {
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
function isPriv6(rawHost) {
  const g = parseIpv6Groups(rawHost);
  if (!g) return true;
  // ::/96 (unspecified, ::1 loopback, IPv4-compatible)
  if (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0) return true;
  // ::ffff:0:0/96 (IPv4-mapped)
  if (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0xffff) return true;
  // ::ffff:0:0:0/96 (SIIT)
  if (g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0xffff && g[5] === 0) return true;
  // 64:ff9b::/96 (NAT64 well-known) and 64:ff9b:1::/48 (NAT64 local)
  if (g[0] === 0x0064 && g[1] === 0xff9b && ((g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0) || g[2] === 0x0001)) return true;
  // 2002::/16 (6to4)
  if (g[0] === 0x2002) return true;
  // 2001::/32 (Teredo)
  if (g[0] === 0x2001 && g[1] === 0x0000) return true;
  // 2001:2::/48 (benchmarking) and 2001:db8::/32 (documentation)
  if (g[0] === 0x2001 && g[1] === 0x0002 && g[2] === 0) return true;
  if (g[0] === 0x2001 && g[1] === 0x0db8) return true;
  // 100::/64 (discard-only)
  if (g[0] === 0x0100 && g[1] === 0 && g[2] === 0 && g[3] === 0) return true;
  // fc00::/7 (ULA), fe80::/10 (link-local), ff00::/8 (multicast)
  if ((g[0] & 0xfe00) === 0xfc00 || (g[0] & 0xffc0) === 0xfe80 || (g[0] & 0xffc0) === 0xfec0 || (g[0] & 0xff00) === 0xff00) return true;
  return false;
}
function isPrivIp(ip) {
  const v = net.isIP(ip);
  if (v === 4) return isPriv4(ip);
  if (v === 6) return isPriv6(ip);
  return true;
}
function isSafeHost(rawHost) {
  const host = String(rawHost || '').replace(/^\[|\]$/g, '').replace(/\.+$/, '').toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal') || host === 'metadata.google.internal' || host === 'metadata') return false;
  const ver = net.isIP(host);
  if (ver === 4) return !isPriv4(host);
  if (ver === 6) return !isPriv6(host);
  return true;
}
function isSafeTargetUrl(raw) {
  let u; try { u = new URL(String(raw || '')); } catch { return false; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
  return isSafeHost(u.hostname);
}
async function isSafeHostAsync(rawHost) {
  if (!isSafeHost(rawHost)) return false;
  return Boolean(await resolvePublicHost(rawHost));
}
async function isSafeTargetUrlAsync(raw) {
  if (!isSafeTargetUrl(raw)) return false;
  let u; try { u = new URL(String(raw || '')); } catch { return false; }
  return isSafeHostAsync(u.hostname);
}
async function safeFetch(rawUrl, init = {}, maxRedirects = 5) {
  return pinnedFetch(rawUrl, { ...init, maxRedirects, timeoutMs: 60000 });
}
const pxEvict = () => {
  const now = Date.now();
  for (const [kk, v] of pxCache) {
    if (pxBytes <= PX_MAX_BYTES && pxCache.size <= 80 && now - v.t < PX_TTL_MS) break;
    pxCache.delete(kk); pxBytes = Math.max(0, pxBytes - (v.n || 0));
  }
};
setInterval(pxEvict, 60000).unref();
const pxKey = (q) => JSON.stringify([q.get('u'), q.get('r') || '', q.get('o') || '']);
function pxHeaders(q) {
  const h = { 'user-agent': PX_UA, accept: '*/*', 'accept-encoding': 'identity' };
  const r = String(q.get('r') || '').replace(/[\r\n\0]+/g, '').trim();
  const o = String(q.get('o') || '').replace(/[\r\n\0]+/g, '').trim();
  if (r) h.referer = r;
  if (o) h.origin = o;
  return h;
}
function pxFull(q) {
  const k = pxKey(q); const e0 = pxCache.get(k);
  if (e0 && Date.now() - e0.t < PX_TTL_MS) return e0.p;
  if (e0) { pxCache.delete(k); pxBytes = Math.max(0, pxBytes - (e0.n || 0)); }
  if (inflightPx >= MAX_INFLIGHT_PX) return Promise.resolve({ tooLarge: true });
  inflightPx++;
  const e = { t: Date.now(), n: 0 };
  e.p = (async () => {
    try {
      const u = q.get('u');
      let r;
      try {
        r = await safeFetch(u, { headers: pxHeaders(q), signal: AbortSignal.timeout(60000) });
      } catch (err) {
        if (err && err.status === 403) return { status: 403, ct: 'text/plain', buf: Buffer.alloc(0) };
        throw err;
      }
      const cl = parseInt(r.headers.get('content-length') || '0', 10);
      if (cl > PX_MAX_ITEM_BYTES || r.headers.get('content-encoding')) { try { await r.body?.cancel(); } catch {} return { tooLarge: true }; }
      if (!r.body) return { status: r.status, ct: r.headers.get('content-type'), buf: Buffer.alloc(0) };
      const rd = r.body.getReader(); const chunks = []; let total = 0;
      while (true) {
        const { done, value } = await rd.read(); if (done) break;
        if (value && value.length) {
          total += value.length;
          if (total > PX_MAX_ITEM_BYTES) { try { await rd.cancel(); } catch {} return { tooLarge: true }; }
          chunks.push(Buffer.from(value));
        }
      }
      return { status: r.status, ct: r.headers.get('content-type'), buf: chunks.length === 1 ? chunks[0] : Buffer.concat(chunks, total) };
    } finally {
      inflightPx = Math.max(0, inflightPx - 1);
    }
  })();
  pxCache.set(k, e);
  e.p.then((x) => { if (!x || x.tooLarge || x.status >= 400) { if (pxCache.get(k) === e) pxCache.delete(k); return; } if (pxCache.get(k) !== e) return; e.n = x.buf.length; pxBytes += e.n; pxEvict(); }).catch(() => { if (pxCache.get(k) === e) pxCache.delete(k); });
  return e.p;
}
async function localPx(req, res) {
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
  try {
    const q = new URL(req.url, 'http://x').searchParams;
    const u = q.get('u');
    if (!u || !/^https?:\/\//.test(u)) { res.writeHead(400, cors); return res.end(); }
    if (!(await isSafeTargetUrlAsync(u))) { res.writeHead(403, cors); return res.end(); }
    if (PX_PREFETCH > 0 && req.method === 'GET' && q.get('nx')) {
      try {
        const parsed = JSON.parse(q.get('nx'));
        if (Array.isArray(parsed)) {
          for (const qs of parsed.slice(0, PX_PREFETCH)) {
            if (typeof qs === 'string') pxFull(new URLSearchParams(qs)).catch(() => {});
          }
        }
      } catch {}
    }
    const rg = req.headers.range;
    const isSegHint = /^\/px\/s\.ts\b/i.test(req.url) || Boolean(q.get('nx')) || /\.(ts|m4s|aac|key)(\?|$)/i.test(u);
    if (req.method === 'GET' && isSegHint && (!rg || /^bytes=0-$/.test(rg))) {   // tam parca: on-indirme onbellegini kullan
      const x = await pxFull(q);
      if (x && !x.tooLarge) {
        const out = { ...cors, 'content-type': x.ct || 'video/mp2t', 'cache-control': 'no-store', 'accept-ranges': 'bytes' };
        if (x.status >= 400) { res.writeHead(x.status, out); return res.end(x.buf); }
        if (rg && x.buf.length > 0) { res.writeHead(206, { ...out, 'content-range': 'bytes 0-' + (x.buf.length - 1) + '/' + x.buf.length, 'content-length': x.buf.length }); return res.end(x.buf); }
        res.writeHead(200, { ...out, 'content-length': x.buf.length }); return res.end(x.buf);
      }
    }
    const h = pxHeaders(q);
    if (req.headers.range) h.range = req.headers.range;
    const ac = new AbortController();
    res.on('close', () => ac.abort());
    let r;
    try {
      r = await safeFetch(u, { method: req.method === 'HEAD' ? 'HEAD' : 'GET', headers: h, signal: AbortSignal.any([ac.signal, AbortSignal.timeout(60000)]) });
    } catch (err) {
      if (err && err.status === 403) { res.writeHead(403, cors); return res.end(); }
      throw err;
    }
    const out = { ...cors, 'content-type': r.headers.get('content-type') || 'video/mp2t', 'cache-control': 'no-store' };
    for (const k of ['content-length', 'content-range', 'accept-ranges', 'content-encoding']) { const v = r.headers.get(k); if (v) out[k] = v; }
    res.writeHead(r.status, out);
    if (!r.body || req.method === 'HEAD') { try { await r.cancel?.(); await r.body?.cancel?.(); } catch {} return res.end(); }
    const rd = r.body.getReader();
    for (;;) {
      if (res.destroyed || res.writableEnded) { try { await rd.cancel(); } catch {} break; }
      const { done, value } = await rd.read(); if (done) break;
      if (!res.write(value)) {
        await new Promise((ok) => {
          if (res.destroyed || res.writableEnded) return ok();
          const fin = () => { res.off('drain', fin); res.off('close', fin); res.off('error', fin); ok(); };
          res.once('drain', fin); res.once('close', fin); res.once('error', fin);
        });
      }
    }
    res.end();
  } catch (e) { if (!res.headersSent) { res.writeHead(502, cors); res.end('px ' + e.message); } else res.destroy(); }
}

const server = http.createServer(async (req, res) => {
  if (String(req.headers['sec-fetch-site'] || '').toLowerCase() === 'cross-site') { res.writeHead(403); return res.end('forbidden'); }
  if (!isEgressAuthorized(req)) { res.writeHead(407, { 'proxy-authenticate': 'Bearer realm="egress"' }); return res.end('proxy auth required'); }
  if (req.url.startsWith('/px')) {
    const rawHost = String(req.headers.host || '').trim();
    if (rawHost) {
      let hName = '';
      try { hName = new URL('http://' + rawHost).hostname.replace(/^\[|\]$/g, '').toLowerCase(); } catch {}
      if (hName !== '127.0.0.1' && hName !== 'localhost' && hName !== '::1') {
        res.writeHead(403); return res.end('forbidden host');
      }
    }
    return localPx(req, res);
  }
  let target;
  try { target = new URL(req.url); } catch { res.writeHead(400); return res.end('absolute URI required'); }
  if (!isSafeTargetUrl(target.href)) { res.writeHead(403); return res.end('forbidden target'); }
  const pinned = await resolvePublicHost(target.hostname);
  if (!pinned) { res.writeHead(403); return res.end('forbidden target'); }
  const up = await pick();
  const headers = stripHopByHopHeaders(req.headers);
  delete headers['x-egress-token'];
  const isHttpsDirect = !up && target.protocol === 'https:';
  const cleanTargetHost = target.hostname.replace(/^\[|\]$/g, '');
  if (!up) headers.host = target.host;
  const opts = up
    ? { host: up.host, port: up.port, method: req.method, path: req.url, headers }
    : { host: cleanTargetHost, port: target.port || (isHttpsDirect ? 443 : 80), method: req.method, path: target.pathname + target.search, headers, lookup: makePinnedLookup(pinned), ...(isHttpsDirect && !net.isIP(cleanTargetHost) ? { servername: cleanTargetHost } : {}) };
  const onHeaderTimeout = () => out.destroy(new Error('timeout'));
  const onStreamTimeout = () => out.destroy(new Error('stream timeout'));
  const out = (isHttpsDirect ? https : http).request(opts, (r) => {
    out.off('timeout', onHeaderTimeout);
    out.setTimeout(PROXY_STREAM_IDLE_TIMEOUT_MS, onStreamTimeout);
    r.on('error', () => { try { res.destroy(); } catch {} });
    r.on('end', () => { try { out.setTimeout(0); } catch {} });
    res.writeHead(r.statusCode, stripHopByHopHeaders(r.headers));
    r.pipe(res);
  });
  out.setTimeout(PROXY_HEADER_TIMEOUT_MS, onHeaderTimeout);
  out.on('error', (e) => {
    bad(up);
    if (!res.headersSent) { res.writeHead(502); res.end('egress error ' + e.message); }
    else { try { res.destroy(); } catch {} }
  });
  res.on('close', () => out.destroy());
  req.on('error', () => out.destroy());
  let reqBytes = 0;
  let reqAborted = false;
  req.on('data', (chunk) => {
    reqBytes += chunk.length;
    if (reqBytes > MAX_PROXY_REQ_BYTES && !reqAborted) {
      reqAborted = true;
      req.unpipe(out);
      out.destroy();
      if (!res.headersSent) { res.writeHead(413); res.end('request body too large'); }
      else { try { res.destroy(); } catch {} }
      req.resume();
    }
  });
  req.pipe(out);
});

server.on('connect', async (req, cs, head) => {
  if (!isEgressAuthorized(req)) {
    try { cs.end('HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Bearer realm="egress"\r\n\r\n'); } catch {}
    return;
  }
  const authority = String(req.url || '').trim();
  if (!/^(?:\[[0-9a-f:]+\]|[a-z0-9.-]+):\d{1,5}$/i.test(authority)) {
    try { cs.end('HTTP/1.1 400 Bad Request\r\n\r\n'); } catch {}
    return;
  }
  const i = authority.lastIndexOf(':');
  const h = authority.slice(0, i); const p = Number(authority.slice(i + 1));
  const pinned = (Number.isInteger(p) && p >= 1 && p <= 65535 && isSafeHost(h)) ? await resolvePublicHost(h) : null;
  if (!pinned) {
    try { cs.end('HTTP/1.1 403 Forbidden\r\n\r\n'); } catch {}
    return;
  }
  const up = await pick();
  const t = up ? net.connect(up.port, up.host) : net.connect(p, pinned.address);
  t.setTimeout(60000, () => t.destroy());
  cs.setTimeout(60000, () => cs.destroy());
  let established = false;
  const fail = (m) => {
    if (!established) { try { cs.end('HTTP/1.1 502 Bad Gateway\r\n\r\n'); } catch {} }
    else { try { cs.destroy(); } catch {} }
    try { t.destroy(); } catch {}
    log('connect fail', req.url, m || '');
  };
  cs.on('error', () => t.destroy());
  cs.on('close', () => { try { t.destroy(); } catch {} });
  t.on('close', () => { try { cs.destroy(); } catch {} });
  t.on('error', (e) => { bad(up); fail(e.message); });
  const pipeUp = () => { if (head && head.length) t.write(head); t.pipe(cs); cs.pipe(t); };
  if (!up) {
    t.once('connect', () => { established = true; cs.write('HTTP/1.1 200 Connection Established\r\n\r\n'); pipeUp(); });
  } else {
    t.once('connect', () => {
      t.write('CONNECT ' + authority + ' HTTP/1.1\r\nHost: ' + authority + '\r\n\r\n');
      let buf = Buffer.alloc(0);
      const onData = (d) => {
        buf = Buffer.concat([buf, d]);
        if (buf.length > 16384) { t.off('data', onData); return fail('upstream header too large'); }
        const k = buf.indexOf('\r\n\r\n');
        if (k < 0) return;
        t.off('data', onData);
        if (!/^HTTP\/1\.[01] 200/.test(buf.toString('latin1', 0, 15))) return fail('upstream refused');
        established = true;
        cs.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        const rest = buf.subarray(k + 4);
        if (rest.length) cs.write(rest);
        pipeUp();
      };
      t.on('data', onData);
    });
  }
});

server.on('clientError', (e, s) => { try { s.destroy(); } catch {} });
process.on('uncaughtException', (e) => log('uncaught', e && e.message));
if (process.platform !== 'win32') { try { process.on('SIGHUP', () => {}); } catch {} }
const isMain = (() => {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(path.resolve(process.argv[1])) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
  }
})();
if (isMain && process.env.LANETTIRR_NO_AUTOSTART !== '1') {
  server.listen(PORT, HOST, () => log('egress on', HOST + ':' + PORT, ups.length ? 'upstreams ' + ups.map((u) => u.host + ':' + u.port).join(',') : '(plain proxy)', 'cache=' + Math.round(PX_MAX_BYTES / 1048576) + 'MB', 'prefetch=' + PX_PREFETCH, IS_LOW_MEM ? 'lowMem=1' : 'lowMem=0'));
}
export { server, isSafeHost, isSafeHostAsync, isSafeTargetUrl, isSafeTargetUrlAsync, stripHopByHopHeaders };
