import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { once } from 'node:events';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const torHttp = require('../mega-bridge/tor-http.js');
const requireMega = createRequire(require.resolve('../mega-bridge/tor-http.js'));
const torrentStream = requireMega('torrent-stream');
const bncode = createRequire(requireMega.resolve('torrent-stream'))('bncode');
const { createTelemetryManager } = require('../mega-bridge/telemetry.js');

const PIECE = 16 * 1024;
const sha1 = (buf) => crypto.createHash('sha1').update(buf).digest();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Real torrent-stream engines, one seeding and one behind the HTTP bridge, over loopback only.
async function createSwarm({ pieces, cacheBytes }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lanettirr-tor-swarm-'));
  const data = crypto.randomBytes(PIECE * pieces);
  const hashes = [];
  for (let i = 0; i < pieces; i++) hashes.push(sha1(data.subarray(i * PIECE, (i + 1) * PIECE)));
  const info = { name: Buffer.from('movie.mp4'), 'piece length': PIECE, pieces: Buffer.concat(hashes), length: data.length };
  const torrentFile = bncode.encode({ info });
  const infoHash = sha1(bncode.encode(info)).toString('hex');

  const seedDir = path.join(root, 'seed');
  fs.mkdirSync(seedDir, { recursive: true });
  fs.writeFileSync(path.join(seedDir, 'movie.mp4'), data);
  const offline = { dht: false, tracker: false };
  const seeder = torrentStream(torrentFile, { ...offline, path: seedDir, tmp: path.join(root, 'seed-tmp') });
  await once(seeder, 'ready');
  // torrent-stream chokes and unchokes peers on a 10 s timer. Unchoke at once and never choke
  // again, otherwise a busy machine that needs more than 10 s runs into the seeder's choke.
  seeder.swarm.on('wire', (wire) => {
    wire.choke = () => {};
    wire.unchoke();
  });
  await new Promise((r) => seeder.listen(0, r));

  let leecher = null;
  const bridge = torHttp.createTorrentHttpBridge({
    cacheRoot: path.join(root, 'cache'),
    maxCacheBytes: cacheBytes,
    streamStallTimeoutMs: 4000,
    torrentStream: (magnet, opts) => {
      // The bridge clamps its cap to 32 MB; use a small store so eviction happens quickly.
      const factory = opts.storage;
      // Start from the magnet link like production does, with the metadata already cached.
      fs.mkdirSync(path.join(opts.tmp, 'torrent-stream'), { recursive: true });
      fs.writeFileSync(path.join(opts.tmp, 'torrent-stream', infoHash + '.torrent'), torrentFile);
      leecher = torrentStream(magnet, {
        ...opts,
        ...offline,
        storage: cacheBytes ? torHttp.createPieceFileStoreFactory(opts.tmp, cacheBytes, factory.hooks) : factory,
      });
      leecher.once('ready', () => leecher.connect('127.0.0.1:' + seeder.port));
      return leecher;
    },
  });

  const server = http.createServer((req, res) => bridge.handleRequest(req, res, infoHash + '_0'));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));

  // readDelayMs leaves the body unread for a while, like a paused or slow player.
  function fetchRange(start, end, readDelayMs = 0) {
    return new Promise((resolve, reject) => {
      const req = http.get({
        host: '127.0.0.1',
        port: server.address().port,
        headers: { range: 'bytes=' + start + '-' + end },
        signal: AbortSignal.timeout(30000), // busy machine; a real stall ends the response after 4 s
      }, async (res) => {
        try {
          await sleep(readDelayMs);
          const chunks = [];
          for await (const chunk of res) chunks.push(chunk);
          const body = Buffer.concat(chunks);
          if (body.length !== Number(res.headers['content-length'])) throw new Error('truncated after ' + body.length + ' bytes');
          resolve(body);
        } catch (err) {
          reject(err);
        }
      });
      req.on('error', reject);
    });
  }

  function cachedPieces() {
    const cache = path.join(root, 'cache');
    let count = 0;
    for (const name of fs.readdirSync(cache, { withFileTypes: true })) {
      if (!name.isDirectory()) continue;
      const dir = path.join(cache, name.name, 'pieces');
      if (fs.existsSync(dir)) count += fs.readdirSync(dir).length;
    }
    return count;
  }

  async function close() {
    server.closeAllConnections();
    server.close();
    bridge.cleanupAll();
    await new Promise((r) => seeder.destroy(r));
    await sleep(100);
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  }

  return { data, fetchRange, cachedPieces, close, engine: () => leecher };
}

test('tor-http downloads evicted pieces again on seek back and repeated ranges', async () => {
  const swarm = await createSwarm({ pieces: 64, cacheBytes: PIECE * 8 });
  try {
    const full = await swarm.fetchRange(0, swarm.data.length - 1);
    assert.ok(full.equals(swarm.data), 'sequential playback of a file larger than the cache must be intact, got ' + full.length);

    const back = await swarm.fetchRange(PIECE * 4, PIECE * 12 - 1);
    assert.ok(back.equals(swarm.data.subarray(PIECE * 4, PIECE * 12)), 'seek back returned ' + back.length + ' bytes');

    const again = await swarm.fetchRange(PIECE * 40 + 7, PIECE * 52);
    assert.ok(again.equals(swarm.data.subarray(PIECE * 40 + 7, PIECE * 52 + 1)), 'second range returned ' + again.length + ' bytes');

    await sleep(50);
    assert.ok(swarm.cachedPieces() <= 8, 'disk use must stay bounded, got ' + swarm.cachedPieces());
  } finally {
    await swarm.close();
  }
});

test('tor-http keeps unread pieces while a fast swarm outruns slow and concurrent readers', async () => {
  const swarm = await createSwarm({ pieces: 512, cacheBytes: PIECE * 16 });
  try {
    const half = PIECE * 256;
    const [a, b] = await Promise.all([
      swarm.fetchRange(0, swarm.data.length - 1, 1500),
      swarm.fetchRange(half, swarm.data.length - 1),
    ]);
    assert.ok(a.equals(swarm.data), 'slow reader got ' + a.length);
    assert.ok(b.equals(swarm.data.subarray(half)), 'second reader got ' + b.length);
    await sleep(100);
    assert.ok(swarm.cachedPieces() <= 16, 'disk use must stay bounded, got ' + swarm.cachedPieces());
  } finally {
    await swarm.close();
  }
});

test('tor-http shares the read-ahead budget so four paused readers stay within the cache cap', async () => {
  const cap = 32;
  const swarm = await createSwarm({ pieces: 1024, cacheBytes: PIECE * cap });
  let peak = 0;
  const sampler = setInterval(() => { try { peak = Math.max(peak, swarm.cachedPieces()); } catch { /* cache dir not created yet */ } }, 20);
  try {
    const quarter = PIECE * 256;
    const bodies = await Promise.all([0, 1, 2, 3].map(async (i) => {
      await sleep(i * 150);
      return swarm.fetchRange(i * quarter, (i + 1) * quarter - 1, 1500);
    }));
    bodies.forEach((body, i) => {
      assert.ok(body.equals(swarm.data.subarray(i * quarter, (i + 1) * quarter)), 'reader ' + i + ' got ' + body.length);
    });
    // Unlinks are asynchronous, so allow a few files that are on their way out.
    assert.ok(peak <= cap + 4, 'peak cached pieces ' + peak);
  } finally {
    clearInterval(sampler);
    await swarm.close();
  }
});

test('telemetry never persists or uploads data recorded before an opt-out or while opted out', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lanettirr-tm-consent-'));
  const stateFile = path.join(dir, 'telemetry-state.json');
  const prefs = { installId: 'dddddddd-eeee-4fff-8000-111111111111' };
  const sent = [];
  const make = () => createTelemetryManager({
    ingestUrl: 'https://example.invalid/ingest',
    stateFile,
    readSavedPrefs: () => prefs,
    writeSavedPrefs: (patch) => Object.assign(prefs, patch),
    fetchImpl: async (_url, init) => { sent.push(JSON.parse(init.body)); return { ok: true, status: 202 }; },
  });
  const record = (tm, name) => {
    tm.recordHubRequest({ slug: 'tr', ms: 10, streamCount: 1, ok: true });
    tm.recordStreamProvider(name);
    tm.recordDiagEvent({ kind: 'hub_slow', msg: name });
  };
  const saved = () => JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  const assertNothingSent = (payload) => {
    assert.equal(payload.metrics.hubRequests, 0);
    assert.deepEqual(payload.metrics.streamProviders, {});
    assert.deepEqual(payload.diagnostics, []);
  };
  try {
    const first = make();
    record(first, 'before-opt-out'); // undecided consent counts as consented
    await first.flushPersistedState();
    assert.equal(saved().unsent.period.hubRequests, 1);

    first.setConsent(false);
    record(first, 'while-off');
    await first.flushPersistedState();
    assert.equal(saved().unsent, undefined);
    assert.equal(saved().hubRequests, 2, 'lifetime counters stay for bug reports');

    // Restart while opted out, record, then opt in within the same process.
    const second = make();
    record(second, 'while-off-after-restart');
    second.setConsent(true);
    await second.maybeSendTelemetry({ force: true });
    second.stopScheduler();
    assertNothingSent(sent.at(-1));

    // A state file that still carries unsent data must not be restored while opted out.
    record(second, 'stale');
    await second.flushPersistedState();
    prefs.telemetryConsent = false;
    const third = make();
    prefs.telemetryConsent = true;
    await third.maybeSendTelemetry({ force: true });
    assertNothingSent(sent.at(-1));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('tor-http re-fetches a piece whose cache file disappeared instead of hanging the response', async () => {
  const swarm = await createSwarm({ pieces: 16, cacheBytes: PIECE * 32 });
  try {
    await swarm.fetchRange(0, swarm.data.length - 1);
    await sleep(50);
    const engine = swarm.engine();
    const original = engine.store.get.bind(engine.store);
    let failed = false;
    engine.store.get = (index, opts, cb) => {
      if (index === 5 && !failed) {
        failed = true;
        const done = typeof opts === 'function' ? opts : cb;
        return process.nextTick(done, Object.assign(new Error('ENOENT'), { code: 'ENOENT' }));
      }
      return original(index, opts, cb);
    };
    // The broken response must be torn down promptly so the player can retry.
    const started = Date.now();
    await assert.rejects(swarm.fetchRange(0, swarm.data.length - 1));
    assert.ok(Date.now() - started < 3000, 'failed read must not leave the response hanging');
  } finally {
    await swarm.close();
  }
});

test('telemetry keeps unsent period data across a restart and does not upload it twice', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lanettirr-tm-restart-'));
  const prefs = { installId: 'cccccccc-dddd-4eee-8fff-000000000000' };
  const sent = [];
  const make = () => createTelemetryManager({
    ingestUrl: 'https://example.invalid/ingest',
    stateFile: path.join(dir, 'telemetry-state.json'),
    readSavedPrefs: () => prefs,
    writeSavedPrefs: (patch) => Object.assign(prefs, patch),
    fetchImpl: async (_url, init) => { sent.push(JSON.parse(init.body)); return { ok: true, status: 202 }; },
  });
  try {
    const first = make();
    first.recordHubRequest({ slug: 'tr', ms: 100, streamCount: 0, ok: true, mediaType: 'movie' });
    first.recordStreamProvider('Demo');
    first.recordDiagEvent({ kind: 'hub_empty', slug: 'tr', msg: 'streams=0' });
    await first.flushPersistedState();

    const second = make();
    await second.maybeSendTelemetry({ force: true });
    assert.equal(sent[0].metrics.hubRequests, 1);
    assert.equal(sent[0].metrics.streamProviders.Demo, 1);
    assert.deepEqual(sent[0].diagnostics.map((e) => e.kind), ['hub_empty']);

    const third = make();
    await third.maybeSendTelemetry({ force: true });
    assert.equal(sent[1].metrics.hubRequests, 0);
    assert.deepEqual(sent[1].diagnostics, []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('device presets reset custom Mix Hub qualities and refresh the torrent mode buttons', () => {
  const { renderConfigureHtml } = require('../mega-bridge/configure-ui.js');
  const html = renderConfigureHtml('http://127.0.0.1:17410', { langs: ['en', 'tr'], quals: ['1080p'] }, [{ code: 'en', name: 'English' }, { code: 'tr', name: 'Turkish' }], [], {});
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const source = script.slice(script.indexOf('function applyDevicePreset('), script.indexOf('document.querySelectorAll("#devicePresetBar [data-devpreset]").forEach(b => b.addEventListener'));
  assert.ok(source.startsWith('function applyDevicePreset('));

  const buttons = ['both', 'hub', 'inline'].map((mode) => {
    const button = { dataset: { tormode: mode }, active: mode === 'hub' };
    button.classList = { toggle: (_name, on) => { button.active = on; } };
    return button;
  });
  const field = () => ({ value: '', checked: false, dataset: {} });
  const scope = {
    torMode: 'hub', mixQualScope: 'custom', mixScope: 'custom', mixMode: 'hub', mixTorUserTouched: true, failoverAuto: false, langOrder: [], inputs: [], qInputs: [],
    document: { querySelectorAll: (sel) => (sel.includes('data-tormode') ? buttons : []) },
    hubSortSel: field(), mixTorOnEl: field(), mixP2pOnEl: field(), torModeHint: field(), mixOnEl: field(), mixOnlyOnEl: field(),
    qlimAllToggle: field(), qlimAllInp: field(), hubLimInp: field(), failoverOnEl: field(), maxGbSel: field(),
    noDvOnEl: null, noHdrOnEl: null, noRemuxOnEl: null,
    setCompatCheck() {}, setTorEnabled() {}, setTrCatEnabled() {}, setLiveTvEnabled() {}, setKtEnabled() {},
    renderAll() {}, setStatus() {}, tf: () => '', t: (key) => key,
  };
  new Function('scope', 'with (scope) { ' + source + ' applyDevicePreset("lighttv"); }')(scope);

  assert.equal(scope.mixQualScope, 'all');
  assert.deepEqual(buttons.map((b) => b.active), [true, false, false]);
  assert.equal(scope.torModeHint.textContent, 'torModeBothHint');
});

test('notification state survives a transient Windows rename failure', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lanettirr-notif-rename-'));
  const file = path.join(dir, 'notifications-state.json');
  const opts = { ingestUrl: 'off', notificationsFile: file, readSavedPrefs: () => ({}), writeSavedPrefs: () => ({}) };
  const realRename = fs.renameSync;
  try {
    let failures = 2;
    fs.renameSync = (from, to) => {
      if (to === file && failures-- > 0) throw Object.assign(new Error('EPERM'), { code: 'EPERM' });
      return realRename(from, to);
    };
    createTelemetryManager(opts).dismissNotifications({ ids: ['nt_1'] });
    fs.renameSync = realRename;
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).dismissedIds, ['nt_1']);
    assert.deepEqual(fs.readdirSync(dir), ['notifications-state.json']);
  } finally {
    fs.renameSync = realRename;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
