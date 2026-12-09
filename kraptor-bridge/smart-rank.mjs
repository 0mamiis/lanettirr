// Turns raw provider results into a short, readable and ranked source list.
// Ranking: Turkish audio first, then usable quality, then measured response speed.
const QUALITY_TIERS = [
  [2160, '4K'],
  [1440, '2K'],
  [1080, '1080p'],
  [720, '720p'],
  [480, '480p'],
  [360, '360p'],
];
const probeCache = new Map();
const PROBE_TTL = 10 * 60 * 1000;
const PROBE_LIMIT = 14;
const PER_PROVIDER_LIMIT = 3;

const norm = (value) => String(value || '')
  .toLocaleLowerCase('tr')
  .replace(/ı/g, 'i');

export function qualityFrom(stream) {
  const isStr = typeof stream === 'string';
  const source = isStr
    ? stream
    : `${stream?.quality || ''} ${stream?._res || ''} ${stream?.name || ''} ${stream?.title || ''}`;
  const explicit = isStr ? 0 : (Number(stream?._res) || 0);
  if (explicit) return qualityLabel(explicit);
  for (const [height, label] of QUALITY_TIERS) {
    if (new RegExp(`\\b${height}p?\\b`, 'i').test(source)) return label;
  }
  if (/\b4k\b/i.test(source)) return '4K';
  if (/\b2k\b/i.test(source)) return '2K';
  if (/\bfhd\b/i.test(source)) return '1080p';
  if (/\bhd\b/i.test(source)) return '720p';
  return '';
}

function qualityLabel(height) {
  for (const [tier, label] of QUALITY_TIERS) if (height >= tier) return label;
  return height ? `${height}p` : '';
}

export function qualityScore(label) {
  return { '1080p': 200, '720p': 190, '2K': 165, '4K': 120, '480p': 60, '360p': 20 }[label] || 90;
}

export function languageFrom(stream) {
  const text = norm(`${stream?.name || ''} ${stream?.title || ''} ${stream?.description || ''} ${stream?.addonName || ''}`);
  const marker = stream?._l || '';
  const explicitTurkish = /t[uü]rk[cç]e|\btr\b|dublaj|altyaz|çift ses|cift ses/.test(text)
    || marker === 'Dublaj'
    || marker === 'Altyazı';
  const foreign = stream?._g === 'foreign'
    || /\byabanci\b/.test(text)
    || /\b(english|eng|german|french|spanish|italian|russian|hindi|arabic|japanese|korean)\s+dub(?:bed)?\b/.test(text);
  if (foreign && !explicitTurkish) return { code: 'foreign', label: 'Yabancı', score: 260 };
  if (/\bdual\b|çift ses|cift ses/.test(text)) return { code: 'dual', label: 'Çift Ses', score: 900 };
  if (/dublaj|dubbed|t[uü]rk[cç]e ses/.test(text) || marker === 'Dublaj') return { code: 'dub', label: 'TR Dublaj', score: 1000 };
  if (/altyaz|\bsub(?:title)?s?\b/.test(text) || marker === 'Altyazı') return { code: 'sub', label: 'TR Altyazı', score: 520 };
  if (foreign) return { code: 'foreign', label: 'Yabancı', score: 260 };
  return { code: 'unknown', label: 'Dil belirsiz', score: 340 };
}

export { languageFrom as langGroup };

function providerFrom(stream) {
  const raw = String(stream.name || stream.addonName || '').trim();
  if (/kraptor/i.test(raw)) return 'Kraptor FHD';
  if (/cizgimax|çizgimax/i.test(raw)) return 'ÇizgiMax';
  if (/jetfilmizle/i.test(raw)) return 'JetFilmizle';
  const parts = raw.split('·').map((p) => p.trim()).filter(Boolean);
  let candidate = parts.length > 1 ? parts[parts.length - 1] : raw;
  if (parts.length === 1) {
    const known = ['Kraptor', 'Feroxx', 'JetFilmizle', 'ÇizgiMax'];
    const hit = known.find((k) => norm(candidate).includes(norm(k)));
    if (hit) return hit === 'Kraptor' ? 'Kraptor FHD' : hit;
  }
  candidate = candidate
    .replace(/\b(4k|2160p?|2k|1440p?|1080p?|720p?|480p?|360p?)\b/gi, ' ')
    .replace(/(^|[^\p{L}\p{N}_])(tr|t[uü]rk[cç]e|dublaj|altyaz[iı]l[iı]?|altyaz[iı]|dil belirsiz|yabanc[iı]|orijinal|original|dual|çift ses)(?=$|[^\p{L}\p{N}_])/giu, '$1 ')
    .replace(/[|()\[\]•]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return candidate || 'Kaynak';
}

async function readTextLimited(response, maxBytes = 65536) {
  if (!response.body || typeof response.body.getReader !== 'function') {
    return (await response.text()).slice(0, maxBytes);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let out = '';
  let total = 0;
  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || !value.byteLength) continue;
      const remaining = maxBytes - total;
      const slice = value.byteLength > remaining ? value.subarray(0, remaining) : value;
      out += decoder.decode(slice, { stream: true });
      total += slice.byteLength;
      if (total >= maxBytes) {
        try { await reader.cancel(); } catch {}
        break;
      }
    }
    out += decoder.decode();
  } finally {
    try { reader.releaseLock(); } catch {}
  }
  return out;
}

export async function measureLatency(url) {
  // Transcode URLs start an encoder job when opened, so never use them as a speed probe.
  const isTranscode = url.includes('/tx/') && !/[?&]c=1(?:&|$)/.test(url);
  if (isTranscode) return undefined;
  const cached = probeCache.get(url);
  if (cached && Date.now() - cached.at < PROBE_TTL) {
    return cached.ms == null ? null : { ms: cached.ms, height: cached.height || 0, turkishAudio: !!cached.turkishAudio };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  const started = Date.now();
  try {
    const looksLikePlaylist = /(?:\.m3u8(?:[?#]|$)|\/px\/)/i.test(url);
    let response = await pinnedFetch(url, {
      method: 'GET',
      headers: looksLikePlaylist ? undefined : { Range: 'bytes=0-0' },
      signal: controller.signal,
      timeoutMs: 3000,
      maxRedirects: 5,
      isAllowedLocal: isAllowedLocalLatencyUrl,
    });
    const ms = Date.now() - started;
    let ok = response.ok || response.status === 206;
    let height = 0;
    let turkishAudio = false;
    let contentType = response.headers.get('content-type') || '';
    if (ok && response.status === 206 && /mpegurl/i.test(contentType)) {
      try { await response.cancel(); } catch {}
      response = await pinnedFetch(url, { method: 'GET', signal: controller.signal, timeoutMs: 3000, maxRedirects: 5, isAllowedLocal: isAllowedLocalLatencyUrl });
      ok = response.ok || response.status === 206;
      contentType = response.headers.get('content-type') || '';
    }
    if (ok && (/mpegurl/i.test(contentType) || looksLikePlaylist)) {
      try {
        const text = await readTextLimited(response, 65536);
        const heights = [...text.matchAll(/RESOLUTION=\d+x(\d+)/g)].map((m) => Number(m[1]));
        if (heights.length) height = heights.reduce((m, v) => (v > m ? v : m), 0);
        turkishAudio = text.split(/\r?\n/).some((line) => /#EXT-X-MEDIA:TYPE=AUDIO/i.test(line)
          && /(LANGUAGE="(tr|tur)[^"]*"|NAME="[^"]*(t[uü]rk|turkish))/i.test(line));
      } catch {}
    } else {
      try { await response.cancel(); } catch {}
    }
    probeCache.set(url, { at: Date.now(), ms: ok ? ms : null, height, turkishAudio });
    while (probeCache.size > 300) probeCache.delete(probeCache.keys().next().value);
    return ok ? { ms, height, turkishAudio } : null;
  } catch {
    probeCache.set(url, { at: Date.now(), ms: null, height: 0 });
    while (probeCache.size > 300) probeCache.delete(probeCache.keys().next().value);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function latencyBonus(ms) {
  if (ms === undefined) return 0;
  if (ms == null) return -40;
  if (ms < 700) return 130;
  if (ms < 1500) return 100;
  if (ms < 3000) return 60;
  if (ms < 6000) return 10;
  return -50;
}

function latencyText(ms) {
  if (ms === undefined) return '';
  if (ms == null) return 'yanıt yok';
  return ms < 1000 ? `${(ms / 1000).toFixed(1)} sn` : `${Math.round(ms / 1000)} sn`;
}

function badge(index) {
  return index === 0 ? '🥇 ' : index === 1 ? '🥈 ' : index === 2 ? '🥉 ' : '';
}

export async function rankStreams(streams, { probe = true } = {}) {
  if (!Array.isArray(streams) || !streams.length) return [];
  const described = streams.map((stream, order) => {
    const language = languageFrom(stream);
    const quality = qualityFrom(stream);
    const provider = providerFrom(stream);
    const lines = stream.title ? String(stream.title).split('\n').map((l) => l.trim()).filter(Boolean) : [];
    const base = lines.length > 1 ? lines[lines.length - 1] : (lines[0] || '');
    return {
      stream,
      order,
      language,
      quality,
      provider,
      detail: base,
      score: language.score + qualityScore(quality),
    };
  });

  const seenUrls = new Set();
  const unique = described.filter((item) => {
    const key = item.stream.url;
    if (!key || seenUrls.has(key)) return false;
    seenUrls.add(key);
    return true;
  });

  if (probe) {
    const probeTargets = [...unique]
      .sort((a, b) => b.score - a.score)
      .slice(0, PROBE_LIMIT);
    await Promise.allSettled(probeTargets.map(async (item) => {
      const measured = await measureLatency(item.stream.url);
      if (measured === undefined) item.latency = undefined;
      else if (measured) item.latency = measured.ms;
      else item.latency = null;
      item.score += latencyBonus(item.latency);
      if (!item.quality && measured?.height) {
        item.quality = qualityLabel(measured.height);
        item.score += qualityScore(item.quality) - qualityScore('');
      }
      if (measured?.turkishAudio && item.language.score < 900) {
        item.score += 1000 - item.language.score;
        item.language = { code: 'dub', label: 'TR Dublaj', score: 1000 };
      }
    }));
  }

  unique.sort((a, b) => b.score - a.score || a.order - b.order);

  const perProvider = new Map();
  const selected = [];
  for (const item of unique) {
    const count = perProvider.get(item.provider) || 0;
    if (count >= PER_PROVIDER_LIMIT) continue;
    perProvider.set(item.provider, count + 1);
    selected.push(item);
  }

  return selected.map((item, index) => {
    const { _res, _g, _l, quality, ...rest } = item.stream;
    const qualityText = item.quality || 'Kalite ?';
    const speedText = item.latency == null || item.latency === undefined ? '' : ` · ~${latencyText(item.latency)}`;
    const rawDetail = String(item.detail || '').replace(/\s+/g, ' ').trim();
    const detail = rawDetail.length > 58 ? `${rawDetail.slice(0, 57)}…` : rawDetail;
    return {
      ...rest,
      name: `${badge(index)}${item.language.label} · ${qualityText} · ${item.provider}`,
      title: `${item.provider}${detail ? ' — ' + detail : ''}${speedText}`,
    };
  });
}
import { pinnedFetch } from '../unified/pinned-net.mjs';

function isAllowedLocalLatencyUrl(u) {
  const host = String(u.hostname || '').replace(/^\[|\]$/g, '').toLowerCase();
  const port = u.port || (u.protocol === 'https:' ? '443' : '80');
  const bridgePort = String(process.env.BRIDGE_PORT || 7000);
  return (host === '127.0.0.1' || host === 'localhost') && port === bridgePort && /^\/(?:[0-9a-f]{16,}\/)?px(?:\/|$)/.test(String(u.pathname || ''));
}
