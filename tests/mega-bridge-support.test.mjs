import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import Module from 'node:module';
import path from 'node:path';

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
try {
  muxer = require('../mega-bridge/muxer.js');
  liveTv = require('../mega-bridge/livetv.js');
  telemetry = require('../mega-bridge/telemetry.js');
  catalog = require('../mega-bridge/tr-catalog.js');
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
