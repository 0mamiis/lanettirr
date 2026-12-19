import * as TL from './tl.mjs';
import crypto from 'node:crypto';
import dns from 'node:dns';
import net from 'node:net';
import { isPrivateOrLoopbackIp } from '../kraptor-bridge/safe-curl.mjs';
import { pinnedFetch, toPinnedFfmpegUrl } from '../unified/pinned-net.mjs';

const ALLOWED_LOCAL_PORTS = new Set([String(process.env.BRIDGE_PORT || 7000), String(process.env.EGRESS_PORT || 7301), String(process.env.MEGA_PORT || 17410)]);
const ALLOWED_LOCAL_PATH_RE = /^\/(?:[0-9a-f]{16,}\/)?(?:px(?:\/|$)|tx\/|p\/|tl\/|mx\/)/;

export function isPrivMxIp(ip) {
  return isPrivateOrLoopbackIp(ip);
}
function isAllowedLocalMxUrl(u) {
  const host = String(u.hostname || '').replace(/^\[|\]$/g, '').toLowerCase();
  const port = u.port || (u.protocol === 'https:' ? '443' : '80');
  return host === '127.0.0.1' && ALLOWED_LOCAL_PORTS.has(port) && ALLOWED_LOCAL_PATH_RE.test(String(u.pathname || ''));
}
function isSafeMxSource(raw) {
  let u; try { u = new URL(String(raw || '').trim()); } catch { return false; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
  const host = String(u.hostname || '').replace(/^\[|\]$/g, '').replace(/\.+$/, '').toLowerCase();
  if (!host) return false;
  if (isAllowedLocalMxUrl(u)) return true;
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal') || host === 'metadata.google.internal' || host === 'metadata') return false;
  if (net.isIP(host)) return !isPrivMxIp(host);
  return true;
}
export async function isSafeMxSourceAsync(raw) {
  if (!isSafeMxSource(raw)) return false;
  let u; try { u = new URL(String(raw || '').trim()); } catch { return false; }
  const host = String(u.hostname || '').replace(/^\[|\]$/g, '').toLowerCase();
  if (isAllowedLocalMxUrl(u)) return true;
  if (net.isIP(host)) return !isPrivMxIp(host);
  try {
    const addrs = await dns.promises.lookup(host, { all: true, verbatim: true });
    return Array.isArray(addrs) && addrs.length > 0 && addrs.every((a) => a && a.address && !isPrivMxIp(a.address));
  } catch {
    return false;
  }
}
async function resolveSafeMxSourceUrl(raw, maxRedirects = 5) {
  let cur = String(raw || '').trim();
  if (!(await isSafeMxSourceAsync(cur))) return null;
  let u;
  try { u = new URL(cur); } catch { return null; }
  if (isAllowedLocalMxUrl(u)) return { canonicalUrl: cur, pinnedUrl: cur };
  for (let hop = 0; hop < maxRedirects; hop++) {
    let r;
    try {
      r = await pinnedFetch(cur, { method: 'HEAD', redirect: 'manual', timeoutMs: 10000, isAllowedLocal: null });
      if (r.status === 405 || r.status === 501) {
        try { await r.cancel(); } catch {}
        r = await pinnedFetch(cur, { method: 'GET', headers: { range: 'bytes=0-0' }, redirect: 'manual', timeoutMs: 10000, isAllowedLocal: null });
      }
    } catch {
      return null;
    }
    try { await r.cancel(); } catch {}
    if (r.status >= 300 && r.status < 400) {
      const loc = r.headers.get('location');
      if (!loc) {
        const pinnedUrl = await toPinnedFfmpegUrl(cur, null);
        return pinnedUrl ? { canonicalUrl: cur, pinnedUrl } : null;
      }
      let next;
      try { next = new URL(loc, cur).href; } catch { return null; }
      let nextU;
      try { nextU = new URL(next); } catch { return null; }
      if (isAllowedLocalMxUrl(nextU)) return null;
      if (!(await isSafeMxSourceAsync(next))) return null;
      cur = next;
      continue;
    }
    const pinnedUrl = await toPinnedFfmpegUrl(cur, null);
    return pinnedUrl ? { canonicalUrl: cur, pinnedUrl } : null;
  }
  return null;
}
export function makeServeTl(getAgg, log) {
  return async function serveTl(req, res, st, m, url) {
    const [, hash, idxS, type, encId, name] = m;
    const fail = (code, msg) => {
      if (res.headersSent || res.writableEnded) { try { res.destroy(); } catch {} return; }
      res.writeHead(code, { 'content-type': 'text/plain', 'access-control-allow-origin': '*' });
      res.end(String(msg));
    };
    try {
      let id;
      try { id = decodeURIComponent(encId); } catch { return fail(400, 'invalid id encoding'); }
      if (!/^(?:tt\d+)(?::\d+:\d+)?$/.test(id)) return fail(400, 'invalid id');
      const idx = idxS === 'a' ? null : Number(idxS);
      const extra = (url.searchParams.get('tr') || '')
        .split(',')
        .map((x) => x.trim())
        .filter((x) => x.length > 0 && x.length <= 512 && /^(?:udp|https?|wss?):\/\//i.test(x))
        .slice(0, 16);
      const dubsProvider = async () => {
        const a = await getAgg();
        const d = await a.dubsFor(type, id).catch(() => []);
        const rank = { dub: 0, dual: 1, sub: 2, unknown: 3 };
        const sorted = [...d].sort((x, y) => (rank[x.lang] ?? 9) - (rank[y.lang] ?? 9));
        const per = new Map();   // ayni saglayicidan en fazla 2 ses
        return sorted.filter((x) => { const p = String(x.title).split(' · ')[0]; const c = per.get(p) || 0; per.set(p, c + 1); return c < 2; });
      };
      let s;
      if (hash.startsWith('mx')) {
        if (String(req.headers['sec-fetch-site'] || '').toLowerCase() === 'cross-site') return fail(403, 'forbidden cross-site request');
        const src = Buffer.from(hash.slice(2), 'base64url').toString();
        const safeSrc = await resolveSafeMxSourceUrl(src);
        if (!safeSrc) return fail(403, 'forbidden source');
        const prov = url.searchParams.get('p') || '';
        const own = async () => (await dubsProvider()).filter((d) => String(d.title).split(' · ')[0] !== prov);
        s = await TL.sessionUrl({ key: 'mx-' + crypto.createHash('sha1').update(safeSrc.canonicalUrl).digest('hex'), url: safeSrc.pinnedUrl, maxDubs: st.torrentlio.maxDubs ?? 8, dubsProvider: own });
      } else s = await TL.session({ hash, idx, extraTrackers: extra, maxDubs: st.torrentlio.maxDubs ?? 8, dubsProvider });
      const sendR = (buf, ct, extra = {}) => {
        if (res.headersSent || res.writableEnded) return;
        const cacheControl = buf?.noStore
          ? 'no-store'
          : (typeof buf?.cacheControl === 'string' && buf.cacheControl ? buf.cacheControl : null);
        const h = {
          'content-type': ct,
          'access-control-allow-origin': '*',
          'accept-ranges': 'bytes',
          ...(cacheControl ? { 'cache-control': cacheControl } : {}),
          ...extra,
        };
        const rm = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
        const total = buf.length;
        if (rm && total) {
          let stPos = rm[1] === '' ? Math.max(0, total - Number(rm[2] || 0)) : Number(rm[1]);
          let enPos = rm[1] !== '' && rm[2] !== '' ? Math.min(Number(rm[2]), total - 1) : total - 1;
          if (!Number.isFinite(stPos) || !Number.isFinite(enPos) || stPos >= total || enPos < stPos) {
            res.writeHead(416, { ...h, 'content-range': 'bytes */' + total });
            return res.end();
          }
          const part = buf.subarray(stPos, enPos + 1);
          res.writeHead(206, { ...h, 'content-range': 'bytes ' + stPos + '-' + enPos + '/' + total, 'content-length': part.length });
          return res.end(part);
        }
        res.writeHead(200, { ...h, 'content-length': total });
        res.end(buf);
      };
      const pl = (body) => sendR(Buffer.from(body), 'application/vnd.apple.mpegurl', { 'cache-control': 'no-cache' });
      const ts = (buf) => sendR(buf, 'video/mp2t');
      let mm;
      if (name === 'master.m3u8') { const body = await TL.masterPl(s); if (!s._warm) { s._warm = true; TL.videoSegment(s, 0).catch(() => {}); TL.origAudioSegment(s, 0, 0).catch(() => {}); } return pl(body); }
      if (name === 'v.m3u8') return pl(TL.videoPl(s));
      const segCount = TL.count(s);
      const origCount = Array.isArray(s.info?.audios) ? s.info.audios.length : 0;
      const dubCount = Array.isArray(s.dubs) ? s.dubs.length : 0;
      if ((mm = name.match(/^([od])(\d+)\.m3u8$/))) { const kind = mm[1], k = Number(mm[2]); const maxK = kind === 'd' ? dubCount : origCount; if (!Number.isInteger(k) || k < 0 || k >= maxK) return fail(404, 'track not found'); return pl(TL.audioPl(s, kind, k)); }
      if ((mm = name.match(/^v(\d+)\.ts$/))) { const n = Number(mm[1]); if (!Number.isInteger(n) || n < 0 || n >= segCount) return fail(404, 'segment not found'); return ts(await TL.videoSegment(s, n)); }
      if ((mm = name.match(/^o(\d+)_(\d+)\.ts$/))) { const k = Number(mm[1]), n = Number(mm[2]); if (!Number.isInteger(k) || k < 0 || k >= origCount || !Number.isInteger(n) || n < 0 || n >= segCount) return fail(404, 'not found'); return ts(await TL.origAudioSegment(s, k, n)); }
      if ((mm = name.match(/^d(\d+)_(\d+)\.ts$/))) { const k = Number(mm[1]), n = Number(mm[2]); if (!Number.isInteger(k) || k < 0 || k >= dubCount || !Number.isInteger(n) || n < 0 || n >= segCount) return fail(404, 'not found'); return ts(await TL.dubSegment(s, k, n)); }
      return fail(404, 'not found');
    } catch (e) {
      const code = (e && Number.isInteger(e.status) && e.status >= 400 && e.status < 600) ? e.status : 502;
      log('tl', name, e?.message || String(e));
      return fail(code, e?.message || 'error');
    }
  };
}
