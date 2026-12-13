const BRIDGE_ORIGIN = process.env.BRIDGE_ORIGIN || "http://127.0.0.1:7000";
// Runs whitelisted Nuvio JS scrapers (working.json) for a Stremio id and returns validated streams.
import fs from "node:fs";
import {
	loadScrapersAsync,
	cachedTextAsync,
	validateStreamAsync,
	probeLang,
	sepAudio,
	resOf,
} from "./plugins.mjs";
import { runScraper } from "./nuvio-host.mjs";
import { preserveSpecialSeason, matchesEpisode, matchesSpecialDuration } from "./episode-match.mjs";

const TMDB = process.env.TMDB_API_KEY || "8265bd1679663a7ea12ac168da84d2e8";
const IMDB_RE = /^tt\d{5,12}$/;
let all = null;
let initPromise = null;

async function init() {
	if (all) return all;
	if (!initPromise) {
		initPromise = (async () => {
			const wl = JSON.parse(await fs.promises.readFile(new URL("./working.json", import.meta.url), "utf8"));
			const scrapers = await loadScrapersAsync();
			const byKey = new Map(scrapers.map((s) => [s.repo + "|" + s.name, s]));
			all = wl.map((w) => ({ ...w, s: byKey.get(w.repo + "|" + w.name) })).filter((w) => w.s);
			return all;
		})().catch((err) => {
			initPromise = null;
			throw err;
		});
	}
	return initPromise;
}

const tmdbCache = new Map();
async function toTmdb(imdb, type) {
	if (!IMDB_RE.test(String(imdb || ""))) return null;
	const cacheKey = type + ":" + imdb;
	if (tmdbCache.has(cacheKey)) return tmdbCache.get(cacheKey);
	try {
		const res = await fetch(
			"https://api.themoviedb.org/3/find/" + encodeURIComponent(imdb) + "?external_source=imdb_id&api_key=" + encodeURIComponent(TMDB),
			{ signal: AbortSignal.timeout(10000) }
		);
		if (!res.ok) return null;
		const d = await res.json();
		const id = (type === "movie" ? d.movie_results : d.tv_results)?.[0]?.id || null;
		if (id) {
			tmdbCache.set(cacheKey, id);
			while (tmdbCache.size > 300) tmdbCache.delete(tmdbCache.keys().next().value);
		}
		return id;
	} catch {
		return null;
	}
}

export const lang = (r) => {
	const t = [r.title, r.name, r.quality, r.language].join(" ").toLowerCase();
	if (/dublaj|turkish\s+dub/i.test(t)) return "Dublaj";
	if (/altyaz|\bsub(?:title)?s?\b/i.test(t)) return "Altyazı";
	if (/t[üu]rk[çc]e/i.test(t)) return "Dublaj";
	if (/orijinal|original/i.test(t)) return "Orijinal";
	return "";
};

const label = (r) => { const n = resOf(r.quality || r.title || r.name); return n >= 2160 ? "4K" : n >= 1440 ? "2K" : n ? n + "p" : ""; };
const px = (u, h) => buildSignedPxUrl(BRIDGE_ORIGIN, u, h?.Referer || h?.referer || "", h?.Origin || h?.origin || "");

export async function pluginStreams(type, id, sink, log = () => {}) {
	const [imdb, se, ep] = String(id || "").split(":");
	if (!IMDB_RE.test(imdb)) return sink;
	const sNum = se === undefined || se === "" ? NaN : Number(se);
	const eNum = ep === undefined || ep === "" ? NaN : Number(ep);
	if (type === "series" && (!Number.isInteger(sNum) || sNum < 0 || !Number.isInteger(eNum) || eNum < 1)) return sink;
	await init();
	const tmdbId = await toTmdb(imdb, type === "series" ? "tv" : "movie");
	if (!tmdbId) return sink;
	const args = type === "series" ? { tmdbId: String(tmdbId), mediaType: "tv", season: sNum, episode: eNum } : { tmdbId: String(tmdbId), mediaType: "movie" };
	const special = type === "series" && args.season === 0;
	let specialMinutes = 0;
	if (special) {
		try {
			const response = await fetch(
				"https://api.themoviedb.org/3/tv/" + encodeURIComponent(String(tmdbId)) + "/season/0/episode/" + encodeURIComponent(String(args.episode)) + "?api_key=" + encodeURIComponent(TMDB),
				{ signal: AbortSignal.timeout(7000) }
			);
			if (response.ok) specialMinutes = Number((await response.json()).runtime) || 0;
		} catch {}
	}
	let foreign = 0;
	const ok = (w) => !w.s.types.length || w.s.types.some((t) => (type === "series" ? /tv|series|anime/i : /movie/i).test(t));
	const jobs = all.filter(ok).map(async (w) => {
		try {
			let code = await cachedTextAsync(w.s.codeUrl);
			if (special) code = preserveSpecialSeason(code, w.repo, w.name);
			const { results } = await runScraper({ code, filename: w.s.filename, scraperId: w.s.id, args, tmdbApiKey: TMDB, timeoutMs: 35000 });
			const cand = (results || []).filter((r) => r && r.url && !r.infoHash).slice(0, 6);
			let n = 0;
			for (const r of cand) {
				if (n >= 1) break;
				if (type === "series" && !matchesEpisode(r, args.season, args.episode)) { log("episode mismatch rejected", w.name, id); continue; }
				const g0 = lang(r);
				if (w.group !== "foreign" && g0 === "Orijinal") continue;
				const v = await validateStreamAsync(r, { minSeconds: special ? 30 : type === "series" ? 600 : 1800 });
				if (!v.ok) continue;
				if (special && !matchesSpecialDuration(v.seconds, specialMinutes)) { log("special duration mismatch rejected", w.name, id, v.seconds, "expected minutes", specialMinutes); continue; }
				const L = w.group === "foreign" ? "" : await probeLang(r, g0, v.masterText);
				if (w.group !== "foreign" && L === "Orijinal") continue;
				if (w.group === "foreign") { if (foreign >= 4) break; foreign++; }
				n++;
				const isHls = /\.m3u8/i.test(r.url) || /mpegurl/i.test(r.type || "");
				let url = r.headers && Object.keys(r.headers).length ? px(r.url, r.headers) : r.url;
				if (w.tx) url = buildSignedTxUrl(BRIDGE_ORIGIN, px(r.url, r.headers || {}), false);
				else if (await sepAudio(r, v.masterText)) url = buildSignedTxUrl(BRIDGE_ORIGIN, px(r.url, r.headers || {}), true);
				sink.push({
					name: (w.group === "foreign" ? "Yabanci" : "TR") + (L && L !== "?" ? " " + L : " (dil belirsiz)") + " · " + w.name + (label(r) ? " " + label(r) : ""),
					_l: L,
					title: String(r.title || r.name || w.name),
					url: isHls && !/\.m3u8/i.test(url.split("#")[0]) ? url + "#.m3u8" : url,
					_res: resOf(r.quality || r.title || ""),
					_g: w.group,
				});
			}
		} catch (e) { log("plugin", w.name, e.message); }
	});
	await Promise.allSettled(jobs);
	return sink;
}
import { buildSignedPxUrl, buildSignedTxUrl } from "./safe-curl.mjs";
