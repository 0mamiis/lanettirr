import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ffmpegPath as findFfmpeg } from '../unified/audiosync.mjs';

const require = createRequire(import.meta.url);
const muxer = require('../mega-bridge/muxer.js');
const { registerMuxSession, handleMuxRequest, abortMuxSession, resolveEffectiveOrigTrackIndex, _sessions, _audioReplyLimits } = muxer;

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'muxaudio-'));
const media = {};
let primaryStalled = false;
const server = http.createServer((req, res) => {
  const buf = media[req.url];
  if (!buf) { res.writeHead(404); res.end(); return; }
  if (primaryStalled && req.url.includes('/primary/')) return; // accept and never answer
  const m = /^bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
  const start = m ? Number(m[1]) : 0;
  const end = m && m[2] ? Math.min(Number(m[2]), buf.length - 1) : buf.length - 1;
  res.writeHead(m ? 206 : 200, {
    'Content-Type': 'video/x-matroska', 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1,
    ...(m ? { 'Content-Range': 'bytes ' + start + '-' + end + '/' + buf.length } : {}),
  });
  res.end(buf.subarray(start, end + 1));
});
const prevPort = process.env.MEGA_PORT;
const prevLimits = { ..._audioReplyLimits };

function makeMedia(name, langs) {
  const file = path.join(dir, name + '.mkv');
  const args = ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=s=320x240:r=10:d=300', '-f', 'lavfi', '-i', 'sine=r=48000:d=300', '-map', '0:v'];
  langs.forEach((lang, i) => args.push('-map', '1:a', '-metadata:s:a:' + i, 'language=' + lang));
  execFileSync(findFfmpeg(), [...args, '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '20', '-c:a', 'aac', '-b:a', '48k', file]);
  media['/p/' + name + '/v.mkv'] = fs.readFileSync(file);
}

test.before(async () => {
  makeMedia('primary', ['hin', 'tam', 'eng']);
  makeMedia('backup', ['eng']);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  process.env.MEGA_PORT = String(server.address().port);
});

test.after(() => {
  Object.assign(_audioReplyLimits, prevLimits);
  server.closeAllConnections();
  server.close();
  if (prevPort === undefined) delete process.env.MEGA_PORT;
  else process.env.MEGA_PORT = prevPort;
  fs.rmSync(dir, { recursive: true, force: true });
});

async function get(id, file) {
  const out = { status: 0, headers: {}, body: null };
  const res = {
    headersSent: false,
    writeHead(status, headers) { out.status = status; out.headers = headers; this.headersSent = true; },
    end(body) { out.body = body; },
  };
  const started = Date.now();
  await handleMuxRequest({ method: 'GET', headers: {} }, res, id, file);
  out.ms = Date.now() - started;
  return out;
}

test('audio tracks the player already knows survive a slow start and a failover to a source with fewer tracks', { timeout: 120000 }, async () => {
  const video = (name) => ({ url: 'http://127.0.0.1:' + server.address().port + '/p/' + name + '/v.mkv', provider: name, langCode: 'en' });
  const id = registerMuxSession({
    mediaKey: 'audio' + Date.now(), video: video('primary'), videoFallbacks: [video('backup')], defaultLangCode: 'en', syncEnabled: false,
  }, { skipPersist: true });
  const session = _sessions.get(id);
  try {
    await muxer.ensureSessionInitialized(session);
    primaryStalled = true;
    _audioReplyLimits.firstOrigMs = 1500;
    const master = await get(id, 'master.m3u8');
    assert.match(String(master.body), /URI="o2\.m3u8"/);

    // The source does not answer: the player still gets a playable segment before it would give up.
    const first = await get(id, 'o2_0.ts');
    assert.equal(first.status, 200);
    assert.ok(first.ms < 6000, 'answered after ' + first.ms + ' ms');
    assert.equal(first.body[0], 0x47);
    assert.equal(first.headers['Cache-Control'], 'no-store');

    const end = Date.now() + 60000;
    while (!(session.video.provider === 'backup' && session.info) && Date.now() < end) await new Promise((r) => setTimeout(r, 100));
    assert.equal(session.video.provider, 'backup');
    assert.equal(session.info.audios.length, 1);
    // Only the slow start above needs the short limit; on a busy machine it would cut off real audio below.
    _audioReplyLimits.firstOrigMs = prevLimits.firstOrigMs;

    assert.equal((await get(id, 'o2.m3u8')).status, 200);
    for (const file of ['o2_0.ts', 'o2_5.ts', 'o0_5.ts']) {
      const seg = await get(id, file);
      assert.equal(seg.status, 200, file);
      assert.equal(seg.headers['Cache-Control'], 'public, max-age=600', file + ' is real audio');
    }
    assert.equal((await get(id, 'o3_5.ts')).status, 404);
  } finally {
    abortMuxSession(session, 'test');
    session._disposed = true;
    _sessions.delete(id);
    server.closeAllConnections();
  }
});

test('an advertised track follows its language when the new source orders tracks differently', () => {
  const session = {
    _advertisedOrig: { langs: ['hin', 'eng'], defaultIdx: 1 },
    info: { audios: [{ lang: 'eng' }, { lang: 'fre' }, { lang: 'hin' }] },
  };
  assert.equal(resolveEffectiveOrigTrackIndex(session, 0), 2);
  assert.equal(resolveEffectiveOrigTrackIndex(session, 1), 0);
});
