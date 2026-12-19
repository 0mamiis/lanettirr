"use strict";

const TOR_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36";
const TOR_CACHE_TTL_MS = 5 * 60 * 1000;
const TOR_EMPTY_TTL_MS = 30 * 1000;

const DEFAULT_TRACKERS = [
  "udp://tracker.opentrackr.org:1337/announce",
  "udp://open.stealth.si:80/announce",
  "udp://tracker.torrent.eu.org:451/announce",
  "udp://tracker.dler.org:6969/announce",
  "udp://open.demonii.com:1337/announce",
  "udp://exodus.desync.com:6969/announce",
];

const SUPREME_CFG_B64 = "eyJwcm92aWRlcnMiOlsidG9ycmVudGlvIiwidG9ycmVudHNkYiIsInBpcGUiLCJtZXRlb3IiLCJtZWRpYWZ1c2lvbiIsImV6dHYiLCJ0cGIiLCIxMzM3eCIsIm55YWEiLCJydXRvciIsImtuYWJlbiIsImJpdHNlYXJjaCIsImJ0NGciLCJ0b3Jsb2NrIiwidG9ycmVudGZ1bmsiLCJydXRyYWNrZXIiLCJ5b3VyYml0dG9ycmVudCIsImV4dCJdLCJxdWFsaXR5RmlsdGVyIjpbXSwibWluU2VlZGVycyI6MSwic29ydE9yZGVyIjoicXVhbGl0eSJ9";

const TORRENTIO_PROVIDERS = [
  ["yts","YTS"],["eztv","EZTV"],["rarbg","RARBG"],["1337x","1337x"],["ext","EXT"],
  ["thepiratebay","ThePirateBay"],["kickasstorrents","KickassTorrents"],["torrentgalaxy","TorrentGalaxy"],
  ["uindex","UIndex"],["knaben","Knaben"],["magnetdl","MagnetDL"],["horriblesubs","HorribleSubs"],
  ["nyaasi","NyaaSi"],["animetosho","AnimeTosho"],["tokyotosho","TokyoTosho"],["anidex","AniDex"],
  ["nekobt","nekoBT"],["rutor","Rutor"],["rutracker","RuTracker"],["comando","Comando"],
  ["bludv","BluDV"],["micoleaodublado","MicoLeao"],["torrent9","Torrent9"],["ilcorsaronero","ilCorSaRoNeRo"],
  ["mejortorrent","MejorTorrent"],["wolfmax4k","Wolfmax4k"],["cinecalidad","Cinecalidad"],["besttorrents","BestTorrents"],
];
const TDB_PROVIDERS = [
  ["yts","YTS"],["eztv","EZTV"],["1337x","1337x"],["torrentcsv","TorrentCSV"],["1lou","1Lou"],
  ["nyaa","Nyaa"],["sktorrent","SKTorrent"],["1tamilblasters","1TamilBlasters"],["limetorrent","LimeTorrent"],
  ["1tamilmv","1TamilMV"],["rargb","RARBG"],["knaben","Knaben"],["thepiratebay","ThePirateBay"],
  ["kickasstorrents","KickassTorrents"],["animetosho","AnimeTosho"],["extremlymtorrents","Extremlym"],
  ["yggtorrent","YggTorrent"],["tokyotosho","TokyoTosho"],["rutor","Rutor"],["rutracker","RuTracker"],
  ["torrent9","Torrent9"],["ilcorsaronero","ilCorSaRoNeRo"],["manual","Manual"],
];
const SUPREME_PROVIDERS = [
  ["torrentio","Torrentio"],["torrentsdb","TorrentsDB"],["pipe","Pipe"],["meteor","Meteor"],
  ["mediafusion","MediaFusion"],["eztv","EZTV"],["tpb","ThePirateBay"],["1337x","1337x"],
  ["nyaa","NyaaSi"],["rutor","Rutor"],["knaben","Knaben"],["bitsearch","BitSearch"],
  ["bt4g","BT4G"],["torlock","Torlock"],["torrentfunk","TorrentFunk"],["rutracker","RuTracker"],
  ["yourbittorrent","YourBittorrent"],["ext","EXT"],
];
const FULL_LANG_OPTS = [
  ["turkish","TR Türkçe"],["russian","RU Rusça"],["german","DE Almanca"],["spanish","ES İspanyolca"],
  ["latino","MX Latino"],["french","FR Fransızca"],["italian","IT İtalyanca"],["portuguese","PT Portekizce"],
  ["japanese","JP Japonca"],["korean","KR Korece"],["chinese","CN Çince"],["hindi","IN Hintçe"],
  ["polish","PL Lehçe"],["dutch","NL Felemenkçe"],["arabic","SA Arapça"],["ukrainian","UA Ukraynaca"],
];
const ISO_LANG_OPTS = [
  ["tr","TR Türkçe"],["en","EN İngilizce"],["de","DE Almanca"],["es","ES İspanyolca"],
  ["fr","FR Fransızca"],["it","IT İtalyanca"],["pt","PT Portekizce"],["ru","RU Rusça"],
  ["ja","JP Japonca"],["ko","KR Korece"],["ar","SA Arapça"],["hi","IN Hintçe"],["pl","PL Lehçe"],["nl","NL Felemenkçe"],
];

const TORRENT_SOURCES = [
  {
    id: "torrentio", name: "Torrentio", kind: "Stremio",
    desc: "28 tracker (TPB, 1337x, RARBG, YTS, EZTV, RuTracker, Nyaa)",
    types: ["movie", "series"], defaultOn: true,
    defaults: { sort: "quality", limit: 5, minseeders: 1, qualityfilter: ["threed", "scr", "cam", "unknown"] },
    nativeFields: [
      { k: "sort", t: "select", l: "Sıralama", def: "quality", opts: [["quality","Kalite + Seeder"],["qualitysize","Kalite + Boyut"],["seeders","Seeder"],["size","Boyut"]] },
      { k: "limit", t: "num", l: "Kalite Başı Limit", min: 1, max: 50, ph: "Tümü" },
      { k: "minseeders", t: "num", l: "Min. Seeder", min: 0, max: 500, ph: "0" },
      { k: "sizefilter", t: "text", l: "Boyut Limiti", ph: "örn. 5GB, 2GB" },
      { k: "language", t: "chips", l: "Öncelikli Dil", mode: "inc", opts: FULL_LANG_OPTS },
      { k: "qualityfilter", t: "chips", l: "Hariç Tutulan Kaliteler", mode: "excl", opts: [["brremux","BluRay REMUX"],["hdrall","HDR / DV"],["dolbyvision","Dolby Vision"],["threed","3D"],["4k","4K"],["1080p","1080p"],["720p","720p"],["480p","480p"],["other","Other"],["scr","Screener"],["cam","CAM"],["unknown","Unknown"]] },
      { k: "providers", t: "chips", l: "Sağlayıcılar (Tracker)", mode: "allOn", collapse: true, opts: TORRENTIO_PROVIDERS },
      { k: "debrid", t: "debrid", l: "Debrid Servisi", providers: [["","Yok (P2P)"],["realdebrid","RealDebrid"],["premiumize","Premiumize"],["alldebrid","AllDebrid"],["debridlink","DebridLink"],["easydebrid","EasyDebrid"],["offcloud","Offcloud"],["torbox","TorBox"],["putio","Put.io"],["highway","HighWay"]], opts: [["nodownloadlinks","İndirme linklerini gizle"],["nocatalog","Debrid kataloğunu gizle"]] },
    ],
  },
  {
    id: "meteor", name: "Meteor", kind: "Stremio",
    desc: "4K / REMUX / HDR çoklu tracker indeksleyici",
    types: ["movie", "series"], defaultOn: true,
    defaults: { sortOrder: "resolution", minSeeders: 1, maxPerResolution: 5, filters: ["removeTrash", "removeSamples", "removeAdult", "exclude3D"] },
    nativeFields: [
      { k: "sortOrder", t: "select", l: "Sıralama Önceliği", def: "", opts: [["","Varsayılan"],["resolution","Çözünürlük"],["seeders","Seeder"],["quality","Kalite"],["size","Boyut"],["language","Dil"]] },
      { k: "minSeeders", t: "num", l: "Min. Seeder", min: 0, max: 500, ph: "0" },
      { k: "maxPerResolution", t: "num", l: "Çözünürlük Başı Limit", min: 0, max: 50, ph: "Tümü" },
      { k: "maxResults", t: "num", l: "Maks. Sonuç", min: 0, max: 100, ph: "Tümü" },
      { k: "maxSize", t: "num", l: "Maks. Boyut (GB)", min: 0, max: 200, ph: "Sınırsız" },
      { k: "preferredLangs", t: "chips", l: "Öncelikli Diller", mode: "inc", opts: ISO_LANG_OPTS },
      { k: "resolutions", t: "chips", l: "Çözünürlükler (boş = Tümü)", mode: "inc", opts: [["4k","4K"],["1080p","1080p"],["720p","720p"],["480p","480p"]] },
      { k: "excludedHdr", t: "chips", l: "Hariç Tutulan HDR", mode: "excl", opts: [["dovi","Dolby Vision"],["hdr10plus","HDR10+"],["hdr10","HDR10"],["hlg","HLG"]] },
      { k: "filters", t: "chips", l: "Meteor Filtreleri", mode: "inc", def: ["removeAdult"], opts: [["removeTrash","CAM/TS/Screener Engelle"],["removeSamples","Sample Engelle"],["removeAdult","Yetişkin Gizle"],["exclude3D","3D Engelle"],["seadex","SeaDex"]] },
      { k: "debrid", t: "debrid", l: "Debrid Servisi", providers: [["","Yok (P2P)"],["realdebrid","RealDebrid"],["alldebrid","AllDebrid"],["premiumize","Premiumize"],["torbox","TorBox"],["debridlink","DebridLink"],["offcloud","Offcloud"],["easydebrid","EasyDebrid"]], cachedToggle: true },
    ],
  },
  {
    id: "peerflix", name: "Peerflix", kind: "Stremio",
    desc: "Çoklu dil (TR, EN, ES, DE, FR, IT, RU, JA, KO)",
    types: ["movie", "series"], defaultOn: true,
    defaults: { sort: "quality-desc", limitpq: 5, qualityfilter: ["threed", "hdtv", "sd", "vhs", "screener", "unknown"] },
    nativeFields: [
      { k: "sort", t: "select", l: "Sıralama", def: "", opts: [["","Varsayılan"],["quality-desc","Kalite ↓"],["seed-desc","Seeder ↓"],["size-desc","Boyut ↓"],["size-asc","Boyut ↑"],["language-desc","Dil Öncelikli"],["quality-asc","Kalite ↑"],["seed-asc","Seeder ↑"]] },
      { k: "limitpq", t: "num", l: "Kalite Başı Limit", min: 1, max: 50, ph: "Tümü" },
      { k: "limit", t: "num", l: "Toplam Limit", min: 1, max: 100, ph: "Tümü" },
      { k: "language", t: "chips", l: "Diller", mode: "inc", opts: [["tr","TR Türkçe"],["en","EN İngilizce"],["es-es","ES İspanyolca"],["es-mx","MX Latino"],["de","DE Almanca"],["fr","FR Fransızca"],["it","IT İtalyanca"],["pt","PT Portekizce"],["ru","RU Rusça"],["ja","JP Japonca"],["ko","KR Korece"],["nl","NL Felemenkçe"]] },
      { k: "qualityfilter", t: "chips", l: "Hariç Tutulan Kaliteler", mode: "excl", opts: [["threed","3D"],["remux4k","Remux 4K"],["4k","4K"],["micro4k","Micro 4K"],["remux1080p","Remux 1080p"],["1080p","1080p"],["micro1080p","Micro 1080p"],["remux720p","Remux 720p"],["720p","720p"],["micro720p","Micro 720p"],["540p","540p"],["480p","480p"],["hdtv","HDTV"],["sd","SD"],["vhs","VHS"],["screener","Screener"],["unknown","Unknown"]] },
      { k: "debrid", t: "debrid", l: "Debrid Servisi", providers: [["","Yok (P2P)"],["realdebrid","RealDebrid"],["alldebrid","AllDebrid"],["premiumize","Premiumize"],["torbox","TorBox"],["debridlink","DebridLink"],["offcloud","Offcloud"],["putio","Put.io"]], opts: [["nodownloadlinks","İndirme linklerini gizle"],["torrentlinks","P2P linklerini göster"],["nocatalog","Kataloğu gizle"]] },
    ],
  },
  {
    id: "torrentsdb", name: "TorrentsDB", kind: "Stremio",
    desc: "4K / 1080p BluRay x265 & HDR arşivi",
    types: ["movie", "series"], defaultOn: true,
    defaults: { sort: "quality", limit: 5, qualityfilter: ["scr", "cam", "unknown"] },
    nativeFields: [
      { k: "sort", t: "select", l: "Sıralama", def: "quality", opts: [["quality","Kalite + Seeder"],["qualitysize","Kalite + Boyut"],["seeders","Seeder"],["size","Boyut"]] },
      { k: "limit", t: "num", l: "Kalite Başı Limit", min: 1, max: 50, ph: "Tümü" },
      { k: "sizefilter", t: "text", l: "Boyut Limiti", ph: "örn. 5GB, 2GB" },
      { k: "language", t: "chips", l: "Öncelikli Dil", mode: "inc", opts: FULL_LANG_OPTS },
      { k: "qualityfilter", t: "chips", l: "Hariç Tutulan Kaliteler", mode: "excl", opts: [["brremux","BluRay REMUX"],["hdrall","HDR / DV"],["dolbyvision","Dolby Vision"],["dolbyvisionwithhdr","DV + HDR"],["4k","4K"],["1080p","1080p"],["720p","720p"],["480p","480p"],["other","Other"],["scr","Screener"],["cam","CAM"],["unknown","Unknown"]] },
      { k: "providers", t: "chips", l: "Sağlayıcılar (Tracker)", mode: "allOn", collapse: true, opts: TDB_PROVIDERS },
      { k: "debrid", t: "debrid", l: "Debrid Servisi", providers: [["","Yok (P2P)"],["realdebrid","RealDebrid"],["premiumize","Premiumize"],["alldebrid","AllDebrid"],["debridlink","DebridLink"],["easydebrid","EasyDebrid"],["offcloud","Offcloud"],["torbox","TorBox"],["putio","Put.io"],["debrider","Debrider"]], opts: [["nodownloadlinks","İndirme linklerini gizle"],["nocatalog","Debrid kataloğunu gizle"]] },
    ],
  },
  {
    id: "supreme", name: "Supreme", kind: "Stremio",
    desc: "Çoklu kaynak toplayıcı (Torrentio, Knaben, RuTracker, EXT)",
    types: ["movie", "series"], defaultOn: true,
    defaults: { sortOrder: "quality", formatProfile: "any", minSeeders: 1, qualityFilter: ["4k", "1080p", "720p"] },
    nativeFields: [
      { k: "sortOrder", t: "select", l: "Sıralama", def: "quality", opts: [["quality","En İyi Kalite"],["seeders","Otomatik / Seeder"],["bitrate_desc","En Yüksek Bitrate"]] },
      { k: "formatProfile", t: "select", l: "Format Profili", def: "any", opts: [["any","Herhangi Format"],["avc_aac","Sadece H.264 + AAC"]] },
      { k: "minSeeders", t: "num", l: "Min. Seeder", min: 0, max: 500, ph: "1" },
      { k: "maxMbps", t: "num", l: "Maks. Bitrate (Mbps)", min: 0, max: 200, ph: "Sınırsız" },
      { k: "qualityFilter", t: "chips", l: "İzin Verilen Kaliteler (boş = Tümü)", mode: "inc", opts: [["4k","4K"],["1080p","1080p"],["720p","720p"],["480p","480p"],["360p","360p"]] },
      { k: "providers", t: "chips", l: "Sağlayıcılar (Tracker)", mode: "allOn", collapse: true, opts: SUPREME_PROVIDERS },
      { k: "debrid", t: "debrid", l: "Debrid Servisi", providers: [["","Yok (P2P)"],["premiumize","Premiumize"],["debridlink","DebridLink"],["torbox","TorBox"],["putio","Put.io"],["offcloud","Offcloud"],["easydebrid","EasyDebrid"]] },
    ],
  },
  {
    id: "stremthru", name: "StremThru Torz", kind: "Stremio",
    desc: "Topluluk & DMM önbellekli hızlı torrent/Debrid (RD, TorBox, AD, PM)",
    types: ["movie", "series"], defaultOn: true,
    defaults: { cachedOnly: true },
    nativeFields: [
      { k: "debrid", t: "debrid", l: "Debrid Servisi", cachedToggle: true, providers: [["","Yok (P2P)"],["realdebrid","RealDebrid"],["torbox","TorBox"],["alldebrid","AllDebrid"],["premiumize","Premiumize"],["debridlink","DebridLink"],["easydebrid","EasyDebrid"],["offcloud","Offcloud"],["debrider","Debrider"],["pikpak","PikPak"]] },
    ],
  },
  {
    id: "knaben", name: "Knaben", kind: "API",
    desc: "Açık meta-arama API (1337x, TPB, RuTracker, Nyaa)",
    types: ["movie", "series"], defaultOn: true,
    defaults: { order_by: "seeders", order_direction: "desc", size: "40", categories: ["2000000", "3000000"] },
    nativeFields: [
      { k: "order_by", t: "select", l: "API Sıralama", def: "seeders", opts: [["seeders","Seeder"],["bytes","Boyut"],["date","Tarih"],["peers","Peer"]] },
      { k: "order_direction", t: "select", l: "Sıralama Yönü", def: "desc", opts: [["desc","Azalan ↓"],["asc","Artan ↑"]] },
      { k: "size", t: "select", l: "Sonuç Sayısı", def: "40", opts: [["20","20"],["40","40"],["80","80"],["100","100"]] },
      { k: "categories", t: "chips", l: "Kategoriler", mode: "allOn", def: ["2000000","3000000"], opts: [["3000000","Filmler"],["2000000","Diziler"],["6000000","Anime"]] },
    ],
  },
  {
    id: "yts", name: "YTS", kind: "API",
    desc: "Düşük boyutlu temiz 1080p / 4K filmler",
    types: ["movie"], defaultOn: true,
    defaults: { quality: "", min_rating: 0 },
    nativeFields: [
      { k: "quality", t: "select", l: "Kalite Filtresi", def: "", opts: [["","Tüm Kaliteler"],["2160p","4K (2160p)"],["1080p","1080p"],["720p","720p"]] },
      { k: "min_rating", t: "num", l: "Min. IMDb Puanı", min: 0, max: 9, ph: "0" },
    ],
  },
  {
    id: "eztv", name: "EZTV", kind: "API",
    desc: "Dizi bölümleri arşivi",
    types: ["series"], defaultOn: true,
    defaults: { limit: "100" },
    nativeFields: [
      { k: "limit", t: "select", l: "API Sonuç Limiti", def: "100", opts: [["30","30"],["50","50"],["100","100"]] },
    ],
  },
];

const SOURCE_BY_ID = new Map(TORRENT_SOURCES.map(s => [s.id, s]));

const ISO_TO_FULL_LANG = {
  tr: "turkish", ru: "russian", de: "german", es: "spanish", fr: "french",
  it: "italian", pt: "portuguese", ja: "japanese", ko: "korean", zh: "chinese",
  hi: "hindi", pl: "polish", nl: "dutch", ar: "arabic", uk: "ukrainian",
};
const ISO_ALLOWED_METEOR = new Set(ISO_LANG_OPTS.map(x => x[0]));
const ISO_TO_PEERFLIX = {
  tr: "tr", en: "en", es: "es-es", de: "de", fr: "fr", it: "it", pt: "pt",
  ru: "ru", ja: "ja", ko: "ko", nl: "nl",
};

function resolveSourceConfig(sourceId, cfg, userOv) {
  const src = SOURCE_BY_ID.get(sourceId);
  const base = {};
  if (src && src.defaults) {
    for (const [k, v] of Object.entries(src.defaults)) {
      base[k] = Array.isArray(v) ? v.slice() : v;
    }
  }
  const hasLanettirrCfg = Boolean(cfg && typeof cfg === "object");
  if (hasLanettirrCfg) {
    const langs = Array.isArray(cfg.langs) && cfg.langs.length
      ? cfg.langs.map(l => String(l || "").toLowerCase().split(/[-_]/)[0])
      : ["tr", "en"];
    const rawQuals = Array.isArray(cfg.quals) && cfg.quals.length
      ? cfg.quals.map(q => String(q || "").toLowerCase().trim())
      : ["2160p", "1440p", "1080p", "720p", "480p"];
    const qSet = new Set(rawQuals);
    if (cfg.no4k) { qSet.delete("2160p"); qSet.delete("4320p"); }
    const qlimPerMax = (cfg.qlimMode === "per" && cfg.qlimMap && typeof cfg.qlimMap === "object")
      ? Math.max(0, ...Object.values(cfg.qlimMap).filter(v => Number.isInteger(v) && v > 0))
      : 0;
    const qlimAll = (cfg.qlimMode === "per")
      ? qlimPerMax
      : ((Number.isInteger(cfg.qlimAll) && cfg.qlimAll > 0) ? cfg.qlimAll : 0);
    const upstreamLim = qlimAll > 0 ? Math.max(5, Math.min(10, qlimAll * 2)) : 0;
    const topRule = Array.isArray(cfg.sortRules) && cfg.sortRules[0] ? cfg.sortRules[0] : null;
    const isBitrateTop = Boolean(topRule && (topRule.k === "size" || topRule.k === "br" || topRule.k === "bitrate"));
    const fullLangs = [...new Set(langs.map(l => ISO_TO_FULL_LANG[l]).filter(Boolean))];

    if (sourceId === "torrentio") {
      if (fullLangs.length) base.language = fullLangs;
      const ex = new Set(base.qualityfilter || []);
      if (!qSet.has("2160p")) ex.add("4k");
      if (!qSet.has("1080p")) ex.add("1080p");
      if (!qSet.has("720p")) ex.add("720p");
      if (!qSet.has("480p")) ex.add("480p");
      base.qualityfilter = [...ex];
      if (upstreamLim > 0) base.limit = upstreamLim;
      if (isBitrateTop) base.sort = "qualitysize";
    } else if (sourceId === "meteor") {
      const ml = [...new Set(langs.filter(l => ISO_ALLOWED_METEOR.has(l)))];
      if (ml.length) base.preferredLangs = ml;
      const mRes = [["2160p","4k"],["1080p","1080p"],["720p","720p"],["480p","480p"]].filter(([k]) => qSet.has(k)).map(([,v]) => v);
      if (mRes.length && mRes.length < 4) base.resolutions = mRes;
      if (upstreamLim > 0) base.maxPerResolution = upstreamLim;
      if (isBitrateTop) base.sortOrder = "size";
      else if (topRule && topRule.k === "lang") base.sortOrder = "language";
    } else if (sourceId === "peerflix") {
      const pl = [...new Set(langs.map(l => ISO_TO_PEERFLIX[l]).filter(Boolean))];
      if (pl.length) base.language = pl;
      const ex = new Set(base.qualityfilter || []);
      if (!qSet.has("2160p")) { ex.add("remux4k"); ex.add("4k"); ex.add("micro4k"); }
      if (!qSet.has("1080p")) { ex.add("remux1080p"); ex.add("1080p"); ex.add("micro1080p"); }
      if (!qSet.has("720p")) { ex.add("remux720p"); ex.add("720p"); ex.add("micro720p"); }
      if (!qSet.has("480p")) ex.add("480p");
      base.qualityfilter = [...ex];
      if (upstreamLim > 0) base.limitpq = upstreamLim;
      if (isBitrateTop) base.sort = topRule.d === "asc" ? "size-asc" : "size-desc";
      else if (topRule && topRule.k === "qual" && topRule.d === "asc") base.sort = "quality-asc";
    } else if (sourceId === "torrentsdb") {
      if (fullLangs.length) base.language = fullLangs;
      const ex = new Set(base.qualityfilter || []);
      if (!qSet.has("2160p")) ex.add("4k");
      if (!qSet.has("1080p")) ex.add("1080p");
      if (!qSet.has("720p")) ex.add("720p");
      if (!qSet.has("480p")) ex.add("480p");
      base.qualityfilter = [...ex];
      if (upstreamLim > 0) base.limit = upstreamLim;
      if (isBitrateTop) base.sort = "qualitysize";
    } else if (sourceId === "supreme") {
      const sRes = [["2160p","4k"],["1080p","1080p"],["720p","720p"],["480p","480p"]].filter(([k]) => qSet.has(k)).map(([,v]) => v);
      if (sRes.length) base.qualityFilter = sRes;
      if (isBitrateTop) base.sortOrder = "bitrate_desc";
    } else if (sourceId === "knaben") {
      if (isBitrateTop) {
        base.order_by = "bytes";
        base.order_direction = topRule.d === "asc" ? "asc" : "desc";
      }
    } else if (sourceId === "yts") {
      const yQuals = ["2160p", "1080p", "720p"].filter(q => qSet.has(q));
      if (yQuals.length === 1) base.quality = yQuals[0];
    }
  }
  if (userOv && typeof userOv === "object") {
    for (const [k, v] of Object.entries(userOv)) {
      if (v !== undefined && v !== null) base[k] = Array.isArray(v) ? v.slice() : v;
    }
  }
  const globalDebrid = (cfg && typeof cfg.torDebrid === "string") ? cfg.torDebrid.trim().toLowerCase() : "";
  const globalDebridKey = (globalDebrid && cfg && typeof cfg.torDebridKey === "string") ? cfg.torDebridKey.trim().slice(0, 256) : "";
  if (globalDebrid && globalDebridKey && (!base.debrid || !base.debridKey) && src && Array.isArray(src.nativeFields)) {
    const df = src.nativeFields.find(f => f.t === "debrid");
    if (df && Array.isArray(df.providers) && df.providers.some(p => p[0] === globalDebrid)) {
      base.debrid = globalDebrid;
      base.debridKey = globalDebridKey;
      if (df.cachedToggle && base.cachedOnly === undefined) base.cachedOnly = true;
      if (Array.isArray(df.opts) && df.opts.some(o => o[0] === "nodownloadlinks") && (!Array.isArray(base.debridoptions) || !base.debridoptions.length)) {
        base.debridoptions = ["nodownloadlinks"];
      }
    }
  }
  const hasSourceDebrid = Boolean(base.debrid && base.debridKey);
  const globalMinSeed = (cfg && Number.isInteger(cfg.torMinSeed)) ? Math.max(0, Math.min(500, cfg.torMinSeed)) : 20;
  if (hasSourceDebrid) {
    const explicitOvSeed = userOv && typeof userOv === "object" && (Number.isInteger(userOv.minseeders) || Number.isInteger(userOv.minSeeders));
    if (!explicitOvSeed) {
      if (sourceId === "torrentio") base.minseeders = 0;
      else if (sourceId === "meteor" || sourceId === "supreme") base.minSeeders = 0;
    }
  } else if (globalMinSeed > 0) {
    if (sourceId === "torrentio") base.minseeders = globalMinSeed;
    else if (sourceId === "meteor" || sourceId === "supreme") base.minSeeders = globalMinSeed;
  }
  return base;
}

function sanitizeTorOv(rawObj) {
  const out = {};
  if (!rawObj || typeof rawObj !== "object" || Array.isArray(rawObj)) return out;
  for (const [rawId, val] of Object.entries(rawObj)) {
    const sid = String(rawId || "").toLowerCase().trim();
    const src = SOURCE_BY_ID.get(sid);
    if (!src || !val || typeof val !== "object" || Array.isArray(val)) continue;
    const clean = {};
    for (const f of (src.nativeFields || [])) {
      if (f.t === "select") {
        if (typeof val[f.k] === "string") {
          const allowed = new Set(f.opts.map(o => o[0]));
          const sv = val[f.k].trim();
          if (allowed.has(sv)) clean[f.k] = sv;
        }
      } else if (f.t === "num") {
        const rv = val[f.k];
        if (rv !== undefined && rv !== null && rv !== "") {
          const n = Number(rv);
          if (Number.isFinite(n)) clean[f.k] = Math.max(f.min ?? 0, Math.min(f.max ?? 9999, Math.round(n)));
        }
      } else if (f.t === "text") {
        if (typeof val[f.k] === "string") {
          const tv = val[f.k].trim().replace(/[|/?#&]/g, "").slice(0, 64);
          if (tv) clean[f.k] = tv;
        }
      } else if (f.t === "chips") {
        if (Array.isArray(val[f.k])) {
          const allowed = new Set(f.opts.map(o => o[0]));
          const arr = [...new Set(val[f.k].map(x => String(x || "").trim()).filter(x => allowed.has(x)))];
          if (f.mode === "allOn") {
            const defArr = Array.isArray(f.def) ? f.def : f.opts.map(o => o[0]);
            const sameAsDef = arr.length === defArr.length && defArr.every(x => arr.includes(x));
            if (!sameAsDef && arr.length > 0) clean[f.k] = arr;
          } else {
            clean[f.k] = arr;
          }
        }
      } else if (f.t === "debrid") {
        const allowedP = new Set(f.providers.map(o => o[0]).filter(Boolean));
        const dp = typeof val.debrid === "string" ? val.debrid.trim().toLowerCase() : "";
        const dk = typeof val.debridKey === "string" ? val.debridKey.trim().slice(0, 256) : "";
        if (dp && allowedP.has(dp)) {
          clean.debrid = dp;
          if (dk) clean.debridKey = dk;
        }
        if (f.opts && Array.isArray(val.debridoptions)) {
          const allowedO = new Set(f.opts.map(o => o[0]));
          const dopts = [...new Set(val.debridoptions.map(x => String(x || "").trim()).filter(x => allowedO.has(x)))];
          if (dopts.length) clean.debridoptions = dopts;
        }
        if (f.cachedToggle && val.cachedOnly) clean.cachedOnly = true;
      }
    }
    if (Object.keys(clean).length) out[sid] = clean;
  }
  return out;
}

const LANG_FLAG_MAP = {
  tr: ["🇹🇷", /\b(?:turkish|turkce|türkçe|tr\s*dub|dublaj)\b/i],
  en: ["🇬🇧", "🇺🇸", /\b(?:english|eng)\b/i],
  de: ["🇩🇪", /\b(?:german|deutsch)\b/i],
  es: ["🇪🇸", "🇲🇽", /\b(?:spanish|espanol|español|castellano|latino)\b/i],
  fr: ["🇫🇷", /\b(?:french|francais|français|vff|vfq|truefrench)\b/i],
  it: ["🇮🇹", /\b(?:italian|italiano|ita)\b/i],
  ru: ["🇷🇺", /\b(?:russian|rus)\b/i],
  pt: ["🇵🇹", "🇧🇷", /\b(?:portuguese|portugues|dublado)\b/i],
  ja: ["🇯🇵", /\b(?:japanese|jpn)\b/i],
  ko: ["🇰🇷", /\b(?:korean|kor)\b/i],
  ar: ["🇸🇦", /\b(?:arabic|ara)\b/i],
  hi: ["🇮🇳", /\b(?:hindi)\b/i],
  pl: ["🇵🇱", /\b(?:polish|lektor)\b/i],
  nl: ["🇳🇱", /\b(?:dutch|nl)\b/i],
};

function parseQualityRes(text) {
  const s = String(text || "").toLowerCase();
  if (/(?<![a-z0-9])4320p(?![a-z0-9])|(?<![a-z0-9])7680[x\u00d7]4320(?![a-z0-9])/.test(s)) return 4320;
  if (/(?<![a-z0-9])2160p(?![a-z0-9])|(?<![a-z0-9])3840[x\u00d7](?:2160|1600|1608|1606|1920)(?![a-z0-9])/.test(s)) return 2160;
  if (/(?<![a-z0-9])1440p(?![a-z0-9])|(?<![a-z0-9])2560[x\u00d7]1440(?![a-z0-9])/.test(s)) return 1440;
  if (/(?<![a-z0-9])1080[pi](?![a-z0-9])|(?<![a-z0-9])1920[x\u00d7]1080(?![a-z0-9])/.test(s)) return 1080;
  if (/(?<![a-z0-9])720p(?![a-z0-9])|(?<![a-z0-9])1280[x\u00d7]720(?![a-z0-9])/.test(s)) return 720;
  if (/(?<![a-z0-9])(?:576p|480p)(?![a-z0-9])/.test(s)) return 480;
  if (/(?<![a-z0-9])360p(?![a-z0-9])/.test(s)) return 360;
  if (/(?<![a-z0-9])8k(?![a-z0-9])/.test(s)) return 4320;
  if (/(?<![a-z0-9])(?:4k|uhd|ultra[\s._-]*hd)(?![a-z0-9])/.test(s)) return 2160;
  if (/(?<![a-z0-9])(?:2k|qhd)(?![a-z0-9])/.test(s)) return 1440;
  if (/(?<![a-z0-9])(?:fhd|full[\s._-]*hd)(?![a-z0-9])/.test(s)) return 1080;
  if (/(?<![a-z0-9])hd(?![a-z0-9])/.test(s)) return 720;
  if (/(?<![a-z0-9])(?:dvdrip|sd)(?![a-z0-9])/.test(s)) return 480;
  if (/(?<![a-z0-9])(?:cam|ts|hdcam|telesync)(?![a-z0-9])/.test(s)) return 360;
  return 0;
}

function qualBucket(res) {
  const r = Number(res) || 0;
  if (r <= 0) return "480p";
  if (r >= 4320) return "4320p";
  if (r >= 2160) return "2160p";
  if (r >= 1440) return "1440p";
  if (r >= 1080) return "1080p";
  if (r >= 720) return "720p";
  return "480p";
}

const JUNK_TORRENT_RE = /\b(?:epub|mobi|pdf|azw3|audiobook|mp3|flac|zip|exe|apk|fitgirl|dodi|codex|plaza|xxx|porn|hentai|nsfw|onlyfans|brazzers|jav|cam|hdcam|hqcam|newcam|camrip|ts|hdts|tsrip|telesync|tc|hdtc|telecine|scr|screener|dvdscr|bdscr|workprint|wp|pdvd|pre-?dvd|r5|r6|hc|korsub|hardcoded|1xbet|melbet|777bet|betwinner|mostbet|parimatch|casino|slot|line\s*audio|sample|trailer|j-novel|light\s*novel)\b/i;
const TRUSTED_RELEASE_RE = /\b(?:remux|blu-?ray|bdrip|brrip|web-?dl|webrip|web|amzn|nf|netflix|dsnp|atvp|hmax|hulu|pmtp|pcok|itunes|hdtv|uhdrip|dvdrip)\b/i;

function parseSeeders(text) {
  const s = String(text || "");
  const m1 = s.match(/(?:👤|👥|🌱|Seeds?\s*[:=]?)\s*(\d+)/i);
  if (m1) return parseInt(m1[1], 10) || 0;
  const m2 = s.match(/(\d+)\s*seed(?:er)?s?\b/i);
  if (m2) return parseInt(m2[1], 10) || 0;
  return 0;
}

function parseSizeStr(text, bytes) {
  if (Number(bytes) > 0) {
    const gb = Number(bytes) / (1024 * 1024 * 1024);
    if (gb >= 1) return gb.toFixed(gb >= 10 ? 1 : 2) + " GB";
    return Math.round(Number(bytes) / (1024 * 1024)) + " MB";
  }
  const m = String(text || "").match(/(?:💾|Arquivo\s*)?\s*([0-9]+(?:[.,][0-9]+)?\s*(?:TiB|GiB|MiB|TB|GB|MB))/i);
  return m ? m[1].replace(",", ".").replace(/\s+/g, " ").replace(/iB$/i, "B").toUpperCase() : "";
}

function parseSizeBytes(sizeStr, rawBytes) {
  if (Number(rawBytes) > 0) return Number(rawBytes);
  const m = String(sizeStr || "").match(/([0-9]+(?:\.[0-9]+)?)\s*(TiB|GiB|MiB|TB|GB|MB)/i);
  if (!m) return 0;
  const n = parseFloat(m[1]);
  const u = m[2].replace(/iB$/i, "B").toUpperCase();
  if (u === "TB") return Math.round(n * 1024 * 1024 * 1024 * 1024);
  if (u === "GB") return Math.round(n * 1024 * 1024 * 1024);
  return Math.round(n * 1024 * 1024);
}

function extractCodecTags(text) {
  const s = String(text || "");
  const tags = [];
  if (/\bremux\b/i.test(s)) tags.push("REMUX");
  if (/\b(?:dv|dovi|dolby[\s.]?vision)\b/i.test(s)) tags.push("DV");
  else if (/\bhdr10\+?\b/i.test(s)) tags.push("HDR10");
  else if (/\bhdr\b/i.test(s)) tags.push("HDR");
  if (/\b(?:hevc|x265|h\.?265)\b/i.test(s)) tags.push("HEVC");
  else if (/\b(?:av1)\b/i.test(s)) tags.push("AV1");
  else if (/\b(?:x264|h\.?264|avc)\b/i.test(s)) tags.push("H.264");
  if (/\batmos\b/i.test(s)) tags.push("Atmos");
  else if (/\b(?:dts-hd|truehd)\b/i.test(s)) tags.push("Lossless");
  else if (/\b(?:ddp|eac3|dd\+|5\.1)\b/i.test(s)) tags.push("5.1");
  return tags;
}

function extractTorrentMediaMeta(text, langs) {
  const s = String(text || "");
  const meta = {};
  if (/\.mkv\b|\bmkv\b/i.test(s)) meta.container = "MKV";
  else if (/\.mp4\b|\bmp4\b/i.test(s)) meta.container = "MP4";
  else if (/\.avi\b|\bavi\b/i.test(s)) meta.container = "AVI";
  else if (/\.m2ts\b|\bm2ts\b/i.test(s)) meta.container = "TS";
  if (/\bremux\b/i.test(s)) meta.source = "REMUX";
  else if (/\buhd[\s._-]*blu-?ray\b/i.test(s)) meta.source = "UHD BluRay";
  else if (/\bblu-?ray\b/i.test(s)) meta.source = "BluRay";
  else if (/\bbdrip\b/i.test(s)) meta.source = "BDRip";
  else if (/\bbrrip\b/i.test(s)) meta.source = "BRRip";
  else if (/\bweb[\s._-]*dl\b/i.test(s)) meta.source = "WEB-DL";
  else if (/\bwebrip\b/i.test(s)) meta.source = "WEBRip";
  else if (/\bhdtv\b/i.test(s)) meta.source = "HDTV";
  const hasDv = /\b(?:dv|dovi|dolby[\s._-]*vision)\b/i.test(s);
  const hasHdr10p = /\bhdr10\+/i.test(s);
  const hasHdr10 = /\bhdr10\b/i.test(s);
  const hasHdr = /\bhdr\b/i.test(s);
  const hasHlg = /\bhlg\b/i.test(s);
  if (hasDv && hasHdr10p) meta.hdr = "DV+HDR10+";
  else if (hasDv && (hasHdr10 || hasHdr)) meta.hdr = "DV+HDR";
  else if (hasDv) meta.hdr = "DV";
  else if (hasHdr10p) meta.hdr = "HDR10+";
  else if (hasHdr10) meta.hdr = "HDR10";
  else if (hasHdr) meta.hdr = "HDR";
  else if (hasHlg) meta.hdr = "HLG";
  if (/\b12[\s._-]*bit\b/i.test(s)) meta.bitDepth = "12-bit";
  else if (/\b10[\s._-]*bit\b/i.test(s)) meta.bitDepth = "10-bit";
  if (/\bav1\b/i.test(s)) meta.vcodec = "AV1";
  else if (/\b(?:hevc|h\.?265|x265)\b/i.test(s)) meta.vcodec = "HEVC";
  else if (/\b(?:avc|h\.?264|x264)\b/i.test(s)) meta.vcodec = "H.264";
  else if (/\bvp9\b/i.test(s)) meta.vcodec = "VP9";
  if (/\b(?:dolby[\s._-]*)?atmos\b/i.test(s)) meta.acodec = "Atmos";
  else if (/\btruehd\b/i.test(s)) meta.acodec = "TrueHD";
  else if (/\bdts[\s._-]*hd[\s._-]*ma\b/i.test(s)) meta.acodec = "DTS-HD MA";
  else if (/\bdts[\s._-]*hd[\s._-]*hra?\b/i.test(s)) meta.acodec = "DTS-HD HRA";
  else if (/\bdts[\s._-]*es\b/i.test(s)) meta.acodec = "DTS-ES";
  else if (/\bdts\b/i.test(s)) meta.acodec = "DTS";
  else if (/\b(?:ddp|dd\+|e-?ac-?3)\b/i.test(s)) meta.acodec = "DDP";
  else if (/\b(?:dd5\.1|dd2\.0|ac-?3)\b/i.test(s)) meta.acodec = "DD";
  else if (/\bflac\b/i.test(s)) meta.acodec = "FLAC";
  else if (/\bopus\b/i.test(s)) meta.acodec = "Opus";
  else if (/\baac\b/i.test(s)) meta.acodec = "AAC";
  if (/\b7\.1\b/.test(s)) meta.channels = "7.1";
  else if (/\b6\.1\b/.test(s)) meta.channels = "6.1";
  else if (/\b5\.1\b/.test(s)) meta.channels = "5.1";
  else if (/\b2\.1\b/.test(s)) meta.channels = "2.1";
  if (/\b60\s*fps\b/i.test(s)) meta.fps = "60fps";
  else if (/\b50\s*fps\b/i.test(s)) meta.fps = "50fps";
  const langCnt = Array.isArray(langs) ? langs.length : 0;
  if (/\bmulti[\s._-]*(?:audio|lang)\b/i.test(s) || (/\bmulti\b/i.test(s) && !/\bmulti[\s._-]*sub/i.test(s)) || langCnt >= 3) meta.audioCount = Math.max(3, langCnt);
  else if (/\bdual[\s._-]*audio\b|\bdual\b/i.test(s) || langCnt === 2) meta.audioCount = 2;
  if (/\bmulti[\s._-]*sub\b|\bsubpack\b/i.test(s)) meta.subCount = 2;
  return meta;
}

function stripSubtitleLines(text) {
  return String(text || "")
    .split(/\r?\n/)
    .filter(line => !/^\s*(?:\u{1F4AC}|\u{1F4DD}|subtitles?\s*[:=-]|subs?\s*[:=-]|cc\s*[:=-])/iu.test(line))
    .map(line => line
      .replace(/(?:\u{1F4AC}|\u{1F4DD})[^\r\n]*/gu, " ")
      .replace(/\b(?:subtitles?|subs?)\s*[:=-][^|\r\n]*/gi, " ")
      .replace(/\b(?:turkish|turkce|t\u00fcrk\u00e7e|tr|english|eng|german|deutsch|spanish|french|italian|russian|portuguese|japanese|korean|arabic|hindi|polish|dutch)[\s._-]*(?:sub(?:title)?s?|subbed|altyaz[\u0131i])\b/gi, " ")
    )
    .join("\n");
}

function detectTorrentLangs(text) {
  const s = stripSubtitleLines(text);
  const matched = [];
  for (const [code, checks] of Object.entries(LANG_FLAG_MAP)) {
    for (const c of checks) {
      if (typeof c === "string" ? s.includes(c) : c.test(s)) {
        matched.push(code);
        break;
      }
    }
  }
  return matched;
}

function buildMagnet(infoHash, name, sources) {
  const hash = String(infoHash || "").trim().toLowerCase();
  let m = "magnet:?xt=urn:btih:" + hash;
  if (name) m += "&dn=" + encodeURIComponent(String(name).slice(0, 120));
  const trs = [];
  const seen = new Set();
  if (Array.isArray(sources)) {
    for (const s of sources) {
      if (typeof s === "string" && s.startsWith("tracker:")) {
        const tr = s.slice(8).trim();
        if (tr && !seen.has(tr)) { seen.add(tr); trs.push(tr); }
      }
    }
  }
  for (const tr of DEFAULT_TRACKERS) {
    if (!seen.has(tr)) { seen.add(tr); trs.push(tr); }
  }
  for (const tr of trs.slice(0, 10)) m += "&tr=" + encodeURIComponent(tr);
  return m;
}

const DEFAULT_SOURCE_TIMEOUT_MS = 5500;
const MAX_SOURCE_TIMEOUT_MS = 6000;
const SOURCE_TIMEOUT_CAPS = {
  peerflix: 3500,
};

function createTorrentManager(opts = {}) {
  const cache = new Map();
  const inflight = new Map();
  const sourceHealth = new Map(); // sourceId -> { failures, trips, openUntil, lastFailureAt }
  const sourcePerf = new Map(); // sourceId -> { runs, hits, timeouts, avgMs, lastMs, lastAt }
  const fetchImpl = typeof opts.fetchImpl === "function" ? opts.fetchImpl : null;
  const defaultTimeoutMs = Math.min(
    MAX_SOURCE_TIMEOUT_MS,
    Math.max(100, Number(opts.defaultTimeoutMs) || DEFAULT_SOURCE_TIMEOUT_MS)
  );
  const sourceTimeouts = Object.assign({}, SOURCE_TIMEOUT_CAPS, (opts.sourceTimeouts && typeof opts.sourceTimeouts === "object") ? opts.sourceTimeouts : {});
  const circuitFailureThreshold = Math.max(1, Number(opts.circuitFailureThreshold) || 2);
  const circuitCooldownMs = Math.max(50, Number(opts.circuitCooldownMs) || 3 * 60 * 1000);
  const circuitMaxCooldownMs = Math.max(circuitCooldownMs, Number(opts.circuitMaxCooldownMs) || 10 * 60 * 1000);

  function getSourceTimeoutMs(sourceId) {
    const raw = Number(sourceTimeouts[sourceId]);
    const chosen = Number.isFinite(raw) && raw > 0 ? raw : defaultTimeoutMs;
    return Math.min(MAX_SOURCE_TIMEOUT_MS, Math.max(50, chosen));
  }

  function isSourceCoolingDown(sourceId, now = Date.now()) {
    const st = sourceHealth.get(sourceId);
    return Boolean(st && st.openUntil > now);
  }

  function recordSourceSuccess(sourceId) {
    sourceHealth.delete(sourceId);
  }

  function recordSourcePerf(sourceId, ok, elapsedMs, optsPerf) {
    if (!sourceId) return;
    const cur = sourcePerf.get(sourceId) || { runs: 0, hits: 0, timeouts: 0, avgMs: 0, lastMs: 0, lastAt: 0 };
    cur.runs += 1;
    const ms = Math.max(1, Math.round(Number(elapsedMs) || 1));
    cur.lastMs = ms;
    cur.avgMs = cur.runs === 1 ? ms : Math.round(cur.avgMs * 0.7 + ms * 0.3);
    cur.lastAt = Date.now();
    if (ok) cur.hits += 1;
    else if (optsPerf && optsPerf.timedOut) cur.timeouts += 1;
    sourcePerf.set(sourceId, cur);
  }

  function recordSourceFailure(sourceId, now = Date.now()) {
    const st = sourceHealth.get(sourceId) || { failures: 0, trips: 0, openUntil: 0, lastFailureAt: 0 };
    st.failures += 1;
    st.lastFailureAt = now;
    const threshold = st.trips > 0 ? 1 : circuitFailureThreshold;
    if (st.failures >= threshold) {
      st.trips += 1;
      st.failures = 0;
      const backoff = Math.min(circuitMaxCooldownMs, circuitCooldownMs * Math.pow(2, Math.min(st.trips - 1, 2)));
      st.openUntil = now + backoff;
    }
    sourceHealth.set(sourceId, st);
  }

  function getSourceHealth() {
    const now = Date.now();
    const out = {};
    const ids = new Set([...sourceHealth.keys(), ...sourcePerf.keys()]);
    for (const sid of ids) {
      const st = sourceHealth.get(sid) || { failures: 0, trips: 0, openUntil: 0, lastFailureAt: 0 };
      const pf = sourcePerf.get(sid) || null;
      const coolingDown = st.openUntil > now;
      const cooldownSec = coolingDown ? Math.max(1, Math.ceil((st.openUntil - now) / 1000)) : 0;
      const avgMs = pf ? pf.avgMs : 0;
      const runs = pf ? pf.runs : 0;
      const hits = pf ? pf.hits : 0;
      const timeouts = pf ? pf.timeouts : 0;
      let status = "idle";
      if (coolingDown) status = "cooldown";
      else if (st.failures >= 1 && hits === 0 && runs > 0) status = "fail";
      else if (avgMs >= 3500) status = "slow";
      else if (runs > 0 && avgMs <= 1200) status = "fast";
      else if (runs > 0) status = "ok";
      out[sid] = {
        failures: st.failures,
        trips: st.trips,
        openUntil: st.openUntil,
        coolingDown,
        cooldownSec,
        status,
        avgMs,
        lastMs: pf ? pf.lastMs : 0,
        runs,
        hits,
        timeouts,
        lastAt: pf ? pf.lastAt : (st.lastFailureAt || 0),
      };
    }
    return out;
  }

  async function fetchJsonResult(url, fetchOpts = {}, timeoutMs = defaultTimeoutMs) {
    const cappedTimeoutMs = Math.min(MAX_SOURCE_TIMEOUT_MS, Math.max(50, Number(timeoutMs) || defaultTimeoutMs));
    const startedAt = Date.now();
    try {
      const doFetch = fetchImpl || fetch;
      const r = await doFetch(url, Object.assign({
        headers: { "User-Agent": TOR_UA, Accept: "application/json" },
        signal: AbortSignal.timeout(cappedTimeoutMs),
      }, fetchOpts));
      if (!r.ok) return { ok: false, data: null, elapsedMs: Date.now() - startedAt, timedOut: false };
      const data = await r.json();
      return { ok: true, data, elapsedMs: Date.now() - startedAt, timedOut: false };
    } catch (err) {
      const timedOut = Boolean(err && (err.name === "TimeoutError" || err.name === "AbortError" || /timeout|aborted/i.test(String(err.message || ""))));
      return { ok: false, data: null, elapsedMs: Date.now() - startedAt, timedOut };
    }
  }

  async function fetchJsonSafe(url, fetchOpts = {}, timeoutMs = defaultTimeoutMs) {
    const res = await fetchJsonResult(url, fetchOpts, timeoutMs);
    return res.ok ? res.data : null;
  }

  async function fetchSourceJson(sourceId, url, fetchOpts = {}) {
    if (isSourceCoolingDown(sourceId)) return null;
    const res = await fetchJsonResult(url, fetchOpts, getSourceTimeoutMs(sourceId));
    if (res.ok) {
      recordSourceSuccess(sourceId);
      recordSourcePerf(sourceId, true, res.elapsedMs);
      return res.data;
    }
    recordSourceFailure(sourceId);
    recordSourcePerf(sourceId, false, res.elapsedMs, { timedOut: res.timedOut });
    return null;
  }

  function parseStremioStreams(streams, sourceId, sourceName) {
    const out = [];
    for (const s of (Array.isArray(streams) ? streams : [])) {
      if (!s) continue;
      const hash = s.infoHash ? String(s.infoHash).trim().toLowerCase() : "";
      const directUrl = (!hash && typeof s.url === "string" && /^https?:\/\//i.test(s.url.trim())) ? s.url.trim() : "";
      if (!directUrl && !/^[a-f0-9]{40}$/i.test(hash)) continue;
      const rawTitle = String(s.title || s.description || "").trim();
      const rawName = String(s.name || "").trim();
      const fileName = (s.behaviorHints && s.behaviorHints.filename) || rawTitle.split(/\r?\n/)[0] || rawName;
      const combined = rawName + "\n" + rawTitle + "\n" + fileName;
      const res = parseQualityRes(combined);
      const seeds = parseSeeders(rawTitle) || parseSeeders(rawName);
      const rawBytes = (s.behaviorHints && Number(s.behaviorHints.videoSize)) || 0;
      const sizeStr = parseSizeStr(rawTitle, rawBytes);
      const sizeBytes = parseSizeBytes(sizeStr, rawBytes);
      const langs = detectTorrentLangs(combined);
      const codecs = extractCodecTags(combined);
      const mediaMeta = extractTorrentMediaMeta(combined, langs);
      const trackers = Array.isArray(s.sources) ? s.sources.filter(x => typeof x === "string") : [];
      out.push({
        infoHash: hash,
        directUrl,
        fileIdx: Number.isInteger(s.fileIdx) ? s.fileIdx : undefined,
        fileName: String(fileName || "").trim().slice(0, 140),
        res,
        seeds,
        sizeStr,
        sizeBytes,
        langs,
        codecs,
        mediaMeta,
        sources: trackers,
        sourceId,
        sourceName,
      });
    }
    return out;
  }

  function buildTorrentioBase(ov) {
    const o = ov || {};
    const parts = [];
    if (Array.isArray(o.providers) && o.providers.length && o.providers.length < TORRENTIO_PROVIDERS.length) {
      parts.push("providers=" + o.providers.join(","));
    }
    const sortVal = o.sort || "seeders";
    if (sortVal !== "quality") parts.push("sort=" + sortVal);
    if (Array.isArray(o.language) && o.language.length) parts.push("language=" + o.language.join(","));
    if (Array.isArray(o.qualityfilter) && o.qualityfilter.length) parts.push("qualityfilter=" + o.qualityfilter.join(","));
    if (Number.isInteger(o.limit) && o.limit > 0) parts.push("limit=" + o.limit);
    if (!o.debrid && Number.isInteger(o.minseeders) && o.minseeders > 0) parts.push("minseeders=" + o.minseeders);
    if (o.sizefilter) parts.push("sizefilter=" + encodeURIComponent(o.sizefilter));
    if (o.debrid && o.debridKey) {
      if (Array.isArray(o.debridoptions) && o.debridoptions.length) parts.push("debridoptions=" + o.debridoptions.join(","));
      parts.push(o.debrid + "=" + encodeURIComponent(o.debridKey));
    }
    return "https://torrentio.strem.fun" + (parts.length ? "/" + parts.join("|") : "");
  }

  function buildMeteorBase(ov) {
    const o = ov || {};
    if (!Object.keys(o).length) return "https://meteorfortheweebs.midnightignite.me";
    const services = (o.debrid && o.debridKey) ? [{ name: o.debrid, apiKey: o.debridKey }] : [];
    const filters = Array.isArray(o.filters) ? o.filters : ["removeAdult"];
    const baseOrder = ["cached", "resolution", "quality", "seeders", "size", "language"];
    const sortOrder = o.sortOrder ? [o.sortOrder, ...baseOrder.filter(x => x !== o.sortOrder)] : ["cached", "resolution", "quality", "seeders", "size"];
    const cfgObj = {
      ...(services.length ? { services } : {}),
      cachedOnly: Boolean(o.cachedOnly),
      skipReleaseFilter: true,
      removeTrash: filters.includes("removeTrash"),
      removeSamples: filters.includes("removeSamples"),
      allowAdult: !filters.includes("removeAdult"),
      exclude3D: filters.includes("exclude3D"),
      enableSeaDex: filters.includes("seadex"),
      minSeeders: Number(o.minSeeders) || 0,
      maxResults: Number(o.maxResults) || 0,
      maxPerResolution: Number(o.maxPerResolution) || 0,
      ...(Number(o.maxSize) > 0 ? { maxSizeBytes: Math.round(Number(o.maxSize) * 1073741824) } : {}),
      resolutions: Array.isArray(o.resolutions) ? o.resolutions : [],
      ...(Array.isArray(o.excludedHdr) && o.excludedHdr.length ? { excludedHdr: o.excludedHdr } : {}),
      preferredLangs: Array.isArray(o.preferredLangs) ? o.preferredLangs : [],
      languages: [],
      sortOrder,
      allowP2P: services.length === 0,
    };
    const tok = Buffer.from(JSON.stringify(cfgObj), "utf8").toString("base64url");
    return "https://meteorfortheweebs.midnightignite.me/" + tok;
  }

  function buildPeerflixBase(ov) {
    const o = ov || {};
    const parts = [];
    if (Array.isArray(o.language) && o.language.length) parts.push("language=" + o.language.join(","));
    if (Array.isArray(o.qualityfilter) && o.qualityfilter.length) parts.push("qualityfilter=" + o.qualityfilter.join(","));
    if (o.debrid && o.debridKey) {
      if (Array.isArray(o.debridoptions) && o.debridoptions.length) parts.push("debridoptions=" + o.debridoptions.join(","));
      parts.push(o.debrid + "=" + encodeURIComponent(o.debridKey));
    }
    if (o.sort) parts.push("sort=" + o.sort);
    if (Number.isInteger(o.limitpq) && o.limitpq > 0) parts.push("limitpq=" + o.limitpq);
    if (Number.isInteger(o.limit) && o.limit > 0) parts.push("limit=" + o.limit);
    return "https://addon.peerflix.mov" + (parts.length ? "/" + parts.join("%7C") : "");
  }

  function buildTorrentsDbBase(ov) {
    const o = ov || {};
    const obj = {};
    if (Array.isArray(o.providers) && o.providers.length && o.providers.length < TDB_PROVIDERS.length) obj.providers = o.providers;
    if (o.sort && o.sort !== "quality") obj.sort = o.sort;
    if (Array.isArray(o.language) && o.language.length) obj.language = o.language;
    if (Array.isArray(o.qualityfilter) && o.qualityfilter.length) obj.qualityfilter = o.qualityfilter;
    if (Number.isInteger(o.limit) && o.limit > 0) obj.limit = String(o.limit);
    if (o.sizefilter) obj.sizefilter = o.sizefilter;
    if (o.debrid && o.debridKey) {
      if (Array.isArray(o.debridoptions) && o.debridoptions.length) obj.debridoptions = o.debridoptions;
      obj[o.debrid] = o.debridKey;
    }
    if (!Object.keys(obj).length) return "https://torrentsdb.com";
    return "https://torrentsdb.com/" + Buffer.from(JSON.stringify(obj), "utf8").toString("base64");
  }

  function buildSupremeBase(ov) {
    const o = ov || {};
    if (!Object.keys(o).length) return "https://supreme.aqvenr.workers.dev/" + SUPREME_CFG_B64;
    const obj = {
      providers: Array.isArray(o.providers) && o.providers.length ? o.providers : SUPREME_PROVIDERS.map(p => p[0]),
      qualityFilter: Array.isArray(o.qualityFilter) ? o.qualityFilter : [],
      minSeeders: Number.isInteger(o.minSeeders) ? o.minSeeders : 1,
      sortOrder: o.sortOrder || "quality",
    };
    if (Number(o.maxMbps) > 0) obj.maxMbps = Number(o.maxMbps);
    if (o.formatProfile === "avc_aac") obj.formatProfile = "avc_aac";
    if (o.debrid && o.debridKey) { obj.debrid = o.debrid; obj.debridKey = o.debridKey; }
    return "https://supreme.aqvenr.workers.dev/" + Buffer.from(JSON.stringify(obj), "utf8").toString("base64url");
  }

  const STREMTHRU_STORE_CODES = {
    realdebrid: "rd",
    torbox: "tb",
    alldebrid: "ad",
    premiumize: "pm",
    debridlink: "dl",
    easydebrid: "ed",
    offcloud: "oc",
    debrider: "dr",
    pikpak: "pp",
  };

  function buildStremThruBase(ov) {
    const o = ov || {};
    const code = o.debrid ? STREMTHRU_STORE_CODES[String(o.debrid).toLowerCase().trim()] : "";
    const cfgObj = (code && o.debridKey)
      ? { stores: [{ c: code, t: String(o.debridKey).trim() }], ...(o.cachedOnly !== false ? { cached: true } : {}) }
      : { stores: [{ c: "p2p", t: "" }] };
    return "https://stremthru.elfhosted.com/stremio/torz/" + encodeURIComponent(Buffer.from(JSON.stringify(cfgObj), "utf8").toString("base64"));
  }

  async function querySource(sourceId, imdbId, mediaType, season, episode, titleQuery, year, ov) {
    if (isSourceCoolingDown(sourceId)) return [];
    const stremioType = mediaType === "series" ? "series" : "movie";
    const stremioId = stremioType === "series" ? (imdbId + ":" + (season || 1) + ":" + (episode || 1)) : imdbId;
    const o = (ov && typeof ov === "object") ? ov : {};

    if (sourceId === "torrentio") {
      const base = buildTorrentioBase(o);
      const j = await fetchSourceJson("torrentio", base + "/stream/" + stremioType + "/" + encodeURIComponent(stremioId) + ".json");
      return parseStremioStreams(j && j.streams, "torrentio", "Torrentio");
    }
    if (sourceId === "meteor") {
      const base = buildMeteorBase(o);
      const j = await fetchSourceJson("meteor", base + "/stream/" + stremioType + "/" + encodeURIComponent(stremioId) + ".json");
      return parseStremioStreams(j && j.streams, "meteor", "Meteor");
    }
    if (sourceId === "peerflix") {
      const base = buildPeerflixBase(o);
      const j = await fetchSourceJson("peerflix", base + "/stream/" + stremioType + "/" + encodeURIComponent(stremioId) + ".json");
      return parseStremioStreams(j && j.streams, "peerflix", "Peerflix");
    }
    if (sourceId === "torrentsdb") {
      const base = buildTorrentsDbBase(o);
      const j = await fetchSourceJson("torrentsdb", base + "/stream/" + stremioType + "/" + encodeURIComponent(stremioId) + ".json");
      return parseStremioStreams(j && j.streams, "torrentsdb", "TorrentsDB");
    }
    if (sourceId === "supreme") {
      const base = buildSupremeBase(o);
      const j = await fetchSourceJson("supreme", base + "/stream/" + stremioType + "/" + encodeURIComponent(stremioId) + ".json");
      return parseStremioStreams(j && j.streams, "supreme", "Supreme");
    }
    if (sourceId === "stremthru") {
      const base = buildStremThruBase(o);
      const j = await fetchSourceJson("stremthru", base + "/stream/" + stremioType + "/" + encodeURIComponent(stremioId) + ".json");
      return parseStremioStreams(j && j.streams, "stremthru", "StremThru Torz");
    }
    if (sourceId === "yts" && stremioType === "movie") {
      let ytsUrl = "https://yts.pw/api/v2/list_movies.json?query_term=" + encodeURIComponent(imdbId);
      if (o.quality) ytsUrl += "&quality=" + encodeURIComponent(o.quality);
      if (Number(o.min_rating) > 0) ytsUrl += "&minimum_rating=" + encodeURIComponent(o.min_rating);
      const j = await fetchSourceJson("yts", ytsUrl);
      const mv = j && j.data && Array.isArray(j.data.movies) ? j.data.movies[0] : null;
      let tors = mv && Array.isArray(mv.torrents) ? mv.torrents : [];
      if (o.quality) tors = tors.filter(t => String(t && t.quality || "").toLowerCase() === String(o.quality).toLowerCase());
      return tors.filter(t => t && t.hash && /^[a-f0-9]{40}$/i.test(t.hash)).map(t => {
        const res = parseQualityRes(t.quality);
        const fn = (mv.title_long || mv.title || imdbId) + " [" + (t.quality || "") + "] [" + (t.type || "BluRay") + "] [YTS]";
        return {
          infoHash: String(t.hash).toLowerCase(),
          fileIdx: undefined,
          fileName: fn,
          res,
          seeds: Number(t.seeds) || 0,
          sizeStr: t.size || parseSizeStr("", t.size_bytes),
          sizeBytes: Number(t.size_bytes) || 0,
          langs: ["en"],
          codecs: extractCodecTags(t.video_codec + " " + t.audio_channels + " " + t.type),
          mediaMeta: extractTorrentMediaMeta(fn + " " + t.video_codec + " " + t.audio_channels + " " + t.type, ["en"]),
          sources: [],
          sourceId: "yts",
          sourceName: "YTS",
        };
      });
    }
    if (sourceId === "eztv" && stremioType === "series") {
      const numId = String(imdbId || "").replace(/^tt/i, "");
      if (!/^\d+$/.test(numId)) return [];
      const ezLim = Number(o.limit) || 100;
      const j = await fetchSourceJson("eztv", "https://eztvx.to/api/get-torrents?imdb_id=" + encodeURIComponent(numId) + "&limit=" + ezLim);
      const tors = j && Array.isArray(j.torrents) ? j.torrents : [];
      const sNum = Number(season) || 1;
      const eNum = Number(episode) || 1;
      return tors.filter(t => t && t.hash && Number(t.season) === sNum && Number(t.episode) === eNum && /^[a-f0-9]{40}$/i.test(t.hash)).map(t => {
        const fn = String(t.filename || t.title || "").trim();
        return {
          infoHash: String(t.hash).toLowerCase(),
          fileIdx: undefined,
          fileName: fn,
          res: parseQualityRes(fn),
          seeds: Number(t.seeds) || 0,
          sizeStr: parseSizeStr("", t.size_bytes),
          sizeBytes: Number(t.size_bytes) || 0,
          langs: detectTorrentLangs(fn),
          codecs: extractCodecTags(fn),
          mediaMeta: extractTorrentMediaMeta(fn, detectTorrentLangs(fn)),
          sources: [],
          sourceId: "eztv",
          sourceName: "EZTV",
        };
      });
    }
    if (sourceId === "knaben" && titleQuery) {
      const epTag = "S" + String(season || 1).padStart(2, "0") + "E" + String(episode || 1).padStart(2, "0");
      const yrNum = /^\d{4}$/.test(String(year || "")) ? Number(year) : 0;
      const qStr = stremioType === "series"
        ? (titleQuery + " " + epTag)
        : (titleQuery + (yrNum ? (" " + yrNum) : ""));
      const cats = Array.isArray(o.categories) && o.categories.length ? o.categories.map(Number).filter(Boolean) : [2000000, 3000000];
      const j = await fetchSourceJson("knaben", "https://api.knaben.org/v1", {
        method: "POST",
        headers: { "User-Agent": TOR_UA, "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ query: qStr, categories: cats, size: Number(o.size) || 40, order_by: o.order_by || "seeders", order_direction: o.order_direction || "desc" }),
      });
      const hits = j && Array.isArray(j.hits) ? j.hits : [];
      const normQ = String(titleQuery || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
      const qWords = normQ.split(" ").filter(w => w.length >= 2);
      const epRe = new RegExp("\\b" + epTag + "\\b", "i");
      return hits.filter(h => {
        if (!h || !h.hash || !/^[a-f0-9]{40}$/i.test(h.hash)) return false;
        const fn = String(h.title || "");
        if (JUNK_TORRENT_RE.test(fn)) return false;
        if (!TRUSTED_RELEASE_RE.test(fn)) return false;
        if (stremioType === "series" && !epRe.test(fn)) return false;
        if (stremioType === "movie" && yrNum) {
          const yrs = [...fn.matchAll(/\b(19\d{2}|20\d{2})\b/g)].map(m => Number(m[1]));
          if (!yrs.length || !yrs.some(y => Math.abs(y - yrNum) <= 1)) return false;
        }
        const head = fn.split(/\b(?:19\d{2}|20\d{2}|s\d{1,2}e\d{1,2}|2160p|1440p|1080p|720p|480p|4k|uhd|web-?dl|webrip|blu-?ray|remux)\b/i)[0] || fn;
        const normHead = head.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
        if (!normHead) return false;
        if (!qWords.every(w => normHead.includes(w))) return false;
        const headWords = normHead.split(" ").filter(w => w.length >= 2);
        if (headWords.length > qWords.length + 2) return false;
        return true;
      }).map(h => {
        const fn = String(h.title || "").trim();
        return {
          infoHash: String(h.hash).toLowerCase(),
          fileIdx: undefined,
          fileName: fn,
          res: parseQualityRes(fn),
          seeds: Number(h.seeders) || 0,
          sizeStr: parseSizeStr("", h.bytes),
          sizeBytes: Number(h.bytes) || 0,
          langs: detectTorrentLangs(fn),
          codecs: extractCodecTags(fn),
          mediaMeta: extractTorrentMediaMeta(fn, detectTorrentLangs(fn)),
          sources: [],
          sourceId: "knaben",
          sourceName: "Knaben",
        };
      });
    }
    return [];
  }

  async function fetchRawTorrents(imdbId, mediaType, season, episode, activeIds, titleQuery, year, cfg, torOv) {
    const ovMap = (torOv && typeof torOv === "object") ? torOv : {};
    const resolvedMap = {};
    for (const sid of activeIds) resolvedMap[sid] = resolveSourceConfig(sid, cfg, ovMap[sid]);
    const ovSig = activeIds.map(sid => sid + ":" + JSON.stringify(resolvedMap[sid])).join(";");
    const key = [imdbId, mediaType, season || 0, episode || 0, year || "", activeIds.slice().sort().join(","), ovSig].join("|");
    const hit = cache.get(key);
    let perSource;
    if (hit && Date.now() - hit.t < hit.ttl) {
      perSource = hit.perSource;
    } else if (inflight.has(key)) {
      perSource = await inflight.get(key);
    } else {
      const prom = (async () => {
        const results = await Promise.allSettled(
          activeIds.map(async (sid) => [sid, await querySource(sid, imdbId, mediaType, season, episode, titleQuery, year, resolvedMap[sid])])
        );
        const map = {};
        let total = 0;
        for (const r of results) {
          if (r.status === "fulfilled" && Array.isArray(r.value) && Array.isArray(r.value[1])) {
            map[r.value[0]] = r.value[1];
            total += r.value[1].length;
          }
        }
        if (cache.size > 80) cache.delete(cache.keys().next().value);
        cache.set(key, { t: Date.now(), ttl: total ? TOR_CACHE_TTL_MS : TOR_EMPTY_TTL_MS, perSource: map });
        return map;
      })().finally(() => inflight.delete(key));
      inflight.set(key, prom);
      perSource = await prom;
    }
    const byHash = new Map();
    for (const sid of activeIds) {
      let items = Array.isArray(perSource[sid]) ? perSource[sid].slice() : [];
      const ov = ovMap[sid];
      for (const orig of items) {
        const it = Object.assign({}, orig, { _hasOv: Boolean(ov && typeof ov === "object" && Object.keys(ov).length) });
        const dk = it.infoHash || ("url:" + it.directUrl);
        const prev = byHash.get(dk);
        if (!prev) {
          byHash.set(dk, it);
        } else {
          if ((it.seeds || 0) > (prev.seeds || 0)) prev.seeds = it.seeds;
          if ((it.res || 0) > (prev.res || 0)) prev.res = it.res;
          if (!prev.sizeStr && it.sizeStr) { prev.sizeStr = it.sizeStr; prev.sizeBytes = it.sizeBytes; }
          if (prev.fileIdx === undefined && it.fileIdx !== undefined) prev.fileIdx = it.fileIdx;
          if (it.langs.length) prev.langs = [...new Set(prev.langs.concat(it.langs))];
          if (it.codecs.length) prev.codecs = [...new Set(prev.codecs.concat(it.codecs))];
          if (it.sources.length) prev.sources = [...new Set(prev.sources.concat(it.sources))];
        }
      }
    }
    return [...byHash.values()];
  }

  async function getTorrentStreams({ imdbId, mediaType, season, episode, titleQuery, year, cfg, target = "stremio", includeMeta = false }) {
    if (!imdbId || !/^tt\d+$/i.test(String(imdbId))) return [];
    const offSet = new Set((Array.isArray(cfg && cfg.offTor) ? cfg.offTor : []).map(x => String(x || "").toLowerCase().trim()).filter(Boolean));
    const stremioType = mediaType === "series" || mediaType === "tv" ? "series" : "movie";
    const activeIds = TORRENT_SOURCES
      .filter(s => !offSet.has(s.id) && s.types.includes(stremioType))
      .map(s => s.id);
    if (!activeIds.length) return [];

    const torOv = (cfg && cfg.torOv && typeof cfg.torOv === "object") ? cfg.torOv : {};
    const globalMinSeed = (cfg && Number.isInteger(cfg.torMinSeed)) ? Math.max(0, Math.min(500, cfg.torMinSeed)) : 20;
    let list = await fetchRawTorrents(imdbId, stremioType, season, episode, activeIds, titleQuery || "", year || "", cfg, torOv);

    // Filter out junk/non-video and enforce global min seed override (or per-source minSeeders when global override is 0)
    list = list.filter(it => {
      if (JUNK_TORRENT_RE.test(it.fileName || "")) return false;
      if (it.directUrl) return true;
      if (globalMinSeed > 0) return (it.seeds || 0) >= globalMinSeed;
      const ov = torOv[it.sourceId];
      if (ov && (ov.minseeders === 0 || ov.minSeeders === 0)) return true;
      const minS = (ov && Number.isInteger(ov.minseeders)) ? ov.minseeders : ((ov && Number.isInteger(ov.minSeeders)) ? ov.minSeeders : 1);
      return (it.seeds || 0) >= minS;
    });
    // Prefer healthy torrents (>=5 seeds) per quality bucket when global override is off
    if (globalMinSeed === 0) {
      const healthyByBucket = new Map();
      for (const it of list) {
        if (it.directUrl || (it.seeds || 0) >= 5) {
          const b = qualBucket(it.res);
          healthyByBucket.set(b, (healthyByBucket.get(b) || 0) + 1);
        }
      }
      list = list.filter(it => {
        if (it.directUrl || (it.seeds || 0) >= 5) return true;
        const ov = torOv[it.sourceId];
        if (ov && (ov.minseeders !== undefined || ov.minSeeders !== undefined)) return true;
        return (healthyByBucket.get(qualBucket(it.res)) || 0) < 3;
      });
    }
    // Prefer trusted digital/disc releases (BluRay/REMUX/WEB-DL/WEBRip) over untagged rips in the same quality bucket
    const trustedByBucket = new Map();
    for (const it of list) {
      if (it.directUrl || TRUSTED_RELEASE_RE.test(it.fileName || "")) {
        const b = qualBucket(it.res);
        trustedByBucket.set(b, (trustedByBucket.get(b) || 0) + 1);
      }
    }
    list = list.filter(it => {
      if (it.directUrl || TRUSTED_RELEASE_RE.test(it.fileName || "")) return true;
      return (trustedByBucket.get(qualBucket(it.res)) || 0) === 0;
    });

    // Enforce Lanettirr main resolutions in both inline and separate hub modes unless overridden per source
    if (cfg && typeof cfg === "object") {
      const qualList = Array.isArray(cfg && cfg.quals) ? cfg.quals.map(q => String(q || "").toLowerCase().trim()).filter(Boolean) : [];
      const qualSet = qualList.length ? new Set(qualList) : null;
      if (qualSet && cfg.no4k) { qualSet.delete("2160p"); qualSet.delete("4320p"); }
      if (qualSet) {
        list = list.filter(it => {
          const ov = torOv[it.sourceId];
          if (ov && ((Array.isArray(ov.qualityfilter) && ov.qualityfilter.length) || (Array.isArray(ov.qualityFilter) && ov.qualityFilter.length) || (Array.isArray(ov.resolutions) && ov.resolutions.length) || ov.quality)) return true;
          return qualSet.has(qualBucket(it.res));
        });
      }
    }

    // Rank: follow Lanettirr sortRules in both inline and separate hub modes
    const userLangs = Array.isArray(cfg && cfg.langs) ? cfg.langs.map(l => String(l || "").toLowerCase().split(/[-_]/)[0]) : ["tr", "en"];
    const langRank = (it) => {
      for (let i = 0; i < userLangs.length; i++) {
        if (it.langs.includes(userLangs[i])) return i;
      }
      return 99;
    };
    const rules = Array.isArray(cfg && cfg.sortRules) && cfg.sortRules.length ? cfg.sortRules : [{ k: "qual", d: "desc" }];
    const torCodecEfficiency = (it) => {
      const vc = String(it?.mediaMeta?.vcodec || "").toUpperCase();
      const codecs = Array.isArray(it?.codecs) ? it.codecs.join(" ") : "";
      const bd = String(it?.mediaMeta?.bitDepth || "");
      const hay = bd + " " + codecs + " " + String(it?.fileName || "") + " " + String(it?.rawTitle || "");
      if (vc === "VVC" || vc === "H.266" || /\b(?:VVC|H\.?266)\b/i.test(codecs)) return 1.8;
      if (vc === "AV1" || /\bAV1\b/i.test(codecs)) return 1.7;
      if (vc === "HEVC" || vc === "H.265" || /\b(?:HEVC|H\.?265|X265)\b/i.test(codecs)) {
        return /\b(?:10|12)[\s._-]*bit\b|\bMain10\b/i.test(hay) ? 1.6 : 1.5;
      }
      if (vc === "VP9" || /\bVP9\b/i.test(codecs)) return 1.3;
      return 1.0;
    };
    const effSizeOf = (it) => (it && it.sizeBytes > 0) ? Math.round(it.sizeBytes * torCodecEfficiency(it)) : 0;

    list.sort((a, b) => {
      for (const r of rules) {
        if (r.k === "qual") {
          const ra = a.res || 0, rb = b.res || 0;
          if (ra !== rb) return r.d === "asc" ? (ra - rb) : (rb - ra);
        } else if (r.k === "size" || r.k === "br" || r.k === "bitrate") {
          const sa = r.d === "asc" ? (a.sizeBytes || Number.MAX_SAFE_INTEGER) : effSizeOf(a);
          const sb = r.d === "asc" ? (b.sizeBytes || Number.MAX_SAFE_INTEGER) : effSizeOf(b);
          if (sa !== sb) return r.d === "asc" ? (sa - sb) : (sb - sa);
        } else if (r.k === "lang" || r.k === "dub") {
          const la = langRank(a), lb = langRank(b);
          if (la !== lb) return r.d === "asc" ? (lb - la) : (la - lb);
        }
      }
      const ra = a.res || 0;
      const rb = b.res || 0;
      if (ra !== rb) return rb - ra;
      const la = langRank(a);
      const lb = langRank(b);
      if (la !== lb) return la - lb;
      return (b.seeds || 0) - (a.seeds || 0);
    });

    // Apply per-quality limit: when includeMeta (hub sort+cap in index.js), keep top candidates per quality so unified sort+cap decides fairly
    const rawQlimMode = (cfg && cfg.qlimMode === "per") ? "per" : "all";
    const rawQlimMap = (cfg && cfg.qlimMap && typeof cfg.qlimMap === "object") ? cfg.qlimMap : null;
    const rawQlimAll = (cfg && Number.isInteger(cfg.qlimAll) && cfg.qlimAll > 0) ? cfg.qlimAll : 0;
    const qlimMode = !includeMeta ? rawQlimMode : "all";
    const perMaxForMeta = (rawQlimMode === "per" && rawQlimMap) ? Math.max(0, ...Object.values(rawQlimMap).filter(v => Number.isInteger(v) && v > 0)) : 0;
    const qlimAll = includeMeta
      ? Math.max(5, Math.min(20, (rawQlimMode === "per" ? perMaxForMeta : rawQlimAll) * 2 || 10))
      : rawQlimAll;
    const qlimMap = !includeMeta ? rawQlimMap : null;
    if (qlimMode === "per" ? Boolean(qlimMap) : qlimAll > 0) {
      const bucketCounts = new Map();
      list = list.filter(it => {
        const b = qualBucket(it.res);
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
    if (!includeMeta && cfg && Number.isInteger(cfg.hubLim) && cfg.hubLim > 0 && list.length > cfg.hubLim) {
      list = list.slice(0, cfg.hubLim);
    } else if (list.length > 40) {
      list = list.slice(0, 40);
    }

    return list.map(it => {
      const qLabel = it.res >= 2160 ? "4K" : (it.res ? (it.res + "p") : "SD");
      const metaLine = [
        qLabel,
        it.sizeStr || null,
        it.seeds ? (it.seeds + " seed") : null,
        it.codecs.slice(0, 3).join(" · ") || null,
        it.langs.length ? it.langs.map(x => x.toUpperCase()).slice(0, 3).join("/") : null,
      ].filter(Boolean).join(" · ");
      const streamUrl = it.directUrl || buildMagnet(it.infoHash, it.fileName, it.sources);
      const isDebrid = Boolean(it.directUrl);

      if (target === "nuvio") {
        const nuvioObj = {
          name: it.sourceName + (isDebrid ? " (Debrid)" : " (Torrent)"),
          title: metaLine + "\n" + it.fileName,
          quality: qLabel,
          url: streamUrl,
          infoHash: it.infoHash || undefined,
          fileIdx: it.fileIdx,
          type: isDebrid ? "http" : "torrent",
          size: it.sizeStr || "",
          seeds: it.seeds || 0,
        };
        if (includeMeta) nuvioObj._torMeta = { res: it.res || 0, sizeBytes: it.sizeBytes || 0, sizeStr: it.sizeStr || "", seeds: it.seeds || 0, langs: Array.isArray(it.langs) ? it.langs : [], mediaMeta: it.mediaMeta || null, sourceName: it.sourceName || "Torrent", isDebrid, sources: Array.isArray(it.sources) ? it.sources : [] };
        return nuvioObj;
      }
      const stremioObj = {
        name: (isDebrid ? "Lanettirr Debrid\n" : "Lanettirr Torrent\n") + qLabel + " · " + it.sourceName,
        title: it.fileName + "\n" + metaLine,
        behaviorHints: {
          bingeGroup: "lanettirr-torrent-" + qLabel,
          filename: it.fileName,
        },
      };
      if (isDebrid) {
        stremioObj.url = it.directUrl;
      } else {
        stremioObj.infoHash = it.infoHash;
        stremioObj.sources = it.sources.length ? it.sources : DEFAULT_TRACKERS.map(t => "tracker:" + t);
      }
      if (it.fileIdx !== undefined) stremioObj.fileIdx = it.fileIdx;
      if (it.sizeBytes > 0) stremioObj.behaviorHints.videoSize = it.sizeBytes;
      if (includeMeta) stremioObj._torMeta = { res: it.res || 0, sizeBytes: it.sizeBytes || 0, sizeStr: it.sizeStr || "", seeds: it.seeds || 0, langs: Array.isArray(it.langs) ? it.langs : [], mediaMeta: it.mediaMeta || null, sourceName: it.sourceName || "Torrent", isDebrid };
      return stremioObj;
    });
  }

  return { TORRENT_SOURCES, getTorrentStreams, buildMagnet, resolveSourceConfig, getSourceHealth };
}

module.exports = { createTorrentManager, TORRENT_SOURCES, sanitizeTorOv, resolveSourceConfig, parseQualityRes };

