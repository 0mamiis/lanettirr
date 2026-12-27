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
let trHubSoFar = null;
const trHubRequests = [];
let videoStatus = 200;
let videoBytes = 4096;
let videoOffline = false;
let videoDelayMs = 0;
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
  // Heavy server logging on stdout can corrupt the test runner's own messages ("Unable to deserialize cloned data").
  if (!process.env.TEST_LOGS) console.log = () => {};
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
      if (trHubSoFar && req.url.includes('wait=1000&')) return json({ streams: trHubSoFar, partial: true });
      if (trHubGate) await trHubGate.wait;
      return json({ streams: [{ name: 'Vidy \u00b7 \u2705 4833ms', title: '1080p Turkish Dublaj', url: stubOrigin + '/stream/a.mp4?of=' + encodeURIComponent(p.split('/').pop()) }] }); // own URL per title: probe results are cached by URL
    }
    if (p === '/stream/a.mp4') {
      if (videoOffline) return req.socket.destroy();
      if (videoDelayMs) await new Promise(r => setTimeout(r, videoDelayMs));
      res.writeHead(videoStatus, { 'content-type': 'video/mp4', 'content-length': String(videoBytes) });
      return res.end(req.method === 'HEAD' ? undefined : Buffer.alloc(videoBytes));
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
  videoStatus = 200;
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

const blacklistFor = async (id) => {
  const raw = await fs.readFile(path.join(tempRoot, 'data', 'blacklist.json'), 'utf8').catch(() => '{"items":[]}');
  return JSON.parse(raw).items.filter(it => it.mediaKey.includes(id));
};
const trHub = async (id) => {
  const cfg = encodeURIComponent('langs=tr&fb=1&mix=0&to=10&hseq=0');
  return JSON.parse((await get('/c/' + cfg + '/nuvio-repo/hub/tr?tmdbId=' + id + '&mediaType=movie')).body);
};
const play = (stream) => get(new URL(stream.url).pathname);

test('losing the connection does not blacklist sources, so they play once it is back', { timeout: 60000 }, async () => {
  videoStatus = 200;
  videoBytes = 200000;
  const [stream] = await trHub('tt0000021');
  try {
    videoOffline = true;
    assert.equal((await play(stream)).status, 503);
    assert.deepEqual(await blacklistFor('tt0000021'), []);
    videoOffline = false;
    assert.equal((await play(stream)).status, 302);
  } finally {
    videoOffline = false;
  }
});

test('automatic blacklist entries expire and never empty a hub', { timeout: 90000 }, async () => {
  const HOUR = 60 * 60 * 1000;
  videoBytes = 200000;
  videoStatus = 200;
  const [refused] = await trHub('tt0000022');
  const [limited] = await trHub('tt0000023');
  const realNow = Date.now;
  try {
    videoStatus = 403;
    await play(refused);
    videoStatus = 429;
    await play(limited);
    const [hard] = await blacklistFor('tt0000022');
    const [soft] = await blacklistFor('tt0000023');
    assert.equal(hard.expiresAt - hard.createdAt, 6 * HOUR);
    assert.equal(soft.expiresAt - soft.createdAt, HOUR / 3);
    videoStatus = 200;
    // The only source is blocked: it is still listed after the hub cache has expired, and it can be played.
    Date.now = () => realNow() + 2 * 60 * 1000;
    const again = await trHub('tt0000022');
    assert.equal(again.length, 1);
    assert.equal((await play(again[0])).status, 302);
  } finally {
    Date.now = realNow;
    videoStatus = 200;
  }
});

test('Mix Hub waits for a scrape it shares with a slower language hub', { timeout: 60000 }, async () => {
  videoStatus = 200;
  videoBytes = 200000;
  trHubGate = openGate();
  videoDelayMs = 3000; // probing keeps the shared result busy until just after the mix budget
  const cfg = encodeURIComponent('langs=tr&mix=1&fb=0&to=10&hseq=0');
  const hub = (slug) => get('/c/' + cfg + '/nuvio-repo/hub/' + slug + '?tmdbId=tt0000024&mediaType=movie');
  try {
    const language = hub('tr');
    await sleep(100);
    const mix = hub('mix');
    await sleep(14300);
    trHubGate.release();
    const [tr, mixed] = (await Promise.all([language, mix])).map(r => JSON.parse(r.body).length);
    assert.equal(tr, 1);
    assert.equal(mixed, 1);
  } finally {
    videoDelayMs = 0;
    trHubGate?.release();
    trHubGate = null;
  }
});

const stopRule = (stop, langs = ['en', 'tr']) => bridge.parseStopRule(stop, langs, { quals: ['2160p', '1440p', '1080p', '720p'], qualSet: new Set(['2160p', '1440p', '1080p', '720p']) });

test('the stop condition is parsed and stays off without a condition', () => {
  assert.equal(stopRule(''), null);
  assert.equal(stopRule('any,any,any,any,0,3'), null);
  const rule = stopRule('1080p,dub,dv,7.1,15,2');
  assert.deepEqual([rule.qual, rule.lang, rule.video, rule.audio, rule.mbps, rule.count, rule.langBases], ['1080p', 'dub', 'dv', '7.1', 15, 2, ['tr']]);
  assert.equal(stopRule('1080p,any,any,any,0,99').count, 10);
});

test('a source matches on what the file contains, the label only fills gaps', () => {
  const ok = (stop, s) => bridge.matchesStopRule(s, stopRule(stop));
  assert.equal(ok('1080p', { name: '2160p · Turkish Dub · A', _realRes: '720p' }), false);
  assert.equal(ok('1080p', { name: '1080p · Turkish Dub · A', _realRes: '2160p' }), true);
  assert.equal(ok('any,dub', { name: '1080p · Turkish Dub · A', _audioLangs: ['en'] }), false);
  assert.equal(ok('any,dub', { name: '1080p · Turkish Dub · A', _audioLangs: [] }), true);
  assert.equal(ok('any,dub', { name: '1080p · Turkish Sub · A' }), false);
  assert.equal(ok('any,sub', { name: '1080p · Turkish Sub · A' }), true);
  assert.equal(ok('any,any,dv', { name: 'A', title: 'Dolby Vision', _mediaMeta: { hdr: 'HDR10' } }), false);
  assert.equal(ok('any,any,dv', { name: 'A', _mediaMeta: { hdr: 'DV P8' } }), true);
  assert.equal(ok('any,any,any,7.1', { name: 'A', _mediaMeta: { channels: '5.1' } }), false);
  assert.equal(ok('any,any,any,5.1', { name: 'A', _mediaMeta: { channels: '7.1' } }), true);
  assert.equal(ok('any,any,any,any,15', { name: 'A', _kbps: 14000 }), false);
});

test('sources of all running scans count together and one site counts once', async () => {
  const check = async (s) => (s.fake ? null : s);
  const rule = stopRule('1080p,any,any,any,0,2');
  const en = bridge.joinSourceTarget('movie|tt0000900', rule, false, check);
  const tr = bridge.joinSourceTarget('movie|tt0000900', rule, false, check);
  let stopped = 0;
  en.onMet(() => { stopped++; });
  tr.onMet(() => { stopped++; });
  const src = (site, n, extra) => ({ name: '1080p · English · ' + site, _provider: site, url: 'https://' + site + '.example/' + n + '.mp4', ...extra });
  en.offer([src('one', 1), src('one', 2), src('liar', 1, { fake: true }), { ...src('low', 1), name: '720p · English · low' }]);
  await sleep(50);
  assert.equal(stopped, 0);
  tr.offer([src('two', 1)]);
  await sleep(50);
  assert.equal(stopped, 2, 'both scans stop');
  en.leave(); tr.leave();
  const later = bridge.joinSourceTarget('movie|tt0000900', rule, false, check);
  let again = false;
  later.onMet(() => { again = true; });
  assert.equal(again, false, 'a later search starts from zero');
  later.leave();
});

test('the search ends as soon as the wanted source arrives', { timeout: 40000 }, async () => {
  const source = (real, site) => ({ name: site, title: '1080p Turkish Dublaj', url: stubOrigin + '/' + real + '/' + site + '.m3u8' });
  // Probing refuses loopback addresses, so the stub names the real resolution in the URL.
  const stopCheck = async (s) => ({ ...s, _realRes: s.url.split('/')[3] });
  const search = async (id, stop) => {
    trHubGate = openGate();
    const t0 = Date.now();
    const list = await bridge.getStreamsCached('movie', id, ['tr'], 10, [], [], { stopRule: stopRule(stop), stopCheck });
    trHubGate.release();
    trHubGate = null;
    return { ms: Date.now() - t0, list };
  };
  try {
    trHubSoFar = [source('1080p', 'Vidy')];
    const hit = await search('tt0000901', '1080p,any,any,any,0,1');
    assert.ok(hit.ms < 6000, 'took ' + hit.ms);
    assert.equal(hit.list.length, 1);
    assert.equal(hit.list._partial, undefined);
    // Labelled 1080p, really 720p: keeps searching and still returns what was found.
    trHubSoFar = [source('720p', 'Vidx')];
    const miss = await search('tt0000902', '1080p,any,any,any,0,1');
    assert.ok(miss.ms > 8000, 'took ' + miss.ms);
    assert.equal(miss.list.length, 1);
  } finally {
    trHubSoFar = null;
  }
});


test('the automatic condition follows the settings and settles for less later', async () => {
  const cfg = { quals: ['2160p', '1080p'], qualSet: new Set(['2160p', '1080p']), sortRules: [{ k: 'qual', d: 'desc' }], timeoutSec: 20 };
  const auto = (langs, extra) => bridge.parseStopRule('auto', langs, { ...cfg, ...extra });
  const shape = (groups) => groups.map(g => [g.qual, g.lang, g.lang ? g.langBases.join() : '', g.count].join(' '));
  assert.deepEqual(shape(auto(['en', 'tr']).groups), ['2160p   2', '1080p dub en 2', '1080p dub tr 2']);
  assert.deepEqual(shape(auto(['en', 'tr']).relaxed), ['1080p   2', ' any en 1', ' any tr 1']);
  assert.equal(auto(['tr'], { sortRules: [{ k: 'speed', d: 'asc' }] }).groups[0].qual, '1080p');
  assert.equal(auto(['tr'], { sortRules: [{ k: 'dub', d: 'asc' }] }).groups[1].lang, 'sub');
  assert.equal(auto(['tr'], { dubOnly: true }).relaxed[1].lang, 'dub');
  assert.equal(auto(['tr'], { quals: ['720p'], qualSet: new Set(['720p']) }).groups[0].qual, '720p');

  const run = (id, relaxMs) => {
    const target = bridge.joinSourceTarget('movie|' + id, { ...auto(['en', 'tr']), relaxMs }, false, async (s) => s);
    const state = { target, met: false };
    target.onMet(() => { state.met = true; });
    return state;
  };
  const src = (site, label) => ({ name: label + ' · ' + site, _provider: site, url: 'https://' + site + '.example/' + id++ + '.mp4' });
  let id = 0;
  const best = run('tt0000910', 60000);
  best.target.offer([src('a', '2160p · English'), src('b', '2160p · English'), src('c', '1080p · Turkish Dub')]);
  await sleep(50);
  assert.equal(best.met, false, 'one Turkish source is not enough yet');
  best.target.offer([src('d', '1080p · Turkish Dub')]);
  await sleep(50);
  assert.equal(best.met, true);
  best.target.leave();

  const less = run('tt0000911', 400);
  less.target.offer([src('a', '1080p · English'), src('b', '1080p · Turkish Sub')]);
  await sleep(100);
  assert.equal(less.met, false);
  await sleep(500);
  assert.equal(less.met, true, 'settles without 4K and dub');
  less.target.leave();
});

test('settings saved before the stop condition existed use the automatic one with their own time', () => {
  const old = bridge.parseConfig('langs=en,tr&quals=1080p&to=15').stopRule;
  assert.equal(old.auto, true);
  assert.equal(old.relaxMs, 7500);
  assert.equal(bridge.parseConfig('langs=en,tr&to=15&stop=time').stopRule, null);
  assert.equal(bridge.parseConfig('langs=en,tr&to=15&stop=time').timeoutSec, 15);
  assert.equal(bridge.parseConfig('langs=en,tr&stop=1080p,dub,any,any,0,2').stopRule.auto, undefined);
  assert.equal(bridge.parseConfig('').stopRule.auto, true);
});

test('the automatic condition does not wait for 4K when no 4K release exists', async () => {
  const offer = (...types) => types.map(presentationType => ({ presentationType }));
  assert.equal(bridge.judge4kOffers([{ US: offer('HD', 'SD'), DE: offer('_4K') }]), true);
  assert.equal(bridge.judge4kOffers([{ US: offer('HD', 'SD') }, undefined]), false);
  assert.equal(bridge.judge4kOffers([{ US: [], DE: [] }]), null, 'not offered anywhere: unknown');
  assert.equal(bridge.judge4kOffers([undefined]), null);

  const jw = (imdbId, season, episode) => async (query) => {
    if (query.includes('popularTitles')) return { popularTitles: { edges: [{ node: { id: 'other', content: { externalIds: { imdbId: 'tt1' } } } }, { node: { id: 'x', content: { externalIds: { imdbId } } } }] } };
    if (query.includes('on Movie')) return { node: { US: offer('HD') } };
    if (query.includes('on Show')) return { node: { seasons: [{ id: 's2', content: { seasonNumber: 2 } }] } };
    return { node: { US: season, episodes: [{ content: { episodeNumber: 3 }, US: episode }] } };
  };
  assert.equal(await bridge.has4kRelease('Film', 'tt0000921', false, null, null, jw('tt0000921')), false);
  assert.equal(await bridge.has4kRelease('Show', 'tt0000922', true, '2', '3', jw('tt0000922', offer('HD'), offer('_4K'))), true);
  assert.equal(await bridge.has4kRelease('Show', 'tt0000923', true, 5, 1, jw('tt0000923', offer('HD'), offer('HD'))), null, 'unknown season');
  assert.equal(await bridge.has4kRelease('Film', 'tt0000924', false, null, null, jw('tt0000999')), null, 'another title with the same name');
  assert.equal(await bridge.has4kRelease('Film', 'tt0000925', false, null, null, async () => { throw new Error('down'); }), null);

  const rule = { ...bridge.parseStopRule('auto', ['tr'], { quals: ['2160p', '1080p'], qualSet: new Set(['2160p', '1080p']), sortRules: [{ k: 'qual', d: 'desc' }], timeoutSec: 20 }), relaxMs: 60000 };
  const target = bridge.joinSourceTarget('series|tt0000920:1:1', rule, true, async (s) => s);
  let met = false;
  target.onMet(() => { met = true; });
  target.offer(['a', 'b'].map(site => ({ name: '1080p · Turkish Dub · ' + site, _provider: site, url: 'https://' + site + '.example/1.mp4' })));
  await sleep(50);
  assert.equal(met, false, 'still hoping for 4K');
  target.skipBest();
  assert.equal(met, true);
  target.leave();
});

test('a scan with hardly any source yet gets a moment after the condition is met', { timeout: 20000 }, async () => {
  const rule = stopRule('1080p,any,any,any,0,1');
  const stopCheck = async (s) => s;
  const other = bridge.joinSourceTarget('movie|tt0000930', rule, false, stopCheck);
  other.offer([{ name: '1080p · English · x', _provider: 'x', url: 'https://x.example/1.mp4' }]);
  await sleep(50);
  trHubGate = openGate();
  const t0 = Date.now();
  const scan = bridge.getStreamsCached('movie', 'tt0000930', ['tr'], 10, [], [], { stopRule: rule, stopCheck });
  await sleep(700);
  trHubSoFar = [{ name: 'Vidy', title: '1080p Turkish Dublaj', url: stubOrigin + '/1080p/late.m3u8' }];
  try {
    const list = await scan;
    assert.equal(list.length, 1, 'the late source is kept');
    const ms = Date.now() - t0;
    assert.ok(ms > 3500 && ms < 7000, 'took ' + ms);
  } finally {
    trHubGate.release();
    trHubGate = null;
    trHubSoFar = null;
    other.leave();
  }
});

test('sources of a scan that already finished still count for the next one', async () => {
  const rule = stopRule('1080p,any,any,any,0,2');
  const check = async (s) => { await sleep(30); return s; };
  const src = (site) => ({ name: '1080p · Turkish Dub · ' + site, _provider: site, url: 'https://' + site + '.example/1.mp4' });
  const first = bridge.joinSourceTarget('movie|tt0000940', rule, false, check);
  first.offer([src('one')]);
  first.leave(); // answered from a cache, before its source was even checked
  const second = bridge.joinSourceTarget('movie|tt0000940', rule, false, check);
  let met = false;
  second.onMet(() => { met = true; });
  second.offer([src('two')]);
  await sleep(120);
  assert.equal(met, true);
  second.leave();
});
