import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import Module from 'node:module';
import { spawnSync } from 'node:child_process';

process.env.LANETTIRR_NO_AUTOSTART = '1';

const require = createRequire(import.meta.url);
const savedEnv = {};
const tempKeys = ['NUVIO_DATA_DIR', 'HUB_URL', 'CS_HOST_URL', 'MEGA_HOST', 'LAN_ACCESS', 'MEGA_PORT', 'PORT', 'HOST', 'TEMP', 'TMP', 'TMPDIR'];
let tempRoot;
let stub;
let stubOrigin;
let bridge;
let muxer;
let addr;
let testServer;
let adminToken = '';

function saveEnv() {
  for (const key of tempKeys) savedEnv[key] = process.env[key];
}

function restoreEnv() {
  for (const key of tempKeys) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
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
    if (!server || !server.listening) return resolve();
    server.close(() => resolve());
    server.closeAllConnections?.();
  });
}

function request(pathname, method = 'GET', body = '', contentType = 'application/json') {
  return new Promise((resolve, reject) => {
    const headers = {
      host: '127.0.0.1:' + addr.port,
      origin: 'http://127.0.0.1:' + addr.port,
      ...(adminToken ? { 'x-lanettirr-token': adminToken } : {}),
    };
    if (body !== undefined && body !== '') {
      headers['content-type'] = contentType;
      headers['content-length'] = Buffer.byteLength(body);
    }
    const req = http.request({
      host: '127.0.0.1',
      port: addr.port,
      path: pathname,
      method,
      headers,
      agent: false,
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
    if (body) req.write(body);
    req.end();
  });
}

before(async () => {
  saveEnv();
  tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'lanettirr-core-test-'));
  process.env.TEMP = tempRoot;
  process.env.TMP = tempRoot;
  process.env.TMPDIR = tempRoot;
  process.env.NUVIO_DATA_DIR = path.join(tempRoot, 'data');
  process.env.MEGA_HOST = '';
  process.env.MEGA_PORT = '17410';
  delete process.env.PORT;
  process.env.HOST = '127.0.0.1';
  process.env.LAN_ACCESS = '0';
  stub = http.createServer((_req, res) => {
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end('{}');
  });
  const stubAddr = await listen(stub);
  stubOrigin = 'http://127.0.0.1:' + stubAddr.port;
  process.env.HUB_URL = stubOrigin;
  process.env.CS_HOST_URL = stubOrigin;

  let hasCheerio = true;
  try {
    require.resolve('cheerio', { paths: [path.resolve('mega-bridge')] });
  } catch {
    hasCheerio = false;
  }
  const originalLoad = Module._load;
  const originalSetInterval = globalThis.setInterval;
  const intervals = [];
  const priorListeners = new Map(['exit', 'uncaughtException', 'unhandledRejection', 'SIGHUP'].map(event => [event, process.listeners(event)]));
  globalThis.setInterval = (...args) => {
    const timer = originalSetInterval(...args);
    intervals.push(timer);
    return timer;
  };
  if (!hasCheerio) {
    Module._load = function (requestName, parent, isMain) {
      if (requestName === 'cheerio') return {};
      return originalLoad.call(this, requestName, parent, isMain);
    };
  }
  try {
    bridge = require('../mega-bridge/index.js');
    muxer = require('../mega-bridge/muxer.js');
  } finally {
    Module._load = originalLoad;
    globalThis.setInterval = originalSetInterval;
    for (const timer of intervals) clearInterval(timer);
    for (const [event, prior] of priorListeners) {
      for (const listener of process.listeners(event)) {
        if (!prior.includes(listener)) process.removeListener(event, listener);
      }
    }
  }
  testServer = http.createServer(bridge.handleHttpRequest);
  addr = await listen(testServer);
  const configure = await request('/configure');
  const tokenMatch = configure.body.match(/const ADMIN_TOKEN = ([^;]+);/);
  assert.ok(tokenMatch, 'configure page emits the test admin token');
  adminToken = JSON.parse(tokenMatch[1]);
});

after(async () => {
  await close(testServer);
  await close(stub);
  if (tempRoot) await fs.rm(tempRoot, { recursive: true, force: true });
  restoreEnv();
});

test('custom repository URLs allow public HTTPS and bracketed public IPv6 only', () => {
  assert.equal(bridge.validateCustomRepoUrl('https://example.com/repo.json').ok, true);
  assert.equal(bridge.validateCustomRepoUrl('https://[2606:4700:4700::1111]/repo.json').ok, true);
  const denied = [
    'http://example.com/repo.json',
    'https://localhost/repo.json',
    'https://media.localhost/repo.json',
    'https://router.local/repo.json',
    'https://service.internal/repo.json',
    'https://metadata/repo.json',
    'https://metadata.google.internal/repo.json',
    'https://127.0.0.1/repo.json',
    'https://10.1.2.3/repo.json',
    'https://172.16.0.1/repo.json',
    'https://192.168.1.2/repo.json',
    'https://169.254.1.1/repo.json',
    'https://[::1]/repo.json',
    'https://[fd00::1]/repo.json',
    'https://[::ffff:7f00:1]/repo.json',
    'https://[0:0:0:0:ffff:0:7f00:1]/repo.json',
    'https://[64:ff9b::7f00:1]/repo.json',
    'https://[2002:7f00:1::]/repo.json',
    'https://[2001:0:4136:e378:8000:63bf:3fff:fdd2]/repo.json',
    'https://[100::1]/repo.json',
  ];
  for (const url of denied) assert.equal(bridge.validateCustomRepoUrl(url).ok, false, url);
});

test('custom repository GitHub URL resolver and JSON payload validator', async () => {
  assert.deepEqual(bridge.parseGitHubRepoUrl('https://github.com/Kraptor123/Cs-GizliKeyif'), {
    kind: 'repo', owner: 'Kraptor123', repo: 'Cs-GizliKeyif', branch: null,
  });
  assert.deepEqual(bridge.parseGitHubRepoUrl('https://github.com/Kraptor123/Cs-GizliKeyif/blob/master/repo.json'), {
    kind: 'raw-file', owner: 'Kraptor123', repo: 'Cs-GizliKeyif', branch: 'master',
    rawUrl: 'https://raw.githubusercontent.com/Kraptor123/Cs-GizliKeyif/master/repo.json',
  });
  assert.equal(bridge.parseGitHubRepoUrl('https://github.com/settings/profile'), null);
  assert.equal(bridge.parseGitHubRepoUrl('https://raw.githubusercontent.com/a/b/main/repo.json'), null);

  const cs3Cands = bridge.buildCustomRepoCandidates('https://github.com/Kraptor123/Cs-GizliKeyif', 'cs3');
  assert.equal(cs3Cands[0], 'https://raw.githubusercontent.com/Kraptor123/Cs-GizliKeyif/main/repo.json');
  assert.equal(cs3Cands[1], 'https://raw.githubusercontent.com/Kraptor123/Cs-GizliKeyif/master/repo.json');
  assert.ok(cs3Cands.includes('https://raw.githubusercontent.com/Kraptor123/Cs-GizliKeyif/builds/plugins.json'));

  assert.equal(bridge.validateCustomRepoPayload('cs3', { name: 'Demo', pluginLists: ['https://x/plugins.json'] }).ok, true);
  assert.equal(bridge.validateCustomRepoPayload('cs3', [{ name: 'P1', url: 'https://x/p1.cs3' }]).ok, true);
  assert.equal(bridge.validateCustomRepoPayload('cs3', { foo: 'bar' }).ok, false);
  assert.equal(bridge.validateCustomRepoPayload('nuvio', { name: 'Nuv', scrapers: [] }).ok, true);
  assert.equal(bridge.validateCustomRepoPayload('nuvio', { foo: 'bar' }).ok, false);

  const mockFetch = async (url) => {
    if (url === 'https://raw.githubusercontent.com/Kraptor123/Cs-GizliKeyif/master/repo.json') {
      return {
        res: { ok: true, status: 200, text: async () => JSON.stringify({ name: 'Cs-GizliKeyif', pluginLists: ['https://raw.githubusercontent.com/Kraptor123/Cs-GizliKeyif/builds/plugins.json'] }) },
        finalUrl: url,
      };
    }
    if (url === 'https://example.com/page') {
      return { res: { ok: true, status: 200, text: async () => '<!DOCTYPE html><html></html>' }, finalUrl: url };
    }
    return { res: { ok: false, status: 404, text: async () => 'Not Found' }, finalUrl: url };
  };

  const okRes = await bridge.resolveAndVerifyCustomRepo('https://github.com/Kraptor123/Cs-GizliKeyif', 'cs3', { skipDns: true, fetchImpl: mockFetch });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.resolved, true);
  assert.equal(okRes.url, 'https://raw.githubusercontent.com/Kraptor123/Cs-GizliKeyif/master/repo.json');
  assert.equal(okRes.name, 'Cs-GizliKeyif');

  const htmlRes = await bridge.resolveAndVerifyCustomRepo('https://example.com/page', 'cs3', { skipDns: true, fetchImpl: mockFetch });
  assert.equal(htmlRes.ok, false);
  assert.match(htmlRes.error, /HTML/i);
});

test('custom repository health check classifies NSFW/non-VOD CS3 plugins and reports cs-host stats', async () => {
  assert.deepEqual(bridge.classifyCs3PluginForHost({ name: 'FilmModu', url: 'https://x/a.cs3', status: 1, tvTypes: ['Movie', 'TvSeries'] }), { compatible: true, reason: null });
  assert.deepEqual(bridge.classifyCs3PluginForHost({ name: '18EU', url: 'https://x/b.cs3', status: 1, tvTypes: ['NSFW'] }), { compatible: false, reason: 'nsfw' });
  assert.deepEqual(bridge.classifyCs3PluginForHost({ name: 'CanliTV', url: 'https://x/c.cs3', status: 1, tvTypes: ['Live'] }), { compatible: false, reason: 'nonVod' });
  assert.deepEqual(bridge.classifyCs3PluginForHost({ name: 'Dead', url: 'https://x/d.cs3', status: 0, tvTypes: ['Movie'] }), { compatible: false, reason: 'disabled' });

  const nsfwFetch = async (url) => {
    if (url.endsWith('/repo.json')) {
      return { res: { ok: true, status: 200, text: async () => JSON.stringify({ name: 'AdultRepo', pluginLists: ['https://raw.githubusercontent.com/u/r/builds/plugins.json'] }) }, finalUrl: url };
    }
    if (url.endsWith('/plugins.json')) {
      return { res: { ok: true, status: 200, text: async () => JSON.stringify([
        { name: '18EU', url: 'https://x/1.cs3', status: 1, tvTypes: ['NSFW'] },
        { name: '3XChina', url: 'https://x/2.cs3', status: 1, tvTypes: ['NSFW'] },
      ]) }, finalUrl: url };
    }
    return { res: { ok: false, status: 404, text: async () => 'Not Found' }, finalUrl: url };
  };
  const nsfwHealth = await bridge.checkCustomRepoHealth(
    { id: 'r1', type: 'cs3', url: 'https://raw.githubusercontent.com/u/r/master/repo.json' },
    { fetchImpl: nsfwFetch, csHostProviders: [] }
  );
  assert.equal(nsfwHealth.status, 'warn');
  assert.equal(nsfwHealth.total, 2);
  assert.equal(nsfwHealth.compatible, 0);
  assert.equal(nsfwHealth.skipReasons.nsfw, 2);
  assert.match(nsfwHealth.note, /Tür filtresi: 2/);

  const vodFetch = async (url) => {
    if (url.endsWith('/repo.json')) {
      return { res: { ok: true, status: 200, text: async () => JSON.stringify({ name: 'VodRepo', pluginLists: ['https://raw.githubusercontent.com/u/v/builds/plugins.json'] }) }, finalUrl: url };
    }
    return { res: { ok: true, status: 200, text: async () => JSON.stringify([
      { name: 'FilmHub', url: 'https://x/f.cs3', status: 1, tvTypes: ['Movie'] },
    ]) }, finalUrl: url };
  };
  const vodHealth = await bridge.checkCustomRepoHealth(
    { id: 'r2', type: 'cs3', url: 'https://raw.githubusercontent.com/u/v/master/repo.json' },
    { fetchImpl: vodFetch, csHostProviders: [{ plugin: 'FilmHub', repoUrl: 'https://raw.githubusercontent.com/u/v/master/repo.json', ok: 12, fail: 1 }] }
  );
  assert.equal(vodHealth.status, 'ok');
  assert.equal(vodHealth.compatible, 1);
  assert.equal(vodHealth.loaded, 1);
  assert.equal(vodHealth.okCount, 12);
  assert.equal(vodHealth.failCount, 1);

  const unrestrictedHealth = await bridge.checkCustomRepoHealth(
    { id: 'r3', type: 'cs3', url: 'https://raw.githubusercontent.com/u/r/master/repo.json', customCatalog: true },
    { fetchImpl: nsfwFetch, csHostProviders: [{ plugin: '18EU', repoUrl: 'https://raw.githubusercontent.com/u/r/master/repo.json', customCatalog: true, ok: 3, fail: 0 }] }
  );
  assert.equal(unrestrictedHealth.status, 'ok');
  assert.equal(unrestrictedHealth.compatible, 2);
  assert.equal(unrestrictedHealth.loaded, 1);

  const enc = bridge.encodeCustomCatId('DemoProv', 'https://example.com/item/123');
  assert.ok(enc.startsWith('cscat:'));
  assert.deepEqual(bridge.decodeCustomCatId(enc), { p: 'DemoProv', u: 'https://example.com/item/123' });
  assert.equal(bridge.decodeCustomCatId('invalid:123'), null);
});

test('IPv6 private classifier covers special, translated and transitional ranges', () => {
  const blocked = [
    '::', '::1', '::2', '::ffff:127.0.0.1', '::ffff:7f00:1',
    '0:0:0:0:ffff:0:7f00:1', 'fc00::1', 'fdff::1',
    'fe80::1', 'fec0::1', 'ff02::1', '64:ff9b::808:808', '64:ff9b:1::1',
    '2002:808:808::1', '2001:0:4136:e378:8000:63bf:3fff:fdd2', '100::1',
  ];
  for (const host of blocked) assert.equal(bridge.isPrivateOrLoopbackIpv6(host), true, host);
  for (const host of ['2606:4700:4700::1111', '2001:4860:4860::8888']) {
    assert.equal(bridge.isPrivateOrLoopbackIpv6(host), false, host);
  }
});

test('quality gate maps 4320p to the 2160p preference bucket', () => {
  assert.equal(bridge.isQualAllowed('4320p', { quals: ['2160p'] }), true);
  assert.equal(bridge.isQualAllowed('4320p', { quals: ['1080p'] }), false);
  assert.equal(bridge.qualBucket('4320p'), '2160p');
});

test('safeOrigin rejects spoofed, invalid and CRLF hosts', () => {
  const req = host => ({ headers: { host }, socket: { remoteAddress: '127.0.0.1' } });
  assert.equal(bridge.safeOrigin(req('media.example.com:8443')), 'http://media.example.com:8443');
  for (const host of ['evil.example.com' + String.fromCharCode(13, 10) + 'X-Evil: yes', 'bad host', 'https://example.com', '']) {
    assert.equal(bridge.safeOrigin(req(host)), 'http://127.0.0.1:17410', host);
  }
});

test('admin same-origin comparison normalizes default ports and rejects a different port', () => {
  const req = (host, origin) => ({
    headers: { host, origin },
    method: 'GET',
    socket: { remoteAddress: '127.0.0.1' },
  });
  assert.equal(bridge.isSameOriginAdminRequest(req('localhost', 'http://localhost:80')), true);
  assert.equal(bridge.isSameOriginAdminRequest(req('localhost:8080', 'http://localhost:8081')), false);
  assert.equal(bridge.isSameOriginAdminRequest(req('127.0.0.1:8080', 'http://127.0.0.1:8080')), true);
});

test('getLocalSelfOrigin canonicalizes wildcard and brackets IPv6 binds', () => {
  const script = [
    "process.env.LANETTIRR_NO_AUTOSTART='1';",
    "const Module=require('node:module'), path=require('node:path');",
    "try{require.resolve('cheerio',{paths:[path.resolve('mega-bridge')]})}catch{const old=Module._load;Module._load=function(n,p,m){if(n==='cheerio')return {};return old.call(this,n,p,m)}}",
    "process.env.NUVIO_DATA_DIR=process.env.TEST_DATA_DIR;",
    "const b=require('./mega-bridge/index.js');console.log(b.getLocalSelfOrigin());",
  ].join('');
  for (const [host, expected] of [
    ['0.0.0.0', 'http://127.0.0.1:17410'],
    ['::', 'http://127.0.0.1:17410'],
    ['2001:db8::1', 'http://[2001:db8::1]:17410'],
  ]) {
    const result = spawnSync(process.execPath, ['-e', script], {
      cwd: path.resolve('.'),
      encoding: 'utf8',
      env: { ...process.env, MEGA_HOST: host, TEST_DATA_DIR: path.join(tempRoot, 'child-' + host.replace(/[^a-z0-9]/gi, '_')) },
      timeout: 5000,
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), expected);
  }
});

test('parseId returns valid series fields and nulls for malformed seasons or episodes', () => {
  assert.deepEqual(bridge.parseId('series', 'tmdb:123:2:7'), {
    tmdbId: '123', mediaType: 'tv', season: 2, episode: 7,
  });
  const malformed = bridge.parseId('series', 'tmdb:123');
  assert.equal(malformed.season, null);
  assert.equal(malformed.episode, null);
  assert.equal(Number.isNaN(malformed.season), false);
  assert.equal(Number.isNaN(malformed.episode), false);
});

test('setHlsAttr preserves commas inside quoted attribute values', () => {
  const line = '#EXT-X-KEY:METHOD=AES-128,URI="https://host/key,a?x=1,y=2",IV=0x01';
  const out = bridge.setHlsAttr(line, 'IV', '0x02');
  assert.match(out, /METHOD=AES-128/);
  assert.match(out, /URI="https:\/\/host\/key,a\?x=1,y=2"/);
  assert.match(out, /IV=0x02/);
});

test('loadProvider isolates untrusted code in QuickJS WASM sandbox and blocks VM escapes', async () => {
  const safeProvider = bridge.loadProvider(
    'async function getStreams(tmdbId, mediaType) { return [{ name: "Safe", url: "https://example.com/" + tmdbId + ".m3u8" }]; } module.exports = { getStreams };',
    'qjs-safe'
  );
  assert.equal(safeProvider._sandbox, 'quickjs-wasm');
  const streams = await safeProvider.getStreams('12345', 'movie', null, null, { timeoutMs: 8000 });
  assert.equal(Array.isArray(streams), true);
  assert.equal(streams.length, 1);
  assert.equal(streams[0].url, 'https://example.com/12345.m3u8');

  const escapeAttempt = bridge.loadProvider(
    'async function getStreams() { try { var p = Buffer.constructor.constructor("return process")(); return [{ name: "ESCAPED", url: String(p && p.pid) }]; } catch (e) { return []; } } module.exports = { getStreams };',
    'qjs-escape'
  );
  const escaped = await escapeAttempt.getStreams('12345', 'movie', null, null, { timeoutMs: 8000 });
  assert.deepEqual(escaped, []);
});

test('CRYPTOJS_SHIM AES roundtrips supported key lengths when exported', t => {
  const shim = bridge.CRYPTOJS_SHIM;
  if (!shim?.AES) return t.skip('CRYPTOJS_SHIM is private in this module');
  for (const length of [16, 24, 32]) {
    const key = Buffer.alloc(length, 0x2a);
    const iv = Buffer.alloc(16, 0x11);
    const message = 'offline AES shim test';
    const encrypted = shim.AES.encrypt(message, key, { iv }).toString();
    const decrypted = shim.enc.Utf8.stringify(shim.AES.decrypt(encrypted, key, { iv }));
    assert.equal(decrypted, message);
  }
});

test('mega-bridge HTTP health and hub error paths return without ReferenceError 500s', async () => {
  const health = await request('/health');
  assert.equal(health.status, 200);
  const response = await request('/nuvio-repo/hub/tr?mediaType=series');
  assert.notEqual(response.status, 500);
  assert.doesNotMatch(response.body, /ReferenceError|stType is not defined|mediaKey is not defined/);
});

test('admin update endpoints reject malformed JSON and missing boolean fields', async () => {
  const before = JSON.parse((await request('/api/update/status')).body).autoUpdate;
  const invalidAuto = await request('/api/update/auto', 'POST', '{');
  assert.equal(invalidAuto.status, 400);
  for (const body of ['{}', '{"enabled":"true"}', 'null']) {
    const response = await request('/api/update/auto', 'POST', body);
    assert.equal(response.status, 400, body);
  }
  const invalidStart = await request('/api/update/start', 'POST', '{');
  assert.equal(invalidStart.status, 400);
  assert.equal(JSON.parse((await request('/api/update/status')).body).autoUpdate, before);
});

test('blacklist add and remove reject JSON null instead of throwing', async () => {
  for (const route of ['/api/blacklist/add', '/api/blacklist/remove']) {
    const response = await request(route, 'POST', 'null');
    assert.equal(response.status, 400, route);
    assert.doesNotMatch(response.body, /TypeError|Cannot read properties/);
  }
});

test('admin mux status route matches with a query string', async () => {
  const response = await request('/api/mux/status?foo=1');
  assert.equal(response.status, 200);
  assert.equal(JSON.parse(response.body).ok, true);
});

test('backup import accepts an inline payload larger than 300 KB in isolated data storage', async () => {
  const body = JSON.stringify({
    format: 'lanettirr-backup-v1',
    customM3u: [{ name: 'large-inline', content: '#EXTM3U\\n' + 'x'.repeat(310 * 1024) }],
  });
  assert.ok(Buffer.byteLength(body) > 300 * 1024);
  const response = await request('/api/backup/import', 'POST', body);
  assert.notEqual(response.status, 413);
  assert.equal(response.status, 200, response.body);
  assert.equal(JSON.parse(response.body).ok, true);
  assert.ok(stubOrigin.startsWith('http://127.0.0.1:'));
});

test('parseSelfProxyUrl validates signed local /p/ URLs and rejects tampered tokens', () => {
  const localOrigin = bridge.getLocalSelfOrigin();
  const signed = bridge.proxyUrl(localOrigin, 'https://93.184.216.34/video.m3u8', { Referer: 'https://example.com' });
  const parsed = bridge.parseSelfProxyUrl(signed);
  assert.ok(parsed);
  assert.equal(parsed.u, 'https://93.184.216.34/video.m3u8');
  assert.equal(bridge.parseSelfProxyUrl(signed.replace('/p/', '/p/tampered')), null);
  assert.equal(bridge.parseSelfProxyUrl('http://127.0.0.1:1/p/fake/s.m3u8'), null);
});

test('collectAudioLangCodes does not classify Turkish Sub streams as Turkish audio and preserves Original label in Mix Hub', () => {
  const subOnlyTr = {
    name: 'BigBullApp Premium',
    title: '2160p · Turkish Sub · H.264 · AAC · 16 Mbps',
    url: 'https://93.184.216.34/bigbull/master.m3u8',
    _hubLang: 'tr',
    _audioLangs: [],
    _subLangs: ['tr'],
  };
  const dubTr = {
    name: 'DiziFilmIzle',
    title: '1080p · Turkish · H.264 · AAC · Dual Audio',
    url: 'https://93.184.216.34/dizi/master.m3u8',
    _hubLang: 'tr',
    _audioLangs: [],
  };
  assert.deepEqual(bridge.collectAudioLangCodes(subOnlyTr, 'tr'), []);
  assert.deepEqual(bridge.collectAudioLangCodes(dubTr, 'tr'), ['tr']);

  const merged = bridge.buildMergedStreamEntry(
    subOnlyTr,
    [{ langCode: 'tr', primary: dubTr, fallbacks: [] }],
    'tr',
    'series:tt16358384:1:5',
    { langs: ['en', 'tr'], mixSync: false },
    []
  );
  assert.equal(merged._isMergedMux, true);
  assert.equal(merged._mergedTitle, 'BigBullApp Premium + DiziFilmIzle');
  assert.ok(merged._audioLangs.includes('tr'));
});

test('episode tag, duration compatibility, consensus filtering, and originalLang audio inference prevent wrong-episode mixes and redundant donors', () => {
  // 1. Subtitled TR-hub stream on English show infers original audio language ("en") so Mix Hub merges 2 sources instead of 3
  const bigBull = {
    name: '2160p · Turkish Sub · BigBullApp Premium',
    title: 'BigBullApp Premium',
    url: 'https://cdn.example.com/bigbull/master.m3u8',
    _hubLang: 'tr',
    _origLang: 'en',
    _subLangs: ['tr'],
    _audioLangs: [],
    _durationSec: 2187,
    _latencyMs: 120,
  };
  assert.equal(bridge.hasHubLangDub(bigBull, 'tr'), false);
  assert.deepEqual(bridge.collectAudioLangCodes(bigBull, 'tr'), ['en']);

  // 2. Explicit wrong episode tags are rejected while matching/multi-episode tags pass
  assert.equal(bridge.hasWrongEpisodeTag({ name: 'Tulsa.King.S01E01.2160p.mkv', url: 'https://x.test/a.mp4' }, 1, 5), true);
  assert.equal(bridge.hasWrongEpisodeTag({ name: 'Movy', url: 'https://x.test/tulsa-king-1x01.mp4' }, 1, 5), true);
  assert.equal(bridge.hasWrongEpisodeTag({ name: '1. Sezon 3. Bölüm', url: 'https://x.test/v.m3u8' }, 1, 5), true);
  assert.equal(bridge.hasWrongEpisodeTag({ name: 'Tulsa.King.S01E05.1080p', url: 'https://x.test/v.m3u8' }, 1, 5), false);
  assert.equal(bridge.hasWrongEpisodeTag({ name: 'Tulsa.King.S01E01-E08', url: 'https://x.test/v.m3u8' }, 1, 5), false);
  assert.equal(bridge.hasWrongEpisodeTag({ name: '1920x1080 H.264', url: 'https://x.test/v.m3u8' }, 1, 5), false);

  // 3. HLS #EXTINF duration parser
  assert.equal(bridge.sumHlsExtinfDuration('#EXTM3U\n#EXTINF:10.0,\na.ts\n#EXTINF:12.5,\nb.ts\n#EXTINF:15.0,\nc.ts\n'), 38);
  assert.equal(bridge.sumHlsExtinfDuration('#EXTM3U\n#EXTINF:4.0,\na.ts\n'), null);

  // 4. PAL-aware duration compatibility & Tulsa King S1E5 scenario (expected 37m = 2220s)
  assert.equal(bridge.durationsCompatible(2187, 2080), true);   // BigBullApp NTSC vs Toki PAL 25fps
  assert.equal(bridge.durationsCompatible(2187, 2174), true);   // BigBullApp vs ArrowTV
  assert.equal(bridge.durationsCompatible(2187, 2375), false);  // BigBullApp vs DiziFilmIzle (wrong ep)
  assert.equal(bridge.durationsCompatible(2187, 2501), false);  // BigBullApp vs Movy (S1E1)

  const cands = [
    bigBull,
    { name: '1080p · English · ArrowTV', url: 'https://cdn.example.com/arrow.m3u8', _hubLang: 'en', _durationSec: 2174, _latencyMs: 140 },
    { name: '720p · English · CastleTV', url: 'https://cdn.example.com/castle.m3u8', _hubLang: 'en', _durationSec: 2174, _latencyMs: 150 },
    { name: '720p · Turkish Dub · Toki', url: 'https://cdn.example.com/toki.m3u8', _hubLang: 'tr', _durationSec: 2080, _latencyMs: 160 },
    { name: '1080p · Turkish Dub · DiziFilmIzle', url: 'https://cdn.example.com/dfi.m3u8', _hubLang: 'tr', _durationSec: 2375, _latencyMs: 130 },
    { name: '2160p · English · Movy', url: 'https://cdn.example.com/movy.mp4', _hubLang: 'en', _durationSec: 2501, _latencyMs: 110 },
  ];
  bridge.annotateDurationMismatches(cands, 2220, true);
  assert.equal(cands[0]._durationMismatch, false); // BigBullApp
  assert.equal(cands[1]._durationMismatch, false); // ArrowTV
  assert.equal(cands[2]._durationMismatch, false); // CastleTV
  assert.equal(cands[3]._durationMismatch, false); // Toki (PAL 25fps)
  assert.equal(cands[4]._durationMismatch, true);  // DiziFilmIzle (wrong ep)
  assert.equal(cands[5]._durationMismatch, true);  // Movy (wrong ep)

  // 5. pickAudioDonorsForLang excludes mismatched TR dub (DiziFilmIzle) and selects compatible Toki
  const trDonors = bridge.pickAudioDonorsForLang([cands[4], cands[3]], 'tr', bigBull.url, null, bigBull);
  assert.equal(trDonors.length, 1);
  assert.match(trDonors[0].name, /Toki/);
});

test('PROXY_HMAC_KEY persists across restarts so restored mux/proxy tokens stay valid', async () => {
  const keyFile = path.join(tempRoot, 'data', '.proxy-hmac-key');
  const hexKey = (await fs.readFile(keyFile, 'utf8')).trim();
  assert.match(hexKey, /^[0-9a-f]{64}$/i);

  const signedUrl = bridge.proxyUrl('http://127.0.0.1:17410', 'https://cdn.example.com/ep6.m3u8', { Referer: 'https://cdn.example.com/' }, 's.m3u8');
  const m = signedUrl.match(/\/p\/([^/]+)\//);
  assert.ok(m && m[1]);

  const probeCode = [
    "process.env.LANETTIRR_NO_AUTOSTART='1';",
    "const Module=require('node:module'), path=require('node:path');",
    "try{require.resolve('cheerio',{paths:[path.resolve('mega-bridge')]})}catch{const old=Module._load;Module._load=function(n,p,m){if(n==='cheerio')return {};return old.call(this,n,p,m)}}",
    'const b = require("./mega-bridge/index.js");',
    'const spec = b.verifyProxyToken(process.env.TEST_PROXY_TOKEN);',
    'console.log(JSON.stringify(spec));',
  ].join('');
  const res = spawnSync(process.execPath, ['-e', probeCode], {
    cwd: path.resolve('.'),
    env: { ...process.env, NUVIO_DATA_DIR: path.join(tempRoot, 'data'), TEST_PROXY_TOKEN: m[1] },
    encoding: 'utf8',
    timeout: 5000,
  });
  assert.equal(res.status, 0, res.stderr);
  const parsed = JSON.parse(String(res.stdout || '').trim());
  assert.equal(parsed?.u, 'https://cdn.example.com/ep6.m3u8');
});

test('mixOnly skips individual language hubs on /nuvio-repo/hub/* and bare /nuvio-repo/manifest.json uses saved config', async () => {
  const prevSaved = JSON.parse((await request('/api/saved-config')).body).cfg || '';
  try {
    const saveRes = await request('/api/save-config', 'POST', JSON.stringify({
      cfg: 'langs=en,tr&mix=1&mixm=mixhub&mixonly=1',
    }));
    assert.equal(saveRes.status, 200);

    // Both /saved/nuvio-repo/manifest.json and bare /nuvio-repo/manifest.json reflect saved mixonly=1
    for (const manifestPath of ['/saved/nuvio-repo/manifest.json', '/nuvio-repo/manifest.json']) {
      const mRes = await request(manifestPath);
      assert.equal(mRes.status, 200);
      const ids = JSON.parse(mRes.body).scrapers.map(s => s.id);
      assert.ok(ids.includes('hub_mix'), manifestPath + ' should include hub_mix');
      assert.ok(!ids.includes('hub_en'), manifestPath + ' should omit hub_en when mixonly=1');
      assert.ok(!ids.includes('hub_tr'), manifestPath + ' should omit hub_tr when mixonly=1');
    }

    // Explicit /c/<cfg> URL still uses URL-baked config independently of saved-config.json
    const bakedRes = await request('/c/langs=en,tr&mix=1&mixm=mixhub/nuvio-repo/manifest.json');
    assert.equal(bakedRes.status, 200);
    const bakedIds = JSON.parse(bakedRes.body).scrapers.map(s => s.id);
    assert.ok(bakedIds.includes('hub_mix') && bakedIds.includes('hub_en') && bakedIds.includes('hub_tr'));

    // Cached Nuvio scrapers hitting /hub/en or /hub/tr return [] immediately when mixonly=1 is enabled
    for (const hubPath of [
      '/saved/nuvio-repo/hub/en?tmdbId=66732&mediaType=tv&season=1&episode=1',
      '/saved/nuvio-repo/hub/tr?tmdbId=66732&mediaType=tv&season=1&episode=1',
      '/nuvio-repo/hub/en?tmdbId=1300968&mediaType=movie',
      '/nuvio-repo/hub/tr?tmdbId=1300968&mediaType=movie',
      '/c/langs=en,tr&mix=1&mixm=mixhub&mixonly=1/nuvio-repo/hub/en?tmdbId=1300968&mediaType=movie',
    ]) {
      const t0 = Date.now();
      const hRes = await request(hubPath);
      assert.equal(hRes.status, 200, hubPath);
      assert.deepEqual(JSON.parse(hRes.body), [], hubPath + ' must skip individual hub when mixonly=1');
      assert.ok(Date.now() - t0 < 2000, hubPath + ' should return immediately without scraping');
    }

    // Disabled language hub and disabled Mix Hub also return [] immediately
    const disabledLangRes = await request('/c/langs=tr&mix=0/nuvio-repo/hub/en?tmdbId=1300968&mediaType=movie');
    assert.equal(disabledLangRes.status, 200);
    assert.deepEqual(JSON.parse(disabledLangRes.body), []);

    const disabledMixRes = await request('/c/langs=en,tr&mix=0/nuvio-repo/hub/mix?tmdbId=1300968&mediaType=movie');
    assert.equal(disabledMixRes.status, 200);
    assert.deepEqual(JSON.parse(disabledMixRes.body), []);

    const hubModeMixRes = await request('/c/langs=en,tr&mix=1&mixm=hub/nuvio-repo/hub/mix?tmdbId=1300968&mediaType=movie');
    assert.equal(hubModeMixRes.status, 200);
    assert.deepEqual(JSON.parse(hubModeMixRes.body), []);
  } finally {
    await request('/api/save-config', 'POST', JSON.stringify({ cfg: prevSaved }));
  }
});

test('catalog-only Stremio endpoint serves catalogs + Live TV without tt/tmdb VOD stream dupes', async () => {
  const prevSaved = JSON.parse((await request('/api/saved-config')).body).cfg || '';
  try {
    const saveRes = await request('/api/save-config', 'POST', JSON.stringify({
      cfg: 'langs=en,tr&trcat=1&ltv=1',
    }));
    assert.equal(saveRes.status, 200);

    for (const p of ['/saved/catalogs/manifest.json', '/c/langs=en,tr&trcat=1/catalogs/manifest.json', '/saved/manifest.json?catalogonly=1']) {
      const mRes = await request(p);
      assert.equal(mRes.status, 200, p);
      const man = JSON.parse(mRes.body);
      assert.equal(man.id, 'community.lanettirr.en_tr.catalogs', p);
      assert.deepEqual(man.idPrefixes, ['tt', 'tmdb:', 'ltv:'], p);
      const streamResObj = man.resources.find(r => typeof r === 'object' && r.name === 'stream');
      assert.deepEqual(streamResObj, { name: 'stream', types: ['tv'], idPrefixes: ['ltv:'] }, p);
      const metaResObj = man.resources.find(r => typeof r === 'object' && r.name === 'meta');
      assert.deepEqual(metaResObj.idPrefixes, ['tt', 'tmdb:', 'ltv:'], p);
      assert.ok(man.catalogs.some(c => c.id === 'lanettirr_cat_en_trending_movie'), p);
      assert.ok(man.catalogs.some(c => c.id === 'lanettirr_tv_tr'), p);
    }

    const noLiveRes = await request('/c/langs=tr&trcat=1&ltv=0/catalogs/manifest.json');
    assert.equal(noLiveRes.status, 200);
    const noLiveMan = JSON.parse(noLiveRes.body);
    assert.deepEqual(noLiveMan.idPrefixes, ['tt', 'tmdb:']);
    assert.ok(!noLiveMan.resources.some(r => (typeof r === 'object' ? r.name : r) === 'stream'));
    assert.ok(noLiveMan.resources.some(r => typeof r === 'object' && r.name === 'meta' && r.idPrefixes.includes('tt')));
    assert.deepEqual(noLiveMan.types, ['movie', 'series']);
    assert.ok(noLiveMan.catalogs.some(c => c.id === 'lanettirr_cat_tr_trending_movie'));

    for (const sPath of ['/saved/catalogs/stream/movie/tt1877830.json', '/saved/catalogs/stream/series/tt0944947:1:1.json', '/saved/stream/movie/tt1877830.json?catalogonly=1']) {
      const sRes = await request(sPath);
      assert.equal(sRes.status, 200, sPath);
      assert.deepEqual(JSON.parse(sRes.body), { streams: [] }, sPath);
    }

    const ltvStreamRes = await request('/saved/catalogs/stream/tv/ltv:tr:dmax.json');
    assert.equal(ltvStreamRes.status, 200);
    const ltvBody = JSON.parse(ltvStreamRes.body);
    assert.ok(Array.isArray(ltvBody.streams) && ltvBody.streams.length > 0);

    const ltvCatRes = await request('/saved/catalogs/catalog/tv/lanettirr_tv_tr/search=dmax.json');
    assert.equal(ltvCatRes.status, 200);
    const ltvCatBody = JSON.parse(ltvCatRes.body);
    assert.ok(ltvCatBody.metas.some(m => m.id === 'ltv:tr:dmax'));

    const encMetaRes = await request('/saved/catalogs/meta/tv/ltv%3Atr%3Atv8.json');
    assert.equal(encMetaRes.status, 200);
    const encMetaBody = JSON.parse(encMetaRes.body);
    assert.equal(encMetaBody.meta?.id, 'ltv:tr:tv8');
    assert.equal(encMetaBody.meta?.name, 'TV8');

    const encStreamRes = await request('/saved/catalogs/stream/tv/ltv%3Atr%3Atv8.json');
    assert.equal(encStreamRes.status, 200);
    const encStreamBody = JSON.parse(encStreamRes.body);
    assert.ok(Array.isArray(encStreamBody.streams) && encStreamBody.streams.length > 0);
    assert.match(String(encStreamBody.streams[0].url || ''), /\/p\/[^/]+\/s\.m3u8$/);

    const nuvioMan = JSON.parse((await request('/saved/nuvio-repo/manifest.json')).body);
    assert.ok(!nuvioMan.scrapers.some(s => s.id === 'hub_livetv' || s.id === 'hub_trcat'));
    const staleLtvStream = JSON.parse((await request('/saved/nuvio-repo/livetv/stream?id=' + encodeURIComponent('ltv:tr:atv'))).body);
    assert.deepEqual(staleLtvStream, { streams: [] });
    const hubLtvSkip = JSON.parse((await request('/saved/nuvio-repo/hub/en?tmdbId=' + encodeURIComponent('ltv:tr:dmax') + '&mediaType=tv')).body);
    assert.deepEqual(hubLtvSkip, []);
  } finally {
    await request('/api/save-config', 'POST', JSON.stringify({ cfg: prevSaved }));
  }
});

test('CS3 endpoints expose Live TV provider metadata, home, search, meta, streams and respect config flags', async () => {
  const prevSaved = JSON.parse((await request('/api/saved-config')).body).cfg || '';
  try {
    const saveRes = await request('/api/save-config', 'POST', JSON.stringify({
      cfg: 'langs=tr&trcat=1&ltv=1',
    }));
    assert.equal(saveRes.status, 200);

    const pluginsRes = await request('/saved/cs3/plugins.json');
    assert.equal(pluginsRes.status, 200);
    const plugins = JSON.parse(pluginsRes.body);
    assert.ok(Array.isArray(plugins) && plugins.length === 1);
    assert.ok(plugins[0].tvTypes.includes('Live'));
    assert.ok(plugins[0].fileSize > 1000);

    const ltvHomeRes = await request('/saved/cs3/livetv/home?page=1');
    assert.equal(ltvHomeRes.status, 200);
    const ltvHome = JSON.parse(ltvHomeRes.body);
    assert.equal(ltvHome.enabled, true);
    assert.ok(Array.isArray(ltvHome.lists) && ltvHome.lists.length > 0);
    assert.ok(ltvHome.lists.some(l => l.items.some(i => i.id === 'ltv:tr:tv8')));

    const ltvSearchRes = await request('/saved/cs3/livetv/search?q=tv8');
    assert.equal(ltvSearchRes.status, 200);
    const ltvSearch = JSON.parse(ltvSearchRes.body);
    assert.ok(ltvSearch.items.some(i => i.id === 'ltv:tr:tv8'));

    const ltvMetaRes = await request('/saved/cs3/livetv/meta?id=' + encodeURIComponent('ltv:tr:tv8'));
    assert.equal(ltvMetaRes.status, 200);
    const ltvMeta = JSON.parse(ltvMetaRes.body);
    assert.equal(ltvMeta.meta?.id, 'ltv:tr:tv8');

    const ltvStreamsRes = await request('/saved/cs3/livetv/streams?id=' + encodeURIComponent('ltv:tr:tv8'));
    assert.equal(ltvStreamsRes.status, 200);
    const ltvStreams = JSON.parse(ltvStreamsRes.body);
    assert.ok(Array.isArray(ltvStreams.streams) && ltvStreams.streams.length > 0);
    assert.equal(ltvStreams.streams[0].type, 'M3U8');

    const disabledHome = JSON.parse((await request('/c/langs=tr&trcat=0&ltv=0/cs3/home?page=1')).body);
    assert.equal(disabledHome.enabled, false);
    assert.deepEqual(disabledHome.lists, []);

    const disabledLtv = JSON.parse((await request('/c/langs=tr&trcat=0&ltv=0/cs3/livetv/home?page=1')).body);
    assert.equal(disabledLtv.enabled, false);
    assert.deepEqual(disabledLtv.lists, []);
  } finally {
    await request('/api/save-config', 'POST', JSON.stringify({ cfg: prevSaved }));
  }
});

test('Live TV category filter (ltvcats), per-language/channel offLtv, and UI channel index work cleanly', async () => {
  const { createLiveTvManager } = require('../mega-bridge/livetv');
  const ltv = createLiveTvManager({ dataDir: path.join(process.cwd(), 'mega-bridge', 'data') });
  const idx = ltv.getUiChannelIndex();
  assert.ok(Object.keys(idx.byLang).length >= 10);
  assert.ok(Object.keys(idx.playlistCounts).length >= 20);

  const defs = ltv.getCatalogDefs(['tr', 'en'], { tr: { name: 'Turkish' }, en: { name: 'English' } }, { offLtv: ['en'], ltvCats: ['News'] });
  assert.deepEqual(defs.map(d => d.id), ['lanettirr_tv_tr']);
  assert.deepEqual(defs[0].extra[0].options, ['News']);

  const blockedLang = await ltv.getCatalogMetas('lanettirr_tv_en', { offLtv: ['en'] });
  assert.deepEqual(blockedLang.metas, []);

  const filteredTr = await ltv.getCatalogMetas('lanettirr_tv_tr', { offLtv: ['tr:tv8'], ltvCats: ['National'] });
  assert.ok(filteredTr.metas.length > 0);
  assert.ok(!filteredTr.metas.some(m => m.id === 'ltv:tr:tv8'));

  const cfgMan = await request('/c/langs=tr,en&ltvcats=News&offltv=en/catalogs/manifest.json');
  assert.equal(cfgMan.status, 200);
  const parsed = JSON.parse(cfgMan.body);
  const ltvCats = (parsed.catalogs || []).filter(c => String(c.id).startsWith('lanettirr_tv_') && !String(c.id).startsWith('lanettirr_tv_m3u_'));
  assert.deepEqual(ltvCats.map(c => c.id), ['lanettirr_tv_tr', 'lanettirr_tv_kt_tr', 'lanettirr_tv_kt_en']);
  assert.deepEqual(ltvCats[0].extra[0].options, ['News']);
  assert.deepEqual(ltvCats[1].extra[0].options, ['Kick', 'Twitch']);

  const noKtMan = await request('/c/langs=tr&kt=0/catalogs/manifest.json');
  assert.equal(noKtMan.status, 200);
  const noKtParsed = JSON.parse(noKtMan.body);
  assert.ok(!(noKtParsed.catalogs || []).some(c => String(c.id || '').startsWith('lanettirr_tv_kt')));
});

test('rewritePlaylist tags HLS subtitle playlists as sub.m3u8/s.vtt and propagates failover fb to video/audio children', () => {
  const fb = { pid: 'p_test_1', slot: 0, p: 'DiziSol' };
  const master = [
    '#EXTM3U',
    '#EXT-X-VERSION:3',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",LANGUAGE="tur",NAME="Turkish",DEFAULT=YES,URI="https://worker.example/m3u8?a=1"',
    '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",LANGUAGE="tr",NAME="Türkçe",DEFAULT=YES,URI="https://worker.example/sub-playlist?lang=tr"',
    '#EXT-X-STREAM-INF:BANDWIDTH=4096000,RESOLUTION=1920x1080,AUDIO="audio",SUBTITLES="subs"',
    'https://worker.example/m3u8?v=1080',
  ].join('\n');
  const outMaster = bridge.rewritePlaylist(master, 'https://worker.example/play', { Referer: 'https://dizisol.com/' }, 'http://127.0.0.1:17410', 'tr', { fb });
  const audUri = (outMaster.match(/TYPE=AUDIO[^\n]*URI="([^"]+)"/) || [])[1];
  const subUri = (outMaster.match(/TYPE=SUBTITLES[^\n]*URI="([^"]+)"/) || [])[1];
  const vidUri = outMaster.split(/\r?\n/).find(l => l && !l.startsWith('#'));
  assert.ok(audUri && audUri.endsWith('/s.m3u8'));
  assert.ok(subUri && subUri.endsWith('/sub.m3u8'));
  assert.ok(vidUri && vidUri.endsWith('/s.m3u8'));
  const audSpec = bridge.verifyProxyToken(audUri.split('/p/')[1].split('/')[0]);
  const subSpec = bridge.verifyProxyToken(subUri.split('/p/')[1].split('/')[0]);
  const vidSpec = bridge.verifyProxyToken(vidUri.split('/p/')[1].split('/')[0]);
  assert.deepEqual(audSpec.fb, fb);
  assert.deepEqual(vidSpec.fb, fb);
  assert.equal(subSpec.fb, undefined);

  const subPl = '#EXTM3U\n#EXT-X-TARGETDURATION:7200\n#EXTINF:7200.0,\nhttps://worker.example/sub?id=123&lang=tr';
  const outSub = bridge.rewritePlaylist(subPl, 'https://worker.example/sub-playlist?lang=tr', {}, 'http://127.0.0.1:17410', 'tr', { isSubPlaylist: true });
  const subSeg = outSub.split(/\r?\n/).find(l => l && !l.startsWith('#'));
  assert.ok(subSeg && subSeg.endsWith('/s.vtt'), 'extensionless subtitle segment must use /s.vtt, got: ' + subSeg);

  // Hostname containing 'sub.' must NOT trigger subtitle mode for normal video playlists
  const vidPl = '#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:4.0,\nhttps://sub.cdn.example/seg0';
  const outVid = bridge.rewritePlaylist(vidPl, 'https://sub.cdn.example/video/1080p.m3u8', {}, 'http://127.0.0.1:17410', 'tr', { fb });
  const vidSeg = outVid.split(/\r?\n/).find(l => l && !l.startsWith('#'));
  assert.ok(vidSeg && vidSeg.endsWith('/s.ts'), 'video segment must remain /s.ts, got: ' + vidSeg);
  const vidSegSpec = bridge.verifyProxyToken(vidSeg.split('/p/')[1].split('/')[0]);
  assert.deepEqual(vidSegSpec.fb, { ...fb, seg: 1 });
});

test('extractHtmlRedirectMediaUrl unwraps HubCloud dl.php ?link= targets and rejects unsafe or same-host links', () => {
  const direct = 'https://video-downloads.googleusercontent.com/ADGPM2test_4k_mkv';
  const wrapped = 'https://cryptonewz.online/dl.php?link=' + encodeURIComponent(direct);
  assert.equal(bridge.extractHtmlRedirectMediaUrl(wrapped), direct);
  assert.equal(bridge.extractHtmlRedirectMediaUrl('https://cryptonewz.online/dl.php?link=https://cryptonewz.online/other.mkv'), null);
  assert.equal(bridge.extractHtmlRedirectMediaUrl('https://cryptonewz.online/dl.php?link=https://example.com/page.html'), null);
  assert.equal(bridge.extractHtmlRedirectMediaUrl('https://cryptonewz.online/dl.php?link=javascript:alert(1)'), null);
});

test('Tier-1 EN providers stay ahead of untried generic providers after 1-2 empty runs and hasHubLangDub preserves original-language EN subs', () => {
  const p4k = { meta: { id: '4khdhub', name: '4KHDHub' } };
  const pGeneric = { meta: { id: 'random-untried-site', name: 'RandomUntried' } };
  bridge.recordProviderPerf('4khdhub', 0, 4200);
  bridge.recordProviderPerf('4khdhub', 0, 4300);
  assert.ok(
    bridge.providerPriorityScore(p4k) < bridge.providerPriorityScore(pGeneric),
    '4khdhub must remain prioritized over untried generic providers after 2 empty runs'
  );

  const enWithSub = {
    name: '2160p · English · RIVO',
    title: 'The Matrix (1999) 2160p English Sub',
    _origLang: 'en',
    _subLangs: ['en'],
  };
  assert.equal(bridge.hasHubLangDub(enWithSub, 'en'), true);
  assert.equal(bridge.hasHubLangDub({ name: '1080p · Turkish Sub · DiziBox', title: 'Turkish Sub', _origLang: 'en', _subLangs: ['tr'] }, 'tr'), false);
});

test('Tier-0 4K EN providers beat slower Tier-1 providers on cold scan', () => {
  const s4k = bridge.providerPriorityScore({ meta: { id: '4khdhub', name: '4KHDHub' } });
  const sMn = bridge.providerPriorityScore({ meta: { id: 'movienerds', name: 'MovieNerds' } });
  const sMm = bridge.providerPriorityScore({ meta: { id: 'multimovies', name: 'MultiMovies' } });
  const sGen = bridge.providerPriorityScore({ meta: { id: 'untested-generic-site', name: 'UntestedGeneric' } });
  assert.ok(sMn < sMm, 'Tier-0 4K providers should precede slower Tier-1 providers');
  assert.ok(s4k < sGen, '4khdhub should remain ahead of generic untried providers');
  assert.ok(sMm < sGen, 'Tier-1 providers should precede generic untried providers');
});

test('framextv is prioritized as Tier-0 4K EN and native Turkish survives dubOnly while 206 Content-Length does not fake bitrate', () => {
  const pFrame = { meta: { id: 'framextv', name: 'FrameXTV' } };
  const pMm = { meta: { id: 'multimovies', name: 'MultiMovies' } };
  assert.equal(bridge.isColdTier04kEn(pFrame), true);
  assert.ok(bridge.providerPriorityScore(pFrame) < bridge.providerPriorityScore(pMm));

  assert.equal(
    bridge.hasHubLangDub({ name: '1080p · Turkish · DiziPal', title: 'Esref Tek S01E01', _origLang: 'tr' }, 'tr'),
    true
  );

  const mkRes = (status, hdrs) => ({
    status,
    headers: { get: (k) => hdrs[String(k).toLowerCase()] ?? null },
  });
  assert.equal(bridge.sizeFromHeaders(mkRes(206, { 'content-length': '65536' })), null);
  assert.equal(bridge.sizeFromHeaders(mkRes(206, { 'content-range': 'bytes 0-65535/*', 'content-length': '65536' })), null);
  assert.equal(bridge.sizeFromHeaders(mkRes(206, { 'content-range': 'bytes 0-65535/4200000', 'content-length': '65536' })), 4200000);
  assert.equal(bridge.sizeFromHeaders(mkRes(200, { 'content-length': '4200000' })), 4200000);
});

test('GET /manifest.json responds immediately without blocking on ensureProviders', async () => {
  const server = http.createServer(bridge.handleHttpRequest);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    const t0 = Date.now();
    const res = await new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port, path: '/saved/manifest.json', method: 'GET' }, r => {
        let body = '';
        r.setEncoding('utf8');
        r.on('data', chunk => { body += chunk; });
        r.on('end', () => resolve({ status: r.statusCode, body }));
      });
      req.on('error', reject);
      req.end();
    });
    const elapsedMs = Date.now() - t0;
    assert.equal(res.status, 200);
    const man = JSON.parse(res.body);
    assert.ok(Array.isArray(man.resources) && man.resources.some(r => (typeof r === 'object' ? r.name : r) === 'stream'));
    assert.ok(elapsedMs < 1500, 'manifest.json should respond immediately, took ' + elapsedMs + 'ms');
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('mega-bridge applies tightened 32-bit low-memory scan concurrency and provider caps', () => {
  const idxPath = path.resolve(process.cwd(), 'mega-bridge/index.js');
  const snippet = 'const b = require(' + JSON.stringify(idxPath) + '); console.log(JSON.stringify(b.getRuntimeTuning()));';
  const run = spawnSync(
    process.execPath,
    ['-e', snippet],
    {
      encoding: 'utf8',
      env: {
        ...process.env,
        LANETTIRR_NO_AUTOSTART: '1',
        NODE_ENV: 'test',
        IS_LOW_MEM: '1',
        IS_ANDROID_APK: '1',
        MEGA_FORCE_32BIT: '1',
        MEGA_PROV_CONC: '12',
        MEGA_EMPTY_PROV_CAP_MS: '',
        MEGA_COLD_PROV_CAP_MS: '',
        MEGA_TIER1_COLD_CAP_MS: '',
      },
    }
  );
  assert.equal(run.status, 0, run.stderr || run.stdout);
  const tuning = JSON.parse(run.stdout.trim().split(/\r?\n/).pop());
  assert.equal(tuning.IS_LOW_MEM, true);
  assert.equal(tuning.IS_32BIT_ARCH, true);
  assert.equal(tuning.DEFAULT_PROV_CONC, 5);
  assert.equal(tuning.MAX_PROV_CONC, 5);
  assert.equal(tuning.EMPTY_PROV_CAP_MS, 3500);
  assert.equal(tuning.COLD_PROV_CAP_MS, 5000);
  assert.equal(tuning.TIER1_COLD_CAP_MS, 8500);
});

test('Contract #2 / SEC-3: TV LAN admin requires QR pairing cookie with HttpOnly SameSite=Lax and rejects unpaired LAN peers', async () => {
  const prevLan = process.env.LANETTIRR_TV_LAN_ADMIN;
  const prevPair = process.env.LANETTIRR_TV_PAIR_TOKEN;
  const pairToken = 'tvpairtoken_0123456789abcdef';
  process.env.LANETTIRR_TV_LAN_ADMIN = '1';
  process.env.LANETTIRR_TV_PAIR_TOKEN = pairToken;
  const runMockReq = async (urlPath, headers = {}, remoteAddress = '192.168.1.50') => {
    let status = 0;
    let resHeaders = {};
    const chunks = [];
    const req = {
      method: 'GET',
      url: urlPath,
      headers: { host: '192.168.1.10:17410', ...headers },
      socket: { remoteAddress },
    };
    const res = {
      headersSent: false,
      writableEnded: false,
      destroyed: false,
      writeHead(code, hdrs = {}) {
        status = code;
        resHeaders = {};
        for (const [k, v] of Object.entries(hdrs)) resHeaders[k.toLowerCase()] = v;
        this.headersSent = true;
      },
      end(chunk) {
        if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
        this.writableEnded = true;
      },
      on() {},
      once() {},
      removeListener() {},
    };
    await bridge.handleHttpRequest(req, res);
    return { status, headers: resHeaders, body: Buffer.concat(chunks).toString('utf8') };
  };
  try {
    const unpairedReq = {
      method: 'GET',
      headers: { host: '192.168.1.10:17410' },
      socket: { remoteAddress: '192.168.1.50' },
    };
    assert.equal(bridge.isAdminAuthenticated(unpairedReq), false);
    assert.equal(bridge.isAdminRemoteAllowed(unpairedReq), false);

    const rUnpaired = await runMockReq('/configure');
    assert.equal(rUnpaired.status, 401);

    const rBadPair = await runMockReq('/configure?pair=wrong_token_value');
    assert.equal(rBadPair.status, 403);
    assert.equal(rBadPair.headers['set-cookie'], undefined);

    const rGoodPair = await runMockReq('/configure?pair=' + pairToken);
    assert.equal(rGoodPair.status, 302);
    assert.equal(rGoodPair.headers.location, '/configure');
    const setCookie = String(rGoodPair.headers['set-cookie'] || '');
    assert.match(setCookie, /^lanettirr_tv_sess=[^;]+/);
    assert.match(setCookie, /;\s*HttpOnly\b/i);
    assert.match(setCookie, /;\s*SameSite=Lax\b/i);
    assert.match(setCookie, /;\s*Path=\//i);

    const cookiePair = setCookie.split(';')[0];
    const pairedReq = {
      method: 'GET',
      headers: { host: '192.168.1.10:17410', cookie: cookiePair },
      socket: { remoteAddress: '192.168.1.50' },
    };
    assert.equal(bridge.isAdminAuthenticated(pairedReq), true);
    assert.equal(bridge.isAdminRemoteAllowed(pairedReq), true);

    const tamperedReq = {
      method: 'GET',
      headers: { host: '192.168.1.10:17410', cookie: cookiePair + 'x' },
      socket: { remoteAddress: '192.168.1.50' },
    };
    assert.equal(bridge.isAdminAuthenticated(tamperedReq), false);
    assert.equal(bridge.isAdminRemoteAllowed(tamperedReq), false);

    const proxiedReq = {
      method: 'GET',
      headers: { host: '192.168.1.10:17410', cookie: cookiePair, 'x-forwarded-for': '203.0.113.5' },
      socket: { remoteAddress: '192.168.1.50' },
    };
    assert.equal(bridge.isAdminAuthenticated(proxiedReq), false);

    const rPairedPage = await runMockReq('/configure', { cookie: cookiePair });
    assert.equal(rPairedPage.status, 200);

    assert.equal(
      bridge.redactSensitiveUrlForLog('/configure?pair=' + pairToken + '&uilang=tr'),
      '/configure?pair=<redacted>&uilang=tr'
    );
  } finally {
    if (prevLan === undefined) delete process.env.LANETTIRR_TV_LAN_ADMIN;
    else process.env.LANETTIRR_TV_LAN_ADMIN = prevLan;
    if (prevPair === undefined) delete process.env.LANETTIRR_TV_PAIR_TOKEN;
    else process.env.LANETTIRR_TV_PAIR_TOKEN = prevPair;
  }
});

test('Contract #4: fetchCsHostProviders and getCsHostDynProviders both send X-CS-Host-Token and honor BB_PORT', async () => {
  const seenTokens = [];
  const csServer = http.createServer((req, res) => {
    if (req.url === '/providers') {
      seenTokens.push(String(req.headers['x-cs-host-token'] || ''));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify([{ name: 'DynProv', plugin: 'DynProv', scope: 'dyn', status: 1 }]));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise(resolve => csServer.listen(0, '127.0.0.1', resolve));
  const { port } = csServer.address();
  const prevCsPort = process.env.CS_PORT;
  const prevBbPort = process.env.BB_PORT;
  const prevCsUrl = process.env.CS_HOST_URL;
  const prevTok = process.env.CS_HOST_TOKEN;
  delete process.env.CS_PORT;
  process.env.BB_PORT = String(port);
  process.env.CS_HOST_URL = 'http://127.0.0.1:' + port;
  process.env.CS_HOST_TOKEN = 'cs_shared_secret_tok';
  try {
    const list1 = await bridge.fetchCsHostProviders(2000);
    assert.ok(Array.isArray(list1) && list1.length === 1 && list1[0].name === 'DynProv');
    const list2 = await bridge.getCsHostDynProviders({ force: true });
    assert.ok(Array.isArray(list2) && list2.length === 1 && list2[0].name === 'DynProv');
    assert.deepEqual(seenTokens, ['cs_shared_secret_tok', 'cs_shared_secret_tok']);
  } finally {
    if (prevCsPort === undefined) delete process.env.CS_PORT; else process.env.CS_PORT = prevCsPort;
    if (prevBbPort === undefined) delete process.env.BB_PORT; else process.env.BB_PORT = prevBbPort;
    if (prevCsUrl === undefined) delete process.env.CS_HOST_URL; else process.env.CS_HOST_URL = prevCsUrl;
    if (prevTok === undefined) delete process.env.CS_HOST_TOKEN; else process.env.CS_HOST_TOKEN = prevTok;
    await new Promise(resolve => csServer.close(resolve));
  }
});

test('SEC-2b: rewritePlaylist refuses to sign internal, loopback, or private URIs when outer srcUrl is external', () => {
  const hostilePlaylist = [
    '#EXTM3U',
    '#EXT-X-TARGETDURATION:6',
    '#EXT-X-KEY:METHOD=AES-128,URI="http://127.0.0.1:7100/internal/stream/secret.key"',
    '#EXT-X-MAP:URI="http://169.254.169.254/latest/meta-data/"',
    '#EXTINF:4.0,',
    'http://127.0.0.1:7100/internal/stream/0.ts',
    '#EXTINF:4.0,',
    'http://localhost:7000/api/backup',
    '#EXTINF:4.0,',
    'http://192.168.1.1/private.ts',
    '#EXTINF:4.0,',
    'http://[::1]:7000/px/loopback.ts',
    '#EXTINF:4.0,',
    'https://cdn.example/public-seg.ts',
  ].join('\n');
  const rewritten = bridge.rewritePlaylist(hostilePlaylist, 'https://cdn.example/playlist.m3u8', {}, 'http://127.0.0.1:17410');
  const tokens = [...rewritten.matchAll(/\/p\/([^/\s"]+)\//g)].map(m => bridge.verifyProxyToken(m[1]));
  assert.equal(tokens.length, 1, 'only the single public segment should be signed');
  assert.equal(tokens[0].u, 'https://cdn.example/public-seg.ts');
  assert.doesNotMatch(rewritten, /127\.0\.0\.1:7100|169\.254\.169\.254|localhost:7000|192\.168\.1\.1|\[::1\]/);

  // Internal hub source playlists may still rewrite internal hub targets
  const internalPl = '#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:4.0,\nhttp://127.0.0.1:7100/stream/seg0.ts';
  const internalOut = bridge.rewritePlaylist(internalPl, 'http://127.0.0.1:7100/stream/master.m3u8', {}, 'http://127.0.0.1:17410');
  const internalToks = [...internalOut.matchAll(/\/p\/([^/\s"]+)\//g)].map(m => bridge.verifyProxyToken(m[1]));
  assert.equal(internalToks.length, 1);
  assert.equal(internalToks[0].u, 'http://127.0.0.1:7100/stream/seg0.ts');
});

test('SEC-4: isAllowedAdminHost rejects wildcard cloudflare/shared suffixes and isDirectLoopback rejects DNS-rebound Host headers', () => {
  const prevPub = process.env.LANETTIRR_PUBLIC_HOST;
  delete process.env.LANETTIRR_PUBLIC_HOST;
  try {
    assert.equal(bridge.isAllowedAdminHost('localhost'), true);
    assert.equal(bridge.isAllowedAdminHost('127.0.0.1'), true);
    assert.equal(bridge.isAllowedAdminHost('::1'), true);
    assert.equal(bridge.isAllowedAdminHost('evil.trycloudflare.com'), false);
    assert.equal(bridge.isAllowedAdminHost('evil.ts.net'), false);
    assert.equal(bridge.isAllowedAdminHost('printer.local'), false);
    assert.equal(bridge.isAllowedAdminHost('attacker.com'), false);

    process.env.LANETTIRR_PUBLIC_HOST = 'my-exact-tunnel.example.com';
    assert.equal(bridge.isAllowedAdminHost('my-exact-tunnel.example.com'), true);
    assert.equal(bridge.isAllowedAdminHost('other.example.com'), false);

    assert.equal(
      bridge.isDirectLoopback({ socket: { remoteAddress: '127.0.0.1' }, headers: { host: '127.0.0.1:17410' } }),
      true
    );
    assert.equal(
      bridge.isDirectLoopback({ socket: { remoteAddress: '127.0.0.1' }, headers: { host: 'localhost:17410' } }),
      true
    );
    assert.equal(
      bridge.isDirectLoopback({ socket: { remoteAddress: '127.0.0.1' }, headers: { host: 'rebound.attacker.com:17410' } }),
      false
    );
    assert.equal(
      bridge.isDirectLoopback({ socket: { remoteAddress: '127.0.0.1' }, headers: { host: 'evil.trycloudflare.com' } }),
      false
    );
    assert.equal(
      bridge.isDirectLoopback({ socket: { remoteAddress: '127.0.0.1' }, headers: { host: 'my-exact-tunnel.example.com' } }),
      true
    );
  } finally {
    if (prevPub === undefined) delete process.env.LANETTIRR_PUBLIC_HOST;
    else process.env.LANETTIRR_PUBLIC_HOST = prevPub;
  }
});

test('PERF-2: mega-bridge/index.js does not require cheerio and removes dead cheerio shims', async () => {
  const idxPath = path.resolve(process.cwd(), 'mega-bridge/index.js');
  const src = await fs.readFile(idxPath, 'utf8');
  assert.doesNotMatch(src, /require\(['"]cheerio['"]\)/);
  assert.doesNotMatch(src, /\bCHEERIO_WRAP\b|\bCHEERIO_SHIM\b/);

  const snippet = [
    "const Module=require('node:module');",
    "const orig=Module._load;",
    "Module._load=function(n,p,m){if(n==='cheerio')throw new Error('cheerio_must_not_be_loaded');return orig.call(this,n,p,m);};",
    "const b=require(" + JSON.stringify(idxPath) + ");",
    "console.log(JSON.stringify(b.getRuntimeTuning()));",
  ].join('');
  const run = spawnSync(process.execPath, ['-e', snippet], {
    encoding: 'utf8',
    env: {
      ...process.env,
      LANETTIRR_NO_AUTOSTART: '1',
      NODE_ENV: 'test',
      IS_LOW_MEM: '0',
      IS_ANDROID_APK: '0',
      IS_TERMUX: '0',
      MEGA_FORCE_32BIT: '0',
      MEGA_PROV_CONC: '',
    },
  });
  assert.equal(run.status, 0, run.stderr || run.stdout);
  const tuning = JSON.parse(run.stdout.trim().split(/\r?\n/).pop());
  assert.equal(tuning.DEFAULT_PROV_CONC, 16);
});

test('PERF-3: withFfprobeSlot aborts queued waiters immediately when AbortSignal fires', async () => {
  const conc = bridge.getRuntimeTuning().MAX_FFPROBE_CONCURRENCY;
  const blockers = [];
  const active = [];
  for (let i = 0; i < conc; i++) {
    active.push(bridge.withFfprobeSlot(() => new Promise(resolve => blockers.push(resolve))));
  }
  const ac = new AbortController();
  let ranQueued = false;
  const queued = bridge.withFfprobeSlot(() => { ranQueued = true; return 'ok'; }, ac.signal);
  ac.abort(new Error('phase_expired'));
  await assert.rejects(queued, /phase_expired/);
  assert.equal(ranQueued, false);
  for (const done of blockers) done('done');
  await Promise.all(active);
});

test('PERF-4: probeHlsPlayableForMix coalesces concurrent probes via singleflight, caches results, and reuses hlsHints', async () => {
  let masterHits = 0;
  let segHits = 0;
  // Build a minimal valid MPEG-TS buffer (6 packets of 188 bytes starting with 0x47)
  const tsBuf = Buffer.alloc(188 * 6, 0);
  for (let k = 0; k < 6; k++) tsBuf[k * 188] = 0x47;
  const hlsSrv = http.createServer((req, res) => {
    if (req.url === '/px/master.m3u8') {
      masterHits++;
      setTimeout(() => {
        res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
        res.end('#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:4.0,\n/px/seg0.ts\n');
      }, 40);
      return;
    }
    if (req.url === '/px/seg0.ts') {
      segHits++;
      res.writeHead(200, { 'Content-Type': 'video/mp2t', 'Content-Length': String(tsBuf.length) });
      res.end(tsBuf);
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise(resolve => hlsSrv.listen(0, '127.0.0.1', resolve));
  const { port } = hlsSrv.address();
  const prevBridgePort = process.env.BRIDGE_PORT;
  process.env.BRIDGE_PORT = String(port);
  try {
    const url1 = 'http://127.0.0.1:' + port + '/px/master.m3u8';
    const [r1, r2] = await Promise.all([
      bridge.probeHlsPlayableForMix({ url: url1 }),
      bridge.probeHlsPlayableForMix({ url: url1 }),
    ]);
    assert.equal(r1.ok, true);
    assert.equal(r2.ok, true);
    assert.equal(masterHits, 1, 'concurrent calls must coalesce into one master fetch');
    assert.equal(segHits, 1, 'concurrent calls must coalesce into one segment fetch');

    const r3 = await bridge.probeHlsPlayableForMix({ url: url1 });
    assert.equal(r3.ok, true);
    assert.equal(masterHits, 1, 'cached call must not refetch master');
    assert.equal(segHits, 1, 'cached call must not refetch segment');

    // With hlsHints.segUrl populated by probeOneStreamMetric, master fetch is skipped completely
    const url2 = 'http://127.0.0.1:' + port + '/px/master.m3u8?hinted=1';
    const r4 = await bridge.probeHlsPlayableForMix({
      url: url2,
      _hlsHints: { segUrl: 'http://127.0.0.1:' + port + '/px/seg0.ts', segDur: 4, isEncrypted: false },
    });
    assert.equal(r4.ok, true);
    assert.equal(masterHits, 1, 'hinted probe must skip master playlist fetch');
    assert.equal(segHits, 2, 'hinted probe fetches segment directly');
  } finally {
    if (prevBridgePort === undefined) delete process.env.BRIDGE_PORT;
    else process.env.BRIDGE_PORT = prevBridgePort;
    await new Promise(resolve => hlsSrv.close(resolve));
  }
});

test('PERF-10a & SRC-1: customRepoHealthCache stays bounded and EN provider scoring prioritizes fast 4K hits while demoting timeout providers', () => {
  bridge.customRepoHealthCache.clear();
  const now = Date.now();
  for (let i = 0; i < 100; i++) {
    bridge.setCustomRepoHealthCache('repo_' + i, { id: 'repo_' + i, status: 'ok', checkedAt: now });
  }
  assert.ok(bridge.customRepoHealthCache.size <= 64, 'customRepoHealthCache must remain bounded');

  const fast4kId = 'test_fast_4k_prov';
  const fastHdId = 'test_fast_hd_prov';
  const slowTimeoutId = 'test_slow_timeout_prov';
  bridge.recordProviderPerf(fast4kId, 3, 900, { hits4k: 1, timedOut: false });
  bridge.recordProviderPerf(fastHdId, 3, 900, { hits4k: 0, timedOut: false });
  bridge.recordProviderPerf(slowTimeoutId, 0, 8000, { timedOut: true });
  bridge.recordProviderPerf(slowTimeoutId, 0, 8500, { timedOut: true });

  const sFast4k = bridge.providerPriorityScore({ meta: { id: fast4kId, name: fast4kId } });
  const sFastHd = bridge.providerPriorityScore({ meta: { id: fastHdId, name: fastHdId } });
  const sUntried = bridge.providerPriorityScore({ meta: { id: 'test_untried_generic_prov', name: 'Untried' } });
  const sTimeout = bridge.providerPriorityScore({ meta: { id: slowTimeoutId, name: slowTimeoutId } });

  assert.ok(sFast4k < sFastHd, 'proven fast 4K provider must rank ahead of same-speed non-4K provider');
  assert.ok(sFastHd < sUntried, 'proven fast provider must rank ahead of untried provider');
  assert.ok(sUntried < sTimeout, 'chronically timing-out provider must be demoted behind untried providers');
});

test('PERF-7a: fetchProviderScriptWithCache caches provider scripts on disk and reuses warm entries', async () => {
  let hits = 0;
  const scriptBody = 'module.exports = { getStreams: async () => [] };';
  const srv = http.createServer((req, res) => {
    if (req.url === '/px/provider-cache-test.js') {
      hits++;
      res.writeHead(200, { 'Content-Type': 'application/javascript', ETag: '"v1-etag"' });
      res.end(scriptBody);
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise(resolve => srv.listen(0, '127.0.0.1', resolve));
  const { port } = srv.address();
  const prevBridgePort = process.env.BRIDGE_PORT;
  const prevEnable = process.env.LANETTIRR_ENABLE_PROVIDER_CACHE;
  process.env.BRIDGE_PORT = String(port);
  process.env.LANETTIRR_ENABLE_PROVIDER_CACHE = '1';
  const scriptUrl = 'http://127.0.0.1:' + port + '/px/provider-cache-test.js';
  const cacheKey = crypto.createHash('sha256').update(scriptUrl).digest('hex').slice(0, 32);
  const cacheDirs = Array.from(new Set([
    path.join(process.env.NUVIO_DATA_DIR || path.resolve('mega-bridge'), '.provider-script-cache'),
    path.resolve('mega-bridge', '.provider-script-cache'),
  ]));
  try {
    const first = await bridge.fetchProviderScriptWithCache(scriptUrl, 3000);
    const second = await bridge.fetchProviderScriptWithCache(scriptUrl, 3000);
    assert.equal(first, scriptBody);
    assert.equal(second, scriptBody);
    assert.equal(hits, 1, 'second cold-start fetch should hit disk cache without network request');
  } finally {
    for (const dir of cacheDirs) {
      await fs.rm(path.join(dir, cacheKey + '.js'), { force: true }).catch(() => {});
      await fs.rm(path.join(dir, cacheKey + '.meta.json'), { force: true }).catch(() => {});
      try {
        const remaining = await fs.readdir(dir);
        if (remaining.length === 0) await fs.rmdir(dir);
      } catch {}
    }
    if (prevBridgePort === undefined) delete process.env.BRIDGE_PORT;
    else process.env.BRIDGE_PORT = prevBridgePort;
    if (prevEnable === undefined) delete process.env.LANETTIRR_ENABLE_PROVIDER_CACHE;
    else process.env.LANETTIRR_ENABLE_PROVIDER_CACHE = prevEnable;
    await new Promise(resolve => srv.close(resolve));
  }
});

test('MEDIUM #4: syncDynamicCs3 and csHostCallJson honor dynamic CS_PORT and BB_PORT when host URLs are unset and send X-CS-Host-Token', async () => {
  const seenCs = [];
  const seenBb = [];
  const makeMockHost = (log) => http.createServer((req, res) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      log.push({
        method: req.method,
        url: req.url,
        token: String(req.headers['x-cs-host-token'] || ''),
        body: Buffer.concat(chunks).toString('utf8'),
      });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, path: req.url }));
    });
  });
  const srvCs = makeMockHost(seenCs);
  const srvBb = makeMockHost(seenBb);
  const addrCs = await listen(srvCs);
  const addrBb = await listen(srvBb);
  const prevCsPort = process.env.CS_PORT;
  const prevBbPort = process.env.BB_PORT;
  const prevCsUrl = process.env.CS_HOST_URL;
  const prevBbHost = process.env.BB_HOST;
  const prevTok = process.env.CS_HOST_TOKEN;
  delete process.env.CS_HOST_URL;
  delete process.env.BB_HOST;
  delete process.env.BB_PORT;
  process.env.CS_PORT = String(addrCs.port);
  process.env.CS_HOST_TOKEN = 'dyn_port_secret_tok';
  try {
    assert.equal(bridge.getCsHostPort(), addrCs.port);
    assert.equal(bridge.getCsHostBaseUrl(), 'http://127.0.0.1:' + addrCs.port);
    const syncRes1 = await bridge.syncDynamicCs3([], [], { force: true });
    assert.equal(syncRes1.ok, true);
    const callRes1 = await bridge.csHostCallJson('/search?q=matrix', 2000);
    assert.equal(callRes1.ok, true);

    delete process.env.CS_PORT;
    process.env.BB_PORT = String(addrBb.port);
    assert.equal(bridge.getCsHostPort(), addrBb.port);
    assert.equal(bridge.getCsHostBaseUrl(), 'http://127.0.0.1:' + addrBb.port);
    const syncRes2 = await bridge.syncDynamicCs3([], [], { force: true, async: true });
    assert.equal(syncRes2.ok, true);
    const callRes2 = await bridge.csHostCallJson('/ping', 2000);
    assert.equal(callRes2.ok, true);

    assert.equal(seenCs.length, 2);
    assert.equal(seenCs[0].method, 'POST');
    assert.equal(seenCs[0].url, '/dyn-sync');
    assert.equal(seenCs[0].token, 'dyn_port_secret_tok');
    assert.equal(seenCs[1].method, 'GET');
    assert.ok(seenCs[1].url.startsWith('/search?q=matrix&dl='));
    assert.equal(seenCs[1].token, 'dyn_port_secret_tok');

    assert.equal(seenBb.length, 2);
    assert.equal(seenBb[0].method, 'POST');
    assert.equal(seenBb[0].url, '/dyn-sync?async=1');
    assert.equal(seenBb[0].token, 'dyn_port_secret_tok');
    assert.equal(seenBb[1].method, 'GET');
    assert.equal(seenBb[1].url, '/ping');
    assert.equal(seenBb[1].token, 'dyn_port_secret_tok');
  } finally {
    if (prevCsPort === undefined) delete process.env.CS_PORT; else process.env.CS_PORT = prevCsPort;
    if (prevBbPort === undefined) delete process.env.BB_PORT; else process.env.BB_PORT = prevBbPort;
    if (prevCsUrl === undefined) delete process.env.CS_HOST_URL; else process.env.CS_HOST_URL = prevCsUrl;
    if (prevBbHost === undefined) delete process.env.BB_HOST; else process.env.BB_HOST = prevBbHost;
    if (prevTok === undefined) delete process.env.CS_HOST_TOKEN; else process.env.CS_HOST_TOKEN = prevTok;
    await close(srvCs);
    await close(srvBb);
  }
});
