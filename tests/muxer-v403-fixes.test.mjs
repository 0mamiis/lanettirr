import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ffmpegPath as findFfmpeg, ffprobePath as findFfprobe } from '../unified/audiosync.mjs';

const require = createRequire(import.meta.url);
const ffmpegPath = findFfmpeg();
const ffprobePath = findFfprobe();
const muxer = require('../mega-bridge/muxer.js');
const { registerMuxSession, ensureSessionInitialized, handleMuxRequest, setDiagHook, abortMuxSession, _sessions, _globalActiveProcs } = muxer;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 15000) {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error('condition not reached');
    await sleep(25);
  }
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mux403-'));
const media = {};
function makeMedia(name, size) {
  const file = path.join(dir, name + '.mkv');
  execFileSync(ffmpegPath, ['-hide_banner', '-loglevel', 'error',
    '-f', 'lavfi', '-i', 'testsrc=s=' + size + ':r=10:d=600', '-f', 'lavfi', '-i', 'anullsrc=r=8000:cl=mono', '-t', '600',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '20', '-c:a', 'aac', '-b:a', '16k', file]);
  media['/p/' + name + '/v.mkv'] = fs.readFileSync(file);
}

function serveBytes(req, res, buf) {
  const m = /^bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
  const start = m ? Number(m[1]) : 0;
  const end = m && m[2] ? Math.min(Number(m[2]), buf.length - 1) : buf.length - 1;
  if (start >= buf.length) { res.writeHead(416); res.end(); return; }
  res.writeHead(m ? 206 : 200, {
    'Content-Type': 'video/x-matroska', 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1,
    ...(m ? { 'Content-Range': 'bytes ' + start + '-' + end + '/' + buf.length } : {}),
  });
  res.end(req.method === 'HEAD' ? undefined : buf.subarray(start, end + 1));
}

// onPrimary, when set, decides what happens to each new request for the primary source.
let onPrimary = null;
const server = http.createServer((req, res) => {
  const buf = media[req.url];
  if (!buf) { res.writeHead(404); res.end(); return; }
  if (onPrimary && req.url.startsWith('/p/primary/')) return onPrimary(req, res, () => serveBytes(req, res, buf));
  serveBytes(req, res, buf);
});

const diags = [];
const prevPort = process.env.MEGA_PORT;
let base = '';

test.before(async () => {
  makeMedia('primary', '320x240');
  makeMedia('backup', '426x240');
  makeMedia('third', '480x270');
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  process.env.MEGA_PORT = String(server.address().port);
  base = 'http://127.0.0.1:' + process.env.MEGA_PORT;
  setDiagHook((e) => diags.push(e));
});

test.after(() => {
  setDiagHook(null);
  server.closeAllConnections();
  server.close();
  if (prevPort === undefined) delete process.env.MEGA_PORT;
  else process.env.MEGA_PORT = prevPort;
  fs.rmSync(dir, { recursive: true, force: true });
});

async function makeSession(key) {
  onPrimary = null;
  diags.length = 0;
  const video = (name) => ({ url: base + '/p/' + name + '/v.mkv', provider: name });
  const id = registerMuxSession({
    mediaKey: key + Date.now(), video: video('primary'), videoFallbacks: [video('backup'), video('third')], syncEnabled: false,
  }, { skipPersist: true });
  const session = _sessions.get(id);
  await ensureSessionInitialized(session);
  assert.equal(session.video.provider, 'primary');
  return session;
}

function dispose(session) {
  onPrimary = null;
  abortMuxSession(session, 'test');
  session._disposed = true;
  _sessions.delete(session.id);
  server.closeAllConnections();
}

function request(session, file) {
  const out = { status: 0, body: null };
  const res = {
    headersSent: false,
    writeHead(status) { out.status = status; this.headersSent = true; },
    end(body) { out.body = body; },
  };
  out.done = handleMuxRequest({ method: 'GET', headers: {} }, res, session.id, file).then(() => out);
  return out;
}

function widthOf(buf) {
  const file = path.join(dir, 'probe.ts');
  fs.writeFileSync(file, buf);
  const raw = execFileSync(ffprobePath, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width', '-of', 'csv=p=0', file]);
  return parseInt(String(raw).trim(), 10);
}

const rollingProcs = () => [..._globalActiveProcs].filter((p) => p.spawnargs.includes('-segment_list') && p.exitCode === null && p.signalCode === null);

test('concurrent segment requests never leave a second, untracked rolling worker running', async () => {
  const session = await makeSession('orphan');
  // Release both requests' first cache lookup together, so both reach the worker start before either has spawned.
  const realStat = fs.promises.stat;
  let release;
  const barrier = new Promise((r) => { release = r; });
  let waiting = 0;
  fs.promises.stat = async (p, ...rest) => {
    if (waiting < 2 && ['v1.ts', 'v41.ts'].includes(path.basename(String(p)))) {
      if (++waiting === 2) release();
      await barrier;
      throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    }
    return realStat(p, ...rest);
  };
  try {
    onPrimary = () => {}; // accept and never answer
    const first = request(session, 'v1.ts');
    const seek = request(session, 'v41.ts');
    await sleep(1500);
    assert.equal(rollingProcs().length, 1);
    assert.equal(rollingProcs()[0], session.rolling?.proc);
    dispose(session);
    await Promise.all([first.done, seek.done]);
  } finally {
    fs.promises.stat = realStat;
    dispose(session);
  }
});

test('a request replaced by a seek does not fail over a source the seek is still using', async () => {
  const session = await makeSession('preempt');
  try {
    let count = 0;
    onPrimary = () => { count += 1; }; // accept and never answer
    const first = request(session, 'v1.ts');
    await until(() => count >= 1);
    const seek = request(session, 'v41.ts');
    // The replaced request retries with a single-segment copy. Make exactly that process fail.
    const singleCopies = () => [..._globalActiveProcs].filter((p) => p.spawnargs.includes('pipe:1') && p.spawnargs.some((a) => a.includes('/p/primary/')));
    await until(() => singleCopies().length === 1 && rollingProcs().length === 1);
    singleCopies()[0].kill('SIGKILL');
    await first.done;
    assert.equal(first.status, 502);
    assert.equal(session.video.provider, 'primary');
    assert.equal(diags.filter((e) => e.kind === 'mux_failover').length, 0);
    assert.equal(seek.status, 0);
    assert.equal(rollingProcs().length, 1);
    dispose(session);
    await seek.done;
  } finally {
    dispose(session);
  }
});

// v41: rolling worker and its restart fail, then its single-segment copy is left hanging.
// v42: everything fails, which switches the session to the backup source.
async function failoverWithStaleRequest(key, staleAudio = false) {
  const session = await makeSession(key);
  let count = 0;
  let held = null;
  onPrimary = (req, res, serve) => {
    count += 1;
    if (count === 3) { held = { res, serve }; return; }
    res.writeHead(404); res.end();
  };
  // The last segment has nothing after it to prefetch, so the held connection is the request itself.
  const staleFile = staleAudio ? 'o0_' + (muxer.segCount(session) - 1) + '.ts' : 'v41.ts';
  if (staleAudio) onPrimary = (req, res, serve) => {
    count += 1;
    if (count === 1) { held = { res, serve }; return; }
    res.writeHead(404); res.end();
  };
  const stale = request(session, staleFile);
  await until(() => held);
  const trigger = request(session, 'v42.ts');
  await trigger.done;
  assert.equal(trigger.status, 200);
  assert.equal(session.video.provider, 'backup');
  return { session, stale, held };
}

test('an old-source request that fails after failover does not fail over the new source', async () => {
  const { session, stale, held } = await failoverWithStaleRequest('stale-error');
  try {
    held.res.writeHead(404); held.res.end();
    await stale.done;
    assert.equal(session.video.provider, 'backup');
    assert.equal(diags.filter((e) => e.kind === 'mux_failover').length, 1);
    assert.equal(stale.status, 200);
    assert.equal(widthOf(stale.body), 426);
  } finally {
    dispose(session);
  }
});

test('an old-source segment that arrives after failover is discarded, not served or cached', async () => {
  const { session, stale, held } = await failoverWithStaleRequest('stale-data');
  try {
    onPrimary = null;
    held.serve();
    await stale.done;
    assert.equal(stale.status, 200);
    assert.equal(widthOf(stale.body), 426);
    const again = request(session, 'v41.ts');
    await again.done;
    assert.equal(widthOf(again.body), 426);
  } finally {
    dispose(session);
  }
});

test('an original-audio failure from the old source is not counted against the new one', async () => {
  const { session, stale, held } = await failoverWithStaleRequest('stale-audio', true);
  try {
    held.res.writeHead(404); held.res.end();
    await stale.done;
    assert.equal(stale.status, 200);
    assert.equal(session._origAudioConsecFails || 0, 0);
    assert.equal(diags.filter((e) => e.kind === 'mux_orig_err').length, 0);
    assert.equal(session.video.provider, 'backup');
  } finally {
    dispose(session);
  }
});
