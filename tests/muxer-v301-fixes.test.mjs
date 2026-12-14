import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  segCount,
  segWindow,
  ensureSessionInitialized,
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
