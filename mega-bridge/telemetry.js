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
const MAX_TOTAL_LOG_BYTES = 140 * 1024;
const MAX_METRIC_KEYS = 50;

const TARGET_LOG_FILES = [
  'mega-bridge.out.log',
  'mega-bridge.err.log',
  'trhub.out.log',
  'trhub.err.log',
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
  // Local proxy base64 tokens
  out = out.replace(/\/p\/[A-Za-z0-9_+=-]{16,}\//g, '/p/<redacted>/');
  // Secret query params
  out = out.replace(/(\b(?:api_key|apikey|token|authorization|cookie|password|secret)=)([^&\s"'<>]+)/gi, '$1<redacted>');
  // Authorization header
  out = out.replace(/(\bAuthorization\s*:\s*)([^\r\n]+)/gi, '$1<redacted>');
  // Private LAN / Tailscale IPv4 addresses (keep 127.0.0.1)
  out = out.replace(/\b192\.168\.\d{1,3}\.\d{1,3}\b/g, '<private-ip>');
  out = out.replace(/\b10\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/g, '<private-ip>');
  out = out.replace(/\b172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}\b/g, '<private-ip>');
  out = out.replace(/\b100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}\b/g, '<private-ip>');
  return out;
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
  if (process.env.TERMUX_VERSION) {
    return process.platform + '-termux';
  }
  return process.platform;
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

  let cachedInstallId = null;
  let ffmpegProbed = false;
  let ffmpegVersionCache = null;
  let ffmpegProbePromise = null;

  let startupTimer = null;
  let periodicTimer = null;
  let consentTimer = null;
  let telemetryInFlight = false;

  const metrics = {
    hubRequests: 0,
    hubErrors: 0,
    hubMsSum: 0,
    hubMsCount: 0,
    bySlug: { tr: 0, en: 0, mix: 0, other: 0 },
    muxEvents: Object.create(null),
    providerErrors: Object.create(null),
  };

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
    const id = crypto.randomUUID();
    cachedInstallId = id;
    try {
      writeSavedPrefs({ installId: id });
    } catch {}
    return id;
  }

  function getPersistedState() {
    const prefs = readPrefsSafe();
    const consent = typeof prefs.telemetryConsent === 'boolean' ? prefs.telemetryConsent : null;
    const consentAt = Number.isFinite(prefs.telemetryConsentAt) ? prefs.telemetryConsentAt : null;
    const lastTelemetryAt = Number.isFinite(prefs.lastTelemetryAt) ? prefs.lastTelemetryAt : null;
    return { consent, consentAt, lastTelemetryAt };
  }

  function incrementBoundedMap(mapObj, kind) {
    const key = String(kind || 'unknown').trim().slice(0, 48) || 'unknown';
    if (Object.prototype.hasOwnProperty.call(mapObj, key)) {
      mapObj[key] += 1;
    } else if (Object.keys(mapObj).length < MAX_METRIC_KEYS) {
      mapObj[key] = 1;
    }
  }

  function recordHubRequest({ slug, ms, streamCount, ok } = {}) {
    metrics.hubRequests += 1;
    const s = String(slug || '').toLowerCase();
    if (s === 'tr' || s === 'en' || s === 'mix') {
      metrics.bySlug[s] += 1;
    } else {
      metrics.bySlug.other += 1;
    }
    if (ok === false) {
      metrics.hubErrors += 1;
    }
    if (Number.isFinite(ms) && ms >= 0) {
      metrics.hubMsSum += ms;
      metrics.hubMsCount += 1;
    }
    void streamCount;
  }

  function recordProviderError(kind) {
    incrementBoundedMap(metrics.providerErrors, kind);
  }

  function recordMuxEvent(kind) {
    incrementBoundedMap(metrics.muxEvents, kind);
  }

  function getMetricsSnapshot() {
    const avgHubMs = metrics.hubMsCount > 0 ? Math.round(metrics.hubMsSum / metrics.hubMsCount) : 0;
    const extraMux = getMuxStats ? safeCall(getMuxStats, null) : null;
    const muxEvents = Object.assign({}, metrics.muxEvents);
    if (extraMux && typeof extraMux === 'object') {
      for (const [k, v] of Object.entries(extraMux)) {
        if (typeof v === 'number' && Number.isFinite(v)) muxEvents[k] = v;
      }
    }
    const rss = (() => {
      try { return Math.round((process.memoryUsage().rss || 0) / (1024 * 1024)); } catch { return 0; }
    })();
    return {
      hubRequests: metrics.hubRequests,
      hubErrors: metrics.hubErrors,
      avgHubMs,
      bySlug: {
        tr: metrics.bySlug.tr,
        en: metrics.bySlug.en,
        mix: metrics.bySlug.mix,
        other: metrics.bySlug.other,
      },
      muxEvents,
      providerErrors: Object.assign({}, metrics.providerErrors),
      memRssMb: rss,
    };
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

  async function probeFfmpegVersion() {
    if (ffmpegProbed) return ffmpegVersionCache;
    if (ffmpegProbePromise) return ffmpegProbePromise;
    ffmpegProbePromise = new Promise((resolve) => {
      try {
        execFile('ffmpeg', ['-version'], { timeout: 3000, windowsHide: true }, (err, stdout) => {
          ffmpegProbed = true;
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
    try {
      const installId = ensureInstallId();
      const ffVer = await probeFfmpegVersion();
      const payload = {
        installId,
        version: String(safeCall(getLocalVersion, 'unknown') || 'unknown'),
        platform: getPlatformString(),
        arch: process.arch,
        nodeVersion: process.version,
        ffmpegAvailable: Boolean(ffVer),
        uptimeSec: Math.max(0, Math.round(process.uptime())),
        configSummary: safeCall(getConfigSummary, {}) || {},
        metrics: getMetricsSnapshot(),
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
        try { writeSavedPrefs({ installId, lastTelemetryAt: now }); } catch {}
        return { ok: true, status: res.status };
      }
      return { ok: false, status: res ? res.status : 0 };
    } catch {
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
    writeSavedPrefs({
      installId,
      telemetryConsent: consent,
      telemetryConsentAt: now,
    });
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
    return getUiState();
  }

  async function submitBugReport({ reason, description, acceptLogs } = {}) {
    if (acceptLogs !== true) {
      return { ok: false, status: 400, error: 'Log sharing consent is required to submit a bug report.' };
    }
    const cleanReason = typeof reason === 'string' ? reason.trim() : '';
    if (!cleanReason) {
      return { ok: false, status: 400, error: 'A bug report reason is required.' };
    }
    const ingest = getIngestConfig();
    if (!ingest.enabled) {
      return { ok: false, status: 503, error: 'Remote bug reporting is disabled.' };
    }
    if (typeof fetchImpl !== 'function') {
      return { ok: false, status: 502, error: 'HTTP client unavailable.' };
    }

    const installId = ensureInstallId();
    const ffmpegVersion = await probeFfmpegVersion();
    const logs = collectSanitizedLogs();
    const payload = {
      installId,
      version: String(safeCall(getLocalVersion, 'unknown') || 'unknown'),
      platform: getPlatformString(),
      nodeVersion: process.version,
      ffmpegVersion,
      reason: cleanReason.slice(0, 120),
      description: typeof description === 'string' ? description.trim().slice(0, 4000) : '',
      includeLogs: true,
      configSummary: safeCall(getConfigSummary, {}) || {},
      metrics: getMetricsSnapshot(),
      logs,
      sentAt: new Date().toISOString(),
    };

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
  }

  function stopScheduler() {
    if (startupTimer) { clearTimeout(startupTimer); startupTimer = null; }
    if (periodicTimer) { clearInterval(periodicTimer); periodicTimer = null; }
    if (consentTimer) { clearTimeout(consentTimer); consentTimer = null; }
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
    recordProviderError,
    recordMuxEvent,
    getMetricsSnapshot,
    collectSanitizedLogs,
    getLogFilesSummary,
    setConsent,
    maybeSendTelemetry,
    submitBugReport,
    startScheduler,
    stopScheduler,
    getUiState,
  };
}

module.exports = {
  createTelemetryManager,
  sanitizeLogText,
  resolveIngestUrl,
};
