import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createTelemetryManager, sanitizeProviderName } = require('../mega-bridge/telemetry.js');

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
