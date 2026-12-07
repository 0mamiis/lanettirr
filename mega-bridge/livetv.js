"use strict";
const fs = require("fs");
const path = require("path");
const net = require("net");
const dns = require("dns");
const crypto = require("crypto");

const SOURCES_PATH = path.join(__dirname, "livetv-sources.json");
const PLAYLIST_TTL_MS = 30 * 60 * 1000;
const EMPTY_PLAYLIST_TTL_MS = 30 * 1000;
const MAX_PLAYLIST_BYTES = 4 * 1024 * 1024;
const MAX_CHANNELS_PER_LANG = 300;
const MAX_CUSTOM_M3U_LISTS = 20;
const MAX_CUSTOM_M3U_CHANNELS = 500;
const MAX_CUSTOM_M3U_INLINE_BYTES = 2 * 1024 * 1024;
const PAGE_SIZE = 100;

const GENRES = [
  "National", "News", "Sports", "Documentary", "Kids", "Music",
  "Entertainment", "Cinema", "Business", "Education", "General",
];

const BLOCKED_CHANNEL_RE = /\b(xxx|porn|adult|erotic|hentai|sex|18\+|nsfw|onlyfans|playboy|brazzers|vavoo\.to|bein\s*sports?\s*\d|exxen\s*spor|s\s*sport\s*plus|tivibu\s*spor\s*\d)\b/i;

function expandIpv6Groups(raw) {
  let s = String(raw || "").replace(/^\[|\]$/g, "").toLowerCase().split("%")[0];
  if (!s) return null;
  const lastColon = s.lastIndexOf(":");
  if (lastColon >= 0 && s.slice(lastColon + 1).includes(".")) {
    const v4 = s.slice(lastColon + 1);
    if (!net.isIPv4(v4)) return null;
    const p = v4.split(".").map(Number);
    const hi = ((p[0] << 8) | p[1]).toString(16);
    const lo = ((p[2] << 8) | p[3]).toString(16);
    s = s.slice(0, lastColon + 1) + hi + ":" + lo;
  }
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(":").filter(Boolean) : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":").filter(Boolean) : [];
  const missing = halves.length === 2 ? 8 - (left.length + right.length) : 0;
  if (missing < 0 || (halves.length === 1 && left.length !== 8)) return null;
  const parts = left.concat(Array(missing).fill("0"), right);
  if (parts.length !== 8) return null;
  const groups = [];
  for (const part of parts) {
    if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
    groups.push(parseInt(part, 16));
  }
  return groups;
}

function ipv4FromGroups(hi, lo) {
  return [(hi >> 8) & 255, hi & 255, (lo >> 8) & 255, lo & 255].join(".");
}

function isPrivateIp(ip) {
  if (!ip) return true;
  if (net.isIPv4(ip)) {
    const [a, b, c] = ip.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 0 && (c === 0 || c === 2)) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  const g = expandIpv6Groups(ip);
  if (!g) return true;
  const allZeroPrefix = g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0;
  if (allZeroPrefix && g[4] === 0 && g[5] === 0 && g[6] === 0 && (g[7] === 0 || g[7] === 1)) return true;
  if ((g[0] & 0xffc0) === 0xfe80 || (g[0] & 0xffc0) === 0xfec0 || (g[0] & 0xfe00) === 0xfc00 || (g[0] & 0xff00) === 0xff00) return true;
  if (g[0] === 0x2001 && g[1] === 0x0db8) return true;
  // IPv4-mapped (::ffff:0:0/96), IPv4-compatible (::/96), SIIT (::ffff:0:0:0/96)
  if (allZeroPrefix && ((g[4] === 0 && (g[5] === 0xffff || g[5] === 0)) || (g[4] === 0xffff && g[5] === 0))) {
    return isPrivateIp(ipv4FromGroups(g[6], g[7]));
  }
  // NAT64 well-known (64:ff9b::/96) and local-use (64:ff9b:1::/48)
  if (g[0] === 0x0064 && g[1] === 0xff9b) {
    if (g[2] === 0x0001) return true;
    if (g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0) {
      return isPrivateIp(ipv4FromGroups(g[6], g[7]));
    }
  }
  // 6to4 (2002::/16)
  if (g[0] === 0x2002) {
    return isPrivateIp(ipv4FromGroups(g[1], g[2]));
  }
  // Teredo (2001:0000::/32) - client IPv4 is XORed with 0xffffffff in g[6..7]
  if (g[0] === 0x2001 && g[1] === 0x0000) {
    const clientV4 = ipv4FromGroups(g[6] ^ 0xffff, g[7] ^ 0xffff);
    const serverV4 = ipv4FromGroups(g[2], g[3]);
    return isPrivateIp(clientV4) || isPrivateIp(serverV4);
  }
  return false;
}

async function isPublicHttpUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl || ""));
    if (u.protocol !== "http:" && u.protocol !== "https:") return false;
    const host = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
    if (!host || host === "localhost" || host.endsWith(".local") || host.endsWith(".internal")) return false;
    if (net.isIP(host)) return !isPrivateIp(host);
    const addrs = await dns.promises.lookup(host, { all: true }).catch(() => []);
    return addrs.length > 0 && addrs.every(a => !isPrivateIp(a.address));
  } catch { return false; }
}

function normChannelKey(raw) {
  return String(raw || "")
    .replace(/\(\s*\d{3,4}p\s*\)/gi, " ")
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/\((?:turkiye|turkey|tr|hd|sd|fhd|uhd|4k|backup|alt|live)\)/gi, " ")
    .replace(/\b(?:hd|sd|fhd|uhd|4k|canli|live|turkiye|turkey)\b/gi, " ")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\u0131/g, "i")
    .replace(/[^a-z0-9]+/g, "");
}

function cleanDisplayName(raw) {
  return String(raw || "")
    .replace(/\(\s*\d{3,4}p\s*\)/gi, "")
    .replace(/\[[^\]]*\]/g, "")
    .replace(/\((?:turkiye|turkey)\)/gi, "")
    .replace(/\s+SD\b/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function parseRes(text) {
  const m = String(text || "").match(/\b(2160|1440|1080|900|720|576|480|360)p?\b/i);
  if (m) return Number(m[1]);
  if (/\b4k\b|\buhd\b/i.test(String(text || ""))) return 2160;
  if (/\bfhd\b/i.test(String(text || ""))) return 1080;
  if (/\bhd\b/i.test(String(text || ""))) return 720;
  return 0;
}

function normalizeCategory(group, name) {
  const g = String(group || "").toLowerCase();
  const n = String(name || "").toLowerCase();
  if (/ulusal|national/.test(g)) return "National";
  if (/sport|spor|fb tv|gs tv|bjk/.test(g + " " + n)) return "Sports";
  if (/news|haber|info/.test(g + " " + n)) return "News";
  if (/docu|belgesel|science|history/.test(g + " " + n)) return "Documentary";
  if (/kid|child|cocuk|çocuk|cartoon|minika|anim/.test(g + " " + n)) return "Kids";
  if (/music|muzik|müzik/.test(g + " " + n)) return "Music";
  if (/movie|cinema|sinema|film/.test(g)) return "Cinema";
  if (/business|ekonomi|finance|bloomberg|cnbc|ekot/.test(g + " " + n)) return "Business";
  if (/educat|egitim|eğitim|eba/.test(g + " " + n)) return "Education";
  if (/entertain|series|comedy|culture|lifestyle|eglence|eğlence/.test(g)) return "Entertainment";
  return "General";
}

function parseM3u(text) {
  const lines = String(text || "").split(/\r?\n/);
  const out = [];
  let cur = null;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith("#EXTINF:")) {
      let comma = -1;
      let inQuotes = false;
      for (let i = "#EXTINF:".length; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') inQuotes = !inQuotes;
        else if (ch === "," && !inQuotes) { comma = i; break; }
      }
      const attrPart = comma >= 0 ? line.slice("#EXTINF:".length, comma) : line.slice("#EXTINF:".length);
      const attrs = {};
      for (const m of attrPart.matchAll(/([a-zA-Z0-9_-]+)="([^"]*)"/g)) attrs[m[1].toLowerCase()] = m[2];
      const title = comma >= 0 ? line.slice(comma + 1).trim() : "";
      cur = { tvgId: attrs["tvg-id"] || "", logo: attrs["tvg-logo"] || "", group: attrs["group-title"] || "", title, headers: {} };
    } else if (line.startsWith("#EXTVLCOPT:") && cur) {
      const opt = line.slice("#EXTVLCOPT:".length).trim();
      const eq = opt.indexOf("=");
      if (eq > 0) {
        const k = opt.slice(0, eq).trim().toLowerCase();
        const v = opt.slice(eq + 1).trim();
        if (k === "http-user-agent" && v) cur.headers["User-Agent"] = v;
        if (k === "http-referrer" && v) cur.headers["Referer"] = v;
      }
    } else if (!line.startsWith("#") && cur) {
      if (/^https?:\/\//i.test(line)) { cur.url = line; out.push(cur); }
      cur = null;
    }
  }
  return out;
}

function defaultPosterDataUri(name) {
  const initials = String(name || "TV").replace(/[^A-Za-z0-9\u00C0-\u024F ]/g, "").trim().split(/\s+/).slice(0, 2).map(w => w[0] || "").join("").toUpperCase() || "TV";
  const safe = initials.replace(/[<>&"']/g, "");
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#1d4ed8"/><stop offset="100%" stop-color="#7c3aed"/></linearGradient></defs><rect width="256" height="256" rx="36" fill="url(#g)"/><text x="128" y="148" text-anchor="middle" font-family="Arial,sans-serif" font-weight="700" font-size="88" fill="#ffffff">' + safe + '</text></svg>';
  return "data:image/svg+xml;base64," + Buffer.from(svg, "utf8").toString("base64");
}

function createLiveTvManager(opts = {}) {
  const checkPublic = typeof opts.isPublicUrl === "function" ? opts.isPublicUrl : isPublicHttpUrl;
  const dataDir = opts.dataDir || __dirname;
  const customM3uPath = path.join(dataDir, "custom-m3u.json");
  let sourcesCache = { mtimeMs: 0, data: { version: 1, curated: [], playlists: {} } };
  const langCache = new Map();
  const langInflight = new Map();
  const customM3uCache = new Map();
  const customM3uInflight = new Map();

  function loadCustomM3uLists() {
    try {
      if (!fs.existsSync(customM3uPath)) return [];
      const j = JSON.parse(fs.readFileSync(customM3uPath, "utf8"));
      if (!Array.isArray(j)) return [];
      return j.filter(x => x && typeof x.id === "string" && (typeof x.url === "string" || typeof x.content === "string")).slice(0, MAX_CUSTOM_M3U_LISTS);
    } catch { return []; }
  }

  function saveCustomM3uLists(list) {
    const clean = Array.isArray(list) ? list.slice(0, MAX_CUSTOM_M3U_LISTS) : [];
    fs.mkdirSync(dataDir, { recursive: true });
    const tmp = path.join(dataDir, "custom-m3u.json." + process.pid + "." + crypto.randomBytes(4).toString("hex") + ".tmp");
    fs.writeFileSync(tmp, JSON.stringify(clean, null, 2), "utf8");
    fs.renameSync(tmp, customM3uPath);
    customM3uCache.clear();
    return clean;
  }

  async function addCustomM3uList({ name, url, content } = {}) {
    const cleanName = String(name || "").trim().slice(0, 60) || "Özel M3U";
    const cleanUrl = String(url || "").trim().slice(0, 1024);
    const cleanContent = typeof content === "string" ? content.trim() : "";
    if (!cleanUrl && !cleanContent) throw new Error("M3U HTTPS linki veya içerik gerekli");
    if (cleanUrl) {
      let u;
      try { u = new URL(cleanUrl); } catch { throw new Error("Geçersiz M3U URL"); }
      if (u.protocol !== "https:") throw new Error("Yalnızca HTTPS M3U linklerine izin verilir");
      if (!(await checkPublic(cleanUrl))) throw new Error("Yerel/özel ağ M3U adresine izin verilmez");
    }
    if (cleanContent && Buffer.byteLength(cleanContent, "utf8") > MAX_CUSTOM_M3U_INLINE_BYTES) {
      throw new Error("M3U dosyası 2 MB sınırını aşıyor");
    }
    const items = loadCustomM3uLists();
    if (items.length >= MAX_CUSTOM_M3U_LISTS) throw new Error("En fazla " + MAX_CUSTOM_M3U_LISTS + " M3U listesi eklenebilir");
    const id = crypto.randomBytes(5).toString("hex");
    const entry = {
      id,
      name: cleanName,
      url: cleanUrl || "",
      content: cleanUrl ? "" : cleanContent,
      addedAt: Date.now(),
    };
    items.push(entry);
    saveCustomM3uLists(items);
    return items.map(x => ({ id: x.id, name: x.name, url: x.url, hasInline: Boolean(x.content), addedAt: x.addedAt }));
  }

  function removeCustomM3uList(id) {
    const cleanId = String(id || "").trim();
    const items = loadCustomM3uLists().filter(x => x.id !== cleanId);
    saveCustomM3uLists(items);
    return items.map(x => ({ id: x.id, name: x.name, url: x.url, hasInline: Boolean(x.content), addedAt: x.addedAt }));
  }

  function getCustomM3uSummaries() {
    return loadCustomM3uLists().map(x => ({ id: x.id, name: x.name, url: x.url, hasInline: Boolean(x.content), addedAt: x.addedAt }));
  }

  async function getChannelsForCustomM3u(listId) {
    const cleanId = String(listId || "").trim().toLowerCase();
    const list = loadCustomM3uLists().find(x => x.id.toLowerCase() === cleanId);
    if (!list) return [];
    const hit = customM3uCache.get(cleanId);
    if (hit && Date.now() - hit.t < (hit.ttl || PLAYLIST_TTL_MS)) return hit.channels;
    if (customM3uInflight.has(cleanId)) return customM3uInflight.get(cleanId);
    const prom = (async () => {
      let raw = list.content || "";
      if (!raw && list.url) {
        raw = await fetchPlaylistSafe(list.url, 12000).catch(() => "");
      }
      const parsed = parseM3u(raw);
      const bySlug = new Map();
      const channels = [];
      for (const item of parsed) {
        if (channels.length >= MAX_CUSTOM_M3U_CHANNELS) break;
        if (!item || !item.url || (!item.url.startsWith("http://") && !item.url.startsWith("https://"))) continue;
        const disp = cleanDisplayName(item.title) || "Kanal";
        const baseSlug = (normChannelKey(disp) || ("ch" + (channels.length + 1))).slice(0, 48);
        let slug = baseSlug;
        let n = 2;
        while (bySlug.has(slug)) { slug = baseSlug + "_" + n++; }
        const ch = {
          id: "ltv:m3u_" + list.id + ":" + slug,
          slug,
          lang: "m3u_" + list.id,
          name: disp,
          category: normalizeCategory(item.group, disp),
          logo: item.logo && (item.logo.startsWith("http://") || item.logo.startsWith("https://")) ? item.logo : "",
          streams: [{
            url: item.url,
            label: list.name,
            res: parseRes(item.title) || 0,
            curated: false,
            headers: item.headers || {},
          }],
        };
        bySlug.set(slug, ch);
        channels.push(ch);
      }
      customM3uCache.set(cleanId, { t: Date.now(), ttl: channels.length ? PLAYLIST_TTL_MS : EMPTY_PLAYLIST_TTL_MS, channels });
      return channels;
    })().finally(() => customM3uInflight.delete(cleanId));
    customM3uInflight.set(cleanId, prom);
    return prom;
  }

  function loadSources() {
    try {
      const st = fs.statSync(SOURCES_PATH);
      if (st.mtimeMs !== sourcesCache.mtimeMs) {
        const parsed = JSON.parse(fs.readFileSync(SOURCES_PATH, "utf8"));
        sourcesCache = {
          mtimeMs: st.mtimeMs,
          data: {
            version: parsed.version || 1,
            updatedAt: parsed.updatedAt || "",
            curated: Array.isArray(parsed.curated) ? parsed.curated : [],
            playlists: parsed.playlists && typeof parsed.playlists === "object" ? parsed.playlists : {},
          },
        };
        langCache.clear();
      }
    } catch {}
    return sourcesCache.data;
  }

  async function fetchPlaylistSafe(url, timeoutMs = 9000) {
    let cur = String(url || "").trim();
    for (let hop = 0; hop <= 5; hop++) {
      if (!(await checkPublic(cur))) return "";
      const r = await fetch(cur, {
        headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36" },
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (r.status >= 300 && r.status < 400) {
        const loc = r.headers.get("location");
        try { await r.body?.cancel(); } catch {}
        if (!loc || hop === 5) return "";
        try { cur = new URL(loc, cur).href; } catch { return ""; }
        continue;
      }
      if (!r.ok) {
        try { await r.body?.cancel(); } catch {}
        return "";
      }
      if (r.body && typeof r.body.getReader === "function") {
        const reader = r.body.getReader();
        const chunks = [];
        let total = 0;
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (!value || !value.byteLength) continue;
            const remaining = MAX_PLAYLIST_BYTES - total;
            if (value.byteLength >= remaining) {
              chunks.push(Buffer.from(value.buffer, value.byteOffset, remaining));
              total += remaining;
              try { await reader.cancel(); } catch {}
              break;
            }
            chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
            total += value.byteLength;
          }
        } finally {
          try { reader.releaseLock(); } catch {}
        }
        return Buffer.concat(chunks, total).toString("utf8");
      }
      const txt = await r.text();
      return txt.length > MAX_PLAYLIST_BYTES ? txt.slice(0, MAX_PLAYLIST_BYTES) : txt;
    }
    return "";
  }

  function hasLangSupport(code) {
    const c = String(code || "").toLowerCase();
    const src = loadSources();
    if (src.curated.some(ch => String(ch.lang || "").toLowerCase() === c)) return true;
    const pls = src.playlists[c];
    return Array.isArray(pls) && pls.some(p => p && p.enabled !== false && p.url);
  }

  function getSupportedLangs(langs) {
    const list = Array.isArray(langs) && langs.length ? langs : ["en", "tr"];
    const out = [];
    const seen = new Set();
    for (const raw of list) {
      const c = String(raw || "").toLowerCase().trim();
      if (!c || seen.has(c)) continue;
      if (hasLangSupport(c)) { seen.add(c); out.push(c); }
    }
    return out;
  }

  function getCatalogDefs(langs, langCatalog) {
    const supported = getSupportedLangs(langs);
    const base = supported.map(code => {
      const meta = langCatalog && langCatalog[code];
      const label = meta && meta.name ? (meta.name + " (" + code.toUpperCase() + ")") : code.toUpperCase();
      return {
        type: "tv",
        id: "lanettirr_tv_" + code,
        name: "Lanettirr Live TV · " + label,
        extra: [
          { name: "genre", options: GENRES, isRequired: false },
          { name: "search", isRequired: false },
          { name: "skip", isRequired: false },
        ],
      };
    });
    const custom = loadCustomM3uLists().map(m => ({
      type: "tv",
      id: "lanettirr_tv_m3u_" + m.id,
      name: "M3U · " + m.name,
      extra: [
        { name: "genre", options: GENRES, isRequired: false },
        { name: "search", isRequired: false },
        { name: "skip", isRequired: false },
      ],
    }));
    return base.concat(custom);
  }

  async function getChannelsForLang(code) {
    const c = String(code || "").toLowerCase().trim();
    if (!c) return [];
    if (c.startsWith("m3u_")) return getChannelsForCustomM3u(c.slice(4));
    loadSources();
    if (!hasLangSupport(c)) return [];
    const hit = langCache.get(c);
    if (hit && Date.now() - hit.t < (hit.ttl || PLAYLIST_TTL_MS)) return hit.list;
    if (langInflight.has(c)) return langInflight.get(c);

    const prom = (async () => {
      const src = loadSources();
      const byKey = new Map();
      const ordered = [];
      for (const ch of src.curated) {
        if (!ch || String(ch.lang || "").toLowerCase() !== c) continue;
        const slug = String(ch.id || normChannelKey(ch.name)).toLowerCase().replace(/[^a-z0-9_-]/g, "");
        if (!slug) continue;
        const key = normChannelKey(ch.name) || slug;
        const streams = [];
        const seenUrls = new Set();
        for (const s of (Array.isArray(ch.streams) ? ch.streams : [])) {
          if (!s || !s.url || seenUrls.has(s.url)) continue;
          seenUrls.add(s.url);
          streams.push({
            url: String(s.url),
            label: String(s.label || "Official"),
            res: Number(s.res) || parseRes(s.label || ch.name) || 720,
            curated: true,
            https: /^https:/i.test(s.url),
            not247: false,
            headers: s.headers && typeof s.headers === "object" ? s.headers : null,
          });
        }
        if (!streams.length) continue;
        const entry = {
          id: "ltv:" + c + ":" + slug,
          slug, lang: c,
          name: String(ch.name || slug),
          category: GENRES.includes(ch.category) ? ch.category : normalizeCategory(ch.category, ch.name),
          logo: ch.logo || defaultPosterDataUri(ch.name),
          curated: true, streams, seenUrls,
        };
        byKey.set(key, entry);
        byKey.set(slug, entry);
        ordered.push(entry);
      }
      const pls = Array.isArray(src.playlists[c]) ? src.playlists[c].filter(p => p && p.enabled !== false && p.url) : [];
      const fetched = await Promise.allSettled(pls.map(p => fetchPlaylistSafe(p.url).then(txt => ({ pl: p, txt }))));
      for (const res of fetched) {
        if (res.status !== "fulfilled" || !res.value.txt) continue;
        const { pl, txt } = res.value;
        for (const it of parseM3u(txt)) {
          if (!it.url || !it.title) continue;
          if (BLOCKED_CHANNEL_RE.test(it.title + " " + it.group + " " + it.url)) continue;
          if (/\[Geo-blocked\]/i.test(it.title)) continue;
          const cleanName = cleanDisplayName(it.title);
          if (!cleanName || cleanName.length < 2) continue;
          const key = normChannelKey(cleanName);
          if (!key) continue;
          const streamObj = {
            url: it.url,
            label: pl.name || "Live",
            res: parseRes(it.title),
            curated: false,
            https: /^https:/i.test(it.url),
            not247: /\[Not 24\/7\]/i.test(it.title),
            headers: it.headers && Object.keys(it.headers).length ? it.headers : null,
          };
          const existing = byKey.get(key);
          if (existing) {
            if (!existing.seenUrls.has(it.url) && existing.streams.length < 6) {
              existing.seenUrls.add(it.url);
              existing.streams.push(streamObj);
            }
            if ((!existing.logo || existing.logo.startsWith("data:")) && it.logo && /^https?:\/\//i.test(it.logo)) {
              existing.logo = it.logo;
            }
          } else {
            const slug = key.slice(0, 48);
            const entry = {
              id: "ltv:" + c + ":" + slug,
              slug, lang: c, name: cleanName,
              category: normalizeCategory(it.group, cleanName),
              logo: (it.logo && /^https?:\/\//i.test(it.logo)) ? it.logo : defaultPosterDataUri(cleanName),
              curated: false, streams: [streamObj], seenUrls: new Set([it.url]),
            };
            byKey.set(key, entry);
            ordered.push(entry);
          }
        }
      }
      for (const ch of ordered) {
        ch.streams.sort((a, b) => {
          if (a.curated !== b.curated) return a.curated ? -1 : 1;
          if (a.not247 !== b.not247) return a.not247 ? 1 : -1;
          if (a.https !== b.https) return a.https ? -1 : 1;
          return (b.res || 0) - (a.res || 0);
        });
        ch.bestRes = ch.streams[0]?.res || 0;
        delete ch.seenUrls;
      }
      const curatedPart = ordered.filter(x => x.curated);
      const playlistPart = ordered.filter(x => !x.curated).sort((a, b) => {
        const aNot = a.streams[0]?.not247 ? 1 : 0;
        const bNot = b.streams[0]?.not247 ? 1 : 0;
        if (aNot !== bNot) return aNot - bNot;
        if ((b.bestRes || 0) !== (a.bestRes || 0)) return (b.bestRes || 0) - (a.bestRes || 0);
        return a.name.localeCompare(b.name, c === "tr" ? "tr" : "en");
      });
      const finalList = curatedPart.concat(playlistPart).slice(0, MAX_CHANNELS_PER_LANG);
      langCache.set(c, { t: Date.now(), ttl: finalList.length ? PLAYLIST_TTL_MS : EMPTY_PLAYLIST_TTL_MS, list: finalList });
      return finalList;
    })().finally(() => langInflight.delete(c));
    langInflight.set(c, prom);
    return prom;
  }

  function toMetaPreview(ch) {
    const resTag = ch.bestRes ? (" · " + (ch.bestRes >= 2160 ? "4K" : ch.bestRes + "p")) : "";
    return {
      id: ch.id, type: "tv", name: ch.name,
      poster: ch.logo, posterShape: "square", background: ch.logo, logo: ch.logo,
      description: ch.category + " · Live TV (" + ch.lang.toUpperCase() + ")" + resTag,
      genres: [ch.category],
    };
  }

  async function getCatalogMetas(catalogId, extra = {}) {
    const m = String(catalogId || "").match(/^lanettirr_tv_([a-z0-9_]+)$/i);
    const code = m ? m[1].toLowerCase() : "tr";
    let list = await getChannelsForLang(code);
    const genre = String(extra.genre || "").trim();
    const search = String(extra.search || "").trim().toLowerCase();
    const skip = Math.max(0, parseInt(extra.skip || "0", 10) || 0);
    if (genre && genre.toLowerCase() !== "all") {
      const gLow = genre.toLowerCase();
      list = list.filter(ch => ch.category.toLowerCase() === gLow);
    }
    if (search) {
      const qNorm = normChannelKey(search);
      list = list.filter(ch => ch.name.toLowerCase().includes(search) || ch.category.toLowerCase().includes(search) || (qNorm && normChannelKey(ch.name).includes(qNorm)));
    }
    return { metas: list.slice(skip, skip + PAGE_SIZE).map(toMetaPreview) };
  }

  async function findChannelById(id) {
    const raw = String(id || "").trim();
    const m = raw.match(/^ltv:([a-z0-9_]+):([a-z0-9_-]+)$/i);
    if (!m) return null;
    const list = await getChannelsForLang(m[1].toLowerCase());
    const slug = m[2].toLowerCase();
    return list.find(ch => ch.id.toLowerCase() === raw.toLowerCase() || ch.slug === slug) || null;
  }

  async function getChannelMeta(id) {
    const ch = await findChannelById(id);
    return { meta: ch ? toMetaPreview(ch) : null };
  }

  async function getChannelStreams(id) {
    const ch = await findChannelById(id);
    if (!ch) return { streams: [] };
    const streams = ch.streams.map((s, idx) => {
      const resTxt = s.res ? (s.res >= 2160 ? "4K" : s.res + "p") : "LIVE";
      const badge = s.curated ? "Official" : s.label;
      const obj = {
        name: "Live TV · " + resTxt,
        title: ch.name + " · " + badge + (s.not247 ? " [Not 24/7]" : " [LIVE]") + (idx > 0 ? (" #" + (idx + 1)) : ""),
        url: s.url,
        quality: resTxt,
        behaviorHints: { notWebReady: false, bingeGroup: "lanettirr-livetv-" + ch.lang },
      };
      if (s.headers && Object.keys(s.headers).length) {
        obj.headers = s.headers;
        obj.behaviorHints.proxyHeaders = { request: s.headers };
      }
      return obj;
    });
    return { streams };
  }

  function buildNuvioLiveTvJs(origin, prefix) {
    const base = origin + prefix + "/nuvio-repo/livetv";
    return [
      "async function getCatalog(type, id, extra) {",
      "  try {",
      "    var q = '?type=' + encodeURIComponent(type || 'tv') + '&id=' + encodeURIComponent(id || '');",
      "    if (extra && extra.genre) q += '&genre=' + encodeURIComponent(extra.genre);",
      "    if (extra && extra.search) q += '&search=' + encodeURIComponent(extra.search);",
      "    if (extra && extra.skip) q += '&skip=' + encodeURIComponent(extra.skip);",
      "    var r = await fetch(" + JSON.stringify(base + "/catalog") + " + q);",
      "    if (!r.ok) return { metas: [] };",
      "    return await r.json();",
      "  } catch (e) { return { metas: [] }; }",
      "}",
      "async function getMeta(type, id) {",
      "  try {",
      "    var r = await fetch(" + JSON.stringify(base + "/meta") + " + '?id=' + encodeURIComponent(id || ''));",
      "    if (!r.ok) return { meta: null };",
      "    return await r.json();",
      "  } catch (e) { return { meta: null }; }",
      "}",
      "async function getStreams(id, mediaType) {",
      "  try {",
      "    var sid = String(id || '');",
      "    if (!/^ltv:/i.test(sid)) return [];",
      "    var r = await fetch(" + JSON.stringify(base + "/stream") + " + '?id=' + encodeURIComponent(sid));",
      "    if (!r.ok) return [];",
      "    var j = await r.json();",
      "    return Array.isArray(j && j.streams) ? j.streams : [];",
      "  } catch (e) { return []; }",
      "}",
      "if (typeof module !== 'undefined' && module.exports) module.exports = { getCatalog: getCatalog, getMeta: getMeta, getStreams: getStreams };",
      "if (typeof globalThis !== 'undefined') { globalThis.getCatalog = getCatalog; globalThis.getMeta = getMeta; globalThis.getStreams = getStreams; }",
    ].join("\n");
  }

  function getStats() {
    const src = loadSources();
    const playlistLangs = Object.keys(src.playlists).filter(k => Array.isArray(src.playlists[k]) && src.playlists[k].some(p => p && p.enabled !== false));
    return { curatedCount: src.curated.length, playlistLangs: playlistLangs.length, updatedAt: src.updatedAt || "" };
  }

  return { GENRES, getSupportedLangs, getCatalogDefs, getChannelsForLang, getCatalogMetas, getChannelMeta, getChannelStreams, buildNuvioLiveTvJs, getStats, loadCustomM3uLists, saveCustomM3uLists, addCustomM3uList, removeCustomM3uList, getCustomM3uSummaries };
}

module.exports = { createLiveTvManager, parseM3u, normChannelKey, isPrivateIp };
