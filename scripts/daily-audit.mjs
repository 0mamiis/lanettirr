#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const DEFAULT_LIVE_DIR = path.join(os.homedir(), 'Lanettirr');
const LIVE_DIR = process.env.LANETTIRR_LIVE_DIR || process.env.LANETTIRR_INSTALL_DIR || (fs.existsSync(path.join(DEFAULT_LIVE_DIR, 'mega-bridge', 'index.js')) ? DEFAULT_LIVE_DIR : null);
const UA_BROWSER = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const STRICT = process.argv.includes('--strict');
const JSON_OUT = process.argv.includes('--json');
const NO_SAVE = process.argv.includes('--no-save');

function normName(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ı/g, 'i')
    .replace(/[^a-z0-9]/g, '');
}

function normRepoUrl(u) {
  return String(u || '')
    .trim()
    .toLowerCase()
    .replace(/\/refs\/heads\//g, '/')
    .replace(/\/raw\/branch\//g, '/')
    .replace(/\/head\//g, '/main/')
    .replace(/\?.*$/, '')
    .replace(/\/+$/, '');
}

import { pinnedFetch } from '../unified/pinned-net.mjs';

function isLocalAuditUrl(u) {
  const h = String(u.hostname || '').replace(/^\[|\]$/g, '').toLowerCase();
  return h === '127.0.0.1' || h === 'localhost' || h === '::1';
}

async function fetchT(url, ms = 12000, ua = UA_BROWSER) {
  const ac = new AbortController();
  const tm = setTimeout(() => ac.abort(), ms);
  const t0 = Date.now();
  try {
    const r = await pinnedFetch(url, {
      signal: ac.signal,
      timeoutMs: ms,
      maxRedirects: 5,
      maxBytes: 4 * 1024 * 1024,
      isAllowedLocal: isLocalAuditUrl,
      headers: { 'User-Agent': ua, Accept: '*/*' }
    });
    const text = await r.text();
    return { ok: r.ok, status: r.status, ms: Date.now() - t0, text, url: r.url };
  } catch (e) {
    return {
      ok: false,
      status: 0,
      ms: Date.now() - t0,
      text: '',
      url,
      err: e && e.name === 'AbortError' ? 'TIMEOUT' : String((e && e.message) || e)
    };
  } finally {
    clearTimeout(tm);
  }
}

async function runPool(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      out[idx] = await fn(items[idx], idx);
    }
  });
  await Promise.all(workers);
  return out;
}

function readTrim(rel) {
  return fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8').trim();
}

function checkJsonFiles() {
  const files = [
    'mega-bridge/lang-repos.json',
    'mega-bridge/livetv-sources.json',
    'mega-bridge/package.json',
    'trhub/settings.json'
  ];
  const bad = [];
  for (const rel of files) {
    try {
      JSON.parse(fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8'));
    } catch (e) {
      bad.push({ file: rel, error: String(e.message || e) });
    }
  }
  return bad;
}

function checkJsSyntax() {
  const files = [
    'mega-bridge/index.js',
    'mega-bridge/configure-ui.js',
    'mega-bridge/muxer.js',
    'mega-bridge/livetv.js',
    'trhub/hub.mjs',
    'scripts/daily-audit.mjs',
    'scripts/publish-release.cjs',
    'scripts/auto-release.cjs'
  ].filter((rel) => fs.existsSync(path.join(REPO_ROOT, rel)));
  const bad = [];
  for (const rel of files) {
    try {
      execFileSync(process.execPath, ['--check', path.join(REPO_ROOT, rel)], { stdio: 'pipe' });
    } catch (e) {
      bad.push({ file: rel, error: String((e.stderr && e.stderr.toString()) || e.message || e).trim().slice(0, 240) });
    }
  }
  return bad;
}

function checkVersions() {
  const vRoot = readTrim('VERSION');
  const vMega = readTrim('mega-bridge/VERSION');
  const vPkg = JSON.parse(readTrim('mega-bridge/package.json')).version;
  const manifest = fs.readFileSync(path.join(REPO_ROOT, 'android-app/app/src/main/AndroidManifest.xml'), 'utf8');
  const mVer = manifest.match(/android:versionName="([^"]+)"/);
  const mCode = manifest.match(/android:versionCode="([^"]+)"/);
  const vApk = mVer ? mVer[1].trim() : '';
  const synced = vRoot === vMega && vRoot === vPkg && vRoot === vApk;
  return { synced, version: vRoot, versionCode: mCode ? mCode[1] : '', details: { root: vRoot, mega: vMega, pkg: vPkg, apk: vApk } };
}

function readDotEnvPort(names, fallback) {
  for (const n of names) {
    const v = Number(process.env[n]);
    if (Number.isInteger(v) && v >= 1 && v <= 65535) return v;
  }
  const liveRoot = String(LIVE_DIR || '').trim();
  const envPath = (liveRoot && fs.existsSync(path.join(liveRoot, '.env'))) ? path.join(liveRoot, '.env') : path.join(REPO_ROOT, '.env');
  if (fs.existsSync(envPath)) {
    try {
      const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
      const map = new Map();
      for (const raw of lines) {
        const line = raw.trim();
        if (!line || line.startsWith('#')) continue;
        const idx = line.indexOf('=');
        if (idx <= 0) continue;
        const k = line.slice(0, idx).trim();
        let v = line.slice(idx + 1).trim();
        if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
          v = v.slice(1, -1);
        } else {
          v = v.replace(/\s+#.*$/, '').trim();
        }
        map.set(k, v);
      }
      for (const n of names) {
        const v = Number(map.get(n));
        if (Number.isInteger(v) && v >= 1 && v <= 65535) return v;
      }
    } catch {}
  }
  return fallback;
}

function checkLiveSync() {
  if (!LIVE_DIR || !fs.existsSync(LIVE_DIR)) return { liveDirExists: false, diffs: [] };
  const files = [
    'VERSION',
    'mega-bridge/VERSION',
    'mega-bridge/package.json',
    'mega-bridge/index.js',
    'mega-bridge/lang-repos.json',
    'mega-bridge/livetv-sources.json',
    'trhub/settings.json',
    'trhub/hub.mjs',
    'cs-host/repos.txt',
    'kraptor-bridge/plugins.mjs',
    'kraptor-bridge/native-repo-gateway.mjs'
  ];
  const diffs = [];
  for (const rel of files) {
    const aPath = path.join(REPO_ROOT, rel);
    const bPath = path.join(LIVE_DIR, rel);
    if (!fs.existsSync(aPath)) continue;
    if (!fs.existsSync(bPath)) {
      diffs.push({ file: rel, reason: 'MISSING_IN_LIVE' });
      continue;
    }
    const a = fs.readFileSync(aPath);
    const b = fs.readFileSync(bPath);
    if (!a.equals(b)) diffs.push({ file: rel, reason: 'CONTENT_DIFF' });
  }
  return { liveDirExists: true, diffs };
}

function checkGit() {
  try {
    const branch = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim();
    const statusRaw = execFileSync('git', ['status', '--porcelain'], { cwd: REPO_ROOT, encoding: 'utf8' });
    const dirty = statusRaw.split(/\r?\n/).map((l) => l.trimEnd()).filter(Boolean);
    let ahead = 0;
    let behind = 0;
    try {
      const counts = execFileSync('git', ['rev-list', '--left-right', '--count', 'origin/main...HEAD'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim().split(/\s+/);
      behind = Number(counts[0] || 0);
      ahead = Number(counts[1] || 0);
    } catch {}
    return { branch, dirty, ahead, behind };
  } catch (e) {
    return { error: String(e.message || e) };
  }
}

async function main() {
  const startedAt = new Date().toISOString();
  const prevPath = path.join(REPO_ROOT, '.runtime', 'daily-audit-last.json');
  let prevReport = null;
  try {
    if (fs.existsSync(prevPath)) prevReport = JSON.parse(fs.readFileSync(prevPath, 'utf8'));
  } catch {}

  const issues = [];
  const warnings = [];

  const jsonBad = checkJsonFiles();
  const jsBad = checkJsSyntax();
  const versions = checkVersions();
  const liveSync = checkLiveSync();
  const git = checkGit();

  if (jsonBad.length) issues.push(...jsonBad.map((b) => `JSON_ERROR ${b.file}: ${b.error}`));
  if (jsBad.length) issues.push(...jsBad.map((b) => `JS_SYNTAX_ERROR ${b.file}: ${b.error}`));
  if (!versions.synced) issues.push(`VERSION_MISMATCH ${JSON.stringify(versions.details)}`);
  if (liveSync.diffs.length) warnings.push(`LIVE_SYNC_DIFF (${liveSync.diffs.length}): ${liveSync.diffs.map((d) => d.file).join(', ')}`);

  const readJsonSafe = (rel, fallback) => {
    try {
      return JSON.parse(fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8'));
    } catch (e) {
      issues.push(`AUDIT_JSON_READ_ERROR ${rel}: ${String(e && e.message || e)}`);
      return fallback;
    }
  };
  const langRepos = readJsonSafe('mega-bridge/lang-repos.json', {});
  const trSettings = readJsonSafe('trhub/settings.json', {});
  const hubMjs = fs.readFileSync(path.join(REPO_ROOT, 'trhub/hub.mjs'), 'utf8');
  const csTxt = fs.readFileSync(path.join(REPO_ROOT, 'cs-host/repos.txt'), 'utf8')
    .split(/\r?\n/).map((s) => s.trim()).filter((s) => s && !s.startsWith('#'));
  const ltv = readJsonSafe('mega-bridge/livetv-sources.json', { streams: {}, playlists: {} });
  const krPluginsMjs = fs.readFileSync(path.join(REPO_ROOT, 'kraptor-bridge/plugins.mjs'), 'utf8');
  const krGwMjs = fs.readFileSync(path.join(REPO_ROOT, 'kraptor-bridge/native-repo-gateway.mjs'), 'utf8');

  const enMatch = hubMjs.match(/const\s+EN_REPOS\s*=\s*(\[[\s\S]*?\]);/);
  const enRepos = enMatch ? [...enMatch[1].matchAll(/https?:\/\/[^"'\s,)\]]+/g)].map((m) => m[0]) : [];
  const krUrls = [...new Set([
    ...krPluginsMjs.matchAll(/https:\/\/[^"'\s]+manifest\.json/g),
    ...krGwMjs.matchAll(/https:\/\/[^"'\s]+manifest\.json/g)
  ].map((m) => m[0]))];

  // Collect unique Nuvio repos & check per-list URL dupes
  const nuvioDupes = [];
  const checkListDupes = (label, urls) => {
    const seen = new Map();
    for (const u of urls) {
      const k = normRepoUrl(u);
      if (seen.has(k)) nuvioDupes.push({ scope: label, a: seen.get(k), b: u });
      else seen.set(k, u);
    }
  };
  const trUrls = (trSettings.nuvioRepos || []).filter((r) => r && r.enabled !== false && r.url).map((r) => r.url);
  checkListDupes('trhub/settings.json', trUrls);
  checkListDupes('trhub/hub.mjs:EN_REPOS', enRepos);
  checkListDupes('cs-host/repos.txt', csTxt);
  for (const [lang, cfg] of Object.entries(langRepos)) {
    checkListDupes(`lang-repos:${lang}:repos`, (cfg.repos || []).map((r) => (typeof r === 'string' ? r : r.url)));
    checkListDupes(`lang-repos:${lang}:cs3Repos`, (cfg.cs3Repos || []).map((r) => (typeof r === 'string' ? r : r.url)));
  }
  if (nuvioDupes.length) issues.push(...nuvioDupes.map((d) => `REPO_URL_DUPE [${d.scope}]: ${d.a} == ${d.b}`));

  const nuvioSet = new Set();
  for (const cfg of Object.values(langRepos)) for (const r of (cfg.repos || [])) nuvioSet.add(typeof r === 'string' ? r : r.url);
  for (const u of trUrls) nuvioSet.add(u);
  for (const u of enRepos) nuvioSet.add(u);
  for (const u of krUrls) nuvioSet.add(u);
  const nuvioList = [...nuvioSet];

  const nuvioRes = await runPool(nuvioList, 12, async (u) => {
    let r = await fetchT(u, 12000);
    if (!r.ok) r = await fetchT(u, 14000);
    if (!r.ok) return { url: u, ok: false, reason: String(r.status || r.err) };
    try {
      const j = JSON.parse(r.text);
      const arr = j.scrapers || j.providers || [];
      if (!Array.isArray(arr) || arr.length === 0) return { url: u, ok: false, reason: 'EMPTY_SCRAPERS' };
      return { url: u, ok: true, count: arr.length, json: j };
    } catch {
      return { url: u, ok: false, reason: 'BAD_JSON' };
    }
  });
  const nuvioBad = nuvioRes.filter((x) => !x.ok);
  for (const b of nuvioBad) issues.push(`NUVIO_BAD [${b.reason}] ${b.url}`);

  // TR Nuvio overlap & hidden audit
  const nuvioByUrl = new Map(nuvioRes.filter((x) => x.ok).map((x) => [x.url, x.json]));
  const hidden = trSettings.hidden || [];
  const hiddenHits = new Map(hidden.map((h) => [h, 0]));
  const trActive = [];
  for (const u of trUrls) {
    const j = nuvioByUrl.get(u);
    if (!j) continue;
    for (const p of (j.scrapers || j.providers || [])) {
      if (!p || p.enabled === false) continue;
      const pname = p.name || p.id || '';
      let isHidden = false;
      for (const h of hidden) {
        if (h.includes('::')) {
          const [rp, pn] = h.split('::');
          if (u.toLowerCase().includes(rp.toLowerCase()) && normName(pname) === normName(pn)) {
            isHidden = true;
            hiddenHits.set(h, (hiddenHits.get(h) || 0) + 1);
          }
        } else if (normName(pname) === normName(h)) {
          isHidden = true;
          hiddenHits.set(h, (hiddenHits.get(h) || 0) + 1);
        }
      }
      if (!isHidden) trActive.push({ repo: u, name: pname, key: normName(pname) });
    }
  }
  const byKey = new Map();
  for (const ap of trActive) {
    if (!byKey.has(ap.key)) byKey.set(ap.key, []);
    byKey.get(ap.key).push(ap);
  }
  const trOverlaps = [...byKey.entries()]
    .filter(([, arr]) => arr.length > 1)
    .map(([key, arr]) => ({ key, items: arr.map((a) => `${a.name}@${a.repo.split('/').slice(3, 5).join('/')}`) }));
  const unmatchedHidden = [...hiddenHits.entries()].filter(([, c]) => c === 0).map(([h]) => h);
  const multiHitHidden = [...hiddenHits.entries()].filter(([h, c]) => h.includes('::') && c > 1).map(([h, c]) => `${h} (x${c})`);
  for (const ov of trOverlaps) issues.push(`TR_OVERLAP [${ov.key}]: ${ov.items.join(' | ')}`);
  if (unmatchedHidden.length) warnings.push(`TR_UNMATCHED_HIDDEN (${unmatchedHidden.length}): ${unmatchedHidden.join(', ')}`);
  if (multiHitHidden.length) warnings.push(`TR_MULTIHIT_HIDDEN (${multiHitHidden.length}): ${multiHitHidden.join(', ')}`);

  // CS3 repos
  const cs3Set = new Set();
  for (const cfg of Object.values(langRepos)) for (const r of (cfg.cs3Repos || [])) cs3Set.add(typeof r === 'string' ? r : r.url);
  for (const u of csTxt) cs3Set.add(u);
  const cs3List = [...cs3Set];
  const cs3Res = await runPool(cs3List, 12, async (u) => {
    let r = await fetchT(u, 12000, 'CloudStream');
    if (!r.ok) r = await fetchT(u, 12000, UA_BROWSER);
    if (!r.ok) r = await fetchT(u, 14000, 'CloudStream');
    if (!r.ok) return { url: u, ok: false, reason: String(r.status || r.err) };
    try {
      const j = JSON.parse(r.text);
      const valid = Array.isArray(j) ? j.length > 0 : (Array.isArray(j.pluginLists) && j.pluginLists.length > 0);
      return valid ? { url: u, ok: true } : { url: u, ok: false, reason: 'EMPTY_CS3' };
    } catch {
      return { url: u, ok: false, reason: 'BAD_JSON' };
    }
  });
  const cs3Bad = cs3Res.filter((x) => !x.ok);
  for (const b of cs3Bad) issues.push(`CS3_BAD [${b.reason}] ${b.url}`);

  // Live TV curated (deep HLS check)
  const streams = [];
  const seenChId = new Set();
  const dupChannels = [];
  let disabledCurated = 0;
  for (const ch of (ltv.curated || [])) {
    if (ch.disabled === true) { disabledCurated++; continue; }
    if (seenChId.has(ch.id)) dupChannels.push(ch.id);
    seenChId.add(ch.id);
    for (const s of (ch.streams || [])) {
      if (s.disabled === true) continue;
      streams.push({ lang: ch.lang || '?', id: ch.id, name: ch.name, url: s.url, label: s.label || '' });
    }
  }
  if (dupChannels.length) issues.push(`LIVETV_DUPE_CHANNEL_ID: ${dupChannels.join(', ')}`);

  async function verifyHlsDeep(url, timeoutMs) {
    if (/^yt:\/\/|^https?:\/\/(?:www\.|m\.)?youtube\.com\//i.test(String(url || '').trim())) {
      const pageUrl = url.startsWith('yt://') ? 'https://www.youtube.com/' + url.slice(5).replace(/^\/+/, '') : url;
      const pr = await fetchT(pageUrl, timeoutMs);
      if (!pr.ok) return { ok: false, reason: 'YT_PAGE_' + String(pr.status || pr.err) };
      const apiKey = (pr.text.match(/"INNERTUBE_API_KEY"\s*:\s*"([^"]+)"/) || [])[1];
      const vid = (pr.text.match(/rel="canonical"\s+href="https:\/\/www\.youtube\.com\/watch\?v=([a-zA-Z0-9_-]{11})"/) || [])[1]
        || (pr.text.match(/"videoId":"([a-zA-Z0-9_-]{11})"/) || [])[1];
      if (!apiKey || !vid) return { ok: false, reason: 'YT_NO_VID' };
      try {
        const ir = await fetch('https://www.youtube.com/youtubei/v1/player?key=' + encodeURIComponent(apiKey) + '&prettyPrint=false', {
          method: 'POST',
          signal: AbortSignal.timeout(timeoutMs),
          headers: { 'Content-Type': 'application/json', 'User-Agent': 'com.google.android.youtube/20.10.38 (Linux; U; Android 14) gzip', 'X-YouTube-Client-Name': '3', 'X-YouTube-Client-Version': '20.10.38' },
          body: JSON.stringify({ videoId: vid, context: { client: { clientName: 'ANDROID', clientVersion: '20.10.38', androidSdkVersion: 34, hl: 'tr', gl: 'TR' } } })
        });
        if (!ir.ok) return { ok: false, reason: 'YT_API_' + ir.status };
        const ij = await ir.json();
        const hls = ij && ij.streamingData && ij.streamingData.hlsManifestUrl;
        if (!hls) return { ok: false, reason: 'YT_NO_HLS' };
        url = hls;
      } catch (e) {
        return { ok: false, reason: 'YT_ERR_' + (e && e.message || 'fail') };
      }
    }
    const r = await fetchT(url, timeoutMs);
    if (!r.ok || !r.text.includes('#EXTM3U')) return { ok: false, reason: r.ok ? 'NOT_M3U' : String(r.status || r.err) };
    if (r.text.includes('#EXTINF')) return { ok: true, ms: r.ms };
    const lines = r.text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
    if (!lines.length) return { ok: false, reason: 'EMPTY_MASTER' };
    let lastReason = 'EMPTY_MASTER';
    for (const cand of lines.slice(0, 2)) {
      let varUrl = '';
      try {
        varUrl = new URL(cand, r.url).toString();
      } catch {
        lastReason = 'BAD_VARIANT_URL';
        continue;
      }
      const vr = await fetchT(varUrl, timeoutMs);
      if (vr.ok && (vr.text.includes('#EXTINF') || vr.text.includes('#EXT-X-'))) {
        return { ok: true, ms: r.ms + vr.ms };
      }
      lastReason = 'VARIANT_' + (vr.ok ? 'BAD_BODY' : String(vr.status || vr.err));
    }
    return { ok: false, reason: lastReason };
  }

  const ltvFirst = await runPool(streams, 8, async (s) => ({ ...s, ...(await verifyHlsDeep(s.url, 12000)) }));
  const ltvFailed = ltvFirst.filter((item) => !item.ok);
  const ltvRetries = await runPool(ltvFailed, 6, async (item) => ({ item, retry: await verifyHlsDeep(item.url, 20000) }));
  const ltvBad = [];
  let ltvRetriedOk = 0;
  for (const { item, retry } of ltvRetries) {
    if (retry.ok) ltvRetriedOk++;
    else ltvBad.push({ ...item, reason: retry.reason });
  }
  for (const b of ltvBad) issues.push(`LIVETV_BAD [${b.lang}/${b.id} ${b.name}] ${b.reason} ${b.url}`);

  // Live TV playlists
  const playlists = [];
  for (const [lang, val] of Object.entries(ltv.playlists || {})) {
    const arr = Array.isArray(val) ? val : [val];
    for (const p of arr) if (p && p.enabled !== false && p.url) playlists.push({ lang, name: p.name || lang, url: p.url });
  }
  const plFirst = await runPool(playlists, 10, async (p) => {
    const r = await fetchT(p.url, 12000);
    return { ...p, ok: r.ok && r.text.includes('#EXTM3U'), reason: r.ok ? 'NOT_M3U' : String(r.status || r.err) };
  });
  const plFailed = plFirst.filter((item) => !item.ok);
  const plRetries = await runPool(plFailed, 6, async (item) => ({ item, r: await fetchT(item.url, 15000) }));
  const plBad = [];
  for (const { item, r } of plRetries) {
    if (r.ok && r.text.includes('#EXTM3U')) continue;
    plBad.push({ ...item, reason: r.ok ? 'NOT_M3U' : String(r.status || r.err) });
  }
  for (const b of plBad) issues.push(`PLAYLIST_BAD [${b.lang} ${b.name}] ${b.reason} ${b.url}`);

  // Local services health
  const local = { mega: null, megaLiveTvOk: false, cs: null };
  const megaPort = readDotEnvPort(['MEGA_PORT', 'PORT'], 17410);
  const bbPort = readDotEnvPort(['BB_PORT'], 7200);
  const megaHealth = await fetchT(`http://127.0.0.1:${megaPort}/health`, 6000);
  if (megaHealth.ok) {
    try {
      local.mega = JSON.parse(megaHealth.text);
      if (local.mega.version && local.mega.version !== versions.version) {
        warnings.push(`LOCAL_MEGA_VERSION_DRIFT running=${local.mega.version} repo=${versions.version}`);
      }
      const prevProv = prevReport && prevReport.local && prevReport.local.mega ? prevReport.local.mega.providersLoaded : null;
      if (typeof prevProv === 'number' && typeof local.mega.providersLoaded === 'number' && local.mega.providersLoaded < prevProv) {
        warnings.push(`PROVIDERS_LOADED_DROP prev=${prevProv} now=${local.mega.providersLoaded}`);
      }
    } catch {
      warnings.push('LOCAL_MEGA_BAD_JSON');
    }
    const ltvCat = await fetchT(`http://127.0.0.1:${megaPort}/saved/nuvio-repo/livetv/catalog?lang=tr`, 8000);
    local.megaLiveTvOk = ltvCat.ok && ltvCat.text.includes('trt');
    if (!local.megaLiveTvOk) warnings.push(`LOCAL_LIVETV_CATALOG_WARN status=${ltvCat.status || ltvCat.err}`);
  } else {
    warnings.push(`LOCAL_MEGA_DOWN (${megaHealth.status || megaHealth.err})`);
  }

  const csHealth = await fetchT(`http://127.0.0.1:${bbPort}/health`, 6000);
  if (csHealth.ok) {
    try {
      local.cs = JSON.parse(csHealth.text);
      const dynFail = String(local.cs.dynNote || '').match(/failed=(\d+)/);
      if (dynFail && Number(dynFail[1]) > 0) {
        warnings.push(`LOCAL_CS_DYN_FAILED=${dynFail[1]} (${local.cs.dynNote})`);
      }
      const coreFail = String(local.cs.note || '').match(/failed=(\d+)/);
      if (coreFail && Number(coreFail[1]) > 0) {
        warnings.push(`LOCAL_CS_CORE_FAILED=${coreFail[1]} (${local.cs.note})`);
      }
    } catch {
      warnings.push('LOCAL_CS_BAD_JSON');
    }
  } else {
    warnings.push(`LOCAL_CS_DOWN (${csHealth.status || csHealth.err})`);
  }

  const report = {
    startedAt,
    finishedAt: new Date().toISOString(),
    versions,
    counts: {
      langs: Object.keys(langRepos).length,
      nuvioOk: nuvioList.length - nuvioBad.length,
      nuvioTotal: nuvioList.length,
      cs3Ok: cs3List.length - cs3Bad.length,
      cs3Total: cs3List.length,
      trActiveProviders: trActive.length,
      trHiddenRules: hidden.length,
      trOverlaps: trOverlaps.length,
      trUnmatchedHidden: unmatchedHidden.length,
      liveTvChannels: (ltv.curated || []).length,
      liveTvStreamsOk: streams.length - ltvBad.length,
      liveTvStreamsTotal: streams.length,
      liveTvRetriedOk: ltvRetriedOk,
      playlistsOk: playlists.length - plBad.length,
      playlistsTotal: playlists.length
    },
    liveSync,
    local,
    git,
    issues,
    warnings
  };

  if (!NO_SAVE) {
    fs.mkdirSync(path.dirname(prevPath), { recursive: true });
    fs.writeFileSync(prevPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
  }

  if (JSON_OUT) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`=== Lanettirr Daily Audit (${report.finishedAt}) ===`);
    console.log(`VERSION: ${versions.version} (code ${versions.versionCode}) synced=${versions.synced}`);
    console.log(`NUVIO: ${report.counts.nuvioOk}/${report.counts.nuvioTotal} | CS3: ${report.counts.cs3Ok}/${report.counts.cs3Total} | LANGS: ${report.counts.langs}`);
    console.log(`TR_NUVIO: active=${report.counts.trActiveProviders} hidden=${report.counts.trHiddenRules} overlaps=${report.counts.trOverlaps} unmatchedHidden=${report.counts.trUnmatchedHidden}`);
    console.log(`LIVETV_DEEP: ${report.counts.liveTvStreamsOk}/${report.counts.liveTvStreamsTotal} (channels=${report.counts.liveTvChannels}, retriedOk=${ltvRetriedOk}) | PLAYLISTS: ${report.counts.playlistsOk}/${report.counts.playlistsTotal}`);
    console.log(`LIVE_SYNC: ${liveSync.liveDirExists ? (liveSync.diffs.length ? liveSync.diffs.map((d) => d.file).join(', ') : 'OK') : 'NO_LIVE_DIR'}`);
    console.log(`LOCAL_MEGA: ${local.mega ? `v${local.mega.version} providers=${local.mega.providersLoaded} uptime=${local.mega.uptimeSec}s liveTvCatalog=${local.megaLiveTvOk}` : 'DOWN'}`);
    console.log(`LOCAL_CS: ${local.cs ? `plugins=${local.cs.plugins} dyn=${local.cs.dynPlugins} dynNote="${local.cs.dynNote}"` : 'DOWN'}`);
    console.log(`GIT: branch=${git.branch || '?'} dirty=${(git.dirty || []).length} ahead=${git.ahead || 0} behind=${git.behind || 0}`);
    if (issues.length) {
      console.log(`ISSUES (${issues.length}):`);
      for (const s of issues) console.log('  - ' + s);
    } else {
      console.log('ISSUES: NONE');
    }
    if (warnings.length) {
      console.log(`WARNINGS (${warnings.length}):`);
      for (const s of warnings) console.log('  - ' + s);
    } else {
      console.log('WARNINGS: NONE');
    }
  }

  process.exit(STRICT && issues.length > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error('AUDIT_FATAL:', err && err.stack ? err.stack : err);
  process.exit(1);
});
