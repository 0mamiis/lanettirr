'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const net = require('net');
const dns = require('dns');
const { spawn, execFileSync } = require('child_process');

const SEG = 10; // >= typical 8-9s HEVC/H.264 WEB-DL GOP so -c:v copy never drifts cumulatively
const MUX_CACHE_VERSION = 'v8';
const MUX_SESSION_VER = 'v3';
const ROLLING_IDLE_STOP_MS = 60 * 1000;
const ROLLING_AHEAD_STOP_SEGS = 10;
const STILL_VIDEO_CODECS = new Set(['mjpeg', 'png', 'bmp', 'webp', 'gif', 'tiff', 'ppm']);
const SESSION_IDLE_MS = 15 * 60 * 1000;
const CACHE_ROOT = path.join(os.tmpdir(), 'lanettirr-mux');
const SESSIONS_META_FILE = path.join(CACHE_ROOT, 'sessions.json');
const CACHE_VERSION_FILE = path.join(CACHE_ROOT, '.mux-version');
const DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const FAKE_DUB_TTL_MS = 6 * 3600 * 1000;
const FAKE_DUB_CACHE = new Map();

function fakeDubCacheKey(url, langCode) {
  const baseLang = String(langCode || '').toLowerCase().trim().slice(0, 2);
  const cleanUrl = String(url || '').trim().split('#')[0];
  if (!baseLang || !cleanUrl) return '';
  return baseLang + '|' + cleanUrl;
}

function markFakeDub(url, langCode) {
  const k = fakeDubCacheKey(url, langCode);
  if (!k) return;
  if (FAKE_DUB_CACHE.size >= 500) {
    const now = Date.now();
    for (const [ck, exp] of FAKE_DUB_CACHE) {
      if (exp <= now || FAKE_DUB_CACHE.size >= 450) FAKE_DUB_CACHE.delete(ck);
    }
  }
  FAKE_DUB_CACHE.set(k, Date.now() + FAKE_DUB_TTL_MS);
}

function isKnownFakeDub(url, langCode) {
  const k = fakeDubCacheKey(url, langCode);
  if (!k) return false;
  const exp = FAKE_DUB_CACHE.get(k);
  if (!exp) return false;
  if (exp <= Date.now()) {
    FAKE_DUB_CACHE.delete(k);
    return false;
  }
  return true;
}

function isLowMemAndroid() {
  return process.env.IS_ANDROID_APK === '1'
    || process.env.IS_LOW_MEM === '1'
    || process.env.IS_TERMUX === '1';
}

function isLowMem32BitAndroid() {
  return isLowMemAndroid() && (
    process.env.MUX_FORCE_32BIT === '1'
    || (process.env.MUX_FORCE_32BIT !== '0' && (process.arch === 'arm' || process.arch === 'ia32'))
  );
}

function getMuxPoolLimits() {
  const envMax = parseInt(process.env.MUX_MAX_PROCS || '', 10);
  const validEnv = Number.isFinite(envMax) && envMax > 0 ? envMax : 0;
  if (isLowMem32BitAndroid()) {
    return { v: 1, a: 1, m: 1, maxProcs: validEnv || 2 };
  }
  if (isLowMemAndroid()) {
    return { v: 2, a: 2, m: 1, maxProcs: validEnv || 3 };
  }
  return { v: 3, a: 4, m: 2, maxProcs: validEnv || 0 };
}

function getMuxCacheLimits() {
  const lowMem = isLowMemAndroid();
  const envCacheMb = Number(process.env.MUX_CACHE_MB);
  const envRollingMb = Number(process.env.MUX_ROLLING_DIR_STOP_MB);
  const envMaxSessions = parseInt(process.env.MUX_MAX_SESSIONS || '', 10);
  const cacheMb = (Number.isFinite(envCacheMb) && envCacheMb > 0)
    ? Math.max(64, envCacheMb)
    : (lowMem ? 160 : 512);
  const rollingMb = (Number.isFinite(envRollingMb) && envRollingMb > 0)
    ? Math.max(32, envRollingMb)
    : (lowMem ? 120 : 400);
  const maxSessions = (Number.isFinite(envMaxSessions) && envMaxSessions > 0)
    ? Math.max(1, envMaxSessions)
    : (lowMem ? 6 : 20);
  return {
    maxCacheBytes: cacheMb * 1024 * 1024,
    rollingDirStopBytes: rollingMb * 1024 * 1024,
    maxSessions,
  };
}

function isIdenticalAudioVerdict(verdict, { dubLang = '', origLang = '', siblingRef = false } = {}) {
  if (siblingRef || !verdict || !verdict.ok) return false;
  const normBase = (c) => {
    const b = String(c || '').toLowerCase().trim().slice(0, 2);
    return (!b || b === 'un') ? '' : b;
  };
  const dubBase = normBase(dubLang);
  const origBase = normBase(origLang);
  if (dubBase && origBase && dubBase === origBase) return false;
  const anchors = Array.isArray(verdict.anchors) ? verdict.anchors : [];
  const highPeakWins = anchors.filter((a) => Number.isFinite(a?.peak) && a.peak >= 0.88);
  return highPeakWins.length >= 2;
}

let diagHookFn = null;
function setDiagHook(fn) { diagHookFn = typeof fn === 'function' ? fn : null; }
function emitDiag(ev) { try { if (diagHookFn) diagHookFn(ev); } catch {} }

function isPrivateOrLoopbackIpv4(ip) {
  const parts = String(ip || '').split('.').map((n) => parseInt(n, 10));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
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

function parseIpv6Groups(rawHost) {
  let host = String(rawHost || '').replace(/^\[|\]$/g, '').toLowerCase().split('%')[0];
  if (!host) return null;
  if (host.includes('.')) {
    const lastColon = host.lastIndexOf(':');
    if (lastColon < 0) return null;
    const v4 = host.slice(lastColon + 1);
    if (net.isIP(v4) !== 4) return null;
    const octs = v4.split('.').map(Number);
    host = host.slice(0, lastColon + 1)
      + (((octs[0] << 8) | octs[1]).toString(16)) + ':'
      + (((octs[2] << 8) | octs[3]).toString(16));
  }
  const halves = host.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - (left.length + right.length);
  if (halves.length === 1 && missing !== 0) return null;
  if (halves.length === 2 && missing < 1) return null;
  const parts = halves.length === 2 ? [...left, ...new Array(missing).fill('0'), ...right] : left;
  if (parts.length !== 8) return null;
  const groups = [];
  for (const p of parts) {
    if (!/^[0-9a-f]{1,4}$/.test(p)) return null;
    groups.push(parseInt(p, 16));
  }
  return groups;
}

function isPrivateOrLoopbackIpv6(rawHost) {
  const g = parseIpv6Groups(rawHost);
  if (!g) return true;
  const z0_3 = g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0;
  // ::/96 (unspecified, ::1 loopback, IPv4-compatible)
  if (z0_3 && g[4] === 0 && g[5] === 0) return true;
  // ::ffff:0:0/96 (IPv4-mapped)
  if (z0_3 && g[4] === 0 && g[5] === 0xffff) {
    return isPrivateOrLoopbackIpv4([(g[6] >> 8) & 255, g[6] & 255, (g[7] >> 8) & 255, g[7] & 255].join('.'));
  }
  // ::ffff:0:0:0/96 (SIIT)
  if (z0_3 && g[4] === 0xffff && g[5] === 0) return true;
  // 64:ff9b::/96 & 64:ff9b:1::/48 (NAT64)
  if (g[0] === 0x0064 && g[1] === 0xff9b && ((g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0) || g[2] === 0x0001)) return true;
  // 2002::/16 (6to4), 2001::/32 (Teredo), 100::/64 (discard)
  if (g[0] === 0x2002) return true;
  if (g[0] === 0x2001 && g[1] === 0x0000) return true;
  if (g[0] === 0x2001 && g[1] === 0x0002 && g[2] === 0) return true;
  if (g[0] === 0x2001 && g[1] === 0x0db8) return true;
  if (g[0] === 0x0100 && g[1] === 0 && g[2] === 0 && g[3] === 0) return true;
  // ULA fc00::/7, link-local fe80::/10, site-local fec0::/10, multicast ff00::/8
  if ((g[0] & 0xfe00) === 0xfc00 || (g[0] & 0xffc0) === 0xfe80 || (g[0] & 0xffc0) === 0xfec0 || (g[0] & 0xff00) === 0xff00) return true;
  return false;
}

function isPrivateOrLoopbackIp(ip) {
  const ver = net.isIP(ip);
  if (ver === 4) return isPrivateOrLoopbackIpv4(ip);
  if (ver === 6) return isPrivateOrLoopbackIpv6(ip);
  return true;
}

function isAllowedLocalMuxUrl(u) {
  const host = String(u.hostname || '').replace(/^\[|\]$/g, '').toLowerCase();
  if (host !== '127.0.0.1' && host !== 'localhost' && host !== '::1') return false;
  const port = u.port || (u.protocol === 'https:' ? '443' : '80');
  const p = String(u.pathname || '');
  const megaPort = String(process.env.MEGA_PORT || process.env.PORT || '17410');
  const bridgePort = String(process.env.BRIDGE_PORT || '7000');
  const hubPort = String(process.env.HUB_PORT || '7100');
  if (port === megaPort && (p.startsWith('/p/') || /^\/tor-stream\/[a-f0-9]+_(?:\d+|auto)$/i.test(p))) return true;
  if (port === bridgePort && /^\/(?:[0-9a-f]{16,}\/)?(?:px(?:\/|$)|tx\/)/.test(p)) return true;
  if (port === hubPort && (p.startsWith('/tl/') || p.startsWith('/px/'))) return true;
  return false;
}

let _pinnedNetMod = null;
async function getPinnedNet() {
  if (!_pinnedNetMod) _pinnedNetMod = await import('../unified/pinned-net.mjs');
  return _pinnedNetMod;
}
async function isSafeMuxTargetAsync(rawUrl) {
  let u;
  try { u = new URL(String(rawUrl || '').trim()); } catch { return false; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
  if (isAllowedLocalMuxUrl(u)) return true;
  const host = String(u.hostname || '').replace(/^\[|\]$/g, '').replace(/\.+$/, '').toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal') || host === 'metadata.google.internal' || host === 'metadata') return false;
  const ver = net.isIP(host);
  if (ver) return !isPrivateOrLoopbackIp(host);
  try {
    const addrs = await dns.promises.lookup(host, { all: true, verbatim: true });
    return Array.isArray(addrs) && addrs.length > 0 && addrs.every((a) => a && a.address && !isPrivateOrLoopbackIp(a.address));
  } catch {
    return false;
  }
}

async function safeMuxFetch(rawUrl, init = {}, maxRedirects = 5) {
  const { pinnedFetch } = await getPinnedNet();
  const r = await pinnedFetch(rawUrl, { ...init, maxRedirects, isAllowedLocal: isAllowedLocalMuxUrl });
  return { res: r, finalUrl: r.url || String(rawUrl || '').trim() };
}

function isSafeLocalMediaPath(rawPath) {
  const p = String(rawPath || '').trim();
  if (!p || /^https?:\/\//i.test(p)) return false;
  try {
    const resolved = path.resolve(p);
    const root = path.resolve(CACHE_ROOT) + path.sep;
    if (process.platform === 'win32') {
      return resolved.toLowerCase().startsWith(root.toLowerCase()) && fs.existsSync(resolved);
    }
    return resolved.startsWith(root) && fs.existsSync(resolved);
  } catch {
    return false;
  }
}

const ISO3_MAP = {
  tr: 'tur', en: 'eng', en_us: 'eng', en_uk: 'eng', es: 'spa', es_es: 'spa', es_la: 'spa',
  pt: 'por', pt_br: 'por', fr: 'fra', fr_ca: 'fra', de: 'deu', it: 'ita', ar: 'ara',
  ru: 'rus', uk: 'ukr', pl: 'pol', hu: 'hun', ro: 'ron', cs: 'ces', nl: 'nld', sv: 'swe',
  no: 'nor', da: 'dan', fi: 'fin', el: 'ell', fa: 'fas', hi: 'hin', ta: 'tam', te: 'tel',
  ml: 'mal', kn: 'kan', bn: 'ben', mr: 'mar', gu: 'guj', pa: 'pan', ur: 'urd', ja: 'jpn',
  ko: 'kor', zh: 'zho', zh_cn: 'zho', zh_tw: 'zho', yue: 'yue', th: 'tha', vi: 'vie',
  id: 'ind', ms: 'msa', tl: 'tgl',
  ger: 'deu', fre: 'fra', dut: 'nld', cze: 'ces', gre: 'ell',
  per: 'fas', rum: 'ron', chi: 'zho', slo: 'slk', alb: 'sqi',
};

const LANG_DISPLAY = {
  tr: 'Turkish', en: 'English',
  es: 'Spanish', es_es: 'Spanish', es_la: 'Spanish (Latino)', pt: 'Portuguese', pt_br: 'Portuguese (BR)',
  fr: 'French', fr_ca: 'French (CA)', de: 'German', it: 'Italian', ar: 'Arabic', ru: 'Russian',
  uk: 'Ukrainian', pl: 'Polish', hu: 'Hungarian', ro: 'Romanian', cs: 'Czech', nl: 'Dutch',
  sv: 'Swedish', no: 'Norwegian', da: 'Danish', fi: 'Finnish', el: 'Greek', fa: 'Persian',
  hi: 'Hindi', ta: 'Tamil', te: 'Telugu', ml: 'Malayalam', kn: 'Kannada', bn: 'Bengali',
  mr: 'Marathi', gu: 'Gujarati', pa: 'Punjabi', ur: 'Urdu', ja: 'Japanese', ko: 'Korean',
  zh: 'Chinese', zh_cn: 'Chinese', zh_tw: 'Chinese', yue: 'Cantonese', th: 'Thai',
  vi: 'Vietnamese', id: 'Indonesian', ms: 'Malay', tl: 'Tagalog',
  ger: 'German', fre: 'French', dut: 'Dutch', cze: 'Czech', gre: 'Greek',
  per: 'Persian', rum: 'Romanian', chi: 'Chinese', slo: 'Slovak', alb: 'Albanian',
};

function resolveBin(name) {
  const envKey = name === 'ffmpeg' ? 'FFMPEG_PATH' : 'FFPROBE_PATH';
  if (process.env[envKey] && fs.existsSync(process.env[envKey])) return process.env[envKey];
  if (name === 'ffprobe' && process.env.MEGA_FFPROBE && fs.existsSync(process.env.MEGA_FFPROBE)) return process.env.MEGA_FFPROBE;
  if (process.platform === 'win32') {
    const la = process.env.LOCALAPPDATA;
    if (la) {
      const link = path.join(la, 'Microsoft', 'WinGet', 'Links', name + '.exe');
      if (fs.existsSync(link)) return link;
      const pkgs = path.join(la, 'Microsoft', 'WinGet', 'Packages');
      try {
        for (const pkg of fs.readdirSync(pkgs)) {
          if (!pkg.startsWith('Gyan.FFmpeg')) continue;
          const pkgDir = path.join(pkgs, pkg);
          for (const sub of fs.readdirSync(pkgDir)) {
            const bin = path.join(pkgDir, sub, 'bin', name + '.exe');
            if (fs.existsSync(bin)) return bin;
          }
        }
      } catch {}
    }
  }
  return name;
}

const FFMPEG = resolveBin('ffmpeg');
const FFPROBE = resolveBin('ffprobe');

let runtimeInitialized = false;
let aac6ChSupportPromise = null;
const globalActiveProcs = new Set();

function killAllMuxProcesses() {
  let killed = 0;
  const seen = new Set();
  for (const s of sessions.values()) {
    if (s?.rolling && !s.rolling.done) {
      const rp = s.rolling.proc;
      if (rp) {
        seen.add(rp);
        globalActiveProcs.delete(rp);
      }
      stopRollingWorker(s);
      killed++;
    }
    if (s?._activeProcs instanceof Set) {
      for (const p of [...s._activeProcs]) {
        s._activeProcs.delete(p);
        globalActiveProcs.delete(p);
        if (!p || seen.has(p)) continue;
        seen.add(p);
        try { p.kill('SIGKILL'); killed++; } catch {}
      }
    }
  }
  for (const p of [...globalActiveProcs]) {
    globalActiveProcs.delete(p);
    if (!p || seen.has(p)) continue;
    seen.add(p);
    try { p.kill('SIGKILL'); killed++; } catch {}
  }
  return killed;
}

function ensureCacheRoot() {
  if (!runtimeInitialized) {
    runtimeInitialized = true;
    try { fs.mkdirSync(CACHE_ROOT, { recursive: true }); } catch {}
    ensureCacheVersion();
    restorePersistedSessions();
    setInterval(() => { housekeeping().catch(() => {}); }, 3 * 60 * 1000).unref();
    setInterval(stopIdleRollingWorkers, 20 * 1000).unref();
    process.once('exit', killAllMuxProcesses);
  }
}

function ensureCacheVersion() {
  try {
    const oldVersion = fs.existsSync(CACHE_VERSION_FILE)
      ? fs.readFileSync(CACHE_VERSION_FILE, 'utf8').trim()
      : '';
    if (oldVersion !== MUX_CACHE_VERSION) {
      for (const name of fs.readdirSync(CACHE_ROOT)) {
        if (/^mx_[a-z0-9_-]+$/i.test(name)) {
          try { fs.rmSync(path.join(CACHE_ROOT, name), { recursive: true, force: true }); } catch {}
        }
      }
      try {
        if (fs.existsSync(SESSIONS_META_FILE)) {
          const saved = JSON.parse(fs.readFileSync(SESSIONS_META_FILE, 'utf8'));
          if (saved?.ver !== MUX_SESSION_VER) fs.unlinkSync(SESSIONS_META_FILE);
        }
      } catch {
        try { fs.unlinkSync(SESSIONS_META_FILE); } catch {}
      }
    } else {
      for (const name of fs.readdirSync(CACHE_ROOT)) {
        if (!/^mx_[a-z0-9_-]+$/i.test(name)) continue;
        const marker = path.join(CACHE_ROOT, name, '.mux-version');
        let version = '';
        try { version = fs.readFileSync(marker, 'utf8').trim(); } catch {}
        if (version !== MUX_CACHE_VERSION) {
          try { fs.rmSync(path.join(CACHE_ROOT, name), { recursive: true, force: true }); } catch {}
        }
      }
    }
    fs.writeFileSync(CACHE_VERSION_FILE, MUX_CACHE_VERSION + '\n');
  } catch {}
}

function persistSessionsMeta() {
  try {
    const now = Date.now();
    const list = [...sessions.values()]
      .sort((a, b) => b.lastAccess - a.lastAccess)
      .slice(0, getMuxCacheLimits().maxSessions)
      .map((s) => ({ spec: s._rawSpec, lastAccess: s.lastAccess, savedAt: now }))
      .filter(Boolean);
    const tmp = SESSIONS_META_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ ver: MUX_SESSION_VER, sessions: list }));
    fs.renameSync(tmp, SESSIONS_META_FILE);
    for (const s of sessions.values()) s._metaPersistAt = now;
  } catch {}
}

function restorePersistedSessions() {
  try {
    if (!fs.existsSync(SESSIONS_META_FILE)) return;
    const saved = JSON.parse(fs.readFileSync(SESSIONS_META_FILE, 'utf8'));
    const arr = Array.isArray(saved) ? saved : (saved?.ver === MUX_SESSION_VER ? saved.sessions : []);
    if (!Array.isArray(arr)) return;
    const now = Date.now();
    for (const entry of arr) {
      const spec = Array.isArray(saved) ? null : entry?.spec;
      const stamp = Number(entry?.lastAccess) || Number(entry?.savedAt) || 0;
      if (!spec || !stamp || now - stamp > SESSION_IDLE_MS) continue;
      if (spec.video && spec.video.url) registerMuxSession(spec, { skipPersist: true });
    }
  } catch {}
}

function stopIdleRollingWorkers() {
  const now = Date.now();
  for (const s of sessions.values()) {
    if (s.rolling && !s.rolling.done && (now - s.lastAccess > ROLLING_IDLE_STOP_MS)) {
      stopRollingWorker(s);
    }
  }
}

function iso3(code) {
  const c = String(code || '').toLowerCase().trim();
  if (!c) return 'und';
  if (ISO3_MAP[c]) return ISO3_MAP[c];
  if (c.length === 3) return c;
  return ISO3_MAP[c.slice(0, 2)] || 'und';
}

function langDisplayName(code) {
  const c = String(code || '').toLowerCase().trim();
  return LANG_DISPLAY[c] || LANG_DISPLAY[c.slice(0, 2)] || (c ? c.toUpperCase() : 'Audio');
}

const ISO3_TO_ISO2 = Object.entries(ISO3_MAP).reduce((acc, [k, v]) => {
  if (k.length === 2 && !acc[v]) acc[v] = k;
  return acc;
}, {});

function resolveDefaultOrigAudioIndex(origAudios, defaultLangCode) {
  if (!Array.isArray(origAudios) && origAudios && typeof origAudios === 'object') {
    return getDefaultOrigAudioIndex(origAudios, defaultLangCode);
  }
  const list = Array.isArray(origAudios) ? origAudios : [];
  if (!list.length) return 0;
  const rawWant = String(defaultLangCode || '').toLowerCase().trim();
  if (!rawWant || rawWant === 'und') return 0;
  const want3 = iso3(rawWant);
  const want2 = ISO3_TO_ISO2[want3] || (rawWant.length === 2 ? rawWant : (ISO3_MAP[rawWant.slice(0, 2)] ? rawWant.slice(0, 2) : ''));
  const wantName = String(LANG_DISPLAY[rawWant] || (want2 && LANG_DISPLAY[want2]) || '').toLowerCase().trim();

  const codeIdx = list.findIndex((a) => {
    const rawLang = String(a?.lang || a?.langCode || a?.iso2 || '').toLowerCase().trim();
    if (!rawLang || rawLang === 'und') return false;
    const track3 = iso3(rawLang);
    if (want3 !== 'und' && (track3 === want3 || rawLang === want3 || rawLang.startsWith(want3 + '-') || rawLang.startsWith(want3 + '_'))) {
      return true;
    }
    if (want2 && (rawLang === want2 || rawLang.startsWith(want2 + '-') || rawLang.startsWith(want2 + '_'))) {
      return true;
    }
    return false;
  });
  if (codeIdx >= 0) return codeIdx;

  const titleIdx = list.findIndex((a) => {
    const rawLang = String(a?.lang || a?.langCode || a?.iso2 || '').toLowerCase().trim();
    const rawTitle = String(a?.title || a?.name || '').toLowerCase().trim();
    const combined = (rawLang + ' ' + rawTitle).trim();
    if (!combined) return false;
    if (want2 === 'tr' && /türkçe|turkce|turkish|\btr\b|\btur\b/i.test(combined)) return true;
    if (wantName && combined.includes(wantName)) return true;
    return false;
  });
  return titleIdx >= 0 ? titleIdx : 0;
}

function getDefaultOrigAudioIndex(session, maybeDefaultLangCode) {
  if (Array.isArray(session)) {
    return resolveDefaultOrigAudioIndex(session, maybeDefaultLangCode);
  }
  const origAudios = (Array.isArray(session?.origAudios) && session.origAudios.length)
    ? session.origAudios.slice(0, 6)
    : ((Array.isArray(session?.info?.audios) && session.info.audios.length)
      ? session.info.audios.slice(0, 6)
      : (Array.isArray(session?.audios) ? session.audios.slice(0, 6) : []));
  const want = maybeDefaultLangCode !== undefined
    ? maybeDefaultLangCode
    : (session?.defaultLangCode || session?._rawSpec?.defaultLangCode || '');
  return resolveDefaultOrigAudioIndex(origAudios, want);
}

function cleanAttr(s) {
  return String(s || '').replace(/["\r\n,]/g, ' ').replace(/\s+/g, ' ').trim();
}

function buildFetchHeaders(raw) {
  const out = {};
  let hasUa = false;
  if (raw && typeof raw === 'object') {
    for (const [k, v] of Object.entries(raw)) {
      if (!k || v === undefined || v === null || String(v).trim() === '') continue;
      if (k.toLowerCase() === 'user-agent') hasUa = true;
      out[k] = String(v);
    }
  }
  if (!hasUa) out['User-Agent'] = DEFAULT_UA;
  return out;
}

function normalizeHeaders(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [key, value] of Object.entries(raw)) {
    if (!key || value === undefined || value === null) continue;
    const name = String(key).trim().toLowerCase();
    if (!/^[!#$%&'*+\-.^_\x60|~0-9a-z]+$/i.test(name)) continue;
    const text = String(value).replace(/[\r\n\0]+/g, ' ').trim();
    if (name && text) out[name] = text;
  }
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
}

function assertSafeFfmpegInput(u) {
  const s = String(u || '').trim();
  if (!s) throw new Error('Empty media input URL');
  if (s.startsWith('-')) throw new Error('Forbidden media input option');
  if (/^https?:\/\//i.test(s)) {
    let parsed;
    try { parsed = new URL(s); } catch { throw new Error('Invalid media input URL'); }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('Forbidden media protocol');
    }
    if (!isAllowedLocalMuxUrl(parsed)) {
      const host = String(parsed.hostname || '').replace(/^\[|\]$/g, '').replace(/\.+$/, '').toLowerCase();
      if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal') || host === 'metadata.google.internal' || host === 'metadata') {
        throw new Error('Forbidden media host');
      }
      if (net.isIP(host) && isPrivateOrLoopbackIp(host)) {
        throw new Error('Forbidden private media IP');
      }
    }
    return s;
  }
  if (isSafeLocalMediaPath(s)) return s;
  throw new Error('Forbidden media input');
}

function isLikelyHlsInput(url) {
  const u = String(url || '');
  if (!u) return false;
  if (/\.(?:mp4|m4v|mkv|webm|mov|avi|ts|m2ts|mp3|m4a|aac|flac|opus|ogg|wav)(?:[?#]|$)/i.test(u)) return false;
  return /(\.m3u8?(?:[?#]|$)|[?&]fmt=m3u8?|\/(?:hls|m3u8?)\/|\/p\/[^/]+\/?(?:$|[?#])|playlist|stream\.php)/i.test(u);
}

function parseHlsDemuxerArgs(helpText) {
  const txt = String(helpText || '');
  const out = [];
  if (/(?:^|\s)-allowed_extensions\b/.test(txt)) out.push('-allowed_extensions', 'ALL');
  if (/(?:^|\s)-allowed_segment_extensions\b/.test(txt)) out.push('-allowed_segment_extensions', 'ALL');
  if (/(?:^|\s)-extension_picky\b/.test(txt)) out.push('-extension_picky', '0');
  return out.length ? out : ['-allowed_extensions', 'ALL'];
}

let cachedHlsDemuxerArgs = null;
function getHlsDemuxerArgs() {
  if (cachedHlsDemuxerArgs) return cachedHlsDemuxerArgs.slice();
  try {
    const out = execFileSync(FFMPEG, ['-hide_banner', '-h', 'demuxer=hls'], {
      encoding: 'utf8',
      timeout: 3000,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    cachedHlsDemuxerArgs = parseHlsDemuxerArgs(out);
  } catch {
    cachedHlsDemuxerArgs = ['-allowed_extensions', 'ALL'];
  }
  return cachedHlsDemuxerArgs.slice();
}

function isLocalTorStreamUrl(url) {
  return /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\/tor-stream\//i.test(String(url || ''));
}

function buildFfmpegInputArgs(url, rawHeaders, extraPre = []) {
  const args = [];
  const u = assertSafeFfmpegInput(url);
  const isHttp = /^https?:\/\//i.test(u);
  if (isHttp) {
    const isLocal = /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\//i.test(u);
    const hdrs = buildFetchHeaders(rawHeaders);
    let ua = DEFAULT_UA;
    const lines = [];
    for (const [k, v] of Object.entries(hdrs)) {
      const kl = k.toLowerCase();
      if (!/^[!#$%&'*+\-.^_\x60|~0-9a-z]+$/i.test(k)) continue;
      const cleanVal = String(v).replace(/[\r\n\0]+/g, ' ').trim();
      if (!cleanVal) continue;
      if (kl === 'user-agent') { ua = cleanVal; continue; }
      if (kl === 'host' || kl === 'content-length' || kl === 'connection' || kl === 'accept-encoding') continue;
      lines.push(k + ': ' + cleanVal);
    }
    args.push('-protocol_whitelist', 'http,https,tcp,tls,crypto');
    args.push('-user_agent', ua);
    if (lines.length) args.push('-headers', lines.join('\r\n') + '\r\n');
    if (!isLocal) {
      args.push('-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '3');
    }
    if (isLikelyHlsInput(u)) {
      args.push(...getHlsDemuxerArgs());
    }
    args.push('-rw_timeout', isLocalTorStreamUrl(u) ? '30000000' : (isLikelyHlsInput(u) ? '7000000' : '15000000'));
  }
  if (extraPre && extraPre.length) args.push(...extraPre);
  args.push('-i', u);
  return args;
}

function buildFfprobeHeaderArgs(url, rawHeaders) {
  const args = [];
  const u = assertSafeFfmpegInput(url);
  if (!/^https?:\/\//i.test(u)) return args;
  const hdrs = buildFetchHeaders(rawHeaders);
  let ua = DEFAULT_UA;
  const lines = [];
  for (const [k, v] of Object.entries(hdrs)) {
    const kl = k.toLowerCase();
    if (!/^[!#$%&'*+\-.^_\x60|~0-9a-z]+$/i.test(k)) continue;
    const cleanVal = String(v).replace(/[\r\n\0]+/g, ' ').trim();
    if (!cleanVal) continue;
    if (kl === 'user-agent') { ua = cleanVal; continue; }
    if (kl === 'host' || kl === 'content-length' || kl === 'connection' || kl === 'accept-encoding') continue;
    lines.push(k + ': ' + cleanVal);
  }
  args.push('-protocol_whitelist', 'http,https,tcp,tls,crypto');
  args.push('-user_agent', ua);
  if (lines.length) args.push('-headers', lines.join('\r\n') + '\r\n');
  if (isLikelyHlsInput(u)) {
    args.push(...getHlsDemuxerArgs());
  }
  args.push('-rw_timeout', isLocalTorStreamUrl(u) ? '30000000' : '12000000');
  return args;
}

async function rewriteProcMediaArgs(cmd, args) {
  const base = path.basename(String(cmd || '')).toLowerCase();
  if (!base.includes('ffmpeg') && !base.includes('ffprobe')) return args;
  const out = [...args];
  const { toPinnedFfmpegUrl } = await getPinnedNet();
  for (let i = 0; i < out.length; i++) {
    const a = String(out[i] || '');
    if (!/^https?:\/\//i.test(a)) continue;
    const prev = i > 0 ? String(out[i - 1] || '') : '';
    if (prev === '-headers' || prev === '-user_agent' || prev === '-referer') continue;
    const safe = await toPinnedFfmpegUrl(a, isAllowedLocalMuxUrl);
    if (!safe) throw Object.assign(new Error('Forbidden mux media target'), { status: 403 });
    out[i] = safe;
  }
  return out;
}

const procGate = { running: 0, lowRunning: 0, highWait: [], wait: [], lowWait: [] };

function getLowProcLimit(maxProcs) {
  if (!maxProcs || maxProcs <= 0) return 0;
  if (isLowMemAndroid()) return 1;
  return maxProcs >= 2 ? maxProcs - 1 : 1;
}

function canStartLowProc(lim) {
  if (!lim || lim <= 0) return true;
  if (procGate.running >= lim) return false;
  const maxLow = getLowProcLimit(lim);
  if (procGate.lowRunning >= maxLow) return false;
  if (lim >= 2 && (procGate.highWait.length > 0 || procGate.wait.length > 0)) return false;
  return true;
}

function drainProcGate() {
  const lim = getMuxPoolLimits().maxProcs;
  const startEntry = (entry) => {
    if (!entry) return false;
    if (entry.session && entry.session._aborted) {
      entry.reject(new Error('mux session aborted'));
      return true;
    }
    entry.go();
    return true;
  };
  while (procGate.highWait.length > 0 && (!lim || procGate.running < lim)) {
    startEntry(procGate.highWait.shift());
  }
  while (procGate.wait.length > 0 && (!lim || procGate.running < lim)) {
    startEntry(procGate.wait.shift());
  }
  while (procGate.lowWait.length > 0 && canStartLowProc(lim)) {
    const entry = procGate.lowWait.shift();
    if (entry && entry.session && entry.session._aborted) {
      entry.reject(new Error('mux session aborted'));
      continue;
    }
    if (entry) entry.go();
  }
}

function cancelQueuedProcsForSession(session) {
  if (!session) return 0;
  let canceled = 0;
  for (const q of [procGate.highWait, procGate.wait, procGate.lowWait]) {
    for (let i = q.length - 1; i >= 0; i--) {
      if (q[i] && q[i].session === session) {
        const [entry] = q.splice(i, 1);
        canceled++;
        try { entry.reject(new Error('mux session aborted')); } catch {}
      }
    }
  }
  if (canceled > 0) drainProcGate();
  return canceled;
}

function acquireProcSlot(opts = {}) {
  const priority = typeof opts === 'string' ? opts : (opts?.priority || 'normal');
  const session = typeof opts === 'object' && opts ? (opts.session || null) : null;
  if (session && session._aborted) return Promise.reject(new Error('mux session aborted'));
  const maxProcs = getMuxPoolLimits().maxProcs;
  if (!maxProcs || maxProcs <= 0) return Promise.resolve(() => {});
  const isLow = priority === 'low';
  const isHigh = priority === 'high';
  return new Promise((resolve, reject) => {
    const go = () => {
      if (session && session._aborted) {
        reject(new Error('mux session aborted'));
        drainProcGate();
        return;
      }
      procGate.running++;
      if (isLow) procGate.lowRunning++;
      let released = false;
      resolve(() => {
        if (released) return;
        released = true;
        procGate.running = Math.max(0, procGate.running - 1);
        if (isLow) procGate.lowRunning = Math.max(0, procGate.lowRunning - 1);
        drainProcGate();
      });
    };
    if (isLow) {
      if (canStartLowProc(maxProcs)) go();
      else procGate.lowWait.push({ go, reject, session });
    } else if (isHigh) {
      if (procGate.running < maxProcs) go();
      else procGate.highWait.push({ go, reject, session });
    } else {
      if (procGate.running < maxProcs && procGate.highWait.length === 0) go();
      else procGate.wait.push({ go, reject, session });
    }
  });
}

async function runProc(cmd, args, { timeout = 90000, binary = false, inputBuf = null, expectTs = false, maxBytes = 96 * 1024 * 1024, session = null, priority = 'normal' } = {}) {
  if (session && session._aborted) throw new Error('mux session aborted');
  const releaseProc = await acquireProcSlot({ priority, session });
  try {
    if (session && session._aborted) throw new Error('mux session aborted');
    const safeArgs = await rewriteProcMediaArgs(cmd, args);
    if (session && session._aborted) throw new Error('mux session aborted');
    return await new Promise((resolve, reject) => {
      let p;
      try { p = spawn(cmd, safeArgs, { windowsHide: true, stdio: [inputBuf != null ? 'pipe' : 'ignore', 'pipe', 'pipe'] }); }
      catch (e) { reject(e); return; }
      globalActiveProcs.add(p);
      if (session) {
        if (!(session._activeProcs instanceof Set)) session._activeProcs = new Set();
        session._activeProcs.add(p);
      }
      const untrack = () => {
        globalActiveProcs.delete(p);
        if (session && session._activeProcs instanceof Set) session._activeProcs.delete(p);
      };
      const out = [];
      let outBytes = 0;
      let err = '';
      let settled = false;
      const settleReject = (e) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        untrack();
        reject(e);
      };
      const timer = setTimeout(() => {
        try { p.kill('SIGKILL'); } catch {}
        settleReject(new Error(path.basename(cmd) + ' timeout'));
      }, timeout);
      p.stdout.on('data', (d) => {
        if (settled) return;
        outBytes += d.length;
        if (outBytes > maxBytes) {
          try { p.kill('SIGKILL'); } catch {}
          settleReject(new Error(path.basename(cmd) + ' stdout exceeded ' + maxBytes + ' bytes'));
          return;
        }
        out.push(d);
      });
      p.stderr.on('data', (d) => {
        err += String(d);
        if (err.length > 4000) err = err.slice(-2000);
      });
      p.on('error', settleReject);
      p.on('close', (code) => {
        clearTimeout(timer);
        untrack();
        if (settled) return;
        settled = true;
        const buf = Buffer.concat(out);
        if (code !== 0) {
          reject(new Error(path.basename(cmd) + ' exit ' + code + ': ' + err.replace(/\/p\/[A-Za-z0-9_-]{32,}\//g, '/p/<tok>/').slice(-300)));
          return;
        }
        if (expectTs && (buf.length < 188 || buf[0] !== 0x47)) {
          reject(new Error(path.basename(cmd) + ' produced invalid MPEG-TS output'));
          return;
        }
        resolve(binary ? buf : buf.toString('utf8'));
      });
      if (inputBuf != null) {
        p.stdin.on('error', () => {});
        p.stdin.end(inputBuf);
      }
    });
  } finally {
    releaseProc();
  }
}

function supportsAac6Ch() {
  if (!aac6ChSupportPromise) {
    aac6ChSupportPromise = runProc(FFMPEG, [
      '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=5.1', '-t', '0.2',
      '-c:a', 'aac', '-ac', '6', '-b:a', '384k',
      '-f', 'null', '-',
    ], { timeout: 5000, maxBytes: 1024 * 1024 }).then(() => true, () => false);
  }
  return aac6ChSupportPromise;
}

// ---------- Concurrency Pools ----------
const pools = {
  v: { running: 0, max: 3, highWait: [], wait: [] },
  a: { running: 0, max: 4, highWait: [], wait: [] },
  m: { running: 0, max: 2, highWait: [], wait: [] },
};
function acquireSlot(kind, priority = 'high') {
  return new Promise((resolve) => {
    const k = pools[kind] ? kind : 'a';
    const pool = pools[k];
    const isHigh = priority === 'high';
    const drain = () => {
      const maxNow = getMuxPoolLimits()[k] || pool.max;
      while (pool.highWait.length > 0 && pool.running < maxNow) {
        const next = pool.highWait.shift();
        if (next) next();
      }
      while (pool.wait.length > 0 && pool.running < maxNow) {
        const next = pool.wait.shift();
        if (next) next();
      }
    };
    const go = () => {
      pool.running++;
      let released = false;
      resolve(() => {
        if (released) return;
        released = true;
        pool.running = Math.max(0, pool.running - 1);
        drain();
      });
    };
    const maxNow = getMuxPoolLimits()[k] || pool.max;
    if (isHigh) {
      if (pool.running < maxNow) go();
      else pool.highWait.push(go);
    } else {
      if (pool.running < maxNow && pool.highWait.length === 0) go();
      else pool.wait.push(go);
    }
  });
}

// ---------- Hardware Encoder Detection (Fallback Only for VP9/AV1) ----------
let detectedHwEnc = null;
async function getFallbackVideoEncoderArgs() {
  if (detectedHwEnc !== null) return detectedHwEnc;
  const cands = process.platform === 'win32'
    ? [
        { name: 'h264_nvenc', args: ['-c:v', 'h264_nvenc', '-preset', 'p4', '-cq', '21'] },
        { name: 'h264_amf', args: ['-c:v', 'h264_amf', '-quality', 'speed', '-rc', 'cqp', '-qp_i', '21', '-qp_p', '21'] },
        { name: 'h264_qsv', args: ['-c:v', 'h264_qsv', '-preset', 'veryfast', '-global_quality', '21'] },
      ]
    : [];
  for (const c of cands) {
    try {
      await runProc(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=320x240:d=0.2', '-c:v', c.name, '-f', 'null', '-'], { timeout: 5000 });
      detectedHwEnc = c.args;
      return detectedHwEnc;
    } catch {}
  }
  detectedHwEnc = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21'];
  return detectedHwEnc;
}

// ---------- Header-Aware AudioSync Engine (Audio Envelope + Video Motion Cross-Correlation) ----------
const FRAME_SEC = 0.02;
const VIDEO_FRAME_SEC = 0.04;
const SAMPLE_RATE = 8000;
const HOP = 160;
const WIN = 256;
const BAND_EDGES = [1, 8, 16, 32, 64, 127];

function fft(re, im, inverse) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (2 * Math.PI / len) * (inverse ? -1 : 1);
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const ur = re[i + k], ui = im[i + k];
        const vr = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci;
        const vi = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
        re[i + k] = ur + vr; im[i + k] = ui + vi;
        re[i + k + len / 2] = ur - vr; im[i + k + len / 2] = ui - vi;
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
      }
    }
  }
  if (inverse) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
}

function eventSeries(a, framesPerSec) {
  const w = Math.max(3, Math.round(2 * framesPerSec));
  const out = new Float64Array(a.length);
  const prefix = new Float64Array(a.length + 1);
  for (let i = 0; i < a.length; i++) prefix[i + 1] = prefix[i] + a[i];
  for (let i = 0; i < a.length; i++) {
    const lo = Math.max(0, i - w), hi = Math.min(a.length, i + w + 1);
    out[i] = a[i] - (prefix[hi] - prefix[lo]) / (hi - lo);
  }
  let mean = 0;
  for (let i = 0; i < out.length; i++) mean += out[i];
  mean /= (out.length || 1);
  let v = 0;
  for (let i = 0; i < out.length; i++) { out[i] -= mean; v += out[i] * out[i]; }
  const sd = Math.sqrt(v / (out.length || 1)) || 1;
  for (let i = 0; i < out.length; i++) out[i] /= sd;
  return out;
}

const HANN = new Float64Array(WIN);
for (let i = 0; i < WIN; i++) HANN[i] = 0.5 * (1 - Math.cos(2 * Math.PI * i / (WIN - 1)));

function pcmBufToBands(buf) {
  const pcm = new Float32Array(buf.buffer, buf.byteOffset, Math.floor(buf.byteLength / 4));
  const nFrames = Math.floor((pcm.length - WIN) / HOP);
  if (nFrames < 80) throw new Error('short audio');
  const bands = Array.from({ length: BAND_EDGES.length - 1 }, () => new Float64Array(nFrames));
  const re = new Float64Array(WIN), im = new Float64Array(WIN);
  for (let f = 0; f < nFrames; f++) {
    const off = f * HOP;
    for (let i = 0; i < WIN; i++) { re[i] = pcm[off + i] * HANN[i]; im[i] = 0; }
    fft(re, im, false);
    for (let b = 0; b < bands.length; b++) {
      let e = 1e-9;
      for (let k = BAND_EDGES[b]; k < BAND_EDGES[b + 1]; k++) e += re[k] * re[k] + im[k] * im[k];
      bands[b][f] = Math.log(e);
    }
  }
  return bands.map((b) => eventSeries(b, 1 / FRAME_SEC));
}

async function decodeHlsSegsFeatures(session, startSec, durSec, audioIdx = 0) {
  if (session?._aborted || session?._disposed) throw new Error('mux session aborted');
  const hls = session?.hls;
  if (!hls || !hls.passthrough || !Array.isArray(hls.segs) || !hls.segs.length) {
    throw new Error('hls passthrough unavailable');
  }
  const lowMem = isLowMemAndroid();
  const isHeavyHls = lowMem || (session.info?.height || 0) >= 1440 || (session.info?.bitRate || 0) >= 8000000;
  let picked = hls.segs.filter((s) => s.end > startSec && s.start < startSec + durSec);
  const maxSegs = isHeavyHls ? 6 : 14;
  if (!picked.length) throw new Error('hls window out of range');
  if (picked.length > maxSegs) {
    picked = picked.slice(0, maxSegs);
    const coveredDur = (picked[picked.length - 1].end || 0) - Math.max(startSec, picked[0].start || 0);
    if (coveredDur < 8) throw new Error('hls window out of range');
  }
  const mapUrl = picked[0].mapUrl || '';
  if (picked.some((s) => (s.mapUrl || '') !== mapUrl)) throw new Error('hls mixed init map');
  const headers = buildFetchHeaders(session.video.headers);
  const maxTotalBytes = lowMem ? 24 * 1024 * 1024 : 64 * 1024 * 1024;
  let initBuf = null;
  const segBufs = [];
  if (isHeavyHls) {
    initBuf = mapUrl ? await getHlsInitBuf(session, mapUrl) : null;
    let totalBytes = initBuf ? initBuf.length : 0;
    for (const s of picked) {
      if (session?._aborted || session?._disposed) throw new Error('mux session aborted');
      const remaining = maxTotalBytes - totalBytes;
      if (remaining < 64 * 1024) throw new Error('hls sync payload too large');
      const { res: r } = await safeMuxFetch(s.url, { headers, maxBytes: remaining, signal: AbortSignal.timeout(lowMem ? 14000 : 22000) });
      if (!r.ok) {
        try { await r.body?.cancel(); } catch {}
        throw new Error('hls sync seg HTTP ' + r.status);
      }
      const b = Buffer.from(await r.arrayBuffer());
      totalBytes += b.length;
      if (totalBytes > maxTotalBytes) throw new Error('hls sync payload too large');
      segBufs.push(b);
    }
  } else {
    const [ib, ...rest] = await Promise.all([
      mapUrl ? getHlsInitBuf(session, mapUrl) : Promise.resolve(null),
      ...picked.map(async (s) => {
        const { res: r } = await safeMuxFetch(s.url, { headers, maxBytes: maxTotalBytes, signal: AbortSignal.timeout(22000) });
        if (!r.ok) {
          try { await r.body?.cancel(); } catch {}
          throw new Error('hls sync seg HTTP ' + r.status);
        }
        return Buffer.from(await r.arrayBuffer());
      }),
    ]);
    initBuf = ib;
    let totalBytes = initBuf ? initBuf.length : 0;
    for (const b of rest) {
      totalBytes += b.length;
      if (totalBytes > maxTotalBytes) throw new Error('hls sync payload too large');
      segBufs.push(b);
    }
  }
  if (session?._aborted || session?._disposed) throw new Error('mux session aborted');
  const raw = (initBuf && initBuf.length > 0) ? Buffer.concat([initBuf, ...segBufs]) : Buffer.concat(segBufs);
  const trimOff = Math.max(0, startSec - picked[0].start);
  const availDur = Math.max(5, Math.min(durSec, (picked[picked.length - 1].end || (startSec + durSec)) - startSec));
  const idx = Number.isInteger(audioIdx) && audioIdx >= 0 ? audioIdx : 0;
  const maps = idx > 0 ? ['0:a:' + idx, '0:a:0'] : ['0:a:0'];
  const minBytes = SAMPLE_RATE * 4 * 5;
  let lastErr = 'no data';
  for (const map of maps) {
    if (session?._aborted || session?._disposed) throw new Error('mux session aborted');
    try {
      const buf = await runProc(FFMPEG, [
        '-hide_banner', '-loglevel', 'error',
        '-i', 'pipe:0',
        '-map', map, '-vn', '-sn', '-dn',
        '-af', 'atrim=start=' + trimOff.toFixed(4) + ':duration=' + availDur.toFixed(4) + ',asetpts=PTS-STARTPTS',
        '-ac', '1', '-ar', String(SAMPLE_RATE), '-f', 'f32le', '-',
      ], { timeout: lowMem ? 18000 : 25000, binary: true, inputBuf: raw, session, priority: 'low' });
      if (buf.length >= minBytes) return pcmBufToBands(buf);
      lastErr = 'too little data (' + buf.length + ')';
    } catch (e) {
      if (session?._aborted) throw e;
      lastErr = e.message;
    }
  }
  throw new Error(lastErr);
}

async function decodeWithFallbacks(url, headers, startSec, durSec, outArgs, maps, minBytes, timeoutMs, tempo = 1, opts = {}) {
  const session = opts?.session || null;
  const priority = opts?.priority || 'low';
  let lastErr = 'no data';
  const safeTempo = (Number.isFinite(tempo) && tempo >= 0.5 && tempo <= 2.0) ? tempo : 1;
  const rawStart = Math.max(0, startSec / safeTempo);
  for (const map of maps) {
    if (session && session._aborted) throw new Error('mux session aborted');
    const seek = ['-ss', rawStart.toFixed(3)];
    const input = buildFfmpegInputArgs(url, headers, seek);
    try {
      const buf = await runProc(FFMPEG, ['-hide_banner', '-loglevel', 'error', ...input, '-t', durSec.toFixed(3), '-map', map, ...outArgs, '-'], { timeout: timeoutMs, binary: true, session, priority });
      if (buf.length >= minBytes) return buf;
      lastErr = 'too little data (' + buf.length + ')';
    } catch (e) {
      if (session && session._aborted) throw e;
      lastErr = e.message;
    }
  }
  throw new Error(lastErr);
}

async function decodeAudioFeatures(url, headers, startSec, durSec, audioIdx = 0, tempo = 1, seekMeta = null, opts = {}) {
  const session = opts?.session || null;
  const priority = opts?.priority || 'low';
  if (session && session._aborted) throw new Error('mux session aborted');
  const idx = Number.isInteger(audioIdx) && audioIdx >= 0 ? audioIdx : 0;
  const maps = idx > 0 ? ['0:a:' + idx, '0:a:0'] : ['0:a:0'];
  const safeTempo = (Number.isFinite(tempo) && tempo >= 0.5 && tempo <= 2.0) ? tempo : 1;
  const atempoVal = 1 / safeTempo;
  const timeoutMs = isLowMemAndroid() ? 25000 : 45000;
  const useAccurateSeek = Boolean(seekMeta && Number.isFinite(seekMeta.baseStartTime) && !seekMeta.hasDiscontinuity);
  let buf;
  if (useAccurateSeek) {
    const rawStart = Math.max(0, startSec / safeTempo);
    const coarseStart = Math.max(0, rawStart - 0.25);
    const afParts = [
      'atrim=start=' + (seekMeta.baseStartTime + rawStart).toFixed(4) + ':duration=' + (durSec / safeTempo + 0.05).toFixed(4),
      'asetpts=PTS-STARTPTS',
    ];
    if (Math.abs(atempoVal - 1) > 0.0005) {
      afParts.push('atempo=' + Math.max(0.5, Math.min(2.0, atempoVal)).toFixed(6));
    }
    const outArgs = ['-vn', '-sn', '-dn', '-af', afParts.join(','), '-ac', '1', '-ar', String(SAMPLE_RATE), '-f', 'f32le'];
    const minBytes = SAMPLE_RATE * 4 * 5;
    let lastErr = 'no data';
    for (const map of maps) {
      if (session && session._aborted) throw new Error('mux session aborted');
      const input = buildFfmpegInputArgs(url, headers, ['-ss', coarseStart.toFixed(3)]);
      try {
        const candBuf = await runProc(FFMPEG, [
          '-hide_banner', '-loglevel', 'error', '-copyts',
          ...input,
          '-t', durSec.toFixed(3),
          '-map', map,
          ...outArgs,
          '-',
        ], { timeout: timeoutMs, binary: true, session, priority });
        if (candBuf.length >= minBytes) { buf = candBuf; break; }
        lastErr = 'too little data (' + candBuf.length + ')';
      } catch (e) {
        if (session && session._aborted) throw e;
        lastErr = e.message;
      }
    }
    if (!buf) throw new Error(lastErr);
  } else {
    const afArgs = Math.abs(atempoVal - 1) > 0.0005 ? ['-af', 'atempo=' + Math.max(0.5, Math.min(2.0, atempoVal)).toFixed(6)] : [];
    buf = await decodeWithFallbacks(
      url, headers, startSec, durSec,
      ['-vn', '-sn', '-dn', ...afArgs, '-ac', '1', '-ar', String(SAMPLE_RATE), '-f', 'f32le'],
      maps, SAMPLE_RATE * 4 * 5, timeoutMs, safeTempo, { session, priority }
    );
  }
  return pcmBufToBands(buf);
}

async function decodeVideoMotion(url, headers, startSec, durSec, opts = {}) {
  const W = 24, H = 16, F = W * H;
  const buf = await decodeWithFallbacks(
    url, headers, startSec, durSec,
    ['-an', '-sn', '-dn', '-vf', 'fps=25,scale=' + W + ':' + H + ',format=gray', '-f', 'rawvideo'],
    ['0:v:0'], F * 25 * 5, 40000, 1, { session: opts?.session || null, priority: opts?.priority || 'low' }
  );
  const nFrames = Math.floor(buf.length / F);
  if (nFrames < 80) throw new Error('short video');
  const m = new Float64Array(nFrames - 1);
  for (let f = 1; f < nFrames; f++) {
    let s = 0;
    const p0 = (f - 1) * F, p1 = f * F;
    for (let i = 0; i < F; i++) s += Math.abs(buf[p1 + i] - buf[p0 + i]);
    m[f - 1] = s / F;
  }
  return [eventSeries(m, 1 / VIDEO_FRAME_SEC)];
}

function correlateSeries(origBands, dubBands, maxLagSec, frameSec) {
  const n = Math.min(origBands[0].length, dubBands[0].length);
  const maxLag = Math.min(Math.floor(maxLagSec / frameSec), Math.floor(n * 0.45));
  let size = 1;
  while (size < n * 2) size <<= 1;
  const score = new Float64Array(2 * maxLag + 1);
  for (let b = 0; b < origBands.length; b++) {
    const a = origBands[b], d = dubBands[b];
    const ra = new Float64Array(size), ia = new Float64Array(size);
    const rd = new Float64Array(size), id = new Float64Array(size);
    for (let i = 0; i < n; i++) { ra[i] = a[i]; rd[i] = d[i]; }
    fft(ra, ia, false); fft(rd, id, false);
    const rc = new Float64Array(size), ic = new Float64Array(size);
    for (let i = 0; i < size; i++) {
      rc[i] = ra[i] * rd[i] + ia[i] * id[i];
      ic[i] = ia[i] * rd[i] - ra[i] * id[i];
    }
    fft(rc, ic, true);
    for (let lag = -maxLag; lag <= maxLag; lag++) {
      const idx = (lag + size) % size;
      score[lag + maxLag] += rc[idx] / n;
    }
  }
  for (let i = 0; i < score.length; i++) score[i] /= origBands.length;
  let bestIdx = 0, bestVal = -Infinity;
  for (let i = 0; i < score.length; i++) {
    if (score[i] > bestVal) { bestVal = score[i]; bestIdx = i; }
  }
  const guard = Math.round(0.6 / frameSec);
  let sum = 0, sum2 = 0, cnt = 0;
  for (let i = 0; i < score.length; i++) {
    if (Math.abs(i - bestIdx) <= guard) continue;
    sum += score[i]; sum2 += score[i] * score[i]; cnt++;
  }
  const mean = sum / (cnt || 1);
  const sd = Math.sqrt(Math.max(1e-12, sum2 / (cnt || 1) - mean * mean));
  const z = (bestVal - mean) / sd;
  let refined = bestIdx;
  if (bestIdx > 0 && bestIdx < score.length - 1) {
    const y0 = score[bestIdx - 1], y1 = score[bestIdx], y2 = score[bestIdx + 1];
    const denom = 2 * (y0 - 2 * y1 + y2);
    if (Math.abs(denom) > 1e-12) refined += Math.max(-0.5, Math.min(0.5, (y0 - y2) / denom));
  }
  return { delayMs: Math.round((refined - maxLag) * frameSec * 1000), peak: Number(bestVal.toFixed(4)), z: Number(z.toFixed(2)) };
}

function correlateAsymmetric(origBands, dubBands, origStartSec, dubStartSec, maxLagSec, frameSec) {
  const nO = origBands?.[0]?.length || 0;
  const nD = dubBands?.[0]?.length || 0;
  if (nO < 20 || nD < 20) return { delayMs: 0, peak: 0, z: 0 };
  const shiftMs = Math.round((origStartSec - dubStartSec) * 1000);
  const maxLagMs = Math.round(maxLagSec * 1000);
  const fallbackCorrelate = () => {
    const res = correlateSeries(origBands, dubBands, maxLagSec, frameSec);
    const adjusted = Math.max(-maxLagMs, Math.min(maxLagMs, (res.delayMs || 0) + shiftMs));
    return { delayMs: adjusted, peak: res.peak, z: res.z };
  };
  if (nO < 80 || nD <= nO + 10) return fallbackCorrelate();
  const baseShift = Math.round((origStartSec - dubStartSec) / frameSec);
  const maxLag = Math.floor(maxLagSec / frameSec);
  const minLag = Math.max(-maxLag, baseShift - (nD - nO));
  const maxValidLag = Math.min(maxLag, baseShift);
  if (maxValidLag - minLag < 40) return fallbackCorrelate();
  let size = 1;
  while (size < nO + nD) size <<= 1;
  const span = maxValidLag - minLag + 1;
  const score = new Float64Array(span);
  for (let b = 0; b < origBands.length; b++) {
    const a = origBands[b], d = dubBands[b];
    let energyO = 0;
    for (let i = 0; i < nO; i++) energyO += a[i] * a[i];
    const prefD2 = new Float64Array(nD + 1);
    for (let j = 0; j < nD; j++) prefD2[j + 1] = prefD2[j] + d[j] * d[j];
    const ra = new Float64Array(size), ia = new Float64Array(size);
    const rd = new Float64Array(size), id = new Float64Array(size);
    for (let i = 0; i < nO; i++) ra[i] = a[i];
    for (let j = 0; j < nD; j++) rd[j] = d[j];
    fft(ra, ia, false);
    fft(rd, id, false);
    const rc = new Float64Array(size), ic = new Float64Array(size);
    for (let k = 0; k < size; k++) {
      rc[k] = ra[k] * rd[k] + ia[k] * id[k];
      ic[k] = ra[k] * id[k] - ia[k] * rd[k];
    }
    fft(rc, ic, true);
    for (let lag = minLag; lag <= maxValidLag; lag++) {
      const off = baseShift - lag;
      const energyD = prefD2[off + nO] - prefD2[off];
      const denom = Math.sqrt(Math.max(1e-12, energyO * energyD));
      score[lag - minLag] += rc[off] / denom;
    }
  }
  for (let i = 0; i < span; i++) score[i] /= origBands.length;
  let bestIdx = 0, bestVal = -Infinity;
  for (let i = 0; i < span; i++) {
    if (score[i] > bestVal) { bestVal = score[i]; bestIdx = i; }
  }
  const guard = Math.round(0.6 / frameSec);
  let sum = 0, sum2 = 0, cnt = 0;
  for (let i = 0; i < span; i++) {
    if (Math.abs(i - bestIdx) <= guard) continue;
    sum += score[i]; sum2 += score[i] * score[i]; cnt++;
  }
  const mean = sum / (cnt || 1);
  const sd = Math.sqrt(Math.max(1e-12, sum2 / (cnt || 1) - mean * mean));
  const z = (bestVal - mean) / sd;
  let refined = bestIdx;
  if (bestIdx > 0 && bestIdx < span - 1) {
    const y0 = score[bestIdx - 1], y1 = score[bestIdx], y2 = score[bestIdx + 1];
    const denom = 2 * (y0 - 2 * y1 + y2);
    if (Math.abs(denom) > 1e-12) refined += Math.max(-0.5, Math.min(0.5, (y0 - y2) / denom));
  }
  return { delayMs: Math.round((refined + minLag) * frameSec * 1000), peak: Number(bestVal.toFixed(4)), z: Number(z.toFixed(2)) };
}

function isSyncValid(r) { return r && r.z >= 5.0 && r.peak >= 0.08; }

function decideSync(results, { requireMultiWindow = false } = {}) {
  const valid = results.filter(isSyncValid);
  if (!valid.length) return { ok: false, reason: 'no correlation peak' };
  let bestCluster = [];
  for (const r of valid) {
    const cluster = valid.filter((x) => Math.abs(x.delayMs - r.delayMs) <= 350);
    if (cluster.length > bestCluster.length || (cluster.length === bestCluster.length && cluster.reduce((s, x) => s + x.z, 0) > bestCluster.reduce((s, x) => s + x.z, 0))) {
      bestCluster = cluster;
    }
  }
  const windows = new Set(bestCluster.map((x) => x.win)).size;
  const strong = bestCluster.filter((x) => x.z >= 9).length;
  if (bestCluster.length >= 2 && (windows >= 2 || (!requireMultiWindow && strong >= 1))) {
    bestCluster.sort((a, b) => a.delayMs - b.delayMs);
    const delayMs = bestCluster[Math.floor(bestCluster.length / 2)].delayMs;
    return { ok: true, delayMs, confidence: 'high', votes: bestCluster.length, windows };
  }
  if (!requireMultiWindow && bestCluster.length === 1 && bestCluster[0].z >= 8.5 && bestCluster[0].peak >= 0.18) {
    return { ok: true, delayMs: bestCluster[0].delayMs, confidence: 'single-strong', votes: 1, windows: 1 };
  }
  return { ok: false, reason: 'no agreement' };
}

function evaluateSyncWindows(results, { requireMultiWindow = false, hasProvenFpsRatio = false, durationGapSec = 0 } = {}) {
  const tight = decideSync(results, { requireMultiWindow });
  const byWin = new Map();
  for (const r of results) {
    if (!r || r.method !== 'audio' || !Number.isFinite(r.delayMs)) continue;
    if (r.z < 6.0 || r.peak < 0.10) continue;
    const prev = byWin.get(r.win);
    if (!prev || r.z > prev.z) byWin.set(r.win, { t: Number.isFinite(r.t) ? r.t : r.win, win: r.win, delayMs: r.delayMs, z: r.z, peak: r.peak });
  }
  let anchors = [...byWin.values()].sort((a, b) => a.t - b.t);
  if (anchors.length >= 3) {
    anchors = anchors.filter((a, i, arr) => {
      if (i === 0 || i === arr.length - 1 || a.z >= 15) return true;
      const dPrev = Math.abs(a.delayMs - arr[i - 1].delayMs);
      const dNext = Math.abs(arr[i + 1].delayMs - a.delayMs);
      const dSpan = Math.abs(arr[i + 1].delayMs - arr[i - 1].delayMs);
      return !(dPrev > 11000 && dNext > 11000 && dSpan <= 4000);
    });
  }
  const sumZ = anchors.reduce((s, a) => s + a.z, 0);
  if (tight.ok) {
    const hasStepAnchor = anchors.some((a) => a.z >= 7.5 && a.peak >= 0.14 && Math.abs(a.delayMs - tight.delayMs) > 380 && Math.abs(a.delayMs - tight.delayMs) <= 14000);
    if (hasStepAnchor && anchors.length >= 2) {
      return {
        ok: true,
        delayMs: anchors[0].delayMs,
        confidence: 'piecewise-cluster',
        piecewise: true,
        anchors,
        votes: anchors.length,
        windows: anchors.length,
        sumZ,
      };
    }
    const enableDynamic = durationGapSec > 8.0 && anchors.length >= 1;
    return {
      ...tight,
      piecewise: enableDynamic,
      anchors: anchors.length ? anchors : results.filter(isSyncValid).map((r) => ({ t: r.t ?? r.win, win: r.win, delayMs: r.delayMs, z: r.z, peak: r.peak })),
      sumZ,
    };
  }
  const strongAnchors = anchors.filter((a) => a.z >= 7.0 && a.peak >= 0.13);
  if (strongAnchors.length >= 2) {
    let stepsPlausible = true;
    for (let i = 1; i < strongAnchors.length; i++) {
      if (Math.abs(strongAnchors[i].delayMs - strongAnchors[i - 1].delayMs) > 10500) {
        stepsPlausible = false;
        break;
      }
    }
    const avgZ = strongAnchors.reduce((s, a) => s + a.z, 0) / strongAnchors.length;
    if (stepsPlausible && (avgZ >= 9.0 || (hasProvenFpsRatio && avgZ >= 6.8))) {
      return {
        ok: true,
        delayMs: strongAnchors[0].delayMs,
        confidence: 'piecewise-multi',
        piecewise: true,
        anchors: strongAnchors,
        votes: strongAnchors.length,
        windows: strongAnchors.length,
        sumZ: strongAnchors.reduce((s, a) => s + a.z, 0),
      };
    }
  }
  return { ok: false, reason: tight.reason || 'no agreement', sumZ: 0 };
}

async function pickSiblingSyncRef(session, candidate, resolvedDub) {
  if (!resolvedDub?.audioOnly || !Array.isArray(resolvedDub.siblingAudios) || resolvedDub.siblingAudios.length < 2) return null;
  const vidLang2 = String(session.video?.langCode || 'en').toLowerCase().slice(0, 2);
  const dubLang2 = String(candidate?.langCode || '').toLowerCase().slice(0, 2);
  if (!vidLang2 || vidLang2 === 'un' || vidLang2 === dubLang2) return null;
  const vidLang3 = iso3(vidLang2);
  const vidLangName = langDisplayName(vidLang2).toLowerCase();
  const hit = resolvedDub.siblingAudios.find((tr) => {
    if (!tr?.url || tr.url === resolvedDub.url) return false;
    const lg = String(tr.lang || '').toLowerCase();
    const nm = String(tr.name || '').toLowerCase();
    if (vidLang2 === 'en' && /english|ingilizce|\beng\b|\ben\b/i.test(lg + ' ' + nm)) return true;
    if (vidLang3 !== 'und' && lg.startsWith(vidLang3)) return true;
    if (lg === vidLang2 || lg.startsWith(vidLang2 + '-')) return true;
    return Boolean(vidLangName && nm.includes(vidLangName));
  });
  if (!hit) return null;
  if (session?._aborted || session?._disposed) return null;
  try {
    const [rawDur, seekMeta] = await Promise.all([
      runProc(FFPROBE, [
        '-v', 'error',
        ...buildFfprobeHeaderArgs(hit.url, candidate.headers),
        '-show_entries', 'format=duration',
        '-of', 'json',
        hit.url,
      ], { timeout: 6500, session, priority: 'low' }).catch(() => '{}'),
      resolveAudioSourceMeta(hit.url, candidate.headers, 0, null, { session, priority: 'low' }),
    ]);
    const sibDur = Number(JSON.parse(rawDur || '{}')?.format?.duration) || 0;
    return { url: hit.url, seekMeta, sibDur };
  } catch {
    return null;
  }
}

function parseFpsStr(raw) {
  const s = String(raw || '').trim();
  if (!s || s === '0/0') return 0;
  const parts = s.split('/');
  if (parts.length === 2) {
    const a = Number(parts[0]), b = Number(parts[1]);
    return (Number.isFinite(a) && Number.isFinite(b) && b > 0) ? (a / b) : 0;
  }
  const n = Number(s);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

const PAL_UP_NTSC = 25 / (24000 / 1001);       // 1.04270833 (25fps dub vs 23.976fps video)
const PAL_UP_24 = 25 / 24;                     // 1.04166667 (25fps dub vs 24.000fps video)
const PAL_DOWN_NTSC = (24000 / 1001) / 25;     // 0.95904096 (23.976fps dub vs 25fps video)
const PAL_DOWN_24 = 24 / 25;                   // 0.96000000 (24.000fps dub vs 25fps video)

async function probeDubTiming(dub, resolvedDub, opts = {}) {
  const session = opts?.session || null;
  const priority = opts?.priority || 'low';
  if (session && session._aborted) return { dubDuration: 0, dubFps: 0, dubChannels: 0 };
  let dubDuration = 0;
  let dubFps = 0;
  let dubChannels = 0;
  const target = (resolvedDub && resolvedDub.url) ? resolvedDub.url : dub.url;
  const masterFr = (resolvedDub && Number.isFinite(resolvedDub.masterFrameRate) && resolvedDub.masterFrameRate > 0)
    ? resolvedDub.masterFrameRate
    : 0;
  const needVidProbe = !masterFr && !isLowMemAndroid() && Boolean(resolvedDub && resolvedDub.lowestVideoVariantUrl && resolvedDub.lowestVideoVariantUrl !== target);
  const [mainProbe, vidProbe] = await Promise.all([
    (async () => {
      try {
        const raw = await runProc(FFPROBE, [
          '-v', 'error',
          ...buildFfprobeHeaderArgs(target, dub.headers),
          '-show_entries', 'format=duration:stream=codec_type,r_frame_rate,avg_frame_rate,channels',
          '-of', 'json',
          target,
        ], { timeout: 9000, session, priority });
        return JSON.parse(raw || '{}');
      } catch { return null; }
    })(),
    needVidProbe ? (async () => {
      try {
        const rawVid = await runProc(FFPROBE, [
          '-v', 'error',
          ...buildFfprobeHeaderArgs(resolvedDub.lowestVideoVariantUrl, dub.headers),
          '-show_entries', 'stream=codec_type,r_frame_rate,avg_frame_rate',
          '-of', 'json',
          resolvedDub.lowestVideoVariantUrl,
        ], { timeout: 7500, session, priority });
        return JSON.parse(rawVid || '{}');
      } catch { return null; }
    })() : Promise.resolve(null),
  ]);
  if (mainProbe) {
    dubDuration = Number(mainProbe.format?.duration) || 0;
    const vs = (Array.isArray(mainProbe.streams) ? mainProbe.streams : []).find((s) => s.codec_type === 'video');
    if (vs) dubFps = parseFpsStr(vs.avg_frame_rate) || parseFpsStr(vs.r_frame_rate) || 0;
    const audio = (Array.isArray(mainProbe.streams) ? mainProbe.streams : []).find((s) => s.codec_type === 'audio');
    dubChannels = Number(audio?.channels) || 0;
  }
  if (!dubFps) {
    if (masterFr) dubFps = masterFr;
    else if (vidProbe) {
      const vs = (Array.isArray(vidProbe.streams) ? vidProbe.streams : []).find((s) => s.codec_type === 'video');
      if (vs) dubFps = parseFpsStr(vs.avg_frame_rate) || parseFpsStr(vs.r_frame_rate) || 0;
    }
  }
  return { dubDuration, dubFps, dubChannels };
}

function buildCandidateTempos(vidDur, vidFps, dubDur, dubFps) {
  let primary = 1.0;
  let hasProvenFpsRatio = false;
  const hasDur = vidDur > 120 && dubDur > 120;
  const dr = hasDur ? (vidDur / dubDur) : 0;
  if (vidFps > 15 && dubFps > 15) {
    const r = dubFps / vidFps;
    if (Math.abs(r - PAL_UP_NTSC) < 0.004 && (!hasDur || dr >= 1.012)) { primary = PAL_UP_NTSC; hasProvenFpsRatio = true; }
    else if (Math.abs(r - PAL_UP_24) < 0.004 && (!hasDur || dr >= 1.012)) { primary = PAL_UP_24; hasProvenFpsRatio = true; }
    else if (Math.abs(r - PAL_DOWN_NTSC) < 0.004 && (!hasDur || dr <= 0.988)) { primary = PAL_DOWN_NTSC; hasProvenFpsRatio = true; }
    else if (Math.abs(r - PAL_DOWN_24) < 0.004 && (!hasDur || dr <= 0.988)) { primary = PAL_DOWN_24; hasProvenFpsRatio = true; }
  }
  if (!hasProvenFpsRatio && hasDur) {
    if (Math.abs(dr - PAL_UP_NTSC) < 0.015 || (dr >= 1.026 && dr <= 1.078)) {
      primary = (vidFps > 23.99 && vidFps < 24.02) ? PAL_UP_24 : PAL_UP_NTSC;
    } else if (Math.abs(dr - PAL_DOWN_NTSC) < 0.015 || (dr >= 0.922 && dr <= 0.974)) {
      primary = (vidFps > 24.9 && vidFps < 25.1 && dubFps > 23.99 && dubFps < 24.02) ? PAL_DOWN_24 : PAL_DOWN_NTSC;
    }
  }
  const out = [];
  const add = (t) => { if (!out.some((x) => Math.abs(x - t) < 0.0004)) out.push(t); };
  add(primary);
  add(1.0);
  add((vidFps > 23.99 && vidFps < 24.02) ? PAL_UP_24 : PAL_UP_NTSC);
  add(PAL_DOWN_NTSC);
  return { tempos: out, primary, hasProvenFpsRatio };
}

async function measureDubOffset(session, dub, candidate = dub) {
  if (!session || !session.info) return { ok: false, reason: 'no session info' };
  const dur = session.info?.duration || 1800;
  const hasSepOrigAud = Boolean(session.info?.audios && session.info.audios[0]?.url);
  const origAudUrl = (session.info?.audios && session.info.audios[0]?.url) || session.video.mediaUrl || session.video.url;
  const heavyVideoSource = !hasSepOrigAud && (
    (session.info?.bitRate || 0) >= 8000000
    || (session.info?.height || 0) >= 1440
    || (isLikelyHlsInput(origAudUrl) && (session.info?.height || 0) >= 1080)
  );
  if (session?._aborted || session?._disposed) {
    return { ok: false, delayMs: 0, tempo: 1.0, reason: 'aborted' };
  }
  const lowMem = isLowMemAndroid();
  const origWinLen = lowMem
    ? (dur < 400 ? Math.max(14, Math.floor(dur * 0.14)) : (heavyVideoSource ? 14 : 20))
    : (dur < 400 ? Math.max(16, Math.floor(dur * 0.15)) : (heavyVideoSource ? 18 : 26));
  const starts = dur < 900
    ? [Math.max(28, Math.floor(dur * 0.14)), Math.max(70, Math.floor(dur * 0.48))]
    : (lowMem ? [75, 420] : (dur >= 1100 ? [75, 340, 720] : [65, 420]));
  const maxLagSec = 24;
  const resolvedDub = await resolveDubInputUrl(candidate).catch(() => ({ url: candidate.url, audioOnly: false, aidx: null }));
  if (session?._aborted || session?._disposed) {
    return { ok: false, delayMs: 0, tempo: 1.0, reason: 'aborted' };
  }
  let origAudIdx = 0;
  if (!hasSepOrigAud && Array.isArray(session.info?.audios) && session.info.audios.length > 1) {
    const wantOrig = iso3(session.video.langCode);
    const found = session.info.audios.findIndex((a) => a.lang && ((wantOrig && wantOrig !== 'und' && a.lang.startsWith(wantOrig)) || a.lang.startsWith('eng')));
    if (found >= 0) origAudIdx = found;
  }
  const dubAudIdx = resolvedDub.aidx !== null ? resolvedDub.aidx : 0;
  const origAudHeaders = (hasSepOrigAud && session.info?.audios?.[0]?.headers) || session.video.headers;
  const syncRunOpts = { session, priority: 'low' };
  let timing, origSeekMeta, dubSeekMeta, rawSiblingRef;
  if (lowMem) {
    timing = await probeDubTiming(candidate, resolvedDub, syncRunOpts).catch(() => ({ dubDuration: 0, dubFps: 0, dubChannels: 0 }));
    if (session?._aborted || session?._disposed) return { ok: false, delayMs: 0, tempo: 1.0, reason: 'aborted' };
    origSeekMeta = hasSepOrigAud
      ? await resolveAudioSourceMeta(origAudUrl, origAudHeaders, 0, null, syncRunOpts)
      : { baseStartTime: Number.isFinite(session.info?.startTime) ? session.info.startTime : 0, hasDiscontinuity: false };
    dubSeekMeta = await resolveAudioSourceMeta(resolvedDub.url, candidate.headers, dubAudIdx, resolvedDub.hasDiscontinuity, syncRunOpts);
    rawSiblingRef = await pickSiblingSyncRef(session, candidate, resolvedDub);
  } else {
    [timing, origSeekMeta, dubSeekMeta, rawSiblingRef] = await Promise.all([
      probeDubTiming(candidate, resolvedDub, syncRunOpts).catch(() => ({ dubDuration: 0, dubFps: 0, dubChannels: 0 })),
      hasSepOrigAud
        ? resolveAudioSourceMeta(origAudUrl, origAudHeaders, 0, null, syncRunOpts)
        : Promise.resolve({ baseStartTime: Number.isFinite(session.info?.startTime) ? session.info.startTime : 0, hasDiscontinuity: false }),
      resolveAudioSourceMeta(resolvedDub.url, candidate.headers, dubAudIdx, resolvedDub.hasDiscontinuity, syncRunOpts),
      pickSiblingSyncRef(session, candidate, resolvedDub),
    ]);
  }
  if (session?._aborted || session?._disposed) {
    return { ok: false, delayMs: 0, tempo: 1.0, reason: 'aborted' };
  }
  const siblingRef = (rawSiblingRef && !(timing.dubDuration > 30 && rawSiblingRef.sibDur > 30 && Math.abs(rawSiblingRef.sibDur - timing.dubDuration) > 3.5))
    ? rawSiblingRef
    : null;
  if (timing.dubChannels) candidate._outChannels = session._supportsAac6Ch && timing.dubChannels >= 6 ? 6 : 2;
  candidate._dubDuration = timing.dubDuration || 0;
  const { tempos, primary, hasProvenFpsRatio } = buildCandidateTempos(dur, session.info?.fps || 0, timing.dubDuration, timing.dubFps);

  const canUseFastHlsSlice = !hasSepOrigAud && Boolean(session.hls?.passthrough && Array.isArray(session.hls.segs) && session.hls.segs.length > 0);
  session._syncCache = session._syncCache || new Map();
  const origFeat = (kind, win, wLen = origWinLen) => {
    const k = kind + ':' + win + ':' + wLen;
    if (!session._syncCache.has(k)) {
      const origVidUrl = session.video.mediaUrl || session.video.url;
      const p = (kind === 'a'
        ? (canUseFastHlsSlice
            ? decodeHlsSegsFeatures(session, win, wLen, origAudIdx).catch((e) => {
                if (session?._aborted || (lowMem && /payload too large/i.test(String(e?.message || '')))) throw e;
                return decodeAudioFeatures(origAudUrl, origAudHeaders, win, wLen, origAudIdx, 1.0, origSeekMeta, syncRunOpts);
              })
            : decodeAudioFeatures(origAudUrl, origAudHeaders, win, wLen, hasSepOrigAud ? 0 : origAudIdx, 1.0, origSeekMeta, syncRunOpts))
        : decodeVideoMotion(origVidUrl, session.video.headers, win, wLen, syncRunOpts)
      ).catch((err) => {
        if (session._syncCache && session._syncCache.get(k) === p) session._syncCache.delete(k);
        throw err;
      });
      session._syncCache.set(k, p);
    }
    return session._syncCache.get(k);
  };

  const decodeDubSyncWindow = async (dubStart, dubDur, tempo) => {
    if (session?._aborted || session?._disposed) throw new Error('mux session aborted');
    if (siblingRef?.url) {
      try {
        return await decodeAudioFeatures(siblingRef.url, candidate.headers, dubStart, dubDur, 0, tempo, siblingRef.seekMeta, syncRunOpts);
      } catch (e) {
        if (session?._aborted) throw e;
      }
    }
    return decodeAudioFeatures(resolvedDub.url, candidate.headers, dubStart, dubDur, dubAudIdx, tempo, dubSeekMeta, syncRunOpts);
  };

  const probeWindowAtTempo = async (rawWin, tempo) => {
    if (session?._aborted || session?._disposed) throw new Error('mux session aborted');
    const maxStart = Math.max(28, dur - origWinLen - 12);
    const win = Math.max(26, Math.min(Math.round(rawWin), maxStart));
    const padBefore = Math.min(maxLagSec, win);
    const dubStart = Math.max(0, win - padBefore);
    const dubDur = origWinLen + padBefore + maxLagSec;
    let oa, da;
    if (lowMem) {
      oa = await origFeat('a', win, origWinLen);
      if (session?._aborted || session?._disposed) throw new Error('mux session aborted');
      da = await decodeDubSyncWindow(dubStart, dubDur, tempo);
    } else {
      [oa, da] = await Promise.all([
        origFeat('a', win, origWinLen),
        decodeDubSyncWindow(dubStart, dubDur, tempo),
      ]);
    }
    const corr = correlateAsymmetric(oa, da, win, dubStart, maxLagSec, FRAME_SEC);
    return { method: 'audio', win, t: Math.round(win + origWinLen * 0.5), ...corr };
  };

  candidate._syncProbeFn = (targetSec, fixedTempo) => {
    const useTempo = (Number.isFinite(fixedTempo) && fixedTempo >= 0.5 && fixedTempo <= 2.0) ? fixedTempo : (candidate._tempo || 1.0);
    const startWin = Math.max(26, Math.round(targetSec - origWinLen * 0.5));
    return probeWindowAtTempo(startWin, useTempo);
  };

  const allowVideoMotion = !lowMem && !resolvedDub.audioOnly && (session.info?.height || 1080) <= 1080;
  const primaryGapSec = timing.dubDuration > 60 ? Math.abs(dur - timing.dubDuration * primary) : 0;
  const maxTemposToTry = lowMem
    ? (hasProvenFpsRatio || primaryGapSec > 35 ? 2 : 1)
    : (hasProvenFpsRatio ? 2 : 3);
  let bestPrimaryFallback = null;
  let bestDeferredVerdict = null;
  const considerFallback = (r, tempo) => {
    if (!r || !Number.isFinite(r.delayMs)) return;
    if (Math.abs(tempo - primary) >= 0.0005) return;
    if (r.z < 3.5 || r.peak < 0.06) return;
    if (!bestPrimaryFallback || r.z > bestPrimaryFallback.z) bestPrimaryFallback = r;
  };
  for (let ti = 0; ti < Math.min(tempos.length, maxTemposToTry); ti++) {
    if (session?._aborted || session?._disposed) {
      return { ok: false, delayMs: 0, tempo: 1.0, reason: 'aborted' };
    }
    const tempo = tempos[ti];
    const requireMultiWindow = !hasProvenFpsRatio && Math.abs(tempo - 1.0) > 0.001;
    const durationGapSec = timing.dubDuration > 60 ? Math.abs(dur - timing.dubDuration * tempo) : 0;
    const results = [];
    if (lowMem) {
      for (const win of starts) {
        if (session?._aborted || session?._disposed) {
          return { ok: false, delayMs: 0, tempo: 1.0, reason: 'aborted' };
        }
        try {
          const val = await probeWindowAtTempo(win, tempo);
          results.push(val);
          considerFallback(val, tempo);
        } catch (e) {
          if (session?._aborted) return { ok: false, delayMs: 0, tempo: 1.0, reason: 'aborted' };
        }
      }
    } else {
      const settled = await Promise.allSettled(starts.map((win) => probeWindowAtTempo(win, tempo)));
      for (const r of settled) {
        if (r.status === 'fulfilled') {
          results.push(r.value);
          considerFallback(r.value, tempo);
        }
      }
    }
    if (session?._aborted || session?._disposed) {
      return { ok: false, delayMs: 0, tempo: 1.0, reason: 'aborted' };
    }
    let verdict = evaluateSyncWindows(results, { requireMultiWindow, hasProvenFpsRatio, durationGapSec });
    if (verdict.ok) {
      const origAudLang = (Array.isArray(session.info?.audios) && session.info.audios[origAudIdx]?.lang) || session.video?.langCode || '';
      const dubLang = candidate.langCode || dub.langCode || '';
      const isSib = Boolean(siblingRef?.url);
      const identicalToOrig = isIdenticalAudioVerdict(verdict, { dubLang, origLang: origAudLang, siblingRef: isSib });
      const candidateVerdict = { ...verdict, tempo, siblingRef: isSib, identicalToOrig };
      if (!hasProvenFpsRatio && verdict.confidence === 'piecewise-multi' && ti === 0 && (verdict.sumZ / Math.max(1, verdict.windows)) < 14) {
        bestDeferredVerdict = candidateVerdict;
      } else if (bestDeferredVerdict && bestDeferredVerdict.sumZ > (verdict.sumZ || 0) * 1.15) {
        return bestDeferredVerdict;
      } else {
        return candidateVerdict;
      }
    }

    if (allowVideoMotion && Math.abs(tempo - 1.0) < 0.001) {
      const motionWinLen = 40;
      for (const win of starts) {
        if (session?._aborted || session?._disposed) break;
        try {
          const vidCorr = correlateSeries(
            await origFeat('v', win, motionWinLen),
            await decodeVideoMotion(candidate.url, candidate.headers, win, motionWinLen, syncRunOpts),
            maxLagSec,
            VIDEO_FRAME_SEC
          );
          results.push({ method: 'video', win, ...vidCorr });
        } catch {}
      }
      verdict = decideSync(results);
      if (verdict.ok) return { ...verdict, tempo };
    }
  }
  if (bestDeferredVerdict) return bestDeferredVerdict;
  if (hasProvenFpsRatio && Math.abs(primary - 1.0) > 0.001 && bestPrimaryFallback && bestPrimaryFallback.z >= 3.8) {
    return {
      ok: true,
      delayMs: bestPrimaryFallback.delayMs,
      tempo: primary,
      confidence: 'fps-fallback',
      votes: 1,
      windows: 1,
    };
  }
  if (bestPrimaryFallback && bestPrimaryFallback.z >= 4.2 && bestPrimaryFallback.peak >= 0.08 && (hasProvenFpsRatio || Math.abs(primary - 1.0) <= 0.001)) {
    return {
      ok: true,
      delayMs: bestPrimaryFallback.delayMs,
      tempo: primary,
      confidence: 'soft-peak',
      votes: 1,
      windows: 1,
    };
  }
  return { ok: false, delayMs: 0, tempo: 1.0, reason: 'no correlation peak' };
}

// ---------- Upstream HLS Parser (Lossless Passthrough for HLS Videos) ----------
function parseAttrList(str) {
  const out = {};
  const re = /([A-Z0-9-]+)=("([^"]*)"|([^,]*))/gi;
  let m;
  while ((m = re.exec(str))) out[m[1].toUpperCase()] = m[3] !== undefined ? m[3] : m[4];
  return out;
}

async function tryParseUpstreamHls(url, rawHeaders) {
  const u = String(url || '');
  if (!/(\.m3u8?(?:\?|$)|[?&]fmt=m3u8?|\/(?:p|hls|m3u8?)\/|playlist)/i.test(u)) return null;
  const headers = buildFetchHeaders(rawHeaders);
  let res;
  let baseUrl = u;
  try {
    const out = await safeMuxFetch(u, { headers, signal: AbortSignal.timeout(12000) });
    res = out.res;
    baseUrl = out.finalUrl || u;
  } catch { return null; }
  if (!res.ok) return null;
  let text = await res.text();
  if (!/#EXTM3U/i.test(text)) return null;
  let separateAudio = [];
  let bestVideoUrl = '';
  let bestBw = 0;
  let bestWidth = 0;
  let bestHeight = 0;
  let bestCodecs = '';
  let parsedVariants = [];

  if (/#EXT-X-STREAM-INF:/i.test(text)) {
    const lines = text.split(/\r?\n/);
    const variants = [];
    const audioMedias = [];
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i].trim();
      if (l.startsWith('#EXT-X-MEDIA:')) {
        const attrs = parseAttrList(l.slice(13));
        if (attrs.TYPE === 'AUDIO' && attrs.URI) {
          audioMedias.push({
            group: attrs['GROUP-ID'] || '',
            name: attrs.NAME || '',
            lang: (attrs.LANGUAGE || '').toLowerCase(),
            url: new URL(attrs.URI, baseUrl).href,
          });
        }
      } else if (l.startsWith('#EXT-X-STREAM-INF:')) {
        const attrs = parseAttrList(l.slice(18));
        let next = '';
        for (let j = i + 1; j < lines.length; j++) {
          const cand = lines[j].trim();
          if (cand && !cand.startsWith('#')) { next = cand; i = j; break; }
        }
        if (next) {
          const resM = /(\d+)x(\d+)/.exec(attrs.RESOLUTION || '');
          variants.push({
            bw: parseInt(attrs.BANDWIDTH || '0', 10) || 0,
            w: resM ? parseInt(resM[1], 10) : 0,
            h: resM ? parseInt(resM[2], 10) : 0,
            codecs: String(attrs.CODECS || ''),
            audioGroup: attrs.AUDIO || '',
            url: new URL(next, baseUrl).href,
          });
        }
      }
    }
    if (!variants.length) return null;
    const codecPref = (codecs) => {
      const c = String(codecs || '').toLowerCase();
      if (!c) return 1;
      if (/(?:avc1|hvc1|hev1|h264|h265)/.test(c)) return 2;
      if (/(?:av01|vp09|vp08|vp9|vp8|\bav1\b)/.test(c)) return 0;
      return 1;
    };
    variants.sort((a, b) => (codecPref(b.codecs) - codecPref(a.codecs)) || (b.h - a.h) || (b.bw - a.bw));
    parsedVariants = variants.map((v) => ({
      url: v.url,
      bw: v.bw || 0,
      w: v.w || 0,
      h: v.h || 0,
      codecs: v.codecs || '',
      separateAudio: v.audioGroup ? audioMedias.filter((a) => a.group === v.audioGroup) : [],
    }));
    const best = variants[0];
    bestVideoUrl = best.url;
    bestBw = best.bw || 0;
    bestWidth = best.w || 0;
    bestHeight = best.h || 0;
    bestCodecs = best.codecs || '';
    if (best.audioGroup) {
      separateAudio = audioMedias.filter((a) => a.group === best.audioGroup);
    }
    const { res: r2, finalUrl: u2 } = await safeMuxFetch(best.url, { headers, signal: AbortSignal.timeout(12000) });
    if (!r2.ok) return null;
    text = await r2.text();
    baseUrl = u2 || best.url;
  }

  if (!/#EXTINF:/i.test(text)) return null;
  const hasKey = /#EXT-X-KEY:/i.test(text);
  const hasMap = /#EXT-X-MAP:/i.test(text);
  const hasByteRange = /#EXT-X-BYTERANGE:/i.test(text) || /BYTERANGE=/i.test(text);
  // Encrypted HLS or any byte-range playlist (TS or fMP4) cannot be remuxed per-segment directly; fall back to FFmpeg pipeline.
  // Unencrypted non-byterange fMP4 (#EXT-X-MAP) IS remuxed per-segment (init + m4s -> MPEG-TS copy) for instant seeking and zero rolling-worker stalls.
  if (hasKey || hasByteRange) {
    return {
      passthrough: false,
      hasByteRange: Boolean(hasByteRange),
      hasByteRangeMap: Boolean(hasMap && hasByteRange),
      mediaUrl: baseUrl,
      bestVideoUrl: bestVideoUrl || baseUrl,
      bestBw,
      bestWidth,
      bestHeight,
      bestCodecs,
      segs: [],
      duration: 0,
      targetDur: 10,
      separateAudio,
      variants: parsedVariants,
    };
  }

  const lines = text.split(/\r?\n/);
  const segs = [];
  let tAcc = 0;
  let pendingDur = 0;
  let targetDur = 6;
  let curMapUrl = '';
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i].trim();
    if (!l) continue;
    if (l.startsWith('#EXT-X-TARGETDURATION:')) {
      targetDur = Math.max(1, parseInt(l.slice(22), 10) || 6);
    } else if (l.startsWith('#EXT-X-MAP:')) {
      const attrs = parseAttrList(l.slice(11));
      if (attrs.URI) {
        try { curMapUrl = new URL(attrs.URI, baseUrl).href; } catch {}
      }
    } else if (l.startsWith('#EXTINF:')) {
      pendingDur = parseFloat(l.slice(8).split(',')[0]) || 6;
    } else if (!l.startsWith('#') && pendingDur > 0) {
      const segUrl = new URL(l, baseUrl).href;
      segs.push({ url: segUrl, dur: pendingDur, start: tAcc, end: tAcc + pendingDur, mapUrl: curMapUrl || '' });
      tAcc += pendingDur;
      pendingDur = 0;
    }
  }
  if (!segs.length || tAcc < 10) return null;
  return {
    passthrough: true,
    isFmp4: Boolean(hasMap && segs.some((s) => s.mapUrl)),
    mediaUrl: baseUrl,
    bestVideoUrl: bestVideoUrl || baseUrl,
    bestBw,
    bestWidth,
    bestHeight,
    bestCodecs,
    segs,
    duration: tAcc,
    targetDur: Math.ceil(targetDur),
    separateAudio,
    variants: parsedVariants,
  };
}

// ---------- FFprobe Video & Dub Inspection ----------
async function probeMedia(url, rawHeaders, opts = {}) {
  const args = [
    '-v', 'error',
    ...buildFfprobeHeaderArgs(url, rawHeaders),
    '-show_entries', 'format=duration,start_time,bit_rate:stream=index,codec_type,codec_name,width,height,color_transfer,r_frame_rate,avg_frame_rate,channels:stream_disposition=attached_pic:stream_tags=language,title',
    '-of', 'json',
    url,
  ];
  const raw = await runProc(FFPROBE, args, {
    timeout: isLocalTorStreamUrl(url) ? 40000 : 35000,
    session: opts?.session || null,
    priority: opts?.priority || 'high',
  });
  const j = JSON.parse(raw || '{}');
  const streams = Array.isArray(j.streams) ? j.streams : [];
  const videoStreams = streams.filter((s) => s.codec_type === 'video');
  let v = {};
  let vIdx = 0;
  if (videoStreams.length) {
    const realVideos = videoStreams
      .map((vs, idx) => ({ vs, idx }))
      .filter(({ vs }) => !Number(vs.disposition?.attached_pic) && !STILL_VIDEO_CODECS.has(String(vs.codec_name || '').toLowerCase()));
    const pool = realVideos.length ? realVideos : videoStreams.map((vs, idx) => ({ vs, idx }));
    let best = pool[0];
    let bestScore = -1;
    for (const item of pool) {
      const sc = (Number(item.vs.height) || 0) * 10000 + (Number(item.vs.width) || 0);
      if (sc > bestScore) { bestScore = sc; best = item; }
    }
    v = best.vs;
    vIdx = best.idx;
  }
  const audios = streams.filter((s) => s.codec_type === 'audio').map((s, i) => ({
    i,
    lang: String(s.tags?.language || '').toLowerCase().trim(),
    title: String(s.tags?.title || '').trim(),
    codec: String(s.codec_name || '').toLowerCase(),
    channels: Number(s.channels) || 2,
  }));
  const dur = Number(j.format?.duration) || 0;
  const startTime = Number.isFinite(Number(j.format?.start_time)) ? Number(j.format.start_time) : 0;
  const br = Number(j.format?.bit_rate) || 0;
  const fps = parseFpsStr(v.avg_frame_rate) || parseFpsStr(v.r_frame_rate) || 0;
  return {
    hasVideo: Boolean(v && v.codec_type === 'video' && Number(v.width) > 0),
    vIdx,
    fps,
    duration: dur,
    startTime: Math.max(0, startTime),
    bitRate: br,
    width: Number(v.width) || 0,
    height: Number(v.height) || 0,
    vcodec: String(v.codec_name || '').toLowerCase(),
    hdr: /smpte2084|arib-std-b67/i.test(String(v.color_transfer || '')),
    audios,
  };
}

function parseSignedStartTime(val) {
  if (val === undefined || val === null || val === '' || val === 'N/A') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

const MAX_AUDIO_META_CACHE = 256;
const audioSourceMetaCache = new Map();
const TRANSIENT_PROBE_RETRY_MS = 15000;

function resolveAudioSourceMeta(url, headers, aidx = 0, knownDiscontinuity = null, opts = {}) {
  const u = String(url || '');
  const idx = Number.isInteger(aidx) && aidx >= 0 ? aidx : 0;
  if (!u) return Promise.resolve({ baseStartTime: null, hasDiscontinuity: false });
  const key = u + '|' + idx;
  const cached = audioSourceMetaCache.get(key);
  if (cached && (!cached.expiresAt || cached.expiresAt > Date.now())) return cached.promise;
  if (audioSourceMetaCache.size >= MAX_AUDIO_META_CACHE) {
    const oldestKey = audioSourceMetaCache.keys().next().value;
    if (oldestKey !== undefined) audioSourceMetaCache.delete(oldestKey);
  }
  const session = opts?.session || null;
  const priority = opts?.priority || 'normal';
  let abortedProbe = false;
  const entry = { expiresAt: 0, promise: null };
  entry.promise = (async () => {
    const probeStartPromise = (async () => {
      try {
        const raw = await runProc(FFPROBE, [
          '-v', 'error',
          ...buildFfprobeHeaderArgs(u, headers),
          '-show_entries', 'stream=codec_type,start_time:format=start_time',
          '-of', 'json',
          u,
        ], { timeout: 10000, session, priority });
        const j = JSON.parse(raw || '{}');
        const streams = Array.isArray(j.streams) ? j.streams : [];
        const audios = streams.filter((s) => s.codec_type === 'audio');
        const chosen = audios[idx] || audios[0];
        const streamStart = parseSignedStartTime(chosen?.start_time);
        if (streamStart !== null) return streamStart;
        return parseSignedStartTime(j.format?.start_time);
      } catch {
        if (session && session._aborted) abortedProbe = true;
        return null;
      }
    })();
    const discPromise = (async () => {
      if (typeof knownDiscontinuity === 'boolean') return knownDiscontinuity;
      if (!isLikelyHlsInput(u)) return false;
      try {
        if (/^https?:\/\//i.test(u)) {
          const { res: r } = await safeMuxFetch(u, { headers: buildFetchHeaders(headers), signal: AbortSignal.timeout(4000) });
          if (!r.ok) return false;
          const txt = (await r.text()).replace(/^\uFEFF/, '');
          return /#EXT-X-DISCONTINUITY\b/i.test(txt);
        }
        if (isSafeLocalMediaPath(u)) {
          const txt = fs.readFileSync(u, 'utf8').replace(/^\uFEFF/, '');
          return /#EXT-X-DISCONTINUITY\b/i.test(txt);
        }
      } catch {}
      return false;
    })();
    const [baseStartTime, hasDiscontinuity] = await Promise.all([probeStartPromise, discPromise]);
    if (abortedProbe) {
      if (audioSourceMetaCache.get(key) === entry) audioSourceMetaCache.delete(key);
    } else if (baseStartTime === null) {
      entry.expiresAt = Date.now() + TRANSIENT_PROBE_RETRY_MS;
    }
    return { baseStartTime, hasDiscontinuity };
  })();
  audioSourceMetaCache.set(key, entry);
  return entry.promise;
}

async function resolveDubInputUrl(cand) {
  if (!cand || !cand.url) {
    return { url: '', audioOnly: false, aidx: 0, masterFrameRate: 0, lowestVideoVariantUrl: '', hasDiscontinuity: false };
  }
  if (cand._resolvedUrlPromise && (!cand._resolvedUrlExpiresAt || cand._resolvedUrlExpiresAt > Date.now())) {
    return cand._resolvedUrlPromise;
  }
  cand._resolvedUrlExpiresAt = 0;
  cand._resolvedUrlPromise = (async () => {
    const u = String(cand.url);
    const looksHls = isLikelyHlsInput(u);
    if (!looksHls) {
      if (/^https?:\/\//i.test(u)) {
        if (!(await isSafeMuxTargetAsync(u))) {
          throw Object.assign(new Error('Forbidden mux target'), { status: 403 });
        }
        let resolvedUrl = u;
        try {
          const hdrs = buildFetchHeaders(cand.headers);
          let probe = await safeMuxFetch(u, { method: 'HEAD', headers: hdrs, signal: AbortSignal.timeout(5000) });
          try { await probe.res.body?.cancel(); } catch {}
          if (probe.res.status === 405 || probe.res.status === 501) {
            probe = await safeMuxFetch(u, {
              method: 'GET',
              headers: { ...hdrs, Range: 'bytes=0-0' },
              signal: AbortSignal.timeout(5000),
            });
            try { await probe.res.body?.cancel(); } catch {}
          }
          if (probe.finalUrl) resolvedUrl = probe.finalUrl;
        } catch (e) {
          if (e && e.status === 403) throw e;
          cand._resolvedUrlExpiresAt = Date.now() + TRANSIENT_PROBE_RETRY_MS;
        }
        return { url: resolvedUrl, audioOnly: false, aidx: null, masterFrameRate: 0, lowestVideoVariantUrl: '', hasDiscontinuity: false };
      }
      if (!isSafeLocalMediaPath(u)) {
        throw Object.assign(new Error('Forbidden media input'), { status: 403 });
      }
      return { url: u, audioOnly: false, aidx: null, masterFrameRate: 0, lowestVideoVariantUrl: '', hasDiscontinuity: false };
    }
    try {
      let baseUrl = u;
      let txt = '';
      if (/^https?:\/\//i.test(u)) {
        const { res: r, finalUrl } = await safeMuxFetch(u, { headers: buildFetchHeaders(cand.headers), signal: AbortSignal.timeout(5000) });
        if (!r.ok) {
          cand._resolvedUrlExpiresAt = Date.now() + TRANSIENT_PROBE_RETRY_MS;
          return { url: u, audioOnly: false, aidx: null, masterFrameRate: 0, lowestVideoVariantUrl: '', hasDiscontinuity: null };
        }
        baseUrl = finalUrl || u;
        txt = (await r.text()).replace(/^\uFEFF/, '');
      } else if (isSafeLocalMediaPath(u)) {
        txt = fs.readFileSync(u, 'utf8').replace(/^\uFEFF/, '');
      } else {
        cand._resolvedUrlExpiresAt = Date.now() + TRANSIENT_PROBE_RETRY_MS;
        return { url: u, audioOnly: false, aidx: null, masterFrameRate: 0, lowestVideoVariantUrl: '', hasDiscontinuity: null };
      }
      if (!/#EXTM3U/i.test(txt)) {
        return { url: u, audioOnly: false, aidx: null, masterFrameRate: 0, lowestVideoVariantUrl: '', hasDiscontinuity: false };
      }
      const lines = txt.split(/\r?\n/);
      let masterFrameRate = 0;
      let lowestVideoVariantUrl = '';
      if (/#EXT-X-STREAM-INF:/i.test(txt)) {
        let minBw = Infinity;
        let minUri = '';
        for (let i = 0; i < lines.length; i++) {
          const l = lines[i].trim();
          if (!l.startsWith('#EXT-X-STREAM-INF:')) continue;
          const attrs = parseAttrList(l.slice('#EXT-X-STREAM-INF:'.length));
          if (!masterFrameRate && attrs['FRAME-RATE']) {
            const fr = parseFpsStr(attrs['FRAME-RATE']);
            if (fr > 0) masterFrameRate = fr;
          }
          const bw = Number(attrs.BANDWIDTH) || 99999999;
          let nxt = '';
          for (let j = i + 1; j < lines.length; j++) {
            const nl = lines[j].trim();
            if (!nl) continue;
            if (nl.startsWith('#')) break;
            nxt = nl;
            break;
          }
          if (nxt && bw < minBw) {
            minBw = bw;
            minUri = nxt;
          }
        }
        if (minUri) {
          try {
            lowestVideoVariantUrl = /^https?:\/\//i.test(baseUrl)
              ? new URL(minUri, baseUrl).href
              : path.resolve(path.dirname(baseUrl), minUri);
          } catch {}
        }
      }
      const want2 = String(cand.langCode || '').toLowerCase().slice(0, 2);
      const want3 = iso3(cand.langCode);
      const wantName = langDisplayName(cand.langCode).toLowerCase();
      let matchedAudio = '';
      let defaultAudio = '';
      let firstAudio = '';
      const siblingAudios = [];
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line.startsWith('#EXT-X-MEDIA:')) continue;
        const attrs = parseAttrList(line.slice('#EXT-X-MEDIA:'.length));
        if (String(attrs.TYPE || '').toUpperCase() !== 'AUDIO' || !attrs.URI) continue;
        let abs = '';
        try {
          abs = /^https?:\/\//i.test(baseUrl)
            ? new URL(attrs.URI, baseUrl).href
            : path.resolve(path.dirname(baseUrl), attrs.URI);
        } catch { continue; }
        if (!firstAudio) firstAudio = abs;
        if (String(attrs.DEFAULT || '').toUpperCase() === 'YES' && !defaultAudio) defaultAudio = abs;
        const lg = String(attrs.LANGUAGE || '').toLowerCase().trim();
        const nm = String(attrs.NAME || '').toLowerCase().trim();
        siblingAudios.push({ lang: lg, name: nm, url: abs });
        const isTrMatch = want2 === 'tr' && /türkçe|turkce|turkish|\btr\b|\btur\b/i.test(lg + ' ' + nm);
        const isMatch = isTrMatch
          || (want3 !== 'und' && lg.startsWith(want3))
          || (want2 && (lg === want2 || lg.startsWith(want2 + '-')))
          || (wantName && nm.includes(wantName));
        if (isMatch && !matchedAudio) matchedAudio = abs;
      }
      const chosenAudio = matchedAudio || defaultAudio || firstAudio;
      if (chosenAudio) {
        return {
          url: chosenAudio,
          audioOnly: true,
          aidx: 0,
          masterFrameRate,
          lowestVideoVariantUrl,
          hasDiscontinuity: null,
          siblingAudios,
        };
      }
      if (lowestVideoVariantUrl) {
        return {
          url: lowestVideoVariantUrl,
          audioOnly: false,
          aidx: 0,
          masterFrameRate,
          lowestVideoVariantUrl,
          hasDiscontinuity: null,
        };
      }
      return {
        url: u,
        audioOnly: false,
        aidx: 0,
        masterFrameRate,
        lowestVideoVariantUrl: '',
        hasDiscontinuity: /#EXT-X-DISCONTINUITY\b/i.test(txt),
      };
    } catch (e) {
      if (e && e.status === 403) throw e;
      cand._resolvedUrlExpiresAt = Date.now() + TRANSIENT_PROBE_RETRY_MS;
      return { url: u, audioOnly: false, aidx: null, masterFrameRate: 0, lowestVideoVariantUrl: '', hasDiscontinuity: null };
    }
  })();
  return cand._resolvedUrlPromise;
}

const MAX_DUB_AIDX_CACHE = 256;
const dubAudioIndexCache = new Map();

async function resolveDubAudioIndex(dub, opts = {}) {
  const u = String(dub?.url || '');
  const langKey = String(dub?.langCode || '').toLowerCase();
  if (!u) return 0;
  const key = u + '|' + langKey;
  const cached = dubAudioIndexCache.get(key);
  if (cached && (!cached.expiresAt || cached.expiresAt > Date.now())) return cached.promise;
  if (dubAudioIndexCache.size >= MAX_DUB_AIDX_CACHE) {
    const oldestKey = dubAudioIndexCache.keys().next().value;
    if (oldestKey !== undefined) dubAudioIndexCache.delete(oldestKey);
  }
  const session = opts?.session || null;
  const priority = opts?.priority || 'high';
  const entry = { expiresAt: 0, promise: null };
  entry.promise = (async () => {
    try {
      const args = [
        '-v', 'error',
        ...buildFfprobeHeaderArgs(u, dub.headers),
        '-select_streams', 'a',
        '-show_entries', 'stream_tags=language,title',
        '-of', 'json',
        u,
      ];
      const raw = await runProc(FFPROBE, args, { timeout: 8000, session, priority });
      const j = JSON.parse(raw || '{}');
      const arr = Array.isArray(j.streams) ? j.streams : [];
      if (arr.length <= 1) return 0;
      const want2 = langKey.slice(0, 2);
      const want3 = iso3(dub.langCode);
      const wantName = langDisplayName(dub.langCode).toLowerCase();
      const idx = arr.findIndex((s) => {
        const lg = String(s.tags?.language || '').toLowerCase();
        const tt = String(s.tags?.title || '').toLowerCase();
        return (want3 !== 'und' && lg.startsWith(want3)) || (want2 && (lg === want2 || lg.startsWith(want2 + '-'))) || (wantName && tt.includes(wantName));
      });
      return idx >= 0 ? idx : 0;
    } catch {
      if (session && session._aborted) {
        if (dubAudioIndexCache.get(key) === entry) dubAudioIndexCache.delete(key);
      } else {
        entry.expiresAt = Date.now() + TRANSIENT_PROBE_RETRY_MS;
      }
      return 0;
    }
  })();
  dubAudioIndexCache.set(key, entry);
  return entry.promise;
}

// ---------- Segment Helpers & Caching ----------
const sessions = new Map();
const pendingSegs = new Map();
const silentCache = new Map();

function segFile(session, name) {
  const d = path.join(CACHE_ROOT, session.id);
  fs.mkdirSync(d, { recursive: true });
  const marker = path.join(d, '.mux-version');
  try {
    if (!fs.existsSync(marker) || fs.readFileSync(marker, 'utf8').trim() !== MUX_CACHE_VERSION) {
      for (const entry of fs.readdirSync(d)) {
        if (entry !== '.mux-version') {
          try { fs.rmSync(path.join(d, entry), { recursive: true, force: true }); } catch {}
        }
      }
      fs.writeFileSync(marker, MUX_CACHE_VERSION + '\n');
    }
  } catch {}
  return path.join(d, name);
}

function stripCamouflagedTsHeader(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 188) return buf;
  if (buf[0] === 0x47) return buf;
  if (buf[0] === 0x89 && buf.subarray(1, 4).toString() === 'PNG') {
    const limit = Math.min(1024, buf.length - 188 * 5);
    for (let o = 0; o < limit; o++) {
      let c = 0;
      for (let k = 0; k < 6; k++) if (buf[o + k * 188] === 0x47) c++;
      if (c === 6) return buf.subarray(o);
    }
  }
  return buf;
}

function isMpegTsBuffer(buf) {
  return Buffer.isBuffer(buf) && buf.length >= 188 && buf[0] === 0x47;
}

function isMpegTsFile(filePath) {
  let fd;
  try {
    const one = Buffer.alloc(1);
    fd = fs.openSync(filePath, 'r');
    const got = fs.readSync(fd, one, 0, 1, 0);
    return got === 1 && one[0] === 0x47 && fs.fstatSync(fd).size >= 188;
  } catch { return false; }
  finally { if (fd !== undefined) try { fs.closeSync(fd); } catch {} }
}

async function isMpegTsFileAsync(filePath) {
  let fh;
  try {
    fh = await fs.promises.open(filePath, 'r');
    const st = await fh.stat();
    if (st.size < 188) return false;
    const one = Buffer.alloc(1);
    const { bytesRead } = await fh.read(one, 0, 1, 0);
    return bytesRead === 1 && one[0] === 0x47;
  } catch {
    return false;
  } finally {
    if (fh) await fh.close().catch(() => {});
  }
}

async function safeReplaceFileAsync(tmpPath, dstPath) {
  const retryCodes = new Set(['EBUSY', 'EPERM', 'EACCES']);
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      await fs.promises.rename(tmpPath, dstPath);
      return true;
    } catch (e) {
      if (!retryCodes.has(e?.code)) break;
      await new Promise((r) => setTimeout(r, 25 * (attempt + 1)));
    }
  }
  try {
    await fs.promises.copyFile(tmpPath, dstPath);
    await fs.promises.unlink(tmpPath).catch(() => {});
    return true;
  } catch {
    await fs.promises.unlink(tmpPath).catch(() => {});
    return false;
  }
}

function aacNonOverlappingTrimSec(durSec) {
  const d = Number(durSec) || 0;
  if (!(d > 0.08)) return Math.max(0.04, d);
  const frameSec = 1024 / 48000;
  const maxAudioFrames = Math.max(1, Math.floor(d / frameSec) - 1);
  return Math.max(0.04, (maxAudioFrames * frameSec) - 0.0005);
}

const AAC_PRIME_SAMPLES = 1024;
const AAC_SAMPLE_RATE = 48000;
const AAC_PRIME_TICKS_90K = 1920; // (1024 / 48000) * 90000
const AAC_PRIME_SEC = AAC_PRIME_SAMPLES / AAC_SAMPLE_RATE;

function alignAacOutputTsOffset(tsOffsetSec) {
  const raw = Number(tsOffsetSec) || 0;
  if (!(raw > 0)) return 0;
  const rawTicks = Math.round(raw * 90000);
  if (rawTicks <= AAC_PRIME_TICKS_90K) return 0;
  // Floor AAC priming packet PTS (rawTicks - 1920) to a multiple of 9 ticks (exact 100us grid in AV_TIME_BASE).
  // Avoids 1us AV_ROUND_NEAR_INF vs mpv truncation mismatch on pkt0_pts % 9 >= 5 that makes FFmpeg hls_read_seek
  // return EPERM on seek-to-0 and causes libmpv to lock a forward cache window as bof=1.
  const alignedPkt0Ticks = Math.floor((rawTicks - AAC_PRIME_TICKS_90K) / 9) * 9;
  const alignedOffTicks = alignedPkt0Ticks + AAC_PRIME_TICKS_90K;
  return Math.round((alignedOffTicks * 1e6) / 90000) / 1e6;
}

function computeAacSegmentTiming(winStart, winDur, baseStartTime = 0, isFirstSeg = false, isLast = false) {
  const start = Math.max(0, Number(winStart) || 0);
  const dur = Math.max(0.04, Number(winDur) || 0);
  const base = Math.max(0, Number(baseStartTime) || 0);
  if (isFirstSeg && start === 0) {
    if (base > AAC_PRIME_SEC + 0.0005 && base <= 0.5) {
      const padSamples = Math.max(0, Math.round((base - AAC_PRIME_SEC) * AAC_SAMPLE_RATE));
      const padSec = padSamples / AAC_SAMPLE_RATE;
      const totalWindowDur = dur + padSec;
      return {
        tsOffSec: Math.round((AAC_PRIME_TICKS_90K * 1e6) / 90000) / 1e6,
        padSamples,
        padSec,
        trimDur: isLast ? totalWindowDur : aacNonOverlappingTrimSec(totalWindowDur),
      };
    }
    if (base <= AAC_PRIME_SEC + 0.0005) {
      const clampedShift = Math.max(0, AAC_PRIME_SEC - base);
      const availDur = Math.max(0.04, dur - clampedShift);
      return {
        tsOffSec: 0,
        padSamples: 0,
        padSec: 0,
        trimDur: isLast ? dur : aacNonOverlappingTrimSec(availDur),
      };
    }
  }
  return {
    tsOffSec: alignAacOutputTsOffset(start + base),
    padSamples: 0,
    padSec: 0,
    trimDur: isLast ? dur : aacNonOverlappingTrimSec(dur),
  };
}

function makeSilenceSegment(tsOffsetSec, durSec, channels = 2, opts = null) {
  const ch = channels >= 6 ? 6 : 2;
  const timing = (opts && Number.isFinite(opts.winStart))
    ? computeAacSegmentTiming(opts.winStart, durSec, opts.baseStartTime || 0, Boolean(opts.isFirstSeg), Boolean(opts.isLast))
    : {
        tsOffSec: alignAacOutputTsOffset(tsOffsetSec),
        trimDur: opts?.isLast ? Math.max(0.04, Number(durSec) || 0) : aacNonOverlappingTrimSec(durSec),
      };
  const key = timing.tsOffSec.toFixed(6) + '_' + timing.trimDur.toFixed(4) + '_' + ch;
  if (silentCache.has(key)) return silentCache.get(key);
  const p = runProc(FFMPEG, [
    '-hide_banner', '-loglevel', 'error',
    '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=' + (ch === 6 ? '5.1' : 'stereo'),
    '-t', timing.trimDur.toFixed(4),
    '-c:a', 'aac', '-b:a', ch === 6 ? '384k' : '64k', '-ac', String(ch),
    '-output_ts_offset', timing.tsOffSec.toFixed(6),
    '-muxdelay', '0', '-muxpreload', '0',
    '-f', 'mpegts', 'pipe:1',
  ], { timeout: 15000, binary: true, expectTs: true, priority: 'high' });
  silentCache.set(key, p);
  p.catch(() => {
    if (silentCache.get(key) === p) silentCache.delete(key);
  });
  if (silentCache.size > 20) {
    const first = silentCache.keys().next().value;
    silentCache.delete(first);
  }
  return p;
}

function cachedBuild(file, kind, fn, priority = 'high') {
  if (pendingSegs.has(file)) return pendingSegs.get(file);
  const readValidCached = async () => {
    try {
      const st = await fs.promises.stat(file);
      if (st.size > 0) {
        if ((kind !== 'v' && kind !== 'a') || await isMpegTsFileAsync(file)) {
          return await fs.promises.readFile(file);
        }
        await fs.promises.unlink(file).catch(() => {});
      }
    } catch {}
    return null;
  };
  const p = (async () => {
    const fastHit = await readValidCached();
    if (fastHit) return fastHit;
    const release = await acquireSlot(kind, priority);
    try {
      const hitAfterSlot = await readValidCached();
      if (hitAfterSlot) return hitAfterSlot;
      const buf = await fn();
      if (buf && buf.noStore === true && Buffer.isBuffer(buf.buf)) return buf;
      if (buf && buf.length > 0) {
        if ((kind === 'v' || kind === 'a') && !isMpegTsBuffer(buf)) throw new Error('invalid MPEG-TS segment output');
        const tmp = file + '.tmp.' + Math.random().toString(36).slice(2, 6);
        await fs.promises.writeFile(tmp, buf);
        await safeReplaceFileAsync(tmp, file);
      }
      return buf;
    } finally {
      release();
    }
  })();
  pendingSegs.set(file, p);
  p.finally(() => {
    if (pendingSegs.get(file) === p) pendingSegs.delete(file);
  }).catch(() => {});
  return p;
}

function segWindow(session, n) {
  if (!session) return null;
  if (session.hls) {
    const item = session.hls.segs?.[n];
    if (!item) return null;
    return { start: item.start, dur: item.dur, end: item.end, hlsItem: item };
  }
  if (!session.info) return null;
  const total = Math.max(1, Math.ceil((session.info.duration || SEG) / SEG));
  if (n < 0 || n >= total) return null;
  const start = n * SEG;
  const dur = n === total - 1 ? Math.max(0.2, (session.info.duration || SEG) - start) : SEG;
  return { start, dur, end: start + dur, hlsItem: null };
}

function segCount(session) {
  if (!session) return 0;
  if (session.hls) return Array.isArray(session.hls.segs) ? session.hls.segs.length : 0;
  if (!session.info) return 0;
  return Math.max(1, Math.ceil((session.info.duration || SEG) / SEG));
}

// ---------- Rolling Lossless -c:v copy Worker for Direct MP4/MKV ----------
function csvFields(line) {
  const fields = [];
  let value = '', quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (quoted && line[i + 1] === '"') { value += '"'; i++; }
      else quoted = !quoted;
    } else if (ch === ',' && !quoted) {
      fields.push(value); value = '';
    } else value += ch;
  }
  fields.push(value);
  return fields;
}

function normalizeCodec(codec) {
  const c = String(codec || '').toLowerCase();
  return c === 'h265' ? 'hevc' : (c === 'avc' ? 'h264' : c);
}

async function probeLocalSegment(filePath) {
  const raw = await runProc(FFPROBE, [
    '-v', 'error', '-show_entries',
    'format=start_time,duration:stream=codec_type,codec_name,start_time,duration',
    '-of', 'json', filePath,
  ], { timeout: 6000, maxBytes: 1024 * 1024, priority: 'high' });
  const j = JSON.parse(raw || '{}');
  const v = (Array.isArray(j.streams) ? j.streams : []).find((s) => s.codec_type === 'video');
  if (!v) throw new Error('segment has no video stream');
  const start = Number.isFinite(Number(v.start_time)) ? Number(v.start_time) : Number(j.format?.start_time) || 0;
  const streamDur = Number(v.duration) || 0;
  const formatDur = Number(j.format?.duration) || 0;
  const dur = streamDur > 0 ? streamDur : formatDur;
  if (!(dur > 0)) throw new Error('segment duration unavailable');
  return { start, end: start + dur, dur, codec: normalizeCodec(v.codec_name) };
}

async function probeAudioChannelCount(url, headers, audioIndex = 0, opts = {}) {
  try {
    const raw = await runProc(FFPROBE, [
      '-v', 'error', ...buildFfprobeHeaderArgs(url, headers),
      '-select_streams', 'a:' + audioIndex, '-show_entries', 'stream=channels',
      '-of', 'default=noprint_wrappers=1:nokey=1', url,
    ], { timeout: 8000, maxBytes: 1024 * 1024, session: opts?.session || null, priority: opts?.priority || 'high' });
    return Number(String(raw).trim().split(/\s+/)[0]) || 0;
  } catch { return 0; }
}

function prunePlayedSegments(session, n, keepBack = (isLowMemAndroid() ? 6 : 24), keepAhead = 14) {
  if (!session || !Number.isInteger(n) || n < 0) return;
  const prevPlayhead = Number.isInteger(session._lastPrunedPlayhead) ? session._lastPrunedPlayhead : -1;
  const jumpedBack = prevPlayhead >= 0 && (prevPlayhead - n) > keepBack;
  if (!jumpedBack && n <= prevPlayhead) return;
  const now = Date.now();
  if (session._pruneInFlight) return;
  if (!jumpedBack && prevPlayhead >= 0 && (now - (session._lastPruneAt || 0) < 1500) && (n - prevPlayhead) < 2) {
    return;
  }
  session._lastPrunedPlayhead = n;
  session._lastPruneAt = now;
  session._pruneInFlight = true;
  const dir = path.join(CACHE_ROOT, session.id);
  const low = Math.max(0, n - keepBack);
  const high = n + keepAhead;
  const inFlight = session._vidInFlight instanceof Map ? session._vidInFlight : null;
  const segRe = /^(v|o\d+_|d\d+_)(\d+)\.ts$/;
  fs.promises.readdir(dir).then(async (names) => {
    const unlinks = [];
    for (const name of names) {
      if (name.startsWith('rv_')) continue;
      const m = segRe.exec(name);
      if (!m) continue;
      const prefix = m[1];
      const index = Number(m[2]);
      if (prefix === 'v' && inFlight?.has(index)) continue;
      if (index >= low && index <= high) continue;
      unlinks.push(fs.promises.unlink(path.join(dir, name)).catch(() => {}));
      if (prefix === 'v' && index < n - keepBack - 2) session.videoSegMeta?.delete(index);
    }
    if (unlinks.length) await Promise.all(unlinks);
  }).catch(() => {}).finally(() => {
    session._pruneInFlight = false;
  });
}

function killRollingWorker(worker) {
  if (!worker) return;
  worker.killed = true;
  worker.stopRequested = true;
  clearInterval(worker.pollTimer);
  clearInterval(worker.governorTimer);
  clearTimeout(worker.stopFallback);
  if (worker.proc) globalActiveProcs.delete(worker.proc);
  try { worker.proc.kill('SIGKILL'); } catch {}
}

function stopRollingWorker(session) {
  const worker = session.rolling;
  if (!worker || worker.done) return;
  killRollingWorker(worker);
  if (session.rolling === worker) session.rolling = null;
}

function abortMuxSession(session, reason = 'aborted') {
  if (!session) return false;
  session._aborted = true;
  session._abortGen = (session._abortGen || 0) + 1;
  stopRollingWorker(session);
  cancelQueuedProcsForSession(session);
  if (session._activeProcs instanceof Set) {
    for (const p of [...session._activeProcs]) {
      try { p.kill('SIGKILL'); } catch {}
    }
    session._activeProcs.clear();
  }
  return true;
}

function abortStaleMuxSessions({ excludeId = null, idleMs = 12000 } = {}) {
  const now = Date.now();
  let aborted = 0;
  for (const [id, s] of sessions.entries()) {
    if (!s || (excludeId && id === excludeId)) continue;
    const lastAct = Math.max(s.lastAccess || 0, s._lastVideoServedOkAt || 0, s._lastDubReqAt || 0);
    if (idleMs <= 0 || (now - lastAct) >= idleMs) {
      const hasWork = Boolean(s.rolling && !s.rolling.done)
        || Boolean(s._activeProcs && s._activeProcs.size > 0)
        || !s._aborted;
      if (hasWork && abortMuxSession(s, idleMs <= 0 ? 'superseded' : 'stale')) {
        aborted++;
      }
    }
  }
  return aborted;
}

function replaceWorkerWithRetry(session, worker, retrySpec = worker?.retrySpec) {
  if (!worker) return null;
  worker.retrySpec = null;
  killRollingWorker(worker);
  if (session.rolling === worker) session.rolling = null;
  if (!retrySpec || retrySpec.retryCount > 1 || session._disposed) return null;
  return startRollingVideoCopy(session, worker.nextLogicalSeg, retrySpec).catch(() => null);
}

function invalidateDiscontinuousAhead(session, logicalIdx, meta, runId) {
  const total = segCount(session);
  const inFlight = session._vidInFlight instanceof Map ? session._vidInFlight : null;
  for (let k = logicalIdx + 1; k < total; k++) {
    const km = session.videoSegMeta.get(k);
    const kf = segFile(session, 'v' + k + '.ts');
    const existsOnDisk = fs.existsSync(kf);
    if (!km && !existsOnDisk) break;
    if (km && km.runId === runId) break;
    if (k === logicalIdx + 1 && km && Math.abs(km.start - meta.end) <= 0.6) break;
    if (inFlight?.has(k)) continue;
    try { if (existsOnDisk) fs.unlinkSync(kf); } catch {}
    session.videoSegMeta.delete(k);
  }
}

function shouldStopRolling(session, worker) {
  const inFlight = session._vidInFlight instanceof Map ? [...session._vidInFlight.keys()] : [];
  if (inFlight.some((seg) => seg >= worker.nextLogicalSeg || seg > worker.highestLogicalSeg)) return false;
  const served = Number.isInteger(session.lastServedVideoSeg) ? session.lastServedVideoSeg : worker.startSeg;
  const playhead = Math.max(served, ...inFlight, worker.startSeg);
  prunePlayedSegments(session, playhead);
  const highest = worker.highestLogicalSeg;
  return highest - served >= ROLLING_AHEAD_STOP_SEGS
    || dirSize(path.join(CACHE_ROOT, session.id)) > getMuxCacheLimits().rollingDirStopBytes
    || (Date.now() - session.lastAccess > ROLLING_IDLE_STOP_MS);
}

// A failover replaces session.video. Work started on the previous source must not be cached or served afterwards.
async function assertSameVideoSource(session, gen) {
  if (session._failoverPromise) await session._failoverPromise.catch(() => {});
  if (gen !== (session._videoGen || 0)) throw new Error('video source changed during segment build');
}

function startRollingVideoCopy(session, startSeg, opts = {}) {
  const active = session.rolling;
  if (active && !active.done && !active.failed && !active.killed && startSeg >= active.startSeg && startSeg <= active.highestLogicalSeg + 8) return Promise.resolve(active);
  // Spawning is asynchronous, so session.rolling does not yet show a start that is still being prepared.
  const pending = session._rollingStart;
  if (pending && startSeg >= pending.startSeg && startSeg <= pending.startSeg + 8) return pending.promise;
  const entry = { startSeg, promise: null };
  session._rollingStart = entry;
  entry.promise = spawnRollingWorker(session, startSeg, opts, entry).finally(() => {
    if (session._rollingStart === entry) session._rollingStart = null;
  });
  return entry.promise;
}

async function spawnRollingWorker(session, startSeg, opts, entry) {
  const active = session.rolling;
  if (active && !active.done) stopRollingWorker(session);

  // Do not interrupt workers that still have a request or video segment waiting on them.
  const others = [...sessions.values()].filter((s) => s !== session && s.rolling && !s.rolling.done && !s.rolling.killed);
  for (const other of others) {
    const hasWaiters = (other._activeReqs || 0) > 0 || (other._vidInFlight instanceof Map && other._vidInFlight.size > 0);
    if (!hasWaiters) stopRollingWorker(other);
  }
  const total = segCount(session);
  if (startSeg >= total) return null;

  const dir = path.join(CACHE_ROOT, session.id);
  fs.mkdirSync(dir, { recursive: true });
  const runId = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const pattern = path.join(dir, 'rv_' + runId + '_%d.ts');
  const csvPath = path.join(dir, 'rv_' + runId + '.csv');
  const prevMeta = startSeg > 0 ? session.videoSegMeta.get(startSeg - 1) : null;
  const target = prevMeta ? prevMeta.end : startSeg * SEG;
  const defaultSeek = prevMeta ? (prevMeta.end + 0.015) : target;
  const seekStart = Number.isFinite(opts.seekStart) ? Math.max(0, opts.seekStart) : defaultSeek;
  const codec = normalizeCodec(session.info.vcodec);
  const bsf = codec === 'hevc' ? ['-bsf:v', 'hevc_mp4toannexb'] : (codec === 'h264' ? ['-bsf:v', 'h264_mp4toannexb'] : []);
  const pre = ['-ss', seekStart.toFixed(3), '-readrate', '2.5', '-readrate_initial_burst', '45'];
  const video = session.video;
  const source = video.mediaUrl || video.url;
  const input = buildFfmpegInputArgs(source, video.headers, pre);
  const segmentArgs = opts.splitOffset
    ? ['-segment_times', Array.from({ length: Math.max(1, Math.ceil((session.info.duration - seekStart) / SEG)) }, (_, i) => (seekStart + opts.splitOffset + i * SEG).toFixed(3)).join(',')]
    : ['-segment_time', String(SEG)];
  const args = [
    '-hide_banner', '-loglevel', 'error', ...input,
    '-map', '0:v:' + (session.info.vIdx || 0), '-an', '-sn', '-dn',
    '-c:v', 'copy', ...bsf, '-copyts',
    '-f', 'segment', '-segment_start_number', '0', ...segmentArgs,
    '-segment_format', 'mpegts', '-segment_list', csvPath, '-segment_list_type', 'csv',
    '-muxdelay', '0', '-muxpreload', '0', pattern,
  ];
  let safeArgs;
  try { safeArgs = await rewriteProcMediaArgs(FFMPEG, args); }
  catch (e) { return null; }
  if (session._disposed || session._aborted) return null;
  if (session.video !== video || !session.info) return null;
  // A newer start for another position replaced this one while it was being prepared: spawn only theirs.
  if (session._rollingStart && session._rollingStart !== entry) return session._rollingStart.promise;
  if (session.rolling && !session.rolling.done && !session.rolling.killed) return session.rolling;
  let proc;
  try { proc = spawn(FFMPEG, safeArgs, { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] }); }
  catch (e) { return null; }
  globalActiveProcs.add(proc);
  const worker = {
    runId, startSeg, endSeg: total, proc, done: false, failed: false, killed: false,
    stopRequested: false, err: '', csvPath, processedCsvRows: 0, nextLogicalSeg: startSeg,
    highestLogicalSeg: startSeg - 1, retryCount: opts.retryCount || 0, target,
    rowQueue: Promise.resolve(), polling: false, retrySpec: null,
    fileFor: (row) => path.join(dir, 'rv_' + runId + '_' + row + '.ts'),
  };
  let err = '';
  const runWasFirst = () => worker.processedCsvRows === 0;

  async function processCsvRows() {
    if (worker.polling || worker.killed) return;
    worker.polling = true;
    try {
      let text = '';
      try { text = fs.readFileSync(csvPath, 'utf8'); } catch {}
      const lines = text.split(/\r?\n/);
      while (worker.processedCsvRows < lines.length - 1 && !worker.killed) {
        const rowIndex = worker.processedCsvRows;
        const line = lines[rowIndex];
        if (!line) { worker.processedCsvRows++; continue; }
        const fields = csvFields(line);
        const fieldPath = fields[0];
        const filePath = path.isAbsolute(fieldPath) ? fieldPath : path.join(dir, fieldPath);
        const safeBase = path.basename(filePath);
        if (!safeBase.startsWith('rv_' + runId + '_') || !safeBase.endsWith('.ts')) {
          worker.processedCsvRows++;
          continue;
        }
        if (!fs.existsSync(filePath)) break;
        let fileSize = 0;
        try { fileSize = fs.statSync(filePath).size; } catch {}
        if (fileSize < 188) {
          // FFmpeg -ss <T> -copyts -f segment can emit an empty 0-byte stub row (0.000,0.000) before the real seeked segment.
          try { fs.unlinkSync(filePath); } catch {}
          worker.processedCsvRows++;
          continue;
        }
        let meta;
        try {
          // Always trust ffprobe's real timestamps over FFmpeg segment CSV fields (which can report 0.000..seekT on seeked -copyts streams).
          meta = await probeLocalSegment(filePath);
        } catch {
          worker.failed = true;
          worker.retrySpec = worker.retryCount < 1 ? { seekStart: Math.max(0, worker.target - 1.5), retryCount: worker.retryCount + 1 } : null;
          replaceWorkerWithRetry(session, worker);
          break;
        }
        if (worker.killed) break;
        if (!isMpegTsFile(filePath)) {
          try { fs.unlinkSync(filePath); } catch {}
          worker.processedCsvRows++;
          continue;
        }
        const firstEligible = worker.nextLogicalSeg === startSeg;
        if (firstEligible && prevMeta) {
          if (meta.start < prevMeta.end - 0.5 && meta.end <= prevMeta.end + 0.35) {
            try { fs.unlinkSync(filePath); } catch {}
            worker.processedCsvRows++;
            continue;
          }
          if (meta.start < prevMeta.end - 0.5 && meta.end > prevMeta.end + 0.35) {
            if (worker.retryCount < 1) worker.retrySpec = {
              seekStart: Math.max(0, meta.start),
              splitOffset: Math.max(0.1, prevMeta.end - meta.start - 0.02),
              retryCount: worker.retryCount + 1,
            };
            replaceWorkerWithRetry(session, worker);
            break;
          }
          if (meta.start > prevMeta.end + 0.5) {
            if (worker.retryCount < 1) {
              const seekStart = Math.max(0, prevMeta.end - 1.5);
              worker.retrySpec = { seekStart, splitOffset: Math.max(0.1, prevMeta.end - seekStart - 0.02), retryCount: worker.retryCount + 1 };
            }
            replaceWorkerWithRetry(session, worker);
            break;
          }
        } else if (firstEligible) {
          const randomTarget = startSeg * SEG;
          if (meta.end <= randomTarget - 0.5 || (opts.dropBeforeRandomTarget && meta.start < randomTarget - 3.0 && meta.end <= randomTarget + 1.5)) {
            try { fs.unlinkSync(filePath); } catch {}
            worker.processedCsvRows++;
            continue;
          }
          if (meta.start < randomTarget - 3.0 && meta.dur > SEG + 4.0 && worker.retryCount < 1) {
            worker.retrySpec = {
              seekStart: Math.max(0, meta.start),
              splitOffset: Math.max(0.1, randomTarget - meta.start - 0.5),
              dropBeforeRandomTarget: true,
              retryCount: worker.retryCount + 1,
            };
            replaceWorkerWithRetry(session, worker);
            break;
          }
          if (meta.start > randomTarget + 1.5) {
            if (worker.retryCount < 1) worker.retrySpec = { seekStart: Math.max(0, randomTarget - 1.5), retryCount: worker.retryCount + 1 };
            replaceWorkerWithRetry(session, worker);
            break;
          }
        }
        const logicalIdx = worker.nextLogicalSeg;
        if (worker.killed) break;
        const expected = normalizeCodec(session.info.vcodec);
        if (expected && meta.codec && expected !== meta.codec) {
          worker.failed = true;
          stopRollingWorker(session);
          break;
        }
        const isLast = logicalIdx >= total - 1 || meta.end >= session.info.duration - 0.25;
        if (meta.dur < 1.5 && !isLast) {
          worker.failed = true;
          stopRollingWorker(session);
          break;
        }
        const prior = session.videoSegMeta.get(logicalIdx - 1);
        if (prior && Math.abs(meta.start - prior.end) > 0.6) {
          if (worker.retryCount < 1) {
            const seekStart = Math.max(0, prior.end - 1.5);
            worker.retrySpec = { seekStart, splitOffset: Math.max(0.1, prior.end - seekStart - 0.02), retryCount: worker.retryCount + 1 };
          }
          replaceWorkerWithRetry(session, worker);
          break;
        }
        const dst = segFile(session, 'v' + logicalIdx + '.ts');
        try {
          const moved = await safeReplaceFileAsync(filePath, dst);
          if (!moved) {
            worker.failed = true;
            break;
          }
        } catch {
          worker.failed = true;
          break;
        }
        session.videoSegMeta.set(logicalIdx, { ...meta, runId });
        invalidateDiscontinuousAhead(session, logicalIdx, meta, runId);
        worker.highestLogicalSeg = Math.max(worker.highestLogicalSeg, logicalIdx);
        worker.nextLogicalSeg = logicalIdx + 1;
        worker.processedCsvRows++;
        if (shouldStopRolling(session, worker)) {
          stopRollingWorker(session);
          break;
        }
      }
    } finally {
      worker.polling = false;
    }
  }

  proc.stderr.on('data', (d) => {
    err += String(d);
    if (err.length > 4000) err = err.slice(-2000);
  });
  proc.on('error', (e) => {
    globalActiveProcs.delete(proc);
    clearInterval(worker.pollTimer);
    clearInterval(worker.governorTimer);
    clearTimeout(worker.stopFallback);
    worker.failed = true;
    worker.done = true;
    worker.err = e.message;
    if (session.rolling === worker) session.rolling = null;
  });
  worker.pollTimer = setInterval(() => {
    worker.rowQueue = worker.rowQueue.then(processCsvRows).catch(() => {});
  }, 200);
  worker.pollTimer.unref?.();
  worker.governorTimer = setInterval(() => {
    if (!worker.done && !worker.killed && shouldStopRolling(session, worker)) stopRollingWorker(session);
  }, 15000);
  worker.governorTimer.unref?.();
  proc.on('close', async (code) => {
    globalActiveProcs.delete(proc);
    clearInterval(worker.pollTimer);
    clearInterval(worker.governorTimer);
    clearTimeout(worker.stopFallback);
    worker.err = err;
    if (!worker.killed) {
      worker.rowQueue = worker.rowQueue.then(processCsvRows).catch(() => {});
      await worker.rowQueue;
      if (!worker.stopRequested && code !== 0) worker.failed = true;
    }
    worker.done = true;
    // CSV rows are the only proof that FFmpeg closed a segment. Never expose unlisted or killed-run files.
    try {
      for (const name of fs.readdirSync(dir)) {
        if (name.startsWith('rv_' + runId + '_') && name.endsWith('.ts')) {
          try { fs.unlinkSync(path.join(dir, name)); } catch {}
        }
      }
      try { fs.unlinkSync(csvPath); } catch {}
    } catch {}
    if (session.rolling === worker) session.rolling = null;
  });
  session.rolling = worker;
  return worker;
}

function getWorkerFrontier(worker) {
  return worker ? worker.highestLogicalSeg : -1;
}

async function waitForRollingSegment(session, n, timeoutMs = 45000) {
  const dst = segFile(session, 'v' + n + '.ts');
  const tryReadDst = async () => {
    try {
      const st = await fs.promises.stat(dst);
      if (st.size > 0) return await fs.promises.readFile(dst);
    } catch {}
    return null;
  };
  const initialBuf = await tryReadDst();
  if (initialBuf) return { buf: initialBuf, preempted: false, stalled: false };
  let worker = session.rolling;
  const frontier = getWorkerFrontier(worker);
  const covered = worker && !worker.killed && n >= worker.startSeg;
  const tooFarAhead = worker && n > Math.max(worker.startSeg + 8, frontier + 8);
  if (!covered || tooFarAhead || worker.done || worker.failed) worker = await startRollingVideoCopy(session, n);
  if (!worker) return { buf: null, preempted: false, stalled: false };
  const gen = session._videoGen || 0;
  // A newer request for another position may own the worker that was started.
  const startCovers = (start) => n >= start && n <= start + 8;
  if (n < worker.startSeg || n > Math.max(worker.startSeg + 8, getWorkerFrontier(worker) + 8)) {
    return { buf: null, preempted: true, stalled: false };
  }
  const deadline = Date.now() + timeoutMs;
  let restartAttempted = false;
  const dir = path.join(CACHE_ROOT, session.id);
  let lastBytes = -1;
  let lastProgressAt = Date.now();
  while (Date.now() < deadline) {
    const readyBuf = await tryReadDst();
    if (readyBuf) return { buf: readyBuf, preempted: false, stalled: false };
    try {
      let curBytes = 0;
      const prefix = 'rv_' + worker.runId + '_';
      const names = await fs.promises.readdir(dir);
      for (const fn of names) {
        if (!fn.startsWith(prefix)) continue;
        try { curBytes += (await fs.promises.stat(path.join(dir, fn))).size; } catch {}
      }
      if (curBytes !== lastBytes) {
        lastBytes = curBytes;
        lastProgressAt = Date.now();
      } else if (Date.now() - lastProgressAt > (curBytes === 0 ? 15000 : 10000)) {
        worker.stalled = true;
        stopRollingWorker(session);
        return { buf: null, preempted: false, stalled: true };
      }
    } catch {}
    if (worker.done || worker.failed || worker.killed) {
      if (gen !== (session._videoGen || 0)) break;
      const rep = session.rolling;
      if (rep && rep !== worker && !rep.done && !rep.failed && !rep.killed) {
        const repFrontier = getWorkerFrontier(rep);
        const repCovers = n >= rep.startSeg && n <= Math.max(rep.startSeg + 8, repFrontier + 8);
        if (repCovers) { worker = rep; lastBytes = -1; lastProgressAt = Date.now(); continue; }
        return { buf: null, preempted: true, stalled: false };
      }
      if (session._rollingStart && !startCovers(session._rollingStart.startSeg)) return { buf: null, preempted: true, stalled: false };
      if (!restartAttempted && !worker.stalled && !session._disposed) {
        restartAttempted = true;
        const replacement = await startRollingVideoCopy(session, n);
        if (replacement) { worker = replacement; lastBytes = -1; lastProgressAt = Date.now(); continue; }
      }
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 80));
  }
  return { buf: null, preempted: false, stalled: true };
}

async function buildSingleVideoSegmentCopy(session, n) {
  const win = segWindow(session, n);
  if (!win) throw new Error('bad video segment');
  const expectedCodec = normalizeCodec(session.info?.vcodec);
  const gen = session._videoGen || 0;
  const prevMeta = n > 0 ? session.videoSegMeta.get(n - 1) : null;
  const startAt = prevMeta ? prevMeta.end : win.start;
  const seekAt = prevMeta ? (prevMeta.end + 0.015) : win.start;
  const bsf = expectedCodec === 'hevc'
    ? ['-bsf:v', 'hevc_mp4toannexb']
    : (expectedCodec === 'h264' ? ['-bsf:v', 'h264_mp4toannexb'] : []);
  const pre = seekAt > 0 ? ['-ss', seekAt.toFixed(3)] : [];
  const vidSrcUrl = session.video.mediaUrl || session.video.url;
  const input = buildFfmpegInputArgs(vidSrcUrl, session.video.headers, pre);
  const buf = await runProc(FFMPEG, [
    '-hide_banner', '-loglevel', 'error',
    ...input,
    '-to', (startAt + Math.max(SEG, win.end - startAt) - 0.05).toFixed(3),
    '-map', '0:v:' + (session.info?.vIdx || 0), '-an', '-sn', '-dn',
    '-c:v', 'copy',
    ...bsf,
    '-copyts',
    '-muxdelay', '0', '-muxpreload', '0',
    '-f', 'mpegts', 'pipe:1',
  ], { timeout: 25000, binary: true, expectTs: true, session, priority: 'high' });
  await assertSameVideoSource(session, gen);
  const temp = segFile(session, 'v' + n + '.validate-' + process.pid + '-' + Date.now() + '.ts');
  try {
    fs.writeFileSync(temp, buf);
    const meta = await probeLocalSegment(temp);
    await assertSameVideoSource(session, gen);
    const isLast = n >= segCount(session) - 1;
    if (meta.codec !== expectedCodec) throw new Error('single-copy codec mismatch');
    if (meta.dur < 1.5 && !isLast) throw new Error('single-copy segment is too short');
    if (prevMeta && Math.abs(meta.start - prevMeta.end) > 0.6) throw new Error('single-copy segment is not contiguous');
    if (!prevMeta && !(meta.end > win.start - 0.5 && meta.start <= win.start + 1.5)) throw new Error('single-copy random seek landed outside target window');
    session.videoSegMeta.set(n, { ...meta, runId: 'single-copy' });
    invalidateDiscontinuousAhead(session, n, meta, 'single-copy');
  } finally {
    try { fs.unlinkSync(temp); } catch {}
  }
  return buf;
}

async function buildVideoSegmentFallbackTranscode(session, n) {
  const win = segWindow(session, n);
  if (!win) throw new Error('bad video segment');
  const gen = session._videoGen || 0;
  const encArgs = await getFallbackVideoEncoderArgs();
  const vidSrcUrl = session.video.mediaUrl || session.video.url;
  const input = buildFfmpegInputArgs(vidSrcUrl, session.video.headers, ['-ss', win.start.toFixed(3)]);
  const tsOff = win.start + (session.info?.startTime || 0);
  const alignedVidOff = Math.floor(Math.round(Math.max(0, tsOff) * 90000) / 9) * 9 / 90000;
  const buf = await runProc(FFMPEG, [
    '-hide_banner', '-loglevel', 'error',
    ...input,
    '-t', win.dur.toFixed(3),
    '-map', '0:v:' + (session.info?.vIdx || 0), '-an', '-sn', '-dn',
    '-vf', "scale='min(1920,iw)':-2",
    ...encArgs,
    '-pix_fmt', 'yuv420p',
    '-g', '48',
    '-output_ts_offset', alignedVidOff.toFixed(6),
    '-muxdelay', '0', '-muxpreload', '0',
    '-f', 'mpegts', 'pipe:1',
  ], { timeout: 120000, binary: true, expectTs: true, session, priority: 'high' });
  await assertSameVideoSource(session, gen);
  return buf;
}

async function validateSequentialCachedVideo(session, n, file) {
  if (n <= 0 || session.lastServedVideoSeg !== n - 1) return;
  const prev = session.videoSegMeta.get(n - 1);
  if (!prev) return;
  let meta = session.videoSegMeta.get(n);
  if (fs.existsSync(file) && !meta) {
    try {
      meta = await probeLocalSegment(file);
      session.videoSegMeta.set(n, { ...meta, runId: 'cache-probe' });
    } catch {}
  }
  if (meta && (normalizeCodec(meta.codec) !== normalizeCodec(session.info?.vcodec) || Math.abs(meta.start - prev.end) > 0.6)) {
    try { fs.unlinkSync(file); } catch {}
    session.videoSegMeta.delete(n);
  }
}

async function buildVideoSegmentRequest(session, n, opts = {}) {
  session.lastAccess = Date.now();
  const win = segWindow(session, n);
  if (!win) throw new Error('segment out of range');
  const file = segFile(session, 'v' + n + '.ts');
  if (!session.hls && fs.existsSync(file) && !isMpegTsFile(file)) {
    try { fs.unlinkSync(file); } catch {}
    session.videoSegMeta.delete(n);
  }
  if (!session.hls) await validateSequentialCachedVideo(session, n, file);

  if (session.hls) {
    const reqPriority = opts.warmup ? 'normal' : 'high';
    const curBuf = await fetchHlsVideoSegment(session, n, { priority: reqPriority });
    if (!opts.warmup && !session._aborted && curBuf && curBuf.length > 0) {
      const hlsPrefetch = isLowMemAndroid() ? 1 : 2;
      for (let k = 1; k <= hlsPrefetch; k++) {
        if (n + k < segCount(session)) {
          const pf = segFile(session, 'v' + (n + k) + '.ts');
          if (!fs.existsSync(pf)) fetchHlsVideoSegment(session, n + k, { priority: 'normal' }).catch(() => {});
        }
      }
    }
    return curBuf;
  }

  // Direct MP4/MKV: prefer lossless -c:v copy rolling worker for H.264/HEVC
  const isCopyCodec = session.info?.vcodec === 'h264' || session.info?.vcodec === 'hevc' || session.info?.vcodec === 'h265';
  const canCopy = !session.copyDisabled && isCopyCodec;
  if (canCopy) {
    const waitRes = await waitForRollingSegment(session, n, 45000);
    if (waitRes?.buf && waitRes.buf.length > 0) return waitRes.buf;
    // Background v0 warmup preempted by an immediate seek must exit quietly without killing the seek worker or disabling copy.
    if (opts.warmup && waitRes?.preempted) return null;
    // Retry lossless single-segment copy before ever considering transcode (including n === 0).
    const singleBuf = (waitRes?.stalled && n === 0)
      ? null
      : await cachedBuild(file, 'v', () => buildSingleVideoSegmentCopy(session, n)).catch(() => null);
    if (singleBuf && singleBuf.length > 512) return singleBuf;
    if (opts.warmup) return null;
    // Never switch codecs mid-stream once lossless copy has produced any segment, or for n > 0 / preempted seeks.
    const hasVideoFallbacks = Array.isArray(session.videoFallbacks) && session.videoFallbacks.length > 0;
    if (n > 0 || session.videoSegMeta.size > 0 || waitRes?.preempted || (hasVideoFallbacks && canCopy)) {
      // A request replaced by a newer one says nothing about the source's health; do not fail over for it.
      throw Object.assign(new Error('video copy timeout for v' + n + '.ts'), { preempted: Boolean(waitRes?.preempted) });
    }
    session.copyDisabled = true;
    if (session.rolling && !session.rolling.done && session.rolling.startSeg === 0) stopRollingWorker(session);
  }
  return cachedBuild(file, 'v', () => buildVideoSegmentFallbackTranscode(session, n));
}

async function getVideoSegment(session, n, opts = {}) {
  if (session?._failoverPromise) {
    await session._failoverPromise.catch(() => {});
  }
  session._vidInFlight = session._vidInFlight || new Map();
  if (session._vidInFlight.has(n)) {
    const existing = session._vidInFlight.get(n);
    if (opts.warmup) return existing;
    return existing.then((buf) => (buf && buf.length > 0 ? buf : getVideoSegment(session, n, {})));
  }
  const idleBeforeReqMs = Date.now() - (session._lastVideoServedOkAt || 0);
  const gen = session._videoGen || 0;
  const promise = buildVideoSegmentRequest(session, n, opts);
  const wrapped = promise.then(
    (buf) => {
      if (!opts.warmup && buf && buf.length > 0) {
        const wasFirst = !session._lastVideoServedOkAt;
        session._lastVideoServedOkAt = Date.now();
        if (wasFirst && isLowMemAndroid() && !session._syncStarted && !session._aborted && !session._disposed) {
          setTimeout(() => { if (!session._disposed && !session._aborted) startAllSyncMeasurements(session); }, 400).unref?.();
        }
      }
      return buf;
    },
    async (err) => {
      if (session._failoverPromise) await session._failoverPromise.catch(() => {});
      // The failure belongs to a source that has since been replaced: retry on the current one.
      if (!opts.warmup && !session._aborted && gen !== (session._videoGen || 0)) {
        return buildVideoSegmentRequest(session, n, opts);
      }
      const hasFallbacks = !opts.warmup
        && !err?.preempted
        && Array.isArray(session.videoFallbacks)
        && session.videoFallbacks.length > 0;
      if (hasFallbacks) {
        // Never drop codec/duration lock once any video segment has been served to the player.
        const isColdStart = session.lastServedVideoSeg === null;
        const fbOpts = isColdStart
          ? {}
          : {
              requireCodec: session.info?.vcodec || 'h264',
              requireDuration: Number(session.info?.duration) || 0,
              prevSegCount: segCount(session),
              forceSegmentWindows: true,
            };
        const switched = await tryFailoverSessionVideo(session, err?.message || 'video segment failure', fbOpts).catch(() => false);
        if (switched) {
          const retryBuf = await buildVideoSegmentRequest(session, n, opts);
          if (retryBuf && retryBuf.length > 0) session._lastVideoServedOkAt = Date.now();
          return retryBuf;
        }
      }
      throw err;
    }
  );
  session._vidInFlight.set(n, wrapped);
  wrapped.finally(() => {
    if (session._vidInFlight.get(n) === wrapped) session._vidInFlight.delete(n);
  }).catch(() => {});
  return wrapped;
}

async function getHlsInitBuf(session, mapUrl, customHeaders = null) {
  if (!mapUrl || !session) return null;
  const cacheHolder = session.hls || session;
  if (!(cacheHolder._initCache instanceof Map)) cacheHolder._initCache = new Map();
  const cached = cacheHolder._initCache.get(mapUrl);
  if (cached) return await cached;
  const p = (async () => {
    const headers = buildFetchHeaders(customHeaders || session.video?.headers);
    const { res: r } = await safeMuxFetch(mapUrl, { headers, signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error('upstream HLS init segment HTTP ' + r.status);
    const buf = Buffer.from(await r.arrayBuffer());
    if (!buf.length) throw new Error('upstream HLS init segment empty');
    return buf;
  })();
  cacheHolder._initCache.set(mapUrl, p);
  p.catch(() => { if (cacheHolder._initCache?.get(mapUrl) === p) cacheHolder._initCache.delete(mapUrl); });
  return await p;
}

function isFmp4MpegTsCopyAllowed(vcodec, hlsCodecs = '') {
  const codec = normalizeCodec(vcodec);
  const hc = String(hlsCodecs || '').toLowerCase();
  if (codec) return codec === 'h264' || codec === 'hevc';
  if (/(?:av01|vp09|vp08|vp9|vp8|\bav1\b)/.test(hc)) return false;
  if (/(?:avc1|hvc1|hev1|h264|h265)/.test(hc)) return true;
  return false;
}

function buildFmp4ToTsArgs(vcodec, hlsCodecs = '', encArgs = null) {
  const codec = normalizeCodec(vcodec);
  if (isFmp4MpegTsCopyAllowed(codec, hlsCodecs)) {
    const bsf = codec === 'hevc' ? ['-bsf:v', 'hevc_mp4toannexb'] : (codec === 'h264' ? ['-bsf:v', 'h264_mp4toannexb'] : []);
    return [
      '-hide_banner', '-loglevel', 'error',
      '-i', 'pipe:0',
      '-map', '0:v:0', '-an', '-sn', '-dn',
      '-c:v', 'copy', ...bsf, '-copyts',
      '-muxdelay', '0', '-muxpreload', '0',
      '-f', 'mpegts', 'pipe:1',
    ];
  }
  const videoEnc = Array.isArray(encArgs) && encArgs.length
    ? encArgs
    : ['-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '22'];
  return [
    '-hide_banner', '-loglevel', 'error',
    '-i', 'pipe:0',
    '-map', '0:v:0', '-an', '-sn', '-dn',
    '-vf', "scale='min(1920,iw)':-2",
    ...videoEnc,
    '-pix_fmt', 'yuv420p',
    '-g', '48',
    '-copyts',
    '-muxdelay', '0', '-muxpreload', '0',
    '-f', 'mpegts', 'pipe:1',
  ];
}

function fetchHlsVideoSegment(session, n, { priority = 'high' } = {}) {
  const win = segWindow(session, n);
  const file = segFile(session, 'v' + n + '.ts');
  const gen = session._videoGen || 0;
  const build = async () => {
    if (session?._aborted) throw new Error('mux session aborted');
    const headers = buildFetchHeaders(session.video.headers);
    const mapUrl = win.hlsItem?.mapUrl || '';
    const initBuf = mapUrl ? await getHlsInitBuf(session, mapUrl) : null;
    let raw = null;
    let lastFetchErr = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const segFetch = await safeMuxFetch(win.hlsItem.url, {
          headers,
          maxBytes: 96 * 1024 * 1024,
          signal: AbortSignal.timeout(25000),
        });
        const r = segFetch.res;
        if (!r.ok) {
          try { await r.body?.cancel(); } catch {}
          const err = new Error('upstream hls seg HTTP ' + r.status);
          if (r.status >= 500 || r.status === 429 || r.status === 408) throw err;
          throw Object.assign(err, { noRetry: true });
        }
        raw = stripCamouflagedTsHeader(Buffer.from(await r.arrayBuffer()));
        break;
      } catch (e) {
        lastFetchErr = e;
        if (e?.noRetry || attempt >= 1) throw e;
        await new Promise((res) => setTimeout(res, 350));
      }
    }
    if (!raw) throw lastFetchErr || new Error('upstream hls seg empty');
    if (initBuf && initBuf.length > 0) {
      const codec = normalizeCodec(session.info?.vcodec);
      const hlsCodecs = session.hls?.bestCodecs || '';
      const copyAllowed = isFmp4MpegTsCopyAllowed(codec, hlsCodecs);
      const encArgs = copyAllowed ? null : await getFallbackVideoEncoderArgs();
      const args = buildFmp4ToTsArgs(codec, hlsCodecs, encArgs);
      return await runProc(FFMPEG, args, {
        timeout: copyAllowed ? 25000 : 120000,
        binary: true,
        inputBuf: Buffer.concat([initBuf, raw]),
        expectTs: true,
        session,
        priority,
      });
    }
    if (session.hls.separateAudio.length > 0) {
      // Upstream already keeps audio separate -> zero FFmpeg overhead!
      if (!isMpegTsBuffer(raw)) throw new Error('upstream HLS segment is not MPEG-TS');
      return raw;
    }
    // Strip muxed audio cleanly with -c:v copy (~15ms, lossless 4K HDR10!)
    try {
      return await runProc(FFMPEG, [
        '-hide_banner', '-loglevel', 'error',
        '-i', 'pipe:0',
        '-map', '0:v:0', '-an', '-sn', '-dn',
        '-c:v', 'copy', '-copyts',
        '-muxdelay', '0', '-muxpreload', '0',
        '-f', 'mpegts', 'pipe:1',
      ], { timeout: 25000, binary: true, inputBuf: raw, expectTs: true, session, priority });
    } catch {
      if (!isMpegTsBuffer(raw)) throw new Error('upstream HLS segment is not MPEG-TS');
      return raw;
    }
  };
  return cachedBuild(file, 'v', async () => {
    const out = await build();
    await assertSameVideoSource(session, gen);
    return out;
  }, priority);
}

// ---------- Original Audio Extraction ----------
async function getOrigAudioSegment(session, trackIdx, n) {
  session.lastAccess = Date.now();
  if (session._failoverPromise) {
    await session._failoverPromise.catch(() => {});
  }
  const win = segWindow(session, n);
  if (!win) throw new Error('segment out of range');
  const isOrigDefault = isDefaultOrigTrack(session, trackIdx);
  const origStartupProbe = !isOrigDefault && n <= 1 && session._masterServedAt
    && (!session._lastVideoServedOkAt || Date.now() - session._masterServedAt < 10000);
  if (origStartupProbe) {
    const aud = session.info?.audios?.[resolveEffectiveOrigTrackIndex(session, trackIdx)] || {};
    const ch = aud._outChannels || (session._supportsAac6Ch && Number(aud.channels) >= 6 ? 6 : 2);
    const isLast = n >= segCount(session) - 1;
    return {
      buf: await makeSilenceSegment(win.start + (session.info?.startTime || 0), win.dur, ch, {
        winStart: win.start, baseStartTime: session.info?.startTime || 0, isFirstSeg: n === 0, isLast,
      }),
      noStore: true,
    };
  }
  const file = segFile(session, 'o' + trackIdx + '_' + n + '.ts');

  const sepAud = session.info?.audios && session.info.audios[resolveEffectiveOrigTrackIndex(session, trackIdx)];
  const maxPrefetch = isLowMemAndroid()
    ? 0
    : ((session.hls || (sepAud && sepAud.url)) ? 2 : 1);
  for (let k = 1; k <= maxPrefetch; k++) {
    if (n + k < segCount(session)) {
      const pf = segFile(session, 'o' + trackIdx + '_' + (n + k) + '.ts');
      if (!fs.existsSync(pf)) buildOrigAudioSegment(session, trackIdx, n + k).catch(() => {});
    }
  }
  return buildOrigAudioSegment(session, trackIdx, n);
}

function pickHlsAudioWindowSegs(segs, winStart, winDur, maxSegs = 4) {
  if (!Array.isArray(segs) || !segs.length) return [];
  const start = Math.max(0, Number(winStart) || 0);
  const dur = Math.max(0.05, Number(winDur) || 0);
  const end = start + dur;
  const limit = Math.max(1, Number(maxSegs) || 4);
  const picked = [];
  let baseMapUrl = null;
  for (const seg of segs) {
    if (!seg || !seg.url) continue;
    const sStart = Number(seg.start);
    const sEnd = Number.isFinite(Number(seg.end)) ? Number(seg.end) : (sStart + (Number(seg.dur) || 0));
    if (!Number.isFinite(sStart) || !Number.isFinite(sEnd) || sEnd <= start + 0.001) continue;
    if (sStart >= end - 0.001) break;
    const segMap = seg.mapUrl || '';
    if (baseMapUrl === null) baseMapUrl = segMap;
    else if (segMap !== baseMapUrl) break;
    picked.push(seg);
    if (picked.length >= limit) break;
  }
  return picked;
}

function shouldAllowOrigAudioFailover(session, trackIdx, n, errMsg, now = Date.now()) {
  if (!session || session._aborted) return false;
  const msg = String(errMsg || '');
  if (/matches no streams/i.test(msg)) return false;
  if (session.defaultDubIndex >= 0 && trackIdx > 0) return false;
  if (session.defaultDubIndex >= 0) {
    const lastDubAct = Math.max(session._lastDubReqAt || 0, session._lastDubServedOkAt || 0);
    if (lastDubAct > 0 && (now - lastDubAct) <= 30000) return false;
  }
  if (isDefaultOrigTrack(session, trackIdx)) return true;
  const dubRecentlyServed = Boolean(session._lastDubServedOkAt && (now - session._lastDubServedOkAt) <= 12000);
  return n >= 2 && !dubRecentlyServed;
}

function computeHasOrigAudio(sepAuds, probed) {
  return Boolean(
    (sepAuds && sepAuds.length)
    || !probed
    || (Array.isArray(probed.audios) && probed.audios.length > 0)
  );
}

// The player keeps using the track list of the master playlist it loaded, even after a failover to a source
// with fewer or differently ordered audio tracks.
function rememberAdvertisedOrigAudio(session) {
  const audios = (session.info?.audios || []).slice(0, 6);
  session._advertisedOrig = {
    langs: audios.length ? audios.map((a) => iso3(a?.lang)) : ['und'],
    defaultIdx: getDefaultOrigAudioIndex(session),
  };
}

function origTrackCount(session) {
  return Math.max(session.info?.audios?.length || 1, session._advertisedOrig?.langs.length || 0);
}

function isDefaultOrigTrack(session, trackIdx) {
  if (session.defaultDubIndex >= 0) return false;
  return trackIdx === (session._advertisedOrig ? session._advertisedOrig.defaultIdx : getDefaultOrigAudioIndex(session));
}

function resolveEffectiveOrigTrackIndex(session, trackIdx) {
  const idx = Number.isInteger(trackIdx) && trackIdx >= 0 ? trackIdx : 0;
  const audios = Array.isArray(session?.info?.audios) ? session.info.audios : [];
  const origCount = audios.length;
  const wantLang = session?._advertisedOrig?.langs[idx];
  if (wantLang && wantLang !== 'und' && iso3(audios[idx]?.lang) !== wantLang) {
    const sameLang = audios.findIndex((a) => iso3(a?.lang) === wantLang);
    if (sameLang >= 0) return sameLang;
  }
  if (origCount > 0 && idx >= origCount) return 0;
  return idx;
}

function buildOrigAudioSegment(session, trackIdx, n, opts = {}) {
  if (session?._aborted) return Promise.reject(new Error('mux session aborted'));
  const resolveOrigState = () => {
    const curWin = segWindow(session, n);
    const curBaseStart = session.info?.startTime || 0;
    const curTsOff = curWin ? (curWin.start + curBaseStart) : 0;
    const curTrackIdx = resolveEffectiveOrigTrackIndex(session, trackIdx);
    const curAudio = session.info?.audios?.[curTrackIdx] || {};
    const curIsLast = n >= segCount(session) - 1;
    const curTiming = curWin ? computeAacSegmentTiming(curWin.start, curWin.dur, curBaseStart, n === 0, curIsLast) : null;
    return { curWin, curBaseStart, curTsOff, curTrackIdx, curAudio, curIsLast, curTiming };
  };
  const initState = resolveOrigState();
  if (!initState.curWin) return Promise.reject(new Error('segment out of range'));
  const file = segFile(session, 'o' + trackIdx + '_' + n + '.ts');
  if (session.info && session.info.hasOrigAudio === false) {
    return makeSilenceSegment(initState.curTsOff, initState.curWin.dur, 2, {
      winStart: initState.curWin.start, baseStartTime: initState.curBaseStart, isFirstSeg: n === 0, isLast: initState.curIsLast,
    }).then((buf) => ({ buf, noStore: true }));
  }
  const gen = session._videoGen || 0;
  const encode = async (channelsOverride = null) => {
    if (session._aborted) throw new Error('mux session aborted');
    const { curWin: win, curTrackIdx: effectiveTrackIdx, curAudio: audio, curIsLast: isLast, curTiming: timing } = resolveOrigState();
    if (!win || !timing) throw new Error('segment out of range');
    const channels = channelsOverride || audio._outChannels || 2;
    const bitrate = channels >= 6 ? '384k' : '192k';
    const padFilter = timing.padSamples > 0 ? ['aresample=48000', 'adelay=' + timing.padSamples + 'S:all=1'] : [];
    const trimDur = timing.trimDur;
    const outTsOffStr = timing.tsOffSec.toFixed(6);
    if (session.hls && session.hls.separateAudio.length === 0 && win.hlsItem) {
      const headers = buildFetchHeaders(session.video.headers);
      const mapUrl = win.hlsItem.mapUrl || '';
      const [initBuf, segFetch] = await Promise.all([
        mapUrl ? getHlsInitBuf(session, mapUrl) : Promise.resolve(null),
        safeMuxFetch(win.hlsItem.url, { headers, maxBytes: 96 * 1024 * 1024, signal: AbortSignal.timeout(25000) }),
      ]);
      const r = segFetch.res;
      if (!r.ok) throw new Error('upstream HLS audio segment HTTP ' + r.status);
      const segRaw = stripCamouflagedTsHeader(Buffer.from(await r.arrayBuffer()));
      const raw = (initBuf && initBuf.length > 0) ? Buffer.concat([initBuf, segRaw]) : segRaw;
      const muxedAf = [
        'asetpts=PTS-STARTPTS',
        ...padFilter,
        'atrim=0:' + trimDur.toFixed(4),
      ].join(',');
      return runProc(FFMPEG, [
        '-hide_banner', '-loglevel', 'error', '-i', 'pipe:0',
        '-map', '0:a:' + effectiveTrackIdx + '?', '-vn', '-sn', '-dn',
        '-c:a', 'aac', '-b:a', bitrate, '-ac', String(channels), '-ar', '48000',
        '-af', muxedAf,
        '-output_ts_offset', outTsOffStr, '-muxdelay', '0', '-muxpreload', '0', '-f', 'mpegts', 'pipe:1',
      ], { timeout: 30000, binary: true, inputBuf: raw, expectTs: true, session, priority: 'high' });
    }
    const sepAud = session.info?.audios && session.info.audios[effectiveTrackIdx];
    const audSrcUrl = (sepAud && sepAud.url) ? sepAud.url : (session.video.mediaUrl || session.video.url);
    const audHeaders = sepAud?.headers || session.video.headers;
    const audMapIdx = (sepAud && sepAud.url) ? 0 : effectiveTrackIdx;
    if (sepAud && sepAud.url && isLikelyHlsInput(sepAud.url)) {
      try {
        if (!sepAud._hls && !sepAud._hlsPromise) {
          sepAud._hlsPromise = tryParseUpstreamHls(sepAud.url, audHeaders)
            .then((parsed) => { sepAud._hls = parsed || null; return sepAud._hls; })
            .catch(() => null);
        }
        const sepHls = sepAud._hls || (sepAud._hlsPromise ? await sepAud._hlsPromise : null);
        if (sepHls && sepHls.passthrough && Array.isArray(sepHls.segs) && sepHls.segs.length > 0) {
          const picked = pickHlsAudioWindowSegs(sepHls.segs, win.start, win.dur, 4);
          if (picked.length > 0) {
            const fetchHdrs = buildFetchHeaders(audHeaders);
            const mapUrl = picked[0].mapUrl || '';
            const [initBuf, ...segBufs] = await Promise.all([
              mapUrl ? getHlsInitBuf(session, mapUrl, audHeaders) : Promise.resolve(null),
              ...picked.map(async (seg) => {
                const { res: sr } = await safeMuxFetch(seg.url, { headers: fetchHdrs, maxBytes: 32 * 1024 * 1024, signal: AbortSignal.timeout(15000) });
                if (!sr.ok) throw new Error('upstream HLS sep-audio seg HTTP ' + sr.status);
                return stripCamouflagedTsHeader(Buffer.from(await sr.arrayBuffer()));
              }),
            ]);
            const parts = (initBuf && initBuf.length > 0) ? [initBuf, ...segBufs] : segBufs;
            const raw = Buffer.concat(parts);
            const relSs = Math.max(0, win.start - picked[0].start);
            const sepAf = [
              'asetpts=PTS-STARTPTS',
              ...(relSs > 0.0005 ? ['atrim=start=' + relSs.toFixed(4), 'asetpts=PTS-STARTPTS'] : []),
              ...padFilter,
              'atrim=0:' + trimDur.toFixed(4),
            ].join(',');
            const fastBuf = await runProc(FFMPEG, [
              '-hide_banner', '-loglevel', 'error', '-i', 'pipe:0',
              '-map', '0:a:0?', '-vn', '-sn', '-dn',
              '-c:a', 'aac', '-b:a', bitrate, '-ac', String(channels), '-ar', '48000',
              '-af', sepAf,
              '-t', trimDur.toFixed(4),
              '-output_ts_offset', outTsOffStr,
              '-muxdelay', '0', '-muxpreload', '0', '-f', 'mpegts', 'pipe:1',
            ], { timeout: 25000, binary: true, inputBuf: raw, expectTs: true, session, priority: 'high' });
            if (fastBuf && fastBuf.length >= (isLast ? 512 : 4096)) return fastBuf;
          }
        }
      } catch (fastErr) {
        if (session._aborted) throw fastErr;
      }
    }
    let baseStartTime = Number.isFinite(session.info?.startTime) ? session.info.startTime : 0;
    let hasDiscontinuity = false;
    if (sepAud && sepAud.url) {
      const meta = await resolveAudioSourceMeta(audSrcUrl, audHeaders, 0, null, { session, priority: 'high' });
      baseStartTime = meta.baseStartTime;
      hasDiscontinuity = Boolean(meta.hasDiscontinuity);
    }
    if (Number.isFinite(baseStartTime) && !hasDiscontinuity) {
      const coarseStart = Math.max(0, win.start - 0.25);
      const input = buildFfmpegInputArgs(audSrcUrl, audHeaders, ['-ss', coarseStart.toFixed(3)]);
      const needSrcDur = Math.max(0.05, trimDur - timing.padSec);
      const af = [
        'atrim=start=' + (baseStartTime + win.start).toFixed(4) + ':duration=' + (needSrcDur + 0.05).toFixed(4),
        'asetpts=PTS-STARTPTS',
        ...padFilter,
        'atrim=0:' + trimDur.toFixed(4),
      ].join(',');
      return runProc(FFMPEG, [
        '-hide_banner', '-loglevel', 'error', '-copyts',
        ...input,
        '-map', '0:a:' + audMapIdx, '-vn', '-sn', '-dn',
        '-c:a', 'aac', '-b:a', bitrate, '-ac', String(channels), '-ar', '48000',
        '-af', af,
        '-output_ts_offset', outTsOffStr,
        '-muxdelay', '0', '-muxpreload', '0', '-f', 'mpegts', 'pipe:1',
      ], { timeout: 30000, binary: true, expectTs: true, session, priority: 'high' });
    }
    const input = buildFfmpegInputArgs(audSrcUrl, audHeaders, ['-ss', win.start.toFixed(3)]);
    const fallbackAf = [
      'asetpts=PTS-STARTPTS',
      ...padFilter,
      'atrim=0:' + trimDur.toFixed(4),
    ].join(',');
    return runProc(FFMPEG, [
      '-hide_banner', '-loglevel', 'error', ...input,
      '-t', trimDur.toFixed(4),
      '-map', '0:a:' + audMapIdx, '-vn', '-sn', '-dn',
      '-c:a', 'aac', '-b:a', bitrate, '-ac', String(channels), '-ar', '48000',
      '-af', fallbackAf,
      '-output_ts_offset', outTsOffStr,
      '-muxdelay', '0', '-muxpreload', '0', '-f', 'mpegts', 'pipe:1',
    ], { timeout: 30000, binary: true, expectTs: true, session, priority: 'high' });
  };
  if (opts && opts.bypassCache) {
    return (async () => {
      const release = await acquireSlot('a');
      try {
        if (session._aborted) throw new Error('mux session aborted');
        const st = resolveOrigState();
        const buf = await encode(opts.channelsOverride || st.curAudio._outChannels || 2);
        if (!buf || buf.length < (st.curIsLast ? 512 : 4096)) {
          throw new Error('orig audio fallback truncated (' + (buf ? buf.length : 0) + 'B)');
        }
        return { buf, noStore: true };
      } catch (e) {
        const errMsg = e?.message || String(e || '');
        if (/matches no streams/i.test(errMsg)) {
          const curSt = resolveOrigState();
          const sepAudCur = session.info?.audios && session.info.audios[curSt.curTrackIdx];
          const audMapIdxCur = (sepAudCur && sepAudCur.url) ? 0 : curSt.curTrackIdx;
          if (audMapIdxCur === 0 && session.info) {
            session.info.hasOrigAudio = false;
          }
        }
        throw e;
      } finally {
        release();
      }
    })();
  }
  return cachedBuild(file, 'a', async () => {
    const st = resolveOrigState();
    const buf = await encode(opts?.channelsOverride || st.curAudio._outChannels || 2);
    await assertSameVideoSource(session, gen);
    if (!buf || buf.length < (st.curIsLast ? 512 : 4096)) {
      throw new Error('orig audio truncated (' + (buf ? buf.length : 0) + 'B)');
    }
    session._origAudioConsecFails = 0;
    session._lastOrigAudioFailKey = null;
    session._lastOrigAudioFailAt = 0;
    return buf;
  }).catch(async (e) => {
    if (session._aborted) throw e;
    // Neither cache nor count the old source's result once failover has replaced it; rebuild on the current one.
    if (session._failoverPromise) await session._failoverPromise.catch(() => {});
    if (gen !== (session._videoGen || 0)) return buildOrigAudioSegment(session, trackIdx, n, opts);
    const now = Date.now();
    const errMsg = e?.message || String(e || '');
    const curSt = resolveOrigState();
    const curWin = curSt.curWin || initState.curWin;
    const curTsOff = curSt.curWin ? curSt.curTsOff : initState.curTsOff;
    if (/matches no streams/i.test(errMsg)) {
      const sepAudCur = session.info?.audios && session.info.audios[curSt.curTrackIdx];
      const audMapIdxCur = (sepAudCur && sepAudCur.url) ? 0 : curSt.curTrackIdx;
      if (audMapIdxCur === 0 && session.info) {
        session.info.hasOrigAudio = false;
      }
      console.log('[MUX-ORIG] no audio stream track=' + trackIdx, 'n=' + n, errMsg.slice(0, 120));
      return { buf: await makeSilenceSegment(curTsOff, curWin.dur, curSt.curAudio._outChannels || 2), noStore: true };
    }
    const failKey = trackIdx + ':' + n;
    const isDuplicateFail = session._lastOrigAudioFailKey === failKey
      && (now - (session._lastOrigAudioFailAt || 0)) < 5000;
    if (!isDuplicateFail) {
      session._origAudioConsecFails = (session._origAudioConsecFails || 0) + 1;
      session._lastOrigAudioFailKey = failKey;
      session._lastOrigAudioFailAt = now;
    }
    console.log('[MUX-ORIG] seg error track=' + trackIdx, 'n=' + n, errMsg.slice(0, 120));
    emitDiag({ kind: 'mux_orig_err', provider: session.video?.provider || '', media: session.id, msg: 'track=' + trackIdx + ' n=' + n + ' ' + errMsg });
    const allowOrigFailover = shouldAllowOrigAudioFailover(session, trackIdx, n, errMsg, now);
    if (allowOrigFailover && session._origAudioConsecFails >= 2 && Array.isArray(session.videoFallbacks) && session.videoFallbacks.length > 0) {
      const isColdStart = session.lastServedVideoSeg === null;
      const fbOpts = isColdStart ? {} : {
        requireCodec: session.info?.vcodec || 'h264',
        requireDuration: Number(session.info?.duration) || 0,
        prevSegCount: segCount(session),
        forceSegmentWindows: true,
      };
      const switched = await tryFailoverSessionVideo(session, 'orig audio failed: ' + (errMsg || 'error'), fbOpts).catch(() => false);
      if (session._aborted) throw e;
      if (switched) {
        session._origAudioConsecFails = 0;
        session._lastOrigAudioFailKey = null;
        session._lastOrigAudioFailAt = 0;
        const retrySt = resolveOrigState();
        const retryWin = retrySt.curWin || curWin;
        const retryTsOff = retrySt.curWin ? retrySt.curTsOff : curTsOff;
        if (session.info && session.info.hasOrigAudio === false) {
          return { buf: await makeSilenceSegment(retryTsOff, retryWin.dur, 2), noStore: true };
        }
        try {
          const retryBuf = await encode(retrySt.curAudio._outChannels || 2);
          if (retryBuf && retryBuf.length >= (retrySt.curIsLast ? 512 : 4096)) return retryBuf;
        } catch (retryErr) {
          if (session._aborted) throw retryErr;
        }
      }
    }
    if (session._aborted) throw e;
    const finalSt = resolveOrigState();
    const finalWin = finalSt.curWin || curWin;
    const finalTsOff = finalSt.curWin ? finalSt.curTsOff : curTsOff;
    return { buf: await makeSilenceSegment(finalTsOff, finalWin.dur, finalSt.curAudio._outChannels || 2), noStore: true };
  });
}

// ---------- Merged Dub Audio Extraction + Auto AudioSync ----------
function removeDubCache(session, dubIdx) {
  try {
    const dir = path.join(CACHE_ROOT, session.id);
    for (const name of fs.readdirSync(dir)) {
      if (name.startsWith('d' + dubIdx + '_') && name.endsWith('.ts')) {
        try { fs.unlinkSync(path.join(dir, name)); } catch {}
      }
    }
  } catch {}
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

function startSyncMeasurement(session, dubIdx, candidate = null) {
  const dub = session.dubs[dubIdx];
  if (!dub) return Promise.resolve({ delayMs: 0, tempo: 1.0 });
  if (session._aborted) return Promise.resolve({ delayMs: 0, tempo: 1.0 });
  const state = candidate || dub;
  if (!session.syncEnabled) {
    state._syncDone = true;
    state._delayMs = 0;
    state._tempo = 1.0;
    return Promise.resolve({ delayMs: 0, tempo: 1.0 });
  }
  if (state._syncPromise) return state._syncPromise;
  state._syncPromise = (async () => {
    if (session._failoverPromise) {
      await session._failoverPromise.catch(() => {});
    }
    if (session._disposed || session._aborted || !session.info) {
      state._syncPromise = null;
      return { delayMs: 0, tempo: 1.0 };
    }
    const release = await acquireSlot('m');
    try {
      if (session._failoverPromise) {
        await session._failoverPromise.catch(() => {});
      }
      if (session._disposed || session._aborted || !session.info) {
        return { delayMs: 0, tempo: 1.0 };
      }
      const r = await measureDubOffset(session, dub, state);
      state._syncResult = r;
      state._syncDone = true;
      state._delayMs = r.ok ? r.delayMs : 0;
      state._tempo = (r.ok && Number.isFinite(r.tempo) && r.tempo >= 0.5 && r.tempo <= 2.0) ? r.tempo : 1.0;
      state._isPiecewiseSync = Boolean(r.ok && r.piecewise);
      state._syncAnchors = (r.ok && Array.isArray(r.anchors) && r.anchors.length)
        ? [...r.anchors].sort((a, b) => a.t - b.t)
        : (r.ok ? [{ t: 90, delayMs: state._delayMs, z: 10, peak: 0.2 }] : []);
      state._segAppliedDelay = new Map();
      dub._syncGen = (dub._syncGen || 0) + 1;
      removeDubCache(session, dubIdx);
      if (state._isPiecewiseSync) {
        schedulePiecewiseAnchorWarmup(session, state);
      }
      const anchorNote = state._isPiecewiseSync
        ? (' anchors=' + state._syncAnchors.map((a) => Math.round(a.t) + 's:' + a.delayMs + 'ms').join(','))
        : '';
      console.log(
        '[MUX-SYNC]', session.id, state.provider || dub.provider, '(' + (state.langCode || dub.langCode) + ') =>',
        r.ok ? (state._delayMs + 'ms tempo=' + state._tempo.toFixed(5) + ' [' + r.confidence + (r.siblingRef ? '+sib' : '') + ']' + anchorNote) : ('fallback 0ms (' + r.reason + ')')
      );
      if (r.identicalToOrig) {
        const peaksStr = (Array.isArray(r.anchors) ? r.anchors : []).map((a) => Number(a.peak || 0).toFixed(2)).join(',');
        state._fakeDub = true;
        state._deadUntil = Date.now() + 180000;
        markFakeDub(state.url, state.langCode || dub.langCode);
        console.log('[MUX-FAKE-DUB]', session.id, state.provider || dub.provider, '(' + (state.langCode || dub.langCode) + ') matches original video audio (peaks=' + peaksStr + ')');
      }
      if (session._aborted || session._disposed) {
        return { delayMs: state._delayMs, tempo: state._tempo };
      }
      const shouldTrySyncFallback = !candidate && Array.isArray(dub.fallbacks) && dub.fallbacks.length > 0 && !dub._triedSyncFallbacks
        && (r.identicalToOrig || (!r.ok && /no correlation|duration mismatch/i.test(String(r.reason || ''))));
      if (shouldTrySyncFallback) {
        dub._triedSyncFallbacks = true;
        const maxFb = Math.min(isLowMemAndroid() ? (r.identicalToOrig ? 2 : 1) : (r.identicalToOrig ? 3 : 2), dub.fallbacks.length);
        for (let fi = 0; fi < maxFb; fi++) {
          if (session._aborted || session._disposed) break;
          const fbCand = dub.fallbacks[fi];
          if (!fbCand || !fbCand.url || (Number(fbCand._deadUntil) || 0) > Date.now()) continue;
          try {
            const fbR = await measureDubOffset(session, dub, fbCand);
            if (session._aborted || session._disposed) break;
            fbCand._syncResult = fbR;
            fbCand._syncDone = true;
            fbCand._delayMs = fbR.ok ? fbR.delayMs : 0;
            fbCand._tempo = (fbR.ok && Number.isFinite(fbR.tempo) && fbR.tempo >= 0.5 && fbR.tempo <= 2.0) ? fbR.tempo : 1.0;
            fbCand._isPiecewiseSync = Boolean(fbR.ok && fbR.piecewise);
            fbCand._syncAnchors = (fbR.ok && Array.isArray(fbR.anchors) && fbR.anchors.length)
              ? [...fbR.anchors].sort((a, b) => a.t - b.t)
              : (fbR.ok ? [{ t: 90, delayMs: fbCand._delayMs, z: 10, peak: 0.2 }] : []);
            fbCand._segAppliedDelay = new Map();
            if (fbR.identicalToOrig) {
              fbCand._fakeDub = true;
              fbCand._deadUntil = Date.now() + 180000;
              markFakeDub(fbCand.url, fbCand.langCode || dub.langCode);
              console.log('[MUX-FAKE-DUB]', session.id, fbCand.provider, '(' + (fbCand.langCode || dub.langCode) + ') fallback also matches original video audio');
              continue;
            }
            if (fbR.ok) {
              dub._activeCandIdx = fi + 1;
              dub._delayMs = fbCand._delayMs;
              dub._tempo = fbCand._tempo;
              dub._syncResult = { ...fbR, switchedFromPrimary: dub.provider, switchedTo: fbCand.provider };
              dub._syncGen = (dub._syncGen || 0) + 1;
              removeDubCache(session, dubIdx);
              if (fbCand._isPiecewiseSync) schedulePiecewiseAnchorWarmup(session, fbCand);
              console.log(r.identicalToOrig ? '[MUX-FAKE-DUB-FALLBACK]' : '[MUX-SYNC-FALLBACK]', session.id, dub.provider, '->', fbCand.provider, fbCand._delayMs + 'ms tempo=' + fbCand._tempo.toFixed(5));
              return { delayMs: fbCand._delayMs, tempo: fbCand._tempo };
            }
          } catch {}
        }
      }
      return { delayMs: state._delayMs, tempo: state._tempo };
    } catch (e) {
      state._syncDone = true;
      state._delayMs = 0;
      state._tempo = 1.0;
      dub._syncGen = (dub._syncGen || 0) + 1;
      removeDubCache(session, dubIdx);
      console.log('[MUX-SYNC]', session.id, state.provider || dub.provider, 'error:', e.message);
      emitDiag({ kind: 'mux_sync_err', provider: state.provider || dub.provider || '', media: session.id, msg: e?.message || String(e) });
      return { delayMs: 0, tempo: 1.0 };
    } finally {
      release();
    }
  })();
  return state._syncPromise;
}

function startAllSyncMeasurements(session) {
  if (session._syncStarted) return;
  session._syncStarted = true;
  if (!session.syncEnabled) return;
  // Only eagerly sync the default dub at startup; other dubs sync lazily when actually played
  const defIdx = session.defaultDubIndex >= 0 && session.defaultDubIndex < session.dubs.length
    ? session.defaultDubIndex
    : (session.dubs.length > 0 ? 0 : -1);
  if (defIdx >= 0) startSyncMeasurement(session, defIdx);
}

function getAnchorDelayAtTime(anchors, t) {
  if (!Array.isArray(anchors) || !anchors.length) return 0;
  let left = null;
  let right = null;
  for (const a of anchors) {
    if (a.t <= t) left = a;
    if (a.t >= t && !right) right = a;
  }
  if (!left) return right ? right.delayMs : anchors[0].delayMs;
  if (!right) return left.delayMs;
  if (left === right || Math.abs(right.delayMs - left.delayMs) <= 350) {
    return Math.round((left.delayMs + right.delayMs) / 2);
  }
  return (t - left.t <= right.t - t) ? left.delayMs : right.delayMs;
}

function insertSyncAnchor(cand, item) {
  if (!cand || !item || !Number.isFinite(item.delayMs) || item.z < 5.2 || item.peak < 0.09) return false;
  if (!Array.isArray(cand._syncAnchors)) cand._syncAnchors = [];
  const anchors = cand._syncAnchors;
  let nearest = null;
  for (const a of anchors) {
    if (!nearest || Math.abs(a.t - item.t) < Math.abs(nearest.t - item.t)) nearest = a;
  }
  if (nearest && Math.abs(item.delayMs - nearest.delayMs) > 13500 && item.z < 14) return false;
  const existingIdx = anchors.findIndex((a) => Math.abs(a.t - item.t) <= 18);
  if (existingIdx >= 0) {
    if (item.z >= anchors[existingIdx].z) anchors[existingIdx] = item;
  } else {
    anchors.push(item);
    anchors.sort((a, b) => a.t - b.t);
  }
  return true;
}

async function probeLocalSyncAnchor(session, cand, targetSec) {
  if (!cand || typeof cand._syncProbeFn !== 'function') return null;
  const bucket = Math.max(36, Math.round(targetSec / 25) * 25);
  if (!cand._failedAnchorBuckets) cand._failedAnchorBuckets = new Map();
  const cooldownUntil = cand._failedAnchorBuckets.get(bucket) || 0;
  if (cooldownUntil > Date.now()) return null;
  if (!cand._anchorInFlight) cand._anchorInFlight = new Map();
  if (cand._anchorInFlight.has(bucket)) return cand._anchorInFlight.get(bucket);
  const p = (async () => {
    try {
      const r = await cand._syncProbeFn(bucket, cand._tempo || 1.0);
      if (r && insertSyncAnchor(cand, r)) {
        return r;
      }
      cand._failedAnchorBuckets.set(bucket, Date.now() + 30000);
      return null;
    } catch {
      cand._failedAnchorBuckets.set(bucket, Date.now() + 20000);
      return null;
    } finally {
      cand._anchorInFlight.delete(bucket);
    }
  })();
  cand._anchorInFlight.set(bucket, p);
  return p;
}

async function resolveSegmentDelayMs(session, cand, segCenterSec, allowProbe = true) {
  if (!cand || !cand._syncDone) return 0;
  if (!cand._isPiecewiseSync || !Array.isArray(cand._syncAnchors) || !cand._syncAnchors.length) {
    return cand._delayMs || 0;
  }
  const dur = session.info?.duration || 1800;
  const stretchedDubEnd = (cand._dubDuration > 60) ? (cand._dubDuration * (cand._tempo || 1.0) - 25) : Infinity;
  const maxProbeSec = Math.max(45, Math.min(dur - 35, stretchedDubEnd));
  if (allowProbe && segCenterSec <= maxProbeSec && typeof cand._syncProbeFn === 'function') {
    const anchors = cand._syncAnchors;
    let left = null, right = null;
    for (const a of anchors) {
      if (a.t <= segCenterSec) left = a;
      if (a.t >= segCenterSec && !right) right = a;
    }
    const distLeft = left ? (segCenterSec - left.t) : Infinity;
    const distRight = right ? (right.t - segCenterSec) : Infinity;
    const minDist = Math.min(distLeft, distRight);
    let probeTarget = null;
    if ((!left || !right) && minDist > 55) {
      probeTarget = Math.max(36, Math.min(maxProbeSec, Math.round(segCenterSec / 75) * 75));
    } else if (left && right && Math.abs(right.delayMs - left.delayMs) > 350 && (right.t - left.t) >= 65 && minDist > 28) {
      probeTarget = Math.max(36, Math.min(maxProbeSec, Math.round((left.t + right.t) / 2)));
    }
    if (probeTarget !== null) {
      await Promise.race([
        probeLocalSyncAnchor(session, cand, probeTarget),
        new Promise((resolve) => setTimeout(resolve, 6500)),
      ]);
    }
  }
  return getAnchorDelayAtTime(cand._syncAnchors, segCenterSec);
}

function schedulePiecewiseAnchorWarmup(session, cand) {
  if (!cand || cand._warmupStarted || typeof cand._syncProbeFn !== 'function' || session._aborted) return;
  if (isLowMemAndroid() && !session._lastVideoServedOkAt) return;
  cand._warmupStarted = true;
  (async () => {
    const dur = session.info?.duration || 1800;
    const stretchedDubEnd = (cand._dubDuration > 60) ? (cand._dubDuration * (cand._tempo || 1.0) - 30) : Infinity;
    const maxProbeSec = Math.max(60, Math.min(dur - 40, stretchedDubEnd));
    const waitIdle = async () => {
      let spins = 0;
      while (session._vidInFlight && session._vidInFlight.size > 0 && spins < 12) {
        if (session._aborted) return;
        spins++;
        await new Promise((r) => setTimeout(r, 350));
      }
    };
    for (let t = 180; t <= maxProbeSec; t += 170) {
      if (!sessions.has(session.id) || session._aborted || Date.now() - session.lastAccess > 120000) return;
      const near = (cand._syncAnchors || []).some((a) => Math.abs(a.t - t) <= 65);
      if (near) continue;
      await waitIdle();
      if (session._aborted) return;
      await probeLocalSyncAnchor(session, cand, t);
      await new Promise((r) => setTimeout(r, 200));
    }
    // Bisect any act-break transitions once so jump boundaries are accurate within ~40s
    const snap = [...(cand._syncAnchors || [])];
    for (let i = 1; i < snap.length; i++) {
      if (!sessions.has(session.id) || session._aborted || Date.now() - session.lastAccess > 120000) return;
      const a = snap[i - 1], b = snap[i];
      if (Math.abs(b.delayMs - a.delayMs) > 380 && (b.t - a.t) >= 75) {
        await waitIdle();
        if (session._aborted) return;
        await probeLocalSyncAnchor(session, cand, Math.round((a.t + b.t) / 2));
        await new Promise((r) => setTimeout(r, 200));
      }
    }
  })().catch(() => {});
}

async function extractDubSegmentFromCandidate(cand, win, shiftSec, tsOff, tempo = 1.0, channels = 2, isLast = false, timeoutMs = 20000, session = null, priority = 'high') {
  const isFirstSeg = Number(win?.start) === 0;
  const vidBaseStart = Number.isFinite(session?.info?.startTime)
    ? session.info.startTime
    : Math.max(0, (Number(tsOff) || 0) - (Number(win?.start) || 0));
  const timing = computeAacSegmentTiming(win.start, win.dur, vidBaseStart, isFirstSeg, isLast);
  if (shiftSec >= win.end - 0.005) {
    return makeSilenceSegment(tsOff, win.dur, channels, { winStart: win.start, baseStartTime: vidBaseStart, isFirstSeg, isLast });
  }
  const resolved = await resolveDubInputUrl(cand);
  const targetUrl = resolved.url || cand.url;
  const aidx = resolved.aidx !== null ? resolved.aidx : await resolveDubAudioIndex(targetUrl === cand.url ? cand : { ...cand, url: targetUrl }, { session, priority });
  const sourceMeta = await resolveAudioSourceMeta(targetUrl, cand.headers, aidx, resolved.hasDiscontinuity, { session, priority });
  const baseStartTime = sourceMeta.baseStartTime;
  const hasDiscontinuity = Boolean(sourceMeta.hasDiscontinuity);
  const safeTempo = (Number.isFinite(tempo) && tempo >= 0.5 && tempo <= 2.0) ? tempo : 1.0;
  const adjStart = win.start - shiftSec;
  const lead = Math.max(0, shiftSec - win.start);
  const totalLeadSec = lead + timing.padSec;
  const totalLeadSamples = Math.round(totalLeadSec * AAC_SAMPLE_RATE);
  const targetDur = timing.trimDur;
  const needOutDur = Math.max(0.05, targetDur - totalLeadSec);
  const needSrcDur = needOutDur / safeTempo;
  const srcStart = Math.max(0, adjStart) / safeTempo;
  const atempoVal = 1 / safeTempo;
  const afParts = [];
  const useAccurateSeek = Number.isFinite(baseStartTime) && !hasDiscontinuity;
  let pre;
  if (useAccurateSeek) {
    pre = ['-ss', Math.max(0, srcStart - 0.25).toFixed(3)];
    afParts.push('atrim=start=' + (baseStartTime + srcStart).toFixed(4) + ':duration=' + (needSrcDur + 0.05).toFixed(4));
    afParts.push('asetpts=PTS-STARTPTS');
  } else {
    pre = ['-ss', srcStart.toFixed(3)];
    afParts.push('asetpts=PTS-STARTPTS');
  }
  if (Math.abs(atempoVal - 1) > 0.0005) {
    afParts.push('atempo=' + Math.max(0.5, Math.min(2.0, atempoVal)).toFixed(6));
  }
  if (totalLeadSamples > 0) {
    afParts.push('aresample=48000');
    afParts.push('adelay=' + totalLeadSamples + 'S:all=1');
  }
  if (isLast) {
    afParts.push('apad=whole_dur=' + (win.dur + timing.padSec).toFixed(4));
  }
  afParts.push('atrim=0:' + targetDur.toFixed(4));
  const afArgs = afParts.length ? ['-af', afParts.join(',')] : [];
  const input = buildFfmpegInputArgs(targetUrl, cand.headers, pre);
  const ffArgs = [
    '-hide_banner', '-loglevel', 'error',
    ...(useAccurateSeek ? ['-copyts'] : []),
    ...input,
    '-map', '0:a:' + aidx + '?', '-vn', '-sn', '-dn',
    '-c:a', 'aac', '-b:a', channels >= 6 ? '384k' : '192k', '-ac', String(channels >= 6 ? 6 : 2), '-ar', '48000',
    ...afArgs,
    '-output_ts_offset', timing.tsOffSec.toFixed(6),
    '-muxdelay', '0', '-muxpreload', '0',
    '-f', 'mpegts', 'pipe:1',
  ];
  const buf = await runProc(FFMPEG, ffArgs, { timeout: timeoutMs, binary: true, expectTs: true, session, priority });
  if (!isLast && (!buf || buf.length < 4096)) {
    throw new Error('dub audio truncated (' + (buf ? buf.length : 0) + 'B)');
  }
  return buf;
}

function isDubCandCoolingDown(cand, now = Date.now()) {
  return Number(cand?._deadUntil || 0) > now;
}

function orderDubCandidates(rawCands, startIdx, maxTries) {
  const now = Date.now();
  const live = [];
  const cooled = [];
  for (let off = 0; off < rawCands.length; off++) {
    const ci = (startIdx + off) % rawCands.length;
    const cand = rawCands[ci];
    if (!cand || !cand.url) continue;
    if (isDubCandCoolingDown(cand, now)) cooled.push({ ci, cand, cooled: true });
    else live.push({ ci, cand, cooled: false });
  }
  const picked = live.length ? live : cooled.sort((a, b) => (a.cand._deadUntil || 0) - (b.cand._deadUntil || 0));
  return picked.slice(0, Math.max(1, maxTries));
}

function markDubCandidateFailure(dub, rawCands, ci, cand, err) {
  cand._failCount = (cand._failCount || 0) + 1;
  const msg = String(err?.message || err || '');
  const fastTrip = /timeout|ETIMEDOUT|aborted|403|404|410|5\d\d|5XX|4XX|exit [23]\d{9}|ECONNRESET|truncated|invalid MPEG-TS/i.test(msg);
  if (fastTrip || cand._failCount >= 2) {
    const now = Date.now();
    cand._deadUntil = now + 180000;
    const curIdx = Number.isInteger(dub._activeCandIdx) && dub._activeCandIdx < rawCands.length ? dub._activeCandIdx : 0;
    if (curIdx === ci && rawCands.length > 1) {
      for (let off = 1; off < rawCands.length; off++) {
        const ni = (ci + off) % rawCands.length;
        const nextCand = rawCands[ni];
        if (nextCand && nextCand.url && !isDubCandCoolingDown(nextCand, now)) {
          dub._activeCandIdx = ni;
          console.log('[MUX-DUB-FALLBACK]', dub.langCode || 'dub', cand.provider, '->', nextCand.provider, '(' + msg.slice(0, 60) + ')');
          break;
        }
      }
    }
  }
}

async function buildDubErrorFallbackSegment(session, dub, n, tsOff, win, dubIdx = 0) {
  const targetCh = dub?._outChannels || 2;
  const fbKey = session ? (segFile(session, 'd' + dubIdx + '_' + n + '.ts') + ':origfb') : null;
  if (fbKey && pendingSegs.has(fbKey)) {
    return pendingSegs.get(fbKey);
  }
  const runFallback = async () => {
    if (session && !session._aborted && session.info && session.info.hasOrigAudio !== false) {
      try {
        const origIdx = getDefaultOrigAudioIndex(session);
        const res = await buildOrigAudioSegment(session, origIdx, n, { channelsOverride: targetCh, bypassCache: true });
        const buf = Buffer.isBuffer(res) ? res : res?.buf;
        if (isMpegTsBuffer(buf)) {
          const now = Date.now();
          if (!dub._lastOrigFallbackLogAt || (now - dub._lastOrigFallbackLogAt) > 30000) {
            dub._lastOrigFallbackLogAt = now;
            console.log('[MUX-DUB-ORIG-FALLBACK]', session.id, dub.provider || dub.langCode || 'dub', 'n=' + n, '-> original audio');
          }
          return { buf, noStore: true };
        }
      } catch {}
    }
    return {
      buf: await makeSilenceSegment(tsOff, win.dur, targetCh, {
        winStart: win.start, baseStartTime: session?.info?.startTime || 0, isFirstSeg: n === 0, isLast: session ? n >= segCount(session) - 1 : false,
      }),
      noStore: true,
    };
  };
  if (!fbKey) return runFallback();
  const p = runFallback();
  pendingSegs.set(fbKey, p);
  p.finally(() => {
    if (pendingSegs.get(fbKey) === p) pendingSegs.delete(fbKey);
  }).catch(() => {});
  return p;
}

async function getDubAudioSegment(session, dubIdx, n) {
  const nowReq = Date.now();
  session.lastAccess = nowReq;
  session._lastDubReqAt = nowReq;
  if (session._failoverPromise) {
    await session._failoverPromise.catch(() => {});
  }
  const dub = session.dubs[dubIdx];
  const win = segWindow(session, n);
  if (!dub || !win) throw new Error('dub segment out of range');
  const tsOff = win.start + (session.info?.startTime || 0);
  const isLast = n >= segCount(session) - 1;
  const eagerDubIdx = (session.defaultDubIndex >= 0 && session.defaultDubIndex < session.dubs.length)
    ? session.defaultDubIndex
    : (session.dubs.length > 0 ? 0 : -1);
  const isDefault = dubIdx === eagerDubIdx;
  const file = segFile(session, 'd' + dubIdx + '_' + n + '.ts');
  const rawCands = [dub, ...(Array.isArray(dub.fallbacks) ? dub.fallbacks : [])];
  const validCands = rawCands.filter((c) => c && c.url);
  const allCandsDead = Boolean(dub._unreadable)
    || (validCands.length > 0 && validCands.every((c) => isDubCandCoolingDown(c, nowReq)));
  if (allCandsDead && session.info?.hasOrigAudio !== false) {
    return buildDubErrorFallbackSegment(session, dub, n, tsOff, win, dubIdx);
  }
  const pickActiveCand = () => {
    const idx = Number.isInteger(dub._activeCandIdx) && dub._activeCandIdx < rawCands.length ? dub._activeCandIdx : 0;
    const cur = rawCands[idx] || dub;
    if (!isDubCandCoolingDown(cur)) return { ci: idx, cand: cur };
    for (let off = 1; off < rawCands.length; off++) {
      const ni = (idx + off) % rawCands.length;
      if (rawCands[ni] && rawCands[ni].url && !isDubCandCoolingDown(rawCands[ni])) {
        dub._activeCandIdx = ni;
        return { ci: ni, cand: rawCands[ni] };
      }
    }
    return { ci: idx, cand: cur };
  };
  let activeInfo = pickActiveCand();
  const startupProbe = !isDefault && !activeInfo.cand._syncDone && n <= 1 && session._masterServedAt
    && (!session._lastVideoServedOkAt || Date.now() - session._masterServedAt < 10000);
  if (startupProbe) {
    return {
      buf: await makeSilenceSegment(tsOff, win.dur, dub._outChannels || 2, {
        winStart: win.start, baseStartTime: session.info?.startTime || 0, isFirstSeg: n === 0, isLast,
      }),
      noStore: true,
    };
  }
  const lowMem = isLowMemAndroid();
  const coldStartNoSyncWait = lowMem && n <= 1 && !activeInfo.cand._syncDone && !session._lastVideoServedOkAt;
  if (!coldStartNoSyncWait) {
    const primarySync = startSyncMeasurement(session, dubIdx, activeInfo.cand === dub ? null : activeInfo.cand);
    const primaryTimeout = lowMem ? (isDefault ? 3500 : 2000) : (isDefault ? 18000 : 4500);
    if (!activeInfo.cand._syncDone) {
      await Promise.race([primarySync, new Promise((resolve) => setTimeout(resolve, primaryTimeout))]);
    }
  }
  activeInfo = pickActiveCand();
  const activeCandForCache = activeInfo.cand;
  const activeSyncDone = !!activeCandForCache._syncDone;
  if (!activeSyncDone) try { fs.unlinkSync(file); } catch {}
  const segCenterSec = win.start + win.dur * 0.5;
  if (activeSyncDone && fs.existsSync(file) && fs.statSync(file).size > 0) {
    if (activeCandForCache?._isPiecewiseSync) {
      const expectedDelay = await resolveSegmentDelayMs(session, activeCandForCache, segCenterSec, true);
      const prevDelay = activeCandForCache._segAppliedDelay?.get(n);
      if (prevDelay === undefined || Math.abs(prevDelay - expectedDelay) > 250) {
        try { fs.unlinkSync(file); } catch {}
      }
    }
  }
  if (activeSyncDone && fs.existsSync(file) && fs.statSync(file).size > 0) {
    if (isMpegTsFile(file)) {
      session._lastDubServedOkAt = Date.now();
      const dubPrefetch = lowMem ? 1 : 2;
      for (let k = 1; k <= dubPrefetch; k++) if (n + k < segCount(session)) prefetchDubSegment(session, dubIdx, n + k);
      return fs.readFileSync(file);
    }
    try { fs.unlinkSync(file); } catch {}
  }
  const genAtStart = dub._syncGen || 0;
  const buildFn = async () => {
    const maxTries = isDefault ? rawCands.length : Math.min(4, rawCands.length);
    const startIdx = Number.isInteger(dub._activeCandIdx) && dub._activeCandIdx < rawCands.length ? dub._activeCandIdx : 0;
    const ordered = orderDubCandidates(rawCands, startIdx, maxTries);
    let lastError = null;
    for (let k = 0; k < ordered.length; k++) {
      const { ci, cand } = ordered[k];
      if (!cand || !cand.url) continue;
      if (!coldStartNoSyncWait) {
        const syncPromise = startSyncMeasurement(session, dubIdx, cand === dub ? null : cand);
        if (!cand._syncDone && cand !== dub) {
          await Promise.race([syncPromise, new Promise((resolve) => setTimeout(resolve, lowMem ? 2000 : (isDefault ? 6000 : 3500)))]);
        }
      }
      const syncSettled = !!cand._syncDone;
      const delayMs = syncSettled ? await resolveSegmentDelayMs(session, cand, segCenterSec, true) : 0;
      const tempo = syncSettled ? (cand._tempo || 1.0) : 1.0;
      const channels = dub._outChannels || 2;
      const hasMoreFallbacks = k + 1 < ordered.length && !ordered[k + 1].cooled;
      const segTimeoutMs = hasMoreFallbacks ? 10000 : (isDefault ? 20000 : 14000);
      try {
        const buf = await extractDubSegmentFromCandidate(cand, win, delayMs / 1000, tsOff, tempo, channels, isLast, segTimeoutMs, session, 'high');
        if (!isMpegTsBuffer(buf)) throw new Error('invalid MPEG-TS dub segment');
        cand._failCount = 0;
        cand._deadUntil = 0;
        dub._activeCandIdx = ci;
        if (!syncSettled || genAtStart !== (dub._syncGen || 0)) return { buf, noStore: true };
        if (!cand._segAppliedDelay) cand._segAppliedDelay = new Map();
        cand._segAppliedDelay.set(n, delayMs);
        return buf;
      } catch (e) {
        lastError = e;
        console.log('[MUX-DUB] seg error', cand.provider, 'n=' + n, e.message.slice(0, 120));
        markDubCandidateFailure(dub, rawCands, ci, cand, e);
      }
    }
    throw lastError || new Error('no dub candidate produced audio');
  };
  if (!activeSyncDone) {
    const provKey = file + ':prov';
    if (pendingSegs.has(provKey)) {
      try { return await pendingSegs.get(provKey); } catch (err) {
        if (session._aborted) throw err;
        return buildDubErrorFallbackSegment(session, dub, n, tsOff, win, dubIdx);
      }
    }
    const provPromise = (async () => {
      const release = await acquireSlot('a');
      try {
        const res = await buildFn();
        const buf = Buffer.isBuffer(res) ? res : res?.buf;
        if (!isMpegTsBuffer(buf)) throw new Error('invalid provisional dub segment');
        return { buf, noStore: true };
      } finally {
        release();
      }
    })();
    pendingSegs.set(provKey, provPromise);
    provPromise.finally(() => pendingSegs.delete(provKey)).catch(() => {});
    try {
      return await provPromise;
    } catch (err) {
      if (session._aborted) throw err;
      return buildDubErrorFallbackSegment(session, dub, n, tsOff, win, dubIdx);
    }
  }
  try {
    const result = await cachedBuild(file, 'a', buildFn);
    if (result?.noStore) return result;
    if (result && !result.noStore) session._lastDubServedOkAt = Date.now();
    const dubPrefetch = lowMem ? 1 : 2;
    for (let k = 1; k <= dubPrefetch; k++) if (n + k < segCount(session)) prefetchDubSegment(session, dubIdx, n + k);
    return result;
  } catch (err) {
    if (session._aborted) throw err;
    return buildDubErrorFallbackSegment(session, dub, n, tsOff, win, dubIdx);
  }
}

function prefetchDubSegment(session, dubIdx, n) {
  const dub = session.dubs[dubIdx];
  if (!dub || dub._unreadable || session._aborted) return;
  const rawCands = [dub, ...(Array.isArray(dub.fallbacks) ? dub.fallbacks : [])];
  const validCands = rawCands.filter((c) => c && c.url);
  if (validCands.length > 0 && validCands.every((c) => isDubCandCoolingDown(c))) return;
  const startIdx0 = Number.isInteger(dub._activeCandIdx) && dub._activeCandIdx < rawCands.length ? dub._activeCandIdx : 0;
  const activeCand = rawCands[startIdx0] || dub;
  if (!activeCand?._syncDone) return;
  const genAtStart = dub._syncGen || 0;
  const win = segWindow(session, n);
  if (!win) return;
  const tsOff = win.start + (session.info?.startTime || 0);
  const segCenterSec = win.start + win.dur * 0.5;
  const isLast = n >= segCount(session) - 1;
  const file = segFile(session, 'd' + dubIdx + '_' + n + '.ts');
  cachedBuild(file, 'a', async () => {
    if (session._aborted) throw new Error('mux session aborted');
    const startIdx = Number.isInteger(dub._activeCandIdx) && dub._activeCandIdx < rawCands.length ? dub._activeCandIdx : 0;
    const ordered = orderDubCandidates(rawCands, startIdx, rawCands.length);
    for (let k = 0; k < ordered.length; k++) {
      if (session._aborted) throw new Error('mux session aborted');
      const { ci, cand } = ordered[k];
      if (!cand?._syncDone) continue;
      try {
        const channels = dub._outChannels || 2;
        const delayMs = await resolveSegmentDelayMs(session, cand, segCenterSec, true);
        if (session._aborted) throw new Error('mux session aborted');
        const hasMoreFallbacks = k + 1 < ordered.length && !ordered[k + 1].cooled;
        const buf = await extractDubSegmentFromCandidate(cand, win, delayMs / 1000, tsOff, cand._tempo || 1.0, channels, isLast, hasMoreFallbacks ? 10000 : 16000, session, 'normal');
        if (buf && buf.length > 512) {
          cand._failCount = 0;
          cand._deadUntil = 0;
          if (genAtStart !== (dub._syncGen || 0)) {
            return { buf, noStore: true };
          }
          dub._activeCandIdx = ci;
          if (!cand._segAppliedDelay) cand._segAppliedDelay = new Map();
          cand._segAppliedDelay.set(n, delayMs);
          return buf;
        }
      } catch (e) {
        markDubCandidateFailure(dub, rawCands, ci, cand, e);
      }
    }
    throw new Error('no synchronized dub candidate available for prefetch');
  }, 'normal').catch(() => {});
}

// ---------- Playlist Generation ----------
function buildMediaPlaylist(session, prefix) {
  const n = segCount(session);
  const maxKnownDur = Math.max(SEG, ...[...session.videoSegMeta.values()].map((meta) => Number(meta.dur) || 0));
  const targetDur = session.hls ? Math.ceil(session.hls.targetDur) + 1 : Math.max(20, Math.ceil(maxKnownDur));
  const lines = [
    '#EXTM3U',
    '#EXT-X-VERSION:3',
    '#EXT-X-TARGETDURATION:' + targetDur,
    '#EXT-X-MEDIA-SEQUENCE:0',
    '#EXT-X-PLAYLIST-TYPE:VOD',
  ];
  for (let i = 0; i < n; i++) {
    const win = segWindow(session, i);
    const measured = prefix === 'v' ? session.videoSegMeta.get(i)?.dur : 0;
    lines.push('#EXTINF:' + (Number(measured) > 0 ? Number(measured) : (win ? win.dur : SEG)).toFixed(3) + ',');
    lines.push(prefix + i + '.ts');
  }
  lines.push('#EXT-X-ENDLIST');
  return lines.join('\n') + '\n';
}

function buildMasterPlaylist(session) {
  const rows = ['#EXTM3U', '#EXT-X-VERSION:4'];
  const usedNames = new Set();
  const uniqueName = (base) => {
    let nm = cleanAttr(base) || 'Audio';
    if (!usedNames.has(nm)) { usedNames.add(nm); return nm; }
    let i = 2;
    while (usedNames.has(nm + ' #' + i)) i++;
    const out = nm + ' #' + i;
    usedNames.add(out);
    return out;
  };

  const hasAnyOrigAudio = session.info?.hasOrigAudio !== false;
  const readableDubIndices = session.dubs.map((d, i) => ({ d, i })).filter(({ d }) => d && !d._unreadable).map(({ i }) => i);
  const effectiveDefaultDub = (session.defaultDubIndex >= 0 && session.defaultDubIndex < session.dubs.length && !session.dubs[session.defaultDubIndex]?._unreadable)
    ? session.defaultDubIndex
    : (readableDubIndices.length > 0 && session.defaultDubIndex >= 0 ? readableDubIndices[0] : -1);
  const hasDefaultDub = effectiveDefaultDub >= 0;

  // Put default dub first so players auto-select it cleanly; omit dead dubs when original/other audio exists
  const activeDubIndices = (readableDubIndices.length > 0 || hasAnyOrigAudio)
    ? readableDubIndices
    : session.dubs.map((_, i) => i);
  const dubIndices = activeDubIndices.slice().sort((a, b) => (a === effectiveDefaultDub ? -1 : b === effectiveDefaultDub ? 1 : a - b));
  for (const k of dubIndices) {
    const d = session.dubs[k];
    const isDef = k === effectiveDefaultDub;
    const label = uniqueName((d.langName || langDisplayName(d.langCode)) + ' · ' + (d.provider || 'Dub'));
    const langAttr = iso3(d.langCode);
    rows.push(
      '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="' + label +
      '",CHANNELS="' + (d._outChannels || 2) +
      '",LANGUAGE="' + langAttr +
      '",DEFAULT=' + (isDef ? 'YES' : 'NO') +
      ',AUTOSELECT=' + (isDef ? 'YES' : 'NO') +
      ',URI="d' + k + '.m3u8"'
    );
  }

  // Include original audio track(s) from the video source
  const origAudios = (session.info?.audios && session.info.audios.length)
    ? session.info.audios.slice(0, 6)
    : [{ i: 0, lang: iso3(session.video.langCode), title: '' }];
  const defaultOrigIdx = getDefaultOrigAudioIndex(session);

  origAudios.forEach((a, k) => {
    const isDef = !hasDefaultDub && k === defaultOrigIdx;
    const aLang = a.lang && a.lang !== 'und' ? a.lang : iso3(session.video.langCode);
    const baseLang = aLang !== 'und' ? langDisplayName(aLang) : (session.video.langName || 'Original');
    const titlePart = a.title && !a.title.toLowerCase().includes(baseLang.toLowerCase()) ? (' (' + a.title + ')') : '';
    const label = uniqueName(baseLang + titlePart + ' · ' + (session.video.provider || 'Original'));
    rows.push(
      '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="' + label +
      '",CHANNELS="' + (a._outChannels || (session._supportsAac6Ch && Number(a.channels) >= 6 ? 6 : 2)) +
      '",LANGUAGE="' + aLang.slice(0, 3) +
      '",DEFAULT=' + (isDef ? 'YES' : 'NO') +
      ',AUTOSELECT=' + (isDef ? 'YES' : 'NO') +
      ',URI="o' + k + '.m3u8"'
    );
  });

  const bw = Math.max(2000000, session.info?.bitRate || (session.video.kbps ? session.video.kbps * 1000 : 8000000));
  const w = session.info?.width || 1920;
  const h = session.info?.height || 1080;
  rows.push('#EXT-X-STREAM-INF:BANDWIDTH=' + bw + ',RESOLUTION=' + w + 'x' + h + ',AUDIO="aud"');
  rows.push('v.m3u8');
  return rows.join('\n') + '\n';
}

// ---------- Session Registry & Initialization ----------
function registerMuxSession(spec, opts = {}) {
  ensureCacheRoot();
  const normalizedVideoFallbacks = (Array.isArray(spec.videoFallbacks) ? spec.videoFallbacks : []).map((x) => ({
    url: String(x?.url || ''), headers: normalizeHeaders(x?.headers),
  }));
  const normalizedDubs = (spec.dubs || []).map((x) => ({
    url: String(x?.url || ''), headers: normalizeHeaders(x?.headers),
    langCode: String(x?.langCode || '').toLowerCase(),
    fallbacks: (Array.isArray(x?.fallbacks) ? x.fallbacks : []).map((fb) => ({
      url: String(fb?.url || ''), headers: normalizeHeaders(fb?.headers), langCode: String(fb?.langCode || '').toLowerCase(),
    })),
  }));
  const keyHash = crypto.createHash('sha1').update(JSON.stringify({
    ver: MUX_SESSION_VER,
    mediaKey: String(spec.mediaKey || ''),
    video: { url: String(spec.video?.url || ''), headers: normalizeHeaders(spec.video?.headers) },
    videoFallbacks: normalizedVideoFallbacks,
    dubs: normalizedDubs,
    defaultLangCode: String(spec.defaultLangCode || '').toLowerCase(),
    syncEnabled: spec.syncEnabled !== false,
  })).digest('hex').slice(0, 14);
  const id = 'mx_' + keyHash;
  const existing = sessions.get(id);
  if (existing) {
    existing.lastAccess = Date.now();
    if (Number(spec.expectedDurationSec) > 60 && !(existing.expectedDurationSec > 60)) {
      existing.expectedDurationSec = Number(spec.expectedDurationSec);
    }
    return id;
  }
  const dubs = (spec.dubs || []).map((d) => ({
    url: String(d.url || ''),
    headers: normalizeHeaders(d.headers),
    provider: String(d.provider || 'Audio'),
    langCode: String(d.langCode || 'und').toLowerCase(),
    langName: String(d.langName || langDisplayName(d.langCode)),
    fallbacks: (Array.isArray(d.fallbacks) ? d.fallbacks : []).map((fb) => ({ ...fb, headers: normalizeHeaders(fb?.headers) })),
  })).filter((d) => d.url);

  const defaultLangCode = String(spec.defaultLangCode || '').toLowerCase().trim();
  let defaultDubIndex = -1;
  if (defaultLangCode) {
    const want3 = iso3(defaultLangCode);
    const wantBase2 = defaultLangCode.split(/[-_]/)[0];
    defaultDubIndex = dubs.findIndex((d) => {
      if (d.langCode === defaultLangCode) return true;
      if (want3 !== 'und' && iso3(d.langCode) === want3) return true;
      const dBase2 = d.langCode.split(/[-_]/)[0];
      return wantBase2.length === 2 && dBase2.length === 2 && dBase2 === wantBase2;
    });
  }

  const session = {
    id,
    createdAt: Date.now(),
    lastAccess: Date.now(),
    mediaKey: spec.mediaKey || '',
    syncEnabled: spec.syncEnabled !== false,
    expectedDurationSec: Number(spec.expectedDurationSec) > 60 ? Number(spec.expectedDurationSec) : 0,
    _rawSpec: spec,
    video: {
      url: String(spec.video?.url || ''),
      headers: normalizeHeaders(spec.video?.headers),
      provider: String(spec.video?.provider || 'Video'),
      langCode: String(spec.video?.langCode || 'en').toLowerCase(),
      langName: String(spec.video?.langName || langDisplayName(spec.video?.langCode || 'en')),
      kbps: Number(spec.video?.kbps) || 0,
      expectedHeight: Number(spec.video?.expectedHeight) || 0,
    },
    videoFallbacks: (Array.isArray(spec.videoFallbacks) ? spec.videoFallbacks : []).map((fb) => ({
      url: String(fb?.url || ''),
      headers: normalizeHeaders(fb?.headers),
      provider: String(fb?.provider || 'Video'),
      langCode: String(fb?.langCode || 'en').toLowerCase(),
      langName: String(fb?.langName || langDisplayName(fb?.langCode || 'en')),
      kbps: Number(fb?.kbps) || 0,
      expectedHeight: Number(fb?.expectedHeight) || 0,
    })).filter((fb) => fb.url),
    dubs,
    defaultLangCode,
    defaultDubIndex,
    hls: null,
    info: null,
    _initPromise: null,
    rolling: null,
    copyDisabled: false,
    videoSegMeta: new Map(),
    _vidInFlight: new Map(),
    _activeReqs: 0,
    _masterServedAt: 0,
    lastServedVideoSeg: null,
  };
  for (const d of dubs) { d._syncGen = 0; d._outChannels = 2; }
  sessions.set(id, session);
  trimSessionRegistry(id);
  if (!opts.skipPersist) {
    supportsAac6Ch().catch(() => false);
    persistSessionsMeta();
  }
  return id;
}

function trimSessionRegistry(protectedId = null) {
  let changed = false;
  const maxSessions = getMuxCacheLimits().maxSessions;
  while (sessions.size > maxSessions) {
    const oldest = [...sessions.values()]
      .filter((s) => s.id !== protectedId && (s._activeReqs || 0) === 0)
      .sort((a, b) => a.lastAccess - b.lastAccess)[0];
    if (!oldest) return changed;
    stopRollingWorker(oldest);
    oldest._disposed = true;
    sessions.delete(oldest.id);
    try { fs.rmSync(path.join(CACHE_ROOT, oldest.id), { recursive: true, force: true }); } catch {}
    changed = true;
  }
  return changed;
}

function pickMajorityDurationCluster(entries) {
  const list = Array.isArray(entries) ? entries : [];
  const withDur = list.filter((x) => Number(x?.duration) > 60);
  if (withDur.length < 2) return { cluster: list, bestCount: withDur.length };
  let bestCount = 0;
  const counts = withDur.map((item) => {
    let c = 0;
    for (const other of withDur) {
      if (durationsCompatible(item.duration, other.duration)) c++;
    }
    if (c > bestCount) bestCount = c;
    return c;
  });
  if (bestCount < 2) return { cluster: list, bestCount };
  const cluster = withDur.filter((_, idx) => counts[idx] === bestCount);
  return { cluster, bestCount };
}

function selectVideoCandidate(viable, mismatchFallback, failoverDurationMismatches, opts = {}) {
  const targetMinH = Number(opts.targetMinH) || 0;
  const mustHaveAudio = Boolean(opts.mustHaveAudio);
  const dubRefDur = Number(opts.dubRefDur) || 0;
  const expDur = Number(opts.expDur) || 0;
  const reqDur = Number(opts.requireFailoverDuration) || 0;
  const prevBaselineVerified = Boolean(opts.baselineVerified);
  const hasAudioFn = typeof opts.candHasAudio === 'function'
    ? opts.candHasAudio
    : ((x) => Boolean((x?.hp?.separateAudio?.length) || (x?.pr?.audios?.length) || (!x?.pr && x?.hp?.passthrough)));

  const pickBestFromPool = (pool) => {
    if (!Array.isArray(pool) || !pool.length) return null;
    let picked = pool[0];
    if (picked && targetMinH >= 1200 && (picked.height || 0) < targetMinH) {
      const meetsTarget = pool.find((x) => (x.height || 0) >= targetMinH);
      if (meetsTarget) picked = meetsTarget;
    }
    if (picked && picked.ci === 0 && (picked.height || 0) < 360) {
      const better = pool.find((x) => x.ci > 0 && (x.height || 0) >= 360);
      if (better) picked = better;
    }
    if (picked && !hasAudioFn(picked)) {
      const minH = Math.min(picked.height || 0, 720);
      const withAudio = pool.find((x) => hasAudioFn(x) && (mustHaveAudio || (x.height || 0) >= minH));
      if (withAudio) picked = withAudio;
    }
    return picked;
  };

  const dubRefTrustworthy = dubRefDur > 60 && (!(expDur > 60) || durationsCompatible(dubRefDur, expDur));

  if (Array.isArray(viable) && viable.length > 0) {
    let pool = viable;
    const majority = pickMajorityDurationCluster(viable);
    if (!dubRefTrustworthy && !(expDur > 60) && viable.length >= 3 && majority.bestCount >= 2) {
      pool = majority.cluster;
    }
    const selected = pickBestFromPool(pool);
    const selDur = Number(selected?.duration) || 0;
    const matchesDub = dubRefTrustworthy && selDur > 60 && durationsCompatible(selDur, dubRefDur);
    const matchesExp = expDur > 60 && selDur > 60 && durationsCompatible(selDur, expDur);
    const matchesMajority = majority.bestCount >= 2
      && selDur > 60
      && viable.filter((x) => Number(x?.duration) > 60 && durationsCompatible(x.duration, selDur)).length >= 2;
    return {
      selected,
      rebaselined: false,
      baselineVerified: Boolean(matchesDub || matchesExp || matchesMajority),
    };
  }

  if (reqDur > 30 && Array.isArray(failoverDurationMismatches) && failoverDurationMismatches.length > 0) {
    const prevOutlierVsDub = dubRefTrustworthy && !durationsCompatible(reqDur, dubRefDur);
    const prevOutlierVsExp = expDur > 60 && !durationsCompatible(reqDur, expDur);
    if (prevOutlierVsDub) {
      const dubMatches = failoverDurationMismatches.filter((x) => Number(x?.duration) > 60 && durationsCompatible(x.duration, dubRefDur));
      if (dubMatches.length > 0) {
        return { selected: pickBestFromPool(dubMatches), rebaselined: true, baselineVerified: true };
      }
    }
    if (prevOutlierVsExp) {
      const expMatches = failoverDurationMismatches.filter((x) => Number(x?.duration) > 60 && durationsCompatible(x.duration, expDur));
      if (expMatches.length > 0) {
        return { selected: pickBestFromPool(expMatches), rebaselined: true, baselineVerified: true };
      }
    }
    const prevMatchesTrustedRef = (dubRefTrustworthy && durationsCompatible(reqDur, dubRefDur))
      || (expDur > 60 && durationsCompatible(reqDur, expDur));
    if (!prevBaselineVerified && !prevMatchesTrustedRef && failoverDurationMismatches.length >= 2) {
      const allowed = failoverDurationMismatches.filter((x) => {
        const d = Number(x?.duration) || 0;
        if (d <= 60) return false;
        if (dubRefTrustworthy && !durationsCompatible(d, dubRefDur)) return false;
        if (expDur > 60 && !durationsCompatible(d, expDur)) return false;
        return true;
      });
      const majority = pickMajorityDurationCluster(allowed);
      if (majority.bestCount >= 2 && majority.cluster.length > 0) {
        return { selected: pickBestFromPool(majority.cluster), rebaselined: true, baselineVerified: true };
      }
    }
    return { selected: null, rebaselined: false, baselineVerified: prevBaselineVerified };
  }

  if (!(reqDur > 30) && Array.isArray(mismatchFallback) && mismatchFallback.length > 0) {
    const selected = pickBestFromPool(mismatchFallback);
    return { selected, rebaselined: false, baselineVerified: false };
  }

  return { selected: null, rebaselined: false, baselineVerified: false };
}

async function ensureSessionInitialized(session, opts = {}) {
  if (session?._failoverPromise && !opts.fromFailover) {
    await session._failoverPromise.catch(() => {});
  }
  if (session.info) return session;
  if (session._initPromise) return session._initPromise;
  session._initPromise = (async () => {
    const rawPrimary = session._rawSpec?.video ? {
      url: String(session._rawSpec.video.url || ''),
      headers: normalizeHeaders(session._rawSpec.video.headers),
      provider: String(session._rawSpec.video.provider || 'Video'),
      langCode: String(session._rawSpec.video.langCode || 'en').toLowerCase(),
      langName: String(session._rawSpec.video.langName || langDisplayName(session._rawSpec.video.langCode || 'en')),
      kbps: Number(session._rawSpec.video.kbps) || 0,
      expectedHeight: Number(session._rawSpec.video.expectedHeight) || 0,
    } : session.video;
    const primaryExpectedH = Number(rawPrimary?.expectedHeight) || 0;
    const targetMinH = primaryExpectedH >= 2000 ? 1800 : (primaryExpectedH >= 1400 ? 1200 : 360);
    const failedUrls = session._failedVideoUrls instanceof Set ? session._failedVideoUrls : new Set();
    const seenCandUrls = new Set();
    const candidates = [];
    for (const c of [rawPrimary, ...(Array.isArray(session.videoFallbacks) ? session.videoFallbacks : [])]) {
      const u = String(c?.url || '');
      if (!u || seenCandUrls.has(u) || failedUrls.has(u)) continue;
      seenCandUrls.add(u);
      candidates.push({ ...c });
    }
    const isCopyableCodec = (c) => c === 'h264' || c === 'hevc' || c === 'h265';
    const defDubIdx = session.defaultDubIndex >= 0 && session.defaultDubIndex < session.dubs.length ? session.defaultDubIndex : 0;
    const primaryDub = (Array.isArray(session.dubs) && session.dubs.length > 0) ? session.dubs[defDubIdx] : null;
    const initDubMetaCache = new Map();
    const probeSingleDubMeta = (d) => {
      if (!d || !d.url) return Promise.resolve(null);
      if (initDubMetaCache.has(d)) return initDubMetaCache.get(d);
      if (d._probedMeta && (Date.now() - d._probedMeta.at) < 30000) {
        const cached = Promise.resolve(d._probedMeta);
        initDubMetaCache.set(d, cached);
        return cached;
      }
      const p = (async () => {
        const resolved = await resolveDubInputUrl(d).catch(() => ({ url: d.url, aidx: 0 }));
        const targetUrl = resolved?.url || d.url;
        const aidx = Number.isInteger(resolved?.aidx) ? resolved.aidx : 0;
        let hlsDur = 0;
        const dhp = await tryParseUpstreamHls(targetUrl, d.headers).catch(() => null);
        if (dhp && Number(dhp.duration) > 60) hlsDur = Number(dhp.duration);
        else if (targetUrl !== d.url) {
          const dhpOrig = await tryParseUpstreamHls(d.url, d.headers).catch(() => null);
          if (dhpOrig && Number(dhpOrig.duration) > 60) hlsDur = Number(dhpOrig.duration);
        }
        const hlsOk = Boolean(dhp && Array.isArray(dhp.segs) && dhp.segs.length > 0);
        let durVal = hlsDur;
        let channels = 0;
        let probed = false;
        let hasAudio = false;
        try {
          const raw = await runProc(FFPROBE, [
            '-v', 'error',
            ...buildFfprobeHeaderArgs(targetUrl, d.headers),
            '-show_entries', 'format=duration:stream=codec_type,channels',
            '-of', 'json',
            targetUrl,
          ], { timeout: 6000, maxBytes: 1024 * 1024, session, priority: 'high' });
          const j = JSON.parse(raw || '{}');
          const fDur = Number(j?.format?.duration) || 0;
          if (fDur > 60) durVal = fDur;
          const audioStreams = (Array.isArray(j?.streams) ? j.streams : []).filter((s) => s.codec_type === 'audio');
          hasAudio = audioStreams.length > 0;
          channels = Number((audioStreams[aidx] || audioStreams[0])?.channels) || 0;
          probed = true;
        } catch {}
        d._probedMeta = { url: targetUrl, aidx, duration: durVal, channels, probed, hasAudio, hlsOk, at: Date.now() };
        return { duration: durVal, channels, resolved, probed, hasAudio, hlsOk };
      })();
      initDubMetaCache.set(d, p);
      return p;
    };
    let primaryDubMetaPromise = null;
    let dubRefDurPromise = Promise.resolve(Number(session._dubRefDur) > 60 ? Number(session._dubRefDur) : 0);
    if (primaryDub && primaryDub.url) {
      primaryDubMetaPromise = probeSingleDubMeta(primaryDub).catch(() => null);
      if (!(Number(session._dubRefDur) > 60) && (candidates.length > 1 || Number(session._requireFailoverDuration) > 30)) {
        const fallbackDubs = Array.isArray(primaryDub.fallbacks) ? primaryDub.fallbacks.slice(0, 2).filter((d) => d && d.url) : [];
        const durProbes = [
          primaryDubMetaPromise.then((m) => {
            if (m && m.duration > 60) return m.duration;
            throw new Error('no primary dub duration');
          }),
          ...(!isLowMemAndroid() ? fallbackDubs.map((d) => probeSingleDubMeta(d).then((m) => {
            if (m && m.duration > 60) return m.duration;
            throw new Error('no fallback dub duration');
          })) : []),
        ];
        let dt;
        dubRefDurPromise = Promise.race([
          Promise.any(durProbes).catch(async () => {
            if (isLowMemAndroid() && fallbackDubs.length > 0) {
              for (const fb of fallbackDubs) {
                const m = await probeSingleDubMeta(fb).catch(() => null);
                if (m && m.duration > 60) return m.duration;
              }
            }
            return 0;
          }),
          new Promise((resolve) => { dt = setTimeout(() => resolve(0), 6500); }),
        ]).finally(() => { if (dt) clearTimeout(dt); });
      }
    }
    let dubRefDur = Number(session._dubRefDur) > 60 ? Number(session._dubRefDur) : 0;
    let dubRefResolved = dubRefDur > 60;
    const resolveDubRefDur = async () => {
      if (dubRefResolved) return dubRefDur;
      dubRefDur = Number(await dubRefDurPromise.catch(() => 0)) || 0;
      dubRefResolved = true;
      if (dubRefDur > 60) session._dubRefDur = dubRefDur;
      return dubRefDur;
    };
    const viable = [];
    const mismatchFallback = [];
    const failoverDurationMismatches = [];
    const candHasAudio = (x) => Boolean((x?.hp?.separateAudio?.length) || (x?.pr?.audios?.length) || (!x?.pr && x?.hp?.passthrough));
    for (let ci = 0; ci < candidates.length; ci++) {
      const cand = candidates[ci];
      if (!cand || !cand.url) continue;
      const hp = await tryParseUpstreamHls(cand.url, cand.headers).catch(() => null);
      if (hp && hp.hasByteRangeMap && candidates.length > 1) {
        console.log('[MUX-INIT-SKIP]', session.id, cand.provider, 'unsupported fMP4 BYTERANGE HLS');
        continue;
      }
      if (!hp) {
        const rd = await checkDirectCandidateReadable(cand.url, cand.headers, cand.kbps);
        if (!rd.ok) {
          console.log('[MUX-INIT-SKIP]', session.id, cand.provider, 'unreadable/slow direct video (' + rd.reason + ')');
          continue;
        }
      }
      let pr = null;
      if (hp && !hp.passthrough && Array.isArray(hp.variants) && hp.variants.length > 0) {
        let bestCopyVar = null;
        let bestAnyVar = null;
        const varsToProbe = hp.variants.slice(0, 3);
        for (let vi = 0; vi < varsToProbe.length; vi++) {
          const v = varsToProbe[vi];
          const varTimeoutMs = vi === 0 ? 10000 : 8000;
          let vt;
          const vpr = await Promise.race([
            probeMedia(v.url, cand.headers, { session, priority: 'high' }).catch(() => null),
            new Promise((resolve) => { vt = setTimeout(() => resolve(null), varTimeoutMs); }),
          ]).finally(() => { if (vt) clearTimeout(vt); });
          const vc = normalizeCodec(vpr?.vcodec || '');
          const vd = Number(vpr?.duration) || 0;
          const vw = Number(vpr?.width) || v.w || 0;
          const vh = Number(vpr?.height) || v.h || 0;
          if (Boolean(vpr?.hasVideo) && vw > 0 && vh > 0 && !STILL_VIDEO_CODECS.has(vc) && vd > 10) {
            if (!bestAnyVar) bestAnyVar = { v, pr: vpr };
            if (isCopyableCodec(vc) && vh >= 360) {
              bestCopyVar = { v, pr: vpr };
              break;
            }
          }
        }
        const pickedVar = bestCopyVar || bestAnyVar;
        if (pickedVar) {
          hp.bestVideoUrl = pickedVar.v.url;
          hp.mediaUrl = pickedVar.v.url;
          hp.bestBw = pickedVar.v.bw || hp.bestBw;
          hp.bestWidth = Number(pickedVar.pr?.width) || pickedVar.v.w || hp.bestWidth;
          hp.bestHeight = Number(pickedVar.pr?.height) || pickedVar.v.h || hp.bestHeight;
          if (Array.isArray(pickedVar.v.separateAudio)) hp.separateAudio = pickedVar.v.separateAudio;
          pr = pickedVar.pr;
        }
      } else {
        const probeUrl = (hp && hp.bestVideoUrl) ? hp.bestVideoUrl : cand.url;
        pr = await probeMedia(probeUrl, cand.headers, { session, priority: 'high' }).catch(() => null);
      }
      const okHls = Boolean(hp && hp.passthrough && Array.isArray(hp.segs) && hp.segs.length > 0);
      const duration = Number(pr?.duration) || Number(hp?.duration) || 0;
      const width = Number(pr?.width) || Number(hp?.bestWidth) || 0;
      const height = Number(pr?.height) || Number(hp?.bestHeight) || 0;
      const codec = normalizeCodec(pr?.vcodec || '');
      if (session._requireFailoverCodec && codec && codec !== normalizeCodec(session._requireFailoverCodec)) {
        continue;
      }
      const realVideo = Boolean(pr?.hasVideo) && width > 0 && height > 0 && !STILL_VIDEO_CODECS.has(codec);
      const validHls = okHls && duration > 10 && width > 0 && height > 0;
      const okMedia = realVideo && duration > 10;
      if (validHls || okMedia) {
        if (hp && hp.bestVideoUrl) cand.mediaUrl = hp.bestVideoUrl;
        if (hp && Array.isArray(hp.separateAudio) && hp.separateAudio.length) cand.separateAudio = hp.separateAudio;
        if (hp && hp.bestBw) cand.bestBw = hp.bestBw;
        if (session._requireFailoverDuration > 30 && duration > 30) {
          const maxDiff = Math.max(25, session._requireFailoverDuration * 0.04);
          if (Math.abs(duration - session._requireFailoverDuration) > maxDiff) {
            console.log('[MUX-INIT-SKIP]', session.id, cand.provider, 'duration mismatch during failover (' + Math.round(duration) + 's vs ' + Math.round(session._requireFailoverDuration) + 's)');
            failoverDurationMismatches.push({ cand, hp, pr, ci, height, duration });
            continue;
          }
        }
        const expDur = Number(session.expectedDurationSec) || 0;
        if (expDur > 60 && duration > 60) {
          const diffExp = duration - expDur;
          const maxPosExp = Math.max(105, expDur * 0.055);
          const maxNegExp = Math.max(130, expDur * 0.09);
          if (diffExp > maxPosExp || diffExp < -maxNegExp) {
            console.log('[MUX-INIT-SKIP]', session.id, cand.provider, 'duration mismatch vs expected (' + Math.round(duration) + 's vs ' + Math.round(expDur) + 's)');
            mismatchFallback.push({ cand, hp, pr, ci, height, duration });
            continue;
          }
        }
        if (!session._requireFailoverDuration && candidates.length > 1) {
          await resolveDubRefDur();
        }
        const dubRefTrustworthy = dubRefDur > 60 && (!(expDur > 60) || durationsCompatible(dubRefDur, expDur));
        if (dubRefTrustworthy && duration > 60) {
          if (!durationsCompatible(duration, dubRefDur)) {
            console.log('[MUX-INIT-SKIP]', session.id, cand.provider, 'duration mismatch vs dub (' + Math.round(duration) + 's vs ' + Math.round(dubRefDur) + 's)');
            mismatchFallback.push({ cand, hp, pr, ci, height, duration });
            continue;
          }
        }
        const entry = { cand, hp, pr, ci, height, duration };
        viable.push(entry);
        if (height >= targetMinH && (okHls || isCopyableCodec(codec)) && (candHasAudio(entry) || ci >= candidates.length - 1)) break;
      } else {
        console.log('[MUX-INIT-SKIP]', session.id, cand.provider, 'invalid video candidate (duration/resolution/codec)');
      }
    }
    if (!viable.length && failoverDurationMismatches.length > 0) {
      await resolveDubRefDur();
    }
    const expDurFinal = Number(session.expectedDurationSec) || 0;
    const selOut = selectVideoCandidate(viable, mismatchFallback, failoverDurationMismatches, {
      targetMinH,
      mustHaveAudio: session.defaultDubIndex < 0 || Number(session._requireFailoverDuration) > 0,
      dubRefDur,
      expDur: expDurFinal,
      requireFailoverDuration: Number(session._requireFailoverDuration) || 0,
      baselineVerified: Boolean(session._durationBaselineVerified),
      candHasAudio,
    });
    const selected = selOut.selected;
    session._durationBaselineVerified = Boolean(selOut.baselineVerified);
    if (selOut.rebaselined && selected) {
      console.log('[MUX-FAILOVER-REBASELINE]', session.id, selected.cand?.provider, 're-baselined duration from', Math.round(session._requireFailoverDuration) + 's to', Math.round(selected.duration) + 's');
      clearSessionVideoArtifacts(session);
      session._forceSegmentWindows = false;
      session.lastServedVideoSeg = null;
    }
    const chosen = selected?.cand || null;
    const selectedCodec = normalizeCodec(selected?.pr?.vcodec || '');
    const selectedHlsCodecs = selected?.hp?.bestCodecs || '';
    const canUseFmp4Passthrough = !selected?.hp?.isFmp4
      || (selectedCodec ? isCopyableCodec(selectedCodec) : (selectedHlsCodecs ? isFmp4MpegTsCopyAllowed('', selectedHlsCodecs) : true));
    const matchingHlsWindows = Boolean(
      selected?.hp?.passthrough
      && session._forceSegmentWindows
      && session._prevSegCount > 0
      && Math.abs((selected.hp.segs?.length || 0) - session._prevSegCount) <= 2
      && (!session._requireFailoverDuration || Math.abs((selected.hp.duration || 0) - session._requireFailoverDuration) <= 20)
    );
    const hlsParsed = (selected?.hp?.passthrough && canUseFmp4Passthrough && (!session._forceSegmentWindows || matchingHlsWindows)) ? selected.hp : null;
    const probed = selected?.pr || null;
    if (chosen && chosen.url !== session.video.url) {
      console.log('[MUX-FALLBACK]', session.id, session.video.provider, '->', chosen.provider);
      session.video = chosen;
      clearSessionVideoArtifacts(session);
    } else if (chosen) {
      session.video = chosen;
    }
    if (!chosen) throw new Error('No playable video candidate for ' + session.video.provider);
    session.hls = hlsParsed;
    const dur = (hlsParsed && hlsParsed.duration > 0)
      ? hlsParsed.duration
      : ((probed && probed.duration > 0) ? probed.duration : 5400);
    const sepAuds = (Array.isArray(session.video.separateAudio) && session.video.separateAudio.length)
      ? session.video.separateAudio.map((a, i) => ({
          i,
          lang: iso3(a.lang || session.video.langCode),
          title: a.name || '',
          codec: 'aac',
          channels: Number(a.channels) || 2,
          url: a.url,
        }))
      : null;
    const bestBitRate = Math.max(
      Number(session.video.bestBw) || 0,
      Number(probed && probed.bitRate) || 0,
      session.video.kbps ? session.video.kbps * 1000 : 0
    ) || 8000000;
    let initStartTime = (probed && Number.isFinite(probed.startTime)) ? probed.startTime : null;
    let hlsProbedFps = 0;
    if (hlsParsed && Array.isArray(hlsParsed.segs) && hlsParsed.segs[0]?.url) {
      try {
        const seg0Url = hlsParsed.segs[0].url;
        let raw0 = '';
        if (!hlsParsed.isFmp4) {
          raw0 = await runProc(FFPROBE, [
            '-v', 'error',
            ...buildFfprobeHeaderArgs(seg0Url, session.video.headers),
            '-show_entries', 'format=start_time:stream=codec_type,start_time,r_frame_rate,avg_frame_rate',
            '-of', 'json',
            seg0Url,
          ], { timeout: 8000, session, priority: 'high' });
        } else if (hlsParsed.segs[0].mapUrl) {
          session.hls = hlsParsed;
          const hdrs = { ...buildFetchHeaders(session.video.headers), Range: 'bytes=0-262143' };
          const [initBuf, segHead] = await Promise.all([
            getHlsInitBuf(session, hlsParsed.segs[0].mapUrl),
            safeMuxFetch(seg0Url, { headers: hdrs, signal: AbortSignal.timeout(6000) }).then(async ({ res: r }) => {
              if (!r.ok) throw new Error('seg0 HTTP ' + r.status);
              const ab = await r.arrayBuffer();
              return Buffer.from(ab.byteLength > 2097152 ? ab.slice(0, 2097152) : ab);
            }),
          ]);
          if (initBuf && segHead) {
            raw0 = await runProc(FFPROBE, [
              '-v', 'error',
              '-show_entries', 'format=start_time:stream=codec_type,start_time,r_frame_rate,avg_frame_rate',
              '-of', 'json',
              '-',
            ], { timeout: 5000, inputBuf: Buffer.concat([initBuf, segHead]), session, priority: 'high' });
          }
        }
        const j0 = JSON.parse(raw0 || '{}');
        const streams0 = Array.isArray(j0.streams) ? j0.streams : [];
        const vid0 = streams0.find((s) => s.codec_type === 'video');
        if (vid0) {
          hlsProbedFps = parseFpsStr(vid0.avg_frame_rate) || parseFpsStr(vid0.r_frame_rate) || 0;
        }
        const st0 = parseSignedStartTime(j0.format?.start_time)
          ?? parseSignedStartTime(vid0?.start_time)
          ?? parseSignedStartTime(streams0[0]?.start_time);
        if (initStartTime === null && Number.isFinite(st0)) initStartTime = st0;
      } catch {}
      if (!hlsProbedFps && hlsParsed.segs.length >= 10) {
        const d0 = Number(hlsParsed.segs[0].dur) || 0;
        if (d0 > 1.5 && Math.abs(Math.round(d0 * 1000 / 1.001) * 1.001 - d0 * 1000) < 0.08 && Math.abs(Math.round(d0) - d0) > 0.001) {
          hlsProbedFps = 24000 / 1001;
        }
      }
    }
    const hasOrigAudio = computeHasOrigAudio(sepAuds, probed);
    const inferredHlsCodec = /(?:av01|\bav1\b)/i.test(hlsParsed?.bestCodecs || '')
      ? 'av1'
      : (/(?:vp09|vp08|vp9|vp8)/i.test(hlsParsed?.bestCodecs || '')
        ? 'vp9'
        : (/(?:hvc1|hev1|h265)/i.test(hlsParsed?.bestCodecs || '') ? 'hevc' : 'h264'));
    session.info = {
      duration: dur,
      startTime: Number.isFinite(initStartTime) ? initStartTime : 0,
      bitRate: bestBitRate,
      width: (probed && probed.width) ? probed.width : (session.video.bestBw ? (hlsParsed?.bestWidth || 1920) : 1920),
      height: (probed && probed.height) ? probed.height : (hlsParsed?.bestHeight || 1080),
      vcodec: (probed && probed.vcodec) ? probed.vcodec : inferredHlsCodec,
      vIdx: (probed && Number.isInteger(probed.vIdx)) ? probed.vIdx : 0,
      fps: (probed && probed.fps) ? probed.fps : hlsProbedFps,
      hdr: !!(probed && probed.hdr),
      hasOrigAudio,
      audios: sepAuds || ((probed && Array.isArray(probed.audios) && probed.audios.length)
        ? probed.audios
        : [{ i: 0, lang: iso3(session.video.langCode), title: '', codec: 'aac', channels: 2 }]),
    };
    session._supportsAac6Ch = await supportsAac6Ch();
    for (const audio of session.info.audios) audio._outChannels = session._supportsAac6Ch && Number(audio.channels) >= 6 ? 6 : 2;
    if (primaryDubMetaPromise) {
      const primaryMeta = await primaryDubMetaPromise.catch(() => null);
      if (primaryMeta && primaryMeta.duration > 60 && !(session._dubRefDur > 60)) {
        session._dubRefDur = primaryMeta.duration;
      }
    }
    const isDubMetaVerified = (m) => Boolean(m && m.probed && m.hasAudio);
    const isDubMetaDead = (m) => !m || (m.probed && !m.hasAudio) || (!m.probed && !m.hlsOk);
    await Promise.all(session.dubs.map(async (dub, idx) => {
      if (idx !== defDubIdx && (isLowMemAndroid() || session.dubs.length > 3)) { dub._outChannels = 2; return; }
      const rawCands = [dub, ...(Array.isArray(dub.fallbacks) ? dub.fallbacks : [])].filter((c) => c && c.url);
      const maxInitTries = Math.min(rawCands.length, isLowMemAndroid() ? 2 : 4);
      let foundGood = false;
      let allDead = rawCands.length > 0;
      for (let ci = 0; ci < maxInitTries; ci++) {
        const cand = rawCands[ci];
        const meta = await probeSingleDubMeta(cand).catch(() => null);
        if (isDubMetaVerified(meta)) {
          dub._outChannels = session._supportsAac6Ch && meta.channels >= 6 ? 6 : 2;
          dub._unreadable = false;
          if (ci > 0) {
            const prevProv = dub.provider || 'dub';
            dub._activeCandIdx = ci;
            if (cand.provider) dub.provider = cand.provider;
            console.log('[MUX-DUB-INIT-FALLBACK]', session.id, dub.langCode || 'dub', prevProv, '->', dub.provider || ('fb#' + ci));
          }
          foundGood = true;
          allDead = false;
          break;
        }
        if (!isDubMetaDead(meta)) allDead = false;
        else {
          cand._failCount = Math.max(cand._failCount || 0, 2);
          cand._deadUntil = Date.now() + 180000;
        }
      }
      if (!foundGood) {
        dub._outChannels = 2;
        if (allDead) {
          dub._unreadable = true;
          console.log('[MUX-DUB-INIT-DEAD]', session.id, dub.langCode || 'dub', dub.provider || '', '(all dub candidates unreachable or no audio)');
        }
      }
    }));
    if (session.defaultDubIndex >= 0 && session.dubs[session.defaultDubIndex]?._unreadable) {
      const nextWorkingDub = session.dubs.findIndex((d) => d && !d._unreadable);
      if (nextWorkingDub >= 0) {
        session.defaultDubIndex = nextWorkingDub;
      } else if (session.info.hasOrigAudio !== false) {
        session.defaultDubIndex = -1;
        console.log('[MUX-DUB-INIT-FALLBACK-ORIG]', session.id, 'no working dub track; promoting original audio to default');
      }
    }
    console.log('[MUX-INIT]', session.id, session.video.provider, '+', session.dubs.map((d) => d.provider + '(' + d.langCode + ')').join('+'),
      'mode=' + (session.hls ? (session.hls.isFmp4 ? ('HLS-FMP4-COPY(' + session.info.vcodec + ')') : 'HLS-COPY') : ('MP4-COPY(' + session.info.vcodec + ')')),
      'dur=' + Math.round(session.info.duration) + 's',
      session.info.width + 'x' + session.info.height);
    session._lastVideoVerifiedAt = Date.now();
    return session;
  })();
  session._initPromise.catch(() => { session._initPromise = null; });
  return session._initPromise;
}

function clearSessionVideoArtifacts(session) {
  try {
    const dir = path.join(CACHE_ROOT, session.id);
    if (!fs.existsSync(dir)) return;
    for (const name of fs.readdirSync(dir)) {
      if (/^(?:v\d+|o\d+_\d+|rv_.*)\.(?:ts|csv)$/i.test(name)) {
        try { fs.unlinkSync(path.join(dir, name)); } catch {}
      }
    }
  } catch {}
}

const DIRECT_READABLE_CACHE_TTL_MS = 150 * 1000;
const DIRECT_READABLE_CACHE_MAX = 200;
const directReadableCache = new Map();

function setDirectReadableCache(url, val) {
  const u = String(url || '').trim();
  if (!u || !/^https?:\/\//i.test(u)) return;
  const now = Date.now();
  if (directReadableCache.size >= DIRECT_READABLE_CACHE_MAX) {
    for (const [k, v] of directReadableCache) {
      if (!v || v.exp <= now) directReadableCache.delete(k);
    }
    while (directReadableCache.size >= DIRECT_READABLE_CACHE_MAX) {
      const oldestKey = directReadableCache.keys().next().value;
      if (oldestKey === undefined) break;
      directReadableCache.delete(oldestKey);
    }
  }
  directReadableCache.set(u, { exp: now + DIRECT_READABLE_CACHE_TTL_MS, val });
}

function seedDirectReadableCache(url, ok, extra = {}) {
  const okBool = Boolean(ok);
  setDirectReadableCache(url, {
    ok: okBool,
    kbpsMeasured: Number(extra?.kbpsMeasured) || 0,
    ...(okBool ? {} : { reason: String(extra?.reason || 'seeded unhealthy') }),
    seeded: true,
  });
}

async function checkDirectCandidateReadable(url, rawHeaders, declaredKbps = 0, opts = {}) {
  const u = String(url || '').trim();
  if (!/^https?:\/\//i.test(u) || /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\//i.test(u) || isLikelyHlsInput(u)) {
    return { ok: true, kbpsMeasured: 0 };
  }
  if (!opts?.bypassCache) {
    const cached = directReadableCache.get(u);
    if (cached) {
      if (cached.exp > Date.now()) {
        return { ...cached.val, cached: true };
      }
      directReadableCache.delete(u);
    }
  }
  const hdrs = buildFetchHeaders(rawHeaders);
  const minRequiredKbps = Math.min(Math.max(1800, Math.round((Number(declaredKbps) || 4000) * 0.4)), 10000);
  const readChunk = async (rangeVal, targetBytes, hdrBudgetMs, bodyBudgetMs) => {
    const ctrl = new AbortController();
    let tBody = 0;
    let bytes = 0;
    let gotHeaders = false;
    let timer = setTimeout(() => ctrl.abort(), hdrBudgetMs);
    try {
      const { res: r } = await safeMuxFetch(u, { headers: { ...hdrs, Range: rangeVal }, signal: ctrl.signal });
      if (r.status === 416) {
        try { await r.body?.cancel(); } catch {}
        return { retryStart: true };
      }
      if (!r.ok && r.status !== 206) {
        try { await r.body?.cancel(); } catch {}
        return { ok: false, reason: 'HTTP ' + r.status };
      }
      const ct = String(r.headers.get('content-type') || '').toLowerCase();
      if (ct.includes('text/html') || ct.includes('application/xhtml')) {
        try { await r.body?.cancel(); } catch {}
        return { ok: false, reason: 'HTML error response' };
      }
      gotHeaders = true;
      tBody = Date.now();
      clearTimeout(timer);
      timer = setTimeout(() => ctrl.abort(), bodyBudgetMs);
      if (r.body && typeof r.body.getReader === 'function') {
        const rd = r.body.getReader();
        while (bytes < targetBytes) {
          const { done, value } = await rd.read();
          if (done) break;
          if (value) bytes += value.byteLength;
        }
        try { await rd.cancel(); } catch {}
      } else {
        const ab = await r.arrayBuffer();
        bytes = ab.byteLength;
      }
    } catch (e) {
      if (!gotHeaders) {
        return { ok: false, reason: e?.name === 'AbortError' ? 'mid-file range timeout' : (e?.message || 'fetch failed') };
      }
    } finally {
      clearTimeout(timer);
    }
    const dt = Math.max(1, Date.now() - (tBody || Date.now()));
    const kbpsMeasured = Math.round((bytes * 8) / dt);
    if (bytes < 65536) return { ok: false, reason: 'insufficient data (' + bytes + 'B)' };
    if (kbpsMeasured < minRequiredKbps) {
      return { ok: false, reason: 'throttled ' + kbpsMeasured + 'kbps<' + minRequiredKbps + 'kbps' };
    }
    return { ok: true, kbpsMeasured };
  };
  const first = await readChunk('bytes=16777216-18874367', 2 * 1024 * 1024, 2800, 1800);
  const result = (first && first.retryStart)
    ? await readChunk('bytes=0-1048575', 1024 * 1024, 2200, 1500)
    : first;
  if (result && typeof result.ok === 'boolean') {
    setDirectReadableCache(u, result);
  }
  return result;
}

async function isCurrentSessionVideoHealthy(session) {
  if (!session || !session.info || !session.video?.url) return false;
  if (!session.hls && !isLikelyHlsInput(session.video.mediaUrl || session.video.url)) {
    const rd = await checkDirectCandidateReadable(session.video.url, session.video.headers, session.video.kbps, { bypassCache: true });
    return rd.ok;
  }
  const target = session.hls?.segs?.[0]?.url || session.video.mediaUrl || session.video.url;
  try {
    const hdrs = buildFetchHeaders(session.video.headers);
    const { res: r } = await safeMuxFetch(target, { headers: hdrs, signal: AbortSignal.timeout(3500) });
    try { await r.body?.cancel(); } catch {}
    return r.ok || r.status === 206;
  } catch {
    return false;
  }
}

async function tryFailoverSessionVideo(session, reason, opts = {}) {
  if (!session || session._disposed) return false;
  if (session._failoverCooldownUntil && Date.now() < session._failoverCooldownUntil) return false;
  if (session._failoverPromise) return session._failoverPromise;
  session._failoverPromise = (async () => {
    session._failedVideoUrls = session._failedVideoUrls instanceof Set ? session._failedVideoUrls : new Set();
    const deadUrl = String(session.video?.url || '');
    const deadProvider = session.video?.provider || 'Video';
    if (deadUrl) session._failedVideoUrls.add(deadUrl);
    const rawPrimary = session._rawSpec?.video;
    const remaining = [rawPrimary, ...(Array.isArray(session.videoFallbacks) ? session.videoFallbacks : [])]
      .filter((c) => c && c.url && !session._failedVideoUrls.has(String(c.url)));
    if (!remaining.length) return false;
    console.log('[MUX-FAILOVER]', session.id, deadProvider, 'failed (' + reason + '); trying', remaining.length, 'fallback(s)');
    emitDiag({ kind: 'mux_failover', provider: deadProvider, media: session.id, msg: String(reason || '') });
    const prevVideo = session.video;
    const prevInfo = session.info;
    const prevHls = session.hls;
    const prevCopyDisabled = session.copyDisabled;
    const prevLastServed = session.lastServedVideoSeg;
    const prevForceWin = session._forceSegmentWindows;
    const prevSegMeta = new Map(session.videoSegMeta);
    stopRollingWorker(session);
    if (!opts.requireCodec) clearSessionVideoArtifacts(session);
    session._requireFailoverCodec = opts.requireCodec || null;
    session._requireFailoverDuration = Number(opts.requireDuration) || 0;
    session._prevSegCount = Number(opts.prevSegCount) || 0;
    if (opts.forceSegmentWindows) session._forceSegmentWindows = true;
    session.info = null;
    session.hls = null;
    session._initPromise = null;
    session.copyDisabled = false;
    session._warmed = false;
    if (!opts.requireCodec) {
      session.lastServedVideoSeg = null;
    }
    session.videoSegMeta.clear();
    if (session._syncCache instanceof Map) session._syncCache.clear();
    try {
      await ensureSessionInitialized(session, { fromFailover: true });
      // Invalidate segment work started on the old source so new requests do not join it.
      session._videoGen = (session._videoGen || 0) + 1;
      const sessionDir = path.join(CACHE_ROOT, session.id) + path.sep;
      for (const key of [...pendingSegs.keys()]) {
        if (key.startsWith(sessionDir) && /^(?:v\d+|o\d+_\d+)\.ts$/.test(key.slice(sessionDir.length))) pendingSegs.delete(key);
      }
      session._syncStarted = false;
      const resetSyncState = (target) => {
        if (!target) return;
        target._syncDone = false;
        target._syncStarted = false;
        target._syncPromise = null;
        target._syncResult = null;
        target._delayMs = undefined;
        target._tempo = 1.0;
        target._warmupStarted = false;
        target._isPiecewiseSync = false;
        target._syncAnchors = [];
        target._failedAnchorBuckets = null;
        target._anchorInFlight = null;
        target._segAppliedDelay = null;
        target._syncGen = (target._syncGen || 0) + 1;
      };
      for (let di = 0; di < (session.dubs?.length || 0); di++) {
        const d = session.dubs[di];
        resetSyncState(d);
        if (Array.isArray(d.fallbacks)) {
          for (const fb of d.fallbacks) resetSyncState(fb);
        }
        removeDubCache(session, di);
      }
      startAllSyncMeasurements(session);
      return true;
    } catch (e) {
      console.error('[MUX-FAILOVER-ERR]', session.id, e.message);
      if (deadUrl) session._failedVideoUrls.delete(deadUrl);
      session._failoverCooldownUntil = Date.now() + 20000;
      session.video = prevVideo;
      session.info = prevInfo;
      session.hls = prevHls;
      session.copyDisabled = prevCopyDisabled;
      session.lastServedVideoSeg = prevLastServed;
      session._forceSegmentWindows = prevForceWin;
      session.videoSegMeta = prevSegMeta;
      session._initPromise = null;
      return false;
    } finally {
      session._requireFailoverCodec = null;
      session._requireFailoverDuration = 0;
      session._prevSegCount = 0;
    }
  })();
  try {
    return await session._failoverPromise;
  } finally {
    session._failoverPromise = null;
  }
}

// ---------- HTTP Response Helper & Handler ----------
function sendBuf(req, res, buf, contentType, extraHeaders = {}) {
  const total = buf.length;
  const isHead = String(req?.method || 'GET').toUpperCase() === 'HEAD';
  const base = {
    'Content-Type': contentType,
    'Access-Control-Allow-Origin': '*',
    'Accept-Ranges': 'bytes',
    ...extraHeaders,
  };
  const range = req?.headers?.range;
  const rm = range && /^bytes=(\d*)-(\d*)$/i.exec(String(range).trim());
  if (rm) {
    if ((rm[1] === '' && rm[2] === '') || (rm[1] === '' && !(Number(rm[2]) > 0))) {
      res.writeHead(416, { ...base, 'Content-Range': 'bytes */' + total });
      res.end();
      return;
    }
    const start = rm[1] === '' ? Math.max(0, total - Number(rm[2])) : Number(rm[1]);
    const end = (rm[1] === '' || rm[2] === '') ? total - 1 : Math.min(total - 1, Number(rm[2]));
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || start >= total) {
      res.writeHead(416, { ...base, 'Content-Range': 'bytes */' + total });
      res.end();
      return;
    }
    const slice = buf.subarray(start, end + 1);
    res.writeHead(206, { ...base, 'Content-Range': 'bytes ' + start + '-' + end + '/' + total, 'Content-Length': slice.length });
    res.end(isHead ? undefined : slice);
    return;
  }
  res.writeHead(200, { ...base, 'Content-Length': total });
  res.end(isHead ? undefined : buf);
}

// Longest time an audio segment request may stay unanswered. If a player gives up on the first segments of one
// audio track, it can reject the whole audio group and open the stream without any audio track.
const audioReplyLimits = { firstOrigMs: 20000, firstDubMs: 30000, laterMs: 45000 };
const AUDIO_REPLY_LATE = Symbol('audio reply late');

async function untilDeadline(promise, deadlineAt) {
  let timer;
  promise.catch(() => {});
  try {
    return await Promise.race([
      promise,
      new Promise((resolve) => { timer = setTimeout(() => resolve(AUDIO_REPLY_LATE), Math.max(0, deadlineAt - Date.now())); }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

// `view` holds the last known timeline, because session.info is empty while a failover is running.
async function buildLateAudioReply(view, kind, trackIdx, n) {
  const win = segWindow(view, n);
  if (!win) return null;
  const baseStartTime = view.info?.startTime || 0;
  const track = kind === 'd' ? view.dubs?.[trackIdx] : view.info?.audios?.[trackIdx];
  return makeSilenceSegment(win.start + baseStartTime, win.dur, track?._outChannels || 2, {
    winStart: win.start, baseStartTime, isFirstSeg: n === 0, isLast: n >= segCount(view) - 1,
  });
}

async function handleMuxRequest(req, res, muxId, fileName) {
  const method = String(req?.method || 'GET').toUpperCase();
  if (method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
      'Access-Control-Allow-Headers': 'Range, Content-Type, Accept, Origin',
      'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Accept-Ranges',
      'Access-Control-Max-Age': '86400',
    });
    res.end();
    return;
  }
  ensureCacheRoot();
  const session = sessions.get(muxId);
  if (!session) {
    res.writeHead(404, { 'Content-Type': 'text/plain', 'Access-Control-Allow-Origin': '*' });
    res.end(method === 'HEAD' ? undefined : 'Mux session not found');
    return;
  }
  session.lastAccess = Date.now();
  session._aborted = false;
  session._activeReqs = (session._activeReqs || 0) + 1;
  if (Date.now() - (session._metaPersistAt || 0) > 30000) persistSessionsMeta();
  try {
    if (fileName === 'master.m3u8' && method !== 'HEAD' && isLowMemAndroid()) {
      abortStaleMuxSessions({ excludeId: session.id, idleMs: 0 });
    }
    const audioReq = method === 'HEAD' ? null : /^([od])(\d+)_(\d+)\.ts$/.exec(fileName);
    const audioDeadlineAt = audioReq
      ? Date.now() + (Number(audioReq[3]) > 1 ? audioReplyLimits.laterMs : (audioReq[1] === 'o' ? audioReplyLimits.firstOrigMs : audioReplyLimits.firstDubMs))
      : 0;
    const replyLate = async () => {
      const buf = await buildLateAudioReply(session._timelineView, audioReq[1], Number(audioReq[2]), Number(audioReq[3]));
      if (!buf) return false;
      console.log('[MUX-AUDIO-LATE]', session.id, fileName, '-> silence, real audio still loading');
      sendBuf(req, res, buf, 'video/mp2t', { 'Cache-Control': 'no-store' });
      return true;
    };
    const ready = ensureSessionInitialized(session);
    if (audioReq && session._timelineView) {
      if (await untilDeadline(ready, audioDeadlineAt) === AUDIO_REPLY_LATE && await replyLate()) return;
    }
    await ready;
    session._timelineView = { info: session.info, hls: session.hls, dubs: session.dubs };
    if (fileName === 'master.m3u8') {
      if (method !== 'HEAD') {
        if (Array.isArray(session.videoFallbacks) && session.videoFallbacks.length > 0 && Date.now() - (session._lastVideoVerifiedAt || 0) > 45000) {
          const healthy = await isCurrentSessionVideoHealthy(session);
          if (!healthy) await tryFailoverSessionVideo(session, 'master health recheck failed');
          else session._lastVideoVerifiedAt = Date.now();
        }
        session._masterServedAt = Date.now();
        // Warm up segment 0 video & default audio immediately
        if (!session._warmed) {
          session._warmed = true;
          getVideoSegment(session, 0, { warmup: true }).catch(() => {});
          if (session.defaultDubIndex >= 0) getDubAudioSegment(session, session.defaultDubIndex, 0).catch(() => {});
          else getOrigAudioSegment(session, getDefaultOrigAudioIndex(session), 0).catch(() => {});
        }
        if (isLowMemAndroid()) {
          setTimeout(() => { if (!session._disposed && !session._aborted) startAllSyncMeasurements(session); }, 3500).unref?.();
        } else if (!session.hls && !(session.info?.audios?.[0]?.url)) {
          setTimeout(() => { if (!session._disposed && !session._aborted) startAllSyncMeasurements(session); }, 900).unref?.();
        } else {
          startAllSyncMeasurements(session);
        }
      }
      const pl = buildMasterPlaylist(session);
      if (method !== 'HEAD') rememberAdvertisedOrigAudio(session);
      sendBuf(req, res, Buffer.from(pl, 'utf8'), 'application/vnd.apple.mpegurl', { 'Cache-Control': 'no-cache' });
      return;
    }
    if (fileName === 'v.m3u8') {
      const pl = buildMediaPlaylist(session, 'v');
      sendBuf(req, res, Buffer.from(pl, 'utf8'), 'application/vnd.apple.mpegurl', { 'Cache-Control': 'no-cache' });
      return;
    }
    let m;
    if ((m = /^([od])(\d+)\.m3u8$/.exec(fileName))) {
      const trackIdx = Number(m[2]);
      const maxTracks = m[1] === 'o' ? origTrackCount(session) : (session.dubs?.length || 0);
      if (trackIdx < 0 || trackIdx >= maxTracks) {
        res.writeHead(404, { 'Content-Type': 'text/plain', 'Access-Control-Allow-Origin': '*' });
        res.end(method === 'HEAD' ? undefined : 'Track not found');
        return;
      }
      const pl = buildMediaPlaylist(session, m[1] + m[2] + '_');
      sendBuf(req, res, Buffer.from(pl, 'utf8'), 'application/vnd.apple.mpegurl', { 'Cache-Control': 'no-cache' });
      return;
    }
    const tryServeCachedHead = async (cacheControl) => {
      if (method !== 'HEAD') return false;
      const cachedFile = path.join(CACHE_ROOT, session.id, fileName);
      try {
        const st = await fs.promises.stat(cachedFile);
        if (st.size > 0) {
          const range = req?.headers?.range;
          const base = {
            'Content-Type': 'video/mp2t',
            'Access-Control-Allow-Origin': '*',
            'Accept-Ranges': 'bytes',
            'Cache-Control': cacheControl,
          };
          const rm = range && /^bytes=(\d*)-(\d*)$/i.exec(String(range).trim());
          if (rm) {
            if ((rm[1] === '' && rm[2] === '') || (rm[1] === '' && !(Number(rm[2]) > 0))) {
              res.writeHead(416, { ...base, 'Content-Range': 'bytes */' + st.size });
              res.end();
              return true;
            }
            const start = rm[1] === '' ? Math.max(0, st.size - Number(rm[2])) : Number(rm[1]);
            const end = (rm[1] === '' || rm[2] === '') ? st.size - 1 : Math.min(st.size - 1, Number(rm[2]));
            if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || start >= st.size) {
              res.writeHead(416, { ...base, 'Content-Range': 'bytes */' + st.size });
              res.end();
              return true;
            }
            res.writeHead(206, { ...base, 'Content-Range': 'bytes ' + start + '-' + end + '/' + st.size, 'Content-Length': (end - start + 1) });
            res.end();
            return true;
          }
          res.writeHead(200, { ...base, 'Content-Length': st.size });
          res.end();
          return true;
        }
      } catch {}
      if (!req?.headers?.range) {
        res.writeHead(200, {
          'Content-Type': 'video/mp2t',
          'Access-Control-Allow-Origin': '*',
          'Accept-Ranges': 'bytes',
          'Cache-Control': cacheControl,
        });
        res.end();
        return true;
      }
      return false;
    };
    if ((m = /^v(\d+)\.ts$/.exec(fileName))) {
      const n = Number(m[1]);
      if (!segWindow(session, n)) {
        res.writeHead(404, { 'Content-Type': 'text/plain', 'Access-Control-Allow-Origin': '*' });
        res.end(method === 'HEAD' ? undefined : 'Segment out of range');
        return;
      }
      if (await tryServeCachedHead('public, max-age=600')) return;
      const buf = await getVideoSegment(session, n);
      if (method !== 'HEAD') {
        session.lastServedVideoSeg = n;
        session._lastVideoServedOkAt = Date.now();
        prunePlayedSegments(session, n);
      }
      sendBuf(req, res, buf, 'video/mp2t', { 'Cache-Control': 'public, max-age=600' });
      return;
    }
    if ((m = /^o(\d+)_(\d+)\.ts$/.exec(fileName))) {
      const trackIdx = Number(m[1]);
      const segIdx = Number(m[2]);
      if (trackIdx < 0 || trackIdx >= origTrackCount(session) || !segWindow(session, segIdx)) {
        res.writeHead(404, { 'Content-Type': 'text/plain', 'Access-Control-Allow-Origin': '*' });
        res.end(method === 'HEAD' ? undefined : 'Segment out of range');
        return;
      }
      if (await tryServeCachedHead('public, max-age=600')) return;
      const work = getOrigAudioSegment(session, trackIdx, segIdx);
      let result = audioReq ? await untilDeadline(work, audioDeadlineAt) : await work;
      if (result === AUDIO_REPLY_LATE) {
        if (await replyLate()) return;
        result = await work;
      }
      const buf = result?.noStore ? result.buf : result;
      if (method !== 'HEAD') {
        prunePlayedSegments(session, Math.max(Number.isInteger(session.lastServedVideoSeg) ? session.lastServedVideoSeg : 0, segIdx));
      }
      sendBuf(req, res, buf, 'video/mp2t', { 'Cache-Control': result?.noStore ? 'no-store' : 'public, max-age=600' });
      return;
    }
    if ((m = /^d(\d+)_(\d+)\.ts$/.exec(fileName))) {
      const dubIdx = Number(m[1]);
      const segIdx = Number(m[2]);
      if (dubIdx < 0 || dubIdx >= (session.dubs?.length || 0) || !segWindow(session, segIdx)) {
        res.writeHead(404, { 'Content-Type': 'text/plain', 'Access-Control-Allow-Origin': '*' });
        res.end(method === 'HEAD' ? undefined : 'Segment out of range');
        return;
      }
      if (await tryServeCachedHead('no-cache')) return;
      const work = getDubAudioSegment(session, dubIdx, segIdx);
      let result = audioReq ? await untilDeadline(work, audioDeadlineAt) : await work;
      if (result === AUDIO_REPLY_LATE) {
        if (await replyLate()) return;
        result = await work;
      }
      const buf = result?.noStore ? result.buf : result;
      if (method !== 'HEAD') {
        prunePlayedSegments(session, Math.max(Number.isInteger(session.lastServedVideoSeg) ? session.lastServedVideoSeg : 0, segIdx));
      }
      sendBuf(req, res, buf, 'video/mp2t', { 'Cache-Control': result?.noStore ? 'no-store' : 'no-cache' });
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/plain', 'Access-Control-Allow-Origin': '*' });
    res.end(method === 'HEAD' ? undefined : 'Not found');
  } catch (e) {
    console.error('[MUX-ERR]', muxId, fileName, e.message);
    emitDiag({ kind: 'mux_err', provider: session.video?.provider || '', media: muxId, msg: fileName + ': ' + (e?.message || String(e)) });
    if (!res.headersSent) {
      res.writeHead(502, { 'Content-Type': 'text/plain', 'Access-Control-Allow-Origin': '*' });
      res.end(method === 'HEAD' ? undefined : 'Mux error');
    }
  } finally {
    session._activeReqs = Math.max(0, (session._activeReqs || 1) - 1);
    if (trimSessionRegistry()) persistSessionsMeta();
  }
}

// ---------- Disk & Session Housekeeping ----------
function dirSize(p) {
  let total = 0;
  try {
    const st = fs.statSync(p);
    if (st.isFile()) return st.size;
    for (const f of fs.readdirSync(p)) total += dirSize(path.join(p, f));
  } catch {}
  return total;
}

async function dirSizeAsync(p) {
  let total = 0;
  try {
    const st = await fs.promises.stat(p);
    if (st.isFile()) return st.size;
    const entries = await fs.promises.readdir(p);
    for (const f of entries) total += await dirSizeAsync(path.join(p, f));
  } catch {}
  return total;
}

let housekeepingInFlight = false;
async function housekeeping() {
  if (housekeepingInFlight) return;
  housekeepingInFlight = true;
  try {
    const now = Date.now();
    let expired = false;
    for (const [id, s] of [...sessions.entries()]) {
      if (now - s.lastAccess > SESSION_IDLE_MS && (s._activeReqs || 0) === 0) {
        stopRollingWorker(s);
        s._disposed = true;
        sessions.delete(id);
        await fs.promises.rm(path.join(CACHE_ROOT, id), { recursive: true, force: true }).catch(() => {});
        expired = true;
      }
    }
    if (expired) persistSessionsMeta();
    let names;
    try {
      names = await fs.promises.readdir(CACHE_ROOT);
    } catch {
      return;
    }
    const dirs = [];
    for (const n of names) {
      const full = path.join(CACHE_ROOT, n);
      let mt = 0;
      try { mt = (await fs.promises.stat(full)).mtimeMs; } catch {}
      const bytes = await dirSizeAsync(full);
      dirs.push({ n, full, mt, bytes, active: sessions.has(n) });
    }
    dirs.sort((a, b) => a.mt - b.mt);
    let total = dirs.reduce((acc, d) => acc + d.bytes, 0);
    const maxCacheBytes = getMuxCacheLimits().maxCacheBytes;
    for (const d of dirs) {
      if (total <= maxCacheBytes) break;
      if (d.n === '.mux-version' || d.n === 'sessions.json' || d.n === 'sessions.json.tmp') continue;
      if (d.active) continue;
      await fs.promises.rm(d.full, { recursive: true, force: true }).catch(() => {});
      total -= d.bytes;
    }
  } catch {} finally {
    housekeepingInFlight = false;
  }
}

function getMuxSessionStatus(muxId) {
  const s = sessions.get(muxId);
  if (!s) return null;
  return {
    id: s.id,
    video: s.video.provider,
    mode: s.hls ? 'hls-copy' : (s.copyDisabled ? 'transcode' : 'mp4-copy'),
    dubs: s.dubs.map((d) => ({
      provider: d.provider,
      lang: d.langCode,
      syncDone: !!d._syncDone,
      delayMs: d._delayMs ?? null,
      tempo: d._tempo ?? 1.0,
      result: d._syncResult || null,
    })),
  };
}

ensureCacheRoot();

module.exports = {
  registerMuxSession,
  handleMuxRequest,
  buildMasterPlaylist,
  getDefaultOrigAudioIndex,
  resolveDefaultOrigAudioIndex,
  getMuxSessionStatus,
  setDiagHook,
  segCount,
  segWindow,
  ensureSessionInitialized,
  langDisplayName,
  iso3,
  assertSafeFfmpegInput,
  isLikelyHlsInput,
  parseHlsDemuxerArgs,
  getHlsDemuxerArgs,
  buildFfmpegInputArgs,
  buildFfprobeHeaderArgs,
  correlateAsymmetric,
  durationsCompatible,
  sendBuf,
  isSafeMuxTargetAsync,
  isIdenticalAudioVerdict,
  markFakeDub,
  abortMuxSession,
  abortStaleMuxSessions,
  getMuxPoolLimits,
  getMuxCacheLimits,
  acquireProcSlot,
  _procGate: procGate,
  buildMasterPlaylist,
  markDubCandidateFailure,
  aacNonOverlappingTrimSec,
  alignAacOutputTsOffset,
  computeAacSegmentTiming,
  killAllMuxProcesses,
  seedDirectReadableCache,
  checkDirectCandidateReadable,
  tryParseUpstreamHls,
  isFmp4MpegTsCopyAllowed,
  buildFmp4ToTsArgs,
  selectVideoCandidate,
  cachedBuild,
  safeReplaceFileAsync,
  housekeeping,
  pickHlsAudioWindowSegs,
  shouldAllowOrigAudioFailover,
  buildOrigAudioSegment,
  resolveEffectiveOrigTrackIndex,
  computeHasOrigAudio,
  _audioReplyLimits: audioReplyLimits,
  _sessions: sessions,
  _globalActiveProcs: globalActiveProcs,
  isKnownFakeDub,
};

