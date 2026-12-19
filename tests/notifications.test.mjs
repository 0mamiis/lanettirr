import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { createTelemetryManager, sanitizeNotificationItem } = require('../mega-bridge/telemetry.js');
const { renderConfigureHtml } = require('../mega-bridge/configure-ui.js');
const { I18N } = require('../mega-bridge/configure-i18n.js');

test('sanitizeNotificationItem validates fields and blocks non-http(s) action URLs', () => {
  const valid = sanitizeNotificationItem({
    id: 'nt_20261216_200000_a1b2c3',
    scope: 'direct',
    refType: 'bug',
    refId: 'br_20261216_193331_6256af',
    severity: 'success',
    title: 'Mix Hub Ayarı',
    message: 'TR dilini açın.',
    actionUrl: 'https://github.com/0mamiis/lanettirr/releases',
    actionLabel: 'Sürümler',
    createdAt: '2026-12-16T20:00:00.000Z',
  });
  assert.equal(valid.id, 'nt_20261216_200000_a1b2c3');
  assert.equal(valid.scope, 'direct');
  assert.equal(valid.severity, 'success');
  assert.equal(valid.actionUrl, 'https://github.com/0mamiis/lanettirr/releases');
  assert.equal(valid.actionLabel, 'Sürümler');

  const xss = sanitizeNotificationItem({
    id: 'nt_20261216_200001_a1b2c4',
    scope: 'broadcast',
    severity: 'warning',
    title: 'Test',
    message: 'Body',
    actionUrl: 'javascript:alert(1)',
    actionLabel: 'Click',
  });
  assert.equal(xss.actionUrl, '');
  assert.equal(xss.actionLabel, '');

  const dataUrl = sanitizeNotificationItem({
    id: 'nt_20261216_200002_a1b2c5',
    title: 'Test',
    message: 'Body',
    actionUrl: 'data:text/html,<script>alert(1)</script>',
  });
  assert.equal(dataUrl.actionUrl, '');

  assert.equal(sanitizeNotificationItem({ id: '', title: 'A', message: 'B' }), null);
  assert.equal(sanitizeNotificationItem({ id: 'nt_1', title: 'A', message: '' }), null);
});

test('notifications fetch, cooldown, read/dismiss persistence across restart, and ack dispatch', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lanettirr-notif-test-'));
  const notifFile = path.join(tmpDir, 'notifications-state.json');
  const installId = 'a689affe-65fb-473a-8235-33244ef16463';
  let savedPrefs = { installId, telemetryConsent: false };

  const requests = [];
  const serverItems = [
    {
      id: 'nt_20261216_200000_111111',
      scope: 'direct',
      refType: 'bug',
      refId: 'br_20261216_193331_6256af',
      severity: 'success',
      title: 'Hata Raporunuz Hakkında',
      message: 'Ayarlardan TR dilini ve Mix Hub seçeneğini açın.',
      actionUrl: 'https://github.com/0mamiis/lanettirr',
      actionLabel: 'Rehber',
      createdAt: '2026-12-16T20:00:00.000Z',
      expiresAt: '2099-01-01T00:00:00.000Z',
    },
    {
      id: 'nt_20261216_200001_222222',
      scope: 'broadcast',
      severity: 'info',
      title: 'Genel Duyuru',
      message: 'Telegram grubumuz açıldı.',
      createdAt: '2026-12-16T19:00:00.000Z',
      expiresAt: '2099-01-01T00:00:00.000Z',
    },
    {
      id: 'nt_20200101_000000_333333',
      scope: 'broadcast',
      severity: 'warning',
      title: 'Süresi Dolmuş',
      message: 'Görünmemeli',
      createdAt: '2020-01-01T00:00:00.000Z',
      expiresAt: '2020-01-02T00:00:00.000Z',
    },
  ];

  const fetchImpl = async (url, init) => {
    requests.push({ url: String(url), method: (init && init.method) || 'GET', body: init && init.body ? JSON.parse(init.body) : null });
    if (String(url).includes('/notifications/ack')) {
      return { ok: true, status: 200, json: async () => ({ ok: true, acked: 1 }) };
    }
    if (String(url).includes('/notifications?')) {
      return { ok: true, status: 200, json: async () => ({ ok: true, notifications: serverItems }) };
    }
    return { ok: true, status: 202, json: async () => ({ ok: true }) };
  };

  try {
    const tm1 = createTelemetryManager({
      ingestUrl: 'https://example.invalid/ingest',
      notificationsFile: notifFile,
      getLocalVersion: () => '3.2.0',
      readSavedPrefs: () => savedPrefs,
      writeSavedPrefs: (patch) => { savedPrefs = { ...savedPrefs, ...patch }; },
      fetchImpl,
    });

    const res1 = await tm1.fetchNotifications({ force: false });
    assert.equal(res1.ok, true);
    assert.equal(res1.unreadCount, 2);
    assert.equal(res1.notifications.length, 2);
    assert.equal(res1.notifications.some((n) => n.id === 'nt_20200101_000000_333333'), false);
    assert.match(requests[0].url, /installId=a689affe-65fb-473a-8235-33244ef16463/);
    assert.match(requests[0].url, /version=3\.2\.0/);

    const resCached = await tm1.fetchNotifications({ force: false });
    assert.equal(resCached.cached, true);
    assert.equal(requests.length, 1);

    await tm1.fetchNotifications({ force: true });
    assert.equal(requests.length, 2);

    const afterRead = tm1.markNotificationsRead({ ids: ['nt_20261216_200000_111111'] });
    assert.equal(afterRead.unreadCount, 1);
    assert.equal(afterRead.notifications.find((n) => n.id === 'nt_20261216_200000_111111').read, true);

    const afterDismiss = tm1.dismissNotifications({ ids: ['nt_20261216_200001_222222'] });
    assert.equal(afterDismiss.unreadCount, 0);
    assert.equal(afterDismiss.notifications.length, 1);

    await new Promise((r) => setTimeout(r, 25));
    const ackReqs = requests.filter((r) => r.url.includes('/notifications/ack'));
    assert.equal(ackReqs.length, 2);
    assert.deepEqual(ackReqs[0].body, { installId, ids: ['nt_20261216_200000_111111'] });
    assert.deepEqual(ackReqs[1].body, { installId, ids: ['nt_20261216_200001_222222'] });

    const tm2 = createTelemetryManager({
      ingestUrl: 'https://example.invalid/ingest',
      notificationsFile: notifFile,
      getLocalVersion: () => '3.2.0',
      readSavedPrefs: () => savedPrefs,
      writeSavedPrefs: (patch) => { savedPrefs = { ...savedPrefs, ...patch }; },
      fetchImpl,
    });
    const reloaded = tm2.getNotificationsState();
    assert.equal(reloaded.unreadCount, 0);
    assert.equal(reloaded.notifications.length, 1);
    assert.equal(reloaded.notifications[0].id, 'nt_20261216_200000_111111');
    assert.equal(reloaded.notifications[0].read, true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('maybeSendTelemetry absorbs notifications returned in /telemetry response and respects ingestUrl=off', async () => {
  let savedPrefs = { installId: 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff', telemetryConsent: true };
  let fetchCalled = false;

  const tmOff = createTelemetryManager({
    ingestUrl: 'off',
    readSavedPrefs: () => savedPrefs,
    writeSavedPrefs: (patch) => { savedPrefs = { ...savedPrefs, ...patch }; },
    fetchImpl: async () => { fetchCalled = true; return { ok: true, status: 200 }; },
  });
  const offRes = await tmOff.fetchNotifications({ force: true });
  assert.equal(offRes.ok, false);
  assert.equal(offRes.skipped, 'disabled');
  assert.equal(fetchCalled, false);

  const tmOn = createTelemetryManager({
    ingestUrl: 'https://example.invalid/ingest',
    readSavedPrefs: () => savedPrefs,
    writeSavedPrefs: (patch) => { savedPrefs = { ...savedPrefs, ...patch }; },
    fetchImpl: async () => ({
      ok: true,
      status: 202,
      json: async () => ({
        ok: true,
        notifications: [{
          id: 'nt_20261216_210000_abcdef',
          scope: 'direct',
          severity: 'info',
          title: 'Telemetri Yanıtı',
          message: 'Güncelleme hazır.',
          createdAt: '2026-12-16T21:00:00.000Z',
        }],
      }),
    }),
  });
  const tRes = await tmOn.maybeSendTelemetry({ force: true });
  assert.equal(tRes.ok, true);
  const st = tmOn.getNotificationsState();
  assert.equal(st.unreadCount, 1);
  assert.equal(st.notifications[0].id, 'nt_20261216_210000_abcdef');
});

test('configure-ui renders notification bell, banner, modal, i18n keys, XSS-safe JSON, and valid inline JS', () => {
  const requiredKeys = [
    'notifBellLabel', 'notifTitle', 'notifSub', 'notifRefreshBtn', 'notifMarkAllRead',
    'notifEmpty', 'notifScopeDirect', 'notifScopeBroadcast', 'notifBannerDirect', 'notifCardTitle',
  ];
  for (const [lang, dict] of Object.entries(I18N)) {
    for (const k of requiredKeys) {
      assert.equal(typeof dict[k], 'string', 'Missing I18N key ' + k + ' in locale ' + lang);
      assert.ok(dict[k].length > 0, 'Empty I18N key ' + k + ' in locale ' + lang);
    }
  }

  const html = renderConfigureHtml(
    'http://127.0.0.1:17410',
    { langs: ['tr', 'en'], quals: ['2160p', '1080p'] },
    [{ code: 'tr', name: 'Turkish' }, { code: 'en', name: 'English' }],
    [],
    {
      appVersion: '3.2.0',
      uiLang: 'tr',
      adminToken: 'tok-test',
      telemetryState: { consent: true, ingestEnabled: true, installIdShort: 'a689affe', logSummary: [] },
      notificationState: {
        ingestEnabled: true,
        lastCheckedAt: Date.now(),
        unreadCount: 1,
        notifications: [{
          id: 'nt_20261216_200000_abcdef',
          scope: 'direct',
          refType: 'bug',
          refId: 'br_20261216_193331_6256af',
          severity: 'success',
          title: 'Test </script><img src=x onerror=alert(1)>',
          message: 'Merhaba dünya',
          actionUrl: 'https://github.com/0mamiis/lanettirr',
          actionLabel: 'GitHub',
          createdAt: '2026-12-16T20:00:00.000Z',
          read: false,
        }],
      },
    }
  );

  assert.ok(html.includes('id="notifBtn"'), 'Bell button must be rendered');
  assert.ok(html.includes('id="notifBadge"'), 'Unread badge must be rendered');
  assert.ok(html.includes('id="notifBanner"'), 'Notification banner must be rendered');
  assert.ok(html.includes('id="notifModal"'), 'Notification modal must be rendered');
  assert.ok(!html.includes('id="openNotifBtn"'), 'Removed duplicate Support tab notification card must stay absent');
  assert.ok(!html.includes('</script><img'), 'Embedded notification JSON must escape </script>');

  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch && scriptMatch[1], 'Inline script block must exist');
  assert.doesNotThrow(() => new Function(scriptMatch[1]), 'Inline script must parse cleanly');

  const idxSrc = fs.readFileSync(path.resolve('mega-bridge/index.js'), 'utf8');
  assert.ok(idxSrc.includes('telemetryApiPath === "/api/notifications"'), 'index.js must expose /api/notifications under admin auth');
  assert.ok(idxSrc.includes('telemetryApiPath === "/api/notifications/read"'), 'index.js must expose /api/notifications/read under admin auth');
  assert.ok(idxSrc.includes('telemetryApiPath === "/api/notifications/dismiss"'), 'index.js must expose /api/notifications/dismiss under admin auth');
});
