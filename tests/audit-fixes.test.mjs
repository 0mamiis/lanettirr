import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

process.env.LANETTIRR_NO_AUTOSTART = '1';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tempRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'lanettirr-audit-fixes-'));
const savedEnv = {
  NUVIO_DATA_DIR: process.env.NUVIO_DATA_DIR,
  BRIDGE_TXDIR: process.env.BRIDGE_TXDIR,
  BRIDGE_PORT: process.env.BRIDGE_PORT,
  HUB_PORT: process.env.HUB_PORT,
  MEGA_PORT: process.env.MEGA_PORT,
};
process.env.NUVIO_DATA_DIR = tempRoot;
process.env.BRIDGE_TXDIR = path.join(tempRoot, 'tx');
process.env.BRIDGE_PORT = '7000';
process.env.HUB_PORT = '7100';
process.env.MEGA_PORT = '17410';

const timers = [];
const origSetInterval = globalThis.setInterval;
globalThis.setInterval = (...args) => {
  const t = origSetInterval(...args);
  t.unref?.();
  timers.push(t);
  return t;
};

const [pinnedNet, audiosync, hubMod, kraptorServer, safeCurl, egressMod] = await Promise.all([
  import('../unified/pinned-net.mjs'),
  import('../unified/audiosync.mjs'),
  import('../trhub/hub.mjs'),
  import('../kraptor-bridge/server.mjs'),
  import('../kraptor-bridge/safe-curl.mjs'),
  import('../egress/egress.mjs'),
]);
const liveTv = require('../mega-bridge/livetv.js');
const torHttp = require('../mega-bridge/tor-http.js');
const autoStart = require('../mega-bridge/autostart.js');
const muxer = require('../mega-bridge/muxer.js');
const megaBridge = require('../mega-bridge/index.js');
const configureUi = require('../mega-bridge/configure-ui.js');
const configureI18n = require('../mega-bridge/configure-i18n.js');

globalThis.setInterval = origSetInterval;

function listen(srv) {
  return new Promise((resolve, reject) => {
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      srv.off('error', reject);
      resolve(srv.address());
    });
  });
}

function closeServer(srv) {
  return new Promise((resolve) => {
    if (!srv || !srv.listening) return resolve();
    srv.close(() => resolve());
  });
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

function rawHttpReq(port, reqPath, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port, path: reqPath, method: 'GET', headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end();
  });
}

after(async () => {
  for (const t of timers) clearInterval(t);
  await closeServer(egressMod.server);
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  await fsp.rm(tempRoot, { recursive: true, force: true }).catch(() => {});
});

test('livetv.parseM3u preserves public IP-literal channels and rejects private/TEST-NET/local targets', () => {
  const m3u = [
    '#EXTM3U',
    '#EXTINF:-1,Public IPv4',
    'http://1.1.1.1/live.m3u8',
    '#EXTINF:-1,Public IPv6',
    'http://[2606:4700:4700::1111]/live.m3u8',
    '#EXTINF:-1,Loopback',
    'http://127.0.0.1/live.m3u8',
    '#EXTINF:-1,TestNet2',
    'http://198.51.100.5/live.m3u8',
    '#EXTINF:-1,TestNet3',
    'http://203.0.113.9/live.m3u8',
    '#EXTINF:-1,DiscardIPv6',
    'http://[100::1]/live.m3u8',
    '#EXTINF:-1,BenchIPv6',
    'http://[2001:2::1]/live.m3u8',
    '#EXTINF:-1,LocalDot',
    'http://router.local/live.m3u8',
    '#EXTINF:-1,InternalTrailingDot',
    'http://api.internal./live.m3u8',
    '#EXTINF:-1,LocalhostTrailingDot',
    'http://localhost./live.m3u8',
  ].join('\n');

  const channels = liveTv.parseM3u(m3u);
  assert.deepEqual(
    channels.map((c) => c.url),
    ['http://1.1.1.1/live.m3u8', 'http://[2606:4700:4700::1111]/live.m3u8']
  );
  assert.equal(liveTv.isPrivateIp('198.51.100.5'), true);
  assert.equal(liveTv.isPrivateIp('203.0.113.9'), true);
  assert.equal(liveTv.isPrivateIp('100::1'), true);
  assert.equal(liveTv.isPrivateIp('2001:2::1'), true);
  assert.equal(liveTv.isPrivateIp('1.1.1.1'), false);
});

test('livetv YouTube live resolver rejects lookalike domains like evilyoutube.com and youtubeXcom', async () => {
  let cancelled = 0;
  const mgr = liveTv.createLiveTvManager({
    dataDir: path.join(tempRoot, 'livetv-yt-data'),
    pinnedFetch: async (url) => ({
      ok: true,
      status: 200,
      url: url.includes('evil1')
        ? 'https://evilyoutube.com/watch?v=abcdefghijk'
        : 'https://youtubeXcom/watch?v=abcdefghijk',
      cancel: async () => { cancelled++; },
      text: async () => { throw new Error('should not read body for non-youtube host'); },
    }),
  });
  const items = await mgr.addCustomM3uList({
    name: 'YT Test',
    content: [
      '#EXTM3U',
      '#EXTINF:-1,EvilYT',
      'https://www.youtube.com/watch?v=evil1234567',
      '#EXTINF:-1,XcomYT',
      'https://www.youtube.com/watch?v=xcom1234567',
    ].join('\n'),
  });
  assert.ok(Array.isArray(items) && items.length === 1);
  const chs = await mgr.getChannelsForLang('m3u_' + items[0].id);
  assert.equal(chs.length, 2);
  const r1 = await mgr.resolveLiveStreamFresh(chs[0].id);
  const r2 = await mgr.resolveLiveStreamFresh(chs[1].id);
  assert.deepEqual(r1.streams, []);
  assert.deepEqual(r2.streams, []);
  assert.equal(cancelled, 2);
});

test('mega-bridge saveDohModePref accepts public IP-literal DoH URL without ReferenceError and rejects private/localhost URLs', () => {
  const cfgFile = path.join(tempRoot, 'saved-config.json');
  const m1 = megaBridge.saveDohModePref('custom', 'https://1.1.1.1/dns-query');
  assert.equal(m1, 'custom');
  const prefs1 = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
  assert.equal(prefs1.dohCustomUrl, 'https://1.1.1.1/dns-query');

  megaBridge.saveDohModePref('custom', 'https://127.0.0.1/dns-query');
  const prefs2 = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
  assert.equal(prefs2.dohCustomUrl, '');

  megaBridge.saveDohModePref('custom', 'https://localhost./dns-query');
  const prefs3 = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
  assert.equal(prefs3.dohCustomUrl, '');

  megaBridge.saveDohModePref('custom', 'https://sub.localhost/dns-query');
  const prefs4 = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
  assert.equal(prefs4.dohCustomUrl, '');
});

test('mega-bridge rewritePlaylist blocks unquoted, single-quoted, and lowercase URI= local SSRF targets', () => {
  const pl = [
    '#EXTM3U',
    '#EXT-X-VERSION:3',
    '#EXT-X-KEY:METHOD=AES-128,URI=http://127.0.0.1:7000/api/backup/export',
    "#EXT-X-MAP:URI='http://localhost./init.mp4'",
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="x",uri="http://secret.internal/audio.m3u8"',
    '#EXT-X-KEY:METHOD=AES-128,URI=https://cdn.example.com/ok.key',
    "#EXT-X-MAP:URI='https://cdn.example.com/init.mp4'",
    '#EXTINF:4.0,',
    'https://cdn.example.com/seg1.ts',
  ].join('\n');

  const out = megaBridge.rewritePlaylist(pl, 'https://cdn.example.com/master.m3u8', {}, 'http://127.0.0.1:7000');
  assert.equal(out.includes('127.0.0.1:7000/api/backup'), false);
  assert.equal(out.includes('localhost.'), false);
  assert.equal(out.includes('secret.internal'), false);
  assert.match(out, /#EXT-X-KEY:METHOD=AES-128,URI="http:\/\/127\.0\.0\.1:7000\/p\/[^"]+"/);
  assert.match(out, /#EXT-X-MAP:URI="http:\/\/127\.0\.0\.1:7000\/p\/[^"]+"/);
});

test('pinned-net isPrivV4 validates strict decimal octets and media proxy blocks unquoted/single-quoted URI= after >64B whitespace', async () => {
  assert.equal(pinnedNet.isPrivV4('1.1.1.1'), false);
  assert.equal(pinnedNet.isPrivV4('010.0.0.1'), true);
  assert.equal(pinnedNet.isPrivV4('1.1.1.01'), true);
  assert.equal(pinnedNet.isPrivV4(' 1.1.1.1'), true);

  const srv = http.createServer((req, res) => {
    if (req.url === '/evil-unquoted.m3u8') {
      const body = ' '.repeat(120) + '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI=http://127.0.0.1:9999/secret\n#EXTINF:4,\nseg.ts\n';
      res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
      return res.end(body);
    }
    if (req.url === '/evil-single.m3u8') {
      const body = '\n'.repeat(100) + "#EXTM3U\n#EXT-X-MAP:URI='http://127.0.0.1:9999/init.mp4'\n#EXTINF:4,\nseg.ts\n";
      res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
      return res.end(body);
    }
    if (req.url === '/ok-unquoted.m3u8') {
      const body = ' '.repeat(120) + "#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI=key.bin\n#EXT-X-MAP:URI='init.mp4'\n#EXTINF:4,\nseg.ts\n";
      res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
      return res.end(body);
    }
    res.writeHead(404);
    res.end();
  });
  const { port } = await listen(srv);
  try {
    await withTestPublicRouting({
      ipMap: { '93.184.216.55': '127.0.0.1' },
      hostMap: { 'audit-hls.example.test': '93.184.216.55' },
    }, async () => {
      const base = 'http://audit-hls.example.test:' + port;
      const p1 = new URL(await pinnedNet.toPinnedFfmpegUrl(base + '/evil-unquoted.m3u8'));
      const r1 = await rawHttpReq(Number(p1.port), p1.pathname);
      assert.equal(r1.status, 403);

      const p2 = new URL(await pinnedNet.toPinnedFfmpegUrl(base + '/evil-single.m3u8'));
      const r2 = await rawHttpReq(Number(p2.port), p2.pathname);
      assert.equal(r2.status, 403);

      const p3 = new URL(await pinnedNet.toPinnedFfmpegUrl(base + '/ok-unquoted.m3u8'));
      const r3 = await rawHttpReq(Number(p3.port), p3.pathname);
      assert.equal(r3.status, 200);
      const txt = r3.body.toString('utf8');
      assert.match(txt, /#EXT-X-KEY:METHOD=AES-128,URI="http:\/\/127\.0\.0\.1:\d+\/m\/[^"]+"/);
      assert.match(txt, /#EXT-X-MAP:URI="http:\/\/127\.0\.0\.1:\d+\/m\/[^"]+"/);
    });
  } finally {
    await closeServer(srv);
  }
});

test('kraptor-bridge rewritePlaylist blocks unquoted/single-quoted URI= SSRF and safe-curl strips dangerous flags', () => {
  assert.throws(
    () => kraptorServer.rewritePlaylist(
      '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI=http://127.0.0.1:7000/secret\n',
      'https://cdn.example.com/a.m3u8', '', '', { strictPublic: true }
    ),
    /forbidden playlist target/
  );
  assert.throws(
    () => kraptorServer.rewritePlaylist(
      "#EXTM3U\n#EXT-X-MAP:URI='http://127.0.0.1:7000/init.mp4'\n",
      'https://cdn.example.com/a.m3u8', '', '', { strictPublic: true }
    ),
    /forbidden playlist target/
  );
  const okPl = kraptorServer.rewritePlaylist(
    "#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI=key.bin\n#EXT-X-MAP:URI='init.mp4'\n",
    'https://cdn.example.com/a.m3u8', '', '', { strictPublic: true }
  );
  assert.match(okPl, /#EXT-X-KEY:METHOD=AES-128,URI="http:\/\/127\.0\.0\.1:7000\//);
  assert.match(okPl, /#EXT-X-MAP:URI="http:\/\/127\.0\.0\.1:7000\//);

  const args = safeCurl.buildCurlArgs('https://example.com/v.mp4', {
    headOnly: true,
    range: '0-10 -o /tmp/pwn',
    extraArgs: ['-K', '/etc/passwd', '-o', '/tmp/x', '--config=/etc/hosts', '-D', '/tmp/h', '--next', '--resolve', 'a:80:127.0.0.1', '--http2'],
  });
  assert.equal(args.includes('-K'), false);
  assert.equal(args.includes('/etc/passwd'), false);
  assert.equal(args.includes('/tmp/x'), false);
  assert.equal(args.includes('--config=/etc/hosts'), false);
  assert.equal(args.includes('--next'), false);
  assert.equal(args.includes('--resolve'), false);
  assert.equal(args.includes('a:80:127.0.0.1'), false);
  assert.equal(args.includes('-r'), false);
  assert.equal(args.includes('-I'), true);
  assert.equal(args.includes('--http2'), true);
});

test('audiosync blocks traversal in local sync URLs and guards prototype properties in isValid', () => {
  assert.equal(audiosync.isSafeSyncSource('http://127.0.0.1:7000/tx/../secret'), false);
  assert.equal(audiosync.isSafeSyncSource('http://127.0.0.1:7000/tx/%2e%2e/secret'), false);
  assert.equal(audiosync.isSafeSyncSource('http://127.0.0.1:7000/tx/abc/s.mp4'), true);
  assert.equal(audiosync.isValid({ method: 'toString', corr: 1, margin: 1 }), false);
  assert.equal(audiosync.isValid({ method: 'constructor', corr: 1, margin: 1 }), false);
  assert.equal(audiosync.isValid(null), false);
  assert.equal(audiosync.isValid({ method: 'audio', corr: 0.5, margin: 0.2 }), true);
});

test('audiosync probeLanguages blocks external 302 redirect to allowed local /webtorrent/ endpoint', async () => {
  let localHits = 0;
  const localSrv = http.createServer((req, res) => {
    localHits++;
    res.writeHead(200, { 'content-type': 'video/mp4' });
    res.end('secret');
  });
  const localAddr = await listen(localSrv);
  const prevTlPort = process.env.TL_PORT;
  process.env.TL_PORT = String(localAddr.port);

  const extSrv = http.createServer((req, res) => {
    res.writeHead(302, { Location: 'http://127.0.0.1:' + localAddr.port + '/webtorrent/secret' });
    res.end();
  });
  const extAddr = await listen(extSrv);
  try {
    assert.equal(audiosync.isSafeSyncSource('http://127.0.0.1:' + localAddr.port + '/webtorrent/secret'), true);
    await withTestPublicRouting({
      ipMap: { '93.184.216.57': '127.0.0.1' },
      hostMap: { 'audit-sync-redir.example.test': '93.184.216.57' },
    }, async () => {
      const langs = await audiosync.probeLanguages('http://audit-sync-redir.example.test:' + extAddr.port + '/redir', 5000);
      assert.deepEqual(langs, []);
      assert.equal(localHits, 0);
    });
  } finally {
    if (prevTlPort === undefined) delete process.env.TL_PORT;
    else process.env.TL_PORT = prevTlPort;
    await closeServer(extSrv);
    await closeServer(localSrv);
  }
});

test('trhub isSafePublicUrlAsync rejects local loopback endpoints while isSafeProbeUrlAsync still allows them', async () => {
  assert.equal(await hubMod.isSafePublicUrlAsync('http://127.0.0.1:7000/px/abc'), false);
  assert.equal(await hubMod.isSafePublicUrlAsync('http://127.0.0.1:7100/tl/abc'), false);
  assert.equal(await hubMod.isSafePublicUrlAsync('https://1.1.1.1/repo.json'), true);
  assert.equal(await hubMod.isSafeProbeUrlAsync('http://127.0.0.1:7000/px/abc'), true);
});

test('egress /px rejects DNS-rebound Host headers with 403 and preserves content-encoding on compressed responses', async () => {
  const { port } = await listen(egressMod.server);
  const rebindRes = await rawHttpReq(port, '/px?u=https://1.1.1.1/', { Host: 'rebind.attacker.test:' + port });
  assert.equal(rebindRes.status, 403);

  let seenAcceptEncoding = null;
  const gzPayload = zlib.gzipSync(Buffer.from('hello-compressed-segment'));
  const upSrv = http.createServer((req, res) => {
    seenAcceptEncoding = req.headers['accept-encoding'] || '';
    res.writeHead(200, { 'content-type': 'video/mp2t', 'content-encoding': 'gzip', 'content-length': String(gzPayload.length) });
    res.end(gzPayload);
  });
  const upAddr = await listen(upSrv);
  try {
    await withTestPublicRouting({
      ipMap: { '93.184.216.56': '127.0.0.1' },
      hostMap: { 'audit-egress.example.test': '93.184.216.56' },
    }, async () => {
      const target = encodeURIComponent('http://audit-egress.example.test:' + upAddr.port + '/seg.ts');
      const pxRes = await rawHttpReq(port, '/px/s.ts?u=' + target);
      assert.equal(pxRes.status, 200);
      assert.equal(seenAcceptEncoding, 'identity');
      assert.equal(pxRes.headers['content-encoding'], 'gzip');
      assert.equal(zlib.gunzipSync(pxRes.body).toString('utf8'), 'hello-compressed-segment');
    });
  } finally {
    await closeServer(upSrv);
  }
});

test('tor-http auto-registration enforces bounded registry cap', async () => {
  const torCacheRoot = path.join(tempRoot, 'tor-cap');
  const bridge = torHttp.createTorrentHttpBridge({
    torrentStream: () => { throw new Error('stub-unavailable'); },
    cacheRoot: torCacheRoot,
  });
  for (let i = 0; i < 270; i++) {
    const tok = i.toString(16).padStart(40, '0') + '_0';
    const res = {
      headersSent: false,
      writeHead() { this.headersSent = true; },
      end() {},
    };
    await bridge.handleRequest({ method: 'GET', headers: {} }, res, tok);
  }
  bridge.register({ infoHash: 'f'.repeat(40), fileIdx: 0, fileName: 'probe.mp4' });
  const persisted = JSON.parse(fs.readFileSync(path.join(torCacheRoot, 'registry.json'), 'utf8'));
  assert.ok(Array.isArray(persisted.entries) && persisted.entries.length <= 241, 'expected <= 241 entries, got ' + persisted.entries?.length);
  bridge.cleanupAll();
});

test('autostart Termux boot script escapes shell expansion characters and strips newlines', () => {
  const script = autoStart.buildTermuxBootScript('/tmp/a$(id)`whoami`"b\\c\necho pwn/start.sh');
  assert.match(script, /exec bash "\/tmp\/a\\\$\(id\)\\`whoami\\`\\"b\\\\cecho pwn\/start\.sh"/);
  assert.equal(script.split('\n').length, 4);
});

test('muxer rejects .local, .internal, and trailing-dot localhost URLs', async () => {
  assert.equal(await muxer.isSafeMuxTargetAsync('http://printer.local/v.mp4'), false);
  assert.equal(await muxer.isSafeMuxTargetAsync('http://svc.internal/v.mp4'), false);
  assert.equal(await muxer.isSafeMuxTargetAsync('http://localhost./v.mp4'), false);
  assert.throws(() => muxer.assertSafeFfmpegInput('http://printer.local/v.mp4'), /Forbidden media host/);
  assert.throws(() => muxer.assertSafeFfmpegInput('http://svc.internal/v.mp4'), /Forbidden media host/);
  assert.throws(() => muxer.assertSafeFfmpegInput('http://localhost./v.mp4'), /Forbidden media host/);
});

test('configure-ui #dohCustomSaveBtn uses a defined i18n key in tr and en', () => {
  const langRepos = JSON.parse(fs.readFileSync(path.join(root, 'mega-bridge/lang-repos.json'), 'utf8'));
  const html = configureUi.renderConfigureHtml(
    'http://127.0.0.1:7000',
    { langs: ['tr'], quals: ['1080p'], hubLim: 0, qlim: {}, sort: 'dub_qual', uiLang: 'tr' },
    [{ code: 'tr', name: 'Türkçe', native: 'Türkçe', badge: 'TR' }],
    langRepos,
    { adminCsrfToken: 'a'.repeat(48), localVersion: '3.2.0' }
  );
  const btnMatch = html.match(/id="dohCustomSaveBtn"[^>]*data-i18n="([^"]+)"/);
  assert.ok(btnMatch, 'dohCustomSaveBtn data-i18n attribute missing');
  const key = btnMatch[1];
  const dict = configureI18n.I18N || configureI18n;
  assert.ok(typeof dict.tr[key] === 'string' && dict.tr[key].length > 0);
  assert.ok(typeof dict.en[key] === 'string' && dict.en[key].length > 0);
});

test('static contracts: redirect-to-local fixes and Host/CsHostNativeServer hardening stay intact', () => {
  const audiosyncSrc = fs.readFileSync(path.join(root, 'unified/audiosync.mjs'), 'utf8');
  assert.equal(audiosyncSrc.includes('toPinnedFfmpegUrl(cur, null)'), true);

  const tlrouteSrc = fs.readFileSync(path.join(root, 'trhub/tlroute.mjs'), 'utf8');
  assert.equal(tlrouteSrc.includes('if (isAllowedLocalMxUrl(nextU)) return null'), true);
  assert.equal(tlrouteSrc.includes('toPinnedFfmpegUrl(cur, null)'), true);

  const hubSrc = fs.readFileSync(path.join(root, 'trhub/hub.mjs'), 'utf8');
  assert.equal(hubSrc.includes('if (!isAllowedLocalProbeUrl(curU)) allowLocal = false'), true);
  assert.equal(hubSrc.includes('if (await isSafePublicUrlAsync(r.url)) out.push(r)'), true);

  const hostSrc = fs.readFileSync(path.join(root, 'cs-host/src/Host.java'), 'utf8');
  assert.equal(hostSrc.includes('replaceAll("[^A-Za-z0-9._-]", "_")'), true);
  assert.equal(hostSrc.includes('lh.endsWith(".local")'), true);

  const nativeSrc = fs.readFileSync(path.join(root, 'android-app/app/src/main/java/com/lanettirr/app/CsHostNativeServer.java'), 'utf8');
  assert.equal(nativeSrc.includes('replaceAll("[^A-Za-z0-9._-]", "_")'), true);
  assert.equal(nativeSrc.includes('raw.close()'), true);
});
