// TorrentLIO motoru: torrenti sunucuda acar, videoyu ve diger Turk kaynaklarin seslerini tek bir HLS akisinda birlestirir.
// Orijinal Nuvio'nun kendi ses menusu parcalari gosterir; gecikme duzeltmesi sunucuda yapilir.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ffmpegPath } from '../unified/audiosync.mjs';
import { pinnedFetch, toPinnedFfmpegUrl } from '../unified/pinned-net.mjs';
import { mSlot, measureDub } from './tl-measure.mjs';
import { makePieceStore } from './tl-store.mjs';

const TL_PORT = Number(process.env.TL_PORT || 18100);
const SEG = 6.4;   // 300 AAC cercevesi: ses parcalari birbirine tam oturur
const DIR = path.join(os.tmpdir(), 'trhub-tl');
let tlRuntimeReady = false;
function ensureTlRuntime() {
  if (!tlRuntimeReady) {
    tlRuntimeReady = true;
    try { fs.mkdirSync(DIR, { recursive: true }); } catch {}
    setInterval(housekeeping, 2 * 60 * 1000).unref();
  }
}
const TRACKERS = ['udp://tracker.opentrackr.org:1337/announce', 'udp://open.stealth.si:80/announce', 'udp://tracker.torrent.eu.org:451/announce', 'udp://exodus.desync.com:6969/announce', 'udp://open.demonii.com:1337/announce', 'udp://tracker.tiny-vps.com:6969/announce', 'udp://explodie.org:6969/announce', 'udp://tracker.moeking.me:6969/announce', 'udp://open.tracker.cl:1337/announce', 'wss://tracker.webtorrent.dev', 'wss://tracker.openwebtorrent.com'];
const FFMPEG = ffmpegPath();
const FFPROBE = FFMPEG.replace(/ffmpeg(\.exe)?$/i, 'ffprobe$1');
const TL_LOG_FILE = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1')), 'hub.log');
let tlLogWrites = 0;
const log = (...a) => {
  const line = new Date().toISOString() + ' tl ' + a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ').replace(/[\r\n]+/g, ' ') + '\n';
  fs.promises.appendFile(TL_LOG_FILE, line).then(() => {
    if (++tlLogWrites % 64 !== 0) return;
    return fs.promises.stat(TL_LOG_FILE).then((st) => {
      if (st.size > 2 * 1024 * 1024) return fs.promises.rename(TL_LOG_FILE, TL_LOG_FILE + '.old').catch(() => fs.promises.truncate(TL_LOG_FILE, 0).catch(() => {}));
    }).catch(() => {});
  }).catch(() => {});
};
const TL_ALLOWED_LOCAL_PORTS = new Set([String(process.env.BRIDGE_PORT || 7000), String(process.env.HUB_PORT || 7100), String(process.env.EGRESS_PORT || 7301), String(process.env.MEGA_PORT || 17410), String(TL_PORT)]);
function isAllowedLocalTlMedia(u) {
  const host = String(u.hostname || '').replace(/^\[|\]$/g, '').toLowerCase();
  const port = u.port || (u.protocol === 'https:' ? '443' : '80');
  if (host !== '127.0.0.1') return false;
  const p = String(u.pathname || '');
  if (port === String(TL_PORT) && /^\/webtorrent\//.test(p)) return true;
  return TL_ALLOWED_LOCAL_PORTS.has(port) && /^\/(?:[0-9a-f]{16,}\/)?(?:px(?:\/|$)|(?:tx|p|tl|mx)\/)/.test(p);
}


// ---------- Nuvio'nun torrent ayarlari (PC'de kurulu Nuvio'dan okunur) ----------
export function nuvioTorrentInfo() {
  const d = { upload: true, profile: 'BALANCED', cache: 'GB_2', source: 'varsayilan' };
  try {
    const f = path.join(process.env.APPDATA || '', 'Nuvio', 'torrent_settings.properties');
    const m = {};
    for (const l of fs.readFileSync(f, 'utf8').split(/\r?\n/)) { const i = l.indexOf('='); if (i > 0 && !l.startsWith('#')) m[l.slice(0, i).trim()] = l.slice(i + 1).trim(); }
    const g = (k) => m[k + '_1'] ?? m[k];
    if (g('enable_upload') !== undefined) d.upload = g('enable_upload') !== 'false';
    if (g('torrent_profile')) d.profile = g('torrent_profile').toUpperCase();
    if (g('cache_size')) d.cache = g('cache_size').toUpperCase();
    d.source = 'Nuvio';
  } catch {}
  d.maxConns = { SOFT: 30, BALANCED: 55, FAST: 100 }[d.profile] || 55;
  d.capBytes = { NONE: 0, GB_2: 2, GB_5: 5, GB_10: 10 }[d.cache] * 1024 ** 3;
  if (Number.isNaN(d.capBytes)) d.capBytes = 2 * 1024 ** 3;
  return d;
}
const lastUse = new Map();
const touch = (hash) => lastUse.set(hash.toLowerCase(), Date.now());
function dirSize(p) { let n = 0; try { const st = fs.statSync(p); if (st.isFile()) return st.size; for (const f of fs.readdirSync(p)) n += dirSize(path.join(p, f)); } catch {} return n; }
function writeFileAtomicSync(file, data) {
  const dir = path.dirname(file);
  const base = path.basename(file);
  const tmp = path.join(dir, '.' + base + '.' + process.pid + '.' + Math.random().toString(36).slice(2) + '.tmp');
  fs.writeFileSync(tmp, data);
  try {
    fs.renameSync(tmp, file);
  } catch (e) {
    if (e && (e.code === 'EPERM' || e.code === 'EBUSY' || e.code === 'EACCES')) {
      try {
        fs.copyFileSync(tmp, file);
        try { fs.unlinkSync(tmp); } catch {}
        return;
      } catch {}
    }
    try { fs.unlinkSync(tmp); } catch {}
    throw e;
  }
}
export async function housekeeping() {
  try {
    const cfg = nuvioTorrentInfo();
    const now = Date.now();
    const awaitBounded = (p, ms = 1500) => Promise.race([p.catch(() => null), new Promise((r) => setTimeout(() => r(null), ms))]);
    // acil durum: bos disk 8 GB altina inerse tum torrentleri kapat ve indirilenleri sil
    try {
      const sf = fs.statfsSync(DIR);
      if (sf.bavail * sf.bsize < Number(process.env.TL_MIN_FREE_GB || 8) * 1024 ** 3) {
        log('DISK AZ: tum torrentler kapatildi');
        for (const [h, p] of [...torrents]) { try { const t = await awaitBounded(p); if (t) t.destroy({ destroyStore: true }); } catch {} torrents.delete(h); }
        sessions.clear();
        lastUse.clear();
        fs.rmSync(path.join(DIR, 'dl'), { recursive: true, force: true });
        fs.rmSync(path.join(DIR, 'seg'), { recursive: true, force: true });
        fs.rmSync(path.join(DIR, 'meta'), { recursive: true, force: true });
        return;
      }
    } catch {}
    for (const [hash, p] of [...torrents]) {
      if (now - (lastUse.get(hash) || 0) < 5 * 60 * 1000) continue;
      try { const tor = await awaitBounded(p); if (tor) tor.destroy({ destroyStore: true }); } catch {}
      torrents.delete(hash); lastUse.delete(hash);
      for (const k of [...sessions.keys()]) if (k.startsWith(hash)) sessions.delete(k);
    }
    // mx-* ve diger bosta kalan oturumlari temizle
    for (const k of [...sessions.keys()]) {
      const lk = k.toLowerCase();
      const baseKey = lk.startsWith('mx-') ? lk : lk.split('-')[0];
      if (now - (lastUse.get(lk) || lastUse.get(baseKey) || 0) >= 5 * 60 * 1000) {
        sessions.delete(k);
        lastUse.delete(lk);
      }
    }
    const dl = path.join(DIR, 'dl');
    if (fs.existsSync(dl)) {
      const active = new Set(); for (const p of torrents.values()) { try { const t = await awaitBounded(p, 500); if (t && t.infoHash) active.add(t.infoHash); } catch {} }
      const entries = [];
      for (const n of fs.readdirSync(dl)) {
        if (active.has(n)) continue;
        try {
          const ep = path.join(dl, n);
          entries.push({ n, p: ep, t: fs.statSync(ep).mtimeMs, s: dirSize(ep) });
        } catch {}
      }
      entries.sort((a, b) => a.t - b.t);
      let total = entries.reduce((a, e) => a + e.s, 0);
      for (const e of entries) { if (total <= cfg.capBytes) break; try { fs.rmSync(e.p, { recursive: true, force: true }); total -= e.s; log('onbellek temizlendi', e.n); } catch {} }
    }
    const segDir = path.join(DIR, 'seg');
    if (fs.existsSync(segDir)) {
      const activeSessions = new Set([...sessions.keys()].map((k) => k.toLowerCase()));
      const segEntries = [];
      for (const n of fs.readdirSync(segDir)) {
        if (activeSessions.has(n.toLowerCase())) continue;
        try {
          const ep = path.join(segDir, n);
          const st = fs.statSync(ep);
          segEntries.push({ n, p: ep, t: st.mtimeMs, s: dirSize(ep) });
        } catch {}
      }
      segEntries.sort((a, b) => a.t - b.t);
      const segMaxBytes = Math.min(512 * 1024 * 1024, Math.max(64 * 1024 * 1024, Math.floor(cfg.capBytes / 4)));
      let segTotal = segEntries.reduce((a, e) => a + e.s, 0);
      for (const e of segEntries) {
        if (now - e.t > 15 * 60 * 1000 || segTotal > segMaxBytes) {
          try { fs.rmSync(e.p, { recursive: true, force: true }); segTotal -= e.s; } catch {}
        }
      }
    }
    const metaDir = path.join(DIR, 'meta');
    if (fs.existsSync(metaDir)) {
      const metaEntries = [];
      for (const n of fs.readdirSync(metaDir)) {
        try {
          const ep = path.join(metaDir, n);
          const st = fs.statSync(ep);
          metaEntries.push({ n, p: ep, t: st.mtimeMs, s: st.size });
        } catch {}
      }
      metaEntries.sort((a, b) => a.t - b.t);
      let metaTotal = metaEntries.reduce((a, e) => a + e.s, 0);
      for (const e of metaEntries) {
        if (now - e.t > 24 * 3600 * 1000 || metaTotal > 64 * 1024 * 1024) {
          try { fs.rmSync(e.p, { recursive: true, force: true }); metaTotal -= e.s; } catch {}
        }
      }
    }
  } catch (e) { log('housekeeping', e.message); }
}


// ---------- torrent ----------
let client = null;
let server = null;
let engineP = null;
function closeEngine() {
  const sv = server; server = null;
  const cl = client; client = null;
  engineP = null;
  try { sv?.close(); } catch {}
  try { cl?.destroy(); } catch {}
}
async function engine() {
  if (client) return client;
  if (engineP) return engineP;
  engineP = (async () => {
    ensureTlRuntime();
    const { default: WebTorrent } = await import('webtorrent');
    const nt = nuvioTorrentInfo();
    const cl = new WebTorrent({ maxConns: nt.maxConns, uploadLimit: nt.upload ? -1 : 1 });
    log('torrent ayarlari (Nuvio)', nt);
    const sv = cl.createServer();
    try {
      await new Promise((res, rej) => {
        const onErr = (err) => { sv.off('listening', onListen); rej(err); };
        const onListen = () => { sv.off('error', onErr); res(); };
        sv.once('error', onErr);
        sv.once('listening', onListen);
        sv.listen(TL_PORT, '127.0.0.1');
      });
    } catch (err) {
      try { sv.close(); } catch {}
      try { cl.destroy(); } catch {}
      engineP = null;
      throw err;
    }
    client = cl;
    server = sv;
    cl.on('error', (e) => { log('client error', String(e && e.stack || e)); closeEngine(); torrents.clear(); sessions.clear(); });
    return cl;
  })();
  return engineP;
}
const PieceStore = makePieceStore(path.join(DIR, 'dl'));
const torrents = new Map();
const INFO_HASH_RE = /^[0-9a-f]{40}$/i;
function assertValidInfoHash(hash) {
  const s = String(hash || '').trim();
  if (!INFO_HASH_RE.test(s)) {
    throw Object.assign(new Error('invalid torrent infoHash'), { status: 400 });
  }
  return s.toLowerCase();
}
const isTorrentFile = (b) => b.length > 100 && b[0] === 100 && b[b.length - 1] === 101 && b.includes('4:info');
export async function fetchTorrentFile(hash) {
  const cleanHash = assertValidInfoHash(hash);
  const dir = path.join(DIR, 'meta'); fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, cleanHash + '.torrent');
  try { const b = fs.readFileSync(f); if (isTorrentFile(b)) return b; } catch {}
  const urls = ['https://itorrents.org/torrent/' + cleanHash.toUpperCase() + '.torrent'];
  const MAX_TORRENT_BYTES = 10 * 1024 * 1024;
  for (const u of urls) {
    try {
      const r = await pinnedFetch(u, {
        signal: AbortSignal.timeout(20000),
        timeoutMs: 20000,
        maxBytes: MAX_TORRENT_BYTES,
        headers: { 'User-Agent': 'Mozilla/5.0' },
      });
      if (!r.ok) { try { await r.cancel?.(); } catch {} continue; }
      const cl = Number(r.headers.get('content-length') || 0);
      if (cl > MAX_TORRENT_BYTES) { try { await r.cancel?.(); } catch {} continue; }
      const b = Buffer.from(await r.arrayBuffer());
      if (b.length > MAX_TORRENT_BYTES) continue;
      if (isTorrentFile(b)) { writeFileAtomicSync(f, b); return b; }
    } catch {}
  }
  return null;
}
export async function openTorrent(hash, idx, extra = []) {
  const key = assertValidInfoHash(hash);
  touch(key);
  let p = torrents.get(key);
  if (!p) {
    p = (async () => {
      const c = await engine();
      const trs = [...new Set([...extra, ...TRACKERS])];
      const magnet = 'magnet:?xt=urn:btih:' + key + trs.map((t) => '&tr=' + encodeURIComponent(t)).join('');
      const meta = await fetchTorrentFile(key);   // metadata'yi esler yerine HTTP onbellegi uzerinden hizlica al
      const tor = c.add(meta || magnet, meta ? { store: PieceStore, announce: trs, deselect: true } : { store: PieceStore, deselect: true });
      if (meta) log('torrent dosyasi onbellekten alindi', key.slice(0, 8), meta.length);
      tor.on('error', (e) => log('torrent error', String(e)));
      await new Promise((res, rej) => {
        const cleanupAndReject = (err) => {
          try { tor.destroy({ destroyStore: true }); } catch {}
          rej(err);
        };
        const t = setTimeout(() => cleanupAndReject(new Error('torrent metadata timeout')), 90000);
        tor.on('ready', () => { clearTimeout(t); res(); });
        tor.on('error', (e) => { clearTimeout(t); cleanupAndReject(e); });
      });
      return tor;
    })();
    torrents.set(key, p);
    p.catch(() => torrents.delete(key));
  }
  const tor = await p;
  let f = Number.isInteger(idx) ? tor.files[idx] : null;
  if (!f) f = [...tor.files].filter((x) => /\.(mkv|mp4|avi|webm|m4v)$/i.test(x.name)).sort((a, b) => b.length - a.length)[0];
  if (!f) throw new Error('no video file in torrent');
  // select() yok: sadece oynaticinin istedigi araliklar inerken disk dolmaz
  return { url: 'http://127.0.0.1:' + TL_PORT + f.streamURL, name: f.name, length: f.length, torrent: tor };
}

// ---------- ffmpeg ----------
const pools = { v: { running: 0, max: 3, wait: [] }, a: { running: 0, max: 3, wait: [] } };
const slot = (kind = 'a') => new Promise((res) => { const p = pools[kind]; const go = () => { p.running++; res(() => { p.running--; const n = p.wait.shift(); if (n) n(); }); }; if (p.running < p.max) go(); else p.wait.push(go); });
function run(cmd, args, { timeout = 120000, binary = false, maxBytes = 48 * 1024 * 1024 } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { windowsHide: true });
    const out = []; let outBytes = 0; let err = '';
    let killTimer = null;
    let settled = false;
    const clearTimers = () => { clearTimeout(t); if (killTimer) { clearTimeout(killTimer); killTimer = null; } };
    const fail = (e) => {
      if (settled) return;
      settled = true;
      clearTimers();
      reject(e);
    };
    const killProc = () => {
      try { p.kill(); } catch {}
      killTimer = setTimeout(() => { try { p.kill('SIGKILL'); } catch {} }, 2000);
      killTimer.unref?.();
    };
    const t = setTimeout(() => {
      killProc();
      fail(new Error('timeout'));
    }, timeout);
    p.stdout.on('data', (d) => {
      if (settled) return;
      outBytes += d.length;
      if (maxBytes > 0 && outBytes > maxBytes) {
        killProc();
        fail(new Error('ffmpeg output too large'));
        return;
      }
      out.push(d);
    });
    p.stderr.on('data', (d) => { err += d; if (err.length > 4000) err = err.slice(-2000); });
    p.on('error', (e) => fail(e));
    p.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimers();
      const b = Buffer.concat(out);
      code === 0 && b.length > 0 ? resolve(binary ? b : b.toString('utf8')) : reject(new Error('ffmpeg ' + code + ' ' + err.slice(-300)));
    });
  });
}
async function probe(url) {
  const safeUrl = await toPinnedFfmpegUrl(url, isAllowedLocalTlMedia);
  if (!safeUrl) throw Object.assign(new Error('forbidden probe source'), { status: 403 });
  const j = JSON.parse(await run(FFPROBE, ['-v', 'error', '-protocol_whitelist', 'http,https,tcp,tls,crypto', '-show_entries', 'format=duration:stream=index,codec_type,codec_name,width,height,color_transfer,color_primaries:stream_tags=language,title', '-of', 'json', '-i', safeUrl], { timeout: 90000 }));
  const audios = (j.streams || []).filter((s) => s.codec_type === 'audio').map((s, i) => ({ i, lang: (s.tags?.language || '').toLowerCase(), title: s.tags?.title || '' }));
  const v = (j.streams || []).find((s) => s.codec_type === 'video') || {};
  return { duration: Number(j.format?.duration) || 0, audios, width: v.width || 1920, height: v.height || 1080, hevc: /hevc|h265/i.test(String(v.codec_name || '')), hdr: /smpte2084|arib-std-b67/.test(String(v.color_transfer || '')) };
}
const cachePath = (key, name) => { const d = path.join(DIR, 'seg', key); fs.mkdirSync(d, { recursive: true }); return path.join(d, name); };
const pending = new Map();
async function cached(file, make, kind = 'a') {
  if (fs.existsSync(file) && fs.statSync(file).size > 0) return fs.readFileSync(file);
  if (pending.has(file)) return pending.get(file);
  const p = (async () => {
    const done = await slot(kind);
    try { if (fs.existsSync(file) && fs.statSync(file).size > 0) return fs.readFileSync(file); const b = await make(); writeFileAtomicSync(file, b); return b; } finally { done(); }
  })();
  pending.set(file, p);
  p.finally(() => pending.delete(file)).catch(() => {});
  return p;
}
const ts = (n) => n.toFixed(3);
export const videoSegment = (s, n) => { if (s && s.key) touch(s.key); if (n >= 2) startMeasure(s); for (let k = 1; k <= 3; k++) if (n + k < count(s)) videoSegmentRaw(s, n + k).catch(() => {}); return videoSegmentRaw(s, n); };
const videoSegmentRaw = (s, n) => cached(cachePath(s.key, 'v' + n + '.ts'), () => {
  const T = n * SEG;
  const LITE = process.env.TL_LITE === '1';
  const h = Math.min(LITE ? 720 : 1080, s.info.height);
  return run(FFMPEG, ['-v', 'error', ...(process.platform === 'win32' && (s.info.height > 1080 || s.info.hevc) ? ['-hwaccel', 'd3d11va'] : []), '-protocol_whitelist', 'http,https,tcp,tls,crypto', '-ss', ts(T), '-i', s.file.url, '-t', String(SEG), '-map', '0:v:0', '-an', '-vf', 'scale=-2:' + h + ',format=yuv420p', '-c:v', 'libx264', '-preset', LITE ? 'ultrafast' : 'veryfast', '-crf', LITE ? '26' : '21', '-maxrate', LITE ? '4M' : '9M', '-bufsize', LITE ? '8M' : '18M', '-g', '48', '-force_key_frames', 'expr:gte(t,0)', '-output_ts_offset', ts(T), '-muxdelay', '0', '-muxpreload', '0', '-f', 'mpegts', 'pipe:1'], { timeout: 150000, binary: true });
}, 'v');
export function audioArgs(src, T, shift, aidx) {
  const start = T - shift;           // kaynak zamani
  const lead = start < 0 ? Math.min(SEG, -start) : 0;
  const dur = Math.max(0.05, SEG - lead);
  const pre = ['-protocol_whitelist', 'http,https,tcp,tls,crypto', '-ss', ts(Math.max(0, start))];
  const pad = lead > 0 ? ['-af', 'adelay=' + Math.round(lead * 1000) + ':all=1'] : [];
  return [...pre, '-i', src, '-t', String(dur), '-map', '0:a:' + aidx, '-vn', '-c:a', 'aac', '-b:a', '160k', '-ac', '2', '-ar', '48000', ...pad, '-output_ts_offset', ts(T), '-muxdelay', '0', '-muxpreload', '0', '-f', 'mpegts', 'pipe:1'];
}
async function dubAudioIndex(d) {
  if (d.aidx === undefined) d.aidx = (async () => {
    const safeProbe = await toPinnedFfmpegUrl(d.probe, isAllowedLocalTlMedia);
    if (!safeProbe) return 0;
    const o = await run(FFPROBE, ['-v', 'error', '-protocol_whitelist', 'http,https,tcp,tls,crypto', '-select_streams', 'a', '-show_entries', 'stream_tags=language', '-of', 'csv=p=0', '-i', safeProbe], { timeout: 60000 });
    const l = o.split(/\r?\n/).map((x) => x.trim().toLowerCase()).filter(Boolean);
    const i = l.findIndex((x) => /^(tur|tr)/.test(x));
    return i >= 0 ? i : 0;
  })().catch(() => 0);
  return d.aidx;
}
const silence = (T) => run(FFMPEG, ['-v', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-t', String(SEG), '-c:a', 'aac', '-b:a', '64k', '-output_ts_offset', ts(T), '-muxdelay', '0', '-muxpreload', '0', '-f', 'mpegts', 'pipe:1'], { binary: true });
function markNoStore(buf) {
  const copy = Buffer.isBuffer(buf) ? Buffer.from(buf) : Buffer.from(buf || []);
  Object.defineProperty(copy, 'noStore', { value: true, enumerable: true });
  Object.defineProperty(copy, 'cacheControl', { value: 'no-store', enumerable: true });
  return copy;
}
async function raceTimeout(promise, ms, fallback) {
  let timer = null;
  try {
    return await Promise.race([
      promise,
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(fallback), ms);
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
export async function origAudioSegment(s, k, n) {
  if (s && s.key) touch(s.key);
  const T = n * SEG;
  try {
    return await cached(cachePath(s.key, 'o' + k + '_' + n + '.ts'), () =>
      run(FFMPEG, ['-v', 'error', '-protocol_whitelist', 'http,https,tcp,tls,crypto', '-ss', ts(T), '-i', s.file.url, '-t', String(SEG), '-map', '0:a:' + k + '?', '-vn', '-c:a', 'aac', '-b:a', '160k', '-ac', '2', '-ar', '48000', '-output_ts_offset', ts(T), '-muxdelay', '0', '-muxpreload', '0', '-f', 'mpegts', 'pipe:1'], { timeout: 120000, binary: true })
    );
  } catch (e) {
    log('orig audio segment hata', k, n, e?.message || String(e));
    return markNoStore(await silence(T));
  }
}
export async function dubDelay(s, k) {
  if (!s || !Array.isArray(s.dubs) || !Number.isInteger(k) || k < 0 || k >= s.dubs.length || !s.dubs[k]) {
    throw Object.assign(new Error('dub track not found'), { status: 404 });
  }
  const d = s.dubs[k];
  if (d.delay === undefined) {
    d.delay = (async () => {
      const done = await mSlot();
      try { const r = await measureDub(s, d); d.result = r; d.done = true; log('delay', d.title, r.ok ? r.delayMs : 'yok', r.confidence || r.reason || ''); return r.ok ? r.delayMs : null; }
      catch (e) { log('delay hata', d.title, e.message); return null; }
      finally { done(); }
    })();
  }
  return d.delay;
}
const SILENT_SEGS_MAX = 32;
const silentSegs = new Map();
const silentSeg = (n) => {
  if (!silentSegs.has(n)) {
    const p = silence(n * SEG).catch((e) => { if (silentSegs.get(n) === p) silentSegs.delete(n); throw e; });
    silentSegs.set(n, p);
    while (silentSegs.size > SILENT_SEGS_MAX) silentSegs.delete(silentSegs.keys().next().value);
  }
  return silentSegs.get(n);
};
export function startMeasure(s) { if (s.measuring) return; s.measuring = true; s.dubs.forEach((_, k) => { dubDelay(s, k); }); }
export async function dubSegment(s, k, n) {
  if (!s || !Array.isArray(s.dubs) || !Number.isInteger(k) || k < 0 || k >= s.dubs.length || !s.dubs[k]) {
    throw Object.assign(new Error('dub track not found'), { status: 404 });
  }
  if (s.key) touch(s.key);
  startMeasure(s);
  const d = s.dubs[k];
  const f0 = cachePath(s.key, 'd' + k + '_' + n + '.ts');
  if (fs.existsSync(f0) && fs.statSync(f0).size > 0) return fs.readFileSync(f0);
  if (n === 0 && !d.done) {
    const ready = await raceTimeout(dubDelay(s, k).then(() => true), 150, false);
    if (!ready && !d.done) {
      return markNoStore(await silentSeg(n));
    }
  }
  return dubSegmentReal(s, k, n);
}
async function dubSegmentReal(s, k, n) {
  const T = n * SEG, d = s.dubs[k];
  const file = cachePath(s.key, 'd' + k + '_' + n + '.ts');
  if (d.done && fs.existsSync(file) && fs.statSync(file).size > 0) return fs.readFileSync(file);
  if (pending.has(file)) return pending.get(file);
  const job = (async () => {
    const known0 = d.delay !== undefined ? await raceTimeout(d.delay, 50, undefined) : undefined;
    const delay = n === 0 ? known0 : await raceTimeout(dubDelay(s, k), 20000, undefined);
    const known = delay !== undefined;   // olcum bitmediyse onbellege yazma
    const shift = (delay || 0) / 1000;
    if (T - shift <= -SEG + 0.05) {
      const buf = await silence(T);
      return known ? buf : markNoStore(buf);
    }
    if (known && fs.existsSync(file) && fs.statSync(file).size > 0) return fs.readFileSync(file);
    const done = await slot();
    try {
      if (known && fs.existsSync(file) && fs.statSync(file).size > 0) return fs.readFileSync(file);
      const safeProbe = await toPinnedFfmpegUrl(d.probe, isAllowedLocalTlMedia);
      if (!safeProbe) throw new Error('forbidden dub source');
      const bf = await run(FFMPEG, ['-v', 'error', ...audioArgs(safeProbe, T, shift, await dubAudioIndex(d))], { timeout: 90000, binary: true });
      if (known) {
        writeFileAtomicSync(file, bf);
        return bf;
      }
      return markNoStore(bf);
    } catch (e) {
      log('dub segment hata', d.title, n, e.message);
      return markNoStore(await silence(T));
    } finally {
      done();
    }
  })();
  pending.set(file, job);
  job.finally(() => { if (pending.get(file) === job) pending.delete(file); }).catch(() => {});
  return job;
}

// ---------- oturum ----------
const sessions = new Map();
export async function session({ hash, idx, extraTrackers, dubsProvider, maxDubs = 8 }) {
  const cleanHash = assertValidInfoHash(hash);
  ensureTlRuntime();
  touch(cleanHash);
  const key = cleanHash + '-' + (idx ?? 'a');
  touch(key);
  let p = sessions.get(key);
  if (!p) {
    p = (async () => {
      const file = await openTorrent(cleanHash, idx, extraTrackers);
      const info = await probe(file.url);
      const dubs = (await dubsProvider()).slice(0, maxDubs).map((d) => ({ title: d.title, probe: d.probe, lang: d.lang }));
      const s = { key, file, info, dubs, t: Date.now() };
      // arka planda olcumleri baslat
      return s;
    })();
    sessions.set(key, p);
    p.catch(() => sessions.delete(key));
  }
  return p;
}

export async function sessionUrl({ key, url, maxDubs = 8, dubsProvider }) {
  ensureTlRuntime();
  touch(key);
  let p = sessions.get(key);
  if (!p) {
    p = (async () => {
      const info = await probe(url);
      const dubs = (await dubsProvider()).slice(0, maxDubs).map((d) => ({ title: d.title, probe: d.probe, lang: d.lang }));
      return { key, file: { url }, info, dubs, t: Date.now() };
    })();
    sessions.set(key, p);
    p.catch(() => sessions.delete(key));
  }
  return p;
}

export const count = (s) => Math.max(1, Math.ceil(s.info.duration / SEG));
const mediaPl = (s, prefix) => {
  const n = count(s), last = s.info.duration - (n - 1) * SEG;
  const l = ['#EXTM3U', '#EXT-X-VERSION:3', '#EXT-X-TARGETDURATION:' + Math.ceil(SEG), '#EXT-X-MEDIA-SEQUENCE:0', '#EXT-X-PLAYLIST-TYPE:VOD'];
  for (let i = 0; i < n; i++) { l.push('#EXTINF:' + (i === n - 1 ? Math.max(0.1, last) : SEG).toFixed(3) + ','); l.push(prefix + i + '.ts'); }
  l.push('#EXT-X-ENDLIST');
  return l.join('\n') + '\n';
};
const ISO_LANG_RE = /^[a-z]{2,3}(?:-[a-z]{2,4})?$/i;
const NON_ISO_LANG_TAGS = new Set(['dub', 'dual', 'sub', 'unknown', 'orig', 'original', 'raw']);
function isoLangCode(d) {
  const rawLang = String(d?.lang || '').trim().toLowerCase().replace(/_/g, '-');
  if (rawLang && !NON_ISO_LANG_TAGS.has(rawLang) && ISO_LANG_RE.test(rawLang)) return rawLang;
  if (rawLang === 'dub' || rawLang === 'dual') return 'tr';
  const title = String(d?.title || '').toLowerCase();
  if (/\b(turkce|türkçe|turkish|dublaj|tr)\b/.test(title)) return 'tr';
  if (/\b(english|ingilizce|eng)\b/.test(title)) return 'en';
  if (/\b(german|deutsch|almanca)\b/.test(title)) return 'de';
  if (/\b(french|fransizca|fransızca)\b/.test(title)) return 'fr';
  if (/\b(spanish|ispanyolca)\b/.test(title)) return 'es';
  return 'tr';
}
const clean = (t) => String(t).replace(/["\r\n,]/g, ' ');
export async function masterPl(s) {
  if (s && s.key) touch(s.key);
  if (s && Array.isArray(s.dubs) && s.dubs.length > 0) startMeasure(s);
  // olcumu kesin basarisiz olanlari (eslesmeyen kaynak) listeye alma; bitmeyenleri yine de ekle
  const rows = ['#EXTM3U', '#EXT-X-VERSION:4'];
  s.info.audios.slice(0, 3).forEach((a, k) => {
    const safeLang = String(a.lang || 'und').replace(/[^A-Za-z0-9-]/g, '').slice(0, 3) || 'und';
    rows.push('#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="' + clean('Orijinal' + (a.lang ? ' (' + a.lang + ')' : '')) + '",LANGUAGE="' + safeLang + '",DEFAULT=' + (k === 0 ? 'YES' : 'NO') + ',AUTOSELECT=YES,URI="o' + k + '.m3u8"');
  });
  const okRank = (d) => (d.result && d.result.ok ? 0 : d.result ? 2 : 1);   // olculenler once, bekleyenler sonra
  s.dubs.map((d, k) => [d, k]).filter(([d]) => !(d.result && d.result.ok === false)).sort((a, b) => okRank(a[0]) - okRank(b[0]) || a[1] - b[1]).forEach(([d, k]) => {
    rows.push('#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="' + clean(d.title) + '",LANGUAGE="' + isoLangCode(d) + '",DEFAULT=NO,AUTOSELECT=NO,URI="d' + k + '.m3u8"');
  });
  rows.push('#EXT-X-STREAM-INF:BANDWIDTH=8000000,RESOLUTION=' + Math.round(s.info.width * Math.min(1, 1080 / s.info.height) / 2) * 2 + 'x' + Math.min(1080, s.info.height) + ',AUDIO="aud"', 'v.m3u8');
  return rows.join('\n') + '\n';
}
export const videoPl = (s) => mediaPl(s, 'v');
export const audioPl = (s, kind, k) => mediaPl(s, kind + k + '_');

export function shutdown() { closeEngine(); }

export async function status() { const out = []; for (const [h, p] of torrents) { try { const tor = await Promise.race([p, new Promise((r) => setTimeout(() => r(null), 500))]); out.push(tor ? { hash: h, name: tor.name, peers: tor.numPeers, mbps: +(tor.downloadSpeed * 8 / 1e6).toFixed(2), progress: +(tor.progress * 100).toFixed(2), size: tor.length } : { hash: h, state: 'metadata bekleniyor' }); } catch (e) { out.push({ hash: h, err: String(e.message) }); } } return out; }
