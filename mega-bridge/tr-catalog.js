"use strict";

const CATALOG_TTL_MS = 45 * 60 * 1000;
const IMDB_TTL_MS = 12 * 60 * 60 * 1000;
const NEGATIVE_TTL_MS = 30 * 1000;
const TMDB_IMG = "https://image.tmdb.org/t/p/w500";
const TMDB_BG = "https://image.tmdb.org/t/p/w1280";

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
  "tr_movies", "tr_series", "tr_netflix", "tr_disney", "tr_prime", "tr_max", "tr_apple", "tr_local"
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
    { key: "tr_movies", slug: "movies", type: "movie", id: pfx + "movies", name: "Lanettirr · " + loc.moviesLabel, params: { with_original_language: loc.origLang, sort_by: "popularity.desc" } },
    { key: "tr_series", slug: "series", type: "series", id: pfx + "series", name: "Lanettirr · " + loc.seriesLabel, params: { with_original_language: loc.origLang, sort_by: "popularity.desc" } },
    { key: "tr_netflix", slug: "netflix", type: "both", idBase: pfx + "netflix", name: "Lanettirr · Netflix " + rg, params: { watch_region: rg, with_watch_providers: "8", sort_by: "popularity.desc" } },
    { key: "tr_disney", slug: "disney", type: "both", idBase: pfx + "disney", name: "Lanettirr · Disney+ " + rg, params: { watch_region: rg, with_watch_providers: "337", sort_by: "popularity.desc" } },
    { key: "tr_prime", slug: "prime", type: "both", idBase: pfx + "prime", name: "Lanettirr · Prime Video " + rg, params: { watch_region: rg, with_watch_providers: "119", sort_by: "popularity.desc" } },
    { key: "tr_max", slug: "max", type: "both", idBase: pfx + "max", name: "Lanettirr · " + loc.maxName + (loc.langKey === "tr" ? "" : " " + rg), params: { watch_region: rg, with_watch_providers: loc.maxProv, sort_by: "popularity.desc" } },
    { key: "tr_apple", slug: "apple", type: "both", idBase: pfx + "apple", name: "Lanettirr · Apple TV+ " + rg, params: { watch_region: rg, with_watch_providers: "350", sort_by: "popularity.desc" } },
    { key: "tr_local", slug: "local", type: "both", idBase: pfx + "local", name: "Lanettirr · " + loc.localName, params: { watch_region: rg, with_watch_providers: loc.localProv, sort_by: "popularity.desc" } }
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
  const catalogCache = new Map();
  const imdbCache = new Map();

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
    const j = await tmdbFetchJson("/" + tmdbType + "/" + tmdbId + "/external_ids", {}, "en-US");
    if (!j) return null;
    const imdb = (j && typeof j.imdb_id === "string" && /^tt\d+$/.test(j.imdb_id)) ? j.imdb_id : null;
    if (imdbCache.size > 2000) imdbCache.delete(imdbCache.keys().next().value);
    imdbCache.set(ck, { t: Date.now(), ttl: imdb ? IMDB_TTL_MS : NEGATIVE_TTL_MS, v: imdb });
    return imdb;
  }

  function getHubMeta(langs) {
    const loc = resolveLocale(langs);
    if (loc.langKey === "tr") {
      return {
        name: "Katalog · TR",
        description: "Türk Filmleri, Türk Dizileri ve Platform Katalogları (Netflix, Disney+, Prime, Max, Apple TV+, Tabii)",
        contentLanguage: ["tr"]
      };
    }
    return {
      name: "Catalogs · " + loc.region,
      description: loc.moviesLabel + ", " + loc.seriesLabel + " & Streaming Platforms (Netflix, Disney+, Prime, Max, Apple TV+, " + loc.localName + ")",
      contentLanguage: [loc.langKey]
    };
  }

  function getCatalogDefs(selectedKeys, langs) {
    const loc = resolveLocale(langs);
    const items = buildItemsForLocale(loc);
    const activeSet = (Array.isArray(selectedKeys) && selectedKeys.length)
      ? new Set(selectedKeys)
      : new Set(DEFAULT_TR_CATALOG_KEYS);
    const genreMap = loc.langKey === "tr" ? GENRE_MAP_TR : GENRE_MAP_EN;
    const defs = [];
    for (const item of items) {
      if (!activeSet.has(item.key)) continue;
      const types = item.type === "both" ? ["movie", "series"] : [item.type];
      for (const tp of types) {
        const id = item.id || (item.idBase + "_" + tp);
        const suffix = item.type === "both"
          ? (loc.langKey === "tr" ? (tp === "movie" ? " (Film)" : " (Dizi)") : (tp === "movie" ? " (Movies)" : " (Series)"))
          : "";
        defs.push({
          type: tp,
          id,
          name: item.name + suffix,
          extra: [
            { name: "genre", options: Object.keys(genreMap[tp]), isRequired: false },
            { name: "search", isRequired: false },
            { name: "skip", isRequired: false }
          ]
        });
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
        }
      }
    }
    return null;
  }

  async function getCatalogMetas(catId, type, extra = {}) {
    const match = findItemByCatalogId(catId, type, extra.langs);
    if (!match) return { metas: [] };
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

    const cacheKey = [loc.langKey, catId, mediaType, page, genre, search.toLowerCase()].join("|");
    const hit = catalogCache.get(cacheKey);
    if (hit && Date.now() - hit.t < (hit.ttl || CATALOG_TTL_MS)) {
      return offsetInPage ? { metas: hit.data.metas.slice(offsetInPage) } : hit.data;
    }

    let data = null;
    if (search) {
      data = await tmdbFetchJson("/search/" + tmdbType, { query: search, page: String(page), include_adult: "false" }, loc.tmdbLang);
    } else {
      const params = Object.assign({ page: String(page), include_adult: "false" }, match.item.params);
      const gid = resolveGenreId(mediaType, genre);
      if (gid) params.with_genres = String(gid);
      data = await tmdbFetchJson("/discover/" + tmdbType, params, loc.tmdbLang);
    }

    if (!data || !Array.isArray(data.results)) {
      return { metas: [] };
    }

    const rawList = Array.isArray(data && data.results) ? data.results.slice(0, 20) : [];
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
          description: it.overview || "",
          releaseInfo: year,
          imdbRating: it.vote_average ? Number(it.vote_average).toFixed(1) : undefined
        };
      }
    });
    await Promise.all(workers);
    const out = { metas: metas.filter(Boolean) };
    if (catalogCache.size > 150) catalogCache.delete(catalogCache.keys().next().value);
    catalogCache.set(cacheKey, { t: Date.now(), ttl: CATALOG_TTL_MS, data: out });
    return offsetInPage ? { metas: out.metas.slice(offsetInPage) } : out;
  }

  function buildNuvioTrCatalogJs(origin, prefix) {
    const base = origin + prefix + "/nuvio-repo/trcat";
    return [
      "async function getCatalog(type, id, extra) {",
      "  try {",
      "    var q = '?type=' + encodeURIComponent(type || 'movie') + '&id=' + encodeURIComponent(id || '');",
      "    if (extra && extra.genre) q += '&genre=' + encodeURIComponent(extra.genre);",
      "    if (extra && extra.search) q += '&search=' + encodeURIComponent(extra.search);",
      "    if (extra && extra.skip) q += '&skip=' + encodeURIComponent(extra.skip);",
      "    var r = await fetch(" + JSON.stringify(base + "/catalog") + " + q);",
      "    if (!r.ok) return { metas: [] };",
      "    return await r.json();",
      "  } catch (e) { return { metas: [] }; }",
      "}",
      "async function getStreams() { return []; }",
      "if (typeof module !== 'undefined' && module.exports) module.exports = { getCatalog: getCatalog, getStreams: getStreams };",
      "if (typeof globalThis !== 'undefined') { globalThis.getCatalog = getCatalog; globalThis.getStreams = getStreams; }",
      ""
    ].join("\n");
  }

  return {
    DEFAULT_TR_CATALOG_KEYS,
    resolveLocale,
    getHubMeta,
    getCatalogDefs,
    getCatalogMetas,
    buildNuvioTrCatalogJs
  };
}

module.exports = { createTrCatalogManager, DEFAULT_TR_CATALOG_KEYS, resolveLocale };
