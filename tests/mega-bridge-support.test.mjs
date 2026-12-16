import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import Module from 'node:module';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough, Writable } from 'node:stream';

process.env.LANETTIRR_NO_AUTOSTART = '1';

const require = createRequire(import.meta.url);
let hasCheerio = true;
try {
  require.resolve('cheerio', { paths: [path.resolve('mega-bridge')] });
} catch {
  hasCheerio = false;
}
const originalLoad = Module._load;
if (!hasCheerio) {
  Module._load = function (requestName, parent, isMain) {
    if (requestName === 'cheerio') return {};
    return originalLoad.call(this, requestName, parent, isMain);
  };
}
let muxer;
let liveTv;
let telemetry;
let catalog;
let torHttp;
let torrents;
try {
  muxer = require('../mega-bridge/muxer.js');
  liveTv = require('../mega-bridge/livetv.js');
  telemetry = require('../mega-bridge/telemetry.js');
  catalog = require('../mega-bridge/tr-catalog.js');
  torHttp = require('../mega-bridge/tor-http.js');
  torrents = require('../mega-bridge/torrents.js');
} finally {
  Module._load = originalLoad;
}

function captureResponse() {
  return {
    status: 0,
    headers: {},
    body: Buffer.alloc(0),
    writeHead(status, headers) { this.status = status; this.headers = headers || {}; },
    end(body) { this.body = Buffer.isBuffer(body) ? body : Buffer.from(body || ''); },
  };
}

test('FFmpeg input accepts HTTP(S) and rejects local or non-HTTP protocols', () => {
  assert.equal(muxer.assertSafeFfmpegInput('https://example.com/video.m3u8'), 'https://example.com/video.m3u8');
  assert.equal(muxer.assertSafeFfmpegInput('http://example.com/video.mp4'), 'http://example.com/video.mp4');
  for (const input of ['file:///etc/passwd', 'data:text/plain,x', 'async:message', 'cache:stream', 'hls+http://host/path', '/etc/passwd', 'C:\\Windows\\win.ini']) {
    assert.throws(() => muxer.assertSafeFfmpegInput(input), undefined, input);
  }
});

test('asymmetric correlation handles short inputs and applies fallback offset adjustment', () => {
  const short = muxer.correlateAsymmetric([[1, 2, 3]], [[1, 2, 3]], 0, 0, 2, 0.02);
  assert.deepEqual(short, { delayMs: 0, peak: 0, z: 0 });
  const series = Array.from({ length: 50 }, (_, i) => Math.sin(i * 0.71) + Math.cos(i * 0.13));
  const adjusted = muxer.correlateAsymmetric([series], [series], 1, 0, 2, 0.02);
  assert.equal(Number.isFinite(adjusted.delayMs), true);
  assert.ok(adjusted.delayMs >= 900 && adjusted.delayMs <= 1100, JSON.stringify(adjusted));
});

test('mux byte ranges support normal and suffix forms and reject invalid suffixes', () => {
  const buf = Buffer.from('0123456789');
  const cases = [
    ['bytes=0-3', 206, '0123'],
    ['bytes=-4', 206, '6789'],
    ['bytes=-0', 416, ''],
    ['bytes=-', 416, ''],
    ['bytes=10-5', 416, ''],
  ];
  for (const [range, status, body] of cases) {
    const res = captureResponse();
    muxer.sendBuf({ method: 'GET', headers: { range } }, res, buf, 'video/mp2t');
    assert.equal(res.status, status, range);
    assert.equal(res.body.toString(), body, range);
  }
});

test('mux target safety rejects local and special IPv6 targets without network access', async () => {
  assert.equal(await muxer.isSafeMuxTargetAsync('https://[2606:4700:4700::1111]/video.m3u8'), true);
  for (const url of [
    'http://127.0.0.1/private', 'http://10.0.0.1/private', 'http://[::1]/',
    'http://[::ffff:7f00:1]/', 'http://[64:ff9b::7f00:1]/',
    'http://[2002:7f00:1::]/', 'http://[2001:0:4136:e378:8000:63bf:3fff:fdd2]/',
  ]) assert.equal(await muxer.isSafeMuxTargetAsync(url), false, url);
});

test('Live TV private IP classification covers IPv4 and IPv6 transition ranges', () => {
  for (const ip of [
    '10.0.0.1', '127.0.0.1', '169.254.1.1', '172.16.0.1', '192.168.1.1',
    '::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '0:0:0:0:ffff:0:7f00:1',
    '64:ff9b::7f00:1', '64:ff9b:1::1', '2002:7f00:1::', '2001:0:4136:e378:8000:63bf:3fff:fdd2',
  ]) assert.equal(liveTv.isPrivateIp(ip), true, ip);
  assert.equal(liveTv.isPrivateIp('2606:4700:4700::1111'), false);
});

test('M3U parser keeps commas in quoted attributes and channel titles', () => {
  const parsed = liveTv.parseM3u([
    '#EXTM3U',
    '#EXTINF:-1 tvg-name="News, International" group-title="News, World",BBC, World News',
    'https://example.com/live.m3u8',
  ].join('\n'));
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].group, 'News, World');
  assert.equal(parsed[0].title, 'BBC, World News');
});

test('telemetry log sanitization redacts secrets and auth headers', () => {
  const source = [
    'https://user:pass@example.com/path',
    '/p/abcdefghijklmnop /p/abcdefghijklmnop/',
    'tmdb_key=secret123 rd_token=token123',
    'Cookie: session=abc',
    'Set-Cookie: sid=def',
    'Authorization: Basic xyz',
    'Authorization: Bearer abcdefghijklmnop',
  ].join('\n');
  const cleaned = telemetry.sanitizeLogText(source);
  assert.doesNotMatch(cleaned, /user:pass@|abcdefghijklmnop|secret123|token123|session=abc|sid=def|Basic xyz|Bearer abcdefghijklmnop/);
  assert.match(cleaned, /<redacted>/);
});

test('catalog locale normalization supports Yue and hyphenated Portuguese Brazil', () => {
  assert.equal(catalog.resolveLocale(['yue']).langKey, 'yue');
  assert.equal(catalog.resolveLocale(['pt-BR']).langKey, 'pt_br');
});

test('catalog lookup and pagination handle unknown, negative, offset and out-of-range skips offline', async () => {
  const manager = catalog.createTrCatalogManager({ tmdbKeys: ['offline-test-key'] });
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async rawUrl => {
    const url = new URL(String(rawUrl));
    calls.push(url);
    if (url.pathname.includes('/external_ids')) return { ok: true, json: async () => ({}) };
    return {
      ok: true,
      json: async () => ({
        results: Array.from({ length: 4 }, (_, i) => ({
          id: i + 1,
          title: 'Result ' + (i + 1),
          release_date: '2024-01-01',
        })),
      }),
    };
  };
  try {
    assert.deepEqual(await manager.getCatalogMetas('does-not-exist', 'movie'), { metas: [] });
    assert.equal(calls.length, 0);
    const offset = await manager.getCatalogMetas('lanettirr_cat_yue_trending_movie', 'movie', { skip: '21' });
    assert.equal(calls.some(url => url.searchParams.get('page') === '2'), true);
    assert.equal(offset.metas.length, 3);
    const negative = await manager.getCatalogMetas('lanettirr_cat_yue_trending_movie', 'movie', { skip: '-5' });
    assert.equal(negative.metas.length, 4);
    const before = calls.length;
    assert.deepEqual(await manager.getCatalogMetas('lanettirr_cat_yue_trending_movie', 'movie', { skip: '10000' }), { metas: [] });
    assert.equal(calls.length, before);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('muxer HLS demuxer option parser adapts to FFmpeg 7.1 vs 8.x and excludes non-HLS /p/ MP4 URLs', () => {
  assert.deepEqual(
    muxer.parseHlsDemuxerArgs('  -allowed_extensions <string> .D......... List of file extensions'),
    ['-allowed_extensions', 'ALL']
  );
  assert.deepEqual(
    muxer.parseHlsDemuxerArgs([
      '  -allowed_extensions <string>',
      '  -allowed_segment_extensions <string>',
      '  -extension_picky <boolean>',
    ].join('\n')),
    ['-allowed_extensions', 'ALL', '-allowed_segment_extensions', 'ALL', '-extension_picky', '0']
  );
  assert.deepEqual(muxer.parseHlsDemuxerArgs(''), ['-allowed_extensions', 'ALL']);

  assert.equal(muxer.isLikelyHlsInput('http://127.0.0.1:17410/p/abc123/s.m3u8'), true);
  assert.equal(muxer.isLikelyHlsInput('http://127.0.0.1:17410/p/abc123/s.mp4'), false);
  assert.equal(muxer.isLikelyHlsInput('http://127.0.0.1:17410/p/abc123/s.mkv'), false);
  assert.equal(muxer.isLikelyHlsInput('http://127.0.0.1:17410/play/p_1/0/s.mp4'), false);
  assert.equal(muxer.isLikelyHlsInput('http://127.0.0.1:17410/play/p_1/0/s.m3u8'), true);
  assert.equal(muxer.isLikelyHlsInput('https://cdn.example.com/hls/seg0.ts'), false);

  const mp4Args = muxer.buildFfmpegInputArgs('http://127.0.0.1:17410/p/abc123/s.mp4', {});
  assert.equal(mp4Args.includes('-allowed_extensions'), false);
  const mp4ProbeArgs = muxer.buildFfprobeHeaderArgs('http://127.0.0.1:17410/p/abc123/s.mp4', {});
  assert.equal(mp4ProbeArgs.includes('-allowed_extensions'), false);
  const hlsArgs = muxer.buildFfmpegInputArgs('http://127.0.0.1:17410/p/abc123/s.m3u8', {});
  assert.equal(hlsArgs.includes('-allowed_extensions'), true);
});

test('muxer.durationsCompatible allows PAL 25fps speedup while rejecting wrong-episode durations', () => {
  assert.equal(muxer.durationsCompatible(2187, 2080), true);
  assert.equal(muxer.durationsCompatible(2187, 2174), true);
  assert.equal(muxer.durationsCompatible(2187, 2375), false);
  assert.equal(muxer.durationsCompatible(2187, 2501), false);
});

function createMockHttpResponse() {
  const chunks = [];
  const res = new Writable({
    write(chunk, _enc, cb) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      cb();
    },
  });
  res.status = 0;
  res.headers = {};
  res.headersSent = false;
  res.writeHead = (status, headers) => {
    res.status = status;
    res.headers = headers || {};
    res.headersSent = true;
  };
  res.getBody = () => Buffer.concat(chunks).toString('utf8');
  return res;
}

function createMockHttpRequest(method = 'GET', headers = {}) {
  const req = new EventEmitter();
  req.method = method;
  req.headers = headers;
  return req;
}

test('tor-http handles CORS/OPTIONS, bytes=-0 416, HEAD without file.select, req close safety, stall timeout, and orphan sweep', async () => {
  const cacheRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'lanettirr-tor-http-test-'));
  const orphanDir = path.join(cacheRoot, 'deadbeef00000000-stale');
  fs.mkdirSync(orphanDir, { recursive: true });
  fs.writeFileSync(path.join(orphanDir, 'leftover.bin'), 'x');

  let selectCalls = 0;
  let createStreamCalls = 0;
  const createdStreams = [];
  const fakeFile = {
    name: 'movie.mp4',
    length: 100,
    select() {
      selectCalls += 1;
    },
    createReadStream(range) {
      createStreamCalls += 1;
      const pt = new PassThrough();
      pt._requestedRange = range;
      createdStreams.push(pt);
      return pt;
    },
  };
  const fakeTorrentStream = () => {
    const eng = new EventEmitter();
    eng.files = [fakeFile];
    eng.destroy = (cb) => { if (typeof cb === 'function') cb(); };
    queueMicrotask(() => eng.emit('ready'));
    return eng;
  };

  const bridge = torHttp.createTorrentHttpBridge({
    cacheRoot,
    streamStallTimeoutMs: 60,
    torrentStream: fakeTorrentStream,
  });

  try {
    await bridge.startupSweepPromise;
    assert.equal(fs.existsSync(orphanDir), false, 'startup sweep should remove orphaned cache dirs');

    const infoHash = '0123456789abcdef0123456789abcdef01234567';
    const token = bridge.register({ infoHash, fileIdx: 0, fileName: 'movie.mp4', sizeBytes: 100 });
    assert.ok(token);

    // OPTIONS -> 204 + CORS headers
    const optRes = createMockHttpResponse();
    await bridge.handleRequest(createMockHttpRequest('OPTIONS'), optRes, token);
    assert.equal(optRes.status, 204);
    assert.equal(optRes.headers['Access-Control-Allow-Origin'], '*');
    assert.equal(optRes.headers['Access-Control-Allow-Methods'], 'GET, HEAD, OPTIONS');
    assert.equal(optRes.headers['Access-Control-Allow-Headers'], 'Range, Origin, Accept');

    // HEAD does not invoke file.select() or createReadStream()
    const headRes = createMockHttpResponse();
    await bridge.handleRequest(createMockHttpRequest('HEAD'), headRes, token);
    assert.equal(headRes.status, 200);
    assert.equal(headRes.headers['Access-Control-Allow-Origin'], '*');
    assert.equal(headRes.headers['Content-Length'], '100');
    assert.equal(selectCalls, 0);
    assert.equal(createStreamCalls, 0);

    // Range: bytes=-0 -> 416 Range Not Satisfiable
    const badRangeRes = createMockHttpResponse();
    await bridge.handleRequest(createMockHttpRequest('GET', { range: 'bytes=-0' }), badRangeRes, token);
    assert.equal(badRangeRes.status, 416);
    assert.equal(badRangeRes.headers['Content-Range'], 'bytes */100');
    assert.equal(badRangeRes.headers['Access-Control-Allow-Origin'], '*');
    assert.equal(createStreamCalls, 0);

    // PLAY-2: req emitting 'close' before res ends must NOT destroy rs
    const playReq = createMockHttpRequest('GET', { range: 'bytes=0-11' });
    const playRes = createMockHttpResponse();
    const finished = new Promise((resolve) => playRes.once('finish', resolve));
    await bridge.handleRequest(playReq, playRes, token);
    assert.equal(playRes.status, 206);
    assert.equal(playRes.headers['Content-Range'], 'bytes 0-11/100');
    assert.equal(playRes.headers['Access-Control-Allow-Origin'], '*');
    assert.equal(selectCalls, 0);
    assert.equal(bridge.getEngineStats().activeStreams, 1);

    const rs1 = createdStreams[createdStreams.length - 1];
    playReq.emit('close');
    assert.equal(rs1.destroyed, false, 'req close must not destroy active read stream');
    assert.equal(bridge.getEngineStats().activeStreams, 1);

    rs1.write('hello ');
    rs1.end('stream');
    await finished;
    assert.equal(playRes.getBody(), 'hello stream');
    assert.equal(bridge.getEngineStats().activeStreams, 0);

    // Stream stall timeout destroys hung stream and decrements activeStreams
    const stallReq = createMockHttpRequest('GET');
    const stallRes = createMockHttpResponse();
    await bridge.handleRequest(stallReq, stallRes, token);
    assert.equal(bridge.getEngineStats().activeStreams, 1);
    const rs2 = createdStreams[createdStreams.length - 1];
    await new Promise((resolve) => setTimeout(resolve, 120));
    assert.equal(rs2.destroyed, true, 'stalled stream should be destroyed after inactivity timeout');
    assert.equal(stallRes.writableEnded, true);
    assert.equal(bridge.getEngineStats().activeStreams, 0);
  } finally {
    bridge.cleanupAll();
    await new Promise((resolve) => setTimeout(resolve, 30));
    fs.rmSync(cacheRoot, { recursive: true, force: true });
  }
});

test('torrents uses yts.pw and circuit-breaker cools down repeatedly timing-out peerflix without impacting healthy indexers', async () => {
  const mgr = torrents.createTorrentManager({
    defaultTimeoutMs: 250,
    sourceTimeouts: { peerflix: 60 },
    circuitFailureThreshold: 2,
    circuitCooldownMs: 60000,
  });
  const originalFetch = globalThis.fetch;
  const seenUrls = [];
  let peerflixCalls = 0;
  let ytsPwCalls = 0;
  let torrentioCalls = 0;

  globalThis.fetch = async (rawUrl, init = {}) => {
    const url = String(rawUrl);
    seenUrls.push(url);
    if (url.includes('yts.lt')) {
      throw new Error('deprecated yts.lt domain should not be called');
    }
    if (url.includes('addon.peerflix.mov')) {
      peerflixCalls += 1;
      return new Promise((_resolve, reject) => {
        const sig = init && init.signal;
        if (sig && sig.aborted) {
          reject(sig.reason || new Error('aborted'));
          return;
        }
        if (sig) {
          sig.addEventListener('abort', () => reject(sig.reason || new Error('timeout')), { once: true });
        }
      });
    }
    if (url.includes('yts.pw')) {
      ytsPwCalls += 1;
      return {
        ok: true,
        json: async () => ({
          data: {
            movies: [{
              title_long: 'Matrix (1999)',
              torrents: [{
                hash: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
                quality: '1080p',
                type: 'BluRay',
                seeds: 120,
                size: '2.1 GB',
                size_bytes: 2254857830,
                video_codec: 'x264',
                audio_channels: '5.1',
              }],
            }],
          },
        }),
      };
    }
    if (url.includes('torrentio.strem.fun')) {
      torrentioCalls += 1;
      return {
        ok: true,
        json: async () => ({
          streams: [{
            infoHash: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
            name: 'Torrentio 1080p',
            title: 'Matrix.1999.1080p.BluRay.x264\n👤 95 💾 3.2 GB',
          }],
        }),
      };
    }
    return { ok: true, json: async () => ({ streams: [] }) };
  };

  const cfg = { offTor: ['meteor', 'torrentsdb', 'supreme', 'knaben', 'eztv'] };
  try {
    const first = await mgr.getTorrentStreams({ imdbId: 'tt0133093', mediaType: 'movie', cfg });
    assert.ok(first.length >= 2);
    assert.equal(peerflixCalls, 1);
    assert.equal(ytsPwCalls, 1);
    assert.equal(torrentioCalls, 1);
    assert.equal(seenUrls.some(u => u.includes('yts.lt')), false);
    assert.equal(seenUrls.some(u => u.includes('yts.pw')), true);

    // Second consecutive peerflix timeout trips the circuit breaker
    const second = await mgr.getTorrentStreams({ imdbId: 'tt0133094', mediaType: 'movie', cfg });
    assert.ok(second.length >= 2);
    assert.equal(peerflixCalls, 2);
    assert.equal(mgr.getSourceHealth().peerflix.coolingDown, true);

    // Third request skips peerflix immediately while healthy indexers continue normally
    const third = await mgr.getTorrentStreams({ imdbId: 'tt0133095', mediaType: 'movie', cfg });
    assert.ok(third.length >= 2);
    assert.equal(peerflixCalls, 2, 'peerflix should be skipped during cooldown');
    assert.equal(ytsPwCalls, 3);
    assert.equal(torrentioCalls, 3);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('tr-catalog deduplicates concurrent resolveImdbId and catalog fetches via singleflight maps', async () => {
  const manager = catalog.createTrCatalogManager({ tmdbKeys: ['offline-test-key'] });
  const originalFetch = globalThis.fetch;
  const counts = new Map();

  globalThis.fetch = async (rawUrl) => {
    const url = new URL(String(rawUrl));
    counts.set(url.pathname, (counts.get(url.pathname) || 0) + 1);
    await new Promise((resolve) => setTimeout(resolve, 25));

    const extMatch = url.pathname.match(/^\/3\/movie\/(\d+)\/external_ids$/);
    if (extMatch) {
      return { ok: true, json: async () => ({ imdb_id: 'tt0000' + extMatch[1] }) };
    }
    if (url.pathname === '/3/trending/movie/week') {
      return {
        ok: true,
        json: async () => ({
          results: [
            { id: 101, title: 'Shared Movie', release_date: '2025-01-01' },
            { id: 102, title: 'Trending Only', release_date: '2025-02-01' },
          ],
        }),
      };
    }
    if (url.pathname === '/3/discover/movie') {
      return {
        ok: true,
        json: async () => ({
          results: [
            { id: 101, title: 'Shared Movie', release_date: '2025-01-01' },
            { id: 202, title: 'Top Only', release_date: '2025-03-01' },
          ],
        }),
      };
    }
    return { ok: true, json: async () => ({ results: [] }) };
  };

  try {
    // Concurrent resolveImdbId calls coalesce into a single /external_ids request
    const resolved = await Promise.all([
      manager.resolveImdbId('movie', 550),
      manager.resolveImdbId('movie', 550),
      manager.resolveImdbId('movie', 550),
    ]);
    assert.deepEqual(resolved, ['tt0000550', 'tt0000550', 'tt0000550']);
    assert.equal(counts.get('/3/movie/550/external_ids'), 1);

    // Concurrent identical catalog requests and overlapping catalog rows deduplicate upstream fetches
    const [trendA, trendB, trendOffset, topRow] = await Promise.all([
      manager.getCatalogMetas('lanettirr_cat_tr_trending_movie', 'movie', { skip: '0' }),
      manager.getCatalogMetas('lanettirr_cat_tr_trending_movie', 'movie', { skip: '0' }),
      manager.getCatalogMetas('lanettirr_cat_tr_trending_movie', 'movie', { skip: '1' }),
      manager.getCatalogMetas('lanettirr_cat_tr_top_movie', 'movie', { skip: '0' }),
    ]);
    assert.equal(counts.get('/3/trending/movie/week'), 1);
    assert.equal(counts.get('/3/discover/movie'), 1);
    assert.equal(counts.get('/3/movie/101/external_ids'), 1);
    assert.equal(trendA.metas.length, 2);
    assert.equal(trendB.metas.length, 2);
    assert.equal(trendOffset.metas.length, 1);
    assert.equal(trendA.metas[0].id, 'tt0000101');
    assert.equal(topRow.metas.some(m => m.id === 'tt0000101'), true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('livetv behaviorHints sets notWebReady based on headers presence and resolveLiveStreamFresh re-resolves', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lanettirr-ltv-play6-'));
  const sourcesFile = path.join(tmpDir, 'sources.json');
  fs.writeFileSync(sourcesFile, JSON.stringify({
    version: 1,
    curated: [
      {
        id: 'hdr_ch',
        lang: 'tr',
        name: 'Header Channel',
        category: 'News',
        logo: 'https://example.com/logo.png',
        streams: [
          {
            url: 'https://stream.example.com/protected.m3u8',
            label: 'Protected Official',
            res: 1080,
            headers: { Referer: 'https://example.com/', 'User-Agent': 'CustomTV/1.0' },
          },
          {
            url: 'https://stream.example.com/open.m3u8',
            label: 'Open Backup',
            res: 720,
          },
        ],
      },
    ],
    playlists: {},
  }), 'utf8');

  try {
    const mgr = liveTv.createLiveTvManager({
      dataDir: tmpDir,
      sourcesPath: sourcesFile,
      pinnedFetch: async () => ({
        ok: true,
        status: 200,
        headers: new Map([['content-type', 'application/vnd.apple.mpegurl']]),
        text: async () => '#EXTM3U\n#EXTINF:4,\nseg1.ts\n',
        cancel: async () => {},
      }),
    });

    const res = await mgr.getChannelStreams('ltv:tr:hdr_ch');
    assert.equal(res.streams.length, 2);
    const protectedStream = res.streams.find(s => s.url.includes('protected.m3u8'));
    const openStream = res.streams.find(s => s.url.includes('open.m3u8'));
    assert.ok(protectedStream);
    assert.ok(openStream);
    assert.equal(protectedStream.behaviorHints.notWebReady, true);
    assert.deepEqual(protectedStream.behaviorHints.proxyHeaders, {
      request: { Referer: 'https://example.com/', 'User-Agent': 'CustomTV/1.0' },
    });
    assert.equal(openStream.behaviorHints.notWebReady, false);
    assert.equal(openStream.behaviorHints.proxyHeaders, undefined);

    const fresh = await mgr.resolveLiveStreamFresh('ltv:tr:hdr_ch', { skipProbe: true });
    assert.equal(fresh.fresh, true);
    assert.equal(typeof fresh.refreshedAt, 'number');
    assert.equal(fresh.streams.length, 2);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('livetv parseHlsMasterVariants preserves headers, keeps split-audio master intact, and prefers higher FPS and bandwidth', async () => {
  const masterUrl = 'https://cdn.example.com/live/master.m3u8';

  // 1. Same-height deduplication prefers 60fps over 30fps and higher bandwidth on FPS tie, preserving headers
  const fpsPlaylist = [
    '#EXTM3U',
    '#EXT-X-STREAM-INF:BANDWIDTH=6000000,RESOLUTION=1920x1080,FRAME-RATE=30.000',
    '1080p30.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=5500000,RESOLUTION=1920x1080,FRAME-RATE=60.000',
    '1080p60.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1280x720,FRAME-RATE=30.000',
    '720p30_low.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=3200000,RESOLUTION=1280x720,FRAME-RATE=30.000',
    '720p30_high.m3u8',
  ].join('\n');

  const variants = await liveTv.parseHlsMasterVariants(
    masterUrl,
    'Kick Live',
    { Referer: 'https://kick.com/' },
    {
      fetchImpl: async () => ({ ok: true, status: 200, text: async () => fpsPlaylist }),
    },
  );
  assert.equal(variants.length, 2);
  assert.equal(variants[0].res, 1080);
  assert.equal(variants[0].url, 'https://cdn.example.com/live/1080p60.m3u8');
  assert.equal(variants[0].headers.Referer, 'https://kick.com/');
  assert.ok(variants[0].headers['User-Agent']);
  assert.equal(variants[1].res, 720);
  assert.equal(variants[1].url, 'https://cdn.example.com/live/720p30_high.m3u8');
  assert.equal(variants[1].headers.Referer, 'https://kick.com/');

  // Default headers are populated (never null) when extraHeaders is omitted
  const defaultHdrVariants = await liveTv.parseHlsMasterVariants(
    masterUrl,
    'Twitch Live',
    null,
    {
      fetchImpl: async () => ({ ok: true, status: 200, text: async () => fpsPlaylist }),
    },
  );
  assert.ok(defaultHdrVariants[0].headers && typeof defaultHdrVariants[0].headers['User-Agent'] === 'string');

  // 2. Split-audio master playlist (#EXT-X-MEDIA:TYPE=AUDIO) keeps master URL intact
  const splitAudioPlaylist = [
    '#EXTM3U',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="Main",DEFAULT=YES,URI="audio.m3u8"',
    '#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080,FRAME-RATE=60.000,AUDIO="aud"',
    'video_only_1080p.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=2500000,RESOLUTION=1280x720,FRAME-RATE=30.000,AUDIO="aud"',
    'video_only_720p.m3u8',
  ].join('\n');

  const splitOut = await liveTv.parseHlsMasterVariants(
    masterUrl,
    'Kick Live',
    { Origin: 'https://kick.com' },
    {
      fetchImpl: async () => ({ ok: true, status: 200, text: async () => splitAudioPlaylist }),
    },
  );
  assert.equal(splitOut.length, 1);
  assert.equal(splitOut[0].url, masterUrl);
  assert.equal(splitOut[0].res, 1080);
  assert.equal(splitOut[0].headers.Origin, 'https://kick.com');
});

test('livetv uses pinnedFetch for HLS fetches, supports safe-curl fallback on Kick failure, and livetv-sources.json has no el_sat7turk duplicate', async () => {
  const src = fs.readFileSync(path.resolve('mega-bridge/livetv.js'), 'utf8');
  assert.doesNotMatch(src, /await\s+fetch\s*\(\s*masterUrl\b/);
  assert.doesNotMatch(src, /await\s+fetch\s*\(\s*String\s*\(\s*hls\s*\)/);
  assert.match(src, /pinnedFetchFn\s*\(\s*masterUrl/);
  assert.match(src, /pinnedFetch\s*\(\s*String\s*\(\s*hls\s*\)/);
  assert.match(src, /safe-curl\.mjs/);

  // h2GetJson falls back to safeCurlBuffer when HTTP/2 fails
  let curlCalledUrl = '';
  const fallbackData = await liveTv.h2GetJson('https://127.0.0.1:1', '/api/v2/channels/demo', 300, {
    safeCurlBuffer: async (u) => {
      curlCalledUrl = u;
      return { status: 200, body: Buffer.from(JSON.stringify({ playback_url: 'https://cdn.example.com/kick.m3u8' })) };
    },
  });
  assert.equal(curlCalledUrl, 'https://127.0.0.1:1/api/v2/channels/demo');
  assert.deepEqual(fallbackData, { playback_url: 'https://cdn.example.com/kick.m3u8' });

  const sources = JSON.parse(fs.readFileSync(path.resolve('mega-bridge/livetv-sources.json'), 'utf8'));
  const curated = Array.isArray(sources.curated) ? sources.curated : [];
  assert.equal(curated.some(c => c && c.id === 'el_sat7turk'), false, 'el_sat7turk duplicate should be removed');
  assert.equal(curated.some(c => c && c.id === 'tr_mf_sat7turk'), true, 'tr_mf_sat7turk should be retained');
  for (const id of ['tv85', 'teve2', 'apara', 'flashhaber', 'dw_en']) {
    const entry = curated.find(c => c && c.id === id);
    assert.ok(entry, 'missing curated channel ' + id);
    assert.match(String(entry.logo || ''), /^https:\/\//);
    assert.doesNotMatch(String(entry.logo || ''), /\/512px-.*svg\.png$|\/tv8_5\.png$/);
  }
});
