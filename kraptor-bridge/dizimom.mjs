// DiziMom (now dizidad.com) + PeaceMakerst/HDStreamAble/HDPlayerSystem extractors, ported from
// nikyokki/nik-cloudstream (Kekik lineage). Series provider.
import { safeCurlBuffer } from "./safe-curl.mjs";

const UA = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/114.0.0.0 Mobile Safari/537.36";

async function req(url, { form, referer, headers = {} } = {}) {
	const hdrs = { ...headers };
	let method = "GET";
	let body;
	if (form) {
		method = "POST";
		body = new URLSearchParams(form).toString();
		if (!Object.keys(hdrs).some((k) => k.toLowerCase() === "content-type")) {
			hdrs["Content-Type"] = "application/x-www-form-urlencoded";
		}
	}
	const r = await safeCurlBuffer(url, {
		userAgent: UA,
		referer,
		headers: hdrs,
		method,
		body,
		maxTime: 30,
		maxBytes: 20 * 1024 * 1024,
	});
	return { status: r.status, text: r.body.toString("utf8"), url: r.finalUrl || url };
}

export const MAIN = "https://www.dizidad.com";

let BASE = null;
async function base() {
	if (BASE) return BASE;
	try {
		const r = await req(MAIN + "/", { referer: MAIN + "/" });
		if (r.status >= 200 && r.status < 400 && r.url) BASE = new URL(r.url).origin;
	} catch {}
	return (BASE = BASE || MAIN);
}

const decode = (s) => s.replace(/&amp;/g, "&").replace(/&#0?39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&#8217;/g, "'").replace(/&#8211;/g, "-").trim();

export async function search(query) {
	const b = await base();
	const r = await req(b + "/?s=" + encodeURIComponent(query), { referer: b + "/" });
	const out = [], seen = new Set();
	for (const m of r.text.matchAll(/categorytitle[\s\S]{0,300}?href="([^"]+)"[^>]*>([^<]+)/g)) {
		const url = m[1]; if (seen.has(url)) continue; seen.add(url);
		let title = decode(m[2]).replace(/\s+izle\s*$/i, "");
		const dub = /t[üu]rk[çc]e dublaj/i.test(title);
		title = title.replace(/\s*T[üu]rk[çc]e Dublaj\s*/i, " ").trim();
		out.push({ name: title, url, dub });
	}
	return out;
}

export async function episodes(seriesUrl) {
	const b = await base();
	const r = await req(seriesUrl, { referer: b + "/" });
	const out = [];
	for (const m of r.text.matchAll(/bolumust[\s\S]{0,500}?href="([^"]+)"[\s\S]{0,400}?baslik">([^<]+)/g)) {
		const name = decode(m[2]);
		const ep = parseInt(name.match(/(\d+)\.\s*B[öo]l[üu]m/i)?.[1], 10);
		const parsedSe = parseInt(name.match(/(\d+)\.\s*Sezon/i)?.[1], 10);
		const se = Number.isNaN(parsedSe) ? 1 : parsedSe;
		if (ep) out.push({ season: se, episode: ep, url: m[1] });
	}
	return out;
}

async function peaceMakerst(iframe, referer) {
	const hash = (iframe.split("video/")[1] || "").split(/[?#]/)[0];
	const r = await req(iframe.split(/[?#]/)[0] + "?do=getVideo", {
		form: { hash, r: referer, s: "" }, referer,
		headers: { "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8", "X-Requested-With": "XMLHttpRequest" },
	});
	let j; try { j = JSON.parse(r.text); } catch { return null; }
	const srcs = j.videoSources || [];
	const file = srcs.length ? srcs[srcs.length - 1].file : null;
	return file ? { url: file.replace(/\\\//g, "/"), referer } : null;
}

async function hdPlayerSystem(iframe, referer) {
	const o = new URL(iframe).origin;
	const rawId = iframe.includes("video/") ? (iframe.split("video/")[1] || "") : (iframe.split("?data=")[1] || "");
	const id = rawId.split(/[?&#]/)[0];
	const r = await req(o + "/player/index.php?data=" + encodeURIComponent(id) + "&do=getVideo", {
		form: { hash: id, r: referer }, referer,
		headers: { "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8", "X-Requested-With": "XMLHttpRequest" },
	});
	let j; try { j = JSON.parse(r.text); } catch { return null; }
	return j.securedLink ? { url: j.securedLink, referer } : null;
}

async function extract(iframe, referer) {
	const host = new URL(iframe).hostname;
	if (/hdstreamable|peacemakerst/i.test(host)) return peaceMakerst(iframe, referer);
	if (/hdplayersystem/i.test(host)) return hdPlayerSystem(iframe, referer);
	return null;
}

export async function streams(episodeUrl) {
	const b = await base();
	const page = await req(episodeUrl, { referer: b + "/" });
	const iframes = [];
	const main = page.text.match(/<div class="video">[\s\S]{0,600}?<iframe[^>]*src="([^"]+)"/)?.[1] || page.text.match(/<iframe[^>]*src="([^"]+)"/)?.[1];
	if (main) iframes.push(main);
	for (const m of page.text.matchAll(/<div class="sources">([\s\S]*?)<\/div>/g)) {
		for (const a of m[1].matchAll(/href="([^"]+)"/g)) {
			try { const srcUrl = new URL(a[1], episodeUrl).href; const p = await req(srcUrl, { referer: episodeUrl }); const f = p.text.match(/<iframe[^>]*src="([^"]+)"/)?.[1]; if (f && !iframes.includes(f)) iframes.push(f); } catch {}
		}
	}
	const out = [];
	for (const f of iframes) {
		let iframe;
		try { iframe = new URL(f, episodeUrl).href; } catch { continue; }
		try {
			const r = await extract(iframe, b + "/");
			if (r) out.push({ host: new URL(iframe).hostname, ...r });
			else out.push({ host: new URL(iframe).hostname, unsupported: true });
		} catch (e) { out.push({ host: iframe, error: String(e.message || e) }); }
	}
	return out;
}

// Total playable seconds of an HLS URL (master -> best variant -> sum EXTINF). Used to reject teaser clips.
export async function playlistSeconds(url) {
	const clean = url.split("#")[0];
	let r = await req(clean);
	let text = r.text, base = clean;
	if (/#EXT-X-STREAM-INF/.test(text)) {
		const lines = text.split("\n").map((l) => l.trim());
		const variants = lines.filter((l, i) => l && !l.startsWith("#") && /#EXT-X-STREAM-INF/.test(lines[i - 1] || ""));
		const v = variants[variants.length - 1];
		if (!v) return 0;
		base = new URL(v, clean).toString();
		text = (await req(base)).text;
	}
	let total = 0;
	for (const m of text.matchAll(/#EXTINF:([\d.]+)/g)) total += parseFloat(m[1]);
	return total;
}

if (process.argv[1] && process.argv[1].endsWith("dizimom.mjs")) {
	const res = await search(process.argv[2] || "The Walking Dead");
	console.log(res.slice(0, 4));
	const hit = res.find((r) => !r.dub && r.name.toLowerCase() === (process.argv[2] || "the walking dead").toLowerCase()) || res[0];
	const eps = await episodes(hit.url);
	console.log("episodes:", eps.length, eps.find((e) => e.season === 1 && e.episode === 1));
	const e = eps.find((x) => x.season === 1 && x.episode === 1);
	console.log(JSON.stringify(await streams(e.url), null, 1).slice(0, 1500));
}

