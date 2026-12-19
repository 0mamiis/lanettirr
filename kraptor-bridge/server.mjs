// Stremio addon built from Kraptor (cs-kraptor fork) provider logic ported to JavaScript.
// No CloudStream runtime needed: providers live in this folder (currently fhd.mjs).
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import pathMod from "node:path";
import crypto from "node:crypto";
import dns from "node:dns";
import net from "node:net";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import { canPlayDirect, fixTargetDuration } from './playback-compat.mjs';
import { rankStreams } from './smart-rank.mjs';
import { nativeRepoResponse } from './native-repo-gateway.mjs';
import { assertSafeHttpUrlSync, assertPublicUrlAsync, safeCurlBuffer, buildSignedPxUrl, buildSignedTxUrl, verifyPxPayload } from './safe-curl.mjs';
import { pinnedFetch } from '../unified/pinned-net.mjs';
const TXDIR = process.env.BRIDGE_TXDIR || pathMod.join(pathMod.dirname(fileURLToPath(import.meta.url)), "tx");
fs.mkdirSync(TXDIR, { recursive: true });
function resolveFfmpeg() {
	if (process.env.FFMPEG_PATH) return process.env.FFMPEG_PATH;
	const la = process.env.LOCALAPPDATA;
	if (la) {
		const link = pathMod.join(la, "Microsoft", "WinGet", "Links", "ffmpeg.exe");
		if (fs.existsSync(link)) return link;
		const pkgs = pathMod.join(la, "Microsoft", "WinGet", "Packages");
		try {
			for (const pkg of fs.readdirSync(pkgs)) {
				if (!pkg.startsWith("Gyan.FFmpeg")) continue;
				const pkgDir = pathMod.join(pkgs, pkg);
				for (const sub of fs.readdirSync(pkgDir)) {
					const bin = pathMod.join(pkgDir, sub, "bin", "ffmpeg.exe");
					if (fs.existsSync(bin)) return bin;
				}
			}
		} catch {}
	}
	return "ffmpeg";
}
const FFMPEG = resolveFfmpeg();
process.on("uncaughtException", (e) => console.log("uncaught", e && e.message));
process.on("unhandledRejection", (e) => console.log("unhandledRejection", e && e.message || e));
if (process.platform !== "win32") { try { process.on("SIGHUP", () => {}); } catch {} }
const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));
const IS_TERMUX = Boolean(process.env.IS_TERMUX === "1" || process.env.TERMUX_VERSION || (process.env.PREFIX && String(process.env.PREFIX).includes("com.termux")));
const IS_LOW_MEM = (() => {
	if (process.env.IS_LOW_MEM === "1") return true;
	if (process.env.IS_LOW_MEM === "0") return false;
	if (IS_TERMUX) return true;
	let memBytes = os.totalmem();
	if (process.platform === "linux") {
		for (const cg of ["/sys/fs/cgroup/memory.max", "/sys/fs/cgroup/memory/memory.limit_in_bytes"]) {
			try {
				const raw = fs.readFileSync(cg, "utf8").trim();
				if (!raw || raw === "max") continue;
				const n = Number(raw);
				if (Number.isFinite(n) && n > 0 && n < 1125899906842624) memBytes = Math.min(memBytes, n);
			} catch {}
		}
	}
	return memBytes > 0 && memBytes <= 4.5 * 1024 * 1024 * 1024;
})();
const CACHE_MAX = IS_LOW_MEM ? 40 : 120;
const NEXT_SEG_MAX = IS_LOW_MEM ? 400 : 2000;
const NEXT_SEG_TTL_MS = 10 * 60 * 1000;
const MCACHE_MAX = IS_LOW_MEM ? 30 : 100;
const CP_STATE_MAX = 64;
const CP_STATE_TTL_MS = 20_000;
const BB_RAW_MAX = IS_LOW_MEM ? 15 : 40;
const PLAYLIST_MAX_BYTES = 4 * 1024 * 1024;
const txJobs = new Map();
const txBySource = new Map();
const TX_MAX_ACTIVE = 2;
const TX_ACTIVE_IDLE_MS = 15 * 60 * 1000;
const TX_FINISHED_IDLE_MS = 10 * 60 * 1000;
const SEG = 6;
function buildTxFfmpegArgs(job) {
	return [
		"-hide_banner", "-loglevel", "error",
		"-protocol_whitelist", "http,https,tcp,tls,crypto",
		"-rw_timeout", "20000000",
		"-allowed_extensions", "ALL",
		"-extension_picky", "0",
		"-i", job.u,
		"-map", "0:v:0", "-map", "0:a:0?",
		...(job.copy
			? ["-c:v", "copy", "-c:a", "copy"]
			: ["-vf", "scale=-2:'min(1080,ih)'", "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p", "-force_key_frames", "expr:gte(t,n_forced*" + SEG + ")", "-c:a", "aac", "-b:a", "160k"]),
		"-f", "hls", "-hls_time", String(SEG), "-hls_list_size", "0", "-start_number", "0",
		"-hls_flags", "independent_segments+temp_file",
		"-hls_segment_filename", pathMod.join(job.dir, "s%05d.ts"),
		pathMod.join(job.dir, "idx_0.m3u8"),
	];
}
function txSpawn(job) {
	if (job.p) return;
	job.exited = false;
	job.code = null;
	const args = buildTxFfmpegArgs(job);
	const p = spawn(FFMPEG, args, { windowsHide: true });
	p.on("error", (e) => { log("ffmpeg spawn error", e.message); if (job.p === p) { job.exited = true; job.code = -1; job.error = e.message; job.finishedAt = Date.now(); } });
	p.stderr.on("data", (x) => log("ffmpeg", String(x).slice(0, 160)));
	p.on("exit", (c) => { if (job.p === p) { job.exited = true; job.code = c; job.finishedAt = Date.now(); } log("ffmpeg exit", c, "for", job.id); });
	job.p = p;
}
async function txStart(u, copy = false) {
	const sourceKey = crypto.createHash("sha1").update((copy ? "c:" : "t:") + u).digest("hex");
	let job = txJobs.get(txBySource.get(sourceKey));
	if (job && job.exited && job.code !== 0) { dropTxJob(job); job = null; }
	if (job) { job.lastAccess = Date.now(); return job; }
	const active = [...txJobs.values()].filter((x) => !x.exited).length;
	if (active >= TX_MAX_ACTIVE) { const e = new Error("transmux busy"); e.code = "busy"; throw e; }
	const id = crypto.randomBytes(6).toString("hex");
	const dir = pathMod.join(TXDIR, id);
	fs.mkdirSync(dir, { recursive: true });
	job = { id, dir, u, copy, p: null, exited: false, code: null, lastAccess: Date.now(), sourceKey };
	txJobs.set(id, job); txBySource.set(sourceKey, id); txSpawn(job);
	return job;
}
function dropTxJob(job) {
	if (!job) return;
	if (txJobs.get(job.id) === job) txJobs.delete(job.id);
	if (txBySource.get(job.sourceKey) === job.id) txBySource.delete(job.sourceKey);
	let cleaned = false;
	const removeDir = () => {
		if (cleaned) return;
		cleaned = true;
		try {
			fs.rmSync(job.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
		} catch (e) {
			log("tx cleanup failed", job.id, e.message);
		}
	};
	if (job.p && !job.exited) {
		const p = job.p;
		p.once("close", removeDir);
		p.once("exit", () => setTimeout(removeDir, 150).unref?.());
		try { p.kill(); } catch { removeDir(); }
	} else {
		removeDir();
	}
}
function cleanupTxJobs() {
	const now = Date.now();
	for (const job of txJobs.values()) {
		const ttl = job.exited ? TX_FINISHED_IDLE_MS : TX_ACTIVE_IDLE_MS;
		if (now - job.lastAccess > ttl) { log("tx idle cleanup", job.id, job.exited ? "finished" : "active"); dropTxJob(job); }
	}
	pruneCaches(now);
}
const txCleanupTimer = setInterval(cleanupTxJobs, 60_000);
txCleanupTimer.unref();
function shutdownTxJobs() { for (const job of [...txJobs.values()]) dropTxJob(job); }
function shutdownAll() { shutdownTxJobs(); shutdownPluginChild(); }
process.once("SIGTERM", () => { shutdownAll(); process.exit(0); });
process.once("SIGINT", () => { shutdownAll(); process.exit(0); });
const segName = (job, i) => pathMod.join(job.dir, "s" + String(i).padStart(5, "0") + ".ts");
function readTxPlaylist(job) {
	try {
		const raw = fs.readFileSync(pathMod.join(job.dir, "idx_0.m3u8"), "utf8");
		if (!raw.startsWith("#EXTM3U")) return null;
		const lines = raw.split(/\r?\n/);
		let lastSegment = -1;
		for (let i = 0; i < lines.length; i++) if (/^s\d{5}\.ts$/.test(lines[i])) lastSegment = i;
		if (lastSegment < 0) return null;
		const complete = job.exited && job.code === 0;
		const out = lines.slice(0, lastSegment + 1).filter((line) => !/^#EXT-X-PLAYLIST-TYPE:/.test(line) && !/^#EXT-X-START:/.test(line));
		const firstEntry = out.findIndex((line) => /^#EXTINF:/.test(line));
		out.splice(firstEntry < 0 ? out.length : firstEntry, 0,
			complete ? "#EXT-X-PLAYLIST-TYPE:VOD" : "#EXT-X-PLAYLIST-TYPE:EVENT",
			"#EXT-X-START:TIME-OFFSET=0.000,PRECISE=YES");
		if (complete) out.push("#EXT-X-ENDLIST");
		return out.join("\n") + "\n";
	} catch { return null; }
}
async function txSegment(job, k) {
	const name = "s" + String(k).padStart(5, "0") + ".ts";
	const listed = () => !!readTxPlaylist(job)?.split(/\r?\n/).includes(name);
	if (!listed()) return null;
	for (let i = 0; i < 20; i++) {
		if (fs.existsSync(segName(job, k))) return fs.readFileSync(segName(job, k));
		if (job.exited) return null;
		await sleepMs(100);
	}
	return null;
}

import { execFile } from "node:child_process";
import * as fhd from "./fhd.mjs";
import * as dy from "./diziyou.mjs";
import * as dp from "./dizipal.mjs";
import { fork } from "node:child_process";
const CHILD_IDLE_MS = Math.max(1_000, parseInt(process.env.KRAPTOR_CHILD_IDLE_MS || "", 10) || (IS_LOW_MEM ? 180_000 : 300_000));
let child = null, rseq = 0, lastChildActivity = 0, childIdleTimer = null;
const waiters = new Map();
function stopChildIdleTimer() {
	if (childIdleTimer) { clearInterval(childIdleTimer); childIdleTimer = null; }
}
function shutdownPluginChild() {
	stopChildIdleTimer();
	for (const w of [...waiters.values()]) w.finish();
	waiters.clear();
	if (child) {
		const c = child;
		child = null;
		try { c.kill(); } catch {}
	}
}
function ensureChildIdleTimer() {
	if (childIdleTimer) return;
	const tickMs = Math.min(30_000, Math.max(1_000, Math.floor(CHILD_IDLE_MS / 3)));
	childIdleTimer = setInterval(() => {
		if (!child) { stopChildIdleTimer(); return; }
		if (waiters.size === 0 && Date.now() - lastChildActivity >= CHILD_IDLE_MS) {
			const c = child;
			child = null;
			stopChildIdleTimer();
			try { c.kill(); } catch {}
		}
	}, tickMs);
	childIdleTimer.unref?.();
}
function getChild() {
	if (child && child.connected) {
		lastChildActivity = Date.now();
		ensureChildIdleTimer();
		return child;
	}
	if (child) {
		const old = child;
		child = null;
		stopChildIdleTimer();
		for (const w of [...waiters.values()]) w.finish();
		waiters.clear();
		try { old.kill(); } catch {}
	}
	const c = fork(new URL("./pluginchild.mjs", import.meta.url));
	child = c;
	lastChildActivity = Date.now();
	ensureChildIdleTimer();
	c.on("message", (m) => {
		const w = waiters.get(m.rid);
		if (!w) return;
		lastChildActivity = Date.now();
		w.sink.length = 0;
		w.sink.push(...m.snap);
		if (m.done) w.finish();
	});
	c.on("exit", () => {
		if (child === c) {
			child = null;
			stopChildIdleTimer();
			for (const w of [...waiters.values()]) w.finish();
			waiters.clear();
		}
	});
	return c;
}
function pluginStreams(type, id, sink) {
	return new Promise((res) => {
		const c = getChild();
		const rid = ++rseq;
		let settled = false;
		const finish = (val) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			waiters.delete(rid);
			res(val);
		};
		const timer = setTimeout(() => {
			try { if (c.connected) c.send({ cancel: true, rid }, () => {}); } catch {}
			finish();
		}, 60000);
		timer.unref?.();
		waiters.set(rid, { sink, finish });
		lastChildActivity = Date.now();
		try {
			c.send({ rid, type, id }, (err) => { if (err) finish([]); });
		} catch (err) {
			waiters.delete(rid);
			clearTimeout(timer);
			finish([]);
		}
	});
}

const PORT = Number(process.env.BRIDGE_PORT || 7000);
const ORIGIN = process.env.BRIDGE_ORIGIN || ("http://127.0.0.1:" + PORT);
const CACHE_MS = 10 * 60 * 1000;
const MANIFEST = {
	id: "local.kraptor.js",
	version: "4.0.0",
	name: "Feroxx Kekik (Kraptor devami)",
	description: "Feroxx/Kekik-cloudstream (güncel) sağlayıcılarının JS portu. Filmler: FullHDFilmizlesene. Diziler: DiziPal, DiziYou, DiziDAD (giriş isteyen kaynaklar elenir).",
	resources: [
		{ name: "stream", types: ["movie", "series"], idPrefixes: ["tt", "tv:"] },
		{ name: "meta", types: ["movie"], idPrefixes: ["tv:"] },
	],
	types: ["movie", "series"],
	idPrefixes: ["tt", "tv:"],
	catalogs: [],
};

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const norm = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
	.replace(/ı/g, "i").replace(/[^a-z0-9]+/g, " ").trim();
const IMDB_RE = /^tt\d{5,12}$/;
function parseSeason(se) {
	if (se === undefined || se === null || String(se).trim() === "") return 1;
	const n = Number(se);
	return Number.isInteger(n) && n >= 0 ? n : 1;
}
function withTimeout(p, ms, label) {
	let timer;
	return Promise.race([
		p,
		new Promise((_, rej) => { timer = setTimeout(() => rej(new Error("timeout " + label)), ms); }),
	]).finally(() => clearTimeout(timer));
}
function capMap(m, max) { while (m.size > max) m.delete(m.keys().next().value); }
function pruneTtlMap(map, ttlMs, maxEntries, now = Date.now()) {
	for (const [k, entry] of map) {
		if (!entry || typeof entry.t !== "number" || now - entry.t >= ttlMs) map.delete(k);
	}
	while (map.size > maxEntries) map.delete(map.keys().next().value);
}
function setTtlMapEntry(map, key, entry, ttlMs, maxEntries, now = Date.now()) {
	if (map.has(key)) map.delete(key);
	map.set(key, entry);
	pruneTtlMap(map, ttlMs, maxEntries, now);
}
function getTtlMapEntry(map, key, ttlMs, now = Date.now()) {
	const hit = map.get(key);
	if (!hit) return null;
	if (typeof hit.t !== "number" || now - hit.t >= ttlMs) {
		map.delete(key);
		return null;
	}
	return hit;
}
const cache = new Map();

async function j(url, opts) {
	const r = await fetch(url, opts && opts.signal ? opts : { ...(opts || {}), signal: AbortSignal.timeout(15000) });
	if (!r.ok) throw new Error(url + " -> " + r.status);
	return r.json();
}

async function wikidataTr(imdb) {
	if (!IMDB_RE.test(String(imdb || ""))) return null;
	const q = 'SELECT ?l WHERE { ?i wdt:P345 "' + imdb + '" . ?i rdfs:label ?l . FILTER(lang(?l)="tr") } LIMIT 1';
	const d = await j("https://query.wikidata.org/sparql?format=json&query=" + encodeURIComponent(q), {
		headers: { accept: "application/sparql-results+json", "user-agent": "kraptor-js/1.0 (local)" },
	});
	return d.results?.bindings?.[0]?.l?.value || null;
}

async function meta(type, imdb) {
	if (!IMDB_RE.test(String(imdb || ""))) return { name: null, year: null, tr: null };
	const d = await j("https://v3-cinemeta.strem.io/meta/" + encodeURIComponent(type) + "/" + encodeURIComponent(imdb) + ".json");
	const m = d.meta || {};
	const year = parseInt(String(m.year || m.releaseInfo || "").slice(0, 4), 10) || null;
	const tr = await withTimeout(wikidataTr(imdb), 8000, "wikidata").catch(() => null);
	return { name: m.name, year, tr };
}

const IGNORABLE_REQ_SUFFIX_RE = /^(?:us|uk|au|ca|tr|tv|series|the|mini|miniseries|movie|film|(?:19|20)\d{2})(?:\s+(?:us|uk|au|ca|tr|tv|series|the|mini|miniseries|movie|film|(?:19|20)\d{2}))*$/;
const IGNORABLE_SITE_NOISE_RE = /^(?:izle|full|hd|uhd|4k|1080p|720p|480p|turkce|turkish|dublaj|dub|altyazi|altyazili|sub|dual|film|filmi|dizi|dizisi|tv|series|movie|us|uk|au|ca|tr|yerli|yabanci|sansursuz|online|tek|parca|(?:19|20)\d{2})(?:\s+(?:izle|full|hd|uhd|4k|1080p|720p|480p|turkce|turkish|dublaj|dub|altyazi|altyazili|sub|dual|film|filmi|dizi|dizisi|tv|series|movie|us|uk|au|ca|tr|yerli|yabanci|sansursuz|online|tek|parca|(?:19|20)\d{2}))*$/;
function isIgnorableSiteSuffix(extra, year) {
	const cleaned = String(extra || "").replace(/\b(?:\d{1,2}\s*sezon|sezon\s*\d{1,2}|season\s*\d{1,2})\b/g, " ").replace(/\s+/g, " ").trim();
	if (!cleaned) return true;
	if (!IGNORABLE_SITE_NOISE_RE.test(cleaned)) return false;
	if (year) {
		const yrs = cleaned.match(/\b(?:19|20)\d{2}\b/g);
		if (yrs && yrs.some((y) => Math.abs(Number(y) - Number(year)) > 1)) return false;
	}
	return true;
}

function pick(results, titles, year) {
	const ts = titles.filter(Boolean).map(norm).filter(Boolean);
	let best = null, bestScore = 0;
	for (const r of results) {
		const names = [r.name, r.alt].filter(Boolean).map(norm);
		let s = 0;
		for (const t of ts) for (const n of names) {
			let c = 0;
			if (n === t) {
				c = 100;
			} else if (n.startsWith(t + " ")) {
				const extra = n.slice(t.length + 1).trim();
				if (ts.some((alt) => alt !== t && extra === alt)) c = 95;
				else if (isIgnorableSiteSuffix(extra, year)) c = 60;
			} else if (t.startsWith(n + " ")) {
				const missing = t.slice(n.length + 1).trim();
				if (IGNORABLE_REQ_SUFFIX_RE.test(missing)) c = 60;
			}
			if (c > s) s = c;
		}
		if (!s) continue;
		if (year && r.year) s += Math.abs(r.year - year) <= 1 ? 30 : -80;
		if (s > bestScore) { best = r; bestScore = s; }
	}
	return bestScore >= 90 ? best : null;
}

const PROXY_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
const CURL_MAX_BYTES = Math.max(8, Math.min(128, Number(process.env.CURL_MAX_MB || 48) || 48)) * 1024 * 1024;
function isSafeProxyTarget(raw) {
	try { assertSafeHttpUrlSync(raw); return true; } catch { return false; }
}
async function isSafeProxyTargetAsync(raw) {
	try { await assertPublicUrlAsync(raw); return true; } catch { return false; }
}
async function curlBuf(url, referer, origin, maxRedirects = 5) {
	const r = await safeCurlBuffer(url, {
		referer,
		origin,
		userAgent: PROXY_UA,
		maxTime: 40,
		maxBytes: CURL_MAX_BYTES,
		maxRedirects,
	});
	return { status: r.status, ct: r.ct, body: r.body, finalUrl: r.finalUrl || url };
}
const pxUrl = (u, r, o, ext = "") => buildSignedPxUrl(ORIGIN, u, r, o, ext);
function cleanHeaderVal(v) {
	return String(v || "").replace(/[\r\n\0]+/g, "").trim();
}
function buildProxyHeaders(q, req, { forwardRange = true } = {}) {
	const headers = {
		"user-agent": PROXY_UA,
		accept: "*/*",
		"accept-encoding": "identity",
	};
	const ref = cleanHeaderVal(q?.get?.("r"));
	const orig = cleanHeaderVal(q?.get?.("o"));
	if (ref) headers.referer = ref;
	if (orig) headers.origin = orig;
	if (forwardRange && req?.headers?.range) {
		const rng = cleanHeaderVal(req.headers.range);
		if (rng) headers.range = rng;
	}
	return headers;
}
function sanitizeProxyContentType(rawCt, reqPath = "", target = "") {
	if (reqPath.endsWith("/s.vtt")) return "text/vtt";
	if (reqPath.endsWith("/s.srt")) return "application/x-subrip";
	const base = String(rawCt || "").split(";")[0].trim().toLowerCase();
	if (/^(?:video|audio)\/[a-z0-9.+-]+$/.test(base)) return base;
	if (base === "application/vnd.apple.mpegurl" || base === "application/x-mpegurl" || base === "text/vtt" || base === "application/x-subrip" || base === "application/dash+xml" || base === "image/jpeg" || base === "image/png" || base === "image/webp") return base;
	if (target && (!base || base === "text/plain" || base === "application/octet-stream")) {
		if (/\.vtt(\?|#|$)/i.test(target)) return "text/vtt";
		if (/\.srt(\?|#|$)/i.test(target)) return "application/x-subrip";
	}
	if (base === "application/octet-stream") return base;
	return "application/octet-stream";
}
// FFmpeg/mpv re-reads playlists with Range requests. Without 206 + Content-Length it hits a false EOF,
// which shows up as a black player with a 1 second duration.
function sendBody(req, res, body, contentType, status, baseHeaders) {
	const buf = Buffer.isBuffer(body) ? body : Buffer.from(body || "");
	const isHead = String(req?.method || "GET").toUpperCase() === "HEAD";
	const headers = { ...baseHeaders, "content-type": contentType, "accept-ranges": "bytes" };
	const range = req?.headers?.range;
	const total = buf.length;
	if (range && status === 200) {
		const match = /bytes=(\d*)-(\d*)/.exec(range);
		if (match && (match[1] !== "" || match[2] !== "")) {
			let start;
			let end;
			if (match[1] === "") { start = Math.max(0, total - Number(match[2] || 0)); end = total - 1; }
			else { start = Number(match[1]); end = match[2] === "" ? total - 1 : Math.min(Number(match[2]), total - 1); }
			if (total === 0 || Number.isNaN(start) || Number.isNaN(end) || start >= total || start > end) {
				res.writeHead(416, { ...headers, "content-range": "bytes */" + total });
				return res.end();
			}
			const slice = buf.subarray(start, end + 1);
			res.writeHead(206, { ...headers, "content-range": "bytes " + start + "-" + end + "/" + total, "content-length": String(slice.length) });
			return isHead ? res.end() : res.end(slice);
		}
	}
	res.writeHead(status, { ...headers, "content-length": String(total) });
	return isHead ? res.end() : res.end(buf);
}
function muxFix(text) {
	if (!/#EXT-X-STREAM-INF/.test(text) || !/#EXT-X-MEDIA:TYPE=AUDIO/.test(text)) return text;
	const vs = text.split("\n").filter((l) => l && !l.startsWith("#"));
	const safeDecode = (s) => { try { return decodeURIComponent(s); } catch { return s; } };
	if (!vs.length || !vs.every((l) => /-v\d+-a\d+\.m3u8/i.test(safeDecode(l)))) return text;
	return text.split("\n").filter((l) => !/^#EXT-X-MEDIA:TYPE=AUDIO/.test(l) && !/^#EXT-X-I-FRAME-STREAM-INF/.test(l)).map((l) => l.replace(/,AUDIO="[^"]*"/, "")).join("\n");
}
function rewritePlaylist(text, base, r, o, { strictPublic = false } = {}) {
	let nextIsPlaylist = false;
	return text.split("\n").map((line) => {
		const t = line.trim();
		if (!t) return line;
		if (t.startsWith("#")) {
			nextIsPlaylist = /^#EXT-X-STREAM-INF/.test(t);
			const ext = /^#EXT-X-KEY|^#EXT-X-SESSION-KEY/.test(t) ? "/k.key" : /^#EXT-X-MAP/.test(t) ? "/i.mp4" : "/p.m3u8";
			return line.replace(/([,:\s]URI=)(?:"([^"]*)"|'([^']*)'|([^,\s]+))/gi, (mm, prefix, u1, u2, u3) => {
				const u = u1 !== undefined ? u1 : (u2 !== undefined ? u2 : (u3 || ""));
				if (!u) return mm;
				let resolved;
				try {
					resolved = new URL(u, base).toString();
				} catch {
					if (strictPublic) throw Object.assign(new Error("forbidden playlist target"), { status: 403 });
					return mm;
				}
				if (strictPublic && !isSafeProxyTarget(resolved)) {
					throw Object.assign(new Error("forbidden playlist target"), { status: 403 });
				}
				let uriExt = ext;
				if (ext === "/p.m3u8") {
					if (/\.vtt(\?|#|$)/i.test(resolved)) uriExt = "/s.vtt";
					else if (/\.srt(\?|#|$)/i.test(resolved)) uriExt = "/s.srt";
				}
				return prefix + '"' + pxUrl(resolved, r, o, uriExt) + '"';
			});
		}
		let abs;
		try {
			abs = new URL(t, base).toString();
		} catch {
			nextIsPlaylist = false;
			if (strictPublic) throw Object.assign(new Error("forbidden playlist target"), { status: 403 });
			return line;
		}
		if (strictPublic && !isSafeProxyTarget(abs)) {
			nextIsPlaylist = false;
			throw Object.assign(new Error("forbidden playlist target"), { status: 403 });
		}
		let ext;
		if (nextIsPlaylist || /\.m3u8(\?|#|$)/i.test(abs)) ext = "/p.m3u8";
		else if (/\.vtt(\?|#|$)/i.test(abs)) ext = "/s.vtt";
		else if (/\.srt(\?|#|$)/i.test(abs)) ext = "/s.srt";
		else ext = "/s.ts";
		nextIsPlaylist = false;
		return pxUrl(abs, r, o, ext);
	}).join("\n");
}

async function seriesStreams(m, id, titles, sink = []) {
	const parts = id.split(":"); const season = parseInt(parts[1], 10), episode = parseInt(parts[2], 10);
	if (!Number.isInteger(season) || season < 0 || !Number.isInteger(episode) || episode < 1) return [];
	const ts = titles.map(norm);
	const out = sink;

	const DIZIPAL_ON = false; // site API removed (2026-10-20)
	// DiziPal: search API (English names + year), AES iframe, DPlayer m3u8 behind a referer-checking CDN (proxied).
	try {
		if (!DIZIPAL_ON) throw new Error('disabled');
		let rs = [];
		for (const t of titles) rs = rs.concat(await dp.search(t));
		const clean = (n) => norm(String(n).replace(/\s*T[üu]rk[çc]e Dublaj\s*/i, " "));
		const cands = [...new Map(rs.filter((r) => /series/i.test(r.type) && ts.includes(clean(r.name)) && (!m.year || !r.year || Math.abs(r.year - m.year) <= 2)).map((r) => [r.url, r])).values()];
		log("dizipal candidates:", cands.map((x) => x.name).join(", ") || "none");
		for (const cnd of cands.slice(0, 2)) {
			const ep = (await dp.episodes(cnd.url)).find((x) => x.season === season && x.episode === episode);
			if (!ep) continue;
			for (const x of await dp.streams(ep.url)) out.push({
				name: "Feroxx · DiziPal",
				title: m.name + " S" + season + "E" + episode + "\n" + (/dublaj/i.test(cnd.name) ? "Türkçe Dublaj" : "Altyazılı / çok dilli") + " (DPlayer)",
				url: pxUrl(x.url, x.referer, x.origin) + "#.m3u8",
				subtitles: (x.subs || []).map((s, i) => ({ id: "dp" + i, url: pxUrl(s.url, x.referer, x.origin), lang: s.lang })),
			});
		}
	} catch (e) { if (e.message !== "disabled") log("dizipal error", e.message); }

	// DiziYou: direct storage m3u8, matched by title (+ year).
	try {
		let rs = [];
		for (const t of titles) rs = rs.concat(await dy.search(t));
		const hit = rs.find((r) => ts.includes(norm(r.name)) && (!m.year || !r.year || Math.abs(r.year - m.year) <= 1));
		log("diziyou match:", hit ? hit.name + " " + hit.url : "none");
		if (hit) {
			const ep = (await dy.episodes(hit.url)).find((x) => x.season === season && x.episode === episode);
			if (ep) for (const x of await dy.streams(ep.url)) out.push({
				name: "Feroxx · DiziYou",
				title: m.name + " S" + season + "E" + episode + "\n" + x.label,
				url: x.url + "#.m3u8",
				subtitles: (x.subs || []).map((s, i) => ({ id: "dy" + i, url: s.url, lang: s.lang })),
			});
		}
	} catch (e) { log("diziyou error", e.message); }
	const rank = (n) => (/DiziYou/.test(n) ? 0 : /DiziPal/.test(n) ? 1 : 2);
	out.sort((x, y) => rank(x.name) - rank(y.name));
	return out;
}

async function baseStreams(type, id, metaPromise) {
	const cacheKey = "b:" + type + ":" + id;
	const hit = getTtlMapEntry(cache, cacheKey, CACHE_MS);
	if (hit) return hit.v;
	const m = await (metaPromise || meta(type, id.split(":")[0]));
	if (!m.name) return [];
	log("stream", id, "->", m.name, m.year || "", "tr:", m.tr || "-");
	const titles = [...new Set([m.tr, m.name].filter(Boolean))];
	if (type === "series") {
		const sink = [];
		const job = withTimeout(seriesStreams(m, id, titles, sink), 90000, "series").catch((e) => { log("series error", e.message); return sink; }).then((r) => { if (r.length) setTtlMapEntry(cache, cacheKey, { t: Date.now(), v: r }, CACHE_MS, CACHE_MAX); log("streams (final):", r.length); return r; });
		const ss = await Promise.race([job, new Promise((res) => setTimeout(() => res(null), 12000))]);
		if (ss) return ss;
		const rank = (n) => (/DiziYou/.test(n) ? 0 : /DiziPal/.test(n) ? 1 : 2);
		log("returning partial:", sink.length);
		return [...sink].sort((x, y) => rank(x.name) - rank(y.name));
	}
	let found = null;
	for (const t of titles) {
		const res = await fhd.search(t);
		found = pick(res, titles, m.year);
		if (found) break;
	}
	if (!found) { log("no match on FullHDFilmizlesene"); return []; }
	log("match:", found.name, found.url);
	const { out } = await withTimeout(fhd.streams(found.url), 60000, "streams");
	const streams = out.filter((s) => s.url).map((s) => ({
		name: "Kraptor · FHD",
		title: found.name + "\n" + s.label + " (RapidVid)",
		url: buildSignedTxUrl(ORIGIN, pxUrl(s.url, s.referer || "", s.referer ? s.referer.replace(/\/+$/, "") : ""), true),
		subtitles: (s.subs || []).map((x, i) => ({ id: "fhd" + i, url: x.url, lang: x.lang })),
	}));
	log("streams:", streams.length);
	if (streams.length) setTtlMapEntry(cache, cacheKey, { t: Date.now(), v: streams }, CACHE_MS, CACHE_MAX);
	return streams;
}


const mcache = new Map();
function merge(base, plug) {
	const seen = new Set();
	return [...base, ...plug].filter((x) => x && x.url && (seen.has(x.url) ? false : seen.add(x.url)));
}
import * as jet from "./prov_jetfilmizle.mjs";
import * as cm from "./prov_cizgimax.mjs";
import * as bb from "./bigbull.mjs";
const NEXT_SEG = new Map();   // parca sorgusu -> sonraki 3 parca (on-indirme icin)
function rememberSegs(pl, now = Date.now()) {
	const q = [];
	for (const l of pl.split(/\r?\n/)) {
		const i = l.indexOf("/px/s.ts?");
		if (i >= 0 && !l.startsWith("#")) q.push(l.slice(i + 9).trim());
	}
	for (let k = 0; k < q.length; k++) {
		const key = q[k];
		if (NEXT_SEG.has(key)) NEXT_SEG.delete(key);
		NEXT_SEG.set(key, { t: now, next: q.slice(k + 1, k + 4) });
	}
	pruneTtlMap(NEXT_SEG, NEXT_SEG_TTL_MS, NEXT_SEG_MAX, now);
}
const EGRESS_PORT = Number(process.env.EGRESS_PORT || 7301);
const CLIENT_PX = Object.fromEntries(["127.0.0.1", ...String(process.env.CLIENT_PX_IPS || "").split(",").map((s) => s.trim()).filter(Boolean)].map((ip) => [ip, 1]));
const cpState = new Map();
function pruneCaches(now = Date.now()) {
	pruneTtlMap(cache, CACHE_MS, CACHE_MAX, now);
	pruneTtlMap(mcache, CACHE_MS, MCACHE_MAX, now);
	pruneTtlMap(NEXT_SEG, NEXT_SEG_TTL_MS, NEXT_SEG_MAX, now);
	pruneTtlMap(cpState, CP_STATE_TTL_MS, CP_STATE_MAX, now);
}
const CACHE_LIMITS = {
	cacheMax: CACHE_MAX,
	mcacheMax: MCACHE_MAX,
	mcacheTtlMs: CACHE_MS,
	nextSegMax: NEXT_SEG_MAX,
	nextSegTtlMs: NEXT_SEG_TTL_MS,
	cpStateMax: CP_STATE_MAX,
	cpStateTtlMs: CP_STATE_TTL_MS,
};
function clientUp(ip) {
	const x = getTtlMapEntry(cpState, ip, CP_STATE_TTL_MS);
	if (x) return Promise.resolve(x.ok);
	return new Promise((ok) => {
		const so = net.connect(EGRESS_PORT, ip);
		const done = (v) => {
			so.destroy();
			setTtlMapEntry(cpState, ip, { ok: v, t: Date.now() }, CP_STATE_TTL_MS, CP_STATE_MAX);
			ok(v);
		};
		so.setTimeout(800, () => done(false));
		so.once("connect", () => done(true));
		so.once("error", () => done(false));
	});
}

const inflight = new Map();
async function streamsFor(type, id) {
	const key = type + ":" + id;
	const hit = getTtlMapEntry(mcache, key, CACHE_MS);
	if (hit) return hit.v;
	let st = inflight.get(key);
	if (!st) {
		st = { psink: [], base: [], extra: [], bsink: [] };
		inflight.set(key, st);
		const metaPromise = meta(type, id.split(":")[0]).catch(() => ({ name: null, year: null, tr: null }));
		const bbj = (async () => { const m = await metaPromise; const titles = [...new Set([m.tr, m.name].filter(Boolean))]; const [, se, ep] = id.split(":"); await bb.get({ type, titles, year: m.year, season: parseSeason(se), episode: +ep || 1, out: st.bsink, pxUrl, log }); })().catch((e) => log("bigbull error", e.message));
		const bj = baseStreams(type, id, metaPromise).then((r) => { st.base = r; }).catch(() => {});
		const pj = pluginStreams(type, id, st.psink, log).catch((e) => log("plugins", e.message));
		const ej = (async () => { const m = await metaPromise; const titles = [...new Set([m.tr, m.name].filter(Boolean))]; if (type === "movie") { const rs = await withTimeout(jet.get({ type: "movie", titles, year: m.year, season: 0, episode: 0 }), 40000, "jet"); for (const x of rs) st.extra.push({ name: "Feroxx · JetFilmizle", title: m.name + "\n" + (x.label || "JetFilmizle"), url: (x.referer ? pxUrl(x.url, x.referer, x.origin) : x.url) + (/\.m3u8/i.test(x.url) ? "" : "#.m3u8"), subtitles: (x.subs || []).map((s, i) => ({ id: "jt" + i, url: s.url, lang: s.lang })) }); } else { const [, se, ep] = id.split(":"); const sNum = parseSeason(se), eNum = parseInt(ep, 10); if (!Number.isInteger(eNum) || eNum < 1) return; const rs = await withTimeout(cm.get({ type: "series", titles, season: sNum, episode: eNum, strict: true }), 40000, "cm"); for (const x of rs) st.extra.push({ name: "Feroxx · ÇizgiMax Dublaj", title: m.name + " S" + sNum + "E" + eNum + "\nTürkçe dublaj (" + (x.label || "ÇizgiMax") + ")", url: pxUrl(x.url, x.referer, x.origin) + (/\.m3u8/i.test(x.url) ? "" : "#.m3u8") }); } })().catch((e) => log("jet/cm error", e.message));
		st.all = Promise.all([bj, pj, ej, bbj]).then(async () => { const v = await rankStreams(merge([...st.base, ...st.extra, ...st.bsink], st.psink)); if (v.length) setTtlMapEntry(mcache, key, { t: Date.now(), v }, CACHE_MS, MCACHE_MAX); log("merged final:", v.length); }).finally(() => inflight.delete(key));
	}
	const t0 = Date.now();
	await Promise.race([st.all, new Promise((r) => { const iv = setInterval(() => { const n = merge([...st.base, ...st.extra, ...st.bsink], st.psink).length; const el = Date.now() - t0; if ((n >= 4 && el >= 4000) || el >= 9000) { clearInterval(iv); r(); } }, 300); st.all.finally(() => { clearInterval(iv); r(); }); })]);
	const v = await rankStreams(merge([...st.base, ...st.extra, ...st.bsink], st.psink), { probe: false }); log("merged returned:", v.length, "base", st.base.length, "plug", st.psink.length);
	return v;
}

function formatRewrittenPlaylist(rawText, target, ref, orig, opts = {}) {
	let pl = fixTargetDuration(muxFix(rewritePlaylist(rawText.replace(/^\uFEFF/, "").trimStart(), target, ref, orig, opts)));
	if (/#EXT-X-STREAM-INF/.test(pl)) { // drop absurdly heavy (remux-size) variants so playback does not stall
		const ls = pl.split(/\r?\n/), keep = []; let cnt = 0;
		for (let i = 0; i < ls.length; i++) if (ls[i].startsWith("#EXT-X-STREAM-INF")) cnt++;
		let skipNextUri = false;
		for (let i = 0; i < ls.length; i++) {
			const line = ls[i];
			const trimmed = line.trim();
			if (skipNextUri) {
				if (!trimmed || trimmed.startsWith("#")) {
					if (trimmed.startsWith("#EXT-X-STREAM-INF")) {
						skipNextUri = false;
					} else {
						if (!trimmed.startsWith("#EXT-X-I-FRAME-STREAM-INF")) keep.push(line);
						continue;
					}
				} else {
					skipNextUri = false;
					continue;
				}
			}
			const bw = +((line.match(/[:,]BANDWIDTH=(\d+)/) || [])[1] || 0);
			if (line.startsWith("#EXT-X-STREAM-INF") && bw > 12000000 && cnt > 1) { cnt--; skipNextUri = true; continue; }
			if (line.startsWith("#EXT-X-I-FRAME-STREAM-INF")) continue;
			keep.push(line);
		}
		pl = keep.join("\n");
	}
	try { rememberSegs(pl); } catch {}
	return pl;
}

function getDecodedStream(up) {
	if (!up?.nodeStream) return null;
	const ce = String(up.headers?.get?.("content-encoding") || "").split(",")[0].trim().toLowerCase();
	if (ce === "gzip" || ce === "x-gzip" || ce === "deflate" || ce === "br") {
		const dec = ce === "br"
			? zlib.createBrotliDecompress()
			: ce === "deflate"
				? zlib.createInflate()
				: zlib.createGunzip();
		up.nodeStream.on("error", (err) => {
			if (!dec.destroyed && !dec.readableEnded) {
				try { dec.destroy(err); } catch {}
			}
		});
		up.nodeStream.pipe(dec);
		return dec;
	}
	return up.nodeStream;
}

function buildStreamResponseHeaders(up, reqPath, target, ph) {
	const out = {
		...ph,
		"content-type": sanitizeProxyContentType(up.headers?.get?.("content-type"), reqPath, target),
	};
	for (const k of ["content-length", "content-range", "accept-ranges"]) {
		const v = up.headers?.get?.(k);
		if (v) out[k] = v;
	}
	if (!out["accept-ranges"]) out["accept-ranges"] = "bytes";
	const ce = String(up.headers?.get?.("content-encoding") || "").trim().toLowerCase();
	if (ce && ce !== "identity") delete out["content-length"];
	return out;
}

async function writeWithBackpressure(res, chunk) {
	if (!chunk || !chunk.length) return true;
	if (res.destroyed || res.writableEnded) return false;
	if (!res.write(chunk)) {
		await new Promise((ok) => {
			if (res.destroyed || res.writableEnded) return ok();
			const fin = () => { res.off("drain", fin); res.off("close", fin); res.off("error", fin); ok(); };
			res.once("drain", fin); res.once("close", fin); res.once("error", fin);
		});
	}
	return !res.destroyed && !res.writableEnded;
}

async function pipeIterToRes(req, res, up, outHeaders, iter, prefixBuf = null, stream = null) {
	const isHead = String(req?.method || "GET").toUpperCase() === "HEAD";
	res.writeHead(up.status || 200, outHeaders);
	if (isHead || !up.nodeStream) {
		try { await up.cancel?.(); } catch {}
		return res.end();
	}
	const src = stream || getDecodedStream(up);
	const cleanup = () => {
		if (src && src !== up.nodeStream) { try { src.destroy(); } catch {} }
		try { up.nodeStream.destroy(); } catch {}
	};
	res.once("close", cleanup);
	try {
		if (prefixBuf && prefixBuf.length > 0) {
			if (!(await writeWithBackpressure(res, prefixBuf))) { cleanup(); return; }
		}
		const it = iter || src[Symbol.asyncIterator]();
		while (true) {
			if (res.destroyed || res.writableEnded) { cleanup(); return; }
			const next = await it.next();
			if (next.done) break;
			if (!(await writeWithBackpressure(res, next.value))) { cleanup(); return; }
		}
		if (!res.writableEnded && !res.destroyed) res.end();
	} catch {
		cleanup();
		if (!res.writableEnded && !res.destroyed) { try { res.destroy(); } catch {} }
	} finally {
		res.off("close", cleanup);
	}
}

async function readBoundedFromIter(iter, initialBuf, maxBytes, up, stream = null) {
	const chunks = initialBuf && initialBuf.length ? [initialBuf] : [];
	let total = initialBuf ? initialBuf.length : 0;
	while (true) {
		const next = await iter.next();
		if (next.done) break;
		const c = Buffer.isBuffer(next.value) ? next.value : Buffer.from(next.value);
		total += c.length;
		if (total > maxBytes) {
			if (stream && stream !== up?.nodeStream) { stream.on("error", () => {}); try { stream.destroy(); } catch {} }
			try { await up.cancel?.(); } catch {}
			throw Object.assign(new Error("playlist too large"), { status: 413 });
		}
		chunks.push(c);
	}
	return chunks.length === 1 ? chunks[0] : Buffer.concat(chunks, total);
}

function isNonZeroRangeHeader(rangeHeader) {
	const m = /bytes=(\d+)-/.exec(String(rangeHeader || ""));
	return Boolean(m && Number(m[1]) > 0);
}

async function proxyUpstream(req, res, { path: reqPath, target, q, ph, fetchFn = pinnedFetch, curlFallback = curlBuf }) {
	const ref = cleanHeaderVal(q.get("r"));
	const orig = cleanHeaderVal(q.get("o"));
	const isHead = String(req.method || "GET").toUpperCase() === "HEAD";
	const isExplicitNonPlaylist = /\/px\/(s\.ts|i\.mp4|k\.key|s\.vtt|s\.srt)$/.test(reqPath)
		|| /\.(?:mp4|m4v|mkv|webm|avi|mov|ts|m4s|mp3|aac|flac|ogg|vtt|srt)(?:\?|#|$)/i.test(target);
	const isExplicitPlaylist = !isExplicitNonPlaylist && (reqPath === "/px/p.m3u8" || /\.(?:m3u8|m3u)(?:\?|#|$)/i.test(target));

	const ac = new AbortController();
	let activeUp = null;
	let activeStream = null;
	const onClose = () => {
		ac.abort();
		if (activeStream && activeStream !== activeUp?.nodeStream) { try { activeStream.destroy(); } catch {} }
		if (activeUp?.nodeStream) { try { activeUp.nodeStream.destroy(); } catch {} }
	};
	res.once("close", onClose);

	const doFetch = async ({ method, forwardRange }) => {
		const headers = buildProxyHeaders(q, req, { forwardRange });
		const opts = { method, headers, signal: ac.signal, timeoutMs: 45000, maxRedirects: 5 };
		try {
			const up = await fetchFn(target, opts);
			activeUp = up;
			return up;
		} catch (first) {
			if (!reqPath.endsWith("/s.ts") || first?.status === 403 || ac.signal.aborted) throw first;
			await sleepMs(250);
			if (ac.signal.aborted) throw first;
			const up = await fetchFn(target, opts);
			activeUp = up;
			return up;
		}
	};

	try {
		// 1. Direct streaming path for HEAD on non-playlist URLs.
		if (!isExplicitPlaylist && isHead) {
			const up = await doFetch({ method: isHead ? "HEAD" : "GET", forwardRange: true });
			const outHeaders = buildStreamResponseHeaders(up, reqPath, target, ph);
			return await pipeIterToRes(req, res, up, outHeaders, null, null);
		}

		// 2. Explicit playlist path (/px/p.m3u8 or .m3u8 target): buffer small playlist to rewrite; never cache non-2xx.
		if (isExplicitPlaylist) {
			let up = null;
			try {
				up = await doFetch({ method: "GET", forwardRange: false });
			} catch (err) {
				if (err?.status === 403 || ac.signal.aborted || !curlFallback) throw err;
				const cr = await curlFallback(target, ref, orig);
				const st = cr.status || 200;
				if (st >= 200 && st < 300) {
					const cBody = Buffer.isBuffer(cr.body) ? cr.body : Buffer.from(cr.body || "");
					const probe = cBody.subarray(0, 64).toString("utf8").replace(/^\uFEFF/, "").trimStart();
					if (probe.startsWith("#EXTM3U")) {
						const pl = formatRewrittenPlaylist(cBody.toString("utf8"), cr.finalUrl || target, ref, orig, { strictPublic: true });
						return sendBody(req, res, Buffer.from(pl, "utf8"), "application/vnd.apple.mpegurl", st, ph);
					}
				}
				return sendBody(req, res, cr.body, sanitizeProxyContentType(cr.ct, reqPath, target), st, ph);
			}
			const st = up.status || 200;
			if (st < 200 || st >= 300 || !up.nodeStream) {
				const outHeaders = buildStreamResponseHeaders(up, reqPath, target, ph);
				return await pipeIterToRes(req, res, up, outHeaders, null, null);
			}
			const decStream = getDecodedStream(up);
			activeStream = decStream;
			const body = await readBoundedFromIter(decStream[Symbol.asyncIterator](), null, PLAYLIST_MAX_BYTES, up, decStream);
			const probe = body.subarray(0, 64).toString("utf8").replace(/^\uFEFF/, "").trimStart();
			if (probe.startsWith("#EXTM3U")) {
				const pl = formatRewrittenPlaylist(body.toString("utf8"), up.url || target, ref, orig, { strictPublic: true });
				return sendBody(req, res, Buffer.from(pl, "utf8"), "application/vnd.apple.mpegurl", st, ph);
			}
			return sendBody(req, res, body, sanitizeProxyContentType(up.headers?.get?.("content-type"), reqPath, target), st, ph);
		}

		// 3. All other /px GETs (including video/mp4 or .mp4 targets): stream non-2xx and non-zero-Range 206 directly, peek 64 bytes on every other 2xx to catch #EXTM3U playlists without buffering media.
		const hadRange = Boolean(req.headers?.range);
		const nonZeroRange = isNonZeroRangeHeader(req.headers?.range);
		let up = await doFetch({ method: "GET", forwardRange: hadRange });
		let st = up.status || 200;
		const upCt = String(up.headers?.get?.("content-type") || "").toLowerCase();

		if (st < 200 || st >= 300 || !up.nodeStream) {
			const outHeaders = buildStreamResponseHeaders(up, reqPath, target, ph);
			return await pipeIterToRes(req, res, up, outHeaders, null, null);
		}
		if (/(?:mpegurl|m3u)/i.test(upCt)) {
			if (st === 206) {
				try { await up.cancel?.(); } catch {}
				up = await doFetch({ method: "GET", forwardRange: false });
				st = up.status || 200;
				if (st < 200 || st >= 300 || !up.nodeStream) {
					const outHeaders = buildStreamResponseHeaders(up, reqPath, target, ph);
					return await pipeIterToRes(req, res, up, outHeaders, null, null);
				}
			}
			const decStream = getDecodedStream(up);
			activeStream = decStream;
			const body = await readBoundedFromIter(decStream[Symbol.asyncIterator](), null, PLAYLIST_MAX_BYTES, up, decStream);
			const probe = body.subarray(0, 64).toString("utf8").replace(/^\uFEFF/, "").trimStart();
			if (probe.startsWith("#EXTM3U")) {
				const pl = formatRewrittenPlaylist(body.toString("utf8"), up.url || target, ref, orig, { strictPublic: true });
				return sendBody(req, res, Buffer.from(pl, "utf8"), "application/vnd.apple.mpegurl", st, ph);
			}
			return sendBody(req, res, body, sanitizeProxyContentType(upCt, reqPath, target), st, ph);
		}
		if (nonZeroRange && st === 206) {
			const outHeaders = buildStreamResponseHeaders(up, reqPath, target, ph);
			return await pipeIterToRes(req, res, up, outHeaders, null, null);
		}

		// Peek up to 1024 bytes from the (decompressed) stream to detect #EXTM3U playlists without buffering large files.
		const decStream = getDecodedStream(up);
		activeStream = decStream;
		const iter = decStream[Symbol.asyncIterator]();
		const peekChunks = [];
		let peekLen = 0;
		while (peekLen < 1024) {
			const next = await iter.next();
			if (next.done) break;
			const c = Buffer.isBuffer(next.value) ? next.value : Buffer.from(next.value);
			if (c.length) { peekChunks.push(c); peekLen += c.length; }
		}
		const prefixBuf = peekChunks.length === 0 ? Buffer.alloc(0) : (peekChunks.length === 1 ? peekChunks[0] : Buffer.concat(peekChunks, peekLen));
		const headProbe = prefixBuf.subarray(0, 1024).toString("utf8").replace(/^\uFEFF/, "").trimStart();
		if (headProbe.startsWith("#EXTM3U")) {
			let body;
			if (st === 206) {
				if (decStream && decStream !== up.nodeStream) { decStream.on("error", () => {}); try { decStream.destroy(); } catch {} }
				try { await up.cancel?.(); } catch {}
				up = await doFetch({ method: "GET", forwardRange: false });
				st = up.status || 200;
				if (st < 200 || st >= 300 || !up.nodeStream) {
					const outHeaders = buildStreamResponseHeaders(up, reqPath, target, ph);
					return await pipeIterToRes(req, res, up, outHeaders, null, null);
				}
				const decStream2 = getDecodedStream(up);
				activeStream = decStream2;
				body = await readBoundedFromIter(decStream2[Symbol.asyncIterator](), null, PLAYLIST_MAX_BYTES, up, decStream2);
			} else {
				body = await readBoundedFromIter(iter, prefixBuf, PLAYLIST_MAX_BYTES, up, decStream);
			}
			const pl = formatRewrittenPlaylist(body.toString("utf8"), up.url || target, ref, orig, { strictPublic: true });
			return sendBody(req, res, Buffer.from(pl, "utf8"), "application/vnd.apple.mpegurl", st, ph);
		}
		const outHeaders = buildStreamResponseHeaders(up, reqPath, target, ph);
		return await pipeIterToRes(req, res, up, outHeaders, iter, prefixBuf, decStream);
	} catch (err) {
		if (!res.headersSent && !res.writableEnded && (err?.status === 403 || err?.status === 413)) {
			res.writeHead(err.status, { ...ph, "content-type": "application/json; charset=utf-8" });
			return res.end(JSON.stringify({
				error: err.status === 403 ? "forbidden target" : "playlist too large",
				detail: err.message,
			}));
		}
		throw err;
	} finally {
		res.off("close", onClose);
	}
}

const server = http.createServer(async (req, res) => {
	const h = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "content-type": "application/json; charset=utf-8" };
	if (req.method === "OPTIONS") { res.writeHead(204, h); return res.end(); }
	let path = "";
	try {
		try { path = decodeURIComponent(new URL(req.url, "http://x").pathname); } catch { res.writeHead(400, h); return res.end(JSON.stringify({ error: "bad url" })); }
		log("REQ", req.method, path.startsWith("/px") ? "/px " + (new URL(req.url, "http://x").searchParams.get("u") || "").slice(0, 70) : path, (req.headers["user-agent"] || "").slice(0, 50), req.headers.range || "");
		if (await nativeRepoResponse(path, req, res)) return;
		if (path === "/tx/start") {
			if (String(req.headers["sec-fetch-site"] || "").toLowerCase() === "cross-site") { res.writeHead(403, { "content-type": "application/json; charset=utf-8" }); return res.end(JSON.stringify({ error: "cross-site request blocked" })); }
			const txQ = new URL(req.url, "http://x").searchParams;
			const u = txQ.get("u");
			const copyFlag = txQ.get("c") === "1" ? "1" : "0";
			const txSig = txQ.get("sig") || "";
			if (!u) { res.writeHead(400, h); return res.end("{}"); }
			if (!verifyPxPayload("tx|" + copyFlag + "|" + u, txSig)) { res.writeHead(403, h); return res.end(JSON.stringify({ error: "invalid signature" })); }
			{ let host = "?"; try { host = new URL(u).hostname; } catch {}
				log("txstart", new URL(req.url, "http://x").searchParams.get("c") === "1" ? "copy" : "transcode", host, req.headers.range || ""); }
			if (new URL(req.url, "http://x").searchParams.get("c") === "1") {
				let direct;
				try { direct = new URL(u); } catch {}
				// Accept both /px and token-prefixed /<token>/px paths (mobile bridge uses a token).
				const proxyPath = direct ? direct.pathname.replace(/^\//, "").replace(/^[0-9a-f]{16,}\//, "") : "";
				if (!direct || (direct.origin !== ORIGIN && direct.origin !== "http://127.0.0.1:" + PORT) || !(proxyPath === "px" || proxyPath.startsWith("px/"))) { res.writeHead(400, h); return res.end(JSON.stringify({ error: "copy mode requires a local proxied HLS URL" })); }
				res.writeHead(302, { location: direct.href, "access-control-allow-origin": "*", "cache-control": "no-store" }); return res.end();
			}
			let parsedInput;
			try { parsedInput = new URL(u); } catch { res.writeHead(400, h); return res.end(JSON.stringify({ error: "invalid url" })); }
			const txProxyPath = parsedInput.pathname.replace(/^\//, "").replace(/^[0-9a-f]{16,}\//, "");
			const localProxy = (parsedInput.origin === ORIGIN || parsedInput.origin === 'http://127.0.0.1:' + PORT) && (txProxyPath === 'px' || txProxyPath.startsWith('px/'));
			if (!localProxy && !(await isSafeProxyTargetAsync(u))) { res.writeHead(403, h); return res.end(JSON.stringify({ error: "forbidden target" })); }
			if (localProxy && await canPlayDirect(parsedInput.href, (process.env.FFPROBE_PATH || FFMPEG.replace(/ffmpeg(\.exe)?$/i, 'ffprobe$1')))) {
				log('direct compatible VOD; transcoding bypassed');
				res.writeHead(302, {location:parsedInput.href, 'access-control-allow-origin':'*', 'cache-control':'no-store'}); return res.end();
			}
			const txInput = localProxy ? parsedInput.href : buildSignedPxUrl("http://127.0.0.1:" + PORT, parsedInput.href);
			const job = await txStart(txInput, false);
			job.lastAccess = Date.now();
			for (let i = 0; i < 80; i++) {
				const pl = readTxPlaylist(job) || "";
				if (pl.includes("s00000.ts") && pl.includes("s00001.ts")) break;
				if (job.exited) { res.writeHead(502, h); return res.end(JSON.stringify({ error: "transmux failed", code: job.code })); }
				await sleepMs(250);
			}
			if (!readTxPlaylist(job)?.includes("s00000.ts")) { dropTxJob(job); res.writeHead(504, h); return res.end(JSON.stringify({ error: "transmux startup timeout" })); }
			res.writeHead(302, { location: "/tx/" + job.id + "/index.m3u8", "access-control-allow-origin": "*" }); return res.end();
		}
		const txm = path.match(/^\/tx\/([0-9a-f]{12})\/([\w.]+)$/);
		if (txm) {
			const job = txJobs.get(txm[1]);
			const ch = { "access-control-allow-origin": "*", "cache-control": "no-store" };
			if (!job) { res.writeHead(404, h); return res.end("{}"); }
			job.lastAccess = Date.now();
			if (txm[2] === "index.m3u8") {
				const pl = readTxPlaylist(job);
				if (!pl) return sendBody(req, res, Buffer.from("#EXTM3U\n", "utf8"), "application/vnd.apple.mpegurl", job.exited ? 502 : 503, { ...ch, "retry-after": "1" });
				return sendBody(req, res, Buffer.from(pl, "utf8"), "application/vnd.apple.mpegurl", 200, ch);
			}
			const sm = txm[2].match(/^s(\d{5})\.ts$/);
			if (sm) {
				const b = await txSegment(job, +sm[1]);
				if (!b) return sendBody(req, res, Buffer.from("{}"), "application/json; charset=utf-8", job.exited ? 404 : 504, ch);
				return sendBody(req, res, b, "video/mp2t", 200, ch);
			}
			res.writeHead(404, h); return res.end("{}");
		}

		if (path === "/px/s.ts" && !process.env.NO_CLIENT_PX) {   // video parcasi: izleyen cihazin kendi internetinden cekilsin
			if (String(req.headers["sec-fetch-site"] || "").toLowerCase() === "cross-site") { res.writeHead(403, { "content-type": "application/json; charset=utf-8" }); return res.end(JSON.stringify({ error: "cross-site request blocked" })); }
			const sQ = new URL(req.url, "http://x").searchParams;
			const pxTarget = sQ.get("u");
			if (!pxTarget || !/^https?:\/\//.test(pxTarget)) { res.writeHead(400, h); return res.end("{}"); }
			if (!verifyPxPayload("px|" + pxTarget + "|" + (sQ.get("r") || "") + "|" + (sQ.get("o") || ""), sQ.get("sig") || "")) { res.writeHead(403, h); return res.end(JSON.stringify({ error: "invalid signature" })); }
			if (!(await isSafeProxyTargetAsync(pxTarget))) { res.writeHead(403, h); return res.end(JSON.stringify({ error: "forbidden target" })); }
			const ip = String(req.socket.remoteAddress || "").trim().replace(/^::ffff:/, "").replace(/^::1$/, "127.0.0.1");
			if (net.isIP(ip) && CLIENT_PX[ip] && await clientUp(ip)) {
				const qs = req.url.slice(req.url.indexOf("?") + 1);
				const nxEntry = getTtlMapEntry(NEXT_SEG, qs, NEXT_SEG_TTL_MS);
				const nx = nxEntry?.next;
				const hostPort = net.isIP(ip) === 6 ? "[" + ip + "]:" + EGRESS_PORT : ip + ":" + EGRESS_PORT;
				res.writeHead(302, { location: "http://" + hostPort + "/px/s.ts?" + qs + (nx && nx.length ? "&nx=" + encodeURIComponent(JSON.stringify(nx)) : ""), "access-control-allow-origin": "*", "cache-control": "no-store" });
				return res.end();
			}
		}
		if (path === "/px" || path.startsWith("/px/")) {
			if (String(req.headers["sec-fetch-site"] || "").toLowerCase() === "cross-site") { res.writeHead(403, { "content-type": "application/json; charset=utf-8" }); return res.end(JSON.stringify({ error: "cross-site request blocked" })); }
			{ const t0 = Date.now(); const uq = (new URL(req.url, "http://x").searchParams.get("u") || "").slice(-45); res.on("close", () => log("PXRES", res.statusCode, res.writableFinished ? "ok" : "ABORTED", (Date.now() - t0) + "ms", res.getHeader("content-length") || (res.getHeader("transfer-encoding") || ""), uq)); }
			const q = new URL(req.url, "http://x").searchParams;
			const target = q.get("u");
			if (!target || !/^https?:\/\//.test(target)) { res.writeHead(400, h); return res.end("{}"); }
			if (!verifyPxPayload("px|" + target + "|" + (q.get("r") || "") + "|" + (q.get("o") || ""), q.get("sig") || "")) { res.writeHead(403, h); return res.end(JSON.stringify({ error: "invalid signature" })); }
			if (!(await isSafeProxyTargetAsync(target))) { res.writeHead(403, h); return res.end(JSON.stringify({ error: "forbidden target" })); }
			const ph = {
				"access-control-allow-origin": "*",
				"access-control-allow-headers": "*",
				"cache-control": "no-store",
				"x-content-type-options": "nosniff",
				"content-security-policy": "default-src 'none'; sandbox",
			};
			return await proxyUpstream(req, res, { path, target, q, ph });
		}
		const tvm = path.match(/^\/(meta|stream)\/(?:movie|tv|channel)\/(tv:.+)\.json$/);
		if (tvm) {
			// Live TV channels from the Anthology Canlı TV addon use type "tv"; Nuvio Web asks for "movie", so bridge them.
			const u = "https://falsisdev.github.io/anthology/stremio/" + tvm[1] + "/tv/" + encodeURIComponent(tvm[2]) + ".json";
			const j = await fetch(u, { signal: AbortSignal.timeout(15000) }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
			if (tvm[1] === "meta" && j?.meta) j.meta.type = "movie";
			res.writeHead(200, h); return res.end(JSON.stringify(j || (tvm[1] === "meta" ? {} : { streams: [] })));
		}
		if (path === "/bigbull/manifest.json") {
			res.writeHead(200, h);
			return res.end(JSON.stringify({ id: "local.bigbullapp.cs", version: "1.0.0", name: "BigBullApp", description: "F0Rextasy/bigbullapp-cs deposundaki tum saglayicilar, filtresiz, A-Z.", resources: [{ name: "stream", types: ["movie", "series"], idPrefixes: ["tt"] }], types: ["movie", "series"], idPrefixes: ["tt"], catalogs: [] }));
		}
		const bbm = path.match(/^\/bigbull\/stream\/(movie|series)\/(.+)\.json$/);
		if (bbm) {
			const [bt, bid] = [bbm[1], bbm[2]];
			const bbImdb = bid.split(":")[0];
			if (!IMDB_RE.test(bbImdb)) { res.writeHead(200, h); return res.end(JSON.stringify({ streams: [] })); }
			const bbRaw = (globalThis.__bbRaw ??= new Map());
			const bbKey = bt + ":" + bid;
			let e = bbRaw.get(bbKey);
			if (!e || Date.now() - e.t > 600000) {
				e = { t: Date.now(), out: [], done: null };
				bbRaw.set(bbKey, e);
				capMap(bbRaw, BB_RAW_MAX);
				e.done = (async () => { const m = await meta(bt, bbImdb); const titles = [...new Set([m.tr, m.name].filter(Boolean))]; const [, se, ep] = bid.split(":"); await bb.get({ type: bt, titles, year: m.year, season: parseSeason(se), episode: +ep || 1, out: e.out, pxUrl, log }); })().catch((er) => log("bigbull raw error", er.message));
			}
			await withTimeout(e.done, 50000, "bigbull").catch(() => {});
			const list = e.out.map((s) => ({ name: s.name, title: s.title, url: s.url, subtitles: s.subtitles })).sort((a, b) => a.name.localeCompare(b.name, "tr"));
			if (!list.length) bbRaw.delete(bbKey);
			res.writeHead(200, h); return res.end(JSON.stringify({ streams: list }));
		}
		if (path === "/manifest.json") { res.writeHead(200, h); return res.end(JSON.stringify(MANIFEST)); }
		const m = path.match(/^\/stream\/(movie|series)\/(.+)\.json$/);
		if (m) {
			if (!IMDB_RE.test(m[2].split(":")[0])) { res.writeHead(200, h); return res.end(JSON.stringify({ streams: [] })); }
			const wantBB = new URL(req.url, "http://x").searchParams.get("bb") === "1";
			const s = (await streamsFor(m[1], m[2])).filter((x) => wantBB || !x._bb).map(({ _bb, ...r }) => r);
			res.writeHead(200, h); return res.end(JSON.stringify({ streams: s }));
		}
		res.writeHead(m ? 200 : 404, h); res.end(JSON.stringify(m ? { streams: [] } : { error: "not found" }));
	} catch (err) {
		log("error", err?.message || String(err));
		if (res.headersSent || res.writableEnded) { try { res.end(); } catch {} return; }
		if (path === "/tx/start") { res.writeHead(err.code === "busy" ? 429 : 502, h); return res.end(JSON.stringify({ error: err.message })); }
		if (path === "/px" || path.startsWith("/px/")) { res.writeHead(err?.status === 403 ? 403 : 502, h); return res.end(JSON.stringify({ error: err?.status === 403 ? "forbidden target" : "upstream proxy request failed", detail: err.message })); }
		res.writeHead(200, h); res.end(JSON.stringify({ streams: [] }));
	}
});
const isMain = (() => {
	if (!process.argv[1]) return false;
	try {
		return fs.realpathSync(pathMod.resolve(process.argv[1])) === fs.realpathSync(fileURLToPath(import.meta.url));
	} catch {
		return pathMod.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
	}
})();
if (isMain && process.env.LANETTIRR_NO_AUTOSTART !== "1") {
	server.listen(PORT, process.env.BRIDGE_HOST || "127.0.0.1", () => log("Kraptor addon on http://127.0.0.1:" + PORT + "/manifest.json"));
}
export {
	server,
	sendBody,
	muxFix,
	rewritePlaylist,
	isSafeProxyTarget,
	isSafeProxyTargetAsync,
	withTimeout,
	parseSeason,
	buildTxFfmpegArgs,
	buildProxyHeaders,
	sanitizeProxyContentType,
	proxyUpstream,
	pruneTtlMap,
	setTtlMapEntry,
	getTtlMapEntry,
	pruneCaches,
	rememberSegs,
	mcache,
	NEXT_SEG,
	cpState,
	txJobs,
	CACHE_LIMITS,
};
