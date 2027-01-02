'use strict';

/**
 * Lanettirr — Multi-Language Direct Stream Hub
 *
 * Merges providers from 6 Nuvio repos into one Stremio addon.
 * Deduplicates by provider ID, using repo priority order.
 *
 * Repos (in priority order — first one wins for duplicate IDs):
 *   1. All-in-One-Nuvio   (D3adlyRocket)
 *   2. Asura Synthesis     (PirateZoro9)
 *   3. Yoru's Repo         (yoruix)
 *   4. Phisher's Repo      (phisher98)
 *   5. Michat88 Repo       (michat88)
 *   6. Ray's Plugins       (hihihihihiiray)
 *
 * Deploy to Railway / Render, then add to Stremio:
 *   https://your-app.railway.app/manifest.json
 */

const http  = require('http');
const https = require('https');
const fs    = require('fs');
const path  = require('path');
const vm    = require('vm');
const zlib  = require('zlib');
const crypto = require('crypto');
const net   = require('net');
const dns   = require('dns');
const os    = require('os');
const { Readable, pipeline } = require('stream');
const { AsyncLocalStorage } = require('async_hooks');
const { createLiveTvManager } = require('./livetv');
const { createTorrentManager, TORRENT_SOURCES, sanitizeTorOv } = require('./torrents');
const { createTorrentHttpBridge } = require('./tor-http');
const { createTrCatalogManager } = require('./tr-catalog');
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
const scrapeCtx = new AsyncLocalStorage();
const IS_ANDROID_APK_ENV = process.env.IS_ANDROID_APK === '1';
const IS_32BIT_ARCH = process.env.MEGA_FORCE_32BIT === '1'
  ? true
  : (process.env.MEGA_FORCE_32BIT === '0' ? false : (process.arch === 'arm' || process.arch === 'ia32'));
const IS_32BIT_LOW_MEM = IS_32BIT_ARCH && IS_LOW_MEM;
const DEFAULT_HTTP_CONC = (IS_32BIT_ARCH && IS_LOW_MEM) ? 16 : IS_TERMUX ? 24 : IS_LOW_MEM ? 28 : 48;
const DEFAULT_PROV_CONC = IS_32BIT_LOW_MEM ? 5 : IS_TERMUX ? 8 : IS_LOW_MEM ? 8 : 16;
const RAW_HTTP_CONC = parseInt(process.env.MEGA_HTTP_CONC || String(DEFAULT_HTTP_CONC), 10) || DEFAULT_HTTP_CONC;
const RAW_PROV_CONC = parseInt(process.env.MEGA_PROV_CONC || String(DEFAULT_PROV_CONC), 10) || DEFAULT_PROV_CONC;
const MAX_SCRAPER_HTTP_CONC = Math.max(2, Math.min(96, (IS_ANDROID_APK_ENV && IS_32BIT_ARCH) ? Math.min(RAW_HTTP_CONC, 16) : (IS_ANDROID_APK_ENV ? Math.min(RAW_HTTP_CONC, 24) : RAW_HTTP_CONC)));
const MAX_PROV_CONC = Math.max(2, Math.min(64, (IS_ANDROID_APK_ENV && IS_32BIT_ARCH) ? Math.min(RAW_PROV_CONC, 5) : (IS_ANDROID_APK_ENV ? Math.min(RAW_PROV_CONC, 8) : RAW_PROV_CONC)));
const ENABLE_SUPERSEDE = process.env.MEGA_SUPERSEDE === '0' ? false : (process.env.MEGA_SUPERSEDE === '1' || IS_LOW_MEM);
const DEFAULT_TIMEOUT_SEC = 20;
// Nuvio istemcisi ~60 sn bekler (47.5 sn'lik yanit gorundu, 63 sn'lik dustu). Uctan uca 50 sn tavan ~10 sn pay birakir;
// tarama payi 34 sn, kalan sure zenginlestirme/probe icindir. Ayarlanan sure bunun altindaysa aynen kullanilir.
const NUVIO_HARD_CEILING_MS = 50000;
const NUVIO_MAX_SCRAPE_SEC = 34;
// Kuyruk doluyken, gecmiste hic kaynak getirmemis bir saglayicinin bir slotu tutabilecegi en uzun sure
const DEFAULT_EMPTY_PROV_CAP_MS = IS_32BIT_LOW_MEM ? 3500 : (IS_TERMUX || IS_LOW_MEM ? 4000 : 5500);
const DEFAULT_COLD_PROV_CAP_MS = IS_32BIT_LOW_MEM ? 5000 : (IS_TERMUX || IS_LOW_MEM ? 6000 : 10000);
const DEFAULT_TIER1_COLD_CAP_MS = IS_32BIT_LOW_MEM ? 8500 : 14000;
const EMPTY_PROV_CAP_MS = Math.max(2000, parseInt(process.env.MEGA_EMPTY_PROV_CAP_MS || String(DEFAULT_EMPTY_PROV_CAP_MS), 10) || DEFAULT_EMPTY_PROV_CAP_MS);
const COLD_PROV_CAP_MS = Math.max(3000, parseInt(process.env.MEGA_COLD_PROV_CAP_MS || String(DEFAULT_COLD_PROV_CAP_MS), 10) || DEFAULT_COLD_PROV_CAP_MS);
const TIER1_COLD_CAP_MS = Math.max(COLD_PROV_CAP_MS, parseInt(process.env.MEGA_TIER1_COLD_CAP_MS || String(DEFAULT_TIER1_COLD_CAP_MS), 10) || DEFAULT_TIER1_COLD_CAP_MS);
const HIT_PROV_CAP_MS = Math.max(5000, parseInt(process.env.MEGA_HIT_PROV_CAP_MS || "14500", 10) || 14500);
let nuvioHostModPromise = null;
function getNuvioHostMod() {
  if (!nuvioHostModPromise) {
    nuvioHostModPromise = import('../kraptor-bridge/nuvio-host.mjs').catch((err) => {
      nuvioHostModPromise = null;
      throw err;
    });
  }
  return nuvioHostModPromise;
}
let activeScraperHttp = 0;
const scraperHttpQueue = [];

function combineAbortSignals(signals) {
  const valid = signals.filter(s =>
    s && (typeof AbortSignal !== 'undefined'
      ? s instanceof AbortSignal
      : (typeof s === 'object' && typeof s.aborted === 'boolean' && typeof s.addEventListener === 'function'))
  );
  if (!valid.length) return null;
  if (valid.length === 1) return valid[0];
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.any === 'function') {
    return AbortSignal.any(valid);
  }
  const ac = new AbortController();
  const cleanups = [];
  const cleanupAll = () => {
    while (cleanups.length) {
      try { cleanups.pop()(); } catch {}
    }
  };
  for (const s of valid) {
    if (s.aborted) { cleanupAll(); ac.abort(s.reason || new Error('aborted')); return ac.signal; }
    const onAbort = () => {
      cleanupAll();
      try { ac.abort(s.reason || new Error('aborted')); } catch {}
    };
    s.addEventListener('abort', onAbort, { once: true });
    cleanups.push(() => s.removeEventListener('abort', onAbort));
  }
  return ac.signal;
}

function withScraperHttpPermit(signal, fn) {
  const abortErr = () => (signal && signal.reason instanceof Error && /abort/i.test(signal.reason.message) ? signal.reason : new Error('aborted'));
  if (signal && signal.aborted) return Promise.reject(abortErr());
  const run = async () => {
    try {
      return await fn();
    } finally {
      activeScraperHttp = Math.max(0, activeScraperHttp - 1);
      while (scraperHttpQueue.length > 0 && activeScraperHttp < MAX_SCRAPER_HTTP_CONC) {
        const next = scraperHttpQueue.shift();
        if (next && !next.canceled) {
          next.grant();
          break;
        }
      }
    }
  };
  if (activeScraperHttp < MAX_SCRAPER_HTTP_CONC) {
    activeScraperHttp += 1;
    return run();
  }
  return new Promise((resolve, reject) => {
    const waiter = {
      canceled: false,
      onAbort: null,
      grant: () => {
        if (waiter.canceled) return;
        waiter.canceled = true;
        if (signal && waiter.onAbort) signal.removeEventListener('abort', waiter.onAbort);
        if (signal && signal.aborted) {
          reject(abortErr());
          while (scraperHttpQueue.length > 0 && activeScraperHttp < MAX_SCRAPER_HTTP_CONC) {
            const next = scraperHttpQueue.shift();
            if (next && !next.canceled) { next.grant(); break; }
          }
          return;
        }
        activeScraperHttp += 1;
        run().then(resolve, reject);
      },
    };
    if (signal) {
      waiter.onAbort = () => {
        if (waiter.canceled) return;
        waiter.canceled = true;
        const idx = scraperHttpQueue.indexOf(waiter);
        if (idx !== -1) scraperHttpQueue.splice(idx, 1);
        reject(abortErr());
      };
      signal.addEventListener('abort', waiter.onAbort, { once: true });
    }
    scraperHttpQueue.push(waiter);
  });
}
const RAW_MEGA_HOST_ENV = String(process.env.MEGA_HOST || '').trim();
const RAW_HOST_ENV = String(process.env.HOST || '').trim();
function isLoopbackBindTarget(h) {
  const clean = String(h || '').replace(/^\[|\]$/g, '').toLowerCase();
  return clean === '127.0.0.1' || clean === 'localhost' || clean === '::1';
}
const ENV_FORCED_HOST = RAW_MEGA_HOST_ENV || (RAW_HOST_ENV && !isLoopbackBindTarget(RAW_HOST_ENV) ? RAW_HOST_ENV : '');
const HUB_URL = (process.env.HUB_URL || 'http://127.0.0.1:7100').replace(/\/+$/, '');
const HUB_PARSED = (() => { try { const u = new URL(HUB_URL); return { host: u.hostname.toLowerCase(), port: u.port || (u.protocol === 'https:' ? '443' : '80') }; } catch { return { host: '127.0.0.1', port: '7100' }; } })();
function capMap(m, max) { while (m.size > max) m.delete(m.keys().next().value); }
function singleflight(inflightMap, key, fn) {
  if (inflightMap.has(key)) return inflightMap.get(key);
  const prom = Promise.resolve().then(fn).finally(() => {
    if (inflightMap.get(key) === prom) inflightMap.delete(key);
  });
  inflightMap.set(key, prom);
  return prom;
}
async function runPool(items, concurrency, fn) {
  const list = Array.from(items || []);
  if (!list.length) return [];
  const results = new Array(list.length);
  let nextIdx = 0;
  const workerCount = Math.min(Math.max(1, concurrency || 1), list.length);
  const workers = [];
  for (let w = 0; w < workerCount; w++) {
    workers.push((async () => {
      while (true) {
        const idx = nextIdx++;
        if (idx >= list.length) break;
        results[idx] = await fn(list[idx], idx);
      }
    })());
  }
  await Promise.all(workers);
  return results;
}
function isLikelyHlsUrl(u) {
  const s = String(u || '').trim();
  if (!s) return false;
  if (/\.(mp4|mkv|webm|avi|mov|m4v|ts|m4s|m4a|aac|mp3|vtt|srt|key|jpg|jpeg|png|webp|gif|bmp)(\?|$)/i.test(s)) return false;
  return /\.m3u8(\?|$)|\/hls\/|\/(master|playlist|index)\.m3u8(\?|$)|format=m3u8|type=m3u8/i.test(s);
}
const DEFAULT_BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
function ensureBrowserHeaders(rawH) {
  const h = {};
  if (rawH && typeof rawH === "object") {
    for (const [k, v] of Object.entries(rawH)) {
      const ck = String(k || "").trim();
      if (!/^[!#$%&'*+\-.^_\x60|~0-9a-z]+$/i.test(ck)) continue;
      if (/^(host|connection|content-length|transfer-encoding|x-forwarded-for|x-real-ip|cf-connecting-ip|proxy-authorization)$/i.test(ck)) continue;
      const cv = String(v ?? "").replace(/[\r\n\0]+/g, " ").trim();
      if (cv) h[ck] = cv;
    }
  }
  if (!Object.keys(h).some(k => k.toLowerCase() === "user-agent")) {
    h["User-Agent"] = DEFAULT_BROWSER_UA;
  }
  return h;
}
function looksLikeHtmlBuf(buf) {
  if (!buf || !buf.length) return false;
  const head = buf.subarray(0, 128).toString("utf8").replace(/^\uFEFF/, "").trimStart().toLowerCase();
  return head.startsWith("<!doctype html") || head.startsWith("<html") || head.startsWith("<head") || head.startsWith("<body") || head.startsWith("<title");
}
function isPrivateOrLoopbackIpv4(ip) {
  const parts = ip.split('.').map(n => parseInt(n, 10));
  if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b, c] = parts;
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
function parseIpv6Groups(host) {
  let h = host;
  const lastColon = h.lastIndexOf(':');
  if (lastColon !== -1 && h.includes('.')) {
    const v4 = h.slice(lastColon + 1);
    const parts = v4.split('.');
    if (parts.length !== 4) return null;
    const nums = parts.map(x => Number(x));
    if (nums.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return null;
    const hi = ((nums[0] << 8) | nums[1]).toString(16);
    const lo = ((nums[2] << 8) | nums[3]).toString(16);
    h = h.slice(0, lastColon + 1) + hi + ':' + lo;
  }
  const halves = h.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - (left.length + right.length);
  if (halves.length === 1 && missing !== 0) return null;
  if (halves.length === 2 && missing < 0) return null;
  const all = [...left, ...new Array(Math.max(0, missing)).fill('0'), ...right];
  if (all.length !== 8) return null;
  const groups = all.map(g => (/^[0-9a-f]{1,4}$/i.test(g) ? parseInt(g, 16) : -1));
  return groups.some(n => n < 0) ? null : groups;
}
function isPrivateOrLoopbackIpv6(rawHost) {
  const host = String(rawHost || '').replace(/^\[|\]$/g, '').toLowerCase().split('%')[0];
  if (!host) return true;
  const g = parseIpv6Groups(host);
  if (!g) return true;
  const z0_3 = g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0;
  if (z0_3 && g[4] === 0 && g[5] === 0) return true;
  if (z0_3 && g[4] === 0 && g[5] === 0xffff) {
    const ip4 = [(g[6] >> 8) & 255, g[6] & 255, (g[7] >> 8) & 255, g[7] & 255].join('.');
    return isPrivateOrLoopbackIpv4(ip4);
  }
  if (z0_3 && g[4] === 0xffff && g[5] === 0) return true;
  if ((g[0] & 0xfe00) === 0xfc00 || (g[0] & 0xffc0) === 0xfe80 || (g[0] & 0xffc0) === 0xfec0 || (g[0] & 0xff00) === 0xff00) return true;
  if (g[0] === 0x0064 && g[1] === 0xff9b) return true;
  if (g[0] === 0x2002) return true;
  if (g[0] === 0x2001 && g[1] === 0x0000) return true;
  if (g[0] === 0x2001 && g[1] === 0x0002 && g[2] === 0) return true;
  if (g[0] === 0x2001 && g[1] === 0x0db8) return true;
  if (g[0] === 0x0100 && g[1] === 0 && g[2] === 0 && g[3] === 0) return true;
  return false;
}
function isPrivateOrLoopbackIp(ip) {
  const ver = net.isIP(ip);
  if (ver === 4) return isPrivateOrLoopbackIpv4(ip);
  if (ver === 6) return isPrivateOrLoopbackIpv6(ip);
  return true;
}
function isInternalHubUrl(u) {
  const host = String(u.hostname || '').replace(/^\[|\]$/g, '').toLowerCase();
  const port = u.port || (u.protocol === 'https:' ? '443' : '80');
  const p = String(u.pathname || '');
  if ((host === '127.0.0.1' && port === '7100') || (host === HUB_PARSED.host && port === HUB_PARSED.port)) {
    return /^\/(?:tl|mx|stream|g\/(?:tl|cs|nu|mx|tr)\/stream|internal\/stream|en-repo|nuvio-repo\/(?:provider|p)|dubs|sync)\//.test(p) || p === '/nuvio-repo/manifest.json' || p === '/providers.json';
  }
  const bridgePort = String(process.env.BRIDGE_PORT || '7000');
  if (host === '127.0.0.1' && port === bridgePort && /^\/(?:[0-9a-f]{16,}\/)?(?:px(?:\/|$)|tx\/)/.test(p)) return true;
  return false;
}
function isAllowedProxyUrl(rawUrl) {
  let u;
  try { u = new URL(String(rawUrl || '').trim()); } catch { return false; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
  const host = String(u.hostname || '').replace(/^\[|\]$/g, '').toLowerCase();
  if (!host) return false;
  if (isInternalHubUrl(u)) return true;
  if (host === 'localhost' || host.endsWith('.localhost') || host === 'metadata.google.internal' || host === 'metadata') return false;
  const ipVer = net.isIP(host);
  if (ipVer === 4) return !isPrivateOrLoopbackIpv4(host);
  if (ipVer === 6) return !isPrivateOrLoopbackIpv6(host);
  return true;
}
let _megaPinnedNet = null;
async function getMegaPinnedNet() {
  if (!_megaPinnedNet) _megaPinnedNet = await import('../unified/pinned-net.mjs');
  return _megaPinnedNet;
}
async function resolveAllowedProxyUrl(rawUrl) {
  if (!isAllowedProxyUrl(rawUrl)) return false;
  let u;
  try { u = new URL(String(rawUrl || '').trim()); } catch { return false; }
  if (isInternalHubUrl(u)) return true;
  const host = String(u.hostname || '').replace(/^\[|\]$/g, '').toLowerCase();
  if (net.isIP(host)) return !isPrivateOrLoopbackIp(host);
  try {
    const addrs = await dns.promises.lookup(host, { all: true, verbatim: true });
    return Array.isArray(addrs) && addrs.length > 0 && addrs.every(a => a && a.address && !isPrivateOrLoopbackIp(a.address));
  } catch {
    return false;
  }
}
async function resolvePublicScraperUrl(rawUrl) {
  let u;
  try { u = new URL(String(rawUrl || '').trim()); } catch { return false; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
  const host = String(u.hostname || '').replace(/^\[|\]$/g, '').toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host === 'metadata.google.internal' || host === 'metadata') return false;
  if (net.isIP(host)) return !isPrivateOrLoopbackIp(host);
  try {
    const addrs = await dns.promises.lookup(host, { all: true, verbatim: true });
    return Array.isArray(addrs) && addrs.length > 0 && addrs.every(a => a && a.address && !isPrivateOrLoopbackIp(a.address));
  } catch {
    return false;
  }
}
function isBehindReverseProxy(req) {
  const h = req && req.headers ? req.headers : {};
  return Boolean(h['x-forwarded-for'] || h['cf-connecting-ip'] || h['forwarded'] || h['x-real-ip']);
}
function isLoopbackRemoteAddr(req) {
  const raw = String(req?.socket?.remoteAddress || '').trim().toLowerCase().replace(/^::ffff:/, '');
  return raw === '127.0.0.1' || raw === '::1' || raw === '0:0:0:0:0:0:0:1';
}
function parseHostHeaderHostname(rawHost) {
  const s = String(rawHost || '').trim().toLowerCase();
  if (!s) return '';
  try {
    return new URL('http://' + s).hostname.replace(/^\[|\]$/g, '').toLowerCase();
  } catch {
    return '';
  }
}
function getConfiguredPublicHosts() {
  const out = new Set();
  for (const raw of [process.env.LANETTIRR_PUBLIC_HOST, process.env.LANETTIRR_TUNNEL_HOST]) {
    const v = String(raw || '').trim();
    if (!v) continue;
    try {
      const u = /^https?:\/\//i.test(v) ? new URL(v) : new URL('http://' + v);
      const h = String(u.hostname || '').replace(/^\[|\]$/g, '').toLowerCase();
      if (h) out.add(h);
    } catch {}
  }
  return out;
}
function isDirectLoopback(req) {
  if (!isLoopbackRemoteAddr(req) || isBehindReverseProxy(req)) return false;
  const hostName = parseHostHeaderHostname(req?.headers?.host);
  if (!hostName) return false;
  return isLoopbackHostName(hostName) || getConfiguredPublicHosts().has(hostName);
}
function isTvLanAdminEnabled() {
  return /^(1|true|on|yes)$/i.test(String(process.env.LANETTIRR_TV_LAN_ADMIN || '').trim());
}
function getTvPairToken() {
  return String(process.env.LANETTIRR_TV_PAIR_TOKEN || '').trim();
}
const TV_PAIR_COOKIE_NAME = 'lanettirr_tv_sess';
const TV_PAIR_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
function getTvSessionSigningKey(pairToken) {
  return crypto.createHmac('sha256', PROXY_HMAC_KEY).update('tv-lan-sess:' + String(pairToken || '')).digest();
}
function signTvSessionCookie(pairToken = getTvPairToken(), nowMs = Date.now()) {
  if (!pairToken) return '';
  const expSec = Math.floor((nowMs + TV_PAIR_SESSION_TTL_MS) / 1000);
  const nonce = crypto.randomBytes(12).toString('hex');
  const payload = expSec + '.' + nonce;
  const sig = crypto.createHmac('sha256', getTvSessionSigningKey(pairToken)).update(payload).digest('base64url');
  return payload + '.' + sig;
}
function verifyTvSessionCookie(rawCookieVal, pairToken = getTvPairToken(), nowMs = Date.now()) {
  if (!isTvLanAdminEnabled() || !pairToken) return false;
  const val = String(rawCookieVal || '').trim();
  const parts = val.split('.');
  if (parts.length !== 3) return false;
  const [expStr, nonce, sig] = parts;
  if (!/^\d{9,12}$/.test(expStr) || !/^[0-9a-f]{16,64}$/i.test(nonce) || !sig) return false;
  const expMs = Number(expStr) * 1000;
  if (!Number.isFinite(expMs) || expMs <= nowMs || expMs > nowMs + TV_PAIR_SESSION_TTL_MS + 60000) return false;
  const expected = crypto.createHmac('sha256', getTvSessionSigningKey(pairToken)).update(expStr + '.' + nonce).digest('base64url');
  return safeSecretEqual(sig, expected);
}
function parseCookieHeader(rawCookie) {
  const out = Object.create(null);
  const s = String(rawCookie || '');
  if (!s) return out;
  for (const part of s.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k && !(k in out)) out[k] = v;
  }
  return out;
}
function isPrivateLanRemoteAddr(req) {
  const raw = String(req?.socket?.remoteAddress || '').trim().toLowerCase().replace(/^::ffff:/, '').replace(/%.*$/, '');
  if (!raw) return false;
  return isPrivateOrLoopbackIp(raw);
}
function hasValidTvLanSession(req) {
  if (!isTvLanAdminEnabled() || !getTvPairToken()) return false;
  if (!isPrivateLanRemoteAddr(req) || isBehindReverseProxy(req)) return false;
  const cookies = parseCookieHeader(req?.headers?.cookie);
  return verifyTvSessionCookie(cookies[TV_PAIR_COOKIE_NAME]);
}
function isAdminRemoteAllowed(req) {
  if (isDirectLoopback(req)) return true;
  return hasValidTvLanSession(req);
}
const ADMIN_PASSWORD_CONFIGURED = Boolean(String(process.env.LANETTIRR_ADMIN_PASSWORD || process.env.MEGA_ADMIN_PASSWORD || '').trim());
// Without a configured password a random one is used, so nobody can know it: never ask the browser for it.
const ADMIN_CHALLENGE_HEADERS = ADMIN_PASSWORD_CONFIGURED ? { "WWW-Authenticate": 'Basic realm="Lanettirr Admin"' } : {};
const ADMIN_AUTH_PASSWORD = String(process.env.LANETTIRR_ADMIN_PASSWORD || process.env.MEGA_ADMIN_PASSWORD || '').trim() || crypto.randomBytes(18).toString('base64url');
function safeSecretEqual(aStr, bStr) {
  const a = Buffer.from(String(aStr || ''), 'utf8');
  const b = Buffer.from(String(bStr || ''), 'utf8');
  return a.length > 0 && a.length === b.length && crypto.timingSafeEqual(a, b);
}
function isAdminAuthenticated(req) {
  if (isDirectLoopback(req)) return true;
  if (hasValidTvLanSession(req)) return true;
  const hdrPass = String(req?.headers?.['x-lanettirr-admin-password'] || '').trim();
  if (hdrPass && safeSecretEqual(hdrPass, ADMIN_AUTH_PASSWORD)) return true;
  const auth = String(req?.headers?.authorization || '').trim();
  if (/^bearer\s+/i.test(auth)) {
    return safeSecretEqual(auth.replace(/^bearer\s+/i, '').trim(), ADMIN_AUTH_PASSWORD);
  }
  if (/^basic\s+/i.test(auth)) {
    try {
      const decoded = Buffer.from(auth.replace(/^basic\s+/i, '').trim(), 'base64').toString('utf8');
      const idx = decoded.indexOf(':');
      const pass = idx >= 0 ? decoded.slice(idx + 1) : decoded;
      return safeSecretEqual(pass, ADMIN_AUTH_PASSWORD);
    } catch {
      return false;
    }
  }
  return false;
}
// The TV shows a 6-digit code next to the QR for phones that lost, or never got, the QR session.
function getTvPairCode() {
  const code = String(process.env.LANETTIRR_TV_PAIR_CODE || '').trim();
  return /^\d{6}$/.test(code) ? code : '';
}
function canPairWithTv(req) {
  return isTvLanAdminEnabled() && Boolean(getTvPairToken())
    && (isPrivateLanRemoteAddr(req) || isLoopbackRemoteAddr(req)) && !isBehindReverseProxy(req);
}
const TV_CODE_MAX_FAILS = 10;
const TV_CODE_WINDOW_MS = 10 * 60 * 1000;
let tvCodeFails = [];
function checkTvPairCode(input, nowMs = Date.now()) {
  tvCodeFails = tvCodeFails.filter(ts => nowMs - ts < TV_CODE_WINDOW_MS);
  if (tvCodeFails.length >= TV_CODE_MAX_FAILS) return 'locked';
  const code = getTvPairCode();
  if (code && safeSecretEqual(String(input || '').replace(/\D/g, ''), code)) { tvCodeFails = []; return 'ok'; }
  tvCodeFails.push(nowMs);
  return 'wrong';
}
function tvSessionCookieHeader() {
  return TV_PAIR_COOKIE_NAME + "=" + signTvSessionCookie() + "; HttpOnly; SameSite=Lax; Path=/; Max-Age=" + Math.floor(TV_PAIR_SESSION_TTL_MS / 1000);
}
function sendAdminLoginPage(req, res, status, problem = '') {
  const tr = /^\s*tr\b/i.test(String(req.headers['accept-language'] || ''));
  const tv = canPairWithTv(req);
  const hasCode = tv && Boolean(getTvPairCode());
  const say = (a, b) => (tr ? a : b);
  const problems = {
    wrong: say('Kod yanlış. TV ekranındaki 6 haneli kodu yaz.', 'Wrong code. Enter the 6 digits shown on the TV.'),
    locked: say('Çok fazla yanlış deneme yapıldı. 10 dakika sonra dene ya da QR kodu yeniden okut.', 'Too many wrong codes. Try again in 10 minutes or scan the QR code again.'),
    qr: say('Bu QR kod artık geçerli değil. TV ekranındaki yeni QR kodu okut.', 'This QR code is no longer valid. Scan the new one on the TV.'),
  };
  const lead = hasCode ? say('TV ekranındaki QR kodun altında yazan 6 haneli kodu gir.', 'Enter the 6-digit code shown under the QR code on the TV.')
    : tv ? say('TV ekranındaki QR kodu yeniden okut ve açılan sayfada kal.', 'Scan the QR code on the TV again and stay on the page that opens.')
      : say('Ayarlar yalnızca Lanettirr’ın çalıştığı cihazda açılır.', 'Settings open only on the device that runs Lanettirr.');
  const html = '<!doctype html><html lang="' + (tr ? 'tr' : 'en') + '"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>Lanettirr</title><style>'
    + 'body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#0b0b0c;color:#f4f4f5;font:16px/1.5 system-ui,sans-serif}main{width:min(360px,calc(100% - 40px))}h1{font-size:22px;margin:0 0 8px}p{margin:0 0 16px;color:#b4b4bb}.err{color:#ff8a80}'
    + 'label{display:block;margin-bottom:6px}input,button{box-sizing:border-box;width:100%;height:52px;border-radius:12px;font:inherit}input{border:1px solid #3f3f46;background:#18181b;color:inherit;font-size:24px;letter-spacing:.3em;text-align:center}button{margin-top:12px;border:0;background:#fbc658;color:#1b1300;font-weight:600}'
    + '</style></head><body><main><h1>Lanettirr</h1><p>' + lead + '</p>' + (problems[problem] ? '<p class="err" role="alert">' + problems[problem] + '</p>' : '')
    + (hasCode ? '<form method="post" action="/tv-pair"><label for="code">' + say('Kod', 'Code') + '</label><input id="code" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="7" required autofocus/><button type="submit">' + say('Ayarları aç', 'Open settings') + '</button></form>' : '')
    + '</main></body></html>';
  res.writeHead(status, {
    "Content-Type": "text/html; charset=utf-8",
    "Content-Length": Buffer.byteLength(html),
    ...(tv ? {} : ADMIN_CHALLENGE_HEADERS),
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Cache-Control": "no-store",
  });
  res.end(html);
}
function redactSensitiveUrlForLog(rawUrl) {
  return String(rawUrl || '')
    .replace(/([?&](?:pair|rpdb|tordbk|apikey|key)=)[^&\s#/]+/gi, '$1<redacted>')
    .replace(/(%26(?:rpdb|tordbk|apikey|key)%3D)[^%&\s#/]+/gi, '$1<redacted>');
}
function stripSensitiveHeadersForCrossOrigin(headers, prevUrl, nextUrl) {
  if (!headers) return headers;
  try {
    if (new URL(prevUrl).origin === new URL(nextUrl).origin) return headers;
  } catch {}
  if (headers instanceof Headers) {
    const out = new Headers(headers);
    out.delete('authorization');
    out.delete('cookie');
    return out;
  }
  if (Array.isArray(headers)) {
    return headers.filter(([k]) => !/^(authorization|cookie)$/i.test(String(k || '')));
  }
  if (typeof headers === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(headers)) {
      if (!/^(authorization|cookie)$/i.test(k)) out[k] = v;
    }
    return out;
  }
  return headers;
}
async function safeFetch(rawUrl, init = {}, maxRedirects = 5) {
  const { pinnedFetch } = await getMegaPinnedNet();
  const r = await pinnedFetch(rawUrl, { ...init, maxRedirects, isAllowedLocal: isInternalHubUrl });
  return { res: r, finalUrl: r.url || String(rawUrl || '').trim() };
}
function safeOrigin(req) {
  const trustFwd = isLoopbackRemoteAddr(req) || Boolean(ENV_FORCED_HOST) || Boolean(String(process.env.LANETTIRR_PUBLIC_HOST || '').trim());
  const rawProto = trustFwd ? String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase() : '';
  const proto = (rawProto === 'https' || rawProto === 'http') ? rawProto : 'http';
  const rawHost = String(req.headers.host || '').trim();
  const fallback = proto + '://127.0.0.1:' + PORT;
  if (!rawHost || rawHost.length > 255 || !/^[a-z0-9.\-\[\]:]+$/i.test(rawHost)) return fallback;
  const candidate = proto + '://' + rawHost;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== proto + ':' || !parsed.host) return fallback;
    return parsed.origin;
  } catch {
    return fallback;
  }
}
function isLoopbackHostName(h) {
  const clean = String(h || '').replace(/^\[|\]$/g, '').toLowerCase();
  return clean === '127.0.0.1' || clean === 'localhost' || clean === '::1';
}
function loadOrCreateAdminCsrfToken() {
  const dir = process.env.NUVIO_DATA_DIR || __dirname;
  const tokPath = path.join(dir, '.admin-csrf-token');
  try {
    if (fs.existsSync(tokPath)) {
      const raw = fs.readFileSync(tokPath, 'utf8').trim();
      if (/^[0-9a-f]{48}$/i.test(raw)) return raw;
    }
  } catch {}
  const tok = crypto.randomBytes(24).toString('hex');
  try {
    fs.mkdirSync(dir, { recursive: true });
    const tmpPath = tokPath + '.tmp.' + process.pid;
    fs.writeFileSync(tmpPath, tok + '\n', { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpPath, tokPath);
  } catch {}
  return tok;
}
const ADMIN_CSRF_TOKEN = loadOrCreateAdminCsrfToken();
function hasValidAdminToken(req) {
  const tok = String(req.headers['x-lanettirr-token'] || '').trim();
  if (!tok || tok.length !== ADMIN_CSRF_TOKEN.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(tok, 'utf8'), Buffer.from(ADMIN_CSRF_TOKEN, 'utf8'));
  } catch {
    return false;
  }
}
function isAllowedAdminHost(hostname) {
  const clean = String(hostname || '').replace(/^\[|\]$/g, '').toLowerCase();
  if (!clean) return false;
  if (isLoopbackHostName(clean)) return true;
  if (net.isIP(clean) && isPrivateOrLoopbackIp(clean)) {
    const lanAdminActive = isTvLanAdminEnabled()
      || Boolean(ENV_FORCED_HOST && !isLoopbackBindTarget(ENV_FORCED_HOST))
      || currentBindHost === '0.0.0.0'
      || currentBindHost === '::';
    if (lanAdminActive) return true;
  }
  if (getConfiguredPublicHosts().has(clean)) return true;
  return false;
}
function isSameOriginAdminRequest(req) {
  const sfs = String(req.headers['sec-fetch-site'] || '').trim().toLowerCase();
  if (sfs && sfs !== 'same-origin' && sfs !== 'none') return false;
  const rawHost = String(req.headers.host || ('127.0.0.1:' + PORT)).trim().toLowerCase();
  let hu;
  try { hu = new URL('http://' + rawHost); } catch { return false; }
  if (!isAllowedAdminHost(hu.hostname)) return false;
  if (hasValidAdminToken(req)) return true;
  const method = String(req.method || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') return false;
  const rawOrigin = String(req.headers.origin || '').trim();
  if (!rawOrigin) return isAdminRemoteAllowed(req);
  if (rawOrigin === 'null') return false;
  let ou;
  try { ou = new URL(rawOrigin); } catch { return false; }
  if (ou.protocol !== 'http:' && ou.protocol !== 'https:') return false;
  if (ou.host.toLowerCase() === rawHost) return true;
  const reqProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  const oHost = ou.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  const hHost = hu.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  const oPort = ou.port || (ou.protocol === 'https:' ? '443' : '80');
  const hPort = hu.port || (reqProto === 'https' ? '443' : '80');
  if (oHost === hHost && oPort === hPort) return true;
  return isLoopbackHostName(oHost) && isLoopbackHostName(hHost) && oPort === hPort;
}
function canonicalizeStreamUrl(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s) return '';
  try {
    const u = new URL(s);
    u.hash = '';
    return u.href;
  } catch {
    return s.replace(/#.*$/, '');
  }
}
function combineSignals(timeoutMs, extSignal) {
  const ac = new AbortController();
  const timer = timeoutMs > 0 ? setTimeout(() => ac.abort(Object.assign(new Error('timeout'), { name: 'TimeoutError' })), timeoutMs) : null;
  const onExt = () => {
    if (timer) clearTimeout(timer);
    ac.abort(extSignal.reason || Object.assign(new Error('aborted'), { name: 'AbortError' }));
  };
  if (extSignal) {
    if (extSignal.aborted) onExt();
    else extSignal.addEventListener('abort', onExt, { once: true });
  }
  return {
    signal: ac.signal,
    cleanup() {
      if (timer) clearTimeout(timer);
      if (extSignal) extSignal.removeEventListener('abort', onExt);
    }
  };
}
async function readResponseBuf(res, maxBytes) {
  const cl = parseInt(res.headers.get('content-length') || '0', 10);
  if (cl > maxBytes) {
    try { await res.body?.cancel(); } catch {}
    throw Object.assign(new Error('response too large'), { status: 413 });
  }
  if (!res.body) return Buffer.alloc(0);
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value && value.length) {
      total += value.length;
      if (total > maxBytes) {
        try { await reader.cancel(); } catch {}
        throw Object.assign(new Error('response too large'), { status: 413 });
      }
      chunks.push(Buffer.from(value));
    }
  }
  const raw = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks, total);
  if (!raw.length) return raw;
  const ce = String(res.headers.get('content-encoding') || '').split(',')[0].trim().toLowerCase();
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
  }
  return raw;
}
const DEFAULT_FFPROBE_CONC = IS_TERMUX ? 1 : IS_LOW_MEM ? 2 : 3;
const MAX_FFPROBE_CONCURRENCY = Math.max(1, Math.min(8, parseInt(process.env.MEGA_FFPROBE_CONC || String(DEFAULT_FFPROBE_CONC), 10) || DEFAULT_FFPROBE_CONC));
let ffprobeActive = 0;
const ffprobeQueue = [];
function makeAbortError(signal) {
  if (signal && signal.reason instanceof Error) return signal.reason;
  return Object.assign(new Error(String(signal?.reason || 'aborted')), { name: 'AbortError' });
}
function withFfprobeSlot(fn, signal = null) {
  if (signal && signal.aborted) {
    return Promise.reject(makeAbortError(signal));
  }
  return new Promise((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      if (signal && onAbort) {
        try { signal.removeEventListener('abort', onAbort); } catch {}
      }
    };
    const entry = { run: null };
    const onAbort = signal ? () => {
      if (settled) return;
      settled = true;
      const idx = ffprobeQueue.indexOf(entry);
      if (idx >= 0) ffprobeQueue.splice(idx, 1);
      cleanup();
      reject(makeAbortError(signal));
    } : null;
    const run = () => {
      if (settled) return;
      cleanup();
      if (signal && signal.aborted) {
        settled = true;
        reject(makeAbortError(signal));
        return;
      }
      settled = true;
      ffprobeActive++;
      Promise.resolve().then(fn).then(resolve, reject).finally(() => {
        ffprobeActive--;
        while (ffprobeQueue.length) {
          const next = ffprobeQueue.shift();
          if (next && next.run) { next.run(); break; }
        }
      });
    };
    entry.run = run;
    if (ffprobeActive < MAX_FFPROBE_CONCURRENCY) run();
    else {
      if (signal && onAbort) signal.addEventListener('abort', onAbort, { once: true });
      ffprobeQueue.push(entry);
    }
  });
}
process.on('unhandledRejection', (err) => { console.error('[UnhandledRejection]', err && err.message ? err.message : err); });
let _uncaughtWindowStart = 0;
let _uncaughtWindowCount = 0;
process.on('uncaughtException', (err) => {
  console.error('[UncaughtException]', err && err.stack ? err.stack : err);
  const now = Date.now();
  if (now - _uncaughtWindowStart > 10000) { _uncaughtWindowStart = now; _uncaughtWindowCount = 0; }
  if (++_uncaughtWindowCount >= 5) {
    console.error('[UncaughtException] Fatal error threshold reached; exiting.');
    process.exit(1);
  }
});
if (process.platform !== 'win32') { try { process.on('SIGHUP', () => {}); } catch {} }
const LANG_CATALOG = require('./lang-repos.json');
function langsNeedEnRepos(langs) {
  const arr = Array.isArray(langs) ? langs : [langs];
  return arr.some((raw) => {
    const c = String(raw || '').trim().toLowerCase();
    if (!c || c === 'tr') return false;
    if (!IS_LOW_MEM) return true;
    if (c === 'en') return true;
    const entry = LANG_CATALOG[c];
    return !entry || entry.kind === 'enhub' || entry.kind === 'enhub_subset';
  });
}
const { renderConfigureHtml } = require('./configure-ui');
const MUXER = require('./muxer');
const { createTelemetryManager } = require('./telemetry');
const autoStartMod = require('./autostart');
const DATA_DIR = process.env.NUVIO_DATA_DIR || __dirname;
const liveTv = createLiveTvManager({ dataDir: DATA_DIR });
const torrentMgr = createTorrentManager({
  fetchImpl: async (u, init) => {
    const { res } = await safeFetch(u, init);
    return res;
  },
});
const torHttp = createTorrentHttpBridge();
const SAVED_CFG_PATH = path.join(DATA_DIR, "saved-config.json");
const CUSTOM_REPOS_PATH = path.join(DATA_DIR, "custom-repos.json");
const CUSTOM_MDBLIST_PATH = path.join(DATA_DIR, "custom-mdblist.json");
const TRHUB_SETTINGS_PATH = path.join(__dirname, "..", "trhub", "settings.json");
const CS_REPOS_TXT_PATH = path.join(__dirname, "..", "cs-host", "repos.txt");
const CS_UNRESTRICTED_REPOS_PATH = path.join(__dirname, "..", "cs-host", "unrestricted-repos.txt");

function validateCustomRepoUrl(rawUrl) {
  let s = String(rawUrl || "").trim();
  if (/^stremio:\/\//i.test(s)) s = "https://" + s.slice(10);
  if (!s || s.length > 2048) return { ok: false, error: "URL geçersiz veya çok uzun" };
  let u;
  try { u = new URL(s); } catch { return { ok: false, error: "Geçerli bir HTTPS URL girin" }; }
  if (u.protocol !== "https:") return { ok: false, error: "Yalnızca HTTPS bağlantıları desteklenir" };
  const cleanHost = (u.hostname || "").replace(/^\[|\]$/g, "").toLowerCase();
  if (
    !cleanHost ||
    cleanHost === "localhost" ||
    cleanHost.endsWith(".localhost") ||
    cleanHost.endsWith(".local") ||
    cleanHost.endsWith(".internal") ||
    cleanHost === "metadata" ||
    cleanHost.startsWith("metadata.") ||
    (net.isIP(cleanHost) && isPrivateOrLoopbackIp(cleanHost))
  ) {
    return { ok: false, error: "Yerel/özel ağ adreslerine izin verilmez" };
  }
  return { ok: true, url: u.toString() };
}
async function validateCustomRepoUrlAsync(rawUrl) {
  const syncChk = validateCustomRepoUrl(rawUrl);
  if (!syncChk.ok) return syncChk;
  const okDns = await resolvePublicScraperUrl(syncChk.url);
  if (!okDns) return { ok: false, error: "Alan adı yerel/özel IP adresine çözümlenemez" };
  return syncChk;
}

function parseGitHubRepoUrl(rawUrl) {
  let u;
  try { u = new URL(String(rawUrl || "").trim()); } catch { return null; }
  const host = (u.hostname || "").toLowerCase();
  if (host !== "github.com" && host !== "www.github.com") return null;
  const segs = u.pathname.split("/").filter(Boolean);
  if (segs.length < 2) return null;
  const owner = segs[0];
  const repo = segs[1].replace(/\.git$/i, "");
  if (!owner || !repo || owner.startsWith(".") || repo.startsWith(".")) return null;
  const reserved = new Set(["settings", "orgs", "organizations", "topics", "collections", "marketplace", "explore", "notifications", "sponsors", "login", "signup", "features", "enterprise", "pricing", "about", "site", "search", "issues", "pulls"]);
  if (reserved.has(owner.toLowerCase())) return null;
  if (segs.length === 2) return { kind: "repo", owner, repo, branch: null };
  if ((segs[2] === "blob" || segs[2] === "raw") && segs.length >= 5) {
    const branch = segs[3];
    const filePath = segs.slice(4).join("/");
    return {
      kind: "raw-file",
      owner,
      repo,
      branch,
      rawUrl: `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${filePath}`,
    };
  }
  if (segs[2] === "tree" && segs.length === 4) {
    return { kind: "repo", owner, repo, branch: segs[3] };
  }
  return null;
}

function buildCustomRepoCandidates(rawUrl, type) {
  if (type === "stremio") {
    let u;
    try { u = new URL(String(rawUrl || "").trim()); } catch { return [rawUrl]; }
    const p = u.pathname || "/";
    if (/\/manifest\.json$/i.test(p)) return [u.toString()];
    const out = [];
    if (/\/configure\/?$/i.test(p)) {
      const u1 = new URL(u.toString());
      u1.pathname = p.replace(/\/configure\/?$/i, "/manifest.json");
      out.push(u1.toString());
    }
    const u2 = new URL(u.toString());
    u2.pathname = p.replace(/\/+$/, "") + "/manifest.json";
    if (!out.includes(u2.toString())) out.push(u2.toString());
    if (!out.includes(u.toString())) out.push(u.toString());
    return out;
  }
  const gh = parseGitHubRepoUrl(rawUrl);
  if (!gh) return [rawUrl];
  if (gh.kind === "raw-file") return [gh.rawUrl];
  const base = `https://raw.githubusercontent.com/${gh.owner}/${gh.repo}`;
  if (type === "cs3") {
    const repoBranches = gh.branch ? [gh.branch] : ["main", "master", "builds"];
    const plugBranches = gh.branch ? [gh.branch] : ["builds", "main", "master"];
    return [
      ...repoBranches.map(b => `${base}/${b}/repo.json`),
      ...plugBranches.map(b => `${base}/${b}/plugins.json`),
    ];
  }
  const branches = gh.branch ? [gh.branch] : ["main", "master"];
  return [
    ...branches.map(b => `${base}/${b}/manifest.json`),
    ...branches.map(b => `${base}/${b}/providers.json`),
  ];
}

function extractStremioManifestInfo(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  if (Array.isArray(data.scrapers) || Array.isArray(data.providers) || typeof data.manifestVersion === "number") return null;
  if (typeof data.id !== "string" || !data.id.trim() || typeof data.name !== "string" || !data.name.trim()) return null;
  if (!Array.isArray(data.resources) || !data.resources.length) return null;
  if (!Array.isArray(data.types) || !data.types.length) return null;
  const resources = [];
  let streamResource = null;
  for (const r of data.resources) {
    if (typeof r === "string") {
      const nm = r.trim().toLowerCase();
      if (nm) resources.push(nm);
      if (nm === "stream") streamResource = { name: "stream" };
    } else if (r && typeof r === "object" && typeof r.name === "string") {
      const nm = r.name.trim().toLowerCase();
      if (nm) resources.push(nm);
      if (nm === "stream") streamResource = r;
    }
  }
  const rawTypes = (streamResource && Array.isArray(streamResource.types) && streamResource.types.length)
    ? streamResource.types
    : data.types;
  const types = [...new Set(rawTypes.map(t => String(t || "").trim().toLowerCase()).filter(Boolean))];
  const rawPrefixes = (streamResource && Array.isArray(streamResource.idPrefixes) && streamResource.idPrefixes.length)
    ? streamResource.idPrefixes
    : (Array.isArray(data.idPrefixes) ? data.idPrefixes : []);
  const idPrefixes = [...new Set(rawPrefixes.map(x => String(x || "").trim()).filter(Boolean))].slice(0, 16);
  return {
    id: data.id.trim().slice(0, 120),
    name: data.name.trim().slice(0, 60),
    version: typeof data.version === "string" ? data.version.trim().slice(0, 32) : "",
    resources: [...new Set(resources)],
    hasStream: Boolean(streamResource),
    types,
    idPrefixes,
  };
}

function validateCustomRepoPayload(type, data) {
  if (type === "stremio") {
    const info = extractStremioManifestInfo(data);
    if (!info) return { ok: false, error: "Geçerli bir Stremio eklenti manifest.json dosyası değil" };
    if (!info.hasStream) return { ok: false, error: "Bu Stremio eklentisi akış (stream) desteği sunmuyor" };
    const supportsVod = info.types.some(t => t === "movie" || t === "series" || t === "anime");
    if (!supportsVod) return { ok: false, error: "Bu Stremio eklentisi film veya dizi desteği sunmuyor" };
    return { ok: true, kind: "stremio-manifest", name: info.name, manifestInfo: info };
  }
  if (type === "cs3") {
    if (Array.isArray(data)) {
      if (!data.length) return { ok: false, error: "CS3 plugins.json boş" };
      const hasPlugin = data.some(p => p && typeof p === "object" && (typeof p.url === "string" || typeof p.internalName === "string" || typeof p.name === "string"));
      if (!hasPlugin) return { ok: false, error: "Geçerli CS3 eklenti listesi bulunamadı" };
      return { ok: true, kind: "plugins.json", name: "" };
    }
    if (data && typeof data === "object" && Array.isArray(data.pluginLists) && data.pluginLists.length > 0) {
      return { ok: true, kind: "repo.json", name: typeof data.name === "string" ? data.name.trim().slice(0, 60) : "" };
    }
    return { ok: false, error: "Geçerli bir CS3 repo.json veya plugins.json değil" };
  }
  if (Array.isArray(data)) {
    if (!data.length) return { ok: false, error: "Nuvio providers.json boş" };
    const hasProv = data.some(p => p && typeof p === "object" && (typeof p.url === "string" || typeof p.name === "string" || typeof p.id === "string"));
    if (!hasProv) return { ok: false, error: "Geçerli Nuvio sağlayıcı listesi bulunamadı" };
    return { ok: true, kind: "providers.json", name: "" };
  }
  if (data && typeof data === "object" && (
    Array.isArray(data.scrapers) ||
    Array.isArray(data.providers) ||
    (typeof data.id === "string" && typeof data.name === "string") ||
    typeof data.manifestVersion === "number"
  )) {
    if (extractStremioManifestInfo(data)) {
      return { ok: false, error: "Bu adres bir Stremio eklentisi — üstten Stremio seçeneğini seçip ekleyin" };
    }
    return { ok: true, kind: "manifest.json", name: typeof data.name === "string" ? data.name.trim().slice(0, 60) : "" };
  }
  return { ok: false, error: "Geçerli bir Nuvio manifest.json veya providers.json değil" };
}

async function probeCustomRepoCandidate(candidateUrl, type, fetchImpl, timeoutMs) {
  try {
    const { res, finalUrl } = await fetchImpl(candidateUrl, {
      headers: { "User-Agent": "Lanettirr/1.0", "Accept": "application/json, text/plain, */*" },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res || !res.ok) {
      return { ok: false, status: res ? res.status : 0, error: `HTTP ${res ? res.status : 0}` };
    }
    const txt = await res.text();
    if (!txt || txt.length > 2 * 1024 * 1024) {
      return { ok: false, error: "Depo dosyası boş veya çok büyük" };
    }
    const trimmed = txt.replace(/^\uFEFF/, "").trim();
    if (trimmed.startsWith("<")) {
      return { ok: false, error: "Adres JSON yerine HTML sayfası döndürdü (doğrudan repo.json / manifest.json linki gerekir)" };
    }
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return { ok: false, error: "Adres geçerli bir JSON döndürmedi" };
    }
    const payloadChk = validateCustomRepoPayload(type, parsed);
    if (!payloadChk.ok) return { ok: false, error: payloadChk.error };
    return {
      ok: true,
      url: finalUrl || candidateUrl,
      name: payloadChk.name || "",
      kind: payloadChk.kind,
      ...(payloadChk.manifestInfo ? { manifestInfo: payloadChk.manifestInfo } : {}),
    };
  } catch (e) {
    return { ok: false, error: e && e.name === "TimeoutError" ? "Depo adresine bağlanırken zaman aşımı oldu" : (e && e.message ? e.message : "Depo adresine erişilemedi") };
  }
}

async function resolveAndVerifyCustomRepo(rawUrl, type, opts = {}) {
  const chk = opts.skipDns ? validateCustomRepoUrl(rawUrl) : await validateCustomRepoUrlAsync(rawUrl);
  if (!chk.ok) return chk;
  const fetchImpl = opts.fetchImpl || safeFetch;
  const timeoutMs = Number(opts.timeoutMs) || 8000;
  const gh = parseGitHubRepoUrl(chk.url);
  const candidates = buildCustomRepoCandidates(chk.url, type);

  if (candidates.length === 1) {
    const single = await probeCustomRepoCandidate(candidates[0], type, fetchImpl, timeoutMs);
    if (!single.ok) return { ok: false, error: single.error };
    return {
      ok: true,
      url: single.url,
      originalUrl: chk.url,
      resolved: single.url !== chk.url,
      name: single.name,
      ...(single.manifestInfo ? { manifestInfo: single.manifestInfo } : {}),
    };
  }

  const results = await Promise.all(candidates.map(u => probeCustomRepoCandidate(u, type, fetchImpl, timeoutMs)));
  for (const r of results) {
    if (r.ok) {
      return {
        ok: true,
        url: r.url,
        originalUrl: chk.url,
        resolved: r.url !== chk.url,
        name: r.name,
        ...(r.manifestInfo ? { manifestInfo: r.manifestInfo } : {}),
      };
    }
  }
  if (type === "stremio") {
    const firstErr = results.find(r => r && r.error)?.error;
    return { ok: false, error: firstErr || "Geçerli bir Stremio eklenti manifest.json bulunamadı" };
  }

  if (gh && gh.kind === "repo" && !gh.branch) {
    try {
      const metaUrl = `https://api.github.com/repos/${gh.owner}/${gh.repo}`;
      const { res } = await fetchImpl(metaUrl, {
        headers: { "User-Agent": "Lanettirr/1.0", "Accept": "application/vnd.github+json" },
        signal: AbortSignal.timeout(Math.min(timeoutMs, 5000)),
      });
      if (res && res.ok) {
        const meta = JSON.parse(await res.text());
        const defBranch = meta && typeof meta.default_branch === "string" ? meta.default_branch.trim() : "";
        if (defBranch && !["main", "master", "builds"].includes(defBranch)) {
          const base = `https://raw.githubusercontent.com/${gh.owner}/${gh.repo}/${defBranch}`;
          const extra = type === "cs3"
            ? [`${base}/repo.json`, `${base}/plugins.json`]
            : [`${base}/manifest.json`, `${base}/providers.json`];
          const extraRes = await Promise.all(extra.map(u => probeCustomRepoCandidate(u, type, fetchImpl, timeoutMs)));
          for (const r of extraRes) {
            if (r.ok) {
              return { ok: true, url: r.url, originalUrl: chk.url, resolved: true, name: r.name };
            }
          }
        }
      }
    } catch {}
  }

  const expected = type === "cs3" ? "repo.json veya plugins.json" : "manifest.json veya providers.json";
  return { ok: false, error: `GitHub deposunda geçerli ${expected} bulunamadı` };
}

const CS3_BLOCKED_NAME_RE = /(porn|xham|spank|hentai|uncut|xnxx|xvideo|torrent|magnet|iptv|live[-_ ]?tv|canli[-_ ]?tv|pluto[-_ ]?tv|radio|manga|novel|comic|audiobook|podcast|sports?live|spor(paketi|ts)|trgoals|betmatik|catcast|ardaspor|papazsports|mahsunsports|beyazelma|ailetv|mrc-live|newtvlive)/i;
const CS3_VOD_TVTYPES = new Set(["movie", "tvseries", "anime", "animemovie", "ova", "cartoon", "asiandrama", "documentary"]);
const customRepoHealthCache = new Map();
const CUSTOM_REPO_HEALTH_TTL_MS = 30000;
const CUSTOM_REPO_HEALTH_MAX_ENTRIES = IS_LOW_MEM ? 24 : 64;
function pruneCustomRepoHealthCache(now = Date.now()) {
  for (const [k, v] of customRepoHealthCache.entries()) {
    if (!v || (now - (Number(v.checkedAt) || 0)) >= CUSTOM_REPO_HEALTH_TTL_MS) {
      customRepoHealthCache.delete(k);
    }
  }
}
function setCustomRepoHealthCache(id, entry) {
  if (!id || !entry) return;
  pruneCustomRepoHealthCache();
  customRepoHealthCache.set(id, entry);
  capMap(customRepoHealthCache, CUSTOM_REPO_HEALTH_MAX_ENTRIES);
}
function getCsHostPort() {
  return Number(process.env.CS_PORT || process.env.BB_PORT || 7200) || 7200;
}
function getCsHostBaseUrl() {
  return String(process.env.CS_HOST_URL || process.env.BB_HOST || ("http://127.0.0.1:" + getCsHostPort())).replace(/\/+$/, "");
}

function classifyCs3PluginForHost(p) {
  if (!p || typeof p !== "object") return { compatible: false, reason: "invalid" };
  const name = String(p.internalName || p.name || "").trim();
  const url = String(p.url || "").trim();
  if (!name || !url) return { compatible: false, reason: "invalid" };
  if (Number(p.status === undefined ? 1 : p.status) === 0) return { compatible: false, reason: "disabled" };
  if (CS3_BLOCKED_NAME_RE.test(name)) {
    const isAdult = /(porn|xham|spank|hentai|uncut|xnxx|xvideo)/i.test(name);
    return { compatible: false, reason: isAdult ? "nsfw" : "nonVod" };
  }
  const tv = Array.isArray(p.tvTypes) ? p.tvTypes : [];
  if (tv.length > 0) {
    let hasVod = false;
    for (const rawT of tv) {
      const v = String(rawT || "").trim().toLowerCase();
      if (v === "nsfw") return { compatible: false, reason: "nsfw" };
      if (CS3_VOD_TVTYPES.has(v)) hasVod = true;
    }
    if (!hasVod) return { compatible: false, reason: "nonVod" };
  }
  return { compatible: true, reason: null };
}

function fetchCsHostProviders(timeoutMs = 2500) {
  return new Promise((resolve) => {
    try {
      const tok = getCsHostToken();
      const headers = tok ? { "X-CS-Host-Token": tok } : {};
      const req = http.request({
        host: "127.0.0.1",
        port: getCsHostPort(),
        path: "/providers",
        method: "GET",
        headers,
        timeout: timeoutMs,
      }, (res) => {
        let buf = "";
        res.on("data", (c) => { if (buf.length < 4 * 1024 * 1024) buf += c.toString("utf8"); });
        res.on("end", () => {
          try {
            const arr = JSON.parse(buf);
            resolve(Array.isArray(arr) ? arr : null);
          } catch { resolve(null); }
        });
      });
      req.on("error", () => resolve(null));
      req.on("timeout", () => { req.destroy(); resolve(null); });
      req.end();
    } catch { resolve(null); }
  });
}

async function checkCustomRepoHealth(item, opts = {}) {
  const started = Date.now();
  const type = item && item.type === "cs3" ? "cs3" : (item && item.type === "stremio" ? "stremio" : "nuvio");
  const repoUrl = String((item && item.url) || "").trim();
  const fetchImpl = opts.fetchImpl || safeFetch;
  const timeoutMs = Number(opts.timeoutMs) || 8000;
  const baseResult = {
    id: item && item.id ? item.id : "",
    type,
    url: repoUrl,
    status: "err",
    latencyMs: 0,
    total: 0,
    compatible: 0,
    skipped: 0,
    skipReasons: { nsfw: 0, disabled: 0, nonVod: 0 },
    loaded: 0,
    okCount: 0,
    failCount: 0,
    note: "",
    checkedAt: Date.now(),
  };

  const probe = await probeCustomRepoCandidate(repoUrl, type, fetchImpl, timeoutMs);
  baseResult.latencyMs = Math.max(1, Date.now() - started);
  if (!probe.ok) {
    baseResult.status = "err";
    baseResult.note = probe.error || "Depo erişilemez";
    return baseResult;
  }

  let parsed = null;
  if (!(type === "stremio" && probe.manifestInfo)) {
    try {
      const { res } = await fetchImpl(repoUrl, {
        headers: { "User-Agent": "Lanettirr/1.0", "Accept": "application/json, text/plain, */*" },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res && res.ok) parsed = JSON.parse((await res.text()).replace(/^\uFEFF/, "").trim());
    } catch {}
  }

  if (type === "stremio") {
    const info = probe.manifestInfo || extractStremioManifestInfo(parsed);
    const vodTypes = info ? info.types.filter(t => t === "movie" || t === "series" || t === "anime") : [];
    const cbId = customStremioProviderId(item);
    const pf = providerPerf.get(cbId) || null;
    const hl = providerHealth.get(cbId) || null;
    const coolingDown = Boolean(hl && hl.cooldownUntil && hl.cooldownUntil > Date.now());
    baseResult.total = vodTypes.length || 1;
    baseResult.compatible = vodTypes.length || 1;
    baseResult.loaded = 1;
    baseResult.okCount = pf ? Number(pf.hits || 0) : 0;
    baseResult.failCount = (pf ? Number(pf.timeouts || 0) : 0) + (hl ? Number(hl.fails || 0) : 0);
    baseResult.status = coolingDown ? "warn" : "ok";
    const notes = [];
    if (info && info.version) notes.push("v" + info.version);
    if (vodTypes.length) notes.push(vodTypes.join(", "));
    if (coolingDown) notes.push("Soğumada (" + Math.max(1, Math.ceil((hl.cooldownUntil - Date.now()) / 1000)) + " sn)");
    baseResult.note = notes.join(" · ");
    baseResult.checkedAt = Date.now();
    return baseResult;
  }

  if (type === "cs3") {
    const isUnrestricted = Boolean(item && item.customCatalog);
    let plugins = [];
    if (Array.isArray(parsed)) {
      plugins = parsed;
    } else if (parsed && Array.isArray(parsed.pluginLists)) {
      const lists = parsed.pluginLists.slice(0, 12);
      const settled = await Promise.allSettled(lists.map(async (pl) => {
        const u = String(pl || "").replace(/%s/g, "").trim();
        if (!u) return [];
        const { res } = await fetchImpl(u, {
          headers: { "User-Agent": "Lanettirr/1.0", "Accept": "application/json, text/plain, */*" },
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!res || !res.ok) return [];
        const j = JSON.parse((await res.text()).replace(/^\uFEFF/, "").trim());
        return Array.isArray(j) ? j : [];
      }));
      for (const r of settled) {
        if (r.status === "fulfilled" && Array.isArray(r.value)) plugins.push(...r.value);
      }
    }

    const skipReasons = { nsfw: 0, disabled: 0, nonVod: 0 };
    let compatible = 0;
    const compatNames = new Set();
    for (const p of plugins) {
      if (isUnrestricted) {
        const nm = String((p && (p.internalName || p.name)) || "").trim();
        const u = String((p && p.url) || "").trim();
        const st = Number(p && p.status === undefined ? 1 : (p ? p.status : 0));
        if (nm && u && st !== 0) {
          compatible++;
          compatNames.add(nm.toLowerCase());
        } else if (st === 0) {
          skipReasons.disabled++;
        } else {
          skipReasons.nonVod++;
        }
        continue;
      }
      const c = classifyCs3PluginForHost(p);
      if (c.compatible) {
        compatible++;
        const nm = String(p.internalName || p.name || "").trim().toLowerCase();
        if (nm) compatNames.add(nm);
      } else if (c.reason === "nsfw") skipReasons.nsfw++;
      else if (c.reason === "disabled") skipReasons.disabled++;
      else skipReasons.nonVod++;
    }
    const total = plugins.length;
    const skipped = Math.max(0, total - compatible);
    baseResult.total = total;
    baseResult.compatible = compatible;
    baseResult.skipped = skipped;
    baseResult.skipReasons = skipReasons;

    const hostProviders = opts.csHostProviders !== undefined
      ? opts.csHostProviders
      : await fetchCsHostProviders(2500);
    const csHostUp = Array.isArray(hostProviders);
    if (csHostUp) {
      const matched = hostProviders.filter(hp => {
        if (!hp || typeof hp !== "object") return false;
        if (hp.repoUrl && String(hp.repoUrl).trim() === repoUrl) return true;
        const pn = String(hp.plugin || hp.name || "").trim().toLowerCase();
        return pn && compatNames.has(pn);
      });
      baseResult.loaded = matched.length;
      for (const hp of matched) {
        baseResult.okCount += Number(hp.ok || 0) || 0;
        baseResult.failCount += Number(hp.fail || 0) || 0;
      }
    }

    if (total === 0) {
      baseResult.status = "warn";
      baseResult.note = "Depo içinde eklenti bulunamadı";
    } else if (compatible === 0) {
      const parts = [];
      if (skipReasons.nsfw) parts.push(`Tür filtresi: ${skipReasons.nsfw}`);
      if (skipReasons.nonVod) parts.push(`VOD dışı: ${skipReasons.nonVod}`);
      if (skipReasons.disabled) parts.push(`Pasif: ${skipReasons.disabled}`);
      baseResult.status = "warn";
      baseResult.note = `${total} eklentinin tamamı standart filtreye takıldı (${parts.join(", ")}) — tüm türleri ve özel kataloğu açabilirsiniz`;
    } else if (csHostUp && baseResult.loaded === 0) {
      baseResult.status = "warn";
      baseResult.note = `${compatible} uyumlu eklenti var ama cs-host henüz yüklemedi (senkronizasyon bekleniyor veya eklentiler derlenemedi)`;
    } else {
      baseResult.status = "ok";
      if (skipped > 0) {
        const parts = [];
        if (skipReasons.nsfw) parts.push(`Tür filtresi: ${skipReasons.nsfw}`);
        if (skipReasons.nonVod) parts.push(`VOD dışı: ${skipReasons.nonVod}`);
        if (skipReasons.disabled) parts.push(`Pasif: ${skipReasons.disabled}`);
        baseResult.note = parts.length ? `${skipped} eklenti filtrelendi (${parts.join(", ")})` : "";
      }
    }
    baseResult.checkedAt = Date.now();
    return baseResult;
  }

  // Nuvio repo health
  let list = [];
  if (Array.isArray(parsed)) list = parsed;
  else if (parsed && Array.isArray(parsed.scrapers)) list = parsed.scrapers;
  else if (parsed && Array.isArray(parsed.providers)) list = parsed.providers;
  const total = list.length;
  const compatible = list.filter(x => x && typeof x === "object" && x.disabled !== true && x.enabled !== false).length;
  baseResult.total = total;
  baseResult.compatible = compatible;
  baseResult.skipped = Math.max(0, total - compatible);
  let enabledInHub = true;
  try {
    if (fs.existsSync(TRHUB_SETTINGS_PATH)) {
      const st = JSON.parse(fs.readFileSync(TRHUB_SETTINGS_PATH, "utf8")) || {};
      const nr = Array.isArray(st.nuvioRepos) ? st.nuvioRepos : [];
      const hit = nr.find(r => r && String(r.url || "").trim() === repoUrl);
      enabledInHub = Boolean(hit && hit.enabled !== false);
    }
  } catch {}
  baseResult.loaded = enabledInHub ? compatible : 0;
  if (total === 0) {
    baseResult.status = "warn";
    baseResult.note = "Manifest geçerli ama sağlayıcı listesi boş";
  } else if (!enabledInHub) {
    baseResult.status = "warn";
    baseResult.note = "TR Hub ayarlarında pasif";
  } else {
    baseResult.status = "ok";
  }
  baseResult.checkedAt = Date.now();
  return baseResult;
}

function loadCustomRepos() {
  try {
    if (!fs.existsSync(CUSTOM_REPOS_PATH)) return [];
    const j = JSON.parse(fs.readFileSync(CUSTOM_REPOS_PATH, "utf8"));
    if (!Array.isArray(j)) return [];
    return j.filter(x => x && typeof x.url === "string" && (x.type === "nuvio" || x.type === "cs3" || x.type === "stremio")).slice(0, 50);
  } catch { return []; }
}

function saveCustomRepos(items) {
  const clean = Array.isArray(items) ? items.slice(0, 50) : [];
  writeJsonAtomic(CUSTOM_REPOS_PATH, JSON.stringify(clean, null, 2));
  return clean;
}
const MDBLIST_TTL_MS = 30 * 60 * 1000;
const mdbListCache = new Map();
const mdbListPosterCache = new Map();

function parseMdbListUrl(rawUrl, rawApiKey) {
  const s = String(rawUrl || "").trim();
  if (!s || s.length > 512) return { ok: false, error: "Geçerli bir MDBList adresi girin" };
  let u;
  try { u = new URL(s); } catch { return { ok: false, error: "Geçerli bir HTTPS MDBList linki girin" }; }
  if (u.protocol !== "https:") return { ok: false, error: "Yalnızca HTTPS MDBList bağlantıları desteklenir" };
  const host = (u.hostname || "").toLowerCase();
  const apiKey = String(rawApiKey || u.searchParams.get("apikey") || "").trim().replace(/[^A-Za-z0-9_-]/g, "").slice(0, 128);
  if (host === "mdblist.com" || host === "www.mdblist.com") {
    const m = u.pathname.match(/^\/lists\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)(?:\/json)?\/?$/i);
    if (!m) return { ok: false, error: "Örnek format: https://mdblist.com/lists/kullanici/liste-adi" };
    const user = m[1];
    const slug = m[2];
    return {
      ok: true,
      kind: "public",
      fetchUrl: "https://mdblist.com/lists/" + encodeURIComponent(user) + "/" + encodeURIComponent(slug) + "/json",
      displayUrl: "https://mdblist.com/lists/" + user + "/" + slug,
      defaultName: slug.replace(/[-_]+/g, " ").replace(/\b\w/g, c => c.toUpperCase()).slice(0, 60),
      apiKey: "",
    };
  }
  if (host === "api.mdblist.com") {
    const m = u.pathname.match(/^\/lists\/(\d+)(?:\/items)?\/?$/i);
    if (!m) return { ok: false, error: "Örnek API formatı: https://api.mdblist.com/lists/12345/items" };
    if (!apiKey) return { ok: false, error: "api.mdblist.com adresleri için MDBList API anahtarı gerekir" };
    const lid = m[1];
    return {
      ok: true,
      kind: "api",
      fetchUrl: "https://api.mdblist.com/lists/" + lid + "/items",
      displayUrl: "https://api.mdblist.com/lists/" + lid + "/items",
      defaultName: "MDBList #" + lid,
      apiKey,
    };
  }
  return { ok: false, error: "Yalnızca mdblist.com veya api.mdblist.com bağlantıları kabul edilir" };
}

function loadCustomMdbLists() {
  try {
    if (!fs.existsSync(CUSTOM_MDBLIST_PATH)) return [];
    const j = JSON.parse(fs.readFileSync(CUSTOM_MDBLIST_PATH, "utf8"));
    if (!Array.isArray(j)) return [];
    return j.filter(x => x && typeof x.id === "string" && typeof x.fetchUrl === "string").slice(0, 20);
  } catch { return []; }
}

function saveCustomMdbLists(items) {
  const clean = Array.isArray(items) ? items.slice(0, 20) : [];
  writeJsonAtomic(CUSTOM_MDBLIST_PATH, JSON.stringify(clean, null, 2));
  mdbListCache.clear();
  return clean;
}

function summarizeMdbListForUi(it) {
  return {
    id: it.id,
    name: it.name,
    displayUrl: it.displayUrl || it.fetchUrl,
    kind: it.kind || "public",
    hasApiKey: Boolean(it.apiKey),
    movieCount: Number(it.movieCount || 0) || 0,
    seriesCount: Number(it.seriesCount || 0) || 0,
    addedAt: Number(it.addedAt || 0) || 0,
  };
}

function normalizeMdbListPayload(raw) {
  const movies = [];
  const series = [];
  const pushEntry = (it, forcedType) => {
    if (!it || typeof it !== "object") return;
    if (Number(it.adult) === 1 || it.adult === true) return;
    const mt = forcedType || String(it.mediatype || it.type || "").trim().toLowerCase();
    const isSeries = mt === "show" || mt === "series" || mt === "tv";
    const mediaType = isSeries ? "series" : "movie";
    const imdb = typeof it.imdb_id === "string" && /^tt\d+$/i.test(it.imdb_id.trim()) ? it.imdb_id.trim().toLowerCase() : "";
    const tmdbRaw = it.tmdb_id !== undefined ? it.tmdb_id : it.id;
    const tmdbId = Number.isInteger(Number(tmdbRaw)) && Number(tmdbRaw) > 0 ? Number(tmdbRaw) : 0;
    if (!imdb && !tmdbId) return;
    const title = String(it.title || it.name || "").trim();
    if (!title) return;
    const year = it.release_year ? String(it.release_year).slice(0, 4) : (it.year ? String(it.year).slice(0, 4) : "");
    const obj = {
      id: imdb || ("tmdb:" + tmdbId),
      ...(imdb ? { imdb_id: imdb } : {}),
      ...(tmdbId ? { tmdbId } : {}),
      type: mediaType,
      name: title,
      ...(year ? { releaseInfo: year } : {}),
      ...(typeof it.poster === "string" && /^https?:\/\//i.test(it.poster) ? { poster: it.poster } : {}),
      ...(imdb ? { logo: "https://images.metahub.space/logo/medium/" + imdb + "/img" } : {}),
    };
    if (isSeries) series.push(obj);
    else movies.push(obj);
  };
  if (Array.isArray(raw)) {
    for (const it of raw.slice(0, 1000)) pushEntry(it, "");
  } else if (raw && typeof raw === "object") {
    if (Array.isArray(raw.movies)) for (const it of raw.movies.slice(0, 500)) pushEntry(it, "movie");
    if (Array.isArray(raw.shows)) for (const it of raw.shows.slice(0, 500)) pushEntry(it, "show");
    if (Array.isArray(raw.items)) for (const it of raw.items.slice(0, 1000)) pushEntry(it, "");
  }
  return { movies, series };
}

async function fetchMdbListParsed(entry, opts = {}) {
  const fetchImpl = opts.fetchImpl || safeFetch;
  const timeoutMs = Number(opts.timeoutMs) || 8000;
  const ck = entry.id + "|" + entry.fetchUrl;
  const hit = mdbListCache.get(ck);
  if (!opts.force && hit && (Date.now() - hit.t) < MDBLIST_TTL_MS) return hit.v;
  let targetUrl = entry.fetchUrl;
  if (entry.apiKey && targetUrl.startsWith("https://api.mdblist.com/")) {
    const u = new URL(targetUrl);
    u.searchParams.set("apikey", entry.apiKey);
    targetUrl = u.toString();
  }
  const { res } = await fetchImpl(targetUrl, {
    headers: { "User-Agent": "Lanettirr/1.0", Accept: "application/json" },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res || !res.ok) throw new Error("MDBList HTTP " + (res ? res.status : 0));
  const txt = await res.text();
  if (!txt || txt.length > 4 * 1024 * 1024) throw new Error("MDBList yanıtı boş veya çok büyük");
  const parsed = JSON.parse(txt.replace(/^\uFEFF/, "").trim());
  const norm = normalizeMdbListPayload(parsed);
  mdbListCache.set(ck, { t: Date.now(), v: norm });
  capMap(mdbListCache, 32);
  return norm;
}

function getMdbListCatalogDefs(items, offCat = []) {
  const list = Array.isArray(items) ? items : loadCustomMdbLists();
  const offSet = new Set(Array.isArray(offCat) ? offCat : []);
  const defs = [];
  for (const it of list) {
    if (!it || !it.id) continue;
    const hasM = Number(it.movieCount || 0) > 0 || (Number(it.movieCount || 0) === 0 && Number(it.seriesCount || 0) === 0);
    const hasS = Number(it.seriesCount || 0) > 0;
    const baseName = String(it.name || "MDBList").trim().slice(0, 60);
    if (hasM) {
      const id = "lanettirr_mdblist_" + it.id + "_movie";
      if (!offSet.has(id)) {
        defs.push({
          type: "movie",
          id,
          name: baseName + (hasS ? " (Film)" : ""),
          extra: [{ name: "search", isRequired: false }, { name: "skip", isRequired: false }],
        });
      }
    }
    if (hasS) {
      const id = "lanettirr_mdblist_" + it.id + "_series";
      if (!offSet.has(id)) {
        defs.push({
          type: "series",
          id,
          name: baseName + (hasM ? " (Dizi)" : ""),
          extra: [{ name: "search", isRequired: false }, { name: "skip", isRequired: false }],
        });
      }
    }
  }
  return defs;
}

async function enrichMdbItemPoster(item, tmdbLang) {
  if (item.poster) return item;
  const ck = item.type + "|" + (item.tmdbId || item.id);
  const hit = mdbListPosterCache.get(ck);
  if (hit && (Date.now() - hit.t) < 6 * 60 * 60 * 1000) {
    return Object.assign({}, item, hit.v);
  }
  const tmdbType = item.type === "series" ? "tv" : "movie";
  if (!item.tmdbId) return item;
  for (const key of TMDB_KEYS.filter(Boolean)) {
    try {
      const txt = await httpGet("https://api.themoviedb.org/3/" + tmdbType + "/" + encodeURIComponent(item.tmdbId) + "?api_key=" + key + "&language=" + encodeURIComponent(tmdbLang || "en-US"), {}, 4500, 0);
      const j = safeJson(txt);
      if (j && j.id) {
        const patch = {
          ...(j.poster_path ? { poster: "https://image.tmdb.org/t/p/w500" + j.poster_path } : {}),
          ...(j.backdrop_path ? { background: "https://image.tmdb.org/t/p/w1280" + j.backdrop_path } : {}),
          ...(j.vote_average ? { imdbRating: Number(j.vote_average).toFixed(1) } : {}),
          ...(j.overview ? { description: j.overview } : {}),
        };
        mdbListPosterCache.set(ck, { t: Date.now(), v: patch });
        capMap(mdbListPosterCache, 600);
        return Object.assign({}, item, patch);
      }
    } catch {}
  }
  return item;
}

async function fetchMdbListCatalogMetas(catId, type, extra = {}, opts = {}) {
  const m = String(catId || "").match(/^lanettirr_mdblist_([a-f0-9]+)_(movie|series)$/i);
  if (!m) return { metas: [] };
  const listId = m[1].toLowerCase();
  const targetType = m[2].toLowerCase() === "series" ? "series" : "movie";
  const allLists = Array.isArray(opts.lists) ? opts.lists : loadCustomMdbLists();
  const entry = allLists.find(x => x && String(x.id).toLowerCase() === listId);
  if (!entry) return { metas: [] };
  try {
    const norm = await fetchMdbListParsed(entry, opts);
    let arr = targetType === "series" ? norm.series : norm.movies;
    const q = String(extra.search || "").trim().toLowerCase();
    if (q) arr = arr.filter(x => x.name && x.name.toLowerCase().includes(q));
    const skip = Math.max(0, parseInt(extra.skip || "0", 10) || 0);
    const pageItems = arr.slice(skip, skip + 20);
    const rpdbKey = trCatalog.sanitizeRpdbKey(extra.rpdbKey || "");
    const loc = trCatalog.resolveLocale(extra.langs || ["en"]);
    let enriched;
    if (rpdbKey) {
      enriched = pageItems.map(it => trCatalog.applyRpdbToMetaObj(it, rpdbKey));
    } else if (opts.skipTmdbEnrich) {
      enriched = pageItems;
    } else {
      enriched = await runPool(pageItems, 5, (it) => enrichMdbItemPoster(it, loc.tmdbLang));
    }
    return { metas: enriched };
  } catch {
    return { metas: [] };
  }
}

async function testDebridAccount(provider, rawKey, opts = {}) {
  const prov = String(provider || "").trim().toLowerCase();
  const key = String(rawKey || "").trim().slice(0, 256);
  const VALID_DB = new Set(["realdebrid", "alldebrid", "premiumize", "torbox", "debridlink", "easydebrid", "offcloud", "putio"]);
  if (!VALID_DB.has(prov)) return { ok: false, valid: false, provider: prov, error: "Desteklenmeyen Debrid servisi" };
  if (!key) return { ok: false, valid: false, provider: prov, error: "API anahtarı boş" };
  const fetchImpl = opts.fetchImpl || safeFetch;
  const timeoutMs = Number(opts.timeoutMs) || 7000;
  const started = Date.now();
  const daysFromIso = (v) => {
    if (!v) return null;
    const ts = typeof v === "number" ? (v > 1e12 ? v : v * 1000) : Date.parse(String(v));
    if (!Number.isFinite(ts)) return null;
    return Math.max(0, Math.ceil((ts - Date.now()) / (86400 * 1000)));
  };
  try {
    let url = "";
    let headers = { "User-Agent": "Lanettirr/1.0", Accept: "application/json" };
    if (prov === "realdebrid") {
      url = "https://api.real-debrid.com/rest/1.0/user";
      headers.Authorization = "Bearer " + key;
    } else if (prov === "torbox") {
      url = "https://api.torbox.app/v1/api/user/me";
      headers.Authorization = "Bearer " + key;
    } else if (prov === "alldebrid") {
      url = "https://api.alldebrid.com/v4/user?agent=lanettirr&apikey=" + encodeURIComponent(key);
    } else if (prov === "premiumize") {
      url = "https://www.premiumize.me/api/account/info?apikey=" + encodeURIComponent(key);
    } else if (prov === "debridlink") {
      url = "https://debrid-link.com/api/v2/account/infos";
      headers.Authorization = "Bearer " + key;
    } else if (prov === "easydebrid") {
      url = "https://easydebrid.com/api/v1/user/details";
      headers.Authorization = "Bearer " + key;
    } else if (prov === "offcloud") {
      url = "https://offcloud.com/api/account/stats?key=" + encodeURIComponent(key);
    } else if (prov === "putio") {
      url = "https://api.put.io/v2/account/info";
      headers.Authorization = "Bearer " + key;
    }
    const { res } = await fetchImpl(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
    const latencyMs = Math.max(1, Date.now() - started);
    const txt = res ? await res.text().catch(() => "") : "";
    const j = safeJson(txt);
    if (!res || res.status === 401 || res.status === 403) {
      return { ok: true, valid: false, provider: prov, latencyMs, error: "Geçersiz veya yetkisiz API anahtarı" };
    }
    if (!res.ok || !j) {
      return { ok: true, valid: false, provider: prov, latencyMs, error: "Servis yanıt vermedi (HTTP " + (res ? res.status : 0) + ")" };
    }
    if (prov === "realdebrid") {
      if (j.error || !j.username) return { ok: true, valid: false, provider: prov, latencyMs, error: j.error || "Geçersiz anahtar" };
      const prem = String(j.type || "").toLowerCase() === "premium";
      const daysLeft = j.premium ? Math.ceil(Number(j.premium) / 86400) : daysFromIso(j.expiration);
      return { ok: true, valid: true, provider: prov, premium: prem, daysLeft, username: String(j.username).slice(0, 48), latencyMs };
    }
    if (prov === "torbox") {
      if (j.success === false || !j.data) return { ok: true, valid: false, provider: prov, latencyMs, error: j.detail || "Geçersiz anahtar" };
      const planNum = Number(j.data.plan || 0);
      const daysLeft = daysFromIso(j.data.premium_expires_at);
      return { ok: true, valid: true, provider: prov, premium: planNum > 0, daysLeft, username: String(j.data.email || "").split("@")[0].slice(0, 48), latencyMs };
    }
    if (prov === "alldebrid") {
      if (j.status !== "success" || !j.data || !j.data.user) return { ok: true, valid: false, provider: prov, latencyMs, error: (j.error && j.error.message) || "Geçersiz anahtar" };
      const u = j.data.user;
      return { ok: true, valid: true, provider: prov, premium: Boolean(u.isPremium), daysLeft: daysFromIso(u.premiumUntil), username: String(u.username || "").slice(0, 48), latencyMs };
    }
    if (prov === "premiumize") {
      if (j.status !== "success") return { ok: true, valid: false, provider: prov, latencyMs, error: j.message || "Geçersiz anahtar" };
      const daysLeft = daysFromIso(j.premium_until);
      return { ok: true, valid: true, provider: prov, premium: Boolean(daysLeft === null || daysLeft > 0), daysLeft, username: String(j.customer_id || "").slice(0, 48), latencyMs };
    }
    if (prov === "debridlink") {
      if (!j.success || !j.value) return { ok: true, valid: false, provider: prov, latencyMs, error: j.error || "Geçersiz anahtar" };
      const v = j.value;
      const daysLeft = Number(v.premiumLeft) > 0 ? Math.ceil(Number(v.premiumLeft) / 86400) : 0;
      return { ok: true, valid: true, provider: prov, premium: Number(v.accountType) > 0, daysLeft, username: String(v.username || "").slice(0, 48), latencyMs };
    }
    if (prov === "easydebrid") {
      if (j.error || (!j.id && !j.paid_until)) return { ok: true, valid: false, provider: prov, latencyMs, error: j.error || "Geçersiz anahtar" };
      const daysLeft = daysFromIso(j.paid_until);
      return { ok: true, valid: true, provider: prov, premium: Boolean(daysLeft === null || daysLeft > 0), daysLeft, username: String(j.id || "").slice(0, 48), latencyMs };
    }
    if (prov === "offcloud") {
      if (j.error) return { ok: true, valid: false, provider: prov, latencyMs, error: String(j.error).slice(0, 80) };
      const daysLeft = daysFromIso(j.expirationDate);
      return { ok: true, valid: true, provider: prov, premium: Boolean(daysLeft === null || daysLeft > 0), daysLeft, username: "", latencyMs };
    }
    if (prov === "putio") {
      if (!j.info || !j.info.username) return { ok: true, valid: false, provider: prov, latencyMs, error: j.error_message || "Geçersiz anahtar" };
      const daysLeft = daysFromIso(j.info.plan_expiration_date);
      return { ok: true, valid: true, provider: prov, premium: Boolean(daysLeft === null || daysLeft > 0), daysLeft, username: String(j.info.username).slice(0, 48), latencyMs };
    }
    return { ok: true, valid: false, provider: prov, latencyMs, error: "Bilinmeyen yanıt" };
  } catch (e) {
    return {
      ok: true,
      valid: false,
      provider: prov,
      latencyMs: Math.max(1, Date.now() - started),
      error: e && e.name === "TimeoutError" ? "Bağlantı zaman aşımına uğradı" : (e && e.message ? String(e.message).slice(0, 90) : "Bağlantı hatası"),
    };
  }
}

async function runLiveDiagnosticsProbe(effCfg, opts = {}) {
  const started = Date.now();
  const cfgObj = effCfg || parseConfig(loadSavedConfigStr());
  let mediaType = String(opts.mediaType || "series").toLowerCase() === "movie" ? "movie" : "series";
  let imdbId = /^tt\d+$/i.test(String(opts.imdbId || "").trim()) ? String(opts.imdbId).trim().toLowerCase() : "";
  let season = Math.max(1, parseInt(opts.season || "1", 10) || 1);
  let episode = Math.max(1, parseInt(opts.episode || "1", 10) || 1);
  let label = String(opts.label || "").trim();
  const rawQuery = String(opts.query || "").trim();
  if (!imdbId && rawQuery) {
    if (/^tt\d+$/i.test(rawQuery)) {
      imdbId = rawQuery.toLowerCase();
    } else {
      const searchKind = mediaType === "series" ? "tv" : "movie";
      for (const key of TMDB_KEYS.filter(Boolean)) {
        try {
          const sTxt = await httpGet("https://api.themoviedb.org/3/search/" + searchKind + "?api_key=" + key + "&query=" + encodeURIComponent(rawQuery), {}, 4500, 0);
          const sj = safeJson(sTxt);
          const hit = sj && Array.isArray(sj.results) && sj.results[0];
          if (hit && hit.id) {
            label = String(hit.title || hit.name || rawQuery).slice(0, 60);
            const extTxt = await httpGet("https://api.themoviedb.org/3/" + searchKind + "/" + hit.id + "/external_ids?api_key=" + key, {}, 4500, 0);
            const ej = safeJson(extTxt);
            if (ej && ej.imdb_id) { imdbId = String(ej.imdb_id).toLowerCase(); break; }
          }
        } catch {}
      }
    }
  }
  if (!imdbId) {
    if (mediaType === "movie") { imdbId = "tt1375666"; label = label || "Inception (2010)"; }
    else { imdbId = "tt0903747"; label = label || "Breaking Bad S01E01"; }
  }
  const stId = mediaType === "series" ? (imdbId + ":" + season + ":" + episode) : imdbId;
  const countQuals = (arr) => {
    const out = { total: 0, q4k: 0, q1080: 0, q720: 0, customStremio: 0 };
    for (const s of (Array.isArray(arr) ? arr : [])) {
      if (!s) continue;
      out.total++;
      if (s._customStremio) out.customStremio++;
      const r = s._realRes || detectResolution(s.name) || detectResolution(s.title) || detectResolution(s.quality);
      if (r === "2160p" || r === "4320p") out.q4k++;
      else if (r === "1080p" || r === "1440p") out.q1080++;
      else if (r === "720p") out.q720++;
    }
    return out;
  };
  const dohMode = loadDohModePref();
  const pn = await getMegaPinnedNet();
  const dnsJob = (async () => {
    if (pn && typeof pn.testDohResolver === "function") return await pn.testDohResolver(dohMode, "api.themoviedb.org");
    return { ok: true, mode: dohMode, ms: 1 };
  })();
  const tmdbJob = (async () => {
    const t0 = Date.now();
    try {
      const info = await getTmdbInfo(imdbId, mediaType === "series" ? "tv" : "movie");
      return { ok: Boolean(info && (info.tmdbId || info.title)), ms: Math.max(1, Date.now() - t0), title: info && info.title ? info.title : label };
    } catch (e) {
      return { ok: false, ms: Math.max(1, Date.now() - t0), error: e && e.message ? e.message : "TMDB erişilemedi" };
    }
  })();
  const PROBE_TIMEOUT = Symbol("probe_timeout");
  const trJob = (async () => {
    const t0 = Date.now();
    try {
      const up = await httpGet(HUB_URL + "/providers.json?active=1", {}, 2500, 0).then(Boolean).catch(() => false);
      if (!up) return { ok: false, reachable: false, ms: Math.max(1, Date.now() - t0), total: 0, q4k: 0, q1080: 0, q720: 0, error: "TR Hub servisine ulaşılamıyor" };
      const resList = await raceWithTimeout(
        getStreams(mediaType, stId, ["tr"], 9, cfgObj.disabledRepos, cfgObj.disabledProvs, { fast: true, includeCustomStremio: false }),
        15000,
        PROBE_TIMEOUT
      );
      if (resList === PROBE_TIMEOUT) {
        return { ok: false, reachable: true, timedOut: true, ms: Math.max(1, Date.now() - t0), total: 0, q4k: 0, q1080: 0, q720: 0, customStremio: 0, error: "TR Hub zaman aşımı" };
      }
      const raw = (resList && Array.isArray(resList.all) && resList.all.length) ? resList.all : (Array.isArray(resList) ? resList : []);
      const c = countQuals(raw);
      return { ok: c.total > 0, reachable: true, ms: Math.max(1, Date.now() - t0), ...c };
    } catch (e) {
      return { ok: false, reachable: false, ms: Math.max(1, Date.now() - t0), total: 0, q4k: 0, q1080: 0, q720: 0, error: e && e.message ? e.message : "TR Hub hatası" };
    }
  })();
  const enJob = (async () => {
    const t0 = Date.now();
    try {
      const resList = await raceWithTimeout(
        getStreams(mediaType, stId, ["en"], 8, cfgObj.disabledRepos, cfgObj.disabledProvs, { fast: true, includeCustomStremio: true }),
        14000,
        PROBE_TIMEOUT
      );
      let coolingDown = 0;
      const now = Date.now();
      for (const h of providerHealth.values()) if (h && h.cooldownUntil > now) coolingDown++;
      if (resList === PROBE_TIMEOUT) {
        return { ok: false, timedOut: true, ms: Math.max(1, Date.now() - t0), coolingDown, total: 0, q4k: 0, q1080: 0, q720: 0, customStremio: 0, error: "EN Hub zaman aşımı" };
      }
      const raw = (resList && Array.isArray(resList.all) && resList.all.length) ? resList.all : (Array.isArray(resList) ? resList : []);
      const c = countQuals(raw);
      return { ok: c.total > 0, ms: Math.max(1, Date.now() - t0), coolingDown, ...c };
    } catch (e) {
      return { ok: false, ms: Math.max(1, Date.now() - t0), total: 0, q4k: 0, q1080: 0, q720: 0, customStremio: 0, error: e && e.message ? e.message : "EN Hub hatası" };
    }
  })();
  const torJob = (async () => {
    if (!cfgObj.torOn) return { enabled: false, ok: true, total: 0, q4k: 0, q1080: 0, ms: 0, debrid: Boolean(cfgObj.torDebrid) };
    const t0 = Date.now();
    try {
      const list = await raceWithTimeout(
        torrentMgr.getTorrentStreams({ imdbId, mediaType, season, episode, titleQuery: label, cfg: cfgObj, target: "nuvio", includeMeta: true }),
        9500,
        PROBE_TIMEOUT
      );
      if (list === PROBE_TIMEOUT) {
        return { enabled: true, ok: false, timedOut: true, ms: Math.max(1, Date.now() - t0), total: 0, q4k: 0, q1080: 0, q720: 0, customStremio: 0, debrid: Boolean(cfgObj.torDebrid), error: "Torrent zaman aşımı" };
      }
      const c = countQuals(list);
      return { enabled: true, ok: c.total > 0, ms: Math.max(1, Date.now() - t0), debrid: Boolean(cfgObj.torDebrid), ...c };
    } catch (e) {
      return { enabled: true, ok: false, ms: Math.max(1, Date.now() - t0), total: 0, q4k: 0, q1080: 0, debrid: Boolean(cfgObj.torDebrid), error: e && e.message ? e.message : "Torrent hatası" };
    }
  })();
  const [dnsRes, tmdbRes, trRes, enRes, torRes] = await Promise.all([dnsJob, tmdbJob, trJob, enJob, torJob]);
  const customStremioCount = loadCustomRepos().filter(x => x && x.type === "stremio").length;
  const hints = [];
  if (!dnsRes.ok) hints.push("DNS çözümlemesi başarısız oldu — Ayarlar → Sistem bölümünden Akıllı DNS (Cloudflare / Quad9 DoH) açmayı deneyin.");
  if (!tmdbRes.ok) hints.push("TMDB API yanıt vermedi; internet veya DNS engelini kontrol edin.");
  if (!trRes.reachable) hints.push("TR Hub yerel servisi (7100) yanıt vermiyor — Lanettirr uygulamasını yeniden başlatın.");
  else if (trRes.total === 0) hints.push("TR Hub erişilebilir ancak bu test içeriği için akış dönmedi.");
  if (enRes.total === 0 && dohMode === "off") hints.push("EN Hub boş döndü ve Akıllı DNS (DoH) kapalı — ISS DNS engeli için Cloudflare DoH açmanız önerilir.");
  if (cfgObj.no4k || (cfgObj.quals && !cfgObj.quals.includes("2160p"))) hints.push("Kalite ayarlarında 4K (2160p) kapalı görünüyor.");
  if (cfgObj.noHdr || cfgObj.noDv || cfgObj.noRemux || cfgObj.maxGb > 0) hints.push("Format / boyut filtresi aktif (bazı DV/HDR/Remux veya büyük dosyalar bilinçli gizlenir).");
  if (!hints.length) hints.push("Tüm temel servisler sağlıklı ve akışlar normal dönüyor.");
  return {
    ok: true,
    elapsedMs: Math.max(1, Date.now() - started),
    target: { mediaType, imdbId, stId, label: tmdbRes.title || label || imdbId },
    dohMode,
    checks: {
      dns: dnsRes,
      tmdb: tmdbRes,
      trHub: trRes,
      enHub: enRes,
      torrents: torRes,
      customStremio: { configured: customStremioCount, hits: enRes.customStremio || 0 },
    },
    hints,
  };
}

function syncUnrestrictedReposFile(items) {
  try {
    const list = (Array.isArray(items) ? items : loadCustomRepos())
      .filter(x => x && x.type === "cs3" && x.customCatalog === true && typeof x.url === "string" && x.url.trim())
      .map(x => x.url.trim());
    writeJsonAtomic(CS_UNRESTRICTED_REPOS_PATH, list.length ? (list.join("\n") + "\n") : "");
  } catch (e) {
    console.error("[CUSTOM-REPO-SYNC] unrestricted:", e && e.message ? e.message : e);
  }
}

function getCustomCatalogRepos() {
  return loadCustomRepos().filter(x => x && x.type === "cs3" && x.customCatalog === true && typeof x.url === "string" && x.url.trim());
}

function encodeCustomCatId(providerName, url) {
  const payload = JSON.stringify({ p: String(providerName || ""), u: String(url || "") });
  return "cscat:" + Buffer.from(payload, "utf8").toString("base64url");
}

const customCatItemCache = new Map();
function rememberCustomCatItem(id, info) {
  if (!id || !info) return;
  if (customCatItemCache.size > 500) {
    const firstKey = customCatItemCache.keys().next().value;
    if (firstKey) customCatItemCache.delete(firstKey);
  }
  customCatItemCache.set(id, info);
}

function decodeCustomCatId(rawId) {
  const s = String(rawId || "").trim();
  if (!s.startsWith("cscat:")) return null;
  try {
    const j = JSON.parse(Buffer.from(s.slice(6), "base64url").toString("utf8"));
    if (!j || typeof j.p !== "string" || typeof j.u !== "string" || !j.p || !j.u) return null;
    return { p: j.p, u: j.u };
  } catch { return null; }
}

function callCsHostJson(reqPath, timeoutMs = 9000) {
  return new Promise((resolve) => {
    try {
      const tok = getCsHostToken();
      const headers = tok ? { "X-CS-Host-Token": tok } : {};
      const req = http.request({
        host: "127.0.0.1",
        port: getCsHostPort(),
        path: reqPath,
        method: "GET",
        headers,
        timeout: timeoutMs,
      }, (res) => {
        let buf = "";
        res.on("data", (c) => { if (buf.length < 4 * 1024 * 1024) buf += c.toString("utf8"); });
        res.on("end", () => {
          try { resolve(JSON.parse(buf)); } catch { resolve(null); }
        });
      });
      req.on("error", () => resolve(null));
      req.on("timeout", () => { req.destroy(); resolve(null); });
      req.end();
    } catch { resolve(null); }
  });
}

function getCustomCatalogDefs() {
  if (!getCustomCatalogRepos().length) return [];
  return [{
    type: "movie",
    id: "lanettirr_custom",
    name: "Kütüphane",
    extra: [
      { name: "search", isRequired: false },
      { name: "skip", isRequired: false },
    ],
  }];
}

function customAddonManifest() {
  return {
    id: "community.lanettirr.library",
    version: getLocalVersion(),
    name: "Lanettirr Kütüphane",
    description: "Lanettirr ek kaynak kütüphanesi",
    resources: ["catalog", "meta", "stream"],
    types: ["movie"],
    idPrefixes: ["cscat:"],
    catalogs: getCustomCatalogDefs(),
    behaviorHints: { configurable: false, configurationRequired: false },
  };
}

function extractCsItems(raw) {
  const out = [];
  const pushOne = (it) => {
    if (!it || typeof it !== "object") return;
    const name = String(it.name || it.title || "").trim();
    const url = String(it.url || "").trim();
    if (!name || !url) return;
    const poster = String(it.posterUrl || it.poster || "").trim();
    out.push({ name, url, poster });
  };
  if (Array.isArray(raw)) {
    for (const it of raw) pushOne(it);
  } else if (raw && typeof raw === "object") {
    if (Array.isArray(raw.items)) {
      for (const grp of raw.items) {
        if (grp && Array.isArray(grp.list)) {
          for (const it of grp.list) pushOne(it);
        } else {
          pushOne(grp);
        }
      }
    }
    if (Array.isArray(raw.list)) {
      for (const it of raw.list) pushOne(it);
    }
  }
  return out;
}

function normSearchText(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/ğ/g, "g").replace(/ü/g, "u").replace(/ş/g, "s")
    .replace(/ı/g, "i").replace(/ö/g, "o").replace(/ç/g, "c")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function scoreCustomSearchItem(queryNorm, tokens, item, prov) {
  const titleNorm = normSearchText(item.name);
  const urlNorm = normSearchText(item.url);
  const provNorm = normSearchText(prov);
  let score = 0;
  if (queryNorm && titleNorm.includes(queryNorm)) score += 100;
  let matchedTokens = 0;
  for (const tk of tokens) {
    if (titleNorm.includes(tk)) {
      matchedTokens++;
      score += 25;
    } else if (urlNorm.includes(tk)) {
      matchedTokens++;
      score += 12;
    } else if (provNorm.includes(tk)) {
      matchedTokens++;
      score += 8;
    }
  }
  if (tokens.length > 0 && matchedTokens === tokens.length) score += 50;
  return score;
}

async function getCustomCatalogMetas(extra = {}) {
  if (!getCustomCatalogRepos().length) return { metas: [] };
  const providersList = await fetchCsHostProviders(2500);
  if (!Array.isArray(providersList) || !providersList.length) return { metas: [] };
  const customProvsRaw = [];
  const seenProv = new Set();
  for (const hp of providersList) {
    if (!hp || !hp.customCatalog || !hp.name) continue;
    const nm = String(hp.name).trim();
    if (!nm || seenProv.has(nm)) continue;
    seenProv.add(nm);
    customProvsRaw.push({
      name: nm,
      lang: String(hp.lang || "").toLowerCase(),
      ok: Number(hp.ok || 0) || 0,
      fail: Number(hp.fail || 0) || 0,
    });
  }
  if (!customProvsRaw.length) return { metas: [] };
  const q = String((extra && extra.search) || "").trim();
  const qNorm = normSearchText(q);
  const qTokens = qNorm.split(" ").filter(t => t.length >= 2);
  const skip = Math.max(0, parseInt((extra && extra.skip) || "0", 10) || 0);
  const wantLangs = Array.isArray(extra && extra.langs) ? extra.langs.map(x => String(x || "").toLowerCase()) : [];
  customProvsRaw.sort((a, b) => {
    const aLang = wantLangs.includes(a.lang) ? 1 : 0;
    const bLang = wantLangs.includes(b.lang) ? 1 : 0;
    if (aLang !== bLang) return bLang - aLang;
    const aTok = qTokens.some(t => normSearchText(a.name).includes(t)) ? 1 : 0;
    const bTok = qTokens.some(t => normSearchText(b.name).includes(t)) ? 1 : 0;
    if (aTok !== bTok) return bTok - aTok;
    return (b.ok - b.fail) - (a.ok - a.fail);
  });
  const targetProvs = customProvsRaw.slice(0, q ? 24 : 6).map(x => x.name);
  const deadline = Date.now() + 6500;
  const settled = await Promise.allSettled(targetProvs.map(async (prov) => {
    const ep = q
      ? `/search?p=${encodeURIComponent(prov)}&q=${encodeURIComponent(q)}&dl=${deadline}`
      : `/home?p=${encodeURIComponent(prov)}&dl=${deadline}`;
    const raw = await callCsHostJson(ep, 7000);
    return { prov, items: extractCsItems(raw) };
  }));
  const scored = [];
  const seenIds = new Set();
  for (const r of settled) {
    if (r.status !== "fulfilled" || !r.value) continue;
    const { prov, items } = r.value;
    for (const it of items.slice(0, 15)) {
      const id = encodeCustomCatId(prov, it.url);
      if (seenIds.has(id)) continue;
      seenIds.add(id);
      const score = q ? scoreCustomSearchItem(qNorm, qTokens, it, prov) : 1;
      const meta = { id, type: "movie", name: it.name, description: prov };
      if (it.poster && /^https?:\/\//i.test(it.poster)) meta.poster = it.poster;
      rememberCustomCatItem(id, { name: it.name, poster: meta.poster || "", prov });
      scored.push({ meta, prov, score });
    }
  }
  let picked = scored;
  if (q && qTokens.length > 0) {
    const matched = scored.filter(x => x.score > 0);
    picked = matched.length ? matched : scored;
    picked.sort((a, b) => b.score - a.score);
  }
  const metas = picked.map(x => x.meta);
  return { metas: metas.slice(skip, skip + 60) };
}

async function getCustomCatalogMeta(rawId) {
  const dec = decodeCustomCatId(rawId);
  if (!dec) return { meta: null };
  const cached = customCatItemCache.get(rawId) || null;
  const deadline = Date.now() + 4500;
  const data = await callCsHostJson(`/load?p=${encodeURIComponent(dec.p)}&url=${encodeURIComponent(dec.u)}&dl=${deadline}`, 5000);
  const name = (data && typeof data.name === "string" && data.name.trim())
    ? data.name.trim()
    : ((cached && cached.name) ? cached.name : dec.p);
  const rawPoster = (data && typeof data.posterUrl === "string" && /^https?:\/\//i.test(data.posterUrl))
    ? data.posterUrl
    : ((cached && cached.poster) ? cached.poster : undefined);
  const meta = {
    id: rawId,
    type: "movie",
    name,
    description: (data && typeof data.plot === "string" && data.plot.trim()) ? data.plot.trim() : dec.p,
  };
  if (rawPoster) { meta.poster = rawPoster; meta.background = rawPoster; }
  return { meta };
}

const EMBED_AD_RX = /a-ads|apiguinee|doubleclick|adsterra|exoclick|juicyads|trafficjunky|popads|propeller/i;
async function fetchTextLimited(u, referer, ms) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), ms);
  try {
    const { res } = await safeFetch(u, { headers: ensureBrowserHeaders({ Referer: referer }), signal: ac.signal });
    if (!res.ok) return "";
    return (await res.text()).slice(0, 800000);
  } catch { return ""; } finally { clearTimeout(timer); }
}
// Eklenti link dondurmezse: sayfadaki gomulu (embed) oynaticilari acip dogrudan mp4/m3u8 adreslerini arar.
async function scrapeEmbedLinksFallback(pageUrl) {
  const BS = String.fromCharCode(92);
  const clean = (s) => String(s || "").split(BS + "/").join("/").split("&amp;").join("&");
  const page = clean(await fetchTextLimited(pageUrl, pageUrl, 8000));
  if (!page) return [];
  const frames = [];
  const addFrame = (raw) => {
    let src = String(raw || "").trim();
    if (src.startsWith("//")) src = "https:" + src;
    try { src = new URL(src, pageUrl).href; } catch { return; }
    if (!/^https?:/i.test(src) || EMBED_AD_RX.test(src) || frames.includes(src) || frames.length >= 4) return;
    frames.push(src);
  };
  const frx = /<iframe[^>]+src=["']([^"']+)/gi;
  let fm;
  while ((fm = frx.exec(page))) addFrame(fm[1]);
  const em = /"embedUrl"[ ]*:[ ]*"([^"]+)/i.exec(page);
  if (em) addFrame(em[1]);
  const found = [];
  const seen = new Set();
  await Promise.all(frames.map(async (fu) => {
    const html = clean(await fetchTextLimited(fu, pageUrl, 8000));
    if (!html) return;
    const mrx = /https?:[^"'<> ]+[.](?:mp4|m3u8)[^"'<> ]*/gi;
    let mm;
    while ((mm = mrx.exec(html))) {
      const u = mm[0];
      if (/preview|screenshot|thumb|[.]jpg|[.]png|[.]webp/i.test(u) || seen.has(u)) continue;
      seen.add(u);
      const q = /([0-9]{3,4})p/i.exec(u);
      let ref = pageUrl;
      try { ref = new URL(fu).origin + "/"; } catch {}
      found.push({ url: u, referer: ref, quality: q ? Number(q[1]) : 0, isM3u8: /[.]m3u8/i.test(u), name: "Embed" });
    }
  }));
  return found.slice(0, 6);
}

async function getCustomCatalogStreams(rawId, origin) {
  const dec = decodeCustomCatId(rawId);
  if (!dec) return { streams: [] };
  const loadRes = await callCsHostJson(`/load?p=${encodeURIComponent(dec.p)}&url=${encodeURIComponent(dec.u)}&dl=${Date.now() + 10000}`, 10500);
  let linkData = dec.u;
  if (loadRes && typeof loadRes === "object") {
    if (typeof loadRes.dataUrl === "string" && loadRes.dataUrl.trim()) linkData = loadRes.dataUrl.trim();
    else if (Array.isArray(loadRes.episodes) && loadRes.episodes[0] && typeof loadRes.episodes[0].data === "string" && loadRes.episodes[0].data.trim()) {
      linkData = loadRes.episodes[0].data.trim();
    }
  }
  const linksRes = await callCsHostJson(`/links?p=${encodeURIComponent(dec.p)}&data=${encodeURIComponent(linkData)}&dl=${Date.now() + 14000}`, 14500);
  let rawLinks = linksRes && Array.isArray(linksRes.links) ? linksRes.links : [];
  if (!rawLinks.length && /^https?:/i.test(String(dec.u || ""))) {
    try { rawLinks = await scrapeEmbedLinksFallback(dec.u); } catch { rawLinks = []; }
  }
  const streams = [];
  const seen = new Set();
  for (const lk of rawLinks) {
    if (!lk || typeof lk !== "object") continue;
    const u = String(lk.url || "").trim();
    if (!/^https?:\/\//i.test(u) || seen.has(u)) continue;
    seen.add(u);
    const qVal = Number(lk.quality || 0);
    const qLabel = qVal >= 4320 ? "8K" : qVal >= 2160 ? "4K" : qVal >= 1080 ? "1080p" : qVal >= 720 ? "720p" : qVal >= 480 ? "480p" : "";
    const headers = {};
    if (lk.referer && typeof lk.referer === "string") headers["Referer"] = lk.referer;
    if (lk.headers && typeof lk.headers === "object") {
      for (const [hk, hv] of Object.entries(lk.headers)) {
        if (hk && hv !== undefined && hv !== null) headers[hk] = String(hv);
      }
    }
    if (headers["Referer"]) {
      try {
        const ru = new URL(headers["Referer"]);
        if (!headers["Origin"] && !headers["origin"]) headers["Origin"] = ru.origin;
        if (ru.pathname === "/" && !ru.search && !ru.hash && !/\/$/.test(headers["Referer"])) headers["Referer"] = ru.origin + "/";
      } catch {}
    }
    const needsProxy = Object.keys(headers).length > 0;
    const isHls = Boolean(lk.isM3u8 || String(lk.type || "").toUpperCase() === "M3U8" || isLikelyHlsUrl(u));
    const playUrl = (needsProxy && origin) ? proxyUrl(origin, u, headers, isHls ? "s.m3u8" : "s.mp4") : u;
    const st = {
      name: dec.p + (qLabel ? (" · " + qLabel) : ""),
      title: String(lk.name || lk.source || dec.p),
      url: playUrl,
    };
    if (needsProxy) st.behaviorHints = { notWebReady: true };
    streams.push({ st, rawUrl: u, headers });
  }
  const checked = await Promise.all(streams.map(async (x) => ({ x, ok: await probeCustomStreamAlive(x.rawUrl, x.headers) })));
  return { streams: checked.filter((c) => c.ok).map((c) => c.x.st) };
}

const customStreamProbeCache = new Map();
async function probeCustomStreamAlive(rawUrl, headers) {
  const key = rawUrl + "|" + JSON.stringify(headers || {});
  const hit = customStreamProbeCache.get(key);
  if (hit && Date.now() - hit.t < 60000) return hit.ok;
  let ok = true;
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 6000);
  try {
    const h = { ...ensureBrowserHeaders(headers || {}), Range: "bytes=0-1023" };
    const { res } = await safeFetch(rawUrl, { headers: h, signal: ac.signal });
    const ct = String(res.headers.get("content-type") || "");
    if ([401, 403, 404, 410, 451].includes(res.status)) ok = false;
    else if (res.ok && /text\/html/i.test(ct) && !/m3u8/i.test(rawUrl)) ok = false;
    try { if (res.body) await res.body.cancel(); } catch {}
  } catch {
    ok = true;
  } finally {
    clearTimeout(timer);
  }
  customStreamProbeCache.set(key, { t: Date.now(), ok });
  if (customStreamProbeCache.size > 500) customStreamProbeCache.delete(customStreamProbeCache.keys().next().value);
  return ok;
}

function buildNuvioCustomCatalogJs(origin, prefix) {
  const base = origin + prefix + "/nuvio-repo/custom";
  return [
    "function getCatalog(type, id, extra) {",
    "  return Promise.resolve().then(function() {",
    "    var q = '?type=' + encodeURIComponent(type || 'movie') + '&id=' + encodeURIComponent(id || 'lanettirr_custom');",
    "    if (extra && extra.search) q += '&search=' + encodeURIComponent(extra.search);",
    "    if (extra && extra.skip) q += '&skip=' + encodeURIComponent(extra.skip);",
    "    return fetch(" + JSON.stringify(base + "/catalog") + " + q);",
    "  }).then(function(r) {",
    "    if (!r || !r.ok) return { metas: [] };",
    "    return r.json();",
    "  }).catch(function() { return { metas: [] }; });",
    "}",
    "function getMeta(type, id) {",
    "  return Promise.resolve().then(function() {",
    "    return fetch(" + JSON.stringify(base + "/meta") + " + '?id=' + encodeURIComponent(id || ''));",
    "  }).then(function(r) {",
    "    if (!r || !r.ok) return { meta: null };",
    "    return r.json();",
    "  }).catch(function() { return { meta: null }; });",
    "}",
    "function getStreams(id, mediaType) {",
    "  return Promise.resolve().then(function() {",
    "    var sid = String(id || '');",
    "    if (!/^cscat:/i.test(sid)) return [];",
    "    return fetch(" + JSON.stringify(base + "/stream") + " + '?id=' + encodeURIComponent(sid)).then(function(r) {",
    "      if (!r || !r.ok) return [];",
    "      return r.json().then(function(j) {",
    "        return Array.isArray(j && j.streams) ? j.streams : [];",
    "      });",
    "    });",
    "  }).catch(function() { return []; });",
    "}",
    "if (typeof module !== 'undefined' && module.exports) module.exports = { getCatalog: getCatalog, getMeta: getMeta, getStreams: getStreams };",
    "if (typeof globalThis !== 'undefined') { globalThis.getCatalog = getCatalog; globalThis.getMeta = getMeta; globalThis.getStreams = getStreams; }",
  ].join("\n");
}

function getCsHostToken() {
  const envTok = String(process.env.CS_HOST_TOKEN || "").trim();
  if (envTok) return envTok;
  try { return fs.readFileSync(path.join(__dirname, "..", "cs-host", ".cs-host-token"), "utf8").trim(); } catch { return ""; }
}
function triggerCsHostSync() {
  try {
    const tok = getCsHostToken();
    const headers = tok ? { "X-CS-Host-Token": tok } : {};
    const req = http.request({ host: "127.0.0.1", port: getCsHostPort(), path: "/sync", method: "POST", headers, timeout: 4000 }, (res) => { res.resume(); });
    req.on("error", () => {});
    req.end();
  } catch {}
}

function syncCustomRepoToBackend(type, repoUrl, isAdd) {
  if (type === "nuvio") {
    try {
      let st = {};
      if (fs.existsSync(TRHUB_SETTINGS_PATH)) st = JSON.parse(fs.readFileSync(TRHUB_SETTINGS_PATH, "utf8")) || {};
      const list = Array.isArray(st.nuvioRepos) ? st.nuvioRepos : [];
      const idx = list.findIndex(r => r && String(r.url || "").trim() === repoUrl);
      if (isAdd) {
        if (idx === -1) list.push({ url: repoUrl, enabled: true });
        else list[idx].enabled = true;
      } else if (idx !== -1) {
        list.splice(idx, 1);
      }
      st.nuvioRepos = list;
      writeJsonAtomic(TRHUB_SETTINGS_PATH, JSON.stringify(st, null, 2));
    } catch (e) {
      console.error("[CUSTOM-REPO-SYNC] nuvio:", e && e.message ? e.message : e);
    }
  } else if (type === "cs3") {
    try {
      let lines = fs.existsSync(CS_REPOS_TXT_PATH) ? fs.readFileSync(CS_REPOS_TXT_PATH, "utf8").split(/\r?\n/).map(l => l.trim()).filter(Boolean) : [];
      const norm = l => l.replace(/^#\s*/, "").trim();
      if (isAdd) {
        const idx = lines.findIndex(l => norm(l) === repoUrl);
        if (idx === -1) lines.push(repoUrl);
        else lines[idx] = repoUrl;
      } else {
        lines = lines.filter(l => norm(l) !== repoUrl);
      }
      writeJsonAtomic(CS_REPOS_TXT_PATH, lines.join("\n") + "\n");
      triggerCsHostSync();
    } catch (e) {
      console.error("[CUSTOM-REPO-SYNC] cs3:", e && e.message ? e.message : e);
    }
  }
}
function writeJsonAtomic(filePath, content) {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}.tmp`;
  try {
    fs.writeFileSync(tmpPath, content, "utf8");
    let renamed = false;
    let lastErr = null;
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        fs.renameSync(tmpPath, filePath);
        renamed = true;
        break;
      } catch (err) {
        lastErr = err;
        if (err && (err.code === "EPERM" || err.code === "EBUSY")) {
          if (attempt === 4) {
              try { fs.copyFileSync(tmpPath, filePath); } catch { fs.writeFileSync(filePath, content, "utf8"); }
            try { fs.unlinkSync(tmpPath); } catch {}
            renamed = true;
            break;
          }
          const delayMs = 25 * (attempt + 1);
          try {
            Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, delayMs);
          } catch {
            const waitUntil = Date.now() + delayMs;
            while (Date.now() < waitUntil) {}
          }
          } else if (err && (err.code === "EXDEV" || err.code === "EACCES" || err.code === "EINVAL" || err.code === "ENOSYS")) {
            fs.writeFileSync(filePath, content, "utf8");
            try { fs.unlinkSync(tmpPath); } catch {}
            renamed = true;
            break;
        } else {
          throw err;
        }
      }
    }
    if (!renamed && lastErr) throw lastErr;
  } catch (err) {
    try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch {}
    throw err;
  }
}
let savedCfgMem = null;
let autoUpdateMem = null;
let lanAccessMem = null;
let autoStartMem = null;
let dohModeMem = null;
let dohCustomUrlMem = null;
let lastAutoStartMethod = null;
let lastAutoStartError = null;
const VALID_DOH_MODES = new Set(["off", "cloudflare", "quad9", "google", "custom"]);
function normalizeDohModeLocal(raw) {
  const s = String(raw || "").trim().toLowerCase();
  if (s === "cf" || s === "1.1.1.1") return "cloudflare";
  if (s === "q9" || s === "9.9.9.9") return "quad9";
  if (s === "8.8.8.8") return "google";
  return VALID_DOH_MODES.has(s) ? s : "off";
}
function sanitizeDohCustomUrlLocal(raw) {
  const s = String(raw || "").trim();
  if (!s || s.length > 256) return "";
  let u;
  try { u = new URL(s); } catch { return ""; }
  if (u.protocol !== "https:" || u.username || u.password) return "";
  const host = String(u.hostname || "").replace(/^\[|\]$/g, "").replace(/\.+$/, "").toLowerCase();
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal") || host === "metadata.google.internal" || host === "metadata") return "";
  if (net.isIP(host) && isPrivateOrLoopbackIp(host)) return "";
  u.hash = "";
  return u.href;
}
function isDohEnvLockedLocal() {
  return Boolean(String(process.env.LANETTIRR_DOH || "").trim());
}
function loadDohModePref() {
  const envRaw = String(process.env.LANETTIRR_DOH || "").trim();
  if (envRaw) return normalizeDohModeLocal(envRaw);
  if (dohModeMem !== null) return dohModeMem;
  try {
    const j = readSavedPrefsFile();
    dohModeMem = normalizeDohModeLocal(j && j.dohMode);
    return dohModeMem;
  } catch {
    dohModeMem = "off";
    return "off";
  }
}
function loadDohCustomUrlPref() {
  const envUrl = String(process.env.LANETTIRR_DOH_URL || "").trim();
  if (envUrl) return sanitizeDohCustomUrlLocal(envUrl);
  if (dohCustomUrlMem !== null) return dohCustomUrlMem;
  try {
    const j = readSavedPrefsFile();
    dohCustomUrlMem = sanitizeDohCustomUrlLocal(j && j.dohCustomUrl);
    return dohCustomUrlMem;
  } catch {
    dohCustomUrlMem = "";
    return "";
  }
}
function saveDohModePref(mode, customUrl) {
  const norm = normalizeDohModeLocal(mode);
  const nextUrl = customUrl !== undefined ? sanitizeDohCustomUrlLocal(customUrl) : loadDohCustomUrlPref();
  const cfgStr = loadSavedConfigStr();
  writeSavedPrefsFile({ cfg: cfgStr, dohMode: norm, dohCustomUrl: nextUrl });
  dohModeMem = norm;
  dohCustomUrlMem = nextUrl;
  return norm;
}
async function syncDohModeToPinnedNet(mode, customUrl) {
  const norm = normalizeDohModeLocal(mode !== undefined ? mode : loadDohModePref());
  const cleanUrl = customUrl !== undefined ? sanitizeDohCustomUrlLocal(customUrl) : loadDohCustomUrlPref();
  try {
    const pn = await getMegaPinnedNet();
    if (pn && typeof pn.setDohMode === "function") pn.setDohMode(norm, cleanUrl);
  } catch {}
  return norm;
}
function getDohUiState() {
  return { mode: loadDohModePref(), customUrl: loadDohCustomUrlPref(), envLocked: isDohEnvLockedLocal() };
}
function readSavedPrefsFile() {
  try {
    if (!fs.existsSync(SAVED_CFG_PATH)) return {};
    const j = JSON.parse(fs.readFileSync(SAVED_CFG_PATH, "utf8"));
    return (j && typeof j === "object" && !Array.isArray(j)) ? j : {};
  } catch {
    return {};
  }
}
function writeSavedPrefsFile(patch) {
  const current = readSavedPrefsFile();
  const merged = Object.assign({}, current, (patch && typeof patch === "object") ? patch : {}, { updatedAt: Date.now() });
  writeJsonAtomic(SAVED_CFG_PATH, JSON.stringify(merged, null, 2));
  if (typeof merged.cfg === "string") savedCfgMem = merged.cfg;
  if (typeof merged.autoUpdate === "boolean") autoUpdateMem = merged.autoUpdate;
  if (typeof merged.lanAccess === "boolean") lanAccessMem = merged.lanAccess;
  if (typeof merged.autoStart === "boolean") autoStartMem = merged.autoStart;
  if (typeof merged.dohMode === "string") dohModeMem = normalizeDohModeLocal(merged.dohMode);
  return merged;
}
function loadAutoUpdatePref() {
  if (autoUpdateMem !== null) return autoUpdateMem;
  const envVal = String(process.env.AUTO_UPDATE || "").trim().toLowerCase();
  if (envVal === "0" || envVal === "false" || envVal === "off") { autoUpdateMem = false; return false; }
  try {
    const j = readSavedPrefsFile();
    autoUpdateMem = typeof j?.autoUpdate === "boolean" ? j.autoUpdate : true;
    return autoUpdateMem;
  } catch { autoUpdateMem = true; return true; }
}
function saveAutoUpdatePref(enabled) {
  const val = Boolean(enabled);
  const cfgStr = loadSavedConfigStr();
  writeSavedPrefsFile({ cfg: cfgStr, autoUpdate: val });
  autoUpdateMem = val;
  return val;
}
function loadLanAccessPref() {
  if (ENV_FORCED_HOST) return !isLoopbackBindTarget(ENV_FORCED_HOST);
  if (lanAccessMem !== null) return lanAccessMem;
  const envVal = String(process.env.LAN_ACCESS || process.env.MEGA_LAN_ACCESS || "").trim().toLowerCase();
  if (envVal === "1" || envVal === "true" || envVal === "on") { lanAccessMem = true; return true; }
  if (envVal === "0" || envVal === "false" || envVal === "off") { lanAccessMem = false; return false; }
  try {
    const j = readSavedPrefsFile();
    lanAccessMem = typeof j?.lanAccess === "boolean" ? j.lanAccess : false;
    return lanAccessMem;
  } catch { lanAccessMem = false; return false; }
}
function saveLanAccessPref(enabled) {
  const val = Boolean(enabled);
  writeSavedPrefsFile({ lanAccess: val });
  lanAccessMem = val;
  return val;
}
function loadAutoStartPref() {
  const envState = autoStartMod.parseAutoStartEnv(process.env);
  if (envState.envLocked) return envState.envValue;
  if (!isAndroidApkEnv() && autoStartMem !== null) return autoStartMem;
  try {
    const j = readSavedPrefsFile();
    autoStartMem = typeof j?.autoStart === "boolean" ? j.autoStart : true;
    return autoStartMem;
  } catch { autoStartMem = true; return true; }
}
function saveAutoStartPref(enabled) {
  const val = Boolean(enabled);
  const cfgStr = loadSavedConfigStr();
  writeSavedPrefsFile({ cfg: cfgStr, autoStart: val, autoStartUpdatedAt: Date.now() });
  autoStartMem = val;
  return val;
}
function getAutoStartUiState() {
  return autoStartMod.getAutoStartStateSync({
    enabled: loadAutoStartPref(),
    repoRoot: path.resolve(__dirname, ".."),
    method: lastAutoStartMethod || undefined,
    error: lastAutoStartError || null,
  });
}
async function reconcileAutoStart(opts = {}) {
  if (autoStartMod.shouldSkipOsReconcile(process.env)) {
    return { ok: true, skipped: true };
  }
  const desired = loadAutoStartPref();
  const applied = await autoStartMod.applyAutoStart(
    desired,
    Object.assign({ repoRoot: path.resolve(__dirname, "..") }, opts)
  );
  if (applied && applied.method) lastAutoStartMethod = applied.method;
  lastAutoStartError = applied && applied.ok ? null : ((applied && applied.error) || "Failed to apply auto-start");
  return applied;
}
let currentBindHost = ENV_FORCED_HOST || (loadLanAccessPref() ? '0.0.0.0' : '127.0.0.1');
function getLocalSelfOrigin() {
  const raw = String(currentBindHost || '').trim();
  const clean = raw.replace(/^\[|\]$/g, '');
  if (!clean || clean === '0.0.0.0' || clean === '::' || isLoopbackBindTarget(clean)) {
    return 'http://127.0.0.1:' + PORT;
  }
  const hostPart = clean.includes(':') ? `[${clean}]` : clean;
  return `http://${hostPart}:${PORT}`;
}
function isUiManagedLanOnly() {
  if (ENV_FORCED_HOST) return false;
  if (String(process.env.LANETTIRR_PUBLIC_HOST || '').trim()) return false;
  return currentBindHost === '0.0.0.0' || currentBindHost === '::';
}
function listLanCandidates() {
  const ifaces = (() => { try { return os.networkInterfaces() || {}; } catch { return {}; } })();
  const hardVirtualRe = /vethernet|hyper-v|\bwsl\b|docker|^br-[0-9a-f]|virbr|veth|vmnet|vmware|virtualbox|vbox|hamachi|zerotier|utun|\bwg\d|nordlynx|proton|mullvad|cloudflarewarp|rmnet|ccmni|dummy/i;
  const lanAdapterRe = /^(?:wi-?fi|wlan\d*|wlp\w+|ethernet|eth\d*|en\d+|enp\w+|eno\w+|ap\d*|swlan\d*)/i;
  const hotspotNameRe = /yerel\s+a[gğ]\s+ba[gğ]lant[iı]s[iı]\*|local\s+area\s+connection\*|hotspot/i;
  const raw = [];
  for (const [name, list] of Object.entries(ifaces)) {
    for (const a of list || []) {
      const fam = typeof a.family === 'number' ? a.family : (a.family === 'IPv4' ? 4 : 0);
      if (fam !== 4 || a.internal) continue;
      const ip = String(a.address || '').trim();
      if (!ip || ip.startsWith('127.') || ip.startsWith('0.') || ip.startsWith('169.254.')) continue;
      if (!isPrivateOrLoopbackIpv4(ip)) continue;
      const parts = ip.split('.').map(n => parseInt(n, 10));
      const isCgnat = parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127;
      const isTailscale = /tailscale/i.test(name) || isCgnat;
      const isHotspot = ip === '192.168.137.1' || hotspotNameRe.test(name);
      const isHardVirtual = hardVirtualRe.test(name) || ip === '192.168.56.1';
      let score = 0;
      let kind = 'lan';
      if (isHardVirtual) { score -= 75; kind = 'virtual'; }
      else if (isTailscale) { score += 10; kind = 'vpn'; }
      else if (isHotspot) { score -= 10; kind = 'hotspot'; }
      if (!isHardVirtual && !isTailscale && !isHotspot) {
        if (lanAdapterRe.test(name)) score += 60;
        if (parts[0] === 192 && parts[1] === 168) score += 40;
        else if (parts[0] === 10) score += 30;
        else if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) score += 20;
      }
      raw.push({ ip, iface: String(name || '').trim(), kind, score, isHardVirtual });
    }
  }
  const nonVirt = raw.filter(x => !x.isHardVirtual);
  const pool = nonVirt.length ? nonVirt : raw;
  pool.sort((a, b) => (b.score - a.score) || a.ip.localeCompare(b.ip));
  const seen = new Set();
  const out = [];
  for (const item of pool) {
    if (seen.has(item.ip)) continue;
    seen.add(item.ip);
    out.push({ ip: item.ip, iface: item.iface, kind: item.kind });
  }
  return out;
}
function getNetworkUiState() {
  const ips = listLanCandidates();
  const envLocked = Boolean(ENV_FORCED_HOST);
  const enabled = envLocked ? !isLoopbackBindTarget(ENV_FORCED_HOST) : (currentBindHost === '0.0.0.0' || currentBindHost === '::');
  return {
    enabled,
    prefEnabled: loadLanAccessPref(),
    envLocked,
    bindHost: currentBindHost,
    port: PORT,
    ips,
    primaryIp: ips[0]?.ip || '',
    platform: process.platform,
    isTermux: IS_TERMUX,
    tvLanAdmin: isTvLanAdminEnabled(),
  };
}
function loadSavedConfigStr() {
  if (savedCfgMem !== null) return savedCfgMem;
  try {
    const j = readSavedPrefsFile();
    savedCfgMem = typeof j?.cfg === "string" ? j.cfg : "";
    return savedCfgMem;
  } catch { savedCfgMem = ""; return ""; }
}
function saveConfigStr(cfgStr) {
  const clean = String(cfgStr || "").trim().slice(0, 65536);
  writeSavedPrefsFile({ cfg: clean, autoUpdate: loadAutoUpdatePref() });
  savedCfgMem = clean;
  return clean;
}
const telemetry = createTelemetryManager({
  dataDir: DATA_DIR,
  rootDir: path.resolve(__dirname, ".."),
  getLocalVersion,
  getConfigSummary: () => {
    const c = parseConfig(loadSavedConfigStr());
    return {
      langCount: Array.isArray(c.langs) ? c.langs.length : 0,
      langs: Array.isArray(c.langs) ? c.langs.slice(0, 12) : [],
      quals: Array.isArray(c.quals) ? c.quals.slice(0, 6) : [],
      mixOn: Boolean(c.mixOn),
      mixMode: String(c.mixMode || "mixhub"),
      mixOnly: Boolean(c.mixOnly),
      mixLim: Number.isInteger(c.mixLim) ? c.mixLim : 1,
      mixSync: Boolean(c.mixSync),
      mixTor: Boolean(c.mixTor),
      mixQualScope: c.mixQualScope === "custom" ? "custom" : "all",
      mixQuals: Array.isArray(c.mixQuals) ? c.mixQuals.slice(0, 6) : [],
      failover: Boolean(c.failover),
      failoverAuto: Boolean(c.failoverAuto),
      hubSeq: Boolean(c.hubSeq),
      timeoutSec: Number.isInteger(c.timeoutSec) ? Math.max(10, Math.min(NUVIO_MAX_SCRAPE_SEC, c.timeoutSec)) : DEFAULT_TIMEOUT_SEC,
      autoUpdate: Boolean(loadAutoUpdatePref()),
      lanAccess: Boolean(loadLanAccessPref()),
      autoStart: Boolean(loadAutoStartPref()),
      liveTv: c.liveTv !== false,
      ktOn: c.kickTwitch !== false,
      trCat: Boolean(c.trCat),
      trCatLangs: (c.trCatLangs === "all" || c.trCatLangs === "custom") ? c.trCatLangs : "single",
      trCatLang: String(c.trCatLang || "").slice(0, 12),
      trCatMerge: Boolean(c.trCatMerge),
      torOn: Boolean(c.torOn),
      torMode: (c.torMode === "inline" || c.torMode === "hub") ? c.torMode : "both",
      torDebrid: String(c.torDebrid || "none").slice(0, 24),
      torMinSeed: Number.isFinite(c.torMinSeed) ? c.torMinSeed : 0,
      dubOnly: Boolean(c.dubOnly),
      isTermux: IS_TERMUX,
      isAndroidApk: process.env.IS_ANDROID_APK === "1",
      isLowMem: IS_LOW_MEM,
      disabledRepoCount: Array.isArray(c.off) ? c.off.length : 0,
      disabledProvCount: Array.isArray(c.offp) ? c.offp.length : 0,
      providersLoaded: Array.isArray(providers) ? providers.length : 0,
    };
  },
  readSavedPrefs: readSavedPrefsFile,
  writeSavedPrefs: writeSavedPrefsFile,
});
if (typeof MUXER.setDiagHook === 'function') {
  MUXER.setDiagHook((ev) => telemetry.recordDiagEvent(ev));
}
function slugRepo(s) { return String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, ""); }
function enRepoSlugFromFilename(fn) {
  const parts = String(fn || "").split("/");
  const key = parts[2] === "raw.githubusercontent.com" && parts[3] && parts[4] ? (parts[3] + "/" + parts[4]) : (parts[2] || "other");
  return { key, id: "en_" + slugRepo(key) };
}
const EN_REPO_LABELS = {
  "D3adlyRocket/All-in-One-Nuvio": "All-in-One Nuvio",
  "A2R14N/nuvio-providers": "A2R14N Providers",
  "rareanimeaddon-blip/Nuvio-plugins": "RareAnime / Nuvio Plugins",
  "KhooLy/nuvio-providers": "KhooLy Providers",
  "itsmeadarsh2008/Streamline": "Streamline",
  "yoruix/nuvio-providers": "Yoru's Repo",
  "michat88/nuvio-providers": "Michat88",
  "hihihihihiiray/nuvio-plugins": "Ray's Plugins",
  "PirateZoro9/asura-providers": "Asura Synthesis",
  "flix-dlp/All-in-One-Nuvio": "Flix-DLP (Net77)",
  "Wiojelt/Nuvio-Addons": "Wiojelt Addons",
  "phuanh004/direct-streams-providers": "Direct Streams EN",
  "Wiojelt/WioCinema": "WioCinema",
  "TheARCreactorGUY/Plugins": "ARCreactor Plugins",
  "kotlinsyd/PlugX": "PlugX",
  "justemir84/nuvio-dexter-plugin": "Justemir84 (Dexter)",
  "Dazaike/nuvio-yosu": "Yosu (EN)",
  "justemir84/justiesel-84": "Justelemir (EN)",
  "st.111477.xyz": "111477 (4K HTTP)",
};
let trHubGroupsCache = null;
const trHubGroupsInflight = new Map();
async function fetchTrHubGroups() {
  if (trHubGroupsCache && Date.now() - trHubGroupsCache.t < (trHubGroupsCache.ttl || 300000)) return trHubGroupsCache.v;
  return singleflight(trHubGroupsInflight, "trhub_groups", async () => {
    if (trHubGroupsCache && Date.now() - trHubGroupsCache.t < (trHubGroupsCache.ttl || 300000)) return trHubGroupsCache.v;
    try {
      const cs3Map = new Map(), nuvioMap = new Map();
      const nuvioRepoMap = new Map();
      let cs3RepoCount = 0, nuvioRepoCount = 0;
      let loadedFromJson = false;
      try {
        const rawJson = await httpGet(HUB_URL + "/providers.json?active=1", {}, 5000, 0);
        const parsed = JSON.parse(rawJson);
        if (parsed && Array.isArray(parsed.cs3) && Array.isArray(parsed.nuvio)) {
          for (const item of parsed.cs3) {
            const name = String(item?.name || "").trim();
            const sl = slugRepo(name);
            if (sl && !cs3Map.has(sl)) cs3Map.set(sl, { id: "tr_cs3:" + sl, slug: sl, name });
          }
          for (const item of parsed.nuvio) {
            const name = String(item?.name || "").trim();
            const sl = slugRepo(name);
            if (!sl) continue;
            const entry = { id: "tr_nuvio:" + sl, slug: sl, name };
            if (!nuvioMap.has(sl)) nuvioMap.set(sl, entry);
            const rUrl = String(item?.repoUrl || "").trim();
            const ghM = rUrl.match(/raw\.githubusercontent\.com\/([^/]+\/[^/]+)/i) || rUrl.match(/github\.com\/([^/]+\/[^/]+)/i);
            let rKey = ghM ? ghM[1] : "";
            if (!rKey && rUrl) {
              try { rKey = new URL(rUrl).hostname.replace(/^www\./i, ""); } catch {}
            }
            if (!rKey) rKey = "nuvio-tr";
            const rid = "tr_nuvio_" + slugRepo(rKey);
            let rg = nuvioRepoMap.get(rid);
            if (!rg) {
              const shortName = rKey.includes("/") ? rKey.split("/")[1] : rKey;
              rg = { id: rid, key: rKey, name: shortName, items: [], slugSet: new Set() };
              nuvioRepoMap.set(rid, rg);
            }
            if (!rg.slugSet.has(sl)) {
              rg.slugSet.add(sl);
              rg.items.push(entry);
            }
          }
          cs3RepoCount = Number(parsed.cs3RepoCount || 0) || 0;
          nuvioRepoCount = Number(parsed.nuvioRepoCount || 0) || 0;
          loadedFromJson = true;
        }
      } catch {}
      if (!loadedFromJson) {
      const html = await httpGet(HUB_URL + "/", {}, 5000, 0);
      const q = String.fromCharCode(34);
      const parts = html.split("<h3>").slice(1);
      const unesc = s => String(s || "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, q).trim();
      for (const part of parts) {
        const title = (part.split("</h3>")[0] || "").trim();
        const body = part.split("</div>")[0] || "";
        const vals = body.split("name=" + q + "prov" + q + " value=" + q).slice(1).filter(x => (x.split(">")[0] || "").includes("checked")).map(x => unesc(x.split(q)[0])).filter(Boolean);
        if (!vals.length) continue;
        const isCs3 = /cloudstream|cs3/i.test(title);
        const target = isCs3 ? cs3Map : nuvioMap;
        const pref = isCs3 ? "tr_cs3:" : "tr_nuvio:";
        for (const name of vals) {
          const sl = slugRepo(name);
          if (sl && !target.has(sl)) target.set(sl, { id: pref + sl, slug: sl, name });
        }
      }
      }
      const cs3 = [...cs3Map.values()].sort((a, b) => a.name.localeCompare(b.name, "tr"));
      const nuvio = [...nuvioMap.values()].sort((a, b) => a.name.localeCompare(b.name, "tr"));
      const cs3Repos = [];
      try {
        const reposTxtPath = path.resolve(__dirname, "..", "cs-host", "repos.txt");
        if (fs.existsSync(reposTxtPath)) {
          const rUrls = fs.readFileSync(reposTxtPath, "utf8").split(/\r?\n/).map(x => x.trim()).filter(x => x && !x.startsWith("#") && /^https?:\/\//i.test(x));
          const cs3SlugToEntry = new Map();
          for (const it of cs3) cs3SlugToEntry.set(it.slug, it);
          const resolvedCs3 = await Promise.all(rUrls.map(async (rUrl) => {
            const ghM = rUrl.match(/raw\.githubusercontent\.com\/([^/]+\/[^/]+)/i) || rUrl.match(/github\.com\/([^/]+\/[^/]+)/i);
            let rKey = ghM ? ghM[1] : "";
            if (!rKey) { try { rKey = new URL(rUrl).hostname.replace(/^www\./i, ""); } catch {} }
            if (!rKey) return null;
            const shortName = rKey.includes("/") ? rKey.split("/")[1] : rKey;
            const rid = "tr_cs3_" + slugRepo(rKey);
            const items = [];
            const slugSet = new Set();
            try {
              const rj = JSON.parse(await httpGet(rUrl, {}, 5000, 0));
              const lists = Array.isArray(rj?.pluginLists) ? rj.pluginLists : (Array.isArray(rj) ? [rUrl] : []);
              const plArrays = await Promise.all(lists.slice(0, 4).map(async (lu) => {
                try {
                  if (lu === rUrl && Array.isArray(rj)) return rj;
                  const absLu = new URL(lu, rUrl).toString();
                  const pj = JSON.parse(await httpGet(absLu, {}, 5000, 0));
                  return Array.isArray(pj) ? pj : [];
                } catch { return []; }
              }));
              for (const arr of plArrays) {
                for (const p of arr) {
                  const nm = String(p?.name || p?.internalName || "").trim();
                  const sl = slugRepo(nm);
                  if (!sl || slugSet.has(sl)) continue;
                  const activeEntry = cs3SlugToEntry.get(sl);
                  if (activeEntry) {
                    slugSet.add(sl);
                    items.push(activeEntry);
                  }
                }
              }
            } catch {}
            if (!items.length) return null;
            items.sort((a, b) => a.name.localeCompare(b.name, "tr"));
            return {
              id: rid,
              key: rKey,
              name: shortName,
              sub: rKey + " · CS3 · " + items.length + " kaynak",
              count: items.length,
              items,
              slugSet,
            };
          }));
          for (const it of resolvedCs3) if (it) cs3Repos.push(it);
          cs3Repos.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "tr"));
        }
      } catch {}
      const nuvioRepos = [...nuvioRepoMap.values()].map(rg => ({
        id: rg.id,
        key: rg.key,
        name: rg.name,
        sub: rg.key + " · Nuvio · " + rg.items.length + " kaynak",
        count: rg.items.length,
        items: rg.items.slice().sort((a, b) => a.name.localeCompare(b.name, "tr")),
        slugSet: rg.slugSet,
      })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "tr"));
      const v = { cs3, nuvio, cs3Repos, nuvioRepos, cs3Set: new Set(cs3Map.keys()), nuvioSet: new Set(nuvioMap.keys()), cs3RepoCount, nuvioRepoCount };
      trHubGroupsCache = { t: Date.now(), ttl: 300000, v };
      return v;
    } catch {
      const empty = { cs3: [], nuvio: [], cs3Repos: [], nuvioRepos: [], cs3Set: new Set(), nuvioSet: new Set(), cs3RepoCount: 0, nuvioRepoCount: 0 };
      trHubGroupsCache = { t: Date.now(), ttl: 20000, v: empty };
      return empty;
    }
  });
}
const CS_HOST_URL = getCsHostBaseUrl();
function csRepoId(code, name) { return String(code || "").toLowerCase() + "_cs3_" + slugRepo(name); }
function cs3NormBaseLang(raw) {
  const s = String(raw || "").trim().toLowerCase().replace(/_/g, "-");
  if (!s || s === "none" || s === "multi" || s === "all") return "";
  if (s === "mx" || s === "lat" || s === "la" || s === "latam" || s.startsWith("es-")) return "es";
  if (s === "br" || s.startsWith("pt-")) return "pt";
  if (s === "cn" || s === "tw" || s === "hk" || s === "yue" || s.startsWith("zh-")) return "zh";
  if (s === "gb" || s === "uk" || s === "us" || s.startsWith("en-")) return "en";
  const map = { jp: "ja", kr: "ko", ua: "uk", gr: "el", cz: "cs", dk: "da", se: "sv", nb: "no", nn: "no", ir: "fa", vn: "vi", ph: "tl" };
  if (map[s]) return map[s];
  return s.split("-")[0];
}
function cs3LangMatches(pluginLang, wantLang, repoTotal) {
  const wb = cs3NormBaseLang(wantLang);
  if (!wb) return false;
  const pb = cs3NormBaseLang(pluginLang);
  if (pb) return pb === wb;
  return repoTotal > 0 && repoTotal <= 20;
}
function cs3IsVodPlugin(p) {
  const name = String(p?.internalName || p?.name || "").trim();
  if (!name || !p?.url || p.status === 0) return false;
  if (/(porn|xham|spank|hentai|uncut|xnxx|xvideo|torrent|magnet|iptv|live[-_ ]?tv|pluto[-_ ]?tv|radio|manga|novel|comic|audiobook|podcast|sports?live)/i.test(name)) return false;
  const tv = Array.isArray(p.tvTypes) ? p.tvTypes : [];
  if (tv.length) {
    let hasVod = false;
    for (const t of tv) {
      const v = String(t || "").toLowerCase();
      if (v === "nsfw") return false;
      if (v === "movie" || v === "tvseries" || v === "anime" || v === "animemovie" || v === "ova" || v === "cartoon" || v === "asiandrama" || v === "documentary") hasVod = true;
    }
    if (!hasVod) return false;
  }
  return true;
}
async function fetchCs3RepoPlugins(repoUrl, timeoutMs = 12000) {
  const root = await fetchManifestJson(repoUrl, timeoutMs);
  if (!root) return [];
  if (Array.isArray(root)) return root;
  const lists = Array.isArray(root.pluginLists) ? root.pluginLists : [];
  if (!lists.length) return [];
  const settled = await Promise.allSettled(lists.map(pl => fetchManifestJson(String(pl || "").replace(/%s/g, ""), timeoutMs)));
  const out = [];
  for (const r of settled) if (r.status === "fulfilled" && Array.isArray(r.value)) out.push(...r.value);
  return out;
}
async function buildRepoCatalog() {
  const trG = await fetchTrHubGroups();
  const out = {};
  for (const [code, def] of Object.entries(LANG_CATALOG)) {
    if (code === "tr") {
      const trCards = [];
      if (Array.isArray(trG.cs3Repos) && trG.cs3Repos.length) {
        for (const cr of trG.cs3Repos) {
          trCards.push({ id: cr.id, name: cr.name, sub: cr.sub, count: cr.count });
        }
      } else {
        trCards.push({ id: "tr_cs3", name: "CloudStream (CS3)", sub: (trG.cs3.length || 211) + " kaynak · " + (trG.cs3RepoCount || 16) + " CS3 repo", count: trG.cs3.length });
      }
      if (Array.isArray(trG.nuvioRepos) && trG.nuvioRepos.length) {
        for (const nr of trG.nuvioRepos) {
          trCards.push({ id: nr.id, name: nr.name, sub: nr.sub, count: nr.count });
        }
      } else {
        trCards.push({ id: "tr_nuvio", name: "Nuvio TR Depoları", sub: (trG.nuvio.length || 245) + " kaynak · " + (trG.nuvioRepoCount || 12) + " Nuvio repo", count: trG.nuvio.length });
      }
      trCards.sort((a, b) => (b.count || 0) - (a.count || 0) || a.name.localeCompare(b.name, "tr"));
      out.tr = trCards;
    } else if (code === "en") {
      const counts = new Map();
      for (const p of (providers || [])) {
        if (p.meta?.id === "trhub" || !p._repoId || !p._repoId.startsWith("en_")) continue;
        const cur = counts.get(p._repoId) || { id: p._repoId, key: p._repoKey || p._repoId, count: 0 };
        cur.count++;
        counts.set(p._repoId, cur);
      }
      if (counts.size > 0) {
        out.en = [...counts.values()].sort((a, b) => b.count - a.count).map(x => ({
          id: x.id,
          name: EN_REPO_LABELS[x.key] || x.key,
          sub: x.key + " · " + x.count + " kaynak",
          count: x.count,
        }));
      } else {
        out.en = Object.entries(EN_REPO_LABELS).map(([k, lbl]) => ({ id: "en_" + slugRepo(k), name: lbl, sub: k }));
      }
      const customStremioItems = loadCustomRepos().filter(x => x && x.type === "stremio");
      if (customStremioItems.length) {
        out.en.push({
          id: "en_custom_stremio",
          name: "Özel Stremio Eklentileri",
          sub: customStremioItems.length + " özel Stremio eklentisi",
          count: customStremioItems.length,
        });
      }
    } else if (code === "fa") {
      out.fa = [{ id: "fa_persian", name: "PersianStremio", sub: "Dahili sağlayıcı", count: 1 }];
    } else if (code === "th") {
      out.th = [{ id: "th_kisskh", name: "Kisskh", sub: "Dahili sağlayıcı", count: 1 }];
    } else if (Array.isArray(def.repos) && def.repos.length) {
      out[code] = def.repos.map(r => ({
        id: code + "_" + slugRepo(r.name),
        name: r.name,
        sub: (r.url || "").replace(/^https?:\/\/raw\.githubusercontent\.com\//i, "").split("/").slice(0, 2).join("/") || "Nuvio Repo",
      }));
    } else if (def.kind === "enhub_subset") {
      const matched = (providers || []).filter(p => p.meta?.id !== "trhub" && scraperMatchesLangStrict(p.meta, code));
      out[code] = [{
        id: code + "_enhub",
        name: "EN Hub · " + def.name,
        sub: matched.length ? (matched.length + " çoklu-dil sağlayıcı") : (def.note || "Çoklu-dil / Çapraz ses"),
        count: matched.length,
      }];
    }
    if (code !== "tr" && Array.isArray(def.cs3Repos) && def.cs3Repos.length) {
      if (!Array.isArray(out[code])) out[code] = [];
      for (const r of def.cs3Repos) {
        const subPath = (r.url || "").replace(/^https?:\/\/raw\.githubusercontent\.com\//i, "").split("/").slice(0, 2).join("/") || "CS3 Repo";
        out[code].push({
          id: csRepoId(code, r.name),
          name: r.name,
          sub: "CloudStream (CS3) · " + subPath,
        });
      }
    }
  }
  return out;
}
const repoSourcesCache = new Map();
const repoSourcesInflight = new Map();
const manifestUrlCache = new Map();
const manifestUrlInflight = new Map();
const MANIFEST_CACHE_TTL_MS = 15 * 60 * 1000;
async function fetchManifestJson(url, timeoutMs = 15000) {
  const u = String(url || "").trim();
  if (!u) return null;
  const hit = manifestUrlCache.get(u);
  if (hit && Date.now() - hit.t < MANIFEST_CACHE_TTL_MS) return hit.parsed;
  return singleflight(manifestUrlInflight, u, async () => {
    const hit2 = manifestUrlCache.get(u);
    if (hit2 && Date.now() - hit2.t < MANIFEST_CACHE_TTL_MS) return hit2.parsed;
    const txt = await httpGet(u, {}, timeoutMs, 0);
    const parsed = safeJson(txt);
    if (parsed) {
      manifestUrlCache.set(u, { t: Date.now(), parsed });
      capMap(manifestUrlCache, 100);
    }
    return parsed;
  });
}
async function getSourcesForRepo(code, repoId) {
  const c = String(code || "").toLowerCase();
  const rid = String(repoId || "").toLowerCase();
  if (c === "tr") {
    const trG = await fetchTrHubGroups();
    if (rid === "tr_cs3") return trG.cs3.map(x => ({ id: x.id, name: x.name }));
    if (rid === "tr_nuvio") return trG.nuvio.map(x => ({ id: x.id, name: x.name }));
    const cr = (trG.cs3Repos || []).find(x => x.id === rid);
    if (cr) return cr.items.map(x => ({ id: x.id, name: x.name }));
    const nr = (trG.nuvioRepos || []).find(x => x.id === rid);
    if (nr) return nr.items.map(x => ({ id: x.id, name: x.name }));
    return [];
  }
  const csDef = LANG_CATALOG[c];
  const csRepoObj = csDef && Array.isArray(csDef.cs3Repos) ? csDef.cs3Repos.find(r => csRepoId(c, r.name) === rid) : null;
  if (csRepoObj && csRepoObj.url) {
    const ckCs = c + "|" + rid;
    const hitCs = repoSourcesCache.get(ckCs);
    if (hitCs && Date.now() - hitCs.t < 600000) return hitCs.v;
    return singleflight(repoSourcesInflight, ckCs, async () => {
      const hitCs2 = repoSourcesCache.get(ckCs);
      if (hitCs2 && Date.now() - hitCs2.t < 600000) return hitCs2.v;
      try {
        const list = await fetchCs3RepoPlugins(csRepoObj.url, 12000);
        const out = [];
        const seen = new Set();
        for (const entry of list) {
          if (!cs3IsVodPlugin(entry) || !cs3LangMatches(entry.language, c, list.length)) continue;
          const pname = String(entry.name || entry.internalName || "").trim();
          const sid = "p:" + slugRepo(entry.internalName || pname);
          if (!sid || seen.has(sid)) continue;
          seen.add(sid);
          out.push({ id: sid, name: pname });
        }
        out.sort((a, b) => a.name.localeCompare(b.name));
        repoSourcesCache.set(ckCs, { t: Date.now(), v: out });
        capMap(repoSourcesCache, 100);
        return out;
      } catch { return []; }
    });
  }
  if (c === "en") {
    if (rid === "en_custom_stremio") {
      return loadCustomRepos()
        .filter(x => x && x.type === "stremio")
        .map(x => ({ id: "p:" + slugRepo(customStremioProviderId(x)), name: String(x.name || x.url || "Stremio") }))
        .sort((a, b) => a.name.localeCompare(b.name));
    }
    await ensureProviders();
    return (providers || []).filter(p => p._repoId === rid).map(p => ({ id: "p:" + slugRepo(p.meta?.id || p.meta?.name), name: String(p.meta?.name || p.meta?.id || "") })).sort((a, b) => a.name.localeCompare(b.name));
  }
  if (c === "fa") return [{ id: "p:persianstremio", name: "PersianStremio" }];
  if (c === "th") return [{ id: "p:kisskh", name: "Kisskh" }];
  const ck = c + "|" + rid;
  const hit = repoSourcesCache.get(ck);
  if (hit && Date.now() - hit.t < 600000) return hit.v;
  return singleflight(repoSourcesInflight, ck, async () => {
    const hit2 = repoSourcesCache.get(ck);
    if (hit2 && Date.now() - hit2.t < 600000) return hit2.v;
    const def = LANG_CATALOG[c];
    const repoObj = def && Array.isArray(def.repos) ? def.repos.find(r => (c + "_" + slugRepo(r.name)) === rid) : null;
    if (!repoObj || !repoObj.url) return [];
    try {
      const parsed = await fetchManifestJson(repoObj.url, 12000);
      const list = Array.isArray(parsed) ? parsed : (parsed?.scrapers || []);
      const out = [];
      const seen = new Set();
      for (const entry of list) {
        if (!entry || entry.enabled === false || !entry.filename) continue;
        if (isTorrentScraper(entry) || isNonVodScraper(entry) || !scraperMatchesLang(entry, c)) continue;
        const sid = "p:" + slugRepo(entry.id || entry.name);
        if (!sid || seen.has(sid)) continue;
        seen.add(sid);
        out.push({ id: sid, name: String(entry.name || entry.id || "") });
      }
      out.sort((a, b) => a.name.localeCompare(b.name));
      repoSourcesCache.set(ck, { t: Date.now(), v: out });
      capMap(repoSourcesCache, 100);
      return out;
    } catch { return []; }
  });
}
const TORRENT_SCRAPER_RE = /(?:\b(?:torrentio|yts|torrastream|filmestorrent|baixar.?filmes.?via.?torrent|ultra.?torrent|cpasbien|1337x|piratebay|eztv|nyaa|usenet|kickass|rarbg)\b|(?<!no)torrent)/i;
function isTorrentScraper(meta) { return TORRENT_SCRAPER_RE.test(String(meta?.id || "") + " " + String(meta?.name || "")); }
function isTorrentStream(s) { const u = String(s?.url || ""); return !/^https?:\/\//i.test(u) || /^magnet:/i.test(u) || /\.torrent(\?|$)/i.test(u) || (s?.infoHash && !u); }
const NON_VOD_SCRAPER_RE = /\b(iptv|iptvde|live[- ]?tv|pluto\s*tv|plutotv|welt\s*tv|mediaccc|live\s*channels?|tv\s*channels?|radio)\b|^welt$/i;
function isNonVodScraper(meta) {
  const id = String(meta?.id || "").trim();
  const name = String(meta?.name || "").trim();
  const desc = String(meta?.description || "").trim();
  return NON_VOD_SCRAPER_RE.test(id) || NON_VOD_SCRAPER_RE.test(name) || /\b(live[- ]?tv|iptv)\b/i.test(desc);
}
function isLiveStream(s, rawName, rawTitle) {
  const txt = `${rawName || ""} ${rawTitle || ""}`;
  const u = String(s?.url || "");
  if (/[\u2022\u00b7|]\s*live\b|\blive\s*tv\b|\biptv\b|\b(welt\s*tv|ard\s*das\s*erste|zdf\s*live|tagesschau24)\b/i.test(txt)) return true;
  if (/\/hls\/live\//i.test(u)) return true;
  return false;
}
const LANG_ALIAS = {
  tr:"tr", tur:"tr", turkish:"tr",
  en:"en", eng:"en", english:"en", multi:"en", "en-us":"en", "en-gb":"en", "en-uk":"en", en_us:"en", en_uk:"en",
  es:"es", spa:"es", spanish:"es", lat:"es", latino:"es", latam:"es", mx:"es", "es-es":"es", "es-la":"es", "es-419":"es", es_es:"es", es_la:"es",
  pt:"pt", por:"pt", "pt-br":"pt", "pt-pt":"pt", pt_br:"pt", portuguese:"pt",
  fr:"fr", fra:"fr", fre:"fr", french:"fr", "fr-ca":"fr", fr_ca:"fr",
  de:"de", deu:"de", ger:"de", german:"de",
  it:"it", ita:"it", italian:"it",
  hi:"hi", hin:"hi", hindi:"hi",
  ta:"ta", tam:"ta", tamil:"ta",
  te:"te", tel:"te", telugu:"te",
  ml:"ml", mal:"ml", malayalam:"ml",
  kn:"kn", kan:"kn", kannada:"kn",
  bn:"bn", ben:"bn", ba:"bn", bengali:"bn", bangla:"bn",
  mr:"mr", mar:"mr", marathi:"mr",
  gu:"gu", guj:"gu", gujarati:"gu",
  pa:"pa", pan:"pa", punjabi:"pa",
  ur:"ur", urd:"ur", urdu:"ur",
  ru:"ru", rus:"ru", russian:"ru",
  uk:"uk", ukr:"uk", ukrainian:"uk",
  hu:"hu", hun:"hu", hungarian:"hu",
  vi:"vi", vie:"vi", vietnamese:"vi",
  zh:"zh", zho:"zh", chi:"zh", ch:"zh", chs:"zh", cht:"zh", "zh-cn":"zh", "zh-tw":"zh", "zh-hk":"zh", zh_cn:"zh", zh_tw:"zh", chinese:"zh", mandarin:"zh",
  yue:"yue", cantonese:"yue",
  pl:"pl", pol:"pl", polish:"pl",
  fa:"fa", fas:"fa", per:"fa", pe:"fa", persian:"fa", farsi:"fa",
  th:"th", tha:"th", thai:"th",
  ar:"ar", ara:"ar", arabic:"ar",
  ja:"ja", jpn:"ja", jap:"ja", japanese:"ja",
  ko:"ko", kor:"ko", korean:"ko",
  ro:"ro", ron:"ro", rum:"ro", romanian:"ro",
  cs:"cs", cze:"cs", ces:"cs", czech:"cs",
  nl:"nl", dut:"nl", nld:"nl", dutch:"nl",
  sv:"sv", swe:"sv", swedish:"sv",
  no:"no", nor:"no", nob:"no", nno:"no", norwegian:"no",
  da:"da", dan:"da", danish:"da",
  fi:"fi", fin:"fi", finnish:"fi",
  el:"el", gre:"el", ell:"el", greek:"el",
  id:"id", ind:"id", indonesian:"id",
  ms:"ms", may:"ms", msa:"ms", my:"ms", malay:"ms",
  tl:"tl", tgl:"tl", fil:"tl", ph:"tl", filipino:"tl", tagalog:"tl",
};
function baseLangOf(code) {
  const c = String(code || "").trim().toLowerCase();
  return (LANG_CATALOG[c] && LANG_CATALOG[c].baseLang) || c;
}
function scraperLangs(meta) {
  const raw = Array.isArray(meta?.contentLanguage) ? meta.contentLanguage : (meta?.contentLanguage ? [meta.contentLanguage] : []);
  return raw.map(x => LANG_ALIAS[String(x || "").trim().toLowerCase()] || String(x || "").trim().toLowerCase()).filter(Boolean);
}
function scraperMatchesLang(meta, code) {
  const ls = scraperLangs(meta);
  if (!ls.length) return true;
  const base = baseLangOf(code);
  return ls.includes(code) || ls.includes(base);
}
function scraperMatchesLangStrict(meta, code) {
  const ls = scraperLangs(meta);
  if (!ls.length) return false;
  const base = baseLangOf(code);
  return ls.includes(code) || ls.includes(base);
}

const PORT = Number(process.env.MEGA_PORT || process.env.PORT || 17410) || 17410;

// ─── Source repos (priority order — first wins on duplicate IDs) ──────────────
const REPOS = [
  {
    name : "EN Hub",
    base : `${HUB_URL}/en-repo`,
    manifestUrl: `${HUB_URL}/en-repo/manifest.json`,
  },
];

const CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours

const TMDB_KEYS = [
  process.env.TMDB_API_KEY,
  '439c478a771f35c05022f9feabcca01c',
  '1c29a5198ee1854bd5eb45dbe8d17d92',
].filter(Boolean);
const WATCH_HISTORY_FILE = path.join(DATA_DIR, "watch-history.json");
let watchHistoryMem = null;
function loadWatchHistory() {
  if (watchHistoryMem) return watchHistoryMem;
  try {
    if (fs.existsSync(WATCH_HISTORY_FILE)) {
      const parsed = safeJson(fs.readFileSync(WATCH_HISTORY_FILE, "utf8"));
      const items = Array.isArray(parsed && parsed.items) ? parsed.items : [];
      watchHistoryMem = items.filter(it => it && Number.isInteger(Number(it.tmdbId)) && Number(it.tmdbId) > 0 && (it.type === "movie" || it.type === "tv")).slice(0, 60);
      return watchHistoryMem;
    }
  } catch {}
  watchHistoryMem = [];
  return watchHistoryMem;
}
function recordWatchHistory({ type, tmdbId, imdbId = "" }) {
  const tmdbType = (type === "series" || type === "tv") ? "tv" : "movie";
  const tid = Number(tmdbId);
  if (!Number.isInteger(tid) || tid <= 0) return;
  const list = loadWatchHistory().filter(it => !(it.type === tmdbType && Number(it.tmdbId) === tid));
  list.unshift({ type: tmdbType, tmdbId: tid, imdbId: String(imdbId || ""), ts: Date.now() });
  const movies = list.filter(it => it.type === "movie").slice(0, 30);
  const tvs = list.filter(it => it.type === "tv").slice(0, 30);
  watchHistoryMem = movies.concat(tvs).sort((a, b) => (b.ts || 0) - (a.ts || 0));
  try {
    if (process.env.LANETTIRR_SKIP_WATCH_HISTORY_SAVE !== "1") {
      writeJsonAtomic(WATCH_HISTORY_FILE, JSON.stringify({ items: watchHistoryMem, updatedAt: Date.now() }, null, 2));
    }
  } catch {}
}
function getWatchHistory(tmdbType) {
  const t = (tmdbType === "series" || tmdbType === "tv") ? "tv" : "movie";
  return loadWatchHistory().filter(it => it.type === t).slice(0, 30);
}
function recordWatchHistoryFromId(stType, rawId) {
  const clean = String(rawId || "").trim().replace(/^tmdb:/i, "");
  if (!clean) return;
  const tmdbType = (stType === "series" || stType === "tv") ? "tv" : "movie";
  if (/^\d+$/.test(clean)) {
    recordWatchHistory({ type: tmdbType, tmdbId: Number(clean) });
    return;
  }
  if (/^tt\d+$/i.test(clean)) {
    getTmdbInfo(clean, tmdbType).then((info) => {
      const tid = Number(info && info.tmdbId);
      if (Number.isInteger(tid) && tid > 0) recordWatchHistory({ type: tmdbType, tmdbId: tid, imdbId: clean });
    }).catch(() => {});
  }
}
const trCatalog = createTrCatalogManager({ tmdbKeys: TMDB_KEYS, getWatchHistory });
const titleCache = new Map();
const infoCache = new Map();

function normalizeText(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/ı/g, 'i').replace(/İ/g, 'i')
    .replace(/ş/g, 's').replace(/ğ/g, 'g')
    .replace(/ü/g, 'u').replace(/ö/g, 'o').replace(/ç/g, 'c')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const ANIME_ONLY_RE = /(?:anizium|anizm|anime|anikoto|anineko|openani|aniwatch|anilibria|anidub|aniworld|hianime|zoro|kaido|crunchy|turkanime|tranime|animecix|vidnestanime|patronasyaanimeleri|animewho|jkanime|voiranime|monoschinos|toonworld|toonix|kartoons|topcartoons|cizgimax|deseneledublate|desenefaine|dozaanimata|rareanime|\ballwish\b|\banidb\b|\banizone\b|\bkurage\b|\btokyoinsider\b)/i;
function isAnimeOnlyProvider(name) { return ANIME_ONLY_RE.test(String(name || "")); }

const tmdbInflight = new Map();
const imdbResolveCache = new Map();

async function resolveImdbToTmdb(imdbId, mediaType) {
  const normImdb = String(imdbId || "").trim().toLowerCase();
  const prefType = mediaType === 'tv' ? 'tv' : 'movie';
  const cacheKey = `${prefType}:${normImdb}`;
  const cached = imdbResolveCache.get(cacheKey);
  if (cached && Date.now() - cached.at < cached.ttl) return cached.val;
  return singleflight(tmdbInflight, `imdb:${cacheKey}`, async () => {
    const cached2 = imdbResolveCache.get(cacheKey);
    if (cached2 && Date.now() - cached2.at < cached2.ttl) return cached2.val;
    for (const key of TMDB_KEYS) {
      try {
        const res = await fetch(`https://api.themoviedb.org/3/find/${encodeURIComponent(normImdb)}?external_source=imdb_id&api_key=${key}`, { signal: AbortSignal.timeout(5000) });
        if (!res.ok) continue;
        const j = await res.json();
        const tvHit = Array.isArray(j.tv_results) && j.tv_results.length ? j.tv_results[0] : null;
        const mvHit = Array.isArray(j.movie_results) && j.movie_results.length ? j.movie_results[0] : null;
        const hit = prefType === 'tv' ? (tvHit || mvHit) : (mvHit || tvHit);
        if (hit && hit.id) {
          const resolvedType = (hit === tvHit) ? 'tv' : 'movie';
          const title = hit.name || hit.title || hit.original_name || hit.original_title || null;
          const isAnimation = Array.isArray(hit.genre_ids) ? hit.genre_ids.includes(16) : null;
          const originalLang = hit.original_language ? String(hit.original_language).toLowerCase() : null;
          const releaseDate = String((resolvedType === 'movie' ? hit.release_date : hit.first_air_date) || '').trim() || null;
          const val = { tmdbId: String(hit.id), title, mediaType: resolvedType, isAnimation, originalLang, releaseDate };
          imdbResolveCache.set(cacheKey, { val, at: Date.now(), ttl: 60 * 60 * 1000 });
          capMap(imdbResolveCache, 500);
          if (title) {
            const prevTmdb = titleCache.get(`${resolvedType}:${val.tmdbId}`);
            titleCache.set(`${resolvedType}:${val.tmdbId}`, { title, isAnimation, originalLang, imdbId: normImdb, runtimeMin: prevTmdb?.runtimeMin ?? null, releaseDate: releaseDate || prevTmdb?.releaseDate || null, at: Date.now(), ttl: 60 * 60 * 1000 });
            titleCache.set(`${resolvedType}:${normImdb}`, { title, isAnimation, originalLang, imdbId: normImdb, runtimeMin: prevTmdb?.runtimeMin ?? null, releaseDate: releaseDate || prevTmdb?.releaseDate || null, at: Date.now(), ttl: 60 * 60 * 1000 });
            capMap(titleCache, IS_LOW_MEM ? 160 : 500);
          }
          return val;
        }
      } catch (_) {}
    }
    imdbResolveCache.set(cacheKey, { val: null, at: Date.now(), ttl: 30000 });
    capMap(imdbResolveCache, 500);
    return null;
  });
}

async function getRequestedTitle(tmdbId, mediaType) {
  if (/^tt\d+$/i.test(String(tmdbId || ''))) {
    const resolved = await resolveImdbToTmdb(tmdbId, mediaType);
    return resolved ? resolved.title : null;
  }
  const cacheKey = `${mediaType}:${tmdbId}`;
  const cached = titleCache.get(cacheKey);
  if (cached && Date.now() - cached.at < (cached.ttl || 60 * 60 * 1000)) return cached.title;
  return singleflight(tmdbInflight, `title:${cacheKey}`, async () => {
    const cached2 = titleCache.get(cacheKey);
    if (cached2 && Date.now() - cached2.at < (cached2.ttl || 60 * 60 * 1000)) return cached2.title;
    const endpoint = mediaType === 'tv' ? 'tv' : 'movie';
    for (const key of TMDB_KEYS) {
      try {
        const res = await fetch(`https://api.themoviedb.org/3/${endpoint}/${encodeURIComponent(tmdbId)}?api_key=${key}&append_to_response=external_ids`, { signal: AbortSignal.timeout(5000) });
        if (!res.ok) continue;
        const json = await res.json();
        const title = json.name || json.title || json.original_name || json.original_title || null;
        const isAnimation = Array.isArray(json.genres) ? json.genres.some(g => g && (g.id === 16 || /anim/i.test(String(g.name || '')))) : null;
        const originalLang = json.original_language ? String(json.original_language).toLowerCase() : null;
        const imdbId = (json.imdb_id || json.external_ids?.imdb_id || '').trim() || null;
        const runtimeMin = (mediaType === 'movie' && Number(json.runtime) >= 2 && Number(json.runtime) <= 420) ? Number(json.runtime) : null;
        const releaseDate = String((mediaType === 'movie' ? json.release_date : json.first_air_date) || '').trim() || null;
        if (title) {
          titleCache.set(cacheKey, { title, isAnimation, originalLang, imdbId, runtimeMin, releaseDate, at: Date.now(), ttl: 60 * 60 * 1000 });
          capMap(titleCache, IS_LOW_MEM ? 160 : 500);
          return title;
        }
      } catch (_) {}
    }
    titleCache.set(cacheKey, { title: null, isAnimation: null, at: Date.now(), ttl: 20000 });
    capMap(titleCache, IS_LOW_MEM ? 160 : 500);
    return null;
  });
}

async function getTmdbInfo(tmdbId, mediaType) {
  const cacheKey = `info:${mediaType}:${tmdbId}`;
  const cached = infoCache.get(cacheKey);
  if (cached && Date.now() - cached.at < (cached.ttl || 60 * 60 * 1000)) return cached.info;
  return singleflight(tmdbInflight, cacheKey, async () => {
    const cached2 = infoCache.get(cacheKey);
    if (cached2 && Date.now() - cached2.at < (cached2.ttl || 60 * 60 * 1000)) return cached2.info;
    if (/^tt\d+$/i.test(String(tmdbId || ''))) {
      const resolved = await resolveImdbToTmdb(tmdbId, mediaType);
      const info = resolved
        ? { tmdbId: resolved.tmdbId, imdbId: String(tmdbId), title: resolved.title, mediaType: resolved.mediaType, isAnimation: resolved.isAnimation, originalLang: resolved.originalLang ?? null, runtimeMin: null, releaseDate: resolved.releaseDate ?? null }
        : { tmdbId: String(tmdbId), imdbId: String(tmdbId), title: null, mediaType, isAnimation: null, originalLang: null, runtimeMin: null, releaseDate: null };
      infoCache.set(cacheKey, { info, at: Date.now(), ttl: resolved ? (60 * 60 * 1000) : 30000 });
      capMap(infoCache, 500);
      return info;
    }
    const primary = await getRequestedTitle(tmdbId, mediaType);
    const primEntry = titleCache.get(`${mediaType}:${tmdbId}`);
    let info = { tmdbId: String(tmdbId), imdbId: primEntry?.imdbId ?? null, title: primary, mediaType, isAnimation: primEntry?.isAnimation ?? null, originalLang: primEntry?.originalLang ?? null, runtimeMin: primEntry?.runtimeMin ?? null, releaseDate: primEntry?.releaseDate ?? null };
    if (!primary) {
      const otherType = mediaType === 'tv' ? 'movie' : 'tv';
      const other = await getRequestedTitle(tmdbId, otherType);
      const othEntry = titleCache.get(`${otherType}:${tmdbId}`);
      info = { tmdbId: String(tmdbId), imdbId: othEntry?.imdbId ?? null, title: other || null, mediaType: other ? otherType : mediaType, isAnimation: othEntry?.isAnimation ?? null, originalLang: othEntry?.originalLang ?? null, runtimeMin: othEntry?.runtimeMin ?? null, releaseDate: othEntry?.releaseDate ?? null };
    }
    infoCache.set(cacheKey, { info, at: Date.now(), ttl: info.title ? (60 * 60 * 1000) : 20000 });
    capMap(infoCache, 500);
    return info;
  });
}

const seasonRuntimeCache = new Map();
function isDateStrictlyFuture(ymd, graceDays = 1) {
  const m = String(ymd || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return false;
  const targetUtc = Date.UTC(parseInt(m[1], 10), parseInt(m[2], 10) - 1, parseInt(m[3], 10), 0, 0, 0);
  if (!Number.isFinite(targetUtc)) return false;
  return targetUtc > (Date.now() + graceDays * 24 * 60 * 60 * 1000);
}
async function fetchTmdbSeasonMeta(effectiveId, se) {
  const cacheKey = `${effectiveId}:${se}`;
  const cached = seasonRuntimeCache.get(cacheKey);
  if (cached && Date.now() - cached.at < cached.ttl) return cached;
  return singleflight(tmdbInflight, `season:${cacheKey}`, async () => {
    const cached2 = seasonRuntimeCache.get(cacheKey);
    if (cached2 && Date.now() - cached2.at < cached2.ttl) return cached2;
    for (const key of TMDB_KEYS) {
      try {
        const res = await fetch(`https://api.themoviedb.org/3/tv/${encodeURIComponent(effectiveId)}/season/${se}?api_key=${key}`, { signal: AbortSignal.timeout(4000) });
        if (!res.ok) continue;
        const data = await res.json();
        if (Array.isArray(data?.episodes)) {
          const epMap = Object.create(null);
          const airMap = Object.create(null);
          for (const item of data.episodes) {
            const num = parseInt(item?.episode_number, 10);
            const rt = Number(item?.runtime) || 0;
            if (num >= 1 && rt >= 2 && rt <= 420) epMap[num] = rt;
            if (num >= 1 && item?.air_date) airMap[num] = String(item.air_date).trim();
          }
          const entry = { epMap, airMap, at: Date.now(), ttl: 60 * 60 * 1000 };
          seasonRuntimeCache.set(cacheKey, entry);
          capMap(seasonRuntimeCache, IS_LOW_MEM ? 160 : 400);
          return entry;
        }
      } catch {}
    }
    const empty = { epMap: null, airMap: null, at: Date.now(), ttl: 60 * 1000 };
    seasonRuntimeCache.set(cacheKey, empty);
    capMap(seasonRuntimeCache, IS_LOW_MEM ? 160 : 400);
    return empty;
  });
}
async function isTmdbUnreleased(tmdbId, mediaType, season, episode) {
  const normType = (mediaType === 'series' || mediaType === 'tv') ? 'tv' : 'movie';
  const info = await getTmdbInfo(tmdbId, normType).catch(() => null);
  const effectiveId = String(info?.tmdbId || tmdbId || '').trim();
  const effectiveType = info?.mediaType || normType;
  if (!/^\d+$/.test(effectiveId)) return { unreleased: false, date: null };
  if (effectiveType === 'movie') {
    let rd = info?.releaseDate || null;
    if (!rd) {
      await getRequestedTitle(effectiveId, 'movie').catch(() => null);
      rd = titleCache.get(`movie:${effectiveId}`)?.releaseDate || null;
    }
    return { unreleased: isDateStrictlyFuture(rd, 1), date: rd };
  }
  const se = parseInt(season, 10);
  const ep = parseInt(episode, 10);
  if (se >= 0 && ep >= 1) {
    const sEntry = await fetchTmdbSeasonMeta(effectiveId, se).catch(() => null);
    const air = sEntry?.airMap?.[ep] || null;
    if (air) return { unreleased: isDateStrictlyFuture(air, 1), date: air };
  }
  let firstAir = info?.releaseDate || null;
  if (!firstAir) {
    await getRequestedTitle(effectiveId, 'tv').catch(() => null);
    firstAir = titleCache.get(`tv:${effectiveId}`)?.releaseDate || null;
  }
  return { unreleased: isDateStrictlyFuture(firstAir, 1), date: firstAir };
}
async function getTmdbExpectedDurationSec(tmdbId, mediaType, season, episode) {
  const info = await getTmdbInfo(tmdbId, mediaType).catch(() => null);
  const effectiveId = String(info?.tmdbId || tmdbId || '').trim();
  const effectiveType = info?.mediaType || (mediaType === 'series' ? 'tv' : mediaType);
  if (!/^\d+$/.test(effectiveId)) return null;
  if (effectiveType === 'movie') {
    let rt = Number(info?.runtimeMin) || 0;
    if (!(rt >= 2 && rt <= 420)) {
      await getRequestedTitle(effectiveId, 'movie').catch(() => null);
      rt = Number(titleCache.get(`movie:${effectiveId}`)?.runtimeMin) || 0;
    }
    return (rt >= 2 && rt <= 420) ? Math.round(rt * 60) : null;
  }
  const se = parseInt(season, 10);
  const ep = parseInt(episode, 10);
  if (!(se >= 0) || !(ep >= 1)) return null;
  const sEntry = await fetchTmdbSeasonMeta(effectiveId, se);
  const rt = Number(sEntry?.epMap?.[ep]) || 0;
  return (rt >= 2 && rt <= 420) ? Math.round(rt * 60) : null;
}

function extractEpisodeTags(rawText) {
  const out = [];
  let t = String(rawText || "");
  if (!t) return out;
  try { t = decodeURIComponent(t); } catch {}
  const add = (se, ep) => {
    if (Number.isInteger(se) && Number.isInteger(ep) && se >= 0 && se <= 99 && ep >= 1 && ep <= 999) {
      out.push({ se, ep });
    }
  };
  const seRe = /(?:^|[^a-z0-9])s(\d{1,2})[\s._-]*e(\d{1,3})(?:[\s._-]*(?:e|-)?(\d{1,3}))?(?=$|[^a-z0-9])/gi;
  let m;
  while ((m = seRe.exec(t)) !== null) {
    const se = parseInt(m[1], 10);
    const ep1 = parseInt(m[2], 10);
    add(se, ep1);
    if (m[3]) {
      const ep2 = parseInt(m[3], 10);
      if (ep2 >= ep1 && ep2 - ep1 <= 12) {
        for (let e = ep1 + 1; e <= ep2; e++) add(se, e);
      }
    }
  }
  const xRe = /(?:^|[^a-z0-9])(\d{1,2})x(\d{2,3})(?=$|[^a-z0-9])/gi;
  while ((m = xRe.exec(t)) !== null) {
    add(parseInt(m[1], 10), parseInt(m[2], 10));
  }
  const v1Re = /(\d{1,2})[\s._-]*(?:sezon|season)[\s._,-]*(\d{1,3})[\s._-]*(?:b[oö]l[uü]m|bolum|episode|ep)\b/gi;
  while ((m = v1Re.exec(t)) !== null) add(parseInt(m[1], 10), parseInt(m[2], 10));
  const v2Re = /\b(?:sezon|season)[\s._-]*(\d{1,2})[\s._,-]*(?:b[oö]l[uü]m|bolum|episode|ep)[\s._-]*(\d{1,3})(?=$|[^0-9])/gi;
  while ((m = v2Re.exec(t)) !== null) add(parseInt(m[1], 10), parseInt(m[2], 10));
  return out;
}

function hasWrongEpisodeTag(stream, reqSeason, reqEpisode) {
  const se = parseInt(reqSeason, 10);
  const ep = parseInt(reqEpisode, 10);
  if (!stream || !(se >= 0) || !(ep >= 1)) return false;
  let urlPath = "";
  try {
    const uo = new URL(String(stream.url || ""));
    if (!/^\/p\//.test(uo.pathname) && !/^\/play\//.test(uo.pathname)) urlPath = uo.pathname;
  } catch {}
  const tags = [
    ...extractEpisodeTags(stream.name),
    ...extractEpisodeTags(stream.title),
    ...extractEpisodeTags(stream.description),
    ...extractEpisodeTags(urlPath),
  ];
  if (!tags.length) return false;
  if (tags.some(x => x.se === se && x.ep === ep)) return false;
  return true;
}

function sumHlsExtinfDuration(txt) {
  let total = 0;
  let count = 0;
  const re = /^#EXTINF:\s*([\d.]+)/gmi;
  let m;
  while ((m = re.exec(String(txt || ""))) !== null) {
    const d = parseFloat(m[1]);
    if (Number.isFinite(d) && d > 0 && d < 3600) {
      total += d;
      count++;
    }
  }
  return count >= 3 && total > 30 ? Math.round(total) : null;
}

function isPlaceholderErrorHls(txt, url = "") {
  const hay = String(url || "") + "\n" + String(txt || "");
  if (!hay.trim()) return false;
  // NetMirror / Net77 unauthenticated or rate-limit ("STOP Too Many Requests") placeholder playlist signatures
  if (/[?&]in=unknown::/i.test(hay)) return true;
  if (/\/files\/220884\/(?:\d+p)\/(?:\d+p)\.m3u8/i.test(hay)) return true;
  return false;
}

function durationsCompatible(d1, d2) {
  const a = Number(d1) || 0;
  const b = Number(d2) || 0;
  if (a <= 30 || b <= 30) return true;
  const direct = Math.abs(a - b);
  const pal1 = Math.abs(a * (25 / 23.976) - b);
  const pal2 = Math.abs(a * (23.976 / 25) - b);
  const eff = Math.min(direct, pal1, pal2);
  const tol = Math.max(75, Math.min(a, b) * 0.035);
  return eff <= tol;
}

function computeProviderMedianDuration(streams) {
  const byProv = new Map();
  for (const s of (Array.isArray(streams) ? streams : [])) {
    if (!s || s._isDead || s._wrongEpisode) continue;
    const d = Number(s._durationSec) || 0;
    if (d <= 60) continue;
    const pk = (cleanProviderForMix(s) || extractProviderName(s) || "").toLowerCase();
    if (!pk) continue;
    if (!byProv.has(pk)) byProv.set(pk, []);
    byProv.get(pk).push(d);
  }
  const provDurs = [];
  for (const arr of byProv.values()) {
    arr.sort((a, b) => a - b);
    provDurs.push(arr[Math.floor(arr.length / 2)]);
  }
  if (provDurs.length < 3) return null;
  provDurs.sort((a, b) => a - b);
  const mid = Math.floor(provDurs.length / 2);
  return provDurs.length % 2 === 1 ? provDurs[mid] : Math.round((provDurs[mid - 1] + provDurs[mid]) / 2);
}

function evaluateDurationAnomaly(durSec, expectedSec, medianSec, isTv) {
  const d = Number(durSec) || 0;
  const exp = Number(expectedSec) || 0;
  const med = Number(medianSec) || 0;
  if (d <= 30) return { mismatch: false, reason: null };
  if (exp > 60) {
    const consensusOverridesExp = med > 60 && durationsCompatible(d, med) && !durationsCompatible(med, exp);
    const severeShort = (exp >= 1200 && d <= 300) || (exp >= 2400 && d <= exp * 0.28);
    if (severeShort && !consensusOverridesExp) {
      return { mismatch: true, severeShort: true, severeMismatch: true, reason: 'fake_short_clip' };
    }
    const severeLong = !consensusOverridesExp && (
      (exp <= 600 && d >= Math.max(exp * 2.5, exp + 240)) ||
      (exp > 600 && d >= Math.max(exp * 2.5, exp + 1800))
    );
    if (severeLong) {
      return { mismatch: true, severeLong: true, severeMismatch: true, reason: 'severe_wrong_duration' };
    }
    const diff = d - exp;
    const maxPos = isTv ? Math.max(95, exp * 0.045) : Math.max(300, exp * 0.12);
    const maxNeg = isTv ? Math.max(120, exp * 0.085) : Math.max(300, exp * 0.12);
    if (diff > maxPos || diff < -maxNeg) {
      if (consensusOverridesExp) {
        return { mismatch: false, reason: null };
      }
      return { mismatch: true, reason: diff > maxPos ? 'longer_than_expected' : 'shorter_than_expected' };
    }
    if (isTv && med > 60 && durationsCompatible(med, exp) && !durationsCompatible(d, med) && Math.abs(diff) > 75) {
      return { mismatch: true, reason: 'outlier_vs_consensus' };
    }
    return { mismatch: false, reason: null };
  }
  if (med > 60 && !durationsCompatible(d, med)) {
    return { mismatch: true, reason: 'median_mismatch' };
  }
  return { mismatch: false, reason: null };
}

function annotateDurationMismatches(streams, expectedSec, isTv) {
  const list = Array.isArray(streams) ? streams : [];
  const medianSec = computeProviderMedianDuration(list);
  let validCount = 0;
  let mismatchCount = 0;
  for (const s of list) {
    if (!s || s._isDead) continue;
    if (s._durationSec > 30) {
      const ev = evaluateDurationAnomaly(s._durationSec, expectedSec, medianSec, isTv);
      s._durationMismatch = ev.mismatch;
      s._isFakeShort = !!ev.severeShort;
      s._isSevereDurationMismatch = !!(ev.severeMismatch || ev.severeShort || ev.severeLong);
      if (ev.mismatch) mismatchCount++;
      else validCount++;
    } else if (!s._wrongEpisode) {
      validCount++;
    }
  }
  return { medianSec, validCount, mismatchCount };
}

function matchesTitle(text, requestedTitle) {
  if (!requestedTitle) return false;
  const haystack = normalizeText(text);
  const full = normalizeText(requestedTitle);
  if (full && haystack.includes(full)) return true;
  const stop = new Set(['the', 'and', 'of', 'a', 'an', 'to', 'in', 'on', 'for', 'with']);
  const tokens = normalizeText(requestedTitle)
    .split(' ')
    .filter((token) => token.length >= 3 && !stop.has(token));
  if (!tokens.length) return false;
  const hits = tokens.filter((token) => haystack.includes(token)).length;
  return tokens.length >= 2 ? hits >= Math.min(2, tokens.length) : hits === 1;
}

const TRUSTED_TR_PROVIDERS = new Set([
  'DiziYou', 'DiziBox', 'HDFilmCehennemi', 'Dizilla', 'DiziPal', 'DiziMom',
  'Sezonlukdizi', 'WebteIzle', 'FilmMakinesi', 'FilmModu', 'FullHDFilmizlesene',
  'JetFilmizle', 'SelcukFlix', 'SetFilmIzle', 'Sinemetrik', 'Ddizi', 'DiziBal',
  'DiziPod', 'RecTV', 'PuhuTV', 'TLC Türkiye', 'YesilCamTv', 'WebdramaTurkey2',
  'BelgeselX', 'DMAX', 'Dizikorea3',
  'DiziBak', 'DiziBoxİzle', 'DDiziBox', 'DiziWatch', 'HDFilmDelisi', 'HDFilmIzle',
  'YabancıDizi', 'LiderFilm', 'KultFilmler', 'Vidmody', 'TvDiziler', 'TR Dizi İzle',
]);

// ─── State ────────────────────────────────────────────────────────────────────
let providers    = null;
let stremioMeta  = null;
let lastLoad     = 0;
let loadPromise  = null;

// ─── HTTP helper ──────────────────────────────────────────────────────────────
async function httpGet(url, headers = {}, timeoutMs = 25000, retries = 1, opts = {}) {
  const maxRedirects = Number.isInteger(opts?.maxRedirects) ? opts.maxRedirects : 5;
  const redirects = Number.isInteger(opts?._redirects) ? opts._redirects : 0;
  const useScraperPermit = !!opts?.useScraperPermit;
  const ctx = useScraperPermit ? scrapeCtx.getStore() : null;
  const fullResponse = !!opts?.fullResponse;
  const method = opts?.method ? String(opts.method).toUpperCase() : 'GET';
  const maxBytes = Number.isInteger(opts?.maxBytes) && opts.maxBytes > 0 ? opts.maxBytes : (8 * 1024 * 1024);

  let attemptTimeout = timeoutMs;
  const signals = [];
  if (opts?.signal) signals.push(opts.signal);
  if (ctx && ctx.signal) signals.push(ctx.signal);
  const signal = combineAbortSignals(signals);

  if (signal && signal.aborted) {
    throw (signal.reason instanceof Error ? signal.reason : new Error(`Aborted — ${url}`));
  }
  if (ctx && Number.isFinite(ctx.deadlineAt)) {
    const remainingMs = ctx.deadlineAt - Date.now();
    if (remainingMs <= 0) throw new Error('aborted: deadline');
    attemptTimeout = Math.max(500, Math.min(timeoutMs, remainingMs, IS_TERMUX ? 9000 : 15000));
  }
  let parsedHttpUrl;
  try { parsedHttpUrl = new URL(url); } catch { throw Object.assign(new Error('Invalid URL'), { status: 400 }); }
  const isHubTarget = isInternalHubUrl(parsedHttpUrl);
  let pinnedHost = null;
  if (!isHubTarget) {
    const { resolvePublicHost } = await getMegaPinnedNet();
    pinnedHost = await resolvePublicHost(parsedHttpUrl.hostname);
    if (!pinnedHost) {
      throw Object.assign(new Error('Forbidden target URL'), { status: 403 });
    }
  }
  if (useScraperPermit && !isHubTarget && !pinnedHost) {
    throw Object.assign(new Error('Forbidden scraper target'), { status: 403 });
  }

  const doAttempt = () => new Promise((resolve, reject) => {
    if (signal && signal.aborted) {
      return reject(signal.reason instanceof Error ? signal.reason : new Error(`Aborted — ${url}`));
    }
    let settled = false;
    let onAbort = null;
    let wallTimer = null;
    const finish = (fn, val) => {
      if (settled) return;
      settled = true;
      if (wallTimer) { clearTimeout(wallTimer); wallTimer = null; }
      if (signal && onAbort) signal.removeEventListener('abort', onAbort);
      fn(val);
    };
    const lib  = /^https:/i.test(url) ? https : http;
    const reqOpts = { method, headers, timeout: attemptTimeout };
    if (pinnedHost) {
      reqOpts.lookup = (_h, lo, cb) => {
        if (typeof lo === 'function') { cb = lo; lo = {}; }
        if (lo && lo.all) return cb(null, [{ address: pinnedHost.address, family: pinnedHost.family }]);
        return cb(null, pinnedHost.address, pinnedHost.family);
      };
    }
    const req  = lib.request(url, reqOpts, (res) => {
      if ([301,302,303,307,308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        if (redirects >= maxRedirects) {
          return finish(reject, new Error(`Too many redirects — ${url}`));
        }
        let nextUrl;
        try {
          nextUrl = new URL(res.headers.location, url).href;
        } catch (e) {
          return finish(reject, new Error(`Invalid redirect URL — ${res.headers.location}`));
        }
        return finish(resolve, { _redirect: nextUrl });
      }
      const ce = String(res.headers['content-encoding'] || '').trim().toLowerCase();
      let stream = res;
      if (ce === 'gzip' || ce === 'x-gzip') {
        stream = res.pipe(zlib.createGunzip());
      } else if (ce === 'deflate') {
        stream = res.pipe(zlib.createInflate());
      } else if (ce === 'br' && typeof zlib.createBrotliDecompress === 'function') {
        stream = res.pipe(zlib.createBrotliDecompress());
      }
      const buf = [];
      let totalBytes = 0;
      stream.on('data', c => {
        if (settled) return;
        totalBytes += c.length;
        if (totalBytes > maxBytes) {
          const err = Object.assign(new Error(`Response too large (>${maxBytes} bytes) — ${url}`), { status: 413 });
          try { if (stream !== res) stream.destroy(); } catch {}
          try { res.destroy(); } catch {}
          try { req.destroy(err); } catch {}
          return finish(reject, err);
        }
        buf.push(c);
      });
      stream.on('end', () => {
        const body = Buffer.concat(buf).toString('utf-8');
        if (fullResponse) {
          return finish(resolve, { _value: { body, status: res.statusCode, statusText: res.statusMessage || '', headers: res.headers || {}, finalUrl: url } });
        }
        if (res.statusCode < 200 || res.statusCode >= 300) {
          const err = new Error(`HTTP ${res.statusCode} — ${url}`);
          err.status = res.statusCode;
          return finish(reject, err);
        }
        finish(resolve, { _value: body });
      });
      res.on('error', (err) => finish(reject, err));
      if (stream !== res) stream.on('error', (err) => finish(reject, err));
    });
    wallTimer = setTimeout(() => {
      const err = new Error(`Timeout — ${url}`);
      try { req.destroy(err); } catch {}
      finish(reject, err);
    }, attemptTimeout);
    onAbort = () => {
      const abortErr = signal.reason instanceof Error ? signal.reason : new Error(`Aborted — ${url}`);
      req.destroy(abortErr);
      finish(reject, abortErr);
    };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    req.on('timeout', () => { req.destroy(); finish(reject, new Error(`Timeout — ${url}`)); });
    req.on('error', (err) => finish(reject, err));
    req.end();
  });

  try {
    const outcome = useScraperPermit
      ? await withScraperHttpPermit(signal, doAttempt)
      : await doAttempt();
    if (outcome && outcome._redirect) {
      const nextHeaders = stripSensitiveHeadersForCrossOrigin(headers, url, outcome._redirect);
      return httpGet(outcome._redirect, nextHeaders, timeoutMs, retries, { ...opts, _redirects: redirects + 1 });
    }
    return outcome._value;
  } catch (err) {
    if (retries > 0 && !(signal && signal.aborted) && /ENOTFOUND|EAI_AGAIN|ECONNRESET|ETIMEDOUT/i.test(String(err?.code || err?.message || ""))) {
      await new Promise((res, rej) => {
        if (signal && signal.aborted) return rej(signal.reason instanceof Error ? signal.reason : new Error(`Aborted — ${url}`));
        let onAbort = null;
        const t = setTimeout(() => {
          if (signal && onAbort) signal.removeEventListener('abort', onAbort);
          res();
        }, 600);
        if (signal) {
          onAbort = () => { clearTimeout(t); rej(signal.reason instanceof Error ? signal.reason : new Error(`Aborted — ${url}`)); };
          signal.addEventListener('abort', onAbort, { once: true });
        }
      });
      return httpGet(url, headers, timeoutMs, retries - 1, opts);
    }
    throw err;
  }
}

function safeJson(text) {
  try { return JSON.parse(text); } catch (_) { return null; }
}

// ─── Module shims ─────────────────────────────────────────────────────────────
const CRYPTOJS_SHIM = (() => {
  const nodeCrypto = require('crypto');

  function wordsToBuffer(wordArray) {
    const words  = wordArray.words || [];
    const bytes  = wordArray.sigBytes != null ? wordArray.sigBytes : words.length * 4;
    const buf    = Buffer.alloc(bytes);
    for (let i = 0; i < bytes; i++) {
      buf[i] = (words[i >>> 2] >>> (24 - (i % 4) * 8)) & 0xff;
    }
    return buf;
  }

  function toBuffer(val, encoding = 'utf8') {
    if (!val) return Buffer.alloc(16);
    if (Buffer.isBuffer(val)) return val;
    if (typeof val === 'string') return Buffer.from(val, encoding);
    if (val.words) return wordsToBuffer(val);
    return Buffer.from(String(val));
  }

  const enc = {
    Utf8  : { stringify: (w) => wordsToBuffer(w).toString('utf8'),   parse: (s) => { const b = Buffer.from(s,'utf8');   return { words: [...b].reduce((a,v,i) => { if(i%4===0)a.push(0); a[a.length-1]|=(v<<(24-i%4*8)); return a; },[]), sigBytes:b.length }; } },
    Base64: { stringify: (w) => wordsToBuffer(w).toString('base64'), parse: (s) => { const b = Buffer.from(s,'base64'); return { words: [...b].reduce((a,v,i) => { if(i%4===0)a.push(0); a[a.length-1]|=(v<<(24-i%4*8)); return a; },[]), sigBytes:b.length }; } },
    Hex   : { stringify: (w) => wordsToBuffer(w).toString('hex'),    parse: (s) => { const b = Buffer.from(s,'hex');    return { words: [...b].reduce((a,v,i) => { if(i%4===0)a.push(0); a[a.length-1]|=(v<<(24-i%4*8)); return a; },[]), sigBytes:b.length }; } },
    Latin1: { stringify: (w) => wordsToBuffer(w).toString('latin1'), parse: (s) => { const b = Buffer.from(s,'latin1'); return { words: [...b].reduce((a,v,i) => { if(i%4===0)a.push(0); a[a.length-1]|=(v<<(24-i%4*8)); return a; },[]), sigBytes:b.length }; } },
  };

  const wordResult = (buf) => {
    const sigBytes = buf.length;
    const padLen = (4 - (sigBytes % 4)) % 4;
    const padded = padLen ? Buffer.concat([buf, Buffer.alloc(padLen)]) : buf;
    const words = [];
    for (let i = 0; i < padded.length; i += 4) words.push(padded.readUInt32BE(i));
    return { words, sigBytes, toString: (e) => (e||enc.Hex).stringify({ words, sigBytes }) };
  };

  const tryAes = (algo, keyBuf, ivBuf, dataBuf, decrypt = true) => {
    try {
      const fn = decrypt
        ? nodeCrypto.createDecipheriv(algo, keyBuf, ivBuf)
        : nodeCrypto.createCipheriv(algo, keyBuf, ivBuf);
      fn.setAutoPadding(true);
      return wordResult(Buffer.concat([fn.update(dataBuf), fn.final()]));
    } catch (_) {
      return wordResult(Buffer.alloc(0));
    }
  };

  return {
    enc,
    lib: { WordArray: { create: (arr, sigBytes) => ({ words: arr||[], sigBytes: sigBytes||0, toString: (e) => (e||enc.Hex).stringify({words:arr||[],sigBytes:sigBytes||0}) }) } },
    AES: {
      decrypt: (ciphertext, key, opts = {}) => {
        try {
          const rawKey  = toBuffer(key);
          let algo      = 'aes-256-cbc';
          let keyBuf;
          if (rawKey.length === 16) { algo = 'aes-128-cbc'; keyBuf = rawKey; }
          else if (rawKey.length === 24) { algo = 'aes-192-cbc'; keyBuf = rawKey; }
          else if (rawKey.length === 32) { algo = 'aes-256-cbc'; keyBuf = rawKey; }
          else { keyBuf = rawKey.length < 32 ? Buffer.concat([rawKey, Buffer.alloc(32)]).slice(0, 32) : rawKey.slice(0, 32); }
          const ivBuf   = opts.iv ? toBuffer(opts.iv).slice(0,16) : Buffer.alloc(16);
          const rawData = typeof ciphertext === 'string'
                          ? Buffer.from(ciphertext,'base64')
                          : (ciphertext.ciphertext ? toBuffer(ciphertext.ciphertext) : toBuffer(ciphertext));
          const result  = tryAes(algo, keyBuf, ivBuf, rawData, true);
          return result;
        } catch (_) { return wordResult(Buffer.alloc(0)); }
      },
      encrypt: (msg, key, opts = {}) => {
        try {
          const rawKey  = toBuffer(key);
          let algo      = 'aes-256-cbc';
          let keyBuf;
          if (rawKey.length === 16) { algo = 'aes-128-cbc'; keyBuf = rawKey; }
          else if (rawKey.length === 24) { algo = 'aes-192-cbc'; keyBuf = rawKey; }
          else if (rawKey.length === 32) { algo = 'aes-256-cbc'; keyBuf = rawKey; }
          else { keyBuf = rawKey.length < 32 ? Buffer.concat([rawKey, Buffer.alloc(32)]).slice(0, 32) : rawKey.slice(0, 32); }
          const ivBuf   = opts.iv ? toBuffer(opts.iv).slice(0,16) : nodeCrypto.randomBytes(16);
          const result  = tryAes(algo, keyBuf, ivBuf, toBuffer(msg), false);
          return { ciphertext: result, toString: () => result.toString(enc.Base64) };
        } catch (_) { return { toString: () => '' }; }
      },
    },
    MD5    : (s) => wordResult(Buffer.from(nodeCrypto.createHash('md5').update(toBuffer(s)).digest())),
    SHA256 : (s) => wordResult(Buffer.from(nodeCrypto.createHash('sha256').update(toBuffer(s)).digest())),
    SHA1   : (s) => wordResult(Buffer.from(nodeCrypto.createHash('sha1').update(toBuffer(s)).digest())),
    SHA512 : (s) => wordResult(Buffer.from(nodeCrypto.createHash('sha512').update(toBuffer(s)).digest())),
    HmacMD5   : (msg, key) => wordResult(Buffer.from(nodeCrypto.createHmac('md5',   toBuffer(key)).update(toBuffer(msg)).digest())),
    HmacSHA256: (msg, key) => wordResult(Buffer.from(nodeCrypto.createHmac('sha256',toBuffer(key)).update(toBuffer(msg)).digest())),
    HmacSHA512: (msg, key) => wordResult(Buffer.from(nodeCrypto.createHmac('sha512',toBuffer(key)).update(toBuffer(msg)).digest())),
    RC4: { encrypt: () => ({ toString: () => '' }), decrypt: () => wordResult(Buffer.alloc(0)) },
    pad: { Pkcs7: {}, NoPadding: {} },
    mode: { CBC: {}, ECB: {}, CTR: {} },
  };
})();

const AXIOS_SHIM = (() => {
  const mergeHeaders = (defHdrs, callHdrs, method) => {
    const out = {};
    const mKey = String(method || 'get').toLowerCase();
    const applyObj = (obj) => {
      if (!obj || typeof obj !== 'object') return;
      for (const [k, v] of Object.entries(obj)) {
        if (v == null || typeof v === 'object') continue;
        out[k] = v;
      }
    };
    if (defHdrs && typeof defHdrs === 'object') {
      applyObj(defHdrs.common);
      applyObj(defHdrs[mKey]);
      applyObj(defHdrs);
    }
    applyObj(callHdrs);
    return out;
  };
  const buildUrl = (baseURL, rawUrl, params) => {
    let full = String(rawUrl || '');
    if (baseURL && !/^https?:\/\//i.test(full)) {
      const b = String(baseURL).replace(/\/+$/, '');
      const p = full.replace(/^\/+/, '');
      full = p ? (b + '/' + p) : b;
    }
    if (params && typeof params === 'object') {
      try {
        const u = new URL(full);
        if (params instanceof URLSearchParams) {
          for (const [k, v] of params.entries()) u.searchParams.append(k, v);
        } else {
          for (const [k, v] of Object.entries(params)) {
            if (v === undefined || v === null) continue;
            if (Array.isArray(v)) { for (const item of v) if (item !== undefined && item !== null) u.searchParams.append(k, String(item)); }
            else u.searchParams.set(k, String(v));
          }
        }
        full = u.toString();
      } catch {}
    }
    return full;
  };
  const request = async (config) => {
    const cfgObj = typeof config === 'string' ? { url: config } : (config || {});
    const method = (cfgObj.method || 'GET').toUpperCase();
    const url    = buildUrl(cfgObj.baseURL || '', cfgObj.url || '', cfgObj.params);
    const hdrs   = cfgObj.headers || {};
    const tout   = cfgObj.timeout || 25000;
    const validateStatus = typeof cfgObj.validateStatus === 'function'
      ? cfgObj.validateStatus
      : (s) => s >= 200 && s < 300;

    if (method === 'GET' || method === 'HEAD') {
      const resp = await httpGet(url, hdrs, tout, 1, { fullResponse: true, method, useScraperPermit: true, signal: cfgObj.signal || null });
      const data = method === 'HEAD' ? '' : (safeJson(resp.body) ?? resp.body);
      const out = { data, status: resp.status, headers: resp.headers, statusText: resp.statusText };
      if (!validateStatus(resp.status)) {
        const err = new Error(`HTTP ${resp.status} — ${url}`);
        err.response = out;
        err.status = resp.status;
        throw err;
      }
      return out;
    }

    // POST/PUT/DELETE/PATCH
    const ctx = scrapeCtx.getStore();
    const reqSignals = [];
    if (cfgObj.signal) reqSignals.push(cfgObj.signal);
    if (ctx && ctx.signal) reqSignals.push(ctx.signal);
    const mergedSignal = combineAbortSignals(reqSignals);
    if (mergedSignal && mergedSignal.aborted) {
      throw (mergedSignal.reason instanceof Error ? mergedSignal.reason : new Error('aborted'));
    }
    let effTout = tout;
    if (ctx && Number.isFinite(ctx.deadlineAt)) {
      const remainingMs = ctx.deadlineAt - Date.now();
      if (remainingMs <= 0) throw new Error('aborted: deadline');
      effTout = Math.max(500, Math.min(tout, remainingMs, IS_TERMUX ? 9000 : 15000));
    }
    if (!(await resolvePublicScraperUrl(url))) {
      throw Object.assign(new Error('Forbidden scraper target'), { status: 403 });
    }
    const doPost = () => new Promise((resolve, reject) => {
      if (mergedSignal && mergedSignal.aborted) {
        return reject(mergedSignal.reason instanceof Error ? mergedSignal.reason : new Error('aborted'));
      }
      const maxBytes = Number.isInteger(cfgObj.maxBytes) && cfgObj.maxBytes > 0 ? cfgObj.maxBytes : (8 * 1024 * 1024);
      let settled = false;
      let onAbort = null;
      let wallTimer = null;
      const finish = (fn, val) => {
        if (settled) return;
        settled = true;
        if (wallTimer) { clearTimeout(wallTimer); wallTimer = null; }
        if (mergedSignal && onAbort) mergedSignal.removeEventListener('abort', onAbort);
        fn(val);
      };
      const u   = new URL(url);
      const lib = u.protocol === 'https:' ? https : http;
      const body = cfgObj.data !== undefined && cfgObj.data !== null
        ? (typeof cfgObj.data === 'string' || Buffer.isBuffer(cfgObj.data) ? cfgObj.data : JSON.stringify(cfgObj.data))
        : '';
      const hasCT = Object.keys(hdrs).some(k => k.toLowerCase() === 'content-type');
      const reqHdrs = { ...hdrs };
      if (body && !hasCT) reqHdrs['Content-Type'] = 'application/json';
      if (body && !Object.keys(reqHdrs).some(k => k.toLowerCase() === 'content-length')) {
        reqHdrs['Content-Length'] = Buffer.byteLength(body);
      }
      const opts = {
        hostname: u.hostname, port: u.port || (u.protocol === 'https:' ? 443 : 80),
        path: u.pathname + u.search, method,
        headers: reqHdrs,
        timeout: effTout,
      };
      const req = lib.request(opts, (res) => {
        const ce = String(res.headers['content-encoding'] || '').trim().toLowerCase();
        let stream = res;
        if (ce === 'gzip' || ce === 'x-gzip') {
          stream = res.pipe(zlib.createGunzip());
        } else if (ce === 'deflate') {
          stream = res.pipe(zlib.createInflate());
        } else if (ce === 'br' && typeof zlib.createBrotliDecompress === 'function') {
          stream = res.pipe(zlib.createBrotliDecompress());
        }
        const buf = [];
        let totalBytes = 0;
        stream.on('data', c => {
          if (settled) return;
          totalBytes += c.length;
          if (totalBytes > maxBytes) {
            const err = Object.assign(new Error(`Response too large (>${maxBytes} bytes) — ${url}`), { status: 413 });
            try { if (stream !== res) stream.destroy(); } catch {}
            try { res.destroy(); } catch {}
            try { req.destroy(err); } catch {}
            return finish(reject, err);
          }
          buf.push(c);
        });
        stream.on('end', () => finish(resolve, { body: Buffer.concat(buf).toString('utf-8'), status: res.statusCode, headers: res.headers || {}, statusText: res.statusMessage || '' }));
        res.on('error', (err) => finish(reject, err));
        if (stream !== res) stream.on('error', (err) => finish(reject, err));
      });
      wallTimer = setTimeout(() => {
        const err = new Error('timeout');
        try { req.destroy(err); } catch {}
        finish(reject, err);
      }, effTout);
      onAbort = () => {
        const abortErr = mergedSignal.reason instanceof Error ? mergedSignal.reason : new Error('aborted');
        req.destroy(abortErr);
        finish(reject, abortErr);
      };
      if (mergedSignal) mergedSignal.addEventListener('abort', onAbort, { once: true });
      req.on('timeout', () => { req.destroy(); finish(reject, new Error('timeout')); });
      req.on('error', (err) => finish(reject, err));
      if (body) req.write(body);
      req.end();
    });
    const resp = await withScraperHttpPermit(mergedSignal, doPost);

    const out = { data: safeJson(resp.body) ?? resp.body, status: resp.status, headers: resp.headers, statusText: resp.statusText };
    if (!validateStatus(resp.status)) {
      const err = new Error(`HTTP ${resp.status} — ${url}`);
      err.response = out;
      err.status = resp.status;
      throw err;
    }
    return out;
  };

  const ax = (cfg) => request(cfg);
  ax.get     = (url, cfg) => request({ url, method:'GET',    ...(cfg||{}) });
  ax.post    = (url, data, cfg) => request({ url, method:'POST',   data, ...(cfg||{}) });
  ax.put     = (url, data, cfg) => request({ url, method:'PUT',    data, ...(cfg||{}) });
  ax.delete  = (url, cfg) => request({ url, method:'DELETE', ...(cfg||{}) });
  ax.patch   = (url, data, cfg) => request({ url, method:'PATCH',  data, ...(cfg||{}) });
  ax.head    = (url, cfg) => request({ url, method:'HEAD',   ...(cfg||{}) });
  const mergeParams = (a, b) => {
    if (!a && !b) return undefined;
    if (!a) return b;
    if (!b) return a;
    const out = new URLSearchParams();
    const appendAll = (p) => {
      if (p instanceof URLSearchParams) {
        for (const [k, v] of p.entries()) out.append(k, v);
      } else if (p && typeof p === 'object') {
        for (const [k, v] of Object.entries(p)) {
          if (v === undefined || v === null) continue;
          if (Array.isArray(v)) { for (const item of v) if (item !== undefined && item !== null) out.append(k, String(item)); }
          else out.set(k, String(v));
        }
      }
    };
    appendAll(a);
    appendAll(b);
    return out;
  };
  const cloneDefaultHeaders = (baseH, extraH) => {
    const out = { ...(baseH || {}), ...(extraH || {}) };
    out.common = { ...((baseH && baseH.common) || {}), ...((extraH && extraH.common) || {}) };
    return out;
  };
  ax.create  = (defaults) => {
    const def = defaults || {};
    const inst = (cfg) => {
      const c = typeof cfg === 'string' ? { url: cfg } : (cfg || {});
      const method = (c.method || def.method || 'GET').toUpperCase();
      const headers = mergeHeaders(inst.defaults.headers, c.headers, method);
      const mergedParams = mergeParams(inst.defaults.params, c.params);
      return request({
        ...inst.defaults,
        ...c,
        method,
        baseURL: c.baseURL !== undefined ? c.baseURL : (inst.defaults.baseURL || ''),
        headers,
        params: mergedParams,
      });
    };
    inst.request = (cfg) => inst(cfg);
    inst.get     = (url, cfg) => inst({ ...(cfg||{}), url, method:'GET' });
    inst.post    = (url, data, cfg) => inst({ ...(cfg||{}), url, method:'POST', data });
    inst.put     = (url, data, cfg) => inst({ ...(cfg||{}), url, method:'PUT', data });
    inst.delete  = (url, cfg) => inst({ ...(cfg||{}), url, method:'DELETE' });
    inst.patch   = (url, data, cfg) => inst({ ...(cfg||{}), url, method:'PATCH', data });
    inst.head    = (url, cfg) => inst({ ...(cfg||{}), url, method:'HEAD' });
    inst.create  = (sub) => ax.create({ ...inst.defaults, ...(sub||{}), headers: mergeHeaders(inst.defaults.headers, sub?.headers, 'get') });
    inst.defaults = { ...ax.defaults, ...def, headers: cloneDefaultHeaders(ax.defaults.headers, def.headers) };
    inst.interceptors = { request:{ use:()=>{} }, response:{ use:()=>{} } };
    inst.isAxiosError = ax.isAxiosError;
    inst.CanceledError = ax.CanceledError;
    inst.all = ax.all;
    inst.spread = ax.spread;
    return inst;
  };
  ax.defaults     = { baseURL:'', headers:{ common:{} } };
  ax.interceptors = { request:{ use:()=>{} }, response:{ use:()=>{} } };
  ax.isAxiosError = () => false;
  ax.CanceledError = class CanceledError extends Error {};
  ax.all     = Promise.all.bind(Promise);
  ax.spread  = (fn) => (arr) => fn(...arr);
  return ax;
})();

// ─── Load a provider in a sandboxed vm ───────────────────────────────────────
const SAFE_BUILTIN_MODULES = new Set([
  'assert', 'util', 'util/types', 'stream', 'buffer', 'events', 'zlib',
  'crypto', 'url', 'timers', 'querystring', 'string_decoder', 'path',
]);
const BLOCKED_MODULES = new Set([
  'fs', 'child_process', 'worker_threads', 'vm', 'module', 'os',
  'cluster', 'dgram', 'inspector', 'v8', 'repl', 'dns',
  'http', 'https', 'http2', 'net', 'tls', 'diagnostics_channel', 'async_hooks',
]);
const SANDBOX_PROCESS = Object.freeze(Object.assign(Object.create(null), {
  env: Object.freeze(Object.create(null)),
  version: process.version,
  versions: Object.freeze(Object.assign(Object.create(null), { node: process.versions.node })),
  argv: Object.freeze([]),
  platform: process.platform,
}));

async function safeScraperFetch(input, init) {
  let currentUrl = typeof input === 'string' ? input : (input instanceof URL ? input.href : String(input?.url || ''));
  const manualRedirect = String(init?.redirect || '').toLowerCase() === 'manual';
  let firstHop = true;
  let curHeaders = init?.headers;
  let curMethod = init?.method || (typeof input === 'object' && input && !(input instanceof URL) ? input.method : undefined);
  let curBody = init?.body;
  for (let hop = 0; hop <= 5; hop++) {
    if (!(await resolvePublicScraperUrl(currentUrl))) {
      throw Object.assign(new Error('Forbidden scraper target'), { status: 403 });
    }
    const reqInput = (firstHop && typeof input === 'object' && input && !(input instanceof URL)) ? input : currentUrl;
    const reqInit = firstHop
      ? { ...(init || {}), redirect: 'manual' }
      : {
          method: curMethod || 'GET',
          ...(curHeaders !== undefined ? { headers: curHeaders } : {}),
          ...(curBody !== undefined ? { body: curBody } : {}),
          signal: init?.signal,
          redirect: 'manual',
        };
    firstHop = false;
    const r = await fetch(reqInput, reqInit);
    if (!manualRedirect && r.status >= 300 && r.status < 400) {
      const loc = r.headers.get('location');
      if (loc) {
        try { await r.body?.cancel(); } catch {}
        let nextUrl;
        try { nextUrl = new URL(loc, currentUrl).href; } catch { throw Object.assign(new Error('Invalid redirect target'), { status: 403 }); }
        curHeaders = stripSensitiveHeadersForCrossOrigin(curHeaders, currentUrl, nextUrl);
        if (r.status !== 307 && r.status !== 308) {
          curMethod = 'GET';
          curBody = undefined;
        }
        currentUrl = nextUrl;
        continue;
      }
    }
    return r;
  }
  throw Object.assign(new Error('Too many redirects'), { status: 502 });
}
async function sandboxFetch(input, init) {
  const ctx = scrapeCtx.getStore();
  if (!ctx) return safeScraperFetch(input, init);
  if (ctx.signal && ctx.signal.aborted) {
    throw (ctx.signal.reason instanceof Error ? ctx.signal.reason : new Error('aborted'));
  }
  const remainingMs = Number.isFinite(ctx.deadlineAt) ? (ctx.deadlineAt - Date.now()) : (IS_TERMUX ? 9000 : 15000);
  if (remainingMs <= 0) throw new Error('aborted: deadline');
  return withScraperHttpPermit(ctx.signal, async () => {
    if (ctx.signal && ctx.signal.aborted) {
      throw (ctx.signal.reason instanceof Error ? ctx.signal.reason : new Error('aborted'));
    }
    const remNow = Number.isFinite(ctx.deadlineAt) ? (ctx.deadlineAt - Date.now()) : (IS_TERMUX ? 9000 : 15000);
    if (remNow <= 0) throw new Error('aborted: deadline');
    const timeoutCap = Math.max(500, Math.min(IS_TERMUX ? 9000 : 15000, remNow));
    const signals = [ctx.signal, AbortSignal.timeout(timeoutCap)];
    if (init && init.signal) signals.push(init.signal);
    if (input && typeof input === 'object' && input.signal) signals.push(input.signal);
    const mergedSignal = combineAbortSignals(signals);
    const nextInit = init ? { ...init, signal: mergedSignal } : { signal: mergedSignal };
    return safeScraperFetch(input, nextInit);
  });
}
sandboxFetch.__nuvioRetry = true;
const FETCH_SHIM = Object.assign((...a) => sandboxFetch(...a), { default: (...a) => sandboxFetch(...a), __nuvioRetry: true });

function sanitizeProviderCode(code) {
  const raw = String(code || '');
  if (!raw) return raw;
  let s = raw;
  if (s.includes('__FETCH_RETRY_PRELUDE__')) {
    s = s.replace(/(^|\r?\n)[ \t]*\/\*[ \t]*__FETCH_RETRY_PRELUDE__(?:(?!\*\/)[\s\S])*?\*\/\s*\(function\s*\(\)\s*\{[\s\S]*?\}\)\(\);?/g, '$1/* stripped fetch retry prelude */');
  }
  if (s.includes('__CHAIN_RETRY_POSTLUDE__')) {
    s = s.replace(/(^|\r?\n)[ \t]*\/\*[ \t]*__CHAIN_RETRY_POSTLUDE__(?:(?!\*\/)[\s\S])*?\*\/\s*\(function\s*\(\)\s*\{[\s\S]*?\}\)\(\);?/g, '$1/* stripped chain retry postlude */');
  }
  if (s.includes('Date.now')) {
    s = s.replace(/while\s*\(\s*Date\.now\(\)\s*-\s*[A-Za-z_$][\w$]*\s*<\s*[^)]+\)\s*\{\s*\}/g, '{}');
  }
  if (s !== raw) {
    try {
      new vm.Script(s, { filename: 'sanitize-check.js' });
    } catch {
      return raw;
    }
  }
  return s;
}

function loadProvider(code, id) {
  const src = sanitizeProviderCode(String(code || ''));
  if (!src.trim() || !/\bgetStreams\b/.test(src)) {
    return {};
  }
  return {
    _sandbox: 'quickjs-wasm',
    _id: String(id || ''),
    async getStreams(tmdbId, mediaType, season, episode, ctx = {}) {
      const { runScraper } = await import('../kraptor-bridge/nuvio-host.mjs');
      const timeoutMs = Math.max(3000, Math.min(45000, Number(ctx?.timeoutMs || 25000)));
      const res = await runScraper({
        code: src,
        scraperId: String(id || "plugin"),
        args: { tmdbId, mediaType, season, episode },
        timeoutMs,
        signal: ctx?.signal,
        diag: ctx?.diag || null,
      });
      return Array.isArray(res?.results) ? res.results : [];
    },
  };
}

// ─── Fetch & deduplicate providers from all repos ─────────────────────────────
const PROVIDER_SCRIPT_CACHE_TTL_MS = Math.max(60000, parseInt(process.env.MEGA_PROVIDER_CACHE_TTL_MS || String(6 * 60 * 60 * 1000), 10) || (6 * 60 * 60 * 1000));
function isProviderScriptDiskCacheEnabled() {
  if (process.env.LANETTIRR_DISABLE_PROVIDER_CACHE === '1') return false;
  if (process.env.NODE_ENV === 'test' && process.env.LANETTIRR_ENABLE_PROVIDER_CACHE !== '1') return false;
  return true;
}
function getProviderScriptCacheDir() {
  return path.join(DATA_DIR, '.provider-script-cache');
}
async function fetchProviderScriptWithCache(fileUrl, timeoutMs = 20000) {
  if (!isProviderScriptDiskCacheEnabled()) {
    return await httpGet(fileUrl, {}, timeoutMs);
  }
  const cacheDir = getProviderScriptCacheDir();
  const key = crypto.createHash('sha256').update(String(fileUrl || '')).digest('hex').slice(0, 32);
  const jsPath = path.join(cacheDir, key + '.js');
  const metaPath = path.join(cacheDir, key + '.meta.json');
  let cachedCode = null;
  let cachedMeta = null;
  try {
    if (fs.existsSync(jsPath) && fs.existsSync(metaPath)) {
      const rawMeta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
      if (rawMeta && rawMeta.url === fileUrl) {
        cachedMeta = rawMeta;
        cachedCode = fs.readFileSync(jsPath, 'utf8');
      }
    }
  } catch {}
  const now = Date.now();
  if (cachedCode && cachedMeta && Number.isFinite(cachedMeta.fetchedAt) && (now - cachedMeta.fetchedAt) < PROVIDER_SCRIPT_CACHE_TTL_MS) {
    return cachedCode;
  }
  const reqHeaders = {};
  if (cachedMeta && cachedMeta.etag) reqHeaders['If-None-Match'] = String(cachedMeta.etag);
  const writeCache = (code, etag) => {
    try {
      fs.mkdirSync(cacheDir, { recursive: true });
      const tmpJs = jsPath + '.tmp.' + process.pid + '.' + Math.random().toString(36).slice(2, 7);
      const tmpMeta = metaPath + '.tmp.' + process.pid + '.' + Math.random().toString(36).slice(2, 7);
      fs.writeFileSync(tmpJs, code, 'utf8');
      fs.renameSync(tmpJs, jsPath);
      fs.writeFileSync(tmpMeta, JSON.stringify({ url: fileUrl, etag: etag || '', fetchedAt: Date.now() }), 'utf8');
      fs.renameSync(tmpMeta, metaPath);
    } catch {}
  };
  try {
    const resp = await httpGet(fileUrl, reqHeaders, timeoutMs, 1, { fullResponse: true });
    if (resp && resp.status === 304 && cachedCode) {
      writeCache(cachedCode, resp.headers?.etag || cachedMeta?.etag || '');
      return cachedCode;
    }
    if (resp && resp.status >= 200 && resp.status < 300 && typeof resp.body === 'string') {
      writeCache(resp.body, resp.headers?.etag || '');
      return resp.body;
    }
    const err = new Error(`HTTP ${resp ? resp.status : 0} — ${fileUrl}`);
    err.status = resp ? resp.status : 0;
    throw err;
  } catch (err) {
    if (cachedCode) return cachedCode;
    throw err;
  }
}
async function loadAll() {
  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('  Loading providers from all repos...');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');

  // Fetch all manifests in parallel
  const manifests = await Promise.allSettled(
    REPOS.map(repo =>
      fetchManifestJson(repo.manifestUrl, 25000)
        .then(parsed => ({ repo, parsed }))
    )
  );

  // Deduplicate: first repo to claim an ID wins
  const seen      = new Map();  // normalised id → { meta, repo }
  const loadQueue = [];         // { meta, repo, normId }

  for (const result of manifests) {
    if (result.status === 'rejected') {
      console.warn(`  ⚠️  Failed to fetch manifest:`, result.reason?.message);
      continue;
    }
    const { repo, parsed } = result.value;
    if (!parsed) { console.warn(`  ⚠️  Bad JSON from ${repo.name}`); continue; }

    const scrapers = Array.isArray(parsed) ? parsed : (parsed.scrapers || []);
    let added = 0, skipped = 0;

    for (const entry of scrapers) {
      if (!entry.enabled) continue;
      if (isTorrentScraper(entry)) continue;
      if (isNonVodScraper(entry)) continue;
      const normId = (entry.id || '').toLowerCase().trim();
      if (!normId) continue;

      if (seen.has(normId)) {
        skipped++;
      } else {
        seen.set(normId, { meta: entry, repo });
        loadQueue.push({ meta: entry, repo, normId });
        added++;
      }
    }
    console.log(`  📋  ${repo.name}: ${added} unique, ${skipped} duplicate(s) skipped`);
  }

  console.log(`\n  🔄  Loading ${loadQueue.length} unique providers...\n`);

  // Fetch & vm-load via sliding worker pool (concurrency 8)
  const loaded = [];

  await runPool(loadQueue, IS_TERMUX ? 4 : IS_LOW_MEM ? 5 : 8, async ({ meta, repo, normId }) => {
    const fileUrl = (String(meta.filename).startsWith('http://') || String(meta.filename).startsWith('https://')) ? meta.filename : `${repo.base}/${meta.filename}`;
    try {
      const code = await fetchProviderScriptWithCache(fileUrl, 20000);
      const mod  = loadProvider(code, normId);
      if (typeof mod.getStreams !== 'function') {
        console.warn(`  ⚠️  ${meta.name} [${repo.name}]: no getStreams()`);
        return;
      }
      const enInfo = enRepoSlugFromFilename(meta.filename);
      loaded.push({ meta, repo, getStreams: mod.getStreams, _repoId: enInfo.id, _repoIds: new Set([enInfo.id]), _repoKey: enInfo.key });
      console.log(`  ✅  ${meta.name.padEnd(24)} [${repo.name}]`);
    } catch (e) {
      console.error(`  ❌  ${meta.name} [${repo.name}]: ${e.message}`);
    }
  });

  // Only a broad failure means a fetch problem: one dead repo must not freeze the list.
  const failedManifests = manifests.filter(r => r.status === 'rejected' || !r.value.parsed).length;
  const degraded = failedManifests * 2 >= manifests.length
    || loaded.length === 0 || loaded.length < loadQueue.length / 2;

  // Add TR Hub as a direct local upstream provider (CS3 + all TR Nuvio repos)
  loaded.push(buildTrHubProvider());
  loaded.push(build111477Provider());

  console.log(`\n  🎬  ${loaded.length} providers ready\n`);

  return { loaded, meta: buildStremioMeta(loaded), degraded };
}

function buildTrHubProvider() {
  const trHubImdbCache = new Map();
  return {
    meta: { id: 'trhub', name: 'TR Hub', supportedTypes: ['movie', 'tv'] },
    repo: { name: 'TR Hub' },
    _repoId: 'tr_trhub',
    _repoIds: new Set(['tr_trhub']),
    getStreams: async (tmdbId, mediaType, season, episode, reqOpts = {}) => {
      try {
        const startAt = Date.now();
        const signal = reqOpts?.signal || null;
        const trTimeout = Number.isFinite(reqOpts?.timeoutMs) && reqOpts.timeoutMs > 0 ? Math.max(10000, reqOpts.timeoutMs) : 34000;
        const kind = mediaType === 'tv' || mediaType === 'series' ? 'tv' : 'movie';
        let imdb = /^tt\d+$/i.test(String(tmdbId || ''))
          ? String(tmdbId)
          : (/^tt\d+$/i.test(String(reqOpts?.imdbId || '')) ? String(reqOpts.imdbId) : trHubImdbCache.get(kind + ':' + tmdbId));
        if (!imdb) {
          for (const key of TMDB_KEYS.filter(Boolean)) {
            if (signal && signal.aborted) return [];
            try {
              const txt = await httpGet(`https://api.themoviedb.org/3/${kind}/${encodeURIComponent(tmdbId)}/external_ids?api_key=${key}`, {}, 8000, 1, { signal });
              const j = safeJson(txt);
              if (j && j.imdb_id) { imdb = String(j.imdb_id); trHubImdbCache.set(kind + ":" + tmdbId, imdb); capMap(trHubImdbCache, 500); break; }
            } catch {}
          }
        }
        if (!imdb || (signal && signal.aborted)) return [];
        const stType = kind === 'tv' ? 'series' : 'movie';
        const stId = stType === 'series' ? `${imdb}:${season || 1}:${episode || 1}` : imdb;
        const remMs = Math.max(4000, trTimeout - (Date.now() - startAt));
        const reqTimeout = Math.max(5000, remMs - 500);
        const maxWaitCap = Math.max(4000, remMs - 2200);
        // TR Hub tum CS3 + Nuvio saglayicilarini taramak icin ayarlanan surenin tamamini kullanir.
        // Eskiden 10.5-13 sn'lik "yumusak" sure ve 21 sn tavan vardi; 25 sn ayarda bile tarama yarida kesiliyordu.
        const hardWait = Math.max(4000, Math.min(reqTimeout - 1500, maxWaitCap));
        const softWait = hardWait;
        const askHub = async (waitMs, timeoutMs) => {
        const txt = await httpGet(`${HUB_URL}/g/tr/stream/${stType}/${encodeURIComponent(stId)}.json?wait=${Math.round(waitMs)}&hard=${Math.round(hardWait)}`, {}, timeoutMs, 0, { signal });
        const j = safeJson(txt);
        const mapped = ((j && j.streams) || []).map((s) => {
          if (!s || !s.url) return null;
          let u = String(s.url);
          const headers = {};
          try {
            const pu = new URL(u);
            if ((pu.hostname === '127.0.0.1' || pu.hostname === 'localhost' || pu.hostname === HUB_PARSED.host) && pu.pathname === '/px' && pu.searchParams.get('u')) {
              u = pu.searchParams.get('u');
              if (pu.searchParams.get('r')) headers.Referer = pu.searchParams.get('r');
              if (pu.searchParams.get('o')) headers.Origin = pu.searchParams.get('o');
            }
          } catch {}
          const title = String(s.title || '').replace(/\r?\n/g, ' · ');
          return { name: s.name || 'TR Hub', title, url: u, headers, _fromTrHub: true };
        }).filter(Boolean);
        if (j && j.partial) mapped._partial = true;
        return mapped;
        };
        const full = askHub(softWait, reqTimeout);
        if (typeof reqOpts?.onPartial !== 'function') return await full;
        let finished = false;
        const watched = full.finally(() => { finished = true; });
        (async () => {
          // A short wait returns the sources found so far by the scan that is already running.
          while (!finished && !signal?.aborted) {
            await new Promise(r => setTimeout(r, 1000));
            if (finished || signal?.aborted) return;
            const soFar = await askHub(1000, 5000).catch(() => []);
            if (!finished && !signal?.aborted) reqOpts.onPartial(soFar);
          }
        })();
        return await watched;
      } catch (e) {
        if (!/aborted: target/.test(String(e?.message || ''))) console.error('[TR Hub] getStreams failed:', e && e.message ? e.message : e);
        return [];
      }
    },
  };
}

const ST111477_CFG_B64 = Buffer.from('https://a.111477.xyz::limit=15', 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
function build111477Provider() {
  const imdbCache = new Map();
  return {
    meta: { id: 'st111477', name: '111477', supportedTypes: ['movie', 'tv'], contentLanguage: ['en'], filename: 'https://st.111477.xyz/111477.js' },
    repo: { name: 'EN Hub' },
    _repoId: 'en_st_111477_xyz',
    _repoIds: new Set(['en_st_111477_xyz']),
    _repoKey: 'st.111477.xyz',
    getStreams: async (tmdbId, mediaType, season, episode, reqOpts = {}) => {
      try {
        const signal = reqOpts?.signal || null;
        const kind = mediaType === 'tv' || mediaType === 'series' ? 'tv' : 'movie';
        let imdb = /^tt\d+$/i.test(String(tmdbId || ''))
          ? String(tmdbId)
          : (/^tt\d+$/i.test(String(reqOpts?.imdbId || '')) ? String(reqOpts.imdbId) : imdbCache.get(kind + ':' + tmdbId));
        if (!imdb) {
          for (const key of TMDB_KEYS.filter(Boolean)) {
            if (signal && signal.aborted) return [];
            try {
              const txt = await httpGet('https://api.themoviedb.org/3/' + kind + '/' + encodeURIComponent(tmdbId) + '/external_ids?api_key=' + key, {}, 6000, 1, { signal });
              const j = safeJson(txt);
              if (j && j.imdb_id) { imdb = String(j.imdb_id); imdbCache.set(kind + ':' + tmdbId, imdb); capMap(imdbCache, 500); break; }
            } catch {}
          }
        }
        if (!imdb || (signal && signal.aborted)) return [];
        const stType = kind === 'tv' ? 'series' : 'movie';
        const stId = stType === 'series' ? (imdb + ':' + (season || 1) + ':' + (episode || 1)) : imdb;
        const reqTimeout = Number.isFinite(reqOpts?.timeoutMs) && reqOpts.timeoutMs > 0 ? Math.min(9000, Math.max(4000, reqOpts.timeoutMs)) : 8000;
        const txt = await httpGet('https://st.111477.xyz/config/' + ST111477_CFG_B64 + '/stream/' + stType + '/' + encodeURIComponent(stId) + '.json', {}, reqTimeout, 0, { signal });
        const j = safeJson(txt);
        return ((j && j.streams) || []).map((s) => {
          if (!s || typeof s.url !== 'string' || !/^https?:\/\//i.test(s.url.trim())) return null;
          const rawTitle = String(s.title || s.description || s.name || '').replace(/\r?\n/g, ' · ').trim();
          const quality = detectResolution(rawTitle) || '1080p';
          const sm = rawTitle.match(/\b([0-9]+(?:\.[0-9]+)?\s*(?:GB|MB))\b/i);
          const size = sm ? sm[1].toUpperCase() : undefined;
          const hdrs = (s.behaviorHints && s.behaviorHints.proxyHeaders && s.behaviorHints.proxyHeaders.request && typeof s.behaviorHints.proxyHeaders.request === 'object')
            ? s.behaviorHints.proxyHeaders.request
            : undefined;
          return { name: '111477', title: rawTitle || '111477', url: s.url.trim(), quality, ...(size ? { size } : {}), ...(hdrs ? { headers: hdrs } : {}) };
        }).filter(Boolean);
      } catch {
        return [];
      }
    },
  };
}
function customStremioProviderId(item) {
  const id = String((item && item.id) || "").trim().toLowerCase();
  if (id) return "custom_stremio_" + id;
  const nm = slugRepo((item && (item.name || item.url)) || "stremio");
  return "custom_stremio_" + (nm || "addon");
}
function buildCustomStremioStreamUrl(manifestUrl, mediaType, stId) {
  let u;
  try { u = new URL(String(manifestUrl || "").trim()); } catch { return ""; }
  if (u.protocol !== "https:") return "";
  const stType = (mediaType === "tv" || mediaType === "series") ? "series" : "movie";
  let basePath = (u.pathname || "/").replace(/\/manifest\.json$/i, "").replace(/\/+$/, "");
  u.pathname = basePath + "/stream/" + stType + "/" + encodeURIComponent(String(stId || "")) + ".json";
  return u.toString();
}
function sanitizeCustomStreamHeaders(rawHdrs) {
  if (!rawHdrs || typeof rawHdrs !== "object" || Array.isArray(rawHdrs)) return undefined;
  const out = {};
  let cnt = 0;
  for (const [k, v] of Object.entries(rawHdrs)) {
    if (cnt >= 12) break;
    const key = String(k || "").trim();
    const val = String(v === undefined || v === null ? "" : v).trim();
    if (!key || !val || key.length > 64 || val.length > 1024) continue;
    if (/[\r\n]/.test(key) || /[\r\n]/.test(val)) continue;
    if (/^(host|content-length|connection|transfer-encoding)$/i.test(key)) continue;
    out[key] = val;
    cnt++;
  }
  return cnt > 0 ? out : undefined;
}
function isSafePublicStreamUrl(rawUrl) {
  let u;
  try { u = new URL(String(rawUrl || "").trim()); } catch { return false; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return false;
  const cleanHost = (u.hostname || "").replace(/^\[|\]$/g, "").toLowerCase();
  if (
    !cleanHost ||
    cleanHost === "localhost" ||
    cleanHost.endsWith(".localhost") ||
    cleanHost.endsWith(".local") ||
    cleanHost.endsWith(".internal") ||
    cleanHost === "metadata" ||
    cleanHost.startsWith("metadata.") ||
    (net.isIP(cleanHost) && isPrivateOrLoopbackIp(cleanHost))
  ) {
    return false;
  }
  return true;
}
// Accepts "👤 42", "Seeders: 1,234" and "42 seeds". Thousands separators are part of the number.
function parseSeedCount(text) {
  const m = String(text || "").match(/(?:👤|👥|\bseed(?:er)?s?\b\s*[:=]?)\s*(\d{1,3}(?:,\d{3})+|\d+)(?![.,]?\d)|(?<![\d.,])(\d{1,3}(?:,\d{3})+|\d+)\s*seed(?:er)?s?\b/iu);
  const n = m ? Number(String(m[1] || m[2]).replace(/,/g, "")) : 0;
  return Number.isFinite(n) && n > 0 ? n : 0;
}
function parseCustomStremioStreams(rawStreams, item, opts = {}) {
  const list = Array.isArray(rawStreams) ? rawStreams.slice(0, 40) : [];
  const label = String((item && item.name) || "Stremio").trim().slice(0, 60);
  const out = [];
  let torCount = 0;
  const allowTorHttp = opts.allowTorHttp !== false && typeof torHttp !== "undefined" && torHttp && typeof torHttp.isAvailable === "function" && torHttp.isAvailable();
  const portNum = Number(opts.port || PORT) || 17410;
  for (const s of list) {
    if (!s || typeof s !== "object") continue;
    const titleParts = [];
    const sName = String(s.name || "").replace(/\r?\n/g, " · ").trim();
    const sDesc = String(s.title || s.description || "").replace(/\r?\n/g, " · ").trim();
    if (sName && sName.toLowerCase() !== label.toLowerCase()) titleParts.push(sName);
    if (sDesc) titleParts.push(sDesc);
    const rawTitle = titleParts.join(" · ").trim() || label;
    const quality = detectResolution(rawTitle) || "1080p";
    const sm = rawTitle.match(/\b([0-9]+(?:\.[0-9]+)?\s*(?:GB|MB))\b/i);
    const videoSizeBytes = Number(s.behaviorHints && s.behaviorHints.videoSize) || 0;
    let size = sm ? sm[1].toUpperCase() : undefined;
    if (!size && videoSizeBytes > 0) {
      size = videoSizeBytes >= 1024 ** 3
        ? (videoSizeBytes / (1024 ** 3)).toFixed(2) + " GB"
        : Math.round(videoSizeBytes / (1024 ** 2)) + " MB";
    }
    if (typeof s.url === "string" && s.url.trim()) {
      const u = s.url.trim();
      if (!isSafePublicStreamUrl(u)) continue;
      const hdrs = sanitizeCustomStreamHeaders(s.behaviorHints && s.behaviorHints.proxyHeaders && s.behaviorHints.proxyHeaders.request);
      out.push({
        name: label,
        title: rawTitle,
        url: u,
        quality,
        ...(size ? { size } : {}),
        ...(hdrs ? { headers: hdrs } : {}),
        _customStremio: true,
        _customRepoId: item && item.id ? item.id : "",
      });
      continue;
    }
    const hash = typeof s.infoHash === "string" ? s.infoHash.trim().toLowerCase() : "";
    if (allowTorHttp && torCount < 8 && /^[a-f0-9]{40}$/i.test(hash)) {
      const trackers = Array.isArray(s.sources) ? s.sources.filter(x => typeof x === "string").slice(0, 12) : [];
      const tok = torHttp.register({
        infoHash: hash,
        fileIdx: Number.isInteger(s.fileIdx) ? s.fileIdx : undefined,
        fileName: rawTitle,
        sources: trackers,
        sizeBytes: videoSizeBytes,
      });
      if (tok) {
        torCount++;
        out.push({
          name: label + " (Torrent)",
          title: rawTitle,
          url: "http://127.0.0.1:" + portNum + "/tor-stream/" + tok,
          quality,
          ...(size ? { size, _torSizeStr: size } : {}),
          ...(function(){ const n = parseSeedCount(rawTitle); return n > 0 ? { _torSeeds: n } : {}; })(),
          _isTorHttp: true,
          _isTorrent: true,
          _latencyMs: 250,
          _customStremio: true,
          _customRepoId: item && item.id ? item.id : "",
        });
      }
    }
  }
  return out;
}
const customStremioImdbCache = new Map();
function buildCustomStremioProvider(item, opts = {}) {
  const pid = customStremioProviderId(item);
  const label = String((item && item.name) || "Stremio").trim().slice(0, 60);
  const mInfo = (item && item.manifestInfo && typeof item.manifestInfo === "object") ? item.manifestInfo : null;
  const types = (mInfo && Array.isArray(mInfo.types) && mInfo.types.length) ? mInfo.types : ["movie", "series"];
  const idPrefixes = (mInfo && Array.isArray(mInfo.idPrefixes)) ? mInfo.idPrefixes : [];
  const fetchImpl = opts.fetchImpl || safeFetch;
  return {
    meta: {
      id: pid,
      name: label,
      supportedTypes: types.map(t => t === "series" ? "tv" : t),
      contentLanguage: ["en"],
      filename: item.url,
    },
    repo: { name: "Özel Stremio" },
    _repoId: "en_custom_stremio",
    _repoIds: new Set(["en_custom_stremio"]),
    _repoKey: "custom-stremio",
    _isCustomStremio: true,
    _customRepoId: item.id,
    getStreams: async (tmdbId, mediaType, season, episode, reqOpts = {}) => {
      try {
        const signal = reqOpts?.signal || null;
        const kind = (mediaType === "tv" || mediaType === "series") ? "tv" : "movie";
        const stType = kind === "tv" ? "series" : "movie";
        if (types.length && !types.includes(stType) && !(stType === "series" && types.includes("anime"))) {
          return [];
        }
        const wantsTmdbOnly = idPrefixes.length > 0 && idPrefixes.some(p => p.toLowerCase().startsWith("tmdb")) && !idPrefixes.some(p => p.toLowerCase().startsWith("tt"));
        let baseId = "";
        if (wantsTmdbOnly && /^\d+$/.test(String(tmdbId || ""))) {
          baseId = "tmdb:" + String(tmdbId);
        } else {
          let imdb = /^tt\d+$/i.test(String(tmdbId || ""))
            ? String(tmdbId)
            : (/^tt\d+$/i.test(String(reqOpts?.imdbId || "")) ? String(reqOpts.imdbId) : customStremioImdbCache.get(kind + ":" + tmdbId));
          if (!imdb && /^\d+$/.test(String(tmdbId || ""))) {
            for (const key of TMDB_KEYS.filter(Boolean)) {
              if (signal && signal.aborted) return [];
              try {
                const txt = await httpGet("https://api.themoviedb.org/3/" + kind + "/" + encodeURIComponent(tmdbId) + "/external_ids?api_key=" + key, {}, 6000, 1, { signal });
                const j = safeJson(txt);
                if (j && j.imdb_id) { imdb = String(j.imdb_id); customStremioImdbCache.set(kind + ":" + tmdbId, imdb); capMap(customStremioImdbCache, 500); break; }
              } catch {}
            }
          }
          if (imdb) baseId = imdb;
          else if (idPrefixes.some(p => p.toLowerCase().startsWith("tmdb")) && /^\d+$/.test(String(tmdbId || ""))) baseId = "tmdb:" + String(tmdbId);
        }
        if (!baseId || (signal && signal.aborted)) return [];
        const stId = stType === "series" ? (baseId + ":" + (season || 1) + ":" + (episode || 1)) : baseId;
        const streamUrl = buildCustomStremioStreamUrl(item.url, stType, stId);
        if (!streamUrl) return [];
        const reqTimeout = Number.isFinite(reqOpts?.timeoutMs) && reqOpts.timeoutMs > 0 ? Math.min(9500, Math.max(4000, reqOpts.timeoutMs)) : 8000;
        const reqSignal = combineAbortSignals([signal, AbortSignal.timeout(reqTimeout)]);
        const { res } = await fetchImpl(streamUrl, {
          headers: { "User-Agent": "Lanettirr/1.0", "Accept": "application/json, */*" },
          signal: reqSignal,
        });
        if (!res || !res.ok) {
          const err = new Error("HTTP " + (res ? res.status : 0));
          err.status = res ? res.status : 0;
          throw err;
        }
        const txt = await res.text();
        if (!txt || txt.length > 2 * 1024 * 1024) return [];
        const j = safeJson(txt);
        return parseCustomStremioStreams(j && j.streams, item, opts);
      } catch (err) {
        if (err && /HTTP\s+(403|405|522|523|530)|timeout|aborted|ENOTFOUND|EAI_AGAIN/i.test(String(err.message || ""))) throw err;
        return [];
      }
    },
  };
}
let customStremioProvidersCache = { sig: "", list: [] };
function getCustomStremioProviders() {
  const items = loadCustomRepos().filter(x => x && x.type === "stremio" && typeof x.url === "string" && x.url.trim());
  const sig = items.map(x => (x.id || "") + "|" + x.url + "|" + (x.name || "")).join("\n");
  if (customStremioProvidersCache.sig === sig) return customStremioProvidersCache.list;
  const list = items.map(it => buildCustomStremioProvider(it));
  customStremioProvidersCache = { sig, list };
  return list;
}
function buildStremioMeta(loaded) {
  const types = [...new Set(
    loaded.flatMap(p => (p.meta.supportedTypes || ['movie','tv'])
      .map(t => t === 'tv' || t === 'anime' ? 'series' : t)
      .filter(t => ['movie','series'].includes(t))
    )
  )];
  return {
    id          : 'community.nuvio.mega.bridge',
    version     : getLocalVersion(),
    name        : 'Lanettirr',
    description : `${loaded.length} providers from TR Hub + EN Hub`,
    logo        : 'https://raw.githubusercontent.com/yoruix/nuvio-providers/main/Assets/Logo-2.png',
    resources   : ['stream'],
    types       : types.length ? types : ['movie','series'],
    idPrefixes  : ['tt','tmdb:'],
    catalogs    : [],
    behaviorHints: { configurable:false, configurationRequired:false },
  };
}
// ─── Cache management ─────────────────────────────────────────────────────────
let enProvidersLoaded = false;
const PROVIDER_RELOAD_RETRY_MS = 60000;
const PROVIDER_RELOAD_RETRY_MAX_MS = 30 * 60000;
let providerReloadFailures = 0;
async function ensureProviders(opts = {}) {
  const needEn = opts.needEn !== false;
  if (!needEn) {
    if (!providers || !providers.length) {
      providers = [buildTrHubProvider()];
      stremioMeta = buildStremioMeta(providers);
    }
    return;
  }
  if (enProvidersLoaded && providers && (Date.now() - lastLoad) < CACHE_TTL_MS) return;
  // A usable but expired list is refreshed in the background: a full reload takes long enough
  // on phones to push the request that triggered it past the client timeout.
  const hasUsableList = Boolean(enProvidersLoaded && providers && providers.length > 5);
  if (loadPromise) return hasUsableList ? undefined : loadPromise;

  const keepListAndRetry = (why) => {
    const retryMs = Math.min(PROVIDER_RELOAD_RETRY_MS * 2 ** providerReloadFailures++, PROVIDER_RELOAD_RETRY_MAX_MS);
    console.warn('  Keeping the previous provider list (' + why + '), retrying in ' + Math.round(retryMs / 60000) + ' min.');
    lastLoad = Date.now() - CACHE_TTL_MS + retryMs;
  };

  loadPromise = loadAll()
    .then(({ loaded, meta, degraded }) => {
      loadPromise = null;
      if (degraded && hasUsableList) { keepListAndRetry('degraded reload'); return; }
      if (!degraded) providerReloadFailures = 0;
      providers   = loaded;
      stremioMeta = meta;
      enProvidersLoaded = loaded.length > 1;
      lastLoad    = loaded.length > 5 ? Date.now() : (Date.now() - CACHE_TTL_MS + 30000);
    })
    .catch((e) => {
      console.error('Fatal load error:', e.message);
      loadPromise = null;
      if (hasUsableList) { keepListAndRetry(e.message); return; }
      if (!providers || !providers.length) { providers = [buildTrHubProvider()]; stremioMeta = buildStremioMeta(providers); }
    });

  return hasUsableList ? undefined : loadPromise;
}

// ─── Parse Stremio ID ─────────────────────────────────────────────────────────
// ─── Multi-language lazy loader & config parser ─────────────────────────────
const langProviderCache = new Map();
const langLoadPromises = new Map();
const ALL_QUALS = ["2160p", "1440p", "1080p", "720p", "480p"];
const ALL_QUALS_SET = new Set(ALL_QUALS);
const DEFAULT_QUALS = ["2160p", "1440p", "1080p", "720p"];
function normalizeQualToken(q) {
  const s = String(q || "").trim().toLowerCase();
  if (s === "4k" || s === "2160p" || s === "uhd" || s === "8k" || s === "4320p") return "2160p";
  if (s === "2k" || s === "1440p" || s === "qhd") return "1440p";
  if (s === "1080p" || s === "fhd") return "1080p";
  if (s === "720p" || s === "hd") return "720p";
  if (s === "480p" || s === "sd") return "480p";
  return null;
}
function isQualAllowed(res, cfg) {
  const allowed = (cfg && cfg.qualSet && cfg.qualSet.size) ? cfg.qualSet : ((cfg && cfg.quals && cfg.quals.length) ? new Set(cfg.quals) : ALL_QUALS_SET);
  if (!res) return false;
  if (!ALLOWED_RES.has(res)) return false;
  if (res === "4320p") return allowed.has("2160p");
  if (res === "576p") return allowed.has("480p") || allowed.has("720p");
  return allowed.has(res);
}
function extractStreamSizeBytes(s) {
  if (!s || typeof s !== "object") return 0;
  const direct = Number(s._torSizeBytes || s._sizeBytes || (s._torMeta && s._torMeta.sizeBytes) || (s.behaviorHints && s.behaviorHints.videoSize) || 0);
  if (Number.isFinite(direct) && direct > 0) return direct;
  const txt = [s.size, s.title, s.name].filter(Boolean).join(" ");
  const m = txt.match(/\b([0-9]+(?:\.[0-9]+)?)\s*(TB|TiB|GB|GiB|MB|MiB)\b/i);
  if (!m) return 0;
  const val = parseFloat(m[1]);
  if (!Number.isFinite(val) || val <= 0) return 0;
  const unit = m[2].toLowerCase();
  if (unit === "tb" || unit === "tib") return Math.round(val * 1024 * 1024 * 1024 * 1024);
  if (unit === "gb" || unit === "gib") return Math.round(val * 1024 * 1024 * 1024);
  return Math.round(val * 1024 * 1024);
}
function isStreamCompatAllowed(s, cfg) {
  if (!s || !cfg) return true;
  const noDv = Boolean(cfg.noDv);
  const noHdr = Boolean(cfg.noHdr);
  const noRemux = Boolean(cfg.noRemux);
  const maxGb = Number(cfg.maxGb) > 0 ? Number(cfg.maxGb) : 0;
  if (!noDv && !noHdr && !noRemux && !maxGb) return true;
  const mm = (s._mediaMeta && typeof s._mediaMeta === "object")
    ? s._mediaMeta
    : ((s._torMeta && s._torMeta.mediaMeta && typeof s._torMeta.mediaMeta === "object") ? s._torMeta.mediaMeta : null);
  const txt = [s.name, s.title, s.description, s.filename, mm && mm.hdr, mm && mm.source].filter(Boolean).join(" ");
  if (noDv || noHdr) {
    const isDv = Boolean(mm && (/^dv$/i.test(String(mm.hdr || "")) || /dolby\s*vision/i.test(String(mm.hdr || "")) || mm.dv))
      || /\b(?:dolby[\s._-]?vision|dovi|dv)\b/i.test(txt);
    if (isDv) return false;
  }
  if (noHdr) {
    const isHdr = Boolean(mm && mm.hdr && !/^sdr$/i.test(String(mm.hdr)))
      || /\b(?:hdr10\+?|hdr|hlg|10[\s._-]?bit\s*hdr)\b/i.test(txt);
    if (isHdr) return false;
  }
  if (noRemux) {
    const isRemux = Boolean(mm && /remux/i.test(String(mm.source || "")))
      || /\b(?:bd[\s._-]?)?remux\b/i.test(txt);
    if (isRemux) return false;
  }
  if (maxGb > 0) {
    const bytes = extractStreamSizeBytes(s);
    if (bytes > 0 && bytes > maxGb * 1024 * 1024 * 1024) return false;
  }
  return true;
}
const DEFAULT_CFG_STR = "langs=en&quals=2160p,1440p,1080p,720p&qlm=all&qlim=1&hublim=0&ssort=qual:desc,dub:desc,bitrate:desc,speed:asc&hsort=code_asc&stop=auto&hseq=1&fb=1&fbto=auto&mix=1&mixp2p=1&ltv=0&kt=0&torm=both&torms=20&trcat=1";
function parseConfig(raw) {
  const defMap = { "2160p": 1, "1440p": 1, "1080p": 1, "720p": 1, "480p": 1 };
  const def = {
    langs: ["en", "tr"],
    quals: DEFAULT_QUALS.slice(),
    qualSet: new Set(DEFAULT_QUALS),
    mode: "direct",
    mega: false,
    no4k: false,
    qlimMode: "all",
    qlimAll: 1,
    qlimMap: { ...defMap },
    hubLim: 0,
    streamSort: "qual:desc,dub:desc,bitrate:desc,speed:asc",
    sortRules: [{ k: "qual", d: "desc" }, { k: "dub", d: "desc" }, { k: "bitrate", d: "desc" }, { k: "speed", d: "asc" }],
    hubSort: "code_asc",
    megaPos: "top",
    hubSeq: false,
    failover: false,
    failoverAuto: true,
    failoverSec: 15,
    timeoutSec: DEFAULT_TIMEOUT_SEC,
    stopRule: buildAutoStopRule(["en", "tr"], { quals: DEFAULT_QUALS, qualSet: new Set(DEFAULT_QUALS) }),
    mixOn: true,
    mixMode: "mixhub",
    mixOnly: false,
    mixLim: 1,
    mixBy: "qual",
    mixAud: "audio",
    mixScope: "all",
    mixLangs: [],
    mixQualScope: "all",
    mixQuals: [],
    mixSync: true,
    mixP2pEqual: true,
    mixTor: true,
    liveTv: true,
    ltvAll: false,
    kickTwitch: true,
    ktAll: false,
    ktPlats: [],
    ltvCats: [],
    offLtv: [],
    torOn: false,
    offTor: [],
    torMode: "both",
    torMinSeed: 20,
    torDebrid: "",
    torDebridKey: "",
    torOv: {},
    trCat: true,
    trCatList: [],
    trCatLangs: "single",
    trCatLang: "",
    trCatMerge: false,
    offCat: [],
    rpdb: "",
    noDv: false,
    noHdr: false,
    noRemux: false,
    maxGb: 0,
    dubOnly: false,
    disabledRepos: [],
    disabledProvs: [],
    raw: "",
  };
  const isDefaultCfg = !raw;
  if (isDefaultCfg) raw = DEFAULT_CFG_STR;
  let dec = raw; try { dec = decodeURIComponent(raw); } catch {}
  if (dec.startsWith("z:") && dec.length > 2 && dec.length <= 24576) {
    try {
      const b64 = dec.slice(2).replace(/-/g, "+").replace(/_/g, "/");
      const pad = b64.length % 4 ? "=".repeat(4 - (b64.length % 4)) : "";
      const buf = Buffer.from(b64 + pad, "base64");
      let inflated;
      try { inflated = zlib.inflateRawSync(buf, { maxOutputLength: 65536 }); }
      catch { inflated = zlib.inflateSync(buf, { maxOutputLength: 65536 }); }
      if (inflated && inflated.length) dec = inflated.toString("utf8");
    } catch {}
  }
  if (dec.startsWith("z:") && dec.length > 2 && dec.length <= 24576) {
    try {
      const b64 = dec.slice(2).replace(/-/g, "+").replace(/_/g, "/");
      const pad = b64.length % 4 ? "=".repeat(4 - (b64.length % 4)) : "";
      const buf = Buffer.from(b64 + pad, "base64");
      let inflated;
      try { inflated = zlib.inflateRawSync(buf, { maxOutputLength: 65536 }); }
      catch { inflated = zlib.inflateSync(buf, { maxOutputLength: 65536 }); }
      if (inflated && inflated.length) dec = inflated.toString("utf8");
    } catch {}
  }
  const p = new URLSearchParams(dec);
  const normLangCode = (s) => { const c = String(s || "").trim().toLowerCase().replace(/-/g, "_"); return (c === "en_us" || c === "en_uk" || c === "en_gb") ? "en" : c; };
  const langsRaw = (p.get("langs") || "").split(",").map(normLangCode).filter(c => c && LANG_CATALOG[c]);
  const langs = langsRaw.length ? [...new Set(langsRaw)] : ["en", "tr"];
  const mode = "direct";
  const mega = false;
  const no4kParam = p.get("no4k") === "1" || p.get("no4k") === "true";
  let quals = DEFAULT_QUALS.slice();
  if (p.has("quals")) {
    const qRaw = (p.get("quals") || "").split(",").map(normalizeQualToken).filter(Boolean);
    const qSet = new Set(qRaw);
    const ordered = ALL_QUALS.filter(q => qSet.has(q));
    if (ordered.length) quals = ordered;
  } else if (no4kParam) {
    quals = DEFAULT_QUALS.filter(q => q !== "2160p");
  }
  const no4k = !quals.includes("2160p");
  const clampInt = (v, min, max, fb) => {
    if (v === null || v === undefined || String(v).trim() === "") return fb;
    const n = parseInt(String(v), 10);
    if (!Number.isFinite(n)) return fb;
    return Math.max(min, Math.min(max, n));
  };
  const qlimMode = p.get("qlm") === "per" ? "per" : "all";
  const qlimAll = clampInt(p.get("qlim"), 0, 50, 1);
  const qlimMap = { ...defMap };
  if (p.has("qmap")) {
    for (const part of String(p.get("qmap") || "").split(",")) {
      const [kRaw, vRaw] = part.split(":");
      const k = normalizeQualToken(kRaw);
      if (k) qlimMap[k] = clampInt(vRaw, 0, 50, qlimMap[k]);
    }
  }
  const hubLim = clampInt(p.get("hublim"), 0, 200, 0);
  const ssortRaw = String(p.get("ssort") || "").trim().toLowerCase();
  const sortRules = parseSortRules(ssortRaw);
  const streamSort = sortRules.map(r => r.k + ":" + r.d).join(",");
  const VALID_HSORT = new Set(["custom", "catalog", "code_asc", "code_desc", "name_asc", "name_desc"]);
  const hsortRaw = String(p.get("hsort") || "").trim().toLowerCase();
  const hubSort = VALID_HSORT.has(hsortRaw) ? hsortRaw : "code_asc";
  const megaPos = p.get("mpos") === "bottom" ? "bottom" : "top";
  const hubSeq = p.get("hseq") === "1" || p.get("hseq") === "true";
  const failover = p.get("fb") === "1" || p.get("fb") === "true";
  const fbtoRaw = String(p.get("fbto") || "").trim().toLowerCase();
  const failoverAuto = fbtoRaw === "auto" || p.get("fbauto") === "1" || p.get("fbauto") === "true";
  const failoverSec = failoverAuto ? 15 : clampInt(fbtoRaw, 5, 45, 15);
  const timeoutSec = clampInt(p.get("to"), 10, NUVIO_MAX_SCRAPE_SEC, DEFAULT_TIMEOUT_SEC);
  const mixOn = p.get("mix") === "1" || p.get("mix") === "true";
  const mixmRaw = p.get("mixm");
  const mixMode = (mixmRaw === "hub" || mixmRaw === "both") ? mixmRaw : "mixhub";
  const mixOnly = p.get("mixonly") === "1" || p.get("mixonly") === "true";
  const mixLim = clampInt(p.get("mixlim"), 1, 3, 1);
  const VALID_MIXBY = new Set(["qual", "hdr", "remux", "codec", "bitrate", "direct", "speed", "sort"]);
  const mixByRaw = String(p.get("mixby") || "qual").trim().toLowerCase();
  const mixBy = VALID_MIXBY.has(mixByRaw) ? mixByRaw : "qual";
  const VALID_MIXAUD = new Set(["audio", "surround", "dub", "stable", "qual", "bitrate", "speed", "hub"]);
  const mixAudRaw = String(p.get("mixaud") || "audio").trim().toLowerCase();
  const mixAud = VALID_MIXAUD.has(mixAudRaw) ? mixAudRaw : "audio";
  const mixScope = p.get("mixsc") === "custom" ? "custom" : "all";
  const mixLangs = [...new Set((p.get("mixl") || "").split(",").map(normLangCode).filter(c => c && LANG_CATALOG[c]))];
  const mixQualScope = p.get("mixqs") === "custom" ? "custom" : "all";
  const mixQualSetRaw = new Set((p.get("mixq") || "").split(",").map(normalizeQualToken).filter(Boolean));
  const mixQuals = ALL_QUALS.filter(q => mixQualSetRaw.has(q));
  const mixSync = !(p.get("mixsync") === "0" || p.get("mixsync") === "false");
  const mixP2pEqual = p.get("mixp2p") === "1" || p.get("mixp2p") === "true";
  const liveTvEnabled = !(p.get("ltv") === "0" || p.get("ltv") === "false");
  const ltvAll = p.get("ltvall") === "1" || p.get("ltvall") === "true";
  const ktRaw = p.get("kt");
  const kickTwitchEnabled = ktRaw === null ? liveTvEnabled : !(ktRaw === "0" || ktRaw === "false");
  const ktAll = p.get("ktall") === "1" || p.get("ktall") === "true";
  const ktPlats = (p.get("ktplats") || "").split(",").map(s => s.trim()).filter(Boolean);
  const ltvCats = (p.get("ltvcats") || "").split(",").map(s => s.trim()).filter(Boolean);
  const offLtv = [...new Set((p.get("offltv") || "").split(",").map(s => s.trim().toLowerCase()).filter(Boolean))];
  const torOn = p.get("tor") === "1" || p.get("tor") === "true";
  const offTor = [...new Set((p.get("offtor") || "").split(",").map(s => s.trim().toLowerCase()).filter(Boolean))];
  const tormRaw = String(p.get("torm") || "").trim().toLowerCase();
  const torMode = (tormRaw === "hub" || tormRaw === "inline") ? tormRaw : "both";
  const mixtorRaw = p.get("mixtor");
  const mixTor = mixtorRaw === null
    ? (torMode === "inline" || torMode === "both")
    : (mixtorRaw === "1" || mixtorRaw === "true");
  const torMinSeed = clampInt(p.get("torms"), 0, 500, 20);
  const VALID_DEBRID = new Set(["realdebrid","alldebrid","premiumize","torbox","debridlink","easydebrid","offcloud","putio"]);
  const torDebridRaw = String(p.get("tordb") || "").trim().toLowerCase();
  const torDebrid = VALID_DEBRID.has(torDebridRaw) ? torDebridRaw : "";
  const torDebridKey = torDebrid ? String(p.get("tordbk") || "").trim().slice(0, 256) : "";
  let torOv = {};
  const torOvRaw = String(p.get("torov") || "").trim();
  if (torOvRaw && torOvRaw.length <= 16384) {
    try {
      const parsedOv = JSON.parse(Buffer.from(torOvRaw, "base64url").toString("utf8"));
      torOv = sanitizeTorOv(parsedOv);
    } catch {}
  }
  const trCatRaw = p.get("trcat");
  const trCatEnabled = trCatRaw === null ? true : !(trCatRaw === "0" || trCatRaw === "false");
  const trCatList = (p.get("trcatl") || "").split(",").map(s => s.trim()).filter(Boolean);
  const trCatLangRaw = normLangCode(p.get("trcatlang") || "");
  const trCatLang = (trCatLangRaw && LANG_CATALOG[trCatLangRaw]) ? trCatLangRaw : "";
  const trCatModeRaw = String(p.get("trcatm") || "").trim().toLowerCase();
  const trCatLangs = trCatModeRaw === "all"
    ? "all"
    : (trCatModeRaw === "custom" || (!trCatModeRaw && trCatLang))
      ? "custom"
      : "single";
  const trCatMerge = p.get("trcatj") === "1" || p.get("trcatj") === "true";
  const offCat = [...new Set((p.get("offcat") || "").split(",").map(s => s.trim()).filter(Boolean))].slice(0, 120);
  const rpdb = trCatalog.sanitizeRpdbKey(p.get("rpdb") || "");
  const noDv = p.get("nodv") === "1" || p.get("nodv") === "true";
  const noHdr = p.get("nohdr") === "1" || p.get("nohdr") === "true";
  const noRemux = p.get("noremux") === "1" || p.get("noremux") === "true";
  const maxGb = clampInt(p.get("maxgb"), 0, 500, 0);
  const dubOnly = p.get("dubonly") === "1" || p.get("dubonly") === "true";
  const disabledRepos = [...new Set((p.get("off") || "").split(",").map(s => s.trim().toLowerCase()).filter(Boolean))];
  const disabledProvs = [...new Set((p.get("offp") || "").split(",").map(s => s.trim().toLowerCase()).filter(Boolean))];
  const qualSet = new Set(quals);
  const stopRule = parseStopRule(p.get("stop") ?? "auto", langs, { quals, qualSet, no4k, noDv, noHdr, noRemux, maxGb, sortRules, dubOnly, timeoutSec });
  return { langs, quals, qualSet, stopRule, mode, mega, no4k, qlimMode, qlimAll, qlimMap, hubLim, streamSort, sortRules, hubSort, megaPos, hubSeq, failover, failoverAuto, failoverSec, timeoutSec, mixOn, mixMode, mixOnly, mixLim, mixBy, mixAud, mixScope, mixLangs, mixQualScope, mixQuals, mixSync, mixP2pEqual, mixTor, liveTv: liveTvEnabled, ltvAll, kickTwitch: kickTwitchEnabled, ktAll, ktPlats, ltvCats, offLtv, torOn, offTor, torMode, torMinSeed, torDebrid, torDebridKey, torOv, trCat: trCatEnabled, trCatList, trCatLangs, trCatLang, trCatMerge, offCat, rpdb, noDv, noHdr, noRemux, maxGb, dubOnly, disabledRepos, disabledProvs, raw: isDefaultCfg ? "" : dec };
}
// "stop=1080p,dub,dv,7.1,15,3": end the search once that many sites delivered a matching source.
// "auto" picks the condition itself and is the default, also for settings saved before 4.0.6. "time" searches for the full time.
// Order: lowest quality, language, picture, sound, lowest Mbps, number of sites. "any"/0 = no condition.
function parseStopRule(raw, langs, allowCfg) {
  if (String(raw || "").trim().toLowerCase() === "auto") return buildAutoStopRule(langs, allowCfg);
  const [q, l, v, a, b, n] = String(raw || "").toLowerCase().split(",").map(x => x.trim());
  const qual = ["720p", "1080p", "1440p", "2160p"].includes(q) ? q : "";
  const lang = l === "dub" || l === "sub" ? l : "";
  const video = v === "hdr" || v === "dv" ? v : "";
  const audio = a === "5.1" || a === "7.1" || a === "atmos" ? a : "";
  const mbps = Math.max(0, Math.min(100, parseInt(b, 10) || 0));
  if (!qual && !lang && !video && !audio && !mbps) return null;
  const count = Math.max(1, Math.min(10, parseInt(n, 10) || 3));
  const bases = [...new Set((langs || []).map(baseLangOf))];
  const foreign = bases.filter(c => c !== "en");
  const langBases = foreign.length ? foreign : bases;
  return { qual, lang, video, audio, mbps, count, langBases, allowCfg, key: [qual, lang, video, audio, mbps, count, lang ? langBases.join("+") : ""].join(",") };
}
// "stop=auto": the condition follows the quality, language and sorting choices. It first waits for the best
// selected quality plus sources in every selected language, and settles for less after half of the search time.
function buildAutoStopRule(langs, allowCfg) {
  const quals = ALL_QUALS.filter(q => (allowCfg.quals || []).includes(q));
  const best = quals[0] || "";
  const usual = quals.find(q => RES_RANK[q] >= RES_RANK["1080p"]) || best;
  const first = (allowCfg.sortRules || [])[0] || { k: "qual", d: "desc" };
  const wantsBest = first.k === "bitrate" || (first.k === "qual" && first.d !== "asc");
  const lang = !allowCfg.dubOnly && first.k === "dub" && first.d === "asc" ? "sub" : "dub";
  const bases = [...new Set((langs || []).map(baseLangOf))].slice(0, 4);
  const none = { qual: "", lang: "", video: "", audio: "", mbps: 0, langBases: bases };
  const groups = [{ ...none, qual: wantsBest ? best : usual, count: 2 }];
  const relaxed = [{ ...none, qual: usual, count: 2 }];
  for (const b of bases) {
    groups.push({ ...none, qual: usual, lang: b === "en" ? "dub" : lang, langBases: [b], count: bases.length > 2 ? 1 : 2 });
    relaxed.push({ ...none, lang: allowCfg.dubOnly ? "dub" : "any", langBases: [b], count: 1 });
  }
  const relaxMs = Math.round((allowCfg.timeoutSec || DEFAULT_TIMEOUT_SEC) * 500);
  return { ...none, lang, count: 2, auto: true, groups, relaxed, relaxMs, allowCfg, key: ["auto", groups[0].qual, usual, lang, bases.join("+"), allowCfg.dubOnly ? 1 : 0, relaxMs].join(",") };
}
function langKey(langs) { return [...new Set((langs && langs.length ? langs : ["en", "tr"]).map(s => s.toLowerCase()))].sort().join(","); }
const langManifestCache = new Map();
const langScriptCache = new Map();
async function fetchLangManifestCached(url, timeoutMs = 8000) {
  const hit = langManifestCache.get(url);
  if (hit && Date.now() - hit.t < CACHE_TTL_MS) return hit.v;
  const parsed = await fetchManifestJson(url, timeoutMs);
  if (parsed) { langManifestCache.set(url, { t: Date.now(), v: parsed }); capMap(langManifestCache, 160); }
  return parsed;
}
async function fetchLangScriptCached(url, timeoutMs = 8000) {
  const hit = langScriptCache.get(url);
  if (hit && Date.now() - hit.t < CACHE_TTL_MS) return hit.v;
  const codeStr = await httpGet(url, {}, timeoutMs);
  if (codeStr) { langScriptCache.set(url, { t: Date.now(), v: codeStr }); capMap(langScriptCache, IS_LOW_MEM ? 160 : 600); }
  return codeStr;
}
async function loadLangProviders(code) {
  const def = LANG_CATALOG[code];
  if (!def || def.kind !== "nuvio" || !Array.isArray(def.repos)) return [];
  const hit = langProviderCache.get(code);
  if (hit && Date.now() - hit.t < CACHE_TTL_MS) return hit.list;
  if (langLoadPromises.has(code)) return langLoadPromises.get(code);
  const prom = (async () => {
    const manifests = await Promise.allSettled(def.repos.map(r => fetchLangManifestCached(r.url, 8000).then(parsed => ({ repo: r, parsed }))));
    const seen = new Set();
    const queue = [];
    for (const res of manifests) {
      if (res.status !== "fulfilled" || !res.value.parsed) continue;
      const { repo, parsed } = res.value;
      const list = Array.isArray(parsed) ? parsed : (parsed.scrapers || []);
      for (const entry of list) {
        if (!entry || entry.enabled === false || !entry.filename) continue;
        if (isTorrentScraper(entry)) continue;
        if (isNonVodScraper(entry)) continue;
        if (!scraperMatchesLang(entry, code)) continue;
        const normId = String(entry.id || entry.name || "").toLowerCase().trim();
        if (!normId || seen.has(normId)) continue;
        seen.add(normId);
        queue.push({ meta: entry, repo, normId });
      }
    }
    const loaded = [];
    await runPool(queue, IS_TERMUX ? 4 : IS_LOW_MEM ? 5 : 8, async ({ meta, repo, normId }) => {
      try {
        const fileUrl = /^https?:\/\//i.test(String(meta.filename)) ? String(meta.filename) : new URL(meta.filename, repo.url).toString();
        const codeStr = await fetchLangScriptCached(fileUrl, 8000);
        if (!codeStr || codeStr.length > 260000 || codeStr.includes("NIAKVIO_PROVIDER_MODEL")) return;
        const mod = loadProvider(codeStr, code + "_" + normId);
        const rid = code + "_" + slugRepo(repo.name);
        if (typeof mod.getStreams === "function") loaded.push({ meta, repo, getStreams: mod.getStreams, _langCode: code, _repoId: rid, _repoIds: new Set([rid]) });
      } catch {}
    });
    langProviderCache.set(code, { t: Date.now(), list: loaded });
    capMap(langProviderCache, IS_LOW_MEM ? 8 : 64);
    console.log("  [" + code.toUpperCase() + "] loaded " + loaded.length + " providers (no torrents)");
    return loaded;
  })().finally(() => langLoadPromises.delete(code));
  langLoadPromises.set(code, prom);
  return prom;
}
let lastDynCs3Sig = "{}";
let lastDynCs3Desired = {};
let pendingDynCs3Desired = null;
let lastDynCs3At = 0;
let lastDynCs3Ttl = 600000;
let csHostOfflineUntil = 0;
let csHostProvCache = { t: 0, v: [] };
const dynCs3SyncInflight = new Map();
const CS3_MOVIE_TYPES = new Set(["movie", "animemovie", "cartoon", "asiandrama", "documentary"]);
const CS3_SERIES_TYPES = new Set(["tvseries", "anime", "ova", "cartoon", "asiandrama", "documentary"]);
function buildDesiredDynCs3(langs, disabledRepos = []) {
  const off = new Set((disabledRepos || []).map(s => String(s || "").toLowerCase()));
  const desired = {};
  for (const raw of (langs || [])) {
    const c = String(raw || "").toLowerCase();
    if (!c || c === "tr") continue;
    const def = LANG_CATALOG[c];
    if (!def || !Array.isArray(def.cs3Repos) || !def.cs3Repos.length) continue;
    const urls = [];
    for (const r of def.cs3Repos) {
      if (!r || !r.url) continue;
      if (off.has(csRepoId(c, r.name))) continue;
      urls.push(r.url);
    }
    if (urls.length) desired[c] = urls;
  }
  return desired;
}
async function syncDynamicCs3(langs, disabledRepos = [], opts = {}) {
  const desired = buildDesiredDynCs3(langs, disabledRepos);
  const sig = JSON.stringify(desired);
  if (sig === "{}" && lastDynCs3Sig === "{}" && !opts.force) return { ok: true, skipped: true };
  if (sig === lastDynCs3Sig && Date.now() - lastDynCs3At < lastDynCs3Ttl && !opts.force) return { ok: true, cached: true };
  const desiredKeys = Object.keys(desired);
  if (!opts.force && desiredKeys.length > 0) {
    const activeMap = pendingDynCs3Desired || (Date.now() - lastDynCs3At < lastDynCs3Ttl ? lastDynCs3Desired : null);
    const isCoveredSubset = !!activeMap && desiredKeys.every(k => Array.isArray(activeMap[k]) && JSON.stringify(activeMap[k]) === JSON.stringify(desired[k]));
    if (isCoveredSubset) return { ok: true, cached: true, subset: true };
  }
  if (csHostOfflineUntil > Date.now() && !opts.force) return { ok: false, offline: true };
  return singleflight(dynCs3SyncInflight, sig + (opts.async ? "|a" : "|s"), async () => {
    const timeoutMs = opts.async ? 3500 : (opts.timeoutMs || 5000);
    const prevPending = pendingDynCs3Desired;
    if (desiredKeys.length > 0) pendingDynCs3Desired = desired;
    try {
      const r = await fetch(getCsHostBaseUrl() + "/dyn-sync" + (opts.async ? "?async=1" : ""), {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(getCsHostToken() ? { "X-CS-Host-Token": getCsHostToken() } : {}) },
        body: JSON.stringify({ langs: desired }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!r.ok) {
        if (r.status === 404) csHostOfflineUntil = Date.now() + 300000;
        return { ok: false, status: r.status };
      }
      const j = await r.json().catch(() => ({ ok: true }));
      lastDynCs3Sig = sig;
      lastDynCs3Desired = desired;
      lastDynCs3At = Date.now();
      lastDynCs3Ttl = 600000;
      csHostOfflineUntil = 0;
      csHostProvCache.t = 0;
      return j;
    } catch (e) {
      if (e && (e.name === "TimeoutError" || e.name === "AbortError")) {
        lastDynCs3Sig = sig;
        lastDynCs3Desired = desired;
        lastDynCs3At = Date.now();
        lastDynCs3Ttl = 30000;
        return { ok: true, pending: true };
      }
      csHostOfflineUntil = Date.now() + 60000;
      return { ok: false, offline: true };
    } finally {
      if (pendingDynCs3Desired === desired) pendingDynCs3Desired = prevPending;
    }
  });
}
async function getCsHostDynProviders(opts = null) {
  const force = Boolean(opts && opts.force);
  if (!force && csHostOfflineUntil > Date.now()) return [];
  if (!force && Date.now() - csHostProvCache.t < 20000) return csHostProvCache.v;
  try {
    const csTok = getCsHostToken();
    const r = await fetch(getCsHostBaseUrl() + "/providers", {
      signal: AbortSignal.timeout(3000),
      headers: csTok ? { "X-CS-Host-Token": csTok } : undefined,
    });
    if (!r.ok) return csHostProvCache.v;
    const arr = await r.json();
    const dyn = Array.isArray(arr) ? arr.filter(p => p && p.status !== 0 && p.scope === "dyn") : [];
    csHostProvCache = { t: Date.now(), v: dyn };
    return dyn;
  } catch {
    csHostOfflineUntil = Date.now() + 60000;
    return [];
  }
}
function cs3NormTitle(s) {
  return String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ı/g, "i").replace(/[^a-z0-9]+/g, " ").trim();
}
const TITLE_IGNORABLE_REQ_SUFFIX_RE = /^(?:us|uk|au|ca|tr|tv|series|the|mini|miniseries|movie|film|(?:19|20)\d{2})(?:\s+(?:us|uk|au|ca|tr|tv|series|the|mini|miniseries|movie|film|(?:19|20)\d{2}))*$/;
const TITLE_IGNORABLE_SITE_NOISE_RE = /^(?:izle|full|hd|uhd|4k|1080p|720p|480p|turkce|turkish|dublaj|dub|altyazi|altyazili|sub|dual|film|filmi|dizi|dizisi|tv|series|movie|us|uk|au|ca|tr|yerli|yabanci|sansursuz|online|tek|parca|(?:19|20)\d{2})(?:\s+(?:izle|full|hd|uhd|4k|1080p|720p|480p|turkce|turkish|dublaj|dub|altyazi|altyazili|sub|dual|film|filmi|dizi|dizisi|tv|series|movie|us|uk|au|ca|tr|yerli|yabanci|sansursuz|online|tek|parca|(?:19|20)\d{2}))*$/;
function stripTitleSiteNoiseTail(extra) {
  return String(extra || "")
    .replace(/\b(?:\d{1,2}\s*sezon|sezon\s*\d{1,2}|season\s*\d{1,2})\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
function isIgnorableTitleSiteSuffix(extra, year) {
  const cleaned = stripTitleSiteNoiseTail(extra);
  if (!cleaned) return true;
  if (!TITLE_IGNORABLE_SITE_NOISE_RE.test(cleaned)) return false;
  if (year) {
    const yrs = cleaned.match(/\b(?:19|20)\d{2}\b/g);
    if (yrs && yrs.some(y => Math.abs(Number(y) - Number(year)) > 1)) return false;
  }
  return true;
}
function hasConflictingRawTitle(rawTitle, requestedTitle) {
  const nRaw = cs3NormTitle(rawTitle);
  const t = cs3NormTitle(requestedTitle);
  if (!nRaw || !t || nRaw === t) return false;
  const n = nRaw.replace(/\s+(?:19|20)\d{2}$/, "").trim();
  if (!n || n === t) return false;
  if (t.startsWith(n + " ")) {
    const missing = t.slice(n.length + 1).trim();
    return !TITLE_IGNORABLE_REQ_SUFFIX_RE.test(missing);
  }
  if (n.startsWith(t + " ")) {
    const extra = n.slice(t.length + 1).trim();
    return !isIgnorableTitleSiteSuffix(extra, null);
  }
  return false;
}
function cs3PickResult(results, titles, year) {
  const ts = titles.filter(Boolean).map(cs3NormTitle).filter(Boolean);
  let best = null, bestScore = 0;
  for (const r of (results || []).slice(0, 25)) {
    const n = cs3NormTitle(r?.name);
    if (!n) continue;
    let s = 0;
    for (const t of ts) {
      let c = 0;
      if (n === t) {
        c = 100;
      } else if (n.startsWith(t + " ")) {
        const extra = n.slice(t.length + 1).trim();
        if (ts.some(alt => alt !== t && (extra === alt || stripTitleSiteNoiseTail(extra) === alt))) c = 95;
        else if (isIgnorableTitleSiteSuffix(extra, year)) c = 75;
      } else if (t.startsWith(n + " ")) {
        const missing = t.slice(n.length + 1).trim();
        if (TITLE_IGNORABLE_REQ_SUFFIX_RE.test(missing)) c = 75;
      }
      if (c > s) s = c;
    }
    if (!s) continue;
    if (year && r.year) s += Math.abs(Number(r.year) - Number(year)) <= 1 ? 30 : -80;
    if (s > bestScore) { best = r; bestScore = s; }
  }
  return bestScore >= 90 ? best : null;
}
function cs3PickEpisode(episodes, season, episode) {
  const eps = Array.isArray(episodes) ? episodes : [];
  const seasons = new Set(eps.map(e => e?.season).filter(s => s != null));
  let hit = eps.find(e => Number(e?.episode) === Number(episode) && (Number(e?.season) === Number(season) || (e?.season == null && (Number(season) === 1 || seasons.size === 0))));
  if (!hit && seasons.size === 0) hit = eps.find(e => Number(e?.episode) === Number(episode));
  return hit || null;
}
async function csHostCallJson(pathWithQuery, timeoutMs, extSignal) {
  const sig = combineSignals(timeoutMs, extSignal);
  try {
    // cs-host son tarihi bilsin: tarama bittikten sonra kuyrukta kalan isler baslamaz
    const store = scrapeCtx.getStore();
    const dlAt = Math.min(Date.now() + timeoutMs, Number.isFinite(store?.deadlineAt) ? store.deadlineAt : Infinity);
    const dl = pathWithQuery.includes("?") ? "&dl=" + Math.floor(dlAt) : "";
    const csTok = getCsHostToken();
    const r = await fetch(getCsHostBaseUrl() + pathWithQuery + dl, { signal: sig.signal, headers: csTok ? { "X-CS-Host-Token": csTok } : undefined });
    const j = await r.json();
    if (j && j.error) throw new Error(String(j.error).slice(0, 140));
    return j;
  } finally { sig.cleanup(); }
}
function makeDynCs3Provider(p, code) {
  const def = LANG_CATALOG[code];
  const repoObj = def && Array.isArray(def.cs3Repos) ? def.cs3Repos.find(r => r && r.url === p.repoUrl) : null;
  const rid = repoObj ? csRepoId(code, repoObj.name) : (code + "_cs3");
  const repoLabel = repoObj ? repoObj.name : (code.toUpperCase() + " CS3");
  const tvs = Array.isArray(p.tvTypes) ? p.tvTypes.map(x => String(x || "").toLowerCase()) : [];
  const supportedTypes = [];
  if (!tvs.length || tvs.some(t => CS3_MOVIE_TYPES.has(t))) supportedTypes.push("movie");
  if (!tvs.length || tvs.some(t => CS3_SERIES_TYPES.has(t))) supportedTypes.push("tv");
  const pname = String(p.name || p.plugin || "CS3");
  const pid = "cs3_" + slugRepo(p.plugin || pname);
  return {
    meta: { id: pid, name: pname, supportedTypes, _cs3: true },
    repo: { name: repoLabel },
    _langCode: code,
    _repoId: rid,
    _repoIds: new Set([rid]),
    async getStreams(tmdbId, mediaType, season, episode, ctx = {}) {
      try {
        const info = await getTmdbInfo(tmdbId, mediaType);
        const title = info?.title;
        if (!title) return [];
        const titles = [title];
        const res = await csHostCallJson("/search?p=" + encodeURIComponent(pname) + "&q=" + encodeURIComponent(title), 14000, ctx.signal);
        const found = cs3PickResult(Array.isArray(res) ? res : ((res && (res.list || res.items)) || []), titles, null);
        if (!found || !found.url) return [];
        const lr = await csHostCallJson("/load?p=" + encodeURIComponent(pname) + "&url=" + encodeURIComponent(found.url), 16000, ctx.signal);
        let data = null;
        if (mediaType === "movie") data = lr?.dataUrl || (lr?.episodes && lr.episodes[0] && lr.episodes[0].data) || lr?.url;
        else { const ep = cs3PickEpisode(lr?.episodes, season, episode); data = ep && ep.data; }
        if (!data) return [];
        const kr = await csHostCallJson("/links?p=" + encodeURIComponent(pname) + "&data=" + encodeURIComponent(data), 22000, ctx.signal);
        const subs = (kr?.subs || []).filter(s => s && s.url).map((s, i) => ({ id: "cs3s" + i, url: s.url, lang: s.lang || code }));
        const out = [];
        for (const l of (kr?.links || [])) {
          if (!l || !l.url || !/^https?:\/\//i.test(String(l.url))) continue;
          if (/TORRENT|MAGNET|DASH/i.test(String(l.type || ""))) continue;
          const hdr = l.headers && typeof l.headers === "object" ? { ...l.headers } : {};
          if (l.referer && !hdr.Referer && !hdr.referer) hdr.Referer = String(l.referer);
          const qNum = Number(l.quality);
          const qStr = (qNum !== 400 && qNum >= 240 && qNum <= 4320) ? (qNum + "p") : "";
          const lbl = String(l.name || l.source || "").trim();
          out.push({
            name: lbl && lbl.toLowerCase() !== pname.toLowerCase() ? (pname + " · " + lbl) : pname,
            title: (found.name || title) + (mediaType === "tv" ? (" S" + season + "E" + episode) : "") + (lbl ? ("\n" + lbl) : ""),
            url: String(l.url),
            quality: qStr,
            headers: Object.keys(hdr).length ? hdr : undefined,
            subtitles: subs.length ? subs : undefined,
          });
        }
        return out;
      } catch { return []; }
    },
  };
}
async function getProvidersForLangs(langs, disabledRepos = [], opts = {}) {
  const want = new Set((langs && langs.length ? langs : ["en", "tr"]).map(s => s.toLowerCase()));
  let timedOut = false;
  const bounded = async (prom) => {
    if (!Number.isFinite(opts?.deadlineAt)) return prom;
    const pending = Symbol("pending");
    Promise.resolve(prom).catch(() => {});
    // At least 1 ms so work that is already done still wins after the deadline.
    const v = await raceWithTimeout(prom, Math.max(1, opts.deadlineAt - Date.now()), pending);
    if (v !== pending) return v;
    timedOut = true;
    return undefined;
  };
  await bounded(ensureProviders({ needEn: langsNeedEnRepos([...want]) }));
  const out = [];
  const seenById = new Map();
  const addP = (p) => {
    const k = String(p?.meta?.id || p?.meta?.name || "").toLowerCase();
    const rids = new Set();
    if (p._repoId) rids.add(p._repoId);
    if (p._repoIds) for (const r of p._repoIds) rids.add(r);
    if (k && seenById.has(k)) {
      const existing = seenById.get(k);
      if (!existing._repoIds) existing._repoIds = new Set(existing._repoId ? [existing._repoId] : []);
      for (const r of rids) existing._repoIds.add(r);
      return;
    }
    const wrapped = { ...p, _repoIds: rids };
    if (k) seenById.set(k, wrapped);
    out.push(wrapped);
  };
  const baseList = (providers && providers.length) ? providers : (timedOut ? [buildTrHubProvider()] : []);
  for (const p of baseList) {
    if (p.meta?.id === "trhub") { if (want.has("tr")) addP(p); }
    else if (want.has("en") && scraperMatchesLang(p.meta, "en")) {
      const pLs = scraperLangs(p.meta);
      const isWioTr = pLs[0] === "tr" && /wiosinema/i.test(String(p.meta?.name || ""));
      if (!isWioTr) addP(p);
    }
    else if (want.has("fa") && /persian/i.test(String(p.meta?.name || ""))) addP(p);
    else if (want.has("th") && /kisskh/i.test(String(p.meta?.name || ""))) addP(p);
    else {
      for (const c of want) {
        if (c === "tr" || c === "en") continue;
        if (scraperMatchesLangStrict(p.meta, c)) { addP(p); break; }
      }
    }
  }
  const extraCodes = [...want].filter(c => LANG_CATALOG[c] && LANG_CATALOG[c].kind === "nuvio");
  if (extraCodes.length) {
    const extraLists = extraCodes.map(code => {
      const hit = langProviderCache.get(code);
      return hit && Date.now() - hit.t < CACHE_TTL_MS ? hit.list : null;
    });
    const missing = extraCodes.map((code, i) => [code, i]).filter(([, i]) => !extraLists[i]);
    if (missing.length) {
      await bounded(runPool(missing, IS_TERMUX ? 2 : IS_LOW_MEM ? 3 : 4, async ([code, i]) => { extraLists[i] = await loadLangProviders(code); }));
    }
    for (const list of extraLists) for (const p of (list || [])) addP(p);
  }
  const dynCs3Langs = [...want].filter(c => c !== "tr" && LANG_CATALOG[c] && Array.isArray(LANG_CATALOG[c].cs3Repos) && LANG_CATALOG[c].cs3Repos.length);
  if (dynCs3Langs.length) {
    await syncDynamicCs3([...want], disabledRepos, { async: false, timeoutMs: 4500 });
    const dynProvs = await getCsHostDynProviders();
    for (const c of dynCs3Langs) {
      for (const p of dynProvs) {
        if (Array.isArray(p.dynLangs) && p.dynLangs.includes(c)) addP(makeDynCs3Provider(p, c));
      }
    }
  }
  const wantCustomStremio = opts && opts.includeCustomStremio !== undefined
    ? Boolean(opts.includeCustomStremio)
    : want.has("en");
  if (wantCustomStremio) {
    for (const cp of getCustomStremioProviders()) addP(cp);
  }
  if (timedOut) out._partial = true;
  return out;
}
function resolveTrCatalogOpts(cfg, orderedLangs) {
  const baseLangs = Array.isArray(orderedLangs) && orderedLangs.length ? orderedLangs : ["en", "tr"];
  if (cfg && cfg.trCatLangs === "custom" && cfg.trCatLang && LANG_CATALOG[cfg.trCatLang]) {
    return { langs: [cfg.trCatLang], langMode: "single" };
  }
  return { langs: baseLangs, langMode: (cfg && cfg.trCatLangs === "all") ? "all" : "single" };
}
function manifestForConfig(cfg, opts = {}) {
  const catalogOnly = Boolean(opts && opts.catalogOnly);
  const ls = (cfg.langs || ["en", "tr"]).map(s => s.toUpperCase());
  const slug = cfg.langs.slice().sort().join("_");
  const shortName = ls.length === 1 ? ("Lanettirr \u00b7 " + ls[0]) : ls.length <= 3 ? ("Lanettirr \u00b7 " + ls.join("+")) : ("Lanettirr \u00b7 " + ls.length + " Lang");
  const baseMeta = stremioMeta || { version: getLocalVersion(), resources: ["stream"], types: ["movie", "series"], idPrefixes: ["tt", "tmdb:"], catalogs: [] };
  const wantLive = cfg.liveTv !== false;
  const wantKt = cfg.kickTwitch !== false;
  const orderedHubLangs = orderHubLangs(cfg);
  const offCatSet = new Set(Array.isArray(cfg.offCat) ? cfg.offCat : []);
  const rawLiveCatalogs = (wantLive || wantKt) ? liveTv.getCatalogDefs(orderedHubLangs, LANG_CATALOG, { includeTv: wantLive, ltvAll: Boolean(cfg.ltvAll), kickTwitch: wantKt, ktAll: Boolean(cfg.ktAll), ktPlats: cfg.ktPlats, offLtv: cfg.offLtv, ltvCats: cfg.ltvCats }) : [];
  const liveCatalogs = offCatSet.size ? rawLiveCatalogs.filter(c => !offCatSet.has(c.id)) : rawLiveCatalogs;
  const catOpts = resolveTrCatalogOpts(cfg, orderedHubLangs);
  const trCatalogs = cfg.trCat ? trCatalog.getCatalogDefs(cfg.trCatList, catOpts.langs, { langMode: catOpts.langMode, mergeTypes: cfg.trCatMerge, offCat: cfg.offCat }) : [];
  const mdbCatalogs = cfg.trCat ? getMdbListCatalogDefs(loadCustomMdbLists(), cfg.offCat) : [];
  const customCatalogs = [];
  const allCatalogs = trCatalogs.concat(mdbCatalogs, liveCatalogs, customCatalogs);
  const hasLive = liveCatalogs.length > 0;
  const hasCustomCat = customCatalogs.length > 0;
  const hasAnyCat = allCatalogs.length > 0;
  if (catalogOnly) {
    const catTypes = hasLive
      ? [...new Set([...(trCatalogs.length ? ["movie", "series"] : []), "tv"])]
      : ["movie", "series"];
    const metaPrefixes = hasLive ? ["tt", "tmdb:", "ltv:"] : ["tt", "tmdb:"];
    const catResources = [
      "catalog",
      { name: "meta", types: catTypes, idPrefixes: metaPrefixes },
    ];
    if (hasLive) {
      catResources.push({ name: "stream", types: ["tv"], idPrefixes: ["ltv:"] });
    }
    return {
      ...baseMeta,
      resources: catResources,
      types: catTypes,
      idPrefixes: metaPrefixes,
      catalogs: allCatalogs,
      id: "community.lanettirr." + slug + ".catalogs",
      name: "Lanettirr",
      description: "Lanettirr (" + ls.join(", ") + ") · Catalogs" + (hasLive ? " + Live TV" : "") + " (no VOD stream dupes)",
      behaviorHints: { configurable: true, configurationRequired: false },
    };
  }
  const resources = hasAnyCat ? [...new Set([...(baseMeta.resources || ["stream"]), "catalog", "meta", "stream"])] : (baseMeta.resources || ["stream"]);
  const types = hasLive ? [...new Set([...(baseMeta.types || ["movie", "series"]), "tv"])] : (baseMeta.types || ["movie", "series"]);
  const idPrefixes = [...new Set([...(baseMeta.idPrefixes || ["tt", "tmdb:"]), ...(hasLive ? ["ltv:"] : []), ...(hasCustomCat ? ["cscat:"] : [])])];
  return {
    ...baseMeta,
    resources,
    types,
    idPrefixes,
    catalogs: hasAnyCat ? allCatalogs : (baseMeta.catalogs || []),
    id: "community.lanettirr." + slug + (cfg.mode === "mega" ? ".mega" : ""),
    name: shortName,
    description: "Lanettirr (" + ls.join(", ") + ") · Direct VOD" + (trCatalogs.length ? " + Catalogs" : "") + (hasLive ? " + Live TV" : "") + " (no torrents)",
    behaviorHints: { configurable: true, configurationRequired: false },
  };
}
function orderHubLangs(cfg) {
  const langs = (cfg.langs || ["en", "tr"]).slice();
  const catalogOrder = Object.keys(LANG_CATALOG);
  const sortMode = cfg.hubSort || "custom";
  if (sortMode === "catalog") {
    langs.sort((a, b) => catalogOrder.indexOf(a) - catalogOrder.indexOf(b));
  } else if (sortMode === "code_asc") {
    langs.sort((a, b) => a.localeCompare(b));
  } else if (sortMode === "code_desc") {
    langs.sort((a, b) => b.localeCompare(a));
  } else if (sortMode === "name_asc") {
    langs.sort((a, b) => (LANG_CATALOG[a]?.name || a).localeCompare(LANG_CATALOG[b]?.name || b, "tr"));
  } else if (sortMode === "name_desc") {
    langs.sort((a, b) => (LANG_CATALOG[b]?.name || b).localeCompare(LANG_CATALOG[a]?.name || a, "tr"));
  }
  return langs;
}
function qualBucket(res) {
  if (res === "4320p") return "2160p";
  if (res === "2160p" || res === "1440p" || res === "1080p" || res === "720p" || res === "480p") return res;
  if (res === "576p") return "480p";
  return "other";
}
function limitForBucket(bucket, cfg) {
  if (cfg && cfg.qlimMode === "per") {
    const map = cfg.qlimMap || {};
    if (bucket === "other") return Number.isInteger(map["480p"]) ? map["480p"] : (cfg.qlimAll ?? 1);
    return Number.isInteger(map[bucket]) ? map[bucket] : (cfg.qlimAll ?? 1);
  }
  return Number.isInteger(cfg?.qlimAll) ? cfg.qlimAll : 1;
}
function torResTag(resNum, qualStr) {
  const n = Number(resNum) || 0;
  if (n >= 4320) return "4320p";
  if (n >= 2160) return "2160p";
  if (n >= 1440) return "1440p";
  if (n >= 1080) return "1080p";
  if (n >= 720) return "720p";
  if (n >= 480) return "480p";
  if (n >= 360) return "360p";
  const q = String(qualStr || "").toLowerCase();
  if (q === "8k" || q === "4320p") return "4320p";
  if (q === "4k" || q === "2160p") return "2160p";
  if (q === "2k" || q === "1440p") return "1440p";
  if (q === "1080p") return "1080p";
  if (q === "720p") return "720p";
  if (q === "480p") return "480p";
  return "";
}
function wrapTorrentCandidate(rawTs, hubLang, expectedDurationSec, isTv) {
  const meta = rawTs._torMeta || {};
  const cleanTs = Object.assign({}, rawTs);
  delete cleanTs._torMeta;
  const durSec = (Number.isFinite(expectedDurationSec) && expectedDurationSec >= 120) ? expectedDurationSec : (isTv ? 2700 : 6600);
  const resTag = torResTag(meta.res, cleanTs.quality);
  const sizeBytes = Number(meta.sizeBytes) || 0;
  const estKbps = sizeBytes > 0 ? Math.min(95000, Math.round((sizeBytes * 8) / (durSec * 1000))) : 0;
  const langs = Array.isArray(meta.langs) && meta.langs.length ? meta.langs : null;
  const hubBase = String(hubLang || "").toLowerCase().slice(0, 2);
  const verifiedNonEnDub = Boolean(hubBase && hubBase !== "en" && langs && langs.some(l => String(l).slice(0, 2) === hubBase));
  const effectiveAudioLangs = langs
    ? ((!hubBase || hubBase === "en" || verifiedNonEnDub) ? langs : langs.filter(l => String(l).slice(0, 2) !== hubBase))
    : null;
  const codeToEn = getCodeToEnMap();
  const langNames = langs
    ? [...new Set(langs.map(c => codeToEn[String(c).toLowerCase()] || codeToEn[String(c).toLowerCase().slice(0, 2)]).filter(Boolean))]
    : (hubBase && codeToEn[hubBase] ? [codeToEn[hubBase]] : []);
  return {
    _isTorrent: true,
    _torStream: cleanTs,
    _realRes: resTag || undefined,
    _kbps: estKbps || undefined,
    _torSizeBytes: sizeBytes || undefined,
    _torSizeStr: meta.sizeStr || cleanTs.size || "",
    _torSeeds: Number(meta.seeds ?? cleanTs.seeds) || 0,
    _torLangNames: langNames,
    _mediaMeta: meta.mediaMeta || null,
    _audioLangs: (effectiveAudioLangs && effectiveAudioLangs.length) ? effectiveAudioLangs : undefined,
    _hubLang: hubLang || "",
    name: cleanTs.name || "",
    title: cleanTs.title || "",
    url: cleanTs.url || "",
  };
}
function shouldUseMixTorrents(cfg) {
  if (!cfg || !cfg.torOn) return false;
  if (typeof cfg.mixTor === "boolean") return cfg.mixTor;
  return cfg.torMode === "inline" || cfg.torMode === "both";
}
async function fetchTorrentMixCandidates(cleanId, stType, se, ep, effCfg, expectedDurSec, origLang) {
  if (!shouldUseMixTorrents(effCfg)) return [];
  let torImdb = /^tt\d+$/i.test(cleanId) ? cleanId : "";
  let torTitle = "";
  let torYear = "";
  const info = await getTmdbInfo(cleanId, stType === "series" ? "tv" : "movie").catch(() => null);
  if (!torImdb && info && info.imdbId) torImdb = info.imdbId;
  if (info && info.title) torTitle = info.title;
  if (info && info.releaseDate) torYear = String(info.releaseDate).slice(0, 4);
  if (!torImdb) return [];
  const effOrigLang = origLang || (info && info.originalLang) || null;
  const effDurSec = (Number.isFinite(expectedDurSec) && expectedDurSec >= 120)
    ? expectedDurSec
    : (stType !== "series" && info && Number(info.runtimeMin) >= 2 ? Number(info.runtimeMin) * 60 : null);
  const torList = await torrentMgr.getTorrentStreams({
    imdbId: torImdb,
    mediaType: stType,
    season: se,
    episode: ep,
    titleQuery: torTitle,
    year: torYear,
    cfg: effCfg,
    target: "nuvio",
    includeMeta: true,
  }).catch(() => []);
  const out = [];
  for (const rawTs of (Array.isArray(torList) ? torList : [])) {
    if (!rawTs) continue;
    const meta = rawTs._torMeta || {};
    const cand = wrapTorrentCandidate(rawTs, "", effDurSec, stType === "series");
    if (effOrigLang && !cand._origLang) cand._origLang = effOrigLang;
    if ((!cand._audioLangs || !cand._audioLangs.length) && (!effOrigLang || String(effOrigLang).toLowerCase().slice(0, 2) === "en")) {
      cand._hubLang = "en";
    }
    if (meta.isDebrid && /^https?:\/\//i.test(String(cand.url || ""))) {
      cand._isTorDebrid = true;
      out.push(cand);
    } else if (rawTs.infoHash && torHttp.isAvailable()) {
      const tok = torHttp.register({
        infoHash: rawTs.infoHash,
        fileIdx: rawTs.fileIdx,
        fileName: rawTs.title || rawTs.name || "",
        sources: meta.sources || [],
        sizeBytes: meta.sizeBytes || 0,
      });
      if (tok) {
        cand.url = "http://127.0.0.1:" + PORT + "/tor-stream/" + tok;
        cand._isTorHttp = true;
        cand._latencyMs = 250;
        out.push(cand);
      }
    }
  }
  return out;
}
function mergeAndCapInlineTorrents(pickedList, torList, cfg, hubLang, expectedDurationSec, isTv) {
  const basePicked = Array.isArray(pickedList) ? pickedList : [];
  const tors = Array.isArray(torList) ? torList : [];
  if (!tors.length) return basePicked;
  const muxCards = [];
  const pool = [];
  for (const s of basePicked) {
    if (s && s._isMergedMux) muxCards.push(s);
    else if (s) pool.push(s);
  }
  for (const rawTs of tors) {
    if (!rawTs) continue;
    pool.push(wrapTorrentCandidate(rawTs, hubLang, expectedDurationSec, isTv));
  }
  sortStreamsForCfg(pool, cfg, hubLang);
  const counts = Object.create(null);
  const outList = [];
  for (const mx of muxCards) {
    const r = mx._realRes || detectResolution(mx.name) || detectResolution(mx.title);
    const b = qualBucket(r);
    counts[b] = (counts[b] || 0) + 1;
    outList.push(mx);
  }
  for (const s of pool) {
    if (cfg && cfg.dubOnly && hubLang && s._isTorrent) {
      if (!hasHubLangDub(s, hubLang)) continue;
    }
    const r = s._realRes || detectResolution(s.name) || detectResolution(s.title);
    if (!isQualAllowed(r, cfg)) continue;
    if (!isStreamCompatAllowed(s, cfg)) continue;
    const b = qualBucket(r);
    const lim = limitForBucket(b, cfg);
    const cur = counts[b] || 0;
    if (lim > 0 && cur >= lim) continue;
    counts[b] = cur + 1;
    outList.push(s);
    if (cfg && cfg.hubLim > 0 && outList.length >= cfg.hubLim) break;
  }
  return outList;
}
function sortAndCapTorrentHubStreams(torList, cfg, hubLangs, expectedDurationSec, isTv) {
  const tors = Array.isArray(torList) ? torList : [];
  if (!tors.length) return [];
  const langsArr = Array.isArray(hubLangs) ? hubLangs.filter(Boolean) : (hubLangs ? [String(hubLangs)] : []);
  const primaryLang = langsArr[0] || "";
  const pool = [];
  for (const rawTs of tors) {
    if (!rawTs) continue;
    pool.push(wrapTorrentCandidate(rawTs, "", expectedDurationSec, isTv));
  }
  sortStreamsForCfg(pool, cfg, primaryLang);
  const counts = Object.create(null);
  const outList = [];
  for (const s of pool) {
    if (cfg && cfg.dubOnly && langsArr.length) {
      if (!langsArr.some(l => hasHubLangDub(s, l))) continue;
    }
    const r = s._realRes || detectResolution(s.name) || detectResolution(s.title);
    if (!isQualAllowed(r, cfg)) continue;
    if (!isStreamCompatAllowed(s, cfg)) continue;
    const b = qualBucket(r);
    const lim = limitForBucket(b, cfg);
    const cur = counts[b] || 0;
    if (lim > 0 && cur >= lim) continue;
    counts[b] = cur + 1;
    outList.push(s);
    if (cfg && cfg.hubLim > 0 && outList.length >= cfg.hubLim) break;
  }
  return outList;
}
function extractProviderName(s) {
  const cleaned = cleanProviderNameText(s?.name);
  if (cleaned) return cleaned.toLowerCase();
  const n = String(s?.name || "").replace(/[\u200B\u200C]/g, "");
  const parts = n.split("·").map(x => x.trim()).filter(Boolean);
  return (parts[parts.length - 1] || n).toLowerCase();
}
function streamAudioRank(streamOrName, preferSub, hubLang) {
  const isObj = streamOrName && typeof streamOrName === "object";
  const s = isObj ? streamOrName : null;
  const n = String(isObj ? ((s.name || "") + " " + (s.title || "")) : (streamOrName || ""));
  const lc = String(hubLang || s?._hubLang || "").toLowerCase();
  const base = lc.slice(0, 2);
  const hasVerifiedAudio = Boolean(s && Array.isArray(s._audioLangs) && s._audioLangs.length > 0 && (
    !base || s._audioLangs.some(x => x === lc || String(x).slice(0, 2) === base)
  ));
  const hasWrongVerifiedAudio = Boolean(base && s && Array.isArray(s._audioLangs) && s._audioLangs.length > 0 && !hasVerifiedAudio);
  const hasTrSesFlag = base === "tr" && /Ses\s*:[^\n•|]*?(?:🇹🇷|t[uü]rk[cç]e|turkish|\btr\b)/iu.test(n);
  const isDub = hasVerifiedAudio || (!hasWrongVerifiedAudio && (/\bDub\b|Dublaj|Dubbed|[ÇC]ift\s*Ses|Dual\s*Audio|Dual\s*Ses|Multi\s*Audio/i.test(n) || hasTrSesFlag));
  const isSub = !isDub && (/\bSub\b|Altyaz|Subtitl|Subbed/i.test(n) || (hasWrongVerifiedAudio && Array.isArray(s._subLangs) && s._subLangs.some(x => x === lc || String(x).slice(0, 2) === base)));
  if (preferSub) return isSub ? 0 : (isDub ? 2 : 1);
  return isDub ? 0 : (isSub ? 2 : 1);
}
const SORT_PRESETS = {
  dub_qual: [{ k: "dub", d: "desc" }, { k: "qual", d: "desc" }, { k: "bitrate", d: "desc" }, { k: "speed", d: "asc" }],
  qual_desc: [{ k: "qual", d: "desc" }, { k: "bitrate", d: "desc" }, { k: "speed", d: "asc" }, { k: "dub", d: "desc" }],
  qual_asc: [{ k: "qual", d: "asc" }, { k: "speed", d: "asc" }, { k: "bitrate", d: "desc" }, { k: "dub", d: "desc" }],
  sub_qual: [{ k: "dub", d: "asc" }, { k: "qual", d: "desc" }, { k: "bitrate", d: "desc" }, { k: "speed", d: "asc" }],
  speed_asc: [{ k: "speed", d: "asc" }, { k: "qual", d: "desc" }, { k: "bitrate", d: "desc" }, { k: "dub", d: "desc" }],
  bitrate_desc: [{ k: "qual", d: "desc" }, { k: "bitrate", d: "desc" }, { k: "speed", d: "asc" }, { k: "dub", d: "desc" }],
  provider_asc: [{ k: "prov", d: "asc" }, { k: "qual", d: "desc" }, { k: "speed", d: "asc" }],
  provider_desc: [{ k: "prov", d: "desc" }, { k: "qual", d: "desc" }, { k: "speed", d: "asc" }],
};
const VALID_SORT_KEYS = new Set(["dub", "qual", "bitrate", "speed", "prov"]);
function parseSortRules(raw) {
  const s = String(raw || "").trim().toLowerCase();
  if (!s) return SORT_PRESETS.qual_desc.map(x => ({ ...x }));
  if (SORT_PRESETS[s]) return SORT_PRESETS[s].map(x => ({ ...x }));
  const out = [];
  const seen = new Set();
  for (const part of s.split(",")) {
    const [kRaw, dRaw] = part.trim().split(":");
    const k = (kRaw || "").trim();
    if (!VALID_SORT_KEYS.has(k) || seen.has(k)) continue;
    seen.add(k);
    const d = dRaw === "asc" ? "asc" : "desc";
    out.push({ k, d });
  }
  return out.length ? out : SORT_PRESETS.qual_desc.map(x => ({ ...x }));
}
function compareByMetric(vA, vB, desc) {
  const aOk = Number.isFinite(vA) && vA > 0;
  const bOk = Number.isFinite(vB) && vB > 0;
  if (aOk && bOk) return desc ? (vB - vA) : (vA - vB);
  if (aOk !== bOk) return aOk ? -1 : 1;
  return 0;
}
function videoCodecEfficiency(s) {
  if (!s) return 1.0;
  let vc = String(s._mediaMeta?.vcodec || "").trim().toUpperCase();
  const torCodecs = Array.isArray(s._torStream?.codecs) ? s._torStream.codecs.join(" ") : "";
  const txt = String(s.name || "") + " " + String(s.title || "") + " " + String(s._torStream?.title || "") + " " + String(s._torStream?.fileName || "") + " " + torCodecs;
  if (!vc) {
    if (/\b(?:VVC|H\.?266)\b/i.test(txt)) vc = "VVC";
    else if (/\bAV1\b/i.test(txt)) vc = "AV1";
    else if (/\b(?:HEVC|H\.?265|X265)\b/i.test(txt)) vc = "HEVC";
    else if (/\bVP9\b/i.test(txt)) vc = "VP9";
    else if (/\b(?:H\.?264|AVC|X264)\b/i.test(txt)) vc = "H.264";
  }
  if (vc === "VVC" || vc === "H.266") return 1.8;
  if (vc === "AV1") return 1.7;
  if (vc === "HEVC" || vc === "H.265") {
    const isHighBit = /\b(?:10|12)[\s._-]*bit\b|\bMain10\b/i.test(String(s._mediaMeta?.bitDepth || "") + " " + txt);
    return isHighBit ? 1.6 : 1.5;
  }
  if (vc === "VP9") return 1.3;
  return 1.0;
}
function effectiveBitrateKbps(s, rawOverride = null) {
  const raw = rawOverride != null ? Number(rawOverride) : Number(s?._kbps);
  if (!Number.isFinite(raw) || raw <= 0) return null;
  return Math.round(raw * videoCodecEfficiency(s));
}
function compareStreamsForCfg(a, b, cfg) {
  const rules = (cfg && Array.isArray(cfg.sortRules) && cfg.sortRules.length) ? cfg.sortRules : parseSortRules(cfg?.streamSort);
  const rA = a._realRes || detectResolution(a.name) || detectResolution(a.title);
  const rB = b._realRes || detectResolution(b.name) || detectResolution(b.title);
  const rankA = RES_RANK[rA] ?? 9;
  const rankB = RES_RANK[rB] ?? 9;
  const pA = extractProviderName(a);
  const pB = extractProviderName(b);
  for (const rule of rules) {
    let diff = 0;
    if (rule.k === "dub") diff = streamAudioRank(a, rule.d === "asc") - streamAudioRank(b, rule.d === "asc");
    else if (rule.k === "qual") {
      if (rule.d === "asc") {
        const qA = RES_RANK[rA] !== undefined ? (5 - RES_RANK[rA]) : 9;
        const qB = RES_RANK[rB] !== undefined ? (5 - RES_RANK[rB]) : 9;
        diff = qA - qB;
      } else diff = rankA - rankB;
    } else if (rule.k === "bitrate") diff = rule.d === "desc"
      ? compareByMetric(effectiveBitrateKbps(a), effectiveBitrateKbps(b), true)
      : compareByMetric(a._kbps, b._kbps, false);
    else if (rule.k === "speed") diff = compareByMetric(a._latencyMs, b._latencyMs, rule.d === "desc");
    else if (rule.k === "prov") diff = rule.d === "desc" ? pB.localeCompare(pA) : pA.localeCompare(pB);
    if (diff !== 0) return diff;
  }
  return (rankA - rankB) || compareByMetric(effectiveBitrateKbps(a), effectiveBitrateKbps(b), true) || compareByMetric(a._latencyMs, b._latencyMs, false) || pA.localeCompare(pB);
}
function sortStreamsForCfg(list, cfg, hubLang) {
  if (!Array.isArray(list) || list.length <= 1) return list;
  const rules = (cfg && Array.isArray(cfg.sortRules) && cfg.sortRules.length) ? cfg.sortRules : parseSortRules(cfg?.streamSort);
  const decorated = list.map(s => {
    const r = s._realRes || detectResolution(s.name) || detectResolution(s.title);
    const rank = RES_RANK[r] ?? 9;
    const unverified = (s._latencyMs > 0 || s._realRes || s._mediaMeta?.vcodec) ? 0 : 1;
    return {
      s,
      rank,
      rankAsc: RES_RANK[r] !== undefined ? (5 - RES_RANK[r]) : 9,
      dubDesc: streamAudioRank(s, false, hubLang),
      dubAsc: streamAudioRank(s, true, hubLang),
      prov: extractProviderName(s),
      kbps: s._kbps,
      effKbps: effectiveBitrateKbps(s),
      latencyMs: s._latencyMs,
      unverified,
      badEp: (s._wrongEpisode || s._durationMismatch) ? 1 : 0,
    };
  });
  decorated.sort((a, b) => {
    if (a.badEp !== b.badEp) return a.badEp - b.badEp;
    for (const rule of rules) {
      let diff = 0;
      if (rule.k === "dub") diff = rule.d === "asc" ? (a.dubAsc - b.dubAsc) : (a.dubDesc - b.dubDesc);
      else if (rule.k === "qual") diff = rule.d === "asc" ? (a.rankAsc - b.rankAsc) : (a.rank - b.rank);
      else if (rule.k === "bitrate") diff = rule.d === "desc"
        ? compareByMetric(a.effKbps, b.effKbps, true)
        : compareByMetric(a.kbps, b.kbps, false);
      else if (rule.k === "speed") diff = compareByMetric(a.latencyMs, b.latencyMs, rule.d === "desc");
      else if (rule.k === "prov") diff = rule.d === "desc" ? b.prov.localeCompare(a.prov) : a.prov.localeCompare(b.prov);
      if (diff !== 0) return diff;
    }
    return (a.rank - b.rank) || (a.unverified - b.unverified) || compareByMetric(a.effKbps, b.effKbps, true) || compareByMetric(a.latencyMs, b.latencyMs, false) || a.prov.localeCompare(b.prov);
  });
  for (let i = 0; i < decorated.length; i++) list[i] = decorated[i].s;
  return list;
}
const streamMetricsInflight = new Map();
const videoInfoInflight = new Map();
const streamMetricsCache = new Map();
const videoInfoCache = new Map();
const crossHubAudioCache = new Map();
const enrichedHubCache = new Map();
const enrichedHubInflight = new Map();

function videoHdrScore(s) {
  const metaHdr = String(s?._mediaMeta?.hdr || "").toUpperCase();
  const txt = [metaHdr, s?.name || "", s?.title || "", s?.behaviorHints?.filename || ""].join(" ");
  if (s?._mediaMeta?.dv || /\b(DV|DOLBY[\s._-]*VISION|DOVI)\b/i.test(txt)) return 3;
  if (/\bHDR10\+/i.test(txt)) return 2;
  if (/\b(HDR10|HDR|HLG|PQ)\b/i.test(txt)) return 1;
  return 0;
}
function videoSourceTierScore(s) {
  const txt = [s?.name || "", s?.title || "", s?.behaviorHints?.filename || ""].join(" ");
  if (/\bREMUX\b/i.test(txt)) return 4;
  if (/\b(BLU[\s._-]*RAY|BDRIP|BDREMUX|UHD[\s._-]*BD)\b/i.test(txt)) return 3;
  if (/\bWEB[\s._-]*DL\b/i.test(txt)) return 2;
  if (/\b(WEBRIP|HDTV)\b/i.test(txt)) return 1;
  return 0;
}
function videoCodecScore(s) {
  const vc = String(s?._mediaMeta?.vcodec || "").toUpperCase();
  const txt = [vc, s?.name || "", s?.title || ""].join(" ");
  if (/\b(AV1|AV01)\b/i.test(txt)) return 3;
  if (/\b(HEVC|H\.?265|X265|HVC1|HEV1)\b/i.test(txt)) return 2;
  if (/\b(H\.?264|X264|AVC|AVC1)\b/i.test(txt)) return 1;
  return 0;
}

function compareVideoForMix(a, b, cfg) {
  const deadA = a?._isDead ? 1 : 0;
  const deadB = b?._isDead ? 1 : 0;
  if (deadA !== deadB) return deadA - deadB;
  const allowP2pEqual = Boolean(cfg?.mixP2pEqual);
  const minSeedFloor = (cfg && Number.isInteger(cfg.torMinSeed)) ? Math.max(0, cfg.torMinSeed) : 20;
  const lowSeedP2pA = (minSeedFloor > 0 && a?._isTorHttp && typeof a?._torSeeds === "number" && a._torSeeds < minSeedFloor) ? 1 : 0;
  const lowSeedP2pB = (minSeedFloor > 0 && b?._isTorHttp && typeof b?._torSeeds === "number" && b._torSeeds < minSeedFloor) ? 1 : 0;
  const p2pA = (!allowP2pEqual && a?._isTorHttp) ? 1 : 0;
  const p2pB = (!allowP2pEqual && b?._isTorHttp) ? 1 : 0;
  const aliveA = (a?._latencyMs > 0 || a?._mediaMeta?.vcodec || a?._realRes) ? 0 : 1;
  const aliveB = (b?._latencyMs > 0 || b?._mediaMeta?.vcodec || b?._realRes) ? 0 : 1;
  if (aliveA !== aliveB) return aliveA - aliveB;
  if (lowSeedP2pA !== lowSeedP2pB) return lowSeedP2pA - lowSeedP2pB;
  const rA = RES_RANK[a?._realRes || detectResolution(a?.name) || detectResolution(a?.title)] ?? 9;
  const rB = RES_RANK[b?._realRes || detectResolution(b?.name) || detectResolution(b?.title)] ?? 9;
  const verA = (a?._mediaMeta?.vcodec || a?._realRes || (a?._mediaMeta?.container && a?._kbps > 0)) ? 0 : 1;
  const verB = (b?._mediaMeta?.vcodec || b?._realRes || (b?._mediaMeta?.container && b?._kbps > 0)) ? 0 : 1;
  const mode = cfg?.mixBy || "qual";
  const effA = effectiveBitrateKbps(a);
  const effB = effectiveBitrateKbps(b);
  if (mode === "hdr") {
    const hA = videoHdrScore(a), hB = videoHdrScore(b);
    if (hA !== hB) return hB - hA;
    return (rA - rB)
      || (p2pA - p2pB)
      || (verA - verB)
      || compareByMetric(effA, effB, true)
      || compareByMetric(a?._latencyMs, b?._latencyMs, false);
  }
  if (mode === "remux") {
    const tA = videoSourceTierScore(a), tB = videoSourceTierScore(b);
    if (tA !== tB) return tB - tA;
    return compareByMetric(effA, effB, true)
      || (rA - rB)
      || (p2pA - p2pB)
      || (verA - verB)
      || compareByMetric(a?._latencyMs, b?._latencyMs, false);
  }
  if (mode === "codec") {
    const cA = videoCodecScore(a), cB = videoCodecScore(b);
    if (cA !== cB) return cB - cA;
    return (rA - rB)
      || (p2pA - p2pB)
      || (verA - verB)
      || compareByMetric(effA, effB, true)
      || compareByMetric(a?._latencyMs, b?._latencyMs, false);
  }
  if (mode === "direct") {
    const dA = a?._isTorHttp ? 1 : 0;
    const dB = b?._isTorHttp ? 1 : 0;
    if (dA !== dB) return dA - dB;
    return (rA - rB)
      || (verA - verB)
      || compareByMetric(effA, effB, true)
      || compareByMetric(a?._latencyMs, b?._latencyMs, false);
  }
  if (mode === "bitrate") {
    return compareByMetric(effA, effB, true)
      || (rA - rB)
      || (p2pA - p2pB)
      || (verA - verB)
      || compareByMetric(a?._latencyMs, b?._latencyMs, false);
  }
  if (mode === "speed") {
    return (p2pA - p2pB)
      || compareByMetric(a?._latencyMs, b?._latencyMs, false)
      || (rA - rB)
      || (verA - verB)
      || compareByMetric(effA, effB, true);
  }
  if (mode === "sort") {
    const rules = ((cfg && Array.isArray(cfg.sortRules)) ? cfg.sortRules : []).filter(r => r.k !== "dub" && r.k !== "prov");
    for (const rule of rules) {
      let diff = 0;
      if (rule.k === "qual") {
        if (rule.d === "asc") {
          const qA = rA < 9 ? (5 - rA) : 9;
          const qB = rB < 9 ? (5 - rB) : 9;
          diff = qA - qB;
        } else diff = rA - rB;
      } else if (rule.k === "bitrate") {
        diff = rule.d === "desc"
          ? compareByMetric(effA, effB, true)
          : compareByMetric(a?._kbps, b?._kbps, false);
      } else if (rule.k === "speed") {
        diff = (p2pA - p2pB) || compareByMetric(a?._latencyMs, b?._latencyMs, rule.d === "desc");
      }
      if (diff !== 0) return diff;
    }
  }
  return (rA - rB)
    || (p2pA - p2pB)
    || (verA - verB)
    || compareByMetric(effA, effB, true)
    || compareByMetric(a?._latencyMs, b?._latencyMs, false);
}

function isSubOnlyForLang(s, langCode) {
  const lc = String(langCode || "").toLowerCase();
  const base = lc.slice(0, 2);
  if (Array.isArray(s?._audioLangs) && s._audioLangs.length > 0) {
    if (s._audioLangs.some(x => x === lc || String(x).slice(0, 2) === base)) return false;
    if (Array.isArray(s?._subLangs) && s._subLangs.some(x => x === lc || String(x).slice(0, 2) === base)) return true;
  }
  const nm = String(s?.name || "") + " " + String(s?.title || "");
  return /\bSub\b|Altyaz|Subtitl|Subbed|VOSTFR/i.test(nm) && !/\bDub\b|Dublaj|Dubbed|Dual\s*Audio|Multi\s*Audio/i.test(nm);
}

function hasHubLangDub(s, langCode) {
  const lc = String(langCode || "").toLowerCase();
  const base = lc.slice(0, 2);
  if (!base) return true;
  if (Array.isArray(s?._audioLangs) && s._audioLangs.length > 0) {
    return s._audioLangs.some(x => x === lc || String(x).slice(0, 2) === base);
  }
  const origBase = String(s?._origLang || "").toLowerCase().slice(0, 2);
  const isOrigHub = Boolean(origBase && origBase === base);
  const nm = String(s?.name || "") + " " + String(s?.title || "");
  const hasDubHint = /\bDub\b|Dublaj|Dubbed|[ÇC]ift\s*Ses|Dual\s*Audio|Dual\s*Ses|Multi\s*Audio/i.test(nm) || (base === "tr" && /Ses\s*:[^\n•|]*?(?:🇹🇷|t[uü]rk[cç]e|turkish|\btr\b)/iu.test(nm));
  if (!isOrigHub && /\bSub\b|Altyaz|Subtitl|Subbed|VOSTFR|Sub\s*Esp|Sub\s*Lat/i.test(nm)
      && !hasDubHint) {
    return false;
  }
  if (!isOrigHub && Array.isArray(s?._subLangs) && s._subLangs.some(x => x === lc || String(x).slice(0, 2) === base)
      && !hasDubHint) {
    return false;
  }
  if (!isOrigHub && isSubOnlyForLang(s, langCode)) return false;
  return true;
}

function collectAudioLangCodes(s, fallbackLang, origLang = null) {
  const out = [];
  const seenBase = new Set();
  const add = (raw) => {
    const c = String(raw || "").toLowerCase().trim();
    if (!c || c === "und") return;
    const b = c.slice(0, 2);
    if (seenBase.has(b)) return;
    seenBase.add(b);
    out.push(c);
  };
  if (Array.isArray(s?._audioLangs) && s._audioLangs.length > 0) {
    for (const c of s._audioLangs) add(c);
  }
  if (!out.length) {
    const fb = String(s?._hubLang || fallbackLang || "").toLowerCase().trim();
    if (fb && hasHubLangDub(s, fb)) {
      add(fb);
    } else {
      const orig = String(origLang || s?._origLang || "").toLowerCase().trim();
      if (orig && orig !== "und" && /^[a-z]{2,3}(?:-[a-z0-9]{2,4})?$/.test(orig)) add(orig);
    }
  }
  return out;
}

// Torrent languages come from the listing text, which can name dubs the file does not contain. Until the file
// itself has been probed, only the original language counts as present, so a real dub can still be merged in.
function confirmedAudioBases(s, codes, origLang) {
  const bases = (codes || []).map(c => String(c).slice(0, 2));
  if (!s?._isTorrent || s._audioProbed) return new Set(bases);
  const origBase = String(origLang || "en").toLowerCase().slice(0, 2);
  return new Set(bases.filter(b => b === origBase));
}

function cleanProviderNameText(raw) {
  let t = String(raw || "").replace(/[\u200B-\u200F\u2060\uFE00-\uFE0F\uFEFF]/g, "").replace(/\p{Variation_Selector}/gu, "").replace(/\[\s*\]/g, " ").trim();
  t = t.replace(/\[([^\][\u00b7\u2022,|]+?)\s*[\u00b7\u2022,|][^\]]*\]/g, " $1 ");
  t = t.replace(/\[[^\]]*(?:[\u00b7\u2022,|]|(?:eng|tur|ger|deu|spa|fre|fra|ita|pol|por|rus|ara|hin|jpn|kor|multi|dual|sub|dub|4k|2160p|1080p|720p))[^\]]*\]/gi, " ");
  const segs = t.split(/\s*[\u00b7\u2022]\s*/).map(x => x.trim()).filter(Boolean);
  const resRe = /^(?:4320p|2160p|1440p|1080p|720p|576p|480p|360p|240p|8k|4k|2k|uhd|qhd|fhd|hd|sd)$/i;
  const metRe = /^(\d+(?:\.\d+)?\s*(?:mbps|kbps|ms|gb|mb|gib|mib|tb))$/i;
  const langTagRe = /^(?:[a-z]{2,3}\s+)?(?:turkish|english|german|spanish|french|italian|polish|portuguese|russian|arabic|hindi|japanese|korean|chinese|dutch|swedish|romanian|hungarian|czech|persian|greek|ukrainian|tr|en|de|es|fr|it|pl|pt|ru|ar|hi|ja|ko|zh)(?:\s+(?:dub|sub|dublaj|altyaz[ıi]))?$/i;
  const metaEmojiSegRe = /^[🧩🔊🔈🔉🔇💬🗨📶🎞⏳⌛✅✔❌⏱]/u;
  const metaJunkSegRe = /^(?:ttl\s*\d+[a-z]*|\d+[a-z]*\s*ttl|signed\s*ticket|(?:avc1|hev1|hvc1|vp09|av01|mp4a)[.\w]*|(?:[a-z]{2,3}(?:\.\[cc\])?(?:\/[a-z]{2,3}(?:\.\[cc\])?)+)|(?:(?:english|spanish|french|german|italian|turkish|hindi|portuguese|russian|arabic|japanese|korean|chinese|polish|dutch)(?:\s*\/\s*(?:english|spanish|french|german|italian|turkish|hindi|portuguese|russian|arabic|japanese|korean|chinese|polish|dutch))+))$/i;
  const kept = [];
  for (const seg of segs) {
    if (metaEmojiSegRe.test(seg)) continue;
    if (resRe.test(seg) || metRe.test(seg) || langTagRe.test(seg) || metaJunkSegRe.test(seg)) continue;
    let c = stripUnverifiedTechTags(seg);
    c = c.replace(/\s*\|\s*\|\s*.*$/, "").replace(/\s*\|\s*(?:english|turkish|german|spanish|french|italian|multi|dual)\b.*$/i, "").trim();
    c = c.replace(/\b\d+(?:\.\d+)?\s*(?:gb|mb|gib|mib|tb|mbps|kbps)\b/gi, " ").replace(/\s{2,}/g, " ").trim();
    c = c.replace(/\s*\[[^\]]*\]\s*$/g, "").replace(/^[\p{Extended_Pictographic}\u2600-\u27BF\s]+|[\p{Extended_Pictographic}\u2600-\u27BF\s]+$/gu, "").trim();
    if (!c || resRe.test(c) || metRe.test(c) || langTagRe.test(c) || metaJunkSegRe.test(c)) continue;
    kept.push(c);
  }
  return (kept[0] || "").trim();
}

function cleanProviderForMix(s, fallback) {
  const cleaned = cleanProviderNameText(s?.name);
  if (cleaned) return cleaned;
  const raw = stripUnverifiedTechTags(streamProviderName(s))
    .replace(/\b\d+(?:\.\d+)?\s*(?:gb|mb|gib|mib|tb|mbps|kbps|ms)\b/gi, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
  return raw || fallback || "Stream";
}

function donorAudioQualityScore(s) {
  const m = s?._mediaMeta;
  if (!m) return 0;
  let sc = 0;
  const ch = String(m.channels || "");
  if (ch === "7.1") sc += 90;
  else if (ch === "6.1") sc += 80;
  else if (ch === "5.1") sc += 70;
  else if (ch === "2.1") sc += 30;
  else if (m.acodec) sc += 15;
  const ac = String(m.acodec || "").toUpperCase();
  if (ac === "ATMOS") sc += 200;
  else if (ac === "TRUEHD" || ac === "DTS-HD MA") sc += 160;
  else if (ac === "DDP" || ac === "DTS-HD HRA" || ac === "AC-4") sc += 120;
  else if (ac === "DTS" || ac === "DTS-ES") sc += 100;
  else if (ac === "FLAC" || ac === "ALAC") sc += 95;
  else if (ac === "DD") sc += 80;
  else if (ac === "OPUS") sc += 55;
  else if (ac === "AAC") sc += 50;
  else if (ac === "VORBIS") sc += 35;
  else if (ac === "MP3") sc += 20;
  return sc;
}

function isRawMonolithicTsDonor(s) {
  if (!s) return false;
  const m = s._mediaMeta;
  if (!m || m.container !== "TS" || m.isHls) return false;
  return !isLikelyHlsUrl(s.url || "");
}

function pickAudioDonorsForLang(streams, langCode, excludeUrl, cfg = null, videoRef = null) {
  const lc = String(langCode || "").toLowerCase();
  const base = lc.slice(0, 2);
  const mode = (cfg && cfg.mixAud) || "audio";
  const vidDur = Number(videoRef?._durationSec) || 0;
  const pool = filterLiveStreams(streams).filter(s => {
    if (!s.url || s._isMergedMux || s._muxThrottled || isTorrentStream(s)) return false;
    if (excludeUrl && s.url === excludeUrl) return false;
    if (isSubOnlyForLang(s, lc)) return false;
    if (Array.isArray(s._audioLangs) && s._audioLangs.length > 0 && !s._audioLangs.some(x => x === lc || String(x).slice(0, 2) === base)) return false;
    if (typeof MUXER?.isKnownFakeDub === 'function' && MUXER.isKnownFakeDub(s.url, lc)) return false;
    if (s._wrongEpisode || s._durationMismatch) return false;
    if (vidDur > 60 && s._durationSec > 60 && !durationsCompatible(vidDur, s._durationSec)) return false;
    return true;
  });
  if (!pool.length) return [];
  const idxMap = new Map(pool.map((s, i) => [s, i]));
  const sorted = pool.slice().sort((a, b) => {
    const aliveA = a._latencyMs > 0 ? 0 : 1;
    const aliveB = b._latencyMs > 0 ? 0 : 1;
    if (aliveA !== aliveB) return aliveA - aliveB;
    const rawTsA = isRawMonolithicTsDonor(a) ? 1 : 0;
    const rawTsB = isRawMonolithicTsDonor(b) ? 1 : 0;
    if (rawTsA !== rawTsB) return rawTsA - rawTsB;
    if (mode === "hub") {
      return (idxMap.get(a) ?? 0) - (idxMap.get(b) ?? 0);
    }
    const aqA = donorAudioQualityScore(a);
    const aqB = donorAudioQualityScore(b);
    const rA = RES_RANK[a._realRes || detectResolution(a.name)] ?? 9;
    const rB = RES_RANK[b._realRes || detectResolution(b.name)] ?? 9;
    const verA = (Array.isArray(a._audioLangs) && a._audioLangs.some(x => x === lc || String(x).slice(0, 2) === base)) ? 0 : 1;
    const verB = (Array.isArray(b._audioLangs) && b._audioLangs.some(x => x === lc || String(x).slice(0, 2) === base)) ? 0 : 1;
    const dubA = /\bDub\b|Dublaj/i.test(String(a.name || "")) ? 0 : 1;
    const dubB = /\bDub\b|Dublaj/i.test(String(b.name || "")) ? 0 : 1;
    if (mode === "surround") {
      const surScore = (s) => {
        const ch = String(s?._mediaMeta?.channels || "");
        const txt = [ch, s?._mediaMeta?.acodec || "", s?.name || "", s?.title || ""].join(" ");
        if (/\bATMOS\b/i.test(txt)) return 5;
        if (/7\.1/.test(txt)) return 4;
        if (/6\.1/.test(txt)) return 3;
        if (/5\.1/.test(txt)) return 2;
        if (/2\.1/.test(txt)) return 1;
        return 0;
      };
      const sA = surScore(a), sB = surScore(b);
      if (sA !== sB) return sB - sA;
      if (aqA !== aqB) return aqB - aqA;
      if (verA !== verB) return verA - verB;
      return compareByMetric(a._latencyMs, b._latencyMs, false) || compareByMetric(a._kbps, b._kbps, true);
    }
    if (mode === "dub") {
      if (verA !== verB) return verA - verB;
      if (dubA !== dubB) return dubA - dubB;
      if (aqA !== aqB) return aqB - aqA;
      return compareByMetric(a._kbps, b._kbps, true) || compareByMetric(a._latencyMs, b._latencyMs, false) || (rA - rB);
    }
    if (mode === "stable") {
      const isDirectContainer = (s) => {
        const m = s?._mediaMeta;
        if (m && m.isHls) return 1;
        if (isLikelyHlsUrl(s?.url || "")) return 1;
        return 0;
      };
      const cA = isDirectContainer(a), cB = isDirectContainer(b);
      if (cA !== cB) return cA - cB;
      return compareByMetric(a._latencyMs, b._latencyMs, false)
        || (verA - verB)
        || (aqB - aqA)
        || compareByMetric(a._kbps, b._kbps, true);
    }
    if (mode === "qual") {
      return (rA - rB)
        || (aqB - aqA)
        || compareByMetric(a._kbps, b._kbps, true)
        || compareByMetric(a._latencyMs, b._latencyMs, false);
    }
    if (mode === "bitrate") {
      return compareByMetric(a._kbps, b._kbps, true)
        || (aqB - aqA)
        || (rA - rB)
        || compareByMetric(a._latencyMs, b._latencyMs, false);
    }
    if (mode === "speed") {
      return compareByMetric(a._latencyMs, b._latencyMs, false)
        || (aqB - aqA)
        || (rA - rB)
        || compareByMetric(a._kbps, b._kbps, true);
    }
    // default "audio": highest audio quality (5.1/Atmos/codec) -> verified lang -> dub -> bitrate -> speed -> res
    if (aqA !== aqB) return aqB - aqA;
    if (verA !== verB) return verA - verB;
    if (dubA !== dubB) return dubA - dubB;
    return compareByMetric(a._kbps, b._kbps, true)
      || compareByMetric(a._latencyMs, b._latencyMs, false)
      || (rA - rB);
  });
  const out = [];
  const seenProv = new Set();
  for (const s of sorted) {
    const pk = cleanProviderForMix(s).toLowerCase();
    if (seenProv.has(pk) && out.length >= 1) continue;
    seenProv.add(pk);
    out.push(s);
    if (out.length >= 5) break;
  }
  return out;
}

const PROMO_AD_STREAM_RE = /(?:^|\/\/|\.)(?:dripstream\.live|flaxfer\.lol)(?:\/|$|\?|:)|(?:^|\/\/|\.)themoviebox\.uk\/banner\/|\/banner\/[^/?#]+\.(?:mp4|m3u8|webm|mkv)(?:$|\?)/i;
const PROMO_AD_META_RE = /\b(?:flaxfer\.lol|dripstream\.live)\b/i;
function isPromoAdStream(s) {
  if (!s) return true;
  const u = String(s._rawUrl || s.url || "");
  if (u && PROMO_AD_STREAM_RE.test(u)) return true;
  if (s.url && s._rawUrl && PROMO_AD_STREAM_RE.test(String(s.url))) return true;
  const meta = String(s.server || "") + " " + String(s.name || "") + " " + String(s.title || "");
  if (meta.trim() && PROMO_AD_META_RE.test(meta)) return true;
  return false;
}
function filterLiveStreams(streams) {
  return (Array.isArray(streams) ? streams : []).filter(s => {
    if (!s || s._isDead === true || s._isFakeShort === true || s._isSevereDurationMismatch === true) return false;
    if (isPromoAdStream(s)) return false;
    return true;
  });
}

function resolveMixQuals(cfg) {
  if (!cfg || cfg.mixQualScope !== "custom") return null;
  const raw = Array.isArray(cfg.mixQuals) ? cfg.mixQuals : [];
  const set = new Set(raw.map(normalizeQualToken).filter(Boolean));
  const norm = ALL_QUALS.filter(q => set.has(q));
  return norm.length ? norm : null;
}
function buildMixVideoCfg(cfg) {
  const mQuals = resolveMixQuals(cfg);
  if (!mQuals) return cfg;
  return { ...cfg, quals: mQuals, qualSet: new Set(mQuals), no4k: !mQuals.includes("2160p") };
}
function buildMixScrapeCfg(cfg) {
  const mQuals = resolveMixQuals(cfg);
  if (!mQuals) return cfg;
  const baseQuals = Array.isArray(cfg?.quals) && cfg.quals.length ? cfg.quals : DEFAULT_QUALS;
  const union = ALL_QUALS.filter(q => baseQuals.includes(q) || mQuals.includes(q));
  return { ...cfg, quals: union, qualSet: new Set(union), no4k: !union.includes("2160p") };
}
function resolveMixTargetLanguages(cfg, orderedLangs) {
  if (cfg?.mixScope !== "custom") return orderedLangs.slice();
  const filtered = (Array.isArray(cfg.mixLangs) ? cfg.mixLangs : []).filter(c => orderedLangs.includes(c));
  if (cfg?.mixMode !== "hub" && filtered.length < 2 && orderedLangs.length >= 2) {
    return orderedLangs.slice();
  }
  return filtered;
}

function resolveHubMixOtherLangs(cfg, slug, orderedLangs) {
  if (!cfg || !cfg.mixOn || (cfg.mixMode !== "hub" && cfg.mixMode !== "both")) return [];
  const cleanSlug = String(slug || "").toLowerCase();
  if (!cleanSlug || cleanSlug === "mix" || cleanSlug === "torrent") return [];
  const scopeOk = cfg.mixScope === "all" || (Array.isArray(cfg.mixLangs) && cfg.mixLangs.includes(cleanSlug));
  if (!scopeOk) return [];
  const others = (Array.isArray(orderedLangs) ? orderedLangs : []).filter(c => c && c !== cleanSlug);
  if (others.length === 0 && cleanSlug !== "en") {
    others.push("en");
  }
  return others;
}

const HUB_ENRICH_RESERVE_MS = 6000;
const HUB_MIN_SCRAPE_MS = 8000;
function computeHubRequestBudgets(nuvioScrapeSec, opts = {}) {
  const scrapeSec = Math.max(10, Math.min(Number(nuvioScrapeSec) || DEFAULT_TIMEOUT_SEC, NUVIO_MAX_SCRAPE_SEC));
  const isMix = Boolean(opts.isMix);
  const manyLangs = Boolean(opts.manyLangs);
  const shouldInjectHubMix = Boolean(opts.shouldInjectHubMix);
  const hubStartMs = Number.isFinite(opts.hubStartMs) ? opts.hubStartMs : Date.now();
  const now = Number.isFinite(opts.now) ? opts.now : hubStartMs;
  const hardReqDeadlineAt = hubStartMs + NUVIO_HARD_CEILING_MS;
  const mixWorkCeilingMs = Math.min(NUVIO_HARD_CEILING_MS - 1500, Math.max(18000, scrapeSec * 1000 + 9000));
  const workCeilingMs = isMix
    ? mixWorkCeilingMs
    : Math.min(NUVIO_HARD_CEILING_MS - 1500, Math.max(18000, scrapeSec * 1000 + 7500));
  const workDeadlineAt = Math.min(hardReqDeadlineAt - 1500, hubStartMs + workCeilingMs);
  const enrichReserveMs = isMix ? 3200 : (shouldInjectHubMix ? 3000 : 1000);
  const enrichDeadlineAt = Math.max(now + 2200, workDeadlineAt - enrichReserveMs);
  const maxMixCollectRem = Math.max(3500, (workDeadlineAt - 3200) - now);
  const desiredMixCollectMs = manyLangs
    ? Math.max(12000, Math.min(24000, scrapeSec * 1000 + 2500))
    : Math.max(16000, scrapeSec * 1000 + 5500);
  const mixCollectBudgetMs = Math.min(maxMixCollectRem, desiredMixCollectMs);
  const seqDeadlineAt = Math.min(hardReqDeadlineAt - 500, hubStartMs + mixWorkCeilingMs + 1500);
  const seqWaitMs = Math.max(0, seqDeadlineAt - now);
  // Outer bounds for cold or slow requests. They sit near the hard ceiling so a normal
  // configured scrape is never shortened by them.
  const scrapeDeadlineAt = hardReqDeadlineAt - HUB_ENRICH_RESERVE_MS;
  const providerDeadlineAt = scrapeDeadlineAt - HUB_MIN_SCRAPE_MS;
  return {
    scrapeDeadlineAt,
    providerDeadlineAt,
    hardReqDeadlineAt,
    workCeilingMs,
    mixWorkCeilingMs,
    workDeadlineAt,
    enrichDeadlineAt,
    mixCollectBudgetMs,
    seqDeadlineAt,
    seqWaitMs,
  };
}

function shouldRecordHubTelemetry({ aborted = false, unreleased = false, disabledSlug = false } = {}) {
  return !aborted && !unreleased && !disabledSlug;
}

async function raceWithTimeout(prom, timeoutMs, fallbackVal = []) {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) return fallbackVal;
  let timer;
  try {
    return await Promise.race([
      prom,
      new Promise(resolve => { timer = setTimeout(() => resolve(fallbackVal), timeoutMs); }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function mergeUniqueStreams(...lists) {
  const out = [];
  const seen = new Set();
  for (const list of lists) {
    for (const s of (Array.isArray(list) ? list : [])) {
      if (!s || !s.url) continue;
      const k = canonicalizeStreamUrl(s.url) || s.url;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(s);
    }
  }
  return out;
}

function buildMergedStreamEntry(videoStream, donorGroups, defaultLangCode, mediaKey, cfg, videoFallbacks = [], expectedDurationSec = 0) {
  const vidHubLang = String(videoStream?._hubLang || "en").toLowerCase();
  const vidAudioCodes = collectAudioLangCodes(videoStream, vidHubLang, videoStream?._origLang || null);
  const vidLang = vidAudioCodes[0] || (hasHubLangDub(videoStream, vidHubLang) ? vidHubLang : "und");
  const vidLangName = vidLang === "und" ? "Original" : MUXER.langDisplayName(vidLang);
  const vidProv = cleanProviderForMix(videoStream, vidHubLang.toUpperCase());
  const titleParts = [vidProv];
  const titleSeen = new Set([vidProv.toLowerCase()]);
  for (const g of donorGroups) {
    const dp = cleanProviderForMix(g.primary, g.langCode.toUpperCase());
    if (!titleSeen.has(dp.toLowerCase())) {
      titleSeen.add(dp.toLowerCase());
      titleParts.push(dp);
    }
  }
  const mergedTitle = titleParts.join(" + ");

  const combinedCodes = [];
  const seenBase = new Set();
  const pushCode = (c) => {
    const norm = String(c || "").toLowerCase().trim();
    if (!norm || norm === "und") return;
    const b = norm.slice(0, 2);
    if (seenBase.has(b)) return;
    seenBase.add(b);
    combinedCodes.push(norm);
  };
  const donorLangCodes = (Array.isArray(donorGroups) ? donorGroups : [])
    .map(g => String(g?.langCode || "").toLowerCase().trim())
    .filter(c => c && c !== "und");
  const availCodes = [...vidAudioCodes, ...donorLangCodes];
  const findAvailCode = (target) => {
    const norm = String(target || "").toLowerCase().trim();
    if (!norm || norm === "und") return null;
    const base = norm.slice(0, 2);
    return availCodes.find(c => c === norm) || availCodes.find(c => c.slice(0, 2) === base) || null;
  };
  const cfgLangs = (Array.isArray(cfg?.langs) && cfg.langs.length)
    ? cfg.langs.map(c => String(c || "").toLowerCase().trim()).filter(c => c && c !== "und")
    : [];
  const allowedBases = new Set([
    ...cfgLangs.map(c => c.slice(0, 2)),
    ...donorLangCodes.map(c => c.slice(0, 2)),
    ...(defaultLangCode ? [String(defaultLangCode).toLowerCase().trim().slice(0, 2)] : []),
  ]);
  if (defaultLangCode) {
    const defHit = findAvailCode(defaultLangCode);
    if (defHit) pushCode(defHit);
  }
  if (!cfgLangs.length || cfgLangs.some(c => c.slice(0, 2) === vidLang.slice(0, 2))) {
    const vidHit = findAvailCode(vidLang);
    if (vidHit) pushCode(vidHit);
  }
  for (const lc of cfgLangs) {
    const hit = findAvailCode(lc);
    if (hit) pushCode(hit);
  }
  for (const dc of donorLangCodes) pushCode(dc);
  for (const vc of vidAudioCodes) {
    if (!allowedBases.size || allowedBases.has(vc.slice(0, 2))) pushCode(vc);
  }
  if (!combinedCodes.length) {
    for (const vc of vidAudioCodes) pushCode(vc);
  }
  const mergedLangNames = combinedCodes.map(c => MUXER.langDisplayName(c));

  const subSeen = new Set();
  const mergedSubs = [];
  const addSubs = (arr) => {
    if (!Array.isArray(arr)) return;
    for (const sb of arr) {
      const u = String(sb?.url || "").trim();
      if (!u || subSeen.has(u)) continue;
      subSeen.add(u);
      mergedSubs.push(sb);
    }
  };
  addSubs(videoStream.subtitles);
  for (const g of donorGroups) addSubs(g.primary?.subtitles);

  const localOrigin = getLocalSelfOrigin();
  const wrapMuxSrc = (st, langHint) => {
    const rawUrl = String(st?.url || "");
    const reqHdrs = st?.behaviorHints?.proxyHeaders?.request || {};
    const isHls = !!st?._needsProxy || isLikelyHlsUrl(rawUrl);
    const needsLocalHttp = process.env.FFMPEG_HTTP_PROXY === "1" && /^https:\/\//i.test(rawUrl);
    if ((isHls || needsLocalHttp) && rawUrl && !rawUrl.startsWith(localOrigin + "/p/")) {
      return { url: proxyUrl(localOrigin, rawUrl, reqHdrs, isHls ? "s.m3u8" : "s.mp4", st?._hubLang || langHint || ""), headers: {} };
    }
    return { url: rawUrl, headers: reqHdrs };
  };
  const vidSrc = wrapMuxSrc(videoStream, vidHubLang);
  const hostOf = (u) => { try { return new URL(String(u || "")).hostname.toLowerCase(); } catch { return ""; } };
  const primProvKey = cleanProviderForMix(videoStream, vidHubLang.toUpperCase()).toLowerCase();
  const primHost = hostOf(videoStream?.url);
  const resToHeight = (r) => ({ "4320p": 4320, "2160p": 2160, "1440p": 1440, "1080p": 1080, "720p": 720, "576p": 576, "480p": 480, "360p": 360 }[String(r || "").toLowerCase()] || 0);
  const primRes = videoStream._realRes || detectResolution(videoStream.name) || detectResolution(videoStream.title) || "";
  const primRank = RES_RANK[primRes] ?? 9;
  const vidLangBase = vidLang.slice(0, 2);
  const donorUrls = new Set();
  const donorOnlyLangBases = new Set();
  for (const g of donorGroups) {
    const gb = String(g?.langCode || "").toLowerCase().slice(0, 2);
    if (gb && gb !== vidLangBase) donorOnlyLangBases.add(gb);
    const pKey = canonicalizeStreamUrl(g?.primary?.url);
    if (pKey) donorUrls.add(pKey);
    for (const dfb of (g?.fallbacks || [])) {
      const dk = canonicalizeStreamUrl(dfb?.url);
      if (dk) donorUrls.add(dk);
    }
  }
  const rawVidFbs = (Array.isArray(videoFallbacks) ? videoFallbacks : [])
    .filter(fb => {
      if (!fb || !fb.url || fb.url === videoStream.url || fb._isDead || fb._muxIncompatible || fb._isMergedMux || isTorrentStream(fb)) return false;
      const fbCan = canonicalizeStreamUrl(fb.url);
      if (fbCan && donorUrls.has(fbCan)) return false;
      const fbLangBase = String(fb._hubLang || "").toLowerCase().slice(0, 2);
      if (fbLangBase && donorOnlyLangBases.has(fbLangBase) && hasHubLangDub(fb, fbLangBase)) return false;
      const fbRes = fb._realRes || detectResolution(fb.name) || detectResolution(fb.title) || "";
      if (fbRes && !isQualAllowed(fbRes, cfg)) return false;
      const fbRank = RES_RANK[fbRes] ?? 9;
      if (primRank <= 3 && fbRank > Math.max(primRank, 3)) return false;
      return true;
    })
    .sort((a, b) => {
      const ra = RES_RANK[a._realRes || detectResolution(a.name) || detectResolution(a.title) || ""] ?? 9;
      const rb = RES_RANK[b._realRes || detectResolution(b.name) || detectResolution(b.title) || ""] ?? 9;
      const tierA = ra <= primRank ? 0 : 1;
      const tierB = rb <= primRank ? 0 : 1;
      return tierA - tierB || ra - rb;
    });
  const sameTierDiverseFbs = [];
  const sameTierSharedHostFbs = [];
  const lowerTierDiverseFbs = [];
  const sameProvFbs = [];
  const seenFbProv = new Set([primProvKey]);
  const seenFbHost = new Set(primHost ? [primHost] : []);
  for (const fb of rawVidFbs) {
    const fl = String(fb._hubLang || vidLang).toLowerCase();
    const pk = cleanProviderForMix(fb, fl.toUpperCase()).toLowerCase();
    const hk = hostOf(fb.url);
    const fbRank = RES_RANK[fb._realRes || detectResolution(fb.name) || detectResolution(fb.title) || ""] ?? 9;
    const isSameTier = fbRank <= primRank;
    if (!seenFbProv.has(pk) && (!hk || !seenFbHost.has(hk))) {
      seenFbProv.add(pk);
      if (hk) seenFbHost.add(hk);
      if (isSameTier) sameTierDiverseFbs.push(fb);
      else if (lowerTierDiverseFbs.length < 4) lowerTierDiverseFbs.push(fb);
    } else if (isSameTier && !seenFbProv.has(pk) && sameTierSharedHostFbs.length < 3) {
      seenFbProv.add(pk);
      sameTierSharedHostFbs.push(fb);
    } else if (sameProvFbs.length < 3) {
      sameProvFbs.push(fb);
    }
  }
  const vidFbs = [...sameTierDiverseFbs, ...sameTierSharedHostFbs, ...lowerTierDiverseFbs, ...sameProvFbs].slice(0, 6).map(fb => {
      const fl = String(fb._hubLang || vidLang).toLowerCase();
      const src = wrapMuxSrc(fb, fl);
      const fbRes = fb._realRes || detectResolution(fb.name) || detectResolution(fb.title) || "";
      return {
        url: src.url,
        headers: src.headers,
        provider: cleanProviderForMix(fb, fl.toUpperCase()),
        langCode: fl,
        langName: MUXER.langDisplayName(fl),
        kbps: fb._kbps || 0,
        expectedHeight: resToHeight(fbRes),
      };
    });

  telemetry.recordMuxEvent('session');
  const muxId = MUXER.registerMuxSession({
    mediaKey,
    defaultLangCode: defaultLangCode || (donorGroups[0]?.langCode || vidLang),
    syncEnabled: cfg?.mixSync !== false,
    expectedDurationSec: Number(expectedDurationSec) > 60 ? Number(expectedDurationSec) : 0,
    video: {
      url: vidSrc.url,
      headers: vidSrc.headers,
      provider: vidProv,
      langCode: vidLang,
      langName: vidLangName,
      kbps: videoStream._kbps || 0,
      expectedHeight: resToHeight(primRes),
    },
    videoFallbacks: vidFbs,
    dubs: donorGroups.map(g => {
      const primSrc = wrapMuxSrc(g.primary, g.langCode);
      return {
        url: primSrc.url,
        headers: primSrc.headers,
        provider: cleanProviderForMix(g.primary, g.langCode.toUpperCase()),
        langCode: g.langCode,
        langName: MUXER.langDisplayName(g.langCode),
        fallbacks: (g.fallbacks || []).map(fb => {
          const fbSrc = wrapMuxSrc(fb, g.langCode);
          return {
            url: fbSrc.url,
            headers: fbSrc.headers,
            provider: cleanProviderForMix(fb, g.langCode.toUpperCase()),
            langCode: g.langCode,
          };
        }),
      };
    }),
  });

  const vidAudioCnt = Math.max(
    Number(videoStream?._mediaMeta?.audioCount) || 0,
    Array.isArray(videoStream?._audioLangs) ? videoStream._audioLangs.length : 1
  );
  return {
    _isMergedMux: true,
    _muxId: muxId,
    _mergedTitle: mergedTitle,
    _mergedLangNames: mergedLangNames,
    _mergedAudioCount: Math.max(mergedLangNames.length, vidAudioCnt + donorGroups.length),
    _hubLang: defaultLangCode || vidLang,
    _realRes: videoStream._realRes || detectResolution(videoStream.name) || detectResolution(videoStream.title) || "",
    _kbps: videoStream._kbps,
    _latencyMs: videoStream._latencyMs,
    ...(Number.isFinite(videoStream._torSizeBytes) && videoStream._torSizeBytes > 0 ? { _torSizeBytes: videoStream._torSizeBytes } : {}),
    ...(videoStream._torSizeStr ? { _torSizeStr: videoStream._torSizeStr } : {}),
    ...(Number.isFinite(videoStream._torSeeds) && videoStream._torSeeds > 0 ? { _torSeeds: videoStream._torSeeds } : {}),
    ...(videoStream._isTorHttp ? { _isTorHttp: true } : {}),
    _mediaMeta: videoStream._mediaMeta ? Object.assign({}, videoStream._mediaMeta) : null,
    _audioLangs: combinedCodes,
    _subLangs: Array.isArray(videoStream._subLangs) ? videoStream._subLangs.slice() : [],
    name: mergedTitle,
    title: mergedTitle,
    url: "__mux__/" + muxId,
    ...(mergedSubs.length ? { subtitles: mergedSubs } : {}),
  };
}

async function getEnrichedHubStreams(stType, sid, slug, effCfg, runOpts = null) {
  const mediaKey = stType + "|" + sid;
  const cacheKey = [
    mediaKey, slug,
    effCfg.timeoutSec || DEFAULT_TIMEOUT_SEC,
    effCfg._mixFast ? "fast" : "full",
    effCfg.stopRule ? ("stop=" + effCfg.stopRule.key) : "",
    (effCfg.quals || []).join(","),
    effCfg.qlimMode, effCfg.qlimAll,
    effCfg.qlimMode === "per" ? JSON.stringify(effCfg.qlimMap || {}) : "",
    effCfg.hubLim, effCfg.streamSort,
    effCfg.noDv ? "nodv" : "",
    effCfg.noHdr ? "nohdr" : "",
    effCfg.noRemux ? "noremux" : "",
    effCfg.maxGb ? ("maxgb=" + effCfg.maxGb) : "",
    effCfg.dubOnly ? "dubonly" : "",
    (effCfg.mixOn || runOpts?.collectAudioDonors) ? "mix" : "",
    (effCfg.disabledRepos || []).join(","),
    (effCfg.disabledProvs || []).join(","),
  ].join("|");
  const hit = enrichedHubCache.get(cacheKey);
  if (hit && Date.now() - hit.t < (hit.partial ? 10000 : 90000)) return hit.v;
  return singleflight(enrichedHubInflight, cacheKey, async () => {
    const hit2 = enrichedHubCache.get(cacheKey);
    if (hit2 && Date.now() - hit2.t < (hit2.partial ? 10000 : 90000)) return hit2.v;
    const cfgLangs = Array.isArray(effCfg.langs) && effCfg.langs.length ? effCfg.langs : ["en", "tr"];
    const includeCustomStremio = slug === "en" || (!cfgLangs.includes("en") && slug === cfgLangs[0]);
    const list = await getStreamsCached(stType, sid, [slug], effCfg.timeoutSec, effCfg.disabledRepos, effCfg.disabledProvs, { fast: !!effCfg._mixFast, includeCustomStremio, deadlineAt: runOpts?.scrapeDeadlineAt, stopRule: effCfg.stopRule });
    if (list && list._aborted) return { picked: [], allVerified: [], audioDonors: [], aborted: true };
    const parsedId = parseId(stType, sid);
    const expectedDurationSec = Number(list?._expectedDurationSec) || null;
    const origLang = list?._origLang || null;
    const picked = await enrichAndApplyStreamControls(list, effCfg, stType === "series", {
      slug,
      mediaKey,
      deadlineAt: runOpts?.enrichDeadlineAt || null,
      expectedDurationSec,
      origLang,
      season: stType === "series" ? parsedId.season : null,
      episode: stType === "series" ? parsedId.episode : null,
      collectAudioDonors: Boolean(effCfg.mixOn || runOpts?.collectAudioDonors),
    });
    const allVerified = Array.isArray(picked._allVerified) ? picked._allVerified : picked;
    const audioDonors = Array.isArray(picked._audioDonors) ? picked._audioDonors : [];
    for (const s of picked) {
      if (s && !s._hubLang) s._hubLang = slug;
      if (s && !s._origLang && origLang) s._origLang = origLang;
    }
    for (const s of allVerified) {
      if (s && !s._hubLang) s._hubLang = slug;
      if (s && !s._origLang && origLang) s._origLang = origLang;
    }
    for (const s of audioDonors) {
      if (s && !s._hubLang) s._hubLang = slug;
      if (s && !s._origLang && origLang) s._origLang = origLang;
    }
    const v = { picked, allVerified, audioDonors, expectedDurationSec, origLang, aborted: false };
    if (picked.length > 0 || allVerified.length > 0 || audioDonors.length > 0) {
      enrichedHubCache.set(cacheKey, { t: Date.now(), partial: Boolean(list && list._partial), v });
      capMap(enrichedHubCache, IS_LOW_MEM ? 100 : 320);
    }
    return v;
  });
}
const BLACKLIST_FILE = path.join(DATA_DIR, "blacklist.json");
const playPlans = new Map();
let blacklistMem = null;
const NET_SPEED_TTL_MS = 30 * 60 * 1000;
const NET_SPEED_FAIL_RETRY_MS = 2 * 60 * 1000;
const NET_SPEED_MAX_STALE_MS = 2 * 60 * 60 * 1000;
const NET_SPEED_COOLDOWN_MS = 3000;
function getNetFingerprint() {
  try {
    const ifaces = os.networkInterfaces() || {};
    const parts = [];
    for (const [name, list] of Object.entries(ifaces)) {
      if (!Array.isArray(list)) continue;
      for (const info of list) {
        if (!info || info.internal || !info.address) continue;
        if (info.family === "IPv6" && /^fe80:/i.test(info.address)) continue;
        parts.push(name + ":" + info.family + ":" + info.address);
      }
    }
    parts.sort();
    return parts.join("|");
  } catch {
    return "";
  }
}
const NET_SPEED_PROBES = [
  { name: "Cloudflare", pingUrl: "https://speed.cloudflare.com/__down?bytes=0", url: "https://speed.cloudflare.com/__down?bytes=25000000" },
  { name: "jsDelivr", url: "https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.min.js" },
  { name: "Cloudflare CDN", url: "https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js" },
];
let netSpeedCache = null;
let netSpeedInflight = null;
function computeAutoFailoverSec(mbps, rttMs, opts = {}) {
  const sp = Number(mbps);
  if (!Number.isFinite(sp) || sp <= 0) return 15;
  let sec = sp >= 100 ? 8 : sp >= 50 ? 10 : sp >= 25 ? 12 : sp >= 12 ? 15 : sp >= 5 ? 20 : 28;
  const rtt = Number(rttMs);
  if (Number.isFinite(rtt) && rtt > 0) {
    if (rtt > 1200) sec += 5;
    else if (rtt > 600) sec += 2;
  }
  const lowMem = (opts && typeof opts.isLowMem === "boolean") ? opts.isLowMem : IS_LOW_MEM;
  if (lowMem) sec += 2;
  return Math.max(6, Math.min(35, Math.round(sec)));
}
async function measureNetSpeed({ force = false } = {}) {
  const now = Date.now();
  const curNetKey = getNetFingerprint();
  const sameNet = Boolean(netSpeedCache && (netSpeedCache.netKey || "") === curNetKey);
  const cacheTtl = (netSpeedCache && !netSpeedCache.ok) ? NET_SPEED_FAIL_RETRY_MS : NET_SPEED_TTL_MS;
  if (netSpeedCache && sameNet && now - netSpeedCache.measuredAt < (force ? NET_SPEED_COOLDOWN_MS : cacheTtl)) {
    return netSpeedCache;
  }
  if (netSpeedInflight) return netSpeedInflight;
  netSpeedInflight = (async () => {
    let lastErr = "";
    for (const probe of NET_SPEED_PROBES) {
      try {
        const ctrl = new AbortController();
        const hardTimer = setTimeout(() => ctrl.abort(), 6000);
        if (typeof hardTimer.unref === "function") hardTimer.unref();
        try {
          let rttMs = 0;
          if (probe.pingUrl) {
            // 1) Warm up DNS/TCP/TLS on keep-alive, 2) measure true HTTP RTT
            try {
              const w = await fetch(probe.pingUrl, { signal: ctrl.signal, headers: { "Cache-Control": "no-cache", "Accept-Encoding": "identity" } });
              if (w && w.body) await w.arrayBuffer().catch(() => {});
              const p0 = performance.now();
              const pRes = await fetch(probe.pingUrl, { signal: ctrl.signal, headers: { "Cache-Control": "no-cache", "Accept-Encoding": "identity" } });
              if (pRes && pRes.body) await pRes.arrayBuffer().catch(() => {});
              if (pRes && pRes.ok) rttMs = Math.max(1, Math.round(performance.now() - p0));
            } catch {}
          }
          const reqStart = performance.now();
          const r = await fetch(probe.url, { signal: ctrl.signal, headers: { "Cache-Control": "no-cache", "Accept-Encoding": "identity" } });
          const ttfbMs = Math.max(1, Math.round(performance.now() - reqStart));
          if (!rttMs) rttMs = ttfbMs;
          if (!r.ok || !r.body) { lastErr = "HTTP " + r.status; continue; }
          let totalBytes = 0;
          let firstChunkAt = 0;
          let steadyStartAt = 0;
          let steadyStartBytes = 0;
          let lastChunkAt = 0;
          let stoppedEarly = false;
          const WARMUP_MS = 350;
          const STEADY_WINDOW_MS = 2000;
          const MAX_DL_MS = 3200;
          const dlStart = performance.now();
          try {
            for await (const chunk of r.body) {
              const ts = performance.now();
              if (!firstChunkAt) firstChunkAt = ts;
              totalBytes += chunk.length;
              lastChunkAt = ts;
              if (!steadyStartAt && (ts - firstChunkAt) >= WARMUP_MS) {
                steadyStartAt = ts;
                steadyStartBytes = totalBytes;
              }
              if (steadyStartAt && (ts - steadyStartAt) >= STEADY_WINDOW_MS) {
                stoppedEarly = true;
                try { ctrl.abort(); } catch {}
                break;
              }
              if ((ts - dlStart) >= MAX_DL_MS || totalBytes >= 25000000) {
                stoppedEarly = true;
                try { ctrl.abort(); } catch {}
                break;
              }
            }
          } catch (readErr) {
            if (!stoppedEarly) throw readErr;
          }
          const endTs = lastChunkAt || performance.now();
          if (totalBytes < 32768) { lastErr = "short_read"; continue; }
          let measuredBytes = totalBytes;
          let measuredMs = Math.max(1, endTs - reqStart);
          if (steadyStartAt && (endTs - steadyStartAt) >= 400 && (totalBytes - steadyStartBytes) >= 32768) {
            measuredBytes = totalBytes - steadyStartBytes;
            measuredMs = endTs - steadyStartAt;
          }
          const dlMs = Math.max(1, Math.round(measuredMs));
          const mbps = Number(((measuredBytes * 8) / (measuredMs * 1000)).toFixed(1));
          const recommendedSec = computeAutoFailoverSec(mbps, rttMs);
          netSpeedCache = { ok: true, mbps, rttMs, bytes: measuredBytes, dlMs, recommendedSec, source: probe.name, netKey: curNetKey, measuredAt: Date.now() };
          return netSpeedCache;
        } finally {
          clearTimeout(hardTimer);
        }
      } catch (e) {
        lastErr = String(e && e.message || "probe_failed").slice(0, 80);
      }
    }
    const prevGood = (netSpeedCache && netSpeedCache.ok) ? netSpeedCache : null;
    const prevAge = prevGood ? (Date.now() - (prevGood.measuredAt || 0)) : Infinity;
    if (prevGood && (prevGood.netKey || "") === curNetKey && prevAge < NET_SPEED_MAX_STALE_MS) return prevGood;
    netSpeedCache = { ok: false, mbps: null, rttMs: null, recommendedSec: 15, source: "", netKey: curNetKey, error: lastErr || "unavailable", measuredAt: Date.now() };
    return netSpeedCache;
  })().finally(() => { netSpeedInflight = null; });
  return netSpeedInflight;
}
function getEffectiveFailoverSec(cfg) {
  if (cfg && cfg.failoverAuto) {
    const curNetKey = getNetFingerprint();
    const sameNet = Boolean(netSpeedCache && (netSpeedCache.netKey || "") === curNetKey);
    if (netSpeedCache && sameNet && netSpeedCache.ok && Number.isFinite(netSpeedCache.recommendedSec)) {
      if (Date.now() - netSpeedCache.measuredAt >= NET_SPEED_TTL_MS && !netSpeedInflight) {
        measureNetSpeed().catch(() => {});
      }
      return netSpeedCache.recommendedSec;
    }
    const retryDue = !netSpeedCache || !sameNet || (Date.now() - netSpeedCache.measuredAt >= (netSpeedCache.ok ? NET_SPEED_TTL_MS : NET_SPEED_FAIL_RETRY_MS));
    if (retryDue && !netSpeedInflight) measureNetSpeed().catch(() => {});
    return 15;
  }
  const n = Number(cfg && cfg.failoverSec);
  return Number.isFinite(n) ? Math.max(5, Math.min(45, Math.round(n))) : 15;
}
function getNetSpeedUiState() {
  return netSpeedCache ? Object.assign({}, netSpeedCache) : null;
}
const VOLATILE_URL_PARAMS = new Set(["token", "exp", "expires", "sig", "signature", "hash", "t", "auth"]);
function normalizeMediaKey(raw) {
  const s = String(raw || "").trim();
  if (!s || s === "*") return "*";
  const m = /^(movie|series|tv)([|:])(.+)$/i.exec(s);
  if (!m) return s;
  const kind = m[1].toLowerCase() === "tv" ? "series" : m[1].toLowerCase();
  const rest = m[3].trim();
  if (!rest) return "*";
  if (/^(?:tmdb:|tt\d+)/i.test(rest)) return kind + "|" + rest;
  if (/^\d+(?::\d+)*$/.test(rest)) return kind + "|tmdb:" + rest;
  return kind + "|" + rest;
}
function normalizeBlacklistUrl(u) {
  const raw = String(u || "").trim();
  if (!raw) return "";
  try {
    const parsed = new URL(raw);
    for (const k of [...parsed.searchParams.keys()]) {
      if (VOLATILE_URL_PARAMS.has(k.toLowerCase())) parsed.searchParams.delete(k);
    }
    parsed.searchParams.sort();
    return parsed.href;
  } catch {
    return raw;
  }
}
// Automatic entries expire: links are replaced and hosts recover. Failures that usually pass quickly
// (rate limit, server error, no connection) are kept only briefly. Manual entries stay until removed.
const AUTO_BLACKLIST_TTL_MS = 6 * 60 * 60 * 1000;
const AUTO_BLACKLIST_SHORT_TTL_MS = 20 * 60 * 1000;
function isAutoBlacklistEntry(it) { return /^auto_/.test(String(it?.reason || "")); }
function isExpiredBlacklistEntry(it, now) {
  if (!isAutoBlacklistEntry(it)) return false;
  return now >= (Number(it.expiresAt) || ((Number(it.createdAt) || 0) + AUTO_BLACKLIST_TTL_MS));
}
function autoBlacklistTtl(reason, unreachable) {
  return unreachable || /http_(?:408|429|5\d\d)$/.test(String(reason || "")) ? AUTO_BLACKLIST_SHORT_TTL_MS : AUTO_BLACKLIST_TTL_MS;
}
function loadBlacklist() {
  const items = readBlacklist();
  const now = Date.now();
  if (items.some(it => isExpiredBlacklistEntry(it, now))) blacklistMem = items.filter(it => !isExpiredBlacklistEntry(it, now));
  return blacklistMem;
}
function readBlacklist() {
  if (blacklistMem !== null) return blacklistMem;
  try {
    if (!fs.existsSync(BLACKLIST_FILE)) { blacklistMem = []; return blacklistMem; }
    const d = safeJson(fs.readFileSync(BLACKLIST_FILE, "utf8"));
    blacklistMem = Array.isArray(d?.items) ? d.items : [];
    return blacklistMem;
  } catch { blacklistMem = []; return blacklistMem; }
}
function saveBlacklist(items) {
  const arr = Array.isArray(items) ? items.slice(0, 500) : [];
  writeJsonAtomic(BLACKLIST_FILE, JSON.stringify({ items: arr, updatedAt: Date.now() }, null, 2));
  blacklistMem = arr;
  return arr;
}
function streamProviderName(s) {
  const parts = String(s?.name || "").split(/\s*[\u00b7\u2022]\s*/).map(x => x.trim()).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : "";
}
// Real provider behind a stream. The last "·" segment of a display name is often a latency,
// size or server label, so prefer the identity recorded by getStreams.
function providerIdentity(s) {
  return String(s?._provider || "") || cleanProviderNameText(s?.name) || streamProviderName(s);
}
function isBlacklisted(mediaKey, s, { manualOnly = false } = {}) {
  if (!s) return false;
  const items = loadBlacklist();
  if (!items.length) return false;
  const mk = normalizeMediaKey(mediaKey);
  const u = String(s.url || "").trim();
  const uNorm = normalizeBlacklistUrl(u);
  // Manual provider-only entries may hold either the real name or the label shown on a card.
  const provs = [providerIdentity(s), streamProviderName(s)].map(x => x.toLowerCase()).filter(Boolean);
  for (const it of items) {
    if (manualOnly && isAutoBlacklistEntry(it)) continue;
    const itMk = normalizeMediaKey(it.mediaKey);
    if (itMk !== "*" && itMk !== mk) continue;
    if (it.url) {
      if (u && (it.url === u || (uNorm && normalizeBlacklistUrl(it.url) === uNorm))) return true;
    } else if (it.provider && provs.includes(it.provider.toLowerCase())) {
      return true;
    }
  }
  return false;
}
// Automatic entries must never hide every source of a title: when nothing else is left, they are ignored.
function onlyAutoBlockedLeft(mediaKey, list) {
  return list.length > 0 && list.every(s => isBlacklisted(mediaKey, s));
}
function addBlacklistEntry({ mediaKey, mediaLabel, provider, url, reason, ttlMs }) {
  const mk = normalizeMediaKey(mediaKey || "*");
  const pv = String(provider || "").trim();
  const u = String(url || "").trim();
  if (!pv && !u) return loadBlacklist();
  const uNorm = normalizeBlacklistUrl(u);
  const items = loadBlacklist().slice();
  const exists = items.some(it => normalizeMediaKey(it.mediaKey) === mk && (
    u
      ? (it.url && (it.url === u || (uNorm && normalizeBlacklistUrl(it.url) === uNorm)))
      : (!it.url && pv && it.provider && it.provider.toLowerCase() === pv.toLowerCase())
  ));
  if (exists) return items;
  const entry = { id: "bl_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 6), mediaKey: mk, mediaLabel: String(mediaLabel || mk), provider: pv, url: u, reason: reason || "manual", createdAt: Date.now() };
  if (isAutoBlacklistEntry(entry)) entry.expiresAt = entry.createdAt + (ttlMs || AUTO_BLACKLIST_TTL_MS);
  items.unshift(entry);
  return saveBlacklist(items);
}
function removeBlacklistEntry(id) {
  return saveBlacklist(loadBlacklist().filter(it => it.id !== id));
}
function clearBlacklist() { return saveBlacklist([]); }
async function verifyStreamReady(cand, timeoutMs, opts = null) {
  const deadline = Number.isFinite(opts?._deadlineAt)
    ? opts._deadlineAt
    : (Date.now() + Math.max(3000, timeoutMs || 15000));
  const rem = () => {
    const left = deadline - Date.now();
    if (left <= 100) { const e = new Error("failover timeout"); e.name = "TimeoutError"; throw e; }
    return left;
  };
  const doFetch = (opts && typeof opts.fetchFn === "function") ? opts.fetchFn : safeFetch;
  const headers = ensureBrowserHeaders(cand.headers);
  const isHls = !!cand.isHls || isLikelyHlsUrl(cand.url);
  const verifyHlsText = async (t1, baseUrl) => {
    let mediaTxt = t1, mediaBase = baseUrl;
    if (isPlaceholderErrorHls(t1, baseUrl)) return { ok: false, reason: "limit_placeholder_hls" };
    if (!/#EXTINF:/i.test(t1)) {
      const lines = t1.split(/\r?\n/).map(x => x.trim());
      let bestUri = "", bestBw = -1;
      for (let i = 0; i < lines.length; i++) {
        if (/^#EXT-X-STREAM-INF:/i.test(lines[i])) {
          const bm = lines[i].match(/BANDWIDTH=(\d+)/i);
          const bw = bm ? parseInt(bm[1], 10) : 0;
          const nxt = lines.slice(i + 1).find(x => x && !x.startsWith("#"));
          if (nxt && bw >= bestBw) { bestBw = bw; bestUri = nxt; }
        }
      }
      const subLine = bestUri || lines.find(x => x && !x.startsWith("#"));
      if (!subLine) return { ok: false, reason: "empty_master" };
      mediaBase = new URL(subLine, mediaBase).href;
      const f2 = await doFetch(mediaBase, { headers, signal: AbortSignal.timeout(rem()) });
      const r2 = f2.res;
      if (!r2.ok) { try { await r2.body?.cancel(); } catch {} return { ok: false, reason: "sub_http_" + r2.status }; }
      mediaBase = f2.finalUrl || mediaBase;
      mediaTxt = (await readResponseBuf(r2, 2 * 1024 * 1024)).toString("utf8").replace(/^\uFEFF/, "");
      if (!/^#EXTM3U/i.test(mediaTxt.trim())) return { ok: false, reason: "sub_not_m3u8" };
      if (isPlaceholderErrorHls(mediaTxt, mediaBase)) return { ok: false, reason: "limit_placeholder_hls" };
    }
    const segLine = mediaTxt.split(/\r?\n/).map(x => x.trim()).find(x => x && !x.startsWith("#"));
    if (!segLine) return { ok: false, reason: "no_segments" };
    const segUrl = new URL(segLine, mediaBase).href;
    const f3 = await doFetch(segUrl, { headers, signal: AbortSignal.timeout(rem()) });
    const r3 = f3.res;
    if (!r3.ok) { try { await r3.body?.cancel(); } catch {} return { ok: false, reason: "seg_http_" + r3.status }; }
    const ct3 = String(r3.headers.get("content-type") || "").toLowerCase();
    const reader = r3.body?.getReader();
    let got = 0;
    let firstChunk = null;
    if (reader) {
      try {
        while (true) {
          rem();
          const ch = await reader.read();
          if (ch.done) break;
          if (ch.value && ch.value.length) {
            if (!firstChunk) firstChunk = Buffer.from(ch.value.subarray(0, 256));
            got += ch.value.length;
          }
          if (got >= 131072) break;
        }
      } finally {
        try { await reader.cancel(); } catch {}
      }
    }
    if (ct3.includes("text/html") || looksLikeHtmlBuf(firstChunk)) return { ok: false, reason: "seg_html" };
    if (got < 8192) return { ok: false, reason: "empty_seg" };
    return { ok: true, isHls: true };
  };
  try {
    if (isHls) {
      const f1 = await doFetch(cand.url, { headers, signal: AbortSignal.timeout(rem()) });
      const r1 = f1.res;
      if (!r1.ok) { try { await r1.body?.cancel(); } catch {} return { ok: false, reason: "http_" + r1.status }; }
      const t1 = (await readResponseBuf(r1, 2 * 1024 * 1024)).toString("utf8").replace(/^\uFEFF/, "");
      if (!/^#EXTM3U/i.test(t1.trim())) return { ok: false, reason: "not_m3u8" };
      return await verifyHlsText(t1, f1.finalUrl || cand.url);
    } else {
      let f = await doFetch(cand.url, { headers: { ...headers, Range: "bytes=0-131071" }, signal: AbortSignal.timeout(rem()) });
      let r = f.res;
      if (!r.ok && r.status !== 206 && (r.status === 400 || r.status === 403 || r.status === 405 || r.status === 416 || r.status === 501)) {
        try { await r.body?.cancel(); } catch {}
        f = await doFetch(cand.url, { headers, signal: AbortSignal.timeout(rem()) });
        r = f.res;
      }
      if (!r.ok && r.status !== 206) { try { await r.body?.cancel(); } catch {} return { ok: false, reason: "http_" + r.status }; }
      const ct = String(r.headers.get("content-type") || "").toLowerCase();
      const reader = r.body?.getReader();
      let got = 0;
      const sampleChunks = [];
      let sampleLen = 0;
      if (reader) {
        try {
          while (true) {
            rem();
            const ch = await reader.read();
            if (ch.done) break;
            if (ch.value && ch.value.length) {
              got += ch.value.length;
              if (sampleLen < 65536) {
                const take = Buffer.from(ch.value.subarray(0, 65536 - sampleLen));
                sampleChunks.push(take);
                sampleLen += take.length;
              }
            }
            if (got >= 131072) break;
          }
        } finally {
          try { await reader.cancel(); } catch {}
        }
      }
      const sampleBuf = sampleChunks.length ? Buffer.concat(sampleChunks) : Buffer.alloc(0);
      const sampleHead = sampleBuf.subarray(0, 64).toString("utf8").replace(/^\uFEFF/, "").trimStart();
      if (sampleHead.startsWith("#EXTM3U")) {
        return await verifyHlsText(sampleBuf.toString("utf8").replace(/^\uFEFF/, ""), r.url || cand.url);
      }
      if (ct.includes("text/html") || looksLikeHtmlBuf(sampleBuf)) {
        if (!opts?._unwrapped) {
          const unwrapUrl = extractHtmlRedirectMediaUrl(f.finalUrl || r.url || cand.url);
          if (unwrapUrl && /^https?:\/\//i.test(unwrapUrl) && unwrapUrl !== cand.url) {
            const remMs = deadline - Date.now();
            if (remMs >= 500) {
              const unwrappedCand = { ...cand, url: unwrapUrl, isHls: isLikelyHlsUrl(unwrapUrl) };
              const sub = await verifyStreamReady(unwrappedCand, Math.min(timeoutMs || 15000, remMs), { ...opts, _unwrapped: true, _deadlineAt: deadline });
              if (sub && sub.ok) {
                cand.url = unwrappedCand.url;
                cand.isHls = Boolean(sub.isHls);
                return { ...sub, resolvedUrl: unwrappedCand.url };
              }
              return sub;
            }
          }
        }
        return { ok: false, reason: "html_response" };
      }
      if (got < 16384) return { ok: false, reason: "empty_body" };
      return { ok: true, isHls: false };
    }
  } catch (e) {
    const isTo = e?.name === "TimeoutError" || e?.name === "AbortError" || /timeout|aborted/i.test(String(e?.message || ""));
    return { ok: false, reason: isTo ? "auto_timeout" : "auto_error", timedOut: isTo, unreachable: e?.status !== 403 };
  }
}
const AUDIO_LANG_MAP = {
  tr: "tr", tur: "tr", turkish: "tr", turkce: "tr", "türkçe": "tr",
  en: "en", eng: "en", english: "en", ingilizce: "en", en_us: "en", en_uk: "en",
  de: "de", ger: "de", deu: "de", german: "de", deutsch: "de", almanca: "de",
  fr: "fr", fre: "fr", fra: "fr", french: "fr", francais: "fr", "français": "fr", fransizca: "fr", fr_ca: "fr",
  es: "es", spa: "es", spanish: "es", espanol: "es", "español": "es", latino: "es", latam: "es", castellano: "es", es_es: "es", es_la: "es",
  it: "it", ita: "it", italian: "it", italiano: "it",
  ru: "ru", rus: "ru", russian: "ru",
  ar: "ar", ara: "ar", arabic: "ar",
  hi: "hi", hin: "hi", hindi: "hi",
  ja: "ja", jpn: "ja", jap: "ja", japanese: "ja",
  ko: "ko", kor: "ko", korean: "ko",
  pt: "pt", por: "pt", portuguese: "pt", portugues: "pt", "português": "pt", dublado: "pt", pt_br: "pt",
  pl: "pl", pol: "pl", polish: "pl", polski: "pl", lektor: "pl",
  uk: "uk", ukr: "uk", ukrainian: "uk",
  fa: "fa", per: "fa", fas: "fa", persian: "fa", farsi: "fa",
  hu: "hu", hun: "hu", hungarian: "hu", magyar: "hu",
  vi: "vi", vie: "vi", vietnamese: "vi",
  zh: "zh", chi: "zh", zho: "zh", chs: "zh", cht: "zh", chinese: "zh", mandarin: "zh", zh_cn: "zh", zh_tw: "zh",
  yue: "yue", cantonese: "yue",
  ta: "ta", tam: "ta", tamil: "ta",
  te: "te", tel: "te", telugu: "te",
  ml: "ml", mal: "ml", malayalam: "ml",
  kn: "kn", kan: "kn", kannada: "kn",
  bn: "bn", ben: "bn", bengali: "bn", bangla: "bn",
  mr: "mr", mar: "mr", marathi: "mr",
  gu: "gu", guj: "gu", gujarati: "gu",
  pa: "pa", pan: "pa", punjabi: "pa",
  ur: "ur", urd: "ur", urdu: "ur",
  th: "th", tha: "th", thai: "th",
  cs: "cs", cze: "cs", ces: "cs", czech: "cs",
  ro: "ro", ron: "ro", rum: "ro", romanian: "ro", romana: "ro",
  nl: "nl", dut: "nl", nld: "nl", dutch: "nl", nederlands: "nl",
  sv: "sv", swe: "sv", swedish: "sv", svenska: "sv",
  no: "no", nor: "no", nob: "no", nno: "no", norwegian: "no", norsk: "no",
  da: "da", dan: "da", danish: "da", dansk: "da",
  fi: "fi", fin: "fi", finnish: "fi", suomi: "fi",
  el: "el", gre: "el", ell: "el", greek: "el",
  id: "id", ind: "id", indonesian: "id",
  ms: "ms", may: "ms", msa: "ms", malay: "ms",
  tl: "tl", tgl: "tl", fil: "tl", filipino: "tl", tagalog: "tl",
};
function normalizeAudioLangCode(raw) {
  const s = String(raw || "").trim().toLowerCase();
  if (!s || s === "und" || s === "unk" || s === "zxx" || s === "mul") return null;
  const base = s.split(/[-_\s/(),]+/)[0];
  if (AUDIO_LANG_MAP[base]) return AUDIO_LANG_MAP[base];
  for (const tok of s.split(/[^a-zÀ-ɏ]+/)) {
    if (tok && AUDIO_LANG_MAP[tok]) return AUDIO_LANG_MAP[tok];
  }
  return null;
}
function masterPlaylistAudioLangs(txt) {
  const out = new Set();
  for (const line of String(txt || "").split(/\r?\n/)) {
    if (!line.startsWith("#EXT-X-MEDIA:") || !/TYPE=AUDIO/i.test(line)) continue;
    const lm = /LANGUAGE="([^"]+)"/i.exec(line);
    const nm = /NAME="([^"]+)"/i.exec(line);
    const c = normalizeAudioLangCode(lm && lm[1]) || normalizeAudioLangCode(nm && nm[1]);
    if (c) out.add(c);
  }
  return [...out];
}
function masterPlaylistSubLangs(txt) {
  const out = new Set();
  for (const line of String(txt || "").split(/\r?\n/)) {
    if (!line.startsWith("#EXT-X-MEDIA:") || !/TYPE=SUBTITLES/i.test(line)) continue;
    const lm = /LANGUAGE="([^"]+)"/i.exec(line);
    const nm = /NAME="([^"]+)"/i.exec(line);
    const c = normalizeAudioLangCode(lm && lm[1]) || normalizeAudioLangCode(nm && nm[1]);
    if (c) out.add(c);
  }
  return [...out];
}
function recordCrossHubAudio(mediaKey, stream, audioLangs) {
  if (!mediaKey || !stream?.url || !Array.isArray(audioLangs) || !audioLangs.length) return;
  const now = Date.now();
  let entry = crossHubAudioCache.get(mediaKey);
  if (!entry || now - entry.t > 600000) { entry = { t: now, byLang: new Map() }; crossHubAudioCache.set(mediaKey, entry); capMap(crossHubAudioCache, 100); }
  entry.t = now;
  for (const lc of audioLangs) {
    if (!entry.byLang.has(lc)) entry.byLang.set(lc, new Map());
    entry.byLang.get(lc).set(String(stream.url).trim(), { ...stream, _audioLangs: audioLangs.slice() });
  }
}
let _codeToEnMap = null;
function getCodeToEnMap() {
  if (!_codeToEnMap) {
    _codeToEnMap = Object.assign({ tr: "Turkish" }, Object.fromEntries(LANGS.map(l => [l[2], l[0]])));
  }
  return _codeToEnMap;
}
function getCrossHubAudioStreams(mediaKey, targetLang) {
  if (!mediaKey || !targetLang) return [];
  const entry = crossHubAudioCache.get(mediaKey);
  if (!entry || Date.now() - entry.t > 600000) return [];
  const bucket = entry.byLang.get(targetLang) || entry.byLang.get(baseLangOf(targetLang));
  if (!bucket || !bucket.size) return [];
  const langLabel = getCodeToEnMap()[targetLang] || targetLang.toUpperCase();
  const out = [];
  for (const s of bucket.values()) {
    const res = s._realRes || detectResolution(s.name) || detectResolution(s.title) || "";
    const prov = String(s.name || "").split(/\s*[\u00b7\u2022]\s*/).pop().trim() || "Multi";
    const newName = (res ? (res + " · ") : "") + langLabel + " Dub · " + prov;
    out.push({ ...s, name: newName, title: langLabel + " Dub · " + prov, description: newName, _fromCrossHub: true });
  }
  return out;
}
function dimsToRes(w, h) {
  const W = Number(w) || 0, H = Number(h) || 0;
  if (W >= 7000 || H >= 4000) return "4320p";
  if (W >= 3200 || H >= 1800) return "2160p";
  if (W >= 2200 || H >= 1300) return "1440p";
  if (W >= 1700 || H >= 960) return "1080p";
  if (W >= 1150 || H >= 640) return "720p";
  if (W >= 700 || H >= 420) return "480p";
  if (W >= 460 || H >= 300) return "360p";
  if (W > 0 || H > 0) return "240p";
  return null;
}
function masterPlaylistRes(txt) {
  let bestW = 0, bestH = 0;
  for (const m of String(txt || "").matchAll(/RESOLUTION=(\d+)x(\d+)/gi)) {
    const w = parseInt(m[1], 10), h = parseInt(m[2], 10);
    if (w * h > bestW * bestH) { bestW = w; bestH = h; }
  }
  return bestW > 0 ? dimsToRes(bestW, bestH) : null;
}
function containerFromUrlOrType(u, contentType) {
  const ct = String(contentType || "").toLowerCase();
  if (ct.includes("matroska")) return "MKV";
  if (ct.includes("video/mp4") || ct.includes("video/quicktime")) return "MP4";
  if (ct.includes("mp2t")) return "TS";
  if (ct.includes("x-msvideo") || ct.includes("video/avi")) return "AVI";
  const clean = String(u || "").split("?")[0].toLowerCase();
  if (/\.mkv$/.test(clean)) return "MKV";
  if (/\.(mp4|m4v|mov)$/.test(clean)) return "MP4";
  if (/\.(m2ts|ts)$/.test(clean)) return "TS";
  if (/\.avi$/.test(clean)) return "AVI";
  return null;
}
function parseHlsMediaMeta(txt, baseUrl) {
  const s = String(txt || "");
  if (!/^#EXTM3U/i.test(s.trim())) return null;
  const meta = { hdr: null, bitDepth: null, vcodec: null, fps: null, interlaced: false, is3d: false, acodec: null, channels: null, container: null, isHls: true, audioCount: 0, subCount: 0, cc: false, commentary: false, ad: false };
  let bestPixels = -1, bestInf = "";
  const lines = s.split(/\r?\n/);
  let audioTracks = 0, subTracks = 0;
  let maxCh = 0;
  for (const line of lines) {
    if (line.startsWith("#EXT-X-STREAM-INF:")) {
      const rm = /RESOLUTION=(\d+)x(\d+)/i.exec(line);
      const px = rm ? (parseInt(rm[1], 10) * parseInt(rm[2], 10)) : 0;
      if (px >= bestPixels) { bestPixels = px; bestInf = line; }
    } else if (line.startsWith("#EXT-X-MEDIA:")) {
      if (/TYPE=AUDIO/i.test(line)) {
        audioTracks++;
        const cm = /CHANNELS="([^"]+)"/i.exec(line);
        if (cm) {
          const chStr = cm[1];
          if (/JOC/i.test(chStr)) meta.acodec = "Atmos";
          const n = parseInt(chStr, 10);
          if (Number.isFinite(n) && n > maxCh) maxCh = n;
        }
        if (/CHARACTERISTICS="[^"]*describes-video/i.test(line)) meta.ad = true;
        if (/NAME="[^"]*commentary/i.test(line)) meta.commentary = true;
      } else if (/TYPE=SUBTITLES/i.test(line)) {
        subTracks++;
        if (/CHARACTERISTICS="[^"]*transcribes-spoken-dialog/i.test(line)) meta.cc = true;
      } else if (/TYPE=CLOSED-CAPTIONS/i.test(line) && !/CLOSED-CAPTIONS=NONE/i.test(line)) {
        meta.cc = true;
      }
    } else if (line.startsWith("#EXT-X-MAP:")) {
      if (!meta.container) meta.container = "MP4";
    }
  }
  if (bestInf) {
    const codecsM = /CODECS="([^"]+)"/i.exec(bestInf);
    const suppM = /SUPPLEMENTAL-CODECS="([^"]+)"/i.exec(bestInf);
    const allCodecs = ((codecsM ? codecsM[1] : "") + "," + (suppM ? suppM[1] : "")).toLowerCase();
    const vrM = /VIDEO-RANGE=([A-Z0-9-]+)/i.exec(bestInf);
    const vr = vrM ? vrM[1].toUpperCase() : "";
    const hasDv = /\b(dvh1|dvhe|dav1)\b/.test(allCodecs);
    if (hasDv && vr === "PQ") meta.hdr = "DV+HDR";
    else if (hasDv) meta.hdr = "DV";
    else if (vr === "PQ") meta.hdr = "HDR10";
    else if (vr === "HLG") meta.hdr = "HLG";
    if (/\b(vvc1|vvi1)\b/.test(allCodecs)) meta.vcodec = "VVC";
    else if (/\bav01\b/.test(allCodecs)) meta.vcodec = "AV1";
    else if (/\b(hvc1|hev1|dvh1|dvhe)\b/.test(allCodecs)) meta.vcodec = "HEVC";
    else if (/\b(avc1|avc3)\b/.test(allCodecs)) meta.vcodec = "H.264";
    else if (/\bvp09\b/.test(allCodecs)) meta.vcodec = "VP9";
    else if (/\bvp08\b/.test(allCodecs)) meta.vcodec = "VP8";
    if (/\bav01\.\d+\.\d+[mh]\.12\b/i.test(allCodecs)) meta.bitDepth = "12-bit";
    else if (/\b(hvc1|hev1)\.2\./i.test(allCodecs) || /\bav01\.\d+\.\d+[mh]\.10\b/i.test(allCodecs) || /\bvp09\.02\./i.test(allCodecs)) meta.bitDepth = "10-bit";
    if (!meta.acodec) {
      if (/\bec-3\b/.test(allCodecs) && /joc/i.test(allCodecs)) meta.acodec = "Atmos";
      else if (/\bec-3\b/.test(allCodecs)) meta.acodec = "DDP";
      else if (/\bac-3\b/.test(allCodecs)) meta.acodec = "DD";
      else if (/\bac-4\b/.test(allCodecs)) meta.acodec = "AC-4";
      else if (/\bdts[hl]\b/.test(allCodecs)) meta.acodec = "DTS-HD MA";
      else if (/\bdtse\b/.test(allCodecs)) meta.acodec = "DTS-ES";
      else if (/\bdtsc\b/.test(allCodecs)) meta.acodec = "DTS";
      else if (/\bflac\b/.test(allCodecs)) meta.acodec = "FLAC";
      else if (/\balac\b/.test(allCodecs)) meta.acodec = "ALAC";
      else if (/\bopus\b/.test(allCodecs)) meta.acodec = "Opus";
      else if (/\bmp4a\.40\./.test(allCodecs)) meta.acodec = "AAC";
    }
    const fpsM = /FRAME-RATE=([\d.]+)/i.exec(bestInf);
    if (fpsM) {
      const f = parseFloat(fpsM[1]);
      if (f >= 57) meta.fps = "60fps";
      else if (f >= 47 && f < 54) meta.fps = "50fps";
    }
  }
  if (maxCh >= 8) meta.channels = "7.1";
  else if (maxCh === 7) meta.channels = "6.1";
  else if (maxCh === 6) meta.channels = "5.1";
  else if (maxCh === 3) meta.channels = "2.1";
  meta.audioCount = audioTracks;
  meta.subCount = subTracks;
  if (!meta.container) {
    if (/\.m4s(\?|$)/i.test(s)) meta.container = "MP4";
    else if (/\.ts(\?|$)/im.test(s)) meta.container = "TS";
  }
  return meta;
}
function isRealVideoStream(x) {
  return !!(x && x.codec_type === "video" && !x.disposition?.attached_pic && !/^(?:mjpeg|png|webp|bmp|gif|tiff?)$/i.test(String(x.codec_name || "")));
}
function pickBestFfprobeVideoStream(streamsArr) {
  const allVideo = (Array.isArray(streamsArr) ? streamsArr : []).filter(x => x && x.codec_type === "video");
  if (!allVideo.length) return null;
  const realVideo = allVideo.filter(isRealVideoStream);
  const videoStreams = realVideo.length ? realVideo : allVideo;
  let best = videoStreams[0];
  let bestArea = (Number(best.width) || 0) * (Number(best.height) || 0);
  let bestH = Number(best.height) || 0;
  for (let i = 1; i < videoStreams.length; i++) {
    const v = videoStreams[i];
    const w = Number(v.width) || 0;
    const h = Number(v.height) || 0;
    const area = w * h;
    if (area > bestArea || (area === bestArea && h > bestH)) {
      best = v;
      bestArea = area;
      bestH = h;
    }
  }
  return best;
}
function extractFfprobeMediaMeta(data, url) {
  const streamsArr = Array.isArray(data?.streams) ? data.streams : [];
  const realVideoStreams = streamsArr.filter(isRealVideoStream);
  const vst = pickBestFfprobeVideoStream(streamsArr);
  const audioStreams = streamsArr.filter(x => x.codec_type === "audio");
  const subStreams = streamsArr.filter(x => x.codec_type === "subtitle");
  const fn = String(data?.format?.format_name || "").toLowerCase();
  const isMultiVariantHls = fn.includes("hls") || realVideoStreams.length > 1 || isLikelyHlsUrl(url);
  const countDistinctTracks = (arr) => {
    if (!isMultiVariantHls || arr.length <= 1) return arr.length;
    const sigs = new Set();
    for (const st of arr) {
      const lang = normalizeAudioLangCode(st?.tags?.language) || String(st?.tags?.language || "").toLowerCase().trim();
      const title = String(st?.tags?.title || "").toLowerCase().trim();
      sigs.add(lang + "|" + title);
    }
    return sigs.size;
  };
  const meta = { hdr: null, bitDepth: null, vcodec: null, fps: null, interlaced: false, is3d: false, acodec: null, channels: null, container: null, audioCount: countDistinctTracks(audioStreams), subCount: countDistinctTracks(subStreams), cc: false, commentary: false, ad: false };
  if (vst) {
    const cn = String(vst.codec_name || "").toLowerCase();
    const prof = String(vst.profile || "").toLowerCase();
    if (cn === "vvc") meta.vcodec = "VVC";
    else if (cn === "av1") meta.vcodec = "AV1";
    else if (cn === "hevc" || cn === "h265") meta.vcodec = "HEVC";
    else if (cn === "h264" || cn === "avc") meta.vcodec = "H.264";
    else if (cn === "vp9") meta.vcodec = "VP9";
    else if (cn === "vp8") meta.vcodec = "VP8";
    else if (cn === "prores") meta.vcodec = "ProRes";
    else if (cn === "vc1") meta.vcodec = "VC-1";
    else if (cn === "mpeg4") {
      const tag = String(vst.codec_tag_string || "").toUpperCase();
      if (tag.includes("XVID")) meta.vcodec = "XVID";
      else if (tag.includes("DIVX") || tag.includes("DX50")) meta.vcodec = "DIVX";
    }
    const pf = String(vst.pix_fmt || "").toLowerCase();
    if (/(?:12(?:le|be)?|p012|p212|p412)/.test(pf)) meta.bitDepth = "12-bit";
    else if (/(?:10(?:le|be)?|p010|p210|p410)/.test(pf) || /main 10|high 10/.test(prof)) meta.bitDepth = "10-bit";
    const sdList = Array.isArray(vst.side_data_list) ? vst.side_data_list : [];
    let dovi = null, hasHdr10Plus = false;
    for (const sd of sdList) {
      const st = String(sd?.side_data_type || "").toLowerCase();
      if (st.includes("dovi")) dovi = sd;
      if (st.includes("hdr dynamic metadata") || st.includes("2094-40")) hasHdr10Plus = true;
      if (st.includes("stereo 3d")) meta.is3d = true;
    }
    const ct = String(vst.color_transfer || "").toLowerCase();
    if (dovi) {
      const dvp = Number(dovi.dv_profile);
      const compat = Number(dovi.dv_bl_signal_compatibility_id);
      if (hasHdr10Plus) meta.hdr = "DV+HDR10+";
      else if (compat === 1 || ct === "smpte2084") meta.hdr = "DV+HDR";
      else if (dvp === 7 && Number(dovi.el_present_flag) === 1) meta.hdr = "DV P7";
      else if (dvp === 8) meta.hdr = "DV P8";
      else meta.hdr = "DV";
    } else if (hasHdr10Plus) {
      meta.hdr = "HDR10+";
    } else if (ct === "smpte2084") {
      meta.hdr = "HDR10";
    } else if (ct === "arib-std-b67") {
      meta.hdr = "HLG";
    }
    const fo = String(vst.field_order || "").toLowerCase();
    if (fo === "tt" || fo === "bb" || fo === "tb" || fo === "bt") meta.interlaced = true;
    const frStr = String(vst.avg_frame_rate || vst.r_frame_rate || "");
    const fm = /^(\d+)\/(\d+)$/.exec(frStr);
    if (fm && Number(fm[2]) > 0) {
      const fps = Number(fm[1]) / Number(fm[2]);
      if (fps >= 57 && fps <= 125) meta.fps = "60fps";
      else if (fps >= 47 && fps < 54) meta.fps = "50fps";
    }
  }
  const audioRank = (a) => {
    const cn = String(a.codec_name || "").toLowerCase();
    const pr = String(a.profile || "").toLowerCase();
    let sc = Number(a.channels || 0) * 10;
    if (pr.includes("atmos") || pr.includes("joc")) sc += 200;
    else if (cn === "truehd" || pr.includes("dts-hd ma")) sc += 150;
    else if (cn === "eac3" || cn === "dts") sc += 100;
    else if (cn === "ac3" || cn === "flac" || cn === "alac") sc += 70;
    if (a.disposition?.default) sc += 5;
    return sc;
  };
  if (audioStreams.length) {
    const bestA = audioStreams.slice().sort((a, b) => audioRank(b) - audioRank(a))[0];
    const cn = String(bestA.codec_name || "").toLowerCase();
    const pr = String(bestA.profile || "").toLowerCase();
    const ti = String(bestA.tags?.title || "").toLowerCase();
    if (cn === "truehd") meta.acodec = (pr.includes("atmos") || ti.includes("atmos")) ? "Atmos" : "TrueHD";
    else if (cn === "eac3") meta.acodec = (pr.includes("atmos") || pr.includes("joc") || ti.includes("atmos")) ? "Atmos" : "DDP";
    else if (cn === "ac3") meta.acodec = "DD";
    else if (cn === "ac4") meta.acodec = "AC-4";
    else if (cn === "dts") {
      if (pr.includes("dts-hd ma")) meta.acodec = "DTS-HD MA";
      else if (pr.includes("dts-hd hra")) meta.acodec = "DTS-HD HRA";
      else if (pr.includes("dts-es")) meta.acodec = "DTS-ES";
      else meta.acodec = "DTS";
    }
    else if (cn === "flac") meta.acodec = "FLAC";
    else if (cn === "alac") meta.acodec = "ALAC";
    else if (cn === "aac") meta.acodec = "AAC";
    else if (cn === "opus") meta.acodec = "Opus";
    else if (cn === "vorbis") meta.acodec = "Vorbis";
    else if (cn === "mp3") meta.acodec = "MP3";
    else if (cn.startsWith("wma")) meta.acodec = "WMA";
    const ch = Number(bestA.channels || 0);
    const cl = String(bestA.channel_layout || "").toLowerCase();
    if (ch >= 8 || cl.includes("7.1")) meta.channels = "7.1";
    else if (ch === 7 || cl.includes("6.1")) meta.channels = "6.1";
    else if (ch === 6 || cl.includes("5.1")) meta.channels = "5.1";
    else if (ch === 3 || cl.includes("2.1")) meta.channels = "2.1";
    for (const a of audioStreams) {
      if (a.disposition?.comment) meta.commentary = true;
      if (a.disposition?.visual_impaired) meta.ad = true;
    }
  }
  for (const sb of subStreams) {
    if (sb.disposition?.hearing_impaired) meta.cc = true;
  }
  if (fn.includes("matroska")) meta.container = "MKV";
  else if (fn.includes("mp4") || fn.includes("mov")) meta.container = "MP4";
  else if (fn.includes("mpegts")) meta.container = "TS";
  else if (fn.includes("avi")) meta.container = "AVI";
  else meta.container = containerFromUrlOrType(url, "");
  return meta;
}
function mergeMediaMeta(a, b) {
  if (!a) return b ? { ...b } : null;
  if (!b) return { ...a };
  const hdrRank = { "DV+HDR10+": 7, "DV P7": 6, "DV P8": 5, "DV+HDR": 4, "DV": 3, "HDR10+": 3, "HDR10": 2, "HLG": 1 };
  const acRank = { "Atmos": 9, "TrueHD": 8, "DTS-HD MA": 7, "DTS-HD HRA": 6, "DDP": 5, "DTS-ES": 5, "DTS": 4, "AC-4": 4, "DD": 3, "FLAC": 3, "ALAC": 3, "Opus": 2, "AAC": 1, "Vorbis": 1, "MP3": 1, "WMA": 1 };
  const chRank = { "7.1": 4, "6.1": 3, "5.1": 2, "2.1": 1 };
  return {
    hdr: (hdrRank[b.hdr] || 0) >= (hdrRank[a.hdr] || 0) ? (b.hdr || a.hdr) : a.hdr,
    bitDepth: b.bitDepth || a.bitDepth,
    vcodec: b.vcodec || a.vcodec,
    fps: b.fps || a.fps,
    interlaced: !!(a.interlaced || b.interlaced),
    is3d: !!(a.is3d || b.is3d),
    acodec: (acRank[b.acodec] || 0) >= (acRank[a.acodec] || 0) ? (b.acodec || a.acodec) : a.acodec,
    channels: (chRank[b.channels] || 0) >= (chRank[a.channels] || 0) ? (b.channels || a.channels) : a.channels,
    container: b.container || a.container,
    isHls: !!(a.isHls || b.isHls),
    audioCount: Math.max(a.audioCount || 0, b.audioCount || 0),
    subCount: Math.max(a.subCount || 0, b.subCount || 0),
    cc: !!(a.cc || b.cc),
    commentary: !!(a.commentary || b.commentary),
    ad: !!(a.ad || b.ad),
  };
}
function formatMediaTagsParts(meta, audioLangs, subLangs) {
  const container = [];
  const hdr = [];
  const tech = [];
  const flags = [];
  const m = meta || {};
  if (m.source) container.push(m.source);
  if (m.container) container.push(m.container);
  if (m.hdr) hdr.push(m.hdr);
  if (m.bitDepth) hdr.push(m.bitDepth);
  if (m.vcodec) tech.push(m.vcodec);
  if (m.is3d) tech.push("3D");
  if (m.fps) tech.push(m.fps);
  if (m.interlaced) tech.push("1080i");
  if (m.acodec) tech.push(m.acodec);
  if (m.channels) tech.push(m.channels);
  const aCnt = Math.max(m.audioCount || 0, Array.isArray(audioLangs) ? audioLangs.length : 0);
  const sCnt = Math.max(m.subCount || 0, Array.isArray(subLangs) ? subLangs.length : 0);
  if (aCnt >= 3) flags.push("Multi Audio");
  else if (aCnt === 2) flags.push("Dual Audio");
  if (sCnt >= 2) flags.push("Multi Sub");
  if (m.cc) flags.push("CC");
  if (m.commentary) flags.push("Commentary");
  if (m.ad) flags.push("AD");
  return { container, hdr, tech, flags };
}
const UNVERIFIED_TECH_TAG_RE = /\b(?:4320p|2160p|1440p|1080p|1080i|720p|576p|480p|360p|240p|8k|4k|2k|uhd|qhd|fhd|full\s*hd|ultra\s*hd|hd|sd|remux|uhd\s*blu-?ray|blu-?ray|bdrip|brrip|web-?dl|webrip|hdtv|dvdrip|tvrip|satrip|hdrip|screener|telecine|telesync|camrip|cam|imax(?:\s+enhanced)?|open\s+matte|criterion|director'?s\s+cut|extended(?:\s+cut)?|theatrical(?:\s+cut)?|final\s+cut|special\s+edition|unrated|remastered|proper|repack|seadex|dolby\s*vision|dv(?:\s*p[78])?|hdr10\+|hdr10|hdr|hlg|sdr|12-?bit|10-?bit|8-?bit|vvc|h\.?266|av1|hevc|h\.?265|x265|avc|h\.?264|x264|prores|vp9|vp8|vc-?1|xvid|divx|dolby\s*atmos|atmos|truehd|ddp?\+?\s*(?:7\.1|5\.1|2\.0)?|e-?ac-?3|ac-?3|ac-?4|dts-?hd(?:\s*(?:ma|hra))?|dts-?es|dts|flac|alac|aac|opus|vorbis|mp3|wma|7\.1\.4|7\.1\.2|5\.1\.4|5\.1\.2|7\.1|6\.1|5\.1|2\.1|2\.0|1\.0|mkv|mp4|m2ts|avi|60\s*fps|50\s*fps|hfr|3d|dual\s*audio|multi\s*audio|multi\s*sub|subpack|real-?debrid|alldebrid|premiumize|torbox|debrid-?link)\b/gi;
function stripUnverifiedTechTags(txt) {
  return String(txt || "")
    .replace(UNVERIFIED_TECH_TAG_RE, "")
    .replace(/\[\s*\]|\(\s*\)/g, "")
    .replace(/\s*[\u00b7\u2022]\s*(?=[\u00b7\u2022]|$)/g, "")
    .replace(/^\s*[\u00b7\u2022|\-]+\s*|\s*[\u00b7\u2022|\-]+\s*$/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}
function cleanNonMixedDisplayText(value) {
  return String(value || "").split(/\r?\n/).map(line => line
    .split(/[\u00b7\u2022]/)
    .map(part => part
      .replace(/\bDubbed\b/gi, " ")
      .replace(/\(\s*\)|\[\s*\]/g, " ")
      .replace(/[ \t]{2,}/g, " ")
      .trim())
    .filter(Boolean)
    .join(" · "))
    .filter(Boolean)
    .join("\n");
}
function finalStreamDisplayText(value, stream) {
  if (stream && (stream._isMergedMux || stream._isMixed === true)) return String(value || "");
  return cleanNonMixedDisplayText(value);
}
function buildVerifiedStreamDisplay(s, fallbackLabel) {
  if (s && s._isMergedMux) {
    const res = s._realRes || detectResolution(s.name) || detectResolution(s.title) || "";
    const prov = String(s._mergedTitle || s.name || fallbackLabel || "Mix Stream").trim();
    const langList = Array.isArray(s._mergedLangNames) && s._mergedLangNames.length ? s._mergedLangNames : [];
    const langPart = [...langList, "Dubbed"].filter(Boolean).join(" · ");
    const metaCopy = Object.assign({}, s._mediaMeta || {});
    const combinedAudioCnt = Math.max(metaCopy.audioCount || 0, langList.length, Number(s._mergedAudioCount) || 0);
    metaCopy.audioCount = combinedAudioCnt;
    const { container, hdr, tech, flags } = formatMediaTagsParts(metaCopy, langList, s._subLangs);
    const met = formatMetricsSuffix(s);
    const qualityParts = [res, langPart, ...container, ...hdr, ...tech, ...flags, met].filter(Boolean);
    const topQualityLine = [res, met].filter(Boolean).join(" · ");
    const tagQualityLine = [langPart, ...container, ...hdr, ...tech, ...flags].filter(Boolean).join(" · ");
    const qualityText = [topQualityLine, tagQualityLine].filter(Boolean).join("\n");
    const fullParts = [...qualityParts, prov].filter(Boolean);
    return {
      res,
      met,
      name: prov,
      title: fullParts.join(" · "),
      line: fullParts.join(" · "),
      quality: qualityText,
    };
  }
  const rawName = String(s?.name || "")
    .replace(/[\u200B\u200C]/g, "")
    .replace(/\[[^\]]*(?:[\u00b7\u2022,|]|(?:eng|tur|ger|deu|spa|fre|fra|ita|pol|por|rus|ara|hin|jpn|kor|multi|dual))[^\]]*\]/gi, "")
    .trim();
  const segs = rawName.split(/\s*[\u00b7\u2022]\s*/).map(x => x.trim()).filter(Boolean);
  const res = s?._realRes || detectResolution(s?.name) || detectResolution(s?.title) || "";
  const resRe = /^(?:4320p|2160p|1440p|1080p|720p|576p|480p|360p|240p|8k|4k|2k|uhd|qhd|fhd|hd|sd)$/i;
  const metRe = /^(\d+(?:\.\d+)?\s*mbps|\d+\s*ms)$/i;
  const bodySegs = segs.filter(x => !resRe.test(x) && !metRe.test(x));
  let langDub = "";
  let prov = "";
  const isLangSegRe = /^(?:[a-z]{2,3}\s+)?(?:turkish|english|german|spanish|french|italian|polish|portuguese|russian|arabic|hindi|japanese|korean|chinese|dutch|swedish|norwegian|danish|finnish|romanian|hungarian|czech|persian|greek|ukrainian|indonesian|vietnamese|thai|malay|filipino|urdu|bengali|tamil|telugu|multi|dual|original)(?:\s+(?:dub|sub|dublaj|altyaz[ıi]))?$/i;
  if (bodySegs.length >= 2 && isLangSegRe.test(bodySegs[0])) {
    // Remove always-on "Dub" word on normal streams so DUBBED badge appears ONLY on merged/hybrid streams
    langDub = bodySegs[0].replace(/\s+Dub$/i, "").trim();
    prov = cleanProviderNameText(bodySegs.slice(1).join(" · "));
  } else if (bodySegs.length >= 1) {
    prov = cleanProviderNameText(bodySegs.join(" · "));
  }
  if (!prov) prov = cleanProviderNameText(streamProviderName(s)) || stripUnverifiedTechTags(streamProviderName(s)) || fallbackLabel || "Stream";
  if (!langDub && Array.isArray(s?._torLangNames) && s._torLangNames.length) {
    langDub = s._torLangNames.slice(0, 3).join(" · ");
  }
  const { container, hdr, tech, flags } = formatMediaTagsParts(s?._mediaMeta, s?._audioLangs, s?._subLangs);
  const met = formatMetricsSuffix(s);
  const cleanHead = prov || fallbackLabel || "Stream";
  const qualityParts = [res, langDub, ...container, ...hdr, ...tech, ...flags, met].filter(Boolean);
  const topQualityLine = [res, met].filter(Boolean).join(" · ");
  const tagQualityLine = [langDub, ...container, ...hdr, ...tech, ...flags].filter(Boolean).join(" · ");
  const qualityText = [topQualityLine, tagQualityLine].filter(Boolean).join("\n");
  const fullParts = [...qualityParts, prov].filter(Boolean);
  return {
    res,
    met,
    name: finalStreamDisplayText(cleanHead, s),
    title: finalStreamDisplayText(fullParts.join(" · "), s),
    line: finalStreamDisplayText(fullParts.join(" · "), s),
    quality: finalStreamDisplayText(qualityText, s),
  };
}
function probeStreamVideoInfo(s, extSignal = null) {
  const u = String(s?.url || "");
  const emptyInfo = { res: null, kbps: null, audioLangs: [], subLangs: [], mediaMeta: null };
  if (!u || extSignal?.aborted) return Promise.resolve(emptyInfo);
  const selfSpec = parseSelfProxyUrl(u);
  if (!selfSpec && !isAllowedProxyUrl(u)) return Promise.resolve(emptyInfo);
  const hit = videoInfoCache.get(u);
  if (hit && Date.now() - hit.t < (hit.v?.res ? 600000 : 60000)) return Promise.resolve(hit.v);
  return singleflight(videoInfoInflight, u, () => withFfprobeSlot(async () => {
    if (extSignal?.aborted) return emptyInfo;
    const hit2 = videoInfoCache.get(u);
    if (hit2 && Date.now() - hit2.t < (hit2.v?.res ? 600000 : 60000)) return Promise.resolve(hit2.v);
    const targetToCheck = selfSpec ? selfSpec.u : u;
    if (!(await resolveAllowedProxyUrl(targetToCheck))) return emptyInfo;
    if (extSignal?.aborted) return emptyInfo;
    const rawHeaders = s?.behaviorHints?.proxyHeaders?.request || {};
    const hasUa = Object.keys(rawHeaders).some(k => k.toLowerCase() === "user-agent");
    const headers = hasUa ? { ...rawHeaders } : { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36", ...rawHeaders };
    const isHls = !!s?._needsProxy || isLikelyHlsUrl(targetToCheck);
    const localOrigin = getLocalSelfOrigin();
    const target = selfSpec ? u : proxyUrl(localOrigin, u, headers, isHls ? "s.m3u8" : "s.mp4");
    const args = ["-v", "error", "-protocol_whitelist", "http,https,tcp,tls,crypto", "-rw_timeout", "3400000", ...(isHls ? MUXER.getHlsDemuxerArgs() : []), "-analyzeduration", "2500000", "-probesize", "2500000"];
    args.push("-show_entries", "stream=codec_type,codec_name,codec_tag_string,profile,width,height,bit_rate,pix_fmt,color_transfer,field_order,avg_frame_rate,r_frame_rate,channels,channel_layout:stream_disposition=default,comment,visual_impaired,hearing_impaired,attached_pic:stream_tags=language,title:stream_side_data=side_data_type,dv_profile,el_present_flag,dv_bl_signal_compatibility_id:format=bit_rate,format_name,duration", "-of", "json", "-i", target);
    return new Promise(resolve => {
      const execSig = combineSignals(4200, extSignal);
      require("child_process").execFile(FFPROBE, args, { timeout: 4200, windowsHide: true, signal: execSig.signal }, (err, out) => {
        execSig.cleanup();
        if (extSignal?.aborted) return resolve(emptyInfo);
        let res = null, kbps = null, mediaMeta = null, durationSec = null;
        const audioSet = new Set();
        const subSet = new Set();
        try {
          const data = JSON.parse(String(out || "{}"));
          const streamsArr = Array.isArray(data.streams) ? data.streams : [];
          const vst = pickBestFfprobeVideoStream(streamsArr);
          if (vst) res = dimsToRes(vst.width, vst.height);
          for (const ast of streamsArr) {
            if (ast.codec_type === "audio") {
              const lc = normalizeAudioLangCode(ast.tags?.language) || normalizeAudioLangCode(ast.tags?.title);
              if (lc) audioSet.add(lc);
            } else if (ast.codec_type === "subtitle") {
              const lc = normalizeAudioLangCode(ast.tags?.language) || normalizeAudioLangCode(ast.tags?.title);
              if (lc) subSet.add(lc);
            }
          }
          const br = parseInt(data?.format?.bit_rate || vst?.bit_rate || "0", 10);
          if (Number.isFinite(br) && br >= 100000 && br <= 150000000) kbps = Math.round(br / 1000);
          const fDur = parseFloat(data?.format?.duration || "0");
          if (Number.isFinite(fDur) && fDur > 30 && fDur < 43200) durationSec = Math.round(fDur);
          mediaMeta = extractFfprobeMediaMeta(data, u);
        } catch {}
        const v = { res, kbps, audioLangs: [...audioSet], subLangs: [...subSet], mediaMeta, durationSec };
        videoInfoCache.set(u, { t: Date.now(), v });
        capMap(videoInfoCache, 400);
        resolve(v);
      });
    });
  }, extSignal)).catch(() => emptyInfo);
}
function applyVerifiedResolution(s, realRes) {
  if (!realRes || !s) return;
  s._realRes = realRes;
  const stripRes = (txt) => String(txt || "").replace(/\b(?:4320p|8k|2160p|1440p|1080p|720p|576p|480p|360p|240p|4k|2k|qhd|uhd|fhd|hd)\b/gi, "").replace(/\s*[\u00b7\u2022]\s*(?=[\u00b7\u2022]|$)/g, "").replace(/^\s*[\u00b7\u2022|\-]+\s*/g, "").replace(/\s{2,}/g, " ").trim();
  const cleanN = stripRes(s.name);
  s.name = realRes + (cleanN ? (" · " + cleanN) : "");
  if (s.description) { const cleanD = stripRes(s.description); s.description = realRes + (cleanD ? (" · " + cleanD) : ""); }
}
function parseHintBitrate(text, isTv) {
  const t = String(text || "");
  const mb = /(\d+(?:\.\d+)?)\s*mbps/i.exec(t);
  if (mb) return Math.round(parseFloat(mb[1]) * 1000);
  const kb = /(\d+(?:\.\d+)?)\s*kbps/i.exec(t);
  if (kb) return Math.round(parseFloat(kb[1]));
  const sz = /(\d+(?:\.\d+)?)\s*(gb|mb)\b/i.exec(t);
  if (sz) {
    const bytes = parseFloat(sz[1]) * (sz[2].toLowerCase() === "gb" ? 1073741824 : 1048576);
    const durSec = isTv ? 2700 : 6600;
    const k = Math.round((bytes * 8 / 1000) / durSec);
    if (k >= 150 && k <= 120000) return k;
  }
  return null;
}
function extractHtmlRedirectMediaUrl(finalUrl) {
  try {
    const u = new URL(String(finalUrl || ""));
    if (!/^https?:$/i.test(u.protocol)) return null;
    const pathLow = u.pathname.toLowerCase();
    const cand = u.searchParams.get("link") || ((/\/(?:dl|download|redirect|go)\b/.test(pathLow)) ? (u.searchParams.get("url") || u.searchParams.get("file")) : null);
    if (!cand) return null;
    const target = new URL(String(cand).trim());
    if (!/^https?:$/i.test(target.protocol)) return null;
    if (target.hostname.toLowerCase() === u.hostname.toLowerCase()) return null;
    if (/\.(?:html?|php|aspx?|jsp)$/i.test(target.pathname)) return null;
    if (isInternalHubUrl(target) || !isAllowedProxyUrl(target.href)) return null;
    return target.href;
  } catch {
    return null;
  }
}
function hasRefererOrOriginHeader(headers) {
  if (!headers || typeof headers !== "object") return false;
  for (const k of Object.keys(headers)) {
    const low = k.toLowerCase();
    if ((low === "referer" || low === "origin") && String(headers[k] || "").trim()) return true;
  }
  return false;
}
function stripRefererOriginHeaders(headers) {
  const out = {};
  if (!headers || typeof headers !== "object") return out;
  for (const [k, v] of Object.entries(headers)) {
    const low = k.toLowerCase();
    if (low === "referer" || low === "origin") continue;
    out[k] = v;
  }
  return out;
}
function stripStreamRefererHeaders(s) {
  const req = s?.behaviorHints?.proxyHeaders?.request;
  if (!req || typeof req !== "object") return;
  for (const k of Object.keys(req)) {
    const low = k.toLowerCase();
    if (low === "referer" || low === "origin") delete req[k];
  }
}
function isTransientProxySocketError(err) {
  if (!err) return false;
  if (err.name === "AbortError" || err.name === "TimeoutError") return false;
  if (err.status === 403 || err.code === "SSRF_BLOCKED") return false;
  const cause = err.cause && typeof err.cause === "object" ? err.cause : null;
  const code = String(err.code || cause?.code || "").toUpperCase();
  const msg = String(err.message || "") + " " + String(cause?.message || "");
  if (/\b(?:ssrf|blocked|private|loopback|disallowed|invalid url|unsupported protocol|aborted)\b/i.test(msg)) return false;
  if (code === "ECONNRESET" || code === "ETIMEDOUT" || code === "EPIPE" || code === "UND_ERR_SOCKET" || code === "ERR_TLS_HANDSHAKE_TIMEOUT" || code === "ECONNABORTED") {
    return true;
  }
  return /Client network socket disconnected before secure TLS connection was established|socket hang up|ECONNRESET|ETIMEDOUT|EPIPE|UND_ERR_SOCKET|TLS connection was established|other side closed/i.test(msg);
}
async function probeOneStreamMetric(s, isTv, extSignal = null, opts = null) {
  const u = String(s?.url || "");
  if (!u || extSignal?.aborted) return { kbps: null, latencyMs: null };
  const bypassCache = Boolean(opts?.bypassCache || opts?.fetchFn);
  const applyCachedSideEffects = (v) => {
    if (v?.resolvedUrl && s) s.url = v.resolvedUrl;
    if (v?.stripReferer && s) stripStreamRefererHeaders(s);
    return v;
  };
  if (!bypassCache) {
    const hit = streamMetricsCache.get(u);
    if (hit && Date.now() - hit.t < (hit.v?.latencyMs ? 600000 : 25000)) return applyCachedSideEffects(hit.v);
  }
  const runProbe = async () => {
    if (extSignal?.aborted) return { kbps: null, latencyMs: null };
    if (!bypassCache) {
      const hit2 = streamMetricsCache.get(u);
      if (hit2 && Date.now() - hit2.t < (hit2.v?.latencyMs ? 600000 : 25000)) return applyCachedSideEffects(hit2.v);
    }
    const doFetch = (opts && typeof opts.fetchFn === "function") ? opts.fetchFn : safeFetch;
    const headers = ensureBrowserHeaders(s?.behaviorHints?.proxyHeaders?.request || {});
    let activeHeaders = headers;
    let stripReferer = false;
    let kbps = parseHintBitrate((s.name || "") + " " + (s.title || ""), isTv);
    let latencyMs = null;
    let res = null;
    let audioLangs = [];
    let subLangs = [];
    let needsProxy = false;
    let mediaMeta = null;
    let isDead = false;
    let muxIncompatible = false;
    let durationSec = null;
    let resolvedUrl = null;
    let hlsHints = null;
    const isHls = isLikelyHlsUrl(u);
    const t0 = Date.now();
    const fetchWithBudget = async (targetUrl, init, ms) => {
      const sig = combineSignals(ms, extSignal);
      try {
        return await doFetch(targetUrl, { ...init, signal: sig.signal });
      } finally {
        sig.cleanup();
      }
    };
    const parseHlsPlaylist = async (rawTxt, baseUrl) => {
      const txt = String(rawTxt || "").replace(/^\uFEFF/, "");
      if (!/^#EXTM3U/i.test(txt.trim()) || isPlaceholderErrorHls(txt, baseUrl)) {
        isDead = true;
        latencyMs = null;
        kbps = null;
        return;
      }
      res = masterPlaylistRes(txt);
      audioLangs = masterPlaylistAudioLangs(txt);
      subLangs = masterPlaylistSubLangs(txt);
      mediaMeta = parseHlsMediaMeta(txt, baseUrl);
      if (/#EXT-X-MAP:/i.test(txt) && /#EXT-X-BYTERANGE:/i.test(txt)) muxIncompatible = true;
      needsProxy = true;
      let mediaTxtForSeg = txt;
      let mediaBaseForSeg = baseUrl;
      let pickedVariantUrl = null;
      const directDur = sumHlsExtinfDuration(txt);
      if (directDur) durationSec = directDur;
      else if (/#EXT-X-STREAM-INF:/i.test(txt)) {
        const plLines = txt.split(/\r?\n/).map(x => x.trim());
        const plVars = [];
        for (let i = 0; i < plLines.length; i++) {
          if (/^#EXT-X-STREAM-INF:/i.test(plLines[i])) {
            const rm = /RESOLUTION=(\d+)x(\d+)/i.exec(plLines[i]);
            const abm = /AVERAGE-BANDWIDTH=(\d+)/i.exec(plLines[i]);
            const bm = /(?:^|,)BANDWIDTH=(\d+)/i.exec(plLines[i]);
            const nxt = plLines.slice(i + 1).find(x => x && !x.startsWith("#"));
            if (nxt) plVars.push({ h: rm ? parseInt(rm[2], 10) : 0, bw: (abm ? parseInt(abm[1], 10) : (bm ? parseInt(bm[1], 10) : 0)), uri: nxt });
          }
        }
        plVars.sort((a, b) => (b.h - a.h) || (b.bw - a.bw));
        if (plVars.length) {
          try {
            const vUrl = new URL(plVars[0].uri, baseUrl).href;
            if (isPlaceholderErrorHls("", vUrl)) {
              isDead = true;
              latencyMs = null;
              kbps = null;
              return;
            }
            pickedVariantUrl = vUrl;
            const { res: rVar } = await fetchWithBudget(vUrl, { headers }, 1800);
            if (rVar.ok) {
              const vTxt = (await readResponseBuf(rVar, 1024 * 1024)).toString("utf8").replace(/^\uFEFF/, "");
              if (isPlaceholderErrorHls(vTxt, vUrl)) {
                isDead = true;
                latencyMs = null;
                kbps = null;
                return;
              }
              mediaTxtForSeg = vTxt;
              mediaBaseForSeg = vUrl;
              const vDur = sumHlsExtinfDuration(vTxt);
              if (vDur) durationSec = vDur;
              if (/#EXT-X-MAP:/i.test(vTxt) && /#EXT-X-BYTERANGE:/i.test(vTxt)) muxIncompatible = true;
            } else {
              try { await rVar.body?.cancel(); } catch {}
            }
          } catch {}
        }
      }
      const segsForHint = segmentsOf(mediaTxtForSeg, 40);
      const pickHintSeg = segsForHint.length ? segsForHint[Math.min(12, Math.floor(segsForHint.length / 3))] : null;
      let hintSegUrl = null;
      if (pickHintSeg && pickHintSeg.url) {
        try { hintSegUrl = new URL(pickHintSeg.url, mediaBaseForSeg).href; } catch {}
      }
      hlsHints = {
        variantUrl: pickedVariantUrl || (mediaBaseForSeg !== baseUrl ? mediaBaseForSeg : null),
        segUrl: hintSegUrl,
        segDur: (pickHintSeg && pickHintSeg.dur > 0.2) ? pickHintSeg.dur : 0,
        isEncrypted: /#EXT-X-KEY:\s*METHOD=(?!NONE)/i.test(mediaTxtForSeg),
        muxIncompatible: Boolean(muxIncompatible),
        durationSec: durationSec || null,
      };
      const bw = declaredBitrate(txt);
      if (bw) kbps = Math.round(bw / 1000);
      const suspectCap = res === "2160p" ? 22000 : res === "1440p" ? 14000 : res === "1080p" ? 10000 : res === "720p" ? 5000 : 3000;
      const suspectLow = res === "2160p" ? 2500 : res === "1440p" ? 1600 : res === "1080p" ? 1000 : 0;
      if (!kbps || kbps > suspectCap || (suspectLow > 0 && kbps < suspectLow)) {
        if (pickHintSeg && hintSegUrl) {
          try {
            const n = await headSize(hintSegUrl, activeHeaders, 1600, extSignal);
            if (n && pickHintSeg.dur > 0) {
              const measured = Math.round((n * 8 / 1000) / pickHintSeg.dur);
              if (measured >= 200 && measured <= 95000 && (!kbps || kbps > measured * 1.45 || (suspectLow > 0 && kbps < suspectLow && measured > kbps * 1.45))) {
                kbps = measured;
              }
            }
          } catch {}
        }
        if (kbps && kbps > 45000) kbps = Math.min(kbps, res === "2160p" ? 25000 : 12000);
      }
    };
    try {
      if (isHls) {
        let { res: r, finalUrl: probedFinalUrl } = await fetchWithBudget(u, { headers: activeHeaders }, 3200);
        if (!r.ok && (r.status === 400 || r.status === 403) && hasRefererOrOriginHeader(activeHeaders)) {
          try { await r.body?.cancel(); } catch {}
          const stripped = stripRefererOriginHeaders(activeHeaders);
          const t1 = Date.now();
          ({ res: r, finalUrl: probedFinalUrl } = await fetchWithBudget(u, { headers: stripped }, 3200));
          if (r.ok) {
            activeHeaders = stripped;
            stripReferer = true;
            latencyMs = Math.max(1, Date.now() - t1);
          }
        }
        if (r.ok) {
          if (latencyMs === null) latencyMs = Math.max(1, Date.now() - t0);
          const baseUrl = probedFinalUrl || u;
          const txt = (await readResponseBuf(r, 2 * 1024 * 1024)).toString("utf8");
          await parseHlsPlaylist(txt, baseUrl);
        } else {
          if (r.status === 400 || r.status === 403 || r.status === 404 || r.status === 410 || r.status === 451) isDead = true;
          else if (r.status === 429 && String(r.headers.get("content-type") || "").toLowerCase().includes("text/html")) isDead = true;
          try { await r.body?.cancel(); } catch {}
        }
      } else {
        let { res: r, finalUrl: probedFinalUrl } = await fetchWithBudget(u, { headers: { ...activeHeaders, Range: "bytes=0-511" } }, 3200);
        let ok = r.ok || r.status === 206;
        if (!ok && (r.status === 400 || r.status === 403 || r.status === 405 || r.status === 416 || r.status === 501)) {
          try { await r.body?.cancel(); } catch {}
          const t1 = Date.now();
          ({ res: r, finalUrl: probedFinalUrl } = await fetchWithBudget(u, { headers: activeHeaders }, 3200));
          ok = r.ok || r.status === 206;
          if (ok) latencyMs = Math.max(1, Date.now() - t1);
        }
        if (!ok && (r.status === 400 || r.status === 403) && hasRefererOrOriginHeader(activeHeaders)) {
          try { await r.body?.cancel(); } catch {}
          const stripped = stripRefererOriginHeaders(activeHeaders);
          const t2 = Date.now();
          ({ res: r, finalUrl: probedFinalUrl } = await fetchWithBudget(u, { headers: { ...stripped, Range: "bytes=0-511" } }, 3200));
          ok = r.ok || r.status === 206;
          if (!ok && (r.status === 400 || r.status === 403 || r.status === 405 || r.status === 416 || r.status === 501)) {
            try { await r.body?.cancel(); } catch {}
            ({ res: r, finalUrl: probedFinalUrl } = await fetchWithBudget(u, { headers: stripped }, 3200));
            ok = r.ok || r.status === 206;
          }
          if (ok) {
            activeHeaders = stripped;
            stripReferer = true;
            latencyMs = Math.max(1, Date.now() - t2);
          }
        }
        if (!ok && (r.status === 400 || r.status === 403 || r.status === 404 || r.status === 410 || r.status === 451)) isDead = true;
        else if (!ok && r.status === 429 && String(r.headers.get("content-type") || "").toLowerCase().includes("text/html")) isDead = true;
        if (ok && latencyMs === null) latencyMs = Math.max(1, Date.now() - t0);
        const ct = ok ? String(r.headers.get("content-type") || "").toLowerCase() : "";
        let headBuf = null;
        let fullHlsTxt = null;
        if (ok && r.body) {
          try {
            const rd = r.body.getReader();
            try {
              const initChunks = [];
              let initLen = 0;
              let eof = false;
              while (initLen < 7) {
                const ch = await rd.read();
                if (!ch || ch.done) { eof = true; break; }
                if (ch.value && ch.value.length) {
                  initChunks.push(Buffer.from(ch.value));
                  initLen += ch.value.length;
                }
              }
              if (initLen > 0) {
                const combinedInit = Buffer.concat(initChunks, initLen);
                headBuf = combinedInit.subarray(0, Math.min(512, combinedInit.length));
                const peekStr = headBuf.toString("utf8").replace(/^\uFEFF/, "").trimStart();
                if (r.status !== 206 && (peekStr.startsWith("#EXTM3U") || /mpegurl/i.test(ct))) {
                  const maxHlsBytes = 2 * 1024 * 1024;
                  const chunks = [combinedInit.subarray(0, Math.min(combinedInit.byteLength, maxHlsBytes))];
                  let total = chunks[0].byteLength;
                  while (!eof && total < maxHlsBytes) {
                    const nxt = await rd.read();
                    if (!nxt || nxt.done) break;
                    if (nxt.value && nxt.value.length) {
                      const take = Math.min(nxt.value.byteLength, maxHlsBytes - total);
                      chunks.push(Buffer.from(nxt.value.subarray(0, take)));
                      total += take;
                    }
                  }
                  fullHlsTxt = Buffer.concat(chunks, total).toString("utf8");
                }
              }
            } finally {
              try { await rd.cancel(); } catch {}
            }
          } catch {}
        }
        try { await r.body?.cancel(); } catch {}
        const headStr = headBuf ? headBuf.toString("utf8").replace(/^\uFEFF/, "").trimStart() : "";
        if (ok && (ct.includes("text/html") || ct.includes("application/xhtml") || looksLikeHtmlBuf(headBuf))) {
          const unwrapUrl = extractHtmlRedirectMediaUrl(probedFinalUrl || r.url || u);
          let unwrappedOk = false;
          if (unwrapUrl) {
            try {
              const tu = Date.now();
              let { res: r2, finalUrl: u2 } = await fetchWithBudget(unwrapUrl, { headers: { ...headers, Range: "bytes=0-511" } }, 3200);
              let ok2 = r2.ok || r2.status === 206;
              if (!ok2 && (r2.status === 400 || r2.status === 403 || r2.status === 405 || r2.status === 416 || r2.status === 501)) {
                try { await r2.body?.cancel(); } catch {}
                ({ res: r2, finalUrl: u2 } = await fetchWithBudget(unwrapUrl, { headers }, 3200));
                ok2 = r2.ok || r2.status === 206;
              }
              const ct2 = ok2 ? String(r2.headers.get("content-type") || "").toLowerCase() : "";
              let hb2 = null;
              if (ok2 && r2.body) {
                try {
                  const rd2 = r2.body.getReader();
                  try {
                    const c2 = await rd2.read();
                    if (c2 && c2.value && c2.value.length) hb2 = Buffer.from(c2.value.subarray(0, Math.min(512, c2.value.length)));
                  } finally { try { await rd2.cancel(); } catch {} }
                } catch {}
              }
              try { await r2.body?.cancel(); } catch {}
              if (ok2 && !ct2.includes("text/html") && !ct2.includes("application/xhtml") && !looksLikeHtmlBuf(hb2)) {
                unwrappedOk = true;
                resolvedUrl = u2 || unwrapUrl;
                latencyMs = Math.max(1, Date.now() - tu);
                const ctCont2 = containerFromUrlOrType(resolvedUrl, ct2);
                if (ctCont2) mediaMeta = { container: ctCont2 };
                let n2 = sizeFromHeaders(r2);
                if (!n2) { try { n2 = await headSize(resolvedUrl, activeHeaders, 1500, extSignal); } catch {} }
                if (!kbps && n2 && n2 > 5000000) {
                  const k2 = Math.round((n2 * 8 / 1000) / (isTv ? 2700 : 6600));
                  if (k2 >= 150 && k2 <= 120000) kbps = k2;
                }
              }
            } catch {}
          }
          if (!unwrappedOk) {
            isDead = true;
            ok = false;
            latencyMs = null;
            kbps = null;
          }
        } else if (ok && (headStr.startsWith("#EXTM3U") || /mpegurl/i.test(ct))) {
          needsProxy = true;
          const baseUrl = probedFinalUrl || r.url || u;
          if (!fullHlsTxt) {
            const cr = String(r.headers.get("content-range") || "");
            const crm = /bytes\s+0-(\d+)\/(\d+)/i.exec(cr);
            if (crm && parseInt(crm[1], 10) + 1 >= parseInt(crm[2], 10) && headStr.startsWith("#EXTM3U")) {
              fullHlsTxt = headStr;
            } else {
              try {
                const { res: rFull, finalUrl: uFull } = await fetchWithBudget(baseUrl, { headers: activeHeaders }, 2600);
                if (rFull.ok) {
                  const txtFull = (await readResponseBuf(rFull, 2 * 1024 * 1024)).toString("utf8");
                  await parseHlsPlaylist(txtFull, uFull || baseUrl);
                } else {
                  try { await rFull.body?.cancel(); } catch {}
                }
              } catch {}
            }
          }
          if (fullHlsTxt) await parseHlsPlaylist(fullHlsTxt, baseUrl);
        } else if (ok) {
          let n = sizeFromHeaders(r);
          const ctCont = containerFromUrlOrType(r.url || u, r.headers.get("content-type"));
          if (ctCont) mediaMeta = { container: ctCont };
          if (!n) {
            try { n = await headSize(r.url || u, activeHeaders, 1500, extSignal); } catch {}
          }
          if (!kbps && n && n > 5000000) {
            const k = Math.round((n * 8 / 1000) / (isTv ? 2700 : 6600));
            if (k >= 150 && k <= 120000) kbps = k;
          }
        }
      }
    } catch {}
    if (extSignal?.aborted && latencyMs === null && !isDead) {
      return { kbps: null, latencyMs: null, res: null, audioLangs: [], subLangs: [], needsProxy: false, mediaMeta: null, isDead: false, muxIncompatible: false, durationSec: null, resolvedUrl: null, stripReferer: false, hlsHints: null };
    }
    if (!Number.isFinite(kbps) || kbps <= 0) kbps = null;
    if (latencyMs === null) kbps = null;
    const v = { kbps, latencyMs, res, audioLangs, subLangs, needsProxy, mediaMeta, isDead, muxIncompatible, durationSec, resolvedUrl, stripReferer, hlsHints };
    if (!bypassCache) {
      streamMetricsCache.set(u, { t: Date.now(), v });
      capMap(streamMetricsCache, 600);
    }
    return applyCachedSideEffects(v);
  };
  if (bypassCache) return runProbe();
  return singleflight(streamMetricsInflight, u, runProbe);
}
const directRangeHealthCache = new Map();
async function probeDirectRangeHealth(url, rawHeaders, declaredKbps = 0, extSignal = null) {
  const u = String(url || "");
  if (!/^https?:\/\//i.test(u) || /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\//i.test(u) || isLikelyHlsUrl(u)) {
    return { throttled: false };
  }
  if (extSignal?.aborted) return { throttled: false, aborted: true };
  const now = Date.now();
  const hit = directRangeHealthCache.get(u);
  if (hit && now - hit.t < 60000) return hit.v;
  const headers = ensureBrowserHeaders(rawHeaders);
  const minRequiredKbps = Math.min(Math.max(1800, Math.round((Number(declaredKbps) || 4000) * 0.4)), 10000);
  const checkRange = async (rangeVal, targetBytes, hdrBudgetMs, bodyBudgetMs) => {
    const ctrl = new AbortController();
    const onExtAbort = () => { try { ctrl.abort(extSignal.reason); } catch {} };
    if (extSignal) {
      if (extSignal.aborted) return { throttled: false, aborted: true };
      extSignal.addEventListener("abort", onExtAbort, { once: true });
    }
    let tBody = 0;
    let bytes = 0;
    let gotHeaders = false;
    let timer = setTimeout(() => ctrl.abort(), hdrBudgetMs);
    try {
      const { res: r } = await safeFetch(u, { headers: { ...headers, Range: rangeVal }, signal: ctrl.signal });
      if (r.status === 416) {
        try { await r.body?.cancel(); } catch {}
        return { retryStart: true };
      }
      if (!r.ok && r.status !== 206) {
        try { await r.body?.cancel(); } catch {}
        return { throttled: true, dead: r.status === 404 || r.status === 410 || r.status === 451 };
      }
      const ct = String(r.headers.get("content-type") || "").toLowerCase();
      if (ct.includes("text/html") || ct.includes("application/xhtml")) {
        try { await r.body?.cancel(); } catch {}
        return { throttled: true, dead: true };
      }
      gotHeaders = true;
      tBody = Date.now();
      clearTimeout(timer);
      timer = setTimeout(() => ctrl.abort(), bodyBudgetMs);
      if (r.body && typeof r.body.getReader === "function") {
        const rd = r.body.getReader();
        while (bytes < targetBytes) {
          const { done, value } = await rd.read();
          if (done) break;
          if (value) bytes += value.byteLength;
        }
        try { await rd.cancel(); } catch {}
      } else {
        bytes = (await r.arrayBuffer()).byteLength;
      }
    } catch {
      if (extSignal?.aborted) return { throttled: false, aborted: true };
      if (!gotHeaders) return { throttled: true };
    } finally {
      clearTimeout(timer);
      if (extSignal) { try { extSignal.removeEventListener("abort", onExtAbort); } catch {} }
    }
    const dt = Math.max(1, Date.now() - (tBody || Date.now()));
    const kbpsMeasured = Math.round((bytes * 8) / dt);
    return { throttled: bytes < 65536 || kbpsMeasured < minRequiredKbps, kbpsMeasured };
  };
  let v = await checkRange("bytes=16777216-18874367", 2 * 1024 * 1024, 2800, 1800);
  if (v && v.retryStart) v = await checkRange("bytes=0-1048575", 1024 * 1024, 2200, 1500);
  if (v && v.aborted) return v;
  directRangeHealthCache.set(u, { t: Date.now(), v });
  capMap(directRangeHealthCache, 300);
  try {
    MUXER.seedDirectReadableCache?.(u, Boolean(v && !v.dead && !v.throttled), {
      kbpsMeasured: v?.kbpsMeasured || 0,
      reason: v?.dead ? "dead" : (v?.throttled ? "throttled" : ""),
    });
  } catch {}
  return v;
}
function looksLikeMediaSegment(buf) {
  if (!buf || buf.length < 16) return true;
  const boxes = ["ftyp", "styp", "moof", "moov", "sidx", "mdat", "free", "skip", "emsg", "wide"];
  if (boxes.includes(buf.subarray(4, 8).toString("latin1"))) return true;
  const h4 = buf.subarray(0, 4).toString("latin1");
  if (h4.startsWith("ID3") || h4 === "OggS" || h4 === "fLaC") return true;
  if (buf[0] === 0xFF && (buf[1] & 0xF0) === 0xF0) return true;
  if (buf[0] === 0x1A && buf[1] === 0x45 && buf[2] === 0xDF && buf[3] === 0xA3) return true;
  const lim = Math.min(1024, buf.length - 188 * 5);
  for (let o = 0; o < lim; o++) {
    let c = 0;
    for (let k = 0; k < 6; k++) if (buf[o + k * 188] === 0x47) c++;
    if (c >= 5) return true;
  }
  return false;
}
const hlsPlayableMixCache = new Map();
const hlsPlayableMixInflight = new Map();
const HLS_PLAYABLE_MIX_OK_TTL_MS = 180000;
const HLS_PLAYABLE_MIX_ERR_TTL_MS = 30000;
async function probeHlsPlayableForMix(s, extSignal = null) {
  const u = String(s?.url || "");
  if (!u || !isAllowedProxyUrl(u)) return { ok: false, dead: true };
  if (extSignal?.aborted) return { ok: false, dead: false, aborted: true };
  const now0 = Date.now();
  const cachedHit = hlsPlayableMixCache.get(u);
  if (cachedHit && (now0 - cachedHit.t) < (cachedHit.v?.ok ? HLS_PLAYABLE_MIX_OK_TTL_MS : HLS_PLAYABLE_MIX_ERR_TTL_MS)) {
    return cachedHit.v;
  }
  const headers = ensureBrowserHeaders(s?.behaviorHints?.proxyHeaders?.request || {});
  const runProbe = async () => {
    const reHit = hlsPlayableMixCache.get(u);
    if (reHit && (Date.now() - reHit.t) < (reHit.v?.ok ? HLS_PLAYABLE_MIX_OK_TTL_MS : HLS_PLAYABLE_MIX_ERR_TTL_MS)) {
      return reHit.v;
    }
    const fetchWithBudget = async (targetUrl, init, ms) => {
      const sig = combineSignals(ms, extSignal);
      try {
        return await safeFetch(targetUrl, { ...init, signal: sig.signal });
      } finally {
        sig.cleanup();
      }
    };
    const storeAndReturn = (val) => {
      if (!val || val.aborted || extSignal?.aborted) return { ok: false, dead: false, aborted: true };
      hlsPlayableMixCache.set(u, { t: Date.now(), v: val });
      capMap(hlsPlayableMixCache, 300);
      return val;
    };
    try {
      const hints = s?._hlsHints || streamMetricsCache.get(u)?.v?.hlsHints || null;
      if (hints && hints.muxIncompatible) {
        return storeAndReturn({ ok: false, muxIncompatible: true });
      }
      let segUrl = null;
      let segDur = 0;
      let isEncrypted = false;
      if (hints && hints.segUrl) {
        if (isPlaceholderErrorHls("", hints.variantUrl) || isPlaceholderErrorHls("", hints.segUrl)) {
          return storeAndReturn({ ok: false, dead: true });
        }
        segUrl = hints.segUrl;
        segDur = Number(hints.segDur) || 0;
        isEncrypted = Boolean(hints.isEncrypted);
        if (hints.durationSec && !s._durationSec) s._durationSec = hints.durationSec;
      } else {
        const entryUrl = (hints && hints.variantUrl) ? hints.variantUrl : u;
        const { res: r1, finalUrl: u1 } = await fetchWithBudget(entryUrl, { headers }, 3000);
        if (!r1.ok) {
          try { await r1.body?.cancel(); } catch {}
          return storeAndReturn({ ok: false, dead: r1.status === 404 || r1.status === 410 || r1.status === 403 || r1.status === 451 || r1.status >= 500 });
        }
        let baseUrl = u1 || entryUrl;
        let txt = (await readResponseBuf(r1, 2 * 1024 * 1024)).toString("utf8").replace(/^\uFEFF/, "");
        if (!/^#EXTM3U/i.test(txt.trim()) || isPlaceholderErrorHls(txt, baseUrl)) return storeAndReturn({ ok: false, dead: true });
        const mRes = masterPlaylistRes(txt);
        if (mRes) applyVerifiedResolution(s, mRes);
        if (!s._kbps) {
          const bw = declaredBitrate(txt);
          if (bw) s._kbps = Math.round(bw / 1000);
        }
        const hMeta = parseHlsMediaMeta(txt, baseUrl);
        if (hMeta) s._mediaMeta = mergeMediaMeta(s._mediaMeta, hMeta);
        if (!s._audioLangs?.length) {
          const al = masterPlaylistAudioLangs(txt);
          if (al.length) s._audioLangs = al;
        }
        if (!s._subLangs?.length) {
          const sl = masterPlaylistSubLangs(txt);
          if (sl.length) s._subLangs = sl;
        }
        if (/#EXT-X-STREAM-INF:/i.test(txt)) {
          const lines = txt.split(/\r?\n/).map(x => x.trim());
          const vars = [];
          for (let i = 0; i < lines.length; i++) {
            if (/^#EXT-X-STREAM-INF:/i.test(lines[i])) {
              const rm = /RESOLUTION=(\d+)x(\d+)/i.exec(lines[i]);
              const bm = /BANDWIDTH=(\d+)/i.exec(lines[i]);
              const nxt = lines.slice(i + 1).find(x => x && !x.startsWith("#"));
              if (nxt) vars.push({ h: rm ? parseInt(rm[2], 10) : 0, bw: bm ? parseInt(bm[1], 10) : 0, uri: nxt });
            }
          }
          vars.sort((a, b) => (b.h - a.h) || (b.bw - a.bw));
          if (!vars.length) return storeAndReturn({ ok: false, dead: true });
          const varUrl = new URL(vars[0].uri, baseUrl).href;
          if (isPlaceholderErrorHls("", varUrl)) return storeAndReturn({ ok: false, dead: true });
          const { res: r2, finalUrl: u2 } = await fetchWithBudget(varUrl, { headers }, 3000);
          if (!r2.ok) {
            try { await r2.body?.cancel(); } catch {}
            return storeAndReturn({ ok: false, dead: r2.status === 404 || r2.status === 410 || r2.status === 403 || r2.status >= 500 });
          }
          baseUrl = u2 || varUrl;
          txt = (await readResponseBuf(r2, 2 * 1024 * 1024)).toString("utf8").replace(/^\uFEFF/, "");
          if (!/^#EXTM3U/i.test(txt.trim()) || isPlaceholderErrorHls(txt, baseUrl)) return storeAndReturn({ ok: false, dead: true });
        }
        if (/#EXT-X-MAP:/i.test(txt) && /#EXT-X-BYTERANGE:/i.test(txt)) {
          return storeAndReturn({ ok: false, muxIncompatible: true });
        }
        const hlsDur = sumHlsExtinfDuration(txt);
        if (hlsDur && !s._durationSec) s._durationSec = hlsDur;
        const parsedSegs = segmentsOf(txt, 40);
        const pickedSeg = parsedSegs.length ? parsedSegs[Math.min(12, Math.floor(parsedSegs.length / 3))] : null;
        const segLine = pickedSeg ? pickedSeg.url : txt.split(/\r?\n/).map(x => x.trim()).find(x => x && !x.startsWith("#"));
        if (!segLine) return storeAndReturn({ ok: false, dead: true });
        segDur = (pickedSeg && pickedSeg.dur > 0.2) ? pickedSeg.dur : 0;
        segUrl = new URL(segLine, baseUrl).href;
        isEncrypted = /#EXT-X-KEY:\s*METHOD=(?!NONE)/i.test(txt);
      }
      let { res: r3 } = await fetchWithBudget(segUrl, { headers: { ...headers, Range: "bytes=0-65535" } }, 2800);
      if (!r3.ok && r3.status !== 206 && (r3.status === 400 || r3.status === 403 || r3.status === 405 || r3.status === 416 || r3.status === 501)) {
        try { await r3.body?.cancel(); } catch {}
        ({ res: r3 } = await fetchWithBudget(segUrl, { headers }, 2800));
      }
      const ok3 = r3.ok || r3.status === 206;
      const ct3 = String(r3.headers.get("content-type") || "").toLowerCase();
      const hdrTotalBytes = ok3 ? sizeFromHeaders(r3) : null;
      let segHead = null;
      let rd = null;
      let realKbps = null;
      if (ok3 && hdrTotalBytes && hdrTotalBytes > 8192 && segDur > 0) {
        const k = Math.round((hdrTotalBytes * 8 / 1000) / segDur);
        if (k >= 100 && k <= 120000) realKbps = k;
      }
      const needFullSegMeasure = ok3 && !realKbps && r3.status === 200 && segDur > 0;
      if (ok3 && (!isEncrypted || needFullSegMeasure)) {
        try {
          rd = r3.body?.getReader() || null;
          if (rd) {
            const parts = [];
            let got = 0;
            let totalBytes = 0;
            let reachedEof = false;
            const maxProbeBytes = needFullSegMeasure ? (4 * 1024 * 1024) : 4096;
            const readDeadline = Date.now() + 1400;
            while (totalBytes < maxProbeBytes && Date.now() < readDeadline && !extSignal?.aborted) {
              const { done, value } = await rd.read();
              if (done) { reachedEof = true; break; }
              if (value && value.length) {
                totalBytes += value.length;
                if (!isEncrypted && got < 4096) {
                  parts.push(Buffer.from(value));
                  got += value.length;
                }
              }
            }
            if (!isEncrypted && parts.length) segHead = Buffer.concat(parts);
            if (needFullSegMeasure && segDur > 0) {
              if (reachedEof && totalBytes > 8192) {
                const k = Math.round((totalBytes * 8 / 1000) / segDur);
                if (k >= 100 && k <= 120000) realKbps = k;
              } else if (!reachedEof && totalBytes >= 2 * 1024 * 1024) {
                const minK = Math.round((totalBytes * 8 / 1000) / segDur);
                if (minK > (Number(s._kbps) || 0) && minK <= 120000) realKbps = minK;
              }
            }
          }
        } catch {} finally {
          if (rd) { try { await rd.cancel(); } catch {} }
        }
      }
      if (!rd) { try { await r3.body?.cancel(); } catch {} }
      if (extSignal?.aborted) return { ok: false, dead: false, aborted: true };
      if (!ok3 || ct3.includes("text/html")) return storeAndReturn({ ok: false, dead: true });
      if (segHead && segHead.length >= 512 && !looksLikeMediaSegment(segHead)) return storeAndReturn({ ok: false, dead: true });
      return storeAndReturn({ ok: true, realKbps });
    } catch {
      if (extSignal?.aborted) return { ok: false, dead: false, aborted: true };
      return storeAndReturn({ ok: false, dead: false });
    }
  };
  const shared = singleflight(hlsPlayableMixInflight, u, runProbe);
  if (!extSignal) return shared;
  return new Promise((resolve) => {
    const onAbort = () => resolve({ ok: false, dead: false, aborted: true });
    if (extSignal.aborted) return onAbort();
    extSignal.addEventListener("abort", onAbort, { once: true });
    shared.then(
      (v) => { try { extSignal.removeEventListener("abort", onAbort); } catch {} resolve(v); },
      () => { try { extSignal.removeEventListener("abort", onAbort); } catch {} resolve({ ok: false, dead: false }); }
    );
  });
}
async function probeTopMixCandidates(candidates, isTv, cfg, mediaKey = null, maxCandidates = 6, budgetMs = 4500) {
  // Rank by resolution/quality BEFORE alive status so unprobed 4K/2160p streams are never starved by fast 1080p/720p streams
  const ranked = filterLiveStreams(candidates).slice().sort((a, b) => {
    const p2pA = a?._isTorHttp ? 1 : 0;
    const p2pB = b?._isTorHttp ? 1 : 0;
    if (p2pA !== p2pB) return p2pA - p2pB;
    const rA = RES_RANK[a?._realRes || detectResolution(a?.name) || detectResolution(a?.title)] ?? 9;
    const rB = RES_RANK[b?._realRes || detectResolution(b?.name) || detectResolution(b?.title)] ?? 9;
    if ((cfg?.mixBy || "qual") === "qual" && rA !== rB) return rA - rB;
    return compareVideoForMix(a, b, cfg);
  });
  const seen = new Set();
  const topUnprobed = [];
  const topDirect = [];
  const topHls = [];
  for (const s of ranked.slice(0, maxCandidates)) {
    if (s?._isTorHttp) continue;
    const u = String(s?.url || "");
    if (!u || seen.has(u)) continue;
    seen.add(u);
    if (s._needsProxy || isLikelyHlsUrl(u)) {
      if (topHls.length < 5) topHls.push({ s, needMetric: !Number.isFinite(s._latencyMs) || s._latencyMs <= 0 });
      else if (!Number.isFinite(s._latencyMs) || s._latencyMs <= 0) topUnprobed.push(s);
    } else {
      topDirect.push({ s, needMetric: !Number.isFinite(s._latencyMs) || s._latencyMs <= 0 });
    }
  }
  if (topUnprobed.length || topDirect.length || topHls.length) {
    let timer;
    let phaseClosed = false;
    const phaseAc = new AbortController();
    try {
      const mixTasks = [
        ...topUnprobed.map(s => ({ kind: 'metric', s })),
        ...topDirect.map(item => ({ kind: 'direct', s: item.s, needMetric: item.needMetric })),
        ...topHls.map(item => ({ kind: 'hls', s: item.s, needMetric: item.needMetric })),
      ];
      await Promise.race([
        runPool(mixTasks, IS_TERMUX ? 3 : IS_LOW_MEM ? 4 : 6, async ({ kind, s, needMetric }) => {
          if (phaseClosed) return;
          try {
            if (kind === 'metric' || ((kind === 'hls' || kind === 'direct') && needMetric)) {
              const m = await probeOneStreamMetric(s, isTv, phaseAc.signal);
              if (phaseClosed) return;
              if (m.resolvedUrl) s.url = m.resolvedUrl;
              if (m.stripReferer) stripStreamRefererHeaders(s);
              s._kbps = m.kbps;
              s._latencyMs = m.latencyMs;
              if (m.isDead) s._isDead = true;
              if (m.muxIncompatible) s._muxIncompatible = true;
              if (m.needsProxy) s._needsProxy = true;
              if (m.hlsHints) s._hlsHints = m.hlsHints;
              if (m.res) applyVerifiedResolution(s, m.res);
              if (m.mediaMeta) s._mediaMeta = mergeMediaMeta(s._mediaMeta, m.mediaMeta);
              if (m.durationSec > 30) s._durationSec = m.durationSec;
              if (Array.isArray(m.audioLangs) && m.audioLangs.length) {
                s._audioLangs = m.audioLangs;
                s._audioProbed = true;
                if (mediaKey) recordCrossHubAudio(mediaKey, s, m.audioLangs);
              }
              if (Array.isArray(m.subLangs) && m.subLangs.length) s._subLangs = m.subLangs;
            }
            if (phaseClosed) return;
            if (kind === 'hls') {
              if (s._isDead) return;
              const h = await probeHlsPlayableForMix(s, phaseAc.signal);
              if (phaseClosed) return;
              if (h.dead) s._isDead = true;
              if (h.muxIncompatible) s._muxIncompatible = true;
              if (Number.isFinite(h.realKbps) && h.realKbps > 0) {
                s._kbps = h.realKbps;
                const cachedM = streamMetricsCache.get(String(s.url || ""));
                if (cachedM && cachedM.v) cachedM.v.kbps = h.realKbps;
              }
            } else if (kind === 'direct') {
              if (s._isDead) return;
              const reqHdrs = s?.behaviorHints?.proxyHeaders?.request || {};
              const estKbps = s._kbps || parseHintBitrate((s.name || "") + " " + (s.title || ""), isTv) || 0;
              const dh = await probeDirectRangeHealth(s.url, reqHdrs, estKbps, phaseAc.signal);
              if (phaseClosed) return;
              if (dh.dead) s._isDead = true;
              if (dh.throttled) s._muxThrottled = true;
            }
          } catch {}
        }),
        new Promise(resolve => { timer = setTimeout(() => { phaseClosed = true; try { phaseAc.abort(new Error('mix_budget')); } catch {} resolve(); }, Math.max(500, budgetMs || 4500)); }),
      ]);
    } finally {
      phaseClosed = true;
      clearTimeout(timer);
      try { phaseAc.abort(new Error('mix_phase_done')); } catch {}
    }
  }
  const live = filterLiveStreams(candidates);
  const unthrottled = live.filter(s => !s._muxThrottled);
  return (unthrottled.length ? unthrottled : live).sort((a, b) => compareVideoForMix(a, b, cfg));
}
async function enrichAndApplyStreamControls(list, cfg, isTv, hubCtx = null) {
  const basePool = (list && Array.isArray(list.all) && list.all.length) ? list.all : (Array.isArray(list) ? list : []);
  const pool = basePool;
  const seenUrls = new Set();
  const filtered = [];
  const qualExcludedForMix = [];
  const wantMixAudioDonors = Boolean(cfg?.mixOn || hubCtx?.collectAudioDonors);
  const manualOnly = Boolean(hubCtx?.mediaKey) && onlyAutoBlockedLeft(hubCtx.mediaKey, pool.filter(s => s && s.url && !isTorrentStream(s)));
  for (const s of pool) {
    if (!s || !s.url || isTorrentStream(s)) continue;
    if (hubCtx?.mediaKey && isBlacklisted(hubCtx.mediaKey, s, { manualOnly })) continue;
    const uKey = canonicalizeStreamUrl(s.url);
    if (seenUrls.has(uKey)) continue;
    const res = detectResolution(s.name) || detectResolution(s.title);
    const isHlsCand = isLikelyHlsUrl(s.url);
    const hasExplicitLower = res && res !== "720p" && !isQualAllowed(res, cfg);
    const dropLow720 = res === "720p" && !isQualAllowed("720p", cfg) && !isHlsCand && /\b720p\b/i.test((s.name || "") + " " + (s.title || ""));
    seenUrls.add(uKey);
    const cloned = { ...s };
    if (!cloned._origLang && hubCtx?.origLang) cloned._origLang = hubCtx.origLang;
    if (hasExplicitLower || dropLow720) {
      if (wantMixAudioDonors) qualExcludedForMix.push(cloned);
      continue;
    }
    filtered.push(cloned);
  }
  sortStreamsForCfg(filtered, cfg, hubCtx?.slug);
  const byRes = new Map();
  for (const s of filtered) {
    const b = qualBucket(detectResolution(s.name) || detectResolution(s.title));
    if (!byRes.has(b)) byRes.set(b, []);
    byRes.get(b).push(s);
  }
  const toProbe = [];
  for (const b of ["2160p", "1440p", "1080p", "other", "720p", "480p"]) {
    const bucketList = byRes.get(b) || [];
    const byProv = new Map();
    for (const s of bucketList) {
      const pk = extractProviderName(s) || "_";
      if (!byProv.has(pk)) byProv.set(pk, []);
      byProv.get(pk).push(s);
    }
    const queues = [...byProv.values()];
    let picked = 0;
    for (let round = 0; picked < 8 && queues.some(q => q.length > round); round++) {
      for (const q of queues) {
        if (q.length > round && picked < 8) { toProbe.push(q[round]); picked++; }
      }
    }
  }
  // Once the stop condition is met the wanted sources are already checked, so the rest gets less time.
  const defaultEnrichTotalMs = cfg?._mixFast ? 3500 : list?._targetMet ? 4500 : (IS_TERMUX ? 6500 : 8000);
  const enrichDeadlineAt = Number.isFinite(hubCtx?.deadlineAt)
    ? Math.min(Date.now() + defaultEnrichTotalMs, Math.max(Date.now() + 2200, hubCtx.deadlineAt))
    : (Date.now() + defaultEnrichTotalMs);
  {
    let metricTimer;
    let phaseClosed = false;
    const phaseAc = new AbortController();
    const maxProbeCount = cfg?._mixFast ? 10 : (IS_TERMUX ? 20 : IS_LOW_MEM ? 24 : 30);
    const baseMetricMs = cfg?._mixFast ? 3000 : (IS_TERMUX ? 3400 : 4200);
    const metricBudgetMs = Math.max(1500, Math.min(baseMetricMs, Math.floor((enrichDeadlineAt - Date.now()) * 0.58)));
    try {
      await Promise.race([
        runPool(toProbe.slice(0, maxProbeCount), IS_TERMUX ? 6 : IS_LOW_MEM ? 8 : 10, async (s) => {
          if (phaseClosed) return;
          try {
            const m = await probeOneStreamMetric(s, isTv, phaseAc.signal);
            if (phaseClosed) return;
            if (m.resolvedUrl) s.url = m.resolvedUrl;
            if (m.stripReferer) stripStreamRefererHeaders(s);
            s._kbps = m.kbps;
            s._latencyMs = m.latencyMs;
            if (m.isDead) s._isDead = true;
            if (m.muxIncompatible) s._muxIncompatible = true;
            if (m.needsProxy) s._needsProxy = true;
            if (m.hlsHints) s._hlsHints = m.hlsHints;
            if (m.res) applyVerifiedResolution(s, m.res);
            if (m.mediaMeta) s._mediaMeta = mergeMediaMeta(s._mediaMeta, m.mediaMeta);
            if (m.durationSec > 30) s._durationSec = m.durationSec;
            if (Array.isArray(m.audioLangs) && m.audioLangs.length) {
              s._audioLangs = m.audioLangs;
              if (hubCtx?.mediaKey) recordCrossHubAudio(hubCtx.mediaKey, s, m.audioLangs);
            }
            if (Array.isArray(m.subLangs) && m.subLangs.length) s._subLangs = m.subLangs;
          } catch {}
        }),
        new Promise(r => { metricTimer = setTimeout(() => { phaseClosed = true; try { phaseAc.abort(new Error('metric_budget')); } catch {} r(); }, metricBudgetMs); }),
      ]);
    } finally {
      phaseClosed = true;
      clearTimeout(metricTimer);
      try { phaseAc.abort(new Error('metric_phase_done')); } catch {}
    }
  }
  sortStreamsForCfg(filtered, cfg, hubCtx?.slug);
  const ffCand = [];
  const ffBuckets = Object.create(null);
  const maxFfCand = IS_TERMUX ? (MAX_FFPROBE_CONCURRENCY > 1 ? 6 : 4) : (IS_LOW_MEM ? 8 : 10);
  const maxFfPerBucket = IS_TERMUX ? 2 : 3;
  if (!cfg?._mixFast) for (const s of filtered) {
    if (s._isDead || (s._realRes && s._audioLangs?.length && s._mediaMeta?.vcodec) || !s._latencyMs) continue;
    const b = qualBucket(detectResolution(s.name) || detectResolution(s.title));
    ffBuckets[b] = (ffBuckets[b] || 0) + 1;
    if (ffBuckets[b] <= maxFfPerBucket) ffCand.push(s);
    if (ffCand.length >= maxFfCand) break;
  }
  const remForFf = enrichDeadlineAt - Date.now() - 800;
  if (ffCand.length && remForFf >= 1200) {
    let ffTimer;
    let phaseClosed = false;
    const phaseAc = new AbortController();
    const ffBudgetMs = Math.min(IS_TERMUX ? 3000 : 4500, remForFf);
    try {
      await Promise.race([
        runPool(ffCand, MAX_FFPROBE_CONCURRENCY, async (s) => {
          if (phaseClosed) return;
          try {
            const info = await probeStreamVideoInfo(s, phaseAc.signal);
            if (phaseClosed) return;
            if (info.res) {
              const isHlsStream = !!(s._needsProxy || isLikelyHlsUrl(s.url));
              const keepHigherHlsRes = isHlsStream && s._realRes && ((RES_RANK[info.res] ?? 9) > (RES_RANK[s._realRes] ?? 9));
              if (!keepHigherHlsRes) applyVerifiedResolution(s, info.res);
            }
            if (info.kbps && info.kbps > 0) {
              const isHlsStream = !!(s._needsProxy || isLikelyHlsUrl(s.url));
              const curRes = s._realRes || info.res || detectResolution(s.name) || detectResolution(s.title);
              const hlsMinPlausible = curRes === "2160p" ? 2500 : curRes === "1440p" ? 1600 : curRes === "1080p" ? 1000 : 0;
              const keepExistingHlsKbps = isHlsStream && s._kbps > 0 && hlsMinPlausible > 0 && info.kbps < hlsMinPlausible && s._kbps > info.kbps * 1.5;
              if (!keepExistingHlsKbps) s._kbps = info.kbps;
            }
            if (info.mediaMeta) s._mediaMeta = mergeMediaMeta(s._mediaMeta, info.mediaMeta);
            if (info.durationSec > 30) s._durationSec = info.durationSec;
            if (Array.isArray(info.audioLangs) && info.audioLangs.length) {
              s._audioLangs = info.audioLangs;
              if (hubCtx?.mediaKey) recordCrossHubAudio(hubCtx.mediaKey, s, info.audioLangs);
            }
            if (Array.isArray(info.subLangs) && info.subLangs.length) s._subLangs = info.subLangs;
          } catch {}
        }),
        new Promise(r => { ffTimer = setTimeout(() => { phaseClosed = true; try { phaseAc.abort(new Error('ff_budget')); } catch {} r(); }, ffBudgetMs); }),
      ]);
    } finally {
      phaseClosed = true;
      clearTimeout(ffTimer);
      try { phaseAc.abort(new Error('ff_phase_done')); } catch {}
    }
  }
  const isStreamVerifiedCore = (s) => {
    if (s._isDead) return false;
    if (s._realRes && !ALLOWED_RES.has(s._realRes)) return false;
    if (hubCtx?.slug && Array.isArray(s._audioLangs) && s._audioLangs.length > 0) {
      const hubBase = baseLangOf(hubCtx.slug);
      const hasHubAud = s._audioLangs.some(x => x === hubCtx.slug || baseLangOf(x) === hubBase);
      if (hasHubAud) {
        if (/\bSub\b/i.test(String(s.name || ""))) {
          s.name = String(s.name).replace(/\bSub\b/i, "Dub");
          if (s.title) s.title = String(s.title).replace(/\bSub\b/i, "Dub");
        } else if (!/\bDub\b/i.test(String(s.name || ""))) {
          const ln = getCodeToEnMap()[hubCtx.slug];
          if (ln) {
            const re = new RegExp("\\b" + ln + "\\b(?!\\s+(?:Dub|Sub))", "i");
            s.name = String(s.name).replace(re, ln + " Dub");
            if (s.title) s.title = String(s.title).replace(re, ln + " Dub");
          }
        }
      } else {
        const hasVerifiedHubSub = Array.isArray(s._subLangs) && s._subLangs.some(x => x === hubCtx.slug || baseLangOf(x) === hubBase);
        const isSub = /\bSub\b|Altyaz/i.test(String(s.name || ""));
        if (hasVerifiedHubSub) {
          if (/\bDub\b/i.test(String(s.name || ""))) {
            s.name = String(s.name).replace(/\bDub\b/i, "Sub");
            if (s.title) s.title = String(s.title).replace(/\bDub\b/i, "Sub");
          }
        } else {
          if (!isSub) return false;
          if (Array.isArray(s._subLangs) && s._subLangs.length > 0 && !hasVerifiedHubSub) return false;
        }
      }
    }
    return true;
  };
  const isStreamVerifiedAndAllowed = (s) => {
    if (!isStreamVerifiedCore(s)) return false;
    const r = s._realRes || detectResolution(s.name) || detectResolution(s.title);
    return isQualAllowed(r, cfg) && isStreamCompatAllowed(s, cfg);
  };
  const hasAliveVerified = (arr) => arr.some(x => !x._isDead && !x._unverifiedHighFailed && (x._latencyMs > 0 || x._realRes || x._mediaMeta?.vcodec));
  let verified = [];
  const probedQualExcluded = [];
  for (const s of filtered) {
    if (!isStreamVerifiedCore(s)) continue;
    const r = s._realRes || detectResolution(s.name) || detectResolution(s.title);
    if (isQualAllowed(r, cfg) && isStreamCompatAllowed(s, cfg)) verified.push(s);
    else if (wantMixAudioDonors) probedQualExcluded.push(s);
  }
  if (isTv && hubCtx?.season != null && hubCtx?.episode != null) {
    for (const s of verified) {
      if (!s._wrongEpisode && hasWrongEpisodeTag(s, hubCtx.season, hubCtx.episode)) s._wrongEpisode = true;
    }
  }
  annotateDurationMismatches(verified, hubCtx?.expectedDurationSec || null, isTv);
  sortStreamsForCfg(verified, cfg, hubCtx?.slug);
  const capFrom = (src) => {
    const counts = Object.create(null);
    const outList = [];
    const dropUnverifiedHigh = hasAliveVerified(src);
    const dropBadEp = src.some(x => x && !x._isDead && !x._isFakeShort && !x._isSevereDurationMismatch && !x._wrongEpisode && !x._durationMismatch);
    for (const s of src) {
      if (s._isDead || s._isFakeShort || s._isSevereDurationMismatch) continue;
      if (dropBadEp && (s._wrongEpisode || s._durationMismatch)) continue;
      if (dropUnverifiedHigh && s._unverifiedHighFailed) continue;
      if (s._realRes && !ALLOWED_RES.has(s._realRes)) continue;
      if (cfg && cfg.dubOnly && !cfg._mixFast) {
        const targetLang = hubCtx?.slug || s._hubLang || "";
        if (targetLang) {
          if (!hasHubLangDub(s, targetLang)) continue;
        } else if (Array.isArray(cfg.langs) && cfg.langs.length) {
          if (!cfg.langs.some(lc => hasHubLangDub(s, lc))) continue;
        }
      }
      const res = s._realRes || detectResolution(s.name) || detectResolution(s.title);
      if (!isQualAllowed(res, cfg)) continue;
      if (!isStreamCompatAllowed(s, cfg)) continue;
      const bucket = qualBucket(res);
      const lim = limitForBucket(bucket, cfg);
      const cur = counts[bucket] || 0;
      if (lim > 0 && cur >= lim) continue;
      counts[bucket] = cur + 1;
      outList.push(s);
      if (cfg && cfg.hubLim > 0 && outList.length >= cfg.hubLim) break;
    }
    return outList;
  };
  const capped = capFrom(verified);
  // Ekrana cikacak 1440p ve ustu kartlar olculmediyse ffprobe ile dogrula. Saglayici etiketi yanlis olabiliyor
  // (or. HDHub 1080p dosyaya "2160p" yaziyor); ffprobe her kovada yalnizca ilk birkac adayi oldugu icin
  // olculmeyen bir kaynak 2160p kartini kapabiliyordu. Sonuc URL bazinda onbellekte, tekrar istekte hizli doner.
  if (!cfg?._mixFast) {
    const hardEnd = Number.isFinite(hubCtx?.deadlineAt) ? Math.min(hubCtx.deadlineAt, Date.now() + 3500) : (Date.now() + 3500);
    for (let round = 0; round < 2; round++) {
      const claimHigh = capped.filter(s => !s._realRes && !s._isDead && !s._unverifiedHighFailed && ["4320p", "2160p", "1440p"].includes(detectResolution(s.name) || detectResolution(s.title)));
      const budgetMs = Math.min(4500, hardEnd - Date.now());
      if (!claimHigh.length || budgetMs < 1200) break;
      let changed = false;
      let hiTimer;
      let phaseClosed = false;
      const phaseAc = new AbortController();
      try {
        await Promise.race([
          runPool(claimHigh, MAX_FFPROBE_CONCURRENCY, async (s) => {
            if (phaseClosed) return;
            try {
              const claimed = detectResolution(s.name) || detectResolution(s.title);
              const needMetric = !Number.isFinite(s._latencyMs) || s._latencyMs <= 0;
              const metricJob = needMetric
                ? probeOneStreamMetric(s, isTv, phaseAc.signal).then(m => {
                    if (phaseClosed || !m) return;
                    if (m.resolvedUrl) { s.url = m.resolvedUrl; changed = true; }
                    if (m.stripReferer) { stripStreamRefererHeaders(s); changed = true; }
                    if (m.kbps && (!s._kbps || s._kbps <= 0)) { s._kbps = m.kbps; changed = true; }
                    if (m.latencyMs) { s._latencyMs = m.latencyMs; changed = true; }
                    if (m.isDead) { s._isDead = true; changed = true; }
                    if (m.muxIncompatible) s._muxIncompatible = true;
                    if (m.needsProxy) s._needsProxy = true;
                    if (m.hlsHints) s._hlsHints = m.hlsHints;
                    if (m.res && !s._realRes) {
                      applyVerifiedResolution(s, m.res);
                      if (m.res !== claimed) changed = true;
                    }
                    if (m.mediaMeta) s._mediaMeta = mergeMediaMeta(s._mediaMeta, m.mediaMeta);
                    if (m.durationSec > 30) { s._durationSec = m.durationSec; changed = true; }
                    if (Array.isArray(m.audioLangs) && m.audioLangs.length) {
                      s._audioLangs = m.audioLangs;
                      if (hubCtx?.mediaKey) recordCrossHubAudio(hubCtx.mediaKey, s, m.audioLangs);
                    }
                    if (Array.isArray(m.subLangs) && m.subLangs.length) s._subLangs = m.subLangs;
                  }).catch(() => {})
                : Promise.resolve();
              const ffJob = probeStreamVideoInfo(s, phaseAc.signal).then(info => {
                if (phaseClosed || !info) return;
                if (info.res) {
                  const isHlsStream = !!(s._needsProxy || isLikelyHlsUrl(s.url));
                  const keepHigherHlsRes = isHlsStream && s._realRes && ((RES_RANK[info.res] ?? 9) > (RES_RANK[s._realRes] ?? 9));
                  if (!keepHigherHlsRes) {
                    applyVerifiedResolution(s, info.res);
                    if (info.res !== claimed) changed = true;
                  }
                }
                if (info.kbps && info.kbps > 0) { s._kbps = info.kbps; changed = true; }
                if (info.mediaMeta) { s._mediaMeta = mergeMediaMeta(s._mediaMeta, info.mediaMeta); changed = true; }
                if (info.durationSec > 30) { s._durationSec = info.durationSec; changed = true; }
                if (Array.isArray(info.audioLangs) && info.audioLangs.length) {
                  s._audioLangs = info.audioLangs;
                  if (hubCtx?.mediaKey) recordCrossHubAudio(hubCtx.mediaKey, s, info.audioLangs);
                }
                if (Array.isArray(info.subLangs) && info.subLangs.length) s._subLangs = info.subLangs;
              }).catch(() => {});
              await Promise.all([metricJob, ffJob]);
              if (phaseClosed) return;
              if (!s._isDead && !s._realRes && !(s._latencyMs > 0) && !s._mediaMeta?.vcodec) {
                s._unverifiedHighFailed = true;
                changed = true;
              }
            } catch {}
          }),
          new Promise(r => { hiTimer = setTimeout(() => { phaseClosed = true; try { phaseAc.abort(new Error('hi_budget')); } catch {} r(); }, budgetMs); }),
        ]);
      } finally {
        phaseClosed = true;
        clearTimeout(hiTimer);
        try { phaseAc.abort(new Error('hi_phase_done')); } catch {}
      }
      for (const s of claimHigh) {
        if (!s._isDead && !s._realRes && !(s._latencyMs > 0) && !s._mediaMeta?.vcodec && !s._unverifiedHighFailed) {
          s._unverifiedHighFailed = true;
          changed = true;
        }
      }
      if (!changed) break;
      const dropUnverifiedHigh = hasAliveVerified(verified);
      annotateDurationMismatches(verified, hubCtx?.expectedDurationSec || null, isTv);
      verified = verified.filter(s => isStreamVerifiedAndAllowed(s) && !(dropUnverifiedHigh && s._unverifiedHighFailed));
      sortStreamsForCfg(verified, cfg, hubCtx?.slug);
      const re = capFrom(verified);
      capped.length = 0;
      capped.push(...re);
    }
  }
  const unprobed = capped.filter(s => !Number.isFinite(s._latencyMs) || s._latencyMs <= 0);
  const remForUnprobed = enrichDeadlineAt - Date.now();
  if (!cfg?._mixFast && unprobed.length && remForUnprobed >= 600) {
    let updated = false;
    let unprobedTimer;
    let phaseClosed = false;
    const phaseAc = new AbortController();
    const unprobedBudgetMs = Math.min(2000, remForUnprobed);
    try {
      await Promise.race([
        runPool(unprobed, IS_TERMUX ? 6 : IS_LOW_MEM ? 8 : 10, async (s) => {
          if (phaseClosed) return;
          try {
            const m = await probeOneStreamMetric(s, isTv, phaseAc.signal);
            if (phaseClosed) return;
            if (m.resolvedUrl) { s.url = m.resolvedUrl; updated = true; }
            if (m.stripReferer) { stripStreamRefererHeaders(s); updated = true; }
            if (m.kbps && (!s._kbps || s._kbps <= 0)) { s._kbps = m.kbps; updated = true; }
            if (m.latencyMs) { s._latencyMs = m.latencyMs; updated = true; }
            if (m.isDead) { s._isDead = true; updated = true; }
            if (m.muxIncompatible) s._muxIncompatible = true;
            if (m.needsProxy) s._needsProxy = true;
            if (m.hlsHints) s._hlsHints = m.hlsHints;
            if (m.res && !s._realRes) { applyVerifiedResolution(s, m.res); updated = true; }
            if (m.mediaMeta) s._mediaMeta = mergeMediaMeta(s._mediaMeta, m.mediaMeta);
            if (m.durationSec > 30) { s._durationSec = m.durationSec; updated = true; }
            if (Array.isArray(m.audioLangs) && m.audioLangs.length) {
              s._audioLangs = m.audioLangs;
              if (hubCtx?.mediaKey) recordCrossHubAudio(hubCtx.mediaKey, s, m.audioLangs);
            }
            if (Array.isArray(m.subLangs) && m.subLangs.length) s._subLangs = m.subLangs;
          } catch {}
        }),
        new Promise(r => { unprobedTimer = setTimeout(() => { phaseClosed = true; try { phaseAc.abort(new Error('unprobed_budget')); } catch {} r(); }, unprobedBudgetMs); }),
      ]);
    } finally {
      phaseClosed = true;
      clearTimeout(unprobedTimer);
      try { phaseAc.abort(new Error('unprobed_phase_done')); } catch {}
    }
    if (updated) {
      const dropUnverifiedHigh = hasAliveVerified(verified);
      annotateDurationMismatches(verified, hubCtx?.expectedDurationSec || null, isTv);
      verified = verified.filter(s => isStreamVerifiedAndAllowed(s) && !(dropUnverifiedHigh && s._unverifiedHighFailed));
      sortStreamsForCfg(verified, cfg, hubCtx?.slug);
      const reCapped = capFrom(verified);
      capped.length = 0;
      capped.push(...reCapped);
    }
  }
  const finalCapped = (cfg && cfg.dubOnly && !cfg._mixFast)
    ? capped.filter(s => {
        const targetLang = hubCtx?.slug || s._hubLang || "";
        if (targetLang) return hasHubLangDub(s, targetLang);
        if (Array.isArray(cfg.langs) && cfg.langs.length) return cfg.langs.some(lc => hasHubLangDub(s, lc));
        return true;
      })
    : capped;
  const liveCapped = filterLiveStreams(finalCapped);
  liveCapped._allVerified = filterLiveStreams(verified);
  if (wantMixAudioDonors) {
    const donorCandidates = mergeUniqueStreams(probedQualExcluded, qualExcludedForMix).filter(s => {
      if (!s || s._isDead) return false;
      if (hubCtx?.slug && isSubOnlyForLang(s, hubCtx.slug)) return false;
      if (cfg && cfg.dubOnly && hubCtx?.slug && !hasHubLangDub(s, hubCtx.slug)) return false;
      return true;
    });
    if (isTv && hubCtx?.season != null && hubCtx?.episode != null) {
      for (const s of donorCandidates) {
        if (!s._wrongEpisode && hasWrongEpisodeTag(s, hubCtx.season, hubCtx.episode)) s._wrongEpisode = true;
      }
    }
    if (filtered.length === 0 && donorCandidates.length > 0 && !cfg?._mixFast) {
      sortStreamsForCfg(donorCandidates, cfg, hubCtx?.slug);
      const donorProbeBudgetMs = Math.min(3500, enrichDeadlineAt - Date.now());
      if (donorProbeBudgetMs >= 900) {
        let donorTimer;
        let phaseClosed = false;
        const phaseAc = new AbortController();
        try {
          await Promise.race([
            runPool(donorCandidates.slice(0, 6), IS_TERMUX ? 4 : 6, async (s) => {
              if (phaseClosed || (Number.isFinite(s._latencyMs) && s._latencyMs > 0)) return;
              try {
                const m = await probeOneStreamMetric(s, isTv, phaseAc.signal);
                if (phaseClosed || !m) return;
                if (m.resolvedUrl) s.url = m.resolvedUrl;
                if (m.stripReferer) stripStreamRefererHeaders(s);
                s._kbps = m.kbps;
                s._latencyMs = m.latencyMs;
                if (m.isDead) s._isDead = true;
                if (m.muxIncompatible) s._muxIncompatible = true;
                if (m.needsProxy) s._needsProxy = true;
                if (m.hlsHints) s._hlsHints = m.hlsHints;
                if (m.res) applyVerifiedResolution(s, m.res);
                if (m.mediaMeta) s._mediaMeta = mergeMediaMeta(s._mediaMeta, m.mediaMeta);
                if (m.durationSec > 30) s._durationSec = m.durationSec;
                if (Array.isArray(m.audioLangs) && m.audioLangs.length) {
                  s._audioLangs = m.audioLangs;
                  if (hubCtx?.mediaKey) recordCrossHubAudio(hubCtx.mediaKey, s, m.audioLangs);
                }
                if (Array.isArray(m.subLangs) && m.subLangs.length) s._subLangs = m.subLangs;
              } catch {}
            }),
            new Promise(r => { donorTimer = setTimeout(() => { phaseClosed = true; try { phaseAc.abort(new Error('donor_probe_budget')); } catch {} r(); }, donorProbeBudgetMs); }),
          ]);
        } finally {
          phaseClosed = true;
          clearTimeout(donorTimer);
          try { phaseAc.abort(new Error('donor_probe_done')); } catch {}
        }
      }
    }
    annotateDurationMismatches(donorCandidates, hubCtx?.expectedDurationSec || null, isTv);
    liveCapped._audioDonors = filterLiveStreams(mergeUniqueStreams(verified, donorCandidates));
  } else {
    liveCapped._audioDonors = [];
  }
  return liveCapped;
}
function formatMetricsSuffix(s) {
  const parts = [];
  const mbps = kbpsLabel(s?._kbps);
  if (mbps) parts.push(mbps);
  if (Number.isFinite(s?._latencyMs) && s._latencyMs > 0) parts.push(s._latencyMs + " ms");
  if (s?._torSizeStr) parts.push(s._torSizeStr);
  if (Number.isFinite(s?._torSeeds) && s._torSeeds > 0) parts.push(s._torSeeds + " seed");
  return parts.join(" · ");
}
function applyStreamControls(list, cfg) {
  const pool = (list && Array.isArray(list.all) && list.all.length) ? list.all : (Array.isArray(list) ? list : []);
  const seenUrls = new Set();
  const filtered = [];
  for (const s of pool) {
    if (!s || !s.url || isTorrentStream(s)) continue;
    const uKey = canonicalizeStreamUrl(s.url);
    if (seenUrls.has(uKey)) continue;
    const res = detectResolution(s.name) || detectResolution(s.title);
    if (!isQualAllowed(res, cfg)) continue;
    seenUrls.add(uKey);
    filtered.push(s);
  }
  sortStreamsForCfg(filtered, cfg);
  const counts = Object.create(null);
  const capped = [];
  for (const s of filtered) {
    const res = detectResolution(s.name) || detectResolution(s.title);
    const bucket = qualBucket(res);
    const lim = limitForBucket(bucket, cfg);
    const cur = counts[bucket] || 0;
    if (lim > 0 && cur >= lim) continue;
    counts[bucket] = cur + 1;
    capped.push(s);
    if (cfg && cfg.hubLim > 0 && capped.length >= cfg.hubLim) break;
  }
  return capped;
}
function sortAndLimitMegaPicks(picks, cfg) {
  const rules = (cfg && Array.isArray(cfg.sortRules) && cfg.sortRules.length) ? cfg.sortRules : parseSortRules(cfg?.streamSort);
  const arr = picks.slice();
  const rRank = (p) => RES_RANK[p.res[0]] ?? 9;
  const prov = (p) => String(p.s?.name || "").split("·").pop().trim().toLowerCase();
  arr.sort((a, b) => {
    for (const rule of rules) {
      let diff = 0;
      if (rule.k === "dub") diff = streamAudioRank(a.s, rule.d === "asc") - streamAudioRank(b.s, rule.d === "asc");
      else if (rule.k === "qual") {
        if (rule.d === "asc") {
          const qA = RES_RANK[a.res[0]] !== undefined ? (5 - RES_RANK[a.res[0]]) : 9;
          const qB = RES_RANK[b.res[0]] !== undefined ? (5 - RES_RANK[b.res[0]]) : 9;
          diff = qA - qB;
        } else diff = rRank(a) - rRank(b);
      } else if (rule.k === "bitrate") diff = rule.d === "desc"
        ? compareByMetric(effectiveBitrateKbps(a.s, a.kbps), effectiveBitrateKbps(b.s, b.kbps), true)
        : compareByMetric(a.kbps, b.kbps, false);
      else if (rule.k === "speed") diff = compareByMetric(a.latencyMs, b.latencyMs, rule.d === "desc");
      else if (rule.k === "prov") diff = rule.d === "desc" ? prov(b).localeCompare(prov(a)) : prov(a).localeCompare(prov(b));
      if (diff !== 0) return diff;
    }
    return betterStream(a, b);
  });
  const counts = Object.create(null);
  const out = [];
  for (const p of arr) {
    const bucket = qualBucket(p.res[0]);
    const lim = limitForBucket(bucket, cfg);
    const cur = counts[bucket] || 0;
    if (lim > 0 && cur >= lim) continue;
    counts[bucket] = cur + 1;
    out.push(p);
    if (cfg && cfg.hubLim > 0 && out.length >= cfg.hubLim) break;
  }
  return out;
}
function buildNuvioRepoManifest(cfg) {
  const orderedLangs = orderHubLangs(cfg);
  const langScrapers = [];
  for (const code of orderedLangs) {
    const meta = LANG_CATALOG[code];
    if (!meta) continue;
    const up = code.toUpperCase();
    langScrapers.push({
      id: "hub_" + code,
      name: up + " Hub",
      description: meta.name + " dogrudan akis kaynaklari (torrent yok)",
      version: "2.0.2",
      author: "Lanettirr",
      supportedTypes: ["movie", "tv"],
      filename: "p/" + code + ".js",
      enabled: true,
      hasSettings: true,
      contentLanguage: [code],
    });
  }
  let scrapers = langScrapers;
  if (cfg && cfg.mixOn && (cfg.mixMode === "mixhub" || cfg.mixMode === "both")) {
    const mixScraper = {
      id: "hub_mix",
      name: "Mix Hub",
      description: "Best video + merged multi-language audio tracks",
      version: "2.0.2",
      author: "Lanettirr",
      supportedTypes: ["movie", "tv"],
      filename: "p/mix.js",
      enabled: true,
      hasSettings: true,
      contentLanguage: orderedLangs.slice(),
    };
    scrapers = (cfg.mixMode === "mixhub" && cfg.mixOnly) ? [mixScraper] : [mixScraper, ...langScrapers];
  }
  if (cfg && cfg.torOn && cfg.torMode !== "inline") {
    scrapers = scrapers.concat([{
      id: "hub_torrent",
      name: "Torrent Hub",
      description: "P2P Torrent kaynaklari (Torrentio, Meteor, Peerflix, TorrentsDB, Supreme, Knaben, YTS, EZTV)",
      version: "2.0.2",
      author: "Lanettirr",
      supportedTypes: ["movie", "tv"],
      filename: "p/torrent.js",
      enabled: true,
      hasSettings: true,
      contentLanguage: orderedLangs.slice(),
    }]);
  }
  scrapers.forEach((sc, idx) => { sc.name = zwSortPrefix(idx) + sc.name; });
  return {
    name: "Lanettirr",
    version: "2.0.2",
    description: "Secili dil hublari (torrent yok)",
    author: "Lanettirr",
    scrapers,
  };
}
function applyNuvioHubQueryOverrides(cfg, q) {
  const keys = ["quals", "qlm", "qlim", "qmap", "hublim", "ssort", "to"];
  let hasOv = false;
  for (const k of keys) { if (q.has(k)) { hasOv = true; break; } }
  if (!hasOv) return cfg;
  const params = new URLSearchParams(cfg.raw || "");
  if (!cfg.raw && !params.has("langs")) params.set("langs", cfg.langs.join(","));
  const explicitQualOv = q.get("qov") === "1" || q.get("qov") === "true";
  const legacyDefaultQuals = DEFAULT_QUALS.join(",");
  for (const k of keys) {
    if (!q.has(k)) continue;
    if (k === "quals" && !explicitQualOv && String(q.get("quals") || "").trim() === legacyDefaultQuals && params.has("quals") && params.get("quals") !== legacyDefaultQuals) {
      continue;
    }
    params.set(k, q.get(k));
  }
  return parseConfig(params.toString());
}
function buildNuvioScraperJs(origin, prefix, slug, cfg = null) {
  const clean = String(slug || "").replace(/[^a-z0-9_]/gi, "").toLowerCase();
  const endpoint = origin + prefix + "/nuvio-repo/hub/" + clean;
  const qSet = (cfg && cfg.qualSet && cfg.qualSet.size) ? cfg.qualSet : new Set(DEFAULT_QUALS);
  const qDef = (k) => qSet.has(k) ? "true" : "false";
  return [
    "function onSettings() {",
    "  return [",
    "    { key: 'qmode', type: 'select', label: 'Kalite filtresi', defaultValue: 'default', options: [",
    "      { label: 'Varsayilan (Web Ayari)', value: 'default' },",
    "      { label: 'Ozel (Asagidaki secimler)', value: 'custom' }",
    "    ] },",
    "    { key: 'q2160', type: 'toggle', label: '4K (2160p)', defaultValue: " + qDef("2160p") + " },",
    "    { key: 'q1440', type: 'toggle', label: '2K (1440p)', defaultValue: " + qDef("1440p") + " },",
    "    { key: 'q1080', type: 'toggle', label: '1080p Full HD', defaultValue: " + qDef("1080p") + " },",
    "    { key: 'q720', type: 'toggle', label: '720p HD', defaultValue: " + qDef("720p") + " },",
    "    { key: 'q480', type: 'toggle', label: '480p SD', defaultValue: " + qDef("480p") + " },",
    "    { key: 'qlim', type: 'select', label: 'Kalite basina sonuc miktari', defaultValue: 'default', options: [",
    "      { label: 'Varsayilan (Web Ayari)', value: 'default' },",
    "      { label: '1', value: '1' }, { label: '2', value: '2' }, { label: '3', value: '3' }, { label: '5', value: '5' }, { label: 'Sinirsiz', value: '0' }",
    "    ] },",
    "    { key: 'hublim', type: 'select', label: 'Hub basina toplam sonuc', defaultValue: 'default', options: [",
    "      { label: 'Varsayilan (Web Ayari)', value: 'default' },",
    "      { label: 'Sinirsiz', value: '0' }, { label: '5', value: '5' }, { label: '10', value: '10' }, { label: '15', value: '15' }, { label: '20', value: '20' }",
    "    ] },",
    "    { key: 'ssort', type: 'select', label: 'Kaynak siralamasi', defaultValue: 'default', options: [",
    "      { label: 'Varsayilan (Web Ayari)', value: 'default' },",
    "      { label: 'Dublaj -> Kalite -> Bitrate -> Hiz', value: 'dub_qual' },",
    "      { label: 'Kalite -> Bitrate -> Hiz', value: 'qual_desc' },",
    "      { label: 'Hiz (En Hizli) -> Kalite -> Bitrate', value: 'speed_asc' },",
    "      { label: 'Kalite -> Bitrate (En Yuksek) -> Hiz', value: 'bitrate_desc' },",
    "      { label: 'Kalite: Dusukten Yuksege -> Hiz', value: 'qual_asc' },",
    "      { label: 'Altyazi -> Kalite -> Bitrate', value: 'sub_qual' },",
    "      { label: 'Saglayici Adi (A -> Z)', value: 'provider_asc' },",
    "      { label: 'Saglayici Adi (Z -> A)', value: 'provider_desc' }",
    "    ] },",
    "    { key: 'to', type: 'select', label: 'Saglayici zaman asimi (Timeout)', defaultValue: 'default', options: [",
    "      { label: 'Varsayilan (Web Ayari)', value: 'default' },",
    "      { label: '15 sn', value: '15' }, { label: '30 sn', value: '30' }, { label: '45 sn', value: '45' }, { label: '60 sn', value: '60' }, { label: '90 sn', value: '90' }",
    "    ] }",
    "  ];",
    "}",
    "function getStreams(tmdbId, mediaType, season, episode) {",
    "  return Promise.resolve().then(function() {",
    "    var rawId = String(tmdbId || '').trim();",
    "    if (!rawId || /^(ltv|cscat):/i.test(rawId)) return [];",
    '    var u = ' + JSON.stringify(endpoint) + ' + "?tmdbId=" + encodeURIComponent(tmdbId || "") + "&mediaType=" + encodeURIComponent(mediaType || "movie") + "&season=" + encodeURIComponent(season || "") + "&episode=" + encodeURIComponent(episode || "");',
    "    var g = (typeof globalThis !== 'undefined') ? globalThis : ((typeof self !== 'undefined') ? self : ((typeof window !== 'undefined') ? window : null));",
    "    var st = (g && g.SCRAPER_SETTINGS) ? g.SCRAPER_SETTINGS : null;",
    "    if (st && typeof st === 'object' && Object.keys(st).length > 0) {",
    "      var qKeys = [['q2160','2160p'],['q1440','1440p'],['q1080','1080p'],['q720','720p'],['q480','480p']];",
    "      if (st.qmode === 'custom') {",
    "        var qs = qKeys.filter(function(x){ return st[x[0]] === true || st[x[0]] === 'true'; }).map(function(x){ return x[1]; });",
    "        if (qs.length) u += '&qov=1&quals=' + encodeURIComponent(qs.join(','));",
    "      }",
    "      if (st.qlim && st.qlim !== 'default') u += '&qlm=all&qlim=' + encodeURIComponent(String(st.qlim));",
    "      if (st.hublim && st.hublim !== 'default') u += '&hublim=' + encodeURIComponent(String(st.hublim));",
    "      if (st.ssort && st.ssort !== 'default') u += '&ssort=' + encodeURIComponent(String(st.ssort));",
    "      if (st.to && st.to !== 'default') u += '&to=' + encodeURIComponent(String(st.to));",
    "    }",
    "    return fetch(u).then(function(r) {",
    "      if (!r || !r.ok) return [];",
    "      return r.json().then(function(j) {",
    "        return Array.isArray(j) ? j : [];",
    "      });",
    "    });",
    "  }).catch(function() { return []; });",
    "}",
    "if (typeof module !== 'undefined' && module.exports) module.exports = { getStreams: getStreams, onSettings: onSettings };",
    "if (typeof globalThis !== 'undefined') { globalThis.getStreams = getStreams; globalThis.onSettings = onSettings; }",
  ].join(String.fromCharCode(10));
}
function parseId(type, id) {
  const parts = id.split(':');
  let tmdbId, season = null, episode = null;
  const parseNum = (v) => { const n = parseInt(v, 10); return Number.isFinite(n) ? n : null; };

  if (type === 'series') {
    if (parts[0] === 'tmdb') {
      tmdbId  = parts[1];
      season  = parseNum(parts[2]);
      episode = parseNum(parts[3]);
    } else {
      tmdbId  = parts[0];
      season  = parseNum(parts[1]);
      episode = parseNum(parts[2]);
    }
  } else {
    tmdbId = parts[0] === 'tmdb' ? parts[1] : parts[0];
  }

  return { tmdbId, mediaType: type === 'series' ? 'tv' : 'movie', season, episode };
}

// ─── Query providers ──────────────────────────────────────────────────────────
const ALLOWED_RES = new Set(['4320p', '2160p', '1440p', '1080p', '720p', '576p', '480p']);
const RES_RANK = { '4320p': -1, '2160p': 0, '1440p': 1, '1080p': 2, '720p': 3, '576p': 4, '480p': 5, '360p': 6, '240p': 7, '144p': 8 };
function zwSortPrefix(idx) {
  const n = Math.max(0, Math.min(255, idx | 0));
  let p = '';
  for (let b = 7; b >= 0; b--) p += (n & (1 << b)) ? '\u200C' : '\u200B';
  return p;
}
function detectResolution(text) {
  const t = String(text || '');
  if (/\b4320p\b|7680[x\u00d7]4320/i.test(t)) return '4320p';
  if (/\b2160p\b|3840[x\u00d7]2160/i.test(t)) return '2160p';
  if (/\b1440p\b|2560[x\u00d7]1440/i.test(t)) return '1440p';
  if (/\b1080p\b|1920[x\u00d7]1080/i.test(t)) return '1080p';
  if (/\b720p\b|1280[x\u00d7]720/i.test(t)) return '720p';
  if (/\b576p\b/i.test(t)) return '576p';
  if (/\b480p\b|854[x\u00d7]480/i.test(t)) return '480p';
  if (/\b360p\b|640[x\u00d7]360/i.test(t)) return '360p';
  if (/\b240p\b|426[x\u00d7]240/i.test(t)) return '240p';
  if (/\b144p\b/i.test(t)) return '144p';
  const wh = /\b(\d{3,4})[x\u00d7](\d{3,4})\b/i.exec(t);
  if (wh) {
    const r = dimsToRes(parseInt(wh[1], 10), parseInt(wh[2], 10));
    if (r) return r;
  }
  const nonStd = /\b(\d{3,4})p\b/i.exec(t);
  if (nonStd) {
    const h = parseInt(nonStd[1], 10);
    if (h >= 1580 && h < 2160) return '2160p';
    if (h >= 1200 && h < 1440) return '1440p';
    if (h >= 790 && h < 1080) return '1080p';
    if (h >= 520 && h < 720 && h !== 576) return '720p';
    if (h >= 420 && h < 480) return '480p';
  }
  if (/\b8k\b/i.test(t)) return '4320p';
  if (/\b(4k|uhd|ultra\s*hd)\b/i.test(t)) return '2160p';
  if (/\b(2k|qhd)\b/i.test(t)) return '1440p';
  if (/\b(fhd|full\s*hd)\b/i.test(t)) return '1080p';
  if (/\bhd\b/i.test(t)) return '720p';
  return null;
}

function normalizeLabel(text) {
  return String(text || '')
    .replace(/\bFHD\b/gi, '1080p')
    .replace(/\bUHD\b/gi, '2160p')
    .replace(/\b8K\b/gi, '4320p')
    .replace(/\b4K\b/gi, '2160p')
    .replace(/\bHD\b/gi, '720p');
}

function detectResolutionFromUrl(url) {
  let t = String(url || "");
  try { t = decodeURIComponent(t); } catch {}
  if (/(?:^|[^0-9a-z]|[\/_\-.?&=][a-z])4320p(?=$|[^0-9a-z])|7680[x\u00d7]4320/i.test(t)) return "4320p";
  if (/(?:^|[^0-9a-z]|[\/_\-.?&=][a-z])2160p(?=$|[^0-9a-z])|3840[x\u00d7]2160/i.test(t)) return "2160p";
  if (/(?:^|[^0-9a-z]|[\/_\-.?&=][a-z])1440p(?=$|[^0-9a-z])|2560[x\u00d7]1440/i.test(t)) return "1440p";
  if (/(?:^|[^0-9a-z]|[\/_\-.?&=][a-z])1080p(?=$|[^0-9a-z])|1920[x\u00d7]1080/i.test(t)) return "1080p";
  if (/(?:^|[^0-9a-z]|[\/_\-.?&=][a-z])720p(?=$|[^0-9a-z])|1280[x\u00d7]720/i.test(t)) return "720p";
  if (/(?:^|[^0-9a-z]|[\/_\-.?&=][a-z])576p(?=$|[^0-9a-z])/i.test(t)) return "576p";
  if (/(?:^|[^0-9a-z]|[\/_\-.?&=][a-z])480p(?=$|[^0-9a-z])|854[x\u00d7]480/i.test(t)) return "480p";
  return null;
}
async function probeHlsResolution(url, headers) {
  try {
    const { res: r } = await safeFetch(url, { headers: ensureBrowserHeaders(headers), signal: AbortSignal.timeout(2800) });
    if (!r.ok) return null;
    const txt = await r.text();
    let bestH = 0;
    const re = /RESOLUTION=(\d+)x(\d+)/gi;
    let m;
    while ((m = re.exec(txt))) {
      const w = parseInt(m[1], 10), h = parseInt(m[2], 10);
      const effH = Math.max(h, Math.round(w * 9 / 16));
      if (effH > bestH) bestH = effH;
    }
    if (bestH >= 4000) return "4320p";
    if (bestH >= 2000) return "2160p";
    if (bestH >= 1350) return "1440p";
    if (bestH >= 960) return "1080p";
    if (bestH >= 650) return "720p";
    if (bestH >= 430) return "480p";
    return null;
  } catch { return null; }
}
const providerHealth = new Map();
const CB_COOLDOWNS_MS = [5 * 60 * 1000, 15 * 60 * 1000, 30 * 60 * 1000];
function isHardProviderError(err) {
  const msg = String(err?.message || err || "");
  const code = String(err?.code || "");
  const status = Number(err?.status || err?.response?.status || 0);
  if ([403, 405, 522, 523, 530].includes(status)) return true;
  if (/ENOTFOUND|EAI_AGAIN|ERR_NAME_NOT_RESOLVED/i.test(code + " " + msg)) return true;
  if (/HTTP\s+(403|405|522|523|530)\b|missing\s+token|api[_ ]?key|syntaxerror|referenceerror|typeerror|blocked module/i.test(msg)) return true;
  if (err instanceof Error && !/timeout|aborted/i.test(msg)) return true;
  return false;
}
function isProviderCoolingDown(pid) {
  if (!pid || pid === "trhub") return false;
  const h = providerHealth.get(pid);
  return !!(h && h.cooldownUntil && Date.now() < h.cooldownUntil);
}
function recordProviderSuccess(pid) {
  if (!pid || pid === "trhub") return;
  if (providerHealth.has(pid)) providerHealth.delete(pid);
}
function recordProviderFailure(pid, err) {
  if (!pid || pid === "trhub") return;
  if (!isHardProviderError(err)) return;
  const cur = providerHealth.get(pid) || { fails: 0, trips: 0, cooldownUntil: 0, lastFailAt: 0, lastError: "" };
  cur.fails += 1;
  cur.lastFailAt = Date.now();
  cur.lastError = String((err && err.message) || err || "").slice(0, 80);
  if (cur.fails >= 2) {
    const backoff = CB_COOLDOWNS_MS[Math.min(cur.trips, CB_COOLDOWNS_MS.length - 1)];
    cur.trips += 1;
    cur.fails = 0;
    cur.cooldownUntil = Date.now() + backoff;
  }
  providerHealth.set(pid, cur);
  capMap(providerHealth, 300);
}
const providerPerf = new Map();
const activeLangWaves = new Map();
function recordProviderPerf(cbId, hitCount, elapsedMs, opts = null) {
  if (!cbId || cbId === "trhub") return;
  const cur = providerPerf.get(cbId) || { runs: 0, hits: 0, hits4k: 0, timeouts: 0, timeoutStreak: 0, avgMs: 0, lastMs: 0, lastAt: 0, lastHitAt: 0, emptyStreak: 0 };
  cur.runs += 1;
  const ms = Math.max(1, Number(elapsedMs) || 1);
  cur.lastMs = ms;
  cur.lastAt = Date.now();
  cur.avgMs = cur.runs === 1 ? ms : Math.round(cur.avgMs * 0.7 + ms * 0.3);
  if (hitCount > 0) {
    cur.hits += 1;
    if (opts && Number(opts.hits4k) > 0) cur.hits4k = (cur.hits4k || 0) + 1;
    cur.lastHitAt = Date.now();
    cur.emptyStreak = 0;
    cur.timeoutStreak = 0;
  } else {
    cur.emptyStreak += 1;
    if (opts && opts.timedOut) {
      cur.timeouts = (cur.timeouts || 0) + 1;
      cur.timeoutStreak = (cur.timeoutStreak || 0) + 1;
    } else if (cur.timeoutStreak > 0) {
      cur.timeoutStreak = Math.max(0, cur.timeoutStreak - 1);
    }
  }
  providerPerf.set(cbId, cur);
  capMap(providerPerf, 400);
}
const TRHUB_PROVSTAT_PATH = path.join(__dirname, "..", "trhub", "provstat.json");
let trHubProvStatCache = { mtimeMs: -1, data: null };
function readTrHubProvStatCached() {
  try {
    if (!fs.existsSync(TRHUB_PROVSTAT_PATH)) return null;
    const st = fs.statSync(TRHUB_PROVSTAT_PATH);
    if (trHubProvStatCache.mtimeMs === st.mtimeMs && trHubProvStatCache.data) return trHubProvStatCache.data;
    const parsed = JSON.parse(fs.readFileSync(TRHUB_PROVSTAT_PATH, "utf8"));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      trHubProvStatCache = { mtimeMs: st.mtimeMs, data: parsed };
      return parsed;
    }
  } catch {}
  return null;
}
function classifyProviderHealth(entry, now = Date.now()) {
  if (!entry || typeof entry !== "object") return null;
  const cooldownUntil = Number(entry.cooldownUntil || 0) || 0;
  const coolingDown = cooldownUntil > now;
  const cooldownSec = coolingDown ? Math.max(1, Math.ceil((cooldownUntil - now) / 1000)) : 0;
  const avgMs = Math.max(0, Math.round(Number(entry.avgMs || 0) || 0));
  const lastMs = Math.max(0, Math.round(Number(entry.lastMs || 0) || 0));
  const runs = Math.max(0, Number(entry.runs || 0) || 0);
  const hits = Math.max(0, Number(entry.hits || 0) || 0);
  const timeouts = Math.max(0, Number(entry.timeouts || 0) || 0);
  const timeoutStreak = Math.max(0, Number(entry.timeoutStreak || 0) || 0);
  const fails = Math.max(0, Number(entry.fails || 0) || 0);
  if (!coolingDown && runs === 0 && fails === 0) return null;
  let status = "ok";
  if (coolingDown) status = "cooldown";
  else if (fails >= 2 || timeoutStreak >= 2 || (runs >= 3 && hits === 0 && (timeouts >= 2 || fails >= 1))) status = "fail";
  else if (avgMs >= 3500 || timeoutStreak === 1) status = "slow";
  else if (avgMs > 0 && avgMs <= 1200) status = "fast";
  else status = "ok";
  return {
    status,
    avgMs,
    lastMs: lastMs || avgMs,
    runs,
    hits,
    timeouts,
    fails,
    cooldownSec,
    lastAt: Number(entry.lastAt || 0) || 0,
    ...(entry.lastError ? { lastError: String(entry.lastError).slice(0, 80) } : {}),
  };
}
function buildProviderHealthSnapshot(opts = {}) {
  const now = Number(opts.now) || Date.now();
  const providersMap = {};
  const reposAgg = {};
  const addRepoAgg = (repoId, st) => {
    if (!repoId || !st) return;
    const cur = reposAgg[repoId] || { measured: 0, fast: 0, ok: 0, slow: 0, fail: 0, cooldown: 0, sumMs: 0, msCount: 0 };
    cur.measured++;
    if (st.status === "fast") cur.fast++;
    else if (st.status === "ok") cur.ok++;
    else if (st.status === "slow") cur.slow++;
    else if (st.status === "cooldown") cur.cooldown++;
    else cur.fail++;
    if (st.avgMs > 0) { cur.sumMs += st.avgMs; cur.msCount++; }
    reposAgg[repoId] = cur;
  };
  const provRepoLookup = new Map();
  const allLoaded = [
    ...(Array.isArray(providers) ? providers : []),
    ...getCustomStremioProviders(),
  ];
  for (const p of allLoaded) {
    if (!p || !p.meta || p.meta.id === "trhub") continue;
    const cb = String(p.meta.id || p.meta.name || "").toLowerCase();
    const sl = slugRepo(p.meta.id || p.meta.name);
    const nmSl = slugRepo(p.meta.name);
    if (cb && p._repoId) provRepoLookup.set(cb, p._repoId);
    if (sl && p._repoId) provRepoLookup.set(sl, p._repoId);
    if (nmSl && p._repoId) provRepoLookup.set(nmSl, p._repoId);
  }
  const seenCb = new Set([...providerPerf.keys(), ...providerHealth.keys()]);
  for (const cbId of seenCb) {
    if (!cbId || cbId === "trhub") continue;
    const pf = providerPerf.get(cbId) || {};
    const hl = providerHealth.get(cbId) || {};
    const st = classifyProviderHealth({
      avgMs: pf.avgMs || 0,
      lastMs: pf.lastMs || 0,
      runs: pf.runs || 0,
      hits: pf.hits || 0,
      timeouts: pf.timeouts || 0,
      timeoutStreak: pf.timeoutStreak || 0,
      fails: hl.fails || 0,
      cooldownUntil: hl.cooldownUntil || 0,
      lastAt: Math.max(Number(pf.lastAt || 0), Number(hl.lastFailAt || 0)),
      lastError: hl.lastError || "",
    }, now);
    if (!st) continue;
    const pid = "p:" + slugRepo(cbId);
    providersMap[pid] = st;
    const rid = provRepoLookup.get(cbId) || provRepoLookup.get(slugRepo(cbId)) || "";
    if (rid) addRepoAgg(rid, st);
  }
  const trStats = opts.trHubStats !== undefined ? opts.trHubStats : readTrHubProvStatCached();
  if (trStats && typeof trStats === "object") {
    for (const [rawName, val] of Object.entries(trStats)) {
      if (!val || typeof val !== "object") continue;
      const sl = slugRepo(rawName);
      if (!sl) continue;
      const st = classifyProviderHealth({
        avgMs: Number(val.ms || 0) || 0,
        lastMs: Number(val.ms || 0) || 0,
        runs: Number(val.runs || 0) || 0,
        hits: Number(val.hits || 0) || 0,
        fails: Number(val.fail || 0) || 0,
        cooldownUntil: Number(val.until || 0) || 0,
        lastAt: Number(val.last0 || 0) || 0,
      }, now);
      if (!st) continue;
      providersMap["tr_cs3:" + sl] = st;
      providersMap["tr_nuvio:" + sl] = st;
    }
    if (trHubGroupsCache && trHubGroupsCache.v) {
      const tg = trHubGroupsCache.v;
      for (const grp of [...(tg.cs3Repos || []), ...(tg.nuvioRepos || [])]) {
        if (!grp || !grp.id || !Array.isArray(grp.items)) continue;
        for (const it of grp.items) {
          const st = providersMap[it.id];
          if (st) addRepoAgg(grp.id, st);
        }
      }
    }
  }
  const repos = {};
  for (const [rid, agg] of Object.entries(reposAgg)) {
    repos[rid] = {
      measured: agg.measured,
      fast: agg.fast,
      ok: agg.ok,
      slow: agg.slow,
      fail: agg.fail,
      cooldown: agg.cooldown,
      avgMs: agg.msCount > 0 ? Math.round(agg.sumMs / agg.msCount) : 0,
    };
  }
  const torrents = (torrentMgr && typeof torrentMgr.getSourceHealth === "function")
    ? torrentMgr.getSourceHealth()
    : {};
  return { ok: true, ts: now, providers: providersMap, repos, torrents };
}
const COLD_TIER0_4K_EN_RE = /^(?:4khdhub|st111477|111477|movienerds|arrowtv|framextv|rivo|moviesdrive|uhdmovies|hdhub4u|streamflix|cineruv)$/i;
const COLD_TIER1_EN_RE = /^(?:4khdhub|st111477|111477|movienerds|arrowtv|framextv|rivo|moviesdrive|uhdmovies|hdhub4u|streamflix|cineruv|desiflix|zxcstream|vaplayer|dahmermovies|persianstremio|multimovies|rive)$/i;
const COLD_PRIORITY_EN_RE = /^(?:thugtv|purstream|cno|framextv|ds-q62|q62|nuvio-filmmodu|nuvio-faselhd|filmehd|castle|castletv|321movies|wiosinema-xpass|wiosinema-filmmakinesi)$/i;
function isColdTier04kEn(p) {
  if (p && p._isCustomStremio) return true;
  const cbId = String(p?.meta?.id || p?.meta?.name || '').toLowerCase();
  const nm = String(p?.meta?.name || '').toLowerCase().trim();
  return COLD_TIER0_4K_EN_RE.test(cbId) || COLD_TIER0_4K_EN_RE.test(nm);
}
function isColdTier1En(p) {
  const cbId = String(p?.meta?.id || p?.meta?.name || '').toLowerCase();
  const nm = String(p?.meta?.name || '').toLowerCase().trim();
  return COLD_TIER1_EN_RE.test(cbId) || COLD_TIER1_EN_RE.test(nm);
}
function isColdPriorityEn(p) {
  const cbId = String(p?.meta?.id || p?.meta?.name || '').toLowerCase();
  const nm = String(p?.meta?.name || '').toLowerCase().trim();
  return COLD_PRIORITY_EN_RE.test(cbId) || COLD_PRIORITY_EN_RE.test(nm);
}
function providerPriorityScore(p) {
  const cbId = String(p?.meta?.id || p?.meta?.name || '').toLowerCase();
  if (cbId === 'trhub') return -1e9;
  const st = providerPerf.get(cbId);
  const is4kHub = cbId === '4khdhub' || String(p?.meta?.name || '').toLowerCase().trim() === '4khdhub';
  const tier0 = isColdTier04kEn(p);
  const tier1 = tier0 || isColdTier1En(p);
  const prio = !tier1 && isColdPriorityEn(p);
  if (!st || st.runs === 0) {
    if (is4kHub) return -320;
    if (tier0) return -280;
    if (tier1) return -200;
    if (prio) return -60;
    const ls = scraperLangs(p?.meta);
    if (ls.length > 0 && ls[0] !== 'en') return 30;
    return 0;
  }
  if (st.hits > 0) {
    const hitRate = st.hits / st.runs;
    const rate4k = (st.hits4k || 0) / st.runs;
    const bonus4k = (st.hits4k || 0) > 0 ? Math.min(320, 180 + rate4k * 140) : 0;
    const msPenalty = Math.min(20000, st.avgMs || 0) / 20000;
    const toStreak = st.timeoutStreak || 0;
    if (toStreak >= 3 && st.emptyStreak >= 3) {
      return 200 + Math.min(toStreak, 20) * 120 + Math.min(st.emptyStreak, 50) * 20 + Math.min(20000, st.avgMs || 0) / 1000;
    }
    return -1000 - hitRate * 500 - bonus4k + msPenalty * 120 + Math.min(st.emptyStreak, 10) * 15 + Math.min(toStreak, 10) * 110;
  }
  const toStreak = st.timeoutStreak || 0;
  if (toStreak >= 2) {
    return 220 + Math.min(toStreak, 20) * 140 + Math.min(st.emptyStreak, 50) * 20 + Math.min(20000, st.avgMs || 0) / 1000;
  }
  if (tier0 && st.emptyStreak <= 4) {
    return (is4kHub ? -260 : -220) + st.emptyStreak * 35;
  }
  if (tier1 && st.emptyStreak <= 4) {
    return -180 + st.emptyStreak * 35;
  }
  if (prio && st.emptyStreak <= 2) {
    return -40 + st.emptyStreak * 20;
  }
  return 100 + Math.min(st.emptyStreak, 50) * 20 + Math.min(toStreak, 20) * 120 + Math.min(20000, st.avgMs || 0) / 1000;
}
// One counter per title, shared by every running scan of it: it does not matter which site or hub a source came from.
const sourceTargets = new Map();
const TARGET_LINGER_MS = 30000;
const TARGET_GRACE_MS = 4000;
const TARGET_MIN_SITES = 3; // the first links are often dead
function matchesStopRule(s, rule) {
  const mm = s._mediaMeta || {};
  const res = s._realRes || detectResolution(s.name) || detectResolution(s.title);
  if (rule.qual && !((RES_RANK[res] ?? 9) <= RES_RANK[rule.qual])) return false;
  if (rule.lang === "any") {
    if (!["dub", "sub"].some(lang => matchesStopRule(s, { ...rule, qual: "", lang }))) return false;
  } else if (rule.lang) {
    const found = rule.lang === "dub" ? s._audioLangs : s._subLangs;
    if (Array.isArray(found) && found.length) {
      if (!found.some(c => rule.langBases.includes(baseLangOf(c)))) return false;
    } else {
      // The file does not name its languages, only the label is left.
      const names = Object.entries(getCodeToEnMap()).filter(([c]) => rule.langBases.includes(baseLangOf(c))).map(([, n]) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
      const re = rule.lang === "dub" ? new RegExp("\\b(?:" + names + ")\\b(?!\\s+Sub)", "i") : new RegExp("\\b(?:" + names + ")\\s+Sub\\b", "i");
      if (!names || !re.test(String(s.name || ""))) return false;
    }
  }
  if (rule.video) {
    const isDv = Boolean(mm.dv) || /^DV/i.test(String(mm.hdr || ""));
    if (rule.video === "dv" ? !isDv : !(isDv || (mm.hdr && !/^sdr$/i.test(String(mm.hdr))))) return false;
  }
  if (rule.audio === "atmos" ? mm.acodec !== "Atmos" : rule.audio && !(parseFloat(mm.channels) >= parseFloat(rule.audio))) return false;
  return !rule.mbps || s._kbps >= rule.mbps * 1000;
}
// Labels are often wrong, so a source counts only after its file or playlist was read.
// Returns the source with what was really found in it, or null.
async function checkStopCandidate(cand, rule, isTv) {
  const s = { ...cand };
  const m = await probeOneStreamMetric(s, isTv);
  if (m.isDead || !m.latencyMs) return null;
  s._kbps = m.kbps;
  if (m.res) applyVerifiedResolution(s, m.res);
  if (rule.qual && m.res && RES_RANK[m.res] > RES_RANK[rule.qual]) return null;
  s._mediaMeta = m.mediaMeta;
  s._audioLangs = m.audioLangs;
  s._subLangs = m.subLangs;
  let durationSec = m.durationSec;
  const langKnown = !rule.lang || (rule.lang === "dub" ? m.audioLangs : m.subLangs)?.length;
  const metaKnown = (!rule.video || m.mediaMeta?.hdr) && (!rule.audio || (m.mediaMeta?.acodec && m.mediaMeta?.channels));
  if (!m.res || !langKnown || !metaKnown || (rule.mbps && !m.kbps)) {
    const info = await probeStreamVideoInfo(s);
    if (!info.res && !info.mediaMeta?.vcodec) return null;
    if (info.res && !m.res) applyVerifiedResolution(s, info.res);
    if (info.kbps) s._kbps = Math.max(info.kbps, s._kbps || 0);
    s._mediaMeta = mergeMediaMeta(s._mediaMeta, info.mediaMeta);
    if (info.audioLangs?.length) s._audioLangs = info.audioLangs;
    if (info.subLangs?.length) s._subLangs = info.subLangs;
    durationSec = info.durationSec || durationSec;
  }
  if (durationSec > 0 && durationSec < (isTv ? 240 : 1200)) return null; // trailer or placeholder
  const res = s._realRes || detectResolution(s.name) || detectResolution(s.title);
  return isStreamCompatAllowed(s, rule.allowCfg) && (!res || isQualAllowed(res, rule.allowCfg)) ? s : null;
}
function joinSourceTarget(mediaKey, rule, isTv, check = checkStopCandidate) {
  const key = mediaKey + "|" + rule.key;
  const plan = (groups) => groups.map(g => ({ rule: g, sites: new Set() }));
  const full = (list) => list.length > 0 && list.every(g => g.sites.size >= g.rule.count);
  let tg = sourceTargets.get(key);
  if (!tg) {
    tg = { refs: 0, met: false, groups: plan(rule.groups || [rule]), relaxed: plan(rule.relaxed || []), relaxNow: false, relaxTimer: null, lingerTimer: null, siteChecks: new Map(), seen: new Set(), queue: [], active: 0, checked: 0, listeners: new Set(), t0: Date.now() };
    sourceTargets.set(key, tg);
    if (tg.relaxed.length) tg.relaxTimer = setTimeout(() => { tg.relaxNow = true; settle(); }, rule.relaxMs);
  }
  tg.refs++;
  clearTimeout(tg.lingerTimer);
  const siteOf = (s) => String(s._provider || extractProviderName(s) || "_").toLowerCase();
  const maxActive = IS_TERMUX ? 2 : IS_LOW_MEM ? 3 : 6;
  const maxChecks = IS_LOW_MEM ? 30 : 60;
  const settle = () => {
    if (tg.met) return;
    const done = full(tg.groups) ? tg.groups : tg.relaxNow && full(tg.relaxed) ? tg.relaxed : null;
    if (!done) return;
    tg.met = true;
    tg.queue.length = 0;
    clearTimeout(tg.relaxTimer);
    console.log("  [TARGET] " + mediaKey + " " + rule.key + (done === tg.relaxed ? " (relaxed)" : "") + " met in " + ((Date.now() - tg.t0) / 1000).toFixed(1) + "s: " + [...new Set(done.flatMap(g => [...g.sites]))].join(", "));
    for (const fn of [...tg.listeners]) fn();
  };
  const pump = () => {
    while (!tg.met && tg.active < maxActive && tg.checked < maxChecks && tg.queue.length) {
      const s = tg.queue.shift();
      const site = siteOf(s);
      if (tg.groups.every(g => g.sites.has(site))) continue;
      const siteChecks = tg.siteChecks.get(site) || 0;
      if (rule.auto && siteChecks >= 3) continue;
      tg.siteChecks.set(site, siteChecks + 1);
      tg.active++;
      tg.checked++;
      check(s, rule, isTv).catch(() => null).then((checked) => {
        tg.active--;
        if (checked) for (const g of [...tg.groups, ...tg.relaxed]) if (matchesStopRule(checked, g.rule)) g.sites.add(site);
        settle();
        pump();
      });
    }
  };
  let onMetFn = null;
  return {
    offer(streams) {
      if (tg.met) return;
      for (const s of streams) {
        const url = canonicalizeStreamUrl(s.url);
        if (tg.seen.has(url) || isBlacklisted(mediaKey, s)) continue;
        tg.seen.add(url);
        const res = detectResolution(s.name) || detectResolution(s.title);
        if (res && (!isQualAllowed(res, rule.allowCfg) || (rule.qual && !(RES_RANK[res] <= RES_RANK[rule.qual])))) continue;
        // Most promising label first.
        s._stopHint = (rule.video && !videoHdrScore(s) ? 1 : 0) - 2 * tg.groups.filter(g => matchesStopRule(s, { ...g.rule, video: "", audio: "", mbps: 0 })).length;
        tg.queue.push(s);
      }
      tg.queue.sort((a, b) => a._stopHint - b._stopHint);
      pump();
    },
    // No 4K release exists: the usual quality is the best there is.
    skipBest() {
      if (tg.met || !tg.relaxed.length || tg.groups[0] === tg.relaxed[0]) return;
      tg.groups[0] = tg.relaxed[0];
      console.log("  [TARGET] " + mediaKey + " no 4K release, not waiting for it");
      settle();
    },
    onMet(fn) {
      onMetFn = fn;
      if (tg.met) fn(); else tg.listeners.add(fn);
    },
    leave() {
      tg.listeners.delete(onMetFn);
      if (--tg.refs > 0) return;
      const drop = () => {
        clearTimeout(tg.relaxTimer);
        tg.queue.length = 0;
        if (sourceTargets.get(key) === tg) sourceTargets.delete(key);
      };
      if (tg.met) { drop(); return; }
      // A cached scan can finish before the next language starts: its sources must still count there.
      tg.lingerTimer = setTimeout(drop, TARGET_LINGER_MS);
      tg.lingerTimer.unref?.();
    },
  };
}
// Many titles never got a 4K release. JustWatch lists in which quality the legal platforms offer a title, so the
// automatic condition does not wait for 4K in vain. Asked while the scan runs. Without an answer it waits as before.
const release4kCache = new Map();
const release4kInflight = new Map();
const JUSTWATCH_OFFERS = ["US", "GB", "DE", "TR"].map(c => c + ":offers(country:" + c + ",platform:WEB){presentationType}").join(" ");
// nodes: the title, or the season and the episode. true/false, or null when no platform lists it at all.
function judge4kOffers(nodes) {
  const offers = (nodes || []).filter(Boolean).flatMap(n => Object.values(n).filter(Array.isArray).flat()).filter(o => o && o.presentationType);
  if (!offers.length) return null;
  return offers.some(o => o.presentationType === "_4K");
}
async function askJustWatch(query, variables, signal) {
  const { res } = await safeFetch("https://apis.justwatch.com/graphql", {
    method: "POST", signal,
    headers: { "Content-Type": "application/json", "User-Agent": "Mozilla/5.0" },
    body: JSON.stringify({ query, variables }),
  });
  if (!res.ok) { try { await res.body?.cancel(); } catch {} throw new Error("JustWatch HTTP " + res.status); }
  const out = JSON.parse((await readResponseBuf(res, 2 * 1024 * 1024)).toString("utf8"));
  if (out.errors || !out.data) throw new Error("JustWatch query failed");
  return out.data;
}
async function has4kRelease(title, imdbId, isTv, season, episode, ask = askJustWatch) {
  if (!title || !/^tt\d+$/.test(String(imdbId || ""))) return null;
  const se = Number(season) || 1, ep = Number(episode) || 1;
  const key = isTv ? imdbId + ":" + se + ":" + ep : imdbId;
  const hit = release4kCache.get(key);
  if (hit && Date.now() - hit.t < 12 * 60 * 60 * 1000) return hit.v;
  return singleflight(release4kInflight, key, async () => {
    try {
      const signal = AbortSignal.timeout(4000);
      const found = await ask("query($q:String!){popularTitles(country:US,first:5,filter:{searchQuery:$q}){edges{node{id content(country:US,language:\"en\"){externalIds{imdbId}}}}}}", { q: String(title) }, signal);
      const id = (found.popularTitles?.edges || []).map(e => e.node).find(n => n?.content?.externalIds?.imdbId === imdbId)?.id;
      if (!id) return null;
      let nodes;
      if (!isTv) {
        nodes = [(await ask("query($id:ID!){node(id:$id){... on Movie{" + JUSTWATCH_OFFERS + "}}}", { id }, signal)).node];
      } else {
        const show = (await ask("query($id:ID!){node(id:$id){... on Show{seasons{id content(country:US,language:\"en\"){seasonNumber}}}}}", { id }, signal)).node;
        const seasonId = (show?.seasons || []).find(s => s.content?.seasonNumber === se)?.id;
        if (!seasonId) return null;
        const s = (await ask("query($id:ID!){node(id:$id){... on Season{" + JUSTWATCH_OFFERS + " episodes{content(country:US,language:\"en\"){episodeNumber} US:offers(country:US,platform:WEB){presentationType}}}}}", { id: seasonId }, signal)).node;
        const { episodes, ...seasonOffers } = s || {};
        nodes = [seasonOffers, (episodes || []).find(e => e.content?.episodeNumber === ep)];
      }
      const v = judge4kOffers(nodes);
      if (v !== null) { release4kCache.set(key, { t: Date.now(), v }); capMap(release4kCache, 500); }
      return v;
    } catch { return null; }
  });
}
async function getStreams(type, id, langs = ["en", "tr"], timeoutSec = DEFAULT_TIMEOUT_SEC, disabledRepos = [], disabledProvs = [], runOpts = null) {
  const { tmdbId, mediaType, season, episode } = parseId(type, id);
  const info = await getTmdbInfo(tmdbId, mediaType);
  const effectiveTmdbId = info.tmdbId || tmdbId;
  const effectiveType = info.mediaType;
  const requestedTitle = info.title;
  const expectedDurPromise = getTmdbExpectedDurationSec(effectiveTmdbId, effectiveType, season, episode).catch(() => null);
  const isNonAnimation = info.isAnimation === false;
  const isNativeTurkish = info.originalLang === 'tr';
  const offSet = new Set((disabledRepos || []).map(s => String(s || "").toLowerCase()));
  const offPSet = new Set((disabledProvs || []).map(s => String(s || "").toLowerCase()));
  const offTrNuvioIds = [...offSet].filter(k => k.startsWith("tr_nuvio_"));
  const offTrCs3Ids = [...offSet].filter(k => k.startsWith("tr_cs3_"));
  const trGroups = langs.includes("tr") && (offSet.has("tr_cs3") || offSet.has("tr_nuvio") || offTrNuvioIds.length || offTrCs3Ids.length || offPSet.size) ? await fetchTrHubGroups() : null;
  const deadlineAt = Number.isFinite(runOpts?.deadlineAt) ? runOpts.deadlineAt : null;
  const langProviders = await getProvidersForLangs(langs, disabledRepos, { includeCustomStremio: runOpts?.includeCustomStremio, deadlineAt: deadlineAt && deadlineAt - HUB_MIN_SCRAPE_MS });
  const activeProviders = langProviders.filter(p => {
    if (p.meta?.id === "trhub") {
      if (offSet.has("tr_trhub") || (offSet.has("tr_cs3") && offSet.has("tr_nuvio"))) return false;
      return true;
    }
    const cbId = String(p.meta?.id || p.meta?.name || "").toLowerCase();
    if (isProviderCoolingDown(cbId)) return false;
    if (isNonAnimation && (isAnimeOnlyProvider(p.meta?.id) || isAnimeOnlyProvider(p.meta?.name))) return false;
    const rid = p._repoId || (p.meta?.id === "trhub" ? "tr_trhub" : (/persian/i.test(String(p.meta?.name || "")) ? "fa_persian" : (/kisskh/i.test(String(p.meta?.name || "")) ? "th_kisskh" : "")));
    if (rid && offSet.has(rid)) return false;
    if (p._repoIds && p._repoIds.size) {
      for (const r of p._repoIds) if (offSet.has(r)) return false;
    }
    if (offPSet.size) {
      const pid = "p:" + slugRepo(p.meta?.id || p.meta?.name);
      const pnm = "p:" + slugRepo(p.meta?.name);
      if (offPSet.has(pid) || offPSet.has(pnm)) return false;
    }
    return true;
  });
  const fastMode = !!runOpts?.fast;
  const rawTimeoutMs = Math.max(fastMode ? 7000 : 10000, Math.min(NUVIO_MAX_SCRAPE_SEC * 1000, (parseInt(timeoutSec, 10) || DEFAULT_TIMEOUT_SEC) * 1000));
  const isOnlyTrHub = activeProviders.length === 1 && activeProviders[0].meta?.id === "trhub";
  const trFloorMs = Math.max(rawTimeoutMs, 15000);
  const wantedTimeoutMs = isOnlyTrHub ? (fastMode ? Math.min(Math.max(rawTimeoutMs + 1500, 9000), 10500) : trFloorMs) : rawTimeoutMs;
  const baseTimeoutMs = deadlineAt ? Math.min(wantedTimeoutMs, Math.max(3000, deadlineAt - Date.now())) : wantedTimeoutMs;
  runOpts?.onScrapeBudget?.(Boolean(langProviders._partial) || baseTimeoutMs < wantedTimeoutMs);
  console.log(`🔍  ${mediaType} | ${tmdbId} | S${season??'-'}E${episode??'-'} | [${langs.join(",")}] | ${activeProviders.length} providers | to=${Math.round(baseTimeoutMs/1000)}s`);

  activeProviders.sort((a, b) => providerPriorityScore(a) - providerPriorityScore(b));
  const mediaKey = effectiveType + '|' + effectiveTmdbId + ':' + (season || '') + ':' + (episode || '');
  const waveKey = langKey(langs);
  let waveEntry = null;
  const removeWaveEntry = () => {
    if (!waveEntry) return;
    const waveSet = activeLangWaves.get(waveKey);
    if (waveSet) {
      waveSet.delete(waveEntry);
      if (waveSet.size === 0) activeLangWaves.delete(waveKey);
    }
  };

  const singleHub = (Array.isArray(langs) && langs.length === 1) ? String(langs[0]).toLowerCase() : null;
  const CODE_TO_EN = Object.assign({ tr: "Turkish" }, Object.fromEntries(LANGS.map(l => [l[2], l[0]])));
  const reqTitleNorm = requestedTitle ? String(requestedTitle).trim() : "";
  // Raw provider results -> labelled streams, without wrong titles, episodes and languages.
  const toStreams = (provObj, items) => {
    const streams = [];
    for (const s of (items || [])) {
      if (!s?.url || isTorrentStream(s)) continue;
      const providerName = provObj.meta.name;
      const rawName = s.name || providerName;
      if (effectiveType === 'tv' && (/^sinemacx$/i.test(providerName) || (s._fromTrHub && /\bsinemacx\b/i.test(rawName)))) continue;
      if (isNonAnimation && (isAnimeOnlyProvider(provObj.meta?.id) || isAnimeOnlyProvider(providerName) || (s._fromTrHub && isAnimeOnlyProvider(rawName)))) continue;
      const rawTitle = [s.title, s.quality, s.size].filter(Boolean).join(' · ') || '';
      if (isLiveStream(s, rawName, rawTitle)) continue;
      if (s._fromTrHub && (offPSet.size || offSet.has("tr_cs3") || offSet.has("tr_nuvio") || offTrNuvioIds.length || offTrCs3Ids.length)) {
        const pSlug = slugRepo(rawName);
        if (offPSet.has("tr_cs3:" + pSlug) || offPSet.has("tr_nuvio:" + pSlug) || offPSet.has("p:" + pSlug)) continue;
        if (trGroups) {
          if (offSet.has("tr_cs3") && trGroups.cs3Set.has(pSlug) && !trGroups.nuvioSet.has(pSlug)) continue;
          if (offSet.has("tr_nuvio") && trGroups.nuvioSet.has(pSlug) && !trGroups.cs3Set.has(pSlug)) continue;
          if (offTrNuvioIds.length && !trGroups.cs3Set.has(pSlug)) {
            const inOffRepo = (trGroups.nuvioRepos || []).some(nr => offSet.has(nr.id) && nr.slugSet.has(pSlug));
            const inOnRepo = (trGroups.nuvioRepos || []).some(nr => !offSet.has(nr.id) && nr.slugSet.has(pSlug));
            if (inOffRepo && !inOnRepo) continue;
          }
          if (offTrCs3Ids.length && !trGroups.nuvioSet.has(pSlug)) {
            const inOffCs = (trGroups.cs3Repos || []).some(cr => offSet.has(cr.id) && cr.slugSet.has(pSlug));
            const inOnCs = (trGroups.cs3Repos || []).some(cr => !offSet.has(cr.id) && cr.slugSet.has(pSlug));
            if (inOffCs && !inOnCs) continue;
          }
        }
      }
      const rawText = `${rawName} ${rawTitle} ${s.quality || ''}`;
      const haystack = `${rawText} ${s.url || ''}`;
      const titleMatch = matchesTitle(haystack, requestedTitle);
      const trustedProvider = !!s._fromTrHub || !!provObj._langCode || (effectiveType === 'tv' && TRUSTED_TR_PROVIDERS.has(providerName));
      if (!trustedProvider && !titleMatch) continue;
      if (s.rawTitle && requestedTitle && hasConflictingRawTitle(s.rawTitle, requestedTitle)) continue;
      if (effectiveType === 'tv' && hasWrongEpisodeTag({ name: rawName, title: rawTitle, description: s.description, url: s.url }, season, episode)) continue;
      const resolution = detectResolutionFromUrl(s.url) || detectResolution(rawText);
      if (resolution && !ALLOWED_RES.has(resolution)) continue;
      if (/\b(hdcam|camrip|cam|telesync|hdts|screener|dvdscr)\b/i.test(rawText)) continue;
      const isTrProv = !!s._fromTrHub || provObj.meta?.id === 'trhub' || TRUSTED_TR_PROVIDERS.has(providerName);
      const provLang = isTrProv ? 'tr' : (provObj._langCode || singleHub || 'en');
      // Strip requested movie/series title and subtitle phrases before detecting audio language
      let langScan = rawText;
      if (reqTitleNorm && reqTitleNorm.length >= 3) {
        const escTitle = reqTitleNorm.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        langScan = langScan.replace(new RegExp(escTitle, "gi"), " ");
      }
      langScan = langScan.replace(/\b[a-z]{2,15}\s+(?:subtitles?|subs?|subbed|altyaz[i\u0131])\b/gi, " ").replace(/\b(?:subtitles?|subs?)\s*[:\-]?\s*[a-z]{2,15}\b/gi, " ");
      const isSub = /(altyaz|subtitle|\bsubs?\b|\bsub\s*tr|\bsubbed\b|\bvostfr\b)/i.test(rawText);
      let decUrl = ""; try { decUrl = decodeURIComponent(String(s.url || "")); } catch { decUrl = String(s.url || ""); }
      const fullScan = rawText + " " + decUrl;
      const isForeignRip = /\b(esub|eng\s*sub|english\s*sub|hindi|tamil|telugu|dual\s*audio|4khdhub|hdhub4u|mkvcinemas|vegamovies)\b/i.test(fullScan) && !/(dublaj|altyaz|turkish|t\u00fcrk\u00e7e|turkce|\btr\b)/i.test(fullScan);
      const isGenericDub = /(dublaj|dubbed|\bdub\b)/i.test(langScan);
      const isLangDub = (provLang === 'fr' && /\b(vf|vff|vfq)\b/i.test(langScan)) || (provLang === 'pt' && /\bdublado\b/i.test(langScan)) || (provLang === 'es' && /\b(latino|castellano)\b/i.test(langScan)) || (provLang === 'pl' && /\blektor\b/i.test(langScan));
      const isDub = isGenericDub || isLangDub;
      const mentionsTr = /(\btr\b|turkish|t\u00fcrk\u00e7e|turkce|\u{1F1F9}\u{1F1F7})/iu.test(langScan);
      const detected = detectLang(langScan);
      let langTag = '';
      if (provLang === 'tr') {
        if (/\b(vf|vff|vfq|vostfr|cpasmal|purstream|movix|wiflix|swiftflow|cinecalidad)\b/i.test(rawText) && !mentionsTr && !/(dublaj|altyaz)/i.test(rawText)) continue;
        if (isForeignRip) continue;
        const trTokenRe = /(\u{1F1F9}\u{1F1F7}|t[\u00fcu]rk[\u00e7c]e|turkish|\btr\b)/iu;
        const foreignAudioRe = /((?:^|[\s\u00b7\u2022|/(\[,;-])(?:[i\u0130\u0131]ngilizce|i\u0307ngilizce|english|almanca|german|frans[\u0131i]zca|french|[i\u0130\u0131]spanyolca|spanish|[i\u0130\u0131]talyanca|italian|rus[\u00e7c]a|russian|japonca|japanese|korece|korean|arap[\u00e7c]a|arabic|orijinal|original)(?=$|[\s\u00b7\u2022|/)\],;.-])|\u{1F1EC}\u{1F1E7}|\u{1F1FA}\u{1F1F8}|\u{1F1EB}\u{1F1F7}|\u{1F1E9}\u{1F1EA}|\u{1F1EA}\u{1F1F8}|\u{1F1EE}\u{1F1F9}|\u{1F1F7}\u{1F1FA}|\u{1F1EF}\u{1F1F5}|\u{1F1F0}\u{1F1F7})/iu;
        const sesMatch = /(?:^|[\s\u00b7\u2022|])Ses\s*:\s*([^\u2022|\n]+)/i.exec(rawText);
        const sesVal = sesMatch ? sesMatch[1].replace(/\s*\/\s*(?:\d{3,4}p|4k|uhd|fhd|hd)\b.*$/i, '').trim() : '';
        const subMatch = /(?:^|[\s\u00b7\u2022|])Altyaz[\u0131i]\s*:\s*([^\u2022|\n]+)/i.exec(rawText);
        const subVal = subMatch ? subMatch[1].replace(/\s*\/\s*(?:\d{3,4}p|4k|uhd|fhd|hd)\b.*$/i, '').trim() : '';
        const spkMatch = /\u{1F50A}\s*([^\s\u00b7\u2022|/()\n]+(?:\s+[^\s\u00b7\u2022|/()\n]+)?)/u.exec(rawText);
        const spkVal = spkMatch ? spkMatch[1].trim() : '';
        const hasExplicitTrAudio = isDub || (sesVal && trTokenRe.test(sesVal)) || (spkVal && trTokenRe.test(spkVal)) || /([\u00e7c]ift\s*ses|dual\s*ses)/i.test(rawText);
        const hasExplicitNonTrAudio = !hasExplicitTrAudio && (
          (sesVal && foreignAudioRe.test(sesVal)) ||
          (spkVal && foreignAudioRe.test(spkVal)) ||
          /\(\s*(?:[i\u0130\u0131]ngilizce|i\u0307ngilizce|english|almanca|frans[\u0131i]zca|[i\u0130\u0131]spanyolca|[i\u0130\u0131]talyanca|rus[\u00e7c]a|japonca|korece)(?:\s*,\s*[^)]+)?\s*\)/iu.test(rawText)
        );
        const hasExplicitNonTrSubOnly = !!(subVal && !trTokenRe.test(subVal));
        const effectiveIsSub = isSub && !hasExplicitNonTrSubOnly;
        if (hasExplicitNonTrAudio) {
          if (effectiveIsSub) langTag = 'Turkish Sub \u00b7 ';
          else continue;
        } else if (hasExplicitTrAudio) {
          langTag = 'Turkish Dub \u00b7 ';
        } else if (effectiveIsSub) {
          langTag = 'Turkish Sub \u00b7 ';
        } else if (hasExplicitNonTrSubOnly) {
          continue;
        }
        else langTag = isNativeTurkish ? 'Turkish \u00b7 ' : 'Turkish Sub \u00b7 ';
      } else if (provLang === 'en') {
        const mentionsEn = /\benglish\b|(?:\[|\(|\b)ENG(?:\]|\)|\b)/i.test(langScan) || /\bmulti\b/i.test(langScan);
        if (singleHub === 'en' && detected && detected[2] !== 'en' && !mentionsEn) continue;
        if (mentionsTr && titleMatch && !singleHub) langTag = isSub && !isDub ? 'Turkish Sub \u00b7 ' : (isDub ? 'Turkish Dub \u00b7 ' : 'Turkish \u00b7 ');
        else if (detected && detected[2] !== 'en' && !mentionsEn) langTag = detected[0] + (isDub ? ' Dub' : '') + ' \u00b7 ';
        else langTag = 'English' + (isDub ? ' Dub' : '') + ' \u00b7 ';
      } else {
        const hubLangName = CODE_TO_EN[provLang] || provLang.toUpperCase();
        const hubDef = LANGS.find(x => x[2] === provLang);
        const mentionsHub = hubDef ? hubDef[3].test(langScan) : false;
        if (singleHub === provLang && detected && detected[2] !== provLang && !mentionsHub) continue;
        if (isSub && !isDub) langTag = hubLangName + ' Sub \u00b7 ';
        else if (isDub) langTag = hubLangName + ' Dub \u00b7 ';
        else langTag = hubLangName + ' \u00b7 ';
      }
      const cleanName = cleanDisplayLabel(rawName, resolution, langTag);
      const displayTitle = cleanDisplayLabel(rawTitle || rawName, resolution, langTag);
      // Saglayici adinda kalan ve tespit edilen cozunurlukle celisen etiketleri temizle (or. URL 1080p iken "2160p HDHUB").
      // Aksi halde sonraki asamalar adi yeniden okuyup en yuksek etiketi (2160p) secerek karti yanlis kovaya koyuyordu.
      const stripConflictingRes = (txt) => {
        if (!resolution) return txt;
        return String(txt || "")
          .replace(/\b(?:4320p|2160p|1440p|1080p|720p|576p|480p|360p|240p|8k|4k|uhd|ultra\s*hd|2k|qhd)\b|\b(?:7680|3840|2560|1920|1280|854|640|426)[x\u00d7](?:4320|2160|1440|1080|720|480|360|240)\b/gi,
            (m) => (detectResolution(m) === resolution ? m : " "))
          .replace(/\(\s*\)|\[\s*\]/g, " ")
          .replace(/(?:\s*[\u00b7\u2022|]\s*){2,}/g, " \u00b7 ")
          .replace(/^\s*[\u00b7\u2022|\-]\s*|\s*[\u00b7\u2022|\-]\s*$/g, "")
          .replace(/\s{2,}/g, " ")
          .trim();
      };
      const cleanNameFixed = stripConflictingRes(cleanName) || cleanName;
      const displayTitleFixed = stripConflictingRes(displayTitle) || displayTitle;
      const stream = {
        _provider: provObj.meta?.id === 'trhub' ? (cleanProviderNameText(rawName) || providerName) : providerName,
        name  : resolution ? `${resolution} · ${langTag}${cleanNameFixed}` : `${langTag}${cleanNameFixed}`,
        title : `${langTag}${displayTitleFixed}`,
        description: `${langTag}${resolution ? resolution + ' · ' : ''}${displayTitleFixed}`,
        url   : s.url,
      };
      if (info.originalLang) stream._origLang = info.originalLang;
      if (s.headers && Object.keys(s.headers).length) {
        stream.behaviorHints = {
          notWebReady  : true,
          proxyHeaders : { request: s.headers },
        };
      }
      streams.push(stream);
    }
    return streams;
  };

  let results;
  let startedN = 0;
  let targetMet = false;
  const target = runOpts?.stopRule ? joinSourceTarget(type + '|' + id, runOpts.stopRule, effectiveType === 'tv', runOpts.stopCheck) : null;
  if (target && runOpts.stopRule.auto && runOpts.stopRule.groups[0].qual === '2160p') {
    has4kRelease(info.title, /^tt\d+$/.test(tmdbId) ? tmdbId : info.imdbId, effectiveType === 'tv', season, episode).then((has) => { if (has === false) target.skipBest(); });
  }
  const waveCleanEmpty = [];
  const liveDiags = new Array(activeProviders.length).fill(null);
  if (IS_LOW_MEM) {
    try { MUXER.abortStaleMuxSessions?.({ idleMs: 12000 }); } catch {}
  }
  try {
    results = await new Promise((resolveAll) => {
      const out = new Array(activeProviders.length).fill(null).map(() => ({ status: 'rejected', reason: new Error('timeout') }));
      if (!activeProviders.length) { resolveAll(out); return; }
      let settled = false;
      const ac = new AbortController();
      if (ENABLE_SUPERSEDE) {
        let waveSet = activeLangWaves.get(waveKey);
        if (waveSet) {
          for (const old of waveSet) {
            if (old && old.mediaKey !== mediaKey) {
              old.superseded = true;
              try { old.ac.abort(new Error('aborted: superseded')); } catch {}
            }
          }
        } else {
          waveSet = new Set();
          activeLangWaves.set(waveKey, waveSet);
        }
        waveEntry = { mediaKey, ac, superseded: false };
        waveSet.add(waveEntry);
      }
      let hardTimer = null;
      let graceTimer = null;
      const sitesFound = new Set();
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(hardTimer);
        clearTimeout(graceTimer);
        ac.signal.removeEventListener('abort', onWaveAbort);
        removeWaveEntry();
        resolveAll(out);
      };
      const onWaveAbort = () => finish();
      ac.signal.addEventListener('abort', onWaveAbort, { once: true });
      // Other scans may meet the condition before this one has much: give it a moment so its hub is not empty.
      const stopForTarget = () => {
        clearTimeout(graceTimer);
        if (settled) return;
        targetMet = true;
        ac.abort(new Error('aborted: target'));
      };
      target?.onMet(() => {
        if (sitesFound.size >= TARGET_MIN_SITES) stopForTarget();
        else graceTimer = setTimeout(stopForTarget, TARGET_GRACE_MS);
      });
      const offerToTarget = (p, items) => {
        const found = toStreams(p, items);
        if (!found.length) return;
        for (const s of found) sitesFound.add(s._provider);
        if (graceTimer && sitesFound.size >= TARGET_MIN_SITES) stopForTarget(); else target.offer(found);
      };
      if (!settled) hardTimer = setTimeout(() => { try { ac.abort(new Error('aborted: timeout')); } catch {} finish(); }, baseTimeoutMs);
      const scrapeDeadlineAt = Date.now() + baseTimeoutMs;
      const workerConc = (IS_TERMUX && fastMode) ? Math.min(MAX_PROV_CONC, 12) : MAX_PROV_CONC;
      let nextIdx = 0;
      const runWorker = async () => {
        while (!settled && !ac.signal.aborted) {
          if (Date.now() >= scrapeDeadlineAt) {
            try { ac.abort(new Error('aborted: timeout')); } catch {}
            break;
          }
          const idx = nextIdx++;
          if (idx >= activeProviders.length) break;
          const p = activeProviders[idx];
          const st = Array.isArray(p.meta?.supportedTypes) ? p.meta.supportedTypes.map(x => String(x).toLowerCase()) : null;
          if (st && st.length) {
            const okType = effectiveType === 'tv' ? (st.includes('tv') || st.includes('series') || st.includes('anime')) : st.includes('movie');
            if (!okType) { out[idx] = { status: 'fulfilled', value: [] }; continue; }
          }
          const cbId = String(p.meta?.id || p.meta?.name || '').toLowerCase();
          const provId = (p.meta?.id === 'trhub' && /^tt\d+$/i.test(String(tmdbId || ''))) ? tmdbId : effectiveTmdbId;
          const t0 = Date.now();
          // Kuyrukta bekleyen saglayicilar varken tek bir takilan/engelli site tum slotu kilitlemesin:
          // bilinen bos saglayici -> EMPTY_PROV_CAP_MS, soguk/hic bulmamis -> COLD_PROV_CAP_MS, daha once bulmus -> HIT_PROV_CAP_MS.
          const perf = providerPerf.get(cbId);
          const hasQueued = nextIdx < activeProviders.length;
          const remainingMs = scrapeDeadlineAt - Date.now();
          let provCapMs = 0;
          if (cbId !== 'trhub' && hasQueued) {
            const isT1 = isColdTier1En(p);
            if (isT1 && (!perf || perf.hits > 0 || perf.emptyStreak < 3)) provCapMs = TIER1_COLD_CAP_MS;
            else if (perf && perf.runs >= 1 && !perf.hits) provCapMs = EMPTY_PROV_CAP_MS;
            else if (!perf || !perf.hits) provCapMs = COLD_PROV_CAP_MS;
            else provCapMs = HIT_PROV_CAP_MS;
          }
          let provAc = null, capTimer = null;
          let provSignal = ac.signal, provDeadlineAt = scrapeDeadlineAt;
          if (provCapMs > 0 && remainingMs > provCapMs + 500) {
            provAc = new AbortController();
            provSignal = combineAbortSignals([ac.signal, provAc.signal]);
            provDeadlineAt = Date.now() + provCapMs;
          }
          startedN++;
          const provDiag = { stage: "init", host: "", fetches: 0, nodeFails: 0, curlOk: 0, curlFails: 0, lastErr: "" };
          liveDiags[idx] = provDiag;
          let hasPartial = false;
          // TR Hub answers once for all its sites, so it reports what it has so far.
          const onPartial = target ? (items) => {
            if (settled || !items.length) return;
            hasPartial = true;
            out[idx] = { status: 'fulfilled', value: items };
            offerToTarget(p, items);
          } : null;
          try {
            const callP = scrapeCtx.run(
              { signal: provSignal, deadlineAt: provDeadlineAt },
              () => p.getStreams(provId, effectiveType, effectiveType === 'tv' ? season : null, effectiveType === 'tv' ? episode : null, { timeoutMs: provCapMs > 0 && provAc ? provCapMs : baseTimeoutMs, rawTimeoutMs, isOnlyTrHub, imdbId: info.imdbId || null, signal: provSignal, diag: provDiag, onPartial })
            );
            let val;
            if (provAc) {
              Promise.resolve(callP).catch(() => {});
              val = await Promise.race([
                callP,
                new Promise((_, rej) => { capTimer = setTimeout(() => { const e = Object.assign(new Error('aborted: prov_cap'), { diag: { ...provDiag } }); try { provAc.abort(e); } catch {} rej(e); }, provCapMs); }),
              ]);
            } else {
              val = await callP;
            }
            const arr = Array.isArray(val) ? val : [];
            if (!ac.signal.aborted) {
              recordProviderSuccess(cbId);
              if (arr.length > 0) {
                const has4k = arr.some(s => {
                  const r = detectResolution(s?.name) || detectResolution(s?.title);
                  return r === '2160p' || r === '4320p';
                });
                recordProviderPerf(cbId, arr.length, Date.now() - t0, { hits4k: has4k ? 1 : 0, timedOut: false });
              }
              else waveCleanEmpty.push({ cbId, ms: Date.now() - t0 });
            }
            if (!settled && (arr.length || !hasPartial)) {
              out[idx] = { status: 'fulfilled', value: arr };
              if (target) offerToTarget(p, arr);
            }
          } catch (err) {
            const elapsed = Date.now() - t0;
            const wasSuperseded = !!(waveEntry && waveEntry.superseded);
            if (err && typeof err === "object" && !err.diag) { try { err.diag = { ...provDiag }; } catch {} }
            const isColdEvalStall = provDiag.fetches === 0 && (provDiag.stage === 'boot' || provDiag.stage === 'eval' || provDiag.stage === 'queue');
            const isTimeoutErr = /aborted|timeout/i.test(String(err?.message || ""));
            if (!ac.signal.aborted) {
              if (!isColdEvalStall) {
                recordProviderFailure(cbId, err);
                recordProviderPerf(cbId, 0, elapsed, { timedOut: isTimeoutErr });
              }
              if (err && !isTimeoutErr) {
                try { telemetry.recordProviderError(p.meta?.name || cbId, String(err.message || err)); } catch {}
              }
            } else if (!wasSuperseded && !targetMet && !isColdEvalStall && elapsed >= Math.min(5000, Math.floor(baseTimeoutMs * 0.5))) {
              // Dalga timeout olduysa (kullanici degistirmediyse) uzun sure takilan saglayiciyi arkaya at
              recordProviderPerf(cbId, 0, elapsed, { timedOut: true });
            }
            if (!settled && !hasPartial) out[idx] = { status: 'rejected', reason: err };
          } finally {
            if (capTimer) clearTimeout(capTimer);
          }
        }
      };
      const workerCount = Math.min(Math.max(1, workerConc), activeProviders.length);
      const workers = [];
      for (let w = 0; w < workerCount; w++) workers.push(runWorker());
      Promise.all(workers).then(() => finish(), () => finish());
    });
  } finally {
    removeWaveEntry();
    target?.leave();
  }

  const streams = [];
  let anyPartial = Boolean(langProviders._partial) || baseTimeoutMs < wantedTimeoutMs;
  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    if (r.status === 'rejected') continue;
    if (r.value && r.value._partial && !targetMet) anyPartial = true;
    streams.push(...toStreams(activeProviders[i], r.value));
  }

  // Stage-2 probing (probeOneStreamMetric / probeAll) resolves HLS resolution in a single fetch.
  if (streams.length > 0 && waveCleanEmpty.length > 0) {
    for (const item of waveCleanEmpty) recordProviderPerf(item.cbId, 0, item.ms);
  }
  console.log(`  → ${streams.length} stream(s) | providers started ${startedN}/${activeProviders.length}\n`);
  if (streams.length === 0 && !isOnlyTrHub && startedN > 0) {
    let okEmpty = 0, capTo = 0, waveTo = 0, errs = 0;
    const stageCounts = new Map();
    const errSamples = [];
    for (let i = 0; i < Math.min(startedN, results.length); i++) {
      const r = results[i];
      if (!r) continue;
      if (r.status === "fulfilled") { okEmpty++; continue; }
      const msg = String(r.reason?.message || r.reason || "");
      if (/prov_cap|empty_cap/.test(msg)) capTo++;
      else if (/timeout|aborted/.test(msg)) waveTo++;
      else {
        errs++;
        if (errSamples.length < 3) errSamples.push((activeProviders[i]?.meta?.id || "?") + ":" + msg.slice(0, 60));
      }
      const dg = r.reason?.diag || liveDiags[i];
      if (dg && dg.stage) {
        const key = dg.host ? (dg.stage + ":" + dg.host) : dg.stage;
        stageCounts.set(key, (stageCounts.get(key) || 0) + 1);
        if (dg.lastErr && errSamples.length < 3 && !errSamples.some(x => x.includes(dg.lastErr.slice(0, 25)))) {
          errSamples.push((activeProviders[i]?.meta?.id || "?") + ":" + dg.lastErr.slice(0, 60));
        }
      }
    }
    const topStuck = [...stageCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, v]) => k + "(" + v + ")").join(", ");
    console.log("  [DIAG] [" + langs.join(",") + "] empty=" + okEmpty + " cap=" + capTo + " to=" + waveTo + " err=" + errs + (topStuck ? " | stuck=" + topStuck : "") + (errSamples.length ? " | sample=" + errSamples.join(" ; ") : ""));
  }
  const rankResolution = (name) => {
    const r = detectResolution(name);
    return RES_RANK[r] ?? 9;
  };
  const langRank = (n) => /Turkish Sub/i.test(n) ? 1 : /\bTurkish\b/i.test(n) ? 0 : 2;
  const dubTie = (n) => /\bDub\b|Dublaj/i.test(n) ? 0 : /\bSub\b|Altyaz/i.test(n) ? 2 : 1;
  streams.sort((a, b) => {
    const d = langRank(a.name) - langRank(b.name);
    if (d !== 0) return d;
    const r = rankResolution(a.name) - rankResolution(b.name);
    if (r !== 0) return r;
    return dubTie(a.name) - dubTie(b.name);
  });
  const seen = new Set();
  const unique = streams.filter(s => {
    const key = tagOf(s.name) + '|' + langRank(s.name) + '|' + detectResolution(s.name);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  console.log('  -> after dedupe: ' + unique.length + '\n');
  unique.all = streams;
  const expectedDurSec = deadlineAt
    ? await raceWithTimeout(expectedDurPromise, Math.max(300, deadlineAt - Date.now()), null)
    : await expectedDurPromise;
  if (expectedDurSec > 60) unique._expectedDurationSec = expectedDurSec;
  if (info.originalLang) unique._origLang = info.originalLang;
  if (anyPartial) unique._partial = true;
  if (targetMet) unique._targetMet = true;
  if (waveEntry && waveEntry.superseded) unique._aborted = true;
  return unique;
}

// ─── HTTP server ──────────────────────────────────────────────────────────────
// Answers under /saved can contain the user's Debrid or RPDB key (it is part of the links those services return),
// so an ordinary website open in the same browser must not be able to read them. Apps and Stremio Web still can.
function isForeignWebsiteOrigin(rawOrigin) {
  const o = String(rawOrigin || '').trim();
  if (!o) return false;
  if (o === 'null') return true;
  let u;
  try { u = new URL(o); } catch { return true; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return false; // app shells such as tauri://
  const h = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (isLoopbackHostName(h) || h.endsWith('.localhost') || (net.isIP(h) && isPrivateOrLoopbackIp(h))) return false;
  return !/(?:^|\.)(?:strem\.io|stremio\.com)$/.test(h) && !getConfiguredPublicHosts().has(h);
}
function hasSecretsInConfig(cfg) {
  return Boolean(cfg && (cfg.torDebridKey || cfg.rpdb || Object.values(cfg.torOv || {}).some(o => o && o.debridKey)));
}
function json(res, status, data, opts = {}) {
  const hdrs = {
    'Content-Type'                : 'application/json; charset=utf-8',
    'Cache-Control'               : 'no-store, no-cache, must-revalidate',
    'X-Content-Type-Options'      : 'nosniff',
  };
  if (opts.cors !== false && !res._noCors) {
    hdrs['Access-Control-Allow-Origin']  = '*';
    hdrs['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
    hdrs['Access-Control-Allow-Headers'] = 'Content-Type';
  }
  if (opts.close) {
    hdrs['Connection'] = 'close';
  }
  res.writeHead(status, hdrs);
  res.end(JSON.stringify(data));
}
function adminJson(res, status, data, opts = {}) {
  return json(res, status, data, Object.assign({}, opts, { cors: false }));
}

// ---- Mega HLS master: single card, quality + audio selectable in player ----
const streamCache = new Map();
const inflightStreams = new Map();
// A request joining another caller's scrape keeps its own deadline.
function boundByDeadline(prom, deadlineAt) {
  if (!Number.isFinite(deadlineAt)) return prom;
  return raceWithTimeout(prom, Math.max(1, deadlineAt + 1000 - Date.now()), Object.assign([], { _partial: true }));
}
const DEADLINE_JOIN_SLACK_MS = 2000;
// A shortened scrape may only serve callers whose own deadline would shorten it about as much.
// `shared` is a running or cached scrape: its deadline and, once known, whether it was cut.
function canShareScrape(shared, deadlineAt) {
  if (!Number.isFinite(shared.deadlineAt)) return true;
  const mine = Number.isFinite(deadlineAt) ? deadlineAt : Infinity;
  if (shared.deadlineAt >= mine - DEADLINE_JOIN_SLACK_MS) return true;
  if (shared.cut !== null) return !shared.cut;
  // Providers are still loading: share only if a full scrape clearly fits before its deadline.
  return shared.deadlineAt - Date.now() >= Math.max(15000, shared.to * 1000) + DEADLINE_JOIN_SLACK_MS;
}
async function getStreamsCached(type, id, langs = ["en", "tr"], timeoutSec = DEFAULT_TIMEOUT_SEC, disabledRepos = [], disabledProvs = [], runOpts = null) {
  const offKey = [...new Set((disabledRepos || []).map(s => String(s || "").toLowerCase()))].sort().join(",");
  const offPKey = [...new Set((disabledProvs || []).map(s => String(s || "").toLowerCase()))].sort().join(",");
  const csKey = runOpts && runOpts.includeCustomStremio ? "|cs=1" : (runOpts && runOpts.includeCustomStremio === false ? "|cs=0" : "");
  const k = langKey(langs) + "|" + type + "|" + id + (offKey ? ("|off=" + offKey) : "") + (offPKey ? ("|offp=" + offPKey) : "") + csKey + (runOpts?.stopRule ? ("|stop=" + runOpts.stopRule.key) : "");
  const hit = streamCache.get(k);
  const wantTo = parseInt(timeoutSec, 10) || DEFAULT_TIMEOUT_SEC;
  const fastMode = !!runOpts?.fast;
  const hitTtl = hit?.partial ? 10000 : 600000;
  if (hit && Date.now() - hit.t < hitTtl && (hit.to || DEFAULT_TIMEOUT_SEC) >= wantTo && (!hit.fast || fastMode) && canShareScrape(hit, runOpts?.deadlineAt)) return hit.v;
  for (const entry of inflightStreams.values()) {
    if (entry.k === k && (!entry.fast || fastMode) && entry.to >= wantTo && (!fastMode || entry.to <= wantTo + 4) && canShareScrape(entry, runOpts?.deadlineAt)) {
      return boundByDeadline(entry.prom, runOpts?.deadlineAt);
    }
  }
  const inflightKey = k + "|to=" + wantTo + "|f=" + (fastMode ? "1" : "0");
  const existing = inflightStreams.get(inflightKey);
  if (existing && canShareScrape(existing, runOpts?.deadlineAt)) return boundByDeadline(existing.prom, runOpts?.deadlineAt);
  const entry = { k, to: wantTo, fast: fastMode, prom: null, deadlineAt: runOpts?.deadlineAt, cut: null };
  const prom = getStreams(type, id, langs, wantTo, disabledRepos, disabledProvs, { ...runOpts, onScrapeBudget: (cut) => { entry.cut = cut; } }).then(v => {
    if (v && !v._aborted && (v.length > 0 || (v.all && v.all.length > 0))) {
      streamCache.set(k, { t: Date.now(), to: wantTo, fast: fastMode, partial: Boolean(v._partial), v, deadlineAt: entry.deadlineAt, cut: entry.cut });
      capMap(streamCache, IS_TERMUX ? 120 : IS_LOW_MEM ? 160 : 320);
    }
    return v;
  }).finally(() => { if (inflightStreams.get(inflightKey) === entry) inflightStreams.delete(inflightKey); });
  entry.prom = prom;
  inflightStreams.set(inflightKey, entry);
  return prom;
}
const RES = {
  '2160p': ['3840x2160', 18000000], '1440p': ['2560x1440', 9500000],
  '1080p': ['1920x1080', 5000000], '720p': ['1280x720', 2800000], '480p': ['854x480', 1400000],
  '576p': ['1024x576', 1800000], '360p': ['640x360', 800000], '240p': ['426x240', 400000],
};
const LANGS = [
  ['English', '\u0130ngilizce', 'en', /\b(english|en-us|en-gb|en-uk)\b|(?:\[|\()eng(?:\]|\))|\bENG\b/i],
  ['German', 'Almanca', 'de', /\b(german|deutsch)\b|(?:\[|\()(?:ger|deu)(?:\]|\))/i],
  ['French', 'Frans\u0131zca', 'fr', /\b(french|fran[c\u00e7]ais|vostfr|vff|vfq)\b|(?:\[|\()(?:fra|fre|vf)(?:\]|\))/i],
  ['French (Canada)', 'Frans\u0131zca (Kanada)', 'fr_ca', /\b(fr-ca|vfq|quebec|french\s*\(?canada\)?)\b/i],
  ['Spanish', '\u0130spanyolca', 'es', /\b(spanish|espa[n\u00f1]ol|latino|castellano)\b|(?:\[|\()(?:spa|esp|lat)(?:\]|\))/i],
  ['Spanish (Spain)', '\u0130spanyolca (\u0130spanya)', 'es_es', /\b(castellano|es-es|spanish\s*\(?spain\)?)\b/i],
  ['Spanish (Latino)', '\u0130spanyolca (Latino)', 'es_la', /\b(latino|latam|es-419|es-mx)\b/i],
  ['Italian', '\u0130talyanca', 'it', /\b(italian|italiano)\b|(?:\[|\()ita(?:\]|\))/i],
  ['Russian', 'Rus\u00e7a', 'ru', /\b(russian|\u0440\u0443\u0441\u0441\u043a\u0438\u0439)\b|(?:\[|\()rus(?:\]|\))/i],
  ['Arabic', 'Arap\u00e7a', 'ar', /\barabic\b|(?:\[|\()ara(?:\]|\))/i],
  ['Hindi', 'Hint\u00e7e', 'hi', /\bhindi\b|(?:\[|\()hin(?:\]|\))/i],
  ['Japanese', 'Japonca', 'ja', /\bjapanese\b|(?:\[|\()(?:jpn|jap)(?:\]|\))/i],
  ['Korean', 'Korece', 'ko', /\bkorean\b|(?:\[|\()kor(?:\]|\))/i],
  ['Portuguese', 'Portekizce', 'pt', /\b(portuguese|portugu[e\u00ea]s|dublado)\b|(?:\[|\()por(?:\]|\))/i],
  ['Portuguese (Brazil)', 'Portekizce (Brezilya)', 'pt_br', /\b(pt-br|dublado|portugu[e\u00ea]s\s*br|brazil)\b/i],
  ['Polish', 'Leh\u00e7e', 'pl', /\b(polish|polski|lektor)\b|(?:\[|\()pol(?:\]|\))/i],
  ['Ukrainian', 'Ukraynaca', 'uk', /\b(ukrainian)\b/i],
  ['Persian', 'Fars\u00e7a', 'fa', /\b(persian|farsi)\b/i],
  ['Hungarian', 'Macarca', 'hu', /\b(hungarian|magyar)\b|(?:\[|\()hun(?:\]|\))/i],
  ['Vietnamese', 'Vietnamca', 'vi', /\b(vietnamese|viet|long.?tieng)\b/i],
  ['Chinese', '\u00c7ince', 'zh', /\b(chinese|mandarin)\b|(?:\[|\()(?:zho|chi)(?:\]|\))/i],
  ['Chinese Simp.', '\u00c7ince (Basitle\u015ftirilmi\u015f)', 'zh_cn', /\b(chs|zh-cn|simplified\s*chinese)\b/i],
  ['Chinese Trad.', '\u00c7ince (Geleneksel)', 'zh_tw', /\b(cht|zh-tw|traditional\s*chinese)\b/i],
  ['Cantonese', 'Kantonca', 'yue', /\b(cantonese|yue)\b|(?:\[|\()yue(?:\]|\))/i],
  ['Tamil', 'Tamilce', 'ta', /\btamil\b|(?:\[|\()tam(?:\]|\))/i],
  ['Telugu', 'Teluguca', 'te', /\btelugu\b|(?:\[|\()tel(?:\]|\))/i],
  ['Malayalam', 'Malayalamca', 'ml', /\bmalayalam\b|(?:\[|\()mal(?:\]|\))/i],
  ['Kannada', 'Kannada', 'kn', /\bkannada\b|(?:\[|\()kan(?:\]|\))/i],
  ['Bengali', 'Bengalce', 'bn', /\b(bengali|bangla)\b|(?:\[|\()ben(?:\]|\))/i],
  ['Marathi', 'Marathi', 'mr', /\bmarathi\b|(?:\[|\()mar(?:\]|\))/i],
  ['Gujarati', 'G\u00fccerat\u00e7a', 'gu', /\bgujarati\b|(?:\[|\()guj(?:\]|\))/i],
  ['Punjabi', 'Pencap\u00e7a', 'pa', /\bpunjabi\b|(?:\[|\()pan(?:\]|\))/i],
  ['Urdu', 'Urduca', 'ur', /\burdu\b|(?:\[|\()urd(?:\]|\))/i],
  ['Thai', 'Tayca', 'th', /\bthai\b|(?:\[|\()tha(?:\]|\))/i],
  ['Czech', '\u00c7ek\u00e7e', 'cs', /\b(czech|cesky)\b|(?:\[|\()cze(?:\]|\))/i],
  ['Romanian', 'Romence', 'ro', /\b(romanian|romana|rom\u00e2n\u0103)\b|(?:\[|\()(?:rum|ron)(?:\]|\))/i],
  ['Dutch', 'Felemenk\u00e7e', 'nl', /\b(dutch|nederlands)\b|(?:\[|\()(?:dut|nld)(?:\]|\))/i],
  ['Swedish', '\u0130sve\u00e7\u00e7e', 'sv', /\b(swedish|svenska)\b|(?:\[|\()swe(?:\]|\))/i],
  ['Norwegian', 'Norve\u00e7\u00e7e', 'no', /\b(norwegian|norsk)\b|(?:\[|\()nor(?:\]|\))/i],
  ['Danish', 'Danca', 'da', /\b(danish|dansk)\b|(?:\[|\()dan(?:\]|\))/i],
  ['Finnish', 'Fince', 'fi', /\b(finnish|suomi)\b|(?:\[|\()fin(?:\]|\))/i],
  ['Greek', 'Yunanca', 'el', /\b(greek|hellenic)\b|(?:\[|\()(?:gre|ell)(?:\]|\))/i],
  ['Indonesian', 'Endonezce', 'id', /\b(indonesian|indo)\b|(?:\[|\()ind(?:\]|\))/i],
  ['Malay', 'Malayca', 'ms', /\b(malay|melayu)\b|(?:\[|\()(?:may|msa)(?:\]|\))/i],
  ['Filipino', 'Filipince', 'tl', /\b(filipino|tagalog|pinoy)\b|(?:\[|\()(?:tgl|fil)(?:\]|\))/i],
];
function cleanDisplayLabel(text, resolution, langTag) {
  let s = normalizeLabel(text);
  s = s.replace(/\[(?:eng|en|de|ger|fr|fra|es|esp|it|ita|pt|ru|rus|tr|tur|ar|ara|hi|hin|pl|pol|ja|jpn|ko|kor)\]/gi, " ");
  s = s.replace(/\((?:auto|eng|en)\)/gi, " ");
  if (resolution) {
    const re = new RegExp("^\\s*" + resolution.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s*[\u00b7\u2022|\\-]?\\s*", "i");
    s = s.replace(re, "");
  }
  s = s.replace(/[\u2022\u00b7]{2,}/g, " · ").replace(/\s*[\u2022\u00b7|\-]\s*$/g, "").replace(/^\s*[\u2022\u00b7|\-]\s*/g, "").replace(/\s{2,}/g, " ").trim();
  return s || String(text || "").trim();
}
function detectLang(text) {
  for (const l of LANGS) if (l[3].test(text)) return l;
  return null;
}
function tagOf(name) {
  const m = new RegExp('(?:^|\u00b7\\s*)((?:Turkish Sub|Turkish Dub|Turkish|' + LANGS.map(l => l[0]).join('|') + ')(?: Dub)?)\\s*\u00b7').exec(name);
  return m ? m[1] : '';
}
const gRank = (g) => g === 'dub' ? 0 : g === 'sub' ? 1 : g === 'orig' ? 9 : /_dub$/.test(g) ? 2 : 3;
function megaTags(list) {
  const txt = list.map(s => [s.name, s.title, s.description].join(' ')).join(' ');
  const defs = [['WEB-DL', /web[-. ]?dl/i], ['WEBRip', /web[-. ]?rip/i], ['BluRay', /blu[-. ]?ray|bdrip|brrip/i],
    ['HDTV', /hdtv/i], ['DVDRip', /dvd[-. ]?rip/i], ['HDR', /\bhdr10?\b/i], ['DV', /dolby ?vision|\bdv\b/i],
    ['10bit', /10[- ]?bit/i], ['HEVC', /hevc|x265|h\.?265/i], ['AVC', /x264|h\.?264|avc/i], ['AV1', /\bav1\b/i],
    ['Atmos', /atmos/i], ['DDP', /dd\+|ddp|eac3/i], ['AAC', /\baac\b/i]];
  return defs.filter(d => d[1].test(txt)).map(d => d[0]);
}
function megaLangs(list) {
  const out = [];
  for (const s of list) {
    const t = tagOf(s.name);
    const label = t ? t : (audioClass(s.name)[0] === 'orig' ? 'Original' : '');
    if (label && !out.includes(label)) out.push(label);
  }
  return out.sort((a, b) => (/Turkish/.test(a) ? 0 : 1) - (/Turkish/.test(b) ? 0 : 1) || a.localeCompare(b));
}
function audioClass(name) {
  const first = tagOf(name);
  const hit = LANGS.find(l => first.startsWith(l[0]));
  if (hit) return [hit[2] + (/Dub/.test(first) ? '_dub' : ''), hit[1] + (/Dub/.test(first) ? ' Dublaj' : ''), hit[2]];
  if (/Turkish Sub/i.test(name)) return ['sub', 'T\u00fcrk\u00e7e Altyaz\u0131l\u0131', 'tr'];
  if (/Turkish/i.test(name)) return ['dub', 'T\u00fcrk\u00e7e Dublaj', 'tr'];
  return ['orig', 'Orijinal', 'und'];
}
const PROXY_HMAC_KEY_PATH = path.join(DATA_DIR, ".proxy-hmac-key");
function loadOrCreateProxyHmacKey() {
  try {
    if (fs.existsSync(PROXY_HMAC_KEY_PATH)) {
      const raw = fs.readFileSync(PROXY_HMAC_KEY_PATH, "utf8").trim();
      if (/^[0-9a-f]{64}$/i.test(raw)) return Buffer.from(raw, "hex");
    }
  } catch {}
  const key = crypto.randomBytes(32);
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmpPath = PROXY_HMAC_KEY_PATH + ".tmp." + process.pid;
    fs.writeFileSync(tmpPath, key.toString("hex") + "\n", { encoding: "utf8", mode: 0o600 });
    fs.renameSync(tmpPath, PROXY_HMAC_KEY_PATH);
  } catch {}
  return key;
}
const PROXY_HMAC_KEY = loadOrCreateProxyHmacKey();
function signProxyPayload(payload) {
  return crypto.createHmac('sha256', PROXY_HMAC_KEY).update(payload).digest('base64url').slice(0, 22);
}
function verifyProxyToken(token) {
  const raw = String(token || '').trim();
  const dot = raw.lastIndexOf('.');
  if (dot <= 0 || dot === raw.length - 1) return null;
  const payload = raw.slice(0, dot);
  const sig = raw.slice(dot + 1);
  const expected = signProxyPayload(payload);
  if (sig.length !== expected.length) return null;
  try {
    if (!crypto.timingSafeEqual(Buffer.from(sig, 'utf8'), Buffer.from(expected, 'utf8'))) return null;
    const spec = JSON.parse(Buffer.from(payload, 'base64url').toString());
    return (spec && typeof spec === 'object' && typeof spec.u === 'string' && spec.u.trim()) ? spec : null;
  } catch {
    return null;
  }
}
const enc = (u, h, l, fb) => {
  const obj = { u, h: h || {} };
  if (l) obj.l = l;
  if (fb) obj.fb = fb;
  const payload = Buffer.from(JSON.stringify(obj)).toString('base64url');
  return payload + '.' + signProxyPayload(payload);
};
const proxyUrl = (base, u, h, ext = 's.m3u8', lang = '', fb = null) => base + '/p/' + enc(u, h, lang, fb) + '/' + ext;
function needsLiveTvHlsProxy(url) {
  return /(?:^|\.)(?:daioncdn\.net|googlevideo\.com|live-video\.net|ttvnw\.net)\b/i.test(String(url || ""));
}

const ytLiveSessions = new Map();
const ytSegBufCache = new Map();
const ytSegInflight = new Map();
const YT_SEG_CACHE_MAX = 48;
const YT_POLL_IDLE_MS = 30000;
const YT_POLL_INTERVAL_MS = 1600;

function registerYtLiveSession(variantUrl, hdrs, res) {
  const h = crypto.createHash('sha1').update(String(variantUrl)).digest('base64url').slice(0, 12);
  const prev = ytLiveSessions.get(h);
  if (prev) {
    prev.variantUrl = variantUrl;
    prev.headers = hdrs || {};
    prev.res = Number(res) || prev.res || 1080;
    prev.t = Date.now();
    return h;
  }
  if (ytLiveSessions.size > 60) {
    const oldest = ytLiveSessions.keys().next().value;
    const oldSess = ytLiveSessions.get(oldest);
    if (oldSess && oldSess.pollTimer) clearInterval(oldSess.pollTimer);
    ytLiveSessions.delete(oldest);
  }
  ytLiveSessions.set(h, {
    id: h,
    variantUrl,
    headers: hdrs || {},
    res: Number(res) || 1080,
    segs: new Map(),
    window: [],
    targetDur: 5,
    pollTimer: null,
    pollPromise: null,
    t: Date.now(),
  });
  return h;
}

function fetchYtSegBuf(key, url, hdrs) {
  const hit = ytSegBufCache.get(key);
  if (hit && Date.now() - hit.t < 90000) return Promise.resolve(hit.buf);
  const inf = ytSegInflight.get(key);
  if (inf) return inf;
  const p = (async () => {
    const effH = ensureBrowserHeaders(hdrs);
    const { res: up } = await safeFetch(url, { headers: effH, signal: AbortSignal.timeout(20000) });
    if (!up.ok) throw Object.assign(new Error('yt seg http ' + up.status), { status: up.status });
    const buf = await readResponseBuf(up, 16 * 1024 * 1024);
    if (ytSegBufCache.size >= YT_SEG_CACHE_MAX) {
      const oldest = ytSegBufCache.keys().next().value;
      ytSegBufCache.delete(oldest);
    }
    ytSegBufCache.set(key, { t: Date.now(), buf });
    return buf;
  })().finally(() => { ytSegInflight.delete(key); });
  ytSegInflight.set(key, p);
  return p;
}

function refreshYtLiveSession(sess, waitWarm) {
  if (sess.pollPromise) return sess.pollPromise;
  const p = (async () => {
    try {
      const effH = ensureBrowserHeaders(sess.headers);
      const { res: up, finalUrl } = await safeFetch(sess.variantUrl, { headers: effH, signal: AbortSignal.timeout(12000) });
      if (!up.ok) return;
      const txt = (await readResponseBuf(up, 1024 * 1024)).toString('utf8').replace(/^\uFEFF/, '');
      const tdM = txt.match(/#EXT-X-TARGETDURATION:(\d+)/i);
      const msM = txt.match(/#EXT-X-MEDIA-SEQUENCE:(\d+)/i);
      if (tdM) sess.targetDur = Math.max(2, parseInt(tdM[1], 10) || 5);
      let seq = msM ? parseInt(msM[1], 10) : 0;
      const lines = txt.split(/\r?\n/).map(x => x.trim()).filter(Boolean);
      let curDur = '5.0';
      const fresh = [];
      for (const l of lines) {
        if (l.startsWith('#EXTINF:')) {
          curDur = l.slice(8).replace(/,.*$/, '').trim() || '5.0';
        } else if (!l.startsWith('#')) {
          const abs = new URL(l, finalUrl || sess.variantUrl).href;
          fresh.push({ seq, dur: curDur, url: abs });
          sess.segs.set(seq, abs);
          seq++;
        }
      }
      if (fresh.length) {
        const bySeq = new Map(sess.window.map(x => [x.seq, x]));
        for (const it of fresh) bySeq.set(it.seq, it);
        const tail = [...bySeq.values()].sort((a, b) => a.seq - b.seq).slice(-12);
        sess.window = tail;
        for (const k of sess.segs.keys()) {
          if (k < tail[0].seq - 6) sess.segs.delete(k);
        }
        const warmTargets = waitWarm ? tail.slice(-4) : tail.slice(-3);
        const jobs = warmTargets.map(it => fetchYtSegBuf(sess.id + ':' + it.seq, it.url, sess.headers).catch(() => null));
        if (waitWarm) await Promise.all(jobs);
      }
    } catch {} finally {
      sess.pollPromise = null;
    }
  })();
  sess.pollPromise = p;
  return p;
}

function ensureYtPoller(sess) {
  sess.t = Date.now();
  if (sess.pollTimer) return;
  sess.pollTimer = setInterval(() => {
    if (Date.now() - sess.t > YT_POLL_IDLE_MS) {
      clearInterval(sess.pollTimer);
      sess.pollTimer = null;
      return;
    }
    refreshYtLiveSession(sess, false).catch(() => {});
  }, YT_POLL_INTERVAL_MS);
  if (sess.pollTimer.unref) sess.pollTimer.unref();
}

async function handleYtLiveProxy(req, res, sid, rest) {
  const sess = ytLiveSessions.get(sid);
  if (!sess) { json(res, 404, { error: 'yt session expired' }); return; }
  ensureYtPoller(sess);
  if (rest === 'master.m3u8') {
    if (!sess.window.length) refreshYtLiveSession(sess, true).catch(() => {});
    const h = sess.res >= 1080 ? 1080 : (sess.res >= 720 ? 720 : 480);
    const w = h === 1080 ? 1920 : (h === 720 ? 1280 : 854);
    const bw = h === 1080 ? 6000000 : (h === 720 ? 3000000 : 1500000);
    const master = '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-STREAM-INF:BANDWIDTH=' + bw + ',RESOLUTION=' + w + 'x' + h + '\nlive.m3u8\n';
    sendBuf(req, res, Buffer.from(master, 'utf8'), 'application/vnd.apple.mpegurl');
    return;
  }
  if (rest === 'live.m3u8') {
    try {
      if (!sess.window.length) {
        await refreshYtLiveSession(sess, true);
      }
      // Expose only segments whose tail is already buffered in RAM so Nuvio gets 0ms hits
      let win = sess.window.slice();
      while (win.length > 3 && !ytSegBufCache.has(sid + ':' + win[win.length - 1].seq)) {
        win.pop();
      }
      const outLines = [
        '#EXTM3U',
        '#EXT-X-VERSION:3',
        '#EXT-X-TARGETDURATION:' + Math.max(sess.targetDur, 2),
        '#EXT-X-MEDIA-SEQUENCE:' + (win.length ? win[0].seq : 0),
      ];
      for (const it of win) {
        outLines.push('#EXTINF:' + it.dur + ',');
        outLines.push('seg/' + it.seq + '.ts');
      }
      sendBuf(req, res, Buffer.from(outLines.join('\n') + '\n', 'utf8'), 'application/vnd.apple.mpegurl');
    } catch (e) {
      res.writeHead(502, { 'Access-Control-Allow-Origin': '*' });
      res.end(String(e && e.message || 'yt live error'));
    }
    return;
  }
  const sm = rest.match(/^seg\/(\d+)\.ts$/);
  if (sm) {
    const seqNum = parseInt(sm[1], 10);
    const segUrl = sess.segs.get(seqNum);
    if (!segUrl) { res.writeHead(404, { 'Access-Control-Allow-Origin': '*' }); res.end(); return; }
    try {
      const buf = await fetchYtSegBuf(sid + ':' + seqNum, segUrl, sess.headers);
      const nextUrl = sess.segs.get(seqNum + 1);
      if (nextUrl && !ytSegBufCache.has(sid + ':' + (seqNum + 1))) {
        fetchYtSegBuf(sid + ':' + (seqNum + 1), nextUrl, sess.headers).catch(() => {});
      }
      sendBuf(req, res, buf, 'video/mp2t');
    } catch (e) {
      res.writeHead(e && e.status ? e.status : 502, { 'Access-Control-Allow-Origin': '*' });
      res.end();
    }
    return;
  }
  res.writeHead(404, { 'Access-Control-Allow-Origin': '*' });
  res.end();
}

function proxyLiveTvStreams(out, baseOrigin) {
  if (!out || !Array.isArray(out.streams)) return out;
  return Object.assign({}, out, {
    streams: out.streams.map((s) => {
      if (!s || !s.url || !needsLiveTvHlsProxy(s.url)) return s;
      const hdrs = (s.headers && typeof s.headers === "object")
        ? s.headers
        : (s.behaviorHints && s.behaviorHints.proxyHeaders && s.behaviorHints.proxyHeaders.request) || {};
      const cleanBh = s.behaviorHints ? Object.assign({}, s.behaviorHints) : {};
      delete cleanBh.proxyHeaders;
      let proxied;
      if (/(?:^|\.)(?:googlevideo\.com|live-video\.net|ttvnw\.net)\b/i.test(String(s.url))) {
        const qNum = parseInt(String(s.quality || '1080').replace(/[^0-9]/g, ''), 10) || 1080;
        const sid = registerYtLiveSession(s.url, hdrs, qNum);
        proxied = baseOrigin + '/yt/' + sid + '/master.m3u8';
      } else {
        proxied = proxyUrl(baseOrigin, s.url, hdrs, "s.m3u8");
      }
      const cloned = Object.assign({}, s, {
        url: proxied,
        behaviorHints: cleanBh,
      });
      delete cloned.headers;
      return cloned;
    })
  });
}
function markPlayCandidateSucceeded(spec) {
  const fb = spec && spec.fb;
  if (!fb || !fb.pid || !fb.seg) return;
  const plan = playPlans.get(fb.pid);
  if (plan && plan._segFails) delete plan._segFails[Number(fb.slot) || 0];
}
function markPlayCandidateFailed(spec, reason, timedOut) {
  const fb = spec && spec.fb;
  if (!fb || !fb.pid) return;
  const plan = playPlans.get(fb.pid);
  if (!plan) return;
  const slotIdx = Number(fb.slot) || 0;
  if (fb.seg) {
    plan._segFails = plan._segFails || {};
    const now = Date.now();
    const prev = plan._segFails[slotIdx];
    const count = (prev && now - prev.at < 30000) ? (prev.count + 1) : 1;
    plan._segFails[slotIdx] = { count, at: now };
    if (count < 3) return;
    delete plan._segFails[slotIdx];
  }
  const resolvedCand = plan.resolved && plan.resolved[slotIdx] && plan.resolved[slotIdx].cand;
  const resolvedMatches = Boolean(resolvedCand && (resolvedCand.url === spec.u || (fb.p && resolvedCand.provider === fb.p)));
  const slotCand = (!resolvedMatches && Array.isArray(plan.slots?.[slotIdx]) && fb.p)
    ? plan.slots[slotIdx].find(c => c && c.provider === fb.p)
    : null;
  const candUrl = (resolvedMatches ? resolvedCand.url : (slotCand?.url || fb.u || spec.u));
  if (resolvedMatches) {
    delete plan.resolved[slotIdx];
  }
  if (!isBlacklisted(plan.mediaKey, { url: candUrl, name: fb.p })) {
    console.log("[FAILOVER] Proxy blacklisted " + plan.mediaKey + " | " + (fb.p || "?") + " (" + reason + ")");
    addBlacklistEntry({ mediaKey: plan.mediaKey, mediaLabel: plan.mediaLabel, provider: fb.p || "", url: candUrl, reason: timedOut ? "auto_timeout" : "auto_error", ttlMs: autoBlacklistTtl(reason, timedOut || reason === "proxy_error") });
  }
}
async function resolveMedia(url, headers) {
  try {
    const { res: r } = await safeFetch(url, { headers: ensureBrowserHeaders(headers), signal: AbortSignal.timeout(7000) });
    if (!r.ok) return null;
    const t = await r.text();
    if (!t.includes('#EXTM3U')) return null;
    if (!t.includes('#EXT-X-STREAM-INF')) return { u: url, a: null };
    const lines = t.split(/\r?\n/);
    let best = null, bw = -1, grp = null;
    for (let i = 0; i < lines.length; i++) {
      if (!lines[i].startsWith('#EXT-X-STREAM-INF')) continue;
      const b = +((lines[i].match(/BANDWIDTH=(\d+)/) || [])[1] || 0);
      const u = lines.slice(i + 1).find(l => l && !l.startsWith('#'));
      if (u && b > bw) { bw = b; best = new URL(u, url).href; grp = (lines[i].match(/AUDIO="([^"]+)"/) || [])[1] || null; }
    }
    let aud = null;
    if (grp) {
      const m = lines.find(l => l.startsWith('#EXT-X-MEDIA:') && /TYPE=AUDIO/.test(l) && l.includes('GROUP-ID="' + grp + '"') && /URI="/.test(l));
      if (m) aud = new URL(m.match(/URI="([^"]+)"/)[1], url).href;
    }
    return best ? { u: best, a: aud } : null;
  } catch { return null; }
}
function streamLangInfo(p) {
  const lbls = cleanAudioLabels(p.audio, p.s?.name);
  const joined = (lbls.join(" ") + " " + String(p.s?.name || "")).trim();
  if (/Turkish Dub/i.test(joined) || (/Turkish/i.test(joined) && !/Turkish Sub/i.test(joined))) return { code: "tr", label: "T\u00fcrk\u00e7e" };
  if (/Turkish Sub/i.test(joined)) return { code: "tr_sub", label: "T\u00fcrk\u00e7e Altyaz\u0131" };
  for (const l of LANGS) {
    if (new RegExp("\\b" + l[0] + "\\b", "i").test(joined) || l[3].test(joined)) return { code: l[2], label: l[1] };
  }
  return { code: "en", label: "\u0130ngilizce" };
}
async function buildMaster(type, id, base, want, langs = ["en", "tr"], wantLang = "", timeoutSec = DEFAULT_TIMEOUT_SEC, disabledRepos = [], disabledProvs = []) {
  const plist = await probeAll(type, id, langs, timeoutSec, disabledRepos, disabledProvs);
  const byLang = wantLang ? plist.filter(x => streamLangInfo(x).code === wantLang) : plist;
  const pool = byLang.length ? byLang : plist;
  const p = pool.filter(x => !want || x.res[0] === want).sort(betterStream)[0] || pool[0];
  if (!p) return null;
  const names = { tr: 'T\u00fcrk\u00e7e', en: '\u0130ngilizce', de: 'Almanca', fr: 'Frans\u0131zca', es: '\u0130spanyolca', it: '\u0130talyanca', ru: 'Rus\u00e7a', uk: 'Ukraynaca', ar: 'Arap\u00e7a', ja: 'Japonca', ko: 'Korece', hi: 'Hint\u00e7e', ta: 'Tamilce', te: 'Teluguca', ml: 'Malayalamca', pt: 'Portekizce', hu: 'Macarca', pl: 'Leh\u00e7e', vi: 'Vietnamca', zh: '\u00c7ince', fa: 'Fars\u00e7a', th: 'Tayca', cs: '\u00c7ek\u00e7e' };
  const text = p.text.split(/\r?\n/).map(l => {
    if (!l.startsWith('#EXT-X-MEDIA:') || !/TYPE=AUDIO/.test(l)) return l;
    const lc = ((l.match(/LANGUAGE="([^"]+)"/) || [])[1] || '').toLowerCase().slice(0, 2);
    const nm = (l.match(/NAME="([^"]+)"/) || [])[1] || '';
    if (names[lc] && /^(audio|track|und|default|stereo)?[ _-]?\d*$/i.test(nm)) return l.replace(/NAME="[^"]*"/, 'NAME="' + names[lc] + '"');
    return l;
  }).join('\n');
  const prefLang = String(wantLang || '').replace(/_sub$/, '');
  return rewritePlaylist(text, p.finalUrl || p.url, p.h, base, prefLang);
}

function setHlsAttr(line, key, val) {
  const upperKey = key.toUpperCase();
  const colonIdx = line.indexOf(':');
  if (colonIdx === -1) return line + ',' + upperKey + '=' + val;
  let out = line.slice(0, colonIdx + 1);
  let i = colonIdx + 1;
  let replaced = false;
  let first = true;
  while (i < line.length) {
    while (i < line.length && line[i] === ',') i++;
    if (i >= line.length) break;
    const kStart = i;
    while (i < line.length && line[i] !== '=' && line[i] !== ',') i++;
    const kName = line.slice(kStart, i);
    const hasEq = i < line.length && line[i] === '=';
    let vStr = '';
    if (hasEq) {
      i++;
      const vStart = i;
      if (i < line.length && line[i] === '"') {
        i++;
        while (i < line.length && line[i] !== '"') {
          if (line[i] === '\\' && i + 1 < line.length) i++;
          i++;
        }
        if (i < line.length && line[i] === '"') i++;
        vStr = line.slice(vStart, i);
      } else {
        while (i < line.length && line[i] !== ',') i++;
        vStr = line.slice(vStart, i);
      }
    }
    const sep = first ? '' : ',';
    first = false;
    if (!replaced && kName.trim().toUpperCase() === upperKey) {
      out += sep + upperKey + '=' + val;
      replaced = true;
    } else {
      out += sep + kName + (hasEq ? ('=' + vStr) : '');
    }
  }
  return replaced ? out : (out + (first ? '' : ',') + upperKey + '=' + val);
}

function rewritePlaylist(text, srcUrl, h, base, prefLang = '', opts = null) {
  const cleanText = String(text || '').replace(/^\uFEFF/, '');
  const isMedia = /#EXTINF:/i.test(cleanText);
  let srcParsed = null;
  try { srcParsed = new URL(String(srcUrl || '')); } catch {}
  const srcIsExternal = !(srcParsed && isInternalHubUrl(srcParsed));
  let srcPathname = '';
  srcPathname = srcParsed ? srcParsed.pathname : String(srcUrl || '');
  const isSubPlaylist = Boolean(opts && opts.isSubPlaylist)
    || /(?:^|\/)sub(?:title)?s?(?:[_-]?playlist)?(?:\/|\.m3u8|$)/i.test(srcPathname);
  const rawFb = opts && opts.fb && opts.fb.pid ? opts.fb : null;
  const childFb = rawFb ? { pid: rawFb.pid, slot: rawFb.slot, p: rawFb.p } : null;
  const segFb = childFb ? { pid: childFb.pid, slot: childFb.slot, p: childFb.p, seg: 1 } : null;
  const isBlockedExternalPlaylistTarget = (resolvedUrl) => {
    if (!srcIsExternal) return false;
    let ru;
    try { ru = new URL(resolvedUrl); } catch { return true; }
    if (ru.protocol !== 'http:' && ru.protocol !== 'https:') return true;
    if (isInternalHubUrl(ru)) return true;
    const host = String(ru.hostname || '').replace(/^\[|\]$/g, '').replace(/\.+$/, '').toLowerCase();
    if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal') || host === 'metadata.google.internal' || host === 'metadata') return true;
    if (net.isIP(host) && isPrivateOrLoopbackIp(host)) return true;
    return false;
  };
  const wrap = (u, ext, fbMeta = null) => {
    const raw = String(u || '').trim();
    if (!raw || /^(data|skd):/i.test(raw)) return raw;
    let resolved;
    try { resolved = new URL(raw, srcUrl).href; } catch { return raw; }
    if (isBlockedExternalPlaylistTarget(resolved)) return null;
    return proxyUrl(base, resolved, h, ext, prefLang, fbMeta);
  };
  let lines = [];
  for (const rawLine of cleanText.split(/\r?\n/)) {
    const l = rawLine.trim();
    if (!l) continue;
    if (l.startsWith('#')) {
      if (/^#EXT-X-CUEPOINT:/i.test(l) || (/^#EXT-X-DATERANGE:/i.test(l) && /CUEPOINT-AD/i.test(l))) continue;
      if (/^#EXTINF:\s*[\d.]+\s*$/i.test(l)) { lines.push(l + ','); continue; }
      const isSubTag = /^#EXT-X-MEDIA:/i.test(l) && /TYPE=SUBTITLES/i.test(l);
      const ext = /#EXT-X-MAP:/i.test(l) ? 's.mp4' : (/#EXT-X-KEY:/i.test(l) ? 's.key' : (isSubTag ? 'sub.m3u8' : 's.m3u8'));
      const tagFb = isSubTag ? null : childFb;
      let blockedTag = false;
      const rewrittenTag = l.replace(/([,:\s]URI=)(?:"([^"]*)"|'([^']*)'|([^,\s]+))/gi, (mm, prefix, u1, u2, u3) => {
        const u = u1 !== undefined ? u1 : (u2 !== undefined ? u2 : (u3 || ''));
        if (!u) return mm;
        const w = wrap(u, ext, tagFb);
        if (w === null) { blockedTag = true; return ''; }
        return prefix + '"' + w + '"';
      });
      if (!blockedTag && rewrittenTag) lines.push(rewrittenTag);
      continue;
    }
    let wrappedLine;
    if (!isMedia) {
      wrappedLine = wrap(l, 's.m3u8', childFb);
    } else {
      const isVttLine = /\.(vtt|webvtt)(\?|$)/i.test(l);
      const isSrtLine = /\.srt(\?|$)/i.test(l);
      if (isSubPlaylist || isVttLine || isSrtLine) {
        wrappedLine = wrap(l, isSrtLine ? 's.srt' : 's.vtt', null);
      } else {
        const segExt = /\.(m4s|mp4)(\?|$)/i.test(l) ? 's.mp4' : 's.ts';
        wrappedLine = wrap(l, segExt, segFb);
      }
    }
    if (wrappedLine === null) {
      if (lines.length && /^#(?:EXT-X-STREAM-INF:|EXTINF:)/i.test(lines[lines.length - 1])) lines.pop();
      continue;
    }
    if (wrappedLine) lines.push(wrappedLine);
  }
  if (!isMedia) {
    const seenAudioKeys = new Set();
    const nameCountsByGroup = new Map();
    const deduped = [];
    for (const l of lines) {
      if (l.startsWith('#EXT-X-MEDIA:') && /TYPE=AUDIO/i.test(l)) {
        const gm = /GROUP-ID="([^"]+)"/i.exec(l);
        const um = /URI="([^"]+)"/i.exec(l);
        const grp = (gm && gm[1]) || '__default__';
        const uri = (um && um[1]) || '';
        if (uri) {
          const dk = grp + '|' + uri;
          if (seenAudioKeys.has(dk)) continue;
          seenAudioKeys.add(dk);
        }
        let outLine = l;
        const nm = /NAME="([^"]+)"/i.exec(outLine);
        if (nm) {
          const baseName = nm[1];
          let gMap = nameCountsByGroup.get(grp);
          if (!gMap) { gMap = new Map(); nameCountsByGroup.set(grp, gMap); }
          const prevCount = gMap.get(baseName) || 0;
          gMap.set(baseName, prevCount + 1);
          if (prevCount > 0) {
            const lm = /LANGUAGE="([^"]+)"/i.exec(outLine);
            const suffix = lm && lm[1] ? (' (' + lm[1] + ' #' + (prevCount + 1) + ')') : (' #' + (prevCount + 1));
            outLine = outLine.replace(/NAME="[^"]*"/i, 'NAME="' + baseName + suffix + '"');
          }
        }
        deduped.push(outLine);
      } else {
        deduped.push(l);
      }
    }
    lines = deduped;
  }
  if (!isMedia && prefLang) {
    const byGroup = new Map();
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      if (!l.startsWith('#EXT-X-MEDIA:') || !/TYPE=AUDIO/i.test(l)) continue;
      const gm = /GROUP-ID="([^"]+)"/i.exec(l);
      const grp = (gm && gm[1]) || '__default__';
      const lm = /LANGUAGE="([^"]+)"/i.exec(l);
      const nm = /NAME="([^"]+)"/i.exec(l);
      const lc = normalizeAudioLangCode(lm && lm[1]) || normalizeAudioLangCode(nm && nm[1]);
      const isMatch = lc === prefLang;
      if (!byGroup.has(grp)) byGroup.set(grp, { idxs: [], items: [], hasMatch: false });
      const bucket = byGroup.get(grp);
      if (isMatch) bucket.hasMatch = true;
      bucket.idxs.push(i);
      bucket.items.push({ l, isMatch });
    }
    for (const bucket of byGroup.values()) {
      if (!bucket.hasMatch || !bucket.items.length) continue;
      let firstMatch = true;
      const updated = bucket.items.map(({ l, isMatch }) => {
        const wantDef = isMatch && firstMatch;
        if (wantDef) firstMatch = false;
        let out = setHlsAttr(l, 'DEFAULT', wantDef ? 'YES' : 'NO');
        if (wantDef) out = setHlsAttr(out, 'AUTOSELECT', 'YES');
        return { out, isMatch };
      });
      updated.sort((a, b) => (b.isMatch ? 1 : 0) - (a.isMatch ? 1 : 0));
      for (let k = 0; k < bucket.idxs.length; k++) lines[bucket.idxs[k]] = updated[k].out;
    }
  }
  return lines.join('\n');
}

// Mega = the single best source (Turkish dub first, then quality), played with its
// own original playlist so video, audio and quality variants always belong together.
const primaryCache = new Map();
function resolveFfprobe() {
  const envBin = (process.env.MEGA_FFPROBE || process.env.FFPROBE_PATH || '').trim();
  if (envBin) return envBin;
  const localAppData = process.env.LOCALAPPDATA;
  if (localAppData) {
    const wingetLink = path.join(localAppData, 'Microsoft', 'WinGet', 'Links', 'ffprobe.exe');
    if (fs.existsSync(wingetLink)) return wingetLink;
    const packagesDir = path.join(localAppData, 'Microsoft', 'WinGet', 'Packages');
    try {
      if (fs.existsSync(packagesDir)) {
        for (const pkg of fs.readdirSync(packagesDir)) {
          if (!pkg.startsWith('Gyan.FFmpeg')) continue;
          const pkgDir = path.join(packagesDir, pkg);
          for (const sub of fs.readdirSync(pkgDir)) {
            const candidate = path.join(pkgDir, sub, 'bin', 'ffprobe.exe');
            if (fs.existsSync(candidate)) return candidate;
          }
        }
      }
    } catch (_) {}
  }
  return 'ffprobe';
}
const FFPROBE = resolveFfprobe();
const widthToRes = (w) => w >= 3200 ? '2160p' : w >= 2200 ? '1440p' : w >= 1700 ? '1080p' : w >= 1200 ? '720p' : w >= 700 ? '480p' : '360p';
const ALLOWED_MEGA_RES = new Set(['2160p', '1440p', '1080p', '720p', '480p']);
const resDisplay = (r) => r === '2160p' ? '4K' : r === '1440p' ? '2K' : r;
function cleanAudioLabels(list, fallbackName) {
  const out = [];
  const add = (lbl) => { if (lbl && !out.includes(lbl)) out.push(lbl); };
  for (const raw of (list || [])) {
    const s = String(raw || '').replace(/\[[^\]]*\]/g, '').trim();
    if (!s) continue;
    if (/t[uü]rk[cç]e|turkish|\btr\b/i.test(s)) {
      if (/altyaz|sub/i.test(s)) add('Turkish Sub');
      else if (/dublaj|dub/i.test(s)) add('Turkish Dub');
      else add('Turkish');
    } else if (/ingilizce|english|\beng\b|orijinal|orjinal|original/i.test(s)) {
      add('English');
    } else if (/almanca|german/i.test(s)) add('German');
    else if (/frans[iı]zca|french/i.test(s)) add('French');
    else if (/ispanyolca|spanish/i.test(s)) add('Spanish');
    else if (/italyanca|italian/i.test(s)) add('Italian');
    else if (/rus[cç]a|russian/i.test(s)) add('Russian');
    else if (/arap[cç]a|arabic/i.test(s)) add('Arabic');
    else if (/japonca|japanese/i.test(s)) add('Japanese');
    else if (/korece|korean/i.test(s)) add('Korean');
    else if (/hint[cç]e|hindi/i.test(s)) add('Hindi');
    else if (/portekizce|portuguese/i.test(s)) add('Portuguese');
    else add(s);
  }
  if (!out.length && fallbackName) {
    if (/Turkish Dub/i.test(fallbackName)) add('Turkish Dub');
    else if (/Turkish Sub/i.test(fallbackName)) add('Turkish Sub');
    else if (/Turkish/i.test(fallbackName)) add('Turkish');
    else add('English');
  }
  return out;
}
function parseSelfProxyUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || '').trim());
    const localOrigin = new URL(getLocalSelfOrigin());
    const hostA = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    const hostB = localOrigin.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    const portA = parsed.port || (parsed.protocol === 'https:' ? '443' : '80');
    const portB = localOrigin.port || (localOrigin.protocol === 'https:' ? '443' : '80');
    if (parsed.protocol !== localOrigin.protocol || portA !== portB) return null;
    if (hostA !== hostB && !(isLoopbackHostName(hostA) && isLoopbackHostName(hostB))) return null;
    const m = parsed.pathname.match(/^\/p\/([^/]+)(?:\/|$)/);
    if (!m) return null;
    return verifyProxyToken(m[1]);
  } catch {
    return null;
  }
}
function probeWidth(u, extSignal = null) {
  const selfSpec = parseSelfProxyUrl(u);
  if ((!selfSpec && !isAllowedProxyUrl(u)) || extSignal?.aborted) return Promise.resolve(null);
  return withFfprobeSlot(async () => {
    if (extSignal?.aborted) return null;
    const targetToCheck = selfSpec ? selfSpec.u : u;
    if (!(await resolveAllowedProxyUrl(targetToCheck))) return null;
    if (extSignal?.aborted) return null;
    const isHls = isLikelyHlsUrl(targetToCheck) || /\.m3u8?(?:[?#]|$)/i.test(u);
    const target = selfSpec ? u : proxyUrl(getLocalSelfOrigin(), u, {}, isHls ? 's.m3u8' : 's.mp4');
    const hlsArgs = isHls ? MUXER.getHlsDemuxerArgs() : [];
    return new Promise(resolve => {
      const execSig = combineSignals(15000, extSignal);
      require('child_process').execFile(FFPROBE, ['-v', 'error', '-protocol_whitelist', 'http,https,tcp,tls,crypto', '-rw_timeout', '4500000', ...hlsArgs, '-select_streams', 'v:0',
        '-show_entries', 'stream=width', '-of', 'csv=p=0', '-i', target], { timeout: 15000, windowsHide: true, signal: execSig.signal }, (err, out) => {
        execSig.cleanup();
        const w = parseInt(String(out || '').trim());
        resolve(Number.isFinite(w) ? w : null);
      });
    });
  }, extSignal).catch(() => null);
}
// A 1080p label is not quality: many TR sites serve one 1080p rendition at
// ~1 Mbps. Measure the real bitrate and rank by that instead.
function segmentsOf(text, limit = 2) {
  const out = [];
  let dur = 0;
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = /^#EXTINF:([\d.]+)/.exec(line);
    if (m) { dur = parseFloat(m[1]); continue; }
    if (!line || line.startsWith('#')) continue;
    if (dur > 0) out.push({ url: line, dur });
    dur = 0;
    if (out.length >= limit) break;
  }
  return out;
}
function declaredBitrate(text) {
  const s = String(text || '');
  const avgVals = [...s.matchAll(/AVERAGE-BANDWIDTH=(\d+)/g)].map(m => +m[1]).filter(n => n >= 100000 && n <= 120000000);
  if (avgVals.length) return Math.max(...avgVals);
  const vals = [...s.matchAll(/(?:^|[,\s])BANDWIDTH=(\d+)/g)].map(m => +m[1]).filter(n => n >= 100000 && n <= 120000000);
  return vals.length ? Math.max(...vals) : null;
}
function sizeFromHeaders(r) {
  const cr = r.headers.get('content-range');
  if (cr) { const m = /\/(\d+)\s*$/.exec(cr); if (m) return +m[1]; }
  if (r.status === 206) return null;
  const cl = r.headers.get('content-length');
  if (cl && +cl > 0) return +cl;
  return null;
}
async function headSize(url, headers, timeoutMs = 7000, extSignal = null) {
  if (extSignal?.aborted) return null;
  const base = ensureBrowserHeaders(headers);
  const to = Math.max(800, Number(timeoutMs) || 7000);
  try {
    const s1 = combineSignals(to, extSignal);
    let r;
    try {
      ({ res: r } = await safeFetch(url, { method: 'HEAD', headers: base, signal: s1.signal }));
    } finally { s1.cleanup(); }
    const n = sizeFromHeaders(r);
    if (n) return n;
  } catch {}
  if (extSignal?.aborted) return null;
  try {
    const s2 = combineSignals(to, extSignal);
    let r;
    try {
      ({ res: r } = await safeFetch(url, { headers: { ...base, Range: 'bytes=0-0' }, signal: s2.signal }));
    } finally { s2.cleanup(); }
    const n = sizeFromHeaders(r);
    try { await r.body?.cancel(); } catch {}
    return n;
  } catch { return null; }
}
const bitrateCache = new Map();
async function measureBitrate(p) {
  const hit = bitrateCache.get(p.url);
  if (hit && Date.now() - hit.t < 600000) return hit.v;
  let kbps = null;
  const declared = declaredBitrate(p.text);
  if (declared) {
    kbps = Math.round(declared / 1000);
  } else {
    const segs = segmentsOf(p.text, 2);
    let bytes = 0, dur = 0;
    const baseUrl = p.finalUrl || p.url;
    for (const s of segs) {
      let segUrl;
      try { segUrl = new URL(s.url, baseUrl).href; } catch { continue; }
      const n = await headSize(segUrl, p.h);
      if (n) { bytes += n; dur += s.dur; }
    }
    if (bytes > 0 && dur > 0) kbps = Math.round((bytes * 8 / 1000) / dur);
  }
  kbps = Number.isFinite(kbps) && kbps > 0 ? kbps : null;
  bitrateCache.set(p.url, { t: Date.now(), v: kbps });
  capMap(bitrateCache, 400);
  return kbps;
}
const kbpsLabel = (kbps) => Number.isFinite(kbps) && kbps > 0 ? (kbps / 1000).toFixed(kbps >= 10000 ? 0 : 1) + ' Mbps' : '';
const resRank = (r) => ({ '2160p': 0, '1440p': 1, '1080p': 2, '720p': 3, '480p': 4 })[r] ?? 9;
const betterStream = (a, b) => (langRankG(a.s.name) - langRankG(b.s.name)) || (resRank(a.res[0]) - resRank(b.res[0])) || ((effectiveBitrateKbps(b.s, b.kbps) || 0) - (effectiveBitrateKbps(a.s, a.kbps) || 0));
// Probe every HLS candidate once: real resolution (measured), audio tracks, playlist text.
const probeCache = new Map();
async function probeAll(type, id, langs = ["en", "tr"], timeoutSec = DEFAULT_TIMEOUT_SEC, disabledRepos = [], disabledProvs = []) {
  const offKey = [...new Set((disabledRepos || []).map(s => String(s || "").toLowerCase()))].sort().join(",");
  const offPKey = [...new Set((disabledProvs || []).map(s => String(s || "").toLowerCase()))].sort().join(",");
  const k = langKey(langs) + "|" + type + "|" + id + (offKey ? ("|off=" + offKey) : "") + (offPKey ? ("|offp=" + offPKey) : "");
  const hit = probeCache.get(k);
  const wantTo = parseInt(timeoutSec, 10) || DEFAULT_TIMEOUT_SEC;
  if (hit && Date.now() - hit.t < 600000 && (hit.to || DEFAULT_TIMEOUT_SEC) >= wantTo) return hit.v;
  const all = (await getStreamsCached(type, id, langs, timeoutSec, disabledRepos, disabledProvs)).all || [];
  const hlsAll = all.filter(s => isLikelyHlsUrl(s.url));
  const byBucket = new Map();
  for (const s of hlsAll) { const r = detectResolution(s.name) || '720p'; if (!byBucket.has(r)) byBucket.set(r, []); byBucket.get(r).push(s); }
  const cand = [];
  for (const r of ['2160p', '1440p', '1080p', '720p', '480p']) { cand.push(...(byBucket.get(r) || []).slice(0, 6)); }
  for (const s of hlsAll) { if (cand.length >= 30) break; if (!cand.includes(s)) cand.push(s); }
  const v = (await runPool(cand, IS_TERMUX ? 4 : IS_LOW_MEM ? 6 : 12, async (s, i) => {
    const t0 = Date.now();
    const p = await pickPrimary(type, id, null, s);
    if (!p) return null;
    if (!Number.isFinite(p.latencyMs) || p.latencyMs <= 0) p.latencyMs = Math.max(1, Date.now() - t0);
    p.order = i;
    p.kbps = await measureBitrate(p);
    p.res = [p.measured ? p.res[0] : (detectResolution(s.name) || '720p')];
    return p;
  })).filter(Boolean).sort(betterStream);
  // ffprobe is expensive: verify only the best two of each claimed resolution.
  const verify = [];
  for (const r of ['2160p', '1440p', '1080p', '720p', '480p']) {
    verify.push(...v.filter(x => x.res[0] === r).slice(0, 2));
  }
  await runPool(verify, IS_TERMUX ? 2 : IS_LOW_MEM ? 3 : 6, async p => {
    if (p.measured) return;
    const w = await probeWidth(proxyUrl(getLocalSelfOrigin(), p.s.url, p.h));
    if (w) p.res = [widthToRes(w)];
  });
  v.sort(betterStream);
  if (v.length > 0) { probeCache.set(k, { t: Date.now(), to: wantTo, v }); capMap(probeCache, IS_LOW_MEM ? 50 : 120); }
  return v;
}
const langRankG = (n) => /Turkish Sub/i.test(n) ? 1 : /\bTurkish\b/i.test(n) ? 0 : 2;
async function pickPrimary(type, id, want, only) {
  const k = type + '|' + id + '|' + (want || '') + '|' + (only ? only.url : '');
  const hit = primaryCache.get(k);
  if (hit && Date.now() - hit.t < 600000) return hit.v;
  const all = only ? [only] : ((await getStreamsCached(type, id)).all || []);
  const cand = (only ? [only] : all).filter(s => isLikelyHlsUrl(s.url) && (!want || (detectResolution(s.name) || '720p') === want)).sort((a, b) =>
    langRankG(a.name) - langRankG(b.name) || (parseInt(detectResolution(b.name)) || 0) - (parseInt(detectResolution(a.name)) || 0));
  let v = null;
  for (const s of cand) {
    const h = ensureBrowserHeaders(s.behaviorHints?.proxyHeaders?.request);
    try {
      const ft0 = Date.now();
      const { res: r, finalUrl: resolvedFinalUrl } = await safeFetch(s.url, { headers: h, signal: AbortSignal.timeout(8000) });
      if (!r.ok) continue;
      const fetchMs = Math.max(1, Date.now() - ft0);
      const finalUrl = resolvedFinalUrl || s.url;
      const text = (await r.text()).replace(/^\uFEFF/, '');
      if (!text.trimStart().startsWith('#EXTM3U')) continue;
      const lines = text.split(/\r?\n/);
      let res = [], audio = [];
      if (text.includes('#EXT-X-STREAM-INF')) {
        const firstVar = lines.find((l, i) => i > 0 && l && !l.startsWith('#') && lines[i - 1].startsWith('#EXT-X-STREAM-INF'));
        if (!firstVar) continue;
        const { res: vr } = await safeFetch(new URL(firstVar.trim(), finalUrl).href, { headers: h, signal: AbortSignal.timeout(8000) });
        if (!vr.ok || !(await vr.text()).replace(/^\uFEFF/, '').trimStart().startsWith('#EXTM3U')) continue;
        for (const l of lines) {
          const m = l.match(/RESOLUTION=(\d+)x\d+/);
          if (m) { const p = widthToRes(+m[1]); if (!res.includes(p)) res.push(p); }
          let a = l.startsWith('#EXT-X-MEDIA:') && /TYPE=AUDIO/.test(l) && (l.match(/NAME="([^"]+)"/) || [])[1];
          if (a) {
            const lc = ((l.match(/LANGUAGE="([^"]+)"/) || [])[1] || '').toLowerCase().slice(0, 2);
            const byCode = { tr: 'T\u00fcrk\u00e7e', en: '\u0130ngilizce', de: 'Almanca', fr: 'Frans\u0131zca', es: '\u0130spanyolca', it: '\u0130talyanca', ru: 'Rus\u00e7a', ar: 'Arap\u00e7a', ja: 'Japonca', ko: 'Korece', hi: 'Hint\u00e7e', pt: 'Portekizce' }[lc];
            if (byCode && /^(audio|track|und|default|stereo)?[ _-]?\d*$/i.test(a)) a = byCode;
          }
          if (a && !audio.includes(a)) audio.push(a);
        }
      } else if (!lines.some(l => l && !l.startsWith('#'))) continue;
      const measured = res.length > 0;
      if (!res.length) res.push(detectResolution(s.name) || '720p');
      res.sort((a, b) => parseInt(b) - parseInt(a));
      const label = audioClass(s.name)[1];
      if (!audio.length || audio.every(a => /^(und|undefined|default|audio|stereo)$/i.test(a))) audio = [label];
      v = { s, url: s.url, finalUrl, h, text, res, audio, label, measured, latencyMs: fetchMs };
      break;
    } catch { continue; }
  }
  primaryCache.set(k, { t: Date.now(), v });
  capMap(primaryCache, IS_LOW_MEM ? 100 : 250);
  return v;
}

async function buildMasterOld(type, id, base) {
  const all = (await getStreamsCached(type, id)).all || [];
  const cand = all.filter(s => /\.m3u8(\?|$)/i.test(s.url));
  const resolved = await Promise.all(cand.map(async s => {
    const h = s.behaviorHints?.proxyHeaders?.request;
    const rm = await resolveMedia(s.url, h);
    return { s, u: rm ? proxyUrl(base, rm.u, h) : null, a: rm && rm.a ? proxyUrl(base, rm.a, h) : null };
  }));
  const seen = new Set();
  const groups = new Map();
  const variants = [];
  for (const { s, u, a } of resolved) {
    if (!u) continue;
    const [g, label, lang] = audioClass(s.name);
    const res = detectResolution(s.name) || '720p';
    const key = g + '|' + res;
    if (seen.has(key)) continue;
    seen.add(key);
    groups.set(g + '|' + res, [label, lang, a, g]);
    const [wh, bw] = RES[res] || ['1280x720', 2000000];
    variants.push({ g, res, wh, bw, u });
  }
  if (!variants.length) return null;
  const out = ['#EXTM3U', '#EXT-X-VERSION:6'];
  for (const [k, [label, lang, a]] of groups)
    out.push('#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a_' + k.replace('|', '_') + '",NAME="' + label + '",LANGUAGE="' + lang + '",DEFAULT=YES,AUTOSELECT=YES' + (a ? ',URI="' + a + '"' : ''));
  variants.sort((a, b) => gRank(a.g) - gRank(b.g) || b.bw - a.bw);
  for (const v of variants)
    out.push('#EXT-X-STREAM-INF:BANDWIDTH=' + v.bw + ',RESOLUTION=' + v.wh + ',CODECS="avc1.640028,mp4a.40.2",AUDIO="a_' + v.g + '_' + v.res + '"', v.u);
  return out.join('\n') + '\n';
}

// Every response carries an exact Content-Length and honours Range, because Nuvio's
// player runs ffmpeg with reconnect_streamed=1 and treats unknown-length bodies as
// broken connections (endless reconnects -> audio only, black video, growing duration).
function sanitizeProxyContentType(rawCt) {
  const base = String(rawCt || '').split(';')[0].trim().toLowerCase();
  if (/^(?:video|audio)\/[a-z0-9.+-]+$/.test(base)) return base;
  if (base === 'application/vnd.apple.mpegurl' || base === 'application/x-mpegurl' || base === 'text/vtt' || base === 'application/dash+xml' || base === 'image/jpeg' || base === 'image/png' || base === 'image/webp' || base === 'application/octet-stream') return base;
  return 'application/octet-stream';
}
function sendBuf(req, res, buf, type) {
  const len = buf.length;
  const base = {
    'Content-Type': sanitizeProxyContentType(type),
    'Access-Control-Allow-Origin': '*',
    'Accept-Ranges': 'bytes',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; sandbox",
  };
  if (/mpegurl/i.test(String(type || ''))) {
    base['Cache-Control'] = 'no-store, no-cache, must-revalidate';
    base['Pragma'] = 'no-cache';
  }
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  if (m && (m[1] !== '' || m[2] !== '')) {
    let start = m[1] === '' ? Math.max(0, len - +m[2]) : +m[1];
    let end = m[1] !== '' && m[2] !== '' ? Math.min(+m[2], len - 1) : len - 1;
    if (start >= len || start > end) {
      res.writeHead(416, { ...base, 'Content-Range': 'bytes */' + len, 'Content-Length': 0 });
      res.end();
      return;
    }
    res.writeHead(206, { ...base, 'Content-Range': 'bytes ' + start + '-' + end + '/' + len, 'Content-Length': end - start + 1 });
    res.end(req.method === 'HEAD' ? undefined : buf.subarray(start, end + 1));
    return;
  }
  res.writeHead(200, { ...base, 'Content-Length': len });
  res.end(req.method === 'HEAD' ? undefined : buf);
}

const bodyCache = new Map();
const inflightBodies = new Map();
const BODY_CACHE_MAX_BYTES = IS_TERMUX ? 12 * 1024 * 1024 : IS_LOW_MEM ? 16 * 1024 * 1024 : 64 * 1024 * 1024;
const BODY_CACHE_MAX_ENTRIES = IS_TERMUX ? 24 : IS_LOW_MEM ? 30 : 80;
const BODY_CACHE_MAX_ITEM_BYTES = 4 * 1024 * 1024;
let bodyCacheBytes = 0;
function stableHeaderKey(h) {
  if (!h || typeof h !== 'object') return '';
  return Object.keys(h).sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()))
    .map(k => k.toLowerCase() + ':' + String(h[k] ?? '')).join('|');
}
function setBodyCache(key, entry) {
  const sz = entry && entry.buf ? entry.buf.length : 0;
  if (sz > BODY_CACHE_MAX_ITEM_BYTES) return;
  const prev = bodyCache.get(key);
  if (prev && prev.buf) bodyCacheBytes = Math.max(0, bodyCacheBytes - prev.buf.length);
  bodyCache.delete(key);
  bodyCache.set(key, entry);
  bodyCacheBytes += sz;
  while (bodyCache.size > BODY_CACHE_MAX_ENTRIES || bodyCacheBytes > BODY_CACHE_MAX_BYTES) {
    const oldestKey = bodyCache.keys().next().value;
    if (oldestKey === undefined) break;
    const oldest = bodyCache.get(oldestKey);
    bodyCache.delete(oldestKey);
    if (oldest && oldest.buf) bodyCacheBytes = Math.max(0, bodyCacheBytes - oldest.buf.length);
  }
}
function safeProxyHostname(rawUrl) {
  try {
    const h = new URL(String(rawUrl || '')).hostname;
    return h ? h.replace(/^\[|\]$/g, '').toLowerCase().slice(0, 128) : '';
  } catch {
    return '';
  }
}
async function cancelProxyUpstream(up) {
  if (!up) return;
  try { await up.cancel?.(); } catch {}
  try { await up.body?.cancel?.(); } catch {}
}
function waitProxyRetryDelay(ms, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve(false);
    const t = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve(true);
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      resolve(false);
    };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
  });
}
async function fetchProxyUpstream(url, init, extSignal, canRetryFn, fetchFn = safeFetch) {
  const method = String(init?.method || 'GET').toUpperCase();
  const retryableMethod = method === 'GET' || method === 'HEAD';
  let allowIncompleteChain = false;
  if (retryableMethod) {
    try {
      const pu = new URL(String(url || ''));
      allowIncompleteChain = (pu.protocol === 'http:' || pu.protocol === 'https:') && !isInternalHubUrl(pu);
    } catch {}
  }
  const attempt = async (overrideHeaders = null) => {
    const sig = combineSignals(30000, extSignal);
    try {
      const reqInit = overrideHeaders ? { ...init, headers: overrideHeaders } : { ...init };
      return await fetchFn(url, { ...reqInit, ...(allowIncompleteChain ? { allowIncompleteChain: true } : {}), signal: sig.signal });
    } finally {
      sig.cleanup();
    }
  };
  let fUp;
  try {
    fUp = await attempt();
  } catch (err) {
    if (
      retryableMethod &&
      isTransientProxySocketError(err) &&
      (!canRetryFn || canRetryFn()) &&
      !(extSignal && extSignal.aborted)
    ) {
      const waited = await waitProxyRetryDelay(250, extSignal);
      if (waited && (!canRetryFn || canRetryFn()) && !(extSignal && extSignal.aborted)) {
        fUp = await attempt();
      } else {
        throw err;
      }
    } else {
      throw err;
    }
  }
  if (
    retryableMethod &&
    (fUp.res.status === 502 || fUp.res.status === 503) &&
    (!canRetryFn || canRetryFn()) &&
    !(extSignal && extSignal.aborted)
  ) {
    await cancelProxyUpstream(fUp.res);
    const waited = await waitProxyRetryDelay(250, extSignal);
    if (waited && (!canRetryFn || canRetryFn()) && !(extSignal && extSignal.aborted)) {
      fUp = await attempt();
    }
  } else if (
    retryableMethod &&
    (fUp.res.status === 400 || fUp.res.status === 403) &&
    hasRefererOrOriginHeader(init?.headers) &&
    (!canRetryFn || canRetryFn()) &&
    !(extSignal && extSignal.aborted)
  ) {
    await cancelProxyUpstream(fUp.res);
    fUp = await attempt(stripRefererOriginHeaders(init.headers));
  }
  return fUp;
}
async function fetchBody(u, h, extSignal) {
  const effH = ensureBrowserHeaders(h);
  const cacheKey = u + '|' + stableHeaderKey(effH);
  const hit = bodyCache.get(cacheKey);
  if (hit && Date.now() - hit.t < 120000) return hit;
  if (extSignal && extSignal.aborted) {
    throw (extSignal.reason instanceof Error ? extSignal.reason : Object.assign(new Error('aborted'), { name: 'AbortError' }));
  }
  const sharedPromise = singleflight(inflightBodies, cacheKey, async () => {
    const reHit = bodyCache.get(cacheKey);
    if (reHit && Date.now() - reHit.t < 120000) return reHit;
    const { res: r, finalUrl } = await fetchProxyUpstream(u, { headers: effH }, null, null);
    if (!r.ok) {
      await cancelProxyUpstream(r);
      throw Object.assign(new Error('upstream ' + r.status), { status: r.status });
    }
    const v = { t: Date.now(), buf: await readResponseBuf(r, 16 * 1024 * 1024), ct: r.headers.get('content-type'), finalUrl: finalUrl || u };
    const isLiveM3u = v.buf.length < 512 * 1024 && v.buf.subarray(0, 1024).toString('utf8').replace(/^\uFEFF/, '').trimStart().startsWith('#EXTM3U') && !v.buf.includes(Buffer.from('#EXT-X-ENDLIST'));
    if (!isLiveM3u && v.buf.length <= BODY_CACHE_MAX_ITEM_BYTES) setBodyCache(cacheKey, v);
    return v;
  });
  if (!extSignal) return sharedPromise;
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(extSignal.reason instanceof Error ? extSignal.reason : Object.assign(new Error('aborted'), { name: 'AbortError' }));
    if (extSignal.aborted) return onAbort();
    extSignal.addEventListener('abort', onAbort, { once: true });
    sharedPromise.then(
      (v) => { extSignal.removeEventListener('abort', onAbort); resolve(v); },
      (e) => { extSignal.removeEventListener('abort', onAbort); reject(e); }
    );
  });
}

async function pipeProxyBody(up, res) {
  if (res.destroyed || res.writableEnded || !up.body) { if (!res.writableEnded && !res.destroyed) res.end(); return; }
  const src = Readable.fromWeb(up.body);
  const ce = String(up.headers.get('content-encoding') || '').split(',')[0].trim().toLowerCase();
  let decomp = null;
  if (ce === 'gzip' || ce === 'x-gzip') decomp = zlib.createGunzip();
  else if (ce === 'deflate') decomp = zlib.createInflate();
  else if (ce === 'br') decomp = zlib.createBrotliDecompress();
  const onClose = () => { if (!res.writableEnded) { try { src.destroy(); } catch {} if (decomp) { try { decomp.destroy(); } catch {} } } };
  res.once('close', onClose);
  await new Promise((resolve) => {
    const done = () => { res.removeListener('close', onClose); resolve(); };
    if (decomp) pipeline(src, decomp, res, done);
    else pipeline(src, res, done);
  });
}

async function handleProxy(req, res, token) {
  const spec = verifyProxyToken(token);
  if (!spec) {
    const msg = Buffer.from('Forbidden proxy token');
    res.writeHead(403, { 'Content-Length': msg.length });
    res.end(msg);
    return;
  }
  const ac = new AbortController();
  res.on('close', () => { if (!res.writableEnded) ac.abort(); });
  if (!(await resolveAllowedProxyUrl(spec.u))) {
    if (ac.signal.aborted || res.destroyed || res.writableEnded) return;
    const msg = Buffer.from('Forbidden proxy target');
    res.writeHead(403, { 'Content-Length': msg.length, 'Access-Control-Allow-Origin': '*' });
    res.end(msg);
    return;
  }
  if (ac.signal.aborted || res.destroyed || res.writableEnded) return;
  const base = safeOrigin(req);
  let upHost = safeProxyHostname(spec.u);
  const canRetry = () => !res.headersSent && !req.destroyed && !ac.signal.aborted && !res.destroyed && !res.writableEnded;
  try {
    const effH = ensureBrowserHeaders(spec.h);
    const cacheKey = spec.u + '|' + stableHeaderKey(effH);
    const cached = bodyCache.get(cacheKey);
    const hasFreshCache = !!(cached && Date.now() - cached.t < 120000);
    const reqUrlStr = String(req.url || '');
    const isExplicitSegReq = /\.(ts|m4s|mp4|m4a|aac|mkv|webm|vtt|webvtt|srt|key|bin)(\?|$)/i.test(reqUrlStr);
    const isSubPlaylistReq = /\/sub\.m3u8(\?|$)/i.test(reqUrlStr);
    const isPlaylistHint = !isExplicitSegReq && (isLikelyHlsUrl(spec.u) || /\.m3u8(\?|$)/i.test(reqUrlStr));
    if (!hasFreshCache && !isPlaylistHint && (req.method === 'HEAD' || req.headers.range)) {
      const upHdrs = { ...effH };
      if (req.headers.range) upHdrs.Range = req.headers.range;
      const fUp = await fetchProxyUpstream(spec.u, { method: req.method === 'HEAD' ? 'HEAD' : 'GET', headers: upHdrs }, ac.signal, canRetry);
      const up = fUp.res;
      upHost = safeProxyHostname(fUp.finalUrl || spec.u) || upHost;
      if (ac.signal.aborted || res.destroyed || res.writableEnded) { await cancelProxyUpstream(up); return; }
      if (!up.ok && up.status !== 206 && up.status !== 416) {
        markPlayCandidateFailed(spec, 'proxy_http_' + up.status, false);
        telemetry.recordDiagEvent({ kind: 'proxy_err', slug: spec.l || '', status: up.status, msg: 'upstream ' + up.status + (upHost ? ' (' + upHost + ')' : '') });
      }
      const outH = {
        'Access-Control-Allow-Origin': '*',
        'Accept-Ranges': up.headers.get('accept-ranges') || 'bytes',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
      };
      const hasEnc = Boolean(up.headers.get('content-encoding'));
      for (const hk of ['content-type', 'content-length', 'content-range']) {
        if (hk === 'content-length' && hasEnc) continue;
        const hv = up.headers.get(hk);
        if (hv) outH[hk] = hk === 'content-type' ? sanitizeProxyContentType(hv) : hv;
      }
      if (!outH['content-type']) outH['content-type'] = 'application/octet-stream';
      if (up.ok || up.status === 206) markPlayCandidateSucceeded(spec);
      res.writeHead(up.status, outH);
      if (req.method === 'HEAD' || !up.body) { res.end(); return; }
      await pipeProxyBody(up, res);
      return;
    }
    let r;
    if (!hasFreshCache && !isPlaylistHint) {
      const fUp = await fetchProxyUpstream(spec.u, { method: req.method === 'HEAD' ? 'HEAD' : 'GET', headers: effH }, ac.signal, canRetry);
      const up = fUp.res;
      const upFinalUrl = fUp.finalUrl;
      upHost = safeProxyHostname(upFinalUrl || spec.u) || upHost;
      if (ac.signal.aborted || res.destroyed || res.writableEnded) { await cancelProxyUpstream(up); return; }
      if (!up.ok) {
        await cancelProxyUpstream(up);
        throw Object.assign(new Error('upstream ' + up.status), { status: up.status });
      }
      const ct = String(up.headers.get('content-type') || '');
      const cl = parseInt(up.headers.get('content-length') || '0', 10);
      if ((cl > BODY_CACHE_MAX_ITEM_BYTES && !/mpegurl/i.test(ct)) || (cl === 0 && !/mpegurl/i.test(ct) && !isLikelyHlsUrl(upFinalUrl || spec.u))) {
        const outH = {
          'Access-Control-Allow-Origin': '*',
          'Accept-Ranges': up.headers.get('accept-ranges') || 'bytes',
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "default-src 'none'; sandbox",
        };
        const hasEnc = Boolean(up.headers.get('content-encoding'));
        for (const hk of ['content-type', 'content-length', 'content-range']) {
          if (hk === 'content-length' && hasEnc) continue;
          const hv = up.headers.get(hk);
          if (hv) outH[hk] = hk === 'content-type' ? sanitizeProxyContentType(hv) : hv;
        }
        if (!outH['content-type']) outH['content-type'] = 'application/octet-stream';
        if (/\.ts(\?|$)/i.test(reqUrlStr) && (!outH['content-type'] || outH['content-type'] === 'application/octet-stream')) {
          outH['content-type'] = 'video/mp2t';
        }
        if (ac.signal.aborted || res.destroyed || res.writableEnded) { try { await up.cancel?.(); } catch {} return; }
        res.writeHead(up.status, outH);
        if (req.method === 'HEAD' || !up.body) { res.end(); return; }
        await pipeProxyBody(up, res);
        return;
      }
      const buf = await readResponseBuf(up, BODY_CACHE_MAX_ITEM_BYTES);
      r = { t: Date.now(), buf, ct: up.headers.get('content-type'), finalUrl: upFinalUrl || spec.u };
      if (buf.length <= BODY_CACHE_MAX_ITEM_BYTES) setBodyCache(cacheKey, r);
    } else {
      r = await fetchBody(spec.u, effH, ac.signal);
      if (r && r.finalUrl) upHost = safeProxyHostname(r.finalUrl) || upHost;
    }
    const buf = r.buf;
    const headText = buf.subarray(0, 1024).toString('utf8').replace(/^\uFEFF/, '').trimStart();
    if (headText.startsWith('#EXTM3U')) {
      const plStr = buf.toString('utf8');
      if (isPlaceholderErrorHls(plStr, r.finalUrl || spec.u)) {
        markPlayCandidateFailed(spec, 'proxy_limit_placeholder', false);
        telemetry.recordDiagEvent({ kind: 'proxy_err', slug: spec.l || '', status: 502, msg: 'limit_placeholder_hls' + (upHost ? ' (' + upHost + ')' : '') });
        res.writeHead(502, { 'Content-Length': 0, 'Access-Control-Allow-Origin': '*' });
        res.end();
        return;
      }
      sendBuf(req, res, Buffer.from(rewritePlaylist(plStr, r.finalUrl || spec.u, effH, base, spec.l || '', { isSubPlaylist: isSubPlaylistReq, fb: spec.fb || null }), 'utf8'), 'application/vnd.apple.mpegurl');
      return;
    }
    if (isPlaylistHint && looksLikeHtmlBuf(buf)) {
      markPlayCandidateFailed(spec, 'proxy_html', false);
      telemetry.recordDiagEvent({ kind: 'proxy_err', slug: spec.l || '', status: 502, msg: 'playlist_html_response' + (upHost ? ' (' + upHost + ')' : '') });
      res.writeHead(502, { 'Content-Length': 0, 'Access-Control-Allow-Origin': '*' });
      res.end();
      return;
    }
    let body = buf;
    if (buf[0] === 0x89 && buf.subarray(1, 4).toString() === 'PNG') {
      let off = -1;
      for (let o = 0; o < 1024 && off < 0; o++) {
        let c = 0;
        for (let k = 0; k < 6; k++) if (buf[o + k * 188] === 0x47) c++;
        if (c === 6) off = o;
      }
      if (off >= 0) body = buf.subarray(off);
    }
    markPlayCandidateSucceeded(spec);
    const isWebVtt = /^WEBVTT(?:\s|$)/i.test(headText);
    sendBuf(req, res, body, body[0] === 0x47 ? 'video/mp2t' : (isWebVtt ? 'text/vtt' : (r.ct || 'application/octet-stream')));
  } catch (e) {
    if (ac.signal.aborted || res.destroyed || res.writableEnded) return;
    const isTo = e?.name === 'TimeoutError' || e?.name === 'AbortError' || /timeout|abort/i.test(String(e?.message || ''));
    markPlayCandidateFailed(spec, e?.status ? ('proxy_http_' + e.status) : (isTo ? 'proxy_timeout' : 'proxy_error'), isTo);
    const msg = Buffer.from(String(e?.message || e || 'proxy error'));
    const st = Number.isInteger(e?.status) && e.status >= 400 && e.status <= 599 ? e.status : 502;
    telemetry.recordDiagEvent({ kind: 'proxy_err', slug: spec.l || '', status: st, msg: (isTo ? 'timeout: ' : '') + String(e?.message || 'proxy error') + (upHost ? ' (' + upHost + ')' : '') });
    if (!res.headersSent) {
      res.writeHead(st, { 'Content-Length': msg.length, 'Access-Control-Allow-Origin': '*' });
      res.end(msg);
    } else {
      try { res.end(); } catch {}
    }
  }
}

const hubSeqGates = new Map();
const HUB_SEQ_GRACE_MS = 300;
function getHubSeqGate(key, slug) {
  const now = Date.now();
  for (const [k, g] of hubSeqGates) {
    if (now - g.t > 45000) {
      if (g.cleanupTimer) { clearTimeout(g.cleanupTimer); g.cleanupTimer = null; }
      hubSeqGates.delete(k);
    }
  }
  let g = hubSeqGates.get(key);
  if (g && ((slug && g.done.has(slug)) || (g.seen.size > 0 && g.seen.size === g.done.size && (now - g.createdAt) >= HUB_SEQ_GRACE_MS))) {
    if (g.cleanupTimer) { clearTimeout(g.cleanupTimer); g.cleanupTimer = null; }
    hubSeqGates.delete(key);
    g = null;
  }
  if (!g) {
    g = { key, createdAt: now, t: now, seen: new Set(), done: new Set(), waiters: [], cleanupTimer: null };
    hubSeqGates.set(key, g);
    capMap(hubSeqGates, 100);
  }
  if (g.cleanupTimer) { clearTimeout(g.cleanupTimer); g.cleanupTimer = null; }
  g.t = now;
  return g;
}
function waitHubTurn(gate, slug, order, customMaxWaitMs) {
  const myIdx = order.indexOf(slug);
  if (myIdx <= 0) return Promise.resolve();
  const prevs = order.slice(0, myIdx);
  const graceRemaining = () => Math.max(0, HUB_SEQ_GRACE_MS - (Date.now() - gate.createdAt));
  const ready = () => prevs.every(p => gate.done.has(p) || (!gate.seen.has(p) && graceRemaining() <= 0));
  if (ready()) return Promise.resolve();
  return new Promise(res => {
    let done = false;
    let graceTm = null;
    const check = () => { if (ready()) finish(); };
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(tm);
      if (graceTm) clearTimeout(graceTm);
      const idx = gate.waiters.indexOf(check);
      if (idx !== -1) gate.waiters.splice(idx, 1);
      res();
    };
    const fallbackMax = order.includes("mix") ? 28000 : 24000;
    const maxWaitMs = Number.isFinite(customMaxWaitMs) && customMaxWaitMs > 0 ? customMaxWaitMs : fallbackMax;
    const tm = setTimeout(finish, maxWaitMs);
    const remGrace = graceRemaining();
    if (remGrace > 0) graceTm = setTimeout(check, remGrace + 10);
    gate.waiters.push(check);
  });
}
function markHubDone(gate, slug) {
  gate.done.add(slug);
  const ws = gate.waiters.slice();
  for (const w of ws) try { w(); } catch {}
  if (gate.seen.size > 0 && gate.seen.size === gate.done.size) {
    if (gate.cleanupTimer) clearTimeout(gate.cleanupTimer);
    const delay = Math.max(50, HUB_SEQ_GRACE_MS + 50 - (Date.now() - gate.createdAt));
    gate.cleanupTimer = setTimeout(() => {
      gate.cleanupTimer = null;
      if (hubSeqGates.get(gate.key) === gate && gate.seen.size === gate.done.size && gate.waiters.length === 0) {
        hubSeqGates.delete(gate.key);
      }
    }, delay);
  }
}

function readJsonBody(req, maxBytes = 65536) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;
    const done = (fn, val) => {
      if (settled) return;
      settled = true;
      fn(val);
    };
    req.on("data", (chunk) => {
      if (settled) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.length;
      if (total > maxBytes) {
        const err = new Error("Payload too large");
        err.status = 413;
        done(reject, err);
        try { req.resume(); } catch {}
        return;
      }
      chunks.push(buf);
    });
    req.on("end", () => {
      if (settled) return;
      const raw = Buffer.concat(chunks).toString("utf8");
      try {
        done(resolve, JSON.parse(raw));
      } catch {
        const err = new Error("Invalid JSON");
        err.status = 400;
        done(reject, err);
      }
    });
    req.on("error", (e) => {
      const err = new Error(e?.message || "Request read error");
      err.status = 400;
      done(reject, err);
    });
    req.once("aborted", () => {
      const err = new Error("Request aborted");
      err.status = 400;
      done(reject, err);
    });
    req.once("close", () => {
      if (!req.complete && !settled) {
        const err = new Error("Request closed prematurely");
        err.status = 400;
        done(reject, err);
      }
    });
  });
}

const UPDATE_REPO = (process.env.LANETTIRR_UPDATE_REPO || "0mamiis/lanettirr").trim();
const UPDATE_BRANCH = (process.env.LANETTIRR_UPDATE_BRANCH || "main").trim();
const UPDATE_CHECK_TTL = 15 * 60 * 1000;
let updateCheckCache = null;

function getLocalVersion() {
  const candidates = [path.join(__dirname, "VERSION"), path.join(__dirname, "..", "VERSION")];
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) {
        const raw = fs.readFileSync(p, "utf8").trim().replace(/^v/i, "");
        if (raw) return raw;
      }
    } catch {}
  }
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, "package.json"), "utf8"));
    if (pkg && pkg.version) return String(pkg.version).trim().replace(/^v/i, "");
  } catch {}
  return "2.1.30";
}

function compareSemver(a, b) {
  const parse = (v) => String(v || "").trim().replace(/^v/i, "").split("-")[0].split(".").map(n => parseInt(n, 10) || 0);
  const pa = parse(a);
  const pb = parse(b);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  return 0;
}

function isAndroidApkEnv() { return process.env.IS_ANDROID_APK === "1"; }
function canSelfUpdateNow() { return Boolean(resolveUpdaterScript()) || isAndroidApkEnv(); }
function resolveUpdaterScript() {
  const custom = (process.env.LANETTIRR_UPDATER || "").trim();
  if (custom && fs.existsSync(custom)) {
    const type = custom.toLowerCase().endsWith(".ps1") ? "ps1" : "sh";
    const parent = path.dirname(custom);
    const rootDir = path.basename(parent).toLowerCase() === "scripts" ? path.dirname(parent) : parent;
    return { type, scriptPath: custom, rootDir };
  }
  if (process.platform === "win32") {
    const cands = [
      { scriptPath: path.join(__dirname, "..", "scripts", "update.ps1"), rootDir: path.join(__dirname, "..") },
      { scriptPath: path.join(__dirname, "scripts", "update.ps1"), rootDir: __dirname },
    ];
    for (const c of cands) {
      if (fs.existsSync(c.scriptPath)) return { type: "ps1", scriptPath: c.scriptPath, rootDir: c.rootDir };
    }
  } else {
    const cands = [
      { scriptPath: path.join(__dirname, "..", "update.sh"), rootDir: path.join(__dirname, "..") },
      { scriptPath: path.join(__dirname, "update.sh"), rootDir: __dirname },
      { scriptPath: path.join(__dirname, "..", "guncelle.sh"), rootDir: path.join(__dirname, "..") },
      { scriptPath: path.join(__dirname, "guncelle.sh"), rootDir: __dirname },
    ];
    for (const c of cands) {
      if (fs.existsSync(c.scriptPath)) return { type: "sh", scriptPath: c.scriptPath, rootDir: c.rootDir };
    }
  }
  return null;
}

function getUpdateStatusFile() {
  if (process.env.NUVIO_DATA_DIR) return path.join(DATA_DIR, "update-status.json");
  const upd = resolveUpdaterScript();
  if (upd) return path.join(upd.rootDir, ".runtime", "update-status.json");
  return path.join(DATA_DIR, "update-status.json");
}

function writeUpdateStatusFile(obj) {
  const file = getUpdateStatusFile();
  writeJsonAtomic(file, JSON.stringify(obj, null, 2));
}

function readUpdateStatus() {
  const curVer = getLocalVersion();
  const fallback = { running: false, stage: "idle", percent: 0, message: "", done: false, error: null, currentVersion: curVer, targetVersion: null, startedAt: null, updatedAt: null };
  try {
    const file = getUpdateStatusFile();
    if (!fs.existsSync(file)) return fallback;
    const raw = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!raw || typeof raw !== "object") return fallback;
    const out = Object.assign({}, fallback, raw);
    out.currentVersion = curVer;
    if (out.running) {
      const age = out.updatedAt ? (Date.now() - Date.parse(out.updatedAt)) : NaN;
      let deadPid = false;
      if (Number.isInteger(out.pid) && out.pid > 0 && (!Number.isFinite(age) || age > 5000)) {
        try {
          process.kill(out.pid, 0);
        } catch (err) {
          if (err && err.code === "ESRCH") deadPid = true;
        }
      }
      if (Number.isFinite(age) && age > 10 * 60 * 1000) {
        out.running = false;
        out.stage = "error";
        out.error = "Update timed out";
      } else if (deadPid) {
        out.running = false;
        if (out.targetVersion && compareSemver(curVer, out.targetVersion) >= 0 && out.stage === "restart") {
          out.stage = "done";
          out.done = true;
          out.percent = 100;
          out.error = null;
        } else {
          out.stage = "error";
          out.error = "Updater process stopped unexpectedly";
        }
        try { writeUpdateStatusFile(out); } catch {}
      }
    }
    return out;
  } catch {
    return fallback;
  }
}

async function checkRemoteUpdate(force = false) {
  const currentVersion = getLocalVersion();
  const canSelfUpdate = canSelfUpdateNow();
  const repoUrl = "https://github.com/" + UPDATE_REPO;
  if (!force && updateCheckCache && (Date.now() - updateCheckCache.at < UPDATE_CHECK_TTL)) {
    const cached = Object.assign({}, updateCheckCache.data, {
      currentVersion,
      canSelfUpdate,
      updateAvailable: updateCheckCache.data.latestVersion ? compareSemver(updateCheckCache.data.latestVersion, currentVersion) > 0 : false,
      cached: true,
    });
    return cached;
  }
  try {
    const verUrl = `https://raw.githubusercontent.com/${UPDATE_REPO}/${UPDATE_BRANCH}/VERSION?t=${Date.now()}`;
    const res = await fetch(verUrl, {
      signal: AbortSignal.timeout(8000),
      headers: { "User-Agent": "Lanettirr-Bridge/" + currentVersion, "Cache-Control": "no-cache" },
    });
    if (!res.ok) throw new Error("HTTP " + res.status);
    const latestVersion = (await res.text()).trim().replace(/^v/i, "");
    if (!/^[0-9]+[.][0-9]+(?:[.][0-9]+)?/.test(latestVersion)) throw new Error("Invalid remote VERSION");
    const data = {
      ok: true,
      currentVersion,
      latestVersion,
      updateAvailable: compareSemver(latestVersion, currentVersion) > 0,
      canSelfUpdate,
      repoUrl,
      checkedAt: new Date().toISOString(),
      cached: false,
      error: null,
    };
    updateCheckCache = { at: Date.now(), data };
    return data;
  } catch (e) {
    return {
      ok: false,
      currentVersion,
      latestVersion: null,
      updateAvailable: false,
      canSelfUpdate,
      repoUrl,
      checkedAt: new Date().toISOString(),
      cached: false,
      error: (e && e.message) ? String(e.message) : "network_error",
    };
  }
}

function startSelfUpdate(targetVersion) {
  const cur = readUpdateStatus();
  if (cur.running) return { ok: false, status: 409, error: "already_running", update: cur };
  const upd = resolveUpdaterScript();
  const androidOta = !upd && isAndroidApkEnv();
  if (!upd && !androidOta) return { ok: false, status: 400, error: "updater_not_found" };
  const statusFile = getUpdateStatusFile();
  const curVer = getLocalVersion();
  const cleanTarget = String(targetVersion || "").trim().replace(/^v/i, "");
  if (cleanTarget && !/^\d+(?:\.\d+){1,3}(?:-[a-z0-9.-]+)?$/i.test(cleanTarget)) {
    return { ok: false, status: 400, error: "invalid_target_version" };
  }
  const now = new Date().toISOString();
  const initStatus = {
    running: true,
    stage: "starting",
    percent: 5,
    message: "Starting update...",
    done: false,
    error: null,
    currentVersion: curVer,
    targetVersion: cleanTarget || null,
    startedAt: now,
    updatedAt: now,
  };
  writeUpdateStatusFile(initStatus);
  updateCheckCache = null;
  if (androidOta) {
    telemetry.recordFeatureRequest("ota_update");
    const bbPort = getCsHostPort();
    const token = String(process.env.CS_HOST_TOKEN || "").trim();
    const payload = JSON.stringify({ targetVersion: cleanTarget || "" });
    const req = http.request({ hostname: "127.0.0.1", port: bbPort, path: "/ota/start", method: "POST", headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload), "X-CS-Host-Token": token } }, (resp) => {
      let body = "";
      resp.on("data", (d) => { body += String(d); });
      resp.on("end", () => {
        if (resp.statusCode && resp.statusCode >= 400) {
          let errMsg = "OTA trigger HTTP " + resp.statusCode;
          try { const j = JSON.parse(body); if (j && j.error) errMsg = String(j.error); } catch {}
          telemetry.recordDiagEvent({ kind: "ota_err", status: resp.statusCode, msg: errMsg });
          try { writeUpdateStatusFile(Object.assign({}, initStatus, { running: false, stage: "error", error: errMsg, updatedAt: new Date().toISOString() })); } catch {}
        }
      });
    });
    req.setTimeout(10000, () => { req.destroy(new Error("OTA trigger timeout")); });
    req.on("error", (err) => {
      telemetry.recordDiagEvent({ kind: "ota_err", msg: String(err && err.message ? err.message : err) });
      try { writeUpdateStatusFile(Object.assign({}, initStatus, { running: false, stage: "error", error: String(err && err.message ? err.message : err), updatedAt: new Date().toISOString() })); } catch {}
    });
    req.end(payload);
    return { ok: true, status: 200, started: true, update: initStatus };
  }
  telemetry.recordFeatureRequest("self_update");
  const { spawn } = require("child_process");
  let cmd, args;
  if (upd.type === "ps1") {
    const sysPs = path.join(process.env.WINDIR || "C:/Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
    cmd = fs.existsSync(sysPs) ? sysPs : "powershell.exe";
    let runPsPath = upd.scriptPath;
    let cleanupSelf = false;
    try {
      const tmpCopy = path.join(require("os").tmpdir(), "lanettirr-update-" + process.pid + "-" + Date.now() + ".ps1");
      fs.copyFileSync(upd.scriptPath, tmpCopy);
      runPsPath = tmpCopy;
      cleanupSelf = true;
    } catch {}
    args = ["-NoProfile", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-File", runPsPath, "-FromUi", "-RootDir", upd.rootDir, "-StatusFile", statusFile, "-Repo", UPDATE_REPO, "-Branch", UPDATE_BRANCH];
    if (cleanupSelf) args.push("-CleanupSelf");
    if (cleanTarget) args.push("-TargetVersion", cleanTarget);
  } else {
    let runScriptPath = upd.scriptPath;
    let cleanupSelf = false;
    try {
      const tmpCopy = path.join(require("os").tmpdir(), "lanettirr-guncelle-" + process.pid + "-" + Date.now() + ".sh");
      fs.copyFileSync(upd.scriptPath, tmpCopy);
      try { fs.chmodSync(tmpCopy, 0o755); } catch {}
      runScriptPath = tmpCopy;
      cleanupSelf = true;
    } catch {}
    cmd = "bash";
    args = [runScriptPath, "--from-ui", "--root", upd.rootDir, "--status-file", statusFile, "--repo", UPDATE_REPO, "--branch", UPDATE_BRANCH];
    if (cleanupSelf) args.push("--cleanup-self");
    if (cleanTarget) args.push("--target-version", cleanTarget);
  }
  try {
    const childEnv = Object.assign({}, process.env);
    delete childEnv.PORT;
    delete childEnv.MEGA_PORT;
    delete childEnv.NODE_OPTIONS;
    if (upd.type === "ps1") {
      // Windows PowerShell 5.1 exits 0 without executing -File when spawned with Node's detached:true (DETACHED_PROCESS).
      // Launch via Start-Process -WindowStyle Hidden -PassThru so the updater runs hidden in its own independent process tree.
      const quoteWinArg = (s) => {
        const str = String(s);
        if (str.length > 0 && !/[\s"]/.test(str)) return str;
        return '"' + str.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1') + '"';
      };
      const launcherEnv = Object.assign({}, childEnv, {
        LANETTIRR_UPD_PS: cmd,
        LANETTIRR_UPD_CWD: upd.rootDir,
        LANETTIRR_UPD_ARGLINE: args.map(quoteWinArg).join(" "),
      });
      const launcherCmd =
        "$p = Start-Process -FilePath $env:LANETTIRR_UPD_PS -ArgumentList $env:LANETTIRR_UPD_ARGLINE -WorkingDirectory $env:LANETTIRR_UPD_CWD -WindowStyle Hidden -PassThru;" +
        " if ($p) { Write-Output $p.Id }";
      const launcher = spawn(cmd, ["-NoProfile", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-Command", launcherCmd], {
        cwd: upd.rootDir,
        env: launcherEnv,
        detached: false,
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      });
      let outBuf = "";
      let errBuf = "";
      if (launcher.stdout) launcher.stdout.on("data", (d) => { outBuf += String(d); });
      if (launcher.stderr) launcher.stderr.on("data", (d) => { errBuf += String(d); });
      launcher.on("error", (err) => {
        try {
          writeUpdateStatusFile(Object.assign({}, initStatus, { running: false, stage: "error", error: String(err && err.message ? err.message : err), updatedAt: new Date().toISOString() }));
        } catch {}
      });
      launcher.on("close", (code) => {
        const spawnedPid = parseInt(outBuf.trim().split(/\r?\n/).pop() || "", 10);
        if (code === 0 && Number.isInteger(spawnedPid) && spawnedPid > 0) {
          initStatus.pid = spawnedPid;
          try {
            const latest = readUpdateStatus();
            if (!latest || (latest.stage === "starting" && !latest.pid)) {
              writeUpdateStatusFile(initStatus);
            }
          } catch {}
        } else if (code !== 0) {
          try {
            const latest = readUpdateStatus();
            if (!latest || latest.stage === "starting") {
              writeUpdateStatusFile(Object.assign({}, initStatus, { running: false, stage: "error", error: (errBuf.trim() || ("Updater launcher exited with code " + code)), updatedAt: new Date().toISOString() }));
            }
          } catch {}
        }
      });
      launcher.unref();
    } else {
      const child = spawn(cmd, args, { cwd: upd.rootDir, env: childEnv, detached: true, stdio: "ignore", windowsHide: true });
      if (child && Number.isInteger(child.pid) && child.pid > 0) {
        initStatus.pid = child.pid;
        try {
          const latest = readUpdateStatus();
          if (!latest || (latest.stage === "starting" && !latest.pid)) {
            writeUpdateStatusFile(initStatus);
          }
        } catch {}
      }
      child.on("error", (err) => {
        try {
          writeUpdateStatusFile(Object.assign({}, initStatus, { running: false, stage: "error", error: String(err && err.message ? err.message : err), updatedAt: new Date().toISOString() }));
        } catch {}
      });
      child.unref();
    }
    return { ok: true, status: 200, started: true, update: initStatus };
  } catch (err) {
    const errObj = Object.assign({}, initStatus, { running: false, stage: "error", error: String(err && err.message ? err.message : err), updatedAt: new Date().toISOString() });
    try { writeUpdateStatusFile(errObj); } catch {}
    return { ok: false, status: 500, error: errObj.error, update: errObj };
  }
}
let autoUpdateInFlight = false;
let lastAutoUpdateAttempt = { version: "", at: 0 };
const AUTO_UPDATE_INTERVAL_MS = Math.max(5 * 60 * 1000, (parseInt(process.env.AUTO_UPDATE_INTERVAL_MIN || "30", 10) || 30) * 60 * 1000);
async function runAutoUpdateCheck(reason) {
  if (autoUpdateInFlight) return { skipped: "in_flight" };
  if (!loadAutoUpdatePref()) return { skipped: "disabled" };
  if (!canSelfUpdateNow()) return { skipped: "no_updater" };
  if (readUpdateStatus().running) return { skipped: "already_running" };
  autoUpdateInFlight = true;
  try {
    const info = await checkRemoteUpdate(true);
    if (!info || !info.ok || !info.updateAvailable || !info.latestVersion) return { ok: true, updateAvailable: false };
    if (lastAutoUpdateAttempt.version === info.latestVersion && (Date.now() - lastAutoUpdateAttempt.at) < 30 * 60 * 1000) {
      return { skipped: "cooldown", version: info.latestVersion };
    }
    lastAutoUpdateAttempt = { version: info.latestVersion, at: Date.now() };
    console.log(`[AUTO-UPDATE] v${info.currentVersion} -> v${info.latestVersion} (${reason || "timer"}), guncelleme baslatiliyor...`);
    return startSelfUpdate(info.latestVersion);
  } catch (e) {
    return { ok: false, error: e && e.message ? String(e.message) : "auto_update_error" };
  } finally {
    autoUpdateInFlight = false;
  }
}
function startAutoUpdateLoop() {
  const t1 = setTimeout(() => { runAutoUpdateCheck("startup").catch(() => {}); }, 25 * 1000);
  if (typeof t1.unref === "function") t1.unref();
  const t2 = setInterval(() => { runAutoUpdateCheck("interval").catch(() => {}); }, AUTO_UPDATE_INTERVAL_MS);
  if (typeof t2.unref === "function") t2.unref();
  const t3 = setTimeout(() => {
    try {
      const savedCfg = parseConfig(loadSavedConfigStr());
      if (savedCfg && savedCfg.failover && savedCfg.failoverAuto) measureNetSpeed().catch(() => {});
    } catch {}
  }, 5 * 1000);
  if (typeof t3.unref === "function") t3.unref();
}

// ---- CloudStream 3 (.cs3) Self-Hosted Repository & Bridge ----
const CS3_DEX_PATH = path.join(__dirname, "cs3", "classes.dex");
let cs3DexCache = null;
const cs3PkgCache = new Map();
let cs3IconPngCache = null;

const CS3_CRC32_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[i] = c >>> 0;
  }
  return t;
})();

function cs3Crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CS3_CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function buildDeterministicZip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  const dosTime = 0x0000;
  const dosDate = 0x5421;
  for (const ent of entries) {
    const nameBuf = Buffer.from(ent.name, "utf8");
    const dataBuf = Buffer.isBuffer(ent.data) ? ent.data : Buffer.from(ent.data);
    const crc = cs3Crc32(dataBuf);
    const size = dataBuf.length;
    const lh = Buffer.alloc(30 + nameBuf.length);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0x0800, 6);
    lh.writeUInt16LE(0, 8);
    lh.writeUInt16LE(dosTime, 10);
    lh.writeUInt16LE(dosDate, 12);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(size, 18);
    lh.writeUInt32LE(size, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(0, 28);
    nameBuf.copy(lh, 30);
    locals.push(lh, dataBuf);
    const ch = Buffer.alloc(46 + nameBuf.length);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(0, 10);
    ch.writeUInt16LE(dosTime, 12);
    ch.writeUInt16LE(dosDate, 14);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(size, 20);
    ch.writeUInt32LE(size, 24);
    ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt16LE(0, 30);
    ch.writeUInt16LE(0, 32);
    ch.writeUInt16LE(0, 34);
    ch.writeUInt16LE(0, 36);
    ch.writeUInt32LE(0, 38);
    ch.writeUInt32LE(offset, 42);
    nameBuf.copy(ch, 46);
    centrals.push(ch);
    offset += lh.length + dataBuf.length;
  }
  const cdBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...locals, cdBuf, eocd]);
}

function buildCs3IconPng() {
  if (cs3IconPngCache) return cs3IconPngCache;
  const w = 64, h = 64;
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    const row = y * (w * 4 + 1);
    raw[row] = 0;
    for (let x = 0; x < w; x++) {
      const p = row + 1 + x * 4;
      const dx = Math.abs(x - 31.5), dy = Math.abs(y - 31.5);
      const corner = Math.max(0, dx - 20) ** 2 + Math.max(0, dy - 20) ** 2;
      if (corner > 144) { raw[p] = 0; raw[p+1] = 0; raw[p+2] = 0; raw[p+3] = 0; continue; }
      const inL = (x >= 20 && x <= 29 && y >= 15 && y <= 49) || (x >= 20 && x <= 45 && y >= 40 && y <= 49);
      if (inL) { raw[p] = 248; raw[p+1] = 250; raw[p+2] = 252; raw[p+3] = 255; }
      else {
        const t = (x + y) / (w + h);
        raw[p] = Math.round(18 + t * 38);
        raw[p+1] = Math.round(24 + t * 44);
        raw[p+2] = Math.round(58 + t * 145);
        raw[p+3] = 255;
      }
    }
  }
  const chunk = (type, data) => {
    const tBuf = Buffer.from(type, "ascii");
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(cs3Crc32(Buffer.concat([tBuf, data])), 0);
    return Buffer.concat([len, tBuf, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  cs3IconPngCache = Buffer.concat([sig, chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
  return cs3IconPngCache;
}

function cs3VersionInt() {
  const v = String(getLocalVersion() || "1.0.0").replace(/^v/i, "").split(".").map(n => parseInt(n, 10) || 0);
  const num = (v[0] || 0) * 10000 + (v[1] || 0) * 100 + (v[2] || 0);
  return num > 0 ? num : 1;
}

function cs3LangCode(langs) {
  if (!Array.isArray(langs) || langs.length !== 1) return "uni";
  const raw = String(langs[0] || "").toLowerCase().trim();
  if (!raw) return "uni";
  if (raw === "yue") return "zh";
  const base = raw.split(/[_-]/)[0];
  return /^[a-z]{2,3}$/.test(base) ? base : "uni";
}

function loadCs3DexBuffer() {
  try {
    const st = fs.statSync(CS3_DEX_PATH);
    if (cs3DexCache && cs3DexCache.mtimeMs === st.mtimeMs && cs3DexCache.size === st.size) return cs3DexCache.buf;
    const buf = fs.readFileSync(CS3_DEX_PATH);
    cs3DexCache = { mtimeMs: st.mtimeMs, size: st.size, buf };
    cs3PkgCache.clear();
    return buf;
  } catch { return null; }
}

function escapeJavaPropValue(v) {
  return String(v || "").replace(/[\r\n]+/g, "").replace(/\\/g, "\\\\");
}

function buildCs3Package(baseUrl, cfg) {
  const dexBuf = loadCs3DexBuffer();
  if (!dexBuf) return null;
  const ordered = orderHubLangs(cfg);
  const lang = cs3LangCode(ordered);
  const ver = cs3VersionInt();
  const cleanBase = String(baseUrl || "").replace(/\/+$/, "");
  const key = cleanBase + "|" + lang + "|" + ver;
  const hit = cs3PkgCache.get(key);
  if (hit) return hit;
  const manifestJson = JSON.stringify({
    name: "Lanettirr",
    pluginClassName: "com.lanettirr.LanettirrPlugin",
    requiresResources: false,
    version: ver,
  }, null, 2);
  const propsText = [
    "baseUrl=" + escapeJavaPropValue(cleanBase),
    "lang=" + escapeJavaPropValue(lang),
    "name=Lanettirr",
  ].join("\n") + "\n";
  const zipBuf = buildDeterministicZip([
    { name: "classes.dex", data: dexBuf },
    { name: "manifest.json", data: Buffer.from(manifestJson, "utf8") },
    { name: "lanettirr.properties", data: Buffer.from(propsText, "utf8") },
  ]);
  cs3PkgCache.set(key, zipBuf);
  capMap(cs3PkgCache, 64);
  return zipBuf;
}

function cs3QualityInt(resLabel) {
  const m = String(resLabel || "").match(/(\d{3,4})p/i);
  if (m) return parseInt(m[1], 10) || 400;
  if (/4k|uhd/i.test(String(resLabel || ""))) return 2160;
  if (/2k/i.test(String(resLabel || ""))) return 1440;
  return 400;
}

function cs3LinkType(urlStr, isHls) {
  const u = String(urlStr || "");
  if (isHls || /\.m3u8(?:\?|$)/i.test(u)) return "M3U8";
  if (/\.mpd(?:\?|$)/i.test(u)) return "DASH";
  return "VIDEO";
}

let badgesJsonCache = null;
async function handleHttpRequest(req, res) {
 try {
  if (isUiManagedLanOnly()) {
    const remoteIp = String(req.socket?.remoteAddress || '').trim();
    if (remoteIp && !isPrivateOrLoopbackIp(remoteIp)) {
      json(res, 403, { ok: false, error: 'LAN access is restricted to local network devices' }, { cors: false });
      return;
    }
  }
  const url = req.url.split('?')[0];
  const adminApiM = url.match(/^(?:\/saved|\/c\/[^/]+)?(\/api\/.*)$/);
  const adminApiPath = adminApiM ? adminApiM[1] : "";
  const isAdminApiPath = Boolean(adminApiPath);
  if (req.method === 'OPTIONS') {
    if (isAdminApiPath) {
      if (!isSameOriginAdminRequest(req)) {
        adminJson(res, 403, { ok: false, error: 'Cross-origin request blocked' });
        return;
      }
      const oHdr = req.headers.origin ? { 'Access-Control-Allow-Origin': String(req.headers.origin), 'Vary': 'Origin' } : {};
      res.writeHead(204, { ...oHdr, 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, X-Lanettirr-Token' });
      res.end();
      return;
    }
    res.writeHead(204, { 'Access-Control-Allow-Origin':'*', 'Access-Control-Allow-Methods':'GET,POST,OPTIONS', 'Access-Control-Allow-Headers':'Content-Type' });
    res.end();
    return;
  }
  if (url === '/health' && (req.method === 'GET' || req.method === 'HEAD')) {
    json(res, 200, { ok: true, version: getLocalVersion(), uptimeSec: Math.round(process.uptime()), providersLoaded: Array.isArray(providers) ? providers.length : 0, port: PORT });
    return;
  }
  if (url === '/badges.json' && (req.method === 'GET' || req.method === 'HEAD')) {
    try {
      const bPath = path.join(__dirname, 'badges-custom.json');
      const mtimeMs = fs.statSync(bPath).mtimeMs;
      if (!badgesJsonCache || badgesJsonCache.mtimeMs !== mtimeMs) {
        const raw = fs.readFileSync(bPath);
        const etag = 'W/"' + crypto.createHash('sha1').update(raw).digest('hex') + '"';
        badgesJsonCache = { mtimeMs, buf: raw, etag };
      }
      const bHdrs = { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': badgesJsonCache.buf.length, 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'public, max-age=300', 'ETag': badgesJsonCache.etag };
      if (req.headers['if-none-match'] === badgesJsonCache.etag) { res.writeHead(304, bHdrs); res.end(); return; }
      res.writeHead(200, bHdrs);
      res.end(req.method === 'HEAD' ? undefined : badgesJsonCache.buf);
    } catch {
      json(res, 404, { error: 'badges-custom.json not found' });
    }
    return;
  }
  if (url.startsWith('/m/') || url.startsWith('/play/') || (url.startsWith('/p/') && process.env.DEBUG_PROXY_LOG === '1')) {
    console.log('REQ ' + new Date().toISOString().slice(11, 19) + ' ' + redactSensitiveUrlForLog(url).slice(0, 70) + ' range=' + (req.headers.range || '-') + ' ua=' + String(req.headers['user-agent'] || '-').slice(0, 40));
  }

  const origin = safeOrigin(req);
  if (url.startsWith('/saved/') && isForeignWebsiteOrigin(req.headers.origin)) res._noCors = hasSecretsInConfig(parseConfig(loadSavedConfigStr()));
  if (isAdminApiPath && !isAdminAuthenticated(req)) {
    res.writeHead(401, {
      "Content-Type": "application/json; charset=utf-8",
      ...ADMIN_CHALLENGE_HEADERS,
      "Cache-Control": "no-store",
    });
    res.end(JSON.stringify({ ok: false, error: "Admin authentication required" }));
    return;
  }
  if (isAdminApiPath && !isSameOriginAdminRequest(req)) {
    adminJson(res, 403, { ok: false, error: "Cross-origin request blocked" });
    return;
  }
  if (adminApiPath === "/api/save-config" && req.method === "POST") {
    try {
      const parsed = await readJsonBody(req, 65536);
      if (!parsed || typeof parsed !== "object" || typeof parsed.cfg !== "string") {
        adminJson(res, 400, { ok: false, error: "Missing string cfg" });
        return;
      }
      const saved = saveConfigStr(parsed.cfg);
      const savedCfg = parseConfig(saved);
      enrichedHubCache.clear();
      syncDynamicCs3(savedCfg.langs, savedCfg.disabledRepos, { async: true, force: true }).catch(() => {});
      adminJson(res, 200, { ok: true, cfg: saved, url: origin + "/saved/nuvio-repo/manifest.json", stremioUrl: origin + "/saved/manifest.json", cs3Url: origin + "/saved/cs3/repo.json" });
    } catch (e) {
      adminJson(res, e?.status || 400, { ok: false, error: e?.message || "Bad request" });
    }
    return;
  }
  if (adminApiPath === "/api/saved-config") {
    adminJson(res, 200, { ok: true, cfg: loadSavedConfigStr() });
    return;
  }
  if (adminApiPath === "/api/reset-config" && req.method === "POST") {
    try {
      const saved = saveConfigStr(DEFAULT_CFG_STR);
      const savedCfg = parseConfig(saved);
      enrichedHubCache.clear();
      syncDynamicCs3(savedCfg.langs, savedCfg.disabledRepos, { async: true, force: true }).catch(() => {});
      adminJson(res, 200, { ok: true, cfg: saved });
    } catch (e) {
      adminJson(res, e?.status || 500, { ok: false, error: e?.message || "Reset failed" });
    }
    return;
  }
  if (adminApiPath === "/api/admin-token" && req.method === "GET") {
    adminJson(res, 200, { ok: true, token: ADMIN_CSRF_TOKEN });
    return;
  }
  if (adminApiPath === "/api/repo-sources") {
    const q = new URL(req.url, origin).searchParams;
    const sources = await getSourcesForRepo(q.get("lang"), q.get("repo"));
    adminJson(res, 200, { ok: true, sources });
    return;
  }
  if (adminApiPath === "/api/provider-health" && req.method === "GET") {
    adminJson(res, 200, buildProviderHealthSnapshot());
    return;
  }
  if (adminApiPath === "/api/doh" && req.method === "GET") {
    adminJson(res, 200, Object.assign({ ok: true }, getDohUiState()));
    return;
  }
  if (adminApiPath === "/api/doh" && req.method === "POST") {
    try {
      const p = await readJsonBody(req, 4096);
      if (isDohEnvLockedLocal()) {
        adminJson(res, 409, Object.assign({ ok: false, error: "DNS ayarı LANETTIRR_DOH ortam değişkeni ile kilitli" }, getDohUiState()));
        return;
      }
      const mode = normalizeDohModeLocal(p && p.mode);
      const customUrl = (p && typeof p.customUrl === "string") ? sanitizeDohCustomUrlLocal(p.customUrl) : loadDohCustomUrlPref();
      if (mode === "custom" && !customUrl) {
        adminJson(res, 400, { ok: false, error: "Geçerli bir https:// DoH adresi girin (ör. https://dns.adguard-dns.com/dns-query)" });
        return;
      }
      saveDohModePref(mode, customUrl);
      await syncDohModeToPinnedNet(mode, customUrl);
      enrichedHubCache.clear();
      streamCache.clear();
      const pn = await getMegaPinnedNet();
      const test = (pn && typeof pn.testDohResolver === "function")
        ? await pn.testDohResolver(mode, "api.themoviedb.org", customUrl)
        : { ok: true, mode, ms: 1 };
      adminJson(res, 200, { ok: true, mode, customUrl, envLocked: false, test });
    } catch (e) {
      adminJson(res, e?.status || 400, { ok: false, error: e?.message || "DoH ayarı kaydedilemedi" });
    }
    return;
  }
  if (adminApiPath === "/api/debrid/test" && req.method === "POST") {
    try {
      const p = await readJsonBody(req, 4096);
      const result = await testDebridAccount(p && p.provider, p && p.apiKey);
      adminJson(res, result.ok ? 200 : 400, result);
    } catch (e) {
      adminJson(res, e?.status || 400, { ok: false, valid: false, error: e?.message || "Test başarısız" });
    }
    return;
  }
  if (adminApiPath === "/api/diagnostics/probe" && req.method === "POST") {
    try {
      const p = await readJsonBody(req, 4096).catch(() => ({}));
      const effDiagCfg = parseConfig(loadSavedConfigStr());
      const result = await runLiveDiagnosticsProbe(effDiagCfg, p && typeof p === "object" ? p : {});
      adminJson(res, 200, result);
    } catch (e) {
      adminJson(res, 500, { ok: false, error: e?.message || "Tanılama başarısız" });
    }
    return;
  }
  if (adminApiPath === "/api/mdblist" && req.method === "GET") {
    adminJson(res, 200, { ok: true, items: loadCustomMdbLists().map(summarizeMdbListForUi) });
    return;
  }
  if (adminApiPath === "/api/mdblist/add" && req.method === "POST") {
    try {
      const p = await readJsonBody(req, 8192);
      const chk = parseMdbListUrl(p && p.url, p && p.apiKey);
      if (!chk.ok) { adminJson(res, 400, { ok: false, error: chk.error }); return; }
      const items = loadCustomMdbLists();
      if (items.length >= 20) { adminJson(res, 400, { ok: false, error: "En fazla 20 MDBList eklenebilir" }); return; }
      const tempEntry = { id: crypto.randomBytes(6).toString("hex"), fetchUrl: chk.fetchUrl, displayUrl: chk.displayUrl, kind: chk.kind, apiKey: chk.apiKey };
      const parsed = await fetchMdbListParsed(tempEntry, { force: true });
      const totalItems = parsed.movies.length + parsed.series.length;
      if (totalItems === 0) {
        adminJson(res, 400, { ok: false, error: "Bu MDBList boş veya gizli (herkese açık liste linki ya da API anahtarı gerekir)" });
        return;
      }
      const label = String((p && p.name) || "").trim().slice(0, 60) || chk.defaultName;
      const existingIdx = items.findIndex(x => x && x.fetchUrl === chk.fetchUrl);
      const record = {
        id: existingIdx >= 0 ? items[existingIdx].id : tempEntry.id,
        name: label,
        fetchUrl: chk.fetchUrl,
        displayUrl: chk.displayUrl,
        kind: chk.kind,
        apiKey: chk.apiKey,
        movieCount: parsed.movies.length,
        seriesCount: parsed.series.length,
        addedAt: Date.now(),
      };
      if (existingIdx >= 0) items[existingIdx] = record;
      else items.push(record);
      saveCustomMdbLists(items);
      adminJson(res, 200, { ok: true, items: loadCustomMdbLists().map(summarizeMdbListForUi), added: summarizeMdbListForUi(record) });
    } catch (e) {
      adminJson(res, e?.status || 400, { ok: false, error: e?.message || "MDBList eklenemedi" });
    }
    return;
  }
  if (adminApiPath === "/api/mdblist/remove" && req.method === "POST") {
    try {
      const p = await readJsonBody(req, 4096);
      const id = String((p && p.id) || "").trim();
      const items = loadCustomMdbLists().filter(x => x && x.id !== id);
      saveCustomMdbLists(items);
      adminJson(res, 200, { ok: true, items: loadCustomMdbLists().map(summarizeMdbListForUi) });
    } catch (e) {
      adminJson(res, e?.status || 400, { ok: false, error: e?.message || "MDBList silinemedi" });
    }
    return;
  }
  if (adminApiPath === "/api/blacklist" && req.method === "GET") {
    adminJson(res, 200, { ok: true, items: loadBlacklist() });
    return;
  }
  if (adminApiPath === "/api/blacklist/add" && req.method === "POST") {
    try {
      const p = await readJsonBody(req, 65536);
      if (!p || typeof p !== "object") { adminJson(res, 400, { ok: false, error: "Invalid JSON object" }); return; }
      const items = addBlacklistEntry({ mediaKey: p.mediaKey || "*", mediaLabel: p.mediaLabel || p.mediaKey || "*", provider: p.provider || "", url: p.url || "", reason: "manual" });
      enrichedHubCache.clear();
      adminJson(res, 200, { ok: true, items });
    } catch (e) {
      adminJson(res, e?.status || 400, { ok: false, error: e?.message || "Bad request" });
    }
    return;
  }
  if (adminApiPath === "/api/blacklist/remove" && req.method === "POST") {
    try {
      const p = await readJsonBody(req, 65536);
      if (!p || typeof p !== "object") { adminJson(res, 400, { ok: false, error: "Invalid JSON object" }); return; }
      const items = removeBlacklistEntry(p.id);
      enrichedHubCache.clear();
      adminJson(res, 200, { ok: true, items });
    } catch (e) {
      adminJson(res, e?.status || 400, { ok: false, error: e?.message || "Bad request" });
    }
    return;
  }
  if (adminApiPath === "/api/blacklist/clear" && req.method === "POST") {
    const items = clearBlacklist();
    enrichedHubCache.clear();
    adminJson(res, 200, { ok: true, items });
    return;
  }
  if (adminApiPath === "/api/custom-repos" && req.method === "GET") {
    adminJson(res, 200, { ok: true, items: loadCustomRepos() });
    return;
  }
  if (adminApiPath === "/api/custom-repos/add" && req.method === "POST") {
    try {
      const p = await readJsonBody(req, 16384);
      const type = (p && p.type === "cs3") ? "cs3" : ((p && p.type === "stremio") ? "stremio" : "nuvio");
      const wantCustomCatalog = type === "cs3" && Boolean(p && p.customCatalog);
      const chk = await resolveAndVerifyCustomRepo(p && p.url, type);
      if (!chk.ok) { adminJson(res, 400, { ok: false, error: chk.error }); return; }
      const items = loadCustomRepos();
      if (items.length >= 50) { adminJson(res, 400, { ok: false, error: "En fazla 50 özel depo eklenebilir" }); return; }
      if (!items.some(x => x.type === type && x.url === chk.url)) {
        const rawName = String((p && p.name) || "").trim().slice(0, 60);
        let label = rawName || (chk.name || "").trim().slice(0, 60);
        if (!label) {
          try {
            const u = new URL(chk.url);
            const segs = u.pathname.split("/").filter(Boolean);
            label = segs.length >= 2 ? (segs[0] + "/" + segs[1]) : u.hostname;
          } catch { label = chk.url.slice(0, 40); }
        }
        const entry = { id: crypto.randomBytes(6).toString("hex"), type, name: label, url: chk.url, customCatalog: wantCustomCatalog, addedAt: Date.now() };
        if (type === "stremio" && chk.manifestInfo) {
          entry.manifestInfo = {
            id: chk.manifestInfo.id,
            version: chk.manifestInfo.version || "",
            types: chk.manifestInfo.types || ["movie", "series"],
            idPrefixes: chk.manifestInfo.idPrefixes || [],
          };
        }
        items.push(entry);
        saveCustomRepos(items);
      }
      customStremioProvidersCache = { sig: "", list: [] };
      syncUnrestrictedReposFile(loadCustomRepos());
      syncCustomRepoToBackend(type, chk.url, true);
      customRepoHealthCache.clear();
      enrichedHubCache.clear();
      streamCache.clear();
      const updatedItems = loadCustomRepos();
      const addedItem = updatedItems.find(x => x.type === type && x.url === chk.url) || { id: "", type, url: chk.url };
      const health = await checkCustomRepoHealth(addedItem).catch(() => null);
      if (health && addedItem.id) setCustomRepoHealthCache(addedItem.id, health);
      adminJson(res, 200, { ok: true, items: updatedItems, resolvedUrl: chk.url, resolved: Boolean(chk.resolved), health });
    } catch (e) {
      adminJson(res, e?.status || 400, { ok: false, error: e?.message || "Bad request" });
    }
    return;
  }
  if (adminApiPath === "/api/custom-repos/toggle-catalog" && req.method === "POST") {
    try {
      const p = await readJsonBody(req, 8192);
      const id = String((p && p.id) || "").trim();
      const enabled = Boolean(p && p.enabled);
      const items = loadCustomRepos();
      const hit = items.find(x => x.id === id && x.type === "cs3");
      if (!hit) { adminJson(res, 404, { ok: false, error: "CS3 deposu bulunamadı" }); return; }
      hit.customCatalog = enabled;
      saveCustomRepos(items);
      syncUnrestrictedReposFile(items);
      triggerCsHostSync();
      customRepoHealthCache.delete(hit.id);
      enrichedHubCache.clear();
      streamCache.clear();
      const health = await checkCustomRepoHealth(hit).catch(() => null);
      if (health) setCustomRepoHealthCache(hit.id, health);
      adminJson(res, 200, { ok: true, items: loadCustomRepos(), health });
    } catch (e) {
      adminJson(res, e?.status || 400, { ok: false, error: e?.message || "Bad request" });
    }
    return;
  }
  if (adminApiPath === "/api/custom-repos/health" && (req.method === "GET" || req.method === "POST")) {
    try {
      const reqUrlObj = new URL(req.url, "http://127.0.0.1");
      const forceRefresh = reqUrlObj.searchParams.get("refresh") === "1" || req.method === "POST";
      const onlyId = String(reqUrlObj.searchParams.get("id") || "").trim();
      const allItems = loadCustomRepos();
      const targetItems = onlyId ? allItems.filter(x => x.id === onlyId) : allItems;
      const hasCs3 = targetItems.some(x => x.type === "cs3");
      const csHostProviders = hasCs3 ? await fetchCsHostProviders(2500) : null;
      const now = Date.now();
      pruneCustomRepoHealthCache(now);
      const results = {};
      const settled = await Promise.all(targetItems.map(async (it) => {
        const cached = customRepoHealthCache.get(it.id);
        if (!forceRefresh && cached && (now - cached.checkedAt) < CUSTOM_REPO_HEALTH_TTL_MS && cached.url === it.url) {
          return [it.id, cached];
        }
        const h = await checkCustomRepoHealth(it, { csHostProviders });
        setCustomRepoHealthCache(it.id, h);
        return [it.id, h];
      }));
      const summary = { total: settled.length, ok: 0, warn: 0, err: 0 };
      for (const [id, h] of settled) {
        results[id] = h;
        if (h.status === "ok") summary.ok++;
        else if (h.status === "warn") summary.warn++;
        else summary.err++;
      }
      adminJson(res, 200, { ok: true, checkedAt: Date.now(), summary, results });
    } catch (e) {
      adminJson(res, 500, { ok: false, error: e?.message || "Health check failed" });
    }
    return;
  }
  if (adminApiPath === "/api/custom-repos/remove" && req.method === "POST") {
    try {
      const p = await readJsonBody(req, 8192);
      const id = String((p && p.id) || "").trim();
      const items = loadCustomRepos();
      const hit = items.find(x => x.id === id);
      if (hit) {
        saveCustomRepos(items.filter(x => x.id !== id));
        customStremioProvidersCache = { sig: "", list: [] };
        syncUnrestrictedReposFile(loadCustomRepos());
        syncCustomRepoToBackend(hit.type, hit.url, false);
        customRepoHealthCache.delete(hit.id);
        enrichedHubCache.clear();
        streamCache.clear();
      }
      adminJson(res, 200, { ok: true, items: loadCustomRepos() });
    } catch (e) {
      adminJson(res, e?.status || 400, { ok: false, error: e?.message || "Bad request" });
    }
    return;
  }
  if (adminApiPath === "/api/custom-m3u" && req.method === "GET") {
    adminJson(res, 200, { ok: true, items: liveTv.getCustomM3uSummaries() });
    return;
  }
  if (adminApiPath === "/api/kick-twitch-channels" && req.method === "GET") {
    try {
      const u = new URL(req.url, origin);
      const rawLangs = String(u.searchParams.get("langs") || "").trim();
      const reqLangs = rawLangs
        ? rawLangs.split(",").map(s => s.trim().toLowerCase()).filter(Boolean)
        : (parseConfig(loadSavedConfigStr()).langs || ["tr", "en"]);
      const byLang = await liveTv.getKickTwitchUiIndex(reqLangs);
      adminJson(res, 200, { ok: true, byLang });
    } catch (e) {
      adminJson(res, 200, { ok: true, byLang: {} });
    }
    return;
  }
  if (adminApiPath === "/api/net-speed" && req.method === "GET") {
    try {
      const u = new URL(req.url, origin);
      const force = u.searchParams.get("refresh") === "1" || u.searchParams.get("force") === "1";
      const result = await measureNetSpeed({ force });
      adminJson(res, 200, result);
    } catch (e) {
      adminJson(res, 200, { ok: false, mbps: null, rttMs: null, recommendedSec: 15, error: String(e && e.message || "error") });
    }
    return;
  }
  if (adminApiPath === "/api/custom-m3u/add" && req.method === "POST") {
    try {
      const p = await readJsonBody(req, 2.2 * 1024 * 1024);
      const items = await liveTv.addCustomM3uList({ name: p && p.name, url: p && p.url, content: p && p.content });
      adminJson(res, 200, { ok: true, items });
    } catch (e) {
      adminJson(res, e?.status || 400, { ok: false, error: e?.message || "M3U eklenemedi" });
    }
    return;
  }
  if (adminApiPath === "/api/custom-m3u/remove" && req.method === "POST") {
    try {
      const p = await readJsonBody(req, 8192);
      const items = liveTv.removeCustomM3uList(p && p.id);
      adminJson(res, 200, { ok: true, items });
    } catch (e) {
      adminJson(res, e?.status || 400, { ok: false, error: e?.message || "M3U silinemedi" });
    }
    return;
  }
  if (adminApiPath === "/api/backup/export" && req.method === "GET") {
    const prefs = readSavedPrefsFile();
    const backup = {
      format: "lanettirr-backup-v1",
      version: getLocalVersion(),
      exportedAt: new Date().toISOString(),
      savedPrefs: {
        cfg: typeof prefs.cfg === "string" ? prefs.cfg : "",
        autoUpdate: typeof prefs.autoUpdate === "boolean" ? prefs.autoUpdate : true,
        lanAccess: typeof prefs.lanAccess === "boolean" ? prefs.lanAccess : false,
        autoStart: typeof prefs.autoStart === "boolean" ? prefs.autoStart : true,
        dohMode: normalizeDohModeLocal(prefs.dohMode),
        dohCustomUrl: sanitizeDohCustomUrlLocal(prefs.dohCustomUrl),
      },
      blacklist: loadBlacklist(),
      customRepos: loadCustomRepos(),
      customM3u: liveTv.loadCustomM3uLists(),
      customMdbLists: loadCustomMdbLists().map(x => ({
        name: x.name,
        url: x.displayUrl || x.fetchUrl,
        apiKey: x.apiKey || "",
        movieCount: x.movieCount || 0,
        seriesCount: x.seriesCount || 0,
      })),
    };
    adminJson(res, 200, { ok: true, backup });
    return;
  }
  if (adminApiPath === "/api/backup/import" && req.method === "POST") {
    try {
      const body = await readJsonBody(req, 16 * 1024 * 1024);
      const bk = (body && body.backup && typeof body.backup === "object") ? body.backup : body;
      if (!bk || bk.format !== "lanettirr-backup-v1") {
        adminJson(res, 400, { ok: false, error: "Geçersiz yedek dosyası (lanettirr-backup-v1 bekleniyor)" });
        return;
      }
      let restartRequired = false;
      if (bk.savedPrefs && typeof bk.savedPrefs === "object") {
        if (typeof bk.savedPrefs.cfg === "string") saveConfigStr(bk.savedPrefs.cfg);
        if (typeof bk.savedPrefs.autoUpdate === "boolean") saveAutoUpdatePref(bk.savedPrefs.autoUpdate);
        if (typeof bk.savedPrefs.lanAccess === "boolean" && !ENV_FORCED_HOST) {
          const prevLan = loadLanAccessPref();
          saveLanAccessPref(bk.savedPrefs.lanAccess);
          if (prevLan !== bk.savedPrefs.lanAccess) restartRequired = true;
        }
        if (typeof bk.savedPrefs.autoStart === "boolean" && !autoStartMod.parseAutoStartEnv(process.env).envLocked) {
          saveAutoStartPref(bk.savedPrefs.autoStart);
          reconcileAutoStart().catch(() => {});
        }
        if (typeof bk.savedPrefs.dohMode === "string" && !isDohEnvLockedLocal()) {
          const cu = typeof bk.savedPrefs.dohCustomUrl === "string" ? bk.savedPrefs.dohCustomUrl : undefined;
          const dm = saveDohModePref(bk.savedPrefs.dohMode, cu);
          syncDohModeToPinnedNet(dm, cu).catch(() => {});
        }
      }
      if (Array.isArray(bk.blacklist)) {
        clearBlacklist();
        for (const it of bk.blacklist.slice(0, 200)) {
          if (it && typeof it === "object") {
            addBlacklistEntry({ mediaKey: it.mediaKey || "*", mediaLabel: it.mediaLabel || it.mediaKey || "*", provider: it.provider || "", url: it.url || "", reason: it.reason || "manual" });
          }
        }
      }
      let restoredRepos = 0;
      if (Array.isArray(bk.customRepos)) {
        const existing = loadCustomRepos();
        for (const r of bk.customRepos.slice(0, 50)) {
          if (!r || (r.type !== "nuvio" && r.type !== "cs3" && r.type !== "stremio")) continue;
          const chk = await validateCustomRepoUrlAsync(r.url);
          if (!chk.ok) continue;
          const already = existing.some(x => x.type === r.type && x.url === chk.url);
          if (!already) {
            if (existing.length >= 50) continue;
            const itemObj = { id: crypto.randomBytes(6).toString("hex"), type: r.type, name: String(r.name || "").slice(0, 60) || chk.url.slice(0, 40), url: chk.url, customCatalog: r.type === "cs3" && Boolean(r.customCatalog), addedAt: Date.now() };
            if (r.type === "stremio" && r.manifestInfo && typeof r.manifestInfo === "object") {
              itemObj.manifestInfo = {
                id: String(r.manifestInfo.id || "").slice(0, 120),
                version: String(r.manifestInfo.version || "").slice(0, 32),
                types: Array.isArray(r.manifestInfo.types) ? r.manifestInfo.types.slice(0, 8) : ["movie", "series"],
                idPrefixes: Array.isArray(r.manifestInfo.idPrefixes) ? r.manifestInfo.idPrefixes.slice(0, 16) : [],
              };
            }
            existing.push(itemObj);
          }
          syncCustomRepoToBackend(r.type, chk.url, true);
          restoredRepos++;
        }
        saveCustomRepos(existing);
        customStremioProvidersCache = { sig: "", list: [] };
      }
      if (Array.isArray(bk.customM3u)) {
        const existingM3u = liveTv.loadCustomM3uLists();
        const seenIds = new Set(existingM3u.map(x => x && x.id).filter(Boolean));
        const seenUrls = new Set(existingM3u.map(x => x && x.url ? String(x.url).trim() : "").filter(Boolean));
        for (const m of bk.customM3u.slice(0, 20)) {
          if (!m || typeof m !== "object") continue;
          const mUrl = m.url ? String(m.url).trim() : "";
          if ((m.id && seenIds.has(m.id)) || (mUrl && seenUrls.has(mUrl))) continue;
          try {
            await liveTv.addCustomM3uList({ name: m.name, url: m.url, content: m.content });
            if (m.id) seenIds.add(m.id);
            if (mUrl) seenUrls.add(mUrl);
          } catch {}
        }
      }
      if (Array.isArray(bk.customMdbLists)) {
        const existingMdb = loadCustomMdbLists();
        for (const m of bk.customMdbLists.slice(0, 20)) {
          if (!m || typeof m !== "object") continue;
          const chk = parseMdbListUrl(m.url, m.apiKey);
          if (!chk.ok) continue;
          if (existingMdb.some(x => x && x.fetchUrl === chk.fetchUrl)) continue;
          if (existingMdb.length >= 20) break;
          existingMdb.push({
            id: crypto.randomBytes(6).toString("hex"),
            name: String(m.name || "").trim().slice(0, 60) || chk.defaultName,
            fetchUrl: chk.fetchUrl,
            displayUrl: chk.displayUrl,
            kind: chk.kind,
            apiKey: chk.apiKey,
            movieCount: Math.max(0, Number(m.movieCount || 0) || 0),
            seriesCount: Math.max(0, Number(m.seriesCount || 0) || 0),
            addedAt: Date.now(),
          });
        }
        saveCustomMdbLists(existingMdb);
      }
      enrichedHubCache.clear();
      streamCache.clear();
      const nextCfg = parseConfig(loadSavedConfigStr());
      syncDynamicCs3(nextCfg.langs, nextCfg.disabledRepos, { async: true, force: true }).catch(() => {});
      adminJson(res, 200, { ok: true, restoredRepos, restartRequired });
    } catch (e) {
      adminJson(res, e?.status || 400, { ok: false, error: e?.message || "Yedek yüklenemedi" });
    }
    return;
  }
  if (adminApiPath === "/api/update/check" && req.method === "GET") {
    let force = false;
    try {
      const f = new URL(req.url, origin).searchParams.get("force");
      force = (f === "1" || f === "true");
    } catch {}
    const info = await checkRemoteUpdate(force);
    if (force && info && info.ok && info.updateAvailable && loadAutoUpdatePref() && canSelfUpdateNow() && !readUpdateStatus().running) {
      setTimeout(() => { runAutoUpdateCheck("manual-check").catch(() => {}); }, 250);
    }
    adminJson(res, 200, Object.assign({}, info, { autoUpdate: loadAutoUpdatePref(), isAndroidApk: isAndroidApkEnv() }));
    return;
  }
  if (adminApiPath === "/api/update/status" && req.method === "GET") {
    adminJson(res, 200, Object.assign({ ok: true, canSelfUpdate: canSelfUpdateNow(), autoUpdate: loadAutoUpdatePref(), isAndroidApk: isAndroidApkEnv() }, readUpdateStatus()));
    return;
  }
  if (adminApiPath === "/api/update/auto" && req.method === "POST") {
    try {
      const p = await readJsonBody(req, 4096);
      if (!p || typeof p !== "object" || typeof p.enabled !== "boolean") {
        adminJson(res, 400, { ok: false, error: "Boolean enabled is required" });
        return;
      }
      const saved = saveAutoUpdatePref(p.enabled);
      if (saved) { setTimeout(() => { runAutoUpdateCheck("enabled").catch(() => {}); }, 300); }
      adminJson(res, 200, { ok: true, autoUpdate: saved });
    } catch (e) {
      adminJson(res, e?.status || 400, { ok: false, error: e?.message || "Bad request" });
    }
    return;
  }
  if (adminApiPath === "/api/update/start" && req.method === "POST") {
    try {
      let targetVersion = "";
      const cl = req.headers["content-length"];
      const hasBody = (cl !== undefined && cl !== "0") || Boolean(req.headers["transfer-encoding"]);
      if (hasBody) {
        const p = await readJsonBody(req, 8192);
        if (p && typeof p === "object" && typeof p.targetVersion === "string") targetVersion = p.targetVersion;
      } else {
        req.resume();
      }
      const r = startSelfUpdate(targetVersion);
      adminJson(res, r.status || 200, r);
    } catch (e) {
      adminJson(res, e?.status || 400, { ok: false, error: e?.message || "Bad request" });
    }
    return;
  }
  if (adminApiPath === "/api/network/status" && req.method === "GET") {
    adminJson(res, 200, Object.assign({ ok: true }, getNetworkUiState()));
    return;
  }
  if (adminApiPath === "/api/network/lan" && req.method === "POST") {
    try {
      const p = await readJsonBody(req, 4096);
      if (!p || typeof p !== "object" || typeof p.enabled !== "boolean") {
        adminJson(res, 400, { ok: false, error: "Boolean enabled is required" });
        return;
      }
      if (ENV_FORCED_HOST) {
        adminJson(res, 409, Object.assign({ ok: false, error: "Bind host is managed by MEGA_HOST/HOST env" }, getNetworkUiState()));
        return;
      }
      const nextHost = p.enabled ? '0.0.0.0' : '127.0.0.1';
      const didRebind = currentBindHost !== nextHost;
      saveLanAccessPref(p.enabled);
      if (didRebind) {
        res.once('finish', () => {
          setTimeout(() => {
            rebindServerHost(nextHost).catch((rbErr) => {
              console.error("[NET-LAN] Deferred rebind failed:", rbErr && rbErr.message ? rbErr.message : rbErr);
            });
          }, 50);
        });
      }
      adminJson(res, 200, Object.assign({ ok: true }, getNetworkUiState(), { enabled: p.enabled, bindHost: nextHost, rebindPending: didRebind }), { close: didRebind });
    } catch (e) {
      console.error("[NET-LAN]", e && e.message ? e.message : e);
      adminJson(res, e?.status || 500, Object.assign({ ok: false, error: e?.code || e?.message || "Failed to update network bind" }, getNetworkUiState()));
    }
    return;
  }
  if (adminApiPath === "/api/autostart/status" && req.method === "GET") {
    try {
      const inspected = await autoStartMod.inspectAutoStart({ repoRoot: path.resolve(__dirname, "..") });
      if (inspected && inspected.method) lastAutoStartMethod = inspected.method;
      adminJson(res, 200, {
        ok: true,
        enabled: loadAutoStartPref(),
        supported: Boolean(inspected.supported),
        platform: inspected.platform,
        method: inspected.method,
        envLocked: Boolean(inspected.envLocked),
        noteKey: inspected.noteKey || null,
        error: lastAutoStartError || inspected.error || null,
      });
    } catch (e) {
      console.error("[AUTOSTART-STATUS]", e && e.message ? e.message : e);
      adminJson(res, 500, Object.assign({ ok: false, error: e?.message || "Failed to inspect auto-start" }, getAutoStartUiState()));
    }
    return;
  }
  if (adminApiPath === "/api/autostart" && req.method === "POST") {
    try {
      const p = await readJsonBody(req, 4096);
      if (!p || typeof p !== "object" || typeof p.enabled !== "boolean") {
        adminJson(res, 400, { ok: false, error: "Boolean enabled is required" });
        return;
      }
      const envState = autoStartMod.parseAutoStartEnv(process.env);
      if (envState.envLocked) {
        adminJson(res, 409, Object.assign({ ok: false, error: "Auto-start is managed by AUTO_START env" }, getAutoStartUiState()));
        return;
      }
      const desired = Boolean(p.enabled);
      const applied = await autoStartMod.applyAutoStart(desired, { repoRoot: path.resolve(__dirname, "..") });
      if (applied && applied.method) lastAutoStartMethod = applied.method;
      if (!applied || !applied.ok) {
        lastAutoStartError = (applied && applied.error) || "autostart_failed";
        adminJson(res, 500, {
          ok: false,
          enabled: loadAutoStartPref(),
          supported: Boolean(applied && applied.supported),
          platform: applied ? applied.platform : process.platform,
          method: applied ? applied.method : "unknown",
          envLocked: Boolean(applied && applied.envLocked),
          noteKey: (applied && applied.noteKey) || null,
          error: lastAutoStartError,
        });
        return;
      }
      const saved = saveAutoStartPref(desired);
      lastAutoStartError = null;
      adminJson(res, 200, {
        ok: true,
        enabled: saved,
        supported: Boolean(applied.supported),
        platform: applied.platform,
        method: applied.method,
        envLocked: Boolean(applied.envLocked),
        noteKey: applied.noteKey || null,
        error: null,
      });
    } catch (e) {
      console.error("[AUTOSTART]", e && e.message ? e.message : e);
      adminJson(res, e?.status || 500, Object.assign({ ok: false, error: e?.code || e?.message || "Failed to update auto-start" }, getAutoStartUiState()));
    }
    return;
  }
  const telemetryApiPath = adminApiPath;
  if (telemetryApiPath === "/api/telemetry/status" && req.method === "GET") {
    adminJson(res, 200, Object.assign({ ok: true }, telemetry.getUiState()));
    return;
  }
  if (telemetryApiPath === "/api/telemetry/consent" && req.method === "POST") {
    try {
      const p = await readJsonBody(req, 4096);
      if (!p || typeof p !== "object" || typeof p.consent !== "boolean") {
        adminJson(res, 400, { ok: false, error: "Boolean consent is required" });
        return;
      }
      const uiState = telemetry.setConsent(p.consent);
      adminJson(res, 200, Object.assign({ ok: true }, uiState));
    } catch (e) {
      console.error("[TELEMETRY-CONSENT]", e && e.message ? e.message : e);
      adminJson(res, e?.status || 500, { ok: false, error: e?.message || "Failed to save preference" });
    }
    return;
  }
  if (telemetryApiPath === "/api/bug-report" && req.method === "POST") {
    try {
      const p = await readJsonBody(req, 32768);
      const r = await telemetry.submitBugReport({
        reason: p?.reason,
        description: p?.description,
        acceptLogs: p?.acceptLogs,
      });
      if (r.ok) adminJson(res, 200, { ok: true, reportId: r.reportId });
      else adminJson(res, r.status || 400, { ok: false, error: r.error || "Bug report failed" });
    } catch (e) {
      adminJson(res, e?.status || 400, { ok: false, error: e?.message || "Bad request" });
    }
    return;
  }
  if (telemetryApiPath === "/api/suggestion" && req.method === "POST") {
    try {
      const p = await readJsonBody(req, 32768);
      const r = await telemetry.submitSuggestion({
        category: p?.category,
        title: p?.title,
        description: p?.description,
        acceptLogs: p?.acceptLogs,
      });
      if (r.ok) adminJson(res, 200, { ok: true, suggestionId: r.suggestionId });
      else adminJson(res, r.status || 400, { ok: false, error: r.error || "Suggestion failed" });
    } catch (e) {
      adminJson(res, e?.status || 400, { ok: false, error: e?.message || "Bad request" });
    }
    return;
  }
  if (telemetryApiPath === "/api/notifications" && req.method === "GET") {
    try {
      let refresh = false;
      let force = false;
      try {
        const sp = new URL(req.url, "http://127.0.0.1").searchParams;
        refresh = sp.get("refresh") === "1" || sp.get("force") === "1";
        force = sp.get("force") === "1";
      } catch {}
      const state = refresh
        ? await telemetry.fetchNotifications({ force })
        : telemetry.getNotificationsState();
      adminJson(res, 200, Object.assign({ ok: true }, state));
    } catch (e) {
      adminJson(res, 200, Object.assign({ ok: true }, telemetry.getNotificationsState()));
    }
    return;
  }
  if (telemetryApiPath === "/api/notifications/read" && req.method === "POST") {
    try {
      const p = await readJsonBody(req, 8192);
      const state = telemetry.markNotificationsRead({ ids: p?.ids, id: p?.id, all: p?.all === true });
      adminJson(res, 200, Object.assign({ ok: true }, state));
    } catch (e) {
      adminJson(res, e?.status || 400, { ok: false, error: e?.message || "Bad request" });
    }
    return;
  }
  if (telemetryApiPath === "/api/notifications/dismiss" && req.method === "POST") {
    try {
      const p = await readJsonBody(req, 8192);
      const state = telemetry.dismissNotifications({ ids: p?.ids, id: p?.id, all: p?.all === true });
      adminJson(res, 200, Object.assign({ ok: true }, state));
    } catch (e) {
      adminJson(res, e?.status || 400, { ok: false, error: e?.message || "Bad request" });
    }
    return;
  }
  const playM = url.match(/^\/play\/([a-z0-9_]+)\/(\d+)\/s\.(m3u8|mp4)$/i);
  if (playM) {
    const plan = playPlans.get(playM[1]);
    const slotIdx = parseInt(playM[2], 10) || 0;
    const list = plan && plan.slots ? plan.slots[slotIdx] : null;
    if (!plan || !Array.isArray(list) || !list.length) { json(res, 404, { error: "play plan expired" }); return; }
    const fbtoMs = (plan.fbto || 15) * 1000;
    plan.resolved = plan.resolved || {};
    plan.inflight = plan.inflight || {};
    const resolveSlot = async () => {
      const rec = plan.resolved[slotIdx];
      const cached = (rec && Date.now() - rec.at < 180000) ? rec : null;
      if (rec && !cached) delete plan.resolved[slotIdx];
      const tryList = cached ? [cached.cand, ...list.filter(c => c !== cached.cand)] : list;
      const manualOnly = onlyAutoBlockedLeft(plan.mediaKey, tryList.map(c => ({ url: c.url, name: c.provider })));
      const unreachable = [];
      const blockCandidate = (cand, chk) => addBlacklistEntry({
        mediaKey: plan.mediaKey, mediaLabel: plan.mediaLabel, provider: cand.provider, url: cand.url,
        reason: chk.timedOut ? "auto_timeout" : "auto_error", ttlMs: autoBlacklistTtl(chk.reason, chk.unreachable),
      });
      for (let ci = 0; ci < tryList.length; ci++) {
        const cand = tryList[ci];
        const isCached = !!(cached && cand === cached.cand);
        if (isBlacklisted(plan.mediaKey, { url: cand.url, name: cand.provider }, { manualOnly })) continue;
        if (!isAllowedProxyUrl(cand.url)) {
          console.log("[FAILOVER] Blacklisted " + plan.mediaKey + " | " + cand.provider + " (blocked_url) -> next candidate");
          addBlacklistEntry({ mediaKey: plan.mediaKey, mediaLabel: plan.mediaLabel, provider: cand.provider, url: cand.url, reason: "auto_error" });
          continue;
        }
        const chk = isCached ? { ok: true, isHls: !!cached.isHls } : await verifyStreamReady(cand, fbtoMs);
        if (chk.ok) {
          plan.resolved[slotIdx] = { cand, isHls: chk.isHls, at: Date.now() };
          if (!isCached) console.log("[FAILOVER] OK " + plan.mediaKey + " | " + cand.provider + (ci > 0 ? (" (fallback #" + ci + ")") : ""));
          for (const u of unreachable) blockCandidate(u.cand, u.chk);
          return { cand, isHls: chk.isHls };
        }
        console.log("[FAILOVER] Failed " + plan.mediaKey + " | " + cand.provider + " (" + chk.reason + ") -> next candidate");
        telemetry.recordFeatureRequest('failover');
        telemetry.recordDiagEvent({ kind: 'failover', slug: plan.lang || '', provider: cand.provider || '', media: plan.mediaKey || '', msg: String(chk.reason || 'failed') });
        if (cand.provider) telemetry.recordProviderError(cand.provider);
        // Without any answer it may be this device that is offline: block it only once another source works.
        if (chk.unreachable) unreachable.push({ cand, chk });
        else blockCandidate(cand, chk);
      }
      return null;
    };
    if (!plan.inflight[slotIdx]) {
      plan.inflight[slotIdx] = resolveSlot().finally(() => { delete plan.inflight[slotIdx]; });
    }
    const win = await plan.inflight[slotIdx];
    if (win) {
      const { cand, isHls } = win;
      const fbMeta = { pid: playM[1], slot: slotIdx, p: cand.provider };
      const effHdrs = ensureBrowserHeaders(cand.headers);
      const needsHeaderProxy = !isHls && cand.headers && Object.keys(cand.headers).length > 0;
      const targetUrl = isHls
        ? proxyUrl(origin, cand.url, effHdrs, "s.m3u8", plan.lang || "", fbMeta)
        : (needsHeaderProxy ? proxyUrl(origin, cand.url, effHdrs, "s.mp4", plan.lang || "", fbMeta) : cand.url);
      res.writeHead(302, { Location: targetUrl, "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" });
      res.end();
      return;
    }
    json(res, 503, { error: "no working candidate" });
    return;
  }
  const ltvThumbM = url.match(/^\/api\/livetv\/thumb\/([a-z0-9_]+)\/([a-z0-9_-]+)\.jpg$/i);
  if (ltvThumbM) {
    try {
      const thumb = await liveTv.getChannelThumb(decodeURIComponent(ltvThumbM[1]), decodeURIComponent(ltvThumbM[2]));
      if (thumb && thumb.buf) {
        res.writeHead(200, { "Content-Type": thumb.contentType || "image/jpeg", "Cache-Control": "public, max-age=120", "Content-Length": String(thumb.buf.length), "Access-Control-Allow-Origin": "*" });
        res.end(thumb.buf);
        return;
      }
      if (thumb && thumb.redirect) {
        if (thumb.redirect.startsWith("data:image/svg+xml,")) {
          const svg = decodeURIComponent(thumb.redirect.slice("data:image/svg+xml,".length));
          res.writeHead(200, { "Content-Type": "image/svg+xml; charset=utf-8", "Content-Security-Policy": "sandbox; default-src 'none'", "X-Content-Type-Options": "nosniff", "Cache-Control": "public, max-age=120", "Access-Control-Allow-Origin": "*" });
          res.end(svg);
          return;
        }
        if (/^https?:\/\//i.test(thumb.redirect) && (await resolvePublicScraperUrl(thumb.redirect))) {
          res.writeHead(302, { Location: thumb.redirect, "Cache-Control": "public, max-age=120" });
          res.end();
          return;
        }
      }
    } catch {}
    res.writeHead(404); res.end();
    return;
  }
  const torStreamM = url.match(/^\/tor-stream\/([a-f0-9]+_(?:\d+|auto))$/i);
  if (torStreamM) {
    await torHttp.handleRequest(req, res, torStreamM[1]);
    return;
  }
  const muxM = url.match(/^\/mux\/(mx_[a-z0-9]+)\/([a-z0-9_.-]+)$/i);
  if (muxM) {
    if (IS_LOW_MEM && muxM[2] === "master.m3u8") {
      getNuvioHostMod().then((m) => m.trimIdleWorkers?.(1)).catch(() => {});
    }
    await MUXER.handleMuxRequest(req, res, muxM[1], muxM[2]);
    return;
  }
  if (adminApiPath === "/api/mux/status") {
    const q = new URL(req.url, origin).searchParams;
    const id = (q.get("id") || "").trim();
    adminJson(res, 200, { ok: true, session: id ? MUXER.getMuxSessionStatus(id) : null });
    return;
  }
  let cfgRaw = "";
  let routeUrl = url;
  let routePrefix = "";
  const cm = url.match(/^\/c\/([^/]+)(\/.*)$/);
  if (cm) { cfgRaw = cm[1]; routeUrl = cm[2]; routePrefix = "/c/" + cm[1]; }
  else if (url.startsWith("/saved/")) { cfgRaw = loadSavedConfigStr(); routeUrl = url.slice(6); routePrefix = "/saved"; }
  const cfg = parseConfig(routePrefix ? cfgRaw : loadSavedConfigStr());

  if (routeUrl === "/collections.json" && (req.method === "GET" || req.method === "HEAD")) {
    const orderedLangs = orderHubLangs(cfg);
    const catOpts = resolveTrCatalogOpts(cfg, orderedLangs);
    const payload = trCatalog.buildCollectionsJson({ langs: catOpts.langs });
    const raw = Buffer.from(JSON.stringify(payload, null, 2), "utf8");
    const etag = 'W/"' + crypto.createHash("sha1").update(raw).digest("hex") + '"';
    const cHdrs = {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Length": raw.length,
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "public, max-age=300",
      "ETag": etag,
    };
    if (req.headers["if-none-match"] === etag) { res.writeHead(304, cHdrs); res.end(); return; }
    res.writeHead(200, cHdrs);
    res.end(req.method === "HEAD" ? undefined : raw);
    return;
  }

  if (routeUrl === "/tv-pair") {
    if (req.method !== "POST") { res.writeHead(303, { "Location": "/configure", "Cache-Control": "no-store" }); res.end(); return; }
    const site = String(req.headers["sec-fetch-site"] || "").toLowerCase();
    if (!canPairWithTv(req) || !getTvPairCode() || (site && site !== "same-origin") || !isAllowedAdminHost(parseHostHeaderHostname(req.headers.host))) {
      sendAdminLoginPage(req, res, 403);
      return;
    }
    let form = "";
    for await (const chunk of req) { form += chunk; if (form.length > 1024) break; }
    const result = checkTvPairCode(new URLSearchParams(form.slice(0, 1024)).get("code"));
    if (result !== "ok") { sendAdminLoginPage(req, res, result === "locked" ? 429 : 403, result); return; }
    res.writeHead(303, { "Location": "/configure", "Set-Cookie": tvSessionCookieHeader(), "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
    res.end();
    return;
  }
  if (routeUrl === "/" || routeUrl === "/configure") {
    let pairUrlObj = null;
    try { pairUrlObj = new URL(req.url, origin); } catch {}
    if (pairUrlObj && pairUrlObj.searchParams.has("pair")) {
      const providedPair = String(pairUrlObj.searchParams.get("pair") || "").trim();
      const expectedPair = getTvPairToken();
      if (req.method !== "GET" || !canPairWithTv(req) || !safeSecretEqual(providedPair, expectedPair)) {
        sendAdminLoginPage(req, res, 403, "qr");
        return;
      }
      pairUrlObj.searchParams.delete("pair");
      const cleanQs = pairUrlObj.searchParams.toString();
      const redirectLoc = url + (cleanQs ? "?" + cleanQs : "");
      res.writeHead(302, {
        "Location": redirectLoc,
        "Set-Cookie": tvSessionCookieHeader(),
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
        "X-Content-Type-Options": "nosniff",
      });
      res.end();
      return;
    }
    if (!isAdminAuthenticated(req)) {
      sendAdminLoginPage(req, res, 401);
      return;
    }
    telemetry.recordConfigureView();
    const uiCfg = cfgRaw ? cfg : parseConfig(loadSavedConfigStr());
    let qUiLang = "";
    try { qUiLang = new URL(req.url, origin).searchParams.get("uilang") || ""; } catch {}
    const html = renderConfigureHtml(origin, uiCfg, LANG_CATALOG, await buildRepoCatalog(), {
      hasUrlCfg: Boolean(cfgRaw),
      acceptLanguage: String(req.headers["accept-language"] || ""),
      uiLang: qUiLang,
      appVersion: getLocalVersion(),
      telemetryState: telemetry.getUiState(),
      notificationState: telemetry.getNotificationsState(),
      networkState: getNetworkUiState(),
      autoStartState: getAutoStartUiState(),
      dohState: getDohUiState(),
      adminToken: ADMIN_CSRF_TOKEN,
        liveTvIndex: liveTv.getUiChannelIndex(),
      torrentSources: TORRENT_SOURCES,
      netSpeedState: getNetSpeedUiState(),
    });
    const etag = 'W/"' + crypto.createHash("sha1").update(html).digest("hex") + '"';
    const baseHdrs = {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-cache",
      "ETag": etag,
      "Vary": "Accept-Encoding, Accept-Language",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Content-Security-Policy": "frame-ancestors 'none'; object-src 'none'; base-uri 'none'",
      "Referrer-Policy": "no-referrer",
    };
    if (req.headers["if-none-match"] === etag) {
      res.writeHead(304, baseHdrs);
      res.end();
      return;
    }
    if (/\bgzip\b/i.test(String(req.headers["accept-encoding"] || ""))) {
      const gz = zlib.gzipSync(Buffer.from(html, "utf8"));
      res.writeHead(200, { ...baseHdrs, "Content-Encoding": "gzip", "Content-Length": gz.length });
      res.end(gz);
      return;
    }
    const rawBuf = Buffer.from(html, "utf8");
    res.writeHead(200, { ...baseHdrs, "Content-Length": rawBuf.length });
    res.end(rawBuf);
    return;
  }

  if (routeUrl.startsWith("/custom/")) {
    const cu = routeUrl.slice(7);
    if (cu === "/manifest.json") { json(res, 200, customAddonManifest()); return; }
    routeUrl = cu;
  }
  let catalogOnly = false;
  if (routeUrl === "/catalogs" || routeUrl.startsWith("/catalogs/")) {
    catalogOnly = true;
    routeUrl = routeUrl.slice(9) || "/";
  } else {
    const reqQ = new URL(req.url, origin).searchParams;
    const co = (reqQ.get("catalogonly") || reqQ.get("catalogsonly") || "").trim().toLowerCase();
    if (co === "1" || co === "true") catalogOnly = true;
  }

  if (routeUrl === "/manifest.json") {
    if (!catalogOnly) {
      ensureProviders({ needEn: langsNeedEnRepos(cfg.langs || ["en", "tr"]) }).catch(() => {});
    }
    const effManifestCfg = cfgRaw ? cfg : parseConfig(loadSavedConfigStr());
    json(res, 200, manifestForConfig(effManifestCfg, { catalogOnly }));
    return;
  }

  if (routeUrl === "/nuvio-repo/manifest.json") {
    json(res, 200, buildNuvioRepoManifest(cfg));
    return;
  }

  if (routeUrl === "/cs3/icon.png" && (req.method === "GET" || req.method === "HEAD")) {
    const png = buildCs3IconPng();
    res.writeHead(200, { "Content-Type": "image/png", "Content-Length": png.length, "Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=86400" });
    res.end(req.method === "HEAD" ? undefined : png);
    return;
  }

  if (routeUrl === "/brand-icon.jpg" && (req.method === "GET" || req.method === "HEAD")) {
    const p = path.join(__dirname, "brand-icon.jpg");
    if (!fs.existsSync(p)) { res.writeHead(404); res.end(); return; }
    const jpg = fs.readFileSync(p);
    res.writeHead(200, { "Content-Type": "image/jpeg", "Content-Length": jpg.length, "Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=86400" });
    res.end(req.method === "HEAD" ? undefined : jpg);
    return;
  }

  if (routeUrl === "/cs3/repo.json" && (req.method === "GET" || req.method === "HEAD")) {
    const cs3Prefix = routePrefix || "/saved";
    const payload = {
      iconUrl: origin + "/cs3/icon.png",
      name: "Lanettirr",
      description: "Self-hosted Lanettirr multi-language VOD bridge for CloudStream 3",
      manifestVersion: 1,
      pluginLists: [origin + cs3Prefix + "/cs3/plugins.json"],
    };
    const body = Buffer.from(JSON.stringify(payload, null, 2), "utf8");
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Content-Length": body.length, "Access-Control-Allow-Origin": "*", "Cache-Control": "no-cache" });
    res.end(req.method === "HEAD" ? undefined : body);
    return;
  }

  if (routeUrl === "/cs3/plugins.json" && (req.method === "GET" || req.method === "HEAD")) {
    const cs3Prefix = routePrefix || "/saved";
    const effCfg = routePrefix ? cfg : parseConfig(loadSavedConfigStr());
    const orderedLangs = orderHubLangs(effCfg);
    const pkg = buildCs3Package(origin + cs3Prefix, effCfg);
    const payload = [{
      url: origin + cs3Prefix + "/cs3/Lanettirr.cs3",
      status: pkg ? 1 : 0,
      version: cs3VersionInt(),
      apiVersion: 1,
      name: "Lanettirr",
      internalName: "Lanettirr",
      authors: ["Lanettirr"],
      description: "Lanettirr self-hosted multi-language VOD, Catalogs & Live TV (" + orderedLangs.map(x => x.toUpperCase()).join(", ") + ")",
      repositoryUrl: "https://github.com/0mamiis/lanettirr",
      tvTypes: ["Movie", "TvSeries", "Anime", "AnimeMovie", "AsianDrama", "Live"],
      language: cs3LangCode(orderedLangs),
      iconUrl: origin + "/cs3/icon.png",
      fileSize: pkg ? pkg.length : 0,
    }];
    const body = Buffer.from(JSON.stringify(payload, null, 2), "utf8");
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Content-Length": body.length, "Access-Control-Allow-Origin": "*", "Cache-Control": "no-cache" });
    res.end(req.method === "HEAD" ? undefined : body);
    return;
  }

  if (/^\/cs3\/lanettirr\.cs3$/i.test(routeUrl) && (req.method === "GET" || req.method === "HEAD")) {
    const cs3Prefix = routePrefix || "/saved";
    const effCfg = routePrefix ? cfg : parseConfig(loadSavedConfigStr());
    const pkg = buildCs3Package(origin + cs3Prefix, effCfg);
    if (!pkg) { json(res, 503, { error: "CS3 classes.dex not found" }); return; }
    res.writeHead(200, {
      "Content-Type": "application/zip",
      "Content-Disposition": 'attachment; filename="Lanettirr.cs3"',
      "Content-Length": pkg.length,
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "no-cache",
    });
    res.end(req.method === "HEAD" ? undefined : pkg);
    return;
  }

  if (routeUrl === "/cs3/home" && req.method === "GET") {
    const effCfg = routePrefix ? cfg : parseConfig(loadSavedConfigStr());
    if (!effCfg.trCat) {
      json(res, 200, { enabled: false, hasNext: false, lists: [] });
      return;
    }
    try {
      const q = new URL(req.url, origin).searchParams;
      const page = Math.max(1, Math.min(20, parseInt(q.get("page") || "1", 10) || 1));
      const skip = (page - 1) * 20;
      const orderedLangs = orderHubLangs(effCfg);
      const catOpts = resolveTrCatalogOpts(effCfg, orderedLangs);
      const defs = trCatalog.getCatalogDefs(effCfg.trCatList, catOpts.langs, { langMode: catOpts.langMode, mergeTypes: effCfg.trCatMerge, offCat: effCfg.offCat })
        .concat(getMdbListCatalogDefs(loadCustomMdbLists(), effCfg.offCat))
        .slice(0, 16);
      const rows = await Promise.all(defs.map(async (d) => {
        try {
          const out = String(d.id || "").startsWith("lanettirr_mdblist_")
            ? await fetchMdbListCatalogMetas(d.id, d.type, { skip, langs: catOpts.langs, rpdbKey: effCfg.rpdb })
            : await trCatalog.getCatalogMetas(d.id, d.type, { skip, langs: catOpts.langs, rpdbKey: effCfg.rpdb });
          const items = (out && Array.isArray(out.metas) ? out.metas : []).map((m) => {
            let tmdbId = Number(m.tmdbId || 0) || 0;
            if (!tmdbId && typeof m.id === "string" && m.id.startsWith("tmdb:")) {
              tmdbId = parseInt(m.id.slice(5), 10) || 0;
            }
            if (!tmdbId) return null;
            return {
              tmdbId,
              imdbId: (typeof m.id === "string" && m.id.startsWith("tt")) ? m.id : "",
              type: m.type || d.type || "movie",
              name: m.name || "",
              poster: m.poster || "",
              year: m.releaseInfo || ""
            };
          }).filter(Boolean);
          return items.length ? { id: d.id, name: d.name, type: d.type, items } : null;
        } catch {
          return null;
        }
      }));
      const lists = rows.filter(Boolean);
      json(res, 200, { enabled: true, hasNext: page < 5 && lists.some((l) => l.items.length >= 10), lists });
    } catch (e) {
      console.error("CS3 home error:", e.message);
      json(res, 200, { enabled: false, hasNext: false, lists: [] });
    }
    return;
  }

  if (routeUrl === "/cs3/livetv/home" && req.method === "GET") {
    const effCfg = routePrefix ? cfg : parseConfig(loadSavedConfigStr());
    if (!effCfg.liveTv && !effCfg.kickTwitch) {
      json(res, 200, { enabled: false, hasNext: false, lists: [] });
      return;
    }
    try {
      const offCatSet = new Set(Array.isArray(effCfg.offCat) ? effCfg.offCat : []);
      const rawDefs = liveTv.getCatalogDefs(orderHubLangs(effCfg), LANG_CATALOG, { includeTv: effCfg.liveTv !== false, ltvAll: Boolean(effCfg.ltvAll), kickTwitch: effCfg.kickTwitch !== false, ktAll: Boolean(effCfg.ktAll), ktPlats: effCfg.ktPlats, offLtv: effCfg.offLtv, ltvCats: effCfg.ltvCats });
      const defs = offCatSet.size ? rawDefs.filter(d => !offCatSet.has(d.id)) : rawDefs;
      const rows = await Promise.all(defs.map(async (d) => {
        try {
          const out = await liveTv.getCatalogMetas(d.id, { skip: 0, offLtv: effCfg.offLtv, ltvCats: effCfg.ltvCats, ktPlats: effCfg.ktPlats, origin });
          const items = (out && Array.isArray(out.metas) ? out.metas : []).map((m) => ({
            id: m.id,
            name: m.name || "",
            poster: m.poster || m.logo || "",
            category: (Array.isArray(m.genres) && m.genres[0]) || "Live TV"
          })).filter((x) => x.id && x.name);
          return items.length ? { id: d.id, name: d.name, items } : null;
        } catch {
          return null;
        }
      }));
      json(res, 200, { enabled: true, hasNext: false, lists: rows.filter(Boolean) });
    } catch (e) {
      console.error("CS3 livetv home error:", e.message);
      json(res, 200, { enabled: false, hasNext: false, lists: [] });
    }
    return;
  }

  if (routeUrl === "/cs3/livetv/search" && req.method === "GET") {
    const effCfg = routePrefix ? cfg : parseConfig(loadSavedConfigStr());
    if (!effCfg.liveTv && !effCfg.kickTwitch) { json(res, 200, { items: [] }); return; }
    try {
      const q = new URL(req.url, origin).searchParams;
      const query = (q.get("q") || "").trim();
      if (!query) { json(res, 200, { items: [] }); return; }
      const defs = liveTv.getCatalogDefs(orderHubLangs(effCfg), LANG_CATALOG, { includeTv: effCfg.liveTv !== false, kickTwitch: effCfg.kickTwitch !== false, ktPlats: effCfg.ktPlats, offLtv: effCfg.offLtv, ltvCats: effCfg.ltvCats });
      const seen = new Set();
      const items = [];
      const results = await Promise.all(defs.map((d) => liveTv.getCatalogMetas(d.id, { search: query, offLtv: effCfg.offLtv, ltvCats: effCfg.ltvCats, ktPlats: effCfg.ktPlats, origin }).catch(() => ({ metas: [] }))));
      for (const out of results) {
        for (const m of (out && Array.isArray(out.metas) ? out.metas : [])) {
          if (!m || !m.id || seen.has(m.id)) continue;
          seen.add(m.id);
          items.push({
            id: m.id,
            name: m.name || "",
            poster: m.poster || m.logo || "",
            category: (Array.isArray(m.genres) && m.genres[0]) || "Live TV"
          });
        }
      }
      json(res, 200, { items });
    } catch (e) {
      console.error("CS3 livetv search error:", e.message);
      json(res, 200, { items: [] });
    }
    return;
  }

  if (routeUrl === "/cs3/livetv/meta" && req.method === "GET") {
    try {
      const q = new URL(req.url, origin).searchParams;
      const id = (q.get("id") || "").trim();
      if (!id) { json(res, 200, { meta: null }); return; }
      json(res, 200, await liveTv.getChannelMeta(id));
    } catch (e) {
      console.error("CS3 livetv meta error:", e.message);
      json(res, 200, { meta: null });
    }
    return;
  }

  if (routeUrl === "/cs3/livetv/streams" && req.method === "GET") {
    try {
      const effCfg = routePrefix ? cfg : parseConfig(loadSavedConfigStr());
      const q = new URL(req.url, origin).searchParams;
      const id = (q.get("id") || "").trim();
      if (!id) { json(res, 200, { streams: [] }); return; }
      const out = proxyLiveTvStreams(await liveTv.getChannelStreams(id, {
        quals: effCfg.quals,
        qlimMode: effCfg.qlimMode,
        qlimAll: effCfg.qlimAll,
        qlimMap: effCfg.qlimMap,
        hubLim: effCfg.hubLim,
        sortRules: effCfg.sortRules,
      }), origin);
      const streams = (out && Array.isArray(out.streams) ? out.streams : []).map((s) => {
        const hdrs = (s.headers && typeof s.headers === "object")
          ? s.headers
          : (s.behaviorHints && s.behaviorHints.proxyHeaders && s.behaviorHints.proxyHeaders.request) || {};
        const referer = hdrs.Referer || hdrs.referer || "";
        const qNum = parseInt(String(s.quality || "").replace(/[^0-9]/g, ""), 10) || 0;
        const isHls = isLikelyHlsUrl(s.url) || /\.m3u8(\?|$)/i.test(String(s.url || ""));
        const isDash = /\.mpd(\?|$)/i.test(String(s.url || ""));
        return {
          url: s.url,
          name: s.title || s.name || "Live TV",
          source: "Lanettirr Live TV",
          quality: qNum,
          type: isDash ? "DASH" : (isHls ? "M3U8" : "VIDEO"),
          referer,
          headers: hdrs
        };
      }).filter((x) => x.url);
      json(res, 200, { streams });
    } catch (e) {
      console.error("CS3 livetv streams error:", e.message);
      json(res, 200, { streams: [] });
    }
    return;
  }

  if (routeUrl === "/cs3/streams" && req.method === "GET") {
    const preCfg = routePrefix ? cfg : parseConfig(loadSavedConfigStr());
    await ensureProviders({ needEn: langsNeedEnRepos(orderHubLangs(preCfg)) });
    try {
      const q = new URL(req.url, origin).searchParams;
      const mt = (q.get("type") || "movie").toLowerCase();
      const stType = (mt === "tv" || mt === "series") ? "series" : "movie";
      const tmdb = (q.get("tmdb") || "").trim();
      const imdb = (q.get("imdb") || "").trim();
      const se = parseInt(q.get("s") || "1", 10) || 1;
      const ep = parseInt(q.get("e") || "1", 10) || 1;
      if (!tmdb && !imdb) { json(res, 200, { streams: [], subtitles: [] }); return; }
      const effCfg = routePrefix ? cfg : parseConfig(loadSavedConfigStr());
      const orderedLangs = orderHubLangs(effCfg);
      const idBase = tmdb ? ("tmdb:" + tmdb) : imdb;
      const sid = stType === "series" ? (idBase + ":" + se + ":" + ep) : idBase;
      const mediaKey = stType + "|" + sid;
      recordWatchHistoryFromId(stType, tmdb || imdb);
      const list = await getStreamsCached(stType, sid, orderedLangs, effCfg.timeoutSec, effCfg.disabledRepos, effCfg.disabledProvs, { stopRule: effCfg.stopRule });
      telemetry.recordClientRequest('cs3', stType);
      const enriched = await enrichAndApplyStreamControls(list, effCfg, stType === "series", {
        slug: orderedLangs.length === 1 ? orderedLangs[0] : "",
        mediaKey,
        expectedDurationSec: Number(list?._expectedDurationSec) || null,
        origLang: list?._origLang || null,
        season: stType === "series" ? se : null,
        episode: stType === "series" ? ep : null,
      });
      const picked = filterLiveStreams(enriched);
      sortStreamsForCfg(picked, effCfg);
      const liveVerified = filterLiveStreams(enriched._allVerified || enriched);
      let planId = null;
      if (effCfg.failover && picked.length) {
        planId = "p_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 6);
        const allVer = liveVerified;
        const toCand = (x) => ({ url: x.url, headers: x.behaviorHints?.proxyHeaders?.request || {}, isHls: !!x._needsProxy || isLikelyHlsUrl(x.url), provider: providerIdentity(x), res: x._realRes || detectResolution(x.name) || "720p" });
        const slots = picked.map(prim => {
          const pRes = prim._realRes || detectResolution(prim.name) || "720p";
          const pRank = RES_RANK[pRes] ?? 3;
          const rest = allVer.filter(x => x.url !== prim.url).slice().sort((a, b) => {
            const ra = RES_RANK[a._realRes || detectResolution(a.name) || "720p"] ?? 3;
            const rb = RES_RANK[b._realRes || detectResolution(b.name) || "720p"] ?? 3;
            return Math.abs(ra - pRank) - Math.abs(rb - pRank);
          }).slice(0, 12);
          return [toCand(prim), ...rest.map(toCand)];
        });
        const cacheType = stType === "series" ? "tv" : "movie";
        const tc = titleCache.get(cacheType + ":" + (tmdb || imdb)) || titleCache.get(cacheType + ":" + sid);
        const tName = typeof tc === "string" ? tc : (tc?.title || tc?.name || q.get("title") || sid);
        const mediaLabel = tName + (stType === "series" ? (" S" + se + "E" + ep) : "");
        playPlans.set(planId, { t: Date.now(), mediaKey, mediaLabel, lang: orderedLangs[0] || "", fbto: getEffectiveFailoverSec(effCfg), slots });
        capMap(playPlans, IS_LOW_MEM ? 40 : 200);
      }
      const subSeen = new Set();
      const cs3Subs = [];
      const cs3Streams = picked.map((s, idx) => {
        if (Array.isArray(s.subtitles)) {
          for (const sb of s.subtitles) {
            const su = String(sb && sb.url || "").trim();
            if (!su || subSeen.has(su)) continue;
            subSeen.add(su);
            cs3Subs.push({ lang: String(sb.lang || sb.label || "Subtitle"), url: su });
          }
        }
        const disp = buildVerifiedStreamDisplay(s, "Lanettirr");
        const reqHdrs = s.behaviorHints?.proxyHeaders?.request || {};
        const isHlsPlay = !!s._needsProxy || isLikelyHlsUrl(s.url);
        const finalUrl = planId ? (origin + "/play/" + planId + "/" + idx + (isHlsPlay ? "/s.m3u8" : "/s.mp4")) : (s._needsProxy ? proxyUrl(origin, s.url, reqHdrs, "s.m3u8", s._hubLang || orderedLangs[0] || "") : s.url);
        const directHdrs = (planId || s._needsProxy) ? {} : reqHdrs;
        const ref = directHdrs.Referer || directHdrs.referer || "";
        const line1 = String(disp.title || "").split("\n")[0] || disp.res || "";
        const label = line1 || disp.name || "Lanettirr";
        return {
          source: disp.name || "Lanettirr",
          name: label || disp.name || "Lanettirr",
          url: finalUrl,
          referer: ref,
          quality: cs3QualityInt(disp.res || s._realRes || detectResolution(s.name)),
          type: cs3LinkType(finalUrl, isHlsPlay),
          headers: directHdrs,
        };
      });
      json(res, 200, { streams: cs3Streams, subtitles: cs3Subs });
      console.log("[CS3] " + mediaKey + " langs=" + orderedLangs.join(",") + " streams=" + cs3Streams.length + " fb=" + (effCfg.failover ? ("1(" + getEffectiveFailoverSec(effCfg) + (effCfg.failoverAuto ? "s/auto)" : "s)")) : "0"));
    } catch (e) {
      console.error("CS3 streams error:", e.message);
      json(res, 200, { streams: [], subtitles: [] });
    }
    return;
  }

  const nrp = routeUrl.match(/^\/nuvio-repo\/p\/([a-z0-9_]+)\.js$/i);
  if (nrp) {
    const prefix = routePrefix;
    res.writeHead(200, { "Content-Type": "application/javascript; charset=utf-8", "Cache-Control": "no-store, no-cache, must-revalidate", "Access-Control-Allow-Origin": "*" });
    if (nrp[1].toLowerCase() === "livetv") res.end(liveTv.buildNuvioLiveTvJs(origin, prefix));
    else if (nrp[1].toLowerCase() === "trcat") res.end(trCatalog.buildNuvioTrCatalogJs(origin, prefix));
    else if (nrp[1].toLowerCase() === "custom") res.end(buildNuvioCustomCatalogJs(origin, prefix));
    else res.end(buildNuvioScraperJs(origin, prefix, nrp[1], cfg));
    return;
  }

  const nrc = routeUrl.match(/^\/nuvio-repo\/custom\/(catalog|meta|stream)$/i);
  if (nrc) {
    const q = new URL(req.url, origin).searchParams;
    const kind = nrc[1].toLowerCase();
    try {
      if (kind === "catalog") {
        json(res, 200, await getCustomCatalogMetas({ search: q.get("search") || "", skip: q.get("skip") || "0" }));
      } else if (kind === "meta") {
        json(res, 200, await getCustomCatalogMeta(q.get("id") || ""));
      } else {
        json(res, 200, await getCustomCatalogStreams(q.get("id") || "", origin));
      }
    } catch {
      json(res, 200, kind === "catalog" ? { metas: [] } : kind === "meta" ? { meta: null } : { streams: [] });
    }
    return;
  }

  const nrtc = routeUrl.match(/^\/nuvio-repo\/trcat\/catalog$/i);
  if (nrtc) {
    const q = new URL(req.url, origin).searchParams;
    try {
      const reqCatId = q.get("id") || "lanettirr_cat_en_movies";
      const reqCatType = q.get("type") || "movie";
      const catReqExtra = {
        genre: q.get("genre") || "",
        search: q.get("search") || "",
        skip: q.get("skip") || "0",
        langs: orderHubLangs(cfg),
        rpdbKey: cfg.rpdb,
      };
      const out = String(reqCatId).startsWith("lanettirr_mdblist_")
        ? await fetchMdbListCatalogMetas(reqCatId, reqCatType, catReqExtra)
        : await trCatalog.getCatalogMetas(reqCatId, reqCatType, catReqExtra);
      json(res, 200, out);
    } catch { json(res, 200, { metas: [] }); }
    return;
  }

  const nrl = routeUrl.match(/^\/nuvio-repo\/livetv\/(catalog|meta|stream)$/i);
  if (nrl) {
    const q = new URL(req.url, origin).searchParams;
    const kind = nrl[1].toLowerCase();
    try {
      if (kind === "catalog") {
        const out = await liveTv.getCatalogMetas(q.get("id") || "lanettirr_tv_tr", {
          genre: q.get("genre") || "",
          search: q.get("search") || "",
          skip: q.get("skip") || "0",
          offLtv: cfg.offLtv,
          ltvCats: cfg.ltvCats,
          ktPlats: cfg.ktPlats,
        });
        json(res, 200, out);
      } else if (kind === "meta") {
        json(res, 200, await liveTv.getChannelMeta(q.get("id") || ""));
      } else {
        json(res, 200, { streams: [] });
      }
    } catch {
      json(res, 200, kind === "catalog" ? { metas: [] } : kind === "meta" ? { meta: null } : { streams: [] });
    }
    return;
  }

  const nrh = routeUrl.match(/^\/nuvio-repo\/hub\/([a-z0-9_]+)$/i);
  if (nrh) {
    const hubStartMs = Date.now();
    let seqGate = null;
    let slug = nrh[1].toLowerCase();
    let stType = "movie";
    let mediaKey = "";
    try {
      const q = new URL(req.url, origin).searchParams;
      const tmdbId = (q.get("tmdbId") || "").trim();
      const mt = (q.get("mediaType") || "movie").toLowerCase();
      stType = (mt === "tv" || mt === "series") ? "series" : "movie";
      const se = parseInt(q.get("season") || "1", 10) || 1;
      const ep = parseInt(q.get("episode") || "1", 10) || 1;
      if (!tmdbId || /^(ltv|cscat):/i.test(tmdbId)) { json(res, 200, []); return; }
      const cleanId = tmdbId.replace(/^tmdb:/i, "");
      if (!/^tt\d+$/i.test(cleanId) && !/^\d+$/.test(cleanId)) { json(res, 200, []); return; }
      const idBase = /^tt\d+$/i.test(cleanId) ? cleanId : ("tmdb:" + cleanId);
      const sid = stType === "series" ? (idBase + ":" + se + ":" + ep) : idBase;
      const prefix = routePrefix;
      const effCfg = applyNuvioHubQueryOverrides(cfg, q);
      const orderedLangs = orderHubLangs(effCfg);
      const mixHubEnabled = Boolean(effCfg.mixOn && (effCfg.mixMode === "mixhub" || effCfg.mixMode === "both"));
      const mixOnlyEffective = Boolean(effCfg.mixOn && effCfg.mixMode === "mixhub" && effCfg.mixOnly);
      if (slug === "mix" && !mixHubEnabled) {
        json(res, 200, []);
        return;
      }
      const torHubEnabled = Boolean(effCfg.torOn && effCfg.torMode !== "inline");
      if (slug === "torrent" && !torHubEnabled) { json(res, 200, []); return; }
      if (slug !== "mix" && slug !== "torrent" && (mixOnlyEffective || !LANG_CATALOG[slug] || !orderedLangs.includes(slug))) {
        json(res, 200, []);
        return;
      }
      // Deterministic Nuvio-safe scrape cap so all hubs share singleflight keys AND always finish well below Nuvio client timeout
      const rawToSec = effCfg.timeoutSec || DEFAULT_TIMEOUT_SEC;
      const nuvioScrapeSec = Math.max(10, Math.min(rawToSec, NUVIO_MAX_SCRAPE_SEC));
      const hubEffCfg = (nuvioScrapeSec === effCfg.timeoutSec) ? effCfg : { ...effCfg, timeoutSec: nuvioScrapeSec };
      const hubMixOtherLangs = (slug !== "mix" && slug !== "torrent")
        ? resolveHubMixOtherLangs(effCfg, slug, orderedLangs)
        : [];
      const hubBudgets = computeHubRequestBudgets(nuvioScrapeSec, {
        isMix: slug === "mix",
        manyLangs: orderedLangs.length > 6,
        shouldInjectHubMix: hubMixOtherLangs.length > 0,
        hubStartMs,
      });
      const baseHubOrder = mixHubEnabled
        ? (mixOnlyEffective ? ["mix"] : ["mix", ...orderedLangs])
        : orderedLangs;
      const hubOrder = torHubEnabled ? [...baseHubOrder, "torrent"] : baseHubOrder;
      seqGate = effCfg.hubSeq ? getHubSeqGate(prefix + "|" + stType + "|" + sid, slug) : null;
      if (seqGate) seqGate.seen.add(slug);
      const sendOrdered = async (payload) => {
        let seqWaitActualMs = 0;
        if (seqGate) {
          const seqWaitMs = Math.max(0, hubBudgets.seqDeadlineAt - Date.now());
          if (seqWaitMs > 0) {
            const waitT0 = Date.now();
            await waitHubTurn(seqGate, slug, hubOrder, seqWaitMs);
            seqWaitActualMs = Date.now() - waitT0;
          }
          markHubDone(seqGate, slug);
        }
        json(res, 200, payload);
        return seqWaitActualMs;
      };
      const unrel = await raceWithTimeout(isTmdbUnreleased(cleanId, stType, se, ep).catch(() => null), Math.min(8000, hubBudgets.providerDeadlineAt - Date.now()), null);
      if (unrel && unrel.unreleased) {
        console.log(`[UNRELEASED] ${slug} ${stType}|${sid} release=${unrel.date} -> 0 streams`);
        await sendOrdered([]);
        return;
      }
      recordWatchHistoryFromId(stType, cleanId);
      if (slug === "torrent") {
        let imdbId = /^tt\d+$/i.test(cleanId) ? cleanId : "";
        let titleQuery = "";
        let torYear = "";
        const [info, tmdbEpDurSec] = await Promise.all([
          getTmdbInfo(cleanId, stType === "series" ? "tv" : "movie").catch(() => null),
          getTmdbExpectedDurationSec(cleanId, stType, se, ep).catch(() => null),
        ]);
        if (!imdbId && info && info.imdbId) imdbId = info.imdbId;
        if (info && info.title) titleQuery = info.title;
        if (info && info.releaseDate) torYear = String(info.releaseDate).slice(0, 4);
        if (!imdbId) { await sendOrdered([]); return; }
        const torStreams = await torrentMgr.getTorrentStreams({
          imdbId,
          mediaType: stType,
          season: se,
          episode: ep,
          titleQuery,
          year: torYear,
          cfg: effCfg,
          target: "nuvio",
          includeMeta: true,
        }).catch(() => []);
        const expDurSec = (Number.isFinite(tmdbEpDurSec) && tmdbEpDurSec >= 120)
          ? tmdbEpDurSec
          : ((info && Number(info.runtimeMin) >= 2) ? (Number(info.runtimeMin) * 60) : null);
        const pickedTor = sortAndCapTorrentHubStreams(torStreams, effCfg, orderedLangs, expDurSec, stType === "series");
        const formattedTor = pickedTor.map((cand, idx) => {
          const disp = buildVerifiedStreamDisplay(cand, "Torrent Hub");
          return Object.assign({}, cand._torStream, {
            name: zwSortPrefix(idx) + disp.name,
            title: disp.title,
            quality: disp.quality,
          });
        });
        await sendOrdered(formattedTor);
        return;
      }
      const providerLangsForEnsure = slug === "mix"
        ? orderedLangs
        : (hubMixOtherLangs.length ? [slug, ...hubMixOtherLangs] : slug);
      await raceWithTimeout(ensureProviders({ needEn: langsNeedEnRepos(providerLangsForEnsure) }), hubBudgets.providerDeadlineAt - Date.now(), null);
      mediaKey = stType + "|" + sid;
      let picked = [];
      let allVerPool = [];
      let inlineExpDurSec = null;
      let hubScrapeAborted = false;

      if (slug === "mix") {
        const targetLangs = resolveMixTargetLanguages(effCfg, orderedLangs);
        if (effCfg.mixScope === "custom" && targetLangs.length === 0) {
          await sendOrdered([]);
          return;
        }
        await raceWithTimeout(ensureProviders({ needEn: langsNeedEnRepos(orderedLangs) }), hubBudgets.providerDeadlineAt - Date.now(), null);
        if (orderedLangs.length > 1) {
          syncDynamicCs3(orderedLangs, effCfg.disabledRepos, { async: true }).catch(() => {});
        }
        const manyLangs = orderedLangs.length > 6;
        // For normal language counts (<=6), reuse the EXACT SAME full hub scrape (singleflight + full timeoutSec)
        // so Mix Hub waits for all hubs to finish their full timeout instead of cutting off early or scraping twice!
        const mixVidCfg = buildMixVideoCfg(effCfg);
        const mixScrapeBaseCfg = buildMixScrapeCfg(hubEffCfg);
        const mixLangCfg = manyLangs
          ? { ...mixScrapeBaseCfg, timeoutSec: Math.min(nuvioScrapeSec, 10), _mixFast: true }
          : mixScrapeBaseCfg;
        const mixEnCfg = manyLangs
          ? { ...mixScrapeBaseCfg, timeoutSec: Math.min(nuvioScrapeSec, 18), _mixFast: false }
          : mixScrapeBaseCfg;
        const mixRunBudgets = computeHubRequestBudgets(nuvioScrapeSec, {
          isMix: true,
          manyLangs,
          hubStartMs,
          now: Date.now(),
        });
        const mixCollectBudgetMs = mixRunBudgets.mixCollectBudgetMs;
        const mixDeadline = Date.now() + mixCollectBudgetMs;
        const mixAc = new AbortController();
        const hubMap = new Map();
        const primaryQueue = [];
        const variantQueue = [];
        const seenBaseQueue = new Set();
        if (manyLangs) {
          for (const pri of ["en", "tr"]) {
            if (orderedLangs.includes(pri) && !seenBaseQueue.has(pri)) {
              seenBaseQueue.add(pri);
              primaryQueue.push(pri);
            }
          }
        }
        for (const lc of orderedLangs) {
          const base = lc.slice(0, 2);
          if (!seenBaseQueue.has(base)) { seenBaseQueue.add(base); primaryQueue.push(lc); }
          else variantQueue.push(lc);
        }
        const prioritizedLangs = [...primaryQueue, ...variantQueue];
        const rawMixConc = manyLangs ? 6 : Math.max(1, orderedLangs.length);
        const mixConcurrency = IS_TERMUX ? Math.min(2, rawMixConc) : IS_LOW_MEM ? Math.min(4, rawMixConc) : rawMixConc;
        const useMixTor = shouldUseMixTorrents(effCfg);
        const torMixProm = useMixTor ? fetchTorrentMixCandidates(cleanId, stType, se, ep, mixVidCfg, null, null).catch(() => []) : Promise.resolve([]);
        const poolProm = runPool(prioritizedLangs, mixConcurrency, async (lc) => {
          if (mixAc.signal.aborted || Date.now() >= mixDeadline) return;
          try {
            const langCfg = (lc === "en") ? mixEnCfg : mixLangCfg;
            const entry = await getEnrichedHubStreams(stType, sid, lc, langCfg, {
              enrichDeadlineAt: mixRunBudgets.enrichDeadlineAt,
              scrapeDeadlineAt: mixRunBudgets.scrapeDeadlineAt,
              collectAudioDonors: true,
            });
            if (entry) hubMap.set(lc, entry);
          } catch {}
        });
        let mixBudgetTimer;
        const waitForHubs = (ms) => Promise.race([
          poolProm.then(() => true),
          new Promise(resolve => { mixBudgetTimer = setTimeout(() => resolve(false), Math.max(0, ms)); }),
        ]).finally(() => clearTimeout(mixBudgetTimer));
        const hubsDone = await waitForHubs(mixCollectBudgetMs);
        if (!hubsDone && !manyLangs) {
          // The scrape is shared with the language hubs, whose own deadline is about a second later than this budget.
          const hasVideo = [...hubMap.values()].some(e => filterLiveStreams(e?.allVerified).length > 0);
          await waitForHubs((hubBudgets.workDeadlineAt - (hasVideo ? 2000 : 800)) - Date.now());
        }
        try { mixAc.abort(new Error('aborted: mix_budget')); } catch {}
        const hubEntries = orderedLangs.filter(lc => hubMap.has(lc)).map(lc => [lc, hubMap.get(lc)]);
        if (hubEntries.length > 0 && hubEntries.every(([, entry]) => entry?.aborted)) {
          hubScrapeAborted = true;
        }
        let allCands = [];
        let mixExpectedDurSec = null;
        let mixOrigLang = null;
        for (const [lc, entry] of hubEntries) {
          if (!mixExpectedDurSec && entry?.expectedDurationSec > 60) mixExpectedDurSec = entry.expectedDurationSec;
          if (!inlineExpDurSec && entry?.expectedDurationSec > 60) inlineExpDurSec = entry.expectedDurationSec;
          if (!mixOrigLang && entry?.origLang) mixOrigLang = entry.origLang;
          for (const s of filterLiveStreams(entry.allVerified)) {
            if (!s || !s.url || isTorrentStream(s)) continue;
            if (!s._hubLang) s._hubLang = lc;
            if (!s._origLang && entry?.origLang) s._origLang = entry.origLang;
            allCands.push(s);
          }
        }
        if (useMixTor) {
          const torRemMs = Math.max(500, (hubBudgets.workDeadlineAt - 2200) - Date.now());
          const torMixCands = await raceWithTimeout(torMixProm, torRemMs, []);
          for (const tc of torMixCands) {
            if (mixOrigLang && !tc._origLang) tc._origLang = mixOrigLang;
            if (mixExpectedDurSec >= 120 && tc._torSizeBytes > 0) {
              tc._kbps = Math.min(95000, Math.round((tc._torSizeBytes * 8) / (mixExpectedDurSec * 1000)));
            }
            allCands.push(tc);
          }
        }
        if (mixOrigLang) for (const s of allCands) if (!s._origLang) s._origLang = mixOrigLang;
        allCands = filterLiveStreams(allCands).filter(v => {
          const r = v._realRes || detectResolution(v.name) || detectResolution(v.title);
          return !r || isQualAllowed(r, mixVidCfg);
        });
        const mixProbeRemMs = (hubBudgets.workDeadlineAt - 600) - Date.now();
        if (mixProbeRemMs >= 800) {
          allCands = await probeTopMixCandidates(allCands, stType === "series", mixVidCfg, mediaKey, 8, Math.min(3500, mixProbeRemMs));
        }
        const compatCands = allCands.filter(v => !v._muxIncompatible);
        if (compatCands.length) allCands = compatCands;
        annotateDurationMismatches(allCands, mixExpectedDurSec, stType === "series");
        allCands = allCands.filter(v => !v._isFakeShort && !v._isSevereDurationMismatch);
        const validDurCands = allCands.filter(v => !v._wrongEpisode && !v._durationMismatch);
        if (validDurCands.length) allCands = validDurCands;
        allCands = allCands.filter(v => {
          const r = v._realRes || detectResolution(v.name) || detectResolution(v.title);
          return (!r || isQualAllowed(r, mixVidCfg)) && isStreamCompatAllowed(v, effCfg);
        });
        const maxMixCards = Math.min(3, Math.max(1, Number.isInteger(effCfg.mixLim) ? effCfg.mixLim : 1));
        const topVideos = [];
        const seenVidProv = new Set();
        for (const v of allCands) {
          const vp = cleanProviderForMix(v).toLowerCase();
          if (seenVidProv.has(vp)) continue;
          seenVidProv.add(vp);
          topVideos.push(v);
          if (topVideos.length >= maxMixCards) break;
        }
        const defLang = orderedLangs[0] || targetLangs[0] || "tr";
        for (const vid of topVideos) {
          if (vid._isDead === true) continue;
          const vidCodes = collectAudioLangCodes(vid, vid._hubLang, vid._origLang || mixOrigLang);
          const vidBases = confirmedAudioBases(vid, vidCodes, vid._origLang || mixOrigLang);
          const donorGroups = [];
          const seenDonorUrls = new Set();
          const seenDonorBases = new Set();
          const dedupeDonorBase = targetLangs.length > 8;
          for (const lc of targetLangs) {
            if (vidBases.has(lc.slice(0, 2))) continue;
            if (dedupeDonorBase && seenDonorBases.has(lc.slice(0, 2))) continue;
            const hEntry = hubMap.get(lc);
            const donorPool = hEntry
              ? mergeUniqueStreams(filterLiveStreams(hEntry.allVerified), filterLiveStreams(hEntry.audioDonors))
              : [];
            const donors = pickAudioDonorsForLang(donorPool, lc, vid.url, effCfg, vid);
            if (donors.length) {
              const pKey = canonicalizeStreamUrl(donors[0].url);
              if (pKey && seenDonorUrls.has(pKey)) continue;
              if (pKey) seenDonorUrls.add(pKey);
              if (dedupeDonorBase) seenDonorBases.add(lc.slice(0, 2));
              donorGroups.push({ langCode: lc, primary: donors[0], fallbacks: donors.slice(1) });
            }
          }
          if (donorGroups.length > 0) {
            const vidFbs = filterLiveStreams(allCands).filter(x => x.url !== vid.url);
            picked.push(buildMergedStreamEntry(vid, donorGroups, defLang, mediaKey, mixVidCfg, vidFbs, mixExpectedDurSec || 0));
          } else {
            picked.push(vid);
          }
        }
        allVerPool = filterLiveStreams(allCands);
      } else {
        if (!LANG_CATALOG[slug]) { await sendOrdered([]); return; }
        const shouldInjectHubMix = hubMixOtherLangs.length > 0;
        const hubMixVidCfg = shouldInjectHubMix ? buildMixVideoCfg(effCfg) : effCfg;
        const otherMixBaseCfg = hubEffCfg.dubOnly ? { ...hubEffCfg, dubOnly: false } : hubEffCfg;
        const otherMixCfg = shouldInjectHubMix ? buildMixScrapeCfg(otherMixBaseCfg) : otherMixBaseCfg;
        const curHubProm = getEnrichedHubStreams(stType, sid, slug, hubEffCfg, {
          enrichDeadlineAt: hubBudgets.enrichDeadlineAt,
          scrapeDeadlineAt: hubBudgets.scrapeDeadlineAt,
          collectAudioDonors: shouldInjectHubMix,
        });
        const otherEntriesProm = shouldInjectHubMix
          ? runPool(hubMixOtherLangs, IS_TERMUX ? 2 : IS_LOW_MEM ? 3 : 4, async (lc) => [
              lc,
              await getEnrichedHubStreams(stType, sid, lc, otherMixCfg, { enrichDeadlineAt: hubBudgets.enrichDeadlineAt, scrapeDeadlineAt: hubBudgets.scrapeDeadlineAt }),
            ])
          : Promise.resolve([]);
        const useHubMixTor = Boolean(shouldInjectHubMix && shouldUseMixTorrents(effCfg));
        const torMixProm = useHubMixTor
          ? fetchTorrentMixCandidates(cleanId, stType, se, ep, hubMixVidCfg, null, null).catch(() => [])
          : Promise.resolve([]);
        const [curHub, otherEntries] = await Promise.all([curHubProm, otherEntriesProm]);
        if (curHub?.aborted) hubScrapeAborted = true;
        picked = filterLiveStreams(curHub.picked);
        allVerPool = filterLiveStreams(curHub.allVerified);
        if (curHub?.expectedDurationSec > 60) inlineExpDurSec = curHub.expectedDurationSec;

        if (shouldInjectHubMix) {
          picked = filterLiveStreams(picked);
          sortStreamsForCfg(picked, effCfg);
          let allCands = filterLiveStreams(curHub.allVerified);
          let hubExpectedDurSec = curHub.expectedDurationSec || null;
          let hubOrigLang = curHub.origLang || null;
          for (const [lc, entry] of otherEntries) {
            if (!hubExpectedDurSec && entry?.expectedDurationSec > 60) hubExpectedDurSec = entry.expectedDurationSec;
            if (!hubOrigLang && entry?.origLang) hubOrigLang = entry.origLang;
            for (const s of filterLiveStreams(entry.allVerified)) {
              if (!s || !s.url || isTorrentStream(s)) continue;
              if (!s._hubLang) s._hubLang = lc;
              if (!s._origLang && entry?.origLang) s._origLang = entry.origLang;
              allCands.push(s);
            }
          }
          if (useHubMixTor) {
            const torRemMs = Math.max(500, (hubBudgets.workDeadlineAt - 2200) - Date.now());
            const torMixCands = await raceWithTimeout(torMixProm, torRemMs, []);
            for (const tc of torMixCands) {
              if (hubOrigLang && !tc._origLang) tc._origLang = hubOrigLang;
              if (hubExpectedDurSec >= 120 && tc._torSizeBytes > 0) {
                tc._kbps = Math.min(95000, Math.round((tc._torSizeBytes * 8) / (hubExpectedDurSec * 1000)));
              }
              allCands.push(tc);
            }
          }
          if (hubOrigLang) for (const s of allCands) if (!s._origLang) s._origLang = hubOrigLang;
          allCands = filterLiveStreams(allCands).filter(v => {
            const r = v._realRes || detectResolution(v.name) || detectResolution(v.title);
            return !r || isQualAllowed(r, hubMixVidCfg);
          });
          const hubMixProbeRemMs = (hubBudgets.workDeadlineAt - 600) - Date.now();
          if (hubMixProbeRemMs >= 800) {
            allCands = await probeTopMixCandidates(allCands, stType === "series", hubMixVidCfg, mediaKey, 8, Math.min(3500, hubMixProbeRemMs));
          }
          annotateDurationMismatches(allCands, hubExpectedDurSec, stType === "series");
          allCands = allCands.filter(v => !v._isFakeShort && !v._isSevereDurationMismatch);
          const validHubVids = allCands.filter(v => !v._wrongEpisode && !v._durationMismatch);
          if (validHubVids.length) allCands = validHubVids;
          allCands = allCands.filter(v => {
            const r = v._realRes || detectResolution(v.name) || detectResolution(v.title);
            return (!r || isQualAllowed(r, hubMixVidCfg)) && isStreamCompatAllowed(v, effCfg);
          });
          const curDonorPool = mergeUniqueStreams(filterLiveStreams(curHub.allVerified), filterLiveStreams(curHub.audioDonors));
          for (const bestVideo of allCands.slice(0, 3)) {
            if (!bestVideo || bestVideo._isDead === true) continue;
            const vidCodes = collectAudioLangCodes(bestVideo, bestVideo._hubLang, bestVideo._origLang || hubOrigLang);
            const alreadyHasLang = confirmedAudioBases(bestVideo, vidCodes, bestVideo._origLang || hubOrigLang).has(slug.slice(0, 2));
            if (alreadyHasLang) break;
            const donors = pickAudioDonorsForLang(curDonorPool, slug, bestVideo.url, effCfg, bestVideo);
            if (donors.length) {
              const vidFbs = filterLiveStreams(allCands).filter(x => x.url !== bestVideo.url);
              const mergedCard = buildMergedStreamEntry(
                bestVideo,
                [{ langCode: slug, primary: donors[0], fallbacks: donors.slice(1) }],
                slug,
                mediaKey,
                hubMixVidCfg,
                vidFbs,
                hubExpectedDurSec || 0
              );
              picked.unshift(mergedCard);
              break;
            }
          }
        }
      }

      picked = filterLiveStreams(picked);
      allVerPool = filterLiveStreams(allVerPool);
      const shouldInjectInlineTor = Boolean(effCfg.torOn && (effCfg.torMode === "inline" || effCfg.torMode === "both")) &&
        !mixOnlyEffective &&
        slug === orderedLangs[0];
      if (shouldInjectInlineTor) {
        let torImdb = /^tt\d+$/i.test(cleanId) ? cleanId : "";
        let torTitle = "";
        let torYear = "";
        const info = await getTmdbInfo(cleanId, stType === "series" ? "tv" : "movie").catch(() => null);
        if (!torImdb && info && info.imdbId) torImdb = info.imdbId;
        if (info && info.title) torTitle = info.title;
        if (info && info.releaseDate) torYear = String(info.releaseDate).slice(0, 4);
        if (torImdb) {
          const inlineTorRemMs = Math.max(800, (hubBudgets.workDeadlineAt - 400) - Date.now());
          const torList = await raceWithTimeout(
            torrentMgr.getTorrentStreams({
              imdbId: torImdb,
              mediaType: stType,
              season: se,
              episode: ep,
              titleQuery: torTitle,
              year: torYear,
              cfg: effCfg,
              target: "nuvio",
              includeMeta: true,
            }).catch(() => []),
            inlineTorRemMs,
            []
          );
          picked = mergeAndCapInlineTorrents(picked, torList, effCfg, slug === "mix" ? "" : slug, inlineExpDurSec, stType === "series");
        }
      }
      let planId = null;
      const hasDirectPlayables = picked.some(x => x && !x._isMergedMux && !x._isTorrent);
      if (effCfg.failover && hasDirectPlayables) {
        planId = "p_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 6);
        const allVer = allVerPool.filter(x => x && !x._isMergedMux && !x._isTorrent);
        const toCand = (x) => ({ url: x.url, headers: x.behaviorHints?.proxyHeaders?.request || {}, isHls: !!x._needsProxy || isLikelyHlsUrl(x.url), provider: providerIdentity(x), res: x._realRes || detectResolution(x.name) || "720p" });
        const slots = picked.map(prim => {
          if (prim._isMergedMux || prim._isTorrent) return [];
          const pRes = prim._realRes || detectResolution(prim.name) || "720p";
          const pRank = RES_RANK[pRes] ?? 3;
          const rest = allVer.filter(x => x.url !== prim.url).slice().sort((a, b) => {
            const ra = RES_RANK[a._realRes || detectResolution(a.name) || "720p"] ?? 3;
            const rb = RES_RANK[b._realRes || detectResolution(b.name) || "720p"] ?? 3;
            return Math.abs(ra - pRank) - Math.abs(rb - pRank);
          }).slice(0, 12);
          return [toCand(prim), ...rest.map(toCand)];
        });
        const cacheType = stType === "series" ? "tv" : "movie";
        const tc = titleCache.get(cacheType + ":" + tmdbId) || titleCache.get(cacheType + ":" + sid);
        const tName = typeof tc === "string" ? tc : (tc?.title || tc?.name || sid);
        const mediaLabel = tName + (stType === "series" ? (" S" + se + "E" + ep) : "");
        playPlans.set(planId, { t: Date.now(), mediaKey, mediaLabel, lang: slug, fbto: getEffectiveFailoverSec(effCfg), slots });
        capMap(playPlans, IS_LOW_MEM ? 40 : 200);
      }
      const out = picked.map((s, idx) => {
          const disp = buildVerifiedStreamDisplay(s, slug === "mix" ? "Mix Hub" : (slug.toUpperCase() + " Hub"));
          if (s._isTorrent && s._torStream) {
            return Object.assign({}, s._torStream, {
              name: zwSortPrefix(idx) + disp.name,
              title: disp.title,
              quality: disp.quality,
            });
          }
          if (s._isMergedMux) {
            return {
              name: zwSortPrefix(idx) + disp.name,
              title: disp.title,
              quality: disp.quality,
              url: origin + "/mux/" + s._muxId + "/master.m3u8",
              headers: {},
            };
          }
          const reqHdrs = s.behaviorHints?.proxyHeaders?.request || {};
          const isHlsPlay = !!s._needsProxy || isLikelyHlsUrl(s.url);
          const finalUrl = planId ? (origin + "/play/" + planId + "/" + idx + (isHlsPlay ? "/s.m3u8" : "/s.mp4")) : (s._needsProxy ? proxyUrl(origin, s.url, reqHdrs, "s.m3u8", slug) : s.url);
          return {
            name: zwSortPrefix(idx) + disp.name,
            title: disp.title,
            quality: disp.quality,
            url: finalUrl,
            headers: (planId || s._needsProxy) ? {} : reqHdrs,
          };
        });
      const hubWorkMs = Date.now() - hubStartMs;
      const seqWaitActualMs = await sendOrdered(out);
      const recordTelemetry = shouldRecordHubTelemetry({ aborted: hubScrapeAborted && out.length === 0 });
      if (recordTelemetry) {
        telemetry.recordHubRequest({ slug, ms: hubWorkMs, streamCount: out.length, ok: true, mediaType: stType });
        if (slug === 'torrent') telemetry.recordFeatureRequest('torrent');
        for (let i = 0; i < Math.min(out.length, 12); i++) {
          const src = picked[i];
          const names = src?._isMergedMux
            ? String(src._mergedTitle || '').split(' + ')
            : [src?._isTorrent ? String(out[i]?.name || '').split(/[\n·|]/)[0] : providerIdentity(src)];
          for (const n of names) if (n.trim()) telemetry.recordStreamProvider(n.trim(), 1);
        }
        if (hubWorkMs >= 8000 || out.length === 0) {
          telemetry.recordDiagEvent({ kind: out.length === 0 ? 'hub_empty' : 'hub_slow', slug, media: mediaKey, ms: hubWorkMs, msg: 'streams=' + out.length });
        }
      }
      console.log("[HUB] " + slug + " " + mediaKey + " streams=" + out.length + " ms=" + hubWorkMs + (seqWaitActualMs > 0 ? (" wait=" + seqWaitActualMs + "ms") : "") + " fb=" + (effCfg.failover ? ("1(" + effCfg.failoverSec + "s)") : "0"));
    } catch (e) {
      if (seqGate) markHubDone(seqGate, slug);
      const hubDurMs = Date.now() - hubStartMs;
      telemetry.recordHubRequest({ slug, ms: hubDurMs, streamCount: 0, ok: false, mediaType: stType });
      telemetry.recordProviderError('hub_error');
      telemetry.recordDiagEvent({ kind: 'hub_err', slug, media: mediaKey, ms: hubDurMs, msg: e?.message || 'hub error' });
      console.error("Nuvio repo hub error:", e.message);
      json(res, 200, []);
    }
    return;
  }

  const catCustM = routeUrl.match(/^\/catalog\/movie\/lanettirr_custom(?:\/([^/]+))?\.json$/i);
  if (catCustM) {
    try {
      const extra = {};
      if (catCustM[1]) {
        for (const seg of decodeURIComponent(catCustM[1]).split("&")) {
          const eq = seg.indexOf("=");
          if (eq > 0) extra[seg.slice(0, eq)] = seg.slice(eq + 1);
        }
      }
      extra.langs = orderHubLangs(cfg);
      json(res, 200, await getCustomCatalogMetas(extra));
    } catch { json(res, 200, { metas: [] }); }
    return;
  }

  const trCatM = routeUrl.match(/^\/catalog\/(movie|series)\/([^/]+?)(?:\/([^/]+))?\.json$/i);
  if (trCatM) {
    try {
      const tp = trCatM[1].toLowerCase();
      const catId = decodeURIComponent(trCatM[2]);
      const extra = {};
      if (trCatM[3]) {
        for (const seg of decodeURIComponent(trCatM[3]).split("&")) {
          const eq = seg.indexOf("=");
          if (eq > 0) extra[seg.slice(0, eq)] = seg.slice(eq + 1);
        }
      }
      extra.langs = resolveTrCatalogOpts(cfg, orderHubLangs(cfg)).langs;
      if (cfg.rpdb) extra.rpdbKey = cfg.rpdb;
      telemetry.recordFeatureRequest('catalog');
      if (String(catId).startsWith("lanettirr_mdblist_")) {
        json(res, 200, await fetchMdbListCatalogMetas(catId, extra.type || tp, extra));
      } else {
        json(res, 200, await trCatalog.getCatalogMetas(catId, extra.type || tp, extra));
      }
    } catch { json(res, 200, { metas: [] }); }
    return;
  }

  const catM = routeUrl.match(/^\/catalog\/(?:tv|channel)\/([^/]+?)(?:\/([^/]+))?\.json$/i);
  if (catM) {
    try {
      const catId = decodeURIComponent(catM[1]);
      const extra = {};
      if (catM[2]) {
        for (const seg of decodeURIComponent(catM[2]).split("&")) {
          const eq = seg.indexOf("=");
          if (eq > 0) extra[seg.slice(0, eq)] = seg.slice(eq + 1);
        }
      }
      extra.offLtv = cfg.offLtv;
      extra.ltvCats = cfg.ltvCats;
      extra.ktPlats = cfg.ktPlats;
      extra.origin = origin;
      telemetry.recordFeatureRequest(String(catId).includes('_kt_') ? 'kickTwitch' : 'liveTv');
      json(res, 200, await liveTv.getCatalogMetas(catId, extra));
    } catch { json(res, 200, { metas: [] }); }
    return;
  }

  const metaLtvM = routeUrl.match(/^\/meta\/(?:tv|channel|movie)\/(ltv(?::|%3a)[^/]+)\.json$/i);
  if (metaLtvM) {
    try { json(res, 200, await liveTv.getChannelMeta(decodeURIComponent(metaLtvM[1]))); }
    catch { json(res, 200, { meta: null }); }
    return;
  }

  const streamLtvM = routeUrl.match(/^\/stream\/(?:tv|channel|movie)\/(ltv(?::|%3a)[^/]+)\.json$/i);
  if (streamLtvM) {
    try {
      telemetry.recordClientRequest("stremio", "tv");
      telemetry.recordFeatureRequest(String(streamLtvM[1] || '').includes('kt') ? 'kickTwitch' : 'liveTv');
      json(res, 200, proxyLiveTvStreams(await liveTv.getChannelStreams(decodeURIComponent(streamLtvM[1]), {
        quals: cfg.quals,
        qlimMode: cfg.qlimMode,
        qlimAll: cfg.qlimAll,
        qlimMap: cfg.qlimMap,
        hubLim: cfg.hubLim,
        sortRules: cfg.sortRules,
      }), origin));
    } catch { json(res, 200, { streams: [] }); }
    return;
  }

  const metaCustM = routeUrl.match(/^\/meta\/(?:movie|series|other)\/(cscat(?::|%3a)[^/]+)\.json$/i);
  if (metaCustM) {
    try { json(res, 200, await getCustomCatalogMeta(decodeURIComponent(metaCustM[1]))); }
    catch { json(res, 200, { meta: null }); }
    return;
  }

  const streamCustM = routeUrl.match(/^\/stream\/(?:movie|series|other)\/(cscat(?::|%3a)[^/]+)\.json$/i);
  if (streamCustM) {
    try { json(res, 200, await getCustomCatalogStreams(decodeURIComponent(streamCustM[1]), origin)); }
    catch { json(res, 200, { streams: [] }); }
    return;
  }

  const metaVodM = routeUrl.match(/^\/meta\/(movie|series)\/([^/]+)\.json$/i);
  if (metaVodM) {
    try {
      const mType = metaVodM[1].toLowerCase();
      const mId = decodeURIComponent(metaVodM[2]);
      const effMetaCfg = routePrefix ? cfg : parseConfig(loadSavedConfigStr());
      json(res, 200, await trCatalog.getTitleMeta(mType, mId, orderHubLangs(effMetaCfg), { rpdbKey: effMetaCfg.rpdb }));
    } catch {
      json(res, 200, { meta: null });
    }
    return;
  }

  const m = routeUrl.match(/^\/stream\/(movie|series)\/(.+)\.json$/);
  if (m) {
      if (catalogOnly) { json(res, 200, { streams: [] }); return; }
      const stremioStartMs = Date.now();
      telemetry.recordClientRequest('stremio', m[1]);
      const sid = decodeURIComponent(m[2]);
      const sidParts = sid.split(':');
      const baseTmdbOrImdb = sidParts[0] === 'tmdb' ? sidParts[1] : sidParts[0];
      const sNum = sidParts[0] === 'tmdb' ? sidParts[2] : sidParts[1];
      const eNum = sidParts[0] === 'tmdb' ? sidParts[3] : sidParts[2];
      const unrel = await isTmdbUnreleased(baseTmdbOrImdb, m[1], sNum, eNum).catch(() => ({ unreleased: false, date: null }));
      if (unrel && unrel.unreleased) {
        console.log(`[UNRELEASED] stremio ${m[1]}|${sid} release=${unrel.date} -> 0 streams`);
        json(res, 200, { streams: [] });
        return;
      }
      recordWatchHistoryFromId(m[1], baseTmdbOrImdb);
      await ensureProviders({ needEn: langsNeedEnRepos(cfg.langs || ["en", "tr"]) });
    if (!providers?.length) { json(res, 200, { streams:[] }); return; }
    try {
      const stremioScrapeSec = Math.max(10, Math.min(cfg.timeoutSec || DEFAULT_TIMEOUT_SEC, NUVIO_MAX_SCRAPE_SEC));
      let torStremioDurSec = null;
      const torPromise = cfg.torOn ? (async () => {
        let imdbId = /^tt\d+$/i.test(baseTmdbOrImdb) ? baseTmdbOrImdb : "";
        let titleQuery = "";
        let torYear = "";
        const seNum = parseInt(sNum || "1", 10) || 1;
        const epNum = parseInt(eNum || "1", 10) || 1;
        const [info, epDur] = await Promise.all([
          getTmdbInfo(baseTmdbOrImdb, m[1] === "series" ? "tv" : "movie").catch(() => null),
          getTmdbExpectedDurationSec(baseTmdbOrImdb, m[1], seNum, epNum).catch(() => null),
        ]);
        if (Number.isFinite(epDur) && epDur >= 120) torStremioDurSec = epDur;
        else if (info && Number(info.runtimeMin) >= 2) torStremioDurSec = Number(info.runtimeMin) * 60;
        if (!imdbId && info && info.imdbId) imdbId = info.imdbId;
        if (info && info.title) titleQuery = info.title;
        if (info && info.releaseDate) torYear = String(info.releaseDate).slice(0, 4);
        if (!imdbId) return [];
        return await torrentMgr.getTorrentStreams({
          imdbId,
          mediaType: m[1],
          season: seNum,
          episode: epNum,
          titleQuery,
          year: torYear,
          cfg,
          target: "stremio",
          includeMeta: true,
        });
      })().catch(() => []) : Promise.resolve([]);
      const list = await getStreamsCached(m[1], sid, cfg.langs, stremioScrapeSec, cfg.disabledRepos, cfg.disabledProvs, { includeCustomStremio: true, stopRule: cfg.mode !== "mega" ? cfg.stopRule : null });
      if (cfg.mode !== "mega") {
        const mediaKey = m[1] + "|" + sid;
        const orderedLangs = orderHubLangs(cfg);
        const enriched = await enrichAndApplyStreamControls(list, cfg, m[1] === "series", { slug: orderedLangs.length === 1 ? orderedLangs[0] : "", mediaKey, deadlineAt: stremioStartMs + NUVIO_HARD_CEILING_MS - 1500 });
        let picked = filterLiveStreams(enriched);
        sortStreamsForCfg(picked, cfg);
        const liveVerified = filterLiveStreams(enriched._allVerified || enriched);
        const torStreamsRaw = await torPromise;
        if (cfg.torOn && (cfg.torMode === "inline" || cfg.torMode === "both") && Array.isArray(torStreamsRaw) && torStreamsRaw.length) {
          picked = mergeAndCapInlineTorrents(picked, torStreamsRaw, cfg, orderedLangs.length === 1 ? orderedLangs[0] : "", torStremioDurSec, m[1] === "series");
        }
        let planId = null;
        const hasDirectStremio = picked.some(x => x && !x._isTorrent);
        if (cfg.failover && hasDirectStremio) {
          planId = "p_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 6);
          const allVer = liveVerified.filter(x => x && !x._isTorrent);
          const toCand = (x) => ({ url: x.url, headers: x.behaviorHints?.proxyHeaders?.request || {}, isHls: !!x._needsProxy || isLikelyHlsUrl(x.url), provider: providerIdentity(x), res: x._realRes || detectResolution(x.name) || "720p" });
          const slots = picked.map(prim => {
            if (prim._isTorrent) return [];
            const pRes = prim._realRes || detectResolution(prim.name) || "720p";
            const pRank = RES_RANK[pRes] ?? 3;
            const rest = allVer.filter(x => x.url !== prim.url).slice().sort((a, b) => {
              const ra = RES_RANK[a._realRes || detectResolution(a.name) || "720p"] ?? 3;
              const rb = RES_RANK[b._realRes || detectResolution(b.name) || "720p"] ?? 3;
              return Math.abs(ra - pRank) - Math.abs(rb - pRank);
            }).slice(0, 12);
            return [toCand(prim), ...rest.map(toCand)];
          });
          playPlans.set(planId, { t: Date.now(), mediaKey, mediaLabel: sid, lang: orderedLangs[0] || "", fbto: getEffectiveFailoverSec(cfg), slots });
          capMap(playPlans, IS_LOW_MEM ? 40 : 200);
        }
        const outStreams = picked.map((s, idx) => {
          const disp = buildVerifiedStreamDisplay(s, "Lanettirr");
          if (s._isTorrent && s._torStream) {
            return Object.assign({}, s._torStream, {
              name: [disp.res, disp.name].filter(Boolean).join(" · "),
              title: disp.title,
            });
          }
          const reqHdrs = s.behaviorHints?.proxyHeaders?.request || {};
          const isHlsPlay = !!s._needsProxy || isLikelyHlsUrl(s.url);
          const finalUrl = planId ? (origin + "/play/" + planId + "/" + idx + (isHlsPlay ? "/s.m3u8" : "/s.mp4")) : (s._needsProxy ? proxyUrl(origin, s.url, reqHdrs, "s.m3u8", s._hubLang || orderedLangs[0] || "") : s.url);
          const bh = (planId || s._needsProxy || !Object.keys(reqHdrs).length) ? undefined : { notWebReady: true, proxyHeaders: { request: reqHdrs } };
          return {
            name: [disp.res, disp.name].filter(Boolean).join(" · "),
            title: disp.title,
            url: finalUrl,
            ...(bh ? { behaviorHints: bh } : {}),
          };
        });
        const extraTor = (cfg.torOn && (cfg.torMode === "hub" || cfg.torMode === "both") && Array.isArray(torStreamsRaw) && torStreamsRaw.length)
          ? sortAndCapTorrentHubStreams(torStreamsRaw, cfg, orderedLangs, torStremioDurSec, m[1] === "series").map(cand => {
              const disp = buildVerifiedStreamDisplay(cand, "Torrent Hub");
              return Object.assign({}, cand._torStream, {
                name: [disp.res, disp.name].filter(Boolean).join(" · "),
                title: disp.title,
              });
            })
          : [];
        json(res, 200, { streams: outStreams.concat(extraTor) });
        return;
      }
      const probed = await probeAll(m[1], sid, cfg.langs, cfg.timeoutSec, cfg.disabledRepos, cfg.disabledProvs);
      const byRes = new Map();
      const multiLang = cfg.langs.length > 1;
      for (const p of probed) {
        const real = p.res[0];
        if (!ALLOWED_MEGA_RES.has(real) || !isQualAllowed(real, cfg)) continue;
        const linfo = streamLangInfo(p);
        const bucketKey = multiLang ? (linfo.code + "|" + real) : real;
        const prev = byRes.get(bucketKey);
        if (!prev || betterStream(p, prev) < 0) byRes.set(bucketKey, p);
      }
      const picks = sortAndLimitMegaPicks([...byRes.values()], cfg);
      const megaCards = [];
      const prefix = routePrefix;
      for (const primary of picks) {
        const real = primary.res[0];
        const linfo = streamLangInfo(primary);
        const resName = resDisplay(real);
        const mbps = kbpsLabel(primary.kbps);
        const msText = (Number.isFinite(primary.latencyMs) && primary.latencyMs > 0) ? (primary.latencyMs + " ms") : "";
        const met = [mbps, msText].filter(Boolean).join(" \u00b7 ");
        const quality = [resName, met].filter(Boolean).join(" \u00b7 ");
        const cleanAudio = cleanAudioLabels(primary.audio, primary.s.name);
        const provider = cleanNonMixedDisplayText(String(primary.s.name || "").split("\u00b7").pop().trim());
        const cardTitle = multiLang ? ("Mega \u00b7 " + linfo.label + " \u00b7 " + quality) : ("Mega - " + quality);
        const mSuffix = multiLang ? ("~" + linfo.code + "~" + real) : ("~" + real);
        const description = cleanNonMixedDisplayText("Ses: " + cleanAudio.join(" / ") + "\nKalite: " + resName + (mbps ? "\nBitrate: " + mbps : "") + (msText ? "\nH\u0131z: " + msText : "") + "\nKaynak: " + provider);
        const filename = cleanNonMixedDisplayText(["Mega", quality, ...megaTags([primary.s]), ...cleanAudio, provider].join(" \u00b7 "));
        megaCards.push({
          name: cleanNonMixedDisplayText(cardTitle),
          title: cleanNonMixedDisplayText(cardTitle),
          description,
          url: origin + prefix + "/m/" + m[1] + "/" + encodeURIComponent(sid) + mSuffix + ".m3u8",
          behaviorHints: { filename },
        });
      }
      json(res, 200, { streams: megaCards });
    } catch (e) {
      console.error("Stream error:", e.message);
      json(res, 200, { streams:[] });
    }
    return;
  }

  const pm = routeUrl.match(/^\/p\/([^/]+)\//);
  if (pm) { await handleProxy(req, res, pm[1]); return; }

  const ytm = routeUrl.match(/^\/yt\/([A-Za-z0-9_-]+)\/(.+)$/);
  if (ytm) { await handleYtLiveProxy(req, res, ytm[1], ytm[2]); return; }

  const mm = routeUrl.match(/^\/m\/(movie|series)\/(.+?)(?:~([a-z_]+))?(?:~(\d+p))?\.m3u8$/);
  if (mm) {
    await ensureProviders({ needEn: langsNeedEnRepos(cfg.langs || ["tr", "en"]) });
    try {
      const pl = await buildMaster(mm[1], decodeURIComponent(mm[2]), origin, mm[4] || "", cfg.langs, mm[3] || "", cfg.timeoutSec, cfg.disabledRepos, cfg.disabledProvs);
      if (!pl) { json(res, 404, { error: "no hls" }); return; }
      sendBuf(req, res, Buffer.from(pl, "utf8"), "application/vnd.apple.mpegurl");
    } catch (e) { json(res, 500, { error: e.message }); }
    return;
  }

  json(res, 404, { error:'Not found' });
 } catch (e) {
   console.error('Unhandled HTTP error:', e && e.stack ? e.stack : e);
   if (!res.headersSent) {
     json(res, 500, { error: 'Internal server error' });
   } else {
     try { res.end(); } catch {}
   }
 }
}

let activeServer = null;
let rebindLock = Promise.resolve();
function createBoundServer(bindHost) {
  return new Promise((resolve, reject) => {
    const srv = http.createServer(handleHttpRequest);
    srv.keepAliveTimeout = 65000;
    srv.headersTimeout = 66000;
    const onErr = (e) => { srv.off('listening', onOk); reject(e); };
    const onOk = () => {
      srv.off('error', onErr);
      srv.on('error', (e) => { console.error('Server runtime error:', e && e.message ? e.message : e); });
      resolve(srv);
    };
    srv.once('error', onErr);
    srv.once('listening', onOk);
    srv.listen(PORT, bindHost);
  });
}
function rebindServerHost(nextHost) {
  const task = rebindLock.then(async () => {
    if (currentBindHost === nextHost && activeServer && activeServer.listening) return;
    const prevHost = currentBindHost;
    const oldSrv = activeServer;
    if (oldSrv) {
      try { if (typeof oldSrv.closeIdleConnections === 'function') oldSrv.closeIdleConnections(); } catch {}
      await new Promise((resolve) => {
        let done = false;
        const fin = () => { if (!done) { done = true; resolve(); } };
        const t = setTimeout(fin, 400);
        try { oldSrv.close(() => { clearTimeout(t); fin(); }); } catch { clearTimeout(t); fin(); }
      });
    }
    let lastErr = null;
    for (let attempt = 0; attempt < 6; attempt++) {
      try {
        const nextSrv = await createBoundServer(nextHost);
        activeServer = nextSrv;
        currentBindHost = nextHost;
        console.log(`[NET] Rebound server to ${nextHost}:${PORT}`);
        return;
      } catch (e) {
        lastErr = e;
        if (e && e.code === 'EADDRINUSE' && attempt < 5) {
          await new Promise(r => setTimeout(r, 80));
          continue;
        }
        break;
      }
    }
    try {
      activeServer = await createBoundServer(prevHost);
      currentBindHost = prevHost;
    } catch (rbErr) {
      console.error('[NET] Rollback bind failed:', rbErr && rbErr.message ? rbErr.message : rbErr);
    }
    throw lastErr || new Error('Failed to rebind server');
  });
  rebindLock = task.catch(() => {});
  return task;
}

const onListen = async () => {
  const dispHost = (currentBindHost === '0.0.0.0' || currentBindHost === '::') ? '127.0.0.1' : (currentBindHost || '127.0.0.1');
  const netState = getNetworkUiState();
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('  🎬  Lanettirr — Direct Stream Hub');
  console.log(`  📡  http://${dispHost}:${PORT} (bind=${currentBindHost}, HUB_URL=${HUB_URL})`);
  if (netState.enabled && netState.primaryIp) {
    console.log(`  📺  LAN / TV Box : http://${netState.primaryIp}:${PORT}/saved/nuvio-repo/manifest.json`);
  }
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  const initCfg = parseConfig(loadSavedConfigStr());
  await ensureProviders({ needEn: langsNeedEnRepos(initCfg.langs || ["en", "tr"]) });
  if (process.env.LANETTIRR_NO_AUTOSTART !== '1' && process.env.NODE_ENV !== 'test') {
    getNuvioHostMod()
      .then((m) => m.warmWorkerPool?.((IS_LOW_MEM && IS_32BIT_ARCH) ? 2 : IS_LOW_MEM ? 2 : 3))
      .catch(() => {});
  }
  syncDynamicCs3(initCfg.langs, initCfg.disabledRepos, { async: true }).catch(() => {});
  syncDohModeToPinnedNet().catch(() => {});
  startAutoUpdateLoop();
  telemetry.startScheduler();
  if (process.env.LANETTIRR_NO_AUTOSTART !== '1' && process.env.NODE_ENV !== 'test' && !isAndroidApkEnv()) {
    reconcileAutoStart().catch((err) => {
      console.warn('[AUTOSTART] Reconcile failed:', err && err.message ? err.message : err);
    });
  }
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log(`  ✅  Configure UI : http://${dispHost}:${PORT}/configure`);
  console.log(`  ✅  Nuvio Repo   : http://${dispHost}:${PORT}/saved/nuvio-repo/manifest.json`);
  console.log(`  ✅  Badges JSON  : http://${dispHost}:${PORT}/badges.json`);
  console.log(`  ✅  Collections  : http://${dispHost}:${PORT}/saved/collections.json`);
  console.log(`  ✅  Stremio      : http://${dispHost}:${PORT}/saved/manifest.json`);
  console.log(`  ✅  CloudStream  : http://${dispHost}:${PORT}/saved/cs3/repo.json`);
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');
};
if (require.main === module && process.env.LANETTIRR_NO_AUTOSTART !== '1') {
  if (process.env.NODE_ENV !== 'test') {
    let shuttingDown = false;
    const handleShutdownSignal = () => {
      if (shuttingDown) return;
      shuttingDown = true;
      try { MUXER.killAllMuxProcesses?.(); } catch {}
      Promise.resolve()
        .then(() => telemetry?.flushPersistedState?.())
        .catch(() => {})
        .finally(() => { process.exit(0); });
      setTimeout(() => process.exit(0), 2000).unref();
    };
    process.once('SIGTERM', handleShutdownSignal);
    process.once('SIGINT', handleShutdownSignal);
  }
  createBoundServer(currentBindHost).then((srv) => {
    activeServer = srv;
    onListen();
  }).catch((e) => {
    if (e && e.code === 'EADDRINUSE') console.error(`❌  Port ${PORT} in use`);
    else console.error('Server error:', e);
    process.exit(1);
  });
}

module.exports = {
  handleHttpRequest,
  handleRequest: handleHttpRequest,
  createBoundServer,
  get server() { return activeServer; },
  validateCustomRepoUrl,
  parseGitHubRepoUrl,
  buildCustomRepoCandidates,
  validateCustomRepoPayload,
  resolveAndVerifyCustomRepo,
  classifyCs3PluginForHost,
  checkCustomRepoHealth,
  encodeCustomCatId,
  decodeCustomCatId,
  isQualAllowed,
  qualBucket,
  safeOrigin,
  isPrivateOrLoopbackIpv6,
  isPrivateOrLoopbackIp,
  isAllowedAdminHost,
  isDirectLoopback,
  isAdminAuthenticated,
  isAdminRemoteAllowed,
  signTvSessionCookie,
  verifyTvSessionCookie,
  redactSensitiveUrlForLog,
  isSameOriginAdminRequest,
  getCsHostPort,
  getCsHostBaseUrl,
  fetchCsHostProviders,
  getCsHostDynProviders,
  syncDynamicCs3,
  csHostCallJson,
  withFfprobeSlot,
  probeHlsPlayableForMix,
  setCustomRepoHealthCache,
  customRepoHealthCache,
  fetchProviderScriptWithCache,
  getLocalSelfOrigin,
  combineAbortSignals,
  parseId,
  setHlsAttr,
  readJsonBody,
  getLocalVersion,
  loadProvider,
  proxyUrl,
  verifyProxyToken,
  rewritePlaylist,
  parseSelfProxyUrl,
  hasHubLangDub,
  extractHtmlRedirectMediaUrl,
  providerPriorityScore,
  recordProviderPerf,
  collectAudioLangCodes,
  buildMergedStreamEntry,
  parseConfig,
  resolveTrCatalogOpts,
  computeAutoFailoverSec,
  getEffectiveFailoverSec,
  recordWatchHistory,
  getWatchHistory,
  compareVideoForMix,
  videoCodecEfficiency,
  effectiveBitrateKbps,
  sortStreamsForCfg,
  sortAndCapTorrentHubStreams,
  betterStream,
  sortAndLimitMegaPicks,
  buildNuvioScraperJs,
  buildNuvioRepoManifest,
  applyNuvioHubQueryOverrides,
  extractEpisodeTags,
  hasWrongEpisodeTag,
  sumHlsExtinfDuration,
  isPlaceholderErrorHls,
  durationsCompatible,
  computeProviderMedianDuration,
  evaluateDurationAnomaly,
  annotateDurationMismatches,
  filterLiveStreams,
  cs3PickResult,
  hasConflictingRawTitle,
  getTmdbExpectedDurationSec,
  pickAudioDonorsForLang,
  resolveHubMixOtherLangs,
  resolveMixQuals,
  buildMixVideoCfg,
  buildMixScrapeCfg,
  shouldUseMixTorrents,
  computeHubRequestBudgets,
  shouldRecordHubTelemetry,
  enrichAndApplyStreamControls,
  fetchProxyUpstream,
  isTransientProxySocketError,
  probeOneStreamMetric,
  verifyStreamReady,
  manifestForConfig,
  sizeFromHeaders,
  isColdTier04kEn,
  extractStremioManifestInfo,
  customStremioProviderId,
  buildCustomStremioStreamUrl,
  getStreams,
  getStreamsCached,
  parseConfig,
  isForeignWebsiteOrigin,
  parseStopRule,
  matchesStopRule,
  joinSourceTarget,
  has4kRelease,
  judge4kOffers,
  getProvidersForLangs,
  langProviderCache,
  REPOS,
  parseCustomStremioStreams,
  buildCustomStremioProvider,
  classifyProviderHealth,
  buildProviderHealthSnapshot,
  normalizeDohModeLocal,
  loadDohModePref,
  saveDohModePref,
  extractStreamSizeBytes,
  isStreamCompatAllowed,
  parseMdbListUrl,
  normalizeMdbListPayload,
  getMdbListCatalogDefs,
  fetchMdbListCatalogMetas,
  testDebridAccount,
  runLiveDiagnosticsProbe,
  getRuntimeTuning: () => ({
    DEFAULT_PROV_CONC,
    MAX_PROV_CONC,
    MAX_FFPROBE_CONCURRENCY,
    EMPTY_PROV_CAP_MS,
    COLD_PROV_CAP_MS,
    TIER1_COLD_CAP_MS,
    IS_LOW_MEM,
    IS_32BIT_ARCH,
  }),
  CRYPTOJS_SHIM,
};
