// Shared SSRF-safe curl helpers (async + sync) with hop-by-hop redirect validation.
import { execFile, execFileSync } from "node:child_process";
import crypto from "node:crypto";
import dns from "node:dns";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const CURL_BIN = process.env.CURL_BIN || (process.platform === "win32" ? "curl.exe" : "curl");
const DEV_NULL = process.platform === "win32" ? "NUL" : "/dev/null";
const DEFAULT_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const DEFAULT_MAX_BYTES = 30 * 1024 * 1024;
const SENSITIVE_HEADERS = new Set(["authorization", "cookie", "proxy-authorization"]);
const DNS_CACHE_TTL_MS = 60_000;
const DNS_CACHE_MAX = 512;
const dnsCache = new Map();

function isPriv4Parts(a, b, c) {
	if (a === 0 || a === 10 || a === 127) return true;
	if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
	if (a === 169 && b === 254) return true; // link-local / metadata
	if (a === 172 && b >= 16 && b <= 31) return true;
	if (a === 192 && b === 0 && (c === 0 || c === 2)) return true; // IETF / TEST-NET-1
	if (a === 192 && b === 168) return true;
	if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
	if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2
	if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3
	if (a >= 224) return true; // multicast + reserved + broadcast
	return false;
}

function isPriv4(ip) {
	const p = String(ip || "").split(".").map(Number);
	if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
	return isPriv4Parts(p[0], p[1], p[2]);
}

function expandIpv6(raw) {
	let addr = String(raw || "").trim().replace(/^\[|\]$/g, "").toLowerCase();
	const pct = addr.indexOf("%");
	if (pct >= 0) addr = addr.slice(0, pct);
	if (!addr) return null;

	// Handle embedded dotted-quad IPv4 suffix (e.g. ::ffff:127.0.0.1, 64:ff9b::10.0.0.1)
	if (addr.includes(".")) {
		const lastColon = addr.lastIndexOf(":");
		if (lastColon < 0) return null;
		const v4Part = addr.slice(lastColon + 1);
		if (net.isIP(v4Part) !== 4) return null;
		const octs = v4Part.split(".").map(Number);
		const hi = ((octs[0] << 8) | octs[1]).toString(16);
		const lo = ((octs[2] << 8) | octs[3]).toString(16);
		addr = addr.slice(0, lastColon + 1) + hi + ":" + lo;
	}

	const halves = addr.split("::");
	if (halves.length > 2) return null;
	const left = halves[0] ? halves[0].split(":") : [];
	const right = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
	const missing = 8 - (left.length + right.length);
	if (halves.length === 1 && missing !== 0) return null;
	if (halves.length === 2 && missing < 1) return null;

	const groups = halves.length === 2
		? [...left, ...new Array(missing).fill("0"), ...right]
		: left;
	if (groups.length !== 8) return null;
	const nums = [];
	for (const g of groups) {
		if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
		nums.push(parseInt(g, 16));
	}
	return nums;
}

function isPriv6(raw) {
	const g = expandIpv6(raw);
	if (!g) return true;
	const [h0, h1, h2, h3, h4, h5, h6, h7] = g;

	// ::/96 (unspecified ::, loopback ::1, deprecated IPv4-compatible)
	if (h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0) return true;
	// IPv4-mapped ::ffff:0:0/96 (both dotted and hex forms)
	if (h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0xffff) {
		return isPriv4Parts((h6 >> 8) & 255, h6 & 255, (h7 >> 8) & 255);
	}
	// SIIT IPv4-translated ::ffff:0:0:0/96
	if (h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0xffff && h5 === 0) {
		return isPriv4Parts((h6 >> 8) & 255, h6 & 255, (h7 >> 8) & 255);
	}
	// NAT64 well-known 64:ff9b::/96
	if (h0 === 0x0064 && h1 === 0xff9b && h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0) {
		return isPriv4Parts((h6 >> 8) & 255, h6 & 255, (h7 >> 8) & 255);
	}
	// NAT64 local-use 64:ff9b:1::/48
	if (h0 === 0x0064 && h1 === 0xff9b && h2 === 0x0001) return true;
	// Discard-only 100::/64
	if (h0 === 0x0100 && h1 === 0 && h2 === 0 && h3 === 0) return true;
	// Teredo 2001:0000::/32
	if (h0 === 0x2001 && h1 === 0x0000) return true;
	// Benchmarking 2001:2::/48
	if (h0 === 0x2001 && h1 === 0x0002 && h2 === 0) return true;
	// Documentation 2001:db8::/32
	if (h0 === 0x2001 && h1 === 0x0db8) return true;
	// 6to4 2002::/16 (embedded IPv4 in h1, h2)
	if (h0 === 0x2002) {
		return isPriv4Parts((h1 >> 8) & 255, h1 & 255, (h2 >> 8) & 255);
	}
	// ULA fc00::/7
	if ((h0 & 0xfe00) === 0xfc00) return true;
	// Link-local fe80::/10
	if ((h0 & 0xffc0) === 0xfe80) return true;
	// Deprecated site-local fec0::/10
	if ((h0 & 0xffc0) === 0xfec0) return true;
	// Multicast ff00::/8
	if ((h0 & 0xff00) === 0xff00) return true;

	return false;
}

export function isPrivateOrLoopbackIp(ip) {
	const raw = String(ip || "").trim().replace(/^\[|\]$/g, "");
	const clean = raw.includes("%") ? raw.slice(0, raw.indexOf("%")) : raw;
	const ver = net.isIP(clean);
	if (ver === 4) return isPriv4(clean);
	if (ver === 6) return isPriv6(clean);
	return true;
}

function forbiddenError(msg = "forbidden target") {
	return Object.assign(new Error(msg), { status: 403 });
}

export function assertSafeHttpUrlSync(rawUrl) {
	let u;
	try { u = new URL(String(rawUrl || "").trim()); } catch { throw forbiddenError("invalid url"); }
	if (u.protocol !== "http:" && u.protocol !== "https:") throw forbiddenError("forbidden protocol");
	const host = String(u.hostname || "").replace(/^\[|\]$/g, "").toLowerCase().replace(/\.+$/, "");
	if (
		!host ||
		host === "localhost" ||
		host.endsWith(".localhost") ||
		host.endsWith(".local") ||
		host.endsWith(".internal") ||
		host === "metadata" ||
		host === "metadata.google.internal"
	) {
		throw forbiddenError("forbidden host");
	}
	if (net.isIP(host)) {
		if (isPrivateOrLoopbackIp(host)) throw forbiddenError("forbidden ip");
	}
	return u.href;
}

async function resolvePinnedPublicUrlAsync(rawUrl) {
	const href = assertSafeHttpUrlSync(rawUrl);
	const u = new URL(href);
	const host = String(u.hostname || "").replace(/^\[|\]$/g, "").toLowerCase().replace(/\.+$/, "");
	if (net.isIP(host)) return { href, pinnedIp: null };

	const now = Date.now();
	const hit = dnsCache.get(host);
	if (hit && now - hit.t < DNS_CACHE_TTL_MS) {
		if (!hit.ok) throw forbiddenError("forbidden resolved ip");
		return { href, pinnedIp: hit.ip || null };
	}

	let addrs;
	try {
		addrs = await dns.promises.lookup(host, { all: true, verbatim: true });
	} catch {
		throw forbiddenError("dns lookup failed");
	}
	const ok = Array.isArray(addrs) && addrs.length > 0 && addrs.every((a) => a && a.address && !isPrivateOrLoopbackIp(a.address));
	const pinnedIp = ok ? ((addrs.find((a) => a.family === 4) || addrs[0]).address) : null;
	dnsCache.set(host, { ok, ip: pinnedIp, t: now });
	while (dnsCache.size > DNS_CACHE_MAX) dnsCache.delete(dnsCache.keys().next().value);
	if (!ok) throw forbiddenError("forbidden resolved ip");
	return { href, pinnedIp };
}

export async function assertPublicUrlAsync(rawUrl) {
	return (await resolvePinnedPublicUrlAsync(rawUrl)).href;
}

function resolvePinnedPublicUrlSync(rawUrl) {
	const href = assertSafeHttpUrlSync(rawUrl);
	const u = new URL(href);
	const host = String(u.hostname || "").replace(/^\[|\]$/g, "").toLowerCase().replace(/\.+$/, "");
	if (net.isIP(host)) return { href, pinnedIp: null };

	const now = Date.now();
	const hit = dnsCache.get(host);
	if (hit && now - hit.t < DNS_CACHE_TTL_MS) {
		if (!hit.ok) throw forbiddenError("forbidden resolved ip");
		return { href, pinnedIp: hit.ip || null };
	}

	let addrs;
	try {
		const out = execFileSync(
			process.execPath,
			["-e", "const dns=require('dns');dns.lookup(process.argv[1],{all:true,verbatim:true},(e,a)=>{if(e){process.exit(2);}process.stdout.write(JSON.stringify(a||[]));});", host],
			{ encoding: "utf8", timeout: 5000, maxBuffer: 64 * 1024, windowsHide: true }
		);
		addrs = JSON.parse(out);
	} catch {
		throw forbiddenError("dns lookup failed");
	}
	const ok = Array.isArray(addrs) && addrs.length > 0 && addrs.every((a) => a && a.address && !isPrivateOrLoopbackIp(a.address));
	const pinnedIp = ok ? ((addrs.find((a) => a.family === 4) || addrs[0]).address) : null;
	dnsCache.set(host, { ok, ip: pinnedIp, t: now });
	while (dnsCache.size > DNS_CACHE_MAX) dnsCache.delete(dnsCache.keys().next().value);
	if (!ok) throw forbiddenError("forbidden resolved ip");
	return { href, pinnedIp };
}

function cleanHeaderValue(x) {
	return String(x ?? "").replace(/[\r\n\0]+/g, "").trim();
}

function stripCrossOriginHeaders(headers) {
	const next = {};
	for (const [k, v] of Object.entries(headers || {})) {
		if (SENSITIVE_HEADERS.has(String(k).toLowerCase())) continue;
		next[k] = v;
	}
	return next;
}

export function buildCurlArgs(url, {
	headers = {},
	referer,
	origin,
	method,
	body,
	range,
	maxTime = 30,
	maxBytes,
	userAgent = DEFAULT_UA,
	compressed = true,
	headOnly = false,
	pinnedIp = null,
	extraArgs = [],
} = {}) {
	const args = [
		"-s",
		"-g",
		"-m", String(Math.max(1, Math.min(120, Number(maxTime) || 30))),
		"--proto", "=http,https",
		"--proto-redir", "=http,https",
		"-A", cleanHeaderValue(userAgent || DEFAULT_UA),
	];
	if (pinnedIp) {
		try {
			const u = new URL(url);
			const bareHost = String(u.hostname || "").replace(/^\[|\]$/g, "");
			if (bareHost && !net.isIP(bareHost)) {
				const port = u.port || (u.protocol === "https:" ? "443" : "80");
				const ipToken = pinnedIp.includes(":") ? "[" + pinnedIp + "]" : pinnedIp;
				args.push("--resolve", bareHost + ":" + port + ":" + ipToken);
			}
		} catch {}
	}
	if (compressed && !headOnly) args.push("--compressed");
	if (headOnly) {
		args.push("-D", "-", "-o", DEV_NULL);
		if (range) {
			const cleanRange = cleanHeaderValue(range).replace(/^bytes=/i, "");
			if (/^(?:\d+-\d*|\d*-\d+)(?:,(?:\d+-\d*|\d*-\d+))*$/.test(cleanRange)) {
				args.push("-r", cleanRange, "--max-filesize", "65536");
			} else {
				args.push("-I");
			}
		} else {
			args.push("-I");
		}
	} else if (Number.isFinite(Number(maxBytes)) && Number(maxBytes) > 0) {
		args.push("--max-filesize", String(Math.floor(Number(maxBytes))));
	}
	if (method && String(method).toUpperCase() !== "GET") {
		const cleanMethod = cleanHeaderValue(String(method).toUpperCase());
		if (/^(?:POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/.test(cleanMethod)) {
			args.push("-X", cleanMethod);
		}
	}
	if (referer) args.push("-e", cleanHeaderValue(referer));
	if (origin) args.push("-H", "Origin: " + cleanHeaderValue(origin));
	for (const [k, v] of Object.entries(headers || {})) {
		const ck = cleanHeaderValue(k);
		if (!/^[!#$%&'*+\-.^_`|~0-9a-z]+$/i.test(ck)) continue;
		if (/^(?:host|content-length|connection|transfer-encoding)$/i.test(ck)) continue;
		args.push("-H", ck + ": " + cleanHeaderValue(v));
	}
	if (body != null && !headOnly) {
		args.push("--data-raw", typeof body === "string" ? body : String(body));
	}
	if (Array.isArray(extraArgs) && extraArgs.length) {
		const blockedStandalone = new Set(["-L", "--location", "--location-trusted", "-O", "--remote-name", "--next", "-:", "-k", "--insecure"]);
		const blockedWithVal = new Set([
			"-K", "--config", "-o", "--output", "-D", "--dump-header", "-T", "--upload-file",
			"-c", "--cookie-jar", "-b", "--cookie", "--proto", "--proto-redir", "--resolve",
			"--connect-to", "-x", "--proxy", "--preproxy", "--noproxy", "--unix-socket",
			"--abstract-unix-socket", "--interface", "--dns-servers", "--doh-url",
			"--cacert", "--capath", "--url", "--trace", "--trace-ascii", "--trace-config",
		]);
		for (let i = 0; i < extraArgs.length; i++) {
			const s = String(extraArgs[i] ?? "");
			if (!s || /[\r\n\0]/.test(s)) continue;
			const eqIdx = s.indexOf("=");
			const flag = eqIdx > 0 ? s.slice(0, eqIdx) : s;
			if (blockedStandalone.has(flag)) continue;
			if (blockedWithVal.has(flag)) {
				if (eqIdx < 0 && i + 1 < extraArgs.length) i++;
				continue;
			}
			if (/^-(?:[KoDTcbx]|L)/.test(s) && s.length > 2 && !s.startsWith("--")) continue;
			args.push(s);
		}
	}
	if (!headOnly) {
		args.push("-w", "\n__SC_STATUS__%{http_code}__SC_CT__%{content_type}__SC_RED__%{redirect_url}");
	}
	args.push("--", url);
	return args;
}

function parseWriteOut(outBuf) {
	if (!outBuf || !outBuf.length) throw new Error("curl returned an empty response");
	const idx = outBuf.lastIndexOf("\n__SC_STATUS__");
	if (idx < 0) throw new Error("curl response ended without status trailer");
	const trailer = outBuf.subarray(idx).toString("utf8");
	const m = trailer.match(/__SC_STATUS__(\d+)__SC_CT__(.*?)__SC_RED__(.*)/);
	if (!m || Number(m[1]) < 100) throw new Error("curl response ended without a valid HTTP status");
	return {
		status: Number(m[1]),
		ct: m[2].trim(),
		redirectUrl: m[3].trim(),
		body: outBuf.subarray(0, idx),
	};
}

function parseHeaderDump(rawText) {
	const blocks = String(rawText || "").split(/\r?\n\r?\n/).filter((b) => /^HTTP\//.test(b.trim()));
	const last = blocks[blocks.length - 1] || "";
	const status = Number(last.match(/^HTTP\/[\d.]+ (\d+)/)?.[1] || 0);
	const h = {};
	for (const l of last.split(/\r?\n/).slice(1)) {
		const i = l.indexOf(":");
		if (i > 0) h[l.slice(0, i).trim().toLowerCase()] = l.slice(i + 1).trim();
	}
	return { status, h };
}

function execCurlOnceAsync(args, maxBytes, timeoutMs) {
	return new Promise((resolve, reject) => {
		const child = execFile(
			CURL_BIN,
			args,
			{ maxBuffer: maxBytes, encoding: "buffer", timeout: timeoutMs, killSignal: "SIGKILL", windowsHide: true },
			(err, stdout) => {
				if (err) return reject(new Error("curl failed: " + (err.code || err.message)));
				resolve(stdout);
			}
		);
		child.on("error", () => {});
	});
}

export async function safeCurlBuffer(url, opts = {}) {
	const maxRedirects = Math.max(0, Math.min(10, opts.maxRedirects ?? 5));
	const maxTime = Math.max(1, Math.min(120, Number(opts.maxTime) || 30));
	const maxBytes = Math.max(64 * 1024, Number(opts.maxBytes) || DEFAULT_MAX_BYTES);
	const timeoutMs = (maxTime + 5) * 1000;

	let cur = String(url || "").trim();
	let curHeaders = { ...(opts.headers || {}) };
	let curMethod = opts.method ? String(opts.method).toUpperCase() : "GET";
	let curBody = opts.body;

	for (let hop = 0; hop <= maxRedirects; hop++) {
		const resolved = await resolvePinnedPublicUrlAsync(cur);
		cur = resolved.href;
		const args = buildCurlArgs(cur, {
			...opts,
			headers: curHeaders,
			method: curMethod,
			body: curBody,
			maxTime,
			maxBytes,
			headOnly: false,
			pinnedIp: resolved.pinnedIp,
		});
		const out = await execCurlOnceAsync(args, maxBytes, timeoutMs);
		const r = parseWriteOut(out);
		if (r.status >= 300 && r.status < 400 && r.redirectUrl) {
			let nextUrl;
			try { nextUrl = new URL(r.redirectUrl, cur).href; } catch { throw forbiddenError("invalid redirect"); }
			if (new URL(nextUrl).origin !== new URL(cur).origin) {
				curHeaders = stripCrossOriginHeaders(curHeaders);
			}
			if (r.status === 303 || ((r.status === 301 || r.status === 302) && curMethod === "POST")) {
				curMethod = "GET";
				curBody = undefined;
			}
			cur = nextUrl;
			continue;
		}
		return { status: r.status, ct: r.ct, body: r.body, finalUrl: cur };
	}
	throw new Error("too many redirects");
}

const PX_KEY_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), ".proxy-hmac-key");
let cachedPxHmacKey = null;
export function getPxHmacKey() {
	if (cachedPxHmacKey) return cachedPxHmacKey;
	const envKey = String(process.env.KRAPTOR_PROXY_HMAC_KEY || "").trim();
	if (envKey) {
		cachedPxHmacKey = Buffer.from(envKey, "utf8");
		return cachedPxHmacKey;
	}
	try {
		const existing = fs.readFileSync(PX_KEY_FILE, "utf8").trim();
		if (existing.length >= 32) {
			cachedPxHmacKey = Buffer.from(existing, "hex");
			if (cachedPxHmacKey.length >= 16) return cachedPxHmacKey;
		}
	} catch {}
	const fresh = crypto.randomBytes(32);
	try {
		fs.writeFileSync(PX_KEY_FILE, fresh.toString("hex") + "\n", { mode: 0o600, flag: "wx" });
		cachedPxHmacKey = fresh;
	} catch {
		try {
			const reread = fs.readFileSync(PX_KEY_FILE, "utf8").trim();
			cachedPxHmacKey = reread.length >= 32 ? Buffer.from(reread, "hex") : fresh;
		} catch {
			cachedPxHmacKey = fresh;
		}
	}
	return cachedPxHmacKey;
}

export function signPxPayload(payload) {
	return crypto.createHmac("sha256", getPxHmacKey()).update(String(payload || "")).digest("base64url").slice(0, 24);
}

export function verifyPxPayload(payload, sig) {
	if (!sig || typeof sig !== "string") return false;
	const expected = signPxPayload(payload);
	const a = Buffer.from(sig);
	const b = Buffer.from(expected);
	return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function buildSignedPxUrl(originBase, u, r = "", o = "", ext = "") {
	const uStr = String(u || "");
	const rStr = String(r || "");
	const oStr = String(o || "");
	const sig = signPxPayload("px|" + uStr + "|" + rStr + "|" + oStr);
	return originBase + "/px" + ext + "?u=" + encodeURIComponent(uStr) + "&r=" + encodeURIComponent(rStr) + "&o=" + encodeURIComponent(oStr) + "&sig=" + encodeURIComponent(sig);
}

export function buildSignedTxUrl(originBase, u, copy = false) {
	const uStr = String(u || "");
	const cFlag = copy ? "1" : "0";
	const sig = signPxPayload("tx|" + cFlag + "|" + uStr);
	return originBase + "/tx/start?" + (copy ? "c=1&" : "") + "u=" + encodeURIComponent(uStr) + "&sig=" + encodeURIComponent(sig);
}

export async function safeCurlText(url, opts = {}) {
	const r = await safeCurlBuffer(url, opts);
	return r.body.toString("utf8");
}

export async function safeCurlHead(url, opts = {}) {
	const maxRedirects = Math.max(0, Math.min(10, opts.maxRedirects ?? 5));
	const maxTime = Math.max(1, Math.min(120, Number(opts.maxTime) || 25));
	const maxBytes = Math.max(64 * 1024, Number(opts.maxBytes) || 5 * 1024 * 1024);
	const timeoutMs = (maxTime + 5) * 1000;

	let cur = String(url || "").trim();
	let curHeaders = { ...(opts.headers || {}) };

	for (let hop = 0; hop <= maxRedirects; hop++) {
		const resolved = await resolvePinnedPublicUrlAsync(cur);
		cur = resolved.href;
		const args = buildCurlArgs(cur, {
			...opts,
			headers: curHeaders,
			maxTime,
			headOnly: true,
			pinnedIp: resolved.pinnedIp,
		});
		const out = await execCurlOnceAsync(args, maxBytes, timeoutMs);
		const parsed = parseHeaderDump(out.toString("utf8"));
		if (parsed.status >= 300 && parsed.status < 400 && parsed.h.location) {
			let nextUrl;
			try { nextUrl = new URL(parsed.h.location, cur).href; } catch { throw forbiddenError("invalid redirect"); }
			if (new URL(nextUrl).origin !== new URL(cur).origin) {
				curHeaders = stripCrossOriginHeaders(curHeaders);
			}
			cur = nextUrl;
			continue;
		}
		return { status: parsed.status, h: parsed.h, finalUrl: cur };
	}
	throw new Error("too many redirects");
}

export function safeCurlTextSync(url, opts = {}) {
	const maxRedirects = Math.max(0, Math.min(10, opts.maxRedirects ?? 5));
	const maxTime = Math.max(1, Math.min(120, Number(opts.maxTime) || 30));
	const maxBytes = Math.max(64 * 1024, Number(opts.maxBytes) || DEFAULT_MAX_BYTES);
	const timeoutMs = (maxTime + 5) * 1000;

	let cur = String(url || "").trim();
	let curHeaders = { ...(opts.headers || {}) };
	let curMethod = opts.method ? String(opts.method).toUpperCase() : "GET";
	let curBody = opts.body;

	for (let hop = 0; hop <= maxRedirects; hop++) {
		const resolved = resolvePinnedPublicUrlSync(cur);
		cur = resolved.href;
		const args = buildCurlArgs(cur, {
			...opts,
			headers: curHeaders,
			method: curMethod,
			body: curBody,
			maxTime,
			maxBytes,
			headOnly: false,
			pinnedIp: resolved.pinnedIp,
		});
		const out = execFileSync(CURL_BIN, args, { maxBuffer: maxBytes, timeout: timeoutMs, windowsHide: true });
		const r = parseWriteOut(out);
		if (r.status >= 300 && r.status < 400 && r.redirectUrl) {
			let nextUrl;
			try { nextUrl = new URL(r.redirectUrl, cur).href; } catch { throw forbiddenError("invalid redirect"); }
			if (new URL(nextUrl).origin !== new URL(cur).origin) {
				curHeaders = stripCrossOriginHeaders(curHeaders);
			}
			if (r.status === 303 || ((r.status === 301 || r.status === 302) && curMethod === "POST")) {
				curMethod = "GET";
				curBody = undefined;
			}
			cur = nextUrl;
			continue;
		}
		return r.body.toString("utf8");
	}
	throw new Error("too many redirects");
}

export function safeCurlHeadSync(url, opts = {}) {
	const maxRedirects = Math.max(0, Math.min(10, opts.maxRedirects ?? 5));
	const maxTime = Math.max(1, Math.min(120, Number(opts.maxTime) || 25));
	const maxBytes = Math.max(64 * 1024, Number(opts.maxBytes) || 5 * 1024 * 1024);
	const timeoutMs = (maxTime + 5) * 1000;

	let cur = String(url || "").trim();
	let curHeaders = { ...(opts.headers || {}) };

	for (let hop = 0; hop <= maxRedirects; hop++) {
		const resolved = resolvePinnedPublicUrlSync(cur);
		cur = resolved.href;
		const args = buildCurlArgs(cur, {
			...opts,
			headers: curHeaders,
			maxTime,
			headOnly: true,
			pinnedIp: resolved.pinnedIp,
		});
		const out = execFileSync(CURL_BIN, args, { maxBuffer: maxBytes, timeout: timeoutMs, windowsHide: true });
		const parsed = parseHeaderDump(out.toString("utf8"));
		if (parsed.status >= 300 && parsed.status < 400 && parsed.h.location) {
			let nextUrl;
			try { nextUrl = new URL(parsed.h.location, cur).href; } catch { throw forbiddenError("invalid redirect"); }
			if (new URL(nextUrl).origin !== new URL(cur).origin) {
				curHeaders = stripCrossOriginHeaders(curHeaders);
			}
			cur = nextUrl;
			continue;
		}
		return { status: parsed.status, h: parsed.h, finalUrl: cur };
	}
	throw new Error("too many redirects");
}
