'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');

const DEFAULT_INGEST_URL = 'https://ttitan.co/lanettirr-ingest';
const INTERVAL_HOURS = 24;
const INTERVAL_MS = INTERVAL_HOURS * 60 * 60 * 1000;
const STARTUP_BASE_MS = 15 * 60 * 1000;
const STARTUP_JITTER_MS = 5 * 60 * 1000;
const CHECK_PERIOD_MS = 60 * 60 * 1000;
const CONSENT_INITIAL_DELAY_MS = 30 * 1000;

const MAX_LOG_BYTES_PER_FILE = 20 * 1024;
const MAX_TOTAL_LOG_BYTES = 180 * 1024;
const MAX_METRIC_KEYS = 50;
const MAX_PERIOD_DIAG_EVENTS = 50;
const MAX_LIFETIME_DIAG_EVENTS = 80;
const PROXY_ERR_DEDUP_WINDOW_MS = 60 * 1000;
const MAX_PROXY_ERR_DEDUP_KEYS = 64;
const STATE_MAX_AGE_MS = 6 * 60 * 60 * 1000;
const UNSENT_PERIOD_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const STATE_DEBOUNCE_MS = 1500;
const NOTIF_STARTUP_DELAY_MS = 45 * 1000;
const NOTIF_POLL_MS = 30 * 60 * 1000;
const NOTIF_MIN_REFRESH_COOLDOWN_MS = 60 * 1000;
const MAX_CACHED_NOTIFICATIONS = 50;
const MAX_TRACKED_NOTIF_IDS = 200;

const TARGET_LOG_FILES = [
  'mega-bridge.out.log',
  'mega-bridge.err.log',
  'trhub.out.log',
  'trhub.err.log',
  'kraptor-bridge.out.log',
  'kraptor-bridge.err.log',
  'cs-host.err.log',
  'egress.err.log',
];

function resolveIngestUrl(overrideUrl) {
  const raw = overrideUrl !== undefined
    ? String(overrideUrl || '').trim()
    : String(process.env.LANETTIRR_INGEST_URL ?? '').trim();
  const lower = raw.toLowerCase();
  if (lower === 'off' || lower === '0' || lower === 'false') {
    return { enabled: false, baseUrl: '' };
  }
  const baseUrl = (raw || DEFAULT_INGEST_URL).replace(/\/+$/, '');
  return { enabled: Boolean(baseUrl), baseUrl };
}

function sanitizeLogText(input) {
  if (!input) return '';
  let out = String(input);
  // Windows user paths (backslash and forward-slash)
  out = out.replace(/([A-Za-z]:\\Users\\)([^\\\s"'<>|]+)/gi, '$1<user>');
  out = out.replace(/([A-Za-z]:\/Users\/)([^\/\s"'<>|]+)/gi, '$1<user>');
  // Unix / macOS user paths
  out = out.replace(/(^|[^A-Za-z0-9_])(\/home\/|\/Users\/)([^\/\s"'<>|:]+)/g, '$1$2<user>');
  // Embedded URL credentials (http(s)://user:pass@host)
  out = out.replace(/(\bhttps?:\/\/)([^:@\/\s"'<>]+):([^@\/\s"'<>]+)@/gi, '$1<redacted>:<redacted>@');
  // Local proxy base64 tokens
  out = out.replace(/\/p\/[A-Za-z0-9_.+=-]{16,}(\/)?/g, '/p/<redacted>$1');
  // Encoded user config path segments (/c/<cfg>/...) which may embed Debrid keys (tordbk, torov)
  out = out.replace(/(\/c\/)([^\/\s"'<>?]+)(\/)?/g, '$1<redacted>$3');
  // TV pairing codes and TV session cookies
  out = out.replace(/([?&]pair=)[0-9a-f]{12,}/gi, '$1<redacted>');
  out = out.replace(/(\blanettirr_tv_sess=)[^;\s"'<>]+/gi, '$1<redacted>');
  // Secret query params (including Debrid keys & torrent override tokens)
  out = out.replace(/(\b(?:key|[A-Za-z0-9_-]*(?:api[_-]?key|[_-]key|token|auth|cookie|pass(?:word)?|secret|session|jwt)|tordbk|torov|realdebrid|alldebrid|premiumize|torbox|debridlink|easydebrid|offcloud|putio|debrider|highway)(?:=|%3D))([^&|\s"'<>\/]+)/gi, '$1<redacted>');
  // Encoded config path segments on torrent addon hosts (may embed Debrid keys)
  out = out.replace(/(https?:\/\/(?:meteorfortheweebs\.midnightignite\.me|torrentsdb\.com|supreme\.aqvenr\.workers\.dev)\/)([A-Za-z0-9_.+%=\-]{12,})(\/)/gi, '$1<redacted>$3');
  // Long path-embedded base64url/hex Debrid or config segments (>= 32 chars) on custom torrent addon URLs
  out = out.replace(/(https?:\/\/[^\/\s"'<>]+\/)([A-Za-z0-9_~%+=\-]{32,})(\/)/gi, '$1<redacted>$3');
  out = out.replace(/(https?:\/\/[^\/\s"'<>]+\/[^\s"'<>]*\/)([A-Za-z0-9_~%+=\-]{32,})(\/(?:manifest\.json|stream|catalog|meta|subtitles|configure)\b)/gi, '$1<redacted>$3');
  // Authorization / Cookie / Set-Cookie headers
  out = out.replace(/(\b(?:Authorization|Cookie|Set-Cookie)\s*:\s*)([^\r\n]+)/gi, '$1<redacted>');
  // Internal auth headers (X-Lanettirr-Token, X-CS-Host-Token, X-Egress-Token)
  out = out.replace(/(\bX-(?:Lanettirr|CS-Host|Egress)-Token["']?\s*[:=]\s*["']?)([^\r\n"'&\s,;}]+)/gi, '$1<redacted>');
  // Bearer and Basic credentials
  out = out.replace(/(\bBearer\s+)[A-Za-z0-9._~+\/=-]{8,}/gi, '$1<redacted>');
  out = out.replace(/(\bBasic\s+)[A-Za-z0-9+\/=]{6,}/gi, '$1<redacted>');
  // Private IPv4-mapped IPv6 (must run before IPv4 redaction so ::ffff: prefix is removed too)
  out = out.replace(/(?:(?:\b0{1,4}:){5}|::)ffff:(?:192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|127\.\d{1,3}\.\d{1,3}\.\d{1,3}|169\.254\.\d{1,3}\.\d{1,3}|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3})\b/gi, '<private-ip>');
  // IPv6 ULA (fc00::/7) and link-local (fe80::/10) addresses
  out = out.replace(/\bf[cd][0-9a-f]{2}:[0-9a-f]*:[0-9a-f:]*(?:%[A-Za-z0-9._-]+)?(?![0-9a-f:])/gi, '<private-ip>');
  out = out.replace(/\bfe[89ab][0-9a-f]:[0-9a-f]*:[0-9a-f:]*(?:%[A-Za-z0-9._-]+)?(?![0-9a-f:])/gi, '<private-ip>');
  // Private LAN / Tailscale IPv4 addresses (keep 127.0.0.1)
  out = out.replace(/\b192\.168\.\d{1,3}\.\d{1,3}\b/g, '<private-ip>');
  out = out.replace(/\b10\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/g, '<private-ip>');
  out = out.replace(/\b172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}\b/g, '<private-ip>');
  out = out.replace(/\b100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}\b/g, '<private-ip>');
  return out;
}

function sanitizeProviderName(raw) {
  return sanitizeLogText(String(raw || ''))
    .replace(/[\u200B-\u200F\u2060\uFE00-\uFE0F\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function safeCall(fn, fallback) {
  if (typeof fn !== 'function') return fallback;
  try {
    return fn();
  } catch {
    return fallback;
  }
}

function readTailUtf8(filePath, maxBytes) {
  const stat = fs.statSync(filePath);
  if (!stat.isFile() || stat.size <= 0) return '';
  const toRead = Math.min(stat.size, maxBytes);
  const start = Math.max(0, stat.size - toRead);
  const buf = Buffer.alloc(toRead);
  const fd = fs.openSync(filePath, 'r');
  try {
    fs.readSync(fd, buf, 0, toRead, start);
  } finally {
    try { fs.closeSync(fd); } catch {}
  }
  return buf.toString('utf8');
}

function getPlatformString() {
  if (process.env.IS_ANDROID_APK === '1') {
    return 'android-apk';
  }
  if (process.env.TERMUX_VERSION) {
    return process.platform + '-termux';
  }
  return process.platform;
}

// Windows antivirus or indexers can hold the target for a moment, which fails the rename.
function replaceFileSync(tmpPath, targetPath, payload) {
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      fs.renameSync(tmpPath, targetPath);
      return;
    } catch (err) {
      if (!err || !['EPERM', 'EACCES', 'EBUSY'].includes(err.code)) break;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10 * (attempt + 1));
    }
  }
  try {
    fs.writeFileSync(targetPath, payload, 'utf8');
  } finally {
    try { fs.unlinkSync(tmpPath); } catch {}
  }
}

function sanitizeNotificationItem(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const id = typeof raw.id === 'string' ? raw.id.trim().slice(0, 64) : '';
  const title = typeof raw.title === 'string' ? raw.title.trim().slice(0, 140) : '';
  const message = typeof raw.message === 'string' ? raw.message.trim().slice(0, 2000) : '';
  if (!id || !title || !message) return null;
  const scope = raw.scope === 'broadcast' ? 'broadcast' : 'direct';
  const severity = ['info', 'success', 'warning'].includes(raw.severity) ? raw.severity : 'info';
  const refType = (raw.refType === 'bug' || raw.refType === 'suggestion') ? raw.refType : null;
  const refId = (typeof raw.refId === 'string' && raw.refId.trim()) ? raw.refId.trim().slice(0, 64) : null;
  let actionUrl = '';
  if (typeof raw.actionUrl === 'string' && raw.actionUrl.trim()) {
    try {
      const u = new URL(raw.actionUrl.trim());
      if (u.protocol === 'https:' || u.protocol === 'http:') actionUrl = u.toString().slice(0, 512);
    } catch {}
  }
  const actionLabel = (actionUrl && typeof raw.actionLabel === 'string') ? raw.actionLabel.trim().slice(0, 60) : '';
  const createdAt = (typeof raw.createdAt === 'string' && raw.createdAt.trim()) ? raw.createdAt.trim().slice(0, 40) : null;
  const expiresAt = (typeof raw.expiresAt === 'string' && raw.expiresAt.trim()) ? raw.expiresAt.trim().slice(0, 40) : null;
  return { id, scope, refType, refId, severity, title, message, actionUrl, actionLabel, createdAt, expiresAt };
}

function createTelemetryManager(opts = {}) {
  const rootDir = opts.rootDir || path.resolve(__dirname, '..');
  const getLocalVersion = opts.getLocalVersion || (() => 'unknown');
  const getConfigSummary = opts.getConfigSummary || (() => ({}));
  const readSavedPrefs = opts.readSavedPrefs || (() => ({}));
  const writeSavedPrefs = opts.writeSavedPrefs || (() => ({}));
  const getMuxStats = opts.getMuxStats || null;
  const fetchImpl = opts.fetchImpl || globalThis.fetch;
  const ingestOverride = opts.ingestUrl;
  const configuredFfmpegPath = typeof opts.ffmpegPath === 'string' ? opts.ffmpegPath.trim() : '';
  const FFMPEG_FAIL_RETRY_MS = 5 * 60 * 1000;

  let cachedInstallId = null;
  let memConsent = null;
  let memConsentAt = null;
  let memLastTelemetryAt = null;
  let ffmpegProbed = false;
  let ffmpegProbedAt = 0;
  let ffmpegVersionCache = null;
  let ffmpegProbePromise = null;

  let startupTimer = null;
  let periodicTimer = null;
  let consentTimer = null;
  let notifStartupTimer = null;
  let notifPeriodicTimer = null;
  let telemetryInFlight = false;
  let notifInFlight = null;

  function makeMetricBucket() {
    return {
      hubRequests: 0,
      hubErrors: 0,
      hubMsSum: 0,
      hubMsCount: 0,
      zeroStreamRequests: 0,
      totalStreamsReturned: 0,
      configureViews: 0,
      bySlug: { tr: 0, en: 0, mix: 0, other: 0 },
      hubMsBySlug: { tr: { s: 0, c: 0 }, en: { s: 0, c: 0 }, mix: { s: 0, c: 0 }, other: { s: 0, c: 0 } },
      byLang: Object.create(null),
      byClient: { nuvio: 0, stremio: 0, cs3: 0 },
      mediaTypes: { movie: 0, series: 0 },
      featureRequests: Object.create(null),
      streamProviders: Object.create(null),
      muxEvents: Object.create(null),
      providerErrors: Object.create(null),
    };
  }

  const metrics = makeMetricBucket();
  let period = makeMetricBucket();
  const lifetimeDiagEvents = [];
  let periodDiagEvents = [];
  // Data being uploaded right now; still unsent until the server accepts it.
  let sentPeriod = null;
  let sentDiagEvents = null;
  const recentProxyErrs = new Map();
  const proxyErrDedupWindowMs = Number.isFinite(opts.proxyErrDedupWindowMs) && opts.proxyErrDedupWindowMs >= 0
    ? opts.proxyErrDedupWindowMs
    : PROXY_ERR_DEDUP_WINDOW_MS;

  const explicitStateFile = typeof opts.stateFile === 'string' && opts.stateFile.trim() ? opts.stateFile.trim() : '';
  const isTestEnv = process.env.NODE_ENV === 'test' || Boolean(process.env.NODE_TEST_CONTEXT);
  const persistEnabled = explicitStateFile
    ? (opts.persist !== false)
    : (opts.persist !== false && !isTestEnv && typeof opts.dataDir === 'string' && Boolean(opts.dataDir.trim()));
  const stateFilePath = explicitStateFile
    || (persistEnabled ? path.join(opts.dataDir.trim(), 'telemetry-state.json') : '');
  const explicitNotifFile = typeof opts.notificationsFile === 'string' && opts.notificationsFile.trim() ? opts.notificationsFile.trim() : '';
  const notifPersistEnabled = explicitNotifFile
    ? (opts.persist !== false)
    : (opts.persist !== false && !isTestEnv && typeof opts.dataDir === 'string' && Boolean(opts.dataDir.trim()));
  const notifFilePath = explicitNotifFile
    || (notifPersistEnabled ? path.join(opts.dataDir.trim(), 'notifications-state.json') : '');

  let notifItems = [];
  let notifReadIds = [];
  let notifDismissedIds = [];
  let notifLastCheckedAt = 0;

  function loadNotificationsState() {
    if (!notifPersistEnabled || !notifFilePath) return;
    try {
      const raw = fs.readFileSync(notifFilePath, 'utf8');
      const data = JSON.parse(raw);
      if (!data || typeof data !== 'object') return;
      if (Array.isArray(data.items)) {
        notifItems = data.items.map(sanitizeNotificationItem).filter(Boolean).slice(0, MAX_CACHED_NOTIFICATIONS);
      }
      if (Array.isArray(data.readIds)) {
        notifReadIds = [...new Set(data.readIds.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim().slice(0, 64)))].slice(-MAX_TRACKED_NOTIF_IDS);
      }
      if (Array.isArray(data.dismissedIds)) {
        notifDismissedIds = [...new Set(data.dismissedIds.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim().slice(0, 64)))].slice(-MAX_TRACKED_NOTIF_IDS);
      }
      if (Number.isFinite(Number(data.lastCheckedAt)) && Number(data.lastCheckedAt) > 0) {
        notifLastCheckedAt = Number(data.lastCheckedAt);
      }
    } catch {}
  }

  function saveNotificationsState() {
    if (!notifPersistEnabled || !notifFilePath) return;
    try {
      const dir = path.dirname(notifFilePath);
      fs.mkdirSync(dir, { recursive: true });
      const tmp = notifFilePath + '.' + process.pid + '.' + crypto.randomBytes(4).toString('hex') + '.tmp';
      const payload = JSON.stringify({
        version: 1,
        lastCheckedAt: notifLastCheckedAt || 0,
        readIds: notifReadIds.slice(-MAX_TRACKED_NOTIF_IDS),
        dismissedIds: notifDismissedIds.slice(-MAX_TRACKED_NOTIF_IDS),
        items: notifItems.slice(0, MAX_CACHED_NOTIFICATIONS),
      }, null, 2);
      fs.writeFileSync(tmp, payload, 'utf8');
      replaceFileSync(tmp, notifFilePath, payload);
    } catch {}
  }

  loadNotificationsState();

  function isNotifExpired(item, nowMs) {
    if (!item || !item.expiresAt) return false;
    const ms = Date.parse(item.expiresAt);
    return Number.isFinite(ms) && ms <= nowMs;
  }

  function applyIncomingNotifications(rawList) {
    if (!Array.isArray(rawList)) return;
    const nowMs = Date.now();
    const seen = new Set();
    const clean = [];
    for (const raw of rawList) {
      const item = sanitizeNotificationItem(raw);
      if (!item || seen.has(item.id) || isNotifExpired(item, nowMs)) continue;
      seen.add(item.id);
      clean.push(item);
      if (clean.length >= MAX_CACHED_NOTIFICATIONS) break;
    }
    notifItems = clean;
    notifLastCheckedAt = nowMs;
    saveNotificationsState();
  }

  function getNotificationsState() {
    const ingest = getIngestConfig();
    const nowMs = Date.now();
    const readSet = new Set(notifReadIds);
    const dismissedSet = new Set(notifDismissedIds);
    const visible = [];
    let unreadCount = 0;
    for (const item of notifItems) {
      if (!item || dismissedSet.has(item.id) || isNotifExpired(item, nowMs)) continue;
      const read = readSet.has(item.id);
      if (!read) unreadCount++;
      visible.push(Object.assign({}, item, { read }));
    }
    return {
      ingestEnabled: ingest.enabled,
      lastCheckedAt: notifLastCheckedAt || null,
      unreadCount,
      notifications: visible,
    };
  }

  function sendNotifAck(ids) {
    const ingest = getIngestConfig();
    if (!ingest.enabled || typeof fetchImpl !== 'function') return;
    const cleanIds = Array.isArray(ids) ? ids.filter((x) => typeof x === 'string' && x.trim()).slice(0, 50) : [];
    if (cleanIds.length === 0) return;
    const installId = ensureInstallId();
    Promise.resolve().then(() => fetchImpl(ingest.baseUrl + '/notifications/ack', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ installId, ids: cleanIds }),
      signal: AbortSignal.timeout(8000),
    })).catch(() => {});
  }

  async function fetchNotifications({ force = false } = {}) {
    const ingest = getIngestConfig();
    if (!ingest.enabled) return Object.assign({ ok: false, skipped: 'disabled' }, getNotificationsState());
    if (typeof fetchImpl !== 'function') return Object.assign({ ok: false, skipped: 'no_fetch' }, getNotificationsState());
    if (!force && notifLastCheckedAt && (Date.now() - notifLastCheckedAt) < NOTIF_MIN_REFRESH_COOLDOWN_MS) {
      return Object.assign({ ok: true, cached: true }, getNotificationsState());
    }
    if (notifInFlight) return notifInFlight;
    notifInFlight = (async () => {
      try {
        const installId = ensureInstallId();
        const version = String(safeCall(getLocalVersion, '') || '').trim();
        const platform = getPlatformString();
        const qs = 'installId=' + encodeURIComponent(installId)
          + (version ? '&version=' + encodeURIComponent(version) : '')
          + (platform ? '&platform=' + encodeURIComponent(platform) : '');
        const res = await fetchImpl(ingest.baseUrl + '/notifications?' + qs, {
          method: 'GET',
          headers: { 'Accept': 'application/json' },
          signal: AbortSignal.timeout(10000),
        });
        if (res && res.ok) {
          let body = null;
          try { body = await res.json(); } catch {}
          if (body && Array.isArray(body.notifications)) {
            applyIncomingNotifications(body.notifications);
          } else {
            notifLastCheckedAt = Date.now();
            saveNotificationsState();
          }
          return Object.assign({ ok: true }, getNotificationsState());
        }
        return Object.assign({ ok: false, status: res ? res.status : 0 }, getNotificationsState());
      } catch {
        return Object.assign({ ok: false, error: 'network_error' }, getNotificationsState());
      } finally {
        notifInFlight = null;
      }
    })();
    return notifInFlight;
  }

  function markNotificationsRead({ ids, id, all = false } = {}) {
    const readSet = new Set(notifReadIds);
    const dismissedSet = new Set(notifDismissedIds);
    const newlyRead = [];
    const targets = all
      ? notifItems.filter((n) => n && !dismissedSet.has(n.id)).map((n) => n.id)
      : (Array.isArray(ids) ? ids : (typeof id === 'string' ? [id] : []));
    for (const rawId of targets) {
      if (typeof rawId !== 'string') continue;
      const clean = rawId.trim().slice(0, 64);
      if (!clean || readSet.has(clean)) continue;
      readSet.add(clean);
      notifReadIds.push(clean);
      newlyRead.push(clean);
    }
    if (notifReadIds.length > MAX_TRACKED_NOTIF_IDS) {
      notifReadIds = notifReadIds.slice(-MAX_TRACKED_NOTIF_IDS);
    }
    if (newlyRead.length > 0) {
      saveNotificationsState();
      sendNotifAck(newlyRead);
    }
    return getNotificationsState();
  }

  function dismissNotifications({ ids, id, all = false } = {}) {
    const readSet = new Set(notifReadIds);
    const dismissedSet = new Set(notifDismissedIds);
    const newlyAcked = [];
    let changed = false;
    const targets = all
      ? notifItems.map((n) => n && n.id).filter(Boolean)
      : (Array.isArray(ids) ? ids : (typeof id === 'string' ? [id] : []));
    for (const rawId of targets) {
      if (typeof rawId !== 'string') continue;
      const clean = rawId.trim().slice(0, 64);
      if (!clean) continue;
      if (!dismissedSet.has(clean)) {
        dismissedSet.add(clean);
        notifDismissedIds.push(clean);
        changed = true;
      }
      if (!readSet.has(clean)) {
        readSet.add(clean);
        notifReadIds.push(clean);
        newlyAcked.push(clean);
        changed = true;
      }
    }
    if (notifDismissedIds.length > MAX_TRACKED_NOTIF_IDS) notifDismissedIds = notifDismissedIds.slice(-MAX_TRACKED_NOTIF_IDS);
    if (notifReadIds.length > MAX_TRACKED_NOTIF_IDS) notifReadIds = notifReadIds.slice(-MAX_TRACKED_NOTIF_IDS);
    if (changed) saveNotificationsState();
    if (newlyAcked.length > 0) sendNotifAck(newlyAcked);
    return getNotificationsState();
  }
  const stateDebounceMs = (Number.isFinite(opts.persistDebounceMs) && opts.persistDebounceMs >= 0)
    ? opts.persistDebounceMs
    : STATE_DEBOUNCE_MS;

  let persistTimer = null;
  let persistDirty = false;
  let persistInFlight = null;

  function buildPersistedRingSnapshot() {
    return {
      version: 1,
      savedAt: Date.now(),
      hubRequests: metrics.hubRequests,
      hubErrors: metrics.hubErrors,
      zeroStreamRequests: metrics.zeroStreamRequests,
      totalStreamsReturned: metrics.totalStreamsReturned,
      providerErrors: Object.assign({}, metrics.providerErrors),
      muxEvents: Object.assign({}, metrics.muxEvents),
      recentEvents: lifetimeDiagEvents.slice(-MAX_LIFETIME_DIAG_EVENTS),
      unsent: getPersistedState().consent === false ? undefined : buildUnsentSnapshot(),
    };
  }

  // What the next upload still has to carry, including an upload that has not been accepted yet.
  function buildUnsentSnapshot() {
    const bucket = makeMetricBucket();
    if (sentPeriod) mergeMetricBuckets(bucket, sentPeriod);
    mergeMetricBuckets(bucket, period);
    return {
      period: bucket,
      diagEvents: (sentDiagEvents || []).concat(periodDiagEvents).slice(-MAX_PERIOD_DIAG_EVENTS),
    };
  }

  function discardUnsent() {
    period = makeMetricBucket();
    periodDiagEvents = [];
    sentPeriod = null;
    sentDiagEvents = null;
    recentProxyErrs.clear();
  }

  function restoreUnsent(unsent, ageMs) {
    if (!unsent || !unsent.period || ageMs > UNSENT_PERIOD_MAX_AGE_MS) return;
    if (getPersistedState().consent === false) return;
    try {
      mergeMetricBuckets(period, unsent.period);
    } catch {
      period = makeMetricBucket();
    }
    if (Array.isArray(unsent.diagEvents)) {
      periodDiagEvents = unsent.diagEvents
        .filter((ev) => ev && typeof ev.t === 'string' && typeof ev.kind === 'string')
        .slice(-MAX_PERIOD_DIAG_EVENTS);
    }
  }

  function loadPersistedRingState() {
    if (!persistEnabled || !stateFilePath) return;
    try {
      const raw = fs.readFileSync(stateFilePath, 'utf8');
      const data = JSON.parse(raw);
      if (!data || typeof data !== 'object') return;
      const savedAt = Number(data.savedAt);
      if (!Number.isFinite(savedAt) || savedAt <= 0) return;
      const ageMs = Date.now() - savedAt;
      if (ageMs < -60 * 1000) return;
      // Unsent upload data outlives the short-lived bug report ring: uploads are a day apart.
      restoreUnsent(data.unsent, ageMs);
      if (ageMs > STATE_MAX_AGE_MS) return;
      if (Number.isFinite(data.hubRequests) && data.hubRequests > 0) {
        metrics.hubRequests = Math.round(data.hubRequests);
      }
      if (Number.isFinite(data.hubErrors) && data.hubErrors > 0) {
        metrics.hubErrors = Math.round(data.hubErrors);
      }
      if (Number.isFinite(data.zeroStreamRequests) && data.zeroStreamRequests > 0) {
        metrics.zeroStreamRequests = Math.round(data.zeroStreamRequests);
      }
      if (Number.isFinite(data.totalStreamsReturned) && data.totalStreamsReturned > 0) {
        metrics.totalStreamsReturned = Math.round(data.totalStreamsReturned);
      }
      if (data.providerErrors && typeof data.providerErrors === 'object') {
        for (const [k, v] of Object.entries(data.providerErrors).slice(0, MAX_METRIC_KEYS)) {
          if (typeof v === 'number' && Number.isFinite(v) && v > 0) {
            const cleanK = sanitizeProviderName(k).slice(0, 48);
            if (cleanK) metrics.providerErrors[cleanK] = Math.round(v);
          }
        }
      }
      if (data.muxEvents && typeof data.muxEvents === 'object') {
        for (const [k, v] of Object.entries(data.muxEvents).slice(0, MAX_METRIC_KEYS)) {
          if (typeof v === 'number' && Number.isFinite(v) && v > 0) {
            const cleanK = String(k || '').trim().slice(0, 48);
            if (cleanK) metrics.muxEvents[cleanK] = Math.round(v);
          }
        }
      }
      if (Array.isArray(data.recentEvents)) {
        const items = data.recentEvents.slice(-MAX_LIFETIME_DIAG_EVENTS);
        for (const ev of items) {
          if (!ev || typeof ev !== 'object' || typeof ev.kind !== 'string') continue;
          const cleanKind = ev.kind.trim().slice(0, 32);
          if (!cleanKind) continue;
          const item = {
            t: typeof ev.t === 'string' ? ev.t.slice(0, 40) : new Date(savedAt).toISOString(),
            kind: cleanKind,
          };
          if (typeof ev.slug === 'string' && ev.slug) item.slug = ev.slug.trim().slice(0, 16);
          if (typeof ev.provider === 'string' && ev.provider) {
            const cp = sanitizeProviderName(ev.provider).slice(0, 64);
            if (cp) item.provider = cp;
          }
          if (typeof ev.media === 'string' && ev.media) item.media = sanitizeLogText(ev.media.trim()).slice(0, 64);
          if (Number.isFinite(ev.ms) && ev.ms >= 0) item.ms = Math.round(ev.ms);
          if (Number.isInteger(ev.status) && ev.status > 0) item.status = ev.status;
          if (typeof ev.msg === 'string' && ev.msg) item.msg = sanitizeLogText(ev.msg.trim()).slice(0, 180);
          if (Number.isInteger(ev.count) && ev.count > 1) item.count = ev.count;
          lifetimeDiagEvents.push(item);
        }
      }
    } catch {}
  }

  async function writePersistedRingStateNow() {
    if (!persistEnabled || !stateFilePath) return false;
    persistDirty = false;
    const payload = JSON.stringify(buildPersistedRingSnapshot());
    const dir = path.dirname(stateFilePath);
    const tmpPath = stateFilePath + '.' + process.pid + '.' + crypto.randomBytes(4).toString('hex') + '.tmp';
    try {
      await fs.promises.mkdir(dir, { recursive: true });
      await fs.promises.writeFile(tmpPath, payload, 'utf8');
      try {
        await fs.promises.rename(tmpPath, stateFilePath);
      } catch {
        replaceFileSync(tmpPath, stateFilePath, payload);
      }
      return true;
    } catch {
      try { await fs.promises.unlink(tmpPath); } catch {}
      return false;
    }
  }

  function flushPersistedState() {
    if (!persistEnabled || !stateFilePath) return Promise.resolve(false);
    if (persistTimer) {
      clearTimeout(persistTimer);
      persistTimer = null;
    }
    const run = async () => {
      if (persistInFlight) {
        await persistInFlight.catch(() => {});
      }
      let ok = await writePersistedRingStateNow();
      while (persistDirty) {
        ok = await writePersistedRingStateNow();
      }
      return ok;
    };
    const p = run();
    persistInFlight = p;
    p.finally(() => {
      if (persistInFlight === p) persistInFlight = null;
    });
    return p;
  }

  function schedulePersistRingState() {
    if (!persistEnabled || !stateFilePath) return;
    persistDirty = true;
    if (persistTimer) return;
    persistTimer = setTimeout(() => {
      persistTimer = null;
      if (persistDirty) {
        flushPersistedState().catch(() => {});
      }
    }, stateDebounceMs);
    if (typeof persistTimer.unref === 'function') persistTimer.unref();
  }

  function getIngestConfig() {
    return resolveIngestUrl(ingestOverride);
  }

  function readPrefsSafe() {
    const p = safeCall(readSavedPrefs, {});
    return (p && typeof p === 'object') ? p : {};
  }

  function ensureInstallId() {
    if (cachedInstallId) return cachedInstallId;
    const prefs = readPrefsSafe();
    if (typeof prefs.installId === 'string' && prefs.installId.trim().length >= 8) {
      cachedInstallId = prefs.installId.trim();
      return cachedInstallId;
    }
    const id = typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : crypto.randomBytes(16).toString('hex');
    cachedInstallId = id;
    try {
      writeSavedPrefs({ installId: id });
    } catch {}
    return id;
  }

  const CONSENT_POLICY_VERSION = 2;

  function getPersistedState() {
    const prefs = readPrefsSafe();
    const policyVer = Number(prefs.telemetryPolicyVersion) || 0;
    const diskConsent = (policyVer >= CONSENT_POLICY_VERSION && typeof prefs.telemetryConsent === 'boolean')
      ? prefs.telemetryConsent
      : null;
    const diskConsentAt = (policyVer >= CONSENT_POLICY_VERSION && Number.isFinite(prefs.telemetryConsentAt))
      ? prefs.telemetryConsentAt
      : null;
    if (diskConsent !== null) {
      memConsent = diskConsent;
      if (diskConsentAt !== null) memConsentAt = diskConsentAt;
    } else if (memConsent === null) {
      memConsent = true;
    }
    const consent = diskConsent !== null ? diskConsent : (memConsent !== null ? memConsent : true);
    const consentAt = diskConsentAt !== null ? diskConsentAt : memConsentAt;
    const diskLastTelemetryAt = Number.isFinite(prefs.lastTelemetryAt) ? prefs.lastTelemetryAt : null;
    if (diskLastTelemetryAt !== null && (memLastTelemetryAt === null || diskLastTelemetryAt > memLastTelemetryAt)) {
      memLastTelemetryAt = diskLastTelemetryAt;
    }
    const lastTelemetryAt = diskLastTelemetryAt !== null
      ? Math.max(diskLastTelemetryAt, memLastTelemetryAt || 0)
      : memLastTelemetryAt;
    return { consent, consentAt, lastTelemetryAt };
  }

  // Runs after the consent helpers exist: restoring unsent upload data depends on them.
  loadPersistedRingState();

  function incrementBoundedMap(mapObj, kind) {
    const key = String(kind || 'unknown').trim().slice(0, 48) || 'unknown';
    if (Object.prototype.hasOwnProperty.call(mapObj, key)) {
      mapObj[key] += 1;
    } else if (Object.keys(mapObj).length < MAX_METRIC_KEYS) {
      mapObj[key] = 1;
    }
  }

  function recordClientRequest(client, mediaType) {
    const c = String(client || '').toLowerCase();
    const mt = (String(mediaType || '').toLowerCase() === 'series' || String(mediaType || '').toLowerCase() === 'tv') ? 'series'
      : (String(mediaType || '').toLowerCase() === 'movie' ? 'movie' : '');
    for (const b of [metrics, period]) {
      if (c === 'nuvio' || c === 'stremio' || c === 'cs3') b.byClient[c] += 1;
      if (mt) b.mediaTypes[mt] += 1;
    }
    schedulePersistRingState();
  }

  function recordConfigureView() {
    metrics.configureViews += 1;
    period.configureViews += 1;
    schedulePersistRingState();
  }

  function recordHubRequest({ slug, ms, streamCount, ok, mediaType } = {}) {
    const s = String(slug || '').trim().toLowerCase().slice(0, 16) || 'other';
    const mt = (String(mediaType || '').toLowerCase() === 'series' || String(mediaType || '').toLowerCase() === 'tv') ? 'series'
      : (String(mediaType || '').toLowerCase() === 'movie' ? 'movie' : '');
    const sc = (Number.isFinite(streamCount) && streamCount > 0) ? Math.round(streamCount) : 0;
    for (const b of [metrics, period]) {
      b.hubRequests += 1;
      b.byClient.nuvio += 1;
      b.totalStreamsReturned += sc;
      if (s === 'tr' || s === 'en' || s === 'mix') {
        b.bySlug[s] += 1;
      } else {
        b.bySlug.other += 1;
      }
      incrementBoundedMap(b.byLang, s);
      if (mt) b.mediaTypes[mt] += 1;
      if (ok === false) b.hubErrors += 1;
      if (sc === 0) b.zeroStreamRequests += 1;
      if (Number.isFinite(ms) && ms >= 0) {
        b.hubMsSum += ms;
        b.hubMsCount += 1;
        const sk = (s === 'tr' || s === 'en' || s === 'mix') ? s : 'other';
        b.hubMsBySlug[sk].s += ms;
        b.hubMsBySlug[sk].c += 1;
      }
    }
    schedulePersistRingState();
  }

  function recordFeatureRequest(feature, count = 1) {
    const n = (Number.isFinite(count) && count > 0) ? Math.round(count) : 1;
    const key = String(feature || '').trim().slice(0, 32);
    if (!key) return;
    for (const b of [metrics, period]) {
      if (Object.prototype.hasOwnProperty.call(b.featureRequests, key)) {
        b.featureRequests[key] += n;
      } else if (Object.keys(b.featureRequests).length < MAX_METRIC_KEYS) {
        b.featureRequests[key] = n;
      }
    }
    schedulePersistRingState();
  }

  function recordStreamProvider(provider, count = 1) {
    const n = (Number.isFinite(count) && count > 0) ? Math.round(count) : 1;
    const key = sanitizeProviderName(provider).slice(0, 48);
    if (!key) return;
    for (const b of [metrics, period]) {
      if (Object.prototype.hasOwnProperty.call(b.streamProviders, key)) {
        b.streamProviders[key] += n;
      } else if (Object.keys(b.streamProviders).length < MAX_METRIC_KEYS) {
        b.streamProviders[key] = n;
      }
    }
    schedulePersistRingState();
  }

  function recordProviderError(kind) {
    const clean = sanitizeProviderName(kind);
    incrementBoundedMap(metrics.providerErrors, clean);
    incrementBoundedMap(period.providerErrors, clean);
    schedulePersistRingState();
  }

  function recordMuxEvent(kind) {
    incrementBoundedMap(metrics.muxEvents, kind);
    incrementBoundedMap(period.muxEvents, kind);
    schedulePersistRingState();
  }

  function recordDiagEvent({ kind, slug, provider, media, ms, status, msg } = {}) {
    const cleanKind = String(kind || 'error').trim().slice(0, 32);
    if (!cleanKind) return;
    const nowMs = Date.now();
    const item = {
      t: new Date(nowMs).toISOString(),
      kind: cleanKind,
    };
    if (slug) item.slug = String(slug).trim().slice(0, 16);
    if (provider) {
      const cleanProvider = sanitizeProviderName(provider).slice(0, 64);
      if (cleanProvider) item.provider = cleanProvider;
    }
    if (media) item.media = sanitizeLogText(String(media).trim()).slice(0, 64);
    if (Number.isFinite(ms) && ms >= 0) item.ms = Math.round(ms);
    if (Number.isInteger(status) && status > 0) item.status = status;
    if (msg) item.msg = sanitizeLogText(String(msg).trim()).slice(0, 180);
    if (cleanKind === 'proxy_err' && proxyErrDedupWindowMs > 0) {
      const dedupKey = [cleanKind, item.slug || '', item.status || '', item.msg || ''].join('|');
      const prev = recentProxyErrs.get(dedupKey);
      if (prev && (nowMs - prev.firstAt) < proxyErrDedupWindowMs && periodDiagEvents.includes(prev.item)) {
        prev.count += 1;
        prev.lastAt = nowMs;
        prev.item.count = prev.count;
        prev.item.t = item.t;
        schedulePersistRingState();
        return;
      }
      if (recentProxyErrs.size >= MAX_PROXY_ERR_DEDUP_KEYS) {
        for (const [k, rec] of recentProxyErrs.entries()) {
          if ((nowMs - rec.firstAt) >= proxyErrDedupWindowMs) recentProxyErrs.delete(k);
        }
        if (recentProxyErrs.size >= MAX_PROXY_ERR_DEDUP_KEYS) {
          const oldestKey = recentProxyErrs.keys().next().value;
          if (oldestKey !== undefined) recentProxyErrs.delete(oldestKey);
        }
      }
      recentProxyErrs.set(dedupKey, { firstAt: nowMs, lastAt: nowMs, count: 1, item });
    }
    lifetimeDiagEvents.push(item);
    if (lifetimeDiagEvents.length > MAX_LIFETIME_DIAG_EVENTS) lifetimeDiagEvents.shift();
    periodDiagEvents.push(item);
    if (periodDiagEvents.length > MAX_PERIOD_DIAG_EVENTS) periodDiagEvents.shift();
    schedulePersistRingState();
  }

  function snapshotFromBucket(b, includeExtraMux) {
    const avgHubMs = b.hubMsCount > 0 ? Math.round(b.hubMsSum / b.hubMsCount) : 0;
    const extraMux = (includeExtraMux && getMuxStats) ? safeCall(getMuxStats, null) : null;
    const muxEvents = Object.assign({}, b.muxEvents);
    if (extraMux && typeof extraMux === 'object') {
      for (const [k, v] of Object.entries(extraMux)) {
        if (typeof v === 'number' && Number.isFinite(v)) muxEvents[k] = v;
      }
    }
    const rss = (() => {
      try { return Math.round((process.memoryUsage().rss || 0) / (1024 * 1024)); } catch { return 0; }
    })();
    const avgHubMsBySlug = {};
    for (const sk of ['tr', 'en', 'mix', 'other']) {
      const slot = b.hubMsBySlug && b.hubMsBySlug[sk];
      if (slot && slot.c > 0) avgHubMsBySlug[sk] = Math.round(slot.s / slot.c);
    }
    return {
      hubRequests: b.hubRequests,
      hubErrors: b.hubErrors,
      zeroStreamRequests: b.zeroStreamRequests || 0,
      avgHubMs,
      avgHubMsBySlug,
      totalStreamsReturned: b.totalStreamsReturned,
      configureViews: b.configureViews,
      bySlug: {
        tr: b.bySlug.tr,
        en: b.bySlug.en,
        mix: b.bySlug.mix,
        other: b.bySlug.other,
      },
      byLang: Object.assign({}, b.byLang),
      byClient: {
        nuvio: b.byClient.nuvio,
        stremio: b.byClient.stremio,
        cs3: b.byClient.cs3,
      },
      mediaTypes: {
        movie: b.mediaTypes.movie,
        series: b.mediaTypes.series,
      },
      featureRequests: Object.assign({}, b.featureRequests),
      streamProviders: Object.assign({}, b.streamProviders),
      muxEvents,
      providerErrors: Object.assign({}, b.providerErrors),
      memRssMb: rss,
    };
  }

  function getMetricsSnapshot() {
    return snapshotFromBucket(metrics, true);
  }

  function getRecentEvents() {
    return lifetimeDiagEvents.slice(-MAX_LIFETIME_DIAG_EVENTS);
  }

  function findLogFiles() {
    const searchDirs = [
      path.join(rootDir, '.runtime', 'logs'),
      path.join(rootDir, '.runtime'),
    ];
    const found = [];
    const seen = new Set();
    for (const dir of searchDirs) {
      for (const name of TARGET_LOG_FILES) {
        if (seen.has(name)) continue;
        const fullPath = path.join(dir, name);
        try {
          const st = fs.statSync(fullPath);
          if (st.isFile() && st.size > 0) {
            seen.add(name);
            found.push({ name, fullPath, bytes: st.size });
          }
        } catch {}
      }
    }
    const csHostLog = path.join(rootDir, 'cs-host', 'host.log');
    if (!seen.has('cs-host-host.log')) {
      try {
        const st = fs.statSync(csHostLog);
        if (st.isFile() && st.size > 0) {
          seen.add('cs-host-host.log');
          found.push({ name: 'cs-host-host.log', fullPath: csHostLog, bytes: st.size });
        }
      } catch {}
    }
    return found;
  }

  function getLogFilesSummary() {
    return findLogFiles().map(({ name, bytes }) => ({ name, bytes }));
  }

  function collectSanitizedLogs() {
    const files = findLogFiles();
    const logs = [];
    let totalBytes = 0;
    for (const f of files) {
      if (totalBytes >= MAX_TOTAL_LOG_BYTES) break;
      try {
        const raw = readTailUtf8(f.fullPath, MAX_LOG_BYTES_PER_FILE);
        if (!raw) continue;
        let sanitized = sanitizeLogText(raw);
        const remaining = MAX_TOTAL_LOG_BYTES - totalBytes;
        const byteLen = Buffer.byteLength(sanitized, 'utf8');
        if (byteLen > remaining) {
          const buf = Buffer.from(sanitized, 'utf8');
          sanitized = buf.subarray(Math.max(0, buf.length - remaining)).toString('utf8');
        }
        const finalBytes = Buffer.byteLength(sanitized, 'utf8');
        if (finalBytes > 0) {
          logs.push({ name: f.name, content: sanitized });
          totalBytes += finalBytes;
        }
      } catch {}
    }
    return logs;
  }

  function mergeMetricBuckets(target, src) {
    if (!target || !src) return;
    target.hubRequests += src.hubRequests || 0;
    target.hubErrors += src.hubErrors || 0;
    target.hubMsSum += src.hubMsSum || 0;
    target.hubMsCount += src.hubMsCount || 0;
    target.zeroStreamRequests += src.zeroStreamRequests || 0;
    target.totalStreamsReturned += src.totalStreamsReturned || 0;
    target.configureViews += src.configureViews || 0;
    for (const k of ['tr', 'en', 'mix', 'other']) {
      target.bySlug[k] += src.bySlug[k] || 0;
      if (src.hubMsBySlug && src.hubMsBySlug[k]) {
        target.hubMsBySlug[k].s += src.hubMsBySlug[k].s || 0;
        target.hubMsBySlug[k].c += src.hubMsBySlug[k].c || 0;
      }
    }
    for (const k of ['nuvio', 'stremio', 'cs3']) target.byClient[k] += src.byClient[k] || 0;
    for (const k of ['movie', 'series']) target.mediaTypes[k] += src.mediaTypes[k] || 0;
    for (const mapKey of ['byLang', 'featureRequests', 'streamProviders', 'muxEvents', 'providerErrors']) {
      const srcMap = src[mapKey] || {};
      const dstMap = target[mapKey];
      for (const [k, v] of Object.entries(srcMap)) {
        if (!v) continue;
        if (Object.prototype.hasOwnProperty.call(dstMap, k)) dstMap[k] += v;
        else if (Object.keys(dstMap).length < MAX_METRIC_KEYS) dstMap[k] = v;
      }
    }
  }

  function resolveFfmpegBin() {
    if (configuredFfmpegPath) return configuredFfmpegPath;
    if (process.env.FFMPEG_PATH && String(process.env.FFMPEG_PATH).trim()) {
      return String(process.env.FFMPEG_PATH).trim();
    }
    if (process.platform === 'win32') {
      const localAppData = process.env.LOCALAPPDATA || '';
      const candidates = [
        localAppData ? path.join(localAppData, 'Microsoft', 'WinGet', 'Links', 'ffmpeg.exe') : '',
        'C:\\ffmpeg\\bin\\ffmpeg.exe',
      ].filter(Boolean);
      for (const c of candidates) {
        try { if (fs.existsSync(c)) return c; } catch {}
      }
    }
    return 'ffmpeg';
  }

  async function probeFfmpegVersion() {
    if (ffmpegProbed && (ffmpegVersionCache !== null || (Date.now() - ffmpegProbedAt) < FFMPEG_FAIL_RETRY_MS)) {
      return ffmpegVersionCache;
    }
    if (ffmpegProbePromise) return ffmpegProbePromise;
    ffmpegProbePromise = new Promise((resolve) => {
      try {
        execFile(resolveFfmpegBin(), ['-version'], { timeout: 3000, windowsHide: true }, (err, stdout) => {
          ffmpegProbed = true;
          ffmpegProbedAt = Date.now();
          if (!err && stdout) {
            const firstLine = String(stdout).split(/\r?\n/)[0] || '';
            ffmpegVersionCache = firstLine.trim().slice(0, 120) || null;
          } else {
            ffmpegVersionCache = null;
          }
          ffmpegProbePromise = null;
          resolve(ffmpegVersionCache);
        });
      } catch {
        ffmpegProbed = true;
        ffmpegProbedAt = Date.now();
        ffmpegVersionCache = null;
        ffmpegProbePromise = null;
        resolve(null);
      }
    });
    return ffmpegProbePromise;
  }

  async function maybeSendTelemetry({ force = false } = {}) {
    if (telemetryInFlight) return { ok: false, skipped: 'in_flight' };
    const ingest = getIngestConfig();
    if (!ingest.enabled) return { ok: false, skipped: 'disabled' };
    const state = getPersistedState();
    if (state.consent !== true) return { ok: false, skipped: 'no_consent' };
    if (!force && state.lastTelemetryAt && (Date.now() - state.lastTelemetryAt) < INTERVAL_MS) {
      return { ok: false, skipped: 'not_due' };
    }
    if (typeof fetchImpl !== 'function') return { ok: false, skipped: 'no_fetch' };

    telemetryInFlight = true;
    const restoreSwapped = () => {
      if (sentPeriod) {
        mergeMetricBuckets(period, sentPeriod);
        sentPeriod = null;
      }
      if (sentDiagEvents) {
        periodDiagEvents = sentDiagEvents.concat(periodDiagEvents).slice(-MAX_PERIOD_DIAG_EVENTS);
        sentDiagEvents = null;
      }
    };
    try {
      const installId = ensureInstallId();
      const ffVer = await probeFfmpegVersion();
      // The user may have opted out while ffmpeg was being probed.
      if (getPersistedState().consent !== true) return { ok: false, skipped: 'no_consent' };
      sentPeriod = period;
      sentDiagEvents = periodDiagEvents;
      period = makeMetricBucket();
      periodDiagEvents = [];
      recentProxyErrs.clear();
      const payload = {
        installId,
        version: String(safeCall(getLocalVersion, 'unknown') || 'unknown'),
        platform: getPlatformString(),
        arch: process.arch,
        nodeVersion: process.version,
        ffmpegAvailable: Boolean(ffVer),
        uptimeSec: Math.max(0, Math.round(process.uptime())),
        configSummary: safeCall(getConfigSummary, {}) || {},
        metrics: snapshotFromBucket(sentPeriod, false),
        diagnostics: sentDiagEvents.slice(-MAX_PERIOD_DIAG_EVENTS),
        sentAt: new Date().toISOString(),
      };
      const res = await fetchImpl(ingest.baseUrl + '/telemetry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(10000),
      });
      if (res && res.ok) {
        const now = Date.now();
        memLastTelemetryAt = now;
        try { writeSavedPrefs({ installId, lastTelemetryAt: now }); } catch {}
        // Forget the accepted data on disk too, so a restart does not upload it again.
        sentPeriod = null;
        sentDiagEvents = null;
        await flushPersistedState().catch(() => {});
        try {
          if (typeof res.json === 'function') {
            const body = await res.json();
            if (body && Array.isArray(body.notifications)) applyIncomingNotifications(body.notifications);
          }
        } catch {}
        return { ok: true, status: res.status };
      }
      restoreSwapped();
      return { ok: false, status: res ? res.status : 0 };
    } catch {
      restoreSwapped();
      return { ok: false, error: 'network_error' };
    } finally {
      telemetryInFlight = false;
    }
  }

  function setConsent(consent) {
    if (typeof consent !== 'boolean') {
      throw new TypeError('consent must be a boolean');
    }
    const installId = ensureInstallId();
    const prev = getPersistedState();
    const now = Date.now();
    memConsent = consent;
    memConsentAt = now;
    let persisted = true;
    try {
      writeSavedPrefs({
        installId,
        telemetryConsent: consent,
        telemetryConsentAt: now,
        telemetryPolicyVersion: CONSENT_POLICY_VERSION,
      });
    } catch (err) {
      persisted = false;
      console.error('[TELEMETRY] Failed to persist consent to disk:', err && err.message ? err.message : err);
    }
    // Nothing recorded before an opt-out, or during the opted-out time, may be uploaded.
    if (consent === false || prev.consent === false) {
      discardUnsent();
      flushPersistedState().catch(() => {});
    }
    if (consentTimer) {
      clearTimeout(consentTimer);
      consentTimer = null;
    }
    if (consent === true && !prev.lastTelemetryAt && getIngestConfig().enabled) {
      consentTimer = setTimeout(() => {
        consentTimer = null;
        maybeSendTelemetry().catch(() => {});
      }, CONSENT_INITIAL_DELAY_MS);
      if (typeof consentTimer.unref === 'function') consentTimer.unref();
    }
    return Object.assign(getUiState(), { persisted });
  }

  async function submitBugReport({ reason, description, acceptLogs } = {}) {
    const cleanReason = typeof reason === 'string' ? reason.trim() : '';
    if (!cleanReason) {
      return { ok: false, status: 400, error: 'A bug report reason is required.' };
    }
    if (acceptLogs !== true) {
      return { ok: false, status: 400, error: 'Including logs is required to submit a bug report.' };
    }
    const ingest = getIngestConfig();
    if (!ingest.enabled) {
      return { ok: false, status: 503, error: 'Remote bug reporting is disabled.' };
    }
    if (typeof fetchImpl !== 'function') {
      return { ok: false, status: 502, error: 'HTTP client unavailable.' };
    }

    const installId = ensureInstallId();
    const includeLogs = acceptLogs === true;
    const payload = {
      installId,
      version: String(safeCall(getLocalVersion, 'unknown') || 'unknown'),
      platform: getPlatformString(),
      reason: cleanReason.slice(0, 120),
      description: typeof description === 'string' ? description.trim().slice(0, 4000) : '',
      includeLogs,
      sentAt: new Date().toISOString(),
    };
    if (includeLogs) {
      payload.nodeVersion = process.version;
      payload.ffmpegVersion = await probeFfmpegVersion();
      payload.configSummary = safeCall(getConfigSummary, {}) || {};
      payload.metrics = getMetricsSnapshot();
      payload.recentEvents = lifetimeDiagEvents.slice(-MAX_LIFETIME_DIAG_EVENTS);
      payload.logs = collectSanitizedLogs();
    }

    try {
      const res = await fetchImpl(ingest.baseUrl + '/bug-report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(15000),
      });
      let body = null;
      try { body = await res.json(); } catch {}
      if (res && res.ok) {
        return { ok: true, reportId: body && body.reportId ? String(body.reportId) : null };
      }
      const status = (res && res.status >= 400 && res.status < 600) ? res.status : 502;
      return {
        ok: false,
        status,
        error: (body && body.error) ? String(body.error) : ('Ingest returned HTTP ' + (res ? res.status : 0)),
      };
    } catch (err) {
      const isTimeout = err && (err.name === 'TimeoutError' || err.name === 'AbortError');
      return {
        ok: false,
        status: 502,
        error: isTimeout ? 'Bug report request timed out.' : (err && err.message ? String(err.message) : 'Network error'),
      };
    }
  }

  async function submitSuggestion({ category, title, description, acceptLogs } = {}) {
    const cleanCategory = typeof category === 'string' && category.trim() ? category.trim().slice(0, 64) : 'feature';
    const cleanTitle = typeof title === 'string' ? title.trim().slice(0, 120) : '';
    const cleanDesc = typeof description === 'string' ? description.trim().slice(0, 2000) : '';
    if (cleanDesc.length < 3) {
      return { ok: false, status: 400, error: 'Suggestion description must be at least 3 characters.' };
    }
    const ingest = getIngestConfig();
    if (!ingest.enabled) {
      return { ok: false, status: 503, error: 'Remote suggestions are disabled.' };
    }
    if (typeof fetchImpl !== 'function') {
      return { ok: false, status: 502, error: 'HTTP client unavailable.' };
    }

    const installId = ensureInstallId();
    const includeLogs = acceptLogs === true;
    const payload = {
      installId,
      version: String(safeCall(getLocalVersion, 'unknown') || 'unknown'),
      platform: getPlatformString(),
      category: cleanCategory,
      title: cleanTitle,
      description: cleanDesc,
      includeLogs,
      sentAt: new Date().toISOString(),
    };
    if (includeLogs) {
      payload.nodeVersion = process.version;
      payload.ffmpegVersion = await probeFfmpegVersion();
      payload.configSummary = safeCall(getConfigSummary, {}) || {};
      payload.metrics = getMetricsSnapshot();
      payload.recentEvents = lifetimeDiagEvents.slice(-MAX_LIFETIME_DIAG_EVENTS);
      payload.logs = collectSanitizedLogs();
    }

    try {
      const res = await fetchImpl(ingest.baseUrl + '/suggestion', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(15000),
      });
      let body = null;
      try { body = await res.json(); } catch {}
      if (res && res.ok) {
        return { ok: true, suggestionId: body && body.suggestionId ? String(body.suggestionId) : null };
      }
      const status = (res && res.status >= 400 && res.status < 600) ? res.status : 502;
      return {
        ok: false,
        status,
        error: (body && body.error) ? String(body.error) : ('Ingest returned HTTP ' + (res ? res.status : 0)),
      };
    } catch (err) {
      const isTimeout = err && (err.name === 'TimeoutError' || err.name === 'AbortError');
      return {
        ok: false,
        status: 502,
        error: isTimeout ? 'Suggestion request timed out.' : (err && err.message ? String(err.message) : 'Network error'),
      };
    }
  }

  function startScheduler() {
    stopScheduler();
    const startupDelay = STARTUP_BASE_MS + Math.floor(Math.random() * STARTUP_JITTER_MS);
    startupTimer = setTimeout(() => {
      startupTimer = null;
      maybeSendTelemetry().catch(() => {});
    }, startupDelay);
    if (typeof startupTimer.unref === 'function') startupTimer.unref();

    periodicTimer = setInterval(() => {
      maybeSendTelemetry().catch(() => {});
    }, CHECK_PERIOD_MS);
    if (typeof periodicTimer.unref === 'function') periodicTimer.unref();

    if (!isTestEnv || opts.ingestUrl) {
      notifStartupTimer = setTimeout(() => {
        notifStartupTimer = null;
        fetchNotifications({ force: true }).catch(() => {});
      }, NOTIF_STARTUP_DELAY_MS);
      if (typeof notifStartupTimer.unref === 'function') notifStartupTimer.unref();

      notifPeriodicTimer = setInterval(() => {
        fetchNotifications({ force: true }).catch(() => {});
      }, NOTIF_POLL_MS);
      if (typeof notifPeriodicTimer.unref === 'function') notifPeriodicTimer.unref();
    }
  }

  function stopScheduler() {
    if (startupTimer) { clearTimeout(startupTimer); startupTimer = null; }
    if (periodicTimer) { clearInterval(periodicTimer); periodicTimer = null; }
    if (consentTimer) { clearTimeout(consentTimer); consentTimer = null; }
    if (notifStartupTimer) { clearTimeout(notifStartupTimer); notifStartupTimer = null; }
    if (notifPeriodicTimer) { clearInterval(notifPeriodicTimer); notifPeriodicTimer = null; }
    if (persistTimer) { clearTimeout(persistTimer); persistTimer = null; }
  }

  function getUiState() {
    const installId = ensureInstallId();
    const state = getPersistedState();
    const ingest = getIngestConfig();
    return {
      consent: state.consent,
      consentAt: state.consentAt,
      lastTelemetryAt: state.lastTelemetryAt,
      intervalHours: INTERVAL_HOURS,
      installIdShort: installId.slice(0, 8),
      ingestEnabled: ingest.enabled,
      logSummary: getLogFilesSummary(),
    };
  }

  return {
    ensureInstallId,
    recordHubRequest,
    recordClientRequest,
    recordFeatureRequest,
    recordStreamProvider,
    recordConfigureView,
    recordProviderError,
    recordMuxEvent,
    recordDiagEvent,
    getMetricsSnapshot,
    getRecentEvents,
    flushPersistedState,
    collectSanitizedLogs,
    getLogFilesSummary,
    setConsent,
    maybeSendTelemetry,
    submitBugReport,
    submitSuggestion,
    fetchNotifications,
    getNotificationsState,
    markNotificationsRead,
    dismissNotifications,
    startScheduler,
    stopScheduler,
    getUiState,
  };
}

module.exports = {
  createTelemetryManager,
  sanitizeLogText,
  sanitizeProviderName,
  resolveIngestUrl,
  sanitizeNotificationItem,
};
