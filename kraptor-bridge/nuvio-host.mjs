// Host side of the Nuvio plugin runtime: spawns a sandboxed worker per execution and serves its fetch bridge.
import { Worker } from "node:worker_threads";
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import { promises as dns } from "node:dns";
import net from "node:net";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pinnedFetch } from "../unified/pinned-net.mjs";

const dir = path.dirname(fileURLToPath(import.meta.url));
const MAX_BODY = 6 * 1024 * 1024;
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

function parseIPv6(ip) {
	let s = String(ip || "").replace(/^\[|\]$/g, "").toLowerCase().split("%")[0];
	if (!s) return null;
	const lastColon = s.lastIndexOf(":");
	if (lastColon !== -1 && s.slice(lastColon + 1).includes(".")) {
		const v4 = s.slice(lastColon + 1);
		if (!net.isIPv4(v4)) return null;
		const [a, b, c, d] = v4.split(".").map(Number);
		s = s.slice(0, lastColon + 1) + ((a << 8) | b).toString(16) + ":" + ((c << 8) | d).toString(16);
	}
	const parts = s.split("::");
	if (parts.length > 2) return null;
	const left = parts[0] ? parts[0].split(":") : [];
	const right = parts.length === 2 && parts[1] ? parts[1].split(":") : [];
	const missing = parts.length === 2 ? 8 - (left.length + right.length) : 0;
	if (missing < 0 || (parts.length === 1 && left.length !== 8)) return null;
	const full = [...left, ...Array(missing).fill("0"), ...right];
	if (full.length !== 8) return null;
	const words = [];
	for (const w of full) {
		if (!/^[0-9a-f]{1,4}$/.test(w)) return null;
		words.push(parseInt(w, 16));
	}
	return words;
}

function privateIp(ip) {
	const clean = String(ip || "").replace(/^\[|\]$/g, "").toLowerCase().split("%")[0];
	if (net.isIPv4(clean)) {
		const [a, b, c] = clean.split(".").map(Number);
		return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0 && (c === 0 || c === 2)) || (a === 198 && (b === 18 || b === 19)) || (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
	}
	const w = parseIPv6(clean);
	if (!w) return true;
	const [g0, g1, g2, g3, g4, g5, g6, g7] = w;
	if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) return true; // ::/96 (::, ::1, IPv4-compatible)
	if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff) {
		return privateIp([(g6 >> 8) & 255, g6 & 255, (g7 >> 8) & 255, g7 & 255].join(".")); // ::ffff:0:0/96
	}
	if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0xffff && g5 === 0) return true; // ::ffff:0:0:0/96 SIIT
	if (g0 === 0x0064 && g1 === 0xff9b && ((g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) || g2 === 0x0001)) return true; // 64:ff9b::/96 & 64:ff9b:1::/48
	if (g0 === 0x0100 && g1 === 0 && g2 === 0 && g3 === 0) return true; // 100::/64
	if (g0 === 0x2002) return true; // 2002::/16 6to4
	if (g0 === 0x2001 && (g1 === 0x0000 || g1 === 0x0db8 || (g1 === 0x0002 && g2 === 0))) return true; // Teredo, doc, benchmarking
	if ((g0 & 0xfe00) === 0xfc00 || (g0 & 0xffc0) === 0xfe80 || (g0 & 0xffc0) === 0xfec0 || (g0 & 0xff00) === 0xff00) return true;
	return false;
}
const DNS_POS_TTL_MS = 60_000;
const DNS_NEG_TTL_MS = 25_000;
const DNS_LOOKUP_TIMEOUT_MS = 3_500;
const dnsCache = new Map();
const dnsInflight = new Map();

async function assertPublic(host) {
	const clean = String(host || "").replace(/^\[|\]$/g, "").toLowerCase().replace(/\.+$/, "");
	if (!clean || clean === "localhost" || clean.endsWith(".localhost") || clean.endsWith(".local") || clean.endsWith(".internal") || clean === "metadata" || clean === "metadata.google.internal") {
		throw new Error("blocked private address");
	}
	if (net.isIP(clean)) { if (privateIp(clean)) throw new Error("blocked private address"); return clean; }
	const now = Date.now();
	const hit = dnsCache.get(clean);
	if (hit && now < hit.exp) {
		if (hit.err) throw new Error(hit.err);
		return hit.ip;
	}
	const pending = dnsInflight.get(clean);
	if (pending) return pending;
	const job = (async () => {
		let timer = null;
		try {
			const lookupP = dns.lookup(clean, { all: true });
			lookupP.catch(() => {});
			const answers = await Promise.race([
				lookupP,
				new Promise((_, rej) => {
					timer = setTimeout(() => rej(new Error("dns_timeout")), DNS_LOOKUP_TIMEOUT_MS);
					timer.unref?.();
				}),
			]);
			if (!answers.length || answers.some((a) => privateIp(a.address))) {
				dnsCache.set(clean, { err: "blocked private address", exp: Date.now() + DNS_NEG_TTL_MS });
				throw new Error("blocked private address");
			}
			const pick = answers.find((a) => a.family === 4) || answers[0];
			dnsCache.set(clean, { ip: pick.address, exp: Date.now() + DNS_POS_TTL_MS });
			while (dnsCache.size > 512) dnsCache.delete(dnsCache.keys().next().value);
			return pick.address;
		} catch (e) {
			const msg = String(e?.message || e || "dns_error");
			const errKey = /blocked private/i.test(msg) ? "blocked private address" : (/dns_timeout/i.test(msg) ? "dns_timeout" : ("dns_failed:" + (e?.code || msg.slice(0, 40))));
			dnsCache.set(clean, { err: errKey, exp: Date.now() + DNS_NEG_TTL_MS });
			while (dnsCache.size > 512) dnsCache.delete(dnsCache.keys().next().value);
			throw new Error(errKey);
		} finally {
			if (timer) clearTimeout(timer);
			dnsInflight.delete(clean);
		}
	})();
	dnsInflight.set(clean, job);
	return job;
}
function stripSensitiveHeaders(obj) {
	const out = {};
	for (const [k, v] of Object.entries(obj || {})) {
		if (/^(authorization|cookie|proxy-authorization)$/i.test(k)) continue;
		out[k] = v;
	}
	return out;
}

async function readBodyCapped(res, maxBytes) {
	if (!res.body || typeof res.body.getReader !== "function") {
		const buf = Buffer.from(await res.arrayBuffer());
		return buf.length > maxBytes ? buf.subarray(0, maxBytes) : buf;
	}
	const reader = res.body.getReader();
	const chunks = [];
	let total = 0;
	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			if (!value || !value.byteLength) continue;
			const remaining = maxBytes - total;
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
	return Buffer.concat(chunks, total);
}

function readFileCapped(filePath, maxBytes) {
	let fd;
	try {
		fd = fs.openSync(filePath, "r");
		const stat = fs.fstatSync(fd);
		const toRead = Math.min(stat.size, maxBytes);
		if (toRead <= 0) return Buffer.alloc(0);
		const buf = Buffer.allocUnsafe(toRead);
		let offset = 0;
		while (offset < toRead) {
			const n = fs.readSync(fd, buf, offset, toRead - offset, offset);
			if (n <= 0) break;
			offset += n;
		}
		return offset === toRead ? buf : buf.subarray(0, offset);
	} catch {
		return Buffer.alloc(0);
	} finally {
		if (fd !== undefined) { try { fs.closeSync(fd); } catch {} }
	}
}

const NODE_FETCH_TIMEOUT_MS = Math.max(2500, parseInt(process.env.NU_NODE_FETCH_MS || String(IS_LOW_MEM ? 5000 : 7500), 10) || (IS_LOW_MEM ? 5000 : 7500));
const CURL_FETCH_TIMEOUT_MS = Math.max(3000, parseInt(process.env.NU_CURL_FETCH_MS || String(IS_LOW_MEM ? 6500 : 9000), 10) || (IS_LOW_MEM ? 6500 : 9000));
const PREFER_CURL_TTL_MS = 10 * 60 * 1000;
const hostPreferCurl = new Map();

function markPreferCurl(host) {
	if (!host) return;
	const k = String(host).toLowerCase();
	hostPreferCurl.set(k, Date.now());
	while (hostPreferCurl.size > 200) hostPreferCurl.delete(hostPreferCurl.keys().next().value);
}
function shouldPreferCurl(host) {
	if (!host) return false;
	const k = String(host).toLowerCase();
	const ts = hostPreferCurl.get(k);
	if (!ts) return false;
	if (Date.now() - ts > PREFER_CURL_TTL_MS) { hostPreferCurl.delete(k); return false; }
	return true;
}
function computeHopTimeoutMs(ctx, maxMs, reserveFrac = 1) {
	if (!ctx || !Number.isFinite(ctx.deadlineAt)) return maxMs;
	const rem = ctx.deadlineAt - Date.now();
	if (rem <= 350) throw new Error("aborted");
	return Math.max(1500, Math.min(maxMs, Math.floor(rem * reserveFrac)));
}
function setDiag(ctx, stage, host = "") {
	if (!ctx || !ctx.diag) return;
	ctx.diag.stage = stage;
	if (host) ctx.diag.host = host;
}

async function nodeFetch(p, ua, ctx) {
	let url = new URL(String(p.url));
	if (!/^https?:$/.test(url.protocol)) throw new Error("unsupported scheme");
	let method = String(p.method || "GET").toUpperCase();
	if (!/^(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/.test(method)) method = "GET";
	const headers = {};
	for (const [k, v] of Object.entries(p.headers || {})) {
		const ck = String(k || "").trim();
		if (!/^[!#$%&'*+\-.^_`|~0-9a-z]+$/i.test(ck)) continue;
		if (/^(host|content-length|connection|transfer-encoding)$/i.test(ck)) continue;
		headers[ck] = String(v ?? "").replace(/[\r\n\0]+/g, " ").trim();
	}
	if (!Object.keys(headers).some((k) => /^user-agent$/i.test(k))) headers["User-Agent"] = String(ua || DEFAULT_UA).replace(/[\r\n\0]+/g, " ");
	let body;
	if (p.bodyKind === "text" && p.body) body = String(p.body);
	else if (p.bodyKind === "base64" && p.bodyBase64) body = Buffer.from(String(p.bodyBase64), "base64");
	let curMethod = method, curBody = body;
	let curHeaders = { ...headers };
	for (let hop = 0; hop < 8; hop++) {
		if (ctx?.signal?.aborted || ctx?.isDone?.()) throw new Error("aborted");
		setDiag(ctx, "dns", url.hostname);
		await assertPublic(url.hostname);
		if (ctx?.signal?.aborted || ctx?.isDone?.()) throw new Error("aborted");
		const hopTimeoutMs = computeHopTimeoutMs(ctx, NODE_FETCH_TIMEOUT_MS, ctx?.allowCurlFallback === false ? 0.95 : 0.55);
		setDiag(ctx, "nodeFetch", url.hostname);
		const ctrl = new AbortController();
		ctx?.activeFetches?.add(ctrl);
		const t = setTimeout(() => ctrl.abort(new Error("host_timeout")), hopTimeoutMs);
		const fetchSig = ctx?.signal ? AbortSignal.any([ctrl.signal, ctx.signal]) : ctrl.signal;
		try {
			const res = await pinnedFetch(url.toString(), { method: curMethod, headers: curHeaders, body: curBody, redirect: "manual", signal: fetchSig, timeoutMs: hopTimeoutMs, maxBytes: MAX_BODY });
			if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
				try { await res.cancel(); } catch {}
				const nextUrl = new URL(res.headers.get("location"), url);
				if (!/^https?:$/.test(nextUrl.protocol)) throw new Error("bad redirect");
				if (nextUrl.origin !== url.origin) curHeaders = stripSensitiveHeaders(curHeaders);
				url = nextUrl;
				if (res.status === 303 || ((res.status === 301 || res.status === 302) && curMethod === "POST")) { curMethod = "GET"; curBody = undefined; }
				continue;
			}
			const buf = typeof res.arrayBuffer === "function" ? Buffer.from(await res.arrayBuffer()) : await readBodyCapped(res, MAX_BODY);
			const h = {}; for (const [k, v] of res.headers.entries()) { h[k.toLowerCase()] = v; }
			return { returnValue: true, ok: res.status >= 200 && res.status < 300, status: res.status, statusText: res.statusText || "", url: url.toString(), headers: h, body: buf.toString("utf8"), bodyBase64: buf.toString("base64") };
		} finally {
			clearTimeout(t);
			ctx?.activeFetches?.delete(ctrl);
		}
	}
	throw new Error("too many redirects");
}

function isCfBlockedResponse(r) {
	return (r.status === 403 || r.status === 429 || r.status === 503 || r.status === 521 || r.status === 522)
		&& (/cloudflare/i.test(r.headers.server || "") || /just a moment|cf-chl|attention required/i.test(r.body.slice(0, 2000)));
}

const META_CACHE_TTL_MS = 90_000;
const META_CACHE_MAX_BYTES = 512 * 1024;
const META_CACHE_HOSTS = new Set(["api.themoviedb.org", "api.tmdb.org", "v3-cinemeta.strem.io"]);
const metaFetchCache = new Map();
const metaFetchInflight = new Map();
const HOST_DEAD_TTL_MS = 90_000;
const HOST_DEAD_FAIL_THRESHOLD = 2;
const hostDeadCache = new Map();

function isHostDeadCached(host) {
	if (!host || META_CACHE_HOSTS.has(host)) return false;
	const entry = hostDeadCache.get(host);
	if (!entry) return false;
	if (entry.deadUntil && Date.now() < entry.deadUntil) return true;
	if (entry.deadUntil && Date.now() >= entry.deadUntil) hostDeadCache.delete(host);
	return false;
}
function recordHostDeadFail(host) {
	if (!host || META_CACHE_HOSTS.has(host)) return;
	const now = Date.now();
	const cur = hostDeadCache.get(host) || { fails: 0, deadUntil: 0, at: now };
	if (now - cur.at > HOST_DEAD_TTL_MS) cur.fails = 0;
	cur.fails += 1;
	cur.at = now;
	if (cur.fails >= HOST_DEAD_FAIL_THRESHOLD) cur.deadUntil = now + HOST_DEAD_TTL_MS;
	hostDeadCache.set(host, cur);
	while (hostDeadCache.size > 256) hostDeadCache.delete(hostDeadCache.keys().next().value);
}
function clearHostDead(host) {
	if (host && hostDeadCache.has(host)) hostDeadCache.delete(host);
}
function isPureNetworkDeadError(errMsg) {
	return /^(?:dns_timeout|dns_failed:|host_timeout)/i.test(errMsg)
		|| /(?:host_timeout|ETIMEDOUT|ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|ENOTFOUND|The operation was aborted|TimeoutError)/i.test(errMsg);
}

function getMetaCacheKey(p, parsedUrl) {
	if (!parsedUrl || !META_CACHE_HOSTS.has(parsedUrl.hostname.toLowerCase())) return "";
	const method = String(p?.method || "GET").toUpperCase();
	if (method !== "GET") return "";
	for (const k of Object.keys(p?.headers || {})) {
		if (/^(authorization|cookie)$/i.test(k)) return "";
	}
	const normHost = parsedUrl.hostname.toLowerCase() === "api.tmdb.org" ? "api.themoviedb.org" : parsedUrl.hostname.toLowerCase();
	return normHost + parsedUrl.pathname + parsedUrl.search;
}

let counter = 0;
export async function hostFetch(p, ua, ctx) {
	if (ctx?.signal?.aborted || ctx?.isDone?.()) throw new Error("aborted");
	if (ctx?.diag) ctx.diag.fetches++;
	let parsedUrl = null;
	try { parsedUrl = new URL(String(p.url)); } catch {}
	const hostKey = parsedUrl ? parsedUrl.hostname.toLowerCase() : "";
	const metaKey = getMetaCacheKey(p, parsedUrl);
	if (metaKey) {
		const hit = metaFetchCache.get(metaKey);
		if (hit && Date.now() < hit.exp) return { ...hit.val, headers: { ...hit.val.headers } };
		const raceMeta = (prom) => {
			if (!ctx?.signal) return prom;
			if (ctx.signal.aborted) return Promise.reject(new Error("aborted"));
			return new Promise((resolve, reject) => {
				const onAb = () => reject(new Error("aborted"));
				ctx.signal.addEventListener("abort", onAb, { once: true });
				prom.then(
					(v) => { try { ctx.signal.removeEventListener("abort", onAb); } catch {} resolve(v); },
					(e) => { try { ctx.signal.removeEventListener("abort", onAb); } catch {} reject(e); }
				);
			});
		};
		const inflight = metaFetchInflight.get(metaKey);
		if (inflight) {
			const res = await raceMeta(inflight);
			if (ctx?.signal?.aborted || ctx?.isDone?.()) throw new Error("aborted");
			return { ...res, headers: { ...res.headers } };
		}
		const sharedCtx = { activeFetches: new Set(), activeProcs: new Set(), isDone: () => false, deadlineAt: Date.now() + 9000, diag: ctx?.diag || null };
		const runMeta = (async () => {
			const res = await hostFetchUncached(p, ua, parsedUrl, hostKey, sharedCtx);
			if (res && res.status === 200 && typeof res.body === "string" && res.body.length <= META_CACHE_MAX_BYTES) {
				metaFetchCache.set(metaKey, { val: res, exp: Date.now() + META_CACHE_TTL_MS });
				while (metaFetchCache.size > 64) metaFetchCache.delete(metaFetchCache.keys().next().value);
			}
			return res;
		})().finally(() => {
			if (metaFetchInflight.get(metaKey) === runMeta) metaFetchInflight.delete(metaKey);
		});
		runMeta.catch(() => {});
		metaFetchInflight.set(metaKey, runMeta);
		const out = await raceMeta(runMeta);
		if (ctx?.signal?.aborted || ctx?.isDone?.()) throw new Error("aborted");
		return { ...out, headers: { ...out.headers } };
	}
	return hostFetchUncached(p, ua, parsedUrl, hostKey, ctx);
}

async function hostFetchUncached(p, ua, parsedUrl, hostKey, ctx) {
	if (hostKey && isHostDeadCached(hostKey)) {
		if (ctx?.diag) ctx.diag.lastErr = "host_dead_cached:" + hostKey;
		throw new Error("host_dead_cached:" + hostKey);
	}

	if (hostKey && shouldPreferCurl(hostKey)) {
		try {
			const cr = await curlFetch(p, ua, ctx);
			if (cr && cr.status > 0) {
				clearHostDead(hostKey);
				if (ctx?.diag) ctx.diag.curlOk++;
				return cr;
			}
		} catch (ce) {
			if (ctx?.signal?.aborted || ctx?.isDone?.() || String(ce?.message || "") === "aborted") throw new Error("aborted");
			if (/blocked private/.test(String(ce.message))) throw ce;
			hostPreferCurl.delete(hostKey);
			const cem = String(ce?.message || ce || "");
			if (isPureNetworkDeadError(cem)) recordHostDeadFail(hostKey);
			if (ctx?.diag) { ctx.diag.curlFails++; ctx.diag.lastErr = cem.slice(0, 100); }
		}
		if (ctx?.signal?.aborted || ctx?.isDone?.()) throw new Error("aborted");
		return nodeFetch(p, ua, { ...ctx, allowCurlFallback: false });
	}

	let nodeFailedReason = "";
	try {
		const r = await nodeFetch(p, ua, ctx);
		clearHostDead(hostKey);
		if (!isCfBlockedResponse(r)) return r;
		nodeFailedReason = "cf_" + r.status;
	} catch (e) {
		if (ctx?.signal?.aborted || ctx?.isDone?.() || String(e?.message || "") === "aborted") throw new Error("aborted");
		const em = String(e?.message || "");
		if (/blocked private/.test(em)) throw e;
		if (isPureNetworkDeadError(em) && hostKey !== "api.tmdb.org") {
			recordHostDeadFail(hostKey);
			if (ctx?.diag) { ctx.diag.nodeFails++; ctx.diag.lastErr = em.slice(0, 100); }
			throw e;
		}
		nodeFailedReason = em.slice(0, 100);
		if (ctx?.diag) { ctx.diag.nodeFails++; ctx.diag.lastErr = nodeFailedReason; }
	}
	if (ctx?.signal?.aborted || ctx?.isDone?.()) throw new Error("aborted");

	// api.tmdb.org bazen ISS/DNS tarafinda takiliyor; ayni resmi TMDB v3 ucunu api.themoviedb.org uzerinden dene
	if (hostKey === "api.tmdb.org" && parsedUrl) {
		try {
			const altUrl = new URL(parsedUrl.toString());
			altUrl.hostname = "api.themoviedb.org";
			const altRes = await nodeFetch({ ...p, url: altUrl.toString() }, ua, { ...ctx, allowCurlFallback: false });
			if (altRes && altRes.status > 0 && !isCfBlockedResponse(altRes)) return altRes;
		} catch (ae) {
			if (ctx?.signal?.aborted || ctx?.isDone?.() || String(ae?.message || "") === "aborted") throw new Error("aborted");
		}
	}

	if (ctx?.signal?.aborted || ctx?.isDone?.()) throw new Error("aborted");
	try {
		const cr = await curlFetch(p, ua, ctx);
		if (cr && cr.status > 0 && hostKey) {
			clearHostDead(hostKey);
			markPreferCurl(hostKey);
			if (ctx?.diag) ctx.diag.curlOk++;
		}
		return cr;
	} catch (ce) {
		if (!ctx?.signal?.aborted && !ctx?.isDone?.() && isPureNetworkDeadError(String(ce?.message || ce || ""))) {
			recordHostDeadFail(hostKey);
		}
		if (ctx?.diag) { ctx.diag.curlFails++; ctx.diag.lastErr = String(ce?.message || ce || nodeFailedReason).slice(0, 100); }
		throw ce;
	}
}
export function clearHostFetchHints() {
	hostPreferCurl.clear();
	hostDeadCache.clear();
}
async function curlFetch(p, ua, ctx) {
	let curUrl = new URL(String(p.url));
	let curMethod = String(p.method || "GET").toUpperCase();
	if (!/^(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/.test(curMethod)) curMethod = "GET";
	let curHeaders = { ...(p.headers || {}) };
	let curInput = null;
	if (p.bodyKind === "text" && p.body) curInput = Buffer.from(String(p.body), "utf8");
	else if (p.bodyKind === "base64" && p.bodyBase64) curInput = Buffer.from(String(p.bodyBase64), "base64");
	const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "nvh-"));
	try { fs.chmodSync(tmpDir, 0o700); } catch {}
	try {
	for (let hop = 0; hop < 8; hop++) {
		if (ctx?.signal?.aborted || ctx?.isDone?.()) throw new Error("aborted");
		if (!/^https?:$/.test(curUrl.protocol)) throw new Error("unsupported scheme");
		setDiag(ctx, "dns", curUrl.hostname);
		const pinnedIp = await assertPublic(curUrl.hostname);
		if (ctx?.signal?.aborted || ctx?.isDone?.()) throw new Error("aborted");
		const hopTimeoutMs = computeHopTimeoutMs(ctx, CURL_FETCH_TIMEOUT_MS, 0.95);
		const curlSec = Math.max(3, Math.ceil(hopTimeoutMs / 1000));
		setDiag(ctx, "curlFetch", curUrl.hostname);
		const id = crypto.randomBytes(12).toString("hex");
		const hdr = path.join(tmpDir, id + ".hdr"), out = path.join(tmpDir, id + ".bin");
		const args = ["-s", "-g", "-m", String(curlSec), "--connect-timeout", String(Math.min(5, curlSec)), "--compressed", "--proto", "=http,https", "--proto-redir", "=http,https", "-X", curMethod, "-D", hdr, "-o", out, "--max-filesize", String(MAX_BODY), "-w", "%{http_code}|%{redirect_url}"];
		const bareHost = String(curUrl.hostname || "").replace(/^\[|\]$/g, "");
		if (bareHost && !net.isIP(bareHost) && pinnedIp) {
			const port = curUrl.port || (curUrl.protocol === "https:" ? "443" : "80");
			const ipTok = pinnedIp.includes(":") ? "[" + pinnedIp + "]" : pinnedIp;
			args.push("--resolve", bareHost + ":" + port + ":" + ipTok);
		}
		let hasUA = false;
		for (const [k, v] of Object.entries(curHeaders)) {
			const ck = String(k || "").trim();
			if (!/^[!#$%&'*+\-.^_\x60|~0-9a-z]+$/i.test(ck)) continue;
			if (/^user-agent$/i.test(ck)) hasUA = true;
			if (/^(host|content-length|connection|transfer-encoding)$/i.test(ck)) continue;
			args.push("-H", ck + ": " + String(v ?? "").replace(/[\r\n\0]+/g, " ").trim());
		}
		if (!hasUA) args.push("-A", String(ua || DEFAULT_UA).replace(/[\r\n\0]+/g, " "));
		if (curInput) args.push("--data-binary", "@-");
		args.push("--", curUrl.toString());
		let wout = "", body = Buffer.alloc(0), headersText = "";
		try {
			wout = await new Promise((resolve, reject) => {
				if (ctx?.signal?.aborted || ctx?.isDone?.()) return reject(new Error("aborted"));
				let settled = false;
				let onSigAbort;
				const cleanupSig = () => { if (onSigAbort && ctx?.signal) { try { ctx.signal.removeEventListener("abort", onSigAbort); } catch {} } };
    const cp = execFile(process.env.CURL_BIN || (process.platform === "win32" ? "curl.exe" : "curl"), args, { maxBuffer: 1024 * 1024, encoding: "utf8", timeout: hopTimeoutMs + 2500, killSignal: "SIGKILL", windowsHide: true }, (err, stdout) => {
					ctx?.activeProcs?.delete(cp);
					cleanupSig();
					if (settled) return;
					settled = true;
					if (ctx?.signal?.aborted || ctx?.isDone?.()) return reject(new Error("aborted"));
					return stdout ? resolve(stdout) : reject(err || new Error("curl failed"));
				});
				ctx?.activeProcs?.add(cp);
				cp.once("exit", () => { ctx?.activeProcs?.delete(cp); cleanupSig(); });
				cp.once("close", () => { ctx?.activeProcs?.delete(cp); cleanupSig(); });
				onSigAbort = () => {
					ctx?.activeProcs?.delete(cp);
					cleanupSig();
					try { cp.kill("SIGKILL"); } catch {}
					if (!settled) { settled = true; reject(new Error("aborted")); }
				};
				if (ctx?.signal) ctx.signal.addEventListener("abort", onSigAbort, { once: true });
				if (ctx?.signal?.aborted || ctx?.isDone?.()) {
					onSigAbort();
					return;
				}
				cp.stdin?.on("error", () => {});
				if (curInput) { cp.stdin?.write(curInput); }
				cp.stdin?.end();
			});
			body = readFileCapped(out, MAX_BODY);
			try { headersText = fs.readFileSync(hdr, "utf8"); } catch {}
		} finally {
			try { fs.unlinkSync(out); } catch {}
			try { fs.unlinkSync(hdr); } catch {}
		}
		const m = String(wout).match(/^(\d+)\|([\s\S]*)$/);
		const status = m ? Number(m[1]) : 0;
		const redir = m ? m[2].trim() : "";
		if (status >= 300 && status < 400 && redir) {
			const nextUrl = new URL(redir, curUrl);
			if (!/^https?:$/.test(nextUrl.protocol)) throw new Error("bad redirect");
			if (nextUrl.origin !== curUrl.origin) curHeaders = stripSensitiveHeaders(curHeaders);
			curUrl = nextUrl;
			if (status === 303 || ((status === 301 || status === 302) && curMethod === "POST")) { curMethod = "GET"; curInput = null; }
			continue;
		}
		const blocks = headersText.split(/\r?\n\r?\n/).filter((b) => /^HTTP\//.test(b.trim()));
		const last = blocks[blocks.length - 1] || "";
		const headers = {};
		for (const line of last.split(/\r?\n/).slice(1)) { const i = line.indexOf(":"); if (i > 0) headers[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim(); }
		return { returnValue: true, ok: status >= 200 && status < 300, status, statusText: "", url: curUrl.toString(), headers, body: body.toString("utf8"), bodyBase64: body.toString("base64") };
	}
	throw new Error("too many redirects");
	} finally {
		try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
	}
}

const DEFAULT_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

const TIMER_SHIM = "(function(){ var g = globalThis; if (typeof g.setTimeout === 'undefined') { g.setTimeout = function(fn, ms){ if (typeof fn === 'function' && (ms || 0) <= 60) { Promise.resolve().then(function(){ try { fn(); } catch (e) {} }); } return 0; }; g.clearTimeout = function(){}; g.setInterval = function(){ return 0; }; g.clearInterval = function(){}; } if (typeof g.queueMicrotask === 'undefined') g.queueMicrotask = function(fn){ Promise.resolve().then(fn); }; })();\n";

const WORKER_POOL_MAX = IS_LOW_MEM ? 6 : 8;
const WORKER_MAX_USES = IS_LOW_MEM ? 16 : 24;
const WORKER_IDLE_MS = IS_LOW_MEM ? 5 * 60 * 1000 : 10 * 60 * 1000;
const MAX_COLD_BOOTS = IS_LOW_MEM ? 2 : 4;
const idleWorkers = [];
let activeColdBoots = 0;
const coldBootWaiters = [];
let poolShutdownGen = 0;

function acquireColdBootSlot(signal) {
	if (idleWorkers.length > 0) return Promise.resolve({ skipped: true });
	if (activeColdBoots < MAX_COLD_BOOTS) {
		activeColdBoots++;
		return Promise.resolve({ skipped: false });
	}
	return new Promise((resolve, reject) => {
		if (signal?.aborted) return reject(new Error("aborted"));
		const cleanup = () => { if (signal) { try { signal.removeEventListener("abort", waiter.onAbort); } catch {} } };
		const waiter = {
			resolve: (v) => { cleanup(); resolve(v); },
			reject: (e) => { cleanup(); reject(e); },
			onAbort: () => {
				const i = coldBootWaiters.indexOf(waiter);
				if (i !== -1) coldBootWaiters.splice(i, 1);
				reject(new Error("aborted"));
			},
		};
		if (signal) signal.addEventListener("abort", waiter.onAbort, { once: true });
		coldBootWaiters.push(waiter);
	});
}

function releaseColdBootSlot() {
	activeColdBoots = Math.max(0, activeColdBoots - 1);
	while (coldBootWaiters.length > 0 && (activeColdBoots < MAX_COLD_BOOTS || idleWorkers.length > 0)) {
		const w = coldBootWaiters.shift();
		const hasIdle = idleWorkers.length > 0;
		if (!hasIdle) activeColdBoots++;
		try { w.resolve({ skipped: hasIdle }); } catch {}
	}
}

function dropIdleWorker(entry, terminate = true) {
	if (!entry) return;
	const idx = idleWorkers.indexOf(entry);
	if (idx !== -1) idleWorkers.splice(idx, 1);
	if (entry.idleTimer) { clearTimeout(entry.idleTimer); entry.idleTimer = null; }
	if (entry.onIdleError) { entry.w.off("error", entry.onIdleError); entry.onIdleError = null; }
	if (entry.onIdleExit) { entry.w.off("exit", entry.onIdleExit); entry.onIdleExit = null; }
	if (terminate) entry.w.terminate().catch(() => {});
}

function acquireWorker() {
	while (idleWorkers.length > 0) {
		const entry = idleWorkers.pop();
		dropIdleWorker(entry, false);
		try { entry.w.ref(); } catch {}
		return { entry, reused: true };
	}
	const resourceLimits = IS_LOW_MEM
		? { maxOldGenerationSizeMb: 48, maxYoungGenerationSizeMb: 16 }
		: { maxOldGenerationSizeMb: 256 };
	const w = new Worker(path.join(dir, "nvwrk.mjs"), { resourceLimits });
	return { entry: { w, uses: 0, idleTimer: null, onIdleError: null, onIdleExit: null }, reused: false };
}

function releaseWorker(entry, canReuse) {
	if (!entry || !entry.w) return;
	if (!canReuse || entry.uses >= WORKER_MAX_USES || idleWorkers.length >= WORKER_POOL_MAX) {
		entry.w.terminate().catch(() => {});
		return;
	}
	entry.onIdleError = () => dropIdleWorker(entry, true);
	entry.onIdleExit = () => dropIdleWorker(entry, false);
	entry.w.on("error", entry.onIdleError);
	entry.w.on("exit", entry.onIdleExit);
	entry.idleTimer = setTimeout(() => dropIdleWorker(entry, true), WORKER_IDLE_MS);
	entry.idleTimer.unref?.();
	try { entry.w.unref(); } catch {}
	idleWorkers.push(entry);
	if (coldBootWaiters.length > 0) {
		const w = coldBootWaiters.shift();
		try { w.resolve({ skipped: true }); } catch {}
	}
}

export function shutdownWorkerPool() {
	poolShutdownGen++;
	while (idleWorkers.length > 0) dropIdleWorker(idleWorkers[idleWorkers.length - 1], true);
	while (coldBootWaiters.length > 0) {
		const w = coldBootWaiters.shift();
		try { w.reject(new Error("aborted")); } catch {}
	}
	dnsCache.clear();
	metaFetchCache.clear();
}

export async function warmWorkerPool(targetCount = (IS_LOW_MEM ? 2 : 3)) {
	const want = Math.max(0, Math.min(WORKER_POOL_MAX, Number(targetCount) || 0));
	const gen = poolShutdownGen;
	const warmed = [];
	try {
		for (let i = 0; i < want; i++) {
			if (gen !== poolShutdownGen) break;
			if (idleWorkers.length + warmed.length >= want) break;
			const entry = await new Promise((resolve) => {
				const { entry: e } = acquireWorker();
				let settled = false;
				const done = (ok) => {
					if (settled) return;
					settled = true;
					clearTimeout(tm);
					e.w.off("message", onMsg);
					e.w.off("error", onErr);
					e.w.off("exit", onExit);
					if (!ok || gen !== poolShutdownGen) {
						try { e.w.terminate().catch(() => {}); } catch {}
						resolve(null);
						return;
					}
					resolve(e);
				};
				const onErr = () => done(false);
				const onExit = () => done(false);
				const onMsg = (m) => {
					if (m?.type === "ready") {
						e.w.postMessage({
							type: "execute",
							executionId: "warm_" + Date.now(),
							code: TIMER_SHIM + "async function getStreams(){ return []; } module.exports = { getStreams };",
							filename: "warmup.js",
							scraperId: "__warmup__",
							settings: {},
							profileId: "",
							repositoryId: "",
							tmdbApiKey: "",
							args: { tmdbId: "0", mediaType: "movie", season: null, episode: null },
							quota: { maxCodeBytes: 1024 * 1024, maxFetchBytes: MAX_BODY, maxResultsPerScraper: 10, maxResults: 10, providerTimeoutMs: 12000, maxDocuments: 2, maxDomElements: 1000, memoryLimitBytes: (IS_LOW_MEM ? 32 : 64) * 1024 * 1024, maxConcurrent: 2, globalTimeoutMs: 12000 },
							timeoutMs: 12000,
							deadline: Date.now() + 12000,
						});
					} else if (m?.type === "result") {
						done(true);
					} else if (m?.type === "error") {
						done(false);
					}
				};
				const tm = setTimeout(() => done(false), 15000);
				tm.unref?.();
				e.w.on("error", onErr);
				e.w.on("exit", onExit);
				e.w.on("message", onMsg);
			});
			if (entry) warmed.push(entry);
		}
	} finally {
		for (const e of warmed) releaseWorker(e, gen === poolShutdownGen);
	}
	return warmed.length;
}

export async function runScraper({ code, filename = "plugin.js", scraperId = "plugin", args, settings = {}, tmdbApiKey = "", timeoutMs = 25000, signal, diag: externalDiag = null }) {
	if (signal?.aborted) throw Object.assign(new Error("aborted"), { logs: [] });
	const coldGate = await acquireColdBootSlot(signal);
	let holdsColdSlot = !coldGate.skipped;
	const freeColdSlot = () => {
		if (!holdsColdSlot) return;
		holdsColdSlot = false;
		releaseColdBootSlot();
	};
	if (signal?.aborted) {
		freeColdSlot();
		throw Object.assign(new Error("aborted"), { logs: [] });
	}
	return new Promise((resolve, reject) => {
		code = TIMER_SHIM + code;
		const { entry, reused } = acquireWorker();
		if (reused) freeColdSlot();
		const w = entry.w;
		const logs = [];
		const activeFetches = new Set();
		const activeProcs = new Set();
		const requestControllers = new Map();
		const MAX_CONCURRENT_FETCHES = 10;
		const MAX_TOTAL_FETCHES = 60;
		const MAX_LOGS = 200;
		let inFlightFetches = 0;
		let totalFetches = 0;
		let done = false;
		const deadlineAt = Date.now() + timeoutMs;
		const diag = (externalDiag && typeof externalDiag === "object") ? Object.assign(externalDiag, { stage: reused ? "eval" : "boot", host: "", fetches: 0, nodeFails: 0, curlOk: 0, curlFails: 0, lastErr: "" }) : { stage: reused ? "eval" : "boot", host: "", fetches: 0, nodeFails: 0, curlOk: 0, curlFails: 0, lastErr: "" };
		const fetchCtx = { signal, activeFetches, activeProcs, isDone: () => done, deadlineAt, diag };
		let t = null;
		const onAbort = () => finish(new Error("aborted"));
		const sendExecute = () => {
			diag.stage = "eval";
			w.postMessage({ type: "execute", executionId: "x" + Date.now(), code, filename, scraperId, settings, profileId: "", repositoryId: "", tmdbApiKey,
				args: { tmdbId: String(args.tmdbId), mediaType: args.mediaType, season: args.season ?? null, episode: args.episode ?? null },
				quota: { maxCodeBytes: 5 * 1024 * 1024, maxFetchBytes: MAX_BODY, maxResultsPerScraper: 150, maxResults: 150, providerTimeoutMs: timeoutMs, maxDocuments: 8, maxDomElements: 10000, memoryLimitBytes: (IS_LOW_MEM ? 32 : 64) * 1024 * 1024, maxConcurrent: 10, globalTimeoutMs: timeoutMs },
				timeoutMs, deadline: deadlineAt });
		};
		const onError = (e) => finish(e);
		const onExit = (exitCode) => { if (!done) finish(new Error("worker exited (" + exitCode + ")")); };
		const onMessage = async (m) => {
			if (done) return;
			if (m.type === "ready") {
				sendExecute();
			} else if (m.type === "fetch") {
				freeColdSlot();
				const rid = m.requestId;
				if (inFlightFetches >= MAX_CONCURRENT_FETCHES || totalFetches >= MAX_TOTAL_FETCHES) {
					if (!done) w.postMessage({ type: "fetchResult", requestId: rid, error: "fetch quota exceeded" });
					return;
				}
				inFlightFetches++;
				totalFetches++;
				const reqCtrl = new AbortController();
				if (rid != null) requestControllers.set(rid, reqCtrl);
				const reqSignal = signal ? AbortSignal.any([signal, reqCtrl.signal]) : reqCtrl.signal;
				const reqCtx = { ...fetchCtx, signal: reqSignal };
				try {
					const payload = await hostFetch(m.payload || {}, DEFAULT_UA, reqCtx);
					if (!done && !reqCtrl.signal.aborted) w.postMessage({ type: "fetchResult", requestId: rid, payload });
				} catch (e) {
					if (!done && !reqCtrl.signal.aborted) w.postMessage({ type: "fetchResult", requestId: rid, error: String(e.message || e) });
				} finally {
					inFlightFetches = Math.max(0, inFlightFetches - 1);
					if (rid != null && requestControllers.get(rid) === reqCtrl) requestControllers.delete(rid);
				}
			} else if (m.type === "cancel") {
				const rid = m.requestId;
				const reqCtrl = rid != null ? requestControllers.get(rid) : null;
				if (reqCtrl) {
					requestControllers.delete(rid);
					try { reqCtrl.abort(); } catch {}
				}
			} else if (m.type === "pluginLog") { if (logs.length < MAX_LOGS) logs.push(String(m.message || "").slice(0, 1800)); }
			else if (m.type === "result") finish(null, Array.isArray(m.results) ? m.results : []);
			else if (m.type === "error") finish(new Error(String(m.error || "plugin error")));
		};
		const cleanup = (canReuse) => {
			freeColdSlot();
			if (t) { clearTimeout(t); t = null; }
			if (signal) { try { signal.removeEventListener("abort", onAbort); } catch {} }
			w.off("error", onError);
			w.off("exit", onExit);
			w.off("message", onMessage);
			for (const ctrl of requestControllers.values()) { try { ctrl.abort(); } catch {} }
			requestControllers.clear();
			for (const ctrl of activeFetches) { try { ctrl.abort(); } catch {} }
			activeFetches.clear();
			for (const cp of activeProcs) { try { cp.kill("SIGKILL"); } catch {} }
			activeProcs.clear();
			entry.uses++;
			releaseWorker(entry, canReuse);
		};
		const finish = (err, val) => {
			if (done) return;
			done = true;
			const canReuse = !err && !(signal && signal.aborted) && requestControllers.size === 0 && activeFetches.size === 0 && activeProcs.size === 0;
			cleanup(canReuse);
			err ? reject(Object.assign(err, { logs, diag: { ...diag } })) : resolve({ results: val, logs, diag: { ...diag } });
		};
		if (signal) {
			if (signal.aborted) { finish(new Error("aborted")); return; }
			signal.addEventListener("abort", onAbort, { once: true });
		}
		t = setTimeout(() => finish(new Error("timeout")), timeoutMs);
		w.on("error", onError);
		w.on("exit", onExit);
		w.on("message", onMessage);
		if (reused) sendExecute();
	});
}

