// Egress forward proxy. Roles:
//  - EGRESS_UPSTREAMS empty  -> plain forward proxy (run locally, e.g. 127.0.0.1:7301)
//  - EGRESS_UPSTREAMS set    -> chooser: sends traffic through the first reachable upstream, falls back to direct
import http from 'node:http';
import net from 'node:net';
import dns from 'node:dns';
import fs from 'node:fs';
import os from 'node:os';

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
const ups = (process.env.EGRESS_UPSTREAMS || '').split(',').map((s) => s.trim()).filter(Boolean).map((s) => {
  const i = s.lastIndexOf(':');
  return { host: s.slice(0, i), port: Number(s.slice(i + 1)), ok: false, at: 0 };
});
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
    if (Date.now() - u.at > 8000) { u.ok = await probe(u); u.at = Date.now(); log('upstream', u.host + ':' + u.port, u.ok ? 'UP' : 'DOWN'); }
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
const pxCache = new Map(); let pxBytes = 0;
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
function isPriv6(rawHost) {
  const host = String(rawHost || '').replace(/^\[|\]$/g, '').toLowerCase().split('%')[0];
  if (!host) return true;
  if (host === '::' || host === '::1' || /^(?:0{1,4}:){7}0{0,3}[01]$/.test(host) || /^0*:0*:0*:0*:0*:0*:0*:[01]$/.test(host)) return true;
  if (/^(fe[89ab]|fc|fd|ff)/i.test(host)) return true;
  const m4 = /^(?:::(?:ffff:)?|(?:0{1,4}:){5}ffff:)(\d+\.\d+\.\d+\.\d+)$/i.exec(host);
  if (m4) return isPriv4(m4[1]);
  const m4h = /^(?:::(?:ffff:)?|(?:0{1,4}:){5}ffff:)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(host);
  if (m4h) { const hi = parseInt(m4h[1], 16), lo = parseInt(m4h[2], 16); return isPriv4([(hi >> 8) & 255, hi & 255, (lo >> 8) & 255, lo & 255].join('.')); }
  return false;
}
function isPrivIp(ip) {
  const v = net.isIP(ip);
  if (v === 4) return isPriv4(ip);
  if (v === 6) return isPriv6(ip);
  return true;
}
function isSafeHost(rawHost) {
  const host = String(rawHost || '').replace(/^\[|\]$/g, '').toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host === 'metadata.google.internal' || host === 'metadata') return false;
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
const dnsSafeCache = new Map();
async function isSafeHostAsync(rawHost) {
  if (!isSafeHost(rawHost)) return false;
  const host = String(rawHost || '').replace(/^\[|\]$/g, '').toLowerCase();
  if (net.isIP(host)) return !isPrivIp(host);
  const now = Date.now();
  const hit = dnsSafeCache.get(host);
  if (hit && now - hit.t < 60000) return hit.ok;
  try {
    const addrs = await dns.promises.lookup(host, { all: true, verbatim: true });
    const ok = Array.isArray(addrs) && addrs.length > 0 && addrs.every((a) => a && a.address && !isPrivIp(a.address));
    dnsSafeCache.set(host, { ok, t: now });
    while (dnsSafeCache.size > 512) dnsSafeCache.delete(dnsSafeCache.keys().next().value);
    return ok;
  } catch {
    return false;
  }
}
async function isSafeTargetUrlAsync(raw) {
  if (!isSafeTargetUrl(raw)) return false;
  let u; try { u = new URL(String(raw || '')); } catch { return false; }
  return isSafeHostAsync(u.hostname);
}
async function safeFetch(rawUrl, init = {}, maxRedirects = 5) {
  let cur = String(rawUrl || '').trim();
  for (let hop = 0; hop <= maxRedirects; hop++) {
    if (!(await isSafeTargetUrlAsync(cur))) throw Object.assign(new Error('forbidden target'), { status: 403 });
    const r = await fetch(cur, { ...init, redirect: 'manual' });
    if (r.status >= 300 && r.status < 400) {
      const loc = r.headers.get('location');
      if (loc) {
        try { await r.body?.cancel(); } catch {}
        let nxt;
        try { nxt = new URL(loc, cur).href; } catch { throw Object.assign(new Error('forbidden redirect'), { status: 403 }); }
        cur = nxt;
        continue;
      }
    }
    return r;
  }
  throw Object.assign(new Error('too many redirects'), { status: 502 });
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
  const h = { 'user-agent': PX_UA, accept: '*/*' };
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
  const e = { t: Date.now(), n: 0 };
  e.p = (async () => {
    const u = q.get('u');
    let r;
    try {
      r = await safeFetch(u, { headers: pxHeaders(q), signal: AbortSignal.timeout(60000) });
    } catch (err) {
      if (err && err.status === 403) return { status: 403, ct: 'text/plain', buf: Buffer.alloc(0) };
      throw err;
    }
    const cl = parseInt(r.headers.get('content-length') || '0', 10);
    if (cl > PX_MAX_ITEM_BYTES) { try { await r.body?.cancel(); } catch {} return { tooLarge: true }; }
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
    if (PX_PREFETCH > 0 && q.get('nx')) { try { for (const qs of JSON.parse(q.get('nx')).slice(0, PX_PREFETCH)) pxFull(new URLSearchParams(qs)).catch(() => {}); } catch {} }
    const rg = req.headers.range;
    const isSegHint = /^\/px\/s\.ts\b/i.test(req.url) || Boolean(q.get('nx')) || /\.(ts|m4s|aac|key)(\?|$)/i.test(u);
    if (isSegHint && (!rg || /^bytes=0-$/.test(rg))) {   // tam parca: on-indirme onbellegini kullan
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
      r = await safeFetch(u, { headers: h, signal: ac.signal });
    } catch (err) {
      if (err && err.status === 403) { res.writeHead(403, cors); return res.end(); }
      throw err;
    }
    const out = { ...cors, 'content-type': r.headers.get('content-type') || 'video/mp2t', 'cache-control': 'no-store' };
    for (const k of ['content-length', 'content-range', 'accept-ranges']) { const v = r.headers.get(k); if (v) out[k] = v; }
    if (r.headers.get('content-encoding')) delete out['content-length'];
    res.writeHead(r.status, out);
    if (!r.body || req.method === 'HEAD') return res.end();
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
  if (req.url.startsWith('/px')) return localPx(req, res);
  let target;
  try { target = new URL(req.url); } catch { res.writeHead(400); return res.end('absolute URI required'); }
  if (!(await isSafeTargetUrlAsync(target.href))) { res.writeHead(403); return res.end('forbidden target'); }
  const up = await pick();
  const headers = { ...req.headers };
  delete headers['proxy-connection'];
  const opts = up
    ? { host: up.host, port: up.port, method: req.method, path: req.url, headers }
    : { host: target.hostname, port: target.port || 80, method: req.method, path: target.pathname + target.search, headers };
  const out = http.request(opts, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
  out.setTimeout(30000, () => out.destroy(new Error('timeout')));
  out.on('error', (e) => { bad(up); if (!res.headersSent) res.writeHead(502); res.end('egress error ' + e.message); });
  res.on('close', () => out.destroy());
  req.pipe(out);
});

server.on('connect', async (req, cs, head) => {
  const authority = String(req.url || '').trim();
  if (!/^(?:\[[0-9a-f:]+\]|[a-z0-9.-]+):\d{1,5}$/i.test(authority)) {
    try { cs.end('HTTP/1.1 400 Bad Request\r\n\r\n'); } catch {}
    return;
  }
  const i = authority.lastIndexOf(':');
  const h = authority.slice(0, i); const p = Number(authority.slice(i + 1));
  if (!Number.isInteger(p) || p < 1 || p > 65535 || !(await isSafeHostAsync(h))) {
    try { cs.end('HTTP/1.1 403 Forbidden\r\n\r\n'); } catch {}
    return;
  }
  const up = await pick();
  const cleanHost = h.replace(/^\[|\]$/g, '');
  const t = up ? net.connect(up.port, up.host) : net.connect(p, cleanHost);
  t.setTimeout(60000, () => t.destroy());
  cs.setTimeout(60000, () => cs.destroy());
  const fail = (m) => { try { cs.end('HTTP/1.1 502 Bad Gateway\r\n\r\n'); } catch {} t.destroy(); log('connect fail', req.url, m || ''); };
  cs.on('error', () => t.destroy());
  t.on('error', (e) => { bad(up); fail(e.message); });
  const pipeUp = () => { if (head && head.length) t.write(head); t.pipe(cs); cs.pipe(t); };
  if (!up) {
    t.once('connect', () => { cs.write('HTTP/1.1 200 Connection Established\r\n\r\n'); pipeUp(); });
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
server.listen(PORT, HOST, () => log('egress on', HOST + ':' + PORT, ups.length ? 'upstreams ' + ups.map((u) => u.host + ':' + u.port).join(',') : '(plain proxy)', 'cache=' + Math.round(PX_MAX_BYTES / 1048576) + 'MB', 'prefetch=' + PX_PREFETCH, IS_LOW_MEM ? 'lowMem=1' : 'lowMem=0'));
