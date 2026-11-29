"use strict";

const CATALOG_TTL_MS = 45 * 60 * 1000;
const IMDB_TTL_MS = 12 * 60 * 60 * 1000;
const TMDB_IMG = "https://image.tmdb.org/t/p/w500";
const TMDB_BG = "https://image.tmdb.org/t/p/w1280";

const TR_GENRE_MAP = {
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

const TR_CATALOG_ITEMS = [
  { key: "tr_movies", label: "Türk Filmleri", type: "movie", id: "lanettirr_tr_movies", name: "Lanettirr · Türk Filmleri", params: { with_original_language: "tr", sort_by: "popularity.desc" } },
  { key: "tr_series", label: "Türk Dizileri", type: "series", id: "lanettirr_tr_series", name: "Lanettirr · Türk Dizileri", params: { with_original_language: "tr", sort_by: "popularity.desc" } },
  { key: "tr_netflix", label: "Netflix TR", type: "both", idBase: "lanettirr_tr_netflix", name: "Lanettirr · Netflix TR", params: { watch_region: "TR", with_watch_providers: "8", sort_by: "popularity.desc" } },
  { key: "tr_disney", label: "Disney+ TR", type: "both", idBase: "lanettirr_tr_disney", name: "Lanettirr · Disney+ TR", params: { watch_region: "TR", with_watch_providers: "337", sort_by: "popularity.desc" } },
  { key: "tr_prime", label: "Prime Video TR", type: "both", idBase: "lanettirr_tr_prime", name: "Lanettirr · Prime Video TR", params: { watch_region: "TR", with_watch_providers: "119", sort_by: "popularity.desc" } },
  { key: "tr_max", label: "Max / BluTV", type: "both", idBase: "lanettirr_tr_max", name: "Lanettirr · Max / BluTV", params: { watch_region: "TR", with_watch_providers: "1899|341", sort_by: "popularity.desc" } },
  { key: "tr_apple", label: "Apple TV+ TR", type: "both", idBase: "lanettirr_tr_apple", name: "Lanettirr · Apple TV+ TR", params: { watch_region: "TR", with_watch_providers: "350", sort_by: "popularity.desc" } },
  { key: "tr_local", label: "Tabii / Gain / Exxen", type: "both", idBase: "lanettirr_tr_local", name: "Lanettirr · Tabii / Gain / Exxen", params: { watch_region: "TR", with_watch_providers: "1902|1791|1793", sort_by: "popularity.desc" } }
];

const DEFAULT_TR_CATALOG_KEYS = TR_CATALOG_ITEMS.map(x => x.key);

function createTrCatalogManager(opts = {}) {
  const tmdbKeys = (Array.isArray(opts.tmdbKeys) ? opts.tmdbKeys : []).filter(Boolean);
  const catalogCache = new Map();
  const imdbCache = new Map();

  async function tmdbFetchJson(endpoint, paramsObj) {
    for (const key of tmdbKeys) {
      try {
        const qs = new URLSearchParams(Object.assign({ api_key: key, language: "tr-TR" }, paramsObj || {}));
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
    if (hit && Date.now() - hit.t < IMDB_TTL_MS) return hit.v;
    const j = await tmdbFetchJson("/" + tmdbType + "/" + tmdbId + "/external_ids", {});
    const imdb = (j && typeof j.imdb_id === "string" && /^tt\d+$/.test(j.imdb_id)) ? j.imdb_id : null;
    if (imdbCache.size > 2000) imdbCache.delete(imdbCache.keys().next().value);
    imdbCache.set(ck, { t: Date.now(), v: imdb });
    return imdb;
  }

  function getCatalogDefs(selectedKeys) {
    const activeSet = (Array.isArray(selectedKeys) && selectedKeys.length)
      ? new Set(selectedKeys)
      : new Set(DEFAULT_TR_CATALOG_KEYS);
    const defs = [];
    for (const item of TR_CATALOG_ITEMS) {
      if (!activeSet.has(item.key)) continue;
      const types = item.type === "both" ? ["movie", "series"] : [item.type];
      for (const tp of types) {
        const id = item.id || (item.idBase + "_" + tp);
        const suffix = item.type === "both" ? (tp === "movie" ? " (Film)" : " (Dizi)") : "";
        defs.push({
          type: tp,
          id,
          name: item.name + suffix,
          extra: [
            { name: "genre", options: Object.keys(TR_GENRE_MAP[tp]), isRequired: false },
            { name: "search", isRequired: false },
            { name: "skip", isRequired: false }
          ]
        });
      }
    }
    return defs;
  }

  function findItemByCatalogId(catId, type) {
    const cid = String(catId || "").trim();
    for (const item of TR_CATALOG_ITEMS) {
      if (item.id && item.id === cid) return { item, type: item.type };
      if (item.idBase) {
        if (cid === item.idBase + "_movie") return { item, type: "movie" };
        if (cid === item.idBase + "_series") return { item, type: "series" };
      }
    }
    return null;
  }

  async function getCatalogMetas(catId, type, extra = {}) {
    const match = findItemByCatalogId(catId, type);
    if (!match) return { metas: [] };
    const mediaType = match.type;
    const tmdbType = mediaType === "series" ? "tv" : "movie";
    const skip = Math.max(0, parseInt(extra.skip || "0", 10) || 0);
    const page = Math.floor(skip / 20) + 1;
    const genre = String(extra.genre || "").trim();
    const search = String(extra.search || "").trim();

    const cacheKey = [catId, mediaType, page, genre, search.toLowerCase()].join("|");
    const hit = catalogCache.get(cacheKey);
    if (hit && Date.now() - hit.t < CATALOG_TTL_MS) return hit.data;

    let data = null;
    if (search) {
      data = await tmdbFetchJson("/search/" + tmdbType, { query: search, page: String(page), include_adult: "false" });
    } else {
      const params = Object.assign({ page: String(page), include_adult: "false" }, match.item.params);
      const gid = genre && TR_GENRE_MAP[mediaType][genre];
      if (gid) params.with_genres = String(gid);
      data = await tmdbFetchJson("/discover/" + tmdbType, params);
    }

    const rawList = Array.isArray(data && data.results) ? data.results.slice(0, 20) : [];
    // Resolve IMDb IDs concurrently (capped at 6) so clicks directly trigger Lanettirr streams
    const metas = new Array(rawList.length);
    let cursor = 0;
    const workers = Array.from({ length: Math.min(6, rawList.length) }, async () => {
      while (cursor < rawList.length) {
        const idx = cursor++;
        const it = rawList[idx];
        if (!it || !it.id) continue;
        const imdb = await resolveImdbId(tmdbType, it.id);
        const title = it.title || it.name || it.original_title || it.original_name || "Bilinmeyen";
        const rel = String(it.release_date || it.first_air_date || "");
        const year = rel.length >= 4 ? rel.slice(0, 4) : "";
        metas[idx] = {
          id: imdb || ("tmdb:" + it.id),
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
    catalogCache.set(cacheKey, { t: Date.now(), data: out });
    return out;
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
      "if (typeof module !== 'undefined' && module.exports) module.exports = { getCatalog: getCatalog };",
      "if (typeof globalThis !== 'undefined') globalThis.getCatalog = getCatalog;"
    ].join("\n");
  }

  return { TR_CATALOG_ITEMS, DEFAULT_TR_CATALOG_KEYS, getCatalogDefs, getCatalogMetas, buildNuvioTrCatalogJs };
}

module.exports = { createTrCatalogManager, TR_CATALOG_ITEMS, DEFAULT_TR_CATALOG_KEYS };
