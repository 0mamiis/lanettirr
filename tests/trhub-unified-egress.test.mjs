import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.LANETTIRR_NO_AUTOSTART = '1';
process.env.MEGA_PORT ||= '17410';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const tempRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'lanettirr-trhub-test-'));
const savedEnv = {};
const envKeys = ['BRIDGE_TXDIR', 'BRIDGE_PORT', 'EGRESS_PORT', 'MEGA_PORT', 'HUB_PORT'];
for (const key of envKeys) savedEnv[key] = process.env[key];
process.env.BRIDGE_TXDIR = path.join(tempRoot, 'kraptor-tx');
process.env.BRIDGE_PORT = '7000';
process.env.EGRESS_PORT = '7301';
process.env.HUB_PORT = '7100';
process.env.MEGA_PORT = '17410';

const timers = [];
const priorSetInterval = globalThis.setInterval;
globalThis.setInterval = (...args) => {
  const timer = priorSetInterval(...args);
  timer.unref?.();
  timers.push(timer);
  return timer;
};
const priorUncaught = process.listeners('uncaughtException');
const priorRejection = process.listeners('unhandledRejection');
let hub;
let tl;
let tlroute;
let tlStore;
let aggregator;
let audiosync;
let egress;
try {
  [hub, tl, tlroute, tlStore, aggregator, audiosync, egress] = await Promise.all([
    import('../trhub/hub.mjs'),
    import('../trhub/tl.mjs'),
    import('../trhub/tlroute.mjs'),
    import('../trhub/tl-store.mjs'),
    import('../unified/aggregator.mjs'),
    import('../unified/audiosync.mjs'),
    import('../egress/egress.mjs'),
  ]);
} finally {
  globalThis.setInterval = priorSetInterval;
  for (const timer of timers) clearInterval(timer);
  for (const listener of process.listeners('uncaughtException')) {
    if (!priorUncaught.includes(listener)) process.removeListener('uncaughtException', listener);
  }
  for (const listener of process.listeners('unhandledRejection')) {
    if (!priorRejection.includes(listener)) process.removeListener('unhandledRejection', listener);
  }
}

const unifiedLog = path.join(root, 'unified', 'unified.log');
let logExisted = false;
let logContents;
before(async () => {
  try {
    logContents = await fsp.readFile(unifiedLog);
    logExisted = true;
  } catch {}
});
after(async () => {
  if (logExisted) await fsp.writeFile(unifiedLog, logContents);
  else await fsp.rm(unifiedLog, { force: true });
  if (egress?.server?.listening) await new Promise(resolve => egress.server.close(resolve));
  await fsp.rm(tempRoot, { recursive: true, force: true });
  for (const key of envKeys) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
});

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

function httpRequest(address, pathname, method, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1',
      port: address.port,
      path: pathname,
      method,
      agent: false,
      headers: {
        host: '127.0.0.1:' + address.port,
        origin: 'http://127.0.0.1:' + address.port,
        ...headers,
        ...(body === undefined ? {} : { 'content-length': Buffer.byteLength(body) }),
      },
    }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => resolve({
        status: res.statusCode,
        headers: res.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      }));
    });
    req.once('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

test('TR Hub source has no raw control characters and torrent exclusions stay narrow', () => {
  const source = fs.readFileSync(path.join(root, 'trhub', 'hub.mjs'), 'utf8');
  for (const char of source) {
    const code = char.charCodeAt(0);
    if (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) {
      assert.fail('control character U+' + code.toString(16).padStart(4, '0') + ' in hub.mjs');
    }
  }
  for (const name of ['yts', '1337x', 'piratebay', 'usenet']) assert.equal(hub.EN_TORRENT_FILTER_RE.test(name), true, name);
  assert.equal(hub.EN_TORRENT_FILTER_RE.test('notorrent'), false);
  assert.equal(hub.EN_TORRENT_FILTER_RE.test('vidsrc'), false);
});

test('TR Hub probe blocks loopback-embedded and NAT64 IPv6 URLs', async () => {
  assert.equal(await hub.isSafeProbeUrlAsync('http://[::127.0.0.1]/'), false);
  assert.equal(await hub.isSafeProbeUrlAsync('http://[64:ff9b::127.0.0.1]/'), false);
  assert.equal(await hub.isSafeProbeUrlAsync('https://[2606:4700:4700::1111]/'), true);
});

test('audioArgs keeps one output timestamp offset after applying source shift', () => {
  const args = tl.audioArgs('https://example.com/audio.mp4', 17, 2, 0);
  const outputOffset = args.indexOf('-output_ts_offset');
  assert.ok(outputOffset >= 0);
  assert.equal(args.lastIndexOf('-output_ts_offset'), outputOffset);
  assert.equal(Number(args[outputOffset + 1]), 17);
  assert.equal(Number(args[args.indexOf('-ss') + 1]), 15);
  assert.equal(args.includes('-itsoffset'), false);
});

test('TR Hub mux source safety blocks admin and IPv6 local paths but allows media proxies', async () => {
  assert.equal(await tlroute.isSafeMxSourceAsync('http://127.0.0.1:17410/configure'), false);
  assert.equal(await tlroute.isSafeMxSourceAsync('http://[::127.0.0.1]/'), false);
  assert.equal(await tlroute.isSafeMxSourceAsync('http://127.0.0.1:17410/p/tok/a.m3u8'), true);
});

test('piece store contains traversal names and rejects invalid chunk indices', async () => {
  const storeRoot = path.join(tempRoot, 'pieces');
  const Store = tlStore.makePieceStore(storeRoot);
  const store = new Store(4, { name: '../../escape', length: 8 });
  assert.ok(path.resolve(store.dir).startsWith(path.resolve(storeRoot) + path.sep));
  const callbackPromise = (fn) => new Promise((resolve, reject) => fn((error, value) => error ? reject(error) : resolve(value)));
  await assert.rejects(callbackPromise(cb => store.put(-1, Buffer.from('data'), cb)), /Invalid chunk index/);
  await assert.rejects(callbackPromise(cb => store.put(0.5, Buffer.from('data'), cb)), /Invalid chunk index/);
  await assert.rejects(callbackPromise(cb => store.get(-1, cb)), /Invalid chunk index/);
  const first = Buffer.from('abcd');
  const second = Buffer.from('efgh');
  await callbackPromise(cb => store.put(0, first, cb));
  await callbackPromise(cb => store.put(1, second, cb));
  assert.deepEqual(await callbackPromise(cb => store.get(0, cb)), first);
  assert.deepEqual(await callbackPromise(cb => store.get(1, cb)), second);
  assert.deepEqual((await fsp.readdir(store.dir)).sort(), ['0', '1']);
  await new Promise(resolve => store.destroy(resolve));
});

test('Unified configuration defaults raw to false and exposes the raw option', () => {
  assert.equal(aggregator.normalize({}).raw, false);
  assert.match(aggregator.renderConfigure(aggregator.normalize({}), false), /name="raw"/);
});

test('Unified loopback server rejects oversized forms and malformed URI encodings', async () => {
  const server = aggregator.createServer();
  const address = await listen(server);
  try {
    const oversized = await httpRequest(address, '/configure', 'POST', 'raw=' + 'x'.repeat(12000), { 'content-type': 'application/x-www-form-urlencoded' });
    assert.equal(oversized.status, 413);
    const malformed = await httpRequest(address, '/stream/movie/%E0%A4%A.json', 'GET');
    assert.equal(malformed.status, 400);
    assert.match(malformed.body, /invalid encoding/i);
  } finally {
    await close(server);
  }
});

test('audio synchronization short buffers return a finite zero delay and reject unsafe probes', async () => {
  const short = audiosync.correlate([new Float64Array(5)], [new Float64Array(5)]);
  assert.equal(short.delayMs, 0);
  assert.equal(Number.isFinite(short.delayMs), true);
  const decision = audiosync.decide([]);
  assert.equal(decision.delayMs, 0);
  assert.equal(Number.isFinite(decision.delayMs), true);
  assert.deepEqual(await audiosync.probeLanguages('-version'), []);
  assert.deepEqual(await audiosync.probeLanguages('file:///etc/hosts'), []);
  for (const url of ['http://[64:ff9b::7f00:1]/', 'http://127.0.0.1:17410/configure']) {
    assert.equal(await audiosync.isSafeSyncSourceAsync(url), false, url);
  }
  assert.equal(await audiosync.isSafeSyncSourceAsync('http://127.0.0.1:17410/p/tok/a.m3u8'), true);
  assert.equal(await audiosync.isSafeSyncSourceAsync('https://[2606:4700:4700::1111]/audio.mp4'), true);
});

test('egress parses IPv6 upstreams and rejects invalid entries', () => {
  const parsed = egress.parseUpstreams('[::1]:1234,example.com:8080,bad:abc,host:0,[2606:4700::1]:65536');
  assert.deepEqual(parsed.map(x => [x.host, x.port]), [['::1', 1234], ['example.com', 8080]]);
});

test('egress host safety covers IPv4, IPv6 transitions and public IPv6', async () => {
  for (const host of [
    '127.0.0.1', '10.0.0.1', '192.168.1.1', '::1', '::ffff:7f00:1',
    '0:0:0:0:ffff:0:7f00:1', '64:ff9b::7f00:1', '64:ff9b:1::1',
    '2002:7f00:1::', '2001:0:4136:e378:8000:63bf:3fff:fdd2',
    '100::1', 'fc00::1', 'fe80::1', 'fec0::1', 'ff02::1', '2001:db8::1',
  ]) assert.equal(await egress.isSafeHostAsync(host), false, host);
  assert.equal(await egress.isSafeHostAsync('[2606:4700:4700::1111]'), true);
});
