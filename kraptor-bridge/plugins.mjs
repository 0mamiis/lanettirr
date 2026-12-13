// Repo loading + stream validation helpers for Nuvio JS plugin repositories.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
	safeCurlText,
	safeCurlHead,
	safeCurlTextSync,
	safeCurlHeadSync,
} from "./safe-curl.mjs";

const dir = path.dirname(fileURLToPath(import.meta.url));
const CACHE = path.join(dir, "cache");
fs.mkdirSync(CACHE, { recursive: true });
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

export const REPOS = [
	{ id: "hansmega", group: "tr", url: "https://raw.githubusercontent.com/pnthancyb/hans-mega/main/manifest.json" },
	{ id: "rareanime", group: "foreign", url: "https://raw.githubusercontent.com/rareanimeaddon-blip/Nuvio-plugins/main/manifest.json" },
	{ id: "anthology", group: "tr", url: "https://raw.githubusercontent.com/falsisdev/anthology/main/manifest.json" },
	{ id: "patr0n", group: "tr", url: "https://raw.githubusercontent.com/patr0nq/nuvioaddons/refs/heads/main/manifest.json" },
	{ id: "csnuvio", group: "tr", url: "https://raw.githubusercontent.com/csprofesor/csnuvio/main/manifest.json" },
	{ id: "wiosinema", group: "tr", url: "https://raw.githubusercontent.com/Wiojelt/Nuvio-Addons/main/manifest.json" },
	{ id: "manitux", group: "tr", url: "https://raw.githubusercontent.com/manitux-app/nuvio-plugins/refs/heads/main/manifest.json" },
	{ id: "izlelan", group: "tr", url: "https://izlelan.com/manifest.json" },
	{ id: "manitux-test", group: "tr", url: "https://raw.githubusercontent.com/manitux-app/nuvio-test-plugins/refs/heads/main/manifest.json" },
	{ id: "dexter", group: "tr", url: "https://raw.githubusercontent.com/justemir84/nuvio-dexter-plugin/main/manifest.json" },
	{ id: "jasoelys", group: "tr", url: "https://nuvio.jasoelys.workers.dev/manifest.json" },
	{ id: "k-dizibox", group: "tr", url: "https://raw.githubusercontent.com/kratoskrator/dizibox-nuvio/HEAD/manifest.json" },
	{ id: "k-hdfc", group: "tr", url: "https://raw.githubusercontent.com/kratoskrator/hdfilmcehennemi-nuvio/HEAD/manifest.json" },
	{ id: "k-diziyou", group: "tr", url: "https://raw.githubusercontent.com/kratoskrator/diziyou-nuvio/HEAD/manifest.json" },
	{ id: "wiocinema", group: "foreign", url: "https://raw.githubusercontent.com/Wiojelt/Nuvio-Addons/main/wiocinema/manifest.json" },
	{ id: "yoruix", group: "foreign", url: "https://raw.githubusercontent.com/yoruix/nuvio-providers/refs/heads/main/manifest.json" },
	{ id: "allinone", group: "foreign", url: "https://raw.githubusercontent.com/ktsevents/nuvio/HEAD/manifest.json" },
];

function normalizeHeadOpts(headersOrOpts, referer, range) {
	if (
		referer === undefined &&
		range === undefined &&
		headersOrOpts &&
		typeof headersOrOpts === "object" &&
		("headers" in headersOrOpts || "referer" in headersOrOpts || "range" in headersOrOpts || "maxTime" in headersOrOpts)
	) {
		return { userAgent: UA, ...headersOrOpts };
	}
	return { headers: headersOrOpts || {}, referer, range, userAgent: UA };
}

export async function curlTextAsync(url, { headers = {}, referer, maxTime = 30 } = {}) {
	return safeCurlText(url, { headers, referer, maxTime, userAgent: UA });
}

export async function curlHeadAsync(url, headersOrOpts, referer, range) {
	return safeCurlHead(url, normalizeHeadOpts(headersOrOpts, referer, range));
}

export function curlText(url, { headers = {}, referer, maxTime = 30 } = {}) {
	return safeCurlTextSync(url, { headers, referer, maxTime, userAgent: UA });
}

export function curlHead(url, headersOrOpts, referer, range) {
	return safeCurlHeadSync(url, normalizeHeadOpts(headersOrOpts, referer, range));
}

const key = (s) => crypto.createHash("sha1").update(s).digest("hex").slice(0, 16);

export async function cachedTextAsync(url, ttlMs = 6 * 3600 * 1000) {
	const f = path.join(CACHE, key(url) + ".txt");
	try {
		const st = await fs.promises.stat(f);
		if (Date.now() - st.mtimeMs < ttlMs) return await fs.promises.readFile(f, "utf8");
	} catch {}
	const t = await curlTextAsync(url);
	if (t && t.length > 20) {
		try { await fs.promises.writeFile(f, t); } catch {}
	}
	return t;
}

export function cachedText(url, ttlMs = 6 * 3600 * 1000) {
	const f = path.join(CACHE, key(url) + ".txt");
	try { if (Date.now() - fs.statSync(f).mtimeMs < ttlMs) return fs.readFileSync(f, "utf8"); } catch {}
	const t = curlText(url);
	if (t && t.length > 20) fs.writeFileSync(f, t);
	return t;
}

function parseRepoManifest(repo, raw) {
	let man;
	try { man = JSON.parse(raw); } catch { return []; }
	let baseOrigin = "";
	try { baseOrigin = new URL(repo.url).origin; } catch { return []; }
	const out = [];
	for (const s of man.scrapers || []) {
		if (s.enabled === false || !s.filename) continue;
		let resolvedUrl;
		try {
			resolvedUrl = new URL(String(s.filename), repo.url);
		} catch { continue; }
		if ((resolvedUrl.protocol !== "http:" && resolvedUrl.protocol !== "https:") || resolvedUrl.origin !== baseOrigin) continue;
		out.push({
			repo: repo.id,
			repoUrl: repo.url,
			group: repo.group,
			id: s.id,
			name: s.name,
			filename: s.filename,
			codeUrl: resolvedUrl.toString(),
			types: s.supportedTypes || [],
			langs: s.contentLanguage || [],
		});
	}
	return out;
}

export async function loadScrapersAsync(repos = REPOS) {
	const lists = await Promise.all(
		repos.map(async (repo) => {
			try {
				const raw = await cachedTextAsync(repo.url);
				return parseRepoManifest(repo, raw);
			} catch {
				return [];
			}
		})
	);
	return lists.flat();
}

export function loadScrapers(repos = REPOS) {
	const out = [];
	for (const repo of repos) {
		try {
			const raw = cachedText(repo.url);
			out.push(...parseRepoManifest(repo, raw));
		} catch { continue; }
	}
	return out;
}

const RES = (q) => { const m = String(q || "").match(/(\d{3,4})p|(4k|2160|1440|2k)/i); if (!m) return 0; if (m[1]) return +m[1]; const t = m[2].toLowerCase(); return t === "4k" || t === "2160" ? 2160 : 1440; };
export const resOf = RES;

function pickBestVariant(text) {
	const lines = text.split(/\r?\n/).map((l) => l.trim());
	let best = null, bw = -1, res = "";
	for (let i = 0; i < lines.length; i++) {
		if (lines[i].startsWith("#EXT-X-STREAM-INF")) {
			const b = Number(lines[i].match(/BANDWIDTH=(\d+)/)?.[1] || 0);
			const rs = lines[i].match(/RESOLUTION=(\d+x\d+)/)?.[1] || "";
			const u = lines.slice(i + 1).find((x) => x && !x.startsWith("#"));
			if (u && b >= bw) { bw = b; best = u; res = rs; }
		}
	}
	return { best, res };
}

function measurePlaylist(pl) {
	let sec = 0, segs = 0, first = null;
	const lines2 = pl.split(/\r?\n/);
	for (let i = 0; i < lines2.length; i++) {
		const m = lines2[i].match(/^#EXTINF:([\d.]+)/);
		if (m) {
			sec += parseFloat(m[1]);
			segs++;
			if (!first) first = lines2.slice(i + 1).find((x) => x && !x.startsWith("#"));
		}
	}
	return { sec, segs, first };
}

export function probeLangFromText(text, guess) {
	if (!/^#EXTM3U/.test(String(text || "").trim())) return guess === "Dublaj" ? "?" : guess;
	const media = text.split(/\r?\n/).filter((l) => /^#EXT-X-MEDIA:/.test(l));
	const aud = media.filter((l) => /TYPE=AUDIO/.test(l));
	const sub = media.filter((l) => /TYPE=SUBTITLES/.test(l));
	const isTr = (l) => /LANGUAGE="(tr|tur)[^"]*"|NAME="[^"]*(t[uü]rk|turkish)/i.test(l);
	if (aud.some(isTr)) return "Dublaj";
	if (aud.length && !aud.some(isTr)) return sub.some(isTr) || guess === "Altyazı" || guess === "Dublaj" ? "Altyazı" : "Orijinal";
	return guess === "Dublaj" ? "?" : guess;
}

export async function probeLang(r, guess, prefetchedText) {
	try {
		if (typeof prefetchedText === "string" && prefetchedText.length) {
			return probeLangFromText(prefetchedText, guess);
		}
		if (!/\.m3u8/i.test(r.url) && !/mpegurl/i.test(r.type || "")) return guess === "Dublaj" ? "?" : guess;
		const t = await curlTextAsync(r.url, { headers: r.headers || {}, maxTime: 12 });
		return probeLangFromText(t, guess);
	} catch {
		return guess === "Dublaj" ? "?" : guess;
	}
}

export function sepAudioFromText(text) {
	const t = String(text || "");
	return /^\s*#EXTM3U/.test(t) && /#EXT-X-MEDIA:TYPE=AUDIO[^\n]*URI=/.test(t);
}

export async function sepAudio(r, prefetchedText) {
	try {
		if (typeof prefetchedText === "string" && prefetchedText.length) {
			return sepAudioFromText(prefetchedText);
		}
		if (/\.(mp4|mkv|webm|avi)(\?|$)/i.test(r.url)) return false;
		const t = await curlTextAsync(r.url, { headers: r.headers || {}, maxTime: 8 });
		return sepAudioFromText(t);
	} catch {
		return false;
	}
}

// Validate that a stream result is a direct, playable video: HLS with a real duration, or a large mp4.
export async function validateStreamAsync(r, { minSeconds = 600 } = {}) {
	const url = String(r.url || "");
	if (!/^https?:\/\//i.test(url)) return { ok: false, why: "no http url" };
	const headers = { ...(r.headers || {}) };
	const referer = headers.Referer || headers.referer;
	delete headers.Referer;
	delete headers.referer;
	const reqHeaders = { ...headers, ...(referer ? { Referer: referer } : {}) };
	try {
		const isM3u = /\.m3u8|\/m3u8|master\.txt|playlist/i.test(url) || /m3u8/i.test(JSON.stringify(r.type || ""));
		let text = "";
		if (isM3u) {
			text = await curlTextAsync(url, { headers: reqHeaders, maxTime: 25 });
		} else {
			const hd = await curlHeadAsync(url, headers, referer, "0-1023");
			const ct = hd.h["content-type"] || "";
			if (/mpegurl/i.test(ct)) {
				text = await curlTextAsync(url, { headers: reqHeaders, maxTime: 25 });
			} else {
				if (hd.status !== 200 && hd.status !== 206) return { ok: false, why: "http " + hd.status };
				const total = Number((hd.h["content-range"] || "").split("/")[1] || hd.h["content-length"] || 0);
				const video = /video|octet-stream|matroska|mp4/i.test(ct) || /\.(mp4|mkv|webm)(\?|$)/i.test(url);
				if (!video) return { ok: false, why: "not video: " + ct.slice(0, 30) };
				if (total && total < 30 * 1024 * 1024) return { ok: false, why: "too small " + total };
				return { ok: true, kind: "file", mb: total ? Math.round(total / 1048576) : null };
			}
		}
		if (!/^#EXTM3U/.test(text.trim())) return { ok: false, why: "not a playlist" };
		let pl = text, base = url, res = "";
		if (/#EXT-X-STREAM-INF/.test(text)) {
			const picked = pickBestVariant(text);
			if (!picked.best) return { ok: false, why: "no variants" };
			res = picked.res;
			base = new URL(picked.best, url).toString();
			pl = await curlTextAsync(base, { headers: reqHeaders, maxTime: 25 });
		}
		const { sec, first } = measurePlaylist(pl);
		if (sec < minSeconds) return { ok: false, why: "short " + Math.round(sec) + "s" };
		if (first) {
			const su = new URL(first.trim(), base).toString();
			const hd = await curlHeadAsync(su, headers, referer, "0-1023");
			if (hd.status !== 200 && hd.status !== 206) return { ok: false, why: "segment http " + hd.status };
		}
		return { ok: true, kind: "hls", seconds: sec, minutes: Math.round(sec / 60), res, masterText: text, playlistText: pl };
	} catch (e) {
		return { ok: false, why: String(e.message).slice(0, 60) };
	}
}

export function validateStream(r, { minSeconds = 600 } = {}) {
	const url = String(r.url || "");
	if (!/^https?:\/\//i.test(url)) return { ok: false, why: "no http url" };
	const headers = { ...(r.headers || {}) };
	const referer = headers.Referer || headers.referer;
	delete headers.Referer;
	delete headers.referer;
	const reqHeaders = { ...headers, ...(referer ? { Referer: referer } : {}) };
	try {
		const isM3u = /\.m3u8|\/m3u8|master\.txt|playlist/i.test(url) || /m3u8/i.test(JSON.stringify(r.type || ""));
		let text = "";
		if (isM3u) {
			text = curlText(url, { headers: reqHeaders, maxTime: 25 });
		} else {
			const hd = curlHead(url, headers, referer, "0-1023");
			const ct = hd.h["content-type"] || "";
			if (/mpegurl/i.test(ct)) {
				text = curlText(url, { headers: reqHeaders, maxTime: 25 });
			} else {
				if (hd.status !== 200 && hd.status !== 206) return { ok: false, why: "http " + hd.status };
				const total = Number((hd.h["content-range"] || "").split("/")[1] || hd.h["content-length"] || 0);
				const video = /video|octet-stream|matroska|mp4/i.test(ct) || /\.(mp4|mkv|webm)(\?|$)/i.test(url);
				if (!video) return { ok: false, why: "not video: " + ct.slice(0, 30) };
				if (total && total < 30 * 1024 * 1024) return { ok: false, why: "too small " + total };
				return { ok: true, kind: "file", mb: total ? Math.round(total / 1048576) : null };
			}
		}
		if (!/^#EXTM3U/.test(text.trim())) return { ok: false, why: "not a playlist" };
		let pl = text, base = url, res = "";
		if (/#EXT-X-STREAM-INF/.test(text)) {
			const picked = pickBestVariant(text);
			if (!picked.best) return { ok: false, why: "no variants" };
			res = picked.res;
			base = new URL(picked.best, url).toString();
			pl = curlText(base, { headers: reqHeaders, maxTime: 25 });
		}
		const { sec, first } = measurePlaylist(pl);
		if (sec < minSeconds) return { ok: false, why: "short " + Math.round(sec) + "s" };
		if (first) {
			const su = new URL(first.trim(), base).toString();
			const hd = curlHead(su, headers, referer, "0-1023");
			if (hd.status !== 200 && hd.status !== 206) return { ok: false, why: "segment http " + hd.status };
		}
		return { ok: true, kind: "hls", seconds: sec, minutes: Math.round(sec / 60), res, masterText: text, playlistText: pl };
	} catch (e) {
		return { ok: false, why: String(e.message).slice(0, 60) };
	}
}
