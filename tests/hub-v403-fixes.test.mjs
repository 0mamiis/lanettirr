import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import dns from 'node:dns';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import Module, { createRequire } from 'node:module';

// Regressions found in 4.0.1 - 4.0.3 telemetry. Everything runs against a local stub hub.
const require = createRequire(import.meta.url);
let tempRoot, stub, stubOrigin, bridge, testServer, addr, realFetch;
let configSummaryFn;
const diagEvents = [];
const streamProviders = [];
let manifestGate = null;
let manifestMode = 'ok';
let manifestRequests = 0;
let trHubGate = null;
const trHubRequests = [];
let videoStatus = 200;
let torrentStreams = [];

const listen = (server) => new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server.address())));
const get = (pathname) => new Promise((resolve, reject) => {
  http.get({ host: '127.0.0.1', port: addr.port, path: pathname, agent: false }, res => {
    const chunks = [];
    res.on('data', c => chunks.push(c));
    res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
  }).on('error', reject);
});

function openGate() {
  let release;
  const wait = new Promise(resolve => { release = resolve; });
  return { wait, release };
}

before(async () => {
  tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'lanettirr-hubfix-'));
  stub = http.createServer(async (req, res) => {
    const p = new URL(req.url, 'http://x').pathname;
    const json = (v) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(v)); };
    if (p === '/en-repo/manifest.json') {
      manifestRequests++;
      if (manifestGate) await manifestGate.wait;
      if (manifestMode === 'fail') { res.writeHead(500); return res.end('offline'); }
      const count = { two: 2, five: 5 }[manifestMode] || 6;
      return json({ scrapers: [1, 2, 3, 4, 5, 6].slice(0, count).map(n => ({ id: 'fake' + n, name: 'Fake ' + n, enabled: true, filename: 'p' + n + '.js', supportedTypes: ['movie'], contentLanguage: ['en'] })) });
    }
    if (/^\/en-repo\/p\d\.js$/.test(p)) { res.writeHead(200); return res.end('module.exports = { getStreams: async () => [] };'); }
    if (p.startsWith('/g/tr/stream/')) {
      trHubRequests.push(p);
      if (trHubGate) await trHubGate.wait;
      return json({ streams: [{ name: 'Vidy \u00b7 \u2705 4833ms', title: '1080p Turkish Dublaj', url: stubOrigin + '/stream/a.mp4' }] });
    }
    if (p === '/stream/a.mp4') {
      res.writeHead(videoStatus, { 'content-type': 'video/mp4', 'content-length': '4096' });
      return res.end(req.method === 'HEAD' ? undefined : Buffer.alloc(4096));
    }
    res.writeHead(404); res.end('{}');
  });
  const stubAddr = await listen(stub);
  stubOrigin = 'http://127.0.0.1:' + stubAddr.port;
  Object.assign(process.env, {
    LANETTIRR_NO_AUTOSTART: '1', LANETTIRR_DOH: 'off', NUVIO_DATA_DIR: path.join(tempRoot, 'data'),
    HUB_URL: stubOrigin, CS_HOST_URL: stubOrigin, HOST: '127.0.0.1', LAN_ACCESS: '0', MEGA_PORT: '17411', MEGA_HOST: '',
  });
  realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.startsWith('https://api.themoviedb.org/3/find/')) {
      return new Response(JSON.stringify({ movie_results: [{ id: 1, title: 'Example Film', release_date: '2001-01-01', genre_ids: [], original_language: 'en' }], tv_results: [] }));
    }
    if (u.startsWith('https://api.themoviedb.org/')) return new Response(JSON.stringify({ id: 1, title: 'Example Film', runtime: 100, release_date: '2001-01-01', genres: [] }));
    return realFetch(url, init);
  };
  const telemetryModule = require('../mega-bridge/telemetry.js');
  const realCreate = telemetryModule.createTelemetryManager;
  const originalLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    const loaded = originalLoad.call(this, request, parent, isMain);
    if (/torrents(\.js)?$/.test(request)) {
      return { ...loaded, createTorrentManager: (opts) => ({ ...loaded.createTorrentManager(opts), getTorrentStreams: async () => torrentStreams }) };
    }
    if (!/telemetry(\.js)?$/.test(request)) return loaded;
    return { ...loaded, createTelemetryManager: (opts) => {
      configSummaryFn = opts.getConfigSummary;
      const manager = realCreate(opts);
      return { ...manager,
        recordDiagEvent: (ev) => { diagEvents.push(ev); return manager.recordDiagEvent(ev); },
        recordStreamProvider: (name, n) => { streamProviders.push(name); return manager.recordStreamProvider(name, n); },
      };
    } };
  };
  try { bridge = require('../mega-bridge/index.js'); } finally { Module._load = originalLoad; }
  testServer = http.createServer(bridge.handleHttpRequest);
  addr = await listen(testServer);
});

after(async () => {
  globalThis.fetch = realFetch;
  manifestGate?.release();
  for (const server of [testServer, stub]) { server?.closeAllConnections?.(); server?.close(); }
  await fs.rm(tempRoot, { recursive: true, force: true }).catch(() => {});
  setTimeout(() => process.exit(process.exitCode || 0), 200).unref();
});

test('cold provider load cannot hold a request past its deadline', { timeout: 20000 }, async () => {
  manifestGate = openGate();
  const started = Date.now();
  const out = await bridge.getStreams('movie', 'tt0000001', ['en'], 20, [], [], { deadlineAt: Date.now() + 9000 });
  assert.ok(Date.now() - started < 9000, 'returned before the deadline');
  assert.equal(out._partial, true, 'an incomplete provider set is marked partial');
  manifestGate.release();
  manifestGate = null;
});

test('an expired provider list is reused while it reloads in the background', { timeout: 20000 }, async () => {
  await bridge.getStreams('movie', 'tt0000002', ['en'], 10);
  const realNow = Date.now;
  Date.now = () => realNow() + 7 * 60 * 60 * 1000;
  manifestGate = openGate();
  try {
    const started = performance.now();
    await bridge.getStreams('movie', 'tt0000003', ['en'], 10);
    assert.ok(performance.now() - started < 5000, 'request did not wait for the reload');
  } finally {
    manifestGate.release();
    manifestGate = null;
    Date.now = realNow;
  }
});

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));
const trScrape = (id, deadlineInMs) => bridge.getStreamsCached('movie', id, ['tr'], 20, [], [], deadlineInMs ? { deadlineAt: Date.now() + deadlineInMs } : null);
const hubHits = (id) => trHubRequests.filter(p => p.includes(id)).length;

test('a caller with more time does not join a shortened scrape', { timeout: 30000 }, async () => {
  trHubGate = openGate();
  const short = trScrape('tt0000010', 4000);
  await sleep(600);
  const unlimited = trScrape('tt0000010');
  await sleep(600);
  assert.equal(hubHits('tt0000010'), 2);
  trHubGate.release();
  trHubGate = null;
  assert.equal((await unlimited).length, 1);
  await short;
});

test('callers whose deadlines do not shorten the scrape share it', { timeout: 30000 }, async () => {
  trHubGate = openGate();
  // Started together, deadlines slightly apart.
  const together = [trScrape('tt0000011', 44000), trScrape('tt0000011', 44800)];
  // Earlier but uncut deadline, joined later by a caller without one.
  const first = trScrape('tt0000012', 30000);
  await sleep(600);
  const later = trScrape('tt0000012');
  await sleep(400);
  assert.equal(hubHits('tt0000011'), 1);
  assert.equal(hubHits('tt0000012'), 1);
  trHubGate.release();
  trHubGate = null;
  await Promise.all([...together, first, later]);
});

test('cached language providers are used even after the deadline has passed', { timeout: 30000 }, async () => {
  bridge.langProviderCache.set('de', { t: Date.now(), list: [{ meta: { id: 'dekino', name: 'DeKino' }, _langCode: 'de', getStreams: async () => [] }] });
  const list = await bridge.getProvidersForLangs(['de'], [], { deadlineAt: Date.now() - 1 });
  assert.deepEqual(list.map(p => p.meta.id), ['dekino']);
  assert.equal(list._partial, undefined);
});

test('a degraded background reload keeps the good provider list and backs off', { timeout: 30000 }, async () => {
  await sleep(2000); // let the reload started by the earlier test finish on the real clock
  const realNow = Date.now;
  let offset = 0;
  Date.now = () => realNow() + offset;
  const enCount = async () => (await bridge.getProvidersForLangs(['en'])).length;
  const reload = async () => {
    const before = manifestRequests;
    await enCount();
    for (let i = 0; i < 100 && manifestRequests === before; i++) await sleep(50);
    await sleep(500);
  };
  try {
    const good = await enCount();
    assert.ok(good >= 7, 'starts with a full list, got ' + good);
    manifestMode = 'fail';
    offset = 14 * 60 * 60 * 1000; // past the 6 h provider cache
    await reload();
    assert.equal(await enCount(), good);
    const afterFailure = manifestRequests;
    await enCount();
    await sleep(300);
    assert.equal(manifestRequests, afterFailure, 'no reload during the backoff');
    // A successful fetch of a smaller list is a real change and applies.
    manifestMode = 'two';
    offset += 2 * 60 * 1000;
    await reload();
    assert.equal(await enCount(), good - 4);
  } finally {
    manifestMode = 'ok';
    Date.now = realNow;
  }
});

const MINUTE = 60 * 1000;
// Drives ensureProviders on a shifted clock and reports whether a reload was started.
async function withClock(run) {
  const realNow = Date.now;
  let offset = 0;
  Date.now = () => realNow() + offset;
  const enCount = async () => (await bridge.getProvidersForLangs(['en'])).length;
  const reloads = async (advanceMs) => {
    offset += advanceMs;
    const before = manifestRequests;
    await enCount();
    await sleep(600);
    return manifestRequests > before;
  };
  try { await run({ enCount, reloads }); } finally { Date.now = realNow; }
}

test('one permanently missing manifest does not freeze the provider list', { timeout: 30000 }, async () => {
  const extra = ['/en-repo/manifest.json?second', '/en-repo/dead.json'].map((p, i) => ({ name: 'Extra ' + i, base: stubOrigin + '/en-repo', manifestUrl: stubOrigin + p }));
  bridge.REPOS.push(...extra);
  try {
    await withClock(async ({ enCount, reloads }) => {
      // Start past every backoff and TTL left by earlier tests, then load a full list.
      await reloads(100 * 60 * MINUTE);
      const full = await enCount();
      manifestMode = 'five';
      assert.equal(await reloads(7 * 60 * MINUTE), true);
      assert.equal(await enCount(), full - 1, 'the new list is applied despite the 404');
      assert.equal(await reloads(2 * MINUTE), false, 'no retry before the TTL');
      assert.equal(await reloads(60 * MINUTE), false, 'no retry before the TTL');
      manifestMode = 'ok';
      assert.equal(await reloads(6 * 60 * MINUTE), true);
      assert.equal(await enCount(), full);
    });
  } finally {
    manifestMode = 'ok';
    bridge.REPOS.splice(-extra.length);
  }
});

test('a broad reload failure keeps the old list and backs off increasingly', { timeout: 30000 }, async () => {
  await withClock(async ({ enCount, reloads }) => {
    await reloads(200 * 60 * MINUTE);
    const full = await enCount();
    manifestMode = 'fail';
    try {
      assert.equal(await reloads(7 * 60 * MINUTE), true);
      assert.equal(await enCount(), full);
      assert.equal(await reloads(61 * 1000), true, 'first retry after 1 min');
      assert.equal(await reloads(61 * 1000), false, 'second retry waits 2 min');
      assert.equal(await reloads(61 * 1000), true);
      assert.equal(await reloads(3 * MINUTE), false, 'third retry waits 4 min');
      assert.equal(await reloads(2 * MINUTE), true);
      assert.equal(await enCount(), full);
      // A good load resets the backoff.
      manifestMode = 'ok';
      assert.equal(await reloads(31 * MINUTE), true);
      manifestMode = 'fail';
      assert.equal(await reloads(7 * 60 * MINUTE), true);
      assert.equal(await reloads(61 * 1000), true, 'back to a 1 min retry');
    } finally {
      manifestMode = 'ok';
    }
  });
});

test('hub budgets bound prep without cutting the longest configured scrape', () => {
  const b = bridge.computeHubRequestBudgets(34, { hubStartMs: 0, now: 0 });
  assert.ok(b.scrapeDeadlineAt >= 34000 + 5000);
  assert.ok(b.scrapeDeadlineAt < b.hardReqDeadlineAt);
  assert.ok(b.providerDeadlineAt < b.scrapeDeadlineAt);
});

test('custom Stremio torrent titles yield their seed count', () => {
  const seeds = (title) => bridge.parseCustomStremioStreams(
    [{ infoHash: 'a'.repeat(40), title }], { id: 'x', name: 'Addon' }, { allowTorHttp: true, port: 7000 },
  )[0]?._torSeeds;
  assert.equal(seeds('Film 1080p \u{1F464} 42 \u{1F4BE} 2 GB'), 42);
  assert.equal(seeds('Film\n\u{1F465} 7'), 7);
  assert.equal(seeds('Film Seeders: 1,234'), 1234);
  assert.equal(seeds('Film 15 seeds'), 15);
  assert.equal(seeds('Film 1080p 2 GB'), undefined);
});

test('telemetry config summary is built instead of throwing', () => {
  const summary = configSummaryFn();
  assert.equal(summary.timeoutSec, 20);
  assert.ok(Array.isArray(summary.langs) && summary.langs.length > 0);
});

test('failover and stream telemetry name the provider, not the latency label', { timeout: 60000 }, async () => {
  const cfg = encodeURIComponent('langs=tr&fb=1&mix=0&to=10&hseq=0');
  const hub = await get('/c/' + cfg + '/nuvio-repo/hub/tr?tmdbId=tt0000004&mediaType=movie');
  const streams = JSON.parse(hub.body);
  assert.equal(streams.length, 1, hub.body);
  const recorded = streamProviders.map(n => n.replace(/[\u200B\u200C]/g, ''));
  assert.deepEqual(recorded, ['Vidy']);
  videoStatus = 403;
  const playPath = new URL(streams[0].url).pathname;
  await get(playPath);
  const failover = diagEvents.find(e => e.kind === 'failover');
  assert.equal(failover?.provider, 'Vidy');
});

test('a DNS failure is not reported as a forbidden target, and private answers stay blocked', async () => {
  const { pinnedFetch } = await import('../unified/pinned-net.mjs');
  const realLookup = dns.promises.lookup;
  dns.promises.lookup = async (host) => {
    if (host === 'flaky.example') throw Object.assign(new Error('EAI_AGAIN'), { code: 'EAI_AGAIN' });
    return [{ address: '192.168.1.5', family: 4 }];
  };
  try {
    await assert.rejects(pinnedFetch('https://flaky.example/a'), { message: 'dns lookup failed', status: 502 });
    await assert.rejects(pinnedFetch('https://sinkholed.example/a'), { message: 'forbidden target', status: 403 });
  } finally {
    dns.promises.lookup = realLookup;
  }
});
test('Mix Hub adds the Turkish dub to a torrent that only claims Turkish in its listing', { timeout: 60000 }, async () => {
  torrentStreams = [{
    name: 'Torrentio (Torrent)', title: 'Example.Film.2160p.WEB-DL.mkv', quality: '2160p', infoHash: 'a'.repeat(40), fileIdx: 0,
    _torMeta: { res: 2160, sizeBytes: 15e9, seeds: 55, langs: ['tr', 'en', 'de'], sources: [] },
  }];
  try {
    const res = await get('/c/' + encodeURIComponent('langs=tr,en&mix=1&mixm=both&tor=1&mixtor=1&to=10') + '/nuvio-repo/hub/mix?tmdbId=tt0000777&mediaType=movie');
    const cards = JSON.parse(res.body);
    const card = cards.find(c => c.name.includes('Torrentio'));
    assert.ok(card, 'torrent card is listed: ' + JSON.stringify(cards));
    assert.match(card.name, /Torrentio \(Torrent\) \+ Vidy/);
    assert.match(card.url, /\/mux\/mx_[0-9a-f]+\/master\.m3u8$/);
  } finally {
    torrentStreams = [];
  }
});
