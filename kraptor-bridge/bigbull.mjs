// BigBullApp (CloudStream .cs3) providers served through the local JVM host (cs-host, port 7200).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const HOST = process.env.BB_HOST || 'http://127.0.0.1:7200';
function getCsHostToken() {
  const envTok = String(process.env.CS_HOST_TOKEN || '').trim();
  if (envTok) return envTok;
  try {
    const p = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'cs-host', '.cs-host-token');
    return fs.readFileSync(p, 'utf8').trim();
  } catch { return ''; }
}
const BB_CONC = Math.max(1, Math.min(12, Number(process.env.BB_CONC) || 10));
// Kuyruk doluyken, henuz hic kaynak getirmemis saglayicinin bir slotu tutabilecegi en uzun sure.
// Kaynak getiren CS3 saglayicilari 1-4 sn'de biter; hic yanit vermeyen siteler ise 20+ sn slot tutup kuyrugu durduruyordu.
const BB_UNPROVEN_CAP_MS = Math.max(2000, Number(process.env.BB_UNPROVEN_CAP_MS || 7000));
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ı/g, 'i').replace(/[^a-z0-9]+/g, ' ').trim();
const MOVIE_TYPES = new Set(['Movie', 'AnimeMovie', 'Cartoon', 'AsianDrama', 'Documentary']);
const SERIES_TYPES = new Set(['TvSeries', 'Anime', 'OVA', 'Cartoon', 'AsianDrama', 'Documentary']);

function buildSignal(ms, opts) {
  const signal = opts && opts.signal;
  const deadlineAt = opts && opts.deadlineAt;
  if (signal && signal.aborted) throw new Error('aborted');
  const remMs = deadlineAt ? (deadlineAt - Date.now()) : ms;
  const effMs = Math.min(ms, remMs);
  if (!(effMs > 0)) throw new Error('timeout');
  const tSig = AbortSignal.timeout(effMs);
  return signal ? AbortSignal.any([tSig, signal]) : tSig;
}

async function call(path, ms, opts) {
  const signal = buildSignal(ms, opts);
  // cs-host son tarihi bilsin: istemci vazgecince is kuyrukta beklese bile baslamaz, calisan is de iptal edilir
  const dl = opts && opts.deadlineAt && path.includes('?') ? '&dl=' + Math.floor(opts.deadlineAt) : '';
  const tok = getCsHostToken();
  const headers = tok ? { 'X-CS-Host-Token': tok } : undefined;
  const r = await fetch(HOST + path + dl, { signal, headers });
  const j = await r.json();
  if (j && j.error) throw new Error(String(j.error).slice(0, 160));
  return j;
}

let provCache = { t: 0, v: [] };
export async function providers(opts) {
  if (Date.now() - provCache.t < 60000 && provCache.v.length) return provCache.v;
  const v = (await call('/providers', 10000, opts)).filter((p) => p && p.scope !== 'dyn');
  provCache = { t: Date.now(), v };
  return v;
}

const IGNORABLE_REQ_SUFFIX_RE = /^(?:us|uk|au|ca|tr|tv|series|the|mini|miniseries|movie|film|(?:19|20)\d{2})(?:\s+(?:us|uk|au|ca|tr|tv|series|the|mini|miniseries|movie|film|(?:19|20)\d{2}))*$/;
const IGNORABLE_SITE_NOISE_RE = /^(?:izle|full|hd|uhd|4k|1080p|720p|480p|turkce|turkish|dublaj|dub|altyazi|altyazili|sub|dual|film|filmi|dizi|dizisi|tv|series|movie|us|uk|au|ca|tr|yerli|yabanci|sansursuz|online|tek|parca|(?:19|20)\d{2})(?:\s+(?:izle|full|hd|uhd|4k|1080p|720p|480p|turkce|turkish|dublaj|dub|altyazi|altyazili|sub|dual|film|filmi|dizi|dizisi|tv|series|movie|us|uk|au|ca|tr|yerli|yabanci|sansursuz|online|tek|parca|(?:19|20)\d{2}))*$/;

function stripSiteNoiseTail(extra) {
  return String(extra || '')
    .replace(/\b(?:\d{1,2}\s*sezon|sezon\s*\d{1,2}|season\s*\d{1,2})\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isIgnorableSiteSuffix(extra, year) {
  const cleaned = stripSiteNoiseTail(extra);
  if (!cleaned) return true;
  if (!IGNORABLE_SITE_NOISE_RE.test(cleaned)) return false;
  if (year) {
    const yrs = cleaned.match(/\b(?:19|20)\d{2}\b/g);
    if (yrs && yrs.some((y) => Math.abs(Number(y) - Number(year)) > 1)) return false;
  }
  return true;
}

export function pickResult(results, titles, year) {
  const ts = titles.filter(Boolean).map(norm).filter(Boolean);
  let best = null, bestScore = 0;
  for (const r of (results || []).slice(0, 25)) {
    const n = norm(r.name);
    let s = 0;
    for (const t of ts) {
      let c = 0;
      if (n === t) {
        c = 100;
      } else if (n.startsWith(t + ' ')) {
        const extra = n.slice(t.length + 1).trim();
        if (ts.some((alt) => alt !== t && (extra === alt || stripSiteNoiseTail(extra) === alt))) c = 95;
        else if (isIgnorableSiteSuffix(extra, year)) c = 70;
      } else if (t.startsWith(n + ' ')) {
        const missing = t.slice(n.length + 1).trim();
        if (IGNORABLE_REQ_SUFFIX_RE.test(missing)) c = 70;
      }
      if (c > s) s = c;
    }
    if (!s) continue;
    if (year && r.year) s += Math.abs(r.year - year) <= 1 ? 30 : -80;
    if (s > bestScore) { best = r; bestScore = s; }
  }
  return bestScore >= 90 ? best : null;
}

export function pickEpisode(episodes, season, episode) {
  const eps = episodes || [];
  const seasons = new Set(eps.map((e) => e.season).filter((s) => s != null));
  const allowSeasonless = season !== 0 && (season === 1 || seasons.size === 0);
  let hit = eps.find((e) => e.episode === episode && (e.season === season || (e.season == null && allowSeasonless)));
  if (!hit && season !== 0 && seasons.size === 0) hit = eps.find((e) => e.episode === episode);
  return hit || null;
}

function languageMark(text) {
  const t = norm(text);
  if (/dublaj|dubbed|turkce ses/.test(t)) return 'Dublaj';
  if (/altyaz|subtitle|\bsub\b/.test(t)) return 'Altyaz\u0131';
  return '';
}

function dimsToStdHeight(w, h) {
  const W = Number(w) || 0, H = Number(h) || 0;
  if (W >= 7000 || H >= 4000) return 4320;
  if (W >= 3200 || H >= 1800) return 2160;
  if (W >= 2200 || H >= 1300) return 1440;
  if (W >= 1700 || H >= 960) return 1080;
  if (W >= 1150 || H >= 640) return 720;
  if (W >= 700 || H >= 420) return 480;
  if (W >= 460 || H >= 300) return 360;
  return H >= 240 ? 240 : 0;
}
function normalizeNonStdHeight(h) {
  const H = Number(h) || 0;
  if (H >= 4000) return 4320;
  if (H >= 1580) return 2160; // incl. 2.39:1 cinemascope 4K (3840x1600)
  if (H >= 1200) return 1440;
  if (H >= 790) return 1080;  // incl. 2.39:1 cinemascope 1080p (1920x800)
  if (H >= 520 && H !== 576) return 720; // incl. 2.39:1 cinemascope 720p (1280x532)
  if (H >= 420) return 480;
  if (H >= 300) return 360;
  return H >= 240 ? 240 : 0;
}
function qualityOf(link) {
  const q = Number(link.quality);
  // CloudStream uses 400 for "quality unknown"; only real heights count
  if (q !== 400 && q >= 240 && q <= 4320) return normalizeNonStdHeight(q) || q;
  const txt = String(link.name || '') + ' ' + String(link.source || '');
  const wh = /\b(\d{3,4})[x\u00d7](\d{3,4})\b/i.exec(txt);
  if (wh) {
    const std = dimsToStdHeight(Number(wh[1]), Number(wh[2]));
    if (std) return std;
  }
  const m = /(2160|1440|1080|720|480|360)p?/.exec(txt);
  return m ? Number(m[1]) : 0;
}

// Reads an HLS master playlist (through the local proxy) and returns its highest standard resolution height (aspect-ratio aware), or 0.
async function hlsHeight(url, opts) {
  try {
    const r = await fetch(url, { signal: buildSignal(7000, opts) });
    if (!r.ok) return 0;
    const t = (await r.text()).slice(0, 200000);
    if (!t.startsWith('#EXTM3U')) return 0;
    let bestW = 0, bestH = 0;
    for (const m of t.matchAll(/RESOLUTION=(\d+)x(\d+)/gi)) {
      const w = Number(m[1]), h = Number(m[2]);
      if (w * h > bestW * bestH) { bestW = w; bestH = h; }
    }
    return bestW > 0 ? dimsToStdHeight(bestW, bestH) : 0;
  } catch { return 0; }
}

export async function runProvider(p, ctx) {
  const { type, titles, year, season, episode, pxUrl, log, out, deadlineAt, signal } = ctx;
  const opts = (deadlineAt || signal) ? { deadlineAt, signal } : undefined;
  let found = null;
  for (const t of titles) {
    const res = await call('/search?p=' + encodeURIComponent(p.name) + '&q=' + encodeURIComponent(t), 28000, opts);
    found = pickResult(Array.isArray(res) ? res : ((res && (res.list || res.items)) || []), titles, year);
    if (found) break;
  }
  if (!found) return { provider: p.name, step: 'search', n: 0 };
  const lr = await call('/load?p=' + encodeURIComponent(p.name) + '&url=' + encodeURIComponent(found.url), 32000, opts);
  let data = null;
  if (type === 'movie') data = lr.dataUrl || (lr.episodes && lr.episodes[0] && lr.episodes[0].data) || lr.url;
  else { const ep = pickEpisode(lr.episodes, season, episode); data = ep && ep.data; }
  if (!data) return { provider: p.name, step: 'episode', n: 0 };
  const kr = await call('/links?p=' + encodeURIComponent(p.name) + '&data=' + encodeURIComponent(data), 58000, opts);
  const subs = (kr.subs || []).filter((s) => s && s.url).map((s, i) => ({ id: 'bb' + i, url: s.url, lang: s.lang || 'tr' }));
  let n = 0;
  const pending = [];
  for (const l of kr.links || []) {
    if (!l || !l.url || /TORRENT|MAGNET|DASH/i.test(String(l.type))) continue;
    const hdr = l.headers || {};
    const referer = l.referer || hdr.Referer || hdr.referer || '';
    let origin = '';
    try { origin = referer ? new URL(referer).origin : ''; } catch {}
    const isHls = /M3U8/i.test(String(l.type)) || /\.m3u8(\?|$)/i.test(l.url);
    const label = String(l.name || l.source || '').trim();
    const mark = languageMark(label + ' ' + p.name + ' ' + (found.name || ''));
    const stream = {
      name: (label && norm(label) !== norm(p.name) ? label + ' \u00b7 ' : '') + p.name,
      title: found.name + (type === 'series' ? ' S' + season + 'E' + episode : '') + '\n' + (label || p.name),
      url: pxUrl(l.url, referer, origin) + (isHls ? '#.m3u8' : ''),
      subtitles: subs,
      _res: qualityOf(l),
      _bb: true,
    };
    if (mark) stream._l = mark;
    out.push(stream);
    n++;
    if (isHls && !stream._res) pending.push(stream);
  }
  const probeList = pending.slice(0, 8);
  if (probeList.length) {
    let idx = 0;
    const probeConc = Math.min(probeList.length, BB_CONC <= 4 ? 2 : 3);
    const probeWorker = async () => {
      while (idx < probeList.length) {
        if (signal?.aborted || (deadlineAt && deadlineAt - Date.now() <= 500)) break;
        const s = probeList[idx++];
        const h = await hlsHeight(s.url, opts);
        if (h) s._res = h;
      }
    };
    await Promise.all(Array.from({ length: probeConc }, probeWorker));
  }
  return { provider: p.name, step: 'links', n };
}

// Queries every suitable provider in parallel; pushes streams into ctx.out as they arrive.
export async function get(ctx) {
  const { type, log, deadlineAt, signal } = ctx;
  if (signal?.aborted || (deadlineAt && deadlineAt - Date.now() < 1500)) return [];
  const want = type === 'movie' ? MOVIE_TYPES : SERIES_TYPES;
  const all = await providers((deadlineAt || signal) ? { deadlineAt, signal } : undefined);
  const list = all.filter((p) => p.status !== 0 && (p.tvTypes || []).some((t) => want.has(t)) && (!ctx.only || ctx.only.includes(p.name)));
  // Kaynak getirenler once: siralama yoksa liste sirasi korunur (sort kararlidir)
  if (typeof ctx.rank === 'function') {
    const score = new Map(list.map((p) => [p.name, Number(ctx.rank(p.name)) || 0]));
    list.sort((a, b) => score.get(b.name) - score.get(a.name));
  }
  const isUnproven = typeof ctx.unproven === 'function' ? ctx.unproven : () => false;
  const stats = [];
  let streamCount = 0;
  let next = 0;
  const worker = async () => {
    while (next < list.length) {
      if (signal?.aborted || (deadlineAt && deadlineAt - Date.now() < 1500)) break;
      const p = list[next++];
      const t0 = Date.now();
      let raceTimer = null;
      let capped = false;
      const provAc = new AbortController();
      const provSignal = signal ? AbortSignal.any([signal, provAc.signal]) : provAc.signal;
      let stat = null;
      try {
        let remMs = deadlineAt ? Math.min(90000, deadlineAt - Date.now()) : 90000;
        if (next < list.length && isUnproven(p.name) && remMs > BB_UNPROVEN_CAP_MS) { remMs = BB_UNPROVEN_CAP_MS; capped = true; }
        if (!(remMs > 0)) throw new Error('timeout');
        const runP = runProvider(p, { ...ctx, signal: provSignal, deadlineAt: Date.now() + remMs });
        runP.catch(() => {});
        const r = await Promise.race([runP, new Promise((_, rej) => { raceTimer = setTimeout(() => rej(new Error('timeout')), remMs); })]);
        stat = { ...r, ms: Date.now() - t0 };
        streamCount += r.n || 0;
      } catch (e) {
        const msg = String(e?.message || e);
        // Taramanin genel suresi bittigi icin kesilen saglayici "bos" sayilmaz (cut).
        // Slot sinirina takilan ise bos bir kosu sayilir; boylece sonraki taramalarda sona alinir.
        const cut = /timeout|abort|expired/i.test(msg) && !capped && (!!signal?.aborted || (deadlineAt && deadlineAt - Date.now() < 2000));
        stat = { provider: p.name, error: msg.slice(0, 100), ms: Date.now() - t0, cut };
      } finally {
        if (raceTimer) clearTimeout(raceTimer);
        try { provAc.abort(); } catch {}   // yarisi kaybeden istek arka planda slot tutmasin
      }
      stats.push(stat);
      if (typeof ctx.onStat === 'function') { try { ctx.onStat(stat); } catch {} }
    }
  };
  await Promise.all(Array.from({ length: Math.min(BB_CONC, Math.max(1, list.length)) }, worker));
  if (log) log('bigbull:', list.length, 'providers,', stats.length, 'tried,', streamCount, 'streams');
  return stats;
}

