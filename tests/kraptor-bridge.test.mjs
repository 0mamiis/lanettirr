import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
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
try {
  [
    bridge, safeCurl, plugins, pluginrun, smartRank, episodeMatch,
    specialGuard, nativeGateway, nuvioHost, bigbull, cizgimax, dizipal,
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
