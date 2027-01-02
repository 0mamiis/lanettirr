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
  assert.deepEqual(ltvCats.map(c => c.id), ['lanettirr_tv_tr', 'lanettirr_tv_kt_en', 'lanettirr_tv_kt_tr']);
  assert.deepEqual(ltvCats[0].extra[0].options, ['News']);
  assert.deepEqual(ltvCats[1].extra[0].options, ['Kick', 'Twitch']);

  const noKtMan = await request('/c/langs=tr&kt=0/catalogs/manifest.json');
  assert.equal(noKtMan.status, 200);
  const noKtParsed = JSON.parse(noKtMan.body);
  assert.ok(!(noKtParsed.catalogs || []).some(c => String(c.id || '').startsWith('lanettirr_tv_kt')));

  const ktAllMan = await request('/c/langs=tr,en&ktall=1&offltv=kt_en/catalogs/manifest.json');
  assert.equal(ktAllMan.status, 200);
  const ktAllParsed = JSON.parse(ktAllMan.body);
  const ktAllIds = (ktAllParsed.catalogs || []).filter(c => String(c.id).startsWith('lanettirr_tv_kt')).map(c => c.id);
  assert.deepEqual(ktAllIds, ['lanettirr_tv_kt_tr', 'lanettirr_tv_kt_all']);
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
    assert.equal(rUnpaired.headers['www-authenticate'], undefined, 'no prompt for a password nobody knows');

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

test('mixp2p setting toggles P2P torrent priority relative to direct HTTP in compareVideoForMix', () => {
  assert.equal(bridge.parseConfig('langs=en,tr&mix=1&mixby=qual').mixP2pEqual, false);
  assert.equal(bridge.parseConfig('langs=en,tr&mix=1&mixby=qual&mixp2p=0').mixP2pEqual, false);
  assert.equal(bridge.parseConfig('langs=en,tr&mix=1&mixby=qual&mixp2p=1').mixP2pEqual, true);

  const http4k = {
    name: '2160p · Marco',
    _realRes: '2160p',
    _kbps: 16000,
    _latencyMs: 217,
    _mediaMeta: { vcodec: 'HEVC', container: 'HLS' },
  };
  const p2p4k = {
    name: '2160p · Meteor (Torrent)',
    _realRes: '2160p',
    _kbps: 82000,
    _latencyMs: 250,
    _isTorHttp: true,
    _mediaMeta: { vcodec: 'HEVC', container: 'MKV' },
  };

  const defCfg = bridge.parseConfig('langs=en,tr&mix=1&mixby=qual');
  assert.ok(bridge.compareVideoForMix(http4k, p2p4k, defCfg) < 0, 'default keeps direct HTTP ahead of P2P at same resolution');

  const equalCfg = bridge.parseConfig('langs=en,tr&mix=1&mixby=qual&mixp2p=1');
  assert.ok(bridge.compareVideoForMix(http4k, p2p4k, equalCfg) > 0, 'mixp2p=1 lets higher-bitrate P2P outrank direct HTTP at same resolution');

  const lowSeedP2p = { ...p2p4k, _torSeeds: 6 };
  const healthyP2p = { ...p2p4k, _realRes: '1080p', _kbps: 9000, _torSeeds: 122 };
  assert.ok(bridge.compareVideoForMix(healthyP2p, lowSeedP2p, equalCfg) < 0, 'healthy P2P (>=20 seeds) outranks starved low-seed P2P (<20 seeds) in Mix Hub');
  assert.ok(bridge.compareVideoForMix(http4k, lowSeedP2p, equalCfg) < 0, 'live HTTP outranks starved low-seed P2P (<20 seeds) even with mixp2p=1');
});

test('torMode=hub disables Mix Hub torrents by default while mixtor explicitly overrides Mix Hub torrent usage', () => {
  const hubDefault = bridge.parseConfig('langs=en,tr&mix=1&tor=1&torm=hub');
  assert.equal(hubDefault.torMode, 'hub');
  assert.equal(hubDefault.mixTor, false);
  assert.equal(bridge.shouldUseMixTorrents(hubDefault), false);

  const hubWithMixTor = bridge.parseConfig('langs=en,tr&mix=1&tor=1&torm=hub&mixtor=1');
  assert.equal(hubWithMixTor.torMode, 'hub');
  assert.equal(hubWithMixTor.mixTor, true);
  assert.equal(bridge.shouldUseMixTorrents(hubWithMixTor), true);

  const bothDefault = bridge.parseConfig('langs=en,tr&mix=1&tor=1&torm=both');
  assert.equal(bothDefault.mixTor, true);
  assert.equal(bridge.shouldUseMixTorrents(bothDefault), true);

  const bothNoMixTor = bridge.parseConfig('langs=en,tr&mix=1&tor=1&torm=both&mixtor=0');
  assert.equal(bothNoMixTor.mixTor, false);
  assert.equal(bridge.shouldUseMixTorrents(bothNoMixTor), false);

  const inlineDefault = bridge.parseConfig('langs=en,tr&mix=1&tor=1&torm=inline');
  assert.equal(inlineDefault.mixTor, true);
  assert.equal(bridge.shouldUseMixTorrents(inlineDefault), true);

  const inlineNoMixTor = bridge.parseConfig('langs=en,tr&mix=1&tor=1&torm=inline&mixtor=0');
  assert.equal(inlineNoMixTor.mixTor, false);
  assert.equal(bridge.shouldUseMixTorrents(inlineNoMixTor), false);

  const torOffWithMixTor = bridge.parseConfig('langs=en,tr&mix=1&tor=0&torm=hub&mixtor=1');
  assert.equal(torOffWithMixTor.mixTor, true);
  assert.equal(bridge.shouldUseMixTorrents(torOffWithMixTor), false);

  assert.equal(bridge.shouldUseMixTorrents({ torOn: true, torMode: 'hub' }), false);
  assert.equal(bridge.shouldUseMixTorrents({ torOn: true, torMode: 'both' }), true);
});

test('short-episode severe duration mismatch, NetMirror limit-video HLS detection, and prefix/spinoff title guards prevent wrong-show leaks', () => {
  // 1. Short webisode (3 min = 180s): 45-min main series (2708s) and 10-min limit video (600s) are hard-rejected even as sole candidates
  const evMain = bridge.evaluateDurationAnomaly(2708, 180, null, true);
  assert.equal(evMain.mismatch, true);
  assert.equal(evMain.severeLong, true);
  assert.equal(evMain.severeMismatch, true);

  const evLimit = bridge.evaluateDurationAnomaly(600, 180, null, true);
  assert.equal(evLimit.mismatch, true);
  assert.equal(evLimit.severeMismatch, true);

  const evValidShort = bridge.evaluateDurationAnomaly(195, 180, null, true);
  assert.equal(evValidShort.mismatch, false);

  // 10-min limit video on a regular 40-min episode (2400s) is also severe short
  const evLimitRegular = bridge.evaluateDurationAnomaly(600, 2400, null, true);
  assert.equal(evLimitRegular.mismatch, true);
  assert.equal(evLimitRegular.severeShort, true);
  assert.equal(evLimitRegular.severeMismatch, true);

  // 2-part 84-min premiere on 42-min TMDB runtime is NOT severeMismatch; 3-provider consensus overrides wrong TMDB runtime
  const evDoubleEp = bridge.evaluateDurationAnomaly(5040, 2520, null, true);
  assert.equal(evDoubleEp.mismatch, true);
  assert.ok(!evDoubleEp.severeMismatch);
  const evConsensus = bridge.evaluateDurationAnomaly(2520, 180, 2510, true);
  assert.equal(evConsensus.mismatch, false);

  // filterLiveStreams drops all-bad severe duration mismatches instead of leaking them through
  const onlyWrong = [
    { name: '1080p · Turkish · DiziPalOrjinal', url: 'https://cdn.example.com/main.m3u8', _durationSec: 2708 },
    { name: '1080p · English · Net77', url: 'https://cdn.example.com/lim.m3u8', _durationSec: 600 },
  ];
  bridge.annotateDurationMismatches(onlyWrong, 180, true);
  assert.equal(onlyWrong[0]._isSevereDurationMismatch, true);
  assert.equal(onlyWrong[1]._isSevereDurationMismatch, true);
  assert.deepEqual(bridge.filterLiveStreams(onlyWrong), []);

  // 2. NetMirror rate-limit / unauthenticated placeholder HLS detection
  const limitMaster = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000000,RESOLUTION=1920x1080\nhttps://s0022.freecdn4.top/s21.freecdn4.top/files/220884/1080p/1080p.m3u8?in=unknown::rt::t\n';
  const realMaster = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000000,RESOLUTION=1920x1080\nhttps://s24.freecdn3.top/files/70196252/1080p/1080p.m3u8?in=31.206.180.219::91cf336f1981704763b4b78b6ce5a8a9::1797548655::rt::t\n';
  assert.equal(bridge.isPlaceholderErrorHls(limitMaster, 'https://tv.imgcdn.kim/newtv/hls/nf/70210887.m3u8'), true);
  assert.equal(bridge.isPlaceholderErrorHls('', 'https://s0022.freecdn4.top/s21.freecdn4.top/files/220884/1080p/1080p.m3u8'), true);
  assert.equal(bridge.isPlaceholderErrorHls(realMaster, 'https://tv.imgcdn.kim/newtv/hls/nf/70196252.m3u8'), false);

  // 3. Tightened cs3PickResult & Nuvio rawTitle conflict check
  assert.equal(bridge.cs3PickResult([{ name: 'The Walking Dead', year: 2010 }], ['The Walking Dead: Webisodes'], 2011), null);
  assert.equal(bridge.cs3PickResult([{ name: 'The Walking Dead: Webisodes', year: 2011 }], ['The Walking Dead'], 2010), null);
  assert.equal(bridge.cs3PickResult([{ name: 'The Walking Dead İzle', year: 2010 }], ['The Walking Dead'], 2010)?.name, 'The Walking Dead İzle');
  assert.equal(bridge.cs3PickResult([{ name: 'The Office', year: 2005 }], ['The Office (US)'], 2005)?.name, 'The Office');
  assert.equal(bridge.cs3PickResult([{ name: 'Inception Başlangıç', year: 2010 }], ['Başlangıç', 'Inception'], 2010)?.name, 'Inception Başlangıç');

  assert.equal(bridge.hasConflictingRawTitle('The Walking Dead', 'The Walking Dead: Webisodes'), true);
  assert.equal(bridge.hasConflictingRawTitle('The Walking Dead (2010)', 'The Walking Dead: Webisodes'), true);
  assert.equal(bridge.hasConflictingRawTitle('The Walking Dead: Dead City', 'The Walking Dead'), true);
  assert.equal(bridge.hasConflictingRawTitle('Breaking Bad', 'Breaking Bad'), false);
  assert.equal(bridge.hasConflictingRawTitle('The Office', 'The Office (US)'), false);
  assert.equal(bridge.hasConflictingRawTitle('La Casa de Papel', 'Money Heist'), false);
});

test('codec-weighted effective bitrate ranks HEVC 10-bit and AV1 above higher raw-Mbps H.264 in bitrate:desc and Mix Hub while keeping raw Mbps for bitrate:asc', () => {
  const h264 = { name: '1080p · English · ArrowTV', _realRes: '1080p', _kbps: 12000, _latencyMs: 120, _mediaMeta: { vcodec: 'H.264' } };
  const hevc10 = { name: '1080p · English · Meteor', _realRes: '1080p', _kbps: 9000, _latencyMs: 250, _mediaMeta: { vcodec: 'HEVC', bitDepth: '10-bit' } };
  const av1 = { name: '1080p · English · Av1Prov', _realRes: '1080p', _kbps: 8000, _latencyMs: 200, _mediaMeta: { vcodec: 'AV1' } };
  const remuxH264 = { name: '1080p · English · RemuxProv', _realRes: '1080p', _kbps: 28000, _latencyMs: 220, _mediaMeta: { vcodec: 'H.264' } };

  assert.equal(bridge.videoCodecEfficiency(h264), 1.0);
  assert.equal(bridge.videoCodecEfficiency(hevc10), 1.6);
  assert.equal(bridge.videoCodecEfficiency(av1), 1.7);
  assert.equal(bridge.effectiveBitrateKbps(hevc10), 14400);
  assert.equal(bridge.effectiveBitrateKbps(av1), 13600);

  // bitrate:desc (best visual quality): 28M H.264 REMUX (28.0) > 9M HEVC 10-bit (14.4) > 8M AV1 (13.6) > 12M H.264 (12.0)
  const descCfg = bridge.parseConfig('langs=en&ssort=qual:desc,bitrate:desc');
  const listDesc = [h264, av1, hevc10, remuxH264];
  bridge.sortStreamsForCfg(listDesc, descCfg, 'en');
  assert.deepEqual(listDesc.map(x => x.name), [remuxH264.name, hevc10.name, av1.name, h264.name]);

  // Mix Hub video comparison also prefers 9M HEVC 10-bit over 12M H.264
  const mixCfg = bridge.parseConfig('langs=en,tr&mix=1&mixby=qual');
  assert.ok(bridge.compareVideoForMix(hevc10, h264, mixCfg) < 0);
  assert.ok(bridge.compareVideoForMix(remuxH264, hevc10, mixCfg) < 0);

  // bitrate:asc (lowest raw bandwidth): 8M AV1 < 9M HEVC 10-bit < 12M H.264 < 28M REMUX
  const ascCfg = bridge.parseConfig('langs=en&ssort=qual:desc,bitrate:asc');
  const listAsc = [remuxH264, h264, hevc10, av1];
  bridge.sortStreamsForCfg(listAsc, ascCfg, 'en');
  assert.deepEqual(listAsc.map(x => x.name), [av1.name, hevc10.name, h264.name, remuxH264.name]);

  // VVC / 12-bit HEVC / betterStream / sortAndLimitMegaPicks
  assert.equal(bridge.videoCodecEfficiency({ name: '1080p · VVC', _mediaMeta: { vcodec: 'VVC' } }), 1.8);
  assert.equal(bridge.videoCodecEfficiency({ name: '1080p · HEVC 12-bit', _mediaMeta: { vcodec: 'HEVC', bitDepth: '12-bit' } }), 1.6);
  assert.equal(bridge.videoCodecEfficiency({ name: '1080p · HEVC', _mediaMeta: { vcodec: 'HEVC' } }), 1.5);
  assert.equal(bridge.videoCodecEfficiency({ name: '1080p · VP9', _mediaMeta: { vcodec: 'VP9' } }), 1.3);
  const pickH264 = { s: h264, res: ['1080p'], kbps: 12000, latencyMs: 120 };
  const pickHevc10 = { s: hevc10, res: ['1080p'], kbps: 9000, latencyMs: 250 };
  assert.ok(bridge.betterStream(pickHevc10, pickH264) < 0);
  const megaSorted = bridge.sortAndLimitMegaPicks([pickH264, pickHevc10], descCfg);
  assert.equal(megaSorted[0].s.name, hevc10.name);

  // torrents.resolveSourceConfig keeps enough upstream candidates when qlim=1 and recognizes bitrate top rule
  const torrentsMod = require('../mega-bridge/torrents.js');
  const inlineQ1 = bridge.parseConfig('langs=en,tr&qlm=all&qlim=1&tor=1&torm=inline&ssort=bitrate:desc,qual:desc');
  const meteorCfg = torrentsMod.resolveSourceConfig('meteor', inlineQ1, {});
  assert.ok(meteorCfg.maxPerResolution >= 5);
  assert.equal(meteorCfg.sortOrder, 'size');
  const torioCfg = torrentsMod.resolveSourceConfig('torrentio', inlineQ1, {});
  assert.ok(torioCfg.limit >= 5);
  assert.equal(torioCfg.sort, 'qualitysize');
  assert.equal(bridge.parseConfig('').torMinSeed, 20);
  assert.equal(torioCfg.minseeders, 20);
  assert.equal(meteorCfg.minSeeders, 20);

  // Active Debrid automatically bypasses upstream minSeeders unless explicitly overridden per source
  const debridCfg = bridge.parseConfig('langs=en,tr&tor=1&torm=inline&torms=20&tordb=torbox&tordbk=tb-secret-key');
  assert.equal(torrentsMod.resolveSourceConfig('torrentio', debridCfg, {}).minseeders, 0);
  assert.equal(torrentsMod.resolveSourceConfig('meteor', debridCfg, {}).minSeeders, 0);
  assert.equal(torrentsMod.resolveSourceConfig('supreme', debridCfg, {}).minSeeders, 0);
  assert.equal(torrentsMod.resolveSourceConfig('meteor', debridCfg, { minSeeders: 5 }).minSeeders, 5);
  assert.equal(torrentsMod.resolveSourceConfig('meteor', debridCfg, { minSeeders: null }).minSeeders, 0);
  // Per-source Debrid also bypasses global minSeeders, while unsupported global Debrid stays P2P (20)
  assert.equal(torrentsMod.resolveSourceConfig('meteor', inlineQ1, { debrid: 'realdebrid', debridKey: 'rd-key' }).minSeeders, 0);
  const rdCfg = bridge.parseConfig('langs=en,tr&tor=1&torm=inline&torms=20&tordb=realdebrid&tordbk=rd-key');
  assert.equal(torrentsMod.resolveSourceConfig('supreme', rdCfg, {}).minSeeders, 20);
});

test('Nuvio scraper respects Web Configure disabled 720p and ignores stale legacy default quals override', async () => {
  const cfgNo720 = bridge.parseConfig('langs=en,tr&quals=2160p,1440p,1080p&qlim=2');
  const js = bridge.buildNuvioScraperJs('http://127.0.0.1:17410', '/saved', 'en', cfgNo720);
  assert.match(js, /key:\s*'qmode'.*defaultValue:\s*'default'/);
  assert.match(js, /key:\s*'q720'.*defaultValue:\s*false/);
  assert.match(js, /key:\s*'q1080'.*defaultValue:\s*true/);

  // Simulate Nuvio running getStreams with default SCRAPER_SETTINGS (even if q720 is true in stale host settings)
  const fetchedUrls = [];
  const runScraper = new Function('fetch', 'globalThis', 'module', js + '\nreturn module.exports;');
  const fakeGlobalDefault = { SCRAPER_SETTINGS: { qmode: 'default', q2160: true, q1440: true, q1080: true, q720: true, q480: false, qlim: 'default' } };
  const modDef = runScraper(async (u) => { fetchedUrls.push(u); return { ok: true, json: async () => [] }; }, fakeGlobalDefault, { exports: {} });
  await modDef.getStreams('1402', 'tv', 1, 1);
  assert.equal(fetchedUrls.length, 1);
  assert.equal(fetchedUrls[0].includes('quals='), false);

  // Explicit custom mode DOES send qov=1&quals=...
  const fakeGlobalCustom = { SCRAPER_SETTINGS: { qmode: 'custom', q2160: true, q1440: false, q1080: true, q720: false, q480: false } };
  const modCus = runScraper(async (u) => { fetchedUrls.push(u); return { ok: true, json: async () => [] }; }, fakeGlobalCustom, { exports: {} });
  await modCus.getStreams('1402', 'tv', 1, 1);
  assert.match(fetchedUrls[1], /qov=1&quals=2160p%2C1080p/);

  // Server ignores stale legacy default quals=2160p,1440p,1080p,720p (without qov=1) when saved config disabled 720p
  const effStale = bridge.applyNuvioHubQueryOverrides(cfgNo720, new URLSearchParams('quals=2160p,1440p,1080p,720p'));
  assert.deepEqual(effStale.quals, ['2160p', '1440p', '1080p']);

  // Explicit qov=1 or non-default quals still overrides
  const effExplicit = bridge.applyNuvioHubQueryOverrides(cfgNo720, new URLSearchParams('qov=1&quals=2160p,1440p,1080p,720p'));
  assert.deepEqual(effExplicit.quals, ['2160p', '1440p', '1080p', '720p']);
  const effNarrow = bridge.applyNuvioHubQueryOverrides(cfgNo720, new URLSearchParams('quals=2160p,1080p'));
  assert.deepEqual(effNarrow.quals, ['2160p', '1080p']);
});

test('Nuvio provider JS avoids ES2017+ async/await for older TV engines (webOS 3.9 / Chromium 53)', async () => {
  const js = bridge.buildNuvioScraperJs('http://192.168.0.11:17410', '/saved', 'tr', bridge.parseConfig('langs=tr'));
  assert.equal(/\b(?:async|await)\b/.test(js), false);

  const liveTv = require('../mega-bridge/livetv.js').createLiveTvManager({ dataDir: process.cwd() });
  const ltvJs = liveTv.buildNuvioLiveTvJs('http://192.168.0.11:17410', '/saved');
  assert.equal(/\b(?:async|await)\b/.test(ltvJs), false);

  const trCat = require('../mega-bridge/tr-catalog.js').createTrCatalogManager({ dataDir: process.cwd() });
  const trCatJs = trCat.buildNuvioTrCatalogJs('http://192.168.0.11:17410', '/saved');
  assert.equal(/\b(?:async|await)\b/.test(trCatJs), false);

  // Works without globalThis (Chromium < 71) and resolves [] cleanly on fetch error
  const runLegacy = new Function('fetch', 'globalThis', 'self', 'window', 'module', js + '\nreturn module.exports;');
  const modOk = runLegacy(
    () => Promise.resolve({ ok: true, json: () => Promise.resolve([{ name: 'TR', url: 'http://x/s.m3u8' }]) }),
    undefined,
    { SCRAPER_SETTINGS: {} },
    undefined,
    { exports: {} },
  );
  const streams = await modOk.getStreams('238', 'movie', '', '');
  assert.equal(streams.length, 1);
  assert.equal(streams[0].name, 'TR');

  const modErr = runLegacy(
    () => Promise.reject(new Error('network fail')),
    undefined,
    undefined,
    undefined,
    { exports: {} },
  );
  assert.deepEqual(await modErr.getStreams('238', 'movie', '', ''), []);
});

test("separate Torrent Hub (torm=hub) obeys Lanettirr qualities, per-quality/hub limits, sort rules, and dubOnly", () => {
  const torrentsMod = require("../mega-bridge/torrents.js");
  const hubCfg = bridge.parseConfig("langs=tr,en&quals=2160p,1080p&qlm=all&qlim=2&hublim=3&tor=1&torm=hub&ssort=qual:desc,bitrate:desc,dub:desc");
  const torioHub = torrentsMod.resolveSourceConfig("torrentio", hubCfg, {});
  assert.ok(torioHub.qualityfilter.includes("720p"));
  assert.ok(torioHub.qualityfilter.includes("480p"));
  assert.ok(!torioHub.qualityfilter.includes("4k"));
  assert.deepEqual(torioHub.language, ["turkish"]);
  const meteorHub = torrentsMod.resolveSourceConfig("meteor", hubCfg, {});
  assert.deepEqual(meteorHub.resolutions, ["4k", "1080p"]);
  assert.deepEqual(meteorHub.preferredLangs, ["tr", "en"]);
  const meteorOv = torrentsMod.resolveSourceConfig("meteor", hubCfg, { resolutions: ["720p"] });
  assert.deepEqual(meteorOv.resolutions, ["720p"]);

  const mkTor = (id, res, sizeBytes, vcodec, langs) => ({
    name: "Torrentio",
    title: id + " " + res + "p " + vcodec,
    url: "magnet:?xt=urn:btih:" + id,
    quality: res >= 2160 ? "4K" : (res + "p"),
    _torMeta: {
      res,
      sizeBytes,
      sizeStr: (sizeBytes / 1e9).toFixed(1) + " GB",
      seeds: 50,
      langs,
      mediaMeta: { vcodec, bitDepth: vcodec === "HEVC" ? "10-bit" : "" },
    },
  });
  const sample = [
    mkTor("a720", 720, 4e9, "H.264", ["en"]),
    mkTor("b480", 480, 2e9, "H.264", ["en"]),
    mkTor("c1080_h264", 1080, 10e9, "H.264", ["en"]),
    mkTor("d1080_hevc", 1080, 8e9, "HEVC", ["tr", "en"]),
    mkTor("e1080_small", 1080, 4e9, "H.264", ["en"]),
    mkTor("f4k_small", 2160, 15e9, "H.264", ["en"]),
    mkTor("g4k_hevc", 2160, 14e9, "HEVC", ["en"]),
    mkTor("h4k_low", 2160, 8e9, "H.264", ["en"]),
  ];
  const capped = bridge.sortAndCapTorrentHubStreams(sample, hubCfg, ["tr", "en"], 7200, false);
  assert.equal(capped.length, 3);
  assert.equal(capped[0]._torStream.url, "magnet:?xt=urn:btih:g4k_hevc");
  assert.equal(capped[1]._torStream.url, "magnet:?xt=urn:btih:f4k_small");
  assert.equal(capped[2]._torStream.url, "magnet:?xt=urn:btih:d1080_hevc");

  const perCfg = bridge.parseConfig("langs=tr&quals=2160p,1080p&no4k=1&qlm=per&qmap=2160p:1,1080p:1&hublim=0&tor=1&torm=hub&dubonly=1");
  const perRes = bridge.sortAndCapTorrentHubStreams(sample, perCfg, ["tr"], 7200, false);
  assert.equal(perRes.length, 1);
  assert.equal(perRes[0]._torStream.url, "magnet:?xt=urn:btih:d1080_hevc");
});

test("computeHubRequestBudgets derives tight phase and waitHubTurn deadlines from nuvioScrapeSec", () => {
  const start = 100000;
  const b15Mix = bridge.computeHubRequestBudgets(15, { isMix: true, manyLangs: false, hubStartMs: start, now: start });
  assert.equal(b15Mix.workCeilingMs, 24000);
  assert.equal(b15Mix.mixCollectBudgetMs, 20500);
  assert.equal(b15Mix.enrichDeadlineAt, start + 24000 - 3200);
  assert.equal(b15Mix.seqDeadlineAt, start + 25500);
  assert.ok(b15Mix.workDeadlineAt < start + 50000);

  const b15Lang = bridge.computeHubRequestBudgets(15, { isMix: false, shouldInjectHubMix: true, hubStartMs: start, now: start });
  assert.equal(b15Lang.workCeilingMs, 22500);
  assert.equal(b15Lang.enrichDeadlineAt, start + 22500 - 3000);
  // If a sibling hub already spent 10s doing its own work, seqWaitMs only waits up to seqDeadlineAt (15.5s left, not 25.5s)
  const b15Later = bridge.computeHubRequestBudgets(15, { isMix: false, hubStartMs: start, now: start + 10000 });
  assert.equal(b15Later.seqWaitMs, 15500);

  const b20Mix = bridge.computeHubRequestBudgets(20, { isMix: true, manyLangs: false, hubStartMs: start, now: start });
  assert.equal(b20Mix.workCeilingMs, 29000);
  assert.equal(b20Mix.mixCollectBudgetMs, 25500);
  assert.equal(b20Mix.seqDeadlineAt, start + 30500);

  // Max scrape timeout (34s) stays strictly below NUVIO_HARD_CEILING_MS (50s)
  const b34Mix = bridge.computeHubRequestBudgets(34, { isMix: true, manyLangs: false, hubStartMs: start, now: start });
  assert.equal(b34Mix.workCeilingMs, 43000);
  assert.ok(b34Mix.seqDeadlineAt <= start + 49500);
});

test("mixMode=hub with langs=[tr], quals=[2160p], dubOnly=true pulls EN video donors and preserves 1080p TR audio donors", async () => {
  const cfg = bridge.parseConfig("langs=tr&quals=2160p&mix=1&mixm=hub&dubonly=1");
  assert.equal(cfg.mixOn, true);
  assert.equal(cfg.mixMode, "hub");
  assert.equal(cfg.dubOnly, true);
  assert.deepEqual(cfg.quals, ["2160p"]);

  // Single non-EN language hub pulls EN as cross-language video donor hub
  assert.deepEqual(bridge.resolveHubMixOtherLangs(cfg, "tr", ["tr"]), ["en"]);
  assert.deepEqual(bridge.resolveHubMixOtherLangs(cfg, "en", ["en"]), []);
  const cfgCustom = bridge.parseConfig("langs=tr&quals=2160p&mix=1&mixm=hub&mixsc=custom&mixl=tr");
  assert.deepEqual(bridge.resolveHubMixOtherLangs(cfgCustom, "tr", ["tr"]), ["en"]);
  const cfgMixHub = bridge.parseConfig("langs=tr&quals=2160p&mix=1&mixm=mixhub");
  assert.deepEqual(bridge.resolveHubMixOtherLangs(cfgMixHub, "tr", ["tr"]), []);

  // enrichAndApplyStreamControls with quals=[2160p], mixOn=true, dubOnly=true:
  // - picked stays empty (no standalone 1080p card leaks into 2160p-only hub)
  // - _audioDonors preserves live 1080p Turkish Dub streams while dropping Turkish Sub-only streams
  const trRaw = [
    {
      name: "1080p · Turkish Dub · HDFilm",
      title: "Deadpool & Wolverine 1080p Dublaj",
      url: "https://cdn.example.invalid/tr-dub-1080.mp4",
      _latencyMs: 120,
      _kbps: 4200,
      _durationSec: 7680,
      _audioLangs: ["tr"],
    },
    {
      name: "1080p · Turkish Sub · HDFilm",
      title: "Deadpool & Wolverine 1080p Altyazili",
      url: "https://cdn.example.invalid/tr-sub-1080.mp4",
      _latencyMs: 110,
      _kbps: 4100,
      _durationSec: 7680,
      _audioLangs: ["en"],
      _subLangs: ["tr"],
    },
  ];
  const pickedTr = await bridge.enrichAndApplyStreamControls(trRaw, cfg, false, {
    slug: "tr",
    mediaKey: "movie|tmdb:533535",
    deadlineAt: Date.now() + 200,
    expectedDurationSec: 7680,
    origLang: "en",
    collectAudioDonors: true,
  });
  assert.equal(pickedTr.length, 0);
  assert.equal(pickedTr._audioDonors.length, 1);
  assert.equal(pickedTr._audioDonors[0].url, "https://cdn.example.invalid/tr-dub-1080.mp4");

  // Pair 4K EN video donor with preserved 1080p TR Dub audio donor
  const enVideo = {
    name: "2160p · English · ShowBox",
    title: "Deadpool & Wolverine 2160p HEVC",
    url: "https://cdn.example.invalid/en-4k.mp4",
    _realRes: "2160p",
    _latencyMs: 95,
    _kbps: 18500,
    _durationSec: 7680,
    _hubLang: "en",
    _origLang: "en",
    _audioLangs: ["en"],
  };
  const donors = bridge.pickAudioDonorsForLang(pickedTr._audioDonors, "tr", enVideo.url, cfg, enVideo);
  assert.equal(donors.length, 1);
  assert.equal(donors[0].url, "https://cdn.example.invalid/tr-dub-1080.mp4");
  const merged = bridge.buildMergedStreamEntry(
    enVideo,
    [{ langCode: "tr", primary: donors[0], fallbacks: donors.slice(1) }],
    "tr",
    "movie|tmdb:533535",
    cfg,
    [],
    7680
  );
  assert.equal(merged._isMergedMux, true);
  assert.equal(merged._realRes, "2160p");
});

test("unreleased, disabled slug, and aborted scrapes do not record false hub_empty telemetry", async () => {
  assert.equal(bridge.shouldRecordHubTelemetry({ aborted: false, unreleased: false, disabledSlug: false }), true);
  assert.equal(bridge.shouldRecordHubTelemetry({ aborted: true }), false);
  assert.equal(bridge.shouldRecordHubTelemetry({ unreleased: true }), false);
  assert.equal(bridge.shouldRecordHubTelemetry({ disabledSlug: true }), false);

  const telemetry = require("../mega-bridge/telemetry.js");
  const beforeSnap = telemetry.getStatsSnapshot ? telemetry.getStatsSnapshot() : null;
  const beforeZero = beforeSnap?.metrics?.zeroStreamRequests ?? 0;
  const beforeHubReqs = beforeSnap?.metrics?.hubRequests ?? 0;

  // Request disabled mix hub (mixMode=hub) and excluded language slug (de when langs=tr)
  const runReq = (reqPath) => new Promise((resolve, reject) => {
    const chunks = [];
    const req = { url: reqPath, method: "GET", headers: { host: "127.0.0.1:17410" }, socket: { remoteAddress: "127.0.0.1" } };
    const res = {
      statusCode: 0,
      headers: {},
      writeHead(code, hdrs) { this.statusCode = code; Object.assign(this.headers, hdrs || {}); },
      setHeader(k, v) { this.headers[String(k).toLowerCase()] = v; },
      end(buf) {
        if (buf) chunks.push(Buffer.isBuffer(buf) ? buf : Buffer.from(String(buf)));
        resolve({ status: this.statusCode, body: Buffer.concat(chunks).toString("utf8") });
      },
    };
    Promise.resolve(bridge.handleHttpRequest(req, res)).catch(reject);
  });

  const rMixOff = await runReq("/c/langs=tr&mix=1&mixm=hub/nuvio-repo/hub/mix?tmdbId=533535&mediaType=movie");
  assert.equal(rMixOff.status, 200);
  assert.deepEqual(JSON.parse(rMixOff.body), []);

  const rLangOff = await runReq("/c/langs=tr&mix=1&mixm=hub/nuvio-repo/hub/de?tmdbId=533535&mediaType=movie");
  assert.equal(rLangOff.status, 200);
  assert.deepEqual(JSON.parse(rLangOff.body), []);

  if (beforeSnap) {
    const afterSnap = telemetry.getStatsSnapshot();
    assert.equal(afterSnap.metrics.zeroStreamRequests, beforeZero);
    assert.equal(afterSnap.metrics.hubRequests, beforeHubReqs);
  }
});

test("fetchProxyUpstream retries transient TLS socket disconnects and 403/400 with Referer/Origin stripped, but never retries SSRF or abort errors", async () => {
  // 1) Transient TLS socket disconnect -> 1-time retry succeeds
  let tlsCalls = 0;
  const tlsFetch = async () => {
    tlsCalls++;
    if (tlsCalls === 1) {
      const e = new Error("Client network socket disconnected before secure TLS connection was established");
      e.code = "ECONNRESET";
      throw e;
    }
    return { res: new Response("ok-data", { status: 200 }), finalUrl: "https://cdn.example.invalid/video.ts" };
  };
  const rTls = await bridge.fetchProxyUpstream("https://cdn.example.invalid/video.ts", { method: "GET", headers: {} }, null, () => true, tlsFetch);
  assert.equal(tlsCalls, 2);
  assert.equal(rTls.res.status, 200);

  // 2) 403 with Referer/Origin -> 1-time retry with Referer & Origin stripped succeeds
  const seenHeaders = [];
  const refFetch = async (_u, init) => {
    seenHeaders.push({ ...(init?.headers || {}) });
    if (seenHeaders.length === 1) {
      return { res: new Response("Forbidden", { status: 403 }), finalUrl: "https://r2.example.invalid/file.mp4" };
    }
    return { res: new Response("media-bytes", { status: 200 }), finalUrl: "https://r2.example.invalid/file.mp4" };
  };
  const r403 = await bridge.fetchProxyUpstream(
    "https://r2.example.invalid/file.mp4",
    { method: "GET", headers: { Referer: "https://site.invalid/", Origin: "https://site.invalid", "User-Agent": "TestUA" } },
    null,
    () => true,
    refFetch
  );
  assert.equal(seenHeaders.length, 2);
  assert.equal(seenHeaders[0].Referer, "https://site.invalid/");
  assert.equal(seenHeaders[1].Referer, undefined);
  assert.equal(seenHeaders[1].Origin, undefined);
  assert.equal(seenHeaders[1]["User-Agent"], "TestUA");
  assert.equal(r403.res.status, 200);

  // 3) SSRF / blocked target error -> NEVER retried
  let ssrfCalls = 0;
  const ssrfFetch = async () => {
    ssrfCalls++;
    const e = new Error("Blocked private IP target");
    e.code = "SSRF_BLOCKED";
    e.status = 403;
    throw e;
  };
  await assert.rejects(
    () => bridge.fetchProxyUpstream("http://169.254.169.254/latest", { method: "GET", headers: {} }, null, () => true, ssrfFetch),
    /Blocked private IP/
  );
  assert.equal(ssrfCalls, 1);

  // 4) AbortError -> NEVER retried
  let abortCalls = 0;
  const abortFetch = async () => {
    abortCalls++;
    const e = new Error("The operation was aborted");
    e.name = "AbortError";
    throw e;
  };
  await assert.rejects(
    () => bridge.fetchProxyUpstream("https://cdn.example.invalid/abort.ts", { method: "GET", headers: {} }, null, () => true, abortFetch),
    /aborted/
  );
  assert.equal(abortCalls, 1);
});

test("probeOneStreamMetric strips Referer/Origin on 403 recovery and marks persistent 403/429 streams dead", async () => {
  // 1) Recovery when stripping Referer/Origin succeeds
  const streamRec = {
    name: "1080p · R2Direct",
    title: "Movie 1080p",
    url: "https://r2.example.invalid/signed.mp4",
    behaviorHints: { proxyHeaders: { request: { Referer: "https://ref.invalid/", Origin: "https://ref.invalid", "User-Agent": "UA" } } },
  };
  const recFetch = async (_u, init) => {
    const h = init?.headers || {};
    const hasRef = Object.keys(h).some(k => k.toLowerCase() === "referer" || k.toLowerCase() === "origin");
    if (hasRef) {
      return { res: new Response("Forbidden", { status: 403 }), finalUrl: streamRec.url };
    }
    return {
      res: new Response(Buffer.alloc(512, 0x00), { status: 206, headers: { "content-type": "video/mp4", "content-range": "bytes 0-511/100000000" } }),
      finalUrl: streamRec.url,
    };
  };
  const mRec = await bridge.probeOneStreamMetric(streamRec, false, null, { fetchFn: recFetch, bypassCache: true });
  assert.equal(mRec.isDead, false);
  assert.equal(mRec.stripReferer, true);
  assert.ok(mRec.latencyMs > 0);
  assert.equal(streamRec.behaviorHints.proxyHeaders.request.Referer, undefined);
  assert.equal(streamRec.behaviorHints.proxyHeaders.request.Origin, undefined);
  assert.equal(streamRec.behaviorHints.proxyHeaders.request["User-Agent"], "UA");

  // 2) Persistent 403 -> marked dead
  const stream403 = { name: "1080p · Broken403", url: "https://broken.example.invalid/403.mp4" };
  const m403 = await bridge.probeOneStreamMetric(stream403, false, null, {
    fetchFn: async () => ({ res: new Response("Forbidden", { status: 403 }), finalUrl: stream403.url }),
    bypassCache: true,
  });
  assert.equal(m403.isDead, true);

  // 3) Non-HTML 429 stays soft-failed (unverified, not dead); HTML 429 is marked dead
  const stream429 = { name: "1080p · RateLimited", url: "https://broken.example.invalid/429.mp4" };
  const m429 = await bridge.probeOneStreamMetric(stream429, false, null, {
    fetchFn: async () => ({ res: new Response('{"error":"rate limit"}', { status: 429, headers: { "content-type": "application/json" } }), finalUrl: stream429.url }),
    bypassCache: true,
  });
  assert.equal(m429.isDead, false);
  assert.equal(m429.latencyMs, null);

  const stream429Html = { name: "1080p · RateLimitedHtml", url: "https://broken.example.invalid/429-html.mp4" };
  const m429Html = await bridge.probeOneStreamMetric(stream429Html, false, null, {
    fetchFn: async () => ({ res: new Response("<html>Too Many Requests</html>", { status: 429, headers: { "content-type": "text/html" } }), finalUrl: stream429Html.url }),
    bypassCache: true,
  });
  assert.equal(m429Html.isDead, true);
});

test("verifyStreamReady unwraps HTML redirect media URLs on a single hop and fails on plain HTML", async () => {
  // SSRF hardening: extractHtmlRedirectMediaUrl rejects internal hub/bridge & private targets
  assert.equal(
    bridge.extractHtmlRedirectMediaUrl("https://hubcloud.example.invalid/dl?link=" + encodeURIComponent("http://127.0.0.1:7000/px/secret")),
    null
  );
  assert.equal(
    bridge.extractHtmlRedirectMediaUrl("https://hubcloud.example.invalid/dl?link=" + encodeURIComponent("http://127.0.0.1:7100/stream/movie/1.json")),
    null
  );
  assert.equal(
    bridge.extractHtmlRedirectMediaUrl("https://hubcloud.example.invalid/dl?link=" + encodeURIComponent("http://169.254.169.254/latest/meta-data")),
    null
  );
  assert.equal(
    bridge.extractHtmlRedirectMediaUrl("https://hubcloud.example.invalid/dl?link=" + encodeURIComponent("http://10.0.0.5/internal.mp4")),
    null
  );

  const targetMedia = "https://cdn-media.example.invalid/movie-4k.mp4";
  const interUrl = "https://hubcloud.example.invalid/dl?link=" + encodeURIComponent(targetMedia);
  const candOk = { url: interUrl, headers: {}, isHls: false };
  const seen = [];
  const okFetch = async (u) => {
    seen.push(u);
    if (u === interUrl) {
      return {
        res: new Response("<!doctype html><html><body>Redirecting...</body></html>", { status: 200, headers: { "content-type": "text/html" } }),
        finalUrl: interUrl,
      };
    }
    return {
      res: new Response(Buffer.alloc(32768, 0x42), { status: 206, headers: { "content-type": "video/mp4" } }),
      finalUrl: targetMedia,
    };
  };
  const rOk = await bridge.verifyStreamReady(candOk, 5000, { fetchFn: okFetch });
  assert.equal(rOk.ok, true);
  assert.equal(rOk.resolvedUrl, targetMedia);
  assert.equal(candOk.url, targetMedia);
  assert.equal(candOk.isHls, false);
  assert.deepEqual(seen, [interUrl, targetMedia]);

  // Unwrapping HTML redirect to an HLS stream syncs cand.isHls = true
  const targetHls = "https://cdn-media.example.invalid/stream/playlist";
  const interHlsUrl = "https://hubcloud.example.invalid/dl?link=" + encodeURIComponent(targetHls);
  const candHls = { url: interHlsUrl, headers: {}, isHls: false };
  const rHls = await bridge.verifyStreamReady(candHls, 5000, {
    fetchFn: async (u) => {
      if (u === interHlsUrl) {
        return { res: new Response("<html>Redirect</html>", { status: 200, headers: { "content-type": "text/html" } }), finalUrl: interHlsUrl };
      }
      if (u === targetHls) {
        return { res: new Response("#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:60\n#EXTINF:60.0,\nseg0.ts\n#EXTINF:60.0,\nseg1.ts\n#EXT-X-ENDLIST\n", { status: 200, headers: { "content-type": "application/vnd.apple.mpegurl" } }), finalUrl: targetHls };
      }
      return { res: new Response(Buffer.alloc(16384, 0x47), { status: 200, headers: { "content-type": "video/mp2t" } }), finalUrl: u };
    },
  });
  assert.equal(rHls.ok, true);
  assert.equal(candHls.url, targetHls);
  assert.equal(candHls.isHls, true);

  // Plain HTML with no redirect media URL still fails with html_response
  const candPlain = { url: "https://hubcloud.example.invalid/error", headers: {}, isHls: false };
  const rPlain = await bridge.verifyStreamReady(candPlain, 5000, {
    fetchFn: async () => ({
      res: new Response("<html><body>File not found</body></html>", { status: 200, headers: { "content-type": "text/html" } }),
      finalUrl: candPlain.url,
    }),
  });
  assert.equal(rPlain.ok, false);
  assert.equal(rPlain.reason, "html_response");
});

test("parseConfig, resolveTrCatalogOpts, and manifestForConfig support custom catalog language, Watch Next, offCat visibility, torm=both, and fbto=auto", () => {
  const cfg = bridge.parseConfig("langs=en,tr&fb=1&fbto=auto&tor=1&torm=both&trcat=1&trcatm=custom&trcatlang=tr&trcatl=tr_trending,tr_watchnext&offcat=lanettirr_cat_tr_trending_series,lanettirr_tv_en");
  assert.equal(cfg.failover, true);
  assert.equal(cfg.failoverAuto, true);
  assert.equal(cfg.torMode, "both");
  assert.equal(cfg.trCatLangs, "custom");
  assert.equal(cfg.trCatLang, "tr");
  assert.deepEqual(cfg.offCat, ["lanettirr_cat_tr_trending_series", "lanettirr_tv_en"]);

  const catOpts = bridge.resolveTrCatalogOpts(cfg, ["en", "tr"]);
  assert.deepEqual(catOpts, { langs: ["tr"], langMode: "single" });

  const m = bridge.manifestForConfig(cfg, { catalogOnly: true });
  const ids = m.catalogs.map(c => c.id);
  assert.ok(ids.includes("lanettirr_cat_tr_trending_movie"), "TR trending movie catalog should appear even when EN is primary hub");
  assert.ok(!ids.includes("lanettirr_cat_tr_trending_series"), "offCat should hide disabled TR trending series catalog");
  assert.ok(!ids.includes("lanettirr_cat_en_trending_movie"), "custom TR catalog language must not emit EN catalogs");
  assert.ok(ids.includes("lanettirr_cat_tr_watchnext_movie"), "Watch Next movie catalog should appear when enabled");
  assert.ok(ids.includes("lanettirr_cat_tr_watchnext_series"), "Watch Next series catalog should appear when enabled");
  assert.ok(!ids.includes("lanettirr_tv_en"), "offCat should hide disabled Live TV EN catalog");
  assert.ok(ids.includes("lanettirr_tv_tr"), "Live TV TR catalog should remain visible");

  // Merged layout combines Watch Next into _all
  const mergedCfg = bridge.parseConfig("langs=en,tr&trcat=1&trcatm=custom&trcatlang=tr&trcatl=tr_watchnext&trcatj=1&ltv=0&kt=0");
  const mMerged = bridge.manifestForConfig(mergedCfg, { catalogOnly: true });
  assert.deepEqual(mMerged.catalogs.map(c => c.id), ["lanettirr_cat_tr_watchnext_all"]);
});

test("computeAutoFailoverSec maps measured internet speed, RTT, and low-memory margin accurately", () => {
  assert.equal(bridge.computeAutoFailoverSec(150, 40, { isLowMem: false }), 8);
  assert.equal(bridge.computeAutoFailoverSec(70, 50, { isLowMem: false }), 10);
  assert.equal(bridge.computeAutoFailoverSec(30, 80, { isLowMem: false }), 12);
  assert.equal(bridge.computeAutoFailoverSec(15, 100, { isLowMem: false }), 15);
  assert.equal(bridge.computeAutoFailoverSec(8, 120, { isLowMem: false }), 20);
  assert.equal(bridge.computeAutoFailoverSec(3, 150, { isLowMem: false }), 28);
  assert.equal(bridge.computeAutoFailoverSec(80, 750, { isLowMem: false }), 12);
  assert.equal(bridge.computeAutoFailoverSec(80, 1400, { isLowMem: true }), 17);
  assert.equal(bridge.computeAutoFailoverSec(0, 50, { isLowMem: false }), 15);
  assert.equal(bridge.computeAutoFailoverSec(null, null, { isLowMem: false }), 15);
});

test("tr-catalog Watch Next merges TMDB recommendations from watch history, excludes watched IDs, and falls back to /similar", async () => {
  const { createTrCatalogManager } = require("../mega-bridge/tr-catalog.js");
  const origFetch = global.fetch;
  const calledUrls = [];
  global.fetch = async (url) => {
    calledUrls.push(String(url));
    const u = String(url);
    if (u.includes("/movie/101/recommendations")) {
      return new Response(JSON.stringify({ results: [{ id: 102, title: "Already Watched", release_date: "2020-01-01" }, { id: 201, title: "Rec One", release_date: "2021-05-01", vote_average: 8.1 }] }), { status: 200 });
    }
    if (u.includes("/movie/102/recommendations")) {
      return new Response(JSON.stringify({ results: [] }), { status: 200 });
    }
    if (u.includes("/movie/102/similar")) {
      return new Response(JSON.stringify({ results: [{ id: 202, title: "Sim Two", release_date: "2022-03-01", vote_average: 7.4 }, { id: 201, title: "Rec One Dup" }] }), { status: 200 });
    }
    if (u.includes("/movie/201/external_ids")) return new Response(JSON.stringify({ imdb_id: "tt0000201" }), { status: 200 });
    if (u.includes("/movie/202/external_ids")) return new Response(JSON.stringify({ imdb_id: "tt0000202" }), { status: 200 });
    return new Response(JSON.stringify({ results: [] }), { status: 200 });
  };
  try {
    const mgr = createTrCatalogManager({
      tmdbKeys: ["testkey"],
      getWatchHistory: (t) => t === "movie" ? [{ tmdbId: 101 }, { tmdbId: 102 }] : [],
    });
    const out = await mgr.getCatalogMetas("lanettirr_cat_tr_watchnext_movie", "movie", { langs: ["tr"] });
    assert.deepEqual(out.metas.map(m => m.id), ["tt0000201", "tt0000202"]);
    assert.ok(calledUrls.some(u => u.includes("/movie/101/recommendations") && u.includes("language=tr-TR")));
    assert.ok(calledUrls.some(u => u.includes("/movie/102/similar")));
  } finally {
    global.fetch = origFetch;
  }
});

test('custom Stremio addon validation, URL resolution, stream fetching, and SSRF filtering', async () => {
  const stNorm = bridge.validateCustomRepoUrl('stremio://addon.example.com/cfg/manifest.json');
  assert.equal(stNorm.ok, true);
  assert.equal(stNorm.url, 'https://addon.example.com/cfg/manifest.json');
  assert.equal(bridge.validateCustomRepoUrl('stremio://127.0.0.1/manifest.json').ok, false);
  assert.equal(bridge.validateCustomRepoUrl('https://addon.example.com/' + 'a'.repeat(900) + '/manifest.json').ok, true);

  const cands = bridge.buildCustomRepoCandidates('https://addon.example.com/cfg/configure', 'stremio');
  assert.equal(cands[0], 'https://addon.example.com/cfg/manifest.json');

  const validStremio = {
    id: 'org.demo.4k',
    version: '1.2.0',
    name: 'Demo 4K Addon',
    resources: [{ name: 'stream', types: ['movie', 'series'], idPrefixes: ['tt', 'tmdb:'] }],
    types: ['movie', 'series'],
  };
  const okPayload = bridge.validateCustomRepoPayload('stremio', validStremio);
  assert.equal(okPayload.ok, true);
  assert.equal(okPayload.name, 'Demo 4K Addon');
  assert.deepEqual(okPayload.manifestInfo.idPrefixes, ['tt', 'tmdb:']);
  assert.equal(bridge.validateCustomRepoPayload('nuvio', validStremio).ok, false);
  assert.equal(bridge.validateCustomRepoPayload('stremio', { id: 'cat.only', name: 'Catalog Only', resources: ['catalog'], types: ['movie'] }).ok, false);
  assert.equal(bridge.validateCustomRepoPayload('stremio', { id: 'tv.only', name: 'TV Only', resources: ['stream'], types: ['tv'] }).ok, false);

  const mockFetch = async (url) => {
    if (url === 'https://addon.example.com/cfg/manifest.json') {
      return { res: { ok: true, status: 200, text: async () => JSON.stringify(validStremio) }, finalUrl: url };
    }
    if (url === 'https://addon.example.com/cfg/stream/series/tt0903747%3A1%3A1.json') {
      return {
        res: {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({
            streams: [
              {
                name: 'Demo 4K Addon',
                title: 'Breaking Bad S01E01 2160p HDR 6.4 GB',
                url: 'https://cdn.example.com/bb-4k.mp4',
                behaviorHints: { proxyHeaders: { request: { Referer: 'https://cdn.example.com/', 'Bad\r\nKey': 'x' } } },
              },
              { name: 'Local SSRF', title: '1080p', url: 'http://127.0.0.1:17410/secret' },
              { name: 'Meta SSRF', title: '1080p', url: 'http://169.254.169.254/latest/meta-data' },
            ],
          }),
        },
        finalUrl: url,
      };
    }
    return { res: { ok: false, status: 404, text: async () => 'Not Found' }, finalUrl: url };
  };

  const resolved = await bridge.resolveAndVerifyCustomRepo('https://addon.example.com/cfg/configure', 'stremio', { skipDns: true, fetchImpl: mockFetch });
  assert.equal(resolved.ok, true);
  assert.equal(resolved.url, 'https://addon.example.com/cfg/manifest.json');
  assert.equal(resolved.name, 'Demo 4K Addon');

  assert.equal(
    bridge.buildCustomStremioStreamUrl('https://addon.example.com/cfg/manifest.json', 'series', 'tt0903747:1:1'),
    'https://addon.example.com/cfg/stream/series/tt0903747%3A1%3A1.json'
  );

  const prov = bridge.buildCustomStremioProvider(
    { id: 'abc123', type: 'stremio', name: 'Demo 4K Addon', url: resolved.url, manifestInfo: resolved.manifestInfo },
    { fetchImpl: mockFetch, allowTorHttp: false }
  );
  assert.equal(bridge.isColdTier04kEn(prov), true);
  const streams = await prov.getStreams('tt0903747', 'tv', 1, 1, { timeoutMs: 5000 });
  assert.equal(streams.length, 1);
  assert.equal(streams[0].url, 'https://cdn.example.com/bb-4k.mp4');
  assert.equal(streams[0].quality, '2160p');
  assert.equal(streams[0].size, '6.4 GB');
  assert.deepEqual(streams[0].headers, { Referer: 'https://cdn.example.com/' });
});

test('RPDB config sanitization, redaction, non-mutating poster rewrite, and lightweight collections JSON', async () => {
  const cfgOk = bridge.parseConfig('langs=tr,en&rpdb=t0-free-rpdb');
  assert.equal(cfgOk.rpdb, 't0-free-rpdb');
  const cfgBad = bridge.parseConfig('langs=tr&rpdb=../../etc/passwd');
  assert.equal(cfgBad.rpdb, '');
  assert.equal(
    bridge.redactSensitiveUrlForLog('/c/langs=tr&rpdb=t3-secret-key&tordbk=rd123/manifest.json'),
    '/c/langs=tr&rpdb=<redacted>&tordbk=<redacted>/manifest.json'
  );

  const { createTrCatalogManager, buildRpdbPosterUrl, buildCollectionsJson } = require('../mega-bridge/tr-catalog.js');
  assert.equal(
    buildRpdbPosterUrl('t0-free-rpdb', { id: 'tt0903747', type: 'series' }),
    'https://api.ratingposterdb.com/t0-free-rpdb/imdb/poster-default/tt0903747.jpg?fallback=true'
  );
  assert.equal(
    buildRpdbPosterUrl('t0-free-rpdb', { id: 'tmdb:550', tmdbId: 550, type: 'movie' }),
    'https://api.ratingposterdb.com/t0-free-rpdb/tmdb/poster-default/movie-550.jpg?fallback=true'
  );

  const origFetch = global.fetch;
  global.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/trending/movie/week')) {
      return new Response(JSON.stringify({ results: [{ id: 550, title: 'Fight Club', poster_path: '/fc.jpg', release_date: '1999-10-15', vote_average: 8.4 }] }), { status: 200 });
    }
    if (u.includes('/movie/550/external_ids')) {
      return new Response(JSON.stringify({ imdb_id: 'tt0137523' }), { status: 200 });
    }
    return new Response(JSON.stringify({ results: [] }), { status: 200 });
  };
  try {
    const mgr = createTrCatalogManager({ tmdbKeys: ['testkey'] });
    const plain = await mgr.getCatalogMetas('lanettirr_cat_tr_trending_movie', 'movie', { langs: ['tr'] });
    assert.equal(plain.metas[0].poster, 'https://image.tmdb.org/t/p/w500/fc.jpg');
    const rated = await mgr.getCatalogMetas('lanettirr_cat_tr_trending_movie', 'movie', { langs: ['tr'], rpdbKey: 't0-free-rpdb' });
    assert.equal(rated.metas[0].poster, 'https://api.ratingposterdb.com/t0-free-rpdb/imdb/poster-default/tt0137523.jpg?fallback=true');
    const plainAgain = await mgr.getCatalogMetas('lanettirr_cat_tr_trending_movie', 'movie', { langs: ['tr'] });
    assert.equal(plainAgain.metas[0].poster, 'https://image.tmdb.org/t/p/w500/fc.jpg');
  } finally {
    global.fetch = origFetch;
  }

  const trCols = buildCollectionsJson({ langs: ['tr'] });
  assert.equal(Array.isArray(trCols), true);
  assert.equal(trCols.length, 2);
  assert.equal(trCols[0].id, 'lanettirr_discover');
  assert.equal(trCols[1].id, 'lanettirr_platforms');
  assert.ok(trCols[0].folders.length <= 8 && trCols[1].folders.length <= 8);
  assert.equal(trCols[0].folders[0].tileShape, 'POSTER');
  assert.equal(trCols[0].folders[0].sources[0].provider, 'tmdb');
  assert.equal(trCols[0].folders[0].sources[0].tmdbSourceType, 'DISCOVER');
  assert.equal(trCols[1].folders[0].sources[0].filters.watch_region, 'TR');
});

test('provider health classification and snapshot aggregation cover mega-bridge, TR Hub, and torrents', () => {
  const now = 2000000;
  assert.equal(bridge.classifyProviderHealth({ runs: 0, fails: 0 }, now), null);
  assert.equal(bridge.classifyProviderHealth({ runs: 4, hits: 3, avgMs: 420 }, now).status, 'fast');
  assert.equal(bridge.classifyProviderHealth({ runs: 4, hits: 3, avgMs: 2100 }, now).status, 'ok');
  assert.equal(bridge.classifyProviderHealth({ runs: 4, hits: 1, avgMs: 4200 }, now).status, 'slow');
  assert.equal(bridge.classifyProviderHealth({ runs: 4, hits: 0, timeouts: 2, timeoutStreak: 2, avgMs: 6000 }, now).status, 'fail');
  const cd = bridge.classifyProviderHealth({ runs: 2, fails: 2, cooldownUntil: now + 90000 }, now);
  assert.equal(cd.status, 'cooldown');
  assert.equal(cd.cooldownSec, 90);

  bridge.recordProviderPerf('unit_fast_prov', 2, 310, { hits4k: 1, timedOut: false });
  const snap = bridge.buildProviderHealthSnapshot({
    now,
    trHubStats: {
      FilmModu: { ms: 950, runs: 10, hits: 8, fail: 0, until: 0, last0: now - 1000 },
      SlowTr: { ms: 4400, runs: 5, hits: 0, fail: 2, until: now + 120000, last0: now - 500 },
    },
  });
  assert.equal(snap.ok, true);
  assert.equal(snap.providers['p:unit_fast_prov'].status, 'fast');
  assert.equal(snap.providers['tr_cs3:filmmodu'].status, 'fast');
  assert.equal(snap.providers['tr_nuvio:filmmodu'].avgMs, 950);
  assert.equal(snap.providers['tr_cs3:slowtr'].status, 'cooldown');
  assert.equal(snap.providers['tr_cs3:slowtr'].cooldownSec, 120);
});

test('DoH wire encoding/decoding, mode normalization, and SSRF guard in pinned-net', async () => {
  const pn = await import('../unified/pinned-net.mjs');
  assert.equal(pn.normalizeDohMode('cf'), 'cloudflare');
  assert.equal(pn.normalizeDohMode('9.9.9.9'), 'quad9');
  assert.equal(pn.normalizeDohMode('google'), 'google');
  assert.equal(pn.normalizeDohMode('unknown'), 'off');

  const q = pn.encodeDnsQueryA('example.com');
  assert.ok(Buffer.isBuffer(q) && q.length > 12);
  // Build synthetic valid A-record DNS response matching q (1 answer: 93.184.216.34)
  const resp = Buffer.concat([
    Buffer.from([0x12, 0x34, 0x81, 0x80, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00]),
    q.subarray(12),
    Buffer.from([0xc0, 0x0c, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0x00, 0x3c, 0x00, 0x04, 93, 184, 216, 34]),
  ]);
  assert.deepEqual(pn.decodeDnsResponseA(resp), ['93.184.216.34']);
  // Non-zero rcode (NXDOMAIN=3) must decode empty
  const nxResp = Buffer.from(resp);
  nxResp[3] = 0x83;
  assert.deepEqual(pn.decodeDnsResponseA(nxResp), []);

  const prev = pn.getDohMode();
  try {
    pn.setDohMode('cloudflare');
    assert.equal(pn.getDohMode(), 'cloudflare');
    assert.equal(await pn.resolvePublicHost('localhost'), null);
    assert.equal(await pn.resolvePublicHost('127.0.0.1'), null);
    assert.equal(await pn.resolvePublicHost('192.168.1.5'), null);
  } finally {
    pn.setDohMode(prev);
  }
});

test('TV & player compatibility filters (Dolby Vision, HDR, Remux, max GB)', () => {
  const cfg = bridge.parseConfig('langs=en,tr&nodv=1&nohdr=1&noremux=1&maxgb=15');
  assert.equal(cfg.noDv, true);
  assert.equal(cfg.noHdr, true);
  assert.equal(cfg.noRemux, true);
  assert.equal(cfg.maxGb, 15);

  assert.equal(bridge.isStreamCompatAllowed({ name: 'Movie 2160p Dolby Vision 8 GB' }, { noDv: true }), false);
  assert.equal(bridge.isStreamCompatAllowed({ name: 'Movie 2160p DV 8 GB', _mediaMeta: { hdr: 'DV' } }, { noDv: true }), false);
  assert.equal(bridge.isStreamCompatAllowed({ name: 'Movie 1080p DVD Rip 2 GB' }, { noDv: true }), true);
  assert.equal(bridge.isStreamCompatAllowed({ name: 'Movie 2160p HDR10+ 10 GB' }, { noHdr: true }), false);
  assert.equal(bridge.isStreamCompatAllowed({ name: 'Movie 2160p SDR 10 GB' }, { noHdr: true }), true);
  assert.equal(bridge.isStreamCompatAllowed({ name: 'Movie 1080p BD-REMUX 28 GB' }, { noRemux: true }), false);
  assert.equal(bridge.isStreamCompatAllowed({ name: 'Movie 1080p BluRay 12 GB' }, { noRemux: true }), true);
  assert.equal(bridge.isStreamCompatAllowed({ name: 'Movie 2160p 22.5 GB' }, { maxGb: 15 }), false);
  assert.equal(bridge.isStreamCompatAllowed({ name: 'Movie 2160p 11.2 GB' }, { maxGb: 15 }), true);
  assert.equal(bridge.isStreamCompatAllowed({ name: 'Movie 1080p HLS' }, { maxGb: 15 }), true);
});

test('Debrid account key tester validates providers and redacts secrets', async () => {
  assert.equal(
    bridge.redactSensitiveUrlForLog('https://api.alldebrid.com/v4/user?apikey=secret999&key=other888'),
    'https://api.alldebrid.com/v4/user?apikey=<redacted>&key=<redacted>'
  );
  assert.equal((await bridge.testDebridAccount('invalid', 'abc')).ok, false);
  assert.equal((await bridge.testDebridAccount('realdebrid', '')).ok, false);

  const futureIso = new Date(Date.now() + 25 * 86400 * 1000).toISOString();
  const mockFetch = async (url, init) => {
    if (url.includes('real-debrid.com') && init.headers.Authorization === 'Bearer rd-good') {
      return { res: { ok: true, status: 200, text: async () => JSON.stringify({ username: 'tester', type: 'premium', expiration: futureIso }) } };
    }
    if (url.includes('torbox.app') && init.headers.Authorization === 'Bearer tb-good') {
      return { res: { ok: true, status: 200, text: async () => JSON.stringify({ success: true, data: { email: 'u@x.com', plan: 1, premium_expires_at: futureIso } }) } };
    }
    return { res: { ok: false, status: 401, text: async () => JSON.stringify({ error: 'bad_token' }) } };
  };

  const rd = await bridge.testDebridAccount('realdebrid', 'rd-good', { fetchImpl: mockFetch });
  assert.equal(rd.ok, true);
  assert.equal(rd.valid, true);
  assert.equal(rd.premium, true);
  assert.ok(rd.daysLeft >= 24 && rd.daysLeft <= 26);

  const tb = await bridge.testDebridAccount('torbox', 'tb-good', { fetchImpl: mockFetch });
  assert.equal(tb.valid, true);
  assert.equal(tb.premium, true);

  const bad = await bridge.testDebridAccount('realdebrid', 'wrong', { fetchImpl: mockFetch });
  assert.equal(bad.ok, true);
  assert.equal(bad.valid, false);
});

test('MDBList URL validation, payload normalization, catalog defs, and RPDB poster integration', async () => {
  const pub = bridge.parseMdbListUrl('https://mdblist.com/lists/garycrawfordgc/latest-releases');
  assert.equal(pub.ok, true);
  assert.equal(pub.fetchUrl, 'https://mdblist.com/lists/garycrawfordgc/latest-releases/json');
  assert.equal(bridge.parseMdbListUrl('https://evil.example.com/lists/a/b').ok, false);
  assert.equal(bridge.parseMdbListUrl('http://mdblist.com/lists/a/b').ok, false);
  assert.equal(bridge.parseMdbListUrl('https://api.mdblist.com/lists/999/items').ok, false);
  const apiOk = bridge.parseMdbListUrl('https://api.mdblist.com/lists/999/items', 'mdb-key-123');
  assert.equal(apiOk.ok, true);
  assert.equal(apiOk.apiKey, 'mdb-key-123');

  const samplePayload = [
    { id: 550, title: 'Fight Club', imdb_id: 'tt0137523', mediatype: 'movie', release_year: 1999, adult: 0 },
    { id: 1396, title: 'Breaking Bad', imdb_id: 'tt0903747', mediatype: 'show', release_year: 2008, adult: 0 },
    { id: 9999, title: 'Blocked Adult', imdb_id: 'tt9999999', mediatype: 'movie', release_year: 2020, adult: 1 },
  ];
  const norm = bridge.normalizeMdbListPayload(samplePayload);
  assert.equal(norm.movies.length, 1);
  assert.equal(norm.series.length, 1);

  const fakeList = { id: 'aabb1122', name: 'Top Picks', fetchUrl: pub.fetchUrl, movieCount: 1, seriesCount: 1 };
  const defs = bridge.getMdbListCatalogDefs([fakeList], []);
  assert.deepEqual(defs.map(d => d.id), ['lanettirr_mdblist_aabb1122_movie', 'lanettirr_mdblist_aabb1122_series']);

  const metas = await bridge.fetchMdbListCatalogMetas(
    'lanettirr_mdblist_aabb1122_movie',
    'movie',
    { rpdbKey: 't0-free-rpdb', langs: ['tr'] },
    {
      lists: [fakeList],
      force: true,
      fetchImpl: async () => ({ res: { ok: true, status: 200, text: async () => JSON.stringify(samplePayload) } }),
    }
  );
  assert.equal(metas.metas.length, 1);
  assert.equal(metas.metas[0].id, 'tt0137523');
  assert.equal(metas.metas[0].poster, 'https://api.ratingposterdb.com/t0-free-rpdb/imdb/poster-default/tt0137523.jpg?fallback=true');
});

test('mixMode=both enables dedicated Mix Hub AND in-hub merging without hiding language hubs', () => {
  const cfg = bridge.parseConfig('langs=en,tr&mix=1&mixm=both&mixonly=1&mixlim=2');
  assert.equal(cfg.mixMode, 'both');
  assert.deepEqual(bridge.resolveHubMixOtherLangs(cfg, 'tr', ['en', 'tr']), ['en']);
  assert.deepEqual(bridge.resolveHubMixOtherLangs(cfg, 'en', ['en', 'tr']), ['tr']);
  assert.deepEqual(bridge.resolveHubMixOtherLangs(cfg, 'mix', ['en', 'tr']), []);
  const man = bridge.buildNuvioRepoManifest(cfg);
  const ids = (man.scrapers || []).map(s => s.id);
  assert.deepEqual(ids.slice(0, 3), ['hub_mix', 'hub_en', 'hub_tr']);
});

test('a phone without the QR session signs in with the code on the TV instead of an unknown password', async () => {
  const keys = ['LANETTIRR_TV_LAN_ADMIN', 'LANETTIRR_TV_PAIR_TOKEN', 'LANETTIRR_TV_PAIR_CODE'];
  const before = keys.map(k => process.env[k]);
  const call = async (method, url, { headers = {}, body = '', ip = '192.168.1.50' } = {}) => {
    const { Readable } = await import('node:stream');
    const req = Object.assign(Readable.from(body ? [Buffer.from(body)] : []), { method, url, headers: { host: '192.168.1.10:17410', ...headers }, socket: { remoteAddress: ip } });
    const out = { status: 0, headers: {}, body: '' };
    const res = {
      headersSent: false, writableEnded: false,
      setHeader(k, v) { out.headers[k.toLowerCase()] = v; },
      getHeader(k) { return out.headers[k.toLowerCase()]; },
      writeHead(s, h) { out.status = s; this.headersSent = true; for (const [k, v] of Object.entries(h || {})) out.headers[k.toLowerCase()] = v; return this; },
      write(c) { out.body += c; }, end(c) { if (c) out.body += c; this.writableEnded = true; },
      on() {}, once() {}, removeListener() {},
    };
    await bridge.handleHttpRequest(req, res);
    return out;
  };
  const enter = (code, opts = {}) => call('POST', '/tv-pair', { body: 'code=' + encodeURIComponent(code), ...opts });
  try {
    process.env.LANETTIRR_TV_LAN_ADMIN = '1';
    process.env.LANETTIRR_TV_PAIR_TOKEN = 'c'.repeat(32);
    process.env.LANETTIRR_TV_PAIR_CODE = '042137';
    const page = await call('GET', '/configure', { headers: { 'accept-language': 'tr-TR,tr' } });
    assert.equal(page.status, 401);
    assert.equal(page.headers['www-authenticate'], undefined);
    assert.match(page.body, /6 haneli kodu gir/);
    assert.match(page.body, /action="\/tv-pair"/);
    assert.doesNotMatch(page.body, /042137|cccc/);

    const wrong = await enter('111111');
    assert.equal(wrong.status, 403);
    assert.equal(wrong.headers['set-cookie'], undefined);
    assert.equal((await enter('042137', { headers: { 'sec-fetch-site': 'cross-site' } })).headers['set-cookie'], undefined);
    assert.equal((await enter('042137', { headers: { host: 'evil.example' } })).headers['set-cookie'], undefined);
    assert.equal((await enter('042137', { ip: '8.8.8.8' })).headers['set-cookie'], undefined);

    const ok = await enter('042 137');
    assert.equal(ok.status, 303);
    assert.equal(ok.headers.location, '/configure');
    const cookie = String(ok.headers['set-cookie']).split(';')[0];
    assert.match(ok.headers['set-cookie'], /Max-Age=2592000/);
    process.env.LANETTIRR_TV_PAIR_CODE = '999999'; // the TV app restarted: new code, same pairing
    assert.equal((await call('GET', '/configure', { headers: { cookie } })).status, 200);

    const stale = await call('GET', '/configure?pair=' + 'd'.repeat(32));
    assert.equal(stale.status, 403);
    assert.match(stale.body, /action="\/tv-pair"/);

    for (let i = 0; i < 10; i++) await enter('000000');
    const locked = await enter('999999');
    assert.equal(locked.status, 429);
    assert.equal(locked.headers['set-cookie'], undefined, 'the right code is refused while locked');

    process.env.LANETTIRR_TV_PAIR_CODE = ''; // older app without a code on screen
    const old = await call('GET', '/configure');
    assert.doesNotMatch(old.body, /<form/);
  } finally {
    keys.forEach((k, i) => { if (before[i] === undefined) delete process.env[k]; else process.env[k] = before[i]; });
  }
});


test('a website cannot read answers that may contain the Debrid key, apps still can', async () => {
  const baseUrl = 'http://127.0.0.1:' + addr.port;
  const foreign = ['https://evil.example', 'http://evil.example:17410', 'null', 'https://strem.io.evil.example', 'not a url'];
  const own = ['', 'http://127.0.0.1:17410', 'http://localhost:3000', 'http://tauri.localhost', 'tauri://localhost', 'http://192.168.1.20:17410', 'https://app.strem.io', 'https://web.stremio.com'];
  for (const o of foreign) assert.equal(bridge.isForeignWebsiteOrigin(o), true, o);
  for (const o of own) assert.equal(bridge.isForeignWebsiteOrigin(o), false, o);

  const save = (cfg) => fetch(baseUrl + '/api/save-config', { method: 'POST', headers: { 'content-type': 'application/json', 'x-lanettirr-token': adminToken }, body: JSON.stringify({ cfg }) });
  const cors = async (origin) => {
    const r = await fetch(baseUrl + '/saved/nuvio-repo/hub/torrent?mediaType=movie&tmdbId=1', { headers: origin ? { origin } : {} });
    await r.text();
    return r.headers.get('access-control-allow-origin');
  };
  const before = (await (await fetch(baseUrl + '/api/saved-config', { headers: { 'x-lanettirr-token': adminToken } })).json()).cfg;
  try {
    assert.equal((await save('langs=en&tordb=realdebrid&tordbk=SECRETKEY')).status, 200);
    assert.equal(await cors('https://evil.example'), null);
    assert.equal(await cors('https://app.strem.io'), '*');
    assert.equal(await cors(''), '*');
    assert.equal((await save('langs=en')).status, 200);
    assert.equal(await cors('https://evil.example'), '*', 'nothing secret, nothing changes');
  } finally {
    await save(before);
  }
});
