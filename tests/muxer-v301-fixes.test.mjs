import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ffmpegPath, ffprobePath } from '../unified/audiosync.mjs';

const require = createRequire(import.meta.url);
const {
  segCount,
  segWindow,
  ensureSessionInitialized,
  registerMuxSession,
  abortMuxSession,
  abortStaleMuxSessions,
  getMuxPoolLimits,
  getMuxCacheLimits,
  acquireProcSlot,
  _procGate,
  killAllMuxProcesses,
  seedDirectReadableCache,
  checkDirectCandidateReadable,
  tryParseUpstreamHls,
  isFmp4MpegTsCopyAllowed,
  buildFmp4ToTsArgs,
  selectVideoCandidate,
  durationsCompatible,
  sendBuf,
  handleMuxRequest,
  cachedBuild,
  safeReplaceFileAsync,
  pickHlsAudioWindowSegs,
  shouldAllowOrigAudioFailover,
  buildOrigAudioSegment,
  resolveEffectiveOrigTrackIndex,
  computeHasOrigAudio,
  _sessions,
  _globalActiveProcs,
} = require('../mega-bridge/muxer.js');

test('segCount and segWindow handle null session or null session.info safely', () => {
  assert.equal(segCount(null), 0);
  assert.equal(segCount(undefined), 0);
  assert.equal(segCount({}), 0);
  assert.equal(segCount({ info: null, hls: null }), 0);
  assert.equal(segCount({ info: { duration: 105 }, hls: null }), 11);
  assert.equal(segCount({ info: null, hls: { segs: [{}, {}, {}] } }), 3);

  assert.equal(segWindow(null, 0), null);
  assert.equal(segWindow(undefined, 0), null);
  assert.equal(segWindow({}, 0), null);
  assert.equal(segWindow({ info: null, hls: null }, 0), null);
  assert.deepEqual(segWindow({ info: { duration: 25 }, hls: null }, 0), {
    start: 0,
    dur: 10,
    end: 10,
    hlsItem: null,
  });
  assert.deepEqual(segWindow({ info: { duration: 25 }, hls: null }, 2), {
    start: 20,
    dur: 5,
    end: 25,
    hlsItem: null,
  });
  assert.equal(segWindow({ info: { duration: 25 }, hls: null }, 3), null);

  const hlsItem = { start: 0, dur: 4, end: 4, url: 'https://example.invalid/seg0.ts' };
  assert.deepEqual(segWindow({ info: null, hls: { segs: [hlsItem] } }, 0), {
    start: 0,
    dur: 4,
    end: 4,
    hlsItem,
  });
  assert.equal(segWindow({ info: null, hls: { segs: [] } }, 0), null);
});

test('concurrent ensureSessionInitialized awaits active _failoverPromise without throwing', async () => {
  let resolveFailover;
  const failoverPromise = new Promise((resolve) => {
    resolveFailover = resolve;
  });

  const session = {
    id: 'test-failover-race',
    info: null,
    hls: null,
    _initPromise: null,
    _failoverPromise: failoverPromise,
  };

  let resolvedCount = 0;
  const p1 = ensureSessionInitialized(session).then((s) => {
    resolvedCount += 1;
    return s;
  });
  const p2 = ensureSessionInitialized(session).then((s) => {
    resolvedCount += 1;
    return s;
  });

  // Give microtasks a chance to run; both callers must remain blocked on failover.
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(resolvedCount, 0);
  assert.equal(segCount(session), 0);
  assert.equal(segWindow(session, 0), null);

  // Complete failover and populate session.info.
  session.info = { duration: 120, startTime: 0, vcodec: 'h264', audios: [] };
  session._failoverPromise = null;
  resolveFailover(true);

  const [s1, s2] = await Promise.all([p1, p2]);
  assert.equal(s1, session);
  assert.equal(s2, session);
  assert.equal(resolvedCount, 2);
  assert.equal(segCount(session), 12);
  assert.deepEqual(segWindow(session, 0), {
    start: 0,
    dur: 10,
    end: 10,
    hlsItem: null,
  });
});

test('ensureSessionInitialized recovers when _failoverPromise rejects and fromFailover bypasses wait', async () => {
  let rejectFailover;
  const failoverPromise = new Promise((_, reject) => {
    rejectFailover = reject;
  });

  const session = {
    id: 'test-failover-reject',
    info: null,
    hls: null,
    _initPromise: null,
    _failoverPromise: failoverPromise,
  };

  const waiter = ensureSessionInitialized(session);

  // Simulate failover restoring previous info before rejecting.
  session.info = { duration: 60, startTime: 0, vcodec: 'hevc', audios: [] };
  const fromFailoverResult = await ensureSessionInitialized(session, { fromFailover: true });
  assert.equal(fromFailoverResult, session);

  session._failoverPromise = null;
  rejectFailover(new Error('simulated failover error'));

  const result = await waiter;
  assert.equal(result, session);
  assert.equal(segCount(result), 6);
});

test('getMuxPoolLimits adapts dynamically for desktop, low-mem 64-bit, and low-mem 32-bit', () => {
  const keys = ['IS_ANDROID_APK', 'IS_LOW_MEM', 'IS_TERMUX', 'MUX_FORCE_32BIT', 'MUX_MAX_PROCS'];
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  const restore = () => {
    for (const k of keys) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  };
  try {
    delete process.env.IS_ANDROID_APK;
    delete process.env.IS_LOW_MEM;
    delete process.env.IS_TERMUX;
    delete process.env.MUX_FORCE_32BIT;
    delete process.env.MUX_MAX_PROCS;
    assert.deepEqual(getMuxPoolLimits(), { v: 3, a: 4, m: 2, maxProcs: 0 });

    process.env.IS_LOW_MEM = '1';
    process.env.MUX_FORCE_32BIT = '0';
    assert.deepEqual(getMuxPoolLimits(), { v: 2, a: 2, m: 1, maxProcs: 3 });

    process.env.MUX_FORCE_32BIT = '1';
    assert.deepEqual(getMuxPoolLimits(), { v: 1, a: 1, m: 1, maxProcs: 2 });

    process.env.MUX_MAX_PROCS = '4';
    assert.deepEqual(getMuxPoolLimits(), { v: 1, a: 1, m: 1, maxProcs: 4 });
  } finally {
    restore();
  }
});

test('pickHlsAudioWindowSegs selects overlapping window segments and respects init-map boundary and maxSegs', () => {
  const segs = [
    { url: 'https://cdn.example/a0.m4s', start: 0, end: 4, dur: 4, mapUrl: 'https://cdn.example/init1.mp4' },
    { url: 'https://cdn.example/a1.m4s', start: 4, end: 8, dur: 4, mapUrl: 'https://cdn.example/init1.mp4' },
    { url: 'https://cdn.example/a2.m4s', start: 8, end: 12, dur: 4, mapUrl: 'https://cdn.example/init1.mp4' },
    { url: 'https://cdn.example/a3.m4s', start: 12, end: 16, dur: 4, mapUrl: 'https://cdn.example/init2.mp4' },
    { url: 'https://cdn.example/a4.m4s', start: 16, end: 20, dur: 4, mapUrl: 'https://cdn.example/init2.mp4' },
  ];
  const w1 = pickHlsAudioWindowSegs(segs, 5, 6, 4);
  assert.deepEqual(w1.map((s) => s.url), ['https://cdn.example/a1.m4s', 'https://cdn.example/a2.m4s']);

  // Stops at mapUrl change (init1 -> init2)
  const wMap = pickHlsAudioWindowSegs(segs, 6, 12, 4);
  assert.deepEqual(wMap.map((s) => s.url), ['https://cdn.example/a1.m4s', 'https://cdn.example/a2.m4s']);

  // Respects maxSegs cap
  const wCap = pickHlsAudioWindowSegs(segs, 0, 12, 2);
  assert.deepEqual(wCap.map((s) => s.url), ['https://cdn.example/a0.m4s', 'https://cdn.example/a1.m4s']);

  assert.deepEqual(pickHlsAudioWindowSegs([], 0, 10), []);
});

test('shouldAllowOrigAudioFailover blocks spurious failover on active dub, secondary track, matches no streams, or abort', () => {
  const now = 1_700_000_000_000;
  const baseSession = {
    defaultDubIndex: 0,
    info: { audios: [{ i: 0, lang: 'eng' }, { i: 1, lang: 'spa' }] },
    _aborted: false,
    _lastDubReqAt: 0,
    _lastDubServedOkAt: 0,
  };

  // Blocked when aborted
  assert.equal(shouldAllowOrigAudioFailover({ ...baseSession, _aborted: true }, 0, 3, 'timeout', now), false);
  // Blocked on "matches no streams"
  assert.equal(shouldAllowOrigAudioFailover({ ...baseSession, defaultDubIndex: -1 }, 0, 3, "ffmpeg exit 234: Stream map '' matches no streams", now), false);
  // Blocked on trackIdx > 0 when dub is default
  assert.equal(shouldAllowOrigAudioFailover(baseSession, 1, 3, 'ffmpeg timeout', now), false);
  // Blocked when dub was requested or served within last 30s
  assert.equal(shouldAllowOrigAudioFailover({ ...baseSession, _lastDubReqAt: now - 5000 }, 0, 3, 'ffmpeg timeout', now), false);
  assert.equal(shouldAllowOrigAudioFailover({ ...baseSession, _lastDubServedOkAt: now - 20000 }, 0, 3, 'ffmpeg timeout', now), false);
  // Allowed when dub is NOT active recently (n >= 2) or when default track is original audio
  assert.equal(shouldAllowOrigAudioFailover({ ...baseSession, _lastDubReqAt: now - 60000 }, 0, 3, 'ffmpeg timeout', now), true);
  assert.equal(shouldAllowOrigAudioFailover({ ...baseSession, defaultDubIndex: -1 }, 0, 0, 'ffmpeg timeout', now), true);
});

test('buildOrigAudioSegment returns silence immediately when hasOrigAudio is false and clamps out-of-range trackIdx', async () => {
  const session = {
    id: 'test-orig-noaudio-' + Date.now(),
    defaultDubIndex: 0,
    video: { url: 'http://127.0.0.1:1/unreachable-video.mp4', headers: {}, provider: 'TestVid' },
    videoFallbacks: [{ url: 'http://127.0.0.1:1/fallback.mp4', headers: {}, provider: 'FallbackVid' }],
    hls: null,
    info: {
      duration: 60,
      startTime: 0,
      vcodec: 'h264',
      hasOrigAudio: false,
      audios: [{ i: 0, lang: 'eng', channels: 2, _outChannels: 2 }],
    },
    _origAudioConsecFails: 0,
  };
  assert.equal(resolveEffectiveOrigTrackIndex(session, 0), 0);
  assert.equal(resolveEffectiveOrigTrackIndex(session, 3), 0);
  assert.equal(resolveEffectiveOrigTrackIndex(session, -1), 0);

  const out = await buildOrigAudioSegment(session, 3, 0);
  assert.equal(out.noStore, true);
  assert.ok(Buffer.isBuffer(out.buf) && out.buf.length >= 188 && out.buf[0] === 0x47);
  assert.equal(session._origAudioConsecFails, 0);
});

test('abortStaleMuxSessions kills active child processes on stale sessions while sparing excluded and fresh sessions', () => {
  const now = Date.now();
  const staleId = registerMuxSession({
    mediaKey: 'movie|tmdb:stale-' + now,
    video: { url: 'https://example.com/stale-' + now + '.mp4', provider: 'Stale' },
    dubs: [{ url: 'https://example.com/stale-dub-' + now + '.mp4', langCode: 'tr', provider: 'TR' }],
    defaultLangCode: 'tr',
  });
  const activeId = registerMuxSession({
    mediaKey: 'movie|tmdb:active-' + now,
    video: { url: 'https://example.com/active-' + now + '.mp4', provider: 'Active' },
    dubs: [{ url: 'https://example.com/active-dub-' + now + '.mp4', langCode: 'tr', provider: 'TR' }],
    defaultLangCode: 'tr',
  });
  const excludedId = registerMuxSession({
    mediaKey: 'movie|tmdb:excl-' + now,
    video: { url: 'https://example.com/excl-' + now + '.mp4', provider: 'Excl' },
    dubs: [{ url: 'https://example.com/excl-dub-' + now + '.mp4', langCode: 'tr', provider: 'TR' }],
    defaultLangCode: 'tr',
  });

  const sStale = _sessions.get(staleId);
  const sActive = _sessions.get(activeId);
  const sExcl = _sessions.get(excludedId);
  try {
    const killed = [];
    const mkFakeProc = (label) => ({ kill: (sig) => killed.push(label + ':' + sig) });

    sStale.lastAccess = now - 30_000;
    sStale._activeProcs = new Set([mkFakeProc('stale')]);

    sActive.lastAccess = now - 1000;
    sActive._activeProcs = new Set([mkFakeProc('active')]);

    sExcl.lastAccess = now - 30_000;
    sExcl._activeProcs = new Set([mkFakeProc('excl')]);

    const nAborted = abortStaleMuxSessions({ excludeId: excludedId, idleMs: 12_000 });
    assert.equal(nAborted, 1);
    assert.equal(sStale._aborted, true);
    assert.equal(sStale._activeProcs.size, 0);
    assert.deepEqual(killed, ['stale:SIGKILL']);

    assert.ok(!sActive._aborted);
    assert.equal(sActive._activeProcs.size, 1);
    assert.ok(!sExcl._aborted);
    assert.equal(sExcl._activeProcs.size, 1);

    // Direct abortMuxSession aborts remaining session and kills its proc
    assert.equal(abortMuxSession(sActive, 'test'), true);
    assert.equal(sActive._aborted, true);
    assert.deepEqual(killed, ['stale:SIGKILL', 'active:SIGKILL']);
  } finally {
    _sessions.delete(staleId);
    _sessions.delete(activeId);
    _sessions.delete(excludedId);
  }
});

test('computeHasOrigAudio treats probed=null on HLS passthrough as present and false only when probed succeeded with 0 audios', () => {
  assert.equal(computeHasOrigAudio(null, null), true);
  assert.equal(computeHasOrigAudio([], null), true);
  assert.equal(computeHasOrigAudio([{ i: 0, url: 'https://cdn.example/a.m3u8' }], { audios: [] }), true);
  assert.equal(computeHasOrigAudio(null, { audios: [{ i: 0, lang: 'eng' }] }), true);
  assert.equal(computeHasOrigAudio(null, { audios: [] }), false);
  assert.equal(computeHasOrigAudio([], { audios: [] }), false);
});

test('aborted session rejects buildOrigAudioSegment immediately without spawning makeSilenceSegment', async () => {
  const session = {
    id: 'test-aborted-orig-' + Date.now(),
    _aborted: true,
    defaultDubIndex: 0,
    video: { url: 'http://127.0.0.1:1/never.mp4', headers: {}, provider: 'TestVid' },
    hls: null,
    info: {
      duration: 60,
      startTime: 0,
      vcodec: 'h264',
      hasOrigAudio: true,
      audios: [{ i: 0, lang: 'eng', url: 'http://127.0.0.1:1/sep.m3u8', channels: 2, _outChannels: 2 }],
    },
    _activeProcs: new Set(),
  };
  await assert.rejects(buildOrigAudioSegment(session, 0, 0), /aborted/i);
  assert.equal(session._activeProcs.size, 0);
});

async function withLocalHlsServer(routes, fn) {
  const server = http.createServer((req, res) => {
    const entry = routes[req.url];
    if (!entry) {
      res.writeHead(404);
      res.end('not found');
      return;
    }
    res.writeHead(entry.status || 200, { 'Content-Type': entry.contentType || 'application/vnd.apple.mpegurl' });
    res.end(entry.body);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const prevPort = process.env.MEGA_PORT;
  process.env.MEGA_PORT = String(port);
  try {
    await fn('http://127.0.0.1:' + port);
  } finally {
    if (prevPort === undefined) delete process.env.MEGA_PORT;
    else process.env.MEGA_PORT = prevPort;
    await new Promise((resolve) => server.close(resolve));
  }
}

test('PLAY-3: tryParseUpstreamHls rejects plain MPEG-TS #EXT-X-BYTERANGE playlists from passthrough', async () => {
  const tsByteRangePlaylist = [
    '#EXTM3U',
    '#EXT-X-VERSION:4',
    '#EXT-X-TARGETDURATION:10',
    '#EXTINF:10.0,',
    '#EXT-X-BYTERANGE:102400@0',
    'main.ts',
    '#EXTINF:10.0,',
    '#EXT-X-BYTERANGE:102400@102400',
    'main.ts',
    '#EXT-X-ENDLIST',
  ].join('\n');

  await withLocalHlsServer({ '/p/byterange.m3u8': { body: tsByteRangePlaylist } }, async (base) => {
    const parsed = await tryParseUpstreamHls(base + '/p/byterange.m3u8');
    assert.ok(parsed);
    assert.equal(parsed.passthrough, false);
    assert.equal(parsed.hasByteRange, true);
    assert.equal(parsed.hasByteRangeMap, false);
    assert.deepEqual(parsed.segs, []);
  });
});

test('PLAY-4: tryParseUpstreamHls prioritizes H.264/HEVC ahead of AV1/VP9 resolution and guards non-H.264/HEVC fMP4 copy', async () => {
  const masterPl = [
    '#EXTM3U',
    '#EXT-X-STREAM-INF:BANDWIDTH=12000000,RESOLUTION=3840x2160,CODECS="av01.0.12M.08,mp4a.40.2"',
    'av1_2160.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=8000000,RESOLUTION=2560x1440,CODECS="vp09.00.50.08,mp4a.40.2"',
    'vp9_1440.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080,CODECS="avc1.640028,mp4a.40.2"',
    'h264_1080.m3u8',
  ].join('\n');
  const mediaPl = [
    '#EXTM3U',
    '#EXT-X-VERSION:7',
    '#EXT-X-TARGETDURATION:6',
    '#EXT-X-MAP:URI="init.mp4"',
    '#EXTINF:6.0,',
    'seg0.m4s',
    '#EXTINF:6.0,',
    'seg1.m4s',
    '#EXT-X-ENDLIST',
  ].join('\n');

  await withLocalHlsServer({
    '/p/master.m3u8': { body: masterPl },
    '/p/h264_1080.m3u8': { body: mediaPl },
    '/p/av1_2160.m3u8': { body: mediaPl },
    '/p/vp9_1440.m3u8': { body: mediaPl },
  }, async (base) => {
    const parsed = await tryParseUpstreamHls(base + '/p/master.m3u8');
    assert.ok(parsed);
    assert.equal(parsed.passthrough, true);
    assert.equal(parsed.bestVideoUrl, base + '/p/h264_1080.m3u8');
    assert.equal(parsed.bestHeight, 1080);
    assert.match(parsed.bestCodecs, /avc1/i);
  });

  assert.equal(isFmp4MpegTsCopyAllowed('h264'), true);
  assert.equal(isFmp4MpegTsCopyAllowed('hevc'), true);
  assert.equal(isFmp4MpegTsCopyAllowed('av1'), false);
  assert.equal(isFmp4MpegTsCopyAllowed('vp9'), false);
  assert.equal(isFmp4MpegTsCopyAllowed('', 'av01.0.08M.08'), false);
  assert.equal(isFmp4MpegTsCopyAllowed('', 'vp09.00.50.08'), false);

  const h264Args = buildFmp4ToTsArgs('h264');
  assert.ok(h264Args.includes('copy'));
  assert.ok(h264Args.includes('h264_mp4toannexb'));

  const av1Args = buildFmp4ToTsArgs('av1', 'av01.0.12M.08', ['-c:v', 'libx264', '-preset', 'ultrafast']);
  assert.ok(!av1Args.includes('copy'));
  assert.ok(av1Args.includes('libx264'));

  const vp9Args = buildFmp4ToTsArgs('vp9', 'vp09.00.50.08', ['-c:v', 'libx264', '-preset', 'ultrafast']);
  assert.ok(!vp9Args.includes('copy'));
  assert.ok(vp9Args.includes('libx264'));
});

test('SRC-3: outlier initial duration does not lock out valid dub-compatible candidates during init or failover', () => {
  assert.equal(durationsCompatible(5191, 5629), false);
  assert.equal(durationsCompatible(2800, 5629), false);
  assert.equal(durationsCompatible(5625, 5629), true);

  const mkEntry = (provider, duration, ci) => ({
    cand: { provider, url: 'https://cdn.example/' + provider + '.mp4' },
    hp: null,
    pr: { hasVideo: true, duration, audios: [{ i: 0 }] },
    ci,
    height: 1080,
    duration,
  });

  // Init without dubRefDur/expDur prefers majority cluster over lone outlier
  const initMajority = selectVideoCandidate(
    [mkEntry('Outlier', 5191, 0), mkEntry('GoodA', 5629, 1), mkEntry('GoodB', 5627, 2)],
    [],
    [],
    { targetMinH: 360, dubRefDur: 0, expDur: 0 }
  );
  assert.equal(initMajority.selected?.cand.provider, 'GoodA');
  assert.equal(initMajority.baselineVerified, true);

  // Failover re-baselines when locked 5191s was an outlier vs dubRefDur 5629s
  const failoverDubRebase = selectVideoCandidate(
    [],
    [],
    [mkEntry('GoodA', 5629, 0)],
    { requireFailoverDuration: 5191, dubRefDur: 5629, expDur: 0, baselineVerified: false }
  );
  assert.equal(failoverDubRebase.selected?.cand.provider, 'GoodA');
  assert.equal(failoverDubRebase.rebaselined, true);
  assert.equal(failoverDubRebase.baselineVerified, true);

  // Failover re-baselines when locked 5191s was unverified and remaining majority agrees at 5629s
  const failoverMajRebase = selectVideoCandidate(
    [],
    [],
    [mkEntry('GoodA', 5629, 0), mkEntry('GoodB', 5631, 1)],
    { requireFailoverDuration: 5191, dubRefDur: 0, expDur: 0, baselineVerified: false }
  );
  assert.equal(failoverMajRebase.selected?.cand.provider, 'GoodA');
  assert.equal(failoverMajRebase.rebaselined, true);

  // Failover MUST still reject a genuinely wrong episode when baseline matched dubRefDur
  const wrongEpisode = selectVideoCandidate(
    [],
    [],
    [mkEntry('WrongEp', 2800, 0)],
    { requireFailoverDuration: 5629, dubRefDur: 5629, expDur: 0, baselineVerified: true }
  );
  assert.equal(wrongEpisode.selected, null);
  assert.equal(wrongEpisode.rebaselined, false);
});

test('PLAY-9: sendBuf honors HEAD + Range 206/416 with empty body and handleMuxRequest handles OPTIONS and validates HEAD', async () => {
  const mkRes = () => {
    const state = { status: 0, headers: {}, body: [] };
    return {
      state,
      headersSent: false,
      writeHead(status, headers = {}) {
        state.status = status;
        state.headers = headers;
        this.headersSent = true;
      },
      end(chunk) {
        if (chunk !== undefined && chunk !== null) {
          state.body.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
        }
      },
    };
  };

  const payload = Buffer.from('0123456789');

  // HEAD + valid Range -> 206 + Content-Range + Content-Length: 1 + empty body
  const r206 = mkRes();
  sendBuf({ method: 'HEAD', headers: { range: 'bytes=0-0' } }, r206, payload, 'video/mp2t');
  assert.equal(r206.state.status, 206);
  assert.equal(r206.state.headers['Content-Range'], 'bytes 0-0/10');
  assert.equal(r206.state.headers['Content-Length'], 1);
  assert.equal(Buffer.concat(r206.state.body).length, 0);

  // HEAD + invalid Range -> 416 + empty body
  const r416 = mkRes();
  sendBuf({ method: 'HEAD', headers: { range: 'bytes=50-60' } }, r416, payload, 'video/mp2t');
  assert.equal(r416.state.status, 416);
  assert.equal(r416.state.headers['Content-Range'], 'bytes */10');
  assert.equal(Buffer.concat(r416.state.body).length, 0);

  // OPTIONS -> 204 + CORS headers
  const rOpt = mkRes();
  await handleMuxRequest({ method: 'OPTIONS', headers: {} }, rOpt, 'nonexistent', 'master.m3u8');
  assert.equal(rOpt.state.status, 204);
  assert.equal(rOpt.state.headers['Access-Control-Allow-Origin'], '*');
  assert.match(rOpt.state.headers['Access-Control-Allow-Methods'], /OPTIONS/);

  // HEAD on out-of-bounds segment must NOT short-circuit to fake 200
  const testId = 'mx_headbounds_' + Date.now();
  _sessions.set(testId, {
    id: testId,
    lastAccess: Date.now(),
    _activeReqs: 0,
    _metaPersistAt: Date.now(),
    video: { url: 'https://example.invalid/v.mp4', provider: 'Test', langCode: 'en', langName: 'English' },
    dubs: [],
    defaultDubIndex: -1,
    hls: null,
    info: { duration: 25, startTime: 0, vcodec: 'h264', audios: [{ i: 0, lang: 'eng', channels: 2 }] },
  });
  try {
    const rOob = mkRes();
    await handleMuxRequest({ method: 'HEAD', headers: {} }, rOob, testId, 'v999.ts');
    assert.equal(rOob.state.status, 404);
    assert.equal(Buffer.concat(rOob.state.body).length, 0);

    const rMaster = mkRes();
    await handleMuxRequest({ method: 'HEAD', headers: { range: 'bytes=0-6' } }, rMaster, testId, 'master.m3u8');
    assert.equal(rMaster.state.status, 206);
    assert.match(rMaster.state.headers['Content-Range'], /^bytes 0-6\/\d+$/);
    assert.equal(rMaster.state.headers['Content-Length'], 7);
    assert.equal(Buffer.concat(rMaster.state.body).length, 0);
  } finally {
    _sessions.delete(testId);
  }
});

test('Contract #5: killAllMuxProcesses kills tracked session procs, rolling workers, and global procs without registering SIGTERM/SIGINT', () => {
  assert.equal(typeof killAllMuxProcesses, 'function');
  const src = fs.readFileSync(new URL('../mega-bridge/muxer.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /process\.(?:on|once)\(\s*['"](?:SIGTERM|SIGINT)['"]/);

  const killed = [];
  const mkProc = (label) => ({ kill: (sig) => killed.push(label + ':' + sig) });
  const sProc = mkProc('sessionProc');
  const rProc = mkProc('rollingProc');
  const gProc = mkProc('globalProc');
  const testId = 'mx_killall_' + Date.now();

  _sessions.set(testId, {
    id: testId,
    lastAccess: Date.now(),
    _activeProcs: new Set([sProc]),
    rolling: { proc: rProc, done: false, killed: false, stopRequested: false },
  });
  _globalActiveProcs.add(sProc);
  _globalActiveProcs.add(rProc);
  _globalActiveProcs.add(gProc);

  try {
    const count = killAllMuxProcesses();
    assert.ok(count >= 3);
    assert.deepEqual(killed.sort(), ['globalProc:SIGKILL', 'rollingProc:SIGKILL', 'sessionProc:SIGKILL']);
    assert.equal(_globalActiveProcs.size, 0);
  } finally {
    _sessions.delete(testId);
    _globalActiveProcs.delete(sProc);
    _globalActiveProcs.delete(rProc);
    _globalActiveProcs.delete(gProc);
  }
});

test('PERF-1: seedDirectReadableCache populates bounded cache used by checkDirectCandidateReadable', async () => {
  const okUrl = 'https://seeded-ok.example.invalid/video-' + Date.now() + '.mp4';
  const badUrl = 'https://seeded-bad.example.invalid/video-' + Date.now() + '.mp4';
  seedDirectReadableCache(okUrl, true, { kbpsMeasured: 12000 });
  seedDirectReadableCache(badUrl, false, { reason: '403 upstream' });

  const rOk = await checkDirectCandidateReadable(okUrl, {}, 4000);
  assert.equal(rOk.ok, true);
  assert.equal(rOk.cached, true);
  assert.equal(rOk.seeded, true);

  const rBad = await checkDirectCandidateReadable(badUrl, {}, 4000);
  assert.equal(rBad.ok, false);
  assert.equal(rBad.cached, true);
  assert.equal(rBad.reason, '403 upstream');
});

test('PERF-6 / PLAY-12: getMuxCacheLimits scales down on low-mem Android and async cachedBuild/safeReplaceFileAsync handle caching and Windows EBUSY', async () => {
  const keys = ['IS_ANDROID_APK', 'IS_LOW_MEM', 'IS_TERMUX', 'MUX_CACHE_MB', 'MUX_ROLLING_DIR_STOP_MB', 'MUX_MAX_SESSIONS'];
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  const restore = () => {
    for (const k of keys) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  };
  try {
    for (const k of keys) delete process.env[k];
    assert.deepEqual(getMuxCacheLimits(), {
      maxCacheBytes: 512 * 1024 * 1024,
      rollingDirStopBytes: 400 * 1024 * 1024,
      maxSessions: 20,
    });

    process.env.IS_LOW_MEM = '1';
    assert.deepEqual(getMuxCacheLimits(), {
      maxCacheBytes: 160 * 1024 * 1024,
      rollingDirStopBytes: 120 * 1024 * 1024,
      maxSessions: 6,
    });

    process.env.MUX_CACHE_MB = '256';
    process.env.MUX_ROLLING_DIR_STOP_MB = '96';
    process.env.MUX_MAX_SESSIONS = '8';
    assert.deepEqual(getMuxCacheLimits(), {
      maxCacheBytes: 256 * 1024 * 1024,
      rollingDirStopBytes: 96 * 1024 * 1024,
      maxSessions: 8,
    });
  } finally {
    restore();
  }

  const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'mux-cachedbuild-'));
  try {
    const segPath = path.join(tmpDir, 'v0.ts');
    const fakeTs = Buffer.alloc(188 * 2, 0x00);
    fakeTs[0] = 0x47;
    fakeTs[188] = 0x47;
    let buildCalls = 0;
    const b1 = await cachedBuild(segPath, 'v', async () => {
      buildCalls++;
      return fakeTs;
    });
    const b2 = await cachedBuild(segPath, 'v', async () => {
      buildCalls++;
      return fakeTs;
    });
    assert.equal(buildCalls, 1);
    assert.equal(b1.length, fakeTs.length);
    assert.equal(b2.length, fakeTs.length);
    assert.equal(b2[0], 0x47);

    // Verify Windows EBUSY rename retry + copy fallback
    const srcTmp = path.join(tmpDir, 'retry.tmp');
    const dstFile = path.join(tmpDir, 'retry.ts');
    await fs.promises.writeFile(srcTmp, fakeTs);
    const origRename = fs.promises.rename;
    let renameAttempts = 0;
    fs.promises.rename = async () => {
      renameAttempts++;
      const err = new Error('resource busy');
      err.code = 'EBUSY';
      throw err;
    };
    try {
      const ok = await safeReplaceFileAsync(srcTmp, dstFile);
      assert.equal(ok, true);
      assert.equal(renameAttempts, 4);
      assert.equal(fs.existsSync(dstFile), true);
      assert.equal(fs.existsSync(srcTmp), false);
    } finally {
      fs.promises.rename = origRename;
    }
  } finally {
    await fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
});

test('PERF-8: audiosync ffmpegPath/ffprobePath memoize directory scans and invalidate on env var change', async () => {
  const keys = ['FFMPEG_PATH', 'FFPROBE_PATH', 'LOCALAPPDATA', 'PATH'];
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  const tmpBase = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'audiosync-bin-'));
  const binDir = path.join(tmpBase, 'Microsoft', 'WinGet', 'Packages', 'Gyan.FFmpeg_test', 'ffmpeg-7', 'bin');
  await fs.promises.mkdir(binDir, { recursive: true });
  const fakeFfmpeg = path.join(binDir, 'ffmpeg.exe');
  const fakeFfprobe = path.join(binDir, 'ffprobe.exe');
  await fs.promises.writeFile(fakeFfmpeg, '');
  await fs.promises.writeFile(fakeFfprobe, '');

  const origReaddirSync = fs.readdirSync;
  let scanCount = 0;
  fs.readdirSync = (...args) => {
    if (String(args[0] || '').startsWith(tmpBase)) scanCount++;
    return origReaddirSync(...args);
  };

  try {
    delete process.env.FFMPEG_PATH;
    delete process.env.FFPROBE_PATH;
    process.env.LOCALAPPDATA = tmpBase;

    const p1 = ffmpegPath();
    const scansAfterFirst = scanCount;
    assert.equal(p1, fakeFfmpeg);
    assert.ok(scansAfterFirst > 0);

    // Repeated calls must hit memo cache without re-scanning WinGet directories
    assert.equal(ffmpegPath(), fakeFfmpeg);
    assert.equal(ffmpegPath(), fakeFfmpeg);
    assert.equal(ffprobePath(), fakeFfprobe);
    assert.equal(ffprobePath(), fakeFfprobe);
    assert.equal(scanCount, scansAfterFirst);

    // Env var override must immediately invalidate cache
    process.env.FFMPEG_PATH = '/custom/bin/ffmpeg';
    process.env.FFPROBE_PATH = '/custom/bin/ffprobe';
    assert.equal(ffmpegPath(), '/custom/bin/ffmpeg');
    assert.equal(ffprobePath(), '/custom/bin/ffprobe');
  } finally {
    fs.readdirSync = origReaddirSync;
    for (const k of keys) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
    await fs.promises.rm(tmpBase, { recursive: true, force: true }).catch(() => {});
  }
});

test('v3.2.0: procGate reserves playback headroom for high-priority segments on 32-bit Android TV and cancels aborted waiters', async () => {
  const keys = ['IS_ANDROID_APK', 'IS_LOW_MEM', 'IS_TERMUX', 'MUX_FORCE_32BIT', 'MUX_MAX_PROCS'];
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  const releases = [];
  try {
    process.env.IS_LOW_MEM = '1';
    process.env.MUX_FORCE_32BIT = '1';
    delete process.env.MUX_MAX_PROCS;
    assert.deepEqual(getMuxPoolLimits(), { v: 1, a: 1, m: 1, maxProcs: 2 });

    const order = [];
    const relLow1 = await acquireProcSlot({ priority: 'low' });
    releases.push(relLow1);
    assert.equal(_procGate.running, 1);
    assert.equal(_procGate.lowRunning, 1);

    let low2Started = false;
    const low2Session = { id: 'sess-low-abort', _aborted: false, _activeProcs: new Set() };
    const low2Promise = acquireProcSlot({ priority: 'low', session: low2Session }).then((rel) => {
      low2Started = true;
      order.push('low2');
      releases.push(rel);
      return rel;
    });
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(low2Started, false, 'second low-priority sync proc must not starve playback slot on 32-bit TV');
    assert.equal(_procGate.running, 1);

    const relHigh1 = await acquireProcSlot({ priority: 'high' });
    releases.push(relHigh1);
    order.push('high1');
    assert.equal(_procGate.running, 2);

    const normPromise = acquireProcSlot({ priority: 'normal' }).then((rel) => {
      order.push('normal1');
      releases.push(rel);
      return rel;
    });
    const high2Promise = acquireProcSlot({ priority: 'high' }).then((rel) => {
      order.push('high2');
      releases.push(rel);
      return rel;
    });

    abortMuxSession(low2Session, 'superseded');
    await assert.rejects(low2Promise, /mux session aborted/);

    relHigh1();
    const relHigh2 = await high2Promise;
    assert.equal(order[1], 'high2');

    relHigh2();
    const relNorm1 = await normPromise;
    assert.equal(order[2], 'normal1');

    relNorm1();
    relLow1();
    assert.equal(_procGate.running, 0);
    assert.equal(_procGate.lowRunning, 0);
  } finally {
    for (const rel of releases) {
      try { rel(); } catch {}
    }
    for (const k of keys) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
});

test('v3.2.0: muxer avoids HLS/dub prefetch priority inversion, aborts stale sessions before init, and skips 18s cold-start sync block on low-mem TV', () => {
  const src = fs.readFileSync(path.resolve('mega-bridge/muxer.js'), 'utf8');
  assert.ok(/if \(session\.hls\) \{\r?\n\s+const reqPriority/.test(src), 'buildVideoSegmentRequest must fetch current HLS segment before prefetching');
  assert.ok(src.includes("fetchHlsVideoSegment(session, n + k, { priority: 'normal' })"), 'HLS prefetch must use normal priority');
  assert.ok(src.includes("extractDubSegmentFromCandidate(cand, win, delayMs / 1000, tsOff, cand._tempo || 1.0, channels, isLast, hasMoreFallbacks ? 10000 : 16000, session, 'normal')"), 'dub prefetch must use normal priority');
  assert.ok(src.includes('const coldStartNoSyncWait = lowMem && n <= 1 && !activeInfo.cand._syncDone && !session._lastVideoServedOkAt;'), 'low-mem cold start must skip blocking sync wait');
  assert.ok(src.includes('hls sync payload too large'), 'heavy HLS sync must enforce byte cap');
  assert.ok(src.includes('cancelQueuedProcsForSession(session)'), 'abortMuxSession must cancel queued proc waiters');
  assert.ok(src.includes('/p/<tok>/'), 'runProc error output must redact long /p/ base64 tokens');
  const abortIdx = src.indexOf("if (fileName === 'master.m3u8' && method !== 'HEAD' && isLowMemAndroid())");
  const initIdx = src.indexOf('await ensureSessionInitialized(session);', abortIdx);
  assert.ok(abortIdx !== -1 && initIdx > abortIdx, 'low-mem master.m3u8 must abort stale sessions before ensureSessionInitialized');
});
