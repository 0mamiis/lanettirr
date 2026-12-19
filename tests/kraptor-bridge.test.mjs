import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { Worker } from 'node:worker_threads';
import vm from 'node:vm';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

process.env.LANETTIRR_NO_AUTOSTART = '1';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envKeys = ['BRIDGE_TXDIR', 'BRIDGE_PORT', 'MEGA_PORT', 'EGRESS_PORT'];
const savedEnv = Object.fromEntries(envKeys.map(key => [key, process.env[key]]));
const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'lanettirr-kraptor-test-'));
process.env.BRIDGE_TXDIR = path.join(tempRoot, 'tx');
process.env.BRIDGE_PORT = '7000';
process.env.MEGA_PORT = '17410';
process.env.EGRESS_PORT = '7301';

const intervals = [];
const originalSetInterval = globalThis.setInterval;
const priorListeners = new Map(['exit', 'uncaughtException', 'unhandledRejection', 'SIGHUP'].map(event => [event, process.listeners(event)]));
globalThis.setInterval = (...args) => {
  const timer = originalSetInterval(...args);
  timer.unref?.();
  intervals.push(timer);
  return timer;
};
let bridge;
let safeCurl;
let plugins;
let pluginrun;
let smartRank;
let episodeMatch;
let specialGuard;
let nativeGateway;
let nuvioHost;
let bigbull;
let cizgimax;
let dizipal;
let playbackCompat;
try {
  [
    bridge, safeCurl, plugins, pluginrun, smartRank, episodeMatch,
    specialGuard, nativeGateway, nuvioHost, bigbull, cizgimax, dizipal, playbackCompat,
  ] = await Promise.all([
    import('../kraptor-bridge/server.mjs'),
    import('../kraptor-bridge/safe-curl.mjs'),
    import('../kraptor-bridge/plugins.mjs'),
    import('../kraptor-bridge/pluginrun.mjs'),
    import('../kraptor-bridge/smart-rank.mjs'),
    import('../kraptor-bridge/episode-match.mjs'),
    import('../kraptor-bridge/native-special-guard.mjs'),
    import('../kraptor-bridge/native-repo-gateway.mjs'),
    import('../kraptor-bridge/nuvio-host.mjs'),
    import('../kraptor-bridge/bigbull.mjs'),
    import('../kraptor-bridge/prov_cizgimax.mjs'),
    import('../kraptor-bridge/dizipal.mjs'),
    import('../kraptor-bridge/playback-compat.mjs'),
  ]);
} finally {
  globalThis.setInterval = originalSetInterval;
  for (const timer of intervals) clearInterval(timer);
  for (const [event, prior] of priorListeners) {
    for (const listener of process.listeners(event)) {
      if (!prior.includes(listener)) process.removeListener(event, listener);
    }
  }
}

before(() => {
  assert.equal(bridge.server.listening, false);
});

after(async () => {
  if (bridge.server.listening) await new Promise(resolve => bridge.server.close(resolve));
  await fs.rm(tempRoot, { recursive: true, force: true });
  for (const key of envKeys) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
});

function captureResponse() {
  return {
    status: 0,
    headers: {},
    body: Buffer.alloc(0),
    writeHead(status, headers) { this.status = status; this.headers = headers || {}; },
    end(body) { this.body = Buffer.isBuffer(body) ? body : Buffer.from(body || ''); },
  };
}

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve(server.address());
    });
  });
}

function close(server) {
  return new Promise(resolve => {
    if (!server.listening) return resolve();
    server.close(() => resolve());
    server.closeAllConnections?.();
  });
}

test('safe-curl blocks IPv4, IPv6 transition and hostname SSRF vectors offline', async () => {
  const blocked = [
    'http://127.0.0.1/a', 'http://10.1.2.3/a', 'http://172.16.0.1/a',
    'http://192.168.1.1/a', 'http://169.254.169.254/a', 'http://[::1]/',
    'http://[::ffff:7f00:1]/', 'http://[0:0:0:0:ffff:0:7f00:1]/',
    'http://[64:ff9b::7f00:1]/', 'http://[64:ff9b:1::1]/',
    'http://[2002:7f00:1::]/', 'http://[2001:0:4136:e378:8000:63bf:3fff:fdd2]/',
    'http://localhost/a', 'http://api.localhost/a', 'http://router.local/a',
    'http://secret.internal/a', 'http://metadata/a', 'http://metadata.google.internal/a',
  ];
  for (const url of blocked) {
    assert.throws(() => safeCurl.assertSafeHttpUrlSync(url), undefined, url);
    await assert.rejects(safeCurl.assertPublicUrlAsync(url), undefined, url);
  }
  assert.equal(safeCurl.assertSafeHttpUrlSync('https://[2606:4700:4700::1111]/a'), 'https://[2606:4700:4700::1111]/a');
  assert.equal(await safeCurl.assertPublicUrlAsync('https://1.1.1.1/a'), 'https://1.1.1.1/a');
});

test('server range responses reject reversed ranges and keep non-200 bodies unsliced', () => {
  const invalid = captureResponse();
  bridge.sendBody({ headers: { range: 'bytes=10-5' } }, invalid, Buffer.from('0123456789'), 'video/mp2t', 200, {});
  assert.equal(invalid.status, 416);

  const nonOk = captureResponse();
  bridge.sendBody({ headers: { range: 'bytes=0-3' } }, nonOk, Buffer.from('0123456789'), 'video/mp2t', 404, {});
  assert.equal(nonOk.status, 404);
  assert.equal(nonOk.body.toString(), '0123456789');
});

test('playlist repair helpers survive malformed URLs and percent encoding', () => {
  const malformed = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1,AUDIO="en"\n%E0%A4%A';
  assert.doesNotThrow(() => bridge.muxFix(malformed));
  assert.doesNotThrow(() => bridge.rewritePlaylist('#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="%E0%A4%A"\nsegment%ZZ.ts', 'not a url', '', ''));
});

test('loopback HTTP server returns an input error without a ReferenceError', async () => {
  const address = await listen(bridge.server);
  try {
    const response = await new Promise((resolve, reject) => {
      http.get({ host: '127.0.0.1', port: address.port, path: '/%E0%A4%A', agent: false }, res => {
        const chunks = [];
        res.on('data', chunk => chunks.push(chunk));
        res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
      }).once('error', reject);
    });
    assert.equal(response.status, 400);
    assert.doesNotMatch(response.body, /ReferenceError|path is not defined/);
  } finally {
    await close(bridge.server);
  }
});

test('plugin adapters expose sync and async variants', () => {
  for (const [syncName, asyncName] of [
    ['loadScrapers', 'loadScrapersAsync'],
    ['cachedText', 'cachedTextAsync'],
    ['curlText', 'curlTextAsync'],
    ['curlHead', 'curlHeadAsync'],
    ['validateStream', 'validateStreamAsync'],
  ]) {
    assert.equal(typeof plugins[syncName], 'function');
    assert.equal(typeof plugins[asyncName], 'function');
  }
});

test('provider language, quality, season and episode matching edge cases', () => {
  assert.equal(pluginrun.lang({ title: 'Türkçe Altyazılı' }), 'Altyazı');
  assert.notEqual(pluginrun.lang({ title: 'Subway' }), 'Altyazı');
  assert.equal(smartRank.qualityFrom('HD 2160p'), '4K');
  assert.equal(smartRank.qualityFrom('HD · 1080p'), '1080p');
  assert.equal(smartRank.langGroup({ name: 'EngSub 1080p' }).code, 'unknown');
  assert.equal(episodeMatch.matchesEpisode({ title: 'Title 720x480' }, 1, 3), true);
  assert.equal(episodeMatch.matchesEpisode({ title: 'Title 1x03' }, 1, 3), true);
  assert.equal(bridge.parseSeason('0'), 0);
  assert.equal(bigbull.pickEpisode([{ season: 1, episode: 1 }], 0, 1), null);
  assert.equal(bigbull.pickEpisode([{ season: 0, episode: 1 }], 0, 1).season, 0);
  assert.equal(cizgimax.norm('Invincible'), 'invincible');
  assert.equal(cizgimax.norm('İstanbul Işık'), 'istanbul isik');
  assert.equal(dizipal.decryptIframe('{not valid json'), null);
});

test('native provider wrapper preserves Specials, evaluates once and filters null rows', async () => {
  const code = [
    'globalThis.calls = 0;',
    'globalThis.readSeason = function (seasonNum) { return parseInt(seasonNum) || 1; };',
    'globalThis.getStreams = function (type, id, seasonNum, episodeNum) {',
    '  globalThis.calls++; globalThis.seasonSeen = seasonNum;',
    '  return Promise.resolve([{ title: "S00E02 valid" }, null, { title: "S01E02 wrong" }, { title: "S00E02 valid again" }]);',
    '};',
  ].join('\n');
  const context = vm.createContext({});
  const wrapped = specialGuard.wrapNativeProvider(code);
  vm.runInContext(wrapped, context);
  assert.equal(typeof context.getStreams, 'function');
  assert.equal(context.readSeason(''), 1);
  assert.equal(context.readSeason(Number.NaN), 1);
  assert.equal(context.readSeason(0), 0);
  const rows = await context.getStreams('tt1234567', 'tv', 0, 2);
  assert.equal(context.calls, 1);
  assert.equal(context.seasonSeen, 0);
  assert.deepEqual(Array.from(rows, row => row.title), ['S00E02 valid', 'S00E02 valid again']);
});

test('native scraper gateway rejects loopback, cross-origin and file targets', async () => {
  await assert.rejects(nativeGateway.resolveSafeScraperUrl('provider.js', 'http://127.0.0.1:7100/manifest.json'), /blocked private/i);
  await assert.rejects(nativeGateway.resolveSafeScraperUrl('https://evil.example/provider.js', 'https://repo.example/manifest.json'), /cross-origin/i);
  await assert.rejects(nativeGateway.resolveSafeScraperUrl('file:///etc/passwd', 'https://repo.example/manifest.json'), /scheme/i);
});

test('Nuvio host refuses IPv6 transitional private addresses before fetching', async () => {
  for (const url of [
    'http://[::ffff:7f00:1]/x', 'http://[0:0:0:0:ffff:0:7f00:1]/x',
    'http://[64:ff9b::7f00:1]/x', 'http://[2002:7f00:1::]/x',
    'http://[2001:0:4136:e378:8000:63bf:3fff:fdd2]/x',
  ]) await assert.rejects(nuvioHost.hostFetch({ url }, 'test-agent', {}), /blocked private/i, url);
});

test('malformed DiziPal iframe data returns null and scraper sources avoid unsafe curl flags', async () => {
  assert.equal(dizipal.decryptIframe('not-json'), null);
  const dir = path.join(root, 'kraptor-bridge');
  const files = (await fs.readdir(dir)).filter(name => name.endsWith('.mjs'));
  const unsafe = [];
  for (const file of files) {
    const source = await fs.readFile(path.join(dir, file), 'utf8');
    if (/curl\s+-L|--max-redirs/.test(source)) unsafe.push(file);
  }
  assert.deepEqual(unsafe, []);
});

test('safe-curl pins resolved IPv4/IPv6 via --resolve and sync helper rejects unresolvable or private targets', () => {
  const v4Args = safeCurl.buildCurlArgs('https://cdn.example/video.m3u8', { pinnedIp: '93.184.216.34' });
  const v4Idx = v4Args.indexOf('--resolve');
  assert.ok(v4Idx >= 0);
  assert.equal(v4Args[v4Idx + 1], 'cdn.example:443:93.184.216.34');

  const v6Args = safeCurl.buildCurlArgs('http://cdn.example:8080/video.m3u8', { pinnedIp: '2606:4700:4700::1111' });
  const v6Idx = v6Args.indexOf('--resolve');
  assert.ok(v6Idx >= 0);
  assert.equal(v6Args[v6Idx + 1], 'cdn.example:8080:[2606:4700:4700::1111]');

  assert.throws(() => safeCurl.safeCurlTextSync('http://127.0.0.1/secret'), /forbidden/i);
  assert.throws(() => safeCurl.safeCurlTextSync('http://nonexistent.invalid/secret'), /dns lookup failed|forbidden/i);
});

test('Nuvio host reuses clean workers and terminates workers after timeout or error', async () => {
  try {
    const r1 = await nuvioHost.runScraper({
      code: "async function getStreams(){ return [{ name: 'w1', url: 'https://example.com/1.mp4' }]; } module.exports = { getStreams };",
      args: { tmdbId: '153312', mediaType: 'tv', season: 1, episode: 5 },
      timeoutMs: 8000,
    });
    const r2 = await nuvioHost.runScraper({
      code: "async function getStreams(){ return [{ name: 'w2', url: 'https://example.com/2.mp4' }]; } module.exports = { getStreams };",
      args: { tmdbId: '153312', mediaType: 'tv', season: 1, episode: 5 },
      timeoutMs: 8000,
    });
    assert.deepEqual(r1.results, [{ name: 'w1', url: 'https://example.com/1.mp4' }]);
    assert.deepEqual(r2.results, [{ name: 'w2', url: 'https://example.com/2.mp4' }]);

    await assert.rejects(
      nuvioHost.runScraper({
        code: "async function getStreams(){ return new Promise(() => {}); } module.exports = { getStreams };",
        args: { tmdbId: '153312', mediaType: 'tv', season: 1, episode: 5 },
        timeoutMs: 120,
      }),
      /timeout/i,
    );
  } finally {
    nuvioHost.shutdownWorkerPool();
  }
});

test('bigbull.pickResult rejects parent/spinoff prefix collisions while preserving site noise, region qualifiers, and dual titles', async () => {
  const { pickResult } = await import('../kraptor-bridge/bigbull.mjs');
  assert.equal(pickResult([{ name: 'The Walking Dead', year: 2010, url: '/twd' }], ['The Walking Dead: Webisodes'], 2011), null);
  assert.equal(pickResult([{ name: 'The Walking Dead: Webisodes', year: 2011, url: '/web' }], ['The Walking Dead'], 2010), null);
  assert.equal(pickResult([{ name: 'Avatar', year: 2022, url: '/a' }], ['Avatar: The Way of Water'], 2022), null);
  assert.equal(pickResult([{ name: 'The Walking Dead Türkçe Dublaj İzle', year: 2010, url: '/twd-tr' }], ['The Walking Dead'], 2010)?.url, '/twd-tr');
  assert.equal(pickResult([{ name: 'The Office', year: 2005, url: '/off' }], ['The Office (US)'], 2005)?.url, '/off');
  assert.equal(pickResult([{ name: 'Inception Başlangıç', year: 2010, url: '/inc' }], ['Başlangıç', 'Inception'], 2010)?.url, '/inc');
});

test('plugin-worker and nuvio-host forward and honor redirect: manual in QuickJS fetch bridge', async () => {
  const workerSrc = await fs.readFile(path.join(root, 'kraptor-bridge', 'plugin-worker.js'), 'utf8');
  const hostSrc = await fs.readFile(path.join(root, 'kraptor-bridge', 'nuvio-host.mjs'), 'utf8');
  assert.match(workerSrc, /if\s*\(options\.redirect\)\s*request\.redirect\s*=/);
  assert.match(hostSrc, /const\s+manualRedirect\s*=\s*String\(p\.redirect\s*\|\|\s*""\)\.toLowerCase\(\)\s*===\s*"manual"/);
  assert.match(hostSrc, /if\s*\(!manualRedirect\s*&&\s*res\.status\s*>=\s*300/);
  assert.match(hostSrc, /if\s*\(!manualRedirect\s*&&\s*status\s*>=\s*300/);
});

test('proxyUpstream blocks spoofed video/mp4 and .mp4 #EXTM3U internal URIs with 403 and resolves relative HLS URIs against post-redirect URLs', async () => {
  const realMp4 = Buffer.concat([
    Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]),
    Buffer.alloc(32 * 1024, 0x5c),
  ]);
  const spoofBody = '#EXTM3U\n#EXTINF:4.0,\nhttp://127.0.0.1:17410/secret.ts\n';
  const spoofKeyBody = '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="http://127.0.0.1:17410/k.key"\nhttps://cdn.example/ok.ts\n';
  const redirectedPlaylist = '#EXTM3U\n#EXT-X-MAP:URI="init.mp4"\n#EXTINF:6.0,\nseg0.ts\n';

  const upstream = http.createServer((req, res) => {
    if (req.url === '/spoof-extless' || req.url === '/spoof.mp4') {
      res.writeHead(200, { 'content-type': 'video/mp4' });
      return res.end(spoofBody);
    }
    if (req.url === '/spoof-gz.mp4') {
      const gz = zlib.gzipSync(Buffer.from(spoofKeyBody, 'utf8'));
      res.writeHead(200, { 'content-type': 'video/mp4', 'content-encoding': 'gzip' });
      return res.end(gz);
    }
    if (req.url === '/real.mp4') {
      res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': String(realMp4.length) });
      return res.end(realMp4);
    }
    if (req.url === '/redir-entry.m3u8' || req.url === '/redir-extless') {
      res.writeHead(200, { 'content-type': 'application/octet-stream' });
      return res.end(redirectedPlaylist);
    }
    res.writeHead(404);
    res.end('not found');
  });
  const upAddr = await listen(upstream);

  const mockFetch = (targetUrl, opts) => new Promise((resolve, reject) => {
    const u = new URL(targetUrl);
    if (u.pathname === '/curl-fallback.m3u8') {
      return reject(new Error('force curl fallback'));
    }
    const r = http.request({
      host: '127.0.0.1',
      port: upAddr.port,
      path: u.pathname + u.search,
      method: opts.method || 'GET',
      headers: opts.headers || {},
      agent: false,
    }, (res) => {
      const finalUrl = (u.pathname === '/redir-entry.m3u8' || u.pathname === '/redir-extless')
        ? 'https://edge.cdn.example/nested/v2/master.m3u8'
        : targetUrl;
      resolve({
        ok: res.statusCode >= 200 && res.statusCode < 300,
        status: res.statusCode,
        url: finalUrl,
        headers: { get: (k) => res.headers[String(k).toLowerCase()] ?? null },
        nodeStream: res,
        cancel: async () => { try { res.destroy(); } catch {} },
      });
    });
    r.once('error', reject);
    r.end();
  });

  const mockCurlFallback = async () => ({
    status: 200,
    ct: 'application/vnd.apple.mpegurl',
    body: Buffer.from(redirectedPlaylist, 'utf8'),
    finalUrl: 'https://curl-final.cdn.example/deep/dir/index.m3u8',
  });

  const harness = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    await bridge.proxyUpstream(req, res, {
      path: u.pathname,
      target: u.searchParams.get('u'),
      q: u.searchParams,
      ph: { 'access-control-allow-origin': '*', 'cache-control': 'no-store' },
      fetchFn: mockFetch,
      curlFallback: mockCurlFallback,
    });
  });
  const pxAddr = await listen(harness);

  try {
    const callPx = (reqPath, headers = {}) => new Promise((resolve, reject) => {
      const r = http.request({ host: '127.0.0.1', port: pxAddr.port, path: reqPath, method: 'GET', headers, agent: false }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
      });
      r.once('error', reject);
      r.end();
    });

    // (a1) Extensionless Content-Type: video/mp4 returning #EXTM3U with internal 127.0.0.1 URI -> 403
    const r1 = await callPx('/px?' + new URLSearchParams({ u: 'https://cdn.example/spoof-extless' }).toString());
    assert.equal(r1.status, 403);

    // (a2) Explicit .mp4 URL returning #EXTM3U with internal 127.0.0.1 URI -> 403
    const r2 = await callPx('/px?' + new URLSearchParams({ u: 'https://cdn.example/spoof.mp4' }).toString());
    assert.equal(r2.status, 403);

    // (a3) Gzip-compressed .mp4 URL returning #EXTM3U with internal #EXT-X-KEY URI -> 403
    const r3 = await callPx('/px?' + new URLSearchParams({ u: 'https://cdn.example/spoof-gz.mp4' }).toString());
    assert.equal(r3.status, 403);

    // (a4) Genuine binary video/mp4 streams untouched
    const rReal = await callPx('/px?' + new URLSearchParams({ u: 'https://cdn.example/real.mp4' }).toString());
    assert.equal(rReal.status, 200);
    assert.equal(rReal.headers['content-type'], 'video/mp4');
    assert.equal(Buffer.compare(rReal.body, realMp4), 0);

    // (b1) pinnedFetch explicit playlist resolves relative URIs against post-redirect up.url
    const rRedir1 = await callPx('/px/p.m3u8?' + new URLSearchParams({ u: 'https://entry.example/redir-entry.m3u8' }).toString());
    assert.equal(rRedir1.status, 200);
    const text1 = rRedir1.body.toString('utf8');
    assert.ok(text1.includes(encodeURIComponent('https://edge.cdn.example/nested/v2/init.mp4')), text1);
    assert.ok(text1.includes(encodeURIComponent('https://edge.cdn.example/nested/v2/seg0.ts')), text1);
    assert.doesNotMatch(text1, /entry\.example/);

    // (b2) pinnedFetch peeked extensionless playlist resolves relative URIs against post-redirect up.url
    const rRedir2 = await callPx('/px?' + new URLSearchParams({ u: 'https://entry.example/redir-extless' }).toString());
    assert.equal(rRedir2.status, 200);
    const text2 = rRedir2.body.toString('utf8');
    assert.ok(text2.includes(encodeURIComponent('https://edge.cdn.example/nested/v2/seg0.ts')), text2);
    assert.doesNotMatch(text2, /entry\.example/);

    // (b3) curlFallback path resolves relative URIs against post-redirect cr.finalUrl
    const rCurl = await callPx('/px/p.m3u8?' + new URLSearchParams({ u: 'https://entry.example/curl-fallback.m3u8' }).toString());
    assert.equal(rCurl.status, 200);
    const textCurl = rCurl.body.toString('utf8');
    assert.ok(textCurl.includes(encodeURIComponent('https://curl-final.cdn.example/deep/dir/init.mp4')), textCurl);
    assert.ok(textCurl.includes(encodeURIComponent('https://curl-final.cdn.example/deep/dir/seg0.ts')), textCurl);
    assert.doesNotMatch(textCurl, /entry\.example/);
  } finally {
    await close(harness);
    await close(upstream);
  }
});

test('nuvio-host hands off warm workers directly to waiters past WORKER_POOL_MAX and preloads workerData scripts', async () => {
  const modUrl = new URL('../kraptor-bridge/nuvio-host.mjs', import.meta.url).href;
  const runnerPath = path.join(tempRoot, 'handoff-check.mjs');
  await fs.writeFile(runnerPath, [
    'import { runScraper, warmWorkerPool, getWorkerPoolStats, shutdownWorkerPool } from ' + JSON.stringify(modUrl) + ';',
    'try {',
    '  await warmWorkerPool(2);',
    '  const slowCode = "async function getStreams(){ const end = Date.now() + 90; while (Date.now() < end) {} return [{ ok: 1 }]; } module.exports = { getStreams };";',
    '  const fastCode = "async function getStreams(){ return [{ ok: 2 }]; } module.exports = { getStreams };";',
    '  const jobs = [];',
    '  for (let i = 0; i < 3; i++) jobs.push(runScraper({ code: slowCode, args: { tmdbId: "1", mediaType: "movie" }, timeoutMs: 8000 }));',
    '  for (let i = 0; i < 4; i++) jobs.push(runScraper({ code: fastCode, args: { tmdbId: "1", mediaType: "movie" }, timeoutMs: 8000 }));',
    '  const results = await Promise.all(jobs);',
    '  const stats = getWorkerPoolStats();',
    '  console.log(JSON.stringify({ count: results.length, stats }));',
    '} finally { shutdownWorkerPool(); }',
  ].join('\n'));
  const out = execFileSync(
    process.execPath,
    [runnerPath],
    {
      encoding: 'utf8',
      env: { ...process.env, IS_LOW_MEM: '1', NU_FORCE_32BIT: '1', NU_MAX_WORKERS: '3' },
    }
  );
  const parsed = JSON.parse(out.trim());
  assert.equal(parsed.count, 7);
  assert.equal(parsed.stats.workerPoolMax, 2);
  assert.equal(parsed.stats.maxActiveWorkers, 3);
  assert.equal(parsed.stats.preloadedScripts, true);
  assert.ok(parsed.stats.directHandoffs >= 1, 'expected direct waiter handoff when pool is saturated');
  assert.ok(parsed.stats.spawned <= 3, 'direct handoff must avoid extra cold worker spawns');
  assert.equal(parsed.stats.activeWorkers, 0);
  assert.equal(parsed.stats.waiters, 0);

  // Standalone nvwrk.mjs still boots via fs.readFileSync fallback when workerData is omitted.
  const nvwrkPath = path.join(root, 'kraptor-bridge', 'nvwrk.mjs');
  const standaloneReady = await new Promise((resolve, reject) => {
    const w = new Worker(nvwrkPath);
    const tm = setTimeout(() => { w.terminate().catch(() => {}); reject(new Error('standalone nvwrk timeout')); }, 15000);
    w.on('message', (m) => {
      if (m && m.type === 'ready') {
        clearTimeout(tm);
        w.terminate().catch(() => {});
        resolve(true);
      }
    });
    w.on('error', (err) => { clearTimeout(tm); reject(err); });
  });
  assert.equal(standaloneReady, true);
});

test('playback-compat rejects 10-bit H.264, encrypted playlists, split audio, yuv420p10le, and opus', async () => {
  const okMaster = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2000000,CODECS="avc1.640028,mp4a.40.2"\n720p.m3u8\n';
  const tenBitLower = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2000000,CODECS="avc1.6e0028,mp4a.40.2"\n1080p.m3u8\n';
  const tenBitUpper = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2000000,CODECS="AVC1.6E0032,mp4a.40.2"\n1080p.m3u8\n';
  const encryptedMaster = '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="k.key"\n#EXT-X-STREAM-INF:BANDWIDTH=2000000,CODECS="avc1.640028,mp4a.40.2"\n720p.m3u8\n';
  const splitAudioMaster = '#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a1",NAME="TR",URI="audio.m3u8"\n#EXT-X-STREAM-INF:BANDWIDTH=2000000,CODECS="avc1.640028,mp4a.40.2",AUDIO="a1"\nvideo.m3u8\n';

  assert.equal(playbackCompat.canFastPathPlaylist(okMaster), true);
  assert.equal(playbackCompat.canFastPathPlaylist(tenBitLower), false);
  assert.equal(playbackCompat.canFastPathPlaylist(tenBitUpper), false);
  assert.equal(playbackCompat.canFastPathPlaylist(encryptedMaster), false);
  assert.equal(playbackCompat.canFastPathPlaylist(splitAudioMaster), false);

  assert.equal(playbackCompat.isCompatibleFfprobeStreams([
    { codec_type: 'video', codec_name: 'h264', pix_fmt: 'yuv420p' },
    { codec_type: 'audio', codec_name: 'aac' },
  ]), true);
  assert.equal(playbackCompat.isCompatibleFfprobeStreams([
    { codec_type: 'video', codec_name: 'h264', pix_fmt: 'yuvj420p' },
    { codec_type: 'audio', codec_name: 'mp3' },
  ]), true);
  assert.equal(playbackCompat.isCompatibleFfprobeStreams([
    { codec_type: 'video', codec_name: 'h264', pix_fmt: 'yuv420p10le' },
    { codec_type: 'audio', codec_name: 'aac' },
  ]), false);
  assert.equal(playbackCompat.isCompatibleFfprobeStreams([
    { codec_type: 'video', codec_name: 'h264' },
    { codec_type: 'audio', codec_name: 'aac' },
  ]), false);
  assert.equal(playbackCompat.isCompatibleFfprobeStreams([
    { codec_type: 'video', codec_name: 'h264', pix_fmt: 'yuv420p' },
    { codec_type: 'audio', codec_name: 'opus' },
  ]), false);

  // End-to-end canPlayDirect check against a loopback /px playlist server with a failing ffprobe path.
  const playlists = {
    '/px/ok': okMaster,
    '/px/10bit': tenBitLower,
    '/px/enc': encryptedMaster,
    '/px/split': splitAudioMaster,
  };
  const srv = http.createServer((req, res) => {
    const body = playlists[req.url];
    if (!body) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': 'application/vnd.apple.mpegurl' });
    res.end(body);
  });
  const addr = await listen(srv);
  const prevPort = process.env.BRIDGE_PORT;
  process.env.BRIDGE_PORT = String(addr.port);
  try {
    const missingProbe = path.join(tempRoot, 'no-such-ffprobe');
    assert.equal(await playbackCompat.canPlayDirect('http://127.0.0.1:' + addr.port + '/px/ok', missingProbe), true);
    assert.equal(await playbackCompat.canPlayDirect('http://127.0.0.1:' + addr.port + '/px/10bit', missingProbe), false);
    assert.equal(await playbackCompat.canPlayDirect('http://127.0.0.1:' + addr.port + '/px/enc', missingProbe), false);
    assert.equal(await playbackCompat.canPlayDirect('http://127.0.0.1:' + addr.port + '/px/split', missingProbe), false);
  } finally {
    process.env.BRIDGE_PORT = prevPort;
    await close(srv);
  }
});

test('server rewritePlaylist preserves .vtt and .srt subtitle suffixes and content types', () => {
  const playlist = [
    '#EXTM3U',
    '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="TR",URI="subs/tr.vtt?tok=1"',
    '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="EN",URI="subs/en.srt"',
    '#EXTINF:6.0,',
    'seg0.ts',
    '#EXTINF:6.0,',
    'chunk1.vtt?v=2',
    '#EXTINF:6.0,',
    'chunk2.srt',
  ].join('\n');
  const rewritten = bridge.rewritePlaylist(playlist, 'https://cdn.example/vod/index.m3u8', 'https://ref.example/', 'https://ref.example');
  const lines = rewritten.split('\n');
  assert.match(lines[1], /\/px\/s\.vtt\?/);
  assert.doesNotMatch(lines[1], /\/px\/s\.ts\?/);
  assert.match(lines[2], /\/px\/s\.srt\?/);
  assert.doesNotMatch(lines[2], /\/px\/s\.ts\?/);
  assert.match(lines[4], /\/px\/s\.ts\?/);
  assert.match(lines[6], /\/px\/s\.vtt\?/);
  assert.match(lines[8], /\/px\/s\.srt\?/);

  assert.equal(bridge.sanitizeProxyContentType('text/plain', '/px/s.vtt'), 'text/vtt');
  assert.equal(bridge.sanitizeProxyContentType('application/octet-stream', '/px/s.srt'), 'application/x-subrip');
});

test('server txSpawn uses +temp_file and sendBody plus /tx routes honor HEAD and Range', async () => {
  const args = bridge.buildTxFfmpegArgs({ u: 'http://127.0.0.1:7000/px', dir: tempRoot, copy: false });
  const hlsFlagsIdx = args.indexOf('-hls_flags');
  assert.ok(hlsFlagsIdx >= 0);
  assert.equal(args[hlsFlagsIdx + 1], 'independent_segments+temp_file');

  const headFull = captureResponse();
  bridge.sendBody({ method: 'HEAD', headers: {} }, headFull, Buffer.from('0123456789'), 'video/mp2t', 200, {});
  assert.equal(headFull.status, 200);
  assert.equal(headFull.headers['content-length'], '10');
  assert.equal(headFull.headers['accept-ranges'], 'bytes');
  assert.equal(headFull.body.length, 0);

  const headRange = captureResponse();
  bridge.sendBody({ method: 'HEAD', headers: { range: 'bytes=2-5' } }, headRange, Buffer.from('0123456789'), 'video/mp2t', 200, {});
  assert.equal(headRange.status, 206);
  assert.equal(headRange.headers['content-range'], 'bytes 2-5/10');
  assert.equal(headRange.headers['content-length'], '4');
  assert.equal(headRange.body.length, 0);

  // Live HTTP verification of /tx/<id>/index.m3u8 and /tx/<id>/s00000.ts HEAD and Range.
  const jobId = 'abcdef012345';
  const jobDir = path.join(tempRoot, 'tx', jobId);
  await fs.mkdir(jobDir, { recursive: true });
  await fs.writeFile(path.join(jobDir, 'idx_0.m3u8'), '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:6\n#EXTINF:6.000,\ns00000.ts\n');
  await fs.writeFile(path.join(jobDir, 's00000.ts'), Buffer.from('ABCDEFGHIJ'));
  bridge.txJobs.set(jobId, { id: jobId, dir: jobDir, u: 'http://127.0.0.1:7000/px', copy: false, p: null, exited: true, code: 0, lastAccess: Date.now(), sourceKey: 'test-tx' });
  const address = await listen(bridge.server);
  try {
    const reqHttp = (method, reqPath, headers = {}) => new Promise((resolve, reject) => {
      const r = http.request({ host: '127.0.0.1', port: address.port, path: reqPath, method, headers, agent: false }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
      });
      r.once('error', reject);
      r.end();
    });
    const plHead = await reqHttp('HEAD', '/tx/' + jobId + '/index.m3u8');
    assert.equal(plHead.status, 200);
    assert.equal(plHead.headers['accept-ranges'], 'bytes');
    assert.ok(Number(plHead.headers['content-length']) > 0);
    assert.equal(plHead.body.length, 0);

    const segHead = await reqHttp('HEAD', '/tx/' + jobId + '/s00000.ts');
    assert.equal(segHead.status, 200);
    assert.equal(segHead.headers['content-length'], '10');
    assert.equal(segHead.headers['accept-ranges'], 'bytes');
    assert.equal(segHead.body.length, 0);

    const segRange = await reqHttp('GET', '/tx/' + jobId + '/s00000.ts', { range: 'bytes=3-6' });
    assert.equal(segRange.status, 206);
    assert.equal(segRange.headers['content-range'], 'bytes 3-6/10');
    assert.equal(segRange.body.toString(), 'DEFG');
  } finally {
    bridge.txJobs.delete(jobId);
    await close(bridge.server);
  }
});

test('server /px streams media with Range/Referer/Origin, never caches non-2xx, and bounds caches with TTL eviction', async () => {
  const seenHeaders = [];
  let upstreamHits = 0;
  const mediaBytes = Buffer.from('0123456789abcdefghijklmnopqrstuvwxyz');
  const upstream = http.createServer((req, res) => {
    upstreamHits++;
    seenHeaders.push({ url: req.url, method: req.method, range: req.headers.range, referer: req.headers.referer, origin: req.headers.origin });
    if (req.url === '/forbidden') {
      res.writeHead(403, { 'content-type': 'text/plain' });
      return res.end('denied');
    }
    if (req.url === '/sub.vtt') {
      res.writeHead(200, { 'content-type': 'text/plain' });
      return res.end('WEBVTT\n\n00:00.000 --> 00:02.000\nHello\n');
    }
    const m = /^bytes=(\d+)-(\d*)$/.exec(String(req.headers.range || ''));
    if (m) {
      const s = Number(m[1]);
      const e = m[2] === '' ? mediaBytes.length - 1 : Math.min(Number(m[2]), mediaBytes.length - 1);
      const slice = mediaBytes.subarray(s, e + 1);
      res.writeHead(206, {
        'content-type': 'video/mp4',
        'content-range': 'bytes ' + s + '-' + e + '/' + mediaBytes.length,
        'content-length': String(slice.length),
        'accept-ranges': 'bytes',
      });
      return res.end(slice);
    }
    res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': String(mediaBytes.length), 'accept-ranges': 'bytes' });
    res.end(mediaBytes);
  });
  const upAddr = await listen(upstream);
  const localFetch = (targetUrl, opts) => new Promise((resolve, reject) => {
    const u = new URL(targetUrl);
    const r = http.request({ host: '127.0.0.1', port: upAddr.port, path: u.pathname + u.search, method: opts.method || 'GET', headers: opts.headers || {}, agent: false }, (res) => {
      resolve({
        ok: res.statusCode >= 200 && res.statusCode < 300,
        status: res.statusCode,
        headers: { get: (k) => res.headers[String(k).toLowerCase()] ?? null },
        nodeStream: res,
        cancel: async () => { try { res.destroy(); } catch {} },
      });
    });
    r.once('error', reject);
    r.end();
  });
  const proxyHarness = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    await bridge.proxyUpstream(req, res, {
      path: u.pathname,
      target: u.searchParams.get('u'),
      q: u.searchParams,
      ph: { 'access-control-allow-origin': '*', 'cache-control': 'no-store' },
      fetchFn: localFetch,
      curlFallback: null,
    });
  });
  const pxAddr = await listen(proxyHarness);
  try {
    const callPx = (reqPath, headers = {}) => new Promise((resolve, reject) => {
      const r = http.request({ host: '127.0.0.1', port: pxAddr.port, path: reqPath, method: 'GET', headers, agent: false }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
      });
      r.once('error', reject);
      r.end();
    });

    const qsVideo = new URLSearchParams({
      u: 'https://dizisol-edge.workers.dev/movie.mp4',
      r: 'https://dizisol-player.example/embed/1',
      o: 'https://dizisol-player.example',
    });
    const ranged = await callPx('/px?' + qsVideo.toString(), { range: 'bytes=10-19' });
    assert.equal(ranged.status, 206);
    assert.equal(ranged.headers['content-range'], 'bytes 10-19/' + mediaBytes.length);
    assert.equal(ranged.body.toString(), 'abcdefghij');
    assert.equal(seenHeaders[0].range, 'bytes=10-19');
    assert.equal(seenHeaders[0].referer, 'https://dizisol-player.example/embed/1');
    assert.equal(seenHeaders[0].origin, 'https://dizisol-player.example');

    const qsVtt = new URLSearchParams({ u: 'https://dizisol-edge.workers.dev/sub.vtt', r: 'https://dizisol-player.example/' });
    const vttRes = await callPx('/px/s.vtt?' + qsVtt.toString());
    assert.equal(vttRes.status, 200);
    assert.equal(vttRes.headers['content-type'], 'text/vtt');
    assert.match(vttRes.body.toString(), /^WEBVTT/);

    // Non-2xx (403) must not be cached across repeated requests.
    const hitsBefore403 = upstreamHits;
    const qs403 = new URLSearchParams({ u: 'https://dizisol-edge.workers.dev/forbidden' });
    const f1 = await callPx('/px/s.ts?' + qs403.toString());
    const f2 = await callPx('/px/s.ts?' + qs403.toString());
    assert.equal(f1.status, 403);
    assert.equal(f2.status, 403);
    assert.equal(upstreamHits - hitsBefore403, 2);
  } finally {
    await close(proxyHarness);
    await close(upstream);
  }

  // createMediaCache must never cache non-2xx and must enforce maxEntries + TTL eviction.
  let loaderCalls = 0;
  const mc = playbackCompat.createMediaCache({ maxBytes: 1024 * 1024, maxEntries: 2, ttl: 50 });
  const err1 = await mc('k403', async () => { loaderCalls++; return { status: 403, body: Buffer.from('nope') }; });
  const err2 = await mc('k403', async () => { loaderCalls++; return { status: 403, body: Buffer.from('nope') }; });
  assert.equal(err1.status, 403);
  assert.equal(err2.status, 403);
  assert.equal(loaderCalls, 2);

  let okCalls = 0;
  await mc('a', async () => { okCalls++; return { status: 200, body: Buffer.from('aaa') }; });
  await mc('b', async () => { okCalls++; return { status: 200, body: Buffer.from('bbb') }; });
  await mc('c', async () => { okCalls++; return { status: 200, body: Buffer.from('ccc') }; });
  // 'a' was evicted by maxEntries: 2, so reloading 'a' invokes loader again.
  await mc('a', async () => { okCalls++; return { status: 200, body: Buffer.from('aaa2') }; });
  assert.equal(okCalls, 4);

  // Bounded TTL eviction for mcache, NEXT_SEG, and cpState.
  bridge.mcache.clear();
  bridge.NEXT_SEG.clear();
  bridge.cpState.clear();
  try {
    const t0 = 1_000_000;
    for (let i = 0; i < bridge.CACHE_LIMITS.mcacheMax + 10; i++) {
      bridge.setTtlMapEntry(bridge.mcache, 'm:' + i, { t: t0, v: [{ url: 'https://example.com/' + i }] }, bridge.CACHE_LIMITS.mcacheTtlMs, bridge.CACHE_LIMITS.mcacheMax, t0);
    }
    assert.equal(bridge.mcache.size, bridge.CACHE_LIMITS.mcacheMax);
    bridge.pruneCaches(t0 + bridge.CACHE_LIMITS.mcacheTtlMs + 1);
    assert.equal(bridge.mcache.size, 0);

    const segLines = Array.from({ length: bridge.CACHE_LIMITS.nextSegMax + 25 }, (_, i) => 'http://127.0.0.1:7000/px/s.ts?u=seg' + i).join('\n');
    bridge.rememberSegs(segLines, t0);
    assert.equal(bridge.NEXT_SEG.size, bridge.CACHE_LIMITS.nextSegMax);
    bridge.pruneCaches(t0 + bridge.CACHE_LIMITS.nextSegTtlMs + 1);
    assert.equal(bridge.NEXT_SEG.size, 0);

    for (let i = 0; i < bridge.CACHE_LIMITS.cpStateMax + 15; i++) {
      bridge.setTtlMapEntry(bridge.cpState, '10.0.0.' + i, { ok: true, t: t0 }, bridge.CACHE_LIMITS.cpStateTtlMs, bridge.CACHE_LIMITS.cpStateMax, t0);
    }
    assert.equal(bridge.cpState.size, bridge.CACHE_LIMITS.cpStateMax);
    bridge.pruneCaches(t0 + bridge.CACHE_LIMITS.cpStateTtlMs + 1);
    assert.equal(bridge.cpState.size, 0);
  } finally {
    bridge.mcache.clear();
    bridge.NEXT_SEG.clear();
    bridge.cpState.clear();
  }
});

test('Nuvio host warmWorkerPool pre-warms workers and handles parallel cold-boot scrapers cleanly', async () => {
  try {
    const warmed = await nuvioHost.warmWorkerPool(2);
    assert.equal(warmed, 2);
    const jobs = Array.from({ length: 6 }, (_, i) => nuvioHost.runScraper({
      code: `async function getStreams(){ return [{ name: 'p${i}', url: 'https://example.com/${i}.mp4' }]; } module.exports = { getStreams };`,
      args: { tmdbId: '1623160', mediaType: 'movie' },
      timeoutMs: 8000,
    }));
    const res = await Promise.all(jobs);
    assert.equal(res.length, 6);
    for (let i = 0; i < 6; i++) assert.equal(res[i].results[0].name, 'p' + i);
  } finally {
    nuvioHost.shutdownWorkerPool();
  }
});

test('Nuvio host atomic worker pool prevents cold-boot storm, reuses cancelled workers, and lazy-loads CryptoJS', async () => {
  try {
    const before = nuvioHost.getWorkerPoolStats();
    const warmed = await nuvioHost.warmWorkerPool(2);
    assert.equal(warmed, 2);
    const jobs = Array.from({ length: 12 }, (_, i) => nuvioHost.runScraper({
      code: `async function getStreams(){ return [{ name: 'p${i}', url: 'https://example.com/${i}.mp4' }]; } module.exports = { getStreams };`,
      args: { tmdbId: '1423191', mediaType: 'movie' },
      timeoutMs: 8000,
    }));
    const res = await Promise.all(jobs);
    assert.equal(res.length, 12);
    const afterBurst = nuvioHost.getWorkerPoolStats();
    assert.ok((afterBurst.spawned - before.spawned) <= afterBurst.maxActiveWorkers, 'spawned must not exceed maxActiveWorkers');
    assert.equal(afterBurst.activeWorkers, 0);
    assert.equal(afterBurst.activeColdBoots, 0);

    // Lazy CryptoJS works directly, via require(), and via obfuscated dynamic property access
    const c1 = await nuvioHost.runScraper({ code: "async function getStreams(){ return [{ h: CryptoJS.MD5('abc').toString() }]; } module.exports = { getStreams };", args: { tmdbId: '1', mediaType: 'movie' }, timeoutMs: 8000 });
    const c2 = await nuvioHost.runScraper({ code: "const C = require('crypto-js'); async function getStreams(){ return [{ h: C.MD5('abc').toString() }]; } module.exports = { getStreams };", args: { tmdbId: '1', mediaType: 'movie' }, timeoutMs: 8000 });
    const c3 = await nuvioHost.runScraper({ code: "async function getStreams(){ const k='Cryp'+'toJS'; return [{ h: globalThis[k].MD5('abc').toString(), mod: typeof module.exports.getStreams }]; } module.exports = { getStreams };", args: { tmdbId: '1', mediaType: 'movie' }, timeoutMs: 8000 });
    assert.equal(c1.results[0].h, '900150983cd24fb0d6963f7d28e17f72');
    assert.equal(c2.results[0].h, '900150983cd24fb0d6963f7d28e17f72');
    assert.equal(c3.results[0].h, '900150983cd24fb0d6963f7d28e17f72');
    assert.equal(c3.results[0].mod, 'function');

    // Aborting a waiting scraper cancels QuickJS cleanly and returns the warm worker to idle pool
    const preAb = nuvioHost.getWorkerPoolStats();
    const ac = new AbortController();
    const pAb = nuvioHost.runScraper({
      code: "async function getStreams(){ return new Promise(() => {}); } module.exports = { getStreams };",
      args: { tmdbId: '1', mediaType: 'movie' },
      timeoutMs: 5000,
      signal: ac.signal,
    });
    setTimeout(() => ac.abort(), 60);
    await assert.rejects(pAb, /aborted/i);
    await new Promise((r) => setTimeout(r, 150));
    const postAb = nuvioHost.getWorkerPoolStats();
    assert.equal(postAb.activeWorkers, 0);
    assert.ok(postAb.cancelledReused >= preAb.cancelledReused + 1, 'aborted worker should be cleanly reused');

    // Synchronous infinite loop is interrupted by deadline/cancel and never leaks activeWorkers
    const tLoop = Date.now();
    try {
      const loopRes = await nuvioHost.runScraper({
        code: "async function getStreams(){ while(true){} } module.exports = { getStreams };",
        args: { tmdbId: '1', mediaType: 'movie' },
        timeoutMs: 150,
      });
      assert.deepEqual(loopRes.results, []);
    } catch (e) {
      assert.match(String(e?.message || e), /timeout|aborted/i);
    }
    assert.ok(Date.now() - tLoop < 1500, 'infinite loop should be interrupted promptly');
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(nuvioHost.getWorkerPoolStats().activeWorkers, 0);
  } finally {
    nuvioHost.shutdownWorkerPool();
  }
});

test('nuvio-host trimIdleWorkers drops excess idle workers and returns terminated count', async () => {
  nuvioHost.shutdownWorkerPool();
  try {
    const warmed = await nuvioHost.warmWorkerPool(2);
    assert.equal(warmed, 2);
    assert.equal(nuvioHost.getWorkerPoolStats().idleWorkers, 2);
    assert.equal(nuvioHost.trimIdleWorkers(1), 1);
    assert.equal(nuvioHost.getWorkerPoolStats().idleWorkers, 1);
    assert.equal(nuvioHost.trimIdleWorkers(0), 1);
    assert.equal(nuvioHost.getWorkerPoolStats().idleWorkers, 0);
    assert.equal(nuvioHost.trimIdleWorkers(0), 0);
  } finally {
    nuvioHost.shutdownWorkerPool();
  }
});

test('nuvio-host dead-host cache fast-fails repeated timeouts and immediate dual-stack failures', async () => {
  nuvioHost.clearHostFetchHints();
  try {
    assert.equal(nuvioHost.isHostDeadCached('4khdhub.lol'), false);
    nuvioHost.recordHostDeadFail('4khdhub.lol');
    assert.equal(nuvioHost.isHostDeadCached('4khdhub.lol'), false);
    nuvioHost.recordHostDeadFail('4khdhub.lol');
    assert.equal(nuvioHost.isHostDeadCached('4khdhub.lol'), true);

    const t0 = Date.now();
    const diag = { fetches: 0, lastErr: '' };
    await assert.rejects(
      nuvioHost.hostFetch({ url: 'https://4khdhub.lol/movie/test' }, 'TestUA', { diag }),
      /host_dead_cached:4khdhub\.lol/
    );
    assert.ok(Date.now() - t0 < 200, 'dead-cached host should fast-fail immediately');
    assert.equal(diag.lastErr, 'host_dead_cached:4khdhub.lol');

    nuvioHost.recordHostDeadFail('a.111477.xyz', true);
    assert.equal(nuvioHost.isHostDeadCached('a.111477.xyz'), true);
  } finally {
    nuvioHost.clearHostFetchHints();
  }
});

test('nuvio-host applies tight 32-bit low-memory pool and fetch limits', () => {
  const modUrl = new URL('../kraptor-bridge/nuvio-host.mjs', import.meta.url).href;
  const snippet = 'import { getWorkerPoolStats } from ' + JSON.stringify(modUrl) + '; console.log(JSON.stringify(getWorkerPoolStats()));';
  const out = execFileSync(
    process.execPath,
    ['--input-type=module', '-e', snippet],
    {
      encoding: 'utf8',
      env: { ...process.env, IS_LOW_MEM: '1', NU_FORCE_32BIT: '1', NU_MAX_WORKERS: '', NU_NODE_FETCH_MS: '', NU_CURL_FETCH_MS: '' },
    }
  );
  const stats = JSON.parse(out.trim());
  assert.equal(stats.maxActiveWorkers, 5);
  assert.equal(stats.workerPoolMax, 2);
  assert.equal(stats.maxColdBoots, 1);
  assert.equal(stats.workerIdleMs, 90_000);
  assert.equal(stats.nodeFetchTimeoutMs, 4000);
  assert.equal(stats.curlFetchTimeoutMs, 5500);
  assert.equal(stats.hostDeadTtlMs, 240_000);
  assert.deepEqual(stats.resourceLimits, { maxOldGenerationSizeMb: 40, maxYoungGenerationSizeMb: 12 });
});

test('nuvio-host isPureNetworkDeadError excludes ECONNRESET/AbortError and META_CACHE_HOSTS check is case-insensitive', () => {
  assert.equal(nuvioHost.isPureNetworkDeadError(Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' })), false);
  assert.equal(nuvioHost.isPureNetworkDeadError(Object.assign(new Error('aborted'), { name: 'AbortError' })), false);
  assert.equal(nuvioHost.isPureNetworkDeadError(new Error('host_timeout')), true);
  assert.equal(nuvioHost.isPureNetworkDeadError(new Error('dns_timeout')), true);
  assert.equal(nuvioHost.isPureNetworkDeadError(Object.assign(new Error('request timeout'), { code: 'ETIMEDOUT' })), true);

  nuvioHost.clearHostFetchHints();
  try {
    nuvioHost.recordHostDeadFail('API.THEMOVIEDB.ORG', true);
    nuvioHost.recordHostDeadFail('V3-CINEMETA.STREM.IO', true);
    assert.equal(nuvioHost.isHostDeadCached('api.themoviedb.org'), false);
    assert.equal(nuvioHost.isHostDeadCached('API.THEMOVIEDB.ORG'), false);
    assert.equal(nuvioHost.isHostDeadCached('v3-cinemeta.strem.io'), false);
  } finally {
    nuvioHost.clearHostFetchHints();
  }
});

test('nuvio-host shutdownWorkerPool drains waiters before drainingWorkers without spawning leaked workers', async () => {
  nuvioHost.shutdownWorkerPool();
  try {
    const maxW = nuvioHost.getWorkerPoolStats().maxActiveWorkers;
    const hangCode = 'async function getStreams(){ return new Promise(() => {}); } module.exports = { getStreams };';
    const controllers = [];
    const running = [];
    for (let i = 0; i < maxW + 2; i++) {
      const ac = new AbortController();
      controllers.push(ac);
      running.push(
        nuvioHost.runScraper({ code: hangCode, args: { tmdbId: '1', mediaType: 'movie' }, timeoutMs: 10000, signal: ac.signal })
          .catch((e) => ({ err: String(e?.message || e) }))
      );
    }
    await new Promise((r) => setTimeout(r, 150));
    // Trigger a draining worker while waiters are queued, then shut down immediately
    controllers[0].abort();
    await new Promise((r) => setTimeout(r, 20));
    const spawnedBeforeShutdown = nuvioHost.getWorkerPoolStats().spawned;
    nuvioHost.shutdownWorkerPool();
    for (const ac of controllers) ac.abort();
    const outcomes = await Promise.all(running);
    assert.ok(outcomes.every((o) => o && /aborted/i.test(o.err)));
    await new Promise((r) => setTimeout(r, 120));
    const afterStats = nuvioHost.getWorkerPoolStats();
    assert.equal(afterStats.spawned, spawnedBeforeShutdown, 'shutdownWorkerPool must not spawn new workers while draining');
    assert.equal(afterStats.waiters, 0);
    assert.equal(afterStats.draining, 0);
    assert.equal(afterStats.idleWorkers, 0);
  } finally {
    nuvioHost.shutdownWorkerPool();
  }
});
