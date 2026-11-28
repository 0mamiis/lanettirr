'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const IPTV_ORG_LANG = {
  tr: 'tr',
  en: 'us',
  en_us: 'us',
  en_uk: 'uk',
  de: 'de',
  fr: 'fr',
  fr_ca: 'ca',
  es: 'es',
  es_es: 'es',
  es_la: 'mx',
  pt: 'pt',
  pt_br: 'br',
  it: 'it',
  ru: 'ru',
  uk: 'ua',
  ar: 'sa',
  ja: 'jp',
  ko: 'kr',
  zh: 'cn',
  zh_cn: 'cn',
  zh_tw: 'tw',
  yue: 'hk',
  hi: 'in',
  pl: 'pl',
  nl: 'nl',
  sv: 'se',
  no: 'no',
  da: 'dk',
  fi: 'fi',
  el: 'gr',
  ro: 'ro',
  hu: 'hu',
  cs: 'cz',
  vi: 'vn',
  th: 'th',
  id: 'id',
  ms: 'my',
  fa: 'ir',
};

const FREE_TV_LANG = {
  tr: 'turkey',
  en: 'usa',
  en_us: 'usa',
  en_uk: 'uk',
  de: 'germany',
  fr: 'france',
  fr_ca: 'canada',
  es: 'spain',
  es_es: 'spain',
  es_la: 'mexico',
  pt: 'portugal',
  pt_br: 'brazil',
  it: 'italy',
  ru: 'russia',
  uk: 'ukraine',
  ja: 'japan',
  ko: 'korea',
  pl: 'poland',
  nl: 'netherlands',
  sv: 'sweden',
  no: 'norway',
  da: 'denmark',
  fi: 'finland',
  el: 'greece',
  ro: 'romania',
  hu: 'hungary',
  cs: 'czech_republic',
};

const FLAGSHIP_ORDER = [
  'trt 1', 'atv', 'show tv', 'kanal d', 'star tv', 'tv8', 'now', 'fox', 'kanal 7', 'beyaz tv',
  '360', 'teve2', 'a2', 'a2tv', 'tv4', 'trt 2', 'trt turk', 'trt avaz',
  'trt spor', 'trt spor yildiz', 'a spor', 'sports tv', 'fb tv', 'gs tv', 'bjk tv', 'tjk tv',
  'bein sports 1', 'bein sports 2', 'bein sports 3', 'bein sports 4', 's sport', 's sport 2', 'tivibu spor', 'eurosport 1', 'eurosport 2',
  'cnn turk', 'ntv', 'haberturk', 'trt haber', 'a haber', 'sozcu tv', 'szc', 'halk tv', 'tv100', 'haber global', 'tgrt haber', 'ulke tv', 'bloomberg ht', 'ekoturk', 'a para', 'tele1', 'krt tv', '24 tv',
  'trt belgesel', 'dmax', 'tlc', 'national geographic', 'nat geo', 'discovery', 'tarih tv', 'yaban tv',
  'trt cocuk', 'minika cocuk', 'minikago', 'cartoon network', 'boomerang', 'baby tv',
  'kral tv', 'kral pop', 'powerturk', 'number1', 'number 1', 'dream turk', 'trt muzik',
];
const FLAGSHIP_RANK = new Map(FLAGSHIP_ORDER.map((n, i) => [n, FLAGSHIP_ORDER.length - i + 100]));

const NATIONAL_CHANNEL_RE = /^(trt 1|atv|show tv|kanal d|star tv|tv8|tv 8|now|fox|kanal 7|beyaz tv|360|teve2|teve 2|a2|a2tv|tv4|tv 4|trt 2|trt turk|trt avaz|trt kurdi|show max|show turk|euro d|euro star|atv avrupa|tv8 5|tv8 int|tlc|dmax)$/i;
const SPORTS_CHANNEL_RE = /\b(sport|spor|futbol|football|soccer|match|bein|ssport|s sport|tivibu spor|trt spor|a spor|eurosport|nba|nfl|ufc|f1|motorsport|tennis|golf|racing|tjk|fb tv|gs tv|bjk tv|sports tv|dazn|arena sport)\b/i;
const NEWS_CHANNEL_RE = /\b(news|haber|cnn|ntv|haberturk|trt haber|a haber|halk tv|sozcu|szc|tv100|haber global|tgrt|ulke tv|24 tv|ekoturk|bloomberg|a para|tele1|krt|aljazeera|al jazeera|bbc news|cnn international|euronews|france 24|dw|sky news|msnbc|cnbc|fox news|rt)\b/i;
const KIDS_CHANNEL_RE = /\b(kids|cocuk|cartoon|disney|minika|trt cocuk|nickelodeon|nick jr|boomerang|baby tv|spacetoon|cbbc|cbeebies|pbs kids)\b/i;
const DOC_CHANNEL_RE = /\b(doc|belgesel|discovery|nat geo|national geographic|dmax|tlc|history|animal planet|science|yaban|tarih tv|viasat|smithsonian|curiosity|arte|trt belgesel)\b/i;
const MUSIC_CHANNEL_RE = /\b(music|muzik|kral|powerturk|power turk|dream turk|mtv|vh1|nr1|number ?1|trt muzik|vevo|mezzo|deluxe music|kiss)\b/i;
const CINEMA_CHANNEL_RE = /\b(movie|film|cinema|sinema|box ?office|sinematv|moviesmart|filmbox|tcm|amc|hbo|starz|showtime)\b/i;
const REGIONAL_OR_NICHE_RE = /\b(relig|dini|islamic|islam|quran|kuran|gospel|church|christian|shop|teleshop|shopping|al rafidain|al zahra|almahriah|local|belediye|posta tv|aksu tv|altas|ekin tv|kadirga|cay tv|mavi karadeniz|bursa|ankara|konya|izmir|antalya|adana|urfa|gaziantep|kayseri|erzurum|sivas|trabzon|malatya|diyarbakir|elazig|denizli|eskisehir|mersin|hatay|tek rumeli|line tv|olay tv|kackar)\b/i;

function foldTr(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/ı/g, 'i')
    .replace(/İ/g, 'i')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function cleanChannelMetaFromTitle(rawTitle) {
  let name = String(rawTitle || '').replace(/\s+/g, ' ').trim();
  const resMatch = name.match(/\b(2160p|4k|uhd|1440p|2k|1080p|fhd|720p|576p|480p|360p|240p)\b/i);
  let quality = '';
  if (resMatch) {
    const t = resMatch[1].toUpperCase();
    quality = (t === 'UHD' || t === '2160P') ? '4K' : t === 'FHD' ? '1080p' : t === '2K' ? '1440p' : resMatch[1].toLowerCase();
  }
  const partTime = /\[not\s*24\/?7\]/i.test(name);
  const geoBlocked = /\[geo[- ]?blocked\]|[Ⓖ]/i.test(name);

  name = name
    .replace(/^[\u{1F300}-\u{1FAFF}\u2600-\u27BF]+\s*/gu, '')
    .replace(/^(?:4K\s*TR|HD\s*TR|FHD\s*TR|TR)\s*[:|•\-]\s*/i, '')
    .replace(/\s*[ⒼⒽ]+\s*/g, ' ')
    .replace(/\s*\[(?:not\s*24\/?7|geo[- ]?blocked|tr|live|canl[iı])\]\s*/gi, ' ')
    .replace(/\s*\((?:2160p|4k|uhd|1440p|2k|1080p|fhd|720p|576p|480p|360p|240p|hd|sd|1|2|3)\)\s*/gi, ' ')
    .replace(/\s+(?:SD|HD|FHD|UHD|4K)\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!quality && /\bfhd\b/i.test(String(rawTitle || ''))) quality = '1080p';
  else if (!quality && /\bhd\b/i.test(String(rawTitle || ''))) quality = '720p';

  return {
    cleanName: name || 'Live Channel',
    quality: quality || 'LIVE',
    qualScore: quality === '4K' ? 2160 : quality === '1440p' ? 1440 : quality === '1080p' ? 1080 : quality === '720p' ? 720 : quality === '576p' ? 576 : quality === '480p' ? 480 : 360,
    partTime,
    geoBlocked,
  };
}

function classifyChannel(rawGroup, cleanName, tr, isCustom) {
  const g = foldTr(rawGroup);
  const n = foldTr(cleanName);
  const hay = (g + ' ' + n).trim();

  if (SPORTS_CHANNEL_RE.test(hay)) return { key: 'sports', label: tr ? 'Spor' : 'Sports' };
  if (NEWS_CHANNEL_RE.test(hay)) return { key: 'news', label: tr ? 'Haber' : 'News' };
  if (KIDS_CHANNEL_RE.test(hay)) return { key: 'kids', label: tr ? 'Çocuk' : 'Kids' };
  if (DOC_CHANNEL_RE.test(hay)) return { key: 'doc', label: tr ? 'Belgesel' : 'Documentary' };
  if (MUSIC_CHANNEL_RE.test(hay)) return { key: 'music', label: tr ? 'Müzik' : 'Music' };
  if (CINEMA_CHANNEL_RE.test(hay)) return { key: 'cinema', label: tr ? 'Sinema' : 'Movies' };
  if (NATIONAL_CHANNEL_RE.test(n)) return { key: 'national', label: tr ? 'Ulusal' : 'General' };
  if (REGIONAL_OR_NICHE_RE.test(hay) || /\b(religious|shop|regional|local)\b/.test(g)) {
    return { key: 'regional', label: tr ? 'Yerel & Diğer' : 'Regional & Other' };
  }
  if (/\b(general|ulusal|national|entertainment|eglence|public|culture|classic)\b/.test(g)) {
    return { key: 'national', label: tr ? 'Ulusal' : 'General' };
  }
  if (isCustom && rawGroup && String(rawGroup).trim()) {
    return { key: 'custom', label: String(rawGroup).trim() };
  }
  return isCustom
    ? { key: 'custom', label: tr ? 'Özel Kaynaklar' : 'Custom Sources' }
    : { key: 'national', label: tr ? 'Ulusal' : 'General' };
}

function computePriority(ch) {
  let score = 0;
  const fRank = FLAGSHIP_RANK.get(ch.normName) || 0;
  if (fRank > 0) score += fRank * 1000;
  if (ch.isCustom) score += 15000;
  if (ch.country === 'TR') score += 5000;
  if (ch.categoryKey !== 'regional') score += 1200;
  if (ch.logo) score += 400;
  score += Math.round((ch.qualScore || 360) / 10);
  if (ch.partTime) score -= 2500;
  if (ch.geoBlocked) score -= 3500;
  return score;
}

function parseExtInfAttrs(line) {
  const attrs = {};
  const re = /([a-z0-9_-]+)="([^"]*)"/gi;
  let m;
  while ((m = re.exec(line)) !== null) {
    attrs[m[1].toLowerCase()] = m[2].trim();
  }
  const commaIdx = line.indexOf(',');
  const title = commaIdx >= 0 ? line.slice(commaIdx + 1).trim() : '';
  return { attrs, title };
}

function parseM3uText(text, sourceLabel, opts = {}) {
  const lines = String(text || '').replace(/\r/g, '').split('\n');
  const channels = [];
  const isCustom = Boolean(opts.isCustom);
  const tr = opts.tr !== false;
  const country = String(opts.country || '').toUpperCase();
  let curInfo = null;
  let curHeaders = {};

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    if (line.startsWith('#EXTINF')) {
      curInfo = parseExtInfAttrs(line);
      curHeaders = {};
      continue;
    }
    if (line.startsWith('#EXTVLCOPT:')) {
      const opt = line.slice('#EXTVLCOPT:'.length).trim();
      const eq = opt.indexOf('=');
      if (eq > 0) {
        const k = opt.slice(0, eq).trim().toLowerCase();
        const v = opt.slice(eq + 1).trim();
        if (k === 'http-user-agent' && v) curHeaders['User-Agent'] = v;
        if ((k === 'http-referrer' || k === 'http-referer') && v) curHeaders['Referer'] = v;
      }
      continue;
    }
    if (line.startsWith('#EXTHTTP:')) {
      try {
        const j = JSON.parse(line.slice('#EXTHTTP:'.length).trim());
        if (j && typeof j === 'object') {
          for (const [k, v] of Object.entries(j)) {
            if (typeof v === 'string' && v.trim()) curHeaders[k] = v.trim();
          }
        }
      } catch {}
      continue;
    }
    if (line.startsWith('#')) continue;
    if (!/^https?:\/\//i.test(line)) {
      curInfo = null;
      curHeaders = {};
      continue;
    }
    const rawName = (curInfo && (curInfo.title || curInfo.attrs['tvg-name'])) || line.split('/').pop() || 'Live Channel';
    const parsedMeta = cleanChannelMetaFromTitle(rawName);
    const logo = (curInfo && curInfo.attrs['tvg-logo']) || '';
    const rawGroup = (curInfo && curInfo.attrs['group-title']) || '';
    const cat = classifyChannel(rawGroup, parsedMeta.cleanName, tr, isCustom);
    const normName = foldTr(parsedMeta.cleanName);
    const ch = {
      id: 'live_m3u_' + crypto.createHash('sha1').update((isCustom ? 'c|' : 'f|') + line + '|' + parsedMeta.cleanName).digest('hex').slice(0, 12),
      name: parsedMeta.cleanName,
      quality: parsedMeta.quality,
      qualScore: parsedMeta.qualScore,
      partTime: parsedMeta.partTime,
      geoBlocked: parsedMeta.geoBlocked,
      logo: /^https?:\/\//i.test(logo) ? logo : '',
      group: rawGroup || cat.label,
      categoryKey: cat.key,
      genre: cat.label,
      country: country || (tr && !isCustom ? 'TR' : ''),
      source: sourceLabel || 'M3U',
      isCustom,
      url: line,
      headers: { ...curHeaders },
      normName,
    };
    ch.priority = computePriority(ch);
    channels.push(ch);
    curInfo = null;
    curHeaders = {};
  }
  return channels;
}

function createLiveModule(deps) {
  const {
    dataDir,
    csHostUrl,
    csReposFile,
    singleflight,
    capMap,
    proxyUrl,
    isAllowedProxyUrl,
    writeJsonAtomic,
  } = deps;

  const CUSTOM_PATH = path.join(dataDir, 'custom-sources.json');
  const RUNTIME_INDEX_PATH = path.join(dataDir, '..', '.runtime', 'live-cs3-index.json');
  const LIVE_HEALTH_PATH = path.join(dataDir, '..', '.runtime', 'live-health.json');
  const m3uCache = new Map();
  const cs3PageCache = new Map();
  const channelById = new Map();
  const mergedChannelById = new Map();
  const cs3RefById = new Map();
  const probeCache = new Map();
  const inflight = new Map();
  let indexDirty = false;
  let indexFlushTimer = null;
  let healthDirty = false;
  let healthFlushTimer = null;
  const DEAD_TTL_MS = 6 * 60 * 60 * 1000;
  const healthState = { urls: {}, cs3: {} };
  const scanStatus = {
    running: false,
    phase: 'idle',
    done: 0,
    total: 0,
    okUrls: 0,
    deadUrls: 0,
    okCs3: 0,
    deadCs3: 0,
    startedAt: 0,
    finishedAt: 0,
  };

  try {
    if (fs.existsSync(LIVE_HEALTH_PATH)) {
      const h = JSON.parse(fs.readFileSync(LIVE_HEALTH_PATH, 'utf8'));
      if (h && typeof h === 'object') {
        if (h.urls && typeof h.urls === 'object') healthState.urls = h.urls;
        if (h.cs3 && typeof h.cs3 === 'object') healthState.cs3 = h.cs3;
      }
    }
  } catch {}

  function scheduleHealthFlush() {
    if (!healthDirty || healthFlushTimer) return;
    healthFlushTimer = setTimeout(() => {
      healthFlushTimer = null;
      if (!healthDirty) return;
      healthDirty = false;
      try {
        const entries = Object.entries(healthState.urls);
        if (entries.length > 3000) {
          entries.sort((a, b) => (b[1]?.checkedAt || 0) - (a[1]?.checkedAt || 0));
          healthState.urls = Object.fromEntries(entries.slice(0, 3000));
        }
        writeJsonAtomic(LIVE_HEALTH_PATH, JSON.stringify(healthState));
      } catch {}
    }, 1000);
    if (healthFlushTimer.unref) healthFlushTimer.unref();
  }

  function recordUrlHealth(url, ok, ms, immediateDead = false) {
    if (!url) return;
    const now = Date.now();
    const prev = healthState.urls[url] || { fails: 0 };
    if (ok) {
      healthState.urls[url] = { ok: true, fails: 0, ms: ms || 0, checkedAt: now, deadUntil: 0 };
    } else {
      const fails = (prev.fails || 0) + 1;
      const deadUntil = (immediateDead || fails >= 2) ? (now + DEAD_TTL_MS) : (prev.deadUntil || 0);
      healthState.urls[url] = { ok: false, fails, ms: ms || 0, checkedAt: now, deadUntil };
    }
    healthDirty = true;
    scheduleHealthFlush();
  }

  function isUrlDead(url, now = Date.now()) {
    const rec = url ? healthState.urls[url] : null;
    return Boolean(rec && rec.deadUntil > now);
  }

  function cs3ChannelHealthKey(provName, rawUrl) {
    return 'cs3ch|' + makeShortCs3Id(provName, rawUrl);
  }

  function isVariantDead(v, now = Date.now()) {
    if (!v) return false;
    if (v.cs3Provider) {
      const csRec = healthState.cs3[v.cs3Provider];
      if (csRec && (csRec.status === 'dead' || csRec.status === 'empty')) return true;
      if (v.cs3Url && isUrlDead(cs3ChannelHealthKey(v.cs3Provider, v.cs3Url), now)) return true;
      const emb = extractEmbeddedJsonSources(v.cs3Url, v.cs3Provider);
      if (emb.length) return emb.every(e => isUrlDead(e.url, now));
      return false;
    }
    return isUrlDead(v.url, now);
  }

  try {
    if (fs.existsSync(RUNTIME_INDEX_PATH)) {
      const savedIdx = JSON.parse(fs.readFileSync(RUNTIME_INDEX_PATH, 'utf8'));
      if (savedIdx && typeof savedIdx === 'object') {
        for (const [k, v] of Object.entries(savedIdx)) {
          if (v && v.cs3Provider && v.cs3Url) cs3RefById.set(k, v);
        }
      }
    }
  } catch {}

  function scheduleIndexFlush() {
    if (!indexDirty || indexFlushTimer) return;
    indexFlushTimer = setTimeout(() => {
      indexFlushTimer = null;
      if (!indexDirty) return;
      indexDirty = false;
      try {
        const obj = {};
        let n = 0;
        for (const [k, v] of cs3RefById.entries()) {
          obj[k] = { cs3Provider: v.cs3Provider, cs3Url: v.cs3Url, name: v.name || '', logo: v.logo || '' };
          if (++n >= 4000) break;
        }
        writeJsonAtomic(RUNTIME_INDEX_PATH, JSON.stringify(obj));
      } catch {}
    }, 1500);
    if (indexFlushTimer.unref) indexFlushTimer.unref();
  }

  function normalizeUrlList(raw) {
    const arr = Array.isArray(raw) ? raw : String(raw || '').split(/\r?\n/);
    const out = [];
    const seen = new Set();
    for (const item of arr) {
      const s = String(item || '').trim();
      if (!s || s.startsWith('#')) continue;
      if (!/^https?:\/\//i.test(s)) continue;
      if (seen.has(s)) continue;
      seen.add(s);
      out.push(s);
    }
    return out.slice(0, 30);
  }

  function normalizeStrList(raw) {
    const arr = Array.isArray(raw) ? raw : String(raw || '').split(/[\r\n,]+/);
    const out = [];
    const seen = new Set();
    for (const item of arr) {
      const s = String(item || '').trim();
      if (!s || seen.has(s)) continue;
      seen.add(s);
      out.push(s);
    }
    return out.slice(0, 100);
  }

  function loadCustomSources() {
    const def = { m3uUrls: [], cs3LiveProviders: [], extraNuvioRepos: [] };
    try {
      if (!fs.existsSync(CUSTOM_PATH)) return def;
      const parsed = JSON.parse(fs.readFileSync(CUSTOM_PATH, 'utf8'));
      return {
        m3uUrls: normalizeUrlList(parsed?.m3uUrls),
        cs3LiveProviders: normalizeStrList(parsed?.cs3LiveProviders),
        extraNuvioRepos: normalizeUrlList(parsed?.extraNuvioRepos),
      };
    } catch {
      return def;
    }
  }

  async function resolveGithubManifestUrl(rawUrl, candidates) {
    const s = String(rawUrl || '').trim();
    if (!s || !/^https?:\/\//i.test(s)) return s;
    const blobM = s.match(/^https?:\/\/github\.com\/([^/]+)\/([^/]+)\/blob\/(.+)$/i);
    if (blobM) return `https://raw.githubusercontent.com/${blobM[1]}/${blobM[2]}/${blobM[3]}`;
    const repoM = s.match(/^https?:\/\/github\.com\/([^/]+)\/([^/?#]+?)(?:\.git)?(?:\/(?:tree\/([^/?#]+))?)?\/?$/i);
    if (!repoM) return s;
    const owner = repoM[1];
    const repo = repoM[2];
    const branches = repoM[3] ? [repoM[3]] : ['main', 'master', 'builds'];
    for (const br of branches) {
      for (const file of candidates) {
        const probe = `https://raw.githubusercontent.com/${owner}/${repo}/${br}/${file}`;
        try {
          const r = await fetch(probe, { method: 'HEAD', signal: AbortSignal.timeout(4000) });
          if (r.ok) return probe;
        } catch {}
      }
    }
    return s;
  }

  async function saveCustomSources(input) {
    const cur = loadCustomSources();
    let nextExtraNuvio = cur.extraNuvioRepos;
    if (input && Object.prototype.hasOwnProperty.call(input, 'extraNuvioRepos')) {
      const list = normalizeUrlList(input.extraNuvioRepos);
      nextExtraNuvio = await Promise.all(list.map(u => resolveGithubManifestUrl(u, ['manifest.json'])));
    }
    const next = {
      m3uUrls: input && Object.prototype.hasOwnProperty.call(input, 'm3uUrls')
        ? normalizeUrlList(input.m3uUrls)
        : cur.m3uUrls,
      cs3LiveProviders: input && Object.prototype.hasOwnProperty.call(input, 'cs3LiveSelected')
        ? normalizeStrList(input.cs3LiveSelected)
        : (input && Object.prototype.hasOwnProperty.call(input, 'cs3LiveProviders')
          ? normalizeStrList(input.cs3LiveProviders)
          : cur.cs3LiveProviders),
      extraNuvioRepos: nextExtraNuvio,
    };
    writeJsonAtomic(CUSTOM_PATH, JSON.stringify(next, null, 2));
    m3uCache.clear();
    cs3PageCache.clear();
    return next;
  }

  function readCs3ReposText() {
    try {
      if (!fs.existsSync(csReposFile)) return '';
      return fs.readFileSync(csReposFile, 'utf8');
    } catch {
      return '';
    }
  }

  async function writeCs3ReposText(rawText) {
    const lines = String(rawText || '').replace(/\r/g, '').split('\n');
    const resolvedLines = await Promise.all(lines.map(async (rawLine) => {
      const l = rawLine.trim();
      if (!l) return '';
      if (l.startsWith('#')) {
        const inner = l.replace(/^#+\s*/, '').trim();
        if (/^https?:\/\//i.test(inner)) return '# ' + inner;
        return l;
      }
      if (/^https?:\/\//i.test(l)) {
        return await resolveGithubManifestUrl(l, ['repo.json', 'plugins.json']);
      }
      return '';
    }));
    const clean = resolvedLines.filter(Boolean);
    const content = clean.join('\n') + '\n';
    writeJsonAtomic(csReposFile, content);
    return content;
  }

  function shortRepoLabel(repoUrl) {
    const s = String(repoUrl || '').trim();
    if (!s) return '';
    const m = s.match(/github(?:usercontent)?\.com\/([^/]+\/[^/]+)/i);
    if (m) return m[1];
    try { return new URL(s).hostname; } catch { return ''; }
  }

  async function fetchCs3LiveAvailable() {
    try {
      const r = await fetch(csHostUrl + '/providers', { signal: AbortSignal.timeout(5000) });
      if (!r.ok) return [];
      const arr = await r.json();
      if (!Array.isArray(arr)) return [];
      return arr
        .filter(p => p && p.name && Array.isArray(p.tvTypes) && p.tvTypes.some(t => /^live$/i.test(String(t || ''))))
        .map(p => ({
          name: String(p.name),
          plugin: String(p.plugin || p.name),
          lang: String(p.lang || ''),
          repoLabel: shortRepoLabel(p.repoUrl),
          status: Number(p.status ?? 1),
          tvTypes: p.tvTypes,
          ok: Number(p.ok || 0),
          fail: Number(p.fail || 0),
          health: healthState.cs3[String(p.name)] || null,
        }))
        .sort((a, b) => a.name.localeCompare(b.name, 'tr'));
    } catch {
      return [];
    }
  }

  function makeShortCs3Id(provName, rawUrl) {
    return 'live_cs3_' + crypto.createHash('sha1').update(String(provName || '') + '|' + String(rawUrl || '')).digest('hex').slice(0, 12);
  }

  function decodeLegacyCs3Id(rawId) {
    const id = String(rawId || '').trim().replace(/:\d+:\d+$/, '');
    if (id.startsWith('live_cs3_')) {
      const rest = id.slice('live_cs3_'.length);
      const sep = rest.indexOf('_');
      if (sep > 0) {
        try {
          return {
            prov: Buffer.from(rest.slice(0, sep), 'hex').toString('utf8'),
            url: Buffer.from(rest.slice(sep + 1), 'base64url').toString('utf8'),
          };
        } catch { return null; }
      }
    }
    if (id.startsWith('live:cs3:')) {
      const rest = id.slice('live:cs3:'.length);
      const col = rest.indexOf(':');
      if (col > 0) {
        try {
          return {
            prov: decodeURIComponent(rest.slice(0, col)),
            url: Buffer.from(rest.slice(col + 1), 'base64url').toString('utf8'),
          };
        } catch { return null; }
      }
    }
    return null;
  }

  async function fetchM3uList(url, sourceLabel, isCustom, tr, country) {
    const cacheKey = (isCustom ? 'C|' : 'F|') + (tr ? 'tr|' : 'en|') + country + '|' + url;
    const hit = m3uCache.get(cacheKey);
    if (hit && Date.now() - hit.at < 15 * 60 * 1000) return hit.items;
    return singleflight(inflight, 'm3u|' + cacheKey, async () => {
      const hit2 = m3uCache.get(cacheKey);
      if (hit2 && Date.now() - hit2.at < 15 * 60 * 1000) return hit2.items;
      try {
        if (!isAllowedProxyUrl(url)) return [];
        const r = await fetch(url, {
          signal: AbortSignal.timeout(12000),
          headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
        });
        if (!r.ok) return [];
        const text = await r.text();
        if (!text || text.length > 8 * 1024 * 1024) return [];
        const items = parseM3uText(text, sourceLabel, { isCustom, tr, country });
        for (const ch of items) channelById.set(ch.id, ch);
        capMap(channelById, 8000);
        m3uCache.set(cacheKey, { items, at: Date.now() });
        capMap(m3uCache, 60);
        return items;
      } catch {
        return [];
      }
    });
  }

  function registerCs3RawItems(rawList, provName, tr, fallbackGroup) {
    const items = [];
    const seenUrl = new Set();
    const VOD_GRP_RE = /(?:son\s*eklenen\s*filmler|yerli\s*film|yabanc[ıi]\s*film|pop[uü]ler\s*film|tavsiye\s*film|yabanc[ıi]\s*dizi|yerli\s*dizi|film\s*ar[sş]ivi|boxset)/i;
    for (const row of rawList) {
      const rawUrl = String(row?.url || '').trim();
      const rawName = String(row?.name || '').trim();
      const grpTitle = String(row?.group || fallbackGroup || provName).trim();
      if (!rawUrl || !rawName || seenUrl.has(rawUrl)) continue;
      if (VOD_GRP_RE.test(grpTitle)) continue;
      if (rawUrl.startsWith('{')) {
        try {
          const emb = JSON.parse(rawUrl);
          const et = String(emb?.type || '').trim().toLowerCase();
          if (et === 'movie' || et === 'serie' || et === 'series' || et === 'episode') continue;
          if (Array.isArray(emb?.sources) && emb.sources.length === 0 && !emb?.url) continue;
        } catch {}
      }
      seenUrl.add(rawUrl);

      const parsedMeta = cleanChannelMetaFromTitle(rawName);
      const id = makeShortCs3Id(provName, rawUrl);
      const cat = classifyChannel(grpTitle, parsedMeta.cleanName, tr, true);
      const poster = /^https?:\/\//i.test(String(row?.posterUrl || '')) ? String(row.posterUrl) : '';
      const ch = {
        id,
        cs3Provider: provName,
        cs3Url: rawUrl,
        name: parsedMeta.cleanName,
        quality: parsedMeta.quality,
        qualScore: parsedMeta.qualScore,
        partTime: parsedMeta.partTime,
        geoBlocked: parsedMeta.geoBlocked,
        logo: poster,
        group: grpTitle || provName,
        categoryKey: cat.key,
        genre: cat.label,
        country: tr ? 'TR' : '',
        source: 'CS3 · ' + provName,
        isCustom: true,
        normName: foldTr(parsedMeta.cleanName),
      };
      ch.priority = computePriority(ch);
      items.push(ch);
      channelById.set(id, ch);
      cs3RefById.set(id, { cs3Provider: provName, cs3Url: rawUrl, name: ch.name, logo: poster });
      indexDirty = true;
    }
    if (items.length) {
      capMap(channelById, 8000);
      capMap(cs3RefById, 4000);
      scheduleIndexFlush();
    }
    return items;
  }

  async function fetchCs3ProviderChannels(provName, tr) {
    const cacheKey = (tr ? 'tr|' : 'en|') + provName;
    const hit = cs3PageCache.get(cacheKey);
    const ttl = hit && hit.items.length ? 10 * 60 * 1000 : 2 * 60 * 1000;
    if (hit && Date.now() - hit.at < ttl) return hit.items;
    return singleflight(inflight, 'cs3mp|' + cacheKey, async () => {
      try {
        const collected = [];
        const r = await fetch(csHostUrl + '/mainpage?p=' + encodeURIComponent(provName) + '&page=1', {
          signal: AbortSignal.timeout(16000),
        });
        if (r.ok) {
          const j = await r.json();
          const groups = Array.isArray(j?.groups) ? j.groups : [];
          for (const grp of groups) {
            const grpTitle = String(grp?.name || grp?.tab || '').trim();
            const list = Array.isArray(grp?.list) ? grp.list : [];
            for (const it of list) collected.push({ ...it, group: grpTitle });
          }
        }
        let items = registerCs3RawItems(collected, provName, tr, provName);
        if (!items.length) {
          try {
            const sr = await fetch(csHostUrl + '/search?p=' + encodeURIComponent(provName) + '&q=', {
              signal: AbortSignal.timeout(10000),
            });
            if (sr.ok) {
              const sj = await sr.json();
              const slist = Array.isArray(sj) ? sj : (Array.isArray(sj?.results) ? sj.results : []);
              items = registerCs3RawItems(slist, provName, tr, provName);
            }
          } catch {}
        }
        cs3PageCache.set(cacheKey, { items, at: Date.now() });
        capMap(cs3PageCache, 60);
        return items;
      } catch {
        return [];
      }
    });
  }

  function isTurkishUi(cfg) {
    return String(cfg?.langs?.[0] || 'tr').toLowerCase() === 'tr';
  }
  function hasTurkishLang(cfg) {
    const list = Array.isArray(cfg?.langs) ? cfg.langs : ['tr', 'en'];
    return list.some(c => String(c || '').toLowerCase() === 'tr');
  }
  function hasWorldLangs(cfg) {
    const list = Array.isArray(cfg?.langs) ? cfg.langs : ['tr', 'en'];
    return list.some(c => String(c || '').toLowerCase() !== 'tr');
  }
  function hasLiveEnabled(cfg) {
    return cfg && cfg.live !== false;
  }

  function buildFtaUrls(cfg) {
    if (cfg && cfg.liveFta === false) return [];
    const langs = Array.isArray(cfg?.langs) && cfg.langs.length ? cfg.langs : ['tr', 'en'];
    const urls = [];
    const seen = new Set();
    const add = (url, label, country) => {
      if (!url || seen.has(url)) return;
      seen.add(url);
      urls.push({ url, label, country });
    };
    for (const raw of langs.slice(0, 6)) {
      const c = String(raw || '').toLowerCase();
      const ft = FREE_TV_LANG[c];
      const cc = (IPTV_ORG_LANG[c] || c).toUpperCase();
      if (ft) add(`https://raw.githubusercontent.com/Free-TV/IPTV/master/playlists/playlist_${ft}.m3u8`, 'Free-TV (' + cc + ')', cc);
      const io = IPTV_ORG_LANG[c];
      if (io) add(`https://iptv-org.github.io/iptv/countries/${io}.m3u`, 'iptv-org (' + io.toUpperCase() + ')', io.toUpperCase());
    }
    return urls;
  }

  function sourceHash(str) {
    return crypto.createHash('sha1').update(String(str || '')).digest('hex').slice(0, 10);
  }

  function makeSourceCatalogId(kind, key) {
    if (kind === 'fta') return 'lanettirr.live.src.fta.' + String(key || '').toLowerCase();
    return 'lanettirr.live.src.' + kind + '.' + sourceHash(key);
  }

  function shortM3uLabel(rawUrl, idx) {
    try {
      const u = new URL(rawUrl);
      const base = path.basename(u.pathname || '').replace(/\.(m3u8?|txt)$/i, '');
      const tag = (base && base.length > 2 && base.length <= 24) ? base : u.hostname;
      return tag || ('Özel M3U #' + (idx + 1));
    } catch {
      return 'Özel M3U #' + (idx + 1);
    }
  }

  function listCustomM3uUrls(cfg) {
    const custom = loadCustomSources();
    const list = [...custom.m3uUrls];
    if (cfg && cfg.m3uUrl && /^https?:\/\//i.test(cfg.m3uUrl) && !list.includes(cfg.m3uUrl)) {
      list.unshift(cfg.m3uUrl);
    }
    return list;
  }

  function resolveSourceCatalogTarget(catalogId, cfg) {
    const id = String(catalogId || '').trim();
    if (!id.startsWith('lanettirr.live.src.')) return null;
    if (id === 'lanettirr.live.src.fta.freetv') {
      return { kind: 'fta', ftaKey: 'freetv', label: 'Free-TV' };
    }
    if (id === 'lanettirr.live.src.fta.iptvorg') {
      return { kind: 'fta', ftaKey: 'iptvorg', label: 'iptv-org' };
    }
    const custom = loadCustomSources();
    for (const prov of custom.cs3LiveProviders) {
      if (makeSourceCatalogId('cs3', prov) === id) {
        return { kind: 'cs3', provName: prov, label: prov };
      }
    }
    const m3us = listCustomM3uUrls(cfg);
    for (let i = 0; i < m3us.length; i++) {
      if (makeSourceCatalogId('m3u', m3us[i]) === id) {
        return { kind: 'm3u', url: m3us[i], label: shortM3uLabel(m3us[i], i), idx: i };
      }
    }
    return null;
  }

  function buildCatalogsForConfig(cfg) {
    if (!hasLiveEnabled(cfg)) return [];
    const tr = isTurkishUi(cfg);
    const hasTr = hasTurkishLang(cfg);
    const hasWorld = hasWorldLangs(cfg);
    const custom = loadCustomSources();
    const m3us = listCustomM3uUrls(cfg);
    const hasCustom = m3us.length > 0 || custom.cs3LiveProviders.length > 0;
    const bySource = cfg?.liveBySource !== false;
    const hideDead = cfg?.liveHideDead !== false;

    const allGenres = tr
      ? ['Ulusal', 'Spor', 'Haber', 'Belgesel', 'Çocuk', 'Sinema', 'Müzik', 'Yerel & Diğer']
      : ['General', 'Sports', 'News', 'Documentary', 'Kids', 'Movies', 'Music', 'Regional & Other'];

    const catalogs = [
      {
        type: 'tv',
        id: 'lanettirr.live.tv',
        name: tr ? '📺 Canlı TV · Tümü' : '📺 Live TV · All',
        extra: [
          { name: 'search', isRequired: false },
          { name: 'genre', options: allGenres, isRequired: false },
          { name: 'skip', isRequired: false },
        ],
      },
      {
        type: 'tv',
        id: 'lanettirr.live.national',
        name: hasTr ? (tr ? '🇹🇷 Ulusal & Eğlence' : '🇹🇷 National TV') : (tr ? '📺 Ana Kanallar' : '📺 Main Channels'),
        extra: [
          { name: 'search', isRequired: false },
          { name: 'skip', isRequired: false },
        ],
      },
      {
        type: 'tv',
        id: 'lanettirr.live.sports',
        name: tr ? '⚽ Canlı Spor' : '⚽ Live Sports',
        extra: [
          { name: 'search', isRequired: false },
          { name: 'skip', isRequired: false },
        ],
      },
      {
        type: 'tv',
        id: 'lanettirr.live.news',
        name: tr ? '📰 Canlı Haber & Ekonomi' : '📰 News & Business',
        extra: [
          { name: 'search', isRequired: false },
          { name: 'skip', isRequired: false },
        ],
      },
      {
        type: 'tv',
        id: 'lanettirr.live.kids_doc',
        name: tr ? '🦁 Belgesel & Çocuk' : '🦁 Docs & Kids',
        extra: [
          { name: 'genre', options: tr ? ['Belgesel', 'Çocuk'] : ['Documentary', 'Kids'], isRequired: false },
          { name: 'search', isRequired: false },
          { name: 'skip', isRequired: false },
        ],
      },
      {
        type: 'tv',
        id: 'lanettirr.live.cinema_music',
        name: tr ? '🎬 Sinema & Müzik' : '🎬 Cinema & Music',
        extra: [
          { name: 'genre', options: tr ? ['Sinema', 'Müzik'] : ['Movies', 'Music'], isRequired: false },
          { name: 'search', isRequired: false },
          { name: 'skip', isRequired: false },
        ],
      },
    ];

    if (hasWorld) {
      const worldCountries = [...new Set(
        (cfg.langs || [])
          .filter(c => String(c).toLowerCase() !== 'tr')
          .map(c => (IPTV_ORG_LANG[String(c).toLowerCase()] || String(c)).toUpperCase())
      )];
      catalogs.push({
        type: 'tv',
        id: 'lanettirr.live.world',
        name: tr ? '🌍 Dünya Kanalları' : '🌍 World Channels',
        extra: [
          ...(worldCountries.length > 1 ? [{ name: 'genre', options: worldCountries, isRequired: false }] : []),
          { name: 'search', isRequired: false },
          { name: 'skip', isRequired: false },
        ],
      });
    }

    if (bySource) {
      for (const prov of custom.cs3LiveProviders) {
        const hs = healthState.cs3[prov]?.status;
        if (hideDead && (hs === 'dead' || hs === 'empty')) continue;
        catalogs.push({
          type: 'tv',
          id: makeSourceCatalogId('cs3', prov),
          name: '📡 ' + prov,
          extra: [
            { name: 'genre', options: allGenres, isRequired: false },
            { name: 'search', isRequired: false },
            { name: 'skip', isRequired: false },
          ],
        });
      }
      for (let i = 0; i < m3us.length; i++) {
        catalogs.push({
          type: 'tv',
          id: makeSourceCatalogId('m3u', m3us[i]),
          name: '📋 ' + shortM3uLabel(m3us[i], i),
          extra: [
            { name: 'genre', options: allGenres, isRequired: false },
            { name: 'search', isRequired: false },
            { name: 'skip', isRequired: false },
          ],
        });
      }
      if (!cfg || cfg.liveFta !== false) {
        const ftaList = buildFtaUrls(cfg);
        if (ftaList.some(f => f.label.startsWith('Free-TV'))) {
          catalogs.push({
            type: 'tv',
            id: 'lanettirr.live.src.fta.freetv',
            name: '🆓 Free-TV',
            extra: [
              { name: 'genre', options: allGenres, isRequired: false },
              { name: 'search', isRequired: false },
              { name: 'skip', isRequired: false },
            ],
          });
        }
        if (ftaList.some(f => f.label.startsWith('iptv-org'))) {
          catalogs.push({
            type: 'tv',
            id: 'lanettirr.live.src.fta.iptvorg',
            name: '🌐 iptv-org',
            extra: [
              { name: 'genre', options: allGenres, isRequired: false },
              { name: 'search', isRequired: false },
              { name: 'skip', isRequired: false },
            ],
          });
        }
      }
    } else if (hasCustom) {
      catalogs.push({
        type: 'tv',
        id: 'lanettirr.live.custom',
        name: tr ? '⭐ Canlı TV · Özel Kaynaklar' : '⭐ Live TV · Custom Sources',
        extra: [
          { name: 'search', isRequired: false },
          { name: 'skip', isRequired: false },
        ],
      });
    }
    return catalogs;
  }

  async function collectMergedChannels(cfg, opts = {}) {
    const tr = isTurkishUi(cfg);
    const custom = loadCustomSources();
    const tasks = [];

    const customM3us = [...custom.m3uUrls];
    if (cfg && cfg.m3uUrl && /^https?:\/\//i.test(cfg.m3uUrl) && !customM3us.includes(cfg.m3uUrl)) {
      customM3us.unshift(cfg.m3uUrl);
    }

    if (!opts.skipCustom) {
      for (const prov of custom.cs3LiveProviders) {
        tasks.push(fetchCs3ProviderChannels(prov, tr));
      }
      for (let i = 0; i < customM3us.length; i++) {
        tasks.push(fetchM3uList(customM3us[i], 'Özel M3U #' + (i + 1), true, tr, ''));
      }
    }
    if (!opts.onlyCustom) {
      for (const fta of buildFtaUrls(cfg)) {
        tasks.push(fetchM3uList(fta.url, fta.label, false, tr, fta.country));
      }
    }

    const groups = await Promise.all(tasks);
    const mergedMap = new Map();

    for (const list of groups) {
      for (const ch of list) {
        // Unified merge key: group channels cleanly by country + normalized name so duplicates merge into 1 rich card
        const mergeKey = (opts.onlyCustom ? 'custom|' : 'all|') + (ch.country || (tr ? 'TR' : 'X')) + '|' + (ch.normName || ch.id);
        let entry = mergedMap.get(mergeKey);
        if (!entry) {
          const cid = 'live_ch_' + crypto.createHash('sha1').update(mergeKey).digest('hex').slice(0, 12);
          entry = {
            id: cid,
            name: ch.name,
            normName: ch.normName,
            logo: ch.logo,
            categoryKey: ch.categoryKey,
            genre: ch.genre,
            country: ch.country,
            quality: ch.quality,
            qualScore: ch.qualScore,
            partTime: ch.partTime,
            geoBlocked: ch.geoBlocked,
            isCustom: ch.isCustom,
            priority: ch.priority,
            sources: [],
            variants: [],
          };
          mergedMap.set(mergeKey, entry);
        } else {
          if (!entry.logo && ch.logo) entry.logo = ch.logo;
          if (ch.isCustom) entry.isCustom = true;
          if (ch.qualScore > entry.qualScore) {
            entry.qualScore = ch.qualScore;
            entry.quality = ch.quality;
          }
          if (!ch.partTime) entry.partTime = false;
          if (!ch.geoBlocked) entry.geoBlocked = false;
          if (ch.priority > entry.priority) entry.priority = ch.priority;
        }
        if (!entry.sources.includes(ch.source)) entry.sources.push(ch.source);
        const dupVar = ch.cs3Url
          ? entry.variants.some(v => v.cs3Provider === ch.cs3Provider && v.cs3Url === ch.cs3Url)
          : entry.variants.some(v => v.url === ch.url);
        if (!dupVar) entry.variants.push(ch);
      }
    }

    const hideDead = !opts.includeDead && cfg?.liveHideDead !== false;
    const now = Date.now();
    let hiddenDead = 0;
    const list = [...mergedMap.values()].map(entry => {
      entry.variants.sort((a, b) =>
        (Number(isVariantDead(a, now)) - Number(isVariantDead(b, now))) ||
        (Number(!b.cs3Provider) - Number(!a.cs3Provider)) ||
        (Number(b.isCustom) - Number(a.isCustom)) ||
        (b.qualScore - a.qualScore)
      );
      if (hideDead && entry.variants.length && entry.variants.every(v => isVariantDead(v, now))) {
        hiddenDead++;
        return null;
      }
      entry.priority = computePriority({
        normName: entry.normName,
        isCustom: entry.isCustom,
        country: entry.country,
        categoryKey: entry.categoryKey,
        logo: entry.logo,
        qualScore: entry.qualScore,
        partTime: entry.partTime,
        geoBlocked: entry.geoBlocked,
      }) + (entry.variants.length > 1 ? 250 : 0);
      mergedChannelById.set(entry.id, entry);
      return entry;
    }).filter(Boolean);
    if (hideDead) scanStatus.hiddenChannels = hiddenDead;

    capMap(mergedChannelById, 8000);
    list.sort((a, b) => (b.priority - a.priority) || a.name.localeCompare(b.name, tr ? 'tr' : 'en'));
    return list;
  }

  function channelToPreview(ch, cfg, origin) {
    const tr = isTurkishUi(cfg);
    const fallbackLogo = origin ? (origin + '/cs3/icon.png') : '';
    const poster = ch.logo || fallbackLogo;
    const streamCount = Array.isArray(ch.variants) ? ch.variants.length : 1;
    const statusFlags = [];
    if (ch.quality && ch.quality !== 'LIVE') statusFlags.push(ch.quality);
    statusFlags.push('HLS');
    statusFlags.push(ch.partTime ? (tr ? 'Kısmi Yayın' : 'Part-time') : '7/24');
    if (ch.geoBlocked) statusFlags.push(tr ? 'Bölge Kısıtlı' : 'Geo-blocked');

    const genres = [...new Set([
      ch.genre,
      ch.country || '',
      ch.quality && ch.quality !== 'LIVE' ? ch.quality : '',
      streamCount > 1 ? (streamCount + (tr ? ' Kaynak' : ' Sources')) : '',
    ].filter(Boolean))];

    const lines = [
      `📺 ${ch.name}`,
      `📂 ${tr ? 'Kategori' : 'Category'}: ${ch.genre}${ch.country ? (' · 🌍 ' + ch.country) : ''}`,
      `📶 ${tr ? 'Kalite' : 'Quality'}: ${statusFlags.join(' · ')}`,
      `📡 ${tr ? 'Kaynaklar' : 'Sources'}: ${(ch.sources || [ch.source]).filter(Boolean).join(', ')} (${streamCount})`,
    ];

    const out = {
      id: ch.id,
      type: 'tv',
      name: ch.name,
      posterShape: 'square',
      releaseInfo: (tr ? 'CANLI' : 'LIVE') + (ch.quality && ch.quality !== 'LIVE' ? (' · ' + ch.quality) : ''),
      genres,
      description: lines.join('\n'),
      videos: [{ id: ch.id, title: ch.name }],
    };
    if (poster) {
      out.poster = poster;
      out.background = ch.logo || poster;
    }
    return out;
  }

  function filterByCatalogId(list, catalogId) {
    if (catalogId === 'lanettirr.live.national') {
      return list.filter(ch => ch.categoryKey === 'national' && (ch.country === 'TR' || !ch.country));
    }
    if (catalogId === 'lanettirr.live.sports') {
      return list.filter(ch => ch.categoryKey === 'sports');
    }
    if (catalogId === 'lanettirr.live.news') {
      return list.filter(ch => ch.categoryKey === 'news');
    }
    if (catalogId === 'lanettirr.live.kids_doc') {
      return list.filter(ch => ch.categoryKey === 'kids' || ch.categoryKey === 'doc');
    }
    if (catalogId === 'lanettirr.live.cinema_music') {
      return list.filter(ch => ch.categoryKey === 'cinema' || ch.categoryKey === 'music');
    }
    if (catalogId === 'lanettirr.live.world') {
      return list.filter(ch => ch.country && ch.country !== 'TR' && !ch.isCustom);
    }
    if (catalogId === 'lanettirr.live.custom') {
      return list.filter(ch => Boolean(ch.isCustom));
    }
    return list;
  }

  async function getCatalogMetas(type, catalogId, extra, cfg, origin) {
    if (type !== 'tv' && type !== 'channel') return [];
    if (!hasLiveEnabled(cfg)) return [];
    const tr = isTurkishUi(cfg);
    const srcTarget = resolveSourceCatalogTarget(catalogId, cfg);
    let list = [];
    if (srcTarget) {
      let rawList = [];
      if (srcTarget.kind === 'cs3') {
        rawList = await fetchCs3ProviderChannels(srcTarget.provName, tr);
      } else if (srcTarget.kind === 'm3u') {
        rawList = await fetchM3uList(srcTarget.url, srcTarget.label, true, tr, '');
      } else if (srcTarget.kind === 'fta') {
        const ftas = buildFtaUrls(cfg).filter(f =>
          srcTarget.ftaKey === 'freetv' ? f.label.startsWith('Free-TV') : f.label.startsWith('iptv-org')
        );
        const groups = await Promise.all(ftas.map(f => fetchM3uList(f.url, f.label, false, tr, f.country)));
        for (const g of groups) rawList.push(...g);
      }
      const hideDead = cfg?.liveHideDead !== false;
      const now = Date.now();
      list = hideDead ? rawList.filter(ch => !isVariantDead(ch, now)) : rawList.slice();
      list.sort((a, b) => (b.priority - a.priority) || a.name.localeCompare(b.name, tr ? 'tr' : 'en'));
    } else {
      const onlyCustom = catalogId === 'lanettirr.live.custom';
      const all = await collectMergedChannels(cfg, { onlyCustom });
      list = filterByCatalogId(all, catalogId);
      if (catalogId === 'lanettirr.live.national' && !list.length) {
        list = all.filter(ch => ch.categoryKey === 'national');
      }
    }

    const genre = String(extra?.genre || '').trim();
    if (genre) {
      const gf = foldTr(genre);
      list = list.filter(ch =>
        foldTr(ch.genre) === gf ||
        foldTr(ch.country) === gf ||
        (ch.sources || []).some(s => foldTr(s).includes(gf))
      );
    }

    const search = String(extra?.search || '').trim();
    if (search) {
      const tokens = foldTr(search).split(' ').filter(Boolean);
      list = list.filter(ch => {
        const hay = foldTr(ch.name + ' ' + ch.genre + ' ' + (ch.country || '') + ' ' + (ch.sources || []).join(' '));
        return tokens.every(tk => hay.includes(tk));
      });
    }

    const skip = Math.max(0, Number.parseInt(String(extra?.skip || '0'), 10) || 0);
    const pageSize = 60;
    return list.slice(skip, skip + pageSize).map(ch => channelToPreview(ch, cfg, origin));
  }

  async function probeLiveUrl(rawUrl, hdrs, immediateDead = false) {
    const key = rawUrl;
    const hit = !immediateDead ? probeCache.get(key) : null;
    if (hit && Date.now() - hit.at < 3 * 60 * 1000) return hit.ok;
    let ok = false;
    const t0 = Date.now();
    try {
      const reqHdrs = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36', ...(hdrs || {}) };
      const r = await fetch(rawUrl, { method: 'GET', headers: reqHdrs, signal: AbortSignal.timeout(3000) });
      if (r.ok) {
        if (/\.m3u8/i.test(rawUrl) || /mpegurl/i.test(r.headers.get('content-type') || '')) {
          const txt = await r.text();
          ok = txt.trimStart().startsWith('#EXTM3U');
        } else {
          ok = true;
          try { if (r.body && r.body.cancel) await r.body.cancel(); } catch {}
        }
      }
    } catch { ok = false; }
    const ms = Date.now() - t0;
    probeCache.set(key, { ok, at: Date.now() });
    capMap(probeCache, 600);
    recordUrlHealth(rawUrl, ok, ms, immediateDead);
    return ok;
  }

  async function getMetaItem(type, rawId, cfg, origin) {
    const id = String(rawId || '').trim().replace(/:\d+:\d+$/, '');
    if (!/^live(?:_|:)/i.test(id)) return null;
    if (type !== 'tv' && type !== 'channel' && type !== 'movie' && type !== 'series') return null;

    let ch = mergedChannelById.get(id) || channelById.get(id);
    if (!ch && cs3RefById.has(id)) {
      const ref = cs3RefById.get(id);
      ch = {
        id, cs3Provider: ref.cs3Provider, cs3Url: ref.cs3Url, name: ref.name || (ref.cs3Provider + ' Live'),
        genre: 'Özel Kaynaklar', country: '', quality: 'LIVE', sources: ['CS3 · ' + ref.cs3Provider],
        variants: [{ id, cs3Provider: ref.cs3Provider, cs3Url: ref.cs3Url, source: 'CS3 · ' + ref.cs3Provider }],
        logo: ref.logo || '',
      };
    }
    const legacyCs3 = !ch ? decodeLegacyCs3Id(id) : null;
    if (!ch && legacyCs3) {
      ch = {
        id, cs3Provider: legacyCs3.prov, cs3Url: legacyCs3.url, name: legacyCs3.prov + ' Live',
        genre: 'Özel Kaynaklar', country: '', quality: 'LIVE', sources: ['CS3 · ' + legacyCs3.prov],
        variants: [{ id, cs3Provider: legacyCs3.prov, cs3Url: legacyCs3.url, source: 'CS3 · ' + legacyCs3.prov }],
        logo: '',
      };
    }
    if (!ch && /^live(?:_|:)(?:ch|m3u|cs3)(?:_|:)/i.test(id)) {
      await collectMergedChannels(cfg, {});
      ch = mergedChannelById.get(id) || channelById.get(id);
    }
    if (!ch) return null;
    return channelToPreview(ch, cfg, origin);
  }

  function extractEmbeddedJsonSources(rawStr, provName) {
    const s = String(rawStr || '').trim();
    if (!s.startsWith('{')) return [];
    try {
      const j = JSON.parse(s);
      if (!j || typeof j !== 'object') return [];
      const isRecTv = /rectv|prectv/i.test(String(provName || '') + ' ' + String(j.image || ''));
      const baseHdrs = isRecTv ? { 'User-Agent': 'okhttp/4.12.0' } : {};
      const out = [];
      if (Array.isArray(j.sources)) {
        for (const src of j.sources) {
          const u = String(src?.url || '').trim();
          if (!/^https?:\/\//i.test(u) || !isAllowedProxyUrl(u)) continue;
          const hdrs = { ...baseHdrs, ...(src?.headers && typeof src.headers === 'object' ? src.headers : {}) };
          out.push({
            url: u,
            name: String(src?.title || j?.title || provName || 'Live').trim(),
            quality: src?.quality || j?.sublabel || '',
            headers: hdrs,
          });
        }
      }
      if (!out.length && typeof j.url === 'string' && /^https?:\/\//i.test(j.url) && isAllowedProxyUrl(j.url)) {
        const isVav = /vavoo/i.test(String(provName || '') + ' ' + j.url);
        const hdrs = isVav ? { 'User-Agent': 'VAVOO/1.0', Referer: 'https://vavoo.to/' } : { ...baseHdrs };
        out.push({
          url: j.url.trim(),
          name: String(j.title || j.name || provName || 'Live').trim(),
          quality: j.sublabel || 'LIVE',
          headers: hdrs,
        });
      }
      return out;
    } catch { return []; }
  }

  async function getCs3LiveLinks(provName, rawUrl, origin, langCode) {
    const out = [];
    const seenUrl = new Set();

    const addCandidate = (streamUrl, hdrsObj, labelText, qualText) => {
      if (!/^https?:\/\//i.test(streamUrl) || !isAllowedProxyUrl(streamUrl) || seenUrl.has(streamUrl)) return;
      seenUrl.add(streamUrl);
      const needsPx = Object.keys(hdrsObj).length > 0;
      const finalUrl = needsPx ? proxyUrl(origin, streamUrl, hdrsObj, 's.m3u8', langCode || 'tr') : streamUrl;
      out.push({
        rawUrl: streamUrl,
        hdrs: hdrsObj,
        stream: {
          name: 'Lanettirr · ' + qualText,
          title: `📺 ${labelText}\n📡 Kaynak: CS3 · ${provName}`,
          url: finalUrl,
          behaviorHints: { isLive: true },
        },
      });
    };

    // Fast path: RecTV BC and similar plugins embed direct sources[] JSON right inside rawUrl
    for (const emb of extractEmbeddedJsonSources(rawUrl, provName)) {
      addCandidate(emb.url, emb.headers, [emb.name, emb.quality].filter(Boolean).join(' · '), emb.quality || 'LIVE');
    }
    if (out.length) return out;

    const lr = await fetch(csHostUrl + '/load?p=' + encodeURIComponent(provName) + '&url=' + encodeURIComponent(rawUrl), {
      signal: AbortSignal.timeout(12000),
    });
    if (!lr.ok) return out;
    const lj = await lr.json();

    const dataTargets = [];
    const primaryData = String(lj?.dataUrl || lj?.url || '').trim();
    if (primaryData) {
      for (const emb of extractEmbeddedJsonSources(primaryData, provName)) {
        addCandidate(emb.url, emb.headers, [emb.name, emb.quality].filter(Boolean).join(' · '), emb.quality || 'LIVE');
      }
      dataTargets.push({ data: primaryData, label: '' });
    }
    if (Array.isArray(lj?.episodes) && lj.episodes.length) {
      for (const ep of lj.episodes.slice(0, 6)) {
        const d = String(ep?.data || '').trim();
        if (d && !dataTargets.some(x => x.data === d)) {
          dataTargets.push({ data: d, label: String(ep?.name || '').trim() });
        }
      }
    }
    if (!dataTargets.length && rawUrl) dataTargets.push({ data: String(rawUrl).trim(), label: '' });
    if (out.length) return out;

    for (const tgt of dataTargets) {
      try {
        const kr = await fetch(csHostUrl + '/links?p=' + encodeURIComponent(provName) + '&data=' + encodeURIComponent(tgt.data), {
          signal: AbortSignal.timeout(14000),
        });
        if (!kr.ok) continue;
        const kj = await kr.json();
        const links = Array.isArray(kj?.links) ? kj.links : [];
        for (const l of links) {
          const streamUrl = String(l?.url || '').trim();
          const hdrs = {
            ...(l?.allHeaders && typeof l.allHeaders === 'object' ? l.allHeaders : {}),
            ...(l?.headers && typeof l.headers === 'object' ? l.headers : {}),
          };
          if (l?.referer && !hdrs.Referer && !hdrs.referer) hdrs.Referer = String(l.referer);
          const qual = Number(l?.quality) > 0 ? (l.quality + 'p') : 'LIVE';
          const label = [tgt.label || l?.name || provName, qual].filter(Boolean).join(' · ');
          addCandidate(streamUrl, hdrs, label, qual);
        }
      } catch {}
    }
    return out;
  }

  function buildLiveManifestForConfig(cfg, version, origin) {
    const tr = isTurkishUi(cfg);
    const ls = (cfg?.langs || ['tr', 'en']).map(s => String(s).toUpperCase());
    const slug = (cfg?.langs || ['tr', 'en']).slice().sort().join('_');
    const effCfg = { ...(cfg || {}), live: true };
    return {
      id: 'community.lanettirr.live.' + slug,
      version: version || '1.0.0',
      name: tr ? 'Lanettirr · Canlı TV' : 'Lanettirr · Live TV',
      description: tr
        ? `Canlı TV (${ls.join(', ')}) · FTA + Özel M3U + CS3 Live (Nuvio Addons & Stremio)`
        : `Live TV (${ls.join(', ')}) · FTA + Custom M3U + CS3 Live (Nuvio Addons & Stremio)`,
      ...(origin ? { logo: origin + '/cs3/icon.png' } : {}),
      resources: [
        'catalog',
        { name: 'meta', types: ['tv'], idPrefixes: ['live_', 'live:'] },
        'stream',
      ],
      types: ['tv'],
      idPrefixes: ['live_', 'live:'],
      catalogs: buildCatalogsForConfig(effCfg),
      behaviorHints: { configurable: true, configurationRequired: false },
    };
  }

  async function probeAndFilterCs3Items(rawItems, provName, cs3Url, immediateDead = false) {
    if (!Array.isArray(rawItems) || !rawItems.length) {
      if (provName && cs3Url) recordUrlHealth(cs3ChannelHealthKey(provName, cs3Url), false, 0, immediateDead);
      return [];
    }
    const checkSet = rawItems.slice(0, 6);
    const checks = await Promise.all(checkSet.map(async (item) => {
      const t0 = Date.now();
      const ok = await probeLiveUrl(item.rawUrl, item.hdrs, immediateDead);
      const ms = healthState.urls[item.rawUrl]?.ms || (Date.now() - t0);
      return { item, ok, ms };
    }));
    checks.sort((a, b) => (Number(b.ok) - Number(a.ok)) || (a.ms - b.ms));
    const working = checks.filter(x => x.ok);
    const hasWorking = working.length > 0;
    if (provName && cs3Url) {
      recordUrlHealth(cs3ChannelHealthKey(provName, cs3Url), hasWorking, working[0]?.ms || 0, immediateDead);
    }
    const picked = hasWorking ? working : checks;
    return picked.map(({ item, ok, ms }) => ({
      ...item,
      ok,
      ms,
      stream: {
        ...item.stream,
        title: `${item.stream.title}\n📶 ${ok ? ('✓ Aktif' + (ms ? (' · ' + ms + 'ms') : '')) : 'Yedek'}`,
      },
    }));
  }

  async function getStreams(type, rawId, cfg, origin) {
    if (!hasLiveEnabled(cfg)) return [];
    const id = String(rawId || '').trim().replace(/:\d+:\d+$/, '');
    if (!/^live(?:_|:)/i.test(id)) return [];
    if (type !== 'tv' && type !== 'channel' && type !== 'movie' && type !== 'series') return [];

    if (cs3RefById.has(id)) {
      const ref = cs3RefById.get(id);
      try {
        const res = await getCs3LiveLinks(ref.cs3Provider, ref.cs3Url, origin, cfg?.langs?.[0] || 'tr');
        const checked = await probeAndFilterCs3Items(res, ref.cs3Provider, ref.cs3Url);
        return checked.map(x => x.stream);
      } catch { return []; }
    }
    const legacyCs3 = decodeLegacyCs3Id(id);
    if (legacyCs3) {
      try {
        const res = await getCs3LiveLinks(legacyCs3.prov, legacyCs3.url, origin, cfg?.langs?.[0] || 'tr');
        const checked = await probeAndFilterCs3Items(res, legacyCs3.prov, legacyCs3.url);
        return checked.map(x => x.stream);
      } catch { return []; }
    }

    let entry = mergedChannelById.get(id) || channelById.get(id);
    if (!entry) {
      await collectMergedChannels(cfg, {});
      entry = mergedChannelById.get(id) || channelById.get(id);
    }
    if (!entry) return [];

    const rawVariants = Array.isArray(entry.variants) && entry.variants.length
      ? entry.variants
      : (entry.url ? [entry] : []);

    const m3uCandidates = [];
    const cs3Candidates = [];
    const seenM3u = new Set();
    const seenCs3 = new Set();

    for (const v of rawVariants) {
      if (!v) continue;
      if (v.cs3Provider && v.cs3Url) {
        const k = v.cs3Provider + '|' + v.cs3Url;
        if (!seenCs3.has(k) && cs3Candidates.length < 6) {
          seenCs3.add(k);
          cs3Candidates.push(v);
        }
      } else if (v.url && isAllowedProxyUrl(v.url) && !seenM3u.has(v.url) && m3uCandidates.length < 8) {
        seenM3u.add(v.url);
        m3uCandidates.push(v);
      }
    }

    const langCode = cfg?.langs?.[0] || 'tr';
    const now = Date.now();
    const aliveM3u = m3uCandidates.filter(v => !isUrlDead(v.url, now));
    const m3uToProbe = aliveM3u.length ? aliveM3u : m3uCandidates;

    const [m3uChecks, cs3CheckedLists] = await Promise.all([
      Promise.all(m3uToProbe.map(v => probeLiveUrl(v.url, v.headers))),
      Promise.all(cs3Candidates.map(async (v) => {
        const res = await getCs3LiveLinks(v.cs3Provider, v.cs3Url, origin, langCode).catch(() => []);
        return await probeAndFilterCs3Items(res, v.cs3Provider, v.cs3Url);
      })),
    ]);

    const finalStreams = [];
    const seenPlayUrl = new Set();

    const m3uPaired = m3uToProbe.map((v, idx) => ({
      v,
      ok: m3uChecks[idx],
      ms: healthState.urls[v.url]?.ms || 9999,
      idx,
    }));
    m3uPaired.sort((a, b) => (Number(b.ok) - Number(a.ok)) || (a.ms - b.ms) || (a.idx - b.idx));
    const hasOkM3u = m3uPaired.some(x => x.ok);

    const flatCs3 = [];
    for (const cs3List of cs3CheckedLists) {
      for (const item of cs3List) {
        if (item && item.rawUrl) flatCs3.push(item);
      }
    }
    flatCs3.sort((a, b) => (Number(b.ok) - Number(a.ok)) || ((a.ms || 9999) - (b.ms || 9999)));
    const hasOkCs3 = flatCs3.some(x => x.ok);

    const m3uPick = hasOkM3u
      ? m3uPaired.filter(x => x.ok)
      : (hasOkCs3 ? [] : (flatCs3.length ? [] : m3uPaired));

    for (const { v, ok, ms } of m3uPick) {
      if (seenPlayUrl.has(v.url)) continue;
      seenPlayUrl.add(v.url);
      const hdrs = v.headers || {};
      const needsPx = Object.keys(hdrs).length > 0;
      const playUrl = needsPx ? proxyUrl(origin, v.url, hdrs, 's.m3u8', langCode) : v.url;
      const qBadge = v.quality && v.quality !== 'LIVE' ? v.quality : 'HLS';
      const statusTxt = [ok ? ('✓ Aktif' + (ms < 9999 ? (' · ' + ms + 'ms') : '')) : 'Yedek', qBadge, v.partTime ? 'Kısmi' : '7/24'].filter(Boolean).join(' · ');
      finalStreams.push({
        name: `Lanettirr · ${qBadge}`,
        title: `📺 ${v.name} (Yayın #${finalStreams.length + 1})\n📶 ${statusTxt}\n📡 Kaynak: ${v.source}`,
        url: playUrl,
        behaviorHints: { isLive: true },
      });
    }

    const cs3Pick = hasOkCs3 ? flatCs3.filter(x => x.ok) : (hasOkM3u ? [] : flatCs3);
    for (const item of cs3Pick) {
      if (seenPlayUrl.has(item.rawUrl)) continue;
      seenPlayUrl.add(item.rawUrl);
      finalStreams.push(item.stream);
      if (finalStreams.length >= 14) break;
    }

    return finalStreams;
  }

  function getHealthSummary() {
    const now = Date.now();
    const urlEntries = Object.entries(healthState.urls).filter(([k]) => !k.startsWith('cs3ch|'));
    const okUrls = urlEntries.filter(([, x]) => x && x.ok).length;
    const deadUrls = urlEntries.filter(([, x]) => x && !x.ok && x.deadUntil > now).length;
    const cs3Vals = Object.values(healthState.cs3);
    const cs3Ok = cs3Vals.filter(x => x && x.status === 'ok').length;
    const cs3Dead = cs3Vals.filter(x => x && (x.status === 'dead' || x.status === 'empty')).length;
    const sources = Object.entries(healthState.cs3)
      .map(([name, info]) => ({
        name,
        status: info?.status || 'idle',
        items: Number(info?.items || 0),
        testedItems: Number(info?.testedItems || 0),
        okItems: Number(info?.okItems ?? info?.workingLinks ?? 0),
        deadItems: Number(info?.deadItems || 0),
      }))
      .sort((a, b) => a.name.localeCompare(b.name, 'tr'));
    return {
      scan: { ...scanStatus },
      stats: {
        totalUrls: urlEntries.length,
        okUrls,
        deadUrls,
        hiddenChannels: Number(scanStatus.hiddenChannels) || 0,
        cs3Ok,
        cs3Dead,
      },
      sources,
      cs3: healthState.cs3,
    };
  }

  async function fetchCs3ProviderNames() {
    try {
      const r = await fetch(csHostUrl + '/providers', { signal: AbortSignal.timeout(5000) });
      if (!r.ok) return null;
      const arr = await r.json();
      if (!Array.isArray(arr)) return null;
      return new Set(arr.filter(p => p && p.name).map(p => String(p.name)));
    } catch { return null; }
  }

  async function testSingleCs3Provider(provName, tr, loadedNamesSet) {
    for (const k of [...cs3PageCache.keys()]) {
      if (k.endsWith('|' + provName)) cs3PageCache.delete(k);
    }
    if (!loadedNamesSet || loadedNamesSet.size === 0 || !loadedNamesSet.has(provName)) {
      const prev = healthState.cs3[provName];
      healthState.cs3[provName] = prev && prev.status === 'ok'
        ? prev
        : { status: 'unloaded', items: 0, testedItems: 0, okItems: 0, deadItems: 0, workingLinks: 0, checkedAt: Date.now() };
      return false;
    }
    const items = await fetchCs3ProviderChannels(provName, tr);
    if (!items.length) {
      healthState.cs3[provName] = { status: 'empty', items: 0, testedItems: 0, okItems: 0, deadItems: 0, workingLinks: 0, checkedAt: Date.now() };
      healthDirty = true;
      return false;
    }

    const unique = [];
    const seenS = new Set();
    for (const it of items) {
      if (it.cs3Url && !seenS.has(it.cs3Url)) {
        seenS.add(it.cs3Url);
        unique.push(it);
      }
    }

    // Check up to 45 items (100% of typical live providers) or evenly sample up to 30 for large ones
    const maxSample = unique.length <= 45 ? unique.length : 30;
    const sampleList = [];
    if (unique.length <= maxSample) {
      sampleList.push(...unique);
    } else {
      const step = unique.length / maxSample;
      for (let i = 0; i < maxSample; i++) {
        sampleList.push(unique[Math.floor(i * step)]);
      }
    }

    let okItems = 0;
    let deadItems = 0;
    let cursor = 0;
    const poolSize = Math.min(6, Math.max(1, sampleList.length));
    await Promise.all(Array.from({ length: poolSize }, async () => {
      while (cursor < sampleList.length) {
        const s = sampleList[cursor++];
        let itemOk = false;
        try {
          const emb = extractEmbeddedJsonSources(s.cs3Url, provName);
          const candidates = emb.length
            ? emb.slice(0, 3).map(e => ({ rawUrl: e.url, hdrs: e.headers }))
            : (await getCs3LiveLinks(provName, s.cs3Url, '', tr ? 'tr' : 'en')).slice(0, 3);
          for (const c of candidates) {
            if (!c || !c.rawUrl) continue;
            if (await probeLiveUrl(c.rawUrl, c.hdrs, true)) {
              itemOk = true;
              break;
            }
          }
        } catch {}
        recordUrlHealth(cs3ChannelHealthKey(provName, s.cs3Url), itemOk, 0, true);
        if (itemOk) okItems++;
        else deadItems++;
      }
    }));

    healthState.cs3[provName] = {
      status: okItems > 0 ? 'ok' : 'dead',
      items: items.length,
      testedItems: sampleList.length,
      okItems,
      deadItems,
      workingLinks: okItems,
      checkedAt: Date.now(),
    };
    healthDirty = true;
    return okItems > 0;
  }

  async function runHealthScan(cfg, opts = {}) {
    const tr = isTurkishUi(cfg);
    const custom = loadCustomSources();
    const maxUrls = Math.max(40, Math.min(1500, Number(opts.limit) || 900));
    try {
      // Clear cached pages so newly cleaned filters (VOD removal etc.) take effect cleanly
      m3uCache.clear();
      cs3PageCache.clear();
      const allChannels = await collectMergedChannels(cfg, { includeDead: true, skipCustom: Boolean(opts.customOnly) });
      const urlTargets = [];
      const seenUrl = new Set();
      // Prioritize custom playlists & Turkish / primary channels before global overflow
      const sortedForScan = [...allChannels].sort((a, b) =>
        (Number(Boolean(b.isCustom)) - Number(Boolean(a.isCustom))) ||
        (Number(b.country === 'TR') - Number(a.country === 'TR')) ||
        (b.priority - a.priority)
      );
      for (const ch of sortedForScan) {
        for (const v of (ch.variants || [])) {
          if (v.url && isAllowedProxyUrl(v.url) && !seenUrl.has(v.url)) {
            seenUrl.add(v.url);
            urlTargets.push({ url: v.url, headers: v.headers });
          } else if (v.cs3Provider && v.cs3Url) {
            for (const e of extractEmbeddedJsonSources(v.cs3Url, v.cs3Provider)) {
              if (e.url && isAllowedProxyUrl(e.url) && !seenUrl.has(e.url)) {
                seenUrl.add(e.url);
                urlTargets.push({ url: e.url, headers: e.headers });
              }
            }
          }
          if (urlTargets.length >= maxUrls) break;
        }
        if (urlTargets.length >= maxUrls) break;
      }

      const cs3List = Array.isArray(custom.cs3LiveProviders) ? custom.cs3LiveProviders.slice() : [];
      let loadedNamesSet = null;
      if (cs3List.length > 0) {
        loadedNamesSet = await fetchCs3ProviderNames();
        if (!loadedNamesSet || loadedNamesSet.size === 0) {
          fetch(csHostUrl + '/sync', { signal: AbortSignal.timeout(4000) }).catch(() => {});
          for (let w = 0; w < 20; w++) {
            await new Promise(r => setTimeout(r, 1000));
            loadedNamesSet = await fetchCs3ProviderNames();
            if (loadedNamesSet && loadedNamesSet.size > 0) break;
          }
        }
        // Re-collect CS3 items now that cs-host providers are loaded so embedded URLs are included in urlTargets
        if (loadedNamesSet && loadedNamesSet.size > 0 && !urlTargets.some(u => /prectv|st23/i.test(u.url))) {
          for (const provName of cs3List) {
            if (!loadedNamesSet.has(provName)) continue;
            const pItems = await fetchCs3ProviderChannels(provName, tr);
            for (const ch of pItems) {
              for (const e of extractEmbeddedJsonSources(ch.cs3Url, provName)) {
                if (e.url && isAllowedProxyUrl(e.url) && !seenUrl.has(e.url)) {
                  seenUrl.add(e.url);
                  urlTargets.push({ url: e.url, headers: e.headers });
                }
              }
            }
          }
        }
      }
      scanStatus.phase = 'testing';
      scanStatus.done = 0;
      scanStatus.total = urlTargets.length + cs3List.length;
      scanStatus.okUrls = 0;
      scanStatus.deadUrls = 0;
      scanStatus.okCs3 = 0;
      scanStatus.deadCs3 = 0;

      // 1. Test selected CS3 Live providers (per-channel testing)
      for (const provName of cs3List) {
        const ok = await testSingleCs3Provider(provName, tr, loadedNamesSet).catch(() => false);
        const st = healthState.cs3[provName]?.status;
        if (ok) scanStatus.okCs3++;
        else if (st === 'dead' || st === 'empty') scanStatus.deadCs3++;
        scanStatus.done++;
      }

      // 2. Concurrent probe of M3U & embedded Live URLs
      const concurrency = 24;
      let cursor = 0;
      const workers = Array.from({ length: Math.min(concurrency, Math.max(1, urlTargets.length)) }, async () => {
        while (cursor < urlTargets.length) {
          const item = urlTargets[cursor++];
          const ok = await probeLiveUrl(item.url, item.headers, true).catch(() => false);
          if (ok) scanStatus.okUrls++;
          else scanStatus.deadUrls++;
          scanStatus.done++;
        }
      });
      await Promise.all(workers);

      healthDirty = false;
      try {
        const entries = Object.entries(healthState.urls);
        if (entries.length > 4000) {
          entries.sort((a, b) => (b[1]?.checkedAt || 0) - (a[1]?.checkedAt || 0));
          healthState.urls = Object.fromEntries(entries.slice(0, 4000));
        }
        writeJsonAtomic(LIVE_HEALTH_PATH, JSON.stringify(healthState));
      } catch {}
      await collectMergedChannels(cfg, {}).catch(() => []);
    } finally {
      scanStatus.running = false;
      scanStatus.phase = 'done';
      scanStatus.finishedAt = Date.now();
    }
  }

  function startHealthScan(cfg, opts = {}) {
    if (scanStatus.running) {
      return { started: false, ...getHealthSummary() };
    }
    scanStatus.running = true;
    scanStatus.phase = 'collect';
    scanStatus.done = 0;
    scanStatus.total = 0;
    scanStatus.okUrls = 0;
    scanStatus.deadUrls = 0;
    scanStatus.okCs3 = 0;
    scanStatus.deadCs3 = 0;
    scanStatus.startedAt = Date.now();
    scanStatus.finishedAt = 0;
    runHealthScan(cfg || { langs: ['tr', 'en'], live: true, liveFta: true }, opts).catch(() => {
      scanStatus.running = false;
      scanStatus.phase = 'error';
      scanStatus.finishedAt = Date.now();
    });
    return { started: true, ...getHealthSummary() };
  }

  async function pruneDeadSources() {
    const custom = loadCustomSources();
    const now = Date.now();
    const removedCs3 = [];
    const keptCs3 = [];
    for (const p of custom.cs3LiveProviders) {
      const rec = healthState.cs3[p];
      if (rec && (rec.status === 'dead' || rec.status === 'empty')) {
        removedCs3.push(p);
      } else {
        keptCs3.push(p);
      }
    }
    const removedM3u = [];
    const keptM3u = [];
    for (let i = 0; i < custom.m3uUrls.length; i++) {
      const u = custom.m3uUrls[i];
      const list = await fetchM3uList(u, 'Özel M3U #' + (i + 1), true, true, '');
      const testedAny = list.some(c => Boolean(healthState.urls[c.url]));
      const allDead = list.length === 0 || (testedAny && list.every(c => isUrlDead(c.url, now)));
      if (allDead) removedM3u.push(u);
      else keptM3u.push(u);
    }
    if (removedCs3.length || removedM3u.length) {
      await saveCustomSources({
        cs3LiveProviders: keptCs3,
        m3uUrls: keptM3u,
      });
    }
    return {
      removedCs3,
      removedM3u,
      keptCs3,
      keptM3u,
      hiddenChannels: Number(scanStatus.hiddenChannels) || 0,
      ...getHealthSummary(),
    };
  }

  function clearHealth() {
    healthState.urls = {};
    healthState.cs3 = {};
    probeCache.clear();
    healthDirty = false;
    scanStatus.hiddenChannels = 0;
    scanStatus.done = 0;
    scanStatus.total = 0;
    scanStatus.okUrls = 0;
    scanStatus.deadUrls = 0;
    scanStatus.okCs3 = 0;
    scanStatus.deadCs3 = 0;
    if (!scanStatus.running) scanStatus.phase = 'idle';
    try { writeJsonAtomic(LIVE_HEALTH_PATH, JSON.stringify(healthState)); } catch {}
    return getHealthSummary();
  }

  return {
    loadCustomSources,
    saveCustomSources,
    readCs3ReposText,
    writeCs3ReposText,
    fetchCs3LiveAvailable,
    buildCatalogsForConfig,
    buildLiveManifestForConfig,
    getCatalogMetas,
    getMetaItem,
    getStreams,
    getHealthSummary,
    startHealthScan,
    pruneDeadSources,
    clearHealth,
    clearCaches: () => {
      m3uCache.clear();
      cs3PageCache.clear();
    },
  };
}

module.exports = { createLiveModule, parseM3uText };
