"use strict";

const CATALOG_TTL_MS = 45 * 60 * 1000;
const WATCH_NEXT_TTL_MS = 5 * 60 * 1000;
const IMDB_TTL_MS = 12 * 60 * 60 * 1000;
const NEGATIVE_TTL_MS = 30 * 1000;
const TMDB_IMG = "https://image.tmdb.org/t/p/w500";
const TMDB_BG = "https://image.tmdb.org/t/p/w1280";
function metahubLogoUrl(imdbId) {
  const raw = String(imdbId || "").trim().toLowerCase();
  return /^tt\d+$/.test(raw) ? ("https://images.metahub.space/logo/medium/" + raw + "/img") : undefined;
}
function pickTmdbLogo(images, prefLang) {
  const list = images && Array.isArray(images.logos) ? images.logos : [];
  if (!list.length) return undefined;
  const pref = String(prefLang || "").toLowerCase().slice(0, 2);
  const pngs = list.filter(x => x && typeof x.file_path === "string" && x.file_path && !/\.svg$/i.test(x.file_path));
  const pool = pngs.length ? pngs : list.filter(x => x && typeof x.file_path === "string" && x.file_path);
  if (!pool.length) return undefined;
  const langRank = (iso) => {
    const l = iso ? String(iso).toLowerCase().slice(0, 2) : "";
    if (pref && l === pref) return 0;
    if (l === "en") return 1;
    if (!l) return 2;
    return 3;
  };
  const sorted = pool.slice().sort((a, b) => {
    const la = langRank(a.iso_639_1), lb = langRank(b.iso_639_1);
    if (la !== lb) return la - lb;
    const va = Number(a.vote_average) || 0, vb = Number(b.vote_average) || 0;
    if (vb !== va) return vb - va;
    const ca = Number(a.vote_count) || 0, cb = Number(b.vote_count) || 0;
    if (cb !== ca) return cb - ca;
    return (Number(b.width) || 0) - (Number(a.width) || 0);
  });
  return TMDB_IMG + sorted[0].file_path;
}
const RPDB_KEY_RE = /^[A-Za-z0-9_-]{4,64}$/;

function sanitizeRpdbKey(raw) {
  const s = String(raw || "").trim();
  if (!s || !RPDB_KEY_RE.test(s)) return "";
  return s;
}

function buildRpdbPosterUrl(rpdbKey, info) {
  const key = sanitizeRpdbKey(rpdbKey);
  if (!key || !info) return "";
  const rawId = String(info.imdb_id || info.imdbId || info.id || "").trim();
  if (/^tt\d+$/i.test(rawId)) {
    return "https://api.ratingposterdb.com/" + key + "/imdb/poster-default/" + rawId.toLowerCase() + ".jpg?fallback=true";
  }
  let tmdbId = String(info.tmdbId || "").trim();
  if (!tmdbId && /^tmdb:\d+$/i.test(rawId)) tmdbId = rawId.slice(5);
  if (/^\d+$/.test(tmdbId)) {
    const kind = (String(info.type || "").toLowerCase() === "series" || String(info.type || "").toLowerCase() === "tv") ? "series" : "movie";
    return "https://api.ratingposterdb.com/" + key + "/tmdb/poster-default/" + kind + "-" + tmdbId + ".jpg?fallback=true";
  }
  return "";
}

function applyRpdbToMetaObj(meta, rpdbKey) {
  const key = sanitizeRpdbKey(rpdbKey);
  if (!key || !meta || typeof meta !== "object") return meta;
  const url = buildRpdbPosterUrl(key, meta);
  if (!url) return meta;
  return Object.assign({}, meta, { poster: url });
}

function applyRpdbToMetasResult(result, rpdbKey) {
  const key = sanitizeRpdbKey(rpdbKey);
  if (!key || !result || !Array.isArray(result.metas)) return result;
  return Object.assign({}, result, {
    metas: result.metas.map((m) => applyRpdbToMetaObj(m, key))
  });
}

function buildCollectionsJson(opts = {}) {
  const langs = Array.isArray(opts.langs) ? opts.langs : (opts.langs ? [opts.langs] : ["en"]);
  const loc = resolveLocale(langs);
  const isTr = loc.langKey === "tr";
  const reg = loc.region || "US";
  const mkDiscover = (title, mediaType, sortBy, filters) => ({
    title,
    provider: "tmdb",
    mediaType,
    tmdbSourceType: "DISCOVER",
    sortBy,
    tmdbId: null,
    filters: filters || {}
  });
  const mkFolder = (id, title, coverEmoji, sources) => ({
    id,
    title,
    tileShape: "POSTER",
    hideTitle: false,
    coverEmoji,
    sources,
    catalogSources: []
  });

  const discoverFolders = [
    mkFolder("lanettirr_col_trending_movies", isTr ? "Trend Filmler" : "Trending Movies", "🔥", [
      mkDiscover(isTr ? "Trend Filmler" : "Trending Movies", "MOVIE", "popularity.desc", { "vote_count.gte": "100" })
    ]),
    mkFolder("lanettirr_col_trending_series", isTr ? "Trend Diziler" : "Trending Series", "📺", [
      mkDiscover(isTr ? "Trend Diziler" : "Trending Series", "TV", "popularity.desc", { "vote_count.gte": "80" })
    ]),
    mkFolder("lanettirr_col_new_releases", isTr ? "Yeni Çıkanlar" : "New Releases", "✨", [
      mkDiscover(isTr ? "Yeni Filmler" : "New Movies", "MOVIE", "primary_release_date.desc", { "vote_count.gte": "60" })
    ]),
    mkFolder("lanettirr_col_top_rated", isTr ? "En Yüksek Puanlılar" : "Top Rated", "⭐", [
      mkDiscover(isTr ? "En İyi Filmler" : "Top Movies", "MOVIE", "vote_average.desc", { "vote_count.gte": "800" }),
      mkDiscover(isTr ? "En İyi Diziler" : "Top Series", "TV", "vote_average.desc", { "vote_count.gte": "500" })
    ]),
    mkFolder("lanettirr_col_action_scifi", isTr ? "Aksiyon & Bilim Kurgu" : "Action & Sci-Fi", "🚀", [
      mkDiscover(isTr ? "Aksiyon & Bilim Kurgu" : "Action & Sci-Fi", "MOVIE", "popularity.desc", { with_genres: "28,878", "vote_count.gte": "150" })
    ])
  ];
  if (loc.origLang && loc.origLang !== "en") {
    discoverFolders.push(
      mkFolder("lanettirr_col_local_lang", isTr ? "Türk Yapımları" : ((loc.adj || loc.langKey.toUpperCase()) + " Picks"), "🎬", [
        mkDiscover(isTr ? "Türk Filmleri" : "Local Movies", "MOVIE", "popularity.desc", { with_original_language: loc.origLang, "vote_count.gte": "20" }),
        mkDiscover(isTr ? "Türk Dizileri" : "Local Series", "TV", "popularity.desc", { with_original_language: loc.origLang, "vote_count.gte": "15" })
      ])
    );
  } else {
    discoverFolders.push(
      mkFolder("lanettirr_col_animation", "Animation & Family", "🎨", [
        mkDiscover("Animation", "MOVIE", "popularity.desc", { with_genres: "16", "vote_count.gte": "150" })
      ])
    );
  }

  const platSpecs = [
    { id: "netflix", title: "Netflix", emoji: "🟥", prov: "8" },
    { id: "disney", title: "Disney+", emoji: "🏰", prov: "337" },
    { id: "prime", title: "Prime Video", emoji: "📦", prov: "119|9" },
    { id: "max", title: loc.maxName || "Max", emoji: "🟣", prov: loc.maxProv || "1899" },
    { id: "apple", title: "Apple TV+", emoji: "🍏", prov: "350" },
  ];
  if (loc.localProv && loc.localName) {
    platSpecs.push({ id: "local", title: loc.localName, emoji: "📡", prov: loc.localProv });
  }
  const platformFolders = platSpecs.map((ps) =>
    mkFolder("lanettirr_col_plat_" + ps.id, ps.title, ps.emoji, [
      mkDiscover(ps.title + (isTr ? " Filmler" : " Movies"), "MOVIE", "popularity.desc", { with_watch_providers: ps.prov, watch_region: reg }),
      mkDiscover(ps.title + (isTr ? " Diziler" : " Series"), "TV", "popularity.desc", { with_watch_providers: ps.prov, watch_region: reg })
    ])
  );

  return [
    { id: "lanettirr_discover", title: isTr ? "Lanettirr · Keşfet" : "Lanettirr · Discover", folders: discoverFolders },
    { id: "lanettirr_platforms", title: isTr ? "Lanettirr · Platformlar" : "Lanettirr · Platforms", folders: platformFolders }
  ];
}

const GENRE_MAP_TR = {
  movie: {
    "Aksiyon": 28, "Macera": 12, "Animasyon": 16, "Komedi": 35, "Suç": 80,
    "Belgesel": 99, "Dram": 18, "Aile": 10751, "Fantastik": 14, "Korku": 27,
    "Romantik": 10749, "Bilim Kurgu": 878, "Gerilim": 53
  },
  series: {
    "Aksiyon": 10759, "Animasyon": 16, "Komedi": 35, "Suç": 80,
    "Belgesel": 99, "Dram": 18, "Aile": 10751, "Gizem": 9648,
    "Bilim Kurgu": 10765
  }
};

const GENRE_MAP_EN = {
  movie: {
    "Action": 28, "Adventure": 12, "Animation": 16, "Comedy": 35, "Crime": 80,
    "Documentary": 99, "Drama": 18, "Family": 10751, "Fantasy": 14, "Horror": 27,
    "Romance": 10749, "Sci-Fi": 878, "Thriller": 53
  },
  series: {
    "Action": 10759, "Animation": 16, "Comedy": 35, "Crime": 80,
    "Documentary": 99, "Drama": 18, "Family": 10751, "Mystery": 9648,
    "Sci-Fi": 10765
  }
};

const LANG_REGION_MAP = {
  tr:    { tmdbLang: "tr-TR", region: "TR", origLang: "tr", adj: "Türk", moviesLabel: "Türk Filmleri", seriesLabel: "Türk Dizileri", maxName: "Max / BluTV", maxProv: "1899|341", localName: "Tabii / Gain / Exxen", localProv: "1902|1791|1793" },
  en:    { tmdbLang: "en-US", region: "US", origLang: "en", adj: "English", localName: "Hulu / Peacock / Paramount+", localProv: "15|386|531" },
  de:    { tmdbLang: "de-DE", region: "DE", origLang: "de", adj: "German", localName: "RTL+ / Joyn", localProv: "298|304|421" },
  fr:    { tmdbLang: "fr-FR", region: "FR", origLang: "fr", adj: "French", localName: "Canal+ / France TV", localProv: "381|236" },
  fr_ca: { tmdbLang: "fr-CA", region: "CA", origLang: "fr", adj: "French", localName: "Crave / Paramount+", localProv: "230|531" },
  es:    { tmdbLang: "es-ES", region: "ES", origLang: "es", adj: "Spanish", localName: "Movistar+ / Filmin", localProv: "149|63" },
  es_es: { tmdbLang: "es-ES", region: "ES", origLang: "es", adj: "Spanish", localName: "Movistar+ / Filmin", localProv: "149|63" },
  es_la: { tmdbLang: "es-MX", region: "MX", origLang: "es", adj: "Spanish", localName: "ViX / Claro Video", localProv: "457|167" },
  it:    { tmdbLang: "it-IT", region: "IT", origLang: "it", adj: "Italian", localName: "NOW / Mediaset", localProv: "39|359" },
  pt:    { tmdbLang: "pt-PT", region: "PT", origLang: "pt", adj: "Portuguese", localName: "SkyShowtime / Filmin", localProv: "1773|63" },
  pt_br: { tmdbLang: "pt-BR", region: "BR", origLang: "pt", adj: "Brazilian", localName: "Globoplay / Claro", localProv: "307|167" },
  ru:    { tmdbLang: "ru-RU", region: "RU", origLang: "ru", adj: "Russian" },
  ar:    { tmdbLang: "ar-SA", region: "SA", origLang: "ar", adj: "Arabic", localName: "Shahid / OSN+", localProv: "1715|629" },
  ja:    { tmdbLang: "ja-JP", region: "JP", origLang: "ja", adj: "Japanese", localName: "U-NEXT / Hulu JP", localProv: "84|15" },
  ko:    { tmdbLang: "ko-KR", region: "KR", origLang: "ko", adj: "Korean", localName: "Watcha / Wavve", localProv: "97|356" },
  zh:    { tmdbLang: "zh-CN", region: "TW", origLang: "zh", adj: "Chinese" },
  zh_cn: { tmdbLang: "zh-CN", region: "HK", origLang: "zh", adj: "Chinese" },
  zh_tw: { tmdbLang: "zh-TW", region: "TW", origLang: "zh", adj: "Chinese" },
  yue:   { tmdbLang: "zh-HK", region: "HK", origLang: "cn", adj: "Cantonese" },
  hi:    { tmdbLang: "hi-IN", region: "IN", origLang: "hi", adj: "Hindi", localName: "JioHotstar / SonyLIV", localProv: "122|237" },
  id:    { tmdbLang: "id-ID", region: "ID", origLang: "id", adj: "Indonesian", localName: "Vidio / Viu", localProv: "489|158" },
  pl:    { tmdbLang: "pl-PL", region: "PL", origLang: "pl", adj: "Polish", localName: "Player / Canal+", localProv: "505|381" },
  nl:    { tmdbLang: "nl-NL", region: "NL", origLang: "nl", adj: "Dutch", localName: "Videoland / NPO", localProv: "72|360" },
  uk:    { tmdbLang: "uk-UA", region: "UA", origLang: "uk", adj: "Ukrainian" },
  vi:    { tmdbLang: "vi-VN", region: "VN", origLang: "vi", adj: "Vietnamese" },
  th:    { tmdbLang: "th-TH", region: "TH", origLang: "th", adj: "Thai", localName: "Viu / TrueID", localProv: "158" },
  fa:    { tmdbLang: "fa-IR", region: "TR", origLang: "fa", adj: "Persian" },
  el:    { tmdbLang: "el-GR", region: "GR", origLang: "el", adj: "Greek" },
  sv:    { tmdbLang: "sv-SE", region: "SE", origLang: "sv", adj: "Swedish", localName: "Viaplay / SVT", localProv: "76|493" },
  no:    { tmdbLang: "nb-NO", region: "NO", origLang: "no", adj: "Norwegian", localName: "Viaplay / NRK", localProv: "76|442" },
  da:    { tmdbLang: "da-DK", region: "DK", origLang: "da", adj: "Danish", localName: "Viaplay / DR", localProv: "76|620" },
  fi:    { tmdbLang: "fi-FI", region: "FI", origLang: "fi", adj: "Finnish", localName: "Viaplay / Yle", localProv: "76|323" },
  cs:    { tmdbLang: "cs-CZ", region: "CZ", origLang: "cs", adj: "Czech", localName: "Voyo / SkyShowtime", localProv: "627|1773" },
  ro:    { tmdbLang: "ro-RO", region: "RO", origLang: "ro", adj: "Romanian", localName: "Voyo / SkyShowtime", localProv: "627|1773" },
  hu:    { tmdbLang: "hu-HU", region: "HU", origLang: "hu", adj: "Hungarian", localName: "RTL+ / SkyShowtime", localProv: "1773" },
  ms:    { tmdbLang: "ms-MY", region: "MY", origLang: "ms", adj: "Malay", localName: "Viu / Sooka", localProv: "158" },
  tl:    { tmdbLang: "tl-PH", region: "PH", origLang: "tl", adj: "Filipino" },
  ur:    { tmdbLang: "ur-PK", region: "PK", origLang: "ur", adj: "Urdu" },
  bn:    { tmdbLang: "bn-IN", region: "IN", origLang: "bn", adj: "Bengali", localName: "JioHotstar / SonyLIV", localProv: "122|237" },
  pa:    { tmdbLang: "pa-IN", region: "IN", origLang: "pa", adj: "Punjabi", localName: "JioHotstar / SonyLIV", localProv: "122|237" },
  ta:    { tmdbLang: "ta-IN", region: "IN", origLang: "ta", adj: "Tamil", localName: "JioHotstar / SonyLIV", localProv: "122|237" },
  te:    { tmdbLang: "te-IN", region: "IN", origLang: "te", adj: "Telugu", localName: "JioHotstar / SonyLIV", localProv: "122|237" },
  mr:    { tmdbLang: "mr-IN", region: "IN", origLang: "mr", adj: "Marathi", localName: "JioHotstar / SonyLIV", localProv: "122|237" },
  gu:    { tmdbLang: "gu-IN", region: "IN", origLang: "gu", adj: "Gujarati", localName: "JioHotstar / SonyLIV", localProv: "122|237" },
  kn:    { tmdbLang: "kn-IN", region: "IN", origLang: "kn", adj: "Kannada", localName: "JioHotstar / SonyLIV", localProv: "122|237" },
  ml:    { tmdbLang: "ml-IN", region: "IN", origLang: "ml", adj: "Malayalam", localName: "JioHotstar / SonyLIV", localProv: "122|237" }
};

const DEFAULT_TR_CATALOG_KEYS = [
  "tr_trending", "tr_new", "tr_top"
];

function resolveLocale(langs) {
  const arr = Array.isArray(langs) ? langs : (typeof langs === "string" && langs ? [langs] : []);
  const first = String(arr[0] || "en").trim().toLowerCase().replace(/-/g, "_");
  const base = first.split("_")[0];
  const entry = LANG_REGION_MAP[first] || LANG_REGION_MAP[base] || LANG_REGION_MAP.en;
  return {
    langKey: LANG_REGION_MAP[first] ? first : (LANG_REGION_MAP[base] ? base : "en"),
    tmdbLang: entry.tmdbLang,
    region: entry.region,
    origLang: entry.origLang,
    adj: entry.adj || base.toUpperCase(),
    moviesLabel: entry.moviesLabel || ((entry.adj || base.toUpperCase()) + " Movies"),
    seriesLabel: entry.seriesLabel || ((entry.adj || base.toUpperCase()) + " Series"),
    maxName: entry.maxName || "Max",
    maxProv: entry.maxProv || "1899",
    localName: entry.localName || "Crunchyroll / MUBI",
    localProv: entry.localProv || "283|11"
  };
}

function buildItemsForLocale(loc) {
  const rg = loc.region;
  const pfx = "lanettirr_cat_" + loc.langKey + "_";
  return [
    { key: "tr_trending", slug: "trending", type: "both", idBase: pfx + "trending", name: "Lanettirr · " + (loc.langKey === "tr" ? "Trendler" : "Trending"), useTrending: true, params: { sort_by: "popularity.desc", "vote_count.gte": "50" }, seriesParams: { sort_by: "popularity.desc", without_genres: "10763,10767", "vote_count.gte": "50" } },
    { key: "tr_new", slug: "new", type: "both", idBase: pfx + "new", name: "Lanettirr · " + (loc.langKey === "tr" ? "Yeni Çıkanlar" : "New Releases"), isNewReleases: true, params: { sort_by: "popularity.desc", "vote_count.gte": "20" }, seriesParams: { sort_by: "popularity.desc", without_genres: "10763,10767", "vote_count.gte": "15" } },
    { key: "tr_top", slug: "top", type: "both", idBase: pfx + "top", name: "Lanettirr · " + (loc.langKey === "tr" ? "En Yüksek Puanlılar" : "Top Rated"), params: { sort_by: "vote_average.desc", "vote_count.gte": "500", "vote_average.gte": "7.5" }, seriesParams: { sort_by: "vote_average.desc", without_genres: "10763,10767", "vote_count.gte": "300", "vote_average.gte": "7.5" } },
    { key: "tr_watchnext", slug: "watchnext", type: "both", idBase: pfx + "watchnext", name: "Lanettirr · " + (loc.langKey === "tr" ? "Sıradaki Öneriler" : "Watch Next"), isWatchNext: true, params: { sort_by: "popularity.desc" } },
    { key: "tr_netflix", slug: "netflix", type: "both", idBase: pfx + "netflix", name: "Lanettirr · Netflix " + rg, params: { watch_region: rg, with_watch_providers: "8", with_watch_monetization_types: "flatrate", sort_by: "popularity.desc" }, seriesParams: { with_networks: "213", without_genres: "10763,10767", sort_by: "popularity.desc" } },
    { key: "tr_disney", slug: "disney", type: "both", idBase: pfx + "disney", name: "Lanettirr · Disney+ " + rg, params: { watch_region: rg, with_watch_providers: "337", with_watch_monetization_types: "flatrate", sort_by: "popularity.desc" }, seriesParams: { with_networks: "2739", without_genres: "10763,10767", sort_by: "popularity.desc" } },
    { key: "tr_prime", slug: "prime", type: "both", idBase: pfx + "prime", name: "Lanettirr · Prime Video " + rg, params: { watch_region: rg, with_watch_providers: "119|9", with_watch_monetization_types: "flatrate", sort_by: "popularity.desc" }, seriesParams: { with_networks: "1024", without_genres: "10763,10767", sort_by: "popularity.desc" } },
    { key: "tr_max", slug: "max", type: "both", idBase: pfx + "max", name: "Lanettirr · " + loc.maxName + (loc.langKey === "tr" ? "" : " " + rg), params: { watch_region: rg, with_watch_providers: loc.maxProv, with_watch_monetization_types: "flatrate", sort_by: "popularity.desc" }, seriesParams: { with_networks: "49|3186|6783", without_genres: "10763,10767", sort_by: "popularity.desc" } },
    { key: "tr_apple", slug: "apple", type: "both", idBase: pfx + "apple", name: "Lanettirr · Apple TV+ " + rg, params: { watch_region: rg, with_watch_providers: "350", with_watch_monetization_types: "flatrate", sort_by: "popularity.desc" }, seriesParams: { with_networks: "2552", without_genres: "10763,10767", sort_by: "popularity.desc" } },
    { key: "tr_local", slug: "local", type: "both", idBase: pfx + "local", name: "Lanettirr · " + loc.localName, params: { watch_region: rg, with_watch_providers: loc.localProv, with_watch_monetization_types: "flatrate", without_genres: "10763,10767", sort_by: "popularity.desc" } }
  ];
}

function resolveGenreId(mediaType, genreName) {
  if (!genreName) return null;
  const g = String(genreName).trim();
  return (GENRE_MAP_TR[mediaType] && GENRE_MAP_TR[mediaType][g]) ||
         (GENRE_MAP_EN[mediaType] && GENRE_MAP_EN[mediaType][g]) || null;
}

function createTrCatalogManager(opts = {}) {
  const tmdbKeys = (Array.isArray(opts.tmdbKeys) ? opts.tmdbKeys : []).filter(Boolean);
  const getWatchHistoryFn = typeof opts.getWatchHistory === "function" ? opts.getWatchHistory : null;
  const catalogCache = new Map();
  const catalogInflight = new Map();
  const imdbCache = new Map();
  const imdbInflight = new Map();
  const metaCache = new Map();
  const META_TTL_MS = 2 * 60 * 60 * 1000;
  const page1IdsByRow = new Map();
  const ROW_ORDER = ["tr_trending", "tr_new", "tr_top", "tr_watchnext", "tr_netflix", "tr_disney", "tr_prime", "tr_max", "tr_apple", "tr_local"];

  function todayYmd() {
    return new Date().toISOString().slice(0, 10);
  }
  function daysAgoYmd(days) {
    return new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
  }

  async function tmdbFetchJson(endpoint, paramsObj, tmdbLang) {
    for (const key of tmdbKeys) {
      try {
        const qs = new URLSearchParams(Object.assign({ api_key: key, language: tmdbLang || "en-US" }, paramsObj || {}));
        const url = "https://api.themoviedb.org/3" + endpoint + "?" + qs.toString();
        const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
        if (!r.ok) continue;
        return await r.json();
      } catch {}
    }
    return null;
  }

  async function resolveImdbId(tmdbType, tmdbId) {
    const ck = tmdbType + ":" + tmdbId;
    const hit = imdbCache.get(ck);
    if (hit && Date.now() - hit.t < (hit.ttl || IMDB_TTL_MS)) return hit.v;
    if (imdbInflight.has(ck)) return imdbInflight.get(ck);
    const prom = (async () => {
      const j = await tmdbFetchJson("/" + tmdbType + "/" + tmdbId + "/external_ids", {}, "en-US");
      if (!j) return null;
      const imdb = (j && typeof j.imdb_id === "string" && /^tt\d+$/.test(j.imdb_id)) ? j.imdb_id : null;
      if (imdbCache.size > 2000) imdbCache.delete(imdbCache.keys().next().value);
      imdbCache.set(ck, { t: Date.now(), ttl: imdb ? IMDB_TTL_MS : NEGATIVE_TTL_MS, v: imdb });
      return imdb;
    })().finally(() => {
      imdbInflight.delete(ck);
    });
    imdbInflight.set(ck, prom);
    return prom;
  }

  function getHubMeta(langs) {
    const loc = resolveLocale(langs);
    if (loc.langKey === "tr") {
      return {
        name: "Katalog · TR",
        description: "Trendler, Yeni Çıkanlar, En Yüksek Puanlılar ve Platform Katalogları (Netflix, Disney+, Prime, Max, Apple TV+, Tabii)",
        contentLanguage: ["tr"]
      };
    }
    return {
      name: "Catalogs · " + loc.region,
      description: loc.moviesLabel + ", " + loc.seriesLabel + " & Streaming Platforms (Netflix, Disney+, Prime, Max, Apple TV+, " + loc.localName + ")",
      contentLanguage: [loc.langKey]
    };
  }

  function getCatalogDefs(selectedKeys, langs, opts = {}) {
    const langMode = (opts && opts.langMode === "all") ? "all" : "single";
    const mergeTypes = Boolean(opts && opts.mergeTypes);
    const offCatSet = new Set((Array.isArray(opts && opts.offCat) ? opts.offCat : []).map(x => String(x || "").trim()).filter(Boolean));
    const targetLocales = [];
    const seenLoc = new Set();
    if (langMode === "all" && Array.isArray(langs) && langs.length) {
      for (const lc of langs) {
        const l = resolveLocale([lc]);
        if (!seenLoc.has(l.langKey)) {
          seenLoc.add(l.langKey);
          targetLocales.push(l);
          if (targetLocales.length >= 8) break;
        }
      }
    }
    if (!targetLocales.length) targetLocales.push(resolveLocale(langs));
    const multiLoc = targetLocales.length > 1;
    const defs = [];
    for (const loc of targetLocales) {
      const items = buildItemsForLocale(loc);
      const validKeys = new Set(items.map(x => x.key));
      const filteredSelected = Array.isArray(selectedKeys) ? selectedKeys.filter(k => validKeys.has(k)) : [];
      const activeSet = filteredSelected.length
        ? new Set(filteredSelected)
        : new Set(DEFAULT_TR_CATALOG_KEYS);
      const genreMap = loc.langKey === "tr" ? GENRE_MAP_TR : GENRE_MAP_EN;
      const locTag = multiLoc ? (" [" + loc.langKey.toUpperCase() + "]") : "";
      for (const item of items) {
        if (!activeSet.has(item.key)) continue;
        if (mergeTypes && item.type === "both" && item.idBase) {
          const mergedId = item.idBase + "_all";
          if (offCatSet.has(mergedId)) continue;
          defs.push({
            type: "movie",
            id: mergedId,
            name: item.name + locTag,
            extra: [
              { name: "genre", options: Object.keys(genreMap.movie), isRequired: false },
              { name: "search", isRequired: false },
              { name: "skip", isRequired: false }
            ]
          });
          continue;
        }
        const types = item.type === "both" ? ["movie", "series"] : [item.type];
        for (const tp of types) {
          const id = item.id || (item.idBase + "_" + tp);
          if (offCatSet.has(id)) continue;
          const suffix = item.type === "both"
            ? (loc.langKey === "tr" ? (tp === "movie" ? " (Film)" : " (Dizi)") : (tp === "movie" ? " (Movies)" : " (Series)"))
            : "";
          defs.push({
            type: tp,
            id,
            name: item.name + suffix + locTag,
            extra: [
              { name: "genre", options: Object.keys(genreMap[tp]), isRequired: false },
              { name: "search", isRequired: false },
              { name: "skip", isRequired: false }
            ]
          });
        }
      }
    }
    return defs;
  }

  function findItemByCatalogId(catId, type, fallbackLangs) {
    const cid = String(catId || "").trim();
    const normType = String(type || "").toLowerCase() === "tv" ? "series" : String(type || "").toLowerCase();
    const gm = cid.match(/^lanettirr_cat_([a-z]{2,3}(?:_[a-z]{2})?)_(.+)$/i);
    if (gm) {
      const loc = resolveLocale([gm[1].toLowerCase()]);
      const items = buildItemsForLocale(loc);
      for (const item of items) {
        if (item.id && item.id === cid) return { item, type: item.type, loc };
        if (item.idBase) {
          if (cid === item.idBase + "_movie") return { item, type: "movie", loc };
          if (cid === item.idBase + "_series" || cid === item.idBase + "_tv") return { item, type: "series", loc };
          if (cid === item.idBase + "_all") return { item, type: "both", loc };
        }
      }
    }
    const lm = cid.match(/^lanettirr_tr_(.+)$/i);
    if (lm) {
      const loc = resolveLocale(["tr"]);
      const items = buildItemsForLocale(loc);
      const rest = lm[1].toLowerCase();
      for (const item of items) {
        if (item.slug === rest && item.type !== "both") return { item, type: item.type, loc };
        if (item.type === "both") {
          if (rest === item.slug + "_movie") return { item, type: "movie", loc };
          if (rest === item.slug + "_series") return { item, type: "series", loc };
        }
      }
    }
    if (fallbackLangs) {
      const loc = resolveLocale(fallbackLangs);
      const items = buildItemsForLocale(loc);
      for (const item of items) {
        if (item.id && item.id === cid) return { item, type: item.type === "both" ? (normType === "series" ? "series" : "movie") : item.type, loc };
        if (item.idBase) {
          if (cid === item.idBase + "_movie") return { item, type: "movie", loc };
          if (cid === item.idBase + "_series" || cid === item.idBase + "_tv") return { item, type: "series", loc };
          if (cid === item.idBase + "_all") return { item, type: "both", loc };
        }
      }
    }
    return null;
  }

  async function getCatalogMetas(catId, type, extra = {}) {
    const match = findItemByCatalogId(catId, type, extra.langs);
    if (!match) return { metas: [] };
    if (match.type === "both" && match.item && match.item.idBase) {
      const skip = Math.max(0, parseInt(extra.skip || "0", 10) || 0);
      const halfSkip = Math.floor(skip / 2);
      const subExtra = Object.assign({}, extra, { skip: String(halfSkip) });
      const [mRes, sRes] = await Promise.all([
        getCatalogMetas(match.item.idBase + "_movie", "movie", subExtra).catch(() => ({ metas: [] })),
        getCatalogMetas(match.item.idBase + "_series", "series", subExtra).catch(() => ({ metas: [] }))
      ]);
      const mList = Array.isArray(mRes && mRes.metas) ? mRes.metas : [];
      const sList = Array.isArray(sRes && sRes.metas) ? sRes.metas : [];
      const merged = [];
      const seen = new Set();
      const maxLen = Math.max(mList.length, sList.length);
      for (let i = 0; i < maxLen && merged.length < 20; i++) {
        if (i < mList.length && mList[i] && !seen.has(mList[i].id)) { seen.add(mList[i].id); merged.push(mList[i]); }
        if (merged.length >= 20) break;
        if (i < sList.length && sList[i] && !seen.has(sList[i].id)) { seen.add(sList[i].id); merged.push(sList[i]); }
      }
      return { metas: merged };
    }
    const mediaType = match.type;
    const loc = match.loc;
    const tmdbType = mediaType === "series" ? "tv" : "movie";
    const skip = Math.max(0, parseInt(extra.skip || "0", 10) || 0);
    const rawPage = Math.floor(skip / 20) + 1;
    if (rawPage > 500) return { metas: [] };
    const page = Math.min(500, rawPage);
    const offsetInPage = skip % 20;
    const genre = String(extra.genre || "").trim();
    const search = String(extra.search || "").trim();

    let watchSeeds = [];
    let watchedAllSet = null;
    if (match.item.isWatchNext && !search) {
      const rawHist = Array.isArray(extra.watchHistory)
        ? extra.watchHistory
        : (getWatchHistoryFn ? getWatchHistoryFn(tmdbType) : []);
      const histIds = [];
      const seenHist = new Set();
      for (const h of (Array.isArray(rawHist) ? rawHist : [])) {
        const tid = Number(typeof h === "object" && h ? h.tmdbId : h);
        if (Number.isInteger(tid) && tid > 0 && !seenHist.has(tid)) {
          seenHist.add(tid);
          histIds.push(tid);
        }
      }
      watchSeeds = histIds.slice(0, 4);
      watchedAllSet = seenHist;
    }
    const wnSig = match.item.isWatchNext ? ("wn:" + watchSeeds.join(",")) : "";
    const cacheKey = [loc.langKey, catId, mediaType, page, genre, search.toLowerCase(), wnSig].join("|");
    const hit = catalogCache.get(cacheKey);
    if (hit && Date.now() - hit.t < (hit.ttl || CATALOG_TTL_MS)) {
      const slicedHit = offsetInPage ? { metas: hit.data.metas.slice(offsetInPage) } : hit.data;
      return extra.rpdbKey ? applyRpdbToMetasResult(slicedHit, extra.rpdbKey) : slicedHit;
    }

    let prom = catalogInflight.get(cacheKey);
    if (!prom) {
      prom = (async () => {
        let data = null;
        if (search) {
          data = await tmdbFetchJson("/search/" + tmdbType, { query: search, page: String(page), include_adult: "false" }, loc.tmdbLang);
        } else if (match.item.isWatchNext) {
          let seeds = watchSeeds.slice();
          let trendFallback = [];
          if (!seeds.length) {
            const trd = await tmdbFetchJson("/trending/" + tmdbType + "/week", { page: "1", include_adult: "false" }, loc.tmdbLang);
            trendFallback = Array.isArray(trd && trd.results) ? trd.results.filter(x => x && x.id) : [];
            seeds = trendFallback.slice(0, 2).map(x => Number(x.id)).filter(n => Number.isInteger(n) && n > 0);
          }
          const lists = await Promise.all(seeds.map(async (sid) => {
            let rec = await tmdbFetchJson("/" + tmdbType + "/" + sid + "/recommendations", { page: String(page), include_adult: "false" }, loc.tmdbLang);
            if (!rec || !Array.isArray(rec.results) || !rec.results.length) {
              rec = await tmdbFetchJson("/" + tmdbType + "/" + sid + "/similar", { page: String(page), include_adult: "false" }, loc.tmdbLang);
            }
            return Array.isArray(rec && rec.results) ? rec.results : [];
          }));
          const merged = [];
          const seenId = new Set(watchedAllSet || []);
          const gid = resolveGenreId(mediaType, genre);
          const cleanLists = lists.map(arr => arr.filter(it => it && it.id && !seenId.has(it.id) && (!gid || (Array.isArray(it.genre_ids) && it.genre_ids.includes(gid)))));
          const maxLen = cleanLists.reduce((m, a) => Math.max(m, a.length), 0);
          for (let i = 0; i < maxLen && merged.length < 20; i++) {
            for (const arr of cleanLists) {
              const it = arr[i];
              if (!it || !it.id || seenId.has(it.id)) continue;
              seenId.add(it.id);
              merged.push(it);
              if (merged.length >= 20) break;
            }
          }
          if (!merged.length && trendFallback.length) {
            for (const it of trendFallback) {
              if (!it || !it.id || seenId.has(it.id)) continue;
              if (gid && (!Array.isArray(it.genre_ids) || !it.genre_ids.includes(gid))) continue;
              seenId.add(it.id);
              merged.push(it);
              if (merged.length >= 20) break;
            }
          }
          data = { results: merged };
        } else if (match.item.useTrending && !genre) {
          data = await tmdbFetchJson("/trending/" + tmdbType + "/week", { page: String(page), include_adult: "false" }, loc.tmdbLang);
        } else {
          const baseParams = (mediaType === "series" && match.item.seriesParams) ? match.item.seriesParams : match.item.params;
          const params = Object.assign({ page: String(page), include_adult: "false" }, baseParams);
          if (mediaType === "movie") {
            params["primary_release_date.lte"] = todayYmd();
            if (match.item.isNewReleases) params["primary_release_date.gte"] = daysAgoYmd(120);
          } else {
            params["first_air_date.lte"] = todayYmd();
            if (match.item.isNewReleases) params["first_air_date.gte"] = daysAgoYmd(150);
            if (!params.without_genres) params.without_genres = "10763,10767";
          }
          const gid = resolveGenreId(mediaType, genre);
          if (gid) params.with_genres = String(gid);
          data = await tmdbFetchJson("/discover/" + tmdbType, params, loc.tmdbLang);
          if ((!data || !Array.isArray(data.results) || data.results.length < 5) && mediaType === "series" && match.item.seriesParams) {
            const fbParams = Object.assign({ page: String(page), include_adult: "false", "first_air_date.lte": todayYmd(), without_genres: "10763,10767" }, match.item.params);
            if (gid) fbParams.with_genres = String(gid);
            const fbData = await tmdbFetchJson("/discover/" + tmdbType, fbParams, loc.tmdbLang);
            if (fbData && Array.isArray(fbData.results) && fbData.results.length > ((data && data.results && data.results.length) || 0)) {
              data = fbData;
            }
          }
        }

        if (!data || !Array.isArray(data.results)) {
          return { metas: [] };
        }

        let rawList = Array.isArray(data && data.results) ? data.results.slice(0, 20) : [];
        if (!search && !genre && page === 1) {
          const rowIdx = ROW_ORDER.indexOf(match.item.key);
          const priorIds = new Set();
          if (rowIdx > 0) {
            for (let i = 0; i < rowIdx; i++) {
              const prevKey = loc.langKey + "|" + mediaType + "|" + ROW_ORDER[i];
              const prev = page1IdsByRow.get(prevKey);
              if (prev && Date.now() - prev.t < CATALOG_TTL_MS) {
                for (const tid of prev.ids) priorIds.add(tid);
              }
            }
          }
          if (priorIds.size) {
            const filtered = rawList.filter(it => it && it.id && !priorIds.has(it.id));
            if (filtered.length >= 6) rawList = filtered;
          }
          page1IdsByRow.set(loc.langKey + "|" + mediaType + "|" + match.item.key, {
            t: Date.now(),
            ids: new Set(rawList.map(it => it && it.id).filter(Boolean))
          });
          if (page1IdsByRow.size > 200) {
            page1IdsByRow.delete(page1IdsByRow.keys().next().value);
          }
        }
        const metas = new Array(rawList.length);
        let cursor = 0;
        const workers = Array.from({ length: Math.min(6, rawList.length) }, async () => {
          while (cursor < rawList.length) {
            const idx = cursor++;
            const it = rawList[idx];
            if (!it || !it.id) continue;
            const imdb = await resolveImdbId(tmdbType, it.id);
            const title = it.title || it.name || it.original_title || it.original_name || "Unknown";
            const rel = String(it.release_date || it.first_air_date || "");
            const year = rel.length >= 4 ? rel.slice(0, 4) : "";
            metas[idx] = {
              id: imdb || ("tmdb:" + it.id),
              tmdbId: it.id,
              type: mediaType,
              name: title,
              poster: it.poster_path ? (TMDB_IMG + it.poster_path) : undefined,
              background: it.backdrop_path ? (TMDB_BG + it.backdrop_path) : undefined,
              logo: metahubLogoUrl(imdb),
              description: it.overview || "",
              releaseInfo: year,
              imdbRating: it.vote_average ? Number(it.vote_average).toFixed(1) : undefined
            };
          }
        });
        await Promise.all(workers);
        const out = { metas: metas.filter(Boolean) };
        if (catalogCache.size > 150) catalogCache.delete(catalogCache.keys().next().value);
        catalogCache.set(cacheKey, { t: Date.now(), ttl: match.item.isWatchNext ? WATCH_NEXT_TTL_MS : CATALOG_TTL_MS, data: out });
        return out;
      })().finally(() => {
        catalogInflight.delete(cacheKey);
      });
      catalogInflight.set(cacheKey, prom);
    }
    const out = await prom;
    const sliced = offsetInPage ? { metas: out.metas.slice(offsetInPage) } : out;
    return extra.rpdbKey ? applyRpdbToMetasResult(sliced, extra.rpdbKey) : sliced;
  }

  async function getTitleMeta(type, rawId, langs, metaOpts = {}) {
    const mediaType = String(type || "movie").toLowerCase() === "series" ? "series" : "movie";
    const tmdbType = mediaType === "series" ? "tv" : "movie";
    const idStr = String(rawId || "").trim();
    if (!idStr) return { meta: null };
    const loc = resolveLocale(langs);
    const ck = [loc.langKey, mediaType, idStr.toLowerCase()].join("|");
    const hit = metaCache.get(ck);
    if (hit && Date.now() - hit.t < (hit.ttl || META_TTL_MS)) {
      return (metaOpts && metaOpts.rpdbKey && hit.data && hit.data.meta)
        ? { meta: applyRpdbToMetaObj(hit.data.meta, metaOpts.rpdbKey) }
        : hit.data;
    }

    let tmdbId = null;
    let imdbId = null;
    if (/^tmdb:\d+$/i.test(idStr)) {
      tmdbId = idStr.slice(5);
    } else if (/^\d+$/.test(idStr)) {
      tmdbId = idStr;
    } else if (/^tt\d+$/i.test(idStr)) {
      imdbId = idStr.toLowerCase();
      const found = await tmdbFetchJson("/find/" + imdbId, { external_source: "imdb_id" }, loc.tmdbLang);
      if (found) {
        const primary = tmdbType === "tv" ? found.tv_results : found.movie_results;
        const fallback = tmdbType === "tv" ? found.movie_results : found.tv_results;
        const pick = (Array.isArray(primary) && primary[0]) || (Array.isArray(fallback) && fallback[0]) || null;
        if (pick && pick.id) tmdbId = String(pick.id);
      }
    }
    if (!tmdbId) return { meta: null };

    const imgLangs = (loc.langKey && loc.langKey !== "en") ? (loc.langKey + ",en,null") : "en,null";
    let detail = await tmdbFetchJson("/" + tmdbType + "/" + tmdbId, { append_to_response: "credits,external_ids,videos,images", include_image_language: imgLangs }, loc.tmdbLang);
    if (!detail || !detail.id) {
      detail = await tmdbFetchJson("/" + tmdbType + "/" + tmdbId, { append_to_response: "credits,external_ids,videos,images", include_image_language: "en,null" }, "en-US");
    }
    if (!detail || !detail.id) return { meta: null };

    let overview = detail.overview || "";
    if (!overview && loc.tmdbLang !== "en-US") {
      const enDetail = await tmdbFetchJson("/" + tmdbType + "/" + tmdbId, {}, "en-US");
      if (enDetail && enDetail.overview) overview = enDetail.overview;
    }

    const extImdb = detail.external_ids && typeof detail.external_ids.imdb_id === "string" && /^tt\d+$/.test(detail.external_ids.imdb_id)
      ? detail.external_ids.imdb_id
      : (typeof detail.imdb_id === "string" && /^tt\d+$/.test(detail.imdb_id) ? detail.imdb_id : null);
    const finalImdb = imdbId || extImdb || null;
    const finalId = finalImdb || ("tmdb:" + detail.id);
    const title = detail.title || detail.name || detail.original_title || detail.original_name || "Unknown";
    const rel = String(detail.release_date || detail.first_air_date || "");
    const year = rel.length >= 4 ? rel.slice(0, 4) : "";
    const endRel = String(detail.last_air_date || "");
    const endYear = endRel.length >= 4 ? endRel.slice(0, 4) : "";
    const releaseInfo = mediaType === "series" && year
      ? (detail.status === "Ended" && endYear && endYear !== year ? (year + "-" + endYear) : (year + "-"))
      : year;
    const rt = Number(detail.runtime || (Array.isArray(detail.episode_run_time) && detail.episode_run_time[0]) || 0);
    const ytTrailer = Array.isArray(detail.videos && detail.videos.results)
      ? detail.videos.results.find((v) => v && v.site === "YouTube" && v.type === "Trailer" && v.key)
      : null;

    const meta = {
      id: finalId,
      tmdbId: Number(detail.id) || undefined,
      imdb_id: finalImdb || undefined,
      type: mediaType,
      name: title,
      poster: detail.poster_path ? (TMDB_IMG + detail.poster_path) : undefined,
      background: detail.backdrop_path ? (TMDB_BG + detail.backdrop_path) : undefined,
      logo: pickTmdbLogo(detail.images, loc.langKey) || metahubLogoUrl(finalImdb),
      description: overview,
      releaseInfo: releaseInfo || undefined,
      imdbRating: detail.vote_average ? Number(detail.vote_average).toFixed(1) : undefined,
      runtime: rt > 0 ? (rt + " min") : undefined,
      genres: Array.isArray(detail.genres) ? detail.genres.map((g) => g && g.name).filter(Boolean) : undefined,
      cast: Array.isArray(detail.credits && detail.credits.cast)
        ? detail.credits.cast.slice(0, 10).map((c) => c && c.name).filter(Boolean)
        : undefined,
      director: Array.isArray(detail.credits && detail.credits.crew)
        ? detail.credits.crew.filter((c) => c && c.job === "Director" && c.name).slice(0, 3).map((c) => c.name)
        : undefined,
      trailers: ytTrailer ? [{ source: ytTrailer.key, type: "Trailer" }] : undefined,
    };

    if (mediaType === "series" && Array.isArray(detail.seasons)) {
      const seasonNums = detail.seasons
        .filter((s) => s && Number(s.season_number) >= 1 && Number(s.episode_count || 0) > 0)
        .map((s) => Number(s.season_number))
        .slice(0, 30);
      const seasonData = new Array(seasonNums.length);
      let cur = 0;
      const workers = Array.from({ length: Math.min(6, seasonNums.length) }, async () => {
        while (cur < seasonNums.length) {
          const idx = cur++;
          const sn = seasonNums[idx];
          seasonData[idx] = await tmdbFetchJson("/tv/" + detail.id + "/season/" + sn, {}, loc.tmdbLang);
        }
      });
      await Promise.all(workers);
      const videos = [];
      for (const sd of seasonData) {
        if (!sd || !Array.isArray(sd.episodes)) continue;
        for (const ep of sd.episodes) {
          if (!ep || !Number.isFinite(Number(ep.season_number)) || !Number.isFinite(Number(ep.episode_number))) continue;
          const sn = Number(ep.season_number);
          const en = Number(ep.episode_number);
          videos.push({
            id: finalId + ":" + sn + ":" + en,
            title: ep.name || ("Episode " + en),
            season: sn,
            episode: en,
            released: ep.air_date ? (ep.air_date + "T00:00:00.000Z") : undefined,
            thumbnail: ep.still_path ? (TMDB_IMG + ep.still_path) : undefined,
            overview: ep.overview || "",
          });
        }
      }
      meta.videos = videos;
    }

    const out = { meta };
    if (metaCache.size > 300) metaCache.delete(metaCache.keys().next().value);
    metaCache.set(ck, { t: Date.now(), ttl: META_TTL_MS, data: out });
    return (metaOpts && metaOpts.rpdbKey) ? { meta: applyRpdbToMetaObj(meta, metaOpts.rpdbKey) } : out;
  }

  function buildNuvioTrCatalogJs(origin, prefix) {
    const base = origin + prefix + "/nuvio-repo/trcat";
    return [
      "function getCatalog(type, id, extra) {",
      "  return Promise.resolve().then(function() {",
      "    var q = '?type=' + encodeURIComponent(type || 'movie') + '&id=' + encodeURIComponent(id || '');",
      "    if (extra && extra.genre) q += '&genre=' + encodeURIComponent(extra.genre);",
      "    if (extra && extra.search) q += '&search=' + encodeURIComponent(extra.search);",
      "    if (extra && extra.skip) q += '&skip=' + encodeURIComponent(extra.skip);",
      "    return fetch(" + JSON.stringify(base + "/catalog") + " + q);",
      "  }).then(function(r) {",
      "    if (!r || !r.ok) return { metas: [] };",
      "    return r.json();",
      "  }).catch(function() { return { metas: [] }; });",
      "}",
      "function getStreams() { return Promise.resolve([]); }",
      "if (typeof module !== 'undefined' && module.exports) module.exports = { getCatalog: getCatalog, getStreams: getStreams };",
      "if (typeof globalThis !== 'undefined') { globalThis.getCatalog = getCatalog; globalThis.getStreams = getStreams; }",
      ""
    ].join("\n");
  }

  return {
    DEFAULT_TR_CATALOG_KEYS,
    resolveLocale,
    resolveImdbId,
    getHubMeta,
    getCatalogDefs,
    getCatalogMetas,
    getTitleMeta,
    buildNuvioTrCatalogJs,
    sanitizeRpdbKey,
    buildRpdbPosterUrl,
    applyRpdbToMetaObj,
    applyRpdbToMetasResult,
    buildCollectionsJson
  };
}

module.exports = {
  createTrCatalogManager,
  DEFAULT_TR_CATALOG_KEYS,
  resolveLocale,
  sanitizeRpdbKey,
  buildRpdbPosterUrl,
  applyRpdbToMetaObj,
  applyRpdbToMetasResult,
  buildCollectionsJson
};
