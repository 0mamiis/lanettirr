import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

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
let pinnedNet;
try {
  [hub, tl, tlroute, tlStore, aggregator, audiosync, egress, pinnedNet] = await Promise.all([
    import('../trhub/hub.mjs'),
    import('../trhub/tl.mjs'),
    import('../trhub/tlroute.mjs'),
    import('../trhub/tl-store.mjs'),
    import('../unified/aggregator.mjs'),
    import('../unified/audiosync.mjs'),
    import('../egress/egress.mjs'),
    import('../unified/pinned-net.mjs'),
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

function derLen(n) {
  if (n < 0x80) return Buffer.from([n]);
  const bytes = [];
  let x = n;
  while (x > 0) { bytes.unshift(x & 0xff); x >>= 8; }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}
function derTag(tag, buf) { return Buffer.concat([Buffer.from([tag]), derLen(buf.length), buf]); }
function derSeq(...items) { return derTag(0x30, Buffer.concat(items)); }
function derSet(...items) { return derTag(0x31, Buffer.concat(items)); }
function derInt(buf) {
  if (typeof buf === 'number') {
    if (buf === 0) return derTag(0x02, Buffer.from([0]));
    const b = [];
    let x = buf;
    while (x > 0) { b.unshift(x & 0xff); x >>= 8; }
    buf = Buffer.from(b);
  }
  if (buf.length === 0) buf = Buffer.from([0]);
  while (buf.length > 1 && buf[0] === 0 && (buf[1] & 0x80) === 0) buf = buf.subarray(1);
  if (buf[0] & 0x80) buf = Buffer.concat([Buffer.from([0]), buf]);
  return derTag(0x02, buf);
}
function derOid(oid) {
  const p = oid.split('.').map(Number);
  const out = [p[0] * 40 + p[1]];
  for (let i = 2; i < p.length; i++) {
    let v = p[i];
    const b = [v & 0x7f];
    v >>= 7;
    while (v > 0) { b.unshift((v & 0x7f) | 0x80); v >>= 7; }
    out.push(...b);
  }
  return derTag(0x06, Buffer.from(out));
}
function derBitStr(buf) { return derTag(0x03, Buffer.concat([Buffer.from([0]), buf])); }
function derUtf8(s) { return derTag(0x0c, Buffer.from(s, 'utf8')); }
function derUtc(d) {
  const pad = (n) => String(n).padStart(2, '0');
  const s = pad(d.getUTCFullYear() % 100) + pad(d.getUTCMonth() + 1) + pad(d.getUTCDate())
    + pad(d.getUTCHours()) + pad(d.getUTCMinutes()) + pad(d.getUTCSeconds()) + 'Z';
  return derTag(0x17, Buffer.from(s, 'ascii'));
}
function derName(cn) { return derSeq(derSet(derSeq(derOid('2.5.4.3'), derUtf8(cn)))); }
function makeTestCert({ subjectCn, issuerCn, subjectPubKey, issuerPrivKey, sanDns, isCa = false, notBefore, notAfter }) {
  const sigAlg = derSeq(derOid('1.2.840.113549.1.1.11'), Buffer.from([0x05, 0x00]));
  const spki = subjectPubKey.export({ type: 'spki', format: 'der' });
  const exts = [];
  if (isCa) {
    exts.push(derSeq(derOid('2.5.29.19'), Buffer.from([0x01, 0x01, 0xff]), derTag(0x04, derSeq(Buffer.from([0x01, 0x01, 0xff])))));
  }
  if (sanDns) {
    exts.push(derSeq(derOid('2.5.29.17'), derTag(0x04, derSeq(derTag(0x82, Buffer.from(sanDns, 'ascii'))))));
  }
  const tbsItems = [
    derTag(0xa0, derInt(2)),
    derInt(crypto.randomBytes(8)),
    sigAlg,
    derName(issuerCn),
    derSeq(derUtc(notBefore), derUtc(notAfter)),
    derName(subjectCn),
    spki,
  ];
  if (exts.length) tbsItems.push(derTag(0xa3, derSeq(...exts)));
  const tbs = derSeq(...tbsItems);
  const sig = crypto.sign('sha256', tbs, issuerPrivKey);
  const certDer = derSeq(tbs, sigAlg, derBitStr(sig));
  const b64 = certDer.toString('base64').match(/.{1,64}/g).join('\n');
  return '-----BEGIN CERTIFICATE-----\n' + b64 + '\n-----END CERTIFICATE-----\n';
}

async function withTestPublicRouting({ ipMap = {}, hostMap = {} }, fn) {
  const origHttpRequest = http.request;
  const origHttpsRequest = https.request;
  const origDnsLookup = dns.promises.lookup;
  const wrapLookup = (origLookup) => (hostname, opts, cb) => {
    if (typeof opts === 'function') { cb = opts; opts = {}; }
    return origLookup(hostname, opts, (err, addr, family) => {
      if (err) return cb(err);
      if (Array.isArray(addr)) {
        return cb(null, addr.map((entry) => ipMap[entry.address] ? { address: ipMap[entry.address], family: 4 } : entry));
      }
      if (ipMap[addr]) return cb(null, ipMap[addr], 4);
      return cb(null, addr, family);
    });
  };
  const wrapRequest = (orig) => function wrappedRequest(opts, cb) {
    if (opts && typeof opts === 'object' && typeof opts.lookup === 'function') {
      return orig.call(this, { ...opts, lookup: wrapLookup(opts.lookup) }, cb);
    }
    return orig.apply(this, arguments);
  };
  http.request = wrapRequest(origHttpRequest);
  https.request = wrapRequest(origHttpsRequest);
  dns.promises.lookup = async (hostname, opts) => {
    const key = String(hostname || '').toLowerCase();
    if (Object.prototype.hasOwnProperty.call(hostMap, key)) {
      const addr = hostMap[key];
      if (opts && opts.all) return [{ address: addr, family: 4 }];
      return { address: addr, family: 4 };
    }
    return origDnsLookup.call(dns.promises, hostname, opts);
  };
  try {
    return await fn();
  } finally {
    http.request = origHttpRequest;
    https.request = origHttpsRequest;
    dns.promises.lookup = origDnsLookup;
  }
}

test('SEC-2a: external pinnedFetch redirecting to 127.0.0.1 is blocked even when isAllowedLocal permits it', async () => {
  let secretHits = 0;
  const localSecretSrv = http.createServer((req, res) => {
    secretHits++;
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end('local-secret');
  });
  const extSrv = http.createServer((req, res) => {
    const target = 'http://127.0.0.1:' + localSecretSrv.address().port + '/allowed-local';
    res.writeHead(302, { location: target });
    res.end();
  });
  const localAddr = await listen(localSecretSrv);
  const extAddr = await listen(extSrv);
  const isAllowedLocal = (u) => u.hostname === '127.0.0.1' && Number(u.port) === localAddr.port;
  try {
    await withTestPublicRouting({
      ipMap: { '93.184.216.34': '127.0.0.1' },
      hostMap: { 'sec2a-ext.example.test': '93.184.216.34' },
    }, async () => {
      await assert.rejects(
        pinnedNet.pinnedFetch('http://sec2a-ext.example.test:' + extAddr.port + '/redir', { isAllowedLocal }),
        (err) => err && err.status === 403
      );
      assert.equal(secretHits, 0);

      const localRes = await pinnedNet.pinnedFetch('http://127.0.0.1:' + localAddr.port + '/allowed-local', { isAllowedLocal });
      assert.equal(localRes.status, 200);
      assert.equal(await localRes.text(), 'local-secret');
      assert.equal(secretHits, 1);
    });
  } finally {
    await close(extSrv);
    await close(localSecretSrv);
  }
});

test('SRC-2: allowIncompleteChain is off by default, strips auth on valid incomplete chain, and rejects self-signed or mismatched certs', async () => {
  const rootCa = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const interCa = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const leafKey = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const leafKeyPem = leafKey.privateKey.export({ type: 'pkcs8', format: 'pem' });
  const now = Date.now();
  const validFrom = new Date(now - 3600_000);
  const validTo = new Date(now + 86400_000);

  const interPem = makeTestCert({
    subjectCn: 'Test Intermediate CA',
    issuerCn: 'Missing Root CA',
    subjectPubKey: interCa.publicKey,
    issuerPrivKey: rootCa.privateKey,
    isCa: true,
    notBefore: validFrom,
    notAfter: validTo,
  });
  const goodLeafPem = makeTestCert({
    subjectCn: 'src2-ok.example.test',
    issuerCn: 'Test Intermediate CA',
    subjectPubKey: leafKey.publicKey,
    issuerPrivKey: interCa.privateKey,
    sanDns: 'src2-ok.example.test',
    notBefore: validFrom,
    notAfter: validTo,
  });
  const mismatchLeafPem = makeTestCert({
    subjectCn: 'wrong-host.example.test',
    issuerCn: 'Test Intermediate CA',
    subjectPubKey: leafKey.publicKey,
    issuerPrivKey: interCa.privateKey,
    sanDns: 'wrong-host.example.test',
    notBefore: validFrom,
    notAfter: validTo,
  });
  const selfSignedPem = makeTestCert({
    subjectCn: 'src2-self.example.test',
    issuerCn: 'src2-self.example.test',
    subjectPubKey: leafKey.publicKey,
    issuerPrivKey: leafKey.privateKey,
    sanDns: 'src2-self.example.test',
    notBefore: validFrom,
    notAfter: validTo,
  });
  const expiredLeafPem = makeTestCert({
    subjectCn: 'src2-expired.example.test',
    issuerCn: 'Test Intermediate CA',
    subjectPubKey: leafKey.publicKey,
    issuerPrivKey: interCa.privateKey,
    sanDns: 'src2-expired.example.test',
    notBefore: new Date(now - 7200_000),
    notAfter: new Date(now - 3600_000),
  });

  let seenHeaders = null;
  const goodSrv = https.createServer({ key: leafKeyPem, cert: goodLeafPem + interPem }, (req, res) => {
    seenHeaders = req.headers;
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end('incomplete-chain-ok');
  });
  const mismatchSrv = https.createServer({ key: leafKeyPem, cert: mismatchLeafPem + interPem }, (req, res) => {
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end('should-never-read');
  });
  const selfSrv = https.createServer({ key: leafKeyPem, cert: selfSignedPem }, (req, res) => {
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end('should-never-read');
  });
  const expiredSrv = https.createServer({ key: leafKeyPem, cert: expiredLeafPem + interPem }, (req, res) => {
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end('should-never-read');
  });

  const [goodAddr, mismatchAddr, selfAddr, expiredAddr] = await Promise.all([listen(goodSrv), listen(mismatchSrv), listen(selfSrv), listen(expiredSrv)]);
  try {
    await withTestPublicRouting({
      ipMap: { '93.184.216.34': '127.0.0.1' },
      hostMap: {
        'src2-ok.example.test': '93.184.216.34',
        'src2-mismatch.example.test': '93.184.216.34',
        'src2-self.example.test': '93.184.216.34',
        'src2-expired.example.test': '93.184.216.34',
      },
    }, async () => {
      // Off by default: rejects with UNABLE_TO_GET_ISSUER_CERT_LOCALLY
      await assert.rejects(
        pinnedNet.pinnedFetch('https://src2-ok.example.test:' + goodAddr.port + '/dub.m3u8'),
        (err) => err && (err.code === 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY' || /unable to get local issuer certificate/i.test(String(err.message)))
      );

      // Opt-in GET succeeds and strips cookie & authorization
      const okRes = await pinnedNet.pinnedFetch('https://src2-ok.example.test:' + goodAddr.port + '/dub.m3u8', {
        allowIncompleteChain: true,
        headers: {
          cookie: 'sid=secret',
          authorization: 'Bearer top-secret',
          referer: 'https://src2-ok.example.test/',
        },
      });
      assert.equal(okRes.status, 200);
      assert.equal(await okRes.text(), 'incomplete-chain-ok');
      assert.equal(seenHeaders.cookie, undefined);
      assert.equal(seenHeaders.authorization, undefined);
      assert.equal(seenHeaders.referer, 'https://src2-ok.example.test/');

      // POST never uses incomplete-chain fallback
      await assert.rejects(
        pinnedNet.pinnedFetch('https://src2-ok.example.test:' + goodAddr.port + '/dub.m3u8', {
          method: 'POST',
          allowIncompleteChain: true,
        })
      );

      // Hostname mismatch is rejected even with allowIncompleteChain: true
      await assert.rejects(
        pinnedNet.pinnedFetch('https://src2-mismatch.example.test:' + mismatchAddr.port + '/dub.m3u8', {
          allowIncompleteChain: true,
        })
      );

      // Self-signed cert is rejected even with allowIncompleteChain: true
      await assert.rejects(
        pinnedNet.pinnedFetch('https://src2-self.example.test:' + selfAddr.port + '/dub.m3u8', {
          allowIncompleteChain: true,
        })
      );

      // Expired cert is rejected even with allowIncompleteChain: true
      await assert.rejects(
        pinnedNet.pinnedFetch('https://src2-expired.example.test:' + expiredAddr.port + '/dub.m3u8', {
          allowIncompleteChain: true,
        })
      );
    });
  } finally {
    await Promise.all([close(goodSrv), close(mismatchSrv), close(selfSrv), close(expiredSrv)]);
  }
});

test('SEC-1 + PLAY-1: media proxy forwards safe headers, gates cookie by origin, decompresses gzipped #EXTM3U before rewriting, and blocks playlist SSRF', async () => {
  const seenByPath = new Map();
  const origin1Srv = http.createServer((req, res) => {
    seenByPath.set(req.url, { ...req.headers });
    if (req.url === '/start.m3u8') {
      res.writeHead(302, { location: '/sub/playlist.txt' });
      return res.end();
    }
    if (req.url === '/sub/playlist.txt') {
      const m3u8 = [
        '#EXTM3U',
        '#EXT-X-VERSION:6',
        '#EXT-X-MAP:URI="init.mp4"',
        '#EXT-X-KEY:METHOD=AES-128,URI="keys/a.key"',
        '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="TR",URI="audio/tr.m3u8"',
        '#EXT-X-I-FRAME-STREAM-INF:BANDWIDTH=80000,URI="iframe.m3u8"',
        '#EXTINF:6.0,',
        'seg0.ts',
        '#EXTINF:6.0,',
        'http://media-cross.example.test:' + origin2Addr.port + '/cross/seg1.ts',
      ].join('\n');
      const gz = zlib.gzipSync(Buffer.from(m3u8, 'utf8'));
      res.writeHead(200, {
        'content-type': 'application/octet-stream',
        'content-encoding': 'gzip',
        'content-length': String(gz.length),
      });
      return res.end(gz);
    }
    if (req.url === '/sub/seg0.ts') {
      res.writeHead(200, { 'content-type': 'video/mp2t' });
      return res.end('SEG0_DATA');
    }
    if (req.url === '/ssrf.m3u8') {
      const badM3u8 = '#EXTM3U\n#EXTINF:4.0,\nhttp://127.0.0.1:8080/internal-admin\n';
      const gz = zlib.gzipSync(Buffer.from(badM3u8, 'utf8'));
      res.writeHead(200, { 'content-type': 'application/vnd.apple.mpegurl', 'content-encoding': 'gzip' });
      return res.end(gz);
    }
    if (req.url === '/ssrf-key.m3u8') {
      const badKeyM3u8 = '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="http://127.0.0.1:8080/secret.key"\nseg0.ts\n';
      res.writeHead(200, { 'content-type': 'application/vnd.apple.mpegurl' });
      return res.end(badKeyM3u8);
    }
    if (req.url === '/plain.bin') {
      const payload = Buffer.from('NOT_A_PLAYLIST_' + 'X'.repeat(200), 'utf8');
      const gz = zlib.gzipSync(payload);
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-encoding': 'gzip' });
      return res.end(gz);
    }
    res.writeHead(404);
    res.end('not found');
  });
  let crossOriginSeenHeaders = null;
  const origin2Srv = http.createServer((req, res) => {
    crossOriginSeenHeaders = { ...req.headers };
    res.writeHead(200, { 'content-type': 'video/mp2t' });
    res.end('CROSS_SEG1_DATA');
  });

  const [origin1Addr, origin2Addr] = await Promise.all([listen(origin1Srv), listen(origin2Srv)]);
  try {
    await withTestPublicRouting({
      ipMap: {
        '93.184.216.34': '127.0.0.1',
        '93.184.216.35': '127.0.0.1',
      },
      hostMap: {
        'media-origin.example.test': '93.184.216.34',
        'media-cross.example.test': '93.184.216.35',
      },
    }, async () => {
      const proxyUrl = await pinnedNet.toPinnedFfmpegUrl(
        'http://media-origin.example.test:' + origin1Addr.port + '/start.m3u8',
        null,
        { Referer: 'https://player.example/', Origin: 'https://player.example', Cookie: 'sess=ok123' }
      );
      assert.ok(proxyUrl && proxyUrl.startsWith('http://127.0.0.1:'));
      const parsedProxy = new URL(proxyUrl);
      const plRes = await httpRequest({ port: Number(parsedProxy.port) }, parsedProxy.pathname, 'GET');
      assert.equal(plRes.status, 200);
      assert.equal(plRes.headers['content-encoding'], undefined);
      assert.equal(Number(plRes.headers['content-length']), Buffer.byteLength(plRes.body, 'utf8'));

      // Outer request forwarded referer, origin, and same-origin cookie
      const startHdrs = seenByPath.get('/start.m3u8');
      assert.equal(startHdrs.referer, 'https://player.example/');
      assert.equal(startHdrs.origin, 'https://player.example');
      assert.equal(startHdrs.cookie, 'sess=ok123');

      // All URIs (non-comment lines + MAP/KEY/MEDIA/I-FRAME-STREAM-INF) rewritten to signed /m/<tok>
      const lines = plRes.body.split('\n');
      const mapLine = lines.find((l) => l.startsWith('#EXT-X-MAP:'));
      const keyLine = lines.find((l) => l.startsWith('#EXT-X-KEY:'));
      const mediaLine = lines.find((l) => l.startsWith('#EXT-X-MEDIA:'));
      const iframeLine = lines.find((l) => l.startsWith('#EXT-X-I-FRAME-STREAM-INF:'));
      for (const tagLine of [mapLine, keyLine, mediaLine, iframeLine]) {
        assert.ok(tagLine, 'expected HLS tag line');
        assert.match(tagLine, new RegExp('URI="http://127\\.0\\.0\\.1:' + parsedProxy.port + '/m/[^"]+"'));
      }
      const uriLines = lines.filter((l) => l && !l.startsWith('#'));
      assert.equal(uriLines.length, 2);
      for (const uLine of uriLines) {
        assert.ok(uLine.startsWith('http://127.0.0.1:' + parsedProxy.port + '/m/'), uLine);
      }

      // Follow rewritten same-origin segment -> cookie IS forwarded
      const sameSegUrl = new URL(uriLines[0]);
      const sameSegRes = await httpRequest({ port: Number(sameSegUrl.port) }, sameSegUrl.pathname, 'GET');
      assert.equal(sameSegRes.status, 200);
      assert.equal(sameSegRes.body, 'SEG0_DATA');
      assert.equal(seenByPath.get('/sub/seg0.ts').cookie, 'sess=ok123');
      assert.equal(seenByPath.get('/sub/seg0.ts').referer, 'https://player.example/');

      // Follow rewritten cross-origin segment -> cookie MUST NOT be forwarded
      const crossSegUrl = new URL(uriLines[1]);
      const crossSegRes = await httpRequest({ port: Number(crossSegUrl.port) }, crossSegUrl.pathname, 'GET', undefined, {
        cookie: 'incoming=should-strip',
      });
      assert.equal(crossSegRes.status, 200);
      assert.equal(crossSegRes.body, 'CROSS_SEG1_DATA');
      assert.equal(crossOriginSeenHeaders.cookie, undefined);
      assert.equal(crossOriginSeenHeaders.referer, 'https://player.example/');

      // Playlist SSRF pointing to 127.0.0.1 is rejected with HTTP 403
      const ssrfProxyUrl = await pinnedNet.toPinnedFfmpegUrl('http://media-origin.example.test:' + origin1Addr.port + '/ssrf.m3u8');
      const parsedSsrf = new URL(ssrfProxyUrl);
      const ssrfRes = await httpRequest({ port: Number(parsedSsrf.port) }, parsedSsrf.pathname, 'GET');
      assert.equal(ssrfRes.status, 403);

      // Playlist SSRF inside #EXT-X-KEY URI="..." is also rejected with HTTP 403
      const ssrfKeyProxyUrl = await pinnedNet.toPinnedFfmpegUrl('http://media-origin.example.test:' + origin1Addr.port + '/ssrf-key.m3u8');
      const parsedSsrfKey = new URL(ssrfKeyProxyUrl);
      const ssrfKeyRes = await httpRequest({ port: Number(parsedSsrfKey.port) }, parsedSsrfKey.pathname, 'GET');
      assert.equal(ssrfKeyRes.status, 403);

      // 2-arg backward compatibility + incoming request header forwarding + gzipped non-playlist passthrough
      const localPassthrough = await pinnedNet.toPinnedFfmpegUrl('http://127.0.0.1:17410/p/tok/a.m3u8', (u) => u.hostname === '127.0.0.1');
      assert.equal(localPassthrough, 'http://127.0.0.1:17410/p/tok/a.m3u8');
      const plainProxyUrl = await pinnedNet.toPinnedFfmpegUrl('http://media-origin.example.test:' + origin1Addr.port + '/plain.bin', null);
      const parsedPlain = new URL(plainProxyUrl);
      const plainRes = await httpRequest({ port: Number(parsedPlain.port) }, parsedPlain.pathname, 'GET', undefined, {
        referer: 'https://req-ref.example/',
        origin: 'https://req-ref.example',
        cookie: 'req=1',
        authorization: 'Bearer dropped',
      });
      assert.equal(plainRes.status, 200);
      assert.equal(plainRes.body, 'NOT_A_PLAYLIST_' + 'X'.repeat(200));
      assert.equal(seenByPath.get('/plain.bin').referer, 'https://req-ref.example/');
      assert.equal(seenByPath.get('/plain.bin').origin, 'https://req-ref.example');
      assert.equal(seenByPath.get('/plain.bin').cookie, 'req=1');
      assert.equal(seenByPath.get('/plain.bin').authorization, undefined);
    });
  } finally {
    await Promise.all([close(origin1Srv), close(origin2Srv)]);
  }
});

test('PLAY-10: egress forward proxy strips hop-by-hop response headers including Connection-listed headers', async () => {
  const stripped = egress.stripHopByHopHeaders({
    'content-type': 'video/mp2t',
    'transfer-encoding': 'chunked',
    connection: 'keep-alive, x-custom-hop',
    'keep-alive': 'timeout=5',
    'proxy-connection': 'keep-alive',
    te: 'trailers',
    upgrade: 'h2c',
    trailer: 'Expires',
    'x-custom-hop': 'drop-me',
    'x-end-to-end': 'keep-me',
  });
  assert.deepEqual(stripped, { 'content-type': 'video/mp2t', 'x-end-to-end': 'keep-me' });

  // End-to-end check through egress forward HTTP proxy using a raw TCP upstream that sends explicit hop-by-hop headers
  const rawUpstream = net.createServer((sock) => {
    sock.once('data', () => {
      sock.end(
        'HTTP/1.1 200 OK\r\n'
        + 'Content-Type: text/plain\r\n'
        + 'Content-Length: 5\r\n'
        + 'Connection: keep-alive, X-Custom-Hop\r\n'
        + 'Keep-Alive: timeout=5, max=100\r\n'
        + 'Proxy-Connection: keep-alive\r\n'
        + 'X-Custom-Hop: secret-hop\r\n'
        + 'X-End-To-End: preserved\r\n'
        + '\r\n'
        + 'hello'
      );
    });
  });
  await new Promise((resolve, reject) => {
    rawUpstream.once('error', reject);
    rawUpstream.listen(0, '127.0.0.1', () => { rawUpstream.off('error', reject); resolve(); });
  });
  const upPort = rawUpstream.address().port;
  const egressAddr = egress.server.listening ? egress.server.address() : await listen(egress.server);
  try {
    await withTestPublicRouting({
      ipMap: { '93.184.216.34': '127.0.0.1' },
      hostMap: { 'egress-up.example.test': '93.184.216.34' },
    }, async () => {
      const proxyRes = await httpRequest(egressAddr, 'http://egress-up.example.test:' + upPort + '/clip.ts', 'GET');
      assert.equal(proxyRes.status, 200);
      assert.equal(proxyRes.body, 'hello');
      assert.equal(proxyRes.headers['x-end-to-end'], 'preserved');
      assert.equal(proxyRes.headers['keep-alive'], undefined);
      assert.equal(proxyRes.headers['proxy-connection'], undefined);
      assert.equal(proxyRes.headers['x-custom-hop'], undefined);
      assert.equal(proxyRes.headers['transfer-encoding'], undefined);
    });
  } finally {
    await new Promise((resolve) => rawUpstream.close(resolve));
  }
});

test('SEC-5b: tl.mjs rejects invalid or traversal infoHashes and uses pinnedFetch for torrent metadata', async () => {
  const badHashes = ['', 'not-a-hash', '../../etc/passwd', '..\\..\\secret', 'a'.repeat(39), 'g'.repeat(40), '0'.repeat(41)];
  for (const bad of badHashes) {
    await assert.rejects(() => tl.openTorrent(bad, 0), /invalid torrent infoHash/i);
    await assert.rejects(() => tl.fetchTorrentFile(bad), /invalid torrent infoHash/i);
  }
  const src = fs.readFileSync(path.join(root, 'trhub/tl.mjs'), 'utf8');
  assert.match(src, /import\s*\{[^}]*\bpinnedFetch\b[^}]*\}\s*from\s*['"]\.\.\/unified\/pinned-net\.mjs['"]/);
  const fetchFnMatch = src.match(/export\s+async\s+function\s+fetchTorrentFile[\s\S]*?\n\}/);
  assert.ok(fetchFnMatch, 'fetchTorrentFile definition must exist');
  assert.match(fetchFnMatch[0], /\bpinnedFetch\s*\(/);
  assert.doesNotMatch(fetchFnMatch[0], /\bawait\s+fetch\s*\(/);
});

test('PLAY-7: masterPl triggers startMeasure with ISO-639 LANGUAGE, origAudioSegment avoids caching silence on error, and dubSegmentReal deduplicates via pending', async () => {
  const sessKey = 'play7-test-' + crypto.randomBytes(6).toString('hex');
  const segDir = path.join(os.tmpdir(), 'trhub-tl', 'seg', sessKey);
  try {
    const fakeSession = {
      key: sessKey,
      file: { url: 'http://127.0.0.1:1/nonexistent-source.mkv' },
      info: { duration: 120, width: 1920, height: 1080, audios: [{ i: 0, lang: 'eng', title: 'English' }] },
      dubs: [
        {
          title: 'HDFilmCehennemi · TR Dublaj · Ultra Long Provider Name Over 40 Chars',
          probe: 'http://127.0.0.1:1/nonexistent-dub.m3u8',
          lang: 'dub',
          delay: Promise.resolve(0),
          done: true,
          result: { ok: true, delayMs: 0 },
        },
        {
          title: 'German Source Provider',
          probe: 'http://127.0.0.1:1/nonexistent-de.m3u8',
          lang: 'de',
          delay: Promise.resolve(0),
          done: true,
          result: { ok: true, delayMs: 0 },
        },
      ],
    };

    const m3u8 = await tl.masterPl(fakeSession);
    assert.equal(fakeSession.measuring, true, 'masterPl must immediately trigger startMeasure(s)');
    assert.match(m3u8, /NAME="HDFilmCehennemi · TR Dublaj · Ultra Long Provider Name Over 40 Chars",LANGUAGE="tr"/);
    assert.match(m3u8, /NAME="German Source Provider",LANGUAGE="de"/);
    const langMatches = [...m3u8.matchAll(/LANGUAGE="([^"]+)"/g)].map((m) => m[1]);
    assert.ok(langMatches.length >= 3);
    for (const code of langMatches) {
      assert.match(code, /^[a-z]{2,3}(?:-[a-z]{2,4})?$/i, 'LANGUAGE must be valid ISO-639 / RFC-5646 code, got: ' + code);
    }

    // origAudioSegment on failing source must NOT persist fallback silence to disk and must mark buffer no-store
    const origBuf = await tl.origAudioSegment(fakeSession, 0, 0);
    assert.ok(Buffer.isBuffer(origBuf) && origBuf.length > 0);
    assert.equal(origBuf.cacheControl, 'no-store');
    assert.equal(origBuf.noStore, true);
    assert.equal(fs.existsSync(path.join(segDir, 'o0_0.ts')), false, 'fallback silence must never be written to o0_0.ts');

    // Concurrent dubSegment calls when measurement is ready deduplicate via pending singleflight and avoid caching fallback silence on error
    const [d1, d2] = await Promise.all([
      tl.dubSegment(fakeSession, 0, 1),
      tl.dubSegment(fakeSession, 0, 1),
    ]);
    assert.ok(Buffer.isBuffer(d1) && d1.length > 0);
    assert.equal(d1, d2, 'concurrent dubSegmentReal calls for the same segment must share the same singleflight promise');
    assert.equal(d1.cacheControl, 'no-store');
    assert.equal(fs.existsSync(path.join(segDir, 'd0_1.ts')), false, 'failed dub fallback silence must not be persisted');

    const src = fs.readFileSync(path.join(root, 'trhub/tl.mjs'), 'utf8');
    const dubRealMatch = src.match(/async\s+function\s+dubSegmentReal[\s\S]*?\n\}/);
    assert.ok(dubRealMatch, 'dubSegmentReal definition must exist');
    assert.match(dubRealMatch[0], /pending\.has\(file\)/);
    assert.match(dubRealMatch[0], /pending\.set\(file,/);
    const dubSegMatch = src.match(/export\s+async\s+function\s+dubSegment[\s\S]*?\n\}/);
    assert.ok(dubSegMatch, 'dubSegment definition must exist');
    assert.doesNotMatch(dubSegMatch[0], /if\s*\(\s*n\s*<=\s*2\s*\)/, 'dubSegment must not unconditionally force silence for n <= 2');
  } finally {
    fs.rmSync(segDir, { recursive: true, force: true });
  }
});

test('PERF-10d: trhub/hub.mjs uses Promise.race in collect() and debounced async persistence for provStat and speed', () => {
  const src = fs.readFileSync(path.join(root, 'trhub/hub.mjs'), 'utf8');
  const collectMatch = src.match(/async\s+function\s+collect\([\s\S]*?\n\}/);
  assert.ok(collectMatch, 'collect() must exist');
  assert.match(collectMatch[0], /Promise\.race\s*\(/);
  assert.match(collectMatch[0], /Promise\.all\s*\(/);
  assert.match(collectMatch[0], /clearTimeout\s*\(/);
  assert.doesNotMatch(collectMatch[0], /while\s*\(\s*pending\.some/);
  assert.doesNotMatch(collectMatch[0], /setTimeout\s*\(\s*r\s*,\s*250\s*\)/);

  assert.match(src, /async\s+function\s+writeFileAtomicAsync\b/);
  assert.match(src, /fs\.promises\.writeFile/);
  assert.match(src, /fs\.promises\.rename/);
  assert.match(src, /const\s+provSave\s*=\s*makeDebouncedJsonWriter\(\s*PROV_FILE\s*,\s*provStat/);
  assert.match(src, /const\s+speedSave\s*=\s*makeDebouncedJsonWriter\(\s*SPEED_FILE\s*,\s*speed/);
  assert.doesNotMatch(src, /writeFileAtomicSync\(\s*(?:PROV_FILE|SPEED_FILE)/);
});

test('BUG-6: scripts/daily-audit.mjs timeouts YouTube Innertube POST, runs retries concurrently via runPool, and exits cleanly', () => {
  const src = fs.readFileSync(path.join(root, 'scripts/daily-audit.mjs'), 'utf8');
  const ytFetchMatch = src.match(/fetch\(\s*['"]https:\/\/www\.youtube\.com\/youtubei\/v1\/player[\s\S]*?\}\s*\)/);
  assert.ok(ytFetchMatch, 'YouTube Innertube POST fetch must exist');
  assert.match(ytFetchMatch[0], /signal\s*:\s*AbortSignal\.timeout\(\s*timeoutMs\s*\)/);
  assert.match(src, /runPool\(\s*ltvFailed\s*,\s*6\s*,/);
  assert.match(src, /runPool\(\s*plFailed\s*,\s*6\s*,/);
  assert.match(src, /process\.exit\(\s*STRICT\s*&&\s*issues\.length\s*>\s*0\s*\?\s*1\s*:\s*0\s*\)/);
});

test('Contract #4 + PERF-7b: Host.java guards /providers with hasValidToken, isolates sync and downloads, and all Host*.class files are Java 17 (major 61)', () => {
  const hostSrc = fs.readFileSync(path.join(root, 'cs-host/src/Host.java'), 'utf8');
  const provMatch = hostSrc.match(/if\s*\(\s*path\.equals\("\/providers"\)\s*\)\s*\{[\s\S]*?reply\(ex,\s*200/);
  assert.ok(provMatch, '/providers route handler must exist');
  assert.match(provMatch[0], /isBrowserCrossOrigin\(ex\)\s*\|\|\s*!hasValidToken\(ex\)/);
  assert.match(provMatch[0], /reply\(ex,\s*403/);

  // /health remains open without token gate
  const healthMatch = hostSrc.match(/if\s*\(\s*path\.equals\("\/health"\)\s*\)\s*\{[\s\S]*?return;\s*\}/);
  assert.ok(healthMatch, '/health route handler must exist');
  assert.doesNotMatch(healthMatch[0], /hasValidToken/);

  // PERF-7b checks
  assert.match(hostSrc, /new\s+ThreadPoolExecutor\.CallerRunsPolicy\(\)/);
  assert.match(hostSrc, /SYNC_EXEC\s*=\s*Executors\.newSingleThreadExecutor/);
  assert.match(hostSrc, /SYNC_EXEC\.submit\(Host::sync\)/);
  assert.match(hostSrc, /DL_POOL\s*=/);
  assert.match(hostSrc, /prefetchPluginBytes\s*\(/);

  // Verify EVERY compiled Host*.class file in cs-host/out has magic 0xcafebabe and major version 61
  const outDir = path.join(root, 'cs-host/out');
  const classFiles = fs.readdirSync(outDir).filter((f) => /^Host.*\.class$/.test(f)).sort();
  assert.ok(classFiles.includes('Host.class'), 'Host.class must exist in cs-host/out');
  for (const cf of classFiles) {
    const buf = fs.readFileSync(path.join(outDir, cf));
    assert.equal(buf.readUInt32BE(0), 0xcafebabe, cf + ' magic');
    assert.equal(buf.readUInt16BE(6), 61, cf + ' must target Java 17 (major 61)');
  }
});

test('SEC-1b: media proxy intercepts spoofed video/mp4 #EXTM3U (plain, gzip, and 206 ranged) with 403 while streaming genuine binary video/mp4 untouched', async () => {
  const binaryMp4 = Buffer.concat([
    Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]),
    Buffer.alloc(128 * 1024, 0xab),
  ]);
  const spoofPlaylist = '#EXTM3U\n#EXTINF:4.0,\nhttp://127.0.0.1:17410/internal-secret\n';
  const rangeSpoofHits = [];
  const srv = http.createServer((req, res) => {
    if (req.url === '/stream-spoof') {
      res.writeHead(200, { 'content-type': 'video/mp4' });
      return res.end(spoofPlaylist);
    }
    if (req.url === '/stream-spoof-gz') {
      const gz = zlib.gzipSync(Buffer.from(spoofPlaylist, 'utf8'));
      res.writeHead(200, { 'content-type': 'video/mp4', 'content-encoding': 'gzip' });
      return res.end(gz);
    }
    if (req.url === '/stream-spoof-range') {
      rangeSpoofHits.push(req.headers.range || null);
      if (req.headers.range) {
        const partial = Buffer.from(spoofPlaylist.slice(0, 24), 'utf8');
        res.writeHead(206, {
          'content-type': 'video/mp4',
          'content-range': 'bytes 0-23/' + Buffer.byteLength(spoofPlaylist, 'utf8'),
          'content-length': String(partial.length),
        });
        return res.end(partial);
      }
      res.writeHead(200, { 'content-type': 'video/mp4' });
      return res.end(spoofPlaylist);
    }
    if (req.url === '/stream-real-mp4') {
      res.writeHead(200, {
        'content-type': 'video/mp4',
        'content-length': String(binaryMp4.length),
        'accept-ranges': 'bytes',
      });
      return res.end(binaryMp4);
    }
    res.writeHead(404);
    res.end('not found');
  });
  const addr = await listen(srv);
  try {
    await withTestPublicRouting({
      ipMap: { '93.184.216.36': '127.0.0.1' },
      hostMap: { 'spoof-origin.example.test': '93.184.216.36' },
    }, async () => {
      const base = 'http://spoof-origin.example.test:' + addr.port;

      // 1. Extensionless Content-Type: video/mp4 containing #EXTM3U -> internal 127.0.0.1 target -> 403
      const spoofProxy = new URL(await pinnedNet.toPinnedFfmpegUrl(base + '/stream-spoof'));
      const spoofRes = await httpRequest({ port: Number(spoofProxy.port) }, spoofProxy.pathname, 'GET');
      assert.equal(spoofRes.status, 403);

      // 2. Gzip-compressed extensionless Content-Type: video/mp4 containing #EXTM3U -> 403
      const gzSpoofProxy = new URL(await pinnedNet.toPinnedFfmpegUrl(base + '/stream-spoof-gz'));
      const gzSpoofRes = await httpRequest({ port: Number(gzSpoofProxy.port) }, gzSpoofProxy.pathname, 'GET');
      assert.equal(gzSpoofRes.status, 403);

      // 3. Ranged 206 spoofed video/mp4 #EXTM3U re-fetches full playlist without Range and rejects internal target with 403
      const rangeProxy = new URL(await pinnedNet.toPinnedFfmpegUrl(base + '/stream-spoof-range'));
      const rangeRes = await httpRequest({ port: Number(rangeProxy.port) }, rangeProxy.pathname, 'GET', undefined, {
        range: 'bytes=0-23',
      });
      assert.equal(rangeRes.status, 403);
      assert.deepEqual(rangeSpoofHits, ['bytes=0-23', null]);

      // 4. Genuine binary video/mp4 payload streams untouched
      const realProxy = new URL(await pinnedNet.toPinnedFfmpegUrl(base + '/stream-real-mp4'));
      const realRes = await new Promise((resolve, reject) => {
        const req = http.request({ host: '127.0.0.1', port: Number(realProxy.port), path: realProxy.pathname, method: 'GET', agent: false }, (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
        });
        req.once('error', reject);
        req.end();
      });
      assert.equal(realRes.status, 200);
      assert.equal(realRes.headers['content-type'], 'video/mp4');
      assert.equal(Number(realRes.headers['content-length']), binaryMp4.length);
      assert.equal(Buffer.compare(realRes.body, binaryMp4), 0);
    });
  } finally {
    await close(srv);
  }
});
