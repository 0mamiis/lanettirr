// TR Hub: Turk CS3 + Nuvio saglayicilarini birlestirir, TorrentLIO kaynagini ekler, Torrentio tarzi ayar sayfasi sunar.
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import dns from 'node:dns';
import { fileURLToPath } from 'node:url';
import { runScraper } from '../kraptor-bridge/nuvio-host.mjs';
import { loadScrapersAsync, cachedTextAsync } from '../kraptor-bridge/plugins.mjs';
import * as bb from '../kraptor-bridge/bigbull.mjs';
import { buildSignedPxUrl } from '../kraptor-bridge/safe-curl.mjs';
import { pinnedFetch } from '../unified/pinned-net.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.HUB_PORT || 7100);
const HOST = process.env.HUB_HOST || '127.0.0.1';
const CLIENT_HOST = (HOST === '0.0.0.0' || HOST === '::') ? (process.env.PUBLIC_HOST || '127.0.0.1') : HOST;
const IS_TERMUX = Boolean(process.env.IS_TERMUX === '1' || process.env.TERMUX_VERSION || (process.env.PREFIX && String(process.env.PREFIX).includes('com.termux')));
const IS_LOW_MEM = (() => {
  if (process.env.IS_LOW_MEM === '1') return true;
  if (process.env.IS_LOW_MEM === '0') return false;
  if (IS_TERMUX) return true;
  let memBytes = os.totalmem();
  if (process.platform === 'linux') {
    for (const cg of ['/sys/fs/cgroup/memory.max', '/sys/fs/cgroup/memory/memory.limit_in_bytes']) {
      try {
        const raw = fs.readFileSync(cg, 'utf8').trim();
        if (!raw || raw === 'max') continue;
        const n = Number(raw);
        if (Number.isFinite(n) && n > 0 && n < 1125899906842624) memBytes = Math.min(memBytes, n);
      } catch {}
    }
  }
  return memBytes > 0 && memBytes <= 4.5 * 1024 * 1024 * 1024;
})();
const rawNuConc = process.env.NU_CONC;
const NU_CONC = (rawNuConc !== undefined && rawNuConc !== '') ? (Number(rawNuConc) || 0) : (IS_LOW_MEM ? 4 : 0);
const CACHE_MAX = IS_LOW_MEM ? 40 : 120;
const PROV_SESSIONS_MAX = IS_LOW_MEM ? 16 : 32;
const META_CACHE_MAX = IS_LOW_MEM ? 100 : 300;
const rawTlWarm = process.env.TL_WARM;
const TL_WARM_MAX = (rawTlWarm !== undefined && rawTlWarm !== '')
  ? Math.max(0, Number(rawTlWarm) || 0)
  : (IS_LOW_MEM || process.env.TL_LITE === '1' ? 0 : 6);
let nuActive = 0; const nuQ = [];
const limitRun = (fn) => NU_CONC <= 0 ? fn() : new Promise((res, rej) => { const go = () => { nuActive++; fn().then(res, rej).finally(() => { nuActive--; const n = nuQ.shift(); if (n) n(); }); }; if (nuActive < NU_CONC) go(); else nuQ.push(go); });
const BRIDGE_ORIGIN = process.env.BRIDGE_ORIGIN || 'http://127.0.0.1:7000';
const SETTINGS = path.join(HERE, 'settings.json');
const LOG = path.join(HERE, 'hub.log');
const CS_HOST = process.env.BB_HOST || 'http://127.0.0.1:7200';
const CS_REPOS_FILE = path.join(HERE, '..', 'cs-host', 'repos.txt');
function getCsHostHeaders() {
  const envTok = String(process.env.CS_HOST_TOKEN || '').trim();
  if (envTok) return { 'X-CS-Host-Token': envTok };
  try {
    const tok = fs.readFileSync(path.join(HERE, '..', 'cs-host', '.cs-host-token'), 'utf8').trim();
    return tok ? { 'X-CS-Host-Token': tok } : {};
  } catch { return {}; }
}
const TMDB_KEYS = [
  String(process.env.TMDB_API_KEY || '').trim(),
  '439c478a771f35c05022f9feabcca01c',
  '1c29a5198ee1854bd5eb45dbe8d17d92',
].filter(Boolean);
const TMDB = TMDB_KEYS[0] || '';
const VALID_ID_RE = /^(?:tt\d+)(?::\d+:\d+)?$/;
const VALID_IMDB_RE = /^tt\d+$/;
const HUB_AUTH_TOKEN = process.env.HUB_AUTH_TOKEN || (HOST === '127.0.0.1' || HOST === 'localhost' || HOST === '::1' ? '' : crypto.randomBytes(24).toString('hex'));
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36';
const JSON_H = { 'access-control-allow-origin': '*', 'content-type': 'application/json; charset=utf-8' };
const TTL = 30 * 60 * 1000;
process.on('uncaughtException', (e) => { try { fs.appendFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'hub.log'), new Date().toISOString() + ' uncaught ' + (e && e.stack || e) + '\n'); } catch {} });
process.on('unhandledRejection', (e) => { try { fs.appendFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'hub.log'), new Date().toISOString() + ' unhandled ' + (e && e.stack || e) + '\n'); } catch {} });
if (process.platform !== 'win32') { try { process.on('SIGHUP', () => {}); } catch {} }

export const TORRENTIO_PROVIDERS = ['yts', 'eztv', 'rarbg', '1337x', 'thepiratebay', 'kickasstorrents', 'torrentgalaxy', 'magnetdl', 'horriblesubs', 'nyaasi', 'tokyotosho', 'anidex', 'rutor', 'rutracker', 'comando', 'bludv', 'micoleaodublado', 'torrent9', 'ilcorsaronero', 'mejortorrent', 'wolfmax4k', 'cinecalidad', 'besttorrents'];
export const QUALITY_FILTERS = ['4k', '1080p', '720p', '480p', 'brremux', 'hdrall', 'dolbyvision', 'dolbyvisionwithhdr', '3d', 'scr', 'cam', 'unknown'];
export const TORRENTIO_SORT = { qualitysize: 'Kalite, sonra boyut', quality: 'Kalite', seeders: 'Seeder sayisi', size: 'Boyut' };
const DEFAULTS = {
  dedupe: true,
  sort: 'az',            // az | quality
  minRes: 0,             // 0 = hepsi
  hidden: [],            // kapatilan saglayici adlari
  csRepos: [],           // repos.txt'ten gelir
  nuvioRepos: [],        // { url, enabled }
  torrentlio: { enabled: false, mode: 'mux', maxDubs: 8, base: 'https://torrentio.strem.fun', providers: ['yts', 'eztv', '1337x', 'thepiratebay', 'torrentgalaxy', 'nyaasi'], sort: 'qualitysize', qualityfilter: ['scr', 'cam', '480p'], limit: 3, language: '', maxStreams: 24 },
};
let logWrites = 0;
const appendLogCapped = (file, line) => {
  fs.promises.appendFile(file, line).then(() => {
    if (++logWrites % 64 !== 0) return;
    return fs.promises.stat(file).then((st) => { if (st.size > 2 * 1024 * 1024) return fs.promises.rename(file, file + '.old').catch(() => fs.promises.truncate(file, 0).catch(() => {})); }).catch(() => {});
  }).catch(() => {});
};
const log = (...a) => appendLogCapped(LOG, new Date().toISOString() + ' ' + a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ') + '\n');

export function loadSettings() {
  let s = {};
  try { s = JSON.parse(fs.readFileSync(SETTINGS, 'utf8')); } catch {}
  const out = { ...DEFAULTS, ...s, torrentlio: { ...DEFAULTS.torrentlio, ...(s.torrentlio || {}) } };
  try { out.csRepos = fs.readFileSync(CS_REPOS_FILE, 'utf8').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => ({ url: l.replace(/^#\s*/, ''), enabled: !l.startsWith('#') })); } catch {}
  return out;
}
function saveSettings(s) {
  const { csRepos, ...rest } = s;
  writeFileAtomicSync(SETTINGS, JSON.stringify(rest, null, 2));
  if (csRepos) writeFileAtomicSync(CS_REPOS_FILE, csRepos.map((r) => (r.enabled ? '' : '# ') + r.url).join('\n') + '\n');
}
function writeFileAtomicSync(file, data) {
  const dir = path.dirname(file);
  const tmp = path.join(dir, '.' + path.basename(file) + '.' + process.pid + '.' + Date.now() + '.' + Math.random().toString(36).slice(2) + '.tmp');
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
async function writeFileAtomicAsync(file, data) {
  const dir = path.dirname(file);
  const tmp = path.join(dir, '.' + path.basename(file) + '.' + process.pid + '.' + Date.now() + '.' + Math.random().toString(36).slice(2) + '.tmp');
  await fs.promises.writeFile(tmp, data);
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await fs.promises.rename(tmp, file);
        return;
      } catch (e) {
        if (e && (e.code === 'EPERM' || e.code === 'EBUSY' || e.code === 'EACCES')) {
          if (attempt < 2) {
            await new Promise((r) => setTimeout(r, 25 * (attempt + 1)));
            continue;
          }
          await fs.promises.copyFile(tmp, file);
          await fs.promises.unlink(tmp).catch(() => {});
          return;
        }
        throw e;
      }
    }
  } catch (e) {
    await fs.promises.unlink(tmp).catch(() => {});
    throw e;
  }
}
function makeDebouncedJsonWriter(file, map, maxEntries = 500, delayMs = 2000) {
  let timer = null;
  let writing = false;
  let dirty = false;
  const flush = async () => {
    if (writing) { dirty = true; return; }
    writing = true;
    try {
      do {
        dirty = false;
        capMap(map, maxEntries);
        const payload = JSON.stringify(Object.fromEntries(map));
        await writeFileAtomicAsync(file, payload);
      } while (dirty);
    } catch {} finally {
      writing = false;
    }
  };
  return () => {
    dirty = true;
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      flush().catch(() => {});
    }, delayMs);
    timer.unref?.();
  };
}

// ---------- meta ----------
const TRHUB_PREFETCH = process.env.TRHUB_PREFETCH === '1';
const TRHUB_SPEED_PROBE = process.env.TRHUB_SPEED_PROBE === '1';
function capMap(m, max) { while (m.size > max) m.delete(m.keys().next().value); }
const META_HIT_TTL = 6 * 3600e3;
const META_MISS_TTL = 15e3;
const metaCache = new Map();
export async function metaFor(type, imdb) {
  if (!VALID_IMDB_RE.test(String(imdb || ''))) return { name: '', tr: '', year: 0, tmdbId: null };
  const ck = type + ':' + imdb;
  const cached = metaCache.get(ck);
  if (cached && Date.now() - cached.t < cached.ttl) return cached.m;
  const f = (u) => pinnedFetch(u, { signal: AbortSignal.timeout(12000) }).then((r) => r.json());
  const safeImdb = encodeURIComponent(imdb);
  const [cin, tm] = await Promise.all([
    f('https://v3-cinemeta.strem.io/meta/' + (type === 'series' ? 'series' : 'movie') + '/' + safeImdb + '.json').catch(() => ({})),
    (async () => {
      for (const key of TMDB_KEYS) {
        const j = await f('https://api.themoviedb.org/3/find/' + safeImdb + '?external_source=imdb_id&language=tr-TR&api_key=' + encodeURIComponent(key)).catch(() => null);
        if (j && ((j.tv_results && j.tv_results.length) || (j.movie_results && j.movie_results.length))) return j;
      }
      return {};
    })(),
  ]);
  const t = (type === 'series' ? tm.tv_results : tm.movie_results)?.[0] || {};
  const m = {
    name: cin.meta?.name || t.original_name || t.original_title || '',
    tr: t.name || t.title || '',
    year: parseInt(String(cin.meta?.releaseInfo || t.first_air_date || t.release_date || '').slice(0, 4)) || 0,
    tmdbId: t.id || null,
  };
  const valid = Boolean(m.name || m.tmdbId);
  metaCache.set(ck, { m, t: Date.now(), ttl: valid ? META_HIT_TTL : META_MISS_TTL });
  capMap(metaCache, META_CACHE_MAX);
  return m;
}

// ---------- provider helpers ----------
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ı/g, 'i').replace(/[^a-z0-9]+/g, ' ').trim();
const resOf = (t) => {
  const s = String(t || '');
  const wh = s.match(/\b(\d{3,4})[x\u00d7](\d{3,4})\b/i);
  if (wh) {
    const W = +wh[1], H = +wh[2];
    if (W >= 3200 || H >= 1800) return 2160;
    if (W >= 2200 || H >= 1300) return 1440;
    if (W >= 1700 || H >= 960) return 1080;
    if (W >= 1150 || H >= 640) return 720;
    if (W >= 700 || H >= 420) return 480;
  }
  const m = s.match(/(\d{3,4})p|\b(4k|2160|1440|2k)\b/i);
  if (!m) return 0;
  if (m[1]) {
    const h = +m[1];
    if (h >= 1580 && h < 2160) return 2160;
    if (h >= 790 && h < 1080) return 1080;
    if (h >= 520 && h < 720 && h !== 576) return 720;
    return h;
  }
  const k = m[2].toLowerCase();
  return k === '4k' || k === '2160' ? 2160 : 1440;
};
const resLabel = (r) => (r >= 2160 ? '4K' : r >= 1440 ? '2K' : r ? r + 'p' : '');
const langOf = (t) => {
  const raw = String(t || '');
  const sesM = /(?:^|[\s·•|])Ses\s*:\s*([^\n•|]+)/i.exec(raw);
  if (sesM && /🇹🇷|t[uü]rk[cç]e|turkish|\btr\b/iu.test(sesM[1])) {
    return /🇬🇧|🇺🇸|🇩🇪|🇫🇷|🇪🇸|🇮🇹|🇷🇺|🇯🇵|🇰🇷|ingilizce|english|orijinal|original/iu.test(sesM[1]) ? 'Çift Ses' : 'TR Dublaj';
  }
  const x = norm(raw);
  if (/dual|cift ses/.test(x)) return 'Çift Ses';
  if (/dublaj|dubbed|turkce ses|tr dub/.test(x)) return 'TR Dublaj';
  if (/altyaz|subtitle|\bsub\b/.test(x)) return 'TR Altyazı';
  return '';
};
const px = (u, h = {}) => buildSignedPxUrl(BRIDGE_ORIGIN, u, h.Referer || h.referer || '', h.Origin || h.origin || '');
const pxExtra = (u, r, o) => buildSignedPxUrl(BRIDGE_ORIGIN, u, r || '', o || '');

export function innerUrl(url) { try { const u = new URL(url); if (u.pathname === '/px' || u.pathname.startsWith('/tx/')) return u.searchParams.get('u') || url; } catch {} return url; }

let nuvioCache = { t: 0, repos: '', v: [] };
async function nuvioScrapers(st) {
  const repos = (st.nuvioRepos || []).filter((r) => r.enabled).map((r, i) => ({ id: 'nr' + i, group: 'tr', url: r.url }));
  const key = JSON.stringify(repos);
  if (Date.now() - nuvioCache.t < 5 * 60 * 1000 && nuvioCache.repos === key) return nuvioCache.v;
  let v = [];
  try { v = await loadScrapersAsync(repos); } catch (e) { log('loadScrapers', e.message); }
  nuvioCache = { t: Date.now(), repos: key, v };
  return v;
}

export async function listProviders(st) {
  const out = [];
  try { const j = await (await fetch(CS_HOST + '/providers', { headers: getCsHostHeaders(), signal: AbortSignal.timeout(8000) })).json(); for (const p of j) if (p.status !== 0 && p.scope !== 'dyn') out.push({ name: p.name, kind: 'cs3', lang: p.lang || '', ok: p.ok, fail: p.fail }); } catch {}
  for (const s of await nuvioScrapers(st)) out.push({ id: s.id, name: s.name, kind: 'nuvio', lang: '', repo: s.repo, repoUrl: s.repoUrl || '' });
  return out;
}

const NON_VOD_PROV_RE = /m3u\b|canl[ıi]|live ?tv|iptv|ulusal kanal|haber|spor|müzik|çocuk|sinema kanal|naughty|\+18/i;
function makeHiddenMatcher(st) {
  const list = Array.isArray(st?.hidden) ? st.hidden : [];
  const plain = new Set(list.filter((x) => typeof x === 'string' && !x.includes('::')));
  const scoped = list.filter((x) => typeof x === 'string' && x.includes('::')).map((x) => {
    const idx = x.indexOf('::');
    return [x.slice(0, idx).toLowerCase(), x.slice(idx + 2).toLowerCase()];
  });
  const isScopedHidden = (p) => {
    if (!p || !scoped.length) return false;
    const nm = String(p.name || '').toLowerCase();
    const id = String(p.id || '').toLowerCase();
    if (p.kind === 'cs3') return scoped.some(([rk, pk]) => rk === 'cs3' && (nm === pk || id === pk));
    const ru = String(p.repoUrl || p.repo || '').toLowerCase();
    return scoped.some(([rk, pk]) => rk && rk !== 'cs3' && ru.includes(rk) && (nm === pk || id === pk));
  };
  const isHidden = (p) => !p || !p.name || plain.has(p.name) || isScopedHidden(p);
  return { plain, scoped, isScopedHidden, isHidden };
}

async function csStreams(type, m, season, episode, st, sink, runOpts = null) {
  if (runOpts?.signal?.aborted) return;
  const { isHidden } = makeHiddenMatcher(st);
  const all = await bb.providers(runOpts ? { deadlineAt: runOpts.deadlineAt, signal: runOpts.signal } : undefined).catch(() => []);
  if (runOpts?.signal?.aborted) return;
  const only = all.filter((p) => !isHidden({ name: p.name, kind: 'cs3' })).map((p) => p.name);
  if (!only.length) return;
  const tmp = [];
  tmp.push = (...a) => { for (const s of a) sink.push({ provider: providerOf(s), kind: 'cs3', s }); return a.length; };   // gelenler hemen listeye girer
  // Kaynak getiren CS3 saglayicilari once calisir; henuz kaynak getirmemis olanlar kuyruk doluyken kisa sureyle sinirlanir.
  const csKey = (n) => 'cs3:' + n;
  await bb.get({
    type, titles: [...new Set([m.tr, m.name].filter(Boolean))], year: m.year, season, episode, out: tmp, pxUrl: pxExtra, log, only,
    deadlineAt: runOpts?.deadlineAt, signal: runOpts?.signal,
    rank: (n) => provScore(csKey(n), type),
    unproven: (n) => provUnproven(csKey(n)),
    onStat: (s) => { if (s && s.provider && !s.cut) provHit(csKey(s.provider), s.n || 0, s.ms || 0); },
  });
}
const providerOf = (s) => { const parts = String(s.name || '').split(' · '); return parts[parts.length - 1]; };

const PROV_FILE = path.join(HERE, 'provstat.json');
const provStat = new Map((() => { try { return Object.entries(JSON.parse(fs.readFileSync(PROV_FILE, 'utf8'))); } catch { return []; } })());
const provSave = makeDebouncedJsonWriter(PROV_FILE, provStat, 500, 2000);
const provSkip = (n) => { const x = provStat.get(n); if (!x) return false; if (x.until > Date.now()) return true; return (x.runs || 0) >= 6 && !(x.hits) && Date.now() - (x.last0 || 0) < 24 * 3600e3; };   // 6 farkli bolumde hic kaynak getirmeyen: 1 gun atla
// Bilinen yuksek verimli TR dublaj / cift-ses / 4K-1080p saglayicilari: film ve dizi icin ayri oncelik.
const PRIORITY_TR_MOVIE_PROVIDERS = new Map([
  ['xebec', 72], ['hdfilmcehennemi', 71], ['fullhdfilmizlesene', 70], ['filmmodu', 69],
  ['sinemacx', 68], ['selcukflix', 67], ['filmekseni', 66], ['corazon', 65], ['enel', 64],
  ['shiki', 63], ['shanks', 62], ['imu', 61], ['anthology+', 60], ['dizifilmizle', 59],
  ['noland', 58], ['bigbullapp premium', 57], ['setfilmizle', 56], ['hdfilmdelisi', 55],
  ['safakstream cinema', 54], ['kultfilmler', 53], ['liderfilm', 52], ['rectv', 50],
]);
const PRIORITY_TR_SERIES_PROVIDERS = new Map([
  ['turkcedizi', 72], ['dizifilmizle', 71], ['dizilife', 70], ['diziyou', 69], ['noland', 68],
  ['imu', 67], ['hdfilmcehennemi', 66], ['selcukflix', 65], ['dizibox', 64], ['ddizibox', 63],
  ['dizimom', 62], ['dizipal', 61], ['xebec', 60], ['corazon', 59], ['enel', 58], ['shiki', 57],
  ['shanks', 56], ['saul', 55], ['dizibol', 54], ['dizibal', 53], ['anthology+', 52],
  ['bigbullapp premium', 51], ['setfilmizle', 50], ['rectv', 48],
]);
const isPriorityTrProvider = (n) => {
  const key = String(n || '').replace(/^cs3:/i, '').trim().toLowerCase();
  return PRIORITY_TR_MOVIE_PROVIDERS.has(key) || PRIORITY_TR_SERIES_PROVIDERS.has(key);
};
const provScore = (n, type = 'movie') => {
  const x = provStat.get(n);
  const key = String(n || '').replace(/^cs3:/i, '').trim().toLowerCase();
  const prioMap = type === 'series' ? PRIORITY_TR_SERIES_PROVIDERS : PRIORITY_TR_MOVIE_PROVIDERS;
  if (!x || !(x.runs > 0)) {
    return prioMap.get(key) || 0;
  }
  const base = (x.hits || 0) / Math.max(1, x.runs || 0) * 100 - Math.min(30, (x.ms || 0) / 1000);
  return base + ((prioMap.get(key) || 0) * 0.15);
};
const provHit = (n, cnt, ms) => { const x = provStat.get(n) || { fail: 0, until: 0 }; x.runs = Math.min(50, (x.runs || 0) + 1); if (cnt > 0) x.hits = Math.min(50, (x.hits || 0) + 1); else x.last0 = Date.now(); x.ms = Math.round(((x.ms || ms) * 3 + ms) / 4); provStat.set(n, x); capMap(provStat, 500); provSave(); };
const provMark = (n, ok) => { const x = provStat.get(n) || { fail: 0, until: 0 }; if (ok) { x.fail = 0; x.until = 0; } else if (++x.fail >= 3 && !x.hits) { x.until = Date.now() + 2 * 3600e3; log('saglayici 2 saat atlaniyor', n); } provStat.set(n, x); capMap(provStat, 500); provSave(); };
// Henuz hic kaynak getirmemis saglayici. Oncelikli bilinen TR dublaj saglayicilari yeni kurulumda 4.5 sn'de kesilmez.
const provUnproven = (n) => { const x = provStat.get(n); if (x && x.hits) return false; if (isPriorityTrProvider(n) && !(x && x.runs >= 3)) return false; return true; };
const UNPROVEN_CAP_MS = Math.max(2000, Number(process.env.UNPROVEN_CAP_MS || (IS_LOW_MEM ? 4500 : 8000)));
async function nuvioStreams(type, imdb, m, season, episode, st, sink, onDone, runOpts = null) {
  const signal = runOpts?.signal;
  const deadlineAt = runOpts?.deadlineAt;
  if (signal?.aborted) return;
  const { isHidden } = makeHiddenMatcher(st);
  const list = (await nuvioScrapers(st)).filter((s) => !isHidden(s) && !provSkip(s.name) && (!s.types.length || s.types.some((t) => (type === 'series' ? /tv|series|anime/i : /movie/i).test(t))));
  if (!list.length || !m.tmdbId) return;
  const args = type === 'series' ? { tmdbId: String(m.tmdbId), mediaType: 'tv', season, episode } : { tmdbId: String(m.tmdbId), mediaType: 'movie' };
  // Ayni puandaki saglayicilar tek depoda yigilmasin diye depo bazli round-robin sirasi olustur.
  const byRepo = new Map();
  for (const sc of list) {
    const rk = sc.repo || sc.repoUrl || '_';
    if (!byRepo.has(rk)) byRepo.set(rk, []);
    byRepo.get(rk).push(sc);
  }
  const repoQueues = [...byRepo.values()];
  const rrOrder = new Map();
  let rrSeq = 0;
  for (let round = 0; repoQueues.some((q) => q.length > round); round++) {
    for (const q of repoQueues) {
      if (q.length > round) rrOrder.set(q[round], rrSeq++);
    }
  }
  list.sort((a, b) => (provScore(b.name, type) - provScore(a.name, type)) || ((rrOrder.get(a) || 0) - (rrOrder.get(b) || 0)));   // kaynak getirenler + oncelikli TR dublajlar once calisir
  const baseTo = Number(process.env.SCRAPER_TIMEOUT || 20000);
  let ranN = 0, skippedN = 0;
  await Promise.all(list.map(async (sc) => {
    if (signal?.aborted) { if (onDone) onDone(sc.name); return; }
    let t0 = Date.now(); let cnt = 0; let truncated = false;
    try {
      let skipped = false;
      const out = await limitRun(async () => {
        const remMs = deadlineAt ? (deadlineAt - Date.now()) : baseTo;
        if (signal?.aborted || remMs < 1200) { skipped = true; skippedN++; return null; }
        const code = await cachedTextAsync(sc.codeUrl);
        const remAfter = deadlineAt ? (deadlineAt - Date.now()) : baseTo;
        if (signal?.aborted || remAfter < 1200) { skipped = true; skippedN++; return null; }
        let effTo = Math.min(baseTo, remAfter);
        truncated = Boolean(deadlineAt && effTo < baseTo);
        if (nuQ.length > 0 && provUnproven(sc.name) && effTo > UNPROVEN_CAP_MS) { effTo = UNPROVEN_CAP_MS; truncated = true; }
        t0 = Date.now();   // sure olcumu kuyrukta bekleme suresini icermesin
        ranN++;
        return runScraper({ code, filename: sc.filename, scraperId: sc.id, args, timeoutMs: effTo, signal });
      });
      if (skipped || !out || signal?.aborted) return;
      const { results } = out;
      for (const r of results || []) {
        if (!r || !r.url || r.infoHash || !/^https?:/.test(r.url)) continue;
        if (/m3u\b|canl[ıi]|live ?tv|iptv/i.test([sc.name, r.name, r.title].join(' '))) continue;
        const h = r.headers || {};
        const isHls = /\.m3u8/i.test(r.url);
        sink.push({ provider: sc.name, kind: 'nuvio', s: { name: sc.name, title: [r.title, r.name, r.quality].filter(Boolean).join(' · '), url: px(r.url, h) + (isHls ? '#.m3u8' : ''), subtitles: [], _res: resOf(r.quality || r.title || r.name) } });
      }
      provMark(sc.name, true); cnt = (results || []).length; provHit(sc.name, cnt, Date.now() - t0);
    } catch (e) {
      if (signal?.aborted || String(e?.message || '') === 'aborted') return;
      if (truncated && /timeout/i.test(String(e?.message || e))) { log('nuvio', sc.name, e.message); return; }
      provMark(sc.name, false); log('nuvio', sc.name, e.message);
    }
    finally { if (onDone) onDone(sc.name); }
  }));
  if (!signal?.aborted) log('nuvio:', list.length, 'scrapers,', ranN, 'ran,', skippedN, 'skipped (deadline)');
}

// ---------- aggregation ----------
const cache = new Map(), inflight = new Map();
function describe(item) {
  const text = [item.s.name, item.s.title].join(' ');
  const res = item.s._res || resOf(text);
  const lang = langOf(text) || (item.s._l === 'Dublaj' ? 'TR Dublaj' : item.s._l === 'Altyazı' ? 'TR Altyazı' : '');
  return { ...item, res, lang };
}
function dedupe(items) {
  const seenUrl = new Set(), seenKey = new Set(), out = [];
  for (const it of items) {
    const u = innerUrl(it.s.url).split('#')[0];
    const k = it.provider + '|' + it.res + '|' + it.lang + '|' + norm(String(it.s.title).split('\n').pop());
    if (seenUrl.has(u) || seenKey.has(k)) continue;
    seenUrl.add(u); seenKey.add(k); out.push(it);
  }
  return out;
}
// ---------- hiz olcumu: her saglayicinin ilk ~600 KB videosu kac ms'de geliyor ----------
const SPEED_FILE = path.join(HERE, 'speed.json');
const speed = new Map((() => { try { return Object.entries(JSON.parse(fs.readFileSync(SPEED_FILE, 'utf8'))); } catch { return []; } })());
const speedSave = makeDebouncedJsonWriter(SPEED_FILE, speed, 500, 2000);
function isPriv4Probe(ip) {
  const p = String(ip || '').split('.').map((n) => parseInt(n, 10));
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b, c] = p;
  return a === 0 || a === 10 || a === 127
    || (a === 100 && b >= 64 && b <= 127)
    || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 0 && (c === 0 || c === 2))
    || (a === 192 && b === 168)
    || (a === 198 && (b === 18 || b === 19))
    || (a === 198 && b === 51 && c === 100)
    || (a === 203 && b === 0 && c === 113)
    || a >= 224;
}
function parseIpv6HextetsProbe(raw) {
  let host = String(raw || '').replace(/^\[|\]$/g, '').toLowerCase().split('%')[0];
  if (!host) return null;
  const lastColon = host.lastIndexOf(':');
  if (lastColon !== -1 && host.includes('.')) {
    const v4 = host.slice(lastColon + 1).split('.').map((n) => parseInt(n, 10));
    if (v4.length !== 4 || v4.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
    const hi = ((v4[0] << 8) | v4[1]).toString(16);
    const lo = ((v4[2] << 8) | v4[3]).toString(16);
    host = host.slice(0, lastColon + 1) + hi + ':' + lo;
  }
  const halves = host.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - (left.length + right.length);
  if ((halves.length === 1 && missing !== 0) || (halves.length === 2 && missing < 0)) return null;
  const parts = halves.length === 2 ? [...left, ...Array(missing).fill('0'), ...right] : left;
  if (parts.length !== 8) return null;
  const out = [];
  for (const part of parts) {
    if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
    out.push(parseInt(part, 16));
  }
  return out;
}
function isPriv6Probe(raw) {
  const h = parseIpv6HextetsProbe(raw);
  if (!h) return true;
  const isZero6 = h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0;
  if (isZero6 && h[6] === 0 && (h[7] === 0 || h[7] === 1)) return true;
  if (isZero6) return true; // ::/96 IPv4-compatible / unspecified
  if (h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0xffff) {
    return isPriv4Probe([(h[6] >> 8) & 255, h[6] & 255, (h[7] >> 8) & 255, h[7] & 255].join('.'));
  }
  if (h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0xffff && h[5] === 0) return true; // SIIT ::ffff:0:0/96
  if (h[0] === 0x0064 && h[1] === 0xff9b && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0) return true; // NAT64 64:ff9b::/96
  if (h[0] === 0x0064 && h[1] === 0xff9b && h[2] === 0x0001) return true; // NAT64 local 64:ff9b:1::/48
  if (h[0] === 0x0100 && h[1] === 0 && h[2] === 0 && h[3] === 0) return true; // 100::/64 discard
  if (h[0] === 0x2002) return true; // 6to4 2002::/16
  if (h[0] === 0x2001 && h[1] === 0x0000) return true; // Teredo 2001::/32
  if (h[0] === 0x2001 && h[1] === 0x0002 && h[2] === 0) return true; // 2001:2::/48 benchmarking
  if (h[0] === 0x2001 && h[1] === 0x0db8) return true; // 2001:db8::/32 documentation
  if ((h[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA
  if ((h[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((h[0] & 0xffc0) === 0xfec0) return true; // fec0::/10 site-local
  if ((h[0] & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  return false;
}
export function isPrivIpProbe(ip) {
  const v = net.isIP(ip);
  return v === 4 ? isPriv4Probe(ip) : v === 6 ? isPriv6Probe(ip) : true;
}
function isAllowedLocalProbeUrl(u) {
  const host = String(u.hostname || '').replace(/^\[|\]$/g, '').toLowerCase();
  const port = u.port || (u.protocol === 'https:' ? '443' : '80');
  const p = String(u.pathname || '');
  const bridgePort = String(process.env.BRIDGE_PORT || '7000');
  if ((host === '127.0.0.1' || host === 'localhost') && port === bridgePort && /^\/(?:[0-9a-f]{16,}\/)?(?:px(?:\/|$)|tx\/)/.test(p)) return true;
  if ((host === '127.0.0.1' || host === 'localhost') && port === String(PORT) && p.startsWith('/tl/')) return true;
  return false;
}
export async function isSafePublicUrlAsync(rawUrl) {
  let u;
  try { u = new URL(String(rawUrl || '').trim()); } catch { return false; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
  const host = String(u.hostname || '').replace(/^\[|\]$/g, '').replace(/\.+$/, '').toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal') || host === 'metadata.google.internal' || host === 'metadata') return false;
  if (net.isIP(host)) return !isPrivIpProbe(host);
  try {
    const addrs = await dns.promises.lookup(host, { all: true, verbatim: true });
    return Array.isArray(addrs) && addrs.length > 0 && addrs.every((a) => a && a.address && !isPrivIpProbe(a.address));
  } catch {
    return false;
  }
}
export async function isSafeProbeUrlAsync(rawUrl) {
  let u;
  try { u = new URL(String(rawUrl || '').trim()); } catch { return false; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
  const host = String(u.hostname || '').replace(/^\[|\]$/g, '').replace(/\.+$/, '').toLowerCase();
  if (isAllowedLocalProbeUrl(u)) return true;
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal') || host === 'metadata.google.internal' || host === 'metadata') return false;
  if (net.isIP(host)) return !isPrivIpProbe(host);
  try {
    const addrs = await dns.promises.lookup(host, { all: true, verbatim: true });
    return Array.isArray(addrs) && addrs.length > 0 && addrs.every((a) => a && a.address && !isPrivIpProbe(a.address));
  } catch {
    return false;
  }
}
async function safeProbeFetch(rawUrl, init = {}, maxRedirects = 5) {
  let cur = String(rawUrl || '').trim();
  let allowLocal = false;
  try { allowLocal = isAllowedLocalProbeUrl(new URL(cur)); } catch { throw new Error('forbidden probe target'); }
  for (let hop = 0; hop <= maxRedirects; hop++) {
    let curU;
    try { curU = new URL(cur); } catch { throw new Error('forbidden probe target'); }
    if (!isAllowedLocalProbeUrl(curU)) allowLocal = false;
    const ok = allowLocal ? await isSafeProbeUrlAsync(cur) : await isSafePublicUrlAsync(cur);
    if (!ok) throw new Error('forbidden probe target');
    const r = await pinnedFetch(cur, { ...init, redirect: 'manual', isAllowedLocal: allowLocal ? isAllowedLocalProbeUrl : null });
    if (r.status >= 300 && r.status < 400) {
      const loc = r.headers.get('location');
      if (loc) {
        try { await r.cancel(); } catch {}
        cur = new URL(loc, cur).href;
        continue;
      }
    }
    return { res: r, finalUrl: cur };
  }
  throw new Error('too many redirects');
}
async function probeOne(url) {
  const t0 = Date.now(); const sig = AbortSignal.timeout(15000);
  let u = url.split('#')[0];
  if (/\.m3u8/i.test(url)) {
    const first = await safeProbeFetch(u, { signal: sig, maxBytes: 2 * 1024 * 1024 });
    if (!first.res.ok) return null;
    u = first.finalUrl;
    let txt = await first.res.text();
    for (let i = 0; i < 3; i++) {
      const lines = txt.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
      if (!lines.length) return null;
      const next = new URL(lines[0], u).href;
      if (/#EXT-X-STREAM-INF/.test(txt)) {
        const sub = await safeProbeFetch(next, { signal: sig, maxBytes: 2 * 1024 * 1024 });
        if (!sub.res.ok) return null;
        u = sub.finalUrl;
        txt = await sub.res.text();
        continue;
      }
      u = next; break;
    }
  }
  const { res: r } = await safeProbeFetch(u, { signal: sig, headers: { range: 'bytes=0-1048575' } });
  if (!r.ok || !r.body) return null;
  const rd = r.body.getReader(); let n = 0;
  while (n < 600000) { const { done, value } = await rd.read(); if (done) break; n += value.length; }
  rd.cancel().catch(() => {});
  return n >= 50000 ? Date.now() - t0 : null;
}
let probing = false;
async function probeSpeeds(items) {
  if (probing) return; probing = true;
  try {
    const todo = []; const seen = new Set();
    for (const it of items) { const p = it.provider; if (seen.has(p)) continue; seen.add(p); const x = speed.get(p); if (!x || Date.now() - x.t > 6 * 3600e3) todo.push(it); }
    let i = 0;
    await Promise.all([0, 1, 2].map(async () => { while (i < Math.min(todo.length, 30)) { const it = todo[i++]; let ms = null; try { ms = await probeOne(it.s.url); } catch {} const x = speed.get(it.provider) || {}; const v = ms == null ? 30000 : ms; x.ms = x.ms ? Math.round(x.ms * 0.5 + v * 0.5) : v; x.t = Date.now(); x.ok = ms != null; speed.set(it.provider, x); capMap(speed, 500); } }));
    speedSave(); log('hiz olcumu', todo.length, 'saglayici');
  } finally { probing = false; }
}
const speedOf = (p) => { const x = speed.get(p); return x ? x.ms : 12000; };

function order(items, st) {
  const a = [...items];
  if (st.sort === 'speed') { a.sort((x, y) => (speedOf(x.provider) - speedOf(y.provider)) || (y.res - x.res)); return a; }
  if (st.sort === 'quality') a.sort((x, y) => (y.res - x.res) || x.provider.localeCompare(y.provider, 'tr'));
  else a.sort((x, y) => x.provider.localeCompare(y.provider, 'tr') || (y.res - x.res));
  return a;
}

const LIST_WAIT = Number(process.env.LIST_WAIT || 22000);
const activeCollectWaves = new Map();
function getCollectRun(type, id, st, kind, hardMs = Number(process.env.HARD_WAIT || 55000)) {
  const [imdb, se, ep] = id.split(':');
  const season = +se || 1, episode = +ep || 1;
  const key = type + '|' + id + '|' + kind + '|' + JSON.stringify([st.hidden, st.nuvioRepos, st.csRepos]);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < (hit.ttl || TTL)) return { key, cached: hit.items, run: null, wasInflight: false };
  let run = inflight.get(key);
  const wasInflight = !!run;
  if (!run) {
    const episodeKey = type + '|' + id;
    if (IS_LOW_MEM) {
      const prev = activeCollectWaves.get(kind);
      if (prev && !prev.fin && prev.episodeKey !== episodeKey) {
        try { prev.ac.abort(); } catch {}
      }
    }
    const ac = new AbortController();
    const runBudget = Math.min(60000, Math.max(Number(hardMs) || 0, 20000));
    const deadlineAt = Date.now() + runBudget;
    const sink = [];
    run = { sink, done: null, fin: false, aborted: false, ac, deadlineAt, episodeKey };
    if (IS_LOW_MEM) activeCollectWaves.set(kind, run);
    run.done = (async () => {
      const m = await metaFor(type, imdb);
      if (ac.signal.aborted) return;
      const runOpts = { deadlineAt, signal: ac.signal };
      await Promise.allSettled([
        kind !== 'nu' ? csStreams(type, m, season, episode, st, sink, runOpts) : null,
        kind !== 'cs' ? nuvioStreams(type, imdb, m, season, episode, st, sink, null, runOpts) : null,
      ]);
      if (ac.signal.aborted) return;
      const items = sink.map(describe);
      cache.set(key, { t: Date.now(), ttl: items.length > 0 ? TTL : 3000, items });
      capMap(cache, CACHE_MAX);
      if (TRHUB_SPEED_PROBE) setTimeout(() => probeSpeeds(items).catch(() => {}), 1000);
    })().catch((e) => log('collect', e.message)).finally(() => {
      run.aborted = ac.signal.aborted;
      run.fin = true;
      inflight.delete(key);
      if (activeCollectWaves.get(kind) === run) activeCollectWaves.delete(kind);
    });
    inflight.set(key, run);
  }
  return { key, cached: null, run, wasInflight };
}
async function collect(type, id, st, kinds = 'all', maxWait = LIST_WAIT, hardWait = null) {
  const kindList = kinds === 'all' ? ['cs', 'nu'] : [kinds];
  const soft = Math.max(1000, Number(maxWait) || LIST_WAIT);
  const defHard = Math.max(soft, Number(process.env.HARD_WAIT || 55000));
  const hard = Number.isFinite(Number(hardWait)) && Number(hardWait) > 0 ? Math.max(soft, Math.min(60000, Number(hardWait))) : defHard;
  const slots = kindList.map((k) => getCollectRun(type, id, st, k, hard));
  const pending = slots.filter((s) => !s.cached && s.run);
  if (pending.length) {
    // Cagiran sert sure verdiyse (kopru her zaman verir) o kadar beklenir; vermediyse eskisi gibi LIST_WAIT kadar.
    // Tarama her iki durumda da arka planda kendi suresiyle tamamlanip onbellege yazilir.
    const waitLimit = Number.isFinite(Number(hardWait)) && Number(hardWait) > 0 ? hard : soft;
    const effectiveWait = soft <= 3000 ? Math.min(waitLimit, soft) : waitLimit;
    if (pending.some((s) => !s.run.fin)) {
      let waitTimer = null;
      const allDone = Promise.all(pending.map((s) => s.run.done || Promise.resolve()));
      const timerPromise = new Promise((resolve) => {
        waitTimer = setTimeout(resolve, effectiveWait);
        waitTimer.unref?.();
      });
      try {
        await Promise.race([allDone, timerPromise]);
      } finally {
        if (waitTimer) clearTimeout(waitTimer);
      }
    }
  }
  const partial = pending.some((s) => !s.run.fin || s.run.aborted);
  const out = slots.flatMap((s) => {
    if (s.cached) return s.cached;
    const done = cache.get(s.key);
    return done ? done.items : s.run.sink.map(describe);
  });
  if (partial) out._partial = true;
  return out;
}

export async function providerItems(type, id, st, kinds = 'all', maxWait = LIST_WAIT, hardWait = null) {
  let items = await collect(type, id, st, kinds, maxWait, hardWait);
  const partial = Boolean(items && items._partial);
  if (st.minRes) items = items.filter((i) => !i.res || i.res >= st.minRes);
  if (st.dedupe) items = dedupe(items);
  const ordered = order(items, st);
  if (partial) ordered._partial = true;
  return ordered;
}

function publicStream(it) {
  const detail = [resLabel(it.res), it.lang].filter(Boolean).join(' · ');
  const { _res, _l, _bb, ...rest } = it.s;
  return { ...rest, name: it.provider, title: (detail ? detail + '\n' : '') + String(it.s.title || '') };
}

// ---------- TorrentLIO ----------
function torrentioPath(t) {
  const o = [];
  if (t.providers?.length) o.push('providers=' + t.providers.join(','));
  if (t.language) o.push('language=' + t.language);
  if (t.sort) o.push('sort=' + t.sort);
  if (t.qualityfilter?.length) o.push('qualityfilter=' + t.qualityfilter.join(','));
  if (t.limit) o.push('limit=' + t.limit);
  return o.join('|');
}
export async function torrentlio(type, id, st) {
  const t = st.torrentlio;
  if (!t.enabled) return [];
  if (!VALID_ID_RE.test(String(id || ''))) return [];
  const url = t.base.replace(/\/$/, '') + '/' + torrentioPath(t) + '/stream/' + encodeURIComponent(type) + '/' + encodeURIComponent(id) + '.json';
  try {
    const { res: r } = await safeProbeFetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000), maxBytes: 4 * 1024 * 1024 });
    const j = await r.json();
    let warmed = 0;
    return (j.streams || []).slice(0, t.maxStreams || 24).map((s) => {
      const q = String(s.name || '').split('\n')[1] || '';
      if (t.mode === 'mux' && s.infoHash) {
        const trs = (s.sources || []).filter((x) => x.startsWith('tracker:')).map((x) => x.slice(8)).slice(0, 12);
        const u = 'http://' + CLIENT_HOST + ':' + PORT + '/tl/' + s.infoHash + '/' + (Number.isInteger(s.fileIdx) ? s.fileIdx : 'a') + '/' + type + '/' + encodeURIComponent(id) + '/master.m3u8' + (trs.length ? '?tr=' + encodeURIComponent(trs.join(',')) : '');
        if (warmed < TL_WARM_MAX && process.env.TL_LITE !== '1') { warmed++; fetch(u).catch(() => {}); }   // ilk iki torrenti onceden ac: metadata/ses listesi kullanici secmeden hazirlansin
        return { name: 'TorrentLIO' + (q ? '\n' + q : ''), title: s.title, url: u, behaviorHints: { bingeGroup: 'torrentlio|' + s.infoHash, filename: s.behaviorHints?.filename } };
      }
      return { ...s, name: 'TorrentLIO' + (q ? '\n' + q : ''), behaviorHints: { ...(s.behaviorHints || {}), bingeGroup: 'torrentlio|' + (s.infoHash || '') } };
    });
  } catch (e) { log('torrentio', e.message); return []; }
}

export async function mxStreams(type, id) {
  if (!VALID_ID_RE.test(String(id || ''))) return [];
  const base = process.env.TR_UPSTREAM_PUBLIC || ('http://127.0.0.1:' + PORT + '/g/tr');
  const r = await fetch(base + '/stream/' + encodeURIComponent(type) + '/' + encodeURIComponent(id) + '.json', { signal: AbortSignal.timeout(90000), headers: { 'User-Agent': UA } });
  const j = await r.json();
  return (j.streams || []).filter((s) => /^https?:/.test(s.url || '') && !/^TorrentLIO/.test(s.name || '')).map((s) => {
    const b64 = Buffer.from(s.url).toString('base64url');
    const u = 'http://' + CLIENT_HOST + ':' + PORT + '/mx/' + b64 + '/' + type + '/' + encodeURIComponent(id) + '/master.m3u8?p=' + encodeURIComponent(String(s.name || ''));
    return { ...s, url: u, name: s.name, title: String(s.title || '') + '\nSes parçaları: diğer kaynaklar', subtitles: s.subtitles || [] };
  });
}

function prefetchNext(type, id, st) {
  if (!TRHUB_PREFETCH || type !== 'series') return;
  const [imdb, se, ep] = id.split(':');
  if (!ep) return;
  const next = imdb + ':' + se + ':' + (Number(ep) + 1);
  const go = () => {
    if (IS_LOW_MEM && inflight.size > 0) return;
    collect(type, next, st, 'all', 1, 12000).catch(() => {});
  };
  setTimeout(go, 5000).unref?.();
}
export async function streamsFor(type, id, st, group = 'all', waitOpts = null) {
  const maxWait = waitOpts && Number.isFinite(waitOpts.maxWait) ? waitOpts.maxWait : LIST_WAIT;
  const hardWait = waitOpts && Number.isFinite(waitOpts.hardWait) ? waitOpts.hardWait : null;
  if (group === 'all' || group === 'cs' || group === 'nu') prefetchNext(type, id, st);
  if (group === 'tr') { prefetchNext(type, id, st); const items = await providerItems(type, id, st, 'all', maxWait, hardWait); const res = items.map(publicStream); if (items._partial) res._partial = true; return res; }
  if (group === 'mx') return mxStreams(type, id).catch((e) => { log('mx', e.message); return []; });
  if (group === 'tl') return torrentlio(type, id, st);
  if (group === 'cs' || group === 'nu') { const items = await providerItems(type, id, st, group, maxWait, hardWait); const res = items.map(publicStream); if (items._partial) res._partial = true; return res; }
  const [items, tl] = await Promise.all([providerItems(type, id, st, 'all', maxWait, hardWait), torrentlio(type, id, st)]);
  const res = [...order(items, st).map(publicStream), ...tl];
  if (items && items._partial) res._partial = true;
  return res;
}

// ---------- Nuvio Plugin Repository (saglayici bazli canli akis) ----------
const tmdbImdbCache = new Map();
async function tmdbToImdb(tmdbId, mediaType) {
  const raw = String(tmdbId || '').trim();
  if (!raw) return '';
  if (/^tt\d+$/i.test(raw)) return raw;
  const kind = mediaType === 'tv' || mediaType === 'series' ? 'tv' : 'movie';
  const ck = kind + ':' + raw;
  if (tmdbImdbCache.has(ck)) return tmdbImdbCache.get(ck);
  try {
    const r = await pinnedFetch('https://api.themoviedb.org/3/' + kind + '/' + encodeURIComponent(raw) + '/external_ids?api_key=' + TMDB, { signal: AbortSignal.timeout(10000) });
    const j = await r.json();
    const imdb = j && j.imdb_id ? String(j.imdb_id) : '';
    if (imdb) { tmdbImdbCache.set(ck, imdb); capMap(tmdbImdbCache, 500); }
    return imdb;
  } catch { return ''; }
}
function pluginStream(it) {
  const q = [resLabel(it.res) || 'Auto', it.lang].filter(Boolean).join(' • ');
  return {
    name: it.provider,
    title: String(it.s.title || it.provider),
    url: it.s.url,
    quality: q,
    subtitles: Array.isArray(it.s.subtitles) ? it.s.subtitles : [],
  };
}
const slugOf = (name) => norm(name).replace(/\s+/g, '_') || 'prov';
let repoCatalogCache = { t: 0, list: [], bySlug: new Map() };
async function getRepoCatalog(st) {
  if (Date.now() - repoCatalogCache.t < 60000 && repoCatalogCache.list.length) return repoCatalogCache;
  const { isHidden } = makeHiddenMatcher(st);
  const all = await listProviders(st);
  const bySlug = new Map();
  const list = [];
  for (const p of all) {
    if (isHidden(p)) continue;
    if (NON_VOD_PROV_RE.test(p.name)) continue;
    const slug = slugOf(p.name);
    let entry = bySlug.get(slug);
    if (!entry) {
      entry = { slug, name: p.name, hasCs: false, hasNu: false };
      bySlug.set(slug, entry);
      list.push(entry);
    }
    if (p.kind === 'cs3') entry.hasCs = true;
    if (p.kind === 'nuvio') entry.hasNu = true;
  }
  list.sort((a, b) => a.name.localeCompare(b.name, 'tr'));
  repoCatalogCache = { t: Date.now(), list, bySlug };
  return repoCatalogCache;
}
const provSessions = new Map();
export function getProvSession(type, id, st) {
  const sk = type + '|' + id + '|' + JSON.stringify([st.hidden, st.nuvioRepos, st.csRepos, st.minRes, st.dedupe]);
  let sess = provSessions.get(sk);
  if (sess && Date.now() - sess.created < TTL) {
    if (sess.done && Date.now() - sess.lastClaim > 8000) {
      sess.emittedUrl.clear(); sess.t0 = Date.now(); sess.lastClaim = Date.now();
    }
    return sess;
  }
  const [imdb, se, ep] = id.split(':');
  const season = +se || 1, episode = +ep || 1;
  const now = Date.now();
  const bySlug = new Map();
  const addItem = (raw) => {
    const d = describe(raw);
    const sl = slugOf(d.provider);
    let arr = bySlug.get(sl);
    if (!arr) { arr = []; bySlug.set(sl, arr); }
    arr.push(d);
  };
  sess = { created: now, t0: now, lastClaim: now, bySlug, csDone: false, nuDone: false, done: false, doneNuSlugs: new Set(), emittedUrl: new Set(), prefetched: false };
  const cKeyCs = type + '|' + id + '|cs|' + JSON.stringify([st.hidden, st.nuvioRepos, st.csRepos]);
  const cKeyNu = type + '|' + id + '|nu|' + JSON.stringify([st.hidden, st.nuvioRepos, st.csRepos]);
  const hitCs = cache.get(cKeyCs), hitNu = cache.get(cKeyNu);
  if (hitCs && Date.now() - hitCs.t < (hitCs.ttl || TTL) && hitNu && Date.now() - hitNu.t < (hitNu.ttl || TTL)) {
    for (const it of [...hitCs.items, ...hitNu.items]) { const sl = slugOf(it.provider); let arr = bySlug.get(sl); if (!arr) { arr = []; bySlug.set(sl, arr); } arr.push(it); }
    sess.csDone = true; sess.nuDone = true; sess.done = true;
  } else {
    (async () => {
      const m = await metaFor(type, imdb);
      const csSink = [], nuSink = [];
      const csProxy = []; csProxy.push = (...a) => { for (const x of a) { csSink.push(x); addItem(x); } return a.length; };
      const nuProxy = []; nuProxy.push = (...a) => { for (const x of a) { nuSink.push(x); addItem(x); } return a.length; };
      await Promise.allSettled([
        csStreams(type, m, season, episode, st, csProxy).finally(() => { sess.csDone = true; }),
        nuvioStreams(type, imdb, m, season, episode, st, nuProxy, (name) => sess.doneNuSlugs.add(slugOf(name))).finally(() => { sess.nuDone = true; }),
      ]);
      const csItems = csSink.map(describe), nuItems = nuSink.map(describe);
      cache.set(cKeyCs, { t: Date.now(), ttl: csItems.length > 0 ? TTL : 3000, items: csItems });
      cache.set(cKeyNu, { t: Date.now(), ttl: nuItems.length > 0 ? TTL : 3000, items: nuItems });
      capMap(cache, CACHE_MAX);
      if (TRHUB_SPEED_PROBE) setTimeout(() => probeSpeeds([...csItems, ...nuItems]).catch(() => {}), 1000);
    })().catch((e) => log('provCollect', e.message)).finally(() => { sess.csDone = true; sess.nuDone = true; sess.done = true; });
  }
  provSessions.set(sk, sess);
  if (provSessions.size > PROV_SESSIONS_MAX) {
    for (const [k, v] of provSessions) { if (Date.now() - v.created > TTL) provSessions.delete(k); }
    capMap(provSessions, PROV_SESSIONS_MAX);
  }
  return sess;
}
async function nuvioRepoProvider(slug, tmdbId, mediaType, season, episode, st) {
  const imdb = await tmdbToImdb(tmdbId, mediaType);
  if (!imdb) return [];
  const type = (mediaType === 'tv' || mediaType === 'series') ? 'series' : 'movie';
  const id = type === 'series' ? (imdb + ':' + (+season || 1) + ':' + (+episode || 1)) : imdb;
  const cat = await getRepoCatalog(st);
  const meta = cat.bySlug.get(slug) || { hasCs: true, hasNu: true };
  const sess = getProvSession(type, id, st);
  if (!sess.prefetched) { sess.prefetched = true; prefetchNext(type, id, st); }
  let firstHit = 0;
  while (true) {
    const arr = sess.bySlug.get(slug);
    const validCount = arr ? arr.filter((i) => !st.minRes || !i.res || i.res >= st.minRes).length : 0;
    if (sess.done) break;
    const csReady = !meta.hasCs || sess.csDone;
    const nuReady = !meta.hasNu || sess.nuDone || sess.doneNuSlugs.has(slug);
    if (csReady && nuReady) break;
    if (validCount > 0) {
      if (!firstHit) firstHit = Date.now();
      if (Date.now() - firstHit >= 350) break;
    }
    if (Date.now() - sess.t0 >= 45000) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  sess.lastClaim = Date.now();
  let items = (sess.bySlug.get(slug) || []).slice();
  if (st.minRes) items = items.filter((i) => !i.res || i.res >= st.minRes);
  const out = [];
  const seenKey = new Set();
  for (const it of order(items, st)) {
    const u = innerUrl(it.s.url).split('#')[0];
    const k = it.provider + '|' + it.res + '|' + it.lang + '|' + norm(String(it.s.title).split(String.fromCharCode(10)).pop());
    if (sess.emittedUrl.has(u) || (st.dedupe && seenKey.has(k))) continue;
    sess.emittedUrl.add(u); seenKey.add(k); out.push(it);
  }
  return out.map(pluginStream);
}
async function nuvioRepoManifest(st) {
  const cat = await getRepoCatalog(st);
  const scrapers = cat.list.map((p) => ({
    id: 'trhub_' + p.slug,
    name: p.name,
    description: 'TR Hub · ' + p.name,
    version: '2.3.0',
    author: 'TR Hub',
    supportedTypes: ['movie', 'tv'],
    filename: 'p/' + p.slug + '.js',
    enabled: true,
    contentLanguage: ['tr'],
  }));
  return {
    name: 'TR Hub',
    version: '2.3.0',
    description: 'Türk sağlayıcılar (CloudStream + Nuvio), sağlayıcı bazlı canlı akış.',
    author: 'TR Hub',
    scrapers,
  };
}
function nuvioRepoScraperJs(slug) {
  const s = String(slug || '').replace(/[^a-z0-9_]/g, '');
  return [
    'async function getStreams(tmdbId, mediaType, season, episode) {',
    '  try {',
    '    var u = "http://127.0.0.1:' + PORT + '/nuvio-repo/provider/' + s + '?tmdbId=" + encodeURIComponent(tmdbId || "") + "&mediaType=" + encodeURIComponent(mediaType || "movie") + "&season=" + encodeURIComponent(season || "") + "&episode=" + encodeURIComponent(episode || "");',
    '    var r = await fetch(u);',
    '    if (!r || !r.ok) return [];',
    '    var j = await r.json();',
    '    return Array.isArray(j) ? j : [];',
    '  } catch (e) { return []; }',
    '}',
    'module.exports = { getStreams };',
  ].join(String.fromCharCode(10));
}
const EN_REPOS = [
  'https://raw.githubusercontent.com/Diegiwg/nuvio-repos/main/manifest.json',
  'https://raw.githubusercontent.com/D3adlyRocket/All-in-One-Nuvio/refs/heads/main/manifest.json',
  'https://raw.githubusercontent.com/rareanimeaddon-blip/Nuvio-plugins/main/manifest.json',
  'https://raw.githubusercontent.com/KhooLy/nuvio-providers/master/manifest.json',
  'https://raw.githubusercontent.com/phuanh004/direct-streams-providers/main/manifest.json',
  'https://raw.githubusercontent.com/flix-dlp/All-in-One-Nuvio/main/manifest.json',
  'https://raw.githubusercontent.com/itsmeadarsh2008/Streamline/main/manifest.json',
  'https://raw.githubusercontent.com/Wiojelt/Nuvio-Addons/main/manifest.json',
  'https://raw.githubusercontent.com/hihihihihiiray/nuvio-plugins/main/manifest.json',
  'https://raw.githubusercontent.com/A2R14N/nuvio-providers/main/manifest.json',
  'https://raw.githubusercontent.com/PirateZoro9/asura-providers/main/manifest.json',
  'https://raw.githubusercontent.com/yoruix/nuvio-providers/refs/heads/main/manifest.json',
  'https://raw.githubusercontent.com/michat88/nuvio-providers/refs/heads/main/manifest.json',
  'https://raw.githubusercontent.com/Wiojelt/WioCinema/main/manifest.json',
  'https://raw.githubusercontent.com/TheARCreactorGUY/Plugins/main/manifest.json',
  'https://raw.githubusercontent.com/kotlinsyd/PlugX/main/manifest.json',
  'https://raw.githubusercontent.com/justemir84/nuvio-dexter-plugin/main/manifest.json',
  'https://raw.githubusercontent.com/Dazaike/nuvio-yosu/main/manifest.json',
  'https://raw.githubusercontent.com/justemir84/justiesel-84/main/manifest.json',
];
export const EN_TORRENT_FILTER_RE = /(?:\b(?:torrentio|yts|torrastream|filmestorrent|cpasbien|1337x|piratebay|eztv|nyaa|usenet|kickass|rarbg)\b|(?<!no)torrent)/i;
export const EN_BLOCKED_PROVIDER_RE = /^(?:(?:ms-)?cineshine|myflixer-extractor|.+-extractor)$/i;
export async function enRepoManifest() {
  const seen = new Set();
  const scrapers = [];
  for (const repoUrl of EN_REPOS) {
    let man; try { man = JSON.parse(await cachedTextAsync(repoUrl)); } catch { continue; }
    for (const s of (man.scrapers || [])) {
      if (!s || s.enabled === false || !s.filename) continue;
      if (EN_TORRENT_FILTER_RE.test((s.id || "") + " " + (s.name || ""))) continue;
      if (EN_BLOCKED_PROVIDER_RE.test(String(s.id || "").trim()) || EN_BLOCKED_PROVIDER_RE.test(String(s.name || "").trim())) continue;
      const kId = norm(s.id || s.name);
      const kName = norm(s.name || s.id);
      if (seen.has(kId) || seen.has(kName)) continue;
      seen.add(kId); seen.add(kName);
      const absUrl = new URL(s.filename, repoUrl).toString();
      scrapers.push({ ...s, filename: absUrl });
    }
  }
  scrapers.sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'en'));
  return {
    name: 'EN Hub',
    version: '1.0.0',
    description: 'Yabancı sağlayıcılar (18 EN depo: All-in-One, Yoru, Michat88, Streamline, Asura, Ray, A2R14N, rareanime, KhooLy, flix-dlp, Wiojelt, DirectStreams, Vixeo, FMHY, WioCinema, ARCreactor, PlugX, Justemir84), tekilleştirilmiş.',
    author: 'EN Hub',
    scrapers,
  };
}

// Ses/gecikme olcumu icin ic liste: "Dil · Cozunurluk · Saglayici" adlari (aggregator.mjs bu bicimi okur).
export async function internalList(type, id, st) {
  const parts = await Promise.all([providerItems(type, id, { ...st, dedupe: true }, 'cs', 12000), providerItems(type, id, { ...st, dedupe: true }, 'nu', 12000)]);   // grup onbellekleri ortak
  const items = parts.flat();
  return items.map((it) => ({ ...it.s, name: (it.lang || 'Dil belirsiz') + ' · ' + (resLabel(it.res) || 'Kalite ?') + ' · ' + it.provider }));
}

// ---------- manifest + config page ----------
const GROUPS = { tr: ['local.trhub.tr', 'TR Hub', 'Türk sağlayıcılar (CloudStream + Nuvio), hıza göre sıralı.'], mx: ['local.trhub.mux', 'TR Hub · Ses birleşik', 'TR Hub kaynakları; diğer kaynakların ses parçalarıyla birlikte.'], all: ['local.trhub', 'TR Hub', 'Türk sağlayıcılar + TorrentLIO tek yerde.'], tl: ['local.trhub.torrentlio', 'TorrentLIO', 'Torrentio kaynakları; video ve Türk seslerle birleşik.'], cs: ['local.trhub.cs3', 'TR Hub · CloudStream', 'CloudStream (CS3) Türk sağlayıcıları.'], nu: ['local.trhub.nuvio', 'TR Hub · Nuvio', 'Nuvio JS Türk sağlayıcıları.'] };
function manifest(st, group = 'all') {
  const g = GROUPS[group] || GROUPS.all;
  return {
    id: g[0], version: '2.1.0', name: g[1], description: g[2],
    resources: [{ name: 'stream', types: ['movie', 'series'], idPrefixes: ['tt'] }], types: ['movie', 'series'], idPrefixes: ['tt'], catalogs: [],
    behaviorHints: { configurable: true, configurationRequired: false },
  };
}
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export async function renderConfigure(st, saved) {
  const { plain, isScopedHidden } = makeHiddenMatcher(st);
  const provs = (await listProviders(st)).filter((p) => !isScopedHidden(p) && !NON_VOD_PROV_RE.test(p.name || ''));
  const t = st.torrentlio;
  const nt = nuvioTorrentInfo();
  const chk = (n, v, on) => '<label class="c"><input type="checkbox" name="' + n + '" value="' + esc(v) + '"' + (on ? ' checked' : '') + '> ' + esc(v) + '</label>';
  const group = (title, items) => '<h3>' + title + ' (' + items.length + ')</h3><div class="g">' + items.map((p) => chk('prov', p.name, !plain.has(p.name))).join('') + '</div>';
  const opts = (o, cur) => Object.entries(o).map(([k, v]) => '<option value="' + k + '"' + (k === cur ? ' selected' : '') + '>' + v + '</option>').join('');
  return '<!doctype html><html lang="tr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>TR Hub</title>'
    + '<style>body{font-family:system-ui,sans-serif;background:#111;color:#eee;margin:0;padding:20px;max-width:900px;margin:auto}h2,h3{margin:18px 0 8px}.g{display:flex;flex-wrap:wrap;gap:6px}.c{background:#1c1c1c;border-radius:8px;padding:6px 10px;font-size:14px}select,input[type=text],input[type=number],textarea{background:#1c1c1c;color:#eee;border:1px solid #333;border-radius:8px;padding:8px;width:100%;box-sizing:border-box}button{background:#fff;color:#000;border:0;border-radius:10px;padding:12px 22px;font-weight:600;margin-top:16px;cursor:pointer}.ok{color:#7f7}code{background:#1c1c1c;padding:3px 6px;border-radius:6px}small{color:#999}</style>'
    + '<body><h2>TR Hub ayarları</h2>' + (saved ? '<p class="ok">Kaydedildi. Nuvio\'da diziyi baştan aç.</p>' : '')
    + '<p>Nuvio eklenti adresi: <code>http://' + esc(CLIENT_HOST) + ':' + PORT + '/manifest.json</code></p>'
    + '<form method="post" action="/configure">'
    + '<h2>Genel</h2><div class="g"><label class="c"><input type="checkbox" name="dedupe"' + (st.dedupe ? ' checked' : '') + '> Tekrarlayan kaynakları gizle</label></div>'
    + '<p><label>Sıralama<br><select name="sort">' + opts({ speed: 'Hıza göre (ölçülen)', az: 'Sağlayıcı adı A-Z', quality: 'Kaliteye göre' }, st.sort) + '</select></label></p>'
    + '<p><label>En düşük çözünürlük<br><select name="minRes">' + opts({ 0: 'Hepsi', 480: '480p', 720: '720p', 1080: '1080p' }, String(st.minRes)) + '</select></label></p>'
    + '<h2>TorrentLIO</h2><div class="g"><label class="c"><input type="checkbox" name="tl_enabled"' + (t.enabled ? ' checked' : '') + '> TorrentLIO kaynağını göster</label></div>'
    + '<p><small>Torrent ayarları PC\'deki Nuvio\'dan okunur: profil ' + esc(nt.profile) + ', yükleme ' + (nt.upload ? 'açık' : 'kapalı') + ', önbellek ' + esc(nt.cache) + ' (' + esc(nt.source) + ').</small></p>'
    + '<p><label>Kaynak biçimi<br><select name="tl_mode">' + opts({ mux: 'Birleşik: video + diğer Türk kaynakların sesleri, kayma düzeltmeli (sunucuda)', direct: 'Doğrudan torrent (Nuvio kendi motoruyla açar)' }, t.mode) + '</select></label></p>'
    + '<p><label>Eklenecek en fazla ses kaynağı<br><input type="number" name="tl_maxdubs" min="0" max="20" value="' + (t.maxDubs ?? 8) + '"></label></p>'
    + '<p><label>Torrentio adresi<br><input type="text" name="tl_base" value="' + esc(t.base) + '"></label></p>'
    + '<h3>Torrentio sağlayıcıları</h3><div class="g">' + TORRENTIO_PROVIDERS.map((p) => chk('tl_providers', p, t.providers.includes(p))).join('') + '</div>'
    + '<p><label>Sıralama<br><select name="tl_sort">' + opts(TORRENTIO_SORT, t.sort) + '</select></label></p>'
    + '<h3>Gizlenecek kaliteler</h3><div class="g">' + QUALITY_FILTERS.map((q) => chk('tl_qf', q, t.qualityfilter.includes(q))).join('') + '</div>'
    + '<p><label>Kalite başına en fazla<br><input type="number" name="tl_limit" min="0" max="20" value="' + (t.limit || 0) + '"></label></p>'
    + '<p><label>Toplam üst sınır<br><input type="number" name="tl_max" min="1" max="100" value="' + (t.maxStreams || 24) + '"></label></p>'
    + '<p><label>Torrentio dil önceliği (örn. turkish, boş bırakılabilir)<br><input type="text" name="tl_lang" value="' + esc(t.language || '') + '"></label></p>'
    + '<h2>Türk sağlayıcılar</h2><small>İşaretli olanlar kaynak olarak görünür.</small>'
    + group('CloudStream (CS3)', provs.filter((p) => p.kind === 'cs3')) + group('Nuvio', provs.filter((p) => p.kind === 'nuvio'))
    + '<h2>Depolar</h2><p><label>CloudStream depoları (repo.json, her satırda bir tane, # ile kapatılır)<br><textarea name="cs_repos" rows="7">' + esc(st.csRepos.map((r) => (r.enabled ? '' : '# ') + r.url).join('\n')) + '</textarea></label></p>'
    + '<p><label>Nuvio depoları (manifest.json, her satırda bir tane, # ile kapatılır)<br><textarea name="nuvio_repos" rows="7">' + esc((st.nuvioRepos || []).map((r) => (r.enabled ? '' : '# ') + r.url).join('\n')) + '</textarea></label></p>'
    + '<button type="submit">Kaydet</button></form></body></html>';
}

const readBody = (req, limit = 400000) => new Promise((resolve, reject) => {
  let d = '', done = false;
  const finish = (err, val) => {
    if (done) return;
    done = true;
    if (err) reject(err); else resolve(val);
  };
  req.on('data', (c) => {
    if (done) return;
    d += c;
    if (d.length > limit) {
      const err = Object.assign(new Error('payload too large'), { status: 413 });
      finish(err);
      req.resume();
      req.destroy();
    }
  });
  req.on('end', () => finish(null, d));
  req.on('error', (e) => finish(Object.assign(e || new Error('body error'), { status: 400 })));
  req.on('close', () => {
    if (!done && !req.complete) finish(Object.assign(new Error('request aborted'), { status: 400 }));
  });
});
const parseRepos = (txt) => String(txt || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => ({ url: l.replace(/^#\s*/, ''), enabled: !l.startsWith('#') })).filter((r) => /^https?:\/\//.test(r.url));
async function filterSafeRepos(list) {
  const out = [];
  for (const r of list) {
    if (await isSafePublicUrlAsync(r.url)) out.push(r);
  }
  return out;
}

async function applyForm(form) {
  const prev = loadSettings();
  const { isScopedHidden } = makeHiddenMatcher(prev);
  const prevScoped = (prev.hidden || []).filter((x) => typeof x === 'string' && x.includes('::'));
  const all = [...new Set((await listProviders(prev)).filter((p) => !isScopedHidden(p) && !NON_VOD_PROV_RE.test(p.name || '')).map((p) => p.name))];
  const shown = new Set(form.getAll('prov'));
  const csRepos = await filterSafeRepos(parseRepos(form.get('cs_repos')));
  const nuvioRepos = await filterSafeRepos(parseRepos(form.get('nuvio_repos')));
  const rawTlBase = String(form.get('tl_base') || DEFAULTS.torrentlio.base).trim();
  const safeTlBase = (await isSafePublicUrlAsync(rawTlBase)) ? rawTlBase : DEFAULTS.torrentlio.base;
  const csChanged = JSON.stringify(csRepos) !== JSON.stringify(prev.csRepos);
  const next = {
    ...prev, dedupe: form.has('dedupe'), sort: ['quality', 'speed'].includes(form.get('sort')) ? form.get('sort') : 'az', minRes: Number(form.get('minRes')) || 0,
    hidden: [...prevScoped, ...all.filter((n) => !shown.has(n))],
    csRepos, nuvioRepos,
    torrentlio: {
      enabled: form.has('tl_enabled'), mode: form.get('tl_mode') === 'direct' ? 'direct' : 'mux', maxDubs: Math.max(0, Math.min(20, Number(form.get('tl_maxdubs') || 8))), base: safeTlBase, providers: form.getAll('tl_providers').filter((p) => TORRENTIO_PROVIDERS.includes(p)),
      sort: TORRENTIO_SORT[form.get('tl_sort')] ? form.get('tl_sort') : 'qualitysize', qualityfilter: form.getAll('tl_qf').filter((q) => QUALITY_FILTERS.includes(q)),
      limit: Math.max(0, Math.min(20, Number(form.get('tl_limit')) || 0)), maxStreams: Math.max(1, Math.min(100, Number(form.get('tl_max')) || 24)), language: String(form.get('tl_lang') || '').trim(),
    },
  };
  saveSettings(next);
  cache.clear(); nuvioCache.t = 0; repoCatalogCache.t = 0; provSessions.clear();
  if (csChanged) fetch(CS_HOST + '/sync', { headers: getCsHostHeaders(), signal: AbortSignal.timeout(5000) }).catch(() => {});
  log('settings saved');
}

import { makeServeTl } from './tlroute.mjs';
import { nuvioTorrentInfo } from './tl.mjs';
const serveTl = makeServeTl(() => getAgg(), log);
let aggP = null;
function getAgg() {
  if (!aggP) { process.env.UNIFIED_UPSTREAM = process.env.TL_REMOTE_INTERNAL || ('http://127.0.0.1:' + PORT + '/internal'); process.env.UNIFIED_UPSTREAM_WAIT = '0'; if (!process.env.UNIFIED_PORT) process.env.UNIFIED_PORT = String(PORT); aggP = import('../unified/aggregator.mjs'); }
  return aggP;
}

function isLoopbackHost(h) {
  const c = String(h || '').replace(/^\[|\]$/g, '').toLowerCase();
  return c === '127.0.0.1' || c === 'localhost' || c === '::1';
}
function hasValidHubAuth(req, url) {
  if (isLoopbackHost(HOST) && !HUB_AUTH_TOKEN) return true;
  const hdr = String(req.headers['x-auth-token'] || '').trim();
  const auth = String(req.headers.authorization || '').trim();
  const bearer = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : '';
  const qTok = url ? String(url.searchParams.get('token') || '').trim() : '';
  const cand = hdr || bearer || qTok;
  if (!cand || !HUB_AUTH_TOKEN) return false;
  const a = Buffer.from(cand), b = Buffer.from(HUB_AUTH_TOKEN);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function isSameOriginPost(req) {
  const sfs = String(req.headers['sec-fetch-site'] || '').trim().toLowerCase();
  if (sfs && sfs !== 'same-origin' && sfs !== 'none') return false;
  const rawHost = String(req.headers.host || ('127.0.0.1:' + PORT)).trim().toLowerCase();
  let hu; try { hu = new URL('http://' + rawHost); } catch { return false; }
  if (isLoopbackHost(HOST) && !isLoopbackHost(hu.hostname)) return false;
  const rawOrigin = String(req.headers.origin || '').trim();
  if (!rawOrigin) {
    if (!isLoopbackHost(HOST)) return false;
    const rawRef = String(req.headers.referer || '').trim();
    if (!rawRef) return sfs === 'same-origin' || sfs === 'none';
    let ru; try { ru = new URL(rawRef); } catch { return false; }
    return ru.host.toLowerCase() === rawHost;
  }
  if (rawOrigin === 'null') return false;
  let ou; try { ou = new URL(rawOrigin); } catch { return false; }
  if (ou.protocol !== 'http:' && ou.protocol !== 'https:') return false;
  if (ou.host.toLowerCase() === rawHost) return true;
  const oPort = ou.port || (ou.protocol === 'https:' ? '443' : '80');
  const hPort = hu.port || '80';
  return isLoopbackHost(ou.hostname) && isLoopbackHost(hu.hostname) && oPort === hPort;
}
export function createServer() {
  const srv = http.createServer(async (req, res) => {
    const send = (code, body, h = JSON_H) => {
      if (res.headersSent || res.writableEnded) { try { res.destroy(); } catch {} return; }
      res.writeHead(code, h);
      res.end(typeof body === 'string' ? body : JSON.stringify(body));
    };
    const html = (code, body) => send(code, body, { 'content-type': 'text/html; charset=utf-8', 'x-content-type-options': 'nosniff', 'x-frame-options': 'SAMEORIGIN', 'referrer-policy': 'no-referrer' });
    const decodeParam = (s) => {
      let d;
      try { d = decodeURIComponent(s); }
      catch (e) { throw Object.assign(new Error('invalid encoding'), { status: 400 }); }
      if (!VALID_ID_RE.test(d)) throw Object.assign(new Error('invalid id'), { status: 400 });
      return d;
    };
    const parseWaitOpts = (sp) => {
      const wRaw = Number(sp.get('wait'));
      const hRaw = Number(sp.get('hard'));
      const maxWait = Number.isFinite(wRaw) && wRaw > 0 ? Math.max(1000, Math.min(60000, wRaw)) : LIST_WAIT;
      const hardWait = Number.isFinite(hRaw) && hRaw > 0 ? Math.max(maxWait, Math.min(60000, hRaw)) : null;
      return { maxWait, hardWait };
    };
    try {
      let url;
      try { url = new URL(req.url, 'http://x'); }
      catch { return send(400, { error: 'invalid url' }); }
      const p = url.pathname;
      if (/^\/(tl|mx)\//.test(p)) {
        const cleanLog = (v) => String(v || '').replace(/[\r\n]+/g, ' ');
        appendLogCapped(path.join(HERE, 'req.log'), new Date().toISOString() + ' ' + cleanLog(req.method) + ' ' + cleanLog(p.slice(-60)) + ' range=' + cleanLog(req.headers.range || '-') + ' ua=' + cleanLog(String(req.headers['user-agent'] || '').slice(0, 40)) + '\n');
      }
      const st = loadSettings();
      if (p === '/' || (p === '/configure' && req.method === 'GET')) return html(200, await renderConfigure(st, url.searchParams.get('saved') === '1'));
      if (p === '/configure' && req.method === 'POST') {
        if (!hasValidHubAuth(req, url) || !isSameOriginPost(req)) { res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' }); return res.end('Forbidden cross-origin request'); }
        let rawBody;
        try { rawBody = await readBody(req); }
        catch (e) { return send(e?.status === 413 ? 413 : 400, { error: e?.message || 'bad body' }); }
        await applyForm(new URLSearchParams(rawBody));
        if (res.headersSent || res.writableEnded) return;
        res.writeHead(303, { location: '/configure?saved=1' });
        return res.end();
      }
      const mxm = p.match(/^\/mx\/([A-Za-z0-9_-]+)\/(movie|series)\/([^/]+)\/([\w.]+)$/);
      if (mxm) return await serveTl(req, res, st, [null, 'mx' + mxm[1], 'a', mxm[2], mxm[3], mxm[4]], url);
      const gm = p.match(/^\/g\/(tl|cs|nu|mx|tr)(\/.*)$/);
      if (gm && gm[2] === '/manifest.json') return send(200, manifest(st, gm[1]));
      const gs = gm && gm[2].match(/^\/stream\/(movie|series)\/(.+)\.json$/);
      if (gs) { const streams = await streamsFor(gs[1], decodeParam(gs[2]), st, gm[1], parseWaitOpts(url.searchParams)); return send(200, streams._partial ? { streams, partial: true } : { streams }); }
      if (p === '/manifest.json') return send(200, manifest(st));
      if (p === '/nuvio-repo/manifest.json') return send(200, await nuvioRepoManifest(st));
      if (p === '/en-repo/manifest.json') return send(200, await enRepoManifest());
      const np = p.match(/^\/nuvio-repo\/p\/([a-z0-9_]+)\.js$/);
      if (np) return send(200, nuvioRepoScraperJs(np[1]), { 'access-control-allow-origin': '*', 'content-type': 'application/javascript; charset=utf-8' });
      const nw = p.match(/^\/nuvio-repo\/provider\/([a-z0-9_]+)$/);
      if (nw) return send(200, await nuvioRepoProvider(nw[1], url.searchParams.get('tmdbId'), url.searchParams.get('mediaType'), url.searchParams.get('season'), url.searchParams.get('episode'), st));
      if (p === '/tl-status') return send(200, await (await import('./tl.mjs')).status());
      if (p === '/providers.json') {
        const all = await listProviders(st);
        if (url.searchParams.get('active') === '1') {
          const { isHidden } = makeHiddenMatcher(st);
          const active = all.filter((x) => !isHidden(x) && !NON_VOD_PROV_RE.test(x.name || ''));
          return send(200, {
            cs3: active.filter((x) => x.kind === 'cs3').map((x) => ({ name: x.name, lang: x.lang || '' })),
            nuvio: active.filter((x) => x.kind === 'nuvio').map((x) => ({ id: x.id, name: x.name, repoUrl: x.repoUrl || '' })),
            cs3RepoCount: (st.csRepos || []).filter((r) => r && r.enabled).length,
            nuvioRepoCount: (st.nuvioRepos || []).filter((r) => r && r.enabled).length,
          });
        }
        return send(200, all);
      }
      let m = p.match(/^\/tl\/([0-9a-fA-F]{40})\/(a|\d+)\/(movie|series)\/([^/]+)\/([\w.]+)$/);
      if (m) return await serveTl(req, res, st, m, url);
      m = p.match(/^\/internal\/stream\/(movie|series)\/(.+)\.json$/);
      if (m) {
        if (!hasValidHubAuth(req, url) || String(req.headers['sec-fetch-site'] || '').toLowerCase() === 'cross-site') return send(403, { error: 'forbidden' }, { 'content-type': 'application/json; charset=utf-8' });
        return send(200, { streams: await internalList(m[1], decodeParam(m[2]), st) }, { 'content-type': 'application/json; charset=utf-8' });
      }
      m = p.match(/^\/dubs\/(movie|series)\/(.+)\.json$/);
      if (m) { const decId = decodeParam(m[2]); const a = await getAgg(); try { return send(200, { dubs: await a.dubsFor(m[1], decId) }); } catch (e) { return send(200, { dubs: [], error: e.message }); } }
      m = p.match(/^\/sync\/(movie|series)\/(.+)\.json$/);
      if (m) {
        if (!hasValidHubAuth(req, url) || String(req.headers['sec-fetch-site'] || '').toLowerCase() === 'cross-site') return send(403, { ok: false, error: 'forbidden' }, { 'content-type': 'application/json; charset=utf-8' });
        const srcParam = url.searchParams.get('src');
        const { isSafeSyncSourceAsync } = await import('../unified/audiosync.mjs');
        if (srcParam && !(await isSafeSyncSourceAsync(srcParam))) return send(403, { ok: false, error: 'forbidden source' }, { 'content-type': 'application/json; charset=utf-8' });
        const decId = decodeParam(m[2]);
        const a = await getAgg();
        return send(200, await a.measureDelay(m[1], decId, Number(url.searchParams.get('i')), srcParam), { 'content-type': 'application/json; charset=utf-8' });
      }
      m = p.match(/^\/stream\/(movie|series)\/(.+)\.json$/);
      if (m) { const streams = await streamsFor(m[1], decodeParam(m[2]), st, 'all', parseWaitOpts(url.searchParams)); return send(200, streams._partial ? { streams, partial: true } : { streams }); }
      send(404, { error: 'not found' });
    } catch (e) {
      const code = (e && Number.isInteger(e.status) && e.status >= 400 && e.status < 600) ? e.status : 500;
      log('error', e?.message || String(e));
      send(code, { error: e?.message || 'error' });
    }
  });
  srv.keepAliveTimeout = 300000; srv.headersTimeout = 30000; srv.requestTimeout = 30000;
  return srv;
}

const isDirectMain = (() => {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(path.resolve(process.argv[1])) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
  }
})();
if (isDirectMain) {
  createServer().listen(PORT, HOST, () => log('trhub on http://' + HOST + ':' + PORT));
}
