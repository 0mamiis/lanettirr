import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { createTelemetryManager, sanitizeLogText, sanitizeProviderName } = require('../mega-bridge/telemetry.js');

test('sanitizeProviderName strips zero-width, BOM, and variation characters and collapses whitespace', () => {
  assert.equal(sanitizeProviderName('\u200B\u200CArrowTV'), 'ArrowTV');
  assert.equal(sanitizeProviderName('\uFEFF\u2060Torrentio   (Torrent)\uFE0F\u200E'), 'Torrentio (Torrent)');
  assert.equal(sanitizeProviderName('\u200B\u200C\u200D\uFEFF   '), '');
});

test('recordStreamProvider and recordProviderError aggregate zero-width variants into a single key', () => {
  let savedPrefs = { installId: 'test-install-id', consent: true };
  const tm = createTelemetryManager({
    ingestUrl: 'https://example.invalid',
    readSavedPrefs: () => savedPrefs,
    writeSavedPrefs: (patch) => { savedPrefs = { ...savedPrefs, ...patch }; },
    fetchImpl: async () => ({ ok: true, status: 200 }),
  });

  tm.recordStreamProvider('\u200B\u200CArrowTV', 4);
  tm.recordStreamProvider('ArrowTV', 7);
  tm.recordStreamProvider('\u200D\u2060ArrowTV\uFEFF', 2);
  tm.recordStreamProvider('\u200CTorrentio (Torrent)', 3);
  tm.recordStreamProvider('Torrentio  (Torrent)\uFE0F', 6);
  tm.recordStreamProvider('\u200B\u200C', 5);

  tm.recordProviderError('\u200B\u200CArrowTV');
  tm.recordProviderError('ArrowTV');

  const snap = tm.getMetricsSnapshot();
  assert.deepEqual(snap.streamProviders, {
    ArrowTV: 13,
    'Torrentio (Torrent)': 9,
  });
  assert.deepEqual(snap.providerErrors, {
    ArrowTV: 2,
  });
});

test('recordDiagEvent strips zero-width characters from provider in exported diagnostics', async () => {
  let savedPrefs = { installId: 'test-install-id', consent: true };
  let capturedPayload = null;
  const tm = createTelemetryManager({
    ingestUrl: 'https://example.invalid',
    readSavedPrefs: () => savedPrefs,
    writeSavedPrefs: (patch) => { savedPrefs = { ...savedPrefs, ...patch }; },
    fetchImpl: async (_url, init) => {
      capturedPayload = JSON.parse(init.body);
      return { ok: true, status: 200 };
    },
  });

  tm.recordDiagEvent({ kind: 'failover', slug: 'tr', provider: '\u200B\u200CArrowTV', msg: 'failed' });
  tm.recordDiagEvent({ kind: 'failover', slug: 'en', provider: '\u200B\u200C', msg: 'empty provider' });

  const res = await tm.maybeSendTelemetry({ force: true });
  assert.equal(res.ok, true);
  assert.ok(capturedPayload);
  assert.equal(capturedPayload.diagnostics.length, 2);
  assert.equal(capturedPayload.diagnostics[0].provider, 'ArrowTV');
  assert.equal(Object.prototype.hasOwnProperty.call(capturedPayload.diagnostics[1], 'provider'), false);
});

test('sanitizeLogText redacts config paths, Basic auth, internal tokens, TV pairing secrets, custom addon path tokens, and private IPv6', () => {
  const cfgToken = 'eyJ0b3JkYmsiOiJzZWNyZXRfcmRfa2V5XzEyMyIsInRvcm92Ijoib3ZlcnJpZGUifQ';
  const customAddonToken = 'eyJkZWJyaWRBbmRLZXkiOiJzdXBlcnNlY3JldGtleTEyMzQ1Njc4OTAifQ';
  const customHexToken = 'deadbeef0123456789abcdef0123456789abcdef';
  const source = [
    'GET /c/' + cfgToken + '/manifest.json HTTP/1.1',
    'Proxy auth Basic dXNlcjpzdXBlcnNlY3JldA==',
    'X-Lanettirr-Token: lan-secret-token-98765',
    'x-cs-host-token=cshost-secret-4321&ok=1',
    'X-Egress-Token: egress-secret-55555',
    'GET /tv/pair?pair=abcdef0123456789&mode=1',
    'CookieVal lanettirr_tv_sess=tvsession_secret_value_abc; Path=/',
    'https://comet.custom-host.example/' + customAddonToken + '/stream/movie/tt0133095.json',
    'https://addon.custom-host.example/prefix/' + customHexToken + '/manifest.json',
    'peer fc00::1234 and fd12:3456:789a::42 and fe80::1ff:fe23:4567:890a%eth0',
    'mapped ::ffff:192.168.1.55 ::ffff:10.0.0.8 ::ffff:172.16.4.9 ::ffff:127.0.0.1',
    'public 2606:4700:4700::1111 and local 127.0.0.1 and ::ffff:8.8.8.8',
  ].join('\n');

  const cleaned = sanitizeLogText(source);

  assert.doesNotMatch(cleaned, new RegExp(cfgToken));
  assert.match(cleaned, /GET \/c\/<redacted>\/manifest\.json/);
  assert.doesNotMatch(cleaned, /dXNlcjpzdXBlcnNlY3JldA==/);
  assert.match(cleaned, /Basic <redacted>/);
  assert.doesNotMatch(cleaned, /lan-secret-token-98765|cshost-secret-4321|egress-secret-55555/);
  assert.match(cleaned, /X-Lanettirr-Token: <redacted>/);
  assert.match(cleaned, /x-cs-host-token=<redacted>&ok=1/);
  assert.match(cleaned, /X-Egress-Token: <redacted>/);
  assert.doesNotMatch(cleaned, /abcdef0123456789|tvsession_secret_value_abc/);
  assert.match(cleaned, /\?pair=<redacted>&mode=1/);
  assert.match(cleaned, /lanettirr_tv_sess=<redacted>;/);
  assert.doesNotMatch(cleaned, new RegExp(customAddonToken));
  assert.doesNotMatch(cleaned, new RegExp(customHexToken));
  assert.match(cleaned, /https:\/\/comet\.custom-host\.example\/<redacted>\/stream\/movie\/tt0133095\.json/);
  assert.match(cleaned, /https:\/\/addon\.custom-host\.example\/prefix\/<redacted>\/manifest\.json/);
  assert.doesNotMatch(cleaned, /fc00::1234|fd12:3456:789a::42|fe80::1ff:fe23:4567:890a|::ffff:192\.168\.1\.55|::ffff:10\.0\.0\.8|::ffff:172\.16\.4\.9|::ffff:127\.0\.0\.1/);
  assert.match(cleaned, /peer <private-ip> and <private-ip> and <private-ip>/);
  assert.match(cleaned, /mapped <private-ip> <private-ip> <private-ip> <private-ip>/);
  assert.match(cleaned, /2606:4700:4700::1111/);
  assert.match(cleaned, /local 127\.0\.0\.1/);
  assert.match(cleaned, /::ffff:8\.8\.8\.8/);
});

test('telemetry persists rolling ring snapshot to stateFile and reloads across simulated restart', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lanettirr-tel-state-'));
  const stateFile = path.join(tmpDir, 'telemetry-state.json');
  try {
    let savedPrefs = { installId: 'persist-install-id', consent: true };
    const tm1 = createTelemetryManager({
      ingestUrl: 'https://example.invalid',
      stateFile,
      persistDebounceMs: 25,
      readSavedPrefs: () => savedPrefs,
      writeSavedPrefs: (patch) => { savedPrefs = { ...savedPrefs, ...patch }; },
      fetchImpl: async () => ({ ok: true, status: 200 }),
    });

    tm1.recordHubRequest({ slug: 'tr', ms: 120, streamCount: 5, ok: true, mediaType: 'movie' });
    tm1.recordHubRequest({ slug: 'en', ms: 200, streamCount: 0, ok: false, mediaType: 'series' });
    tm1.recordProviderError('ProviderAlpha');
    tm1.recordProviderError('ProviderAlpha');
    tm1.recordMuxEvent('hls_start');
    tm1.recordDiagEvent({ kind: 'timeout', slug: 'tr', provider: 'ProviderAlpha', ms: 4000, msg: 'timed out' });

    const flushed = await tm1.flushPersistedState();
    assert.equal(flushed, true);
    assert.equal(fs.existsSync(stateFile), true);
    tm1.stopScheduler();

    const diskSnap = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    assert.equal(diskSnap.hubRequests, 2);
    assert.equal(diskSnap.providerErrors.ProviderAlpha, 2);
    assert.equal(diskSnap.muxEvents.hls_start, 1);
    assert.equal(diskSnap.recentEvents.length, 1);
    assert.equal(typeof diskSnap.savedAt, 'number');

    // Simulated restart: fresh manager loads persisted snapshot
    let bugPayload = null;
    const tm2 = createTelemetryManager({
      ingestUrl: 'https://example.invalid',
      stateFile,
      readSavedPrefs: () => savedPrefs,
      writeSavedPrefs: (patch) => { savedPrefs = { ...savedPrefs, ...patch }; },
      fetchImpl: async (_url, init) => {
        bugPayload = JSON.parse(init.body);
        return { ok: true, status: 200, json: async () => ({ reportId: 'bug-1' }) };
      },
    });

    const snap2 = tm2.getMetricsSnapshot();
    assert.equal(snap2.hubRequests, 2);
    assert.equal(snap2.providerErrors.ProviderAlpha, 2);
    assert.equal(snap2.muxEvents.hls_start, 1);
    const events2 = tm2.getRecentEvents();
    assert.equal(events2.length, 1);
    assert.equal(events2[0].kind, 'timeout');
    assert.equal(events2[0].provider, 'ProviderAlpha');

    const bugRes = await tm2.submitBugReport({ reason: 'Post-restart diagnostic check', acceptLogs: true });
    assert.equal(bugRes.ok, true);
    assert.equal(bugPayload.metrics.hubRequests, 2);
    assert.equal(bugPayload.recentEvents.length, 1);
    tm2.stopScheduler();

    // Expired snapshot (> 6h old) should be ignored on startup
    const stale = Object.assign({}, diskSnap, { savedAt: Date.now() - (7 * 60 * 60 * 1000) });
    fs.writeFileSync(stateFile, JSON.stringify(stale), 'utf8');
    const tm3 = createTelemetryManager({
      ingestUrl: 'https://example.invalid',
      stateFile,
      readSavedPrefs: () => savedPrefs,
      writeSavedPrefs: (patch) => { savedPrefs = { ...savedPrefs, ...patch }; },
    });
    assert.equal(tm3.getMetricsSnapshot().hubRequests, 0);
    assert.equal(tm3.getRecentEvents().length, 0);
    tm3.stopScheduler();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
