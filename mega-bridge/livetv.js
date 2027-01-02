"use strict";
const fs = require("fs");
const path = require("path");
const net = require("net");
const dns = require("dns");
const crypto = require("crypto");
const http2 = require("http2");
const { execFile } = require("child_process");

const SOURCES_PATH = path.join(__dirname, "livetv-sources.json");
const PLAYLIST_TTL_MS = 30 * 60 * 1000;
const EMPTY_PLAYLIST_TTL_MS = 30 * 1000;
const MAX_PLAYLIST_BYTES = 4 * 1024 * 1024;
const MAX_CHANNELS_PER_LANG = 300;
const MAX_CUSTOM_M3U_LISTS = 20;
const MAX_CUSTOM_M3U_CHANNELS = 500;
const MAX_CUSTOM_M3U_INLINE_BYTES = 2 * 1024 * 1024;
const PAGE_SIZE = 100;
const KT_TTL_MS = 2 * 60 * 1000;
const KT_GENRES = ["Kick", "Twitch"];
const KT_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36";
const TWITCH_GQL_URL = "https://gql.twitch.tv/gql";
const TWITCH_CLIENT_ID = "kimne78kx3ncx6brgo4mv6wki5h1ko";
const TWITCH_LANG_SET = new Set([
  "EN", "ID", "CA", "DA", "DE", "ES", "FR", "IT", "HU", "NL", "NO", "PL",
  "PT", "RO", "SK", "FI", "SV", "TL", "VI", "TR", "CS", "EL", "BG", "RU",
  "UK", "AR", "MS", "HI", "TH", "ZH", "JA", "KO",
]);

function toKickLang(code) {
  const c = String(code || "").toLowerCase().trim();
  if (!c) return "";
  if (c === "yue" || c.startsWith("zh")) return "zh";
  return c.split(/[-_]/)[0];
}

function toTwitchLang(code) {
  const base = toKickLang(code).toUpperCase();
  return TWITCH_LANG_SET.has(base) ? base : "";
}

let _pinnedFetchModPromise = null;
async function loadPinnedFetch() {
  if (!_pinnedFetchModPromise) {
    _pinnedFetchModPromise = import("../unified/pinned-net.mjs").then((m) => m.pinnedFetch);
  }
  return _pinnedFetchModPromise;
}

let _safeCurlModPromise = null;
async function loadSafeCurlBuffer() {
  if (!_safeCurlModPromise) {
    _safeCurlModPromise = import("../kraptor-bridge/safe-curl.mjs").then((m) => m.safeCurlBuffer);
  }
  return _safeCurlModPromise;
}

async function h2GetJson(origin, reqPath, timeoutMs = 6000, opts = {}) {
  const h2Res = await new Promise((resolve) => {
    let done = false;
    let client = null;
    const finish = (val) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { if (client && !client.destroyed) client.close(); } catch {}
      resolve(val);
    };
    const timer = setTimeout(() => finish({ status: 0, data: null }), timeoutMs);
    try {
      client = http2.connect(origin);
      client.on("error", () => finish({ status: 0, data: null }));
      const req = client.request({
        ":path": reqPath,
        "user-agent": KT_UA,
        "accept": "application/json",
      });
      let status = 0;
      let body = "";
      req.on("response", (hdrs) => { status = Number(hdrs[":status"]) || 0; });
      req.on("data", (chunk) => {
        if (body.length < 2 * 1024 * 1024) body += chunk.toString("utf8");
      });
      req.on("end", () => {
        if (status !== 200 || !body) return finish({ status, data: null });
        try { finish({ status, data: JSON.parse(body) }); } catch { finish({ status, data: null }); }
      });
      req.on("error", () => finish({ status: 0, data: null }));
      req.end();
    } catch {
      finish({ status: 0, data: null });
    }
  });
  if (h2Res && h2Res.status === 200 && h2Res.data !== null) return h2Res.data;
  // Fallback to SSRF-safe curl when Kick blocks Node HTTP/2 TLS with HTTP 403/503 or connection error
  if (!h2Res || h2Res.status === 403 || h2Res.status === 503 || h2Res.status === 0) {
    try {
      const curlBufferFn = typeof opts.safeCurlBuffer === "function" ? opts.safeCurlBuffer : await loadSafeCurlBuffer();
      const fullUrl = new URL(reqPath, origin).href;
      const curlRes = await curlBufferFn(fullUrl, {
        headers: {
          "User-Agent": KT_UA,
          "Accept": "application/json",
        },
        maxTime: Math.max(2, Math.min(15, Math.ceil(timeoutMs / 1000))),
        maxBytes: 2 * 1024 * 1024,
        maxRedirects: 3,
      });
      if (curlRes && curlRes.status === 200 && curlRes.body && curlRes.body.length) {
        return JSON.parse(curlRes.body.toString("utf8"));
      }
    } catch {}
  }
  return null;
}

function parseHlsMasterPlaylist(txt, masterUrl, labelPrefix, extraHeaders) {
  const content = String(txt || "");
  if (!content.includes("#EXTM3U")) return [];
  const hasExtra = Boolean(extraHeaders && typeof extraHeaders === "object" && Object.keys(extraHeaders).length);
  const variantHeaders = hasExtra
    ? Object.assign({ "User-Agent": KT_UA }, extraHeaders)
    : { "User-Agent": KT_UA };
  const lines = content.split(/\r?\n/);
  const hasSplitAudio = /^#EXT-X-MEDIA:[^\r\n]*\bTYPE=AUDIO\b/im.test(content);
  const byRes = new Map();
  let maxRes = 0;
  let curRes = 0;
  let curFps = 0;
  let curBw = 0;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i].trim();
    if (!l) continue;
    if (l.startsWith("#EXT-X-STREAM-INF:")) {
      const rm = l.match(/RESOLUTION=\d+x(\d+)/i);
      const fm = l.match(/FRAME-RATE=([0-9]+(?:\.[0-9]+)?)/i);
      const bm = l.match(/(?:^|[:,])\s*BANDWIDTH=(\d+)/i) || l.match(/(?:^|[:,])\s*AVERAGE-BANDWIDTH=(\d+)/i);
      curRes = rm ? parseInt(rm[1], 10) : 0;
      curFps = fm ? parseFloat(fm[1]) : 0;
      curBw = bm ? parseInt(bm[1], 10) : 0;
      if (curRes > maxRes) maxRes = curRes;
    } else if (!l.startsWith("#")) {
      let vUrl = l;
      if (!/^https?:\/\//i.test(vUrl)) {
        try { vUrl = new URL(vUrl, masterUrl).href; } catch { vUrl = ""; }
      }
      if (vUrl && curRes >= 360) {
        const prev = byRes.get(curRes);
        if (!prev || curFps > prev.fps || (curFps === prev.fps && curBw > prev.bw)) {
          byRes.set(curRes, { url: vUrl, res: curRes, fps: curFps, bw: curBw });
        }
      }
      curRes = 0;
      curFps = 0;
      curBw = 0;
    }
  }
  if (hasSplitAudio) {
    return [{
      url: masterUrl,
      label: maxRes ? (labelPrefix + " (" + maxRes + "p)") : labelPrefix,
      res: maxRes || 1080,
      curated: false,
      https: /^https:/i.test(masterUrl),
      not247: false,
      headers: Object.assign({}, variantHeaders),
    }];
  }
  return [...byRes.values()]
    .sort((a, b) => (b.res || 0) - (a.res || 0))
    .map((v) => ({
      url: v.url,
      label: labelPrefix + " (" + v.res + "p)",
      res: v.res,
      curated: false,
      https: /^https:/i.test(v.url),
      not247: false,
      headers: Object.assign({}, variantHeaders),
    }));
}

async function parseHlsMasterVariants(masterUrl, labelPrefix, extraHeaders, opts = {}) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 5000);
  try {
    const pinnedFetchFn = typeof opts.fetchImpl === "function" ? opts.fetchImpl : await loadPinnedFetch();
    const reqHeaders = Object.assign({ "User-Agent": KT_UA }, (extraHeaders && typeof extraHeaders === "object") ? extraHeaders : {});
    const r = await pinnedFetchFn(masterUrl, {
      headers: reqHeaders,
      maxRedirects: 5,
      maxBytes: 2 * 1024 * 1024,
      signal: ac.signal,
    });
    if (!r || !r.ok) {
      if (r && typeof r.cancel === "function") await r.cancel();
      return [];
    }
    const txt = await r.text();
    return parseHlsMasterPlaylist(txt, masterUrl, labelPrefix, extraHeaders);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

function formatViewerCount(n) {
  const num = Number(n) || 0;
  if (num >= 1000) return (num / 1000).toFixed(num >= 10000 ? 0 : 1) + "K";
  return String(num);
}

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
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 0 && (c === 0 || c === 2)) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19)) || (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113) || a >= 224;
  }
  const g = expandIpv6Groups(ip);
  if (!g) return true;
  const allZeroPrefix = g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0;
  if (allZeroPrefix && g[4] === 0 && g[5] === 0 && g[6] === 0 && (g[7] === 0 || g[7] === 1)) return true;
  if ((g[0] & 0xffc0) === 0xfe80 || (g[0] & 0xffc0) === 0xfec0 || (g[0] & 0xfe00) === 0xfc00 || (g[0] & 0xff00) === 0xff00) return true;
  if (g[0] === 0x0100 && g[1] === 0 && g[2] === 0 && g[3] === 0) return true;
  if (g[0] === 0x2001 && g[1] === 0x0002 && g[2] === 0) return true;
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
    const host = u.hostname.replace(/^\[|\]$/g, "").replace(/\.+$/, "").toLowerCase();
    if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal") || host === "metadata.google.internal" || host === "metadata") return false;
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
        const v = opt.slice(eq + 1).replace(/[\r\n\0]+/g, "").trim().slice(0, 512);
        if (k === "http-user-agent" && v) cur.headers["User-Agent"] = v;
        if (k === "http-referrer" && v) cur.headers["Referer"] = v;
      }
    } else if (!line.startsWith("#") && cur) {
      if (/^https?:\/\//i.test(line)) {
        let safeCh = false;
        try {
          const cu = new URL(line);
          const chHost = String(cu.hostname || "").replace(/^\[|\]$/g, "").replace(/\.+$/, "").toLowerCase();
          if (chHost && chHost !== "localhost" && !chHost.endsWith(".localhost") && !chHost.endsWith(".local") && !chHost.endsWith(".internal") && chHost !== "metadata.google.internal" && chHost !== "metadata") {
            safeCh = !(net.isIP(chHost) && isPrivateIp(chHost));
          }
        } catch {}
        if (safeCh) { cur.url = line; out.push(cur); }
      }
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
  const pinnedFetchOverride = typeof opts.pinnedFetch === "function" ? opts.pinnedFetch : null;
  const safeCurlOverride = typeof opts.safeCurlBuffer === "function" ? opts.safeCurlBuffer : null;
  const sourcesPath = opts.sourcesPath || SOURCES_PATH;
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
      if (customM3uCache.size > 25) customM3uCache.delete(customM3uCache.keys().next().value);
      return channels;
    })().finally(() => customM3uInflight.delete(cleanId));
    customM3uInflight.set(cleanId, prom);
    return prom;
  }

  function loadSources() {
    try {
      const st = fs.statSync(sourcesPath);
      if (st.mtimeMs !== sourcesCache.mtimeMs) {
        const parsed = JSON.parse(fs.readFileSync(sourcesPath, "utf8"));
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
    try {
      const { pinnedFetch } = await import("../unified/pinned-net.mjs");
      const r = await pinnedFetch(String(url || "").trim(), {
        headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36" },
        timeoutMs,
        maxRedirects: 5,
        maxBytes: MAX_PLAYLIST_BYTES,
      });
      if (!r.ok) { await r.cancel(); return ""; }
      return await r.text();
    } catch {
      return "";
    }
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

  function getCatalogDefs(langs, langCatalog, opts = {}) {
    const includeTv = opts && opts.includeTv !== false;
    const offSet = new Set((Array.isArray(opts && opts.offLtv) ? opts.offLtv : []).map(x => String(x || "").toLowerCase().trim()).filter(Boolean));
    const allowedCats = Array.isArray(opts && opts.ltvCats) && opts.ltvCats.length
      ? GENRES.filter(g => opts.ltvCats.some(c => String(c || "").toLowerCase() === g.toLowerCase()))
      : GENRES;
    const genreOpts = allowedCats.length ? allowedCats : GENRES;
    const base = includeTv ? getSupportedLangs(langs).filter(code => !offSet.has(code)).map(code => {
      const meta = langCatalog && langCatalog[code];
      const label = meta && meta.name ? (meta.name + " (" + code.toUpperCase() + ")") : code.toUpperCase();
      return {
        type: "tv",
        id: "lanettirr_tv_" + code,
        name: "Lanettirr Live TV · " + label,
        extra: [
          { name: "genre", options: genreOpts, isRequired: false },
          { name: "search", isRequired: false },
          { name: "skip", isRequired: false },
        ],
      };
    }) : [];
    if (includeTv && opts && opts.ltvAll && !offSet.has("all")) {
      base.push({
        type: "tv",
        id: "lanettirr_tv_all",
        name: "Lanettirr Live TV · All",
        extra: [
          { name: "genre", options: genreOpts, isRequired: false },
          { name: "search", isRequired: false },
          { name: "skip", isRequired: false },
        ],
      });
    }
    const ktPlatsOpt = Array.isArray(opts && opts.ktPlats) ? opts.ktPlats.map(x => String(x || "").toLowerCase().trim()).filter(Boolean) : [];
    const ktGenreOpts = ktPlatsOpt.length ? KT_GENRES.filter(g => ktPlatsOpt.includes(g.toLowerCase())) : KT_GENRES;
    const kt = [];
    if (opts && opts.kickTwitch && ktGenreOpts.length && !offSet.has("kt")) {
      const seenKtBase = new Set();
      const ktLangs = (Array.isArray(langs) && langs.length ? langs : ["en", "tr"]).map(x => String(x || "").toLowerCase().trim()).filter(Boolean);
      for (const code of ktLangs) {
        const base = toKickLang(code);
        if (!base || seenKtBase.has(base)) continue;
        seenKtBase.add(base);
        if (offSet.has("kt_" + code) || offSet.has("kt_" + base) || offSet.has("kt:" + code)) continue;
        const meta = langCatalog && langCatalog[code];
        const label = (meta && (meta.native || meta.name)) ? (code.toUpperCase() + " (" + (meta.native || meta.name) + ")") : code.toUpperCase();
        kt.push({
          type: "tv",
          id: "lanettirr_tv_kt_" + code,
          name: "Kick & Twitch · " + label,
          extra: [
            { name: "genre", options: ktGenreOpts, isRequired: false },
            { name: "search", isRequired: false },
            { name: "skip", isRequired: false },
          ],
        });
      }
      if (opts.ktAll && !offSet.has("kt_all") && !offSet.has("kt:all")) {
        kt.push({
          type: "tv",
          id: "lanettirr_tv_kt_all",
          name: "Kick & Twitch · All",
          extra: [
            { name: "genre", options: ktGenreOpts, isRequired: false },
            { name: "search", isRequired: false },
            { name: "skip", isRequired: false },
          ],
        });
      }
    }
    const custom = includeTv ? loadCustomM3uLists().map(m => ({
      type: "tv",
      id: "lanettirr_tv_m3u_" + m.id,
      name: "M3U · " + m.name,
      extra: [
        { name: "genre", options: GENRES, isRequired: false },
        { name: "search", isRequired: false },
        { name: "skip", isRequired: false },
      ],
    })) : [];
    return base.concat(kt, custom);
  }

  async function fetchKickLiveForLang(langCode) {
    const isAll = String(langCode || "").toLowerCase().trim() === "all";
    const base = isAll ? "all" : toKickLang(langCode);
    if (!base) return [];
    const reqPath = isAll
      ? "/api/v1/livestreams?limit=100&sort=viewer_count_desc"
      : ("/api/v1/livestreams?language=" + encodeURIComponent(base) + "&limit=100&sort=viewer_count_desc");
    const j = await h2GetJson("https://web.kick.com", reqPath, 6500, safeCurlOverride ? { safeCurlBuffer: safeCurlOverride } : undefined);
    const rows = (j && j.data && Array.isArray(j.data.livestreams)) ? j.data.livestreams : [];
    const out = [];
    for (const item of rows) {
      const slugRaw = String(item && item.channel && item.channel.slug || "").trim().toLowerCase();
      if (!slugRaw || !/^[a-z0-9_-]+$/i.test(slugRaw)) continue;
      const name = String(item.channel.username || slugRaw).trim();
      const slug = "kick_" + slugRaw;
      const thumb = (item.thumbnail && item.thumbnail.src && /^https?:\/\//i.test(item.thumbnail.src)) ? item.thumbnail.src : "";
      const avatar = (item.channel.profile_pic && /^https?:\/\//i.test(item.channel.profile_pic)) ? item.channel.profile_pic : "";
      out.push({
        id: "ltv:kt:" + slug,
        slug,
        ktPlatform: "Kick",
        ktHandle: slugRaw,
        ktLang: isAll ? (String(item.language || "all").toLowerCase() || "all") : base,
        lang: "kt",
        name,
        category: "Kick",
        viewers: Number(item.viewer_count) || 0,
        streamTitle: String(item.title || "").trim().slice(0, 120),
        game: String(item.category && item.category.name || "").trim(),
        logo: avatar || thumb || defaultPosterDataUri(name),
        poster: thumb || avatar || defaultPosterDataUri(name),
        live: true,
        curated: false,
        bestRes: 1080,
        streams: [],
      });
    }
    return out;
  }

  async function fetchTwitchLiveForLang(langCode) {
    const isAll = String(langCode || "").toLowerCase().trim() === "all";
    const twLang = isAll ? "" : toTwitchLang(langCode);
    if (!isAll && !twLang) return [];
    const out = [];
    const seen = new Set();
    let cursor = null;
    const MAX_PAGES = 1;
    const TARGET = 100;
    try {
      for (let page = 0; page < MAX_PAGES && out.length < TARGET; page++) {
        const r = await fetch(TWITCH_GQL_URL, {
          method: "POST",
          headers: {
            "Client-ID": TWITCH_CLIENT_ID,
            "Content-Type": "application/json",
            "User-Agent": KT_UA,
          },
          body: JSON.stringify(isAll
            ? {
                query: "query($after:Cursor){ streams(first:30, after:$after) { pageInfo { hasNextPage } edges { cursor node { title viewersCount broadcaster { login displayName profileImageURL(width:300) } game { name } previewImageURL(width:640,height:360) } } } }",
                variables: { after: cursor },
              }
            : {
                query: "query($lang:[Language!],$after:Cursor){ streams(first:30, after:$after, options:{broadcasterLanguages:$lang}) { pageInfo { hasNextPage } edges { cursor node { title viewersCount broadcaster { login displayName profileImageURL(width:300) } game { name } previewImageURL(width:640,height:360) } } } }",
                variables: { lang: [twLang], after: cursor },
              }),
          signal: AbortSignal.timeout(5500),
        });
        if (!r.ok) break;
        const gj = await r.json();
        const st = gj && gj.data && gj.data.streams;
        const edges = (st && Array.isArray(st.edges)) ? st.edges : [];
        if (!edges.length) break;
        let lastCursor = null;
        for (const edge of edges) {
          if (edge && edge.cursor) lastCursor = edge.cursor;
          const node = edge && edge.node;
          const login = String(node && node.broadcaster && node.broadcaster.login || "").trim().toLowerCase();
          if (!login || !/^[a-z0-9_]+$/i.test(login) || seen.has(login)) continue;
          seen.add(login);
          const name = String(node.broadcaster.displayName || login).trim();
          const slug = "twitch_" + login;
          const avatar = (node.broadcaster.profileImageURL && /^https?:\/\//i.test(node.broadcaster.profileImageURL)) ? node.broadcaster.profileImageURL : "";
          const prev = (node.previewImageURL && /^https?:\/\//i.test(node.previewImageURL))
            ? node.previewImageURL.replace("{width}", "640").replace("{height}", "360")
            : "";
          out.push({
            id: "ltv:kt:" + slug,
            slug,
            ktPlatform: "Twitch",
            ktHandle: login,
            ktLang: isAll ? "all" : twLang.toLowerCase(),
            lang: "kt",
            name,
            category: "Twitch",
            viewers: Number(node.viewersCount) || 0,
            streamTitle: String(node.title || "").trim().slice(0, 120),
            game: String(node.game && node.game.name || "").trim(),
            logo: avatar || prev || defaultPosterDataUri(name),
            poster: prev || avatar || defaultPosterDataUri(name),
            live: true,
            curated: false,
            bestRes: 1080,
            streams: [],
          });
          if (out.length >= TARGET) break;
        }
        if (!st || !st.pageInfo || !st.pageInfo.hasNextPage || !lastCursor || lastCursor === cursor) break;
        cursor = lastCursor;
      }
      return out;
    } catch {
      return out;
    }
  }

  async function getKickTwitchChannelsForLang(langCode) {
    const isAll = String(langCode || "").toLowerCase().trim() === "all";
    const base = isAll ? "all" : (toKickLang(langCode) || "tr");
    const cacheKey = "kt_" + base;
    const hit = langCache.get(cacheKey);
    if (hit && Date.now() - hit.t < (hit.ttl || KT_TTL_MS)) return hit.list;
    if (langInflight.has(cacheKey)) return langInflight.get(cacheKey);
    const prom = (async () => {
      const [kRes, tRes] = await Promise.allSettled([
        fetchKickLiveForLang(base),
        fetchTwitchLiveForLang(base),
      ]);
      const kList = kRes.status === "fulfilled" ? kRes.value : [];
      const tList = tRes.status === "fulfilled" ? tRes.value : [];
      const combined = kList.concat(tList).sort((a, b) => (b.viewers || 0) - (a.viewers || 0));
      langCache.set(cacheKey, { t: Date.now(), ttl: combined.length ? KT_TTL_MS : EMPTY_PLAYLIST_TTL_MS, list: combined });
      if (langCache.size > 60) langCache.delete(langCache.keys().next().value);
      return combined;
    })().finally(() => langInflight.delete(cacheKey));
    langInflight.set(cacheKey, prom);
    return prom;
  }

  async function resolveKickStreamUrl(handle) {
    const slug = String(handle || "").trim().toLowerCase();
    if (!slug || !/^[a-z0-9_-]+$/i.test(slug)) return null;
    const j = await h2GetJson("https://kick.com", "/api/v2/channels/" + encodeURIComponent(slug), 6000, safeCurlOverride ? { safeCurlBuffer: safeCurlOverride } : undefined);
    const url = j && typeof j.playback_url === "string" && /^https?:\/\//i.test(j.playback_url) ? j.playback_url : "";
    if (!url) return null;
    const variants = await parseHlsMasterVariants(url, "Kick Live", { "User-Agent": KT_UA }, pinnedFetchOverride ? { fetchImpl: pinnedFetchOverride } : undefined);
    if (variants.length) return variants;
    return {
      url,
      label: "Kick Live",
      res: 1080,
      curated: false,
      https: true,
      not247: false,
      headers: { "User-Agent": KT_UA },
    };
  }

  async function resolveTwitchStreamUrl(login) {
    const handle = String(login || "").trim().toLowerCase();
    if (!handle || !/^[a-z0-9_]+$/i.test(handle)) return null;
    try {
      const tokRes = await fetch(TWITCH_GQL_URL, {
        method: "POST",
        headers: {
          "Client-ID": TWITCH_CLIENT_ID,
          "Content-Type": "application/json",
          "User-Agent": KT_UA,
        },
        body: JSON.stringify({
          query: "query($login:String!){ streamPlaybackAccessToken(channelName:$login, params:{platform:\"web\", playerBackend:\"mediaplayer\", playerType:\"site\"}) { value signature } }",
          variables: { login: handle },
        }),
        signal: AbortSignal.timeout(6000),
      });
      if (!tokRes.ok) return null;
      const tj = await tokRes.json();
      const tok = tj && tj.data && tj.data.streamPlaybackAccessToken;
      if (!tok || !tok.value || !tok.signature) return null;
      const hlsUrl = "https://usher.ttvnw.net/api/channel/hls/" + encodeURIComponent(handle) + ".m3u8?allow_source=true&fast_bread=true&sig=" + encodeURIComponent(tok.signature) + "&token=" + encodeURIComponent(tok.value);
      const variants = await parseHlsMasterVariants(hlsUrl, "Twitch Live", { "User-Agent": KT_UA }, pinnedFetchOverride ? { fetchImpl: pinnedFetchOverride } : undefined);
      if (variants.length) return variants;
      return {
        url: hlsUrl,
        label: "Twitch Live",
        res: 1080,
        curated: false,
        https: true,
        not247: false,
        headers: { "User-Agent": KT_UA },
      };
    } catch {
      return null;
    }
  }

  async function getKickTwitchUiIndex(langs) {
    const reqLangs = Array.isArray(langs) && langs.length
      ? [...new Set(langs.map(x => String(x || "").toLowerCase().trim()).filter(Boolean))]
      : ["tr", "en"];
    const byLang = {};
    const CONC = 6;
    let idx = 0;
    const workers = Array.from({ length: Math.min(CONC, reqLangs.length) }, async () => {
      while (idx < reqLangs.length) {
        const code = reqLangs[idx++];
        const list = await getKickTwitchChannelsForLang(code);
        byLang[code] = list.map(ch => ({
          key: "kt:" + ch.slug,
          slug: ch.slug,
          name: ch.name,
          platform: ch.category,
          viewers: ch.viewers || 0,
          game: ch.game || "",
          live: true,
        }));
      }
    });
    await Promise.all(workers);
    return byLang;
  }

  async function searchKickTwitchDirect(query, ktPlats) {
    const handle = String(query || "").toLowerCase().replace(/\s+/g, "").replace(/[^a-z0-9_-]/g, "");
    if (!handle || handle.length < 2 || handle.length > 40) return [];
    const allowSet = Array.isArray(ktPlats) && ktPlats.length ? new Set(ktPlats.map(x => String(x || "").toLowerCase())) : null;
    const wantKick = !allowSet || allowSet.has("kick");
    const wantTwitch = !allowSet || allowSet.has("twitch");
    const tasks = [];
    if (wantKick) {
      tasks.push((async () => {
        const j = await h2GetJson("https://kick.com", "/api/v2/channels/" + encodeURIComponent(handle), 4500, safeCurlOverride ? { safeCurlBuffer: safeCurlOverride } : undefined);
        if (!j || !j.livestream || !j.livestream.is_live) return null;
        const slugRaw = String(j.slug || handle).toLowerCase();
        const slug = "kick_" + slugRaw;
        const name = String((j.user && j.user.username) || j.slug || handle).trim();
        const avatar = (j.user && j.user.profile_pic && /^https?:\/\//i.test(j.user.profile_pic)) ? j.user.profile_pic : "";
        const thumb = (j.livestream.thumbnail && j.livestream.thumbnail.url && /^https?:\/\//i.test(j.livestream.thumbnail.url)) ? j.livestream.thumbnail.url : "";
        const game = (Array.isArray(j.livestream.categories) && j.livestream.categories[0] && j.livestream.categories[0].name) || "";
        return {
          id: "ltv:kt:" + slug,
          slug,
          ktPlatform: "Kick",
          ktHandle: slugRaw,
          ktLang: "tr",
          lang: "kt",
          name,
          category: "Kick",
          viewers: Number(j.livestream.viewer_count) || 0,
          streamTitle: String(j.livestream.session_title || "").trim().slice(0, 120),
          game: String(game).trim(),
          logo: avatar || thumb || defaultPosterDataUri(name),
          poster: thumb || avatar || defaultPosterDataUri(name),
          live: true,
          curated: false,
          bestRes: 1080,
          streams: [],
        };
      })().catch(() => null));
    }
    if (wantTwitch && /^[a-z0-9_]+$/i.test(handle)) {
      tasks.push((async () => {
        const r = await fetch(TWITCH_GQL_URL, {
          method: "POST",
          headers: { "Client-ID": TWITCH_CLIENT_ID, "Content-Type": "application/json", "User-Agent": KT_UA },
          body: JSON.stringify({
            query: "query($login:String!){ user(login:$login){ login displayName profileImageURL(width:300) stream { title viewersCount game { name } previewImageURL(width:640,height:360) } } }",
            variables: { login: handle },
          }),
          signal: AbortSignal.timeout(4500),
        });
        if (!r.ok) return null;
        const tj = await r.json();
        const u = tj && tj.data && tj.data.user;
        if (!u || !u.stream) return null;
        const login = String(u.login || handle).toLowerCase();
        const slug = "twitch_" + login;
        const name = String(u.displayName || login).trim();
        const avatar = (u.profileImageURL && /^https?:\/\//i.test(u.profileImageURL)) ? u.profileImageURL : "";
        const prev = (u.stream.previewImageURL && /^https?:\/\//i.test(u.stream.previewImageURL))
          ? u.stream.previewImageURL.replace("{width}", "640").replace("{height}", "360")
          : "";
        return {
          id: "ltv:kt:" + slug,
          slug,
          ktPlatform: "Twitch",
          ktHandle: login,
          ktLang: "tr",
          lang: "kt",
          name,
          category: "Twitch",
          viewers: Number(u.stream.viewersCount) || 0,
          streamTitle: String(u.stream.title || "").trim().slice(0, 120),
          game: String(u.stream.game && u.stream.game.name || "").trim(),
          logo: avatar || prev || defaultPosterDataUri(name),
          poster: prev || avatar || defaultPosterDataUri(name),
          live: true,
          curated: false,
          bestRes: 1080,
          streams: [],
        };
      })().catch(() => null));
    }
    const hits = (await Promise.all(tasks)).filter(Boolean);
    return hits;
  }

  async function getChannelsForLang(code) {
    const c = String(code || "").toLowerCase().trim();
    if (!c) return [];
    if (c.startsWith("m3u_")) return getChannelsForCustomM3u(c.slice(4));
    if (c === "kt") return getKickTwitchChannelsForLang("tr");
    if (c.startsWith("kt_")) return getKickTwitchChannelsForLang(c.slice(3));
    if (c === "all") {
      const src = loadSources();
      const seenIds = new Set();
      const out = [];
      for (const ch of (Array.isArray(src.curated) ? src.curated : [])) {
        if (!ch || ch.disabled === true) continue;
        const chLang = String(ch.lang || "").toLowerCase().trim();
        if (!chLang) continue;
        const slug = String(ch.id || normChannelKey(ch.name)).toLowerCase().replace(/[^a-z0-9_-]/g, "");
        if (!slug) continue;
        const id = "ltv:" + chLang + ":" + slug;
        if (seenIds.has(id)) continue;
        const streams = [];
        const seenUrls = new Set();
        for (const s of (Array.isArray(ch.streams) ? ch.streams : [])) {
          if (!s || !s.url || s.disabled === true || seenUrls.has(s.url)) continue;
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
        seenIds.add(id);
        out.push({
          id,
          slug,
          lang: chLang,
          name: String(ch.name || slug),
          category: GENRES.includes(ch.category) ? ch.category : normalizeCategory(ch.category, ch.name),
          logo: ch.logo || defaultPosterDataUri(ch.name),
          curated: true,
          bestRes: streams[0]?.res || 0,
          streams,
        });
      }
      for (const [k, v] of langCache.entries()) {
        if (!k || k === "all" || k.startsWith("kt") || k.startsWith("m3u_") || !v || !Array.isArray(v.list)) continue;
        for (const ch of v.list) {
          if (!ch || !ch.id || seenIds.has(ch.id)) continue;
          seenIds.add(ch.id);
          out.push(ch);
        }
      }
      return out.slice(0, MAX_CHANNELS_PER_LANG * 2);
    }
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
        if (ch.disabled === true) continue;
        const slug = String(ch.id || normChannelKey(ch.name)).toLowerCase().replace(/[^a-z0-9_-]/g, "");
        if (!slug) continue;
        const key = normChannelKey(ch.name) || slug;
        const streams = [];
        const seenUrls = new Set();
        for (const s of (Array.isArray(ch.streams) ? ch.streams : [])) {
          if (!s || !s.url || s.disabled === true || seenUrls.has(s.url)) continue;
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
          if (a.not247 !== b.not247) return a.not247 ? 1 : -1;
          if ((b.res || 0) !== (a.res || 0)) return (b.res || 0) - (a.res || 0);
          if (a.curated !== b.curated) return a.curated ? -1 : 1;
          if (a.https !== b.https) return a.https ? -1 : 1;
          return 0;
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
      if (langCache.size > 60) langCache.delete(langCache.keys().next().value);
      return finalList;
    })().finally(() => langInflight.delete(c));
    langInflight.set(c, prom);
    return prom;
  }

  function toMetaPreview(ch, origin) {
    const resTag = ch.bestRes ? (" · " + (ch.bestRes >= 2160 ? "4K" : ch.bestRes + "p")) : "";
    let desc;
    if (ch.lang === "kt") {
      const parts = [ch.category];
      if (ch.viewers) parts.push(formatViewerCount(ch.viewers) + " viewers");
      if (ch.game) parts.push(ch.game);
      if (ch.streamTitle) parts.push(ch.streamTitle);
      desc = parts.join(" · ");
    } else {
      desc = ch.category + " · Live TV (" + ch.lang.toUpperCase() + ")" + resTag;
    }
    const posterImg = (ch.lang !== "kt" && origin)
      ? (origin + "/api/livetv/thumb/" + encodeURIComponent(ch.lang) + "/" + encodeURIComponent(ch.slug) + ".jpg")
      : (ch.poster || ch.logo);
    return {
      id: ch.id, type: "tv", name: ch.name,
      poster: posterImg, posterShape: "landscape", background: posterImg, logo: ch.logo,
      description: desc,
      genres: [ch.category],
    };
  }

  async function getCatalogMetas(catalogId, extra = {}) {
    const m = String(catalogId || "").match(/^lanettirr_tv_([a-z0-9_]+)$/i);
    const code = m ? m[1].toLowerCase() : "tr";
    const isKt = code === "kt" || code.startsWith("kt_");
    const offSet = new Set((Array.isArray(extra.offLtv) ? extra.offLtv : []).map(x => String(x || "").toLowerCase().trim()).filter(Boolean));
    if (offSet.has(code) || (isKt && (offSet.has("kt") || offSet.has("kt:" + code.slice(3))))) return { metas: [] };
    let list = await getChannelsForLang(code);
    if (offSet.size) {
      list = list.filter(ch => !offSet.has(ch.lang + ":" + ch.slug) && !offSet.has(String(ch.id || "").toLowerCase()));
    }
    const ltvCats = Array.isArray(extra.ltvCats) ? extra.ltvCats.map(x => String(x || "").toLowerCase().trim()).filter(Boolean) : [];
    if (!isKt && ltvCats.length) {
      const catSet = new Set(ltvCats);
      list = list.filter(ch => catSet.has(String(ch.category || "").toLowerCase()));
    }
    const ktPlats = Array.isArray(extra.ktPlats) ? extra.ktPlats.map(x => String(x || "").toLowerCase().trim()).filter(Boolean) : [];
    if (isKt && ktPlats.length) {
      const platSet = new Set(ktPlats);
      list = list.filter(ch => platSet.has(String(ch.category || "").toLowerCase()));
    }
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
      if (isKt) {
        const directHits = await searchKickTwitchDirect(search, ktPlats);
        const seenIds = new Set(list.map(ch => ch.id));
        for (const dh of directHits) {
          if (!seenIds.has(dh.id) && !offSet.has("kt:" + dh.slug) && !offSet.has(dh.id.toLowerCase())) {
            seenIds.add(dh.id);
            list.unshift(dh);
          }
        }
      }
    }
    const orig = String(extra.origin || "").replace(/\/+$/, "");
    return { metas: list.slice(skip, skip + PAGE_SIZE).map(ch => toMetaPreview(ch, orig)) };
  }

  async function findChannelById(id) {
    const raw = String(id || "").trim();
    const m = raw.match(/^ltv:([a-z0-9_]+):([a-z0-9_-]+)$/i);
    if (!m) return null;
    const langPart = m[1].toLowerCase();
    const slug = m[2].toLowerCase();
    if (langPart === "kt") {
      for (const [k, v] of langCache.entries()) {
        if (!k.startsWith("kt_") || !v || !Array.isArray(v.list)) continue;
        const found = v.list.find(ch => ch.slug === slug || ch.id.toLowerCase() === raw.toLowerCase());
        if (found) return found;
      }
      const km = slug.match(/^(kick|twitch)_([a-z0-9_-]+)$/i);
      if (km) {
        const plat = km[1].toLowerCase() === "twitch" ? "Twitch" : "Kick";
        const handle = km[2].toLowerCase();
        return {
          id: "ltv:kt:" + slug,
          slug,
          ktPlatform: plat,
          ktHandle: handle,
          lang: "kt",
          name: handle,
          category: plat,
          logo: defaultPosterDataUri(handle),
          poster: defaultPosterDataUri(handle),
          curated: false,
          bestRes: 1080,
          streams: [],
        };
      }
      return null;
    }
    const list = await getChannelsForLang(langPart);
    return list.find(ch => ch.id.toLowerCase() === raw.toLowerCase() || ch.slug === slug) || null;
  }

  async function getChannelMeta(id) {
    const ch = await findChannelById(id);
    return { meta: ch ? toMetaPreview(ch) : null };
  }

  const deadUrlCache = new Map();
  const DEAD_URL_TTL_MS = 10 * 60 * 1000;
  const ytHlsCache = new Map();
  const YT_HLS_TTL_MS = 20 * 60 * 1000;
  const YT_ANDROID_UA = "com.google.android.youtube/20.10.38 (Linux; U; Android 14) gzip";
  const tmgrupHlsCache = new Map();
  const TMGRUP_TOKEN_URL = "https://securevideotoken.tmgrup.com.tr/webtv/secure";
  const TMGRUP_HLS_TTL_MS = 10 * 60 * 1000;
  const TRKVZ_SECURE_MAP = Object.freeze({
    "https://rnttwmjcin.turknet.ercdn.net/lcpmvefbyo/atv/atv.m3u8": {
      target: "https://trkvz-live.ercdn.net/atvhd/atvhd.m3u8",
      referer: "https://www.atv.com.tr/",
      slowPrefix: "https://rnttwmjcin.turknet.ercdn.net/lcpmvefbyo/atv/",
    },
  });

  async function resolveTmgrupSecureHls(cfg, resolveOpts = {}) {
    if (!cfg || !cfg.target) return "";
    const now = Date.now();
    const cached = tmgrupHlsCache.get(cfg.target);
    if (!resolveOpts.forceRefresh && cached && cached.until > now) return cached.url;
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 3500);
    try {
      const pinnedFetch = pinnedFetchOverride || await loadPinnedFetch();
      const apiUrl = TMGRUP_TOKEN_URL + "?url=" + encodeURIComponent(cfg.target);
      const r = await pinnedFetch(apiUrl, {
        headers: { "User-Agent": KT_UA, Referer: cfg.referer || "https://www.atv.com.tr/" },
        maxRedirects: 3,
        maxBytes: 16384,
        signal: ac.signal,
      });
      if (!r.ok) { await r.cancel(); return ""; }
      const data = await r.json();
      const signed = data && data.Success && typeof data.Url === "string" ? data.Url.trim() : "";
      if (!signed || !signed.toLowerCase().startsWith("https://trkvz-live.ercdn.net/")) return "";
      const parsed = new URL(signed);
      const expSec = Number(parsed.searchParams.get("e") || 0);
      const expMs = expSec > 0 ? expSec * 1000 : now + TMGRUP_HLS_TTL_MS;
      if (expMs <= now + 60 * 1000) return "";
      const ttl = Math.min(TMGRUP_HLS_TTL_MS, Math.max(60 * 1000, expMs - now - 5 * 60 * 1000));
      if (tmgrupHlsCache.size > 40) tmgrupHlsCache.delete(tmgrupHlsCache.keys().next().value);
      tmgrupHlsCache.set(cfg.target, { url: signed, until: now + ttl });
      return signed;
    } catch {
      return "";
    } finally {
      clearTimeout(timer);
    }
  }

  function isYouTubeLiveUrl(url) {
    return /^yt:\/\/|^https?:\/\/(?:www\.|m\.)?youtube\.com\//i.test(String(url || "").trim());
  }

  async function resolveYouTubeLiveHls(rawUrl, resolveOpts = {}) {
    const keyUrl = String(rawUrl || "").trim();
    const now = Date.now();
    const cached = ytHlsCache.get(keyUrl);
    if (!resolveOpts.forceRefresh && cached && cached.until > now) return cached.data;
    const pageUrl = keyUrl.startsWith("yt://")
      ? "https://www.youtube.com/" + keyUrl.slice(5).replace(/^\/+/, "")
      : keyUrl;
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 8000);
    try {
      const pinnedFetch = pinnedFetchOverride || await loadPinnedFetch();
      const r = await pinnedFetch(pageUrl, {
        headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36", Cookie: "CONSENT=YES+1" },
        maxRedirects: 5,
        maxBytes: 2 * 1024 * 1024,
        signal: ac.signal,
      });
      if (!r.ok) { await r.cancel(); return null; }
      const finalHost = (() => { try { return new URL(r.url).hostname.replace(/\.+$/, "").toLowerCase(); } catch { return ""; } })();
      if (!/(^|\.)youtube\.com$/i.test(finalHost)) { await r.cancel(); return null; }
      const html = await r.text();
      const apiKey = (html.match(/"INNERTUBE_API_KEY"\s*:\s*"([^"]+)"/) || [])[1];
      const videoId = (html.match(/rel="canonical"\s+href="https:\/\/www\.youtube\.com\/watch\?v=([a-zA-Z0-9_-]{11})"/) || [])[1]
        || (pageUrl.match(/[?&]v=([a-zA-Z0-9_-]{11})/) || [])[1]
        || (html.match(/"videoId":"([a-zA-Z0-9_-]{11})"/) || [])[1];
      if (!apiKey || !videoId) return null;
      const ir = await fetch("https://www.youtube.com/youtubei/v1/player?key=" + encodeURIComponent(apiKey) + "&prettyPrint=false", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": YT_ANDROID_UA,
          "X-YouTube-Client-Name": "3",
          "X-YouTube-Client-Version": "20.10.38",
        },
        body: JSON.stringify({
          videoId,
          context: { client: { clientName: "ANDROID", clientVersion: "20.10.38", androidSdkVersion: 34, hl: "tr", gl: "TR" } },
        }),
        signal: ac.signal,
      });
      if (!ir.ok) return null;
      const ij = await ir.json();
      const hls = ij && ij.streamingData && ij.streamingData.hlsManifestUrl;
      if (!hls) return null;
      let res = 1080;
      const variants = [];
      try {
        const hr = await pinnedFetch(String(hls), {
          headers: { "User-Agent": YT_ANDROID_UA },
          maxRedirects: 5,
          maxBytes: 2 * 1024 * 1024,
          signal: ac.signal,
        });
        if (hr.ok) {
          const htxt = await hr.text();
          const hasSplitAudio = /^#EXT-X-MEDIA:[^\r\n]*\bTYPE=AUDIO\b/im.test(htxt);
          const mlines = htxt.split(/\r?\n/).map(x => x.trim()).filter(Boolean);
          const byHeight = new Map();
          for (let i = 0; i < mlines.length; i++) {
            if (!mlines[i].startsWith("#EXT-X-STREAM-INF:")) continue;
            const rm = mlines[i].match(/RESOLUTION=\d+x(\d+)/i);
            const fm = mlines[i].match(/FRAME-RATE=([0-9]+(?:\.[0-9]+)?)/i);
            const bm = mlines[i].match(/(?:^|[:,])\s*BANDWIDTH=(\d+)/i) || mlines[i].match(/(?:^|[:,])\s*AVERAGE-BANDWIDTH=(\d+)/i);
            const nextUrl = mlines[i + 1];
            if (!rm || !nextUrl || nextUrl.startsWith("#")) continue;
            const h = parseInt(rm[1], 10);
            const fps = fm ? parseFloat(fm[1]) : 0;
            const bw = bm ? parseInt(bm[1], 10) : 0;
            const absUrl = new URL(nextUrl, String(hls)).toString();
            const prev = byHeight.get(h);
            if (!prev || fps > prev.fps || (fps === prev.fps && bw > prev.bw)) byHeight.set(h, { res: h, fps, bw, url: absUrl });
          }
          const heights = [...byHeight.keys()].sort((a, b) => b - a);
          if (heights.length) res = heights[0];
          if (!hasSplitAudio) {
            for (const h of heights) {
              if (h >= 360) variants.push(byHeight.get(h));
            }
            if (!variants.length && heights.length) variants.push(byHeight.get(heights[0]));
          }
        } else if (typeof hr.cancel === "function") {
          await hr.cancel();
        }
      } catch {}
      const data = { url: String(hls), res, variants, headers: { "User-Agent": YT_ANDROID_UA } };
      if (ytHlsCache.size > 100) ytHlsCache.delete(ytHlsCache.keys().next().value);
      ytHlsCache.set(keyUrl, { data, until: now + YT_HLS_TTL_MS });
      return data;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  async function probeStreamAlive(url, headers) {
    const now = Date.now();
    const hit = deadUrlCache.get(url);
    if (hit && hit.until > now) return hit;
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 3500);
    try {
      const pinnedFetch = pinnedFetchOverride || await loadPinnedFetch();
      const reqHdrs = Object.assign({ "User-Agent": "Mozilla/5.0", Accept: "*/*", Range: "bytes=0-2047" }, headers || {});
      const r = await pinnedFetch(url, { method: "GET", headers: reqHdrs, maxRedirects: 5, maxBytes: 262144, signal: ac.signal });
      let ok = r.status === 200 || r.status === 206;
      let hard = !ok && (r.status === 404 || r.status === 410 || r.status === 451);
      if (ok) {
        const ct = String(r.headers.get("content-type") || "").toLowerCase();
        if (ct.includes("text/html")) {
          await r.cancel();
          ok = false;
          hard = true;
        } else if (/\.m3u8(\?|$)/i.test(url) || ct.includes("mpegurl")) {
          const chunk = await r.text();
          ok = chunk.includes("#EXTM3U") || chunk.includes("#EXT-X-");
          if (!ok) hard = true;
        } else {
          await r.cancel();
        }
      } else {
        await r.cancel();
      }
      const prevFails = hit && !hit.ok ? (hit.fails || 0) : 0;
      const entry = { ok, hard, fails: ok ? 0 : prevFails + 1, until: now + (ok ? 5 * 60 * 1000 : DEAD_URL_TTL_MS) };
      if (deadUrlCache.size > 400) deadUrlCache.delete(deadUrlCache.keys().next().value);
      deadUrlCache.set(url, entry);
      return entry;
    } catch {
      const prevFails = hit && !hit.ok ? (hit.fails || 0) : 0;
      const entry = { ok: false, hard: false, fails: prevFails + 1, until: now + DEAD_URL_TTL_MS };
      if (deadUrlCache.size > 400) deadUrlCache.delete(deadUrlCache.keys().next().value);
      deadUrlCache.set(url, entry);
      return entry;
    } finally {
      clearTimeout(timer);
    }
  }

  function liveQualBucket(res) {
    const r = Number(res) || 0;
    if (r <= 0) return "unknown";
    if (r >= 2160) return "2160p";
    if (r >= 1440) return "1440p";
    if (r >= 1080) return "1080p";
    if (r >= 720) return "720p";
    return "480p";
  }

  function isLiveResAllowed(res, qualSet) {
    if (!qualSet || !qualSet.size) return true;
    const r = Number(res) || 0;
    if (r <= 0) return true;
    if (r === 576) return qualSet.has("480p") || qualSet.has("720p");
    return qualSet.has(liveQualBucket(r));
  }

  async function getChannelStreams(id, opts = {}) {
    const ch = await findChannelById(id);
    if (!ch) return { streams: [] };
    const forceRefresh = Boolean(opts && opts.forceRefresh);
    const resolvedStreams = [];
    const skipProbeUrls = new Set();
    const slowPrefixes = [];
    if (ch.lang === "kt" && ch.ktPlatform && ch.ktHandle) {
      const direct = ch.ktPlatform === "Twitch"
        ? await resolveTwitchStreamUrl(ch.ktHandle)
        : await resolveKickStreamUrl(ch.ktHandle);
      if (Array.isArray(direct)) resolvedStreams.push(...direct);
      else if (direct) resolvedStreams.push(direct);
    }
    for (const s of ch.streams) {
      const rawUrl = s && s.url ? String(s.url).trim() : "";
      const trkvzCfg = rawUrl ? TRKVZ_SECURE_MAP[rawUrl] : null;
      if (forceRefresh && rawUrl) {
        ytHlsCache.delete(rawUrl);
        deadUrlCache.delete(s.url);
        if (trkvzCfg) {
          const prevSigned = tmgrupHlsCache.get(trkvzCfg.target);
          if (prevSigned && prevSigned.url) deadUrlCache.delete(prevSigned.url);
          tmgrupHlsCache.delete(trkvzCfg.target);
        }
      }
      if (trkvzCfg) {
        const signed = await resolveTmgrupSecureHls(trkvzCfg, { forceRefresh });
        const signedProbe = signed
          ? ((opts && opts.skipProbe) ? { ok: true, hard: false, fails: 0 } : await probeStreamAlive(signed, s.headers))
          : { ok: false, hard: false, fails: 0 };
        if (signed && signedProbe.ok) {
          resolvedStreams.push(Object.assign({}, s, { url: signed }));
          skipProbeUrls.add(signed);
          resolvedStreams.push(Object.assign({}, s, { label: (s.label || ch.name) + " Backup" }));
          skipProbeUrls.add(rawUrl);
          if (trkvzCfg.slowPrefix) slowPrefixes.push(trkvzCfg.slowPrefix);
          continue;
        }
        if (signed) tmgrupHlsCache.delete(trkvzCfg.target);
      }
      if (isYouTubeLiveUrl(s.url)) {
        const yt = await resolveYouTubeLiveHls(s.url, { forceRefresh });
        if (yt && Array.isArray(yt.variants) && yt.variants.length) {
          for (const v of yt.variants) {
            resolvedStreams.push(Object.assign({}, s, {
              url: v.url,
              res: v.res,
              label: (s.label || ch.name) + " (" + v.res + "p)",
              headers: Object.assign({}, s.headers || {}, yt.headers || {}),
            }));
          }
        } else if (yt && yt.url) {
          resolvedStreams.push(Object.assign({}, s, { url: yt.url, res: yt.res || s.res || 1080, headers: Object.assign({}, s.headers || {}, yt.headers || {}) }));
        }
      } else {
        resolvedStreams.push(s);
      }
    }
    const dedupedStreams = slowPrefixes.length
      ? resolvedStreams.filter(s => s && (s.curated || !slowPrefixes.some(pfx => String(s.url || "").startsWith(pfx))))
      : resolvedStreams;
    const qualList = Array.isArray(opts && opts.quals) ? opts.quals.map(q => String(q || "").toLowerCase().trim()).filter(Boolean) : [];
    const qualSet = qualList.length ? new Set(qualList) : null;
    const qualFiltered = qualSet ? dedupedStreams.filter(s => isLiveResAllowed(s.res, qualSet)) : dedupedStreams;
    let activeStreams = qualFiltered;
    if (qualFiltered.length > 1) {
      const checks = await Promise.all(qualFiltered.slice(0, 8).map(async (s) => ({
        s,
        res: ((opts && opts.skipProbe) || skipProbeUrls.has(String(s.url || "").trim()))
          ? { ok: true, hard: false, fails: 0 }
          : await probeStreamAlive(s.url, s.headers),
      })));
      const alive = checks.filter(x => x.res.ok).map(x => x.s).concat(qualFiltered.slice(8));
      if (alive.length) activeStreams = alive;
    } else if (qualFiltered.length === 1) {
      const res = ((opts && opts.skipProbe) || skipProbeUrls.has(String(qualFiltered[0].url || "").trim()))
        ? { ok: true, hard: false, fails: 0 }
        : await probeStreamAlive(qualFiltered[0].url, qualFiltered[0].headers);
      if (!res.ok && (res.hard || res.fails >= 2)) activeStreams = [];
    }
    // Sort by quality direction (default desc), then reliability/curated preference
    const qualRule = Array.isArray(opts && opts.sortRules) ? opts.sortRules.find(r => r && r.k === "qual") : null;
    const qualAsc = Boolean(qualRule && qualRule.d === "asc");
    activeStreams = activeStreams.slice().sort((a, b) => {
      const ra = Number(a.res) || 0;
      const rb = Number(b.res) || 0;
      if (ra !== rb) return qualAsc ? (ra - rb) : (rb - ra);
      if (Boolean(a.not247) !== Boolean(b.not247)) return a.not247 ? 1 : -1;
      if (Boolean(a.curated) !== Boolean(b.curated)) return a.curated ? -1 : 1;
      if (Boolean(a.https) !== Boolean(b.https)) return a.https ? -1 : 1;
      return 0;
    });
    // Enforce user's per-quality stream limit (qlimMode / qlimAll / qlimMap) and hubLim
    const qlimMode = opts && opts.qlimMode === "per" ? "per" : "all";
    const qlimAll = (opts && Number.isInteger(opts.qlimAll) && opts.qlimAll > 0) ? opts.qlimAll : 0;
    const qlimMap = (opts && opts.qlimMap && typeof opts.qlimMap === "object") ? opts.qlimMap : null;
    if (qlimMode === "per" ? Boolean(qlimMap) : qlimAll > 0) {
      const bucketCounts = new Map();
      activeStreams = activeStreams.filter((s) => {
        const b = liveQualBucket(s.res);
        if (b === "unknown") return true;
        const lim = qlimMode === "per"
          ? (Number.isInteger(qlimMap[b]) && qlimMap[b] > 0 ? qlimMap[b] : 0)
          : qlimAll;
        if (lim <= 0) return true;
        const cnt = bucketCounts.get(b) || 0;
        if (cnt >= lim) return false;
        bucketCounts.set(b, cnt + 1);
        return true;
      });
    }
    if (opts && Number.isInteger(opts.hubLim) && opts.hubLim > 0 && activeStreams.length > opts.hubLim) {
      activeStreams = activeStreams.slice(0, opts.hubLim);
    }
    const seenLabels = new Map();
    const streams = activeStreams.map((s) => {
      const resTxt = s.res ? (s.res >= 2160 ? "4K" : s.res + "p") : "LIVE";
      const baseSrc = String(s.label || (s.curated ? (ch.name + " Official") : "Live TV")).trim();
      const cnt = (seenLabels.get(baseSrc) || 0) + 1;
      seenLabels.set(baseSrc, cnt);
      const srcName = cnt > 1 ? (baseSrc + " #" + cnt) : baseSrc;
      const metaParts = [ch.name];
      if (resTxt && resTxt !== "LIVE") metaParts.push(resTxt);
      if (ch.category) metaParts.push(ch.category);
      const hasHeaders = Boolean(s.headers && Object.keys(s.headers).length);
      const obj = {
        name: srcName,
        title: metaParts.join(" · ") + (s.not247 ? " [Not 24/7]" : " [LIVE]"),
        url: s.url,
        quality: resTxt,
        behaviorHints: { notWebReady: hasHeaders, bingeGroup: "lanettirr-livetv-" + ch.lang },
      };
      if (hasHeaders) {
        obj.headers = s.headers;
        obj.behaviorHints.proxyHeaders = { request: s.headers };
      }
      return obj;
    });
    return { streams };
  }

  async function resolveLiveStreamFresh(id, opts = {}) {
    const res = await getChannelStreams(id, Object.assign({}, opts, { forceRefresh: true }));
    return { streams: res.streams, fresh: true, refreshedAt: Date.now() };
  }

  function buildNuvioLiveTvJs(origin, prefix) {
    const base = origin + prefix + "/nuvio-repo/livetv";
    return [
      "function getCatalog(type, id, extra) {",
      "  return Promise.resolve().then(function() {",
      "    var q = '?type=' + encodeURIComponent(type || 'tv') + '&id=' + encodeURIComponent(id || '');",
      "    if (extra && extra.genre) q += '&genre=' + encodeURIComponent(extra.genre);",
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
      "    if (!/^ltv:/i.test(sid)) return [];",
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

  function getStats() {
    const src = loadSources();
    const playlistLangs = Object.keys(src.playlists).filter(k => Array.isArray(src.playlists[k]) && src.playlists[k].some(p => p && p.enabled !== false));
    return { curatedCount: src.curated.length, playlistLangs: playlistLangs.length, updatedAt: src.updatedAt || "" };
  }

  function getUiChannelIndex() {
    const src = loadSources();
    const byLang = {};
    for (const ch of (src.curated || [])) {
      if (!ch || ch.disabled === true) continue;
      const lang = String(ch.lang || "").toLowerCase().trim();
      if (!lang) continue;
      const slug = String(ch.id || normChannelKey(ch.name)).toLowerCase().replace(/[^a-z0-9_-]/g, "");
      if (!slug) continue;
      const activeCount = (Array.isArray(ch.streams) ? ch.streams : []).filter(s => s && s.url && s.disabled !== true).length;
      if (!activeCount) continue;
      if (!byLang[lang]) byLang[lang] = [];
      byLang[lang].push({
        key: lang + ":" + slug,
        slug,
        name: String(ch.name || slug),
        category: GENRES.includes(ch.category) ? ch.category : normalizeCategory(ch.category, ch.name),
        streams: activeCount,
      });
    }
    const playlistCounts = {};
    for (const [k, arr] of Object.entries(src.playlists || {})) {
      const cnt = Array.isArray(arr) ? arr.filter(p => p && p.enabled !== false && p.url).length : 0;
      if (cnt > 0) playlistCounts[k.toLowerCase()] = cnt;
    }
    return { byLang, playlistCounts };
  }

  const thumbCache = new Map();
  const thumbInflight = new Map();
  const THUMB_TTL_MS = 3 * 60 * 1000;
  const THUMB_FAIL_TTL_MS = 90 * 1000;
  const THUMB_MAX_CONC = 3;
  let thumbActive = 0;
  const thumbQueue = [];
  function runThumbSlot(fn) {
    return new Promise((resolve, reject) => {
      const next = () => {
        thumbActive++;
        Promise.resolve().then(fn).then(
          v => { thumbActive--; if (thumbQueue.length) thumbQueue.shift()(); resolve(v); },
          e => { thumbActive--; if (thumbQueue.length) thumbQueue.shift()(); reject(e); }
        );
      };
      if (thumbActive < THUMB_MAX_CONC) next();
      else thumbQueue.push(next);
    });
  }
  async function grabFfmpegFrame(streamUrl, headers) {
    let safeUrl = null;
    try {
      const { toPinnedFfmpegUrl } = await import("../unified/pinned-net.mjs");
      safeUrl = await toPinnedFfmpegUrl(String(streamUrl || "").trim());
    } catch {}
    if (!safeUrl) return null;
    return new Promise((resolve) => {
      const ffmpegBin = process.env.FFMPEG_PATH || "ffmpeg";
      const hdrLines = [];
      let safeUa = KT_UA;
      if (headers && typeof headers === "object") {
        for (const [k, v] of Object.entries(headers)) {
          if (!k || !v) continue;
          if (!/^[!#$%&'*+\-.^_\x60|~0-9a-z]+$/i.test(k)) continue;
          const cleanVal = String(v).replace(/[\r\n\0]+/g, " ").trim();
          if (!cleanVal) continue;
          const kl = k.toLowerCase();
          if (kl === "user-agent") { safeUa = cleanVal; continue; }
          if (kl === "host" || kl === "content-length" || kl === "connection") continue;
          hdrLines.push(k + ": " + cleanVal);
        }
      }
      const args = [
        "-hide_banner", "-loglevel", "error",
        "-protocol_whitelist", "http,https,tcp,tls,crypto",
        "-rw_timeout", "4000000",
        "-user_agent", safeUa,
        ...(hdrLines.length ? ["-headers", hdrLines.join("\r\n") + "\r\n"] : []),
        "-i", safeUrl,
        "-frames:v", "1",
        "-vf", "scale=640:-2",
        "-q:v", "5",
        "-f", "image2pipe",
        "-vcodec", "mjpeg",
        "pipe:1",
      ];
      execFile(ffmpegBin, args, { encoding: "buffer", timeout: 6500, maxBuffer: 2 * 1024 * 1024, windowsHide: true }, (err, stdout) => {
        if (!err && Buffer.isBuffer(stdout) && stdout.length > 2000 && stdout[0] === 0xff && stdout[1] === 0xd8) {
          resolve(stdout);
        } else {
          resolve(null);
        }
      });
    });
  }
  async function getChannelThumb(langCode, slug) {
    const l = String(langCode || "").toLowerCase().trim();
    const s = String(slug || "").toLowerCase().trim();
    if (!l || !s) return null;
    const ck = l + ":" + s;
    const hit = thumbCache.get(ck);
    if (hit && Date.now() - hit.t < hit.ttl) return hit.val;
    if (thumbInflight.has(ck)) return thumbInflight.get(ck);
    const prom = (async () => {
      const list = await getChannelsForLang(l);
      const ch = list.find(x => x.slug === s);
      if (!ch) return null;
      const fallback = ch.logo ? { redirect: ch.logo } : null;
      const streams = Array.isArray(ch.streams) ? ch.streams.filter(x => x && x.url && x.disabled !== true) : [];
      for (const st of streams) {
        const u = String(st.url || "");
        const ytM = u.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/)([a-zA-Z0-9_-]{11})/i);
        if (ytM) {
          try {
            const r = await fetch("https://i.ytimg.com/vi/" + ytM[1] + "/hqdefault_live.jpg", { signal: AbortSignal.timeout(4000) });
            if (r.ok) {
              const buf = Buffer.from(await r.arrayBuffer());
              if (buf.length > 2000) {
                const val = { buf, contentType: "image/jpeg" };
                if (thumbCache.size > 160) thumbCache.delete(thumbCache.keys().next().value);
                thumbCache.set(ck, { t: Date.now(), ttl: THUMB_TTL_MS, val });
                return val;
              }
            }
          } catch {}
        }
      }
      const directSt = streams.find(x => /^https?:\/\//i.test(String(x.url || "")) && !/youtube\.com|youtu\.be/i.test(String(x.url || "")));
      if (directSt) {
        const buf = await runThumbSlot(() => grabFfmpegFrame(directSt.url, directSt.headers));
        if (buf) {
          const val = { buf, contentType: "image/jpeg" };
          if (thumbCache.size > 160) thumbCache.delete(thumbCache.keys().next().value);
          thumbCache.set(ck, { t: Date.now(), ttl: THUMB_TTL_MS, val });
          return val;
        }
      }
      if (fallback) {
        if (thumbCache.size > 160) thumbCache.delete(thumbCache.keys().next().value);
        thumbCache.set(ck, { t: Date.now(), ttl: THUMB_FAIL_TTL_MS, val: fallback });
      }
      return fallback;
    })().finally(() => thumbInflight.delete(ck));
    thumbInflight.set(ck, prom);
    return prom;
  }

  return { GENRES, getSupportedLangs, getCatalogDefs, getChannelsForLang, getCatalogMetas, getChannelMeta, getChannelStreams, resolveLiveStreamFresh, parseHlsMasterVariants, getChannelThumb, buildNuvioLiveTvJs, getStats, getUiChannelIndex, getKickTwitchUiIndex, loadCustomM3uLists, saveCustomM3uLists, addCustomM3uList, removeCustomM3uList, getCustomM3uSummaries };
}

module.exports = { createLiveTvManager, parseM3u, normChannelKey, isPrivateIp, parseHlsMasterVariants, parseHlsMasterPlaylist, h2GetJson };
