'use strict';

const fs = require('fs');
const path = require('path');
const { UI_LANG_META, I18N, resolveUiLang } = require('./configure-i18n');

const DEFAULT_QUAL_BADGE_URLS = {
  '2160p': 'https://raw.githubusercontent.com/farizmohd70/FR-Badges/main/Badges-Neon-Icon/4k.png',
  '1440p': 'https://raw.githubusercontent.com/farizmohd70/FR-Badges/main/Badges-Neon-Icon/1440p.png',
  '1080p': 'https://raw.githubusercontent.com/farizmohd70/FR-Badges/main/Badges-Neon-Icon/1080p.png',
  '720p': 'https://raw.githubusercontent.com/farizmohd70/FR-Badges/main/Badges-Neon-Icon/720p.png',
  '480p': 'https://raw.githubusercontent.com/farizmohd70/FR-Badges/main/Badges-Neon-Icon/480p.png',
};
const QUAL_BADGE_URLS = (() => {
  const out = Object.assign({}, DEFAULT_QUAL_BADGE_URLS);
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(__dirname, 'badges-custom.json'), 'utf8'));
    const filters = Array.isArray(raw && raw.filters) ? raw.filters : [];
    const idMap = { 'res-4k': '2160p', 'res-1440p': '1440p', 'res-1080p': '1080p', 'res-720p': '720p', 'res-480p': '480p' };
    for (const f of filters) {
      const qId = f && idMap[f.id];
      if (qId && typeof f.imageURL === 'string' && /^https?:\/\//.test(f.imageURL)) out[qId] = f.imageURL;
    }
  } catch {}
  return out;
})();

function esc(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function safeScriptJson(v) {
  return JSON.stringify(v === undefined ? null : v)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

const FLAG_SVGS = {
  tr: '<svg viewBox="0 0 24 16" width="24" height="16"><rect width="24" height="16" fill="#E30A17"/><circle cx="10" cy="8" r="4" fill="#fff"/><circle cx="11.1" cy="8" r="3.2" fill="#E30A17"/><polygon points="14.5,8 16.4,8.6 15.2,7 15.2,9 16.4,7.4" fill="#fff"/></svg>',
  en: '<svg viewBox="0 0 24 16" width="24" height="16"><rect width="24" height="16" fill="#012169"/><path d="M0,0 L24,16 M24,0 L0,16" stroke="#fff" stroke-width="3"/><path d="M0,0 L24,16 M24,0 L0,16" stroke="#C8102E" stroke-width="1.4"/><path d="M12,0 V16 M0,8 H24" stroke="#fff" stroke-width="4.5"/><path d="M12,0 V16 M0,8 H24" stroke="#C8102E" stroke-width="2.6"/></svg>',
  es: '<svg viewBox="0 0 24 16" width="24" height="16"><rect width="24" height="16" fill="#AA151B"/><rect y="4" width="24" height="8" fill="#F1BF00"/><rect x="5.5" y="6" width="3" height="4" fill="#AA151B" opacity=".85"/></svg>',
  es_la: '<svg viewBox="0 0 24 16" width="24" height="16"><rect width="8" height="16" fill="#006847"/><rect x="8" width="8" height="16" fill="#fff"/><rect x="16" width="8" height="16" fill="#CE1126"/><circle cx="12" cy="8" r="1.8" fill="#8B5A2B"/></svg>',
  pt: '<svg viewBox="0 0 24 16" width="24" height="16"><rect width="9.6" height="16" fill="#006600"/><rect x="9.6" width="14.4" height="16" fill="#FF0000"/><circle cx="9.6" cy="8" r="2.8" fill="#FFCC00"/><rect x="8.4" y="6.8" width="2.4" height="2.4" fill="#FF0000"/></svg>',
  pt_br: '<svg viewBox="0 0 24 16" width="24" height="16"><rect width="24" height="16" fill="#009C3B"/><polygon points="12,2 21,8 12,14 3,8" fill="#FFDF00"/><circle cx="12" cy="8" r="3.1" fill="#002776"/><path d="M9.2,7.3 Q12,6.4 14.8,8.3" stroke="#fff" stroke-width=".9" fill="none"/></svg>',
  fr: '<svg viewBox="0 0 24 16" width="24" height="16"><rect width="8" height="16" fill="#0055A4"/><rect x="8" width="8" height="16" fill="#fff"/><rect x="16" width="8" height="16" fill="#EF4135"/></svg>',
  fr_ca: '<svg viewBox="0 0 24 16" width="24" height="16"><rect width="6" height="16" fill="#FF0000"/><rect x="6" width="12" height="16" fill="#fff"/><rect x="18" width="6" height="16" fill="#FF0000"/><polygon points="12,4 13.4,7.5 16,6.8 14,9.5 15,11 12.6,10.5 12.6,12.5 11.4,12.5 11.4,10.5 9,11 10,9.5 8,6.8 10.6,7.5" fill="#FF0000"/></svg>',
  de: '<svg viewBox="0 0 24 16" width="24" height="16"><rect width="24" height="5.34" fill="#111"/><rect y="5.33" width="24" height="5.34" fill="#DD0000"/><rect y="10.66" width="24" height="5.34" fill="#FFCE00"/></svg>',
  it: '<svg viewBox="0 0 24 16" width="24" height="16"><rect width="8" height="16" fill="#009246"/><rect x="8" width="8" height="16" fill="#fff"/><rect x="16" width="8" height="16" fill="#CE2B37"/></svg>',
  hi: '<svg viewBox="0 0 24 16" width="24" height="16"><rect width="24" height="5.34" fill="#FF9933"/><rect y="5.33" width="24" height="5.34" fill="#fff"/><rect y="10.66" width="24" height="5.34" fill="#138808"/><circle cx="12" cy="8" r="1.9" fill="none" stroke="#000080" stroke-width=".9"/></svg>',
  bn: '<svg viewBox="0 0 24 16" width="24" height="16"><rect width="24" height="16" fill="#006A4E"/><circle cx="10.5" cy="8" r="4.2" fill="#F42A41"/></svg>',
  ur: '<svg viewBox="0 0 24 16" width="24" height="16"><rect width="6" height="16" fill="#fff"/><rect x="6" width="18" height="16" fill="#01411C"/><circle cx="15" cy="8" r="3.8" fill="#fff"/><circle cx="16.3" cy="7.2" r="3.2" fill="#01411C"/><polygon points="17.2,5.5 17.7,6.9 19.1,6.9 18,7.7 18.4,9.1 17.2,8.2 16,9.1 16.4,7.7 15.3,6.9 16.7,6.9" fill="#fff"/></svg>',
  ja: '<svg viewBox="0 0 24 16" width="24" height="16"><rect width="24" height="16" fill="#fff"/><circle cx="12" cy="8" r="4.5" fill="#BC002D"/></svg>',
  ko: '<svg viewBox="0 0 24 16" width="24" height="16"><rect width="24" height="16" fill="#fff"/><circle cx="12" cy="8" r="3.8" fill="#CD2E3A"/><path d="M8.2,8 A3.8,3.8 0 0,0 15.8,8 A1.9,1.9 0 0,0 12,8 A1.9,1.9 0 0,1 8.2,8 Z" fill="#0047A0"/></svg>',
  ar: '<svg viewBox="0 0 24 16" width="24" height="16"><rect width="24" height="16" fill="#006C35"/><rect x="5" y="6.2" width="14" height="2" rx="1" fill="#fff"/><rect x="6" y="10" width="12" height="1.2" fill="#fff"/></svg>',
  ru: '<svg viewBox="0 0 24 16" width="24" height="16"><rect width="24" height="5.34" fill="#fff"/><rect y="5.33" width="24" height="5.34" fill="#0039A6"/><rect y="10.66" width="24" height="5.34" fill="#D52B1E"/></svg>',
  uk: '<svg viewBox="0 0 24 16" width="24" height="16"><rect width="24" height="8" fill="#0057B7"/><rect y="8" width="24" height="8" fill="#FFD700"/></svg>',
  hu: '<svg viewBox="0 0 24 16" width="24" height="16"><rect width="24" height="5.34" fill="#CD2A3E"/><rect y="5.33" width="24" height="5.34" fill="#fff"/><rect y="10.66" width="24" height="5.34" fill="#436F4D"/></svg>',
  ro: '<svg viewBox="0 0 24 16" width="24" height="16"><rect width="8" height="16" fill="#002B7F"/><rect x="8" width="8" height="16" fill="#FCD116"/><rect x="16" width="8" height="16" fill="#CE1126"/></svg>',
  cs: '<svg viewBox="0 0 24 16" width="24" height="16"><rect width="24" height="8" fill="#fff"/><rect y="8" width="24" height="8" fill="#D7141A"/><polygon points="0,0 11,8 0,16" fill="#11457E"/></svg>',
  vi: '<svg viewBox="0 0 24 16" width="24" height="16"><rect width="24" height="16" fill="#DA251D"/><polygon points="12,3.4 13.2,7 17,7 13.9,9.2 15.1,12.8 12,10.6 8.9,12.8 10.1,9.2 7,7 10.8,7" fill="#FFFF00"/></svg>',
  zh: '<svg viewBox="0 0 24 16" width="24" height="16"><rect width="24" height="16" fill="#DE2910"/><polygon points="5.2,2.8 6,5.2 8.5,5.2 6.5,6.6 7.2,9 5.2,7.6 3.2,9 3.9,6.6 1.9,5.2 4.4,5.2" fill="#FFDE00"/><circle cx="10" cy="3.2" r=".65" fill="#FFDE00"/><circle cx="11.2" cy="5" r=".65" fill="#FFDE00"/><circle cx="11.2" cy="7.2" r=".65" fill="#FFDE00"/><circle cx="10" cy="9" r=".65" fill="#FFDE00"/></svg>',
  zh_tw: '<svg viewBox="0 0 24 16" width="24" height="16"><rect width="24" height="16" fill="#FE0000"/><rect width="12" height="8" fill="#000095"/><circle cx="6" cy="4" r="2.2" fill="#fff"/></svg>',
  yue: '<svg viewBox="0 0 24 16" width="24" height="16"><rect width="24" height="16" fill="#DE2910"/><circle cx="12" cy="8" r="3.6" fill="#fff"/><circle cx="12" cy="8" r="1.3" fill="#DE2910"/></svg>',
  pl: '<svg viewBox="0 0 24 16" width="24" height="16"><rect width="24" height="8" fill="#fff"/><rect y="8" width="24" height="8" fill="#DC143C"/></svg>',
  nl: '<svg viewBox="0 0 24 16" width="24" height="16"><rect width="24" height="5.34" fill="#AE1C28"/><rect y="5.33" width="24" height="5.34" fill="#fff"/><rect y="10.66" width="24" height="5.34" fill="#21468B"/></svg>',
  sv: '<svg viewBox="0 0 24 16" width="24" height="16"><rect width="24" height="16" fill="#006AA7"/><rect x="7" width="3.2" height="16" fill="#FECC00"/><rect y="6.4" width="24" height="3.2" fill="#FECC00"/></svg>',
  no: '<svg viewBox="0 0 24 16" width="24" height="16"><rect width="24" height="16" fill="#BA0C2F"/><rect x="6.5" width="4.2" height="16" fill="#fff"/><rect y="5.9" width="24" height="4.2" fill="#fff"/><rect x="7.6" width="2" height="16" fill="#00205B"/><rect y="7" width="24" height="2" fill="#00205B"/></svg>',
  da: '<svg viewBox="0 0 24 16" width="24" height="16"><rect width="24" height="16" fill="#C8102E"/><rect x="7" width="2.8" height="16" fill="#fff"/><rect y="6.6" width="24" height="2.8" fill="#fff"/></svg>',
  fi: '<svg viewBox="0 0 24 16" width="24" height="16"><rect width="24" height="16" fill="#fff"/><rect x="7" width="3.4" height="16" fill="#003580"/><rect y="6.3" width="24" height="3.4" fill="#003580"/></svg>',
  el: '<svg viewBox="0 0 24 16" width="24" height="16"><rect width="24" height="16" fill="#0D5EAF"/><rect y="2" width="24" height="1.8" fill="#fff"/><rect y="5.6" width="24" height="1.8" fill="#fff"/><rect y="9.2" width="24" height="1.8" fill="#fff"/><rect y="12.8" width="24" height="1.8" fill="#fff"/><rect width="9" height="9" fill="#0D5EAF"/><rect x="3.6" width="1.8" height="9" fill="#fff"/><rect y="3.6" width="9" height="1.8" fill="#fff"/></svg>',
  fa: '<svg viewBox="0 0 24 16" width="24" height="16"><rect width="24" height="5.34" fill="#239F40"/><rect y="5.33" width="24" height="5.34" fill="#fff"/><rect y="10.66" width="24" height="5.34" fill="#DA0000"/><circle cx="12" cy="8" r="1.5" fill="#DA0000"/></svg>',
  th: '<svg viewBox="0 0 24 16" width="24" height="16"><rect width="24" height="16" fill="#A51931"/><rect y="2.66" width="24" height="10.68" fill="#fff"/><rect y="5.33" width="24" height="5.34" fill="#2D2A4A"/></svg>',
  id: '<svg viewBox="0 0 24 16" width="24" height="16"><rect width="24" height="8" fill="#CE1126"/><rect y="8" width="24" height="8" fill="#fff"/></svg>',
  ms: '<svg viewBox="0 0 24 16" width="24" height="16"><rect width="24" height="16" fill="#fff"/><rect y="0" width="24" height="1.6" fill="#CC0001"/><rect y="3.2" width="24" height="1.6" fill="#CC0001"/><rect y="6.4" width="24" height="1.6" fill="#CC0001"/><rect y="9.6" width="24" height="1.6" fill="#CC0001"/><rect y="12.8" width="24" height="1.6" fill="#CC0001"/><rect width="11" height="8.4" fill="#010066"/><circle cx="5" cy="4.2" r="2.4" fill="#FFCC00"/><circle cx="5.8" cy="4.2" r="2" fill="#010066"/><circle cx="7.8" cy="4.2" r="1.1" fill="#FFCC00"/></svg>',
  tl: '<svg viewBox="0 0 24 16" width="24" height="16"><rect width="24" height="8" fill="#0038A8"/><rect y="8" width="24" height="8" fill="#CE1126"/><polygon points="0,0 10.5,8 0,16" fill="#fff"/><circle cx="4.2" cy="8" r="1.8" fill="#FCD116"/></svg>',
};
FLAG_SVGS.es_es = FLAG_SVGS.es;
FLAG_SVGS.zh_cn = FLAG_SVGS.zh;
FLAG_SVGS.ta = FLAG_SVGS.hi;
FLAG_SVGS.te = FLAG_SVGS.hi;
FLAG_SVGS.ml = FLAG_SVGS.hi;
FLAG_SVGS.kn = FLAG_SVGS.hi;
FLAG_SVGS.mr = FLAG_SVGS.hi;
FLAG_SVGS.gu = FLAG_SVGS.hi;
FLAG_SVGS.pa = FLAG_SVGS.hi;

function flagIcon(code) {
  return FLAG_SVGS[code] || '<svg viewBox="0 0 24 16" width="24" height="16"><rect width="24" height="16" fill="#71717A"/></svg>';
}

function renderConfigureHtml(origin, cfg, catalog, repoCatalog, opts = {}) {
  cfg = cfg || {};
  const hasUrlCfg = (opts && typeof opts.hasUrlCfg === 'boolean') ? opts.hasUrlCfg : Boolean(cfg && cfg.raw);
  const appVersion = (opts && opts.appVersion) ? String(opts.appVersion).trim().replace(/^v/i, '') : '1.2.0';
  const adminToken = (opts && typeof opts.adminToken === 'string') ? opts.adminToken : '';
  const rawTel = (opts && opts.telemetryState && typeof opts.telemetryState === 'object') ? opts.telemetryState : {};
  const telemetryState = {
    consent: typeof rawTel.consent === 'boolean' ? rawTel.consent : null,
    consentAt: rawTel.consentAt || null,
    lastTelemetryAt: rawTel.lastTelemetryAt || null,
    intervalHours: Number(rawTel.intervalHours) > 0 ? Number(rawTel.intervalHours) : 24,
    installIdShort: rawTel.installIdShort ? String(rawTel.installIdShort) : '',
    ingestEnabled: rawTel.ingestEnabled !== false,
    logSummary: Array.isArray(rawTel.logSummary)
      ? rawTel.logSummary.map((x) => ({ name: String((x && x.name) || ''), bytes: Number((x && x.bytes) || 0) })).filter((x) => x.name)
      : [],
  };
  const telBadgeClass = telemetryState.consent === true ? 'is-on' : telemetryState.consent === false ? 'is-off' : 'is-pending';
  const telBadgeKey = telemetryState.consent === true ? 'telStatusAccepted' : telemetryState.consent === false ? 'telStatusDeclined' : 'telStatusUndecided';
  const rawNotif = (opts && opts.notificationState && typeof opts.notificationState === 'object') ? opts.notificationState : {};
  const notificationState = {
    ingestEnabled: rawNotif.ingestEnabled !== false,
    lastCheckedAt: Number(rawNotif.lastCheckedAt) || null,
    unreadCount: Math.max(0, Number(rawNotif.unreadCount) || 0),
    notifications: Array.isArray(rawNotif.notifications) ? rawNotif.notifications.slice(0, 50) : [],
  };
  const rawNet = (opts && opts.networkState && typeof opts.networkState === 'object') ? opts.networkState : {};
  const networkState = {
    enabled: Boolean(rawNet.enabled),
    prefEnabled: Boolean(rawNet.prefEnabled),
    envLocked: Boolean(rawNet.envLocked),
    bindHost: String(rawNet.bindHost || '127.0.0.1'),
    port: Number(rawNet.port) > 0 ? Number(rawNet.port) : 17410,
    ips: Array.isArray(rawNet.ips) ? rawNet.ips.map((x) => ({ ip: String((x && x.ip) || ''), iface: String((x && x.iface) || ''), kind: String((x && x.kind) || 'lan') })).filter((x) => x.ip) : [],
    primaryIp: String(rawNet.primaryIp || ''),
    platform: String(rawNet.platform || ''),
    isTermux: Boolean(rawNet.isTermux),
  };
  if (!networkState.primaryIp && networkState.ips.length) networkState.primaryIp = networkState.ips[0].ip;
  const rawAutoStart = (opts && opts.autoStartState && typeof opts.autoStartState === 'object') ? opts.autoStartState : {};
  const autoStartState = {
    enabled: rawAutoStart.enabled !== false,
    supported: rawAutoStart.supported !== false,
    platform: String(rawAutoStart.platform || ''),
    method: String(rawAutoStart.method || ''),
    envLocked: Boolean(rawAutoStart.envLocked),
    noteKey: String(rawAutoStart.noteKey || ''),
  };
  const rawDoh = (opts && opts.dohState && typeof opts.dohState === 'object') ? opts.dohState : {};
  const dohState = {
    mode: (rawDoh.mode === 'cloudflare' || rawDoh.mode === 'quad9' || rawDoh.mode === 'google') ? rawDoh.mode : 'off',
    envLocked: Boolean(rawDoh.envLocked),
  };
  const isRemoteTvAccess = Boolean(rawNet.tvLanAdmin && !/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(?::|\/|$)/i.test(String(origin || '')));
  const rawExplicitUiLang = String((opts && opts.uiLang) || '').trim();
  let explicitUiLang = '';
  if (rawExplicitUiLang && rawExplicitUiLang.toLowerCase() !== 'auto') {
    const probeA = resolveUiLang('tr', rawExplicitUiLang);
    const probeB = resolveUiLang('de', rawExplicitUiLang);
    if (probeA === probeB && Object.prototype.hasOwnProperty.call(I18N, probeA)) explicitUiLang = probeA;
  }
  const initUiLang = resolveUiLang(opts && opts.acceptLanguage, explicitUiLang || (opts && opts.uiLang));
  const initMeta = Object.prototype.hasOwnProperty.call(UI_LANG_META, initUiLang) ? UI_LANG_META[initUiLang] : UI_LANG_META.en;
  const initDict = Object.prototype.hasOwnProperty.call(I18N, initUiLang) ? I18N[initUiLang] : I18N.en;
  const tr = (k) => (initDict && Object.prototype.hasOwnProperty.call(initDict, k) && initDict[k]) || (Object.prototype.hasOwnProperty.call(I18N.en, k) && I18N.en[k]) || k;
  const trf = (k, vars) => String(tr(k)).replace(/\{(\w+)\}/g, (_, n) => (vars && vars[n] !== undefined ? String(vars[n]) : ''));
  const initAutoStartNote = autoStartState.envLocked ? tr('autoStartEnvLocked') : (autoStartState.supported === false ? tr('autoStartUnsupported') : (autoStartState.noteKey ? tr(autoStartState.noteKey) : ''));
  const htmlDir = initMeta && initMeta.rtl ? 'rtl' : 'ltr';
  const htmlLang = (initMeta && initMeta.bcp47) || 'en';
  const uiLangOptions = '<option value="auto">' + esc(tr('uiLangAuto')) + '</option>' +
    Object.entries(UI_LANG_META).map(([code, m]) => '<option value="' + esc(code) + '">' + esc(m.native) + '</option>').join('');
  const selectedArr = (cfg.langs && cfg.langs.length) ? cfg.langs.slice() : ['en', 'tr'];
  const selected = new Set(selectedArr);
  const langsArr = Object.values(catalog || {});
  const catalogOrder = langsArr.map(l => l.code);
  const catalogNames = Object.fromEntries(langsArr.map(l => [l.code, l.name]));
  const reposByLang = repoCatalog || {};
  const disabledReposInit = Array.isArray(cfg.disabledRepos) ? cfg.disabledRepos.slice() : (Array.isArray(cfg.off) ? cfg.off.slice() : []);
  const disabledProvsInit = Array.isArray(cfg.disabledProvs) ? cfg.disabledProvs.slice() : (Array.isArray(cfg.offp) ? cfg.offp.slice() : []);

  const cards = langsArr.map((l) => {
    const checked = selected.has(l.code) ? 'checked' : '';
    const cs3Tag = (Array.isArray(l.cs3Repos) && l.cs3Repos.length) ? ' + CS3' : '';
    const badgeKind = l.kind === 'trhub' ? 'trhub' : l.kind === 'enhub' ? 'enhub' : l.repos ? 'repos' : 'builtin';
    const badgeN = l.kind === 'enhub' ? 10 : (l.repos ? l.repos.length : 0);
    const badge = badgeKind === 'trhub' ? 'CS3 + Nuvio' : badgeKind === 'enhub' ? ('10 ' + tr('badgeRepo') + cs3Tag) : badgeKind === 'repos' ? (badgeN + ' ' + tr('badgeRepo') + cs3Tag) : (tr('badgeBuiltin') + cs3Tag);
    return '<label class="lang-item' + (checked ? ' is-selected' : '') + '" data-code="' + esc(l.code) + '">' +
      '<input class="sr" type="checkbox" name="lang" autocomplete="off" value="' + esc(l.code) + '" ' + checked + ' />' +
      '<span class="flag" aria-hidden="true">' + flagIcon(l.code) + '</span>' +
      '<span class="lang-meta">' +
        '<span class="lang-name" data-lang-name="' + esc(l.code) + '">' + esc(l.name) + '</span>' +
        '<span class="lang-sub" data-badge-code="' + esc(l.code.toUpperCase()) + '" data-badge-kind="' + esc(badgeKind) + '" data-badge-n="' + esc(badgeN) + '" data-badge-cs3="' + (cs3Tag ? '1' : '') + '">' + esc(l.code.toUpperCase()) + ' · ' + esc(badge) + '</span>' +
      '</span>' +
      '<span class="ord-badge hidden" data-ord="' + esc(l.code) + '"></span>' +
      '<span class="chk" aria-hidden="true"><svg viewBox="0 0 12 12" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="2,6.5 4.8,9.2 10,3"/></svg></span>' +
    '</label>';
  }).join('\n');

  const allQuals = [
    { id: '2160p', label: '4K', sub: '2160p UHD', img: QUAL_BADGE_URLS['2160p'] },
    { id: '1440p', label: '2K', sub: '1440p QHD', img: QUAL_BADGE_URLS['1440p'] },
    { id: '1080p', label: '1080p', sub: 'Full HD', img: QUAL_BADGE_URLS['1080p'] },
    { id: '720p', label: '720p', sub: 'HD', img: QUAL_BADGE_URLS['720p'] },
    { id: '480p', label: '480p', sub: 'SD', img: QUAL_BADGE_URLS['480p'] },
  ];
  const selectedQuals = new Set((cfg.quals && cfg.quals.length) ? cfg.quals : (cfg.no4k ? ['1440p', '1080p', '720p'] : ['2160p', '1440p', '1080p', '720p']));
  const qualCards = allQuals.map((q) => {
    const qChecked = selectedQuals.has(q.id) ? 'checked' : '';
    return '<label class="qual-item' + (qChecked ? ' is-selected' : '') + '" data-qual="' + esc(q.id) + '" title="' + esc(q.label + ' · ' + q.sub) + '">' +
      '<input class="sr" type="checkbox" name="qual" autocomplete="off" value="' + esc(q.id) + '" ' + qChecked + ' />' +
      '<img class="qual-badge-img" src="' + esc(q.img) + '" alt="' + esc(q.label + ' ' + q.sub) + '" loading="lazy" decoding="async" />' +
      '<span class="sr">' + esc(q.label + ' ' + q.sub) + '</span>' +
      '<span class="chk" aria-hidden="true"><svg viewBox="0 0 12 12" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="2,6.5 4.8,9.2 10,3"/></svg></span>' +
    '</label>';
  }).join('\n');

  const qlimMode = cfg.qlimMode === 'per' ? 'per' : 'all';
  const qlimAll = Number.isInteger(cfg.qlimAll) ? cfg.qlimAll : 1;
  const qlimMap = Object.assign({ '2160p': 1, '1440p': 1, '1080p': 1, '720p': 1, '480p': 1 }, cfg.qlimMap || {});
  const hubLim = Number.isInteger(cfg.hubLim) ? cfg.hubLim : 0;
  const streamSort = cfg.streamSort || 'qual:desc,dub:desc,bitrate:desc,speed:asc';
  const hubSort = cfg.hubSort || 'custom';
  const hubSeqOn = cfg.hubSeq ? 'checked' : '';
  const failoverOn = cfg.failover ? 'checked' : '';
  const failoverAutoInit = Boolean(cfg.failoverAuto);
  const netSpeedInit = (opts && opts.netSpeedState && typeof opts.netSpeedState === 'object') ? opts.netSpeedState : null;
  const failoverSec = (failoverAutoInit && netSpeedInit && netSpeedInit.ok && Number.isInteger(netSpeedInit.recommendedSec)) ? netSpeedInit.recommendedSec : (Number.isInteger(cfg.failoverSec) ? cfg.failoverSec : 15);
  const stop = cfg.stopRule ? (cfg.stopRule.auto ? { auto: true } : cfg.stopRule) : {};
  const timeoutSec = Number.isInteger(cfg.timeoutSec) ? Math.max(10, Math.min(34, cfg.timeoutSec)) : 20;
  const mixMode = (cfg.mixMode === 'hub' || cfg.mixMode === 'both') ? cfg.mixMode : 'mixhub';
  const mixOnlyOn = cfg.mixOnly ? 'checked' : '';
  const mixLim = Math.min(3, Math.max(1, Number.isInteger(cfg.mixLim) ? cfg.mixLim : 1));
  const mixBy = cfg.mixBy || 'qual';
  const mixAud = cfg.mixAud || 'audio';
  const mixScopeRaw = cfg.mixScope === 'custom' ? 'custom' : 'all';
  const mixLangsInit = Array.isArray(cfg.mixLangs) ? cfg.mixLangs.slice() : [];
  const mixQualScope = cfg.mixQualScope === 'custom' ? 'custom' : 'all';
  const mixQualsInit = Array.isArray(cfg.mixQuals) && cfg.mixQuals.length ? cfg.mixQuals.slice() : [];
  const isMixLangsTooFew = (arr) => (
    mixMode !== 'hub'
      ? arr.length < 2
      : (arr.length < 2 && (arr.length === 0 || arr[0] === 'en'))
  );
  const customMixLangsInit = mixLangsInit.filter(c => selectedArr.includes(c));
  const mixScope = (mixScopeRaw === 'custom' && isMixLangsTooFew(customMixLangsInit) && !isMixLangsTooFew(selectedArr))
    ? 'all'
    : mixScopeRaw;
  const activeMixLangsInit = mixScope === 'custom' ? customMixLangsInit : selectedArr;
  const mixSingleLang = Boolean(cfg.mixOn) && isMixLangsTooFew(activeMixLangsInit);
  const effectiveMixOn = Boolean(cfg.mixOn) && !mixSingleLang;
  const mixOn = effectiveMixOn ? 'checked' : '';
  const mixSyncOn = cfg.mixSync !== false ? 'checked' : '';
  const mixP2pOn = cfg.mixP2pEqual ? 'checked' : '';
  const torModeForMix = (cfg.torMode === 'hub' || cfg.torMode === 'inline') ? cfg.torMode : 'both';
  const mixTorInit = typeof cfg.mixTor === 'boolean' ? cfg.mixTor : (torModeForMix !== 'hub');
  const mixTorOn = mixTorInit ? 'checked' : '';
  const liveTvOn = cfg.liveTv !== false ? 'checked' : '';
  const ltvAllInit = Boolean(cfg.ltvAll);
  const ktOn = cfg.kickTwitch !== false ? 'checked' : '';
  const ktAllInit = Boolean(cfg.ktAll);
  const ktPlatsInit = Array.isArray(cfg.ktPlats) ? cfg.ktPlats.slice() : [];
  const ktPlatDefs = [
    { key: 'Kick', label: 'Kick' },
    { key: 'Twitch', label: 'Twitch' }
  ];
  const ktPlatActiveSet = new Set(ktPlatsInit.length ? ktPlatsInit : ktPlatDefs.map(x => x.key));
  const ktPlatChipsHtml = ktPlatDefs.map(it =>
    '<label class="trcat-chip' + (ktPlatActiveSet.has(it.key) ? ' is-on' : '') + '">' +
      '<input class="sr" type="checkbox" data-ktplat="' + esc(it.key) + '"' + (ktPlatActiveSet.has(it.key) ? ' checked' : '') + ' />' +
      '<span>' + esc(it.label) + '</span>' +
    '</label>'
  ).join('');
  const torOn = cfg.torOn ? 'checked' : '';
  const torModeInit = (cfg.torMode === 'hub' || cfg.torMode === 'inline') ? cfg.torMode : 'both';
  const torMinSeed = Number.isInteger(cfg.torMinSeed) ? Math.max(0, Math.min(500, cfg.torMinSeed)) : 20;
  const torDebridInit = typeof cfg.torDebrid === 'string' ? cfg.torDebrid : '';
  const torDebridKeyInit = typeof cfg.torDebridKey === 'string' ? cfg.torDebridKey : '';
  const torOvInit = (cfg.torOv && typeof cfg.torOv === 'object') ? cfg.torOv : {};
  const offTorInit = Array.isArray(cfg.offTor) ? cfg.offTor.slice() : [];
  const torSources = (opts && Array.isArray(opts.torrentSources) && opts.torrentSources.length) ? opts.torrentSources : [];
  const liveTvIndex = (opts && opts.liveTvIndex) || { byLang: {}, playlistCounts: {} };
  const ltvCatsInit = Array.isArray(cfg.ltvCats) ? cfg.ltvCats.slice() : [];
  const offLtvInit = Array.isArray(cfg.offLtv) ? cfg.offLtv.slice() : [];
  const ltvCatDefs = [
    { key: 'National', label: tr('ltvCatNational'), i18n: 'ltvCatNational' },
    { key: 'News', label: tr('ltvCatNews'), i18n: 'ltvCatNews' },
    { key: 'Sports', label: tr('ltvCatSports'), i18n: 'ltvCatSports' },
    { key: 'Documentary', label: tr('ltvCatDoc'), i18n: 'ltvCatDoc' },
    { key: 'Kids', label: tr('ltvCatKids'), i18n: 'ltvCatKids' },
    { key: 'Music', label: tr('ltvCatMusic'), i18n: 'ltvCatMusic' },
    { key: 'Cinema', label: tr('ltvCatCinema'), i18n: 'ltvCatCinema' },
    { key: 'Entertainment', label: tr('ltvCatEnt'), i18n: 'ltvCatEnt' },
    { key: 'General', label: tr('ltvCatGeneral'), i18n: 'ltvCatGeneral' }
  ];
  const ltvCatActiveSet = new Set(ltvCatsInit.length ? ltvCatsInit : ltvCatDefs.map(x => x.key));
  const ltvCatChipsHtml = ltvCatDefs.map(it =>
    '<label class="trcat-chip' + (ltvCatActiveSet.has(it.key) ? ' is-on' : '') + '">' +
      '<input class="sr" type="checkbox" data-ltvcat="' + esc(it.key) + '"' + (ltvCatActiveSet.has(it.key) ? ' checked' : '') + ' />' +
      '<span data-i18n="' + it.i18n + '">' + esc(it.label) + '</span>' +
    '</label>'
  ).join('');
  const trCatOn = cfg.trCat !== false ? 'checked' : '';
  const dubOnlyOn = cfg.dubOnly ? 'checked' : '';
  const trCatListInit = Array.isArray(cfg.trCatList) ? cfg.trCatList.slice() : [];
  const trCatLangModeInit = (cfg.trCatLangs === 'all' || cfg.trCatLangs === 'custom') ? cfg.trCatLangs : 'single';
  const trCatLangInit = (typeof cfg.trCatLang === 'string' && catalog && catalog[cfg.trCatLang]) ? cfg.trCatLang : ((catalog && catalog[initUiLang]) ? initUiLang : (selectedArr[0] || 'tr'));
  const offCatInit = Array.isArray(cfg.offCat) ? cfg.offCat.slice() : [];
  const trCatMergeInit = Boolean(cfg.trCatMerge);
  const rpdbInit = typeof cfg.rpdb === 'string' ? cfg.rpdb.trim() : '';
  const noDvInit = Boolean(cfg.noDv);
  const noHdrInit = Boolean(cfg.noHdr);
  const noRemuxInit = Boolean(cfg.noRemux);
  const maxGbInit = Number(cfg.maxGb) > 0 ? Math.min(500, Math.round(Number(cfg.maxGb))) : 0;
  const trCatDefs = [
    { key: 'tr_trending', label: tr('catChipTrending'), i18n: 'catChipTrending' },
    { key: 'tr_new', label: tr('catChipNew'), i18n: 'catChipNew' },
    { key: 'tr_top', label: tr('catChipTop'), i18n: 'catChipTop' },
    { key: 'tr_watchnext', label: tr('catChipWatchNext'), i18n: 'catChipWatchNext' },
    { key: 'tr_netflix', label: 'Netflix' },
    { key: 'tr_disney', label: 'Disney+' },
    { key: 'tr_prime', label: 'Prime Video' },
    { key: 'tr_max', label: 'Max' },
    { key: 'tr_apple', label: 'Apple TV+' },
    { key: 'tr_local', label: tr('catChipLocal'), i18n: 'catChipLocal' }
  ];
  const trCatLangOptsHtml = catalogOrder.map(code =>
    '<option value="' + esc(code) + '"' + (code === trCatLangInit ? ' selected' : '') + '>' + esc((catalogNames[code] || code.toUpperCase()) + ' (' + code.toUpperCase() + ')') + '</option>'
  ).join('');
  const trCatDefaultKeys = ["tr_trending", "tr_new", "tr_top"];
  const validTrCatKeys = new Set(trCatDefs.map(x => x.key));
  const filteredTrCatInit = trCatListInit.filter(k => validTrCatKeys.has(k));
  const trCatActiveSet = new Set(filteredTrCatInit.length ? filteredTrCatInit : trCatDefaultKeys);
  const trCatChipsHtml = trCatDefs.map(it =>
    '<label class="trcat-chip' + (trCatActiveSet.has(it.key) ? ' is-on' : '') + '">' +
      '<input class="sr" type="checkbox" data-trcat="' + esc(it.key) + '"' + (trCatActiveSet.has(it.key) ? ' checked' : '') + ' />' +
      '<span' + (it.i18n ? ' data-i18n="' + it.i18n + '"' : '') + '>' + esc(it.label) + '</span>' +
    '</label>'
  ).join('');

  const perQualLimitCards = allQuals.map((q) => {
    const val = Number.isInteger(qlimMap[q.id]) ? qlimMap[q.id] : qlimAll;
    return '<div class="qlim-card" data-qcard="' + esc(q.id) + '">' +
      '<div class="qlim-top"><span class="qlim-name">' + esc(q.label) + '</span><span class="qlim-sub">' + esc(q.id) + '</span></div>' +
      '<div class="stepper">' +
        '<button type="button" class="step-btn" data-step="-1" data-target="qmap_' + esc(q.id) + '" data-i18n-aria="decrease" aria-label="' + esc(tr('decrease')) + '">-</button>' +
        '<input type="number" min="0" max="50" class="num-inp" id="qmap_' + esc(q.id) + '" data-qmap="' + esc(q.id) + '" value="' + esc(val) + '" />' +
        '<button type="button" class="step-btn" data-step="1" data-target="qmap_' + esc(q.id) + '" data-i18n-aria="increase" aria-label="' + esc(tr('increase')) + '">+</button>' +
      '</div>' +
    '</div>';
  }).join('\n');

  const opt = (val, cur, label, i18nKey) => '<option value="' + esc(val) + '"' + (val === cur ? ' selected' : '') + (i18nKey ? ' data-i18n="' + esc(i18nKey) + '"' : '') + '>' + esc(label) + '</option>';

  return '<!doctype html><html lang="' + esc(htmlLang) + '" dir="' + esc(htmlDir) + '" data-accent="amber"><head>' +
    '<meta charset="utf-8"/>' +
    '<meta name="viewport" content="width=device-width,initial-scale=1"/>' +
    '<meta name="color-scheme" content="light dark"/>' +
    '<title>Lanettirr</title>' +
    '<link rel="preconnect" href="https://fonts.googleapis.com"/>' +
    '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin/>' +
    '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Geist:wght@400;500&family=Inter:wght@400;500&display=swap"/>' +
    '<style>' +
    ':root{color-scheme:light;--background:#f7f7f8;--surface:#ffffff;--surface-muted:#f2f2f3;--surface-raised:#ffffff;--surface-active:#e8e8ea;--foreground:#111112;--text-secondary:#525256;--text-muted:#636368;--border:#e4e4e7;--border-subtle:#ededf0;--border-strong:#c8c8ce;--scrollbar-thumb:rgba(17,17,18,.18);--scrollbar-thumb-hover:rgba(17,17,18,.32);--scrollbar-thumb-active:rgba(17,17,18,.44);--accent:#f3ad20;--accent-hover:#e59d12;--accent-strong:#9c6300;--accent-border:#d9930e;--accent-subtle:rgba(243,173,32,.16);--accent-foreground:#20190d;--control-on:#eda11a;--control-glyph:#2a1c03;--control-track:#d4d4d8;--control-track-hover:#c4c4ca;--control-thumb:#ffffff;--control-thumb-on:#ffffff;--control-thumb-shadow:0 0 0 .5px rgba(0,0,0,.08),0 1px 2px rgba(0,0,0,.14),0 2px 5px rgba(0,0,0,.06);--focus-outline:rgba(156,99,0,.62);--success:#046c4e;--ok-soft:rgba(4,108,78,.10);--warning:#92400e;--warn-soft:rgba(146,64,14,.10);--danger:#b91c3c;--danger-soft:rgba(185,28,60,.10);--danger-chip-bg:rgba(185,28,60,.10);--danger-solid:#c81e3a;--danger-fg:#ffffff;--info:#0c5f8a;--info-soft:rgba(12,95,138,.10);--tone-violet:#5b41b8;--violet-soft:rgba(91,65,184,.10);--flag-ring:rgba(17,17,18,.14);--primary:var(--foreground);--font-display:"Geist","Inter",system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;--font-body:"Inter",system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;--font-mono:ui-monospace,SFMono-Regular,Consolas,Menlo,monospace;--text-xs:12px;--text-sm:13px;--text-field:14px;--text-base:15px;--text-lg:17px;--text-xl:20px;--text-2xl:22px;--text-3xl:28px;--tracking-display:-.03em;--tracking-body:-.01em;--leading-display:1.1;--leading-body:1.4;--radius-surface:20px;--radius-panel:16px;--radius-control:10px;--radius-item:8px;--radius-chip:8px;--radius-pill:9999px;--space-1:4px;--space-2:8px;--space-3:12px;--space-4:16px;--space-5:20px;--space-6:24px;--space-8:32px;--control-height-sm:32px;--control-height-md:36px;--control-height-lg:40px;--shadow-resting:none;--shadow-floating:0 18px 44px rgba(0,0,0,.12),0 2px 8px rgba(0,0,0,.06);--duration-instant:120ms;--duration-fast:160ms;--duration-standard:220ms;--ease-standard:cubic-bezier(.22,1,.36,1);--ease-enter:cubic-bezier(.16,1,.3,1);--ease-exit:cubic-bezier(.7,0,.84,0)}' +
    '@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){color-scheme:dark;--background:#0e0e10;--surface:#161618;--surface-muted:#1b1b1e;--surface-raised:#1e1e21;--surface-active:#252529;--foreground:#f4f4f5;--text-secondary:#b0b0b8;--text-muted:#9d9da7;--border:#28282d;--border-subtle:#212126;--border-strong:#3e3e46;--scrollbar-thumb:rgba(244,244,245,.18);--scrollbar-thumb-hover:rgba(244,244,245,.32);--scrollbar-thumb-active:rgba(244,244,245,.44);--accent:#ffcb62;--accent-hover:#ffe0a1;--accent-strong:#ffe0a1;--accent-border:rgba(255,203,98,.55);--accent-subtle:rgba(243,173,32,.18);--accent-foreground:#20190d;--control-on:#e8a52a;--control-glyph:#241803;--control-track:#34343b;--control-track-hover:#42424a;--control-thumb:#f4f4f5;--control-thumb-on:#ffffff;--control-thumb-shadow:0 0 0 .5px rgba(0,0,0,.32),0 1px 2px rgba(0,0,0,.38),0 2px 6px rgba(0,0,0,.22);--focus-outline:rgba(255,203,98,.68);--success:#52d99d;--ok-soft:rgba(82,217,157,.13);--warning:#f2be63;--warn-soft:rgba(242,190,99,.13);--danger:#fb8fa4;--danger-soft:rgba(251,143,164,.14);--danger-chip-bg:#2f1a20;--danger-solid:#c81e3a;--danger-fg:#ffffff;--info:#7ac7f2;--info-soft:rgba(122,199,242,.13);--tone-violet:#b3a4f7;--violet-soft:rgba(179,164,247,.13);--flag-ring:rgba(255,255,255,.15);--shadow-floating:0 24px 56px rgba(0,0,0,.48),0 4px 12px rgba(0,0,0,.28)}}' +
    'html[data-theme="dark"]{color-scheme:dark;--background:#0e0e10;--surface:#161618;--surface-muted:#1b1b1e;--surface-raised:#1e1e21;--surface-active:#252529;--foreground:#f4f4f5;--text-secondary:#b0b0b8;--text-muted:#9d9da7;--border:#28282d;--border-subtle:#212126;--border-strong:#3e3e46;--scrollbar-thumb:rgba(244,244,245,.18);--scrollbar-thumb-hover:rgba(244,244,245,.32);--scrollbar-thumb-active:rgba(244,244,245,.44);--accent:#ffcb62;--accent-hover:#ffe0a1;--accent-strong:#ffe0a1;--accent-border:rgba(255,203,98,.55);--accent-subtle:rgba(243,173,32,.18);--accent-foreground:#20190d;--control-on:#e8a52a;--control-glyph:#241803;--control-track:#34343b;--control-track-hover:#42424a;--control-thumb:#f4f4f5;--control-thumb-on:#ffffff;--control-thumb-shadow:0 0 0 .5px rgba(0,0,0,.32),0 1px 2px rgba(0,0,0,.38),0 2px 6px rgba(0,0,0,.22);--focus-outline:rgba(255,203,98,.68);--success:#52d99d;--ok-soft:rgba(82,217,157,.13);--warning:#f2be63;--warn-soft:rgba(242,190,99,.13);--danger:#fb8fa4;--danger-soft:rgba(251,143,164,.14);--danger-chip-bg:#2f1a20;--danger-solid:#c81e3a;--danger-fg:#ffffff;--info:#7ac7f2;--info-soft:rgba(122,199,242,.13);--tone-violet:#b3a4f7;--violet-soft:rgba(179,164,247,.13);--flag-ring:rgba(255,255,255,.15);--shadow-floating:0 24px 56px rgba(0,0,0,.48),0 4px 12px rgba(0,0,0,.28)}' +
    '@supports (color:oklch(50% 0 0)){:root{--background:oklch(97.6% .002 260);--surface:oklch(100% 0 0);--surface-muted:oklch(96.0% .002 260);--surface-raised:oklch(100% 0 0);--surface-active:oklch(93.0% .003 260);--foreground:oklch(17.5% .003 260);--text-secondary:oklch(44.0% .006 260);--text-muted:oklch(50.2% .006 260);--border:oklch(91.8% .004 260);--border-subtle:oklch(94.6% .003 260);--border-strong:oklch(83.2% .006 260);--accent:#f3ad20;--accent-hover:#e59d12;--accent-strong:#9c6300;--accent-border:#d9930e;--accent-subtle:rgba(243,173,32,.16);--accent-foreground:#20190d;--control-on:#eda11a;--control-glyph:#2a1c03;--control-track:oklch(86.8% .005 260);--control-track-hover:oklch(82.0% .006 260);--control-thumb:oklch(100% 0 0);--control-thumb-on:#ffffff;--focus-outline:rgba(156,99,0,.62);--success:oklch(47% .105 164);--ok-soft:oklch(47% .105 164 / .10);--warning:oklch(48% .12 58);--warn-soft:oklch(48% .12 58 / .10);--danger:oklch(49% .18 14);--danger-soft:oklch(49% .18 14 / .10);--danger-chip-bg:oklch(49% .18 14 / .10);--danger-solid:oklch(52% .19 16);--danger-fg:oklch(100% 0 0);--info:oklch(47% .105 238);--info-soft:oklch(47% .105 238 / .10);--tone-violet:oklch(48% .165 288);--violet-soft:oklch(48% .165 288 / .10)}}' +
    '@supports (color:oklch(50% 0 0)){@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){--background:oklch(16.0% .003 260);--surface:oklch(20.0% .003 260);--surface-muted:oklch(22.2% .004 260);--surface-raised:oklch(23.6% .004 260);--surface-active:oklch(26.5% .004 260);--foreground:oklch(96.6% .002 260);--text-secondary:oklch(75.8% .008 260);--text-muted:oklch(69.8% .008 260);--border:oklch(27.8% .006 260);--border-subtle:oklch(24.6% .005 260);--border-strong:oklch(36.8% .009 260);--accent:#ffcb62;--accent-hover:#ffe0a1;--accent-strong:#ffe0a1;--accent-border:rgba(255,203,98,.55);--accent-subtle:rgba(243,173,32,.18);--accent-foreground:#20190d;--control-on:#e8a52a;--control-glyph:#241803;--control-track:oklch(32.8% .008 260);--control-track-hover:oklch(38.0% .009 260);--control-thumb:oklch(96.6% .002 260);--control-thumb-on:#ffffff;--focus-outline:rgba(255,203,98,.68);--success:oklch(79% .14 162);--ok-soft:oklch(79% .14 162 / .13);--warning:oklch(83% .12 78);--warn-soft:oklch(83% .12 78 / .13);--danger:oklch(78% .145 12);--danger-soft:oklch(78% .145 12 / .14);--danger-chip-bg:oklch(24% .045 12);--danger-solid:oklch(52% .19 16);--danger-fg:oklch(100% 0 0);--info:oklch(80% .095 236);--info-soft:oklch(80% .095 236 / .13);--tone-violet:oklch(75% .125 290);--violet-soft:oklch(75% .125 290 / .13)}}html[data-theme="dark"]{--background:oklch(16.0% .003 260);--surface:oklch(20.0% .003 260);--surface-muted:oklch(22.2% .004 260);--surface-raised:oklch(23.6% .004 260);--surface-active:oklch(26.5% .004 260);--foreground:oklch(96.6% .002 260);--text-secondary:oklch(75.8% .008 260);--text-muted:oklch(69.8% .008 260);--border:oklch(27.8% .006 260);--border-subtle:oklch(24.6% .005 260);--border-strong:oklch(36.8% .009 260);--accent:#ffcb62;--accent-hover:#ffe0a1;--accent-strong:#ffe0a1;--accent-border:rgba(255,203,98,.55);--accent-subtle:rgba(243,173,32,.18);--accent-foreground:#20190d;--control-on:#e8a52a;--control-glyph:#241803;--control-track:oklch(32.8% .008 260);--control-track-hover:oklch(38.0% .009 260);--control-thumb:oklch(96.6% .002 260);--control-thumb-on:#ffffff;--focus-outline:rgba(255,203,98,.68);--success:oklch(79% .14 162);--ok-soft:oklch(79% .14 162 / .13);--warning:oklch(83% .12 78);--warn-soft:oklch(83% .12 78 / .13);--danger:oklch(78% .145 12);--danger-soft:oklch(78% .145 12 / .14);--danger-chip-bg:oklch(24% .045 12);--danger-solid:oklch(52% .19 16);--danger-fg:oklch(100% 0 0);--info:oklch(80% .095 236);--info-soft:oklch(80% .095 236 / .13);--tone-violet:oklch(75% .125 290);--violet-soft:oklch(75% .125 290 / .13)}}' +
    '*,*::before,*::after{box-sizing:border-box}' +
    'html{margin:0;padding:0;background:var(--background);color:var(--foreground);scroll-behavior:smooth;-webkit-text-size-adjust:100%}' +
    'body{margin:0;padding:0;min-height:100vh;background:var(--background);color:var(--foreground);font-family:var(--font-body);font-size:var(--text-sm);font-weight:400;line-height:var(--leading-body);letter-spacing:var(--tracking-body);-webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility}' +
    '::-webkit-scrollbar{width:8px;height:8px}' +
    'html::-webkit-scrollbar{width:10px;height:10px}' +
    '::-webkit-scrollbar-track{background:transparent}' +
    '::-webkit-scrollbar-thumb{background-color:var(--scrollbar-thumb);border:2px solid transparent;background-clip:content-box;border-radius:var(--radius-pill)}' +
    '::-webkit-scrollbar-thumb:hover{background-color:var(--scrollbar-thumb-hover)}' +
    '::-webkit-scrollbar-thumb:active{background-color:var(--scrollbar-thumb-active)}' +
    '::-webkit-scrollbar-button{display:none;width:0;height:0}' +
    '::-webkit-scrollbar-corner{background:transparent}' +
    '@supports not selector(::-webkit-scrollbar){*{scrollbar-width:thin;scrollbar-color:var(--scrollbar-thumb) transparent}}' +
    'h1,h2,h3,p,figure{margin:0}' +
    'strong,b{font-weight:500}' +
    'code{font-family:var(--font-mono)}' +
    'button,input,select,textarea{font:inherit;color:inherit}' +
    'button{cursor:pointer}' +
    'button:disabled,input:disabled,select:disabled{opacity:.48;cursor:not-allowed}' +
    '.arc-select-native:disabled{opacity:0}' +
    'a{color:inherit}' +
    '.hidden{display:none!important}' +
    '.sr{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}' +
    '.req-star{color:var(--danger);font-weight:500}' +
    'input:focus,textarea:focus,select:focus{outline:none}' +
    'a:focus{outline:2px solid var(--focus-outline);outline-offset:2px}' +
    'button:focus{outline:2px solid var(--focus-outline);outline-offset:2px}' +
    'summary:focus{outline:2px solid var(--focus-outline);outline-offset:2px}' +
    '[tabindex]:focus{outline:2px solid var(--focus-outline);outline-offset:2px}' +
    '.sr:focus+.switch-track{outline:2px solid var(--focus-outline);outline-offset:2px}' +
    'a:focus:not(:focus-visible){outline:none}' +
    'button:focus:not(:focus-visible){outline:none}' +
    'summary:focus:not(:focus-visible){outline:none}' +
    '[tabindex]:focus:not(:focus-visible){outline:none}' +
    '.sr:focus:not(:focus-visible)+.switch-track{outline:none}' +
    'a:focus-visible{outline:2px solid var(--focus-outline);outline-offset:2px}' +
    'button:focus-visible{outline:2px solid var(--focus-outline);outline-offset:2px}' +
    'summary:focus-visible{outline:2px solid var(--focus-outline);outline-offset:2px}' +
    '[tabindex]:focus-visible{outline:2px solid var(--focus-outline);outline-offset:2px}' +
    '.sr:focus-visible+.switch-track{outline:2px solid var(--focus-outline);outline-offset:2px}' +
    '.lang-item:focus-within{border-color:var(--foreground)}' +
    '.qual-item:focus-within{border-color:var(--foreground)}' +
    '.trcat-chip:focus-within{outline:2px solid var(--focus-outline);outline-offset:2px}' +
    '.tor-qchip:focus-within{outline:2px solid var(--focus-outline);outline-offset:2px}' +
    '.app{min-height:100vh;display:flex;flex-direction:column;overflow-x:hidden;overflow-x:clip}' +
    '.topnav{position:sticky;top:0;z-index:60;background:var(--background);border-bottom:1px solid var(--border);-webkit-backdrop-filter:blur(12px);backdrop-filter:blur(12px)}' +
    '@supports (background:color-mix(in srgb,red 50%,transparent)){.topnav{background:color-mix(in srgb,var(--background) 88%,transparent)}}' +
    '.topnav-in{max-width:1200px;width:100%;min-height:52px;margin:0 auto;padding:6px clamp(16px,4vw,32px);display:flex;align-items:center;justify-content:space-between;gap:16px}' +
    '.topnav-brand{display:flex;align-items:center;gap:12px;min-width:0;flex-shrink:0}' +
    '.topnav-home{display:inline-flex;align-items:center;gap:10px;text-decoration:none;border-radius:var(--radius-item);flex-shrink:0}' +
    '.brand-logo{display:block;width:38px;height:38px;border-radius:10px;object-fit:cover;border:1px solid var(--border);flex-shrink:0}' +
    '.side-name{font-family:var(--font-body);font-size:19px;font-weight:500;letter-spacing:-.02em;color:var(--foreground);white-space:nowrap}' +
    '.topnav-social{display:inline-flex;align-items:center;gap:2px;padding-left:12px;border-left:1px solid var(--border)}' +
    '.hdr-github,.hdr-discord,.hdr-telegram{display:inline-flex;align-items:center;justify-content:center;width:36px;height:36px;border-radius:var(--radius-item);text-decoration:none;transition:opacity var(--duration-instant) var(--ease-standard),background-color var(--duration-instant) var(--ease-standard)}.hdr-github svg,.hdr-discord svg,.hdr-telegram svg{width:22px;height:22px;display:block}' +
    '.hdr-github{color:var(--foreground)}' +
    '.hdr-discord{color:#5865F2}' +
    '.hdr-telegram{color:#26A5E4}' +
    '.hdr-github:hover,.hdr-discord:hover,.hdr-telegram:hover{background:var(--surface-muted);opacity:.9}' +
    '.apk-ctrls{display:none;align-items:center;gap:6px;margin-left:4px}' +
    '.apk-ctrls.is-on,.apk-ctrls.is-show{display:inline-flex}' +
    '.apk-pill{display:inline-flex;align-items:center;gap:5px;height:28px;padding:0 10px;border-radius:var(--radius-pill);border:1px solid var(--border);background:var(--surface);color:var(--text-secondary);font-size:var(--text-xs);font-weight:500;font-variant-numeric:tabular-nums;white-space:nowrap;transition:background-color var(--duration-instant) var(--ease-standard),border-color var(--duration-instant) var(--ease-standard)}' +
    '.apk-pill:hover{background:var(--surface-muted);border-color:var(--border-strong);color:var(--foreground)}' +
    '.apk-pill-stat{background:var(--ok-soft);border-color:transparent;color:var(--success);cursor:default}' +
    '.apk-pill-stat:hover{background:var(--ok-soft);border-color:transparent;color:var(--success)}' +
    '.apk-pill-warn{background:var(--warn-soft);border-color:transparent;color:var(--warning)}' +
    '.apk-pill-stop{background:var(--danger-soft);border-color:transparent;color:var(--danger)}' +
    '.apk-dot{width:6px;height:6px;border-radius:50%;background:currentColor;flex-shrink:0}' +
    '.topnav-nav{display:inline-flex;align-items:center;gap:2px;padding:3px;border-radius:12px;background:var(--surface-muted);border:1px solid var(--border);min-width:0;max-width:100%}' +
    '.nav-item{display:inline-flex;align-items:center;gap:7px;height:32px;padding:0 12px;border-radius:9px;border:1px solid transparent;text-decoration:none;font-size:var(--text-sm);font-weight:500;color:var(--text-secondary);white-space:nowrap;transition:background-color var(--duration-fast) var(--ease-standard),color var(--duration-fast) var(--ease-standard),border-color var(--duration-fast) var(--ease-standard)}' +
    '.nav-item:hover{color:var(--foreground);background:var(--surface-active)}' +
    '.nav-item.is-active{background:var(--surface);border-color:var(--border);color:var(--foreground)}' +
    '.nav-item.is-active .nav-ico{color:var(--accent-strong)}' +
    '.nav-ico{display:inline-flex;align-items:center;justify-content:center;width:15px;height:15px;flex-shrink:0}' +
    '.nav-ico svg{width:15px;height:15px;display:block}' +
    '.nav-label{line-height:1}' +
    '.nav-inst{display:inline-flex}' +
    '.shell{max-width:1200px;width:100%;margin:0 auto;padding:14px clamp(16px,4vw,32px) 48px;flex:1 0 auto;min-width:0;overflow-x:hidden;overflow-x:clip}' +
    '.tv-remote-bar{display:none;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;padding:12px 16px;margin-bottom:16px;border-radius:var(--radius-control);background:var(--info-soft);border:1px solid var(--border);color:var(--foreground);font-size:var(--text-sm)}' +
    '.tv-remote-bar.is-show{display:flex}' +
    '.tv-remote-bar code{padding:2px 6px;border-radius:6px;background:var(--surface);border:1px solid var(--border);font-size:var(--text-xs);color:var(--foreground)}' +
    '.hdr{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px 14px;margin-bottom:14px}' +
    '.pane-title{font-family:var(--font-display);font-size:var(--text-3xl);font-weight:500;letter-spacing:var(--tracking-display);line-height:var(--leading-display);color:var(--foreground);min-width:0}' +
    '.hdr-right{display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin-inline-start:auto;min-width:0}' +
    '.hdr-ctrls{display:inline-flex;align-items:center;gap:8px;min-width:0}' +
    '.ui-lang-wrap{display:inline-flex;align-items:center;min-width:0}' +
    '.ui-lang-sel{height:36px;padding:0 10px;border-radius:var(--radius-control);border:1px solid var(--border);background:var(--surface);color:var(--foreground);font-size:var(--text-sm)}' +
    '.hdr-install{display:none;align-items:center;gap:6px;height:36px;padding:0 12px;border-radius:var(--radius-control);border:1px solid var(--border);background:var(--surface);color:var(--foreground);font-size:var(--text-sm);font-weight:500;text-decoration:none;white-space:nowrap;transition:background-color var(--duration-instant) var(--ease-standard),border-color var(--duration-instant) var(--ease-standard)}' +
    '.hdr-install:hover{background:var(--surface-muted);border-color:var(--border-strong)}' +
    '.hdr-install svg{width:15px;height:15px;flex-shrink:0}' +
    '.icon-btn{display:inline-flex;align-items:center;justify-content:center;width:36px;height:36px;padding:0;border-radius:var(--radius-control);border:1px solid var(--border);background:var(--surface);color:var(--text-secondary);flex-shrink:0;transition:background-color var(--duration-instant) var(--ease-standard),border-color var(--duration-instant) var(--ease-standard),color var(--duration-instant) var(--ease-standard)}' +
    '.icon-btn:hover{background:var(--surface-muted);border-color:var(--border-strong);color:var(--foreground)}' +
    '.icon-btn svg{width:17px;height:17px;display:block}' +
    '.upd-bar{display:flex;flex-direction:column;justify-content:center;gap:6px;min-height:36px;padding:0 8px 0 12px;border-radius:var(--radius-control);border:1px solid var(--border);background:var(--surface);color:var(--text-secondary);font-size:var(--text-xs);max-width:100%}' +
    '.upd-bar.is-avail,.upd-bar.is-busy,.upd-bar.is-err{padding:8px 12px;height:auto}' +
    '.upd-bar.is-avail{border-color:var(--border-strong)}' +
    '.upd-bar.is-err{border-color:var(--danger);background:var(--danger-soft)}' +
    '.upd-top{display:flex;align-items:center;justify-content:space-between;gap:10px;min-width:0}' +
    '.upd-left{display:inline-flex;align-items:center;gap:7px;min-width:0}' +
    '.upd-dot{width:7px;height:7px;border-radius:50%;background:var(--text-muted);flex-shrink:0}' +
    '.upd-bar.is-ok .upd-dot{background:var(--success)}' +
    '.upd-bar.is-avail .upd-dot{background:var(--info)}' +
    '.upd-bar.is-busy .upd-dot{background:var(--warning)}' +
    '.upd-bar.is-err .upd-dot{background:var(--danger)}' +
    '.upd-msg{font-size:var(--text-sm);font-variant-numeric:tabular-nums;color:var(--text-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
    '.upd-bar.is-err .upd-msg{color:var(--danger)}' +
    '.upd-act{display:inline-flex;align-items:center;gap:8px;flex-shrink:0}' +
    '.upd-pct{font-size:var(--text-xs);font-weight:500;font-variant-numeric:tabular-nums;color:var(--foreground)}' +
    '.upd-auto{display:inline-flex;align-items:center;gap:6px;cursor:pointer;font-size:var(--text-xs);color:var(--text-secondary);white-space:nowrap;user-select:none}' +
    '.upd-auto .switch-track{width:32px;height:18px}' +
    '.upd-auto .switch-thumb{width:12px;height:12px}' +
    '.upd-auto input:checked+.switch-track{background:var(--control-on)}' +
    '.upd-auto input:checked+.switch-track .switch-thumb{transform:translateX(14px);background:var(--control-thumb-on)}' +
    '.upd-bar .link-btn{display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;padding:0;border-radius:var(--radius-pill);border:0;background:transparent;color:var(--text-secondary);flex-shrink:0}' +
    '.upd-bar .link-btn:hover:not(:disabled){background:var(--surface-muted);color:var(--foreground)}' +
    '.upd-bar .link-btn svg{width:14px;height:14px;display:block}' +
    '.upd-btn{display:inline-flex;align-items:center;justify-content:center;height:28px;padding:0 10px;border-radius:var(--radius-item);font-size:var(--text-xs);font-weight:500;text-decoration:none;white-space:nowrap;border:1px solid var(--border);background:var(--surface);color:var(--foreground);transition:background-color var(--duration-instant) var(--ease-standard),border-color var(--duration-instant) var(--ease-standard)}' +
    '.upd-btn-primary{background:var(--accent);border-color:var(--accent);color:var(--accent-foreground)}' +
    '.upd-btn-primary:hover{background:var(--accent-hover);border-color:var(--accent-hover)}' +
    '.upd-btn-ghost:hover{background:var(--surface-muted);border-color:var(--border-strong)}' +
    '.upd-track{width:100%;height:4px;border-radius:var(--radius-pill);background:var(--surface-muted);overflow:hidden}' +
    '.upd-fill{height:100%;width:0;border-radius:var(--radius-pill);background:var(--accent);transition:width var(--duration-standard) var(--ease-standard)}' +
    '.notif-btn{position:relative}' +
    '.notif-badge{position:absolute;top:-5px;right:-5px;min-width:18px;height:18px;padding:0 5px;border-radius:var(--radius-pill);background:var(--danger-solid);color:var(--danger-fg);font-size:12px;font-weight:500;font-variant-numeric:tabular-nums;line-height:18px;text-align:center;box-shadow:0 0 0 2px var(--background);pointer-events:none}' +
    '.notif-pill-inline{display:inline-flex;align-items:center;justify-content:center;min-width:20px;height:20px;padding:0 6px;margin-left:8px;border-radius:var(--radius-pill);background:var(--danger-solid);color:var(--danger-fg);font-size:var(--text-xs);font-weight:500;font-variant-numeric:tabular-nums;vertical-align:middle}' +
    '.notif-banner{display:none;align-items:center;justify-content:space-between;gap:12px;padding:12px 16px;margin-bottom:20px;border-radius:var(--radius-panel);background:var(--surface);border:1px solid var(--border);border-left:2px solid var(--info)}' +
    '.notif-banner{touch-action:pan-y;transition:opacity var(--duration-fast) var(--ease-exit),transform var(--duration-fast) var(--ease-exit)}.notif-banner.is-dragging{transition:none}.notif-banner.is-show{display:flex}' +
    '.notif-banner.is-warning{border-left-color:var(--warning);background:var(--warn-soft)}' +
    '.notif-banner.is-success{border-left-color:var(--success);background:var(--ok-soft)}' +
    '.notif-banner-main{display:flex;align-items:center;gap:10px;min-width:0;flex:1 1 auto;cursor:pointer;border-radius:6px}' +
    '.notif-banner-ico{width:18px;height:18px;flex-shrink:0;color:var(--info)}' +
    '.notif-banner.is-warning .notif-banner-ico{color:var(--warning)}' +
    '.notif-banner.is-success .notif-banner-ico{color:var(--success)}' +
    '.notif-banner-txt{font-size:var(--text-sm);color:var(--foreground);line-height:1.4;min-width:0;overflow:hidden;text-overflow:ellipsis}' +
    '.notif-banner-act{display:inline-flex;align-items:center;gap:6px;flex-shrink:0}' +
    '.notif-banner-btn{height:30px;padding:0 12px;border-radius:var(--radius-item);border:1px solid var(--border);background:var(--surface);color:var(--foreground);font-size:var(--text-xs);font-weight:500;white-space:nowrap}' +
    '.notif-banner-btn:hover{background:var(--surface-muted);border-color:var(--border-strong)}' +
    '.notif-banner-x{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;border-radius:var(--radius-item);border:1px solid transparent;background:transparent;color:var(--text-secondary);font-size:18px;line-height:1}' +
    '.notif-banner-x:hover{background:var(--surface-muted);color:var(--foreground)}' +
    '.notif-toolbar{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}' +
    '.notif-list{display:flex;flex-direction:column;gap:8px;max-height:52vh;overflow-y:auto}' +
    '.notif-item{padding:12px 14px;border-radius:12px;border:1px solid var(--border);background:var(--surface);display:flex;flex-direction:column;gap:6px}' +
    '.notif-item.is-unread{border-color:var(--border-strong);background:var(--surface-muted)}' +
    '.notif-item.is-read{opacity:.84}' +
    '.notif-item.is-warning{border-left:2px solid var(--warning)}' +
    '.notif-item.is-success{border-left:2px solid var(--success)}' +
    '.notif-item-top{display:flex;align-items:flex-start;justify-content:space-between;gap:10px}' +
    '.notif-item-title{font-size:var(--text-field);font-weight:500;color:var(--foreground);line-height:1.35}' +
    '.notif-item-date{font-size:var(--text-xs);color:var(--text-muted);font-variant-numeric:tabular-nums;white-space:nowrap;flex-shrink:0}' +
    '.notif-item-msg{font-size:var(--text-sm);color:var(--text-secondary);line-height:1.45;white-space:pre-line;word-break:break-word}' +
    '.notif-item-foot{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;padding-top:4px}' +
    '.notif-chips{display:inline-flex;align-items:center;flex-wrap:wrap;gap:6px}' +
    '.notif-chip{display:inline-flex;align-items:center;height:22px;padding:0 8px;border-radius:6px;background:var(--surface-muted);color:var(--text-secondary);font-size:var(--text-xs);font-weight:500}' +
    '.notif-chip.is-new{background:var(--info-soft);color:var(--info)}' +
    '.notif-chip.is-warning{background:var(--warn-soft);color:var(--warning)}' +
    '.notif-chip.is-success{background:var(--ok-soft);color:var(--success)}' +
    '.notif-item-acts{display:inline-flex;align-items:center;gap:6px}' +
    '.notif-mini-btn{display:inline-flex;align-items:center;justify-content:center;height:28px;padding:0 10px;border-radius:var(--radius-item);border:1px solid var(--border);background:var(--surface);color:var(--foreground);font-size:var(--text-xs);font-weight:500;text-decoration:none;white-space:nowrap}' +
    '.notif-mini-btn:hover{background:var(--surface-muted);border-color:var(--border-strong)}' +
    '.notif-mini-btn.is-primary{background:var(--accent);border-color:var(--accent);color:var(--accent-foreground)}' +
    '.notif-mini-btn.is-primary:hover{background:var(--accent-hover);border-color:var(--accent-hover)}' +
    '.notif-empty{padding:20px 12px;text-align:center;color:var(--text-muted);font-size:var(--text-sm)}' +
    '.notif-pop{position:fixed;z-index:210;width:360px;max-width:calc(100vw - 24px);border-radius:14px;border:1px solid var(--border);background:var(--surface-raised);box-shadow:var(--shadow-floating);overflow:hidden;display:flex;flex-direction:column}' +
    '.notif-pop-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px 12px;border-bottom:1px solid var(--border-subtle)}' +
    '.notif-pop-title-row{display:inline-flex;align-items:center;gap:7px;min-width:0;color:var(--foreground)}' +
    '.notif-pop-title{font-size:var(--text-sm);font-weight:500;color:var(--foreground);margin:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
    '.notif-pop-acts{display:inline-flex;align-items:center;gap:4px;flex-shrink:0}' +
    '.notif-pop-x{display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;padding:0;border:0;border-radius:7px;background:transparent;color:var(--text-muted);font-size:17px;line-height:1;cursor:pointer}' +
    '.notif-pop-x:hover{background:var(--surface-muted);color:var(--foreground)}' +
    '.notif-pop-body{padding:8px 10px 10px;display:flex;flex-direction:column;gap:8px;max-height:min(380px,62vh);overflow-y:auto}' +
    '.arc-toasts{position:fixed;top:calc(var(--topnav-h,56px) + 12px);right:20px;z-index:260;display:flex;flex-direction:column;gap:8px;width:min(360px,calc(100vw - 24px));pointer-events:none}' +
    '.arc-toast{pointer-events:auto;touch-action:pan-y;user-select:none;-webkit-user-select:none;display:flex;align-items:center;gap:10px;padding:10px 12px;border-radius:14px;border:1px solid var(--border);background:var(--surface-raised);box-shadow:var(--shadow-floating);color:var(--foreground);font-size:var(--text-sm);line-height:1.35;opacity:0;transform:translateY(10px);transition:opacity var(--duration-standard) var(--ease-enter),transform var(--duration-standard) var(--ease-enter)}.arc-toast.is-dragging{transition:none}' +
    '.arc-toast.is-show{opacity:1;transform:translateY(0)}' +
    '.arc-toast.is-out{opacity:0;transform:translateY(-6px);transition:opacity var(--duration-fast) var(--ease-exit),transform var(--duration-fast) var(--ease-exit)}' +
    '.arc-toast.is-err{border-color:var(--danger)}.arc-toast.is-red{background:var(--danger-solid);border-color:var(--danger-solid);color:var(--danger-fg)}.arc-toast.is-red .arc-toast-ico{background:rgba(255,255,255,.18);color:var(--danger-fg)}.arc-toast.is-red .arc-toast-x{color:rgba(255,255,255,.82)}.arc-toast.is-red .arc-toast-x:hover{background:rgba(255,255,255,.16);color:var(--danger-fg)}' +
    '.arc-toast-ico{width:24px;height:24px;padding:4px;border-radius:9999px;flex-shrink:0;background:var(--info-soft);color:var(--info)}' +
    '.arc-toast.is-ok .arc-toast-ico{background:var(--ok-soft);color:var(--success)}' +
    '.arc-toast.is-err .arc-toast-ico{background:var(--danger-soft);color:var(--danger)}' +
    '.arc-toast-msg{flex:1 1 auto;min-width:0;word-break:break-word}' +
    '.arc-toast-x{display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;padding:0;margin:0 -2px 0 0;border:0;border-radius:8px;background:transparent;color:var(--text-muted);font-size:16px;line-height:1;flex-shrink:0;cursor:pointer}' +
    '.arc-toast-x:hover{background:var(--surface-muted);color:var(--foreground)}' +
    '.layout{display:grid;grid-template-columns:1fr;gap:18px;align-items:start;min-width:0;overflow-x:hidden;overflow-x:clip}' +
    '.col-main{display:flex;flex-direction:column;gap:16px;min-width:0;overflow-x:hidden;overflow-x:clip}' +
    '.col-side{display:none;flex-direction:column;gap:16px;min-width:0}' +
    '.app[data-pane="kurulum"] .col-side{display:flex}' +
    '.app[data-pane="kurulum"] .col-main{display:none}' +
    '.pane{display:none;flex-direction:column;gap:16px;min-width:0;overflow-x:hidden;overflow-x:clip}' +
    '.pane.is-active{display:flex}' +
    '#pane-siralama{gap:20px}' +
    '.settings-jump{position:sticky;top:var(--topnav-h,56px);z-index:30;display:flex;align-items:center;gap:4px;overflow-x:auto;overflow-y:hidden;scrollbar-width:none;-webkit-overflow-scrolling:touch;background:var(--background);border-bottom:1px solid var(--border);margin:-4px 0 4px;padding:0 2px}' +
    '@supports (background:color-mix(in srgb,red 50%,transparent)){.settings-jump{background:color-mix(in srgb,var(--background) 92%,transparent);-webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px)}}' +
    '.settings-jump::-webkit-scrollbar{display:none}' +
    '.settings-jump a{display:inline-flex;align-items:center;gap:6px;height:40px;padding:0 12px;border-bottom:2px solid transparent;text-decoration:none;font-size:var(--text-sm);font-weight:500;color:var(--text-secondary);white-space:nowrap;flex-shrink:0;transition:color var(--duration-instant) var(--ease-standard),border-color var(--duration-instant) var(--ease-standard)}' +
    '.settings-jump a svg{width:14px;height:14px;flex-shrink:0;opacity:.75}' +
    '.settings-jump a:hover{color:var(--foreground)}' +
    '.settings-jump a.is-active{color:var(--foreground);border-bottom-color:var(--accent)}' +
    '.settings-jump a.is-active svg{opacity:1;color:var(--accent-strong)}' +
    '.panel{background:var(--surface);border:1px solid var(--border);border-radius:var(--radius-surface);box-shadow:var(--shadow-resting);overflow:hidden;min-width:0;scroll-margin-top:calc(var(--topnav-h,56px) + 56px)}' +
    '.panel-head{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:12px;padding:15px 20px;border-bottom:1px solid var(--border);background:transparent}' +
    '.panel-title-wrap{display:inline-flex;align-items:center;gap:10px;min-width:0}' +
    '.panel-ico{width:18px;height:18px;flex-shrink:0;color:var(--text-secondary)}' +
    '.panel-title{font-size:var(--text-base);font-weight:500;color:var(--foreground);letter-spacing:-.015em}' +
    '.panel-actions{display:inline-flex;align-items:center;flex-wrap:wrap;gap:6px;min-width:0}' +
    '.panel-body{padding:16px 20px;min-width:0}' +
    '.count{display:inline-flex;align-items:center;height:28px;padding:0 10px;border-radius:var(--radius-pill);background:var(--surface-muted);color:var(--text-secondary);font-size:var(--text-xs);font-weight:500;font-variant-numeric:tabular-nums}' +
    '.opt-stack,.setting-stack{display:flex;flex-direction:column;gap:10px}' +
    '.setting-block{padding:12px 14px;border:1px solid var(--border);border-radius:12px;background:var(--surface-muted);display:flex;flex-direction:column;gap:12px}' +
    '.mix-group{display:flex;flex-direction:column;background:var(--surface-muted);border:1px solid var(--border);border-radius:12px;margin:0;padding:10px 14px}' +
    '.mix-row{display:flex;align-items:center;justify-content:space-between;gap:16px;min-height:46px;padding:10px 0}' +
    '.mix-group>.mix-row:first-child{padding-top:2px}' +
    '.mix-group>.mix-row:last-child{padding-bottom:2px}' +
    'label.mix-row,label.mix-info,label.switch-wrap,label.lan-switch{cursor:pointer}' +
    '.mix-row-sep{border-top:1px solid var(--border)}' +
    '.mix-row-col{display:flex;flex-direction:column;gap:10px;padding:10px 0;border-top:1px solid var(--border)}' +
    '.mix-group>.mix-row-col:first-child{border-top:0;padding-top:2px}' +
    '.mix-group>.mix-row-col:last-child{padding-bottom:2px}' +
    '#hubOrderBox{border-top:0;padding-top:4px;padding-bottom:2px}' +
    '.mix-row-top{display:flex;align-items:center;justify-content:space-between;flex-wrap:nowrap;gap:16px}' +
    '.mix-info,.lim-info{display:flex;flex-direction:column;gap:3px;min-width:0;flex:1 1 auto}' +
    '.lim-title{font-size:var(--text-field);font-weight:500;color:var(--foreground);line-height:1.35}' +
    '.lim-hint{font-size:var(--text-sm);color:var(--text-secondary);line-height:1.4}' +
    '.mix-ctrl{display:flex;align-items:center;justify-content:flex-end;gap:8px;flex-shrink:0}' +
    '.mix-ctrl--select{min-width:190px}' +
    '.mix-ctrl--debrid{min-width:240px;flex-direction:column;align-items:flex-end;gap:6px}' +
    '.stop-head{display:flex;align-items:flex-start;justify-content:space-between;flex-wrap:wrap;gap:10px 16px}.stop-head .mix-info{flex:1 1 260px}.stop-time{display:flex;align-items:center;flex-wrap:wrap;gap:8px}.stop-grid:disabled .lim-hint{opacity:.48}.stop-grid{border:0;margin:0;padding:0;min-width:0;display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px}.stop-field{display:flex;flex-direction:column;gap:6px;min-width:0}.stop-field .arc-select,.stop-field .sel{width:100%}.stop-field .stepper{align-self:flex-start}' +
    '.lim-ctrls{display:flex;align-items:center;justify-content:flex-end;flex-wrap:wrap;gap:8px;flex-shrink:0}' +
    '.mix-head-text{display:flex;flex-direction:column;gap:2px;min-width:0}' +
    '.mix-head-sub{font-size:var(--text-xs);color:var(--text-secondary);line-height:1.35}' +
    '#sec-mix.is-mix-off .panel-head,#sec-tor-settings.is-mix-off .panel-head{border-bottom-color:transparent}' +
    '.mix-notice{padding:10px 12px;border-radius:var(--radius-control);border:1px solid var(--border-subtle);background:var(--surface-muted);color:var(--foreground);font-size:var(--text-sm);line-height:1.4}' +
    '.mix-notice.is-warn{background:var(--warn-soft);border-left:2px solid var(--warning);color:var(--foreground)}' +
    '.mix-prio-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;padding:12px 0 4px;border-top:1px solid var(--border)}' +
    '.mix-prio-col{display:flex;flex-direction:column;gap:8px;min-width:0}' +
    '.mod-row-ctrl{display:inline-flex;align-items:center;gap:10px;flex-shrink:0}' +
    '.mod-main{display:grid;grid-template-columns:minmax(0,1fr) auto;grid-gap:3px 16px;gap:3px 16px;align-items:center;align-content:center;min-height:46px;padding:10px 0}' +
    '.mix-row-col>.mod-main{padding:0;min-height:0}' +
    '.mix-group>.mod-main:first-child{padding-top:2px}' +
    '.mix-group>.mod-main:last-child{padding-bottom:2px}' +
    '.mod-title{grid-column:1;grid-row:1;align-self:end;cursor:pointer;min-width:0}' +
    '.mod-hint{grid-column:1;grid-row:2;align-self:start;cursor:pointer;min-width:0}' +
    '.mod-main>.mod-row-ctrl{grid-column:2;grid-row:1 / span 2;align-self:center}' +
    '.mod-cfg-link{display:inline-flex;align-items:center;gap:5px;height:30px;padding:0 10px;border-radius:var(--radius-item);border:1px solid var(--border);background:var(--surface);color:var(--text-secondary);font-size:var(--text-xs);font-weight:500;text-decoration:none;white-space:nowrap;transition:background-color var(--duration-instant) var(--ease-standard),border-color var(--duration-instant) var(--ease-standard),color var(--duration-instant) var(--ease-standard)}' +
    '.mod-cfg-link:hover{background:var(--surface-muted);border-color:var(--border-strong);color:var(--foreground)}' +
    '.mod-cfg-link svg{width:13px;height:13px;flex-shrink:0}' +
    '.btn{display:inline-flex;align-items:center;justify-content:center;gap:7px;height:var(--control-height-md);padding:0 14px;border-radius:var(--radius-control);border:1px solid var(--border);background:var(--surface);color:var(--foreground);font-size:var(--text-sm);font-weight:500;text-decoration:none;white-space:nowrap;box-shadow:none;transition:background-color var(--duration-instant) var(--ease-standard),border-color var(--duration-instant) var(--ease-standard),color var(--duration-instant) var(--ease-standard)}' +
    '.btn:hover:not(:disabled){background:var(--surface-muted);border-color:var(--border-strong)}' +
    '.btn:active:not(:disabled){background:var(--surface-active)}' +
    '.btn-primary{background:var(--accent);border-color:var(--accent);color:var(--accent-foreground)}' +
    '.btn-primary:hover:not(:disabled){background:var(--accent-hover);border-color:var(--accent-hover)}' +
    '.btn-flat,.btn-suggest{background:var(--surface);border-color:var(--border-strong);color:var(--foreground)}' +
    '.btn-flat:hover:not(:disabled),.btn-suggest:hover:not(:disabled){background:var(--surface-muted);border-color:var(--foreground)}' +
    '.modal-foot .btn-suggest{background:var(--accent);border-color:var(--accent);color:var(--accent-foreground)}' +
    '.modal-foot .btn-suggest:hover:not(:disabled){background:var(--accent-hover);border-color:var(--accent-hover)}' +
    '.btn-danger{background:var(--surface);border-color:var(--border);color:var(--danger)}' +
    '.btn-danger:hover:not(:disabled){background:var(--danger-soft);border-color:var(--danger);color:var(--danger)}' +
    '.modal-foot .btn-danger{background:var(--danger-solid);border-color:var(--danger-solid);color:var(--danger-fg)}' +
    '.modal-foot .btn-danger:hover:not(:disabled){opacity:.92;background:var(--danger-solid);border-color:var(--danger-solid);color:var(--danger-fg)}' +
    '.btn-info{background:var(--info-soft);border-color:transparent;color:var(--info)}' +
    '.btn-info:hover:not(:disabled){border-color:var(--info)}' +
    '.btn-danger-soft{background:var(--danger-soft);border-color:transparent;color:var(--danger)}' +
    '.btn-danger-soft:hover:not(:disabled){border-color:var(--danger)}' +
    '.btn-reset:hover:not(:disabled){background:var(--danger-soft);border-color:var(--danger);color:var(--danger)}' +
    '.btn-sm{height:32px;padding:0 11px;font-size:var(--text-xs);border-radius:var(--radius-item)}' +
    '.link-btn{display:inline-flex;align-items:center;justify-content:center;gap:5px;height:28px;padding:0 9px;border-radius:var(--radius-item);border:1px solid var(--border);background:var(--surface);color:var(--foreground);font-size:var(--text-xs);font-weight:500;line-height:1;white-space:nowrap;transition:background-color var(--duration-instant) var(--ease-standard),color var(--duration-instant) var(--ease-standard),border-color var(--duration-instant) var(--ease-standard)}' +
    '.link-btn:hover:not(:disabled){background:var(--surface-muted);border-color:var(--border-strong);color:var(--foreground)}' +
    '.link-btn.is-active{background:var(--accent-subtle);border-color:var(--accent-border);color:var(--foreground)}' +
    '.field-lbl{font-size:var(--text-sm);font-weight:500;color:var(--foreground)}' +
    '.sel,.cr-inp,.bl-inp,.rpdb-inp,.col-link-inp,.suggest-inp,.tor-sel,.tor-num-inp,.tor-txt-inp{height:var(--control-height-md);padding:0 12px;border-radius:var(--radius-control);border:1px solid var(--border-strong);background:var(--surface);color:var(--foreground);font-size:var(--text-field);min-width:0;transition:border-color var(--duration-instant) var(--ease-standard)}' +
    '.sel:focus,.cr-inp:focus,.bl-inp:focus,.rpdb-inp:focus,.col-link-inp:focus,.suggest-inp:focus,.tor-sel:focus,.tor-num-inp:focus,.tor-txt-inp:focus,.search-inp:focus,.src-search:focus,.bk-ta:focus,.bug-textarea:focus{border-color:var(--foreground)}' +
    '.cr-inp::placeholder,.bl-inp::placeholder,.rpdb-inp::placeholder,.suggest-inp::placeholder,.search-inp::placeholder,.src-search::placeholder,.bk-ta::placeholder,.bug-textarea::placeholder,.tor-txt-inp::placeholder{color:var(--text-muted)}' +
    '.stepper{display:inline-flex;align-items:center;height:34px;border-radius:var(--radius-control);border:1px solid var(--border);background:var(--surface);overflow:hidden;flex-shrink:0}' +
    '.step-btn{display:inline-flex;align-items:center;justify-content:center;width:32px;height:100%;padding:0;border:0;background:transparent;color:var(--text-secondary);font-size:15px;font-weight:500;line-height:1;transition:background-color var(--duration-instant) var(--ease-standard),color var(--duration-instant) var(--ease-standard)}' +
    '.step-btn:hover:not(:disabled){background:var(--surface-muted);color:var(--foreground)}' +
    '.num-inp{width:46px;height:100%;padding:0;border:0;border-left:1px solid var(--border-subtle);border-right:1px solid var(--border-subtle);background:transparent;color:var(--foreground);text-align:center;font-size:var(--text-sm);font-weight:500;line-height:1;font-variant-numeric:tabular-nums;-moz-appearance:textfield}' +
    '.num-inp::-webkit-outer-spin-button,.num-inp::-webkit-inner-spin-button{-webkit-appearance:none;margin:0}' +
    '.switch-wrap{position:relative;display:inline-flex;align-items:center;flex-shrink:0}' +
    '.switch-track{position:relative;display:inline-flex;align-items:center;width:38px;height:22px;padding:3px;border-radius:var(--radius-pill);background:var(--control-track);transition:background-color var(--duration-standard) var(--ease-standard);flex-shrink:0}' +
    '.switch-wrap:hover .switch-track{background:var(--control-track-hover)}' +
    '.switch-thumb{width:16px;height:16px;border-radius:50%;background:var(--control-thumb);box-shadow:var(--control-thumb-shadow);transition:transform var(--duration-standard) var(--ease-standard),background-color var(--duration-standard) var(--ease-standard)}' +
    '.switch-wrap input:checked+.switch-track{background:var(--control-on)}' +
    '.switch-wrap input:checked+.switch-track .switch-thumb{transform:translateX(16px);background:var(--control-thumb-on)}' +
    '.switch-wrap input:disabled+.switch-track{opacity:.48;cursor:not-allowed}' +
    '.seg,.cr-seg{display:inline-flex;align-items:center;gap:2px;padding:3px;min-height:36px;border-radius:var(--radius-control);background:var(--surface-muted);border:1px solid var(--border);flex-shrink:0}' +
    '.seg-full{display:flex;width:100%}' +
    '.seg button,.cr-seg button{display:inline-flex;align-items:center;justify-content:center;flex:1 1 auto;height:28px;padding:0 11px;border-radius:7px;border:1px solid transparent;background:transparent;color:var(--text-secondary);font-size:var(--text-xs);font-weight:500;line-height:1;white-space:nowrap;transition:background-color var(--duration-fast) var(--ease-standard),color var(--duration-fast) var(--ease-standard),border-color var(--duration-fast) var(--ease-standard)}' +
    '.seg button:hover:not(:disabled),.cr-seg button:hover:not(:disabled){color:var(--foreground)}' +
    '.seg button.is-active,.cr-seg button.is-active{background:var(--surface);border-color:var(--border);color:var(--foreground)}' +
    '.seg.seg-full button{flex:1 1 0;min-width:0;padding:0 8px;overflow:hidden;text-overflow:ellipsis}' +
    '.quick-chips{display:inline-flex;align-items:center;flex-wrap:wrap;gap:6px}' +
    '.qchip{display:inline-flex;align-items:center;justify-content:center;height:30px;padding:0 11px;border-radius:var(--radius-chip);border:1px solid var(--border);background:var(--surface);color:var(--text-secondary);font-size:var(--text-xs);font-weight:500;line-height:1;font-variant-numeric:tabular-nums;white-space:nowrap;transition:background-color var(--duration-instant) var(--ease-standard),border-color var(--duration-instant) var(--ease-standard),color var(--duration-instant) var(--ease-standard)}' +
    '.qchip:hover{background:var(--surface-muted);border-color:var(--border-strong);color:var(--foreground)}' +
    '.qchip.is-active{background:var(--accent-subtle);border-color:var(--accent-border);color:var(--foreground)}' +
    '@supports (text-box-trim:trim-both){.btn,.link-btn,.qchip,.step-btn,.seg button,.cr-seg button,.upd-btn,.s-dir,.h-num,.h-lbl{text-box-trim:trim-both;text-box-edge:cap alphabetic}}' +
    '.lang-head-search{position:relative;display:inline-flex;align-items:center;width:190px;max-width:100%}' +
    '.search-ico{position:absolute;left:10px;display:inline-flex;align-items:center;color:var(--text-muted);pointer-events:none}' +
    '.search-inp{width:100%;height:32px;padding:0 28px 0 30px;border-radius:var(--radius-control);border:1px solid var(--border);background:var(--surface-muted);color:var(--foreground);font-size:var(--text-sm);transition:border-color var(--duration-instant) var(--ease-standard),background-color var(--duration-instant) var(--ease-standard)}' +
    '.search-inp:focus{background:var(--surface);border-color:var(--foreground)}' +
    '.search-clr{position:absolute;right:6px;display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;padding:0;border:0;border-radius:50%;background:transparent;color:var(--text-muted);font-size:14px;line-height:1}' +
    '.search-clr:hover{background:var(--surface-active);color:var(--foreground)}' +
    '.arc-select{position:relative;display:inline-flex;align-items:center;min-width:0}' +
    '.arc-select--full{width:100%}' +
    '.arc-select--compact{width:auto}' +
    '.arc-select-native{position:absolute;width:1px;height:1px;opacity:0;pointer-events:none;margin:0;padding:0;border:0}' +
    '.arc-select__trigger{position:relative;display:inline-flex;align-items:center;gap:8px;width:100%;height:var(--control-height-md);padding:0 32px 0 12px;border-radius:var(--radius-control);border:1px solid var(--border);background:var(--surface);color:var(--foreground);font-size:var(--text-sm);font-weight:500;text-align:left;white-space:nowrap;transform:none;transition:background-color var(--duration-instant) var(--ease-standard),border-color var(--duration-instant) var(--ease-standard)}' +
    '.arc-select__trigger:hover:not(:disabled){background:var(--surface-muted);border-color:var(--border-strong)}' +
    '.arc-select__trigger:active:not(:disabled){background:var(--surface-active);transform:none}' +
    '.arc-select.is-open .arc-select__trigger{border-color:var(--foreground)}' +
    '.arc-select__prefix,.arc-option__prefix{display:inline-flex;align-items:center;justify-content:center;flex-shrink:0}' +
    '.arc-select__prefix .flag svg,.arc-option__prefix .flag svg{width:18px;height:12px;display:block}' +
    '.arc-select__value{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
    '.arc-select__indicator{position:absolute;right:10px;display:inline-flex;align-items:center;justify-content:center;color:var(--text-muted);transition:transform var(--duration-fast) var(--ease-standard)}' +
    '.arc-select__trigger[aria-expanded="true"] .arc-select__indicator{transform:rotate(180deg);color:var(--foreground)}' +
    '.arc-select__popover{position:fixed;z-index:220;padding:4px;border-radius:14px;border:1px solid var(--border);background:var(--surface-raised);box-shadow:var(--shadow-floating);overflow-y:auto;opacity:0;transform:translateY(-4px);pointer-events:none;transition:opacity var(--duration-fast) var(--ease-enter),transform var(--duration-fast) var(--ease-enter)}' +
    '.arc-select__popover[data-placement="top"]{transform:translateY(4px)}' +
    '.arc-select__popover.is-open{opacity:1;transform:translateY(0);pointer-events:auto}' +
    '.arc-listbox{display:flex;flex-direction:column;gap:2px;outline:none}' +
    '.arc-option{position:relative;display:flex;align-items:center;gap:8px;width:100%;min-height:34px;padding:6px 32px 6px 10px;border:0;border-radius:10px;background:transparent;color:var(--foreground);font-size:var(--text-sm);font-weight:400;text-align:left;transition:background-color var(--duration-instant) var(--ease-standard)}' +
    '.arc-option:hover,.arc-option.is-active{background:var(--surface-muted)}' +
    '.arc-option[aria-selected="true"]{background:var(--accent-subtle);font-weight:500}' +
    '.arc-option__label{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
    '.arc-option__check{position:absolute;right:10px;display:inline-flex;align-items:center;color:var(--foreground);opacity:0}' +
    '.arc-option[aria-selected="true"] .arc-option__check{opacity:1;color:var(--accent-strong)}' +
    '.chk{display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;border-radius:5px;border:1px solid var(--border-strong);background:var(--surface);color:transparent;flex-shrink:0;transition:background-color var(--duration-instant) var(--ease-standard),border-color var(--duration-instant) var(--ease-standard),color var(--duration-instant) var(--ease-standard)}' +
    '.ord-badge{display:inline-flex;align-items:center;justify-content:center;min-width:20px;height:20px;padding:0 6px;border-radius:var(--radius-pill);background:var(--control-on);color:var(--control-glyph);font-size:var(--text-xs);font-weight:500;font-variant-numeric:tabular-nums;flex-shrink:0}' +
    '.flag{display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;border-radius:3px;overflow:hidden;box-shadow:0 0 0 1px var(--flag-ring);line-height:0}' +
    '.flag svg{display:block}' +
    '.status{display:block;font-size:var(--text-xs);font-weight:500;color:var(--success);text-align:center;line-height:1.4}' +
    '.status:empty{display:none}' +
    '.status.is-err{color:var(--danger)}' +
    '.unsaved-dot{display:none;width:10px;height:10px;border-radius:50%;background:#16a34a;border:1.5px solid #ffffff;box-shadow:0 0 0 2px rgba(22,163,74,.35);flex-shrink:0}' +
    '.inst-save.is-dirty .unsaved-dot,.float-save-btn .unsaved-dot{display:inline-block}' +
    '.float-save-bar{position:fixed;left:50%;bottom:18px;z-index:240;display:flex;align-items:center;gap:8px;transform:translate(-50%,16px);opacity:0;pointer-events:none;transition:opacity var(--duration-fast) var(--ease-enter),transform var(--duration-fast) var(--ease-enter)}' +
    '.float-save-bar.is-show{opacity:1;transform:translate(-50%,0);pointer-events:auto}' +
    '.float-save-btn{height:44px;padding:0 20px;border-radius:var(--radius-pill);background:var(--accent);border:1px solid var(--accent-border);color:var(--accent-foreground);font-size:var(--text-field);font-weight:500;box-shadow:var(--shadow-floating);gap:8px}' +
    '.float-save-btn:hover:not(:disabled){background:var(--accent-hover);border-color:var(--accent-hover)}' +
    '.float-cancel-btn{height:44px;padding:0 16px;border-radius:var(--radius-pill);background:var(--surface-raised);border:1px solid var(--border-strong);color:var(--foreground);font-size:var(--text-field);font-weight:500;box-shadow:var(--shadow-floating)}' +
    '.float-cancel-btn:hover:not(:disabled){background:var(--surface-muted);border-color:var(--foreground)}' +
    '.mv-btn{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;padding:0;border-radius:7px;border:1px solid var(--border);background:var(--surface);color:var(--text-secondary);font-size:var(--text-sm);line-height:1}' +
    '.mv-btn:hover:not(:disabled){background:var(--surface-muted);border-color:var(--border-strong);color:var(--foreground)}' +
    '.preset-strip{background:var(--surface);border:1px solid var(--border);border-radius:var(--radius-surface);padding:16px 20px;display:flex;flex-direction:column;gap:12px}' +
    '.preset-strip-head{display:flex;align-items:baseline;justify-content:space-between;flex-wrap:wrap;gap:6px 12px}' +
    '.preset-strip-title{display:inline-flex;align-items:center;gap:8px;font-size:var(--text-base);font-weight:500;color:var(--foreground)}' +
    '.preset-strip-title svg{width:16px;height:16px;color:var(--text-secondary);flex-shrink:0}' +
    '.preset-strip-sub{font-size:var(--text-sm);color:var(--text-secondary)}' +
    '.preset-strip-btns{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}' +
    '.preset-pill{display:flex;align-items:flex-start;gap:10px;padding:12px 14px;border-radius:12px;border:1px solid var(--border);background:var(--surface);text-align:left;min-width:0;transition:background-color var(--duration-fast) var(--ease-standard),border-color var(--duration-fast) var(--ease-standard)}' +
    '.preset-pill:hover{background:var(--surface-muted);border-color:var(--border-strong)}' +
    '.preset-pill.is-active{background:var(--accent-subtle);border-color:var(--accent-border)}' +
    '.preset-ico{display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;margin-top:2px;flex-shrink:0;color:var(--text-secondary)}' +
    '.preset-ico.is-cinema{color:var(--tone-violet)}' +
    '.preset-ico.is-fast{color:var(--success)}' +
    '.preset-ico.is-tv{color:var(--info)}' +
    '.preset-txt{display:flex;flex-direction:column;gap:3px;min-width:0}' +
    '.preset-name{font-size:var(--text-field);font-weight:500;color:var(--foreground);line-height:1.3}' +
    '.preset-sub{font-size:var(--text-xs);color:var(--text-secondary);line-height:1.35}' +
    '.lang-grid{position:relative;display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:8px;max-height:340px;overflow-y:auto;padding-right:2px}' +
    '.lang-item{position:relative;display:flex;align-items:center;gap:10px;min-height:48px;padding:10px 12px;border-radius:var(--radius-control);border:1px solid var(--border);background:var(--surface);cursor:pointer;min-width:0;transition:background-color var(--duration-fast) var(--ease-standard),border-color var(--duration-fast) var(--ease-standard)}' +
    '.lang-item:hover{background:var(--surface-muted);border-color:var(--border-strong)}' +
    '.lang-item.is-selected{background:var(--accent-subtle);border-color:var(--accent-border)}' +
    '.lang-item.is-selected .chk{background:var(--control-on);border-color:var(--control-on);color:var(--control-glyph)}' +
    '.lang-item.is-selected .lang-sub,.lang-item.is-on .lang-sub{color:var(--text-secondary)}' +
    '#sec-langs .lang-item .flag svg{width:20px;height:14px}' +
    '.lang-meta{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1 1 auto}' +
    '.lang-name{font-size:var(--text-sm);font-weight:500;color:var(--foreground);line-height:1.25;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
    '.lang-sub{font-size:var(--text-xs);color:var(--text-muted);font-variant-numeric:tabular-nums;line-height:1.25;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
    '.lang-empty{grid-column:1/-1;padding:24px 12px;text-align:center;color:var(--text-muted);font-size:var(--text-sm)}' +
    '.qual-grid{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:8px}' +
    '.qual-item{position:relative;display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:48px;padding:10px 12px;border-radius:var(--radius-control);border:1px solid var(--border);background:var(--surface);cursor:pointer;min-width:0;transition:background-color var(--duration-fast) var(--ease-standard),border-color var(--duration-fast) var(--ease-standard)}' +
    '.qual-item:hover{background:var(--surface-muted);border-color:var(--border-strong)}' +
    '.qual-item.is-selected{background:var(--accent-subtle);border-color:var(--accent-border)}' +
    '.qual-item.is-selected .chk{background:var(--control-on);border-color:var(--control-on);color:var(--control-glyph)}' +
    '.qual-badge-img{display:block;height:22px;width:auto;max-width:calc(100% - 22px);object-fit:contain;object-position:left center;opacity:.76;transition:opacity var(--duration-fast) var(--ease-standard)}' +
    '.qual-item.is-selected .qual-badge-img,.qual-item:hover .qual-badge-img{opacity:1}' +
    '.compat-bar{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:12px;margin-top:16px;padding-top:14px;border-top:1px solid var(--border-subtle)}' +
    '.compat-left{display:flex;align-items:center;flex-wrap:wrap;gap:8px;min-width:0}' +
    '.compat-left .cat-cfg-sublbl{margin-right:2px}' +
    '.compat-right{display:inline-flex;align-items:center;gap:8px;flex-shrink:0}' +
    '.trcat-chips{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}' +
    '.cat-cfg-body>.trcat-chips{margin-top:0}' +
    '.trcat-chip{position:relative;display:inline-flex;align-items:center;gap:6px;min-height:28px;padding:0 10px;border-radius:var(--radius-chip);border:1px solid var(--border-strong);background:var(--surface);color:var(--text-secondary);font-size:var(--text-xs);font-weight:500;cursor:pointer;user-select:none;transition:background-color var(--duration-instant) var(--ease-standard),border-color var(--duration-instant) var(--ease-standard),color var(--duration-instant) var(--ease-standard)}' +
    '.trcat-chip:hover{background:var(--surface-muted);border-color:var(--border-strong);color:var(--foreground)}' +
    '.trcat-chip.is-on{background:var(--accent-subtle);border-color:var(--accent-border);color:var(--foreground)}' +
    '.repo-groups{position:relative;display:flex;flex-direction:column;gap:8px;max-height:460px;overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;-webkit-overflow-scrolling:touch;padding-right:4px}' +
    '.repo-groups>.lim-hint{padding:4px 2px}' +
    '.repo-group{flex-shrink:0;border:1px solid var(--border);border-radius:12px;background:var(--surface);overflow:hidden}' +
    '.repo-ghead{display:flex;align-items:center;justify-content:space-between;gap:10px;min-height:44px;padding:6px 12px;background:transparent;transition:background-color var(--duration-instant) var(--ease-standard)}' +
    '.repo-ghead:hover{background:var(--surface-muted)}' +
    '.repo-group.is-open .repo-ghead{border-bottom:1px solid var(--border-subtle)}' +
    '.repo-gtog{display:inline-flex;align-items:center;gap:8px;flex:1 1 auto;min-width:0;padding:4px 0;border:0;background:transparent;text-align:left;color:var(--foreground);font-size:var(--text-sm);font-weight:500}' +
    '.repo-gtog-txt{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
    '.repo-gact{display:inline-flex;align-items:center;gap:6px;flex-shrink:0}' +
    '.repo-chev{width:14px;height:14px;color:var(--text-muted);flex-shrink:0;transition:transform var(--duration-fast) var(--ease-standard)}' +
    '.repo-group.is-open .repo-chev{transform:rotate(90deg);color:var(--foreground)}' +
    '.repo-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(215px,1fr));gap:8px;padding:10px 12px}' +
    '.repo-wrap{border:1px solid var(--accent-border);border-radius:10px;background:var(--accent-subtle);overflow:hidden;display:flex;flex-direction:column;justify-content:space-between;transition:border-color var(--duration-instant) var(--ease-standard),background-color var(--duration-instant) var(--ease-standard),opacity var(--duration-instant) var(--ease-standard)}' +
    '.repo-wrap.is-expanded{border-color:var(--accent)}' +
    '.repo-wrap.is-off{opacity:.56;background:var(--surface);border-color:var(--border)}' +
    '.repo-card{display:flex;align-items:flex-start;justify-content:space-between;gap:8px;width:100%;padding:8px 10px 6px;border:0;background:transparent;text-align:left;color:inherit;cursor:pointer;transition:background-color var(--duration-instant) var(--ease-standard)}' +
    '.repo-card:hover{background:var(--surface-muted)}' +
    '.repo-meta{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1 1 auto}' +
    '.repo-name{font-size:var(--text-sm);font-weight:500;color:var(--foreground);line-height:1.25;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
    '.repo-sub-row{display:flex;align-items:center;flex-wrap:nowrap;gap:5px;min-width:0}' +
    '.repo-sub{font-size:11.5px;color:var(--text-secondary);font-variant-numeric:tabular-nums;line-height:1.3;min-width:0}' +
    '.repo-sub-row>span:first-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}' +
    '.repo-foot{display:flex;align-items:center;justify-content:space-between;gap:6px;padding:4px 10px 6px;border-top:1px solid var(--border-subtle);background:var(--surface)}' +
    '.repo-exp{display:inline-flex;align-items:center;gap:4px;padding:2px 0;border:0;border-radius:6px;background:transparent;color:var(--text-secondary);font-size:11.5px;font-weight:500;cursor:pointer;transition:color var(--duration-instant) var(--ease-standard)}' +
    '.repo-exp:hover{color:var(--foreground)}' +
    '.src-drawer{padding:12px;border-top:1px solid var(--border-subtle);background:var(--surface-muted);display:flex;flex-direction:column;gap:10px}' +
    '.repo-group>.src-drawer{border-top:0;background:transparent}' +
    '.src-bar{display:flex;flex-direction:column;gap:8px}' +
    '.src-bar-top{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px}' +
    '.src-search{height:32px;width:220px;max-width:100%;padding:0 10px;border-radius:var(--radius-item);border:1px solid var(--border);background:var(--surface);color:var(--foreground);font-size:var(--text-xs)}' +
    '.src-chips{display:flex;flex-wrap:wrap;gap:6px}' +
    '.src-chip{position:relative;display:inline-flex;align-items:center;gap:6px;min-height:32px;padding:4px 10px;border-radius:var(--radius-chip);border:1px solid var(--border);background:var(--surface);color:var(--foreground);font-size:12.5px;font-weight:500;max-width:100%;transition:background-color var(--duration-instant) var(--ease-standard),border-color var(--duration-instant) var(--ease-standard),opacity var(--duration-instant) var(--ease-standard)}' +
    '.src-chip:hover{background:var(--surface-muted);border-color:var(--border-strong)}' +
    '.src-chip.is-on{background:var(--accent-subtle);border-color:var(--accent-border)}' +
    '.src-chip.is-off{opacity:.52;color:var(--text-muted);background:var(--surface)}' +
    '.src-chip-sub{font-size:var(--text-xs);font-weight:400;color:var(--text-muted)}' +
    '.src-chip-sub.is-kick{color:var(--success);font-weight:500}' +
    '.src-chip-sub.is-twitch{color:var(--tone-violet);font-weight:500}' +
    '.src-hp{display:inline-flex;align-items:center;height:20px;padding:0 6px;border-radius:6px;font-size:var(--text-xs);font-weight:500;font-variant-numeric:tabular-nums;background:var(--surface-muted);color:var(--text-secondary);white-space:nowrap}' +
    '.src-hp.is-fast{background:var(--ok-soft);color:var(--success)}' +
    '.src-hp.is-slow{background:var(--warn-soft);color:var(--warning)}' +
    '.src-hp.is-fail{background:var(--danger-chip-bg);color:var(--danger)}' +
    '.src-hp.is-cd{background:var(--info-soft);color:var(--info)}' +
    '#torGroups{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:10px}' +
    '#torGroups.has-open{grid-template-columns:1fr}' +
    '.tor-card{border:1px solid var(--border);border-radius:12px;background:var(--surface);overflow:hidden;display:flex;flex-direction:column;transition:border-color var(--duration-instant) var(--ease-standard)}' +
    '.tor-card.is-open{grid-column:1/-1;border-color:var(--border-strong)}' +
    '.tor-card.is-off{opacity:.58}' +
    '.tor-head{display:flex;flex-direction:column;gap:7px;padding:10px 12px;cursor:pointer}' +
    '.tor-head-top{display:flex;align-items:center;justify-content:space-between;gap:8px;min-width:0}' +
    '.tor-head-main{display:flex;align-items:center;flex-wrap:nowrap;gap:8px;min-width:0;flex:1 1 auto}' +
    '.tor-tags{display:flex;align-items:center;flex-wrap:wrap;gap:5px;padding-left:42px}' +
    '.tor-sw .switch-track{width:34px;height:20px}' +
    '.tor-sw .switch-thumb{width:14px;height:14px}' +
    '.tor-sw input:checked+.switch-track .switch-thumb{transform:translateX(14px)}' +
    '.tor-name{font-size:var(--text-field);font-weight:500;color:var(--foreground);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}' +
    '.tor-kind,.tor-ov-pill,.tor-auto-pill{display:inline-flex;align-items:center;height:20px;padding:0 6px;border-radius:6px;font-size:11px;font-weight:500;white-space:nowrap;flex-shrink:0;background:var(--surface-muted);color:var(--text-secondary)}' +
    '.tor-ov-pill,.tor-auto-pill{background:var(--info-soft);color:var(--info)}' +
    '.tor-ov-btn{display:inline-flex;align-items:center;gap:5px;height:28px;padding:0 8px;border-radius:var(--radius-item);border:1px solid var(--border);background:var(--surface-muted);color:var(--foreground);font-size:var(--text-xs);font-weight:500;white-space:nowrap;flex-shrink:0;transition:background-color var(--duration-instant) var(--ease-standard),border-color var(--duration-instant) var(--ease-standard),color var(--duration-instant) var(--ease-standard)}' +
    '.tor-ov-btn:hover,.tor-ov-btn.is-open{background:var(--surface-active);border-color:var(--border-strong);color:var(--foreground)}' +
    '.tor-ov-btn.has-ov{background:var(--info-soft);border-color:var(--info);color:var(--info)}' +
    '.tor-ov-ico{width:13px;height:13px;display:block;flex-shrink:0;opacity:.75}' +
    '.tor-ov-chev{width:12px;height:12px;display:block;flex-shrink:0;opacity:.7;transition:transform var(--duration-fast) var(--ease-standard)}' +
    '.tor-ov-btn.is-open .tor-ov-chev{transform:rotate(180deg);opacity:1}' +
    '.tor-desc{padding:0 12px 10px;font-size:var(--text-xs);color:var(--text-secondary);line-height:1.4}' +
    '.tor-drawer{padding:12px;border-top:1px solid var(--border-subtle);background:var(--surface-muted);display:flex;flex-direction:column;gap:12px}' +
    '.tor-drawer-top{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px}' +
    '.tor-reset-btn{height:28px;padding:0 10px;border-radius:var(--radius-item);border:1px solid var(--border);background:var(--surface);color:var(--text-secondary);font-size:var(--text-xs);font-weight:500}' +
    '.tor-reset-btn:hover{background:var(--danger-soft);border-color:var(--danger);color:var(--danger)}' +
    '.tor-sub{border:1px solid var(--border);border-radius:10px;background:var(--surface);overflow:hidden}' +
    '.tor-sub-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 12px;cursor:pointer;list-style:none;font-size:var(--text-xs);font-weight:500;color:var(--foreground)}' +
    '.tor-sub-head::-webkit-details-marker{display:none}' +
    '.tor-sub-meta{font-size:var(--text-xs);color:var(--text-muted);font-variant-numeric:tabular-nums}' +
    '.tor-sub-acts{display:inline-flex;align-items:center;gap:6px}' +
    '.tor-sub-body{padding:10px 12px;border-top:1px solid var(--border-subtle);display:flex;flex-direction:column;gap:10px}' +
    '.tor-fields{display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:10px}' +
    '.tor-field{display:flex;flex-direction:column;gap:5px;min-width:0}' +
    '.tor-field.is-wide{grid-column:1/-1}' +
    '.tor-field-lbl{font-size:var(--text-xs);font-weight:500;color:var(--text-secondary)}' +
    '.tor-sel,.tor-num-inp,.tor-txt-inp{width:100%;height:34px;font-size:var(--text-sm)}' +
    '.tor-quals-row{display:flex;flex-direction:column;gap:6px}' +
    '.tor-qchips{display:flex;flex-wrap:wrap;gap:6px}' +
    '.tor-qchip{display:inline-flex;align-items:center;gap:5px;min-height:30px;padding:4px 10px;border-radius:var(--radius-chip);border:1px solid var(--border);background:var(--surface);color:var(--text-secondary);font-size:var(--text-xs);font-weight:500;cursor:pointer}' +
    '.tor-qchip.is-on{background:var(--accent-subtle);border-color:var(--accent-border);color:var(--foreground)}' +
    '.tor-qchip.is-excl,.tor-qchip.is-excl.is-on{background:var(--danger-soft);border-color:var(--danger);color:var(--danger)}' +
    '.cr-form{display:grid;grid-template-columns:auto minmax(0,1fr) 170px auto;gap:8px;align-items:center}' +
    '.cr-form-m3u{display:grid;grid-template-columns:160px minmax(0,1fr) auto auto;gap:8px;align-items:center}' +
    '.cr-inp{width:100%}' +
    '.cr-inp-name{min-width:120px}' +
    '.cr-btn,.cr-check-btn{flex-shrink:0}' +
    '.cr-opt-card{display:flex;align-items:center;justify-content:space-between;gap:14px;margin-top:12px;padding:12px 0;border-top:1px solid var(--border-subtle);cursor:pointer}' +
    '.cr-list{display:flex;flex-direction:column;margin-top:12px;border:1px solid var(--border);border-radius:12px;overflow:hidden}' +
    '.cr-list:empty{display:none}' +
    '.cr-item{display:flex;flex-direction:column;gap:6px;padding:12px 14px;background:var(--surface);border-top:1px solid var(--border-subtle)}' +
    '.cr-item:first-child{border-top:0}' +
    '.cr-top{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px}' +
    '.cr-name{font-size:var(--text-field);font-weight:500;color:var(--foreground)}' +
    '.cr-badge,.cr-pill,.cr-health{display:inline-flex;align-items:center;height:22px;padding:0 8px;border-radius:6px;font-size:var(--text-xs);font-weight:500;font-variant-numeric:tabular-nums;background:var(--surface-muted);color:var(--text-secondary)}' +
    '.cr-badge.is-stremio{background:var(--violet-soft);color:var(--tone-violet)}' +
    '.cr-pill.is-ok,.cr-health.is-fast{background:var(--ok-soft);color:var(--success)}' +
    '.cr-pill.is-warn,.cr-health.is-slow{background:var(--warn-soft);color:var(--warning)}' +
    '.cr-pill.is-err,.cr-health.is-fail{background:var(--danger-soft);color:var(--danger)}' +
    '.cr-url{font-family:var(--font-mono);font-size:var(--text-xs);color:var(--text-muted);word-break:break-all}' +
    '.cr-meta{display:flex;align-items:center;flex-wrap:wrap;gap:6px}' +
    '.cr-note{margin-top:10px;font-size:var(--text-xs);color:var(--text-secondary);line-height:1.45}' +
    '.cr-actions{display:inline-flex;align-items:center;flex-wrap:wrap;gap:6px}' +
    '.cr-cat-btn{height:30px;padding:0 10px;border-radius:var(--radius-item);border:1px solid var(--border);background:var(--surface);color:var(--text-secondary);font-size:var(--text-xs);font-weight:500}' +
    '.cr-cat-btn:hover{background:var(--surface-muted);color:var(--foreground)}' +
    '.cr-addon{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;border-radius:var(--radius-item);background:var(--surface-muted);border:1px solid var(--border-subtle)}' +
    '.cr-addon-ctrl{display:inline-flex;align-items:center;gap:6px;flex-shrink:0}' +
    '.cr-msg{margin-top:10px;font-size:var(--text-xs);font-weight:500;color:var(--text-secondary);line-height:1.4}' +
    '.cr-msg.is-ok{color:var(--success)}' +
    '.cr-msg.is-err{color:var(--danger)}' +
    '.cr-msg.is-warn{color:var(--warning)}' +
    '.sort-box{display:flex;flex-direction:column;gap:12px;padding:12px 14px;margin-bottom:10px;border:1px solid var(--border);border-radius:12px;background:var(--surface-muted)}' +
    '.sort-top{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px}' +
    '.sort-list{display:flex;flex-direction:column;gap:6px}' +
    '.s-chip{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:8px 12px;border-radius:var(--radius-control);border:1px solid var(--border);background:var(--surface);cursor:grab;transition:background-color var(--duration-instant) var(--ease-standard),border-color var(--duration-instant) var(--ease-standard),opacity var(--duration-instant) var(--ease-standard)}' +
    '.s-chip:hover{background:var(--surface-muted);border-color:var(--border-strong)}' +
    '.s-chip.is-off{opacity:.52}' +
    '.s-chip.is-drag{opacity:.45}' +
    '.s-chip.is-over{border-color:var(--accent-border);background:var(--accent-subtle)}' +
    '.s-left{display:flex;align-items:center;gap:10px;min-width:0}' +
    '.s-grip{display:inline-flex;color:var(--text-muted);flex-shrink:0}' +
    '.s-rank{display:inline-flex;align-items:center;justify-content:center;min-width:22px;height:22px;padding:0 6px;border-radius:6px;background:var(--surface-muted);color:var(--foreground);font-size:var(--text-xs);font-weight:500;font-variant-numeric:tabular-nums;flex-shrink:0}' +
    '.s-name{font-size:var(--text-field);font-weight:500;color:var(--foreground)}' +
    '.s-right{display:inline-flex;align-items:center;gap:6px;flex-shrink:0}' +
    '.s-dir{height:28px;padding:0 10px;border-radius:7px;border:1px solid var(--border);background:var(--surface);color:var(--text-secondary);font-size:var(--text-xs);font-weight:500;white-space:nowrap}' +
    '.s-dir:hover{background:var(--surface-muted);border-color:var(--border-strong);color:var(--foreground)}' +
    '.s-move{display:inline-flex;align-items:center;gap:4px}' +
    '.s-on{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;border-radius:7px;border:1px solid var(--control-on);background:var(--control-on);color:var(--control-glyph);font-size:var(--text-xs);font-weight:500}' +
    '.s-chip.is-off .s-on{background:var(--surface);border-color:var(--border-strong);color:transparent}' +
    '.hub-sort-ctrl{min-width:190px;flex-shrink:0}' +
    '.hub-order-list{position:relative;display:flex;flex-wrap:wrap;align-content:flex-start;gap:8px;max-height:210px;overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;-webkit-overflow-scrolling:touch;padding:2px 4px 2px 0}' +
    '.h-chip{display:inline-flex;align-items:center;gap:6px;height:34px;padding:3px 4px;border-radius:10px;border:1px solid var(--border);background:var(--surface);color:var(--foreground);font-size:var(--text-xs);font-weight:500;cursor:grab;transition:background-color var(--duration-instant) var(--ease-standard),border-color var(--duration-instant) var(--ease-standard),opacity var(--duration-instant) var(--ease-standard)}' +
    '.h-chip:hover{border-color:var(--border-strong)}' +
    '.h-chip.is-drag{opacity:.45}' +
    '.h-chip.is-over{border-color:var(--accent-border);background:var(--accent-subtle)}' +
    '.h-chip .mv-btn{width:26px;height:26px;border:0;border-radius:7px;background:transparent;color:var(--text-secondary);flex-shrink:0}' +
    '.h-chip .mv-btn:hover:not(:disabled){background:var(--surface-muted);color:var(--foreground)}' +
    '.h-chip .mv-btn:disabled{opacity:.3;cursor:default}' +
    '.h-chip .mv-btn svg{width:14px;height:14px;display:block}' +
    '.h-num{display:inline-flex;align-items:center;justify-content:center;min-width:20px;height:20px;padding:0 5px;border-radius:6px;background:var(--surface-muted);color:var(--text-secondary);font-size:var(--text-xs);font-variant-numeric:tabular-nums;line-height:1}' +
    '.h-lbl{padding:0 2px;line-height:1;white-space:nowrap}' +
    '.qlim-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:10px;padding-top:12px;border-top:1px solid var(--border-subtle)}' +
    '.qlim-card{display:flex;flex-direction:column;gap:10px;padding:12px;border-radius:12px;border:1px solid var(--border);background:var(--surface)}' +
    '.qlim-card.is-off{opacity:.52}' +
    '.qlim-top{display:flex;align-items:baseline;justify-content:space-between;gap:6px}' +
    '.qlim-name{font-size:var(--text-field);font-weight:500;color:var(--foreground)}' +
    '.qlim-sub{font-size:var(--text-xs);color:var(--text-muted);font-variant-numeric:tabular-nums}' +
    '.cat-vis-grp{padding:12px 14px;border:1px solid var(--border);border-radius:12px;background:var(--surface-muted);display:flex;flex-direction:column;gap:10px;scroll-margin-top:calc(var(--topnav-h,56px) + 56px)}' +
    '.cat-vis-grp .seg,.mix-group .seg,.setting-block .seg{background:var(--surface-active);border-color:var(--border)}' +
    '.cat-vis-ghead{display:flex;align-items:center;justify-content:space-between;gap:12px}' +
    '.cat-vis-gtitle{font-size:var(--text-field);font-weight:500;color:var(--foreground)}' +
    '.cat-cfg-body{display:flex;flex-direction:column;gap:10px}' +
    '.cat-cfg-sublbl{font-size:var(--text-xs);font-weight:500;color:var(--text-secondary)}' +
    '.cat-ctrl-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px 16px;padding-top:10px;border-top:1px solid var(--border)}' +
    '.cat-ctrl-item{display:flex;flex-direction:column;gap:6px;min-width:0}' +
    '.cat-ctrl-item .seg{display:flex;width:100%}' +
    '.cat-ctrl-item .seg button{flex:1 1 0;min-width:0;padding:0 8px;overflow:hidden;text-overflow:ellipsis}' +
    '.cat-lang-pick{display:flex;align-items:center;flex-wrap:wrap;gap:10px}' +
    '#trCatLangSel,.cat-lang-pick .arc-select{max-width:240px}' +
    '.cat-vis-rows-wrap{padding-top:6px;border-top:1px solid var(--border)}' +
    '.cat-sub-details summary,.cat-extras-details summary{display:flex;align-items:center;justify-content:space-between;gap:8px;cursor:pointer;font-size:var(--text-sm);font-weight:500;color:var(--foreground);padding:2px 0;list-style:none}' +
    '.cat-sub-details summary::-webkit-details-marker,.cat-extras-details summary::-webkit-details-marker{display:none}' +
    '.cat-sub-details summary::after,.cat-extras-details summary::after{content:"";width:7px;height:7px;border-right:1.6px solid var(--text-muted);border-bottom:1.6px solid var(--text-muted);transform:rotate(-45deg);transition:transform var(--duration-fast) var(--ease-standard);margin-right:4px;flex-shrink:0}' +
    '.cat-sub-details[open] summary::after,.cat-extras-details[open] summary::after{transform:rotate(45deg)}' +
    '.cat-sub-details .src-chips{margin-top:10px}' +
    '.cat-vis-langs{position:relative;display:flex;flex-wrap:wrap;align-items:center;align-content:flex-start;gap:6px;padding:8px 4px 2px 0;border-top:1px solid var(--border);max-height:175px;overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;-webkit-overflow-scrolling:touch}#mixLangChips,#catVisGlobalRows{position:relative;align-content:flex-start;max-height:175px;overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;-webkit-overflow-scrolling:touch;padding:2px 4px 2px 0}' +
    '.cat-vis-langs.is-off{opacity:.52}' +
    '.cat-vis-lbl{font-size:var(--text-xs);font-weight:500;color:var(--text-secondary);margin-right:2px}' +
    '.cat-extras-sum{font-size:var(--text-field);font-weight:500;color:var(--foreground)}' +
    '.cat-extras-body{display:flex;flex-direction:column;gap:12px;margin-top:12px;padding-top:12px;border-top:1px solid var(--border)}' +
    '.cat-extras-body>.mix-row:first-child{padding-top:0;min-height:auto}' +
    '.rpdb-ctrl,.col-link-ctrl,.debrid-key-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}' +
    '.rpdb-inp,.col-link-inp{width:220px;max-width:100%;height:34px;font-family:var(--font-mono);font-size:var(--text-xs)}' +
    '#torDebridKeyInp{width:210px;max-width:100%;height:34px}' +
    '.mdb-box{padding-top:12px;border-top:1px solid var(--border-subtle);display:flex;flex-direction:column;gap:10px}' +
    '.mdb-form{display:flex;flex-direction:column;gap:8px}' +
    '.mdb-form-row{display:grid;grid-template-columns:minmax(0,1fr) 160px auto;gap:8px;align-items:center}' +
    '.mdb-list{display:flex;flex-direction:column;border:1px solid var(--border);border-radius:12px;overflow:hidden}' +
    '.mdb-list:empty{display:none}' +
    '.fo-auto-bar{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;padding:10px 12px;border-radius:var(--radius-control);border:1px solid var(--border-subtle);background:var(--surface-muted);font-size:var(--text-xs);color:var(--text-secondary)}' +
    '.fo-auto-bar.is-ok{border-color:var(--border);background:var(--ok-soft);color:var(--success)}' +
    '.fo-auto-bar.is-err{background:var(--danger-soft);color:var(--danger)}' +
    '.fo-auto-dot{width:7px;height:7px;border-radius:50%;background:currentColor;flex-shrink:0}' +
    '.fo-auto-txt{display:inline-flex;align-items:center;gap:8px;font-variant-numeric:tabular-nums}' +
    '.bl-box{padding:14px;border:1px solid var(--border);border-radius:12px;background:var(--surface-muted);display:flex;flex-direction:column;gap:12px}' +
    '.bl-box-head{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px}' +
    '.bl-box-title{display:inline-flex;align-items:center;gap:8px;font-size:var(--text-field);font-weight:500;color:var(--foreground)}' +
    '.bl-box-title .count{height:24px;padding:0 8px;background:var(--surface);border:1px solid var(--border);color:var(--text-secondary)}' +
    '.link-btn-danger{color:var(--danger)}' +
    '.link-btn-danger:hover:not(:disabled){background:var(--danger-soft);border-color:var(--danger);color:var(--danger)}' +
    '.bl-box-body{display:flex;flex-direction:column;gap:10px}' +
    '.bl-form{display:grid;grid-template-columns:repeat(3,minmax(0,1fr)) auto;gap:8px;align-items:center}' +
    '.bl-inp{width:100%;border-color:var(--border)}' +
    '.bl-list{position:relative;display:flex;flex-direction:column;border:1px solid var(--border);border-radius:10px;background:var(--surface);max-height:290px;overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;-webkit-overflow-scrolling:touch}' +
    '.bl-list:empty{display:none}' +
    '.bl-empty{padding:20px 14px;text-align:center;font-size:var(--text-sm);color:var(--text-muted)}' +
    '.bl-item{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 12px;background:var(--surface);border-top:1px solid var(--border-subtle);flex-shrink:0;transition:background-color var(--duration-instant) var(--ease-standard)}' +
    '.bl-item:first-child{border-top:0}' +
    '.bl-item:hover{background:var(--surface-muted)}' +
    '.bl-top{display:flex;align-items:center;flex-wrap:wrap;gap:6px}' +
    '.bl-meta{display:flex;flex-direction:column;gap:4px;min-width:0;flex:1 1 auto}' +
    '.bl-tag{display:inline-flex;align-items:center;min-height:22px;padding:3px 7px;border-radius:6px;font-size:var(--text-xs);font-weight:500;line-height:1.25;max-width:100%;word-break:break-word;background:var(--surface-muted);color:var(--text-secondary)}' +
    '.bl-tag.is-auto{background:var(--warn-soft);color:var(--warning)}' +
    '.bl-tag.is-man{background:var(--info-soft);color:var(--info)}' +
    '.bl-prov{font-size:var(--text-sm);font-weight:500;color:var(--foreground)}' +
    '.bl-date{font-size:var(--text-xs);color:var(--text-muted);font-variant-numeric:tabular-nums;white-space:nowrap}' +
    '.bl-sub{font-family:var(--font-mono);font-size:var(--text-xs);color:var(--text-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
    '.bl-del{display:inline-flex;align-items:center;justify-content:center;height:28px;padding:0 10px;border-radius:var(--radius-item);border:1px solid var(--border);background:var(--surface);color:var(--danger);font-size:var(--text-xs);font-weight:500;line-height:1;flex-shrink:0;transition:background-color var(--duration-instant) var(--ease-standard),border-color var(--duration-instant) var(--ease-standard)}' +
    '.bl-del:hover{background:var(--danger-soft);border-color:var(--danger);color:var(--danger)}' +
    '#dohCustomWrap{padding-top:10px;padding-bottom:10px;gap:8px}' +
    '#dohCustomInp{flex:1 1 auto;height:34px;font-size:var(--text-sm)}' +
    '.bk-actions{display:flex;align-items:center;flex-wrap:wrap;gap:8px}' +
    '.bk-paste{display:flex;flex-direction:column;gap:10px;margin-top:12px;padding-top:12px;border-top:1px solid var(--border-subtle)}' +
    '.bk-ta{width:100%;min-height:110px;padding:10px 12px;border-radius:var(--radius-control);border:1px solid var(--border-strong);background:var(--surface);color:var(--foreground);font-family:var(--font-mono);font-size:var(--text-xs);resize:vertical}' +
    '.sup-social-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;padding-bottom:14px}' +
    '.sup-social-card{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:12px 14px;border-radius:12px;border:1px solid var(--border);background:var(--surface);text-decoration:none;min-width:0;transition:background-color var(--duration-instant) var(--ease-standard),border-color var(--duration-instant) var(--ease-standard)}' +
    '.sup-social-card:hover{background:var(--surface-muted);border-color:var(--border-strong)}' +
    '.sup-social-left{display:flex;align-items:center;gap:10px;min-width:0}' +
    '.sup-social-ico{display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;flex-shrink:0}' +
    '.sup-social-card.is-discord{background:rgba(88,101,242,.09);border-color:rgba(88,101,242,.26)}' +
    '.sup-social-card.is-discord:hover{background:rgba(88,101,242,.16);border-color:rgba(88,101,242,.46)}' +
    '.sup-social-card.is-discord .sup-social-ico,.sup-social-card.is-discord .sup-social-arr{color:#5865F2}' +
    '.sup-social-card.is-telegram{background:rgba(38,165,228,.09);border-color:rgba(38,165,228,.26)}' +
    '.sup-social-card.is-telegram:hover{background:rgba(38,165,228,.16);border-color:rgba(38,165,228,.46)}' +
    '.sup-social-card.is-telegram .sup-social-ico,.sup-social-card.is-telegram .sup-social-arr{color:#26A5E4}' +
    '.sup-social-card.is-github{background:rgba(113,113,122,.10);border-color:rgba(113,113,122,.28)}' +
    '.sup-social-card.is-github:hover{background:rgba(113,113,122,.17);border-color:rgba(113,113,122,.46)}' +
    '.sup-social-card.is-github .sup-social-ico{color:var(--foreground)}' +
    '.sup-social-card.is-github .sup-social-arr{color:var(--text-secondary)}' +
    '.sup-social-txt{display:flex;flex-direction:column;gap:2px;min-width:0}' +
    '.sup-social-name{font-size:var(--text-field);font-weight:500;color:var(--foreground);line-height:1.25}' +
    '.sup-social-sub{font-size:var(--text-xs);color:var(--text-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
    '.sup-social-arr{width:15px;height:15px;color:var(--text-muted);flex-shrink:0}' +
    '.support-row{display:flex;align-items:center;justify-content:space-between;gap:16px}' +
    '.support-btn{flex-shrink:0}' +
    '.tel-badge{display:inline-flex;align-items:center;height:24px;padding:0 10px;border-radius:var(--radius-pill);font-size:var(--text-xs);font-weight:500;background:var(--surface-muted);color:var(--text-secondary)}' +
    '.tel-badge.is-on{background:var(--ok-soft);color:var(--success)}' +
    '.tel-badge.is-pending{background:var(--warn-soft);color:var(--warning)}' +
    '.tel-inline-msg{display:block;margin-top:4px;font-size:var(--text-xs);font-weight:500;color:var(--text-secondary)}' +
    '.tel-inline-msg.is-ok{color:var(--success)}' +
    '.tel-inline-msg.is-err{color:var(--danger)}' +
    '.tel-consent-body{font-size:var(--text-field);color:var(--text-secondary);line-height:1.55}' +
    '.diag-ctrl-row{display:flex;align-items:center;flex-wrap:wrap;gap:8px}' +
    '.diag-ctrl-row .arc-select{min-width:220px}' +
    '.diag-ctrl-row .cr-inp{flex:1 1 200px}' +
    '.diag-res{display:flex;flex-direction:column;gap:12px}' +
    '.diag-grid{display:flex;flex-direction:column;gap:10px}' +
    '.diag-infra-row{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}' +
    '.diag-infra{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 12px;border-radius:10px;border:1px solid var(--border);background:var(--surface)}' +
    '.diag-infra-l{display:flex;align-items:center;gap:8px;min-width:0}' +
    '.diag-infra-name{font-size:var(--text-sm);font-weight:500;color:var(--foreground);white-space:nowrap}' +
    '.diag-infra-val{font-size:var(--text-xs);color:var(--text-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
    '.diag-src-row{display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:10px}' +
    '.diag-card{display:flex;flex-direction:column;gap:8px;padding:14px 16px;border-radius:12px;border:1px solid var(--border);background:var(--surface)}' +
    '.diag-card-top{display:flex;align-items:center;justify-content:space-between;gap:8px}' +
    '.diag-card-title{display:inline-flex;align-items:center;gap:7px;font-size:var(--text-sm);font-weight:500;color:var(--foreground);min-width:0}' +
    '.diag-dot{width:7px;height:7px;border-radius:50%;background:var(--text-muted);flex-shrink:0}' +
    '.diag-dot.is-ok{background:var(--success)}' +
    '.diag-dot.is-warn{background:var(--warning)}' +
    '.diag-dot.is-err{background:var(--danger)}' +
    '.diag-metric{display:flex;align-items:baseline;gap:5px;color:var(--foreground)}' +
    '.diag-metric.is-err{color:var(--danger)}' +
    '.diag-num{font-family:var(--font-display);font-size:var(--text-xl);font-weight:500;letter-spacing:-.02em;font-variant-numeric:tabular-nums;line-height:1.1}' +
    '.diag-unit{font-size:var(--text-xs);color:var(--text-muted)}' +
    '.diag-tags{display:flex;flex-wrap:wrap;gap:5px}' +
    '.diag-tag{display:inline-flex;align-items:center;height:20px;padding:0 7px;border-radius:6px;background:var(--surface-muted);color:var(--text-secondary);font-size:var(--text-xs);font-weight:500;font-variant-numeric:tabular-nums}' +
    '.diag-tag.is-4k{background:var(--violet-soft);color:var(--tone-violet)}' +
    '.diag-hints{display:flex;flex-direction:column;gap:6px;padding:12px 14px;border-radius:10px;border:1px solid var(--border-subtle);background:var(--surface-muted)}' +
    '.diag-hints:empty{display:none}' +
    '.diag-hint-row{display:flex;align-items:flex-start;gap:8px;font-size:var(--text-sm);color:var(--text-secondary);line-height:1.45}' +
    '.diag-hint-row svg{width:15px;height:15px;flex-shrink:0;margin-top:2px}' +
    '.inst-card,.don-card{background:var(--surface);border:1px solid var(--border);border-radius:var(--radius-surface);padding:18px;display:flex;flex-direction:column;gap:14px;box-shadow:var(--shadow-resting);min-width:0}' +
    '.inst-banner{display:flex;align-items:center;gap:9px}' +
    '.inst-ico{width:18px;height:18px;color:var(--text-secondary);flex-shrink:0}' +
    '.inst-title,.don-title{font-size:var(--text-base);font-weight:500;color:var(--foreground);letter-spacing:-.015em}' +
    '.inst-block{display:flex;flex-direction:column;gap:8px}' +
    '.preview-lbl{font-size:var(--text-xs);color:var(--text-secondary);line-height:1.4}' +
    '.preview-chips{display:flex;flex-wrap:wrap;gap:6px}' +
    '.p-chip{display:inline-flex;align-items:center;height:24px;padding:0 8px;border-radius:6px;background:var(--surface-muted);border:1px solid var(--border-subtle);color:var(--text-secondary);font-size:var(--text-xs);font-weight:500;font-variant-numeric:tabular-nums}' +
    '.lan-box{display:flex;flex-direction:column;gap:10px;padding-top:14px;border-top:1px solid var(--border-subtle)}' +
    '.lan-head{display:flex;align-items:center;justify-content:space-between;gap:8px}' +
    '.lan-switch{display:inline-flex;align-items:center;gap:7px;font-size:var(--text-sm);font-weight:500;color:var(--foreground);min-width:0}' +
    '.lan-head-right .lan-switch{flex:0 0 auto;gap:0}.lan-box.is-busy .lan-switch{opacity:.48;pointer-events:none;cursor:not-allowed}.lan-box.is-busy .lan-badge{opacity:.75}' +
    '.lan-ico{width:15px;height:15px;color:var(--text-secondary);flex-shrink:0}' +
    '.lan-head-right{display:inline-flex;align-items:center;gap:6px;flex-shrink:0}' +
    '.lan-badge{display:inline-flex;align-items:center;height:22px;padding:0 8px;border-radius:6px;background:var(--surface-muted);color:var(--text-muted);font-size:var(--text-xs);font-weight:500}' +
    '.lan-badge.is-on{background:var(--ok-soft);color:var(--success)}' +
    '.lan-refresh{display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;padding:0;border-radius:7px;border:1px solid var(--border);background:var(--surface);color:var(--text-secondary)}' +
    '.lan-refresh:hover{background:var(--surface-muted);color:var(--foreground)}' +
    '.lan-details{display:flex;flex-direction:column;gap:8px}' +
    '.lan-ips{display:flex;flex-wrap:wrap;gap:6px}' +
    '.lan-ip-chip{display:inline-flex;align-items:center;gap:5px;height:28px;padding:0 9px;border-radius:var(--radius-item);border:1px solid var(--border);background:var(--surface);color:var(--text-secondary);font-family:var(--font-mono);font-size:var(--text-xs)}' +
    '.lan-ip-chip:hover{background:var(--surface-muted);border-color:var(--border-strong);color:var(--foreground)}' +
    '.lan-ip-chip.is-active{background:var(--accent-subtle);border-color:var(--accent-border);color:var(--foreground)}' +
    '.lan-iface{font-family:var(--font-body);color:var(--text-muted)}' +
    '.lan-hint{font-size:var(--text-xs);color:var(--text-secondary);line-height:1.4}' +
    '.lan-hint.is-err{color:var(--danger)}' +
    '.inst-url-wrap{position:relative;display:flex;align-items:center}' +
    '.inst-url{display:block;width:100%;height:40px;padding:10px 40px 10px 12px;border-radius:var(--radius-control);border:1px solid var(--border);background:var(--surface-muted);color:var(--text-secondary);font-family:var(--font-mono);font-size:var(--text-xs);line-height:18px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
    '.inst-url-copy{position:absolute;top:50%;right:6px;transform:translateY(-50%);display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;padding:0;border-radius:7px;border:1px solid var(--border);background:var(--surface);color:var(--text-secondary)}' +
    '.inst-url-copy:hover{background:var(--surface-active);color:var(--foreground)}' +
    '.qr-box{display:flex;flex-direction:column;align-items:center;gap:10px;padding:14px;border-radius:12px;border:1px solid var(--border-subtle);background:var(--surface-muted)}' +
    '.qr-svg-wrap{background:#ffffff;padding:10px;border-radius:10px;border:1px solid var(--border);line-height:0}' +
    '.qr-svg-wrap svg{display:block;width:152px;height:152px;shape-rendering:crispEdges}' +
    '.qr-hint{font-size:var(--text-xs);color:var(--text-secondary);text-align:center;line-height:1.4}' +
    '.inst-actions{display:grid;grid-template-columns:1fr auto;gap:8px}' +
    '.inst-save{height:var(--control-height-lg);background:var(--accent);border-color:var(--accent);color:var(--accent-foreground);font-size:var(--text-field)}' +
    '.inst-save:hover:not(:disabled){background:var(--accent-hover);border-color:var(--accent-hover)}' +
    '.inst-sub{height:var(--control-height-lg);background:var(--surface);border-color:var(--border);color:var(--foreground)}' +
    '#stremioBtn{grid-column:1/-1}' +
    '.don-banner{display:grid;grid-template-columns:auto 1fr auto;align-items:center;gap:6px 10px}' +
    '.don-ico{width:20px;height:20px;display:block;flex-shrink:0}' +
    '.don-banner-right{display:inline-flex;align-items:center;gap:6px}' +
    '.don-status{font-size:var(--text-xs);font-weight:500;color:var(--success);opacity:0;transition:opacity var(--duration-fast) var(--ease-standard)}' +
    '.don-status.is-show{opacity:1}' +
    '.don-status:empty{display:none}' +
    '.don-toggle{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;padding:0;border-radius:var(--radius-item);border:1px solid var(--border);background:var(--surface);color:var(--text-secondary);transition:background-color var(--duration-instant) var(--ease-standard),transform var(--duration-fast) var(--ease-standard)}' +
    '.don-toggle:hover{background:var(--surface-muted);color:var(--foreground)}' +
    '.don-toggle svg{transition:transform var(--duration-fast) var(--ease-standard)}' +
    '.don-card.is-collapsed{padding:14px 18px;gap:0}' +
    '.don-card.is-collapsed .don-desc,.don-card.is-collapsed .don-body{display:none}' +
    '.don-card.is-collapsed .don-toggle svg{transform:rotate(-90deg)}' +
    '.don-desc{grid-column:1/-1;font-size:var(--text-xs);color:var(--text-secondary);line-height:1.45}' +
    '.don-body{display:flex;flex-direction:column;gap:8px}' +
    '.don-bmc{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 12px;border-radius:12px;border:1px solid #eab308;background:#ffdd00;color:#18181b;text-decoration:none;transition:background-color var(--duration-instant) var(--ease-standard),border-color var(--duration-instant) var(--ease-standard)}' +
    '.don-bmc:hover{background:#facc15;border-color:#ca8a04}' +
    '.don-bmc-left{display:flex;align-items:center;gap:10px;min-width:0}' +
    '.don-bmc-ico{display:inline-flex;align-items:center;justify-content:center;color:#18181b;flex-shrink:0}' +
    '.don-bmc-txt{display:flex;flex-direction:column;gap:2px;min-width:0}' +
    '.don-bmc-name{font-size:var(--text-sm);font-weight:500;color:#18181b;line-height:1.25}' +
    '.don-bmc-sub{font-size:var(--text-xs);color:#423306;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
    '.don-bmc-arr{width:15px;height:15px;color:#18181b;flex-shrink:0}' +
    '.don-row{display:grid;grid-template-columns:1fr auto;gap:8px;align-items:center;padding:10px 12px;border-radius:12px;border:1px solid var(--border);background:var(--surface)}' +
    '.don-row.is-xlayer{background:#3f3f46;border-color:#71717a}' +
    '.don-row.is-arbitrum{background:#1b4d89;border-color:#28a0f0}' +
    '.don-net-lbl{display:inline-flex;align-items:center;gap:7px;font-size:var(--text-xs);font-weight:500;color:#ffffff}' +
    '.don-net-ico{display:block;flex-shrink:0}' +
    '.don-row.is-xlayer .don-net-ico{color:#ffffff}' +
    '.don-row.is-arbitrum .don-net-ico{color:#7dd3fc}' +
    '.don-copy{display:inline-flex;align-items:center;gap:5px;height:26px;padding:0 9px;border-radius:7px;border:1px solid var(--border);background:var(--surface);color:var(--text-secondary);font-size:var(--text-xs);font-weight:500;transition:background-color var(--duration-instant) var(--ease-standard),border-color var(--duration-instant) var(--ease-standard)}' +
    '.don-row.is-xlayer .don-copy{background:#52525b;border-color:#71717a;color:#ffffff}' +
    '.don-row.is-xlayer .don-copy:hover{background:#63636e;border-color:#a1a1aa;color:#ffffff}' +
    '.don-row.is-arbitrum .don-copy{background:#0e63b8;border-color:#38bdf8;color:#ffffff}' +
    '.don-row.is-arbitrum .don-copy:hover{background:#1574d4;border-color:#7dd3fc;color:#ffffff}' +
    '.don-row .don-copy.is-done{background:#046c4e;border-color:#34d399;color:#ffffff}' +
    '.don-addr{grid-column:1/-1;padding:7px 9px;border-radius:var(--radius-item);background:var(--surface-muted);color:var(--text-secondary);font-size:var(--text-xs);word-break:break-all;line-height:1.35}' +
    '.don-row.is-xlayer .don-addr{background:#18181b;border:1px solid #52525b;color:#f4f4f5}' +
    '.don-row.is-arbitrum .don-addr{background:#0d223d;border:1px solid #28a0f0;color:#e0f2fe}' +
    '.modal-backdrop{position:fixed;top:0;right:0;bottom:0;left:0;z-index:200;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(0,0,0,.48);-webkit-backdrop-filter:blur(4px);backdrop-filter:blur(4px)}' +
    '.modal-card{width:100%;max-width:520px;max-height:90vh;display:flex;flex-direction:column;border-radius:var(--radius-surface);border:1px solid var(--border);background:var(--surface-raised);box-shadow:var(--shadow-floating);overflow:hidden}' +
    '.modal-card.is-notif{max-width:580px}' +
    '.modal-card.is-consent{max-width:460px}' +
    '.modal-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:16px 20px;border-bottom:1px solid var(--border-subtle);background:transparent}' +
    '.modal-title-row{display:inline-flex;align-items:center;gap:10px;min-width:0}' +
    '.modal-ico{width:20px;height:20px;color:var(--text-secondary);flex-shrink:0}' +
    '.modal-ico.is-suggest{color:var(--tone-violet)}' +
    '.modal-ico.is-danger{color:var(--danger)}' +
    '.modal-title{font-size:var(--text-lg);font-weight:500;color:var(--foreground);letter-spacing:-.02em}' +
    '.modal-close{display:inline-flex;align-items:center;justify-content:center;width:32px;height:32px;padding:0;border-radius:var(--radius-item);border:1px solid transparent;background:transparent;color:var(--text-secondary);font-size:20px;line-height:1}' +
    '.modal-close:hover{background:var(--surface-muted);color:var(--foreground)}' +
    '.modal-body{padding:16px 20px;overflow-y:auto;display:flex;flex-direction:column;gap:14px}' +
    '.modal-sub{font-size:var(--text-sm);color:var(--text-secondary);line-height:1.45}' +
    '.modal-field{display:flex;flex-direction:column;gap:6px}' +
    '.modal-lbl{font-size:var(--text-xs);font-weight:500;color:var(--foreground)}' +
    '.modal-msg{padding:10px 12px;border-radius:var(--radius-control);font-size:var(--text-sm);background:var(--surface-muted);color:var(--foreground)}' +
    '.modal-msg.is-ok{background:var(--ok-soft);color:var(--success)}' +
    '.modal-msg.is-err{background:var(--danger-soft);color:var(--danger)}' +
    '.modal-foot{display:flex;align-items:center;justify-content:flex-end;gap:8px;padding:14px 20px;border-top:1px solid var(--border-subtle);background:transparent}' +
    '.modal-foot.is-split{justify-content:space-between}' +
    '.bug-reasons{display:flex;flex-wrap:wrap;gap:6px}' +
    '.bug-chip{height:32px;padding:0 12px;border-radius:var(--radius-chip);border:1px solid var(--border);background:var(--surface);color:var(--text-secondary);font-size:var(--text-xs);font-weight:500;transition:background-color var(--duration-instant) var(--ease-standard),border-color var(--duration-instant) var(--ease-standard),color var(--duration-instant) var(--ease-standard)}' +
    '.bug-chip:hover,.bug-chip.is-suggest:hover{background:var(--surface-muted);border-color:var(--border-strong);color:var(--foreground)}' +
    '.bug-chip.is-active,.bug-chip.is-suggest.is-active{background:var(--accent);border-color:var(--accent);color:var(--accent-foreground)}' +
    '.bug-textarea{width:100%;min-height:96px;padding:10px 12px;border-radius:var(--radius-control);border:1px solid var(--border-strong);background:var(--surface);color:var(--foreground);font-size:var(--text-field);line-height:1.45;resize:vertical}' +
    '.bug-info{display:flex;flex-direction:column;gap:4px;padding:10px 12px;border-radius:var(--radius-control);background:var(--surface-muted);border:1px solid var(--border-subtle);font-size:var(--text-xs);color:var(--text-secondary);line-height:1.45}' +
    '.bug-info-title{font-weight:500;color:var(--foreground)}' +
    '.bug-log-list{font-family:var(--font-mono);font-size:var(--text-xs);color:var(--text-muted);word-break:break-all}' +
    '.bug-chk-row{display:flex;align-items:flex-start;gap:8px;cursor:pointer;font-size:var(--text-sm);color:var(--foreground);line-height:1.4}' +
    '.bug-chk-row input{margin-top:3px;accent-color:var(--accent)}' +
    '.suggest-inp{width:100%}' +
    '.is-mono{font-family:var(--font-mono)}' +
    '.is-plain{background:transparent;border-color:transparent}' +
    '@media (min-width:1040px){.layout{grid-template-columns:minmax(0,1fr) 340px}.col-side{display:flex;position:sticky;top:calc(var(--topnav-h,56px) + 16px);max-height:calc(100vh - var(--topnav-h,56px) - 80px);overflow-y:auto;overscroll-behavior:contain;padding-right:2px}.nav-inst{display:none}.app[data-pane="kurulum"] .col-main{display:flex}}' +
    '@media (max-width:1039px){.app:not([data-pane="kurulum"]) .hdr-install{display:inline-flex}.col-side{position:static}}' +
    '@supports not (inset:0){.hdr>*+*,.hdr-right>*+*,.hdr-ctrls>*+*,.topnav-in>*+*,.topnav-nav>*+*,.panel-head>*+*,.panel-actions>*+*,.cr-form>*+*,.bk-actions>*+*,.upd-top>*+*,.upd-act>*+*,.trcat-chips>*+*,.sort-list>*+*,.hub-order-list>*+*,.preview-chips>*+*,.seg>*+*,.settings-jump>*+*,.mod-row-ctrl>*+*{margin-left:8px}.col-main>*+*,.col-side>*+*,.inst-card>*+*,.repo-groups>*+*,.cr-list>*+*{margin-top:10px}}' +
    '@media (max-width:768px){.topnav-in{flex-direction:column;align-items:stretch;gap:8px;min-height:0;padding:10px 14px}.topnav-in>*+*{margin-left:0}.topnav-brand{width:100%;flex-wrap:wrap;gap:8px 10px}.topnav-social{margin-inline-start:auto;border-left:0;padding-left:0;gap:4px}.apk-ctrls{margin-left:0;flex-wrap:wrap}.topnav-brand.has-apk{flex-wrap:nowrap;gap:8px}.topnav-brand.has-apk .topnav-home{order:1}.topnav-brand.has-apk .apk-ctrls{order:2;flex:1 1 auto;min-width:0;justify-content:center;flex-wrap:nowrap;margin-left:0;overflow-x:auto;scrollbar-width:none;-webkit-overflow-scrolling:touch}.topnav-brand.has-apk .apk-ctrls::-webkit-scrollbar{display:none}.topnav-brand.has-apk .topnav-social{order:3;margin-inline-start:0}.topnav-nav{width:100%;padding:3px;border-radius:12px;overflow-x:auto;scrollbar-width:none;-webkit-overflow-scrolling:touch}.topnav-nav::-webkit-scrollbar{display:none}.nav-item{flex:1 1 auto;justify-content:center}.cr-form,.cr-form-m3u{grid-template-columns:1fr}.bl-form,.mdb-form-row{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.cat-ctrl-grid,.mix-prio-grid,.sup-social-grid,.diag-infra-row{grid-template-columns:1fr}.preset-strip-btns{grid-template-columns:1fr}}' +
    '@media (max-width:640px){:root{--text-field:16px;--radius-surface:16px}.topnav-in{padding:8px 12px;gap:7px}.topnav-social{gap:2px}.brand-logo{width:36px;height:36px;border-radius:10px}.side-name{font-size:18px}.hdr-github,.hdr-discord,.hdr-telegram{width:36px;height:36px;min-width:36px;min-height:36px}.hdr-github svg,.hdr-discord svg,.hdr-telegram svg{width:21px;height:21px}.topnav-brand.has-apk{gap:6px}.topnav-brand.has-apk .topnav-home{gap:6px}.topnav-brand.has-apk .brand-logo{width:30px;height:30px;border-radius:8px}.topnav-brand.has-apk .side-name{font-size:14.5px}.topnav-brand.has-apk .apk-ctrls{gap:4px}.topnav-brand.has-apk .apk-pill{height:24px;padding:0 7px;font-size:11px;gap:4px}.topnav-brand.has-apk .apk-dot{width:5px;height:5px}.topnav-brand.has-apk .topnav-social{gap:1px}.topnav-brand.has-apk .hdr-github,.topnav-brand.has-apk .hdr-discord,.topnav-brand.has-apk .hdr-telegram{width:28px;height:28px;min-width:28px;min-height:28px}.topnav-brand.has-apk .hdr-github svg,.topnav-brand.has-apk .hdr-discord svg,.topnav-brand.has-apk .hdr-telegram svg{width:17px;height:17px}.topnav-nav{gap:2px}.nav-item{flex:0 0 auto;flex-direction:row;justify-content:center;align-items:center;height:32px;padding:0 9px;border-radius:9px;font-size:12px;gap:5px;white-space:nowrap}.nav-ico{display:inline-flex;width:14px;height:14px;flex-shrink:0}.nav-ico svg{width:14px;height:14px}.shell{padding:10px 12px 24px}.layout,.col-main{gap:12px}.pane{gap:12px}.hdr{display:flex;align-items:center;flex-wrap:wrap;gap:5px;margin-bottom:10px}.hdr>*+*{margin-left:0}.hdr-right{display:contents}.hdr-right>*+*{margin-left:0}.pane-title{order:1;flex:1 1 auto;min-width:0;font-size:17px;line-height:1.2;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.upd-bar{order:2;flex:0 0 auto;min-height:30px;height:30px;padding:0 4px 0 8px;border-radius:8px;gap:3px}.upd-bar .upd-top{gap:3px}.upd-bar .upd-left{gap:5px}.upd-bar.is-avail,.upd-bar.is-busy,.upd-bar.is-err{order:4;flex:1 0 100%;width:100%;height:auto;padding:8px 12px}.hdr-ctrls{order:3;flex:0 0 auto;display:inline-flex;align-items:center;gap:4px}.app:not([data-pane="kurulum"]) .hdr-install{display:none}.upd-msg{font-size:11px}.upd-act{gap:3px}#updCheckBtn{width:20px;height:20px;min-width:20px;min-height:20px;padding:0}#updCheckBtn svg{width:12px;height:12px}.arc-select--compact{width:100%}.btn,.arc-select__trigger,.sel,.cr-inp,.bl-inp,.rpdb-inp,.col-link-inp,.suggest-inp,.search-inp,.src-search,#dohCustomInp{min-height:40px}.btn-sm{min-height:34px;height:34px}.ui-lang-wrap{flex:0 0 auto;margin-inline-end:0}.ui-lang-wrap .arc-select--compact{width:auto}.ui-lang-wrap .arc-select__trigger{min-height:30px;height:30px;padding:0 21px 0 7px;gap:4px;font-size:11.5px;border-radius:8px;max-width:104px}.ui-lang-wrap .arc-select__indicator{right:5px}.hdr-ctrls .icon-btn{width:30px;height:30px;border-radius:8px}.hdr-ctrls .icon-btn svg{width:15px;height:15px}#notifBannerCloseBtn{width:36px;height:36px;min-width:36px;min-height:36px}input[type="text"],input[type="url"],input[type="password"],input[type="search"],input[type="number"],textarea,.search-inp,.src-search,.cr-inp,.bl-inp,.rpdb-inp,.col-link-inp,.suggest-inp,.tor-num-inp,.tor-txt-inp,.bk-ta,.bug-textarea,#dohCustomInp,#colLinkUrl{font-size:16px}.panel-head,.panel-body,.preset-strip,.inst-card{padding-left:14px;padding-right:14px}.panel-head{padding-top:13px;padding-bottom:13px;gap:10px}.panel-head>.panel-title-wrap{flex:1 1 180px;min-width:0}.panel-actions{gap:5px}.panel-actions .count{height:24px;padding:0 7px;font-size:11px;white-space:nowrap}.panel-actions .link-btn{height:28px;padding:0 7px;font-size:11px;white-space:nowrap}#sec-custom-repos .panel-head{flex-wrap:nowrap;gap:6px}#sec-custom-repos .panel-title-wrap{flex:1 1 auto;min-width:0;gap:7px}#sec-custom-repos .panel-title{font-size:13.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}#sec-mix .panel-head,#sec-tor-settings .panel-head{flex-wrap:nowrap;align-items:flex-start}#sec-mix .panel-title-wrap,#sec-tor-settings .panel-title-wrap{flex:1 1 auto;align-items:flex-start}#sec-mix .panel-ico,#sec-tor-settings .panel-ico{margin-top:2px}#sec-mix .panel-actions,#sec-tor-settings .panel-actions{flex-shrink:0;margin-top:1px}#sec-custom-repos .panel-head,#sec-custom-m3u .panel-head,#sec-support .panel-head{align-items:center}#sec-custom-repos .panel-actions,#sec-custom-m3u .panel-actions,#sec-support .panel-actions{flex-shrink:0}#sec-langs .panel-actions{width:100%}#sec-langs .panel-actions .link-btn{flex:1 1 auto;height:30px;padding:0 8px;font-size:11.5px;justify-content:center}#sec-langs #langOnlySel{flex:0 0 auto;min-width:44px}#sec-quals .panel-head,#reposPanel .panel-head,#sec-tor-sources .panel-head,#sec-livetv-sources .panel-head,#sec-kt-sources .panel-head,#sec-catalog-vis .panel-head{gap:8px 5px}#sec-quals .panel-title-wrap,#reposPanel .panel-title-wrap,#sec-tor-sources .panel-title-wrap,#sec-livetv-sources .panel-title-wrap,#sec-kt-sources .panel-title-wrap,#sec-catalog-vis .panel-title-wrap{order:1;flex:1 1 0;min-width:0;gap:7px}#sec-quals .panel-title,#reposPanel .panel-title,#sec-tor-sources .panel-title,#sec-livetv-sources .panel-title,#sec-kt-sources .panel-title,#sec-catalog-vis .panel-title,#sec-support .panel-title{font-size:13.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}#sec-quals .panel-actions,#reposPanel .panel-actions,#sec-tor-sources .panel-actions,#sec-livetv-sources .panel-actions,#sec-kt-sources .panel-actions,#sec-catalog-vis .panel-actions{display:contents}#sec-quals .panel-actions>.count,#reposPanel .panel-actions>.count,#sec-tor-sources .panel-actions>.count,#sec-livetv-sources .panel-actions>.count,#sec-kt-sources .panel-actions>.count,#sec-catalog-vis .panel-actions>.count{order:2;flex:0 0 auto;margin-inline-start:auto;height:24px;padding:0 7px;font-size:11px;white-space:nowrap}#sec-quals .panel-head::after,#reposPanel .panel-head::after,#sec-tor-sources .panel-head::after,#sec-catalog-vis .panel-head::after{content:"";order:3;flex:1 0 100%;height:0;margin-top:-8px}#sec-livetv-sources .panel-actions>.lang-head-search,#sec-kt-sources .panel-actions>.lang-head-search{order:3;flex:1 0 100%;width:100%}#sec-quals .panel-actions>.link-btn,#reposPanel .panel-actions>.link-btn,#sec-tor-sources .panel-actions>.link-btn,#sec-livetv-sources .panel-actions>.link-btn,#sec-kt-sources .panel-actions>.link-btn,#sec-catalog-vis .panel-actions>.link-btn{order:4;flex:1 1 auto;min-width:0;height:30px;padding:0 6px;font-size:11px;gap:3px;justify-content:center;white-space:nowrap}.lang-head-search{flex:1 1 100%;width:100%}.repo-groups{max-height:400px}.repo-ghead{flex-wrap:wrap;gap:6px 10px;padding:10px 12px;align-items:center}.repo-gtog{flex:1 1 100%;width:100%;padding:0}.repo-gtog-txt{white-space:normal;overflow:visible;text-overflow:clip;line-height:1.3}.repo-gact{width:100%;justify-content:space-between;padding-left:22px;flex-wrap:wrap;gap:6px}.repo-gact .count{height:24px;padding:0 8px;font-size:11.5px;min-width:0;max-width:100%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.src-search{width:100%}.mix-row,.mix-row-top,.support-row{flex-direction:column;align-items:stretch;gap:10px}label.mix-row{flex-direction:row;align-items:flex-start;justify-content:space-between;gap:12px}label.mix-row>.mix-ctrl{width:auto;justify-content:flex-end;flex-shrink:0;padding-top:1px}.mix-ctrl{width:100%;justify-content:flex-start;min-width:0}.mix-ctrl--select{min-width:0;width:100%}.mix-ctrl--debrid{align-items:stretch;min-width:0;width:100%}.mod-main{grid-gap:6px 10px;gap:6px 10px;align-content:start}.mod-title{align-self:center;font-size:15px}.mod-main>.mod-row-ctrl{grid-row:1;width:auto;justify-content:flex-end;align-self:center;gap:8px;padding-top:0}.mod-hint{grid-column:1 / -1;grid-row:2}.mod-cfg-link{height:28px;padding:0 8px;gap:4px;font-size:12px}.mod-cfg-link svg{width:12px;height:12px}.lim-ctrls{width:100%;justify-content:flex-start;align-items:center;gap:6px}.lim-ctrls .quick-chips{flex:1 1 100%;display:flex;flex-wrap:nowrap;gap:4px}.lim-ctrls .qchip{flex:1 1 0;min-width:0;padding:0 4px;height:30px;font-size:11.5px;justify-content:center}.sort-top{align-items:flex-start;gap:8px}#sortPresets{display:flex;flex-wrap:wrap;width:100%;gap:6px}#sortPresets .qchip{flex:0 1 auto;min-width:0;max-width:100%;height:30px;padding:0 10px;font-size:11.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.mix-row .seg,.mix-row-top .seg{display:flex;width:100%;max-width:100%;min-width:0}.mix-row .seg button,.mix-row-top .seg button{flex:1 1 auto;min-width:0;height:auto;min-height:32px;padding:5px 7px;font-size:11.5px;line-height:1.2;white-space:normal;text-align:center}#dohModeSeg{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));width:100%;gap:3px;height:auto}#dohModeSeg button{width:100%;min-height:32px;height:auto;padding:5px 6px;font-size:12px}.seg.seg-full button{padding:0 6px;font-size:12px}.cat-vis-lbl{flex:0 0 100%;margin-right:0;margin-bottom:2px}.compat-left .cat-cfg-sublbl{flex:0 0 100%;margin-right:0}.compat-right{width:100%;justify-content:space-between}.compat-right .arc-select--compact{width:auto;min-width:130px}.bl-item{align-items:flex-start;gap:10px;padding:10px}.bl-top{gap:5px 6px}.fo-auto-bar{flex-wrap:nowrap;align-items:center;justify-content:space-between;gap:8px}.fo-auto-bar .btn-sm{flex-shrink:0;white-space:nowrap}.s-chip{gap:6px;padding:8px 9px}.s-left{gap:6px}.s-right{gap:4px}.s-move{gap:2px}.s-name{font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.s-dir{height:26px;padding:0 6px;font-size:11px}.s-chip .mv-btn{width:22px;height:26px}.s-on{width:24px;height:26px}.cr-addon{flex-direction:column;align-items:stretch;gap:8px}.cr-addon-ctrl{width:100%}.rpdb-ctrl,.col-link-ctrl{width:100%;flex-wrap:nowrap;gap:6px}.debrid-key-row{width:100%}#torDebridKeyInp{width:100%;flex:1 1 100%}.rpdb-inp,.col-link-inp{flex:1 1 0;min-width:0;width:auto}.rpdb-ctrl .btn,.col-link-ctrl .btn{flex-shrink:0;white-space:nowrap}#dohCustomWrap{flex-direction:row;align-items:center;gap:8px}.hub-sort-ctrl{min-width:0;width:100%}.lang-grid{grid-template-columns:repeat(auto-fill,minmax(165px,1fr))}.support-row .support-btn,.diag-ctrl-row .support-btn{width:100%}.diag-ctrl-row .arc-select{min-width:0;width:100%}.don-card,.don-card.is-collapsed{padding:14px}.don-card.is-collapsed{gap:0}.don-toggle{width:32px;height:32px;border-radius:8px}.float-save-bar{left:14px;right:14px;bottom:14px;gap:8px;transform:translateY(16px)}.float-save-bar.is-show{transform:translateY(0)}.float-save-btn{flex:1 1 auto;height:46px;border-radius:14px}.float-cancel-btn{flex:0 0 auto;height:46px;padding:0 16px;border-radius:14px}.arc-toasts{top:12px;left:12px;right:12px;bottom:auto;width:auto}}' +
    '@media (max-width:385px){.topnav-in{padding:8px 8px}.topnav-brand.has-apk{gap:4px}.topnav-brand.has-apk .topnav-home{gap:5px}.topnav-brand.has-apk .brand-logo{width:26px;height:26px;border-radius:7px}.topnav-brand.has-apk .side-name{font-size:13.5px}.topnav-brand.has-apk .apk-ctrls{gap:3px}.topnav-brand.has-apk .apk-pill{height:23px;padding:0 5.5px;font-size:10.5px;gap:3px}.topnav-brand.has-apk .hdr-github,.topnav-brand.has-apk .hdr-discord,.topnav-brand.has-apk .hdr-telegram{width:26px;height:26px;min-width:26px;min-height:26px}.topnav-brand.has-apk .hdr-github svg,.topnav-brand.has-apk .hdr-discord svg,.topnav-brand.has-apk .hdr-telegram svg{width:16px;height:16px}}' +
    '@media (max-width:520px){.qual-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}' +
    '@media (prefers-reduced-motion:reduce){html{scroll-behavior:auto}.btn,.link-btn,.nav-item,.preset-pill,.lang-item,.qual-item,.qchip,.trcat-chip,.src-chip,.switch-track,.switch-thumb,.arc-select__trigger,.arc-select__indicator,.arc-select__popover,.arc-option,.don-toggle,.don-toggle svg,.repo-chev,.upd-fill,.s-chip,.arc-toast{transition:none}}' +
    '</style></head><body><div class="app">' +
    '<div class="topnav">' +
    '<div class="topnav-in">' +
    '<div class="topnav-brand"><a class="topnav-home" href="#genel"><img class="brand-logo" src="/brand-icon.jpg" alt="Lanettirr" width="36" height="36" /><span class="side-name">Lanettirr</span></a><span class="topnav-social"><a class="hdr-github" href="https://github.com/0mamiis/lanettirr" target="_blank" rel="noopener noreferrer" aria-label="GitHub" title="GitHub"><svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0 1 12 6.844a9.59 9.59 0 0 1 2.504.337c1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.02 10.02 0 0 0 22 12.017C22 6.484 17.522 2 12 2z"/></svg></a><a class="hdr-discord" href="https://discord.gg/FSAVeeGHe" target="_blank" rel="noopener noreferrer" aria-label="Discord" title="Discord"><svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994a.076.076 0 0 0-.041-.106 13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.028zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z"/></svg></a><a class="hdr-telegram" href="https://t.me/+Aa-AmCLUCIo0ZDNk" target="_blank" rel="noopener noreferrer" aria-label="Telegram" title="Telegram"><svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z"/></svg></a></span><div class="apk-ctrls" id="apkCtrls"><span class="apk-pill apk-pill-stat" id="apkStatPill"><span class="apk-dot"></span><span id="apkStatTxt">5/5</span></span><button type="button" class="apk-pill apk-pill-warn hidden" id="apkBatBtn" data-i18n="apkBatBtn">' + esc(tr('apkBatBtn')) + '</button><button type="button" class="apk-pill" id="apkLogBtn" data-i18n="apkLogBtn">' + esc(tr('apkLogBtn')) + '</button><button type="button" class="apk-pill apk-pill-stop" id="apkStopBtn" data-i18n="apkStopBtn">' + esc(tr('apkStopBtn')) + '</button></div></div>' +
    '<nav class="topnav-nav" id="secNav" data-i18n-aria="navMenu" aria-label="' + esc(tr('navMenu')) + '">' +
    '<a class="nav-item is-active" href="#genel" data-pane="genel" aria-current="page"><span class="nav-ico" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9c-2.5-2.7-3.8-5.7-3.8-9S9.5 5.7 12 3z"/></svg></span><span class="nav-label" data-i18n="navGeneral">' + esc(tr('navGeneral')) + '</span></a>' +
    '<a class="nav-item" href="#kaynaklar" data-pane="kaynaklar"><span class="nav-ico" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3 3 8l9 5 9-5-9-5z"/><path d="m3 13 9 5 9-5"/></svg></span><span class="nav-label" data-i18n="navSources">' + esc(tr('navSources')) + '</span></a>' +
    '<a class="nav-item nav-inst" href="#kurulum" data-pane="kurulum"><span class="nav-ico" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19h14"/></svg></span><span class="nav-label" data-i18n="navInstall">' + esc(tr('navInstall')) + '</span></a>' +
    '<a class="nav-item" href="#siralama" data-pane="siralama"><span class="nav-ico" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/></svg></span><span class="nav-label" data-i18n="navSort">' + esc(tr('navSort')) + '</span></a>' +
    '<a class="nav-item" href="#destek" data-pane="destek"><span class="nav-ico" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l7 3v6c0 4.5-3 7.8-7 9-4-1.2-7-4.5-7-9V6l7-3z"/><path d="m9.5 12 1.8 1.8 3.4-3.6"/></svg></span><span class="nav-label" data-i18n="navHelp">' + esc(tr('navHelp')) + '</span></a>' +
    '</nav>' +
    '</div>' +
    '</div>' +
    '<main class="shell">' +
    (isRemoteTvAccess
      ? ('<div class="tv-remote-bar is-show" role="status">' +
          '<span><strong data-i18n="tvRemoteTitle">' + esc(tr('tvRemoteTitle')) + '</strong> <span data-i18n="tvRemoteDesc">' + esc(tr('tvRemoteDesc')) + '</span></span>' +
          '<span><span data-i18n="tvRemoteUrlLabel">' + esc(tr('tvRemoteUrlLabel')) + '</span> <code>http://127.0.0.1:' + esc(networkState.port || 17410) + '/saved/nuvio-repo/manifest.json</code></span>' +
        '</div>')
      : '') +
    '<header class="hdr">' +
      '<h1 class="pane-title" id="activePaneTitle" data-i18n="navGeneral">' + esc(tr('navGeneral')) + '</h1>' +
      '<div class="hdr-right">' +
        '<div class="upd-bar" id="updBar">' +
          '<div class="upd-top">' +
            '<div class="upd-left"><span class="upd-dot"></span><span class="upd-msg" id="updMsg">' + esc(tr('updChecking')) + '</span></div>' +
            '<div class="upd-act">' +
              '<span class="upd-pct hidden" id="updPct">0%</span>' +
              '<button type="button" class="link-btn hidden" id="updCheckBtn" data-i18n="updCheckBtn">' + esc(tr('updCheckBtn')) + '</button>' +
              '<button type="button" class="upd-btn upd-btn-primary hidden" id="updNowBtn" data-i18n="updNowBtn">' + esc(tr('updNowBtn')) + '</button>' +
              '<a class="upd-btn upd-btn-ghost hidden" id="updManualBtn" href="https://github.com/0mamiis/lanettirr" target="_blank" rel="noopener" data-i18n="updManualBtn">' + esc(tr('updManualBtn')) + '</a>' +
              '<button type="button" class="upd-btn upd-btn-ghost hidden" id="updReloadBtn" data-i18n="updReloadBtn">' + esc(tr('updReloadBtn')) + '</button>' +
            '</div>' +
          '</div>' +
          '<div class="upd-track hidden" id="updTrack"><div class="upd-fill" id="updFill"></div></div>' +
        '</div>' +
        '<div class="hdr-ctrls">' +
          '<div class="ui-lang-wrap">' +
            '<select class="ui-lang-sel" id="uiLangSel" data-i18n-aria="uiLangLabel" aria-label="' + esc(tr('uiLangLabel')) + '">' + uiLangOptions + '</select>' +
          '</div>' +
          '<a class="hdr-install" href="#kurulum"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19h14"/></svg><span data-i18n="navInstall">' + esc(tr('navInstall')) + '</span></a>' +
          '<button type="button" class="icon-btn notif-btn" id="notifBtn" data-i18n-aria="notifBellLabel" aria-label="' + esc(tr('notifBellLabel')) + '" title="' + esc(tr('notifBellLabel')) + '"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg><span class="notif-badge' + (notificationState.unreadCount > 0 ? '' : ' hidden') + '" id="notifBadge">' + (notificationState.unreadCount > 9 ? '9+' : String(notificationState.unreadCount || '')) + '</span></button>' +
          '<button type="button" class="icon-btn" id="themeBtn" aria-label="Theme" title="Theme"></button>' +
        '</div>' +
      '</div>' +
    '</header>' +
    '<div class="notif-banner" id="notifBanner" role="status" aria-live="polite">' +
      '<div class="notif-banner-main" id="notifBannerMain" tabindex="0" role="button">' +
        '<svg class="notif-banner-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>' +
        '<span class="notif-banner-txt" id="notifBannerTxt"></span>' +
      '</div>' +
      '<div class="notif-banner-act">' +
        '<button type="button" class="notif-banner-btn" id="notifBannerOpenBtn" data-i18n="notifBannerOpen">' + esc(tr('notifBannerOpen')) + '</button>' +
        '<button type="button" class="notif-banner-x" id="notifBannerCloseBtn" aria-label="Close">&times;</button>' +
      '</div>' +
    '</div>' +
    '<div class="layout">' +
      '<div class="col-main">' +
        '<div class="pane is-active" id="pane-genel" data-pane="genel">' +
        '<div class="preset-strip" id="devicePresetBar">' +
          '<div class="preset-strip-head">' +
            '<span class="preset-strip-title"><svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 1.8l1.6 3.6 3.9.5-2.9 2.6.8 3.9L8 10.5l-3.4 1.9.8-3.9L2.5 5.9l3.9-.5L8 1.8z"/></svg><span data-i18n="presetBarTitle">' + esc(tr('presetBarTitle')) + '</span></span>' +
            '<span class="preset-strip-sub" data-i18n="presetBarSub">' + esc(tr('presetBarSub')) + '</span>' +
          '</div>' +
          '<div class="preset-strip-btns">' +
            '<button type="button" class="preset-pill" data-devpreset="cinema4k">' +
              '<span class="preset-ico is-cinema" aria-hidden="true"><svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="1.8" y="3" width="12.4" height="10" rx="2"/><path d="M5 3v10M11 3v10M1.8 6.5H5M11 6.5h3.2M1.8 9.5H5M11 9.5h3.2"/></svg></span>' +
              '<span class="preset-txt"><span class="preset-name" data-i18n="presetCinema4k">' + esc(tr('presetCinema4k')) + '</span><span class="preset-sub" data-i18n="presetCinema4kSub">' + esc(tr('presetCinema4kSub')) + '</span></span>' +
            '</button>' +
            '<button type="button" class="preset-pill" data-devpreset="fasttr">' +
              '<span class="preset-ico is-fast" aria-hidden="true"><svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M9.2 1.8L3.5 9h4.3l-1 5.2L12.5 7H8.2l1-5.2z"/></svg></span>' +
              '<span class="preset-txt"><span class="preset-name" data-i18n="presetFastTr">' + esc(tr('presetFastTr')) + '</span><span class="preset-sub" data-i18n="presetFastTrSub">' + esc(tr('presetFastTrSub')) + '</span></span>' +
            '</button>' +
            '<button type="button" class="preset-pill" data-devpreset="lighttv">' +
              '<span class="preset-ico is-tv" aria-hidden="true"><svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="1.8" y="2.8" width="12.4" height="8.4" rx="1.8"/><path d="M5.5 13.5h5M8 11.2v2.3"/></svg></span>' +
              '<span class="preset-txt"><span class="preset-name" data-i18n="presetLightTv">' + esc(tr('presetLightTv')) + '</span><span class="preset-sub" data-i18n="presetLightTvSub">' + esc(tr('presetLightTvSub')) + '</span></span>' +
            '</button>' +
          '</div>' +
        '</div>' +
        '<section class="panel" id="sec-langs">' +
          '<div class="panel-head">' +
            '<div class="panel-title-wrap">' +
              '<svg class="panel-ico" aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/></svg>' +
              '<span class="panel-title" data-i18n="secLangs">' + esc(tr('secLangs')) + '</span>' +
              '<span class="sr" id="selCount"></span>' +
            '</div>' +
            '<div class="panel-actions">' +
              '<div class="lang-head-search">' +
                '<span class="search-ico" aria-hidden="true"><svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><circle cx="7" cy="7" r="4.8"/><path d="M10.8 10.8L14 14"/></svg></span>' +
                '<input type="text" class="search-inp" id="langSearch" placeholder="' + esc(trf('srcSearchPh', { name: tr('secLangs') })) + '" />' +
                '<button type="button" class="search-clr hidden" id="langSearchClear" data-i18n-aria="clear" aria-label="' + esc(tr('clear')) + '">×</button>' +
              '</div>' +
              '<button type="button" class="link-btn" id="langOnlySel"><svg aria-hidden="true" viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 3.5h11l-4.2 5v4l-2.6-1.3V8.5l-4.2-5z"/></svg><span id="langOnlySelCnt" style="font-variant-numeric:tabular-nums">0</span></button>' +
              '<button class="link-btn" id="presetAllLangs" type="button"><svg aria-hidden="true" viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="var(--success)" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 8.5l3.2 3.2L13 4.8"/></svg><span data-i18n="qAll">' + esc(tr('qAll')) + '</span></button>' +
              '<button class="link-btn" id="clearBtn" type="button"><svg aria-hidden="true" viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="var(--danger)" stroke-width="1.9" stroke-linecap="round"><path d="M4.2 4.2l7.6 7.6M11.8 4.2l-7.6 7.6"/></svg><span data-i18n="clear">' + esc(tr('clear')) + '</span></button>' +
            '</div>' +
          '</div>' +
          '<div class="panel-body">' +
            '<div class="lang-grid" id="langs">' + cards + '</div>' +
          '</div>' +
        '</section>' +
        '<section class="panel" id="sec-quals">' +
          '<div class="panel-head">' +
            '<div class="panel-title-wrap">' +
              '<svg class="panel-ico" aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="14" rx="2"/><path d="M8 21h8"/><path d="M12 18v3"/><path d="m10 9 5 2.5-5 2.5V9z"/></svg>' +
              '<span class="panel-title" data-i18n="secQuals">' + esc(tr('secQuals')) + '</span>' +
            '</div>' +
            '<div class="panel-actions">' +
              '<span class="count" id="qualCount"></span>' +
              '<button class="link-btn" id="qAll" type="button"><svg aria-hidden="true" viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="var(--success)" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 8.5l3.2 3.2L13 4.8"/></svg><span data-i18n="qAll">' + esc(tr('qAll')) + '</span></button>' +
              '<button class="link-btn" id="q1080" type="button"><svg aria-hidden="true" viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="var(--info)" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M8 12.5V3.5M4.5 7L8 3.5 11.5 7"/></svg><span>1080p+</span></button>' +
              '<button class="link-btn" id="qNo4k" type="button"><svg aria-hidden="true" viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="var(--warning)" stroke-width="1.8" stroke-linecap="round"><circle cx="8" cy="8" r="5.5"/><path d="M4.2 4.2l7.6 7.6"/></svg><span data-i18n="qNo4k">' + esc(tr('qNo4k')) + '</span></button>' +
            '</div>' +
          '</div>' +
          '<div class="panel-body">' +
            '<div class="qual-grid" id="quals">' + qualCards + '</div>' +
            '<div class="compat-bar" id="compatBar">' +
              '<div class="compat-left">' +
                '<span class="cat-cfg-sublbl" data-i18n="compatTitle">' + esc(tr('compatTitle')) + '</span>' +
                '<label class="trcat-chip' + (noDvInit ? ' is-on' : '') + '"><input class="sr" type="checkbox" id="noDvOn"' + (noDvInit ? ' checked' : '') + ' /><span data-i18n="compatNoDv">' + esc(tr('compatNoDv')) + '</span></label>' +
                '<label class="trcat-chip' + (noHdrInit ? ' is-on' : '') + '"><input class="sr" type="checkbox" id="noHdrOn"' + (noHdrInit ? ' checked' : '') + ' /><span data-i18n="compatNoHdr">' + esc(tr('compatNoHdr')) + '</span></label>' +
                '<label class="trcat-chip' + (noRemuxInit ? ' is-on' : '') + '"><input class="sr" type="checkbox" id="noRemuxOn"' + (noRemuxInit ? ' checked' : '') + ' /><span data-i18n="compatNoRemux">' + esc(tr('compatNoRemux')) + '</span></label>' +
              '</div>' +
              '<div class="compat-right">' +
                '<span class="lim-hint" data-i18n="compatMaxGbLbl">' + esc(tr('compatMaxGbLbl')) + '</span>' +
                '<select class="sel" id="maxGbSel">' +
                  '<option value="0"' + (maxGbInit === 0 ? ' selected' : '') + ' data-i18n="compatMaxGbAny">' + esc(tr('compatMaxGbAny')) + '</option>' +
                  '<option value="5"' + (maxGbInit === 5 ? ' selected' : '') + '>5 GB</option>' +
                  '<option value="10"' + (maxGbInit === 10 ? ' selected' : '') + '>10 GB</option>' +
                  '<option value="15"' + (maxGbInit === 15 ? ' selected' : '') + '>15 GB</option>' +
                  '<option value="25"' + (maxGbInit === 25 ? ' selected' : '') + '>25 GB</option>' +
                  '<option value="40"' + (maxGbInit === 40 ? ' selected' : '') + '>40 GB</option>' +
                  '<option value="60"' + (maxGbInit === 60 ? ' selected' : '') + '>60 GB</option>' +
                  '<option value="80"' + (maxGbInit === 80 ? ' selected' : '') + '>80 GB</option>' +
                  '<option value="100"' + (maxGbInit === 100 ? ' selected' : '') + '>100 GB</option>' +
                  '<option value="120"' + (maxGbInit === 120 ? ' selected' : '') + '>120 GB</option>' +
                  '<option value="150"' + (maxGbInit === 150 ? ' selected' : '') + '>150 GB</option>' +
                  '<option value="200"' + (maxGbInit === 200 ? ' selected' : '') + '>200 GB</option>' +
                  '<option value="300"' + (maxGbInit === 300 ? ' selected' : '') + '>300 GB</option>' +
                  '<option value="500"' + (maxGbInit === 500 ? ' selected' : '') + '>500 GB</option>' +
                '</select>' +
              '</div>' +
            '</div>' +
          '</div>' +
        '</section>' +
        '<section class="panel" id="sec-livetv-cat">' +
          '<div class="panel-head">' +
            '<div class="panel-title-wrap">' +
              '<svg class="panel-ico" aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2 2 7l10 5 10-5-10-5z"/><path d="m2 17 10 5 10-5"/><path d="m2 12 10 5 10-5"/></svg>' +
              '<span class="panel-title" data-i18n="secLiveTvCat">' + esc(tr('secLiveTvCat')) + '</span>' +
            '</div>' +
          '</div>' +
          '<div class="panel-body opt-stack">' +
            '<div class="mix-group">' +
              '<div class="mix-row-col">' +
                '<div class="mod-main">' +
                  '<label class="lim-title mod-title" for="mixOnQuick" data-i18n="secMix">' + esc(tr('secMix')) + '</label>' +
                  '<div class="mod-row-ctrl">' +
                    '<a class="mod-cfg-link" href="#sec-mix" data-i18n-aria="navSort" aria-label="' + esc(tr('navSort')) + '" title="' + esc(tr('navSort')) + '"><svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><line x1="2" y1="4.5" x2="14" y2="4.5"/><circle cx="5.5" cy="4.5" r="1.6" fill="var(--surface)"/><line x1="2" y1="11.5" x2="14" y2="11.5"/><circle cx="10.5" cy="11.5" r="1.6" fill="var(--surface)"/></svg><span data-i18n="navSort">' + esc(tr('navSort')) + '</span></a>' +
                    '<label class="switch-wrap" aria-label="' + esc(tr('secMix')) + '"><input class="sr" type="checkbox" id="mixOnQuick" ' + mixOn + ' /><span class="switch-track"><span class="switch-thumb"></span></span></label>' +
                  '</div>' +
                  '<label class="lim-hint mod-hint" for="mixOnQuick" data-i18n="mixEnableHint">' + esc(tr('mixEnableHint')) + '</label>' +
                '</div>' +
                '<div class="mix-notice is-warn hidden" id="mixQuickSingleLangWarn" role="status" data-i18n="mixNeedTwoLangsWarn">' + esc(tr('mixNeedTwoLangsWarn')) + '</div>' +
              '</div>' +
              '<div class="mod-main mix-row-sep">' +
                '<label class="lim-title mod-title" for="liveTvOn" data-i18n="liveTvTitle">' + esc(tr('liveTvTitle')) + '</label>' +
                '<div class="mod-row-ctrl">' +
                  '<a class="mod-cfg-link" href="#catCfgLiveBox" data-i18n-aria="navSort" aria-label="' + esc(tr('navSort')) + '" title="' + esc(tr('navSort')) + '"><svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><line x1="2" y1="4.5" x2="14" y2="4.5"/><circle cx="5.5" cy="4.5" r="1.6" fill="var(--surface)"/><line x1="2" y1="11.5" x2="14" y2="11.5"/><circle cx="10.5" cy="11.5" r="1.6" fill="var(--surface)"/></svg><span data-i18n="navSort">' + esc(tr('navSort')) + '</span></a>' +
                  '<label class="switch-wrap" aria-label="' + esc(tr('liveTvTitle')) + '"><input class="sr" type="checkbox" id="liveTvOn" ' + liveTvOn + ' /><span class="switch-track"><span class="switch-thumb"></span></span></label>' +
                '</div>' +
                '<label class="lim-hint mod-hint" for="liveTvOn" data-i18n="liveTvHint">' + esc(tr('liveTvHint')) + '</label>' +
              '</div>' +
              '<div class="mod-main mix-row-sep">' +
                '<label class="lim-title mod-title" for="ktOn" data-i18n="ktTitle">' + esc(tr('ktTitle')) + '</label>' +
                '<div class="mod-row-ctrl">' +
                  '<a class="mod-cfg-link" href="#catCfgKtBox" data-i18n-aria="navSort" aria-label="' + esc(tr('navSort')) + '" title="' + esc(tr('navSort')) + '"><svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><line x1="2" y1="4.5" x2="14" y2="4.5"/><circle cx="5.5" cy="4.5" r="1.6" fill="var(--surface)"/><line x1="2" y1="11.5" x2="14" y2="11.5"/><circle cx="10.5" cy="11.5" r="1.6" fill="var(--surface)"/></svg><span data-i18n="navSort">' + esc(tr('navSort')) + '</span></a>' +
                  '<label class="switch-wrap" aria-label="' + esc(tr('ktTitle')) + '"><input class="sr" type="checkbox" id="ktOn" ' + ktOn + ' /><span class="switch-track"><span class="switch-thumb"></span></span></label>' +
                '</div>' +
                '<label class="lim-hint mod-hint" for="ktOn" data-i18n="ktHint">' + esc(tr('ktHint')) + '</label>' +
              '</div>' +
              '<div class="mod-main mix-row-sep">' +
                '<label class="lim-title mod-title" for="trCatOn" data-i18n="catTitle">' + esc(tr('catTitle')) + '</label>' +
                '<div class="mod-row-ctrl">' +
                  '<a class="mod-cfg-link" href="#catCfgGlobalBox" data-i18n-aria="navSort" aria-label="' + esc(tr('navSort')) + '" title="' + esc(tr('navSort')) + '"><svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><line x1="2" y1="4.5" x2="14" y2="4.5"/><circle cx="5.5" cy="4.5" r="1.6" fill="var(--surface)"/><line x1="2" y1="11.5" x2="14" y2="11.5"/><circle cx="10.5" cy="11.5" r="1.6" fill="var(--surface)"/></svg><span data-i18n="navSort">' + esc(tr('navSort')) + '</span></a>' +
                  '<label class="switch-wrap" aria-label="' + esc(tr('catTitle')) + '"><input class="sr" type="checkbox" id="trCatOn" ' + trCatOn + ' /><span class="switch-track"><span class="switch-thumb"></span></span></label>' +
                '</div>' +
                '<label class="lim-hint mod-hint" for="trCatOn" data-i18n="catHint">' + esc(tr('catHint')) + '</label>' +
              '</div>' +
              '<div class="mod-main mix-row-sep">' +
                '<label class="lim-title mod-title" for="torOn" data-i18n="torTitle">' + esc(tr('torTitle')) + '</label>' +
                '<div class="mod-row-ctrl">' +
                  '<a class="mod-cfg-link" href="#sec-tor-settings" data-i18n-aria="navSort" aria-label="' + esc(tr('navSort')) + '" title="' + esc(tr('navSort')) + '"><svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><line x1="2" y1="4.5" x2="14" y2="4.5"/><circle cx="5.5" cy="4.5" r="1.6" fill="var(--surface)"/><line x1="2" y1="11.5" x2="14" y2="11.5"/><circle cx="10.5" cy="11.5" r="1.6" fill="var(--surface)"/></svg><span data-i18n="navSort">' + esc(tr('navSort')) + '</span></a>' +
                  '<label class="switch-wrap" aria-label="' + esc(tr('torTitle')) + '"><input class="sr" type="checkbox" id="torOn" ' + torOn + ' /><span class="switch-track"><span class="switch-thumb"></span></span></label>' +
                '</div>' +
                '<label class="lim-hint mod-hint" for="torOn" data-i18n="torHint">' + esc(tr('torHint')) + '</label>' +
              '</div>' +
            '</div>' +
          '</div>' +
        '</section>' +
        '</div>' +
        '<div class="pane" id="pane-kaynaklar" data-pane="kaynaklar">' +
        '<section class="panel" id="reposPanel">' +
          '<div class="panel-head">' +
            '<div class="panel-title-wrap">' +
              '<svg class="panel-ico" aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="m7.5 4.27 9 5.15"/><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/></svg>' +
              '<span class="panel-title" data-i18n="secRepos">' + esc(tr('secRepos')) + '</span>' +
            '</div>' +
            '<div class="panel-actions">' +
              '<span class="count" id="repoCount"></span>' +
              '<button class="link-btn" id="healthRefreshBtn" type="button" data-i18n="healthRefreshBtn">' + esc(tr('healthRefreshBtn')) + '</button>' +
              '<button class="link-btn" id="reposAllOn" type="button" data-i18n="allOn">' + esc(tr('allOn')) + '</button>' +
              '<button class="link-btn" id="reposAllOff" type="button" data-i18n="allOff">' + esc(tr('allOff')) + '</button>' +
            '</div>' +
          '</div>' +
          '<div class="panel-body"><div class="repo-groups" id="repoGroups"></div></div>' +
        '</section>' +
        '<section class="panel" id="sec-tor-sources">' +
          '<div class="panel-head">' +
            '<div class="panel-title-wrap">' +
              '<svg class="panel-ico" aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>' +
              '<span class="panel-title" data-i18n="secTorSources">' + esc(tr('secTorSources')) + '</span>' +
            '</div>' +
            '<div class="panel-actions">' +
              '<span class="count" id="torSrcCount"></span>' +
              '<button class="link-btn" id="torAllOn" type="button" data-i18n="allOn">' + esc(tr('allOn')) + '</button>' +
              '<button class="link-btn" id="torAllOff" type="button" data-i18n="allOff">' + esc(tr('allOff')) + '</button>' +
            '</div>' +
          '</div>' +
          '<div class="panel-body">' +
            '<div class="repo-groups" id="torGroups"></div>' +
          '</div>' +
        '</section>' +
        '<section class="panel" id="sec-livetv-sources">' +
          '<div class="panel-head">' +
            '<div class="panel-title-wrap">' +
              '<svg class="panel-ico" aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="7" width="20" height="15" rx="2"/><polyline points="17 2 12 7 7 2"/></svg>' +
              '<span class="panel-title" data-i18n="secLiveTvSources">' + esc(tr('secLiveTvSources')) + '</span>' +
            '</div>' +
            '<div class="panel-actions">' +
              '<div class="lang-head-search">' +
                '<span class="search-ico" aria-hidden="true"><svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><circle cx="7" cy="7" r="4.8"/><path d="M10.8 10.8L14 14"/></svg></span>' +
                '<input type="text" class="search-inp" id="ltvSearch" data-i18n-ph="ltvSearchPh" placeholder="' + esc(tr('ltvSearchPh')) + '" />' +
              '</div>' +
              '<span class="count" id="ltvSrcCount"></span>' +
              '<button class="link-btn" id="ltvAllOn" type="button" data-i18n="allOn">' + esc(tr('allOn')) + '</button>' +
              '<button class="link-btn" id="ltvAllOff" type="button" data-i18n="allOff">' + esc(tr('allOff')) + '</button>' +
            '</div>' +
          '</div>' +
          '<div class="panel-body">' +
            '<div class="repo-groups" id="ltvGroups"></div>' +
          '</div>' +
        '</section>' +
        '<section class="panel" id="sec-kt-sources">' +
          '<div class="panel-head">' +
            '<div class="panel-title-wrap">' +
              '<svg class="panel-ico" aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M4.9 19.1C1 15.2 1 8.8 4.9 4.9"/><path d="M7.8 16.2c-2.3-2.3-2.3-6.1 0-8.5"/><circle cx="12" cy="12" r="2"/><path d="M16.2 7.8c2.3 2.3 2.3 6.1 0 8.5"/><path d="M19.1 4.9C23 8.8 23 15.1 19.1 19"/></svg>' +
              '<span class="panel-title" data-i18n="secKtSources">' + esc(tr('secKtSources')) + '</span>' +
            '</div>' +
            '<div class="panel-actions">' +
              '<div class="lang-head-search">' +
                '<span class="search-ico" aria-hidden="true"><svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><circle cx="7" cy="7" r="4.8"/><path d="M10.8 10.8L14 14"/></svg></span>' +
                '<input type="text" class="search-inp" id="ktSearch" data-i18n-ph="ktSearchPh" placeholder="' + esc(tr('ktSearchPh')) + '" />' +
              '</div>' +
              '<span class="count" id="ktSrcCount"></span>' +
              '<button class="link-btn" id="ktAllOn" type="button" data-i18n="allOn">' + esc(tr('allOn')) + '</button>' +
              '<button class="link-btn" id="ktAllOff" type="button" data-i18n="allOff">' + esc(tr('allOff')) + '</button>' +
            '</div>' +
          '</div>' +
          '<div class="panel-body">' +
            '<div class="repo-groups" id="ktGroups"></div>' +
          '</div>' +
        '</section>' +
        '<section class="panel" id="sec-custom-repos">' +
          '<div class="panel-head">' +
            '<div class="panel-title-wrap">' +
              '<svg class="panel-ico" aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M12 10v6"/><path d="M9 13h6"/><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/></svg>' +
              '<span class="panel-title" data-i18n="secCustomRepos">' + esc(tr('secCustomRepos')) + '</span>' +
            '</div>' +
            '<div class="panel-actions"><span class="count hidden" id="crHealthSum"></span><button type="button" class="btn btn-flat cr-check-btn hidden" id="crCheckBtn" data-i18n="crCheckBtn">' + esc(tr('crCheckBtn')) + '</button><span class="count" id="crCount">0</span></div>' +
          '</div>' +
          '<div class="panel-body">' +
            '<div class="cr-form">' +
              '<div class="cr-seg" id="crTypeSeg"><button type="button" data-crtype="nuvio" class="is-active">Nuvio</button><button type="button" data-crtype="cs3">CS3</button><button type="button" data-crtype="stremio">Stremio</button></div>' +
              '<input type="url" class="cr-inp" id="crUrlInp" data-i18n-ph="crUrlPh" placeholder="' + esc(tr('crUrlPh')) + '" />' +
              '<input type="text" class="cr-inp cr-inp-name" id="crNameInp" maxlength="60" data-i18n-ph="crNamePh" placeholder="' + esc(tr('crNamePh')) + '" />' +
              '<button type="button" class="btn btn-flat cr-btn" id="crAddBtn" data-i18n="add">' + esc(tr('add')) + '</button>' +
            '</div>' +
            '<label class="cr-opt-card hidden" id="crCs3OptRow" for="crCustomCatChk">' +
              '<div class="mix-info">' +
                '<span class="lim-title" data-i18n="crCatOpt">' + esc(tr('crCatOpt')) + '</span>' +
                '<span class="lim-hint" data-i18n="crCatHint">' + esc(tr('crCatHint')) + '</span>' +
              '</div>' +
              '<span class="mix-ctrl"><span class="switch-wrap"><input class="sr" type="checkbox" id="crCustomCatChk" /><span class="switch-track"><span class="switch-thumb"></span></span></span></span>' +
            '</label>' +
            '<div class="cr-list" id="crList"></div>' +
            '<div class="cr-opt-card cr-addon hidden" id="crAddonBox">' +
              '<div class="mix-info">' +
                '<span class="lim-title" data-i18n="crAddonTitle">' + esc(tr('crAddonTitle')) + '</span>' +
                '<span class="lim-hint" data-i18n="crAddonHint">' + esc(tr('crAddonHint')) + '</span>' +
              '</div>' +
              '<div class="cr-addon-ctrl">' +
                '<input type="text" class="cr-inp" id="crAddonUrl" readonly />' +
                '<button type="button" class="btn btn-flat cr-btn" id="crAddonCopy" data-i18n="crAddonCopy">' + esc(tr('crAddonCopy')) + '</button>' +
              '</div>' +
            '</div>' +
            '<div class="cr-msg" id="crMsg"></div>' +
          '</div>' +
        '</section>' +
        '<section class="panel" id="sec-custom-m3u">' +
          '<div class="panel-head">' +
            '<div class="panel-title-wrap">' +
              '<svg class="panel-ico" aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M12 12H3"/><path d="M16 6H3"/><path d="M12 18H3"/><path d="m16 12 5 3-5 3v-6Z"/></svg>' +
              '<span class="panel-title" data-i18n="secCustomM3u">' + esc(tr('secCustomM3u')) + '</span>' +
            '</div>' +
            '<div class="panel-actions"><span class="count" id="m3uCount">0</span></div>' +
          '</div>' +
          '<div class="panel-body">' +
            '<div class="cr-form-m3u">' +
              '<input type="text" class="cr-inp" id="m3uNameInp" data-i18n-ph="m3uNamePh" placeholder="' + esc(tr('m3uNamePh')) + '" />' +
              '<input type="url" class="cr-inp" id="m3uUrlInp" data-i18n-ph="m3uUrlPh" placeholder="' + esc(tr('m3uUrlPh')) + '" />' +
              '<button type="button" class="btn btn-flat cr-btn" id="m3uAddBtn" data-i18n="add">' + esc(tr('add')) + '</button>' +
              '<button type="button" class="btn btn-flat cr-btn" id="m3uFileBtn"><svg aria-hidden="true" viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M8 10.5V3"/><polyline points="5,5.8 8,2.8 11,5.8"/><path d="M2.5 11.5v1.3A1.2 1.2 0 0 0 3.7 14h8.6a1.2 1.2 0 0 0 1.2-1.2v-1.3"/></svg><span data-i18n="m3uFileBtn">' + esc(tr('m3uFileBtn')) + '</span></button>' +
              '<input type="file" id="m3uFileInp" accept=".m3u,.m3u8,text/plain" style="display:none" />' +
            '</div>' +
            '<div class="cr-list" id="m3uList"></div>' +
            '<div class="cr-msg" id="m3uMsg"></div>' +
          '</div>' +
        '</section>' +
        '</div>' +
        '<div class="pane" id="pane-siralama" data-pane="siralama">' +
        '<nav class="settings-jump" id="settingsJumpBar" data-i18n-aria="navSort" aria-label="' + esc(tr('navSort')) + '">' +
          '<a href="#sec-sort" class="is-active"><svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M3 4.5h10M3 8h7M3 11.5h4"/></svg><span data-i18n="jumpSort">' + esc(tr('jumpSort')) + '</span></a>' +
          '<a href="#sec-limits"><svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M2.5 5h11M2.5 11h11"/><circle cx="6" cy="5" r="1.5" fill="var(--surface)"/><circle cx="10.5" cy="11" r="1.5" fill="var(--surface)"/></svg><span data-i18n="jumpLimits">' + esc(tr('jumpLimits')) + '</span></a>' +
          '<a href="#sec-catalog-vis"><svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="2.2" y="3" width="11.6" height="8" rx="1.6"/><path d="M5.5 13.5h5"/></svg><span data-i18n="jumpCat">' + esc(tr('jumpCat')) + '</span></a>' +
          '<a href="#sec-mix"><svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9v2.5a1.5 1.5 0 0 0 1.5 1.5H5V8H4.5A1.5 1.5 0 0 0 3 9zm10 0v2.5a1.5 1.5 0 0 1-1.5 1.5H11V8h.5A1.5 1.5 0 0 1 13 9z"/><path d="M3.5 8a4.5 4.5 0 0 1 9 0"/></svg><span data-i18n="secMix">' + esc(tr('secMix')) + '</span></a>' +
          '<a href="#sec-tor-settings"><svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2.5v7.5m0 0-2.5-2.5M8 10l2.5-2.5M3 13h10"/></svg><span data-i18n="jumpTor">' + esc(tr('jumpTor')) + '</span></a>' +
          '<a href="#sec-blacklist"><svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="8" cy="8" r="5.5"/><path d="M4.2 4.2l7.6 7.6"/></svg><span data-i18n="jumpBlacklist">' + esc(tr('jumpBlacklist')) + '</span></a>' +
          '<a href="#sec-system"><svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="8" r="2.2"/><path d="M8 2v1.5M8 12.5V14M2 8h1.5M12.5 8H14M3.8 3.8l1 1M11.2 11.2l1 1M12.2 3.8l-1 1M4.8 11.2l-1 1"/></svg><span data-i18n="secSystem">' + esc(tr('secSystem')) + '</span></a>' +
          '<a href="#sec-backup"><svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 11.5v1.5h8v-1.5M8 2.5v6.5m0 0-2.2-2.2M8 9l2.2-2.2"/></svg><span data-i18n="jumpBackup">' + esc(tr('jumpBackup')) + '</span></a>' +
        '</nav>' +
        '<section class="panel" id="sec-sort">' +
          '<div class="panel-head">' +
            '<div class="panel-title-wrap">' +
              '<svg class="panel-ico" aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="m3 16 4 4 4-4"/><path d="M7 20V4"/><path d="m21 8-4-4-4 4"/><path d="M17 4v16"/></svg>' +
              '<span class="panel-title" data-i18n="secSortOpts">' + esc(tr('secSortOpts')) + '</span>' +
            '</div>' +
          '</div>' +
          '<div class="panel-body">' +
            '<div class="sort-box">' +
              '<div class="sort-top">' +
                '<span class="field-lbl" data-i18n="sortPriorityLbl">' + esc(tr('sortPriorityLbl')) + '</span>' +
                '<div class="quick-chips" id="sortPresets">' +
                  '<button type="button" class="qchip" data-sp="qual:desc,dub:desc,bitrate:desc,speed:asc" data-i18n="spQualDub">' + esc(tr('spQualDub')) + '</button>' +
                  '<button type="button" class="qchip" data-sp="dub:desc,qual:desc,bitrate:desc,speed:asc" data-i18n="spDubQual">' + esc(tr('spDubQual')) + '</button>' +
                  '<button type="button" class="qchip" data-sp="dub:asc,qual:desc,bitrate:desc,speed:asc" data-i18n="spSub">' + esc(tr('spSub')) + '</button>' +
                  '<button type="button" class="qchip" data-sp="bitrate:desc,qual:desc,dub:desc,speed:asc" data-i18n="spBitrate">' + esc(tr('spBitrate')) + '</button>' +
                  '<button type="button" class="qchip" data-sp="speed:asc,qual:desc,bitrate:desc,dub:desc" data-i18n="spSpeedQual">' + esc(tr('spSpeedQual')) + '</button>' +
                '</div>' +
              '</div>' +
              '<div class="sort-list" id="sortOrderList"></div>' +
            '</div>' +
            '<div class="opt-stack">' +
              '<div class="mix-group">' +
                '<div class="mix-row">' +
                  '<div class="mix-info">' +
                    '<label class="lim-title" for="hubSort_trigger" data-i18n="hubSortLbl">' + esc(tr('hubSortLbl')) + '</label>' +
                    '<span class="lim-hint" data-i18n="hubOrderHint">' + esc(tr('hubOrderHint')) + '</span>' +
                  '</div>' +
                  '<div class="hub-sort-ctrl">' +
                    '<select class="sel" id="hubSort">' +
                      opt('custom', hubSort, tr('hsCustom'), 'hsCustom') +
                      opt('catalog', hubSort, tr('hsCatalog'), 'hsCatalog') +
                      opt('code_asc', hubSort, tr('hsCodeAsc'), 'hsCodeAsc') +
                      opt('code_desc', hubSort, tr('hsCodeDesc'), 'hsCodeDesc') +
                      opt('name_asc', hubSort, tr('hsNameAsc'), 'hsNameAsc') +
                      opt('name_desc', hubSort, tr('hsNameDesc'), 'hsNameDesc') +
                    '</select>' +
                  '</div>' +
                '</div>' +
                '<div id="hubOrderBox" class="mix-row-col">' +
                  '<div class="hub-order-list" id="hubOrderList"></div>' +
                '</div>' +
              '</div>' +
              '<div class="mix-group">' +
                '<label class="mix-row" for="dubOnlyOn">' +
                  '<div class="mix-info">' +
                    '<span class="lim-title" data-i18n="dubOnlyTitle">' + esc(tr('dubOnlyTitle')) + '</span>' +
                    '<span class="lim-hint" data-i18n="dubOnlyHint">' + esc(tr('dubOnlyHint')) + '</span>' +
                  '</div>' +
                  '<span class="mix-ctrl"><span class="switch-wrap"><input class="sr" type="checkbox" id="dubOnlyOn" ' + dubOnlyOn + ' /><span class="switch-track"><span class="switch-thumb"></span></span></span></span>' +
                '</label>' +
                '<div class="mix-row-col">' +
                  '<div class="stop-head"><div class="mix-info"><span class="lim-title" data-i18n="stopTitle">' + esc(tr('stopTitle')) + '</span><span class="lim-hint" id="stopHint"></span></div>' +
                    '<div class="seg"><button type="button" data-stopmode="time" data-i18n="stopByTime">' + esc(tr('stopByTime')) + '</button><button type="button" data-stopmode="rule" data-i18n="stopByRule">' + esc(tr('stopByRule')) + '</button></div>' +
                  '</div>' +
                  '<label class="mix-row" id="stopAutoRow" for="stopAutoOn"><div class="mix-info"><span class="lim-title" data-i18n="stopAuto">' + esc(tr('stopAuto')) + '</span><span class="lim-hint" data-i18n="stopAutoHint">' + esc(tr('stopAutoHint')) + '</span></div>' +
                    '<span class="mix-ctrl"><span class="switch-wrap"><input class="sr" type="checkbox" id="stopAutoOn" ' + (!cfg.stopRule || stop.auto ? 'checked' : '') + ' /><span class="switch-track"><span class="switch-thumb"></span></span></span></span>' +
                  '</label>' +
                  '<div class="lim-hint" id="stopAutoNow"></div>' +
                  '<fieldset class="stop-grid" id="stopGrid">' +
                    '<div class="stop-field"><label class="lim-hint" for="stopQual_trigger" data-i18n="stopQual">' + esc(tr('stopQual')) + '</label><select class="sel" id="stopQual">' +
                      opt('any', stop.qual || 'any', tr('stopAny'), 'stopAny') +
                      opt('720p', stop.qual || 'any', '720p+') +
                      opt('1080p', stop.qual || 'any', '1080p+') +
                      opt('1440p', stop.qual || 'any', '1440p+') +
                      opt('2160p', stop.qual || 'any', '4K') +
                    '</select></div>' +
                    '<div class="stop-field"><label class="lim-hint" for="stopLang_trigger" data-i18n="stopLang">' + esc(tr('stopLang')) + '</label><select class="sel" id="stopLang">' +
                      opt('any', stop.lang || 'any', tr('stopAny'), 'stopAny') +
                      opt('dub', stop.lang || 'any', tr('stopDub'), 'stopDub') +
                      opt('sub', stop.lang || 'any', tr('stopSub'), 'stopSub') +
                    '</select></div>' +
                    '<div class="stop-field"><label class="lim-hint" for="stopVideo_trigger" data-i18n="stopVideo">' + esc(tr('stopVideo')) + '</label><select class="sel" id="stopVideo">' +
                      opt('any', stop.video || 'any', tr('stopAny'), 'stopAny') +
                      opt('hdr', stop.video || 'any', 'HDR / Dolby Vision') +
                      opt('dv', stop.video || 'any', 'Dolby Vision') +
                    '</select></div>' +
                    '<div class="stop-field"><label class="lim-hint" for="stopAudio_trigger" data-i18n="stopAudio">' + esc(tr('stopAudio')) + '</label><select class="sel" id="stopAudio">' +
                      opt('any', stop.audio || 'any', tr('stopAny'), 'stopAny') +
                      opt('5.1', stop.audio || 'any', '5.1+') +
                      opt('7.1', stop.audio || 'any', '7.1') +
                      opt('atmos', stop.audio || 'any', 'Dolby Atmos') +
                    '</select></div>' +
                    '<div class="stop-field"><label class="lim-hint" for="stopMbps" data-i18n="stopMbps">' + esc(tr('stopMbps')) + '</label><div class="stepper">' +
                      '<button type="button" class="step-btn" data-step="-1" data-target="stopMbps" data-i18n-aria="decrease" aria-label="' + esc(tr('decrease')) + '">-</button>' +
                      '<input type="number" min="0" max="100" class="num-inp" id="stopMbps" value="' + esc(stop.mbps || 0) + '" />' +
                      '<button type="button" class="step-btn" data-step="1" data-target="stopMbps" data-i18n-aria="increase" aria-label="' + esc(tr('increase')) + '">+</button>' +
                    '</div></div>' +
                    '<div class="stop-field"><label class="lim-hint" for="stopCount" data-i18n="stopCount">' + esc(tr('stopCount')) + '</label><div class="stepper">' +
                      '<button type="button" class="step-btn" data-step="-1" data-target="stopCount" data-i18n-aria="decrease" aria-label="' + esc(tr('decrease')) + '">-</button>' +
                      '<input type="number" min="1" max="10" class="num-inp" id="stopCount" value="' + esc(stop.count || 3) + '" />' +
                      '<button type="button" class="step-btn" data-step="1" data-target="stopCount" data-i18n-aria="increase" aria-label="' + esc(tr('increase')) + '">+</button>' +
                    '</div></div>' +
                  '</fieldset>' +
                  '<div class="stop-field"><label class="lim-hint" for="timeoutInp" id="timeoutLbl"></label><div class="stop-time">' +
                    '<div class="quick-chips" data-qgroup="timeoutSec">' +
                      '<button type="button" class="qchip" data-val="10">10</button>' +
                      '<button type="button" class="qchip" data-val="15">15</button>' +
                      '<button type="button" class="qchip" data-val="20">20</button>' +
                      '<button type="button" class="qchip" data-val="25">25</button>' +
                      '<button type="button" class="qchip" data-val="30">30</button>' +
                      '<button type="button" class="qchip" data-val="34">34</button>' +
                    '</div>' +
                    '<div class="stepper">' +
                      '<button type="button" class="step-btn" data-step="-1" data-target="timeoutInp" data-i18n-aria="decrease" aria-label="' + esc(tr('decrease')) + '">-</button>' +
                      '<input type="number" min="10" max="34" class="num-inp" id="timeoutInp" value="' + esc(timeoutSec) + '" />' +
                      '<button type="button" class="step-btn" data-step="1" data-target="timeoutInp" data-i18n-aria="increase" aria-label="' + esc(tr('increase')) + '">+</button>' +
                    '</div>' +
                  '</div></div>' +
                '</div>' +
                '<label class="mix-row mix-row-sep" for="hubSeqOn">' +
                  '<div class="mix-info">' +
                    '<span class="lim-title" data-i18n="hubSeqTitle">' + esc(tr('hubSeqTitle')) + '</span>' +
                    '<span class="lim-hint" data-i18n="hubSeqHint">' + esc(tr('hubSeqHint')) + '</span>' +
                  '</div>' +
                  '<span class="mix-ctrl"><span class="switch-wrap"><input class="sr" type="checkbox" id="hubSeqOn" ' + hubSeqOn + ' /><span class="switch-track"><span class="switch-thumb"></span></span></span></span>' +
                '</label>' +
              '</div>' +
            '</div>' +
          '</div>' +
        '</section>' +
        '<section class="panel" id="sec-limits">' +
          '<div class="panel-head">' +
            '<div class="panel-title-wrap">' +
              '<svg class="panel-ico" aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="m12 14 4-4"/><path d="M3.34 19a10 10 0 1 1 17.32 0"/></svg>' +
              '<span class="panel-title" data-i18n="secLimits">' + esc(tr('secLimits')) + '</span>' +
            '</div>' +
          '</div>' +
          '<div class="panel-body opt-stack">' +
            '<div class="mix-group">' +
              '<label class="mix-row" for="qlimAllToggle">' +
                '<div class="mix-info"><span class="lim-title" data-i18n="qlimSingleToggle">' + esc(tr('qlimSingleToggle')) + '</span></div>' +
                '<span class="mix-ctrl"><span class="switch-wrap"><input class="sr" type="checkbox" id="qlimAllToggle" ' + (qlimMode === 'all' ? 'checked' : '') + ' /><span class="switch-track"><span class="switch-thumb"></span></span></span></span>' +
              '</label>' +
              '<div id="qlimAllBox" class="mix-row mix-row-sep' + (qlimMode === 'per' ? ' hidden' : '') + '">' +
                '<div class="mix-info"><span class="lim-title" data-i18n="qlimAllTitle">' + esc(tr('qlimAllTitle')) + '</span><span class="lim-hint" data-i18n="qlimAllHint">' + esc(tr('qlimAllHint')) + '</span></div>' +
                '<div class="lim-ctrls">' +
                  '<div class="quick-chips" data-qgroup="qlimAll">' +
                    '<button type="button" class="qchip" data-val="1">1</button>' +
                    '<button type="button" class="qchip" data-val="2">2</button>' +
                    '<button type="button" class="qchip" data-val="3">3</button>' +
                    '<button type="button" class="qchip" data-val="5">5</button>' +
                    '<button type="button" class="qchip" data-val="0" data-i18n="unlimited">' + esc(tr('unlimited')) + '</button>' +
                  '</div>' +
                  '<div class="stepper">' +
                    '<button type="button" class="step-btn" data-step="-1" data-target="qlimAllInp" data-i18n-aria="decrease" aria-label="' + esc(tr('decrease')) + '">-</button>' +
                    '<input type="number" min="0" max="50" class="num-inp" id="qlimAllInp" value="' + esc(qlimAll) + '" />' +
                    '<button type="button" class="step-btn" data-step="1" data-target="qlimAllInp" data-i18n-aria="increase" aria-label="' + esc(tr('increase')) + '">+</button>' +
                  '</div>' +
                '</div>' +
              '</div>' +
              '<div id="qlimPerBox" class="mix-row-col' + (qlimMode === 'all' ? ' hidden' : '') + '">' +
                '<div class="mix-info"><span class="lim-title" data-i18n="qlimPerTitle">' + esc(tr('qlimPerTitle')) + '</span><span class="lim-hint" data-i18n="qlimPerHint">' + esc(tr('qlimPerHint')) + '</span></div>' +
                '<div class="qlim-grid">' + perQualLimitCards + '</div>' +
              '</div>' +
              '<div class="mix-row mix-row-sep">' +
                '<div class="mix-info"><span class="lim-title" data-i18n="hubLimTitle">' + esc(tr('hubLimTitle')) + '</span><span class="lim-hint" data-i18n="hubLimHint">' + esc(tr('hubLimHint')) + '</span></div>' +
                '<div class="lim-ctrls">' +
                  '<div class="quick-chips" data-qgroup="hubLim">' +
                    '<button type="button" class="qchip" data-val="0" data-i18n="unlimited">' + esc(tr('unlimited')) + '</button>' +
                    '<button type="button" class="qchip" data-val="5">5</button>' +
                    '<button type="button" class="qchip" data-val="10">10</button>' +
                    '<button type="button" class="qchip" data-val="15">15</button>' +
                    '<button type="button" class="qchip" data-val="20">20</button>' +
                  '</div>' +
                  '<div class="stepper">' +
                    '<button type="button" class="step-btn" data-step="-1" data-target="hubLimInp" data-i18n-aria="decrease" aria-label="' + esc(tr('decrease')) + '">-</button>' +
                    '<input type="number" min="0" max="200" class="num-inp" id="hubLimInp" value="' + esc(hubLim) + '" />' +
                    '<button type="button" class="step-btn" data-step="1" data-target="hubLimInp" data-i18n-aria="increase" aria-label="' + esc(tr('increase')) + '">+</button>' +
                  '</div>' +
                '</div>' +
              '</div>' +
            '</div>' +
          '</div>' +
        '</section>' +
        '<section class="panel" id="sec-catalog-vis">' +
          '<div class="panel-head">' +
            '<div class="panel-title-wrap">' +
              '<svg class="panel-ico" aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/></svg>' +
              '<span class="panel-title" data-i18n="secCatVis">' + esc(tr('secCatVis')) + '</span>' +
            '</div>' +
            '<div class="panel-actions">' +
              '<span class="count" id="catVisCount"></span>' +
              '<button class="link-btn" id="catVisAllOn" type="button" data-i18n="allOn">' + esc(tr('allOn')) + '</button>' +
              '<button class="link-btn" id="catVisAllOff" type="button" data-i18n="allOff">' + esc(tr('allOff')) + '</button>' +
            '</div>' +
          '</div>' +
          '<div class="panel-body opt-stack">' +
            '<div class="cat-vis-grp" id="catCfgGlobalBox">' +
              '<div class="cat-vis-ghead">' +
                '<span class="cat-vis-gtitle" data-i18n="catVisGlobalGrp">' + esc(tr('catVisGlobalGrp')) + '</span>' +
                '<label class="switch-wrap tor-sw" aria-label="' + esc(tr('catVisGlobalGrp')) + '"><input class="sr" type="checkbox" id="trCatOnAlt" ' + trCatOn + ' /><span class="switch-track"><span class="switch-thumb"></span></span></label>' +
              '</div>' +
              '<div class="cat-cfg-body' + (trCatOn ? '' : ' hidden') + '" id="trCatChips">' +
                '<div class="trcat-chips">' + trCatChipsHtml + '</div>' +
                '<div class="cat-ctrl-grid">' +
                  '<div class="cat-ctrl-item">' +
                    '<div class="mix-info">' +
                      '<span class="lim-title" data-i18n="catLangModeTitle">' + esc(tr('catLangModeTitle')) + '</span>' +
                      '<span class="lim-hint" id="catLangModeHint" data-i18n="' + (trCatLangModeInit === 'all' ? 'catLangAllHint' : (trCatLangModeInit === 'custom' ? 'catLangCustomHint' : 'catLangSingleHint')) + '">' + esc(tr(trCatLangModeInit === 'all' ? 'catLangAllHint' : (trCatLangModeInit === 'custom' ? 'catLangCustomHint' : 'catLangSingleHint'))) + '</span>' +
                    '</div>' +
                    '<div class="seg" role="group">' +
                      '<button type="button" data-trcatlang="single" class="' + (trCatLangModeInit === 'single' ? 'is-active' : '') + '" data-i18n="catLangSingle">' + esc(tr('catLangSingle')) + '</button>' +
                      '<button type="button" data-trcatlang="custom" class="' + (trCatLangModeInit === 'custom' ? 'is-active' : '') + '" data-i18n="catLangCustom">' + esc(tr('catLangCustom')) + '</button>' +
                      '<button type="button" data-trcatlang="all" class="' + (trCatLangModeInit === 'all' ? 'is-active' : '') + '" data-i18n="catLangAll">' + esc(tr('catLangAll')) + '</button>' +
                    '</div>' +
                  '</div>' +
                  '<div class="cat-ctrl-item">' +
                    '<div class="mix-info">' +
                      '<span class="lim-title" data-i18n="catMergeTitle">' + esc(tr('catMergeTitle')) + '</span>' +
                      '<span class="lim-hint" id="catMergeHint" data-i18n="' + (trCatMergeInit ? 'catMergeJoinHint' : 'catMergeSepHint') + '">' + esc(tr(trCatMergeInit ? 'catMergeJoinHint' : 'catMergeSepHint')) + '</span>' +
                    '</div>' +
                    '<div class="seg" role="group">' +
                      '<button type="button" data-trcatmerge="0" class="' + (!trCatMergeInit ? 'is-active' : '') + '" data-i18n="catMergeSep">' + esc(tr('catMergeSep')) + '</button>' +
                      '<button type="button" data-trcatmerge="1" class="' + (trCatMergeInit ? 'is-active' : '') + '" data-i18n="catMergeJoin">' + esc(tr('catMergeJoin')) + '</button>' +
                    '</div>' +
                  '</div>' +
                '</div>' +
                '<div class="cat-lang-pick' + (trCatLangModeInit === 'custom' ? '' : ' hidden') + '" id="trCatLangWrap">' +
                  '<span class="lim-hint" data-i18n="catLangPickLbl">' + esc(tr('catLangPickLbl')) + '</span>' +
                  '<select class="sel" id="trCatLangSel">' + trCatLangOptsHtml + '</select>' +
                '</div>' +
                '<div class="cat-vis-rows-wrap hidden" id="catVisGlobalWrap">' +
                  '<details class="cat-sub-details">' +
                    '<summary data-i18n="catVisRowsLbl">' + esc(tr('catVisRowsLbl')) + '</summary>' +
                    '<div class="src-chips" id="catVisGlobalRows"></div>' +
                  '</details>' +
                '</div>' +
              '</div>' +
            '</div>' +
            '<div class="cat-vis-grp" id="catCfgLiveBox">' +
              '<div class="cat-vis-ghead">' +
                '<span class="cat-vis-gtitle" data-i18n="catVisLiveGrp">' + esc(tr('catVisLiveGrp')) + '</span>' +
                '<label class="switch-wrap tor-sw" aria-label="' + esc(tr('catVisLiveGrp')) + '"><input class="sr" type="checkbox" id="liveTvOnAlt" ' + liveTvOn + ' /><span class="switch-track"><span class="switch-thumb"></span></span></label>' +
              '</div>' +
              '<div class="cat-cfg-body' + (liveTvOn ? '' : ' hidden') + '" id="ltvSettingsBody">' +
                '<div class="trcat-chips" id="ltvCatChips">' + ltvCatChipsHtml + '</div>' +
                '<div class="cat-vis-langs" id="ltvLangVisBox"></div>' +
              '</div>' +
            '</div>' +
            '<div class="cat-vis-grp" id="catCfgKtBox">' +
              '<div class="cat-vis-ghead">' +
                '<span class="cat-vis-gtitle" data-i18n="catVisKtGrp">' + esc(tr('catVisKtGrp')) + '</span>' +
                '<label class="switch-wrap tor-sw" aria-label="' + esc(tr('catVisKtGrp')) + '"><input class="sr" type="checkbox" id="ktOnAlt" ' + ktOn + ' /><span class="switch-track"><span class="switch-thumb"></span></span></label>' +
              '</div>' +
              '<div class="cat-cfg-body' + (ktOn ? '' : ' hidden') + '" id="ktSettingsBody">' +
                '<div class="trcat-chips" id="ktPlatChips">' + ktPlatChipsHtml + '</div>' +
                '<div class="cat-vis-langs" id="ktLangVisBox"></div>' +
              '</div>' +
            '</div>' +
            '<div class="cat-vis-grp" id="catCfgExtrasBox">' +
              '<details class="cat-extras-details" id="catExtrasDetails"' + (rpdbInit ? ' open' : '') + '>' +
                '<summary>' +
                  '<span class="cat-extras-sum"><span data-i18n="rpdbTitle">' + esc(tr('rpdbTitle')) + '</span> · <span data-i18n="colTitle">' + esc(tr('colTitle')) + '</span> · <span data-i18n="mdbTitle">' + esc(tr('mdbTitle')) + '</span></span>' +
                '</summary>' +
                '<div class="cat-extras-body">' +
                  '<div class="mix-row">' +
                    '<div class="mix-info">' +
                      '<span class="lim-title" data-i18n="rpdbTitle">' + esc(tr('rpdbTitle')) + '</span>' +
                      '<span class="lim-hint" data-i18n="rpdbHint">' + esc(tr('rpdbHint')) + '</span>' +
                    '</div>' +
                    '<div class="rpdb-ctrl">' +
                      '<input type="text" class="rpdb-inp" id="rpdbKeyInp" maxlength="64" autocomplete="off" spellcheck="false" placeholder="t0-free-rpdb" value="' + esc(rpdbInit) + '" />' +
                      '<button type="button" class="btn btn-flat btn-sm" id="rpdbFreeBtn" data-i18n="rpdbFreeBtn">' + esc(tr('rpdbFreeBtn')) + '</button>' +
                      '<button type="button" class="btn btn-flat' + (rpdbInit ? '' : ' hidden') + ' btn-sm" id="rpdbClearBtn" data-i18n="rpdbClearBtn">' + esc(tr('rpdbClearBtn')) + '</button>' +
                    '</div>' +
                  '</div>' +
                  '<div class="mix-row mix-row-sep">' +
                    '<div class="mix-info">' +
                      '<span class="lim-title" data-i18n="colTitle">' + esc(tr('colTitle')) + '</span>' +
                      '<span class="lim-hint" data-i18n="colHint">' + esc(tr('colHint')) + '</span>' +
                    '</div>' +
                    '<div class="col-link-ctrl">' +
                      '<input type="text" class="col-link-inp" id="colLinkUrl" readonly />' +
                      '<button type="button" class="btn btn-flat btn-sm" id="colCopyBtn" data-i18n="crAddonCopy">' + esc(tr('crAddonCopy')) + '</button>' +
                    '</div>' +
                  '</div>' +
                  '<div class="mdb-box" id="mdbSection">' +
                    '<div class="mix-info">' +
                      '<span class="lim-title" data-i18n="mdbTitle">' + esc(tr('mdbTitle')) + '</span>' +
                      '<span class="lim-hint" data-i18n="mdbHint">' + esc(tr('mdbHint')) + '</span>' +
                    '</div>' +
                    '<div class="mdb-form">' +
                      '<input type="url" class="cr-inp" id="mdbUrlInp" data-i18n-ph="mdbUrlPh" placeholder="' + esc(tr('mdbUrlPh')) + '" />' +
                      '<div class="mdb-form-row">' +
                        '<input type="text" class="cr-inp" id="mdbNameInp" maxlength="60" data-i18n-ph="crNamePh" placeholder="' + esc(tr('crNamePh')) + '" />' +
                        '<input type="password" class="cr-inp" id="mdbKeyInp" maxlength="128" autocomplete="off" data-i18n-ph="mdbKeyPh" placeholder="' + esc(tr('mdbKeyPh')) + '" />' +
                        '<button type="button" class="btn btn-flat cr-btn" id="mdbAddBtn" data-i18n="add">' + esc(tr('add')) + '</button>' +
                      '</div>' +
                    '</div>' +
                    '<div class="mdb-list hidden" id="mdbList"></div>' +
                    '<div class="cr-msg" id="mdbMsg"></div>' +
                  '</div>' +
                '</div>' +
              '</details>' +
            '</div>' +
          '</div>' +
        '</section>' +
        '<section class="panel' + (effectiveMixOn ? '' : ' is-mix-off') + '" id="sec-mix">' +
          '<div class="panel-head">' +
            '<div class="panel-title-wrap">' +
              '<svg class="panel-ico" aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M3 14h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a9 9 0 0 1 18 0v7a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3"/></svg>' +
              '<div class="mix-head-text">' +
                '<span class="panel-title" data-i18n="secMix">' + esc(tr('secMix')) + '</span>' +
                '<span class="mix-head-sub" data-i18n="mixEnableHint">' + esc(tr('mixEnableHint')) + '</span>' +
              '</div>' +
            '</div>' +
            '<div class="panel-actions">' +
              '<label class="switch-wrap" aria-label="' + esc(tr('mixEnableTitle')) + '">' +
                '<input class="sr" type="checkbox" id="mixOn" ' + mixOn + ' />' +
                '<span class="switch-track"><span class="switch-thumb"></span></span>' +
              '</label>' +
            '</div>' +
          '</div>' +
          '<div class="panel-body opt-stack' + (effectiveMixOn ? '' : ' hidden') + '" id="mixSettingsBox">' +
                '<div class="mix-notice is-warn hidden" id="mixSingleLangWarn" role="status" data-i18n="mixNeedTwoLangsWarn">' + esc(tr('mixNeedTwoLangsWarn')) + '</div>' +
                '<div class="mix-group">' +
                  '<div class="mix-row">' +
                    '<div class="mix-info">' +
                      '<span class="lim-title" data-i18n="mixModeTitle">' + esc(tr('mixModeTitle')) + '</span>' +
                      '<span class="lim-hint" id="mixModeHint" data-i18n="' + (mixMode === 'both' ? 'mixModeBothHint' : (mixMode === 'mixhub' ? 'mixModeMixHubHint' : 'mixModeHubHint')) + '">' + esc(tr(mixMode === 'both' ? 'mixModeBothHint' : (mixMode === 'mixhub' ? 'mixModeMixHubHint' : 'mixModeHubHint'))) + '</span>' +
                    '</div>' +
                    '<div class="mix-ctrl">' +
                      '<div class="seg" role="tablist">' +
                        '<button type="button" data-mixmode="both" class="' + (mixMode === 'both' ? 'is-active' : '') + '" data-i18n="mixModeBoth">' + esc(tr('mixModeBoth')) + '</button>' +
                        '<button type="button" data-mixmode="hub" class="' + (mixMode === 'hub' ? 'is-active' : '') + '" data-i18n="mixModeHub">' + esc(tr('mixModeHub')) + '</button>' +
                        '<button type="button" data-mixmode="mixhub" class="' + (mixMode === 'mixhub' ? 'is-active' : '') + '" data-i18n="mixModeMixHub">' + esc(tr('mixModeMixHub')) + '</button>' +
                      '</div>' +
                    '</div>' +
                  '</div>' +
                  '<label class="mix-row mix-row-sep' + (mixMode === 'mixhub' ? '' : ' hidden') + '" id="mixOnlyWrap" for="mixOnlyOn">' +
                    '<div class="mix-info">' +
                      '<span class="lim-title" data-i18n="mixOnlyTitle">' + esc(tr('mixOnlyTitle')) + '</span>' +
                      '<span class="lim-hint" data-i18n="mixOnlyHint">' + esc(tr('mixOnlyHint')) + '</span>' +
                    '</div>' +
                    '<span class="mix-ctrl"><span class="switch-wrap"><input class="sr" type="checkbox" id="mixOnlyOn" ' + mixOnlyOn + ' /><span class="switch-track"><span class="switch-thumb"></span></span></span></span>' +
                  '</label>' +
                  '<div class="mix-row mix-row-sep' + ((mixMode === 'mixhub' || mixMode === 'both') ? '' : ' hidden') + '" id="mixLimWrap">' +
                    '<div class="mix-info">' +
                      '<span class="lim-title" data-i18n="mixLimTitle">' + esc(tr('mixLimTitle')) + '</span>' +
                      '<span class="lim-hint" data-i18n="mixLimHint">' + esc(tr('mixLimHint')) + '</span>' +
                    '</div>' +
                    '<div class="mix-ctrl">' +
                      '<div class="seg" role="tablist">' +
                        '<button type="button" data-mixlim="1" class="' + (mixLim === 1 ? 'is-active' : '') + '">1</button>' +
                        '<button type="button" data-mixlim="2" class="' + (mixLim === 2 ? 'is-active' : '') + '">2</button>' +
                        '<button type="button" data-mixlim="3" class="' + (mixLim === 3 ? 'is-active' : '') + '">3</button>' +
                      '</div>' +
                    '</div>' +
                  '</div>' +
                  '<div class="mix-row-col">' +
                    '<div class="mix-row-top">' +
                      '<div class="mix-info">' +
                        '<span class="lim-title" data-i18n="mixScopeTitle">' + esc(tr('mixScopeTitle')) + '</span>' +
                        '<span class="lim-hint" data-i18n="mixScopeHint">' + esc(tr('mixScopeHint')) + '</span>' +
                      '</div>' +
                      '<div class="mix-ctrl">' +
                        '<div class="seg" role="tablist">' +
                          '<button type="button" data-mixscope="all" class="' + (mixScope === 'all' ? 'is-active' : '') + '" data-i18n="mixScopeAll">' + esc(tr('mixScopeAll')) + '</button>' +
                          '<button type="button" data-mixscope="custom" class="' + (mixScope === 'custom' ? 'is-active' : '') + '" data-i18n="mixScopeCustom">' + esc(tr('mixScopeCustom')) + '</button>' +
                        '</div>' +
                      '</div>' +
                    '</div>' +
                    '<div class="src-chips' + (mixScope === 'custom' ? '' : ' hidden') + '" id="mixLangChips"></div>' +
                  '</div>' +
                  '<div class="mix-row-col mix-row-sep">' +
                    '<div class="mix-row-top">' +
                      '<div class="mix-info">' +
                        '<span class="lim-title" data-i18n="mixQualTitle">' + esc(tr('mixQualTitle')) + '</span>' +
                        '<span class="lim-hint" data-i18n="mixQualHint">' + esc(tr('mixQualHint')) + '</span>' +
                      '</div>' +
                      '<div class="mix-ctrl">' +
                        '<div class="seg" role="tablist">' +
                          '<button type="button" data-mixqualscope="all" class="' + (mixQualScope === 'all' ? 'is-active' : '') + '" data-i18n="mixQualAll">' + esc(tr('mixQualAll')) + '</button>' +
                          '<button type="button" data-mixqualscope="custom" class="' + (mixQualScope === 'custom' ? 'is-active' : '') + '" data-i18n="mixQualCustom">' + esc(tr('mixQualCustom')) + '</button>' +
                        '</div>' +
                      '</div>' +
                    '</div>' +
                    '<div class="src-chips' + (mixQualScope === 'custom' ? '' : ' hidden') + '" id="mixQualChips"></div>' +
                  '</div>' +
                  '<label class="mix-row mix-row-sep" for="mixSyncOn">' +
                    '<div class="mix-info">' +
                      '<span class="lim-title" data-i18n="mixSyncTitle">' + esc(tr('mixSyncTitle')) + '</span>' +
                      '<span class="lim-hint" data-i18n="mixSyncHint">' + esc(tr('mixSyncHint')) + '</span>' +
                    '</div>' +
                    '<span class="mix-ctrl"><span class="switch-wrap"><input class="sr" type="checkbox" id="mixSyncOn" ' + mixSyncOn + ' /><span class="switch-track"><span class="switch-thumb"></span></span></span></span>' +
                  '</label>' +
                  '<label class="mix-row mix-row-sep" for="mixTorOn">' +
                    '<div class="mix-info">' +
                      '<span class="lim-title" data-i18n="mixTorTitle">' + esc(tr('mixTorTitle')) + '</span>' +
                      '<span class="lim-hint" data-i18n="mixTorHint">' + esc(tr('mixTorHint')) + '</span>' +
                    '</div>' +
                    '<span class="mix-ctrl"><span class="switch-wrap"><input class="sr" type="checkbox" id="mixTorOn" ' + mixTorOn + ' /><span class="switch-track"><span class="switch-thumb"></span></span></span></span>' +
                  '</label>' +
                  '<label class="mix-row mix-row-sep" for="mixP2pOn">' +
                    '<div class="mix-info">' +
                      '<span class="lim-title" data-i18n="mixP2pTitle">' + esc(tr('mixP2pTitle')) + '</span>' +
                      '<span class="lim-hint" data-i18n="mixP2pHint">' + esc(tr('mixP2pHint')) + '</span>' +
                    '</div>' +
                    '<span class="mix-ctrl"><span class="switch-wrap"><input class="sr" type="checkbox" id="mixP2pOn" ' + mixP2pOn + ' /><span class="switch-track"><span class="switch-thumb"></span></span></span></span>' +
                  '</label>' +
                '<div class="mix-prio-grid">' +
                  '<div class="mix-prio-col">' +
                    '<label class="lim-title" for="mixBySel_trigger" data-i18n="mixByTitle">' + esc(tr('mixByTitle')) + '</label>' +
                    '<select class="sel" id="mixBySel">' +
                      '<option value="qual"' + (mixBy === 'qual' ? ' selected' : '') + ' data-i18n="mixByQual">' + esc(tr('mixByQual')) + '</option>' +
                      '<option value="hdr"' + (mixBy === 'hdr' ? ' selected' : '') + ' data-i18n="mixByHdr">' + esc(tr('mixByHdr')) + '</option>' +
                      '<option value="remux"' + (mixBy === 'remux' ? ' selected' : '') + ' data-i18n="mixByRemux">' + esc(tr('mixByRemux')) + '</option>' +
                      '<option value="codec"' + (mixBy === 'codec' ? ' selected' : '') + ' data-i18n="mixByCodec">' + esc(tr('mixByCodec')) + '</option>' +
                      '<option value="bitrate"' + (mixBy === 'bitrate' ? ' selected' : '') + ' data-i18n="mixByBitrate">' + esc(tr('mixByBitrate')) + '</option>' +
                      '<option value="direct"' + (mixBy === 'direct' ? ' selected' : '') + ' data-i18n="mixByDirect">' + esc(tr('mixByDirect')) + '</option>' +
                      '<option value="speed"' + (mixBy === 'speed' ? ' selected' : '') + ' data-i18n="mixBySpeed">' + esc(tr('mixBySpeed')) + '</option>' +
                      '<option value="sort"' + (mixBy === 'sort' ? ' selected' : '') + ' data-i18n="mixBySort">' + esc(tr('mixBySort')) + '</option>' +
                    '</select>' +
                    '<span class="lim-hint" data-i18n="mixByHint">' + esc(tr('mixByHint')) + '</span>' +
                  '</div>' +
                  '<div class="mix-prio-col">' +
                    '<label class="lim-title" for="mixAudSel_trigger" data-i18n="mixAudTitle">' + esc(tr('mixAudTitle')) + '</label>' +
                    '<select class="sel" id="mixAudSel">' +
                      '<option value="audio"' + (mixAud === 'audio' ? ' selected' : '') + ' data-i18n="mixAudAudio">' + esc(tr('mixAudAudio')) + '</option>' +
                      '<option value="surround"' + (mixAud === 'surround' ? ' selected' : '') + ' data-i18n="mixAudSurround">' + esc(tr('mixAudSurround')) + '</option>' +
                      '<option value="dub"' + (mixAud === 'dub' ? ' selected' : '') + ' data-i18n="mixAudDub">' + esc(tr('mixAudDub')) + '</option>' +
                      '<option value="stable"' + (mixAud === 'stable' ? ' selected' : '') + ' data-i18n="mixAudStable">' + esc(tr('mixAudStable')) + '</option>' +
                      '<option value="qual"' + (mixAud === 'qual' ? ' selected' : '') + ' data-i18n="mixAudQual">' + esc(tr('mixAudQual')) + '</option>' +
                      '<option value="bitrate"' + (mixAud === 'bitrate' ? ' selected' : '') + ' data-i18n="mixAudBitrate">' + esc(tr('mixAudBitrate')) + '</option>' +
                      '<option value="speed"' + (mixAud === 'speed' ? ' selected' : '') + ' data-i18n="mixAudSpeed">' + esc(tr('mixAudSpeed')) + '</option>' +
                      '<option value="hub"' + (mixAud === 'hub' ? ' selected' : '') + ' data-i18n="mixAudHub">' + esc(tr('mixAudHub')) + '</option>' +
                    '</select>' +
                    '<span class="lim-hint" data-i18n="mixAudHint">' + esc(tr('mixAudHint')) + '</span>' +
                  '</div>' +
                '</div>' +
                '</div>' +
          '</div>' +
        '</section>' +
        '<section class="panel' + (torOn ? '' : ' is-mix-off') + '" id="sec-tor-settings">' +
          '<div class="panel-head">' +
            '<div class="panel-title-wrap">' +
              '<svg class="panel-ico" aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12"/><path d="m8 11 4 4 4-4"/><path d="M8 5H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-4"/></svg>' +
              '<div class="mix-head-text">' +
                '<span class="panel-title" data-i18n="secTorSettings">' + esc(tr('secTorSettings')) + '</span>' +
                '<span class="mix-head-sub" data-i18n="torHint">' + esc(tr('torHint')) + '</span>' +
              '</div>' +
            '</div>' +
            '<div class="panel-actions">' +
              '<label class="switch-wrap" aria-label="' + esc(tr('torTitle')) + '">' +
                '<input class="sr" type="checkbox" id="torOnPanel" ' + torOn + ' />' +
                '<span class="switch-track"><span class="switch-thumb"></span></span>' +
              '</label>' +
            '</div>' +
          '</div>' +
          '<div class="panel-body opt-stack' + (torOn ? '' : ' hidden') + '" id="torSettingsBox">' +
            '<div class="mix-group">' +
              '<div class="mix-row">' +
                '<div class="mix-info">' +
                  '<span class="lim-title" data-i18n="torModeTitle">' + esc(tr('torModeTitle')) + '</span>' +
                  '<span class="lim-hint" id="torModeHint" data-i18n="' + (torModeInit === 'inline' ? 'torModeInlineHint' : (torModeInit === 'both' ? 'torModeBothHint' : 'torModeHubHint')) + '">' + esc(tr(torModeInit === 'inline' ? 'torModeInlineHint' : (torModeInit === 'both' ? 'torModeBothHint' : 'torModeHubHint'))) + '</span>' +
                '</div>' +
                '<div class="seg" role="group">' +
                  '<button type="button" data-tormode="both" class="' + (torModeInit === 'both' ? 'is-active' : '') + '" data-i18n="torModeBoth">' + esc(tr('torModeBoth')) + '</button>' +
                  '<button type="button" data-tormode="hub" class="' + (torModeInit === 'hub' ? 'is-active' : '') + '" data-i18n="torModeHub">' + esc(tr('torModeHub')) + '</button>' +
                  '<button type="button" data-tormode="inline" class="' + (torModeInit === 'inline' ? 'is-active' : '') + '" data-i18n="torModeInline">' + esc(tr('torModeInline')) + '</button>' +
                '</div>' +
              '</div>' +
              '<div class="mix-row mix-row-sep">' +
                '<div class="mix-info"><span class="lim-title" data-i18n="torMinSeedTitle">' + esc(tr('torMinSeedTitle')) + '</span><span class="lim-hint" data-i18n="torMinSeedHint">' + esc(tr('torMinSeedHint')) + '</span></div>' +
                '<div class="lim-ctrls">' +
                  '<div class="quick-chips" data-qgroup="torMinSeed">' +
                    '<button type="button" class="qchip" data-val="0" data-i18n="torMinSeedOff">' + esc(tr('torMinSeedOff')) + '</button>' +
                    '<button type="button" class="qchip" data-val="10">10</button>' +
                    '<button type="button" class="qchip" data-val="20">20</button>' +
                    '<button type="button" class="qchip" data-val="40">40</button>' +
                    '<button type="button" class="qchip" data-val="80">80</button>' +
                  '</div>' +
                  '<div class="stepper">' +
                    '<button type="button" class="step-btn" data-step="-1" data-target="torMinSeedInp" data-i18n-aria="decrease" aria-label="' + esc(tr('decrease')) + '">-</button>' +
                    '<input type="number" min="0" max="500" class="num-inp" id="torMinSeedInp" value="' + esc(torMinSeed) + '" />' +
                    '<button type="button" class="step-btn" data-step="1" data-target="torMinSeedInp" data-i18n-aria="increase" aria-label="' + esc(tr('increase')) + '">+</button>' +
                  '</div>' +
                '</div>' +
              '</div>' +
              '<div class="mix-row mix-row-sep">' +
                '<div class="mix-info"><span class="lim-title" data-i18n="torDebridTitle">' + esc(tr('torDebridTitle')) + '</span><span class="lim-hint" data-i18n="torDebridHint">' + esc(tr('torDebridHint')) + '</span></div>' +
                '<div class="mix-ctrl mix-ctrl--select">' +
                  '<select class="sel" id="torDebridSel">' +
                    '<option value=""' + (!torDebridInit ? ' selected' : '') + ' data-i18n="torDebridNone">' + esc(tr('torDebridNone')) + '</option>' +
                    '<option value="realdebrid"' + (torDebridInit === 'realdebrid' ? ' selected' : '') + '>Real-Debrid</option>' +
                    '<option value="torbox"' + (torDebridInit === 'torbox' ? ' selected' : '') + '>TorBox</option>' +
                    '<option value="alldebrid"' + (torDebridInit === 'alldebrid' ? ' selected' : '') + '>AllDebrid</option>' +
                    '<option value="premiumize"' + (torDebridInit === 'premiumize' ? ' selected' : '') + '>Premiumize</option>' +
                    '<option value="debridlink"' + (torDebridInit === 'debridlink' ? ' selected' : '') + '>DebridLink</option>' +
                    '<option value="easydebrid"' + (torDebridInit === 'easydebrid' ? ' selected' : '') + '>EasyDebrid</option>' +
                    '<option value="offcloud"' + (torDebridInit === 'offcloud' ? ' selected' : '') + '>Offcloud</option>' +
                    '<option value="putio"' + (torDebridInit === 'putio' ? ' selected' : '') + '>Put.io</option>' +
                  '</select>' +
                '</div>' +
              '</div>' +
              '<div class="mix-row mix-row-sep' + (torDebridInit ? '' : ' hidden') + '" id="torDebridKeyWrap">' +
                '<div class="mix-info"><span class="lim-title" data-i18n="torDebridKeyTitle">' + esc(tr('torDebridKeyTitle')) + '</span><span class="lim-hint" data-i18n="torDebridKeyHint">' + esc(tr('torDebridKeyHint')) + '</span></div>' +
                '<div class="mix-ctrl mix-ctrl--debrid">' +
                  '<div class="debrid-key-row">' +
                    '<input type="password" class="bl-inp" id="torDebridKeyInp" autocomplete="off" data-i18n-ph="torDebridKeyPh" placeholder="' + esc(tr('torDebridKeyPh')) + '" value="' + esc(torDebridKeyInit) + '" />' +
                    '<button type="button" class="btn btn-flat btn-sm" id="torDebridTestBtn" data-i18n="debridTestBtn">' + esc(tr('debridTestBtn')) + '</button>' +
                  '</div>' +
                  '<div class="cr-msg hidden" id="torDebridTestMsg"></div>' +
                '</div>' +
              '</div>' +
            '</div>' +
          '</div>' +
        '</section>' +
        '<section class="panel" id="sec-blacklist">' +
          '<div class="panel-head">' +
            '<div class="panel-title-wrap">' +
              '<svg class="panel-ico" aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="m4.9 4.9 14.2 14.2"/></svg>' +
              '<span class="panel-title" data-i18n="secBlacklist">' + esc(tr('secBlacklist')) + '</span>' +
            '</div>' +
          '</div>' +
          '<div class="panel-body opt-stack">' +
            '<div class="mix-group">' +
              '<label class="mix-row" for="failoverOn">' +
                '<div class="mix-info">' +
                  '<span class="lim-title" data-i18n="failoverTitle">' + esc(tr('failoverTitle')) + '</span>' +
                  '<span class="lim-hint" data-i18n="failoverHint">' + esc(tr('failoverHint')) + '</span>' +
                '</div>' +
                '<span class="mix-ctrl"><span class="switch-wrap"><input class="sr" type="checkbox" id="failoverOn" ' + failoverOn + ' /><span class="switch-track"><span class="switch-thumb"></span></span></span></span>' +
              '</label>' +
              '<div class="mix-row-col mix-row-sep" id="failoverBox">' +
                '<div class="mix-row-top">' +
                  '<div class="mix-info">' +
                    '<span class="lim-title" data-i18n="failoverToTitle">' + esc(tr('failoverToTitle')) + '</span>' +
                    '<span class="lim-hint" id="failoverToHint" data-i18n="' + (failoverAutoInit ? 'failoverAutoHint' : 'failoverToHint') + '">' + esc(tr(failoverAutoInit ? 'failoverAutoHint' : 'failoverToHint')) + '</span>' +
                  '</div>' +
                  '<div class="lim-ctrls">' +
                    '<div class="quick-chips" data-qgroup="failoverSec">' +
                      '<button type="button" class="qchip' + (failoverAutoInit ? ' is-active' : '') + '" data-val="auto" data-i18n="failoverAutoChip">' + esc(tr('failoverAutoChip')) + '</button>' +
                      '<button type="button" class="qchip" data-val="10">10s</button>' +
                      '<button type="button" class="qchip" data-val="15">15s</button>' +
                      '<button type="button" class="qchip" data-val="20">20s</button>' +
                      '<button type="button" class="qchip" data-val="30">30s</button>' +
                      '<button type="button" class="qchip" data-val="45">45s</button>' +
                    '</div>' +
                    '<div class="stepper' + (failoverAutoInit ? ' is-auto' : '') + '" id="failoverStepper">' +
                      '<button type="button" class="step-btn" data-step="-5" data-target="failoverInp" data-i18n-aria="decrease" aria-label="' + esc(tr('decrease')) + '">-</button>' +
                      '<input type="number" min="5" max="45" class="num-inp" id="failoverInp" value="' + esc(failoverSec) + '" />' +
                      '<button type="button" class="step-btn" data-step="5" data-target="failoverInp" data-i18n-aria="increase" aria-label="' + esc(tr('increase')) + '">+</button>' +
                    '</div>' +
                  '</div>' +
                '</div>' +
                '<div class="fo-auto-bar' + (failoverAutoInit ? '' : ' hidden') + '" id="failoverAutoBar" role="status">' +
                  '<span class="fo-auto-txt"><span class="fo-auto-dot" aria-hidden="true"></span><span id="failoverAutoMsg">' + esc(tr('failoverAutoMeasuring')) + '</span></span>' +
                  '<button type="button" class="link-btn" id="failoverRetestBtn" data-i18n="failoverRetest">' + esc(tr('failoverRetest')) + '</button>' +
                '</div>' +
              '</div>' +
            '</div>' +
            '<div class="bl-box">' +
              '<div class="bl-box-head">' +
                '<span class="bl-box-title"><span data-i18n="jumpBlacklist">' + esc(tr('jumpBlacklist')) + '</span><span class="count" id="blCount">' + esc(trf('blCount', { n: 0 })) + '</span></span>' +
                '<div class="panel-actions">' +
                  '<button type="button" class="link-btn" id="blRefreshBtn" data-i18n="refresh">' + esc(tr('refresh')) + '</button>' +
                  '<button type="button" class="link-btn link-btn-danger" id="blClearBtn" data-i18n="clearAll">' + esc(tr('clearAll')) + '</button>' +
                '</div>' +
              '</div>' +
              '<div class="bl-box-body">' +
                '<div class="bl-form">' +
                  '<input type="text" class="bl-inp" id="blMediaInp" data-i18n-ph="blMediaPh" placeholder="' + esc(tr('blMediaPh')) + '" />' +
                  '<input type="text" class="bl-inp" id="blProvInp" data-i18n-ph="blProvPh" placeholder="' + esc(tr('blProvPh')) + '" />' +
                  '<input type="text" class="bl-inp" id="blUrlInp" data-i18n-ph="blUrlPh" placeholder="' + esc(tr('blUrlPh')) + '" />' +
                  '<button type="button" class="btn btn-primary cr-btn" id="blAddBtn" data-i18n="add">' + esc(tr('add')) + '</button>' +
                '</div>' +
                '<div class="bl-list" id="blList"><div class="bl-empty" data-i18n="loading">' + esc(tr('loading')) + '</div></div>' +
              '</div>' +
            '</div>' +
          '</div>' +
        '</section>' +
        '<section class="panel" id="sec-system">' +
          '<div class="panel-head">' +
            '<div class="panel-title-wrap">' +
              '<svg class="panel-ico" aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l-.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>' +
              '<span class="panel-title" data-i18n="secSystem">' + esc(tr('secSystem')) + '</span>' +
            '</div>' +
          '</div>' +
          '<div class="panel-body">' +
            '<div class="mix-group">' +
              '<label class="mix-row" for="autoStartToggle">' +
                '<div class="mix-info">' +
                  '<span class="lim-title" data-i18n="autoStartTitle">' + esc(tr('autoStartTitle')) + '</span>' +
                  '<span class="lim-hint" data-i18n="autoStartHint">' + esc(tr('autoStartHint')) + '</span>' +
                '</div>' +
                '<span class="mix-ctrl"><span class="switch-wrap"><input class="sr" type="checkbox" id="autoStartToggle"' + (autoStartState.enabled ? ' checked' : '') + ((autoStartState.envLocked || autoStartState.supported === false) ? ' disabled' : '') + ' /><span class="switch-track"><span class="switch-thumb"></span></span></span></span>' +
              '</label>' +
              '<label class="mix-row mix-row-sep" id="updAutoWrap" for="updAutoToggle">' +
                '<div class="mix-info">' +
                  '<span class="lim-title" data-i18n="updAutoLabel">' + esc(tr('updAutoLabel')) + '</span>' +
                '</div>' +
                '<span class="mix-ctrl"><span class="switch-wrap"><input class="sr" type="checkbox" id="updAutoToggle" checked /><span class="switch-track"><span class="switch-thumb"></span></span></span></span>' +
              '</label>' +
              '<div class="mix-row mix-row-sep">' +
                '<div class="mix-info">' +
                  '<span class="lim-title" data-i18n="dohTitle">' + esc(tr('dohTitle')) + '</span>' +
                  '<span class="lim-hint" data-i18n="dohHint">' + esc(tr('dohHint')) + '</span>' +
                '</div>' +
                '<div class="seg" id="dohModeSeg" role="group">' +
                  '<button type="button" data-doh="off" class="' + (dohState.mode === 'off' ? 'is-active' : '') + '"' + (dohState.envLocked ? ' disabled' : '') + ' data-i18n="dohOff">' + esc(tr('dohOff')) + '</button>' +
                  '<button type="button" data-doh="cloudflare" class="' + (dohState.mode === 'cloudflare' ? 'is-active' : '') + '"' + (dohState.envLocked ? ' disabled' : '') + '>Cloudflare</button>' +
                  '<button type="button" data-doh="quad9" class="' + (dohState.mode === 'quad9' ? 'is-active' : '') + '"' + (dohState.envLocked ? ' disabled' : '') + '>Quad9</button>' +
                  '<button type="button" data-doh="google" class="' + (dohState.mode === 'google' ? 'is-active' : '') + '"' + (dohState.envLocked ? ' disabled' : '') + '>Google</button>' +
                  '<button type="button" data-doh="custom" class="' + (dohState.mode === 'custom' ? 'is-active' : '') + '"' + (dohState.envLocked ? ' disabled' : '') + ' data-i18n="dohCustom">' + esc(tr('dohCustom')) + '</button>' +
                '</div>' +
              '</div>' +
              '<div class="mix-row mix-row-sep' + (dohState.mode === 'custom' ? '' : ' hidden') + '" id="dohCustomWrap">' +
                '<input type="url" class="cr-inp" id="dohCustomInp" maxlength="256" autocomplete="off" spellcheck="false" data-i18n-ph="dohCustomPh" placeholder="' + esc(tr('dohCustomPh')) + '" value="' + esc(dohState.customUrl || '') + '"' + (dohState.envLocked ? ' disabled' : '') + ' />' +
                '<button type="button" class="btn btn-flat btn-sm" id="dohCustomSaveBtn"' + (dohState.envLocked ? ' disabled' : '') + ' data-i18n="saveBtn">' + esc(tr('saveBtn')) + '</button>' +
              '</div>' +
            '</div>' +
            '<div class="cr-msg' + (initAutoStartNote ? '' : ' hidden') + '" id="autoStartMsg">' + (initAutoStartNote ? esc(initAutoStartNote) : '') + '</div>' +
            '<div class="cr-msg' + (dohState.envLocked ? '' : ' hidden') + '" id="dohMsg">' + (dohState.envLocked ? esc(tr('dohEnvLocked')) : '') + '</div>' +
          '</div>' +
        '</section>' +
        '<section class="panel" id="sec-backup">' +
          '<div class="panel-head">' +
            '<div class="panel-title-wrap">' +
              '<svg class="panel-ico" aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="5" rx="1"/><path d="M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8"/><path d="M10 12h4"/></svg>' +
              '<span class="panel-title" data-i18n="secBackup">' + esc(tr('secBackup')) + '</span>' +
            '</div>' +
          '</div>' +
          '<div class="panel-body">' +
            '<div class="bk-actions">' +
              '<button type="button" class="btn btn-primary" id="bkExportBtn" data-i18n="bkExportBtn">' + esc(tr('bkExportBtn')) + '</button>' +
              '<button type="button" class="btn btn-flat" id="bkCopyBtn" data-i18n="bkCopyBtn">' + esc(tr('bkCopyBtn')) + '</button>' +
              '<button type="button" class="btn btn-info" id="bkFileBtn" data-i18n="bkFileBtn">' + esc(tr('bkFileBtn')) + '</button>' +
              '<button type="button" class="btn btn-flat" id="bkPasteToggleBtn" data-i18n="bkPasteToggleBtn">' + esc(tr('bkPasteToggleBtn')) + '</button>' +
              '<button type="button" class="btn btn-danger-soft btn-reset" id="bkResetBtn" data-i18n="bkResetBtn">' + esc(tr('bkResetBtn')) + '</button>' +
              '<input type="file" id="bkFileInp" accept=".json,application/json" style="display:none" />' +
            '</div>' +
            '<div class="bk-paste hidden" id="bkPasteBox">' +
              '<textarea class="bk-ta" id="bkPasteTa" data-i18n-ph="bkPastePh" placeholder="' + esc(tr('bkPastePh')) + '"></textarea>' +
              '<div class="bk-actions"><button type="button" class="btn btn-primary" id="bkPasteApplyBtn" data-i18n="bkPasteApplyBtn">' + esc(tr('bkPasteApplyBtn')) + '</button></div>' +
            '</div>' +
            '<div class="cr-msg" id="bkMsg"></div>' +
          '</div>' +
        '</section>' +
        '</div>' +
        '<div class="pane" id="pane-destek" data-pane="destek">' +
        '<section class="panel" id="sec-support">' +
          '<div class="panel-head">' +
            '<div class="panel-title-wrap">' +
              '<svg class="panel-ico" aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="4"/><path d="m4.93 4.93 4.24 4.24"/><path d="m14.83 14.83 4.24 4.24"/><path d="m14.83 9.17 4.24-4.24"/><path d="m4.93 19.07 4.24-4.24"/></svg>' +
              '<span class="panel-title" data-i18n="secSupport">' + esc(tr('secSupport')) + '</span>' +
            '</div>' +
            '<div class="panel-actions">' +
              '<span class="tel-badge ' + telBadgeClass + '" id="telemetryStatusBadge">' + esc(tr(telBadgeKey)) + '</span>' +
            '</div>' +
          '</div>' +
          '<div class="panel-body">' +
            '<div class="setting-stack">' +
              '<div class="sup-social-grid">' +
                '<a class="sup-social-card is-discord" href="https://discord.gg/FSAVeeGHe" target="_blank" rel="noopener noreferrer">' +
                  '<span class="sup-social-left">' +
                    '<span class="sup-social-ico"><svg viewBox="0 0 24 24" width="21" height="21" fill="currentColor" aria-hidden="true"><path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994a.076.076 0 0 0-.041-.106 13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.028zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z"/></svg></span>' +
                    '<span class="sup-social-txt"><span class="sup-social-name">Discord</span><span class="sup-social-sub">discord.gg/FSAVeeGHe</span></span>' +
                  '</span>' +
                  '<svg class="sup-social-arr" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 11L11 5"/><path d="M6 5h5v5"/></svg>' +
                '</a>' +
                '<a class="sup-social-card is-telegram" href="https://t.me/+Aa-AmCLUCIo0ZDNk" target="_blank" rel="noopener noreferrer">' +
                  '<span class="sup-social-left">' +
                    '<span class="sup-social-ico"><svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><path d="M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z"/></svg></span>' +
                    '<span class="sup-social-txt"><span class="sup-social-name">Telegram</span><span class="sup-social-sub">t.me/+Aa-AmCLUCIo0ZDNk</span></span>' +
                  '</span>' +
                  '<svg class="sup-social-arr" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 11L11 5"/><path d="M6 5h5v5"/></svg>' +
                '</a>' +
                '<a class="sup-social-card is-github" href="https://github.com/0mamiis/lanettirr" target="_blank" rel="noopener noreferrer">' +
                  '<span class="sup-social-left">' +
                    '<span class="sup-social-ico"><svg viewBox="0 0 24 24" width="21" height="21" fill="currentColor" aria-hidden="true"><path d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0 1 12 6.844a9.59 9.59 0 0 1 2.504.337c1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.02 10.02 0 0 0 22 12.017C22 6.484 17.522 2 12 2z"/></svg></span>' +
                    '<span class="sup-social-txt"><span class="sup-social-name">GitHub</span><span class="sup-social-sub">0mamiis/lanettirr</span></span>' +
                  '</span>' +
                  '<svg class="sup-social-arr" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 11L11 5"/><path d="M6 5h5v5"/></svg>' +
                '</a>' +
              '</div>' +
              '<div class="setting-block" id="diagProbeBox">' +
                '<div class="support-row">' +
                  '<div class="lim-info">' +
                    '<span class="lim-title" data-i18n="diagTitle">' + esc(tr('diagTitle')) + '</span>' +
                    '<span class="lim-hint" data-i18n="diagHint">' + esc(tr('diagHint')) + '</span>' +
                  '</div>' +
                  '<span class="count hidden" id="diagMetaSum"></span>' +
                '</div>' +
                '<div class="diag-ctrl-row">' +
                  '<select class="sel" id="diagTargetSel">' +
                    '<option value="bb" data-i18n="diagOptBb">' + esc(tr('diagOptBb')) + '</option>' +
                    '<option value="inc" data-i18n="diagOptInc">' + esc(tr('diagOptInc')) + '</option>' +
                    '<option value="custom" data-i18n="diagOptCustom">' + esc(tr('diagOptCustom')) + '</option>' +
                  '</select>' +
                  '<input type="text" class="cr-inp hidden" id="diagQueryInp" data-i18n-ph="diagQueryPh" placeholder="' + esc(tr('diagQueryPh')) + '" />' +
                  '<button type="button" class="btn btn-flat support-btn" id="diagRunBtn"><svg aria-hidden="true" viewBox="0 0 16 16" width="12" height="12" fill="currentColor"><path d="M4 2.8l9 5.2-9 5.2V2.8z"/></svg><span data-i18n="diagRunBtn">' + esc(tr('diagRunBtn')) + '</span></button>' +
                '</div>' +
                '<div class="diag-res hidden" id="diagResultBox">' +
                  '<div class="diag-grid" id="diagGrid"></div>' +
                  '<div class="diag-hints" id="diagHints"></div>' +
                '</div>' +
              '</div>' +
              '<div class="setting-block">' +
                '<div class="support-row">' +
                  '<div class="lim-info">' +
                    '<span class="lim-title" data-i18n="bugCardTitle">' + esc(tr('bugCardTitle')) + '</span>' +
                    '<span class="lim-hint" data-i18n="bugCardHint">' + esc(tr('bugCardHint')) + '</span>' +
                  '</div>' +
                  '<button type="button" class="btn btn-flat support-btn" id="openBugReportBtn">' +
                    '<svg aria-hidden="true" viewBox="0 0 18 18" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M15.5 2.5L8.2 9.8"/><path d="M15.5 2.5l-4.6 13-2.7-5.7-5.7-2.7 13-4.6z"/></svg>' +
                    '<span data-i18n="openBugReportBtn">' + esc(tr('openBugReportBtn')) + '</span>' +
                  '</button>' +
                '</div>' +
              '</div>' +
              '<div class="setting-block">' +
                '<div class="support-row">' +
                  '<div class="lim-info">' +
                    '<span class="lim-title" data-i18n="suggestCardTitle">' + esc(tr('suggestCardTitle')) + '</span>' +
                    '<span class="lim-hint" data-i18n="suggestCardHint">' + esc(tr('suggestCardHint')) + '</span>' +
                  '</div>' +
                  '<button type="button" class="btn btn-suggest support-btn" id="openSuggestBtn">' +
                    '<svg aria-hidden="true" viewBox="0 0 18 18" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6.7 13.5h4.6"/><path d="M7.5 16h3"/><path d="M9 2a4.6 4.6 0 0 0-2.7 8.3c.6.5 1 1.2 1 2h3.4c0-.8.4-1.5 1-2A4.6 4.6 0 0 0 9 2z"/></svg>' +
                    '<span data-i18n="openSuggestBtn">' + esc(tr('openSuggestBtn')) + '</span>' +
                  '</button>' +
                '</div>' +
              '</div>' +
              '<div class="mix-group">' +
                '<label class="mix-row" for="telemetryConsentToggle">' +
                  '<div class="mix-info">' +
                    '<span class="lim-title" data-i18n="telToggleTitle">' + esc(tr('telToggleTitle')) + '</span>' +
                    '<span class="lim-hint" data-i18n="telToggleHint">' + esc(tr('telToggleHint')) + '</span>' +
                    '<span class="tel-inline-msg" id="telemetryInlineMsg" role="status" aria-live="polite"></span>' +
                  '</div>' +
                  '<span class="mix-ctrl"><span class="switch-wrap"><input class="sr" type="checkbox" id="telemetryConsentToggle" ' + (telemetryState.consent === true ? 'checked' : '') + ' /><span class="switch-track"><span class="switch-thumb"></span></span></span></span>' +
                '</label>' +
              '</div>' +
            '</div>' +
          '</div>' +
        '</section>' +
        '</div>' +
      '</div>' +
      '<aside class="col-side">' +
        '<section class="inst-card" id="sec-install">' +
          '<header class="inst-banner">' +
            '<svg class="inst-ico" aria-hidden="true" viewBox="0 0 18 18" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7.5 10.5l3-3"/><path d="M9.5 6.5l1.8-1.8a2.5 2.5 0 0 1 3.5 3.5L13 10"/><path d="M8.5 11.5l-1.8 1.8a2.5 2.5 0 0 1-3.5-3.5L5 8"/></svg>' +
            '<h3 class="inst-title" data-i18n="secInstall">' + esc(tr('secInstall')) + '</h3>' +
          '</header>' +
          '<nav class="seg seg-full" role="group" data-i18n-aria="installTypeAria" aria-label="' + esc(tr('installTypeAria')) + '">' +
            '<button type="button" data-install="nuvio" class="is-active" data-i18n="instNuvio">' + esc(tr('instNuvio')) + '</button>' +
            '<button type="button" data-install="aio" data-i18n="instAio">' + esc(tr('instAio')) + '</button>' +
            '<button type="button" data-install="cs3" data-i18n="instCs3">' + esc(tr('instCs3')) + '</button>' +
          '</nav>' +
          '<article class="inst-block">' +
            '<p class="preview-lbl" id="previewHint"></p>' +
            '<output class="preview-chips" id="previewChips"></output>' +
          '</article>' +
          '<nav class="seg seg-full" role="group" data-i18n-aria="linkTypeAria" aria-label="' + esc(tr('linkTypeAria')) + '">' +
            '<button type="button" data-linkmode="saved" class="is-active" data-i18n="linkSaved">' + esc(tr('linkSaved')) + '</button>' +
            '<button type="button" data-linkmode="inline" data-i18n="linkInline">' + esc(tr('linkInline')) + '</button>' +
          '</nav>' +
          '<section class="lan-box' + (networkState.enabled ? ' is-on' : '') + '" id="lanBox">' +
            '<div class="lan-head">' +
              '<label class="lan-switch" for="lanAccessToggle">' +
                '<svg class="lan-ico" aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="13" rx="2"/><path d="M8 21h8"/><path d="M12 17v4"/></svg>' +
                '<span data-i18n="lanAccessTitle">' + esc(tr('lanAccessTitle')) + '</span>' +
              '</label>' +
              '<div class="lan-head-right">' +
                '<span class="lan-badge' + (networkState.enabled ? ' is-on' : '') + '" id="lanStatusBadge">' + esc(tr(networkState.envLocked ? 'lanStatusEnv' : (networkState.enabled ? 'lanStatusOn' : 'lanStatusOff'))) + '</span>' +
                '<button type="button" class="lan-refresh' + (networkState.enabled ? '' : ' hidden') + '" id="lanRefreshBtn" title="' + esc(tr('lanRefreshTitle')) + '" aria-label="' + esc(tr('lanRefreshTitle')) + '"><svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M13.5 8a5.5 5.5 0 1 1-1.35-3.6"/><path d="M13.5 2.5v2.6h-2.6"/></svg></button>' +
                '<label class="switch-wrap lan-switch"><input class="sr" type="checkbox" id="lanAccessToggle"' + (networkState.enabled ? ' checked' : '') + (networkState.envLocked ? ' disabled' : '') + ' /><span class="switch-track"><span class="switch-thumb"></span></span></label>' +
              '</div>' +
            '</div>' +
            '<div class="lan-details' + (networkState.enabled ? '' : ' hidden') + '" id="lanDetails">' +
              '<nav class="seg seg-full" id="lanTargetSeg" role="group" data-i18n-aria="lanAccessAria" aria-label="' + esc(tr('lanAccessAria')) + '">' +
                '<button type="button" data-hostmode="local" class="is-active" data-i18n="lanTargetLocal">' + esc(tr('lanTargetLocal')) + '</button>' +
                '<button type="button" data-hostmode="lan" data-i18n="lanTargetLan">' + esc(tr('lanTargetLan')) + '</button>' +
              '</nav>' +
              '<div class="lan-ips hidden" id="lanIpChips" role="group" data-i18n-aria="lanIpSelectAria" aria-label="' + esc(tr('lanIpSelectAria')) + '"></div>' +
            '</div>' +
            '<p class="lan-hint" id="lanHint">' + esc(tr(networkState.enabled ? (networkState.primaryIp ? (networkState.platform === 'win32' ? 'lanHintOnWin' : 'lanHintOn') : 'lanHintNoIp') : 'lanHintOff')) + '</p>' +
          '</section>' +
          '<div class="inst-url-wrap">' +
            '<code class="inst-url" id="out"></code>' +
            '<button type="button" class="inst-url-copy" id="outCopyBtn" data-i18n-aria="copyBtn" aria-label="' + esc(tr('copyBtn')) + '" title="' + esc(tr('copyBtn')) + '">' +
              '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="5.5" y="5.5" width="8.5" height="8.5" rx="1.5"/><path d="M10.5 5.5V3a1 1 0 0 0-1-1H3a1 1 0 0 0-1 1v6.5a1 1 0 0 0 1 1h2.5"/></svg>' +
            '</button>' +
          '</div>' +
          '<div class="qr-box hidden" id="qrBox">' +
            '<div class="qr-svg-wrap" id="qrSvgWrap"></div>' +
            '<p class="qr-hint" id="qrHint"></p>' +
          '</div>' +
          '<footer class="inst-actions">' +
            '<button class="btn inst-save" id="saveBtn" type="button">' +
              '<span class="unsaved-dot" aria-hidden="true"></span>' +
              '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 2.5h8l2.5 2.5V13.5H3V2.5z"/><path d="M5.5 2.5v3.5h5V2.5"/><rect x="5.5" y="9" width="5" height="4.5"/></svg>' +
              '<span data-i18n="saveBtn">' + esc(tr('saveBtn')) + '</span>' +
            '</button>' +
            '<button class="btn inst-sub" id="qrBtn" type="button">' +
              '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2" width="4.5" height="4.5" rx=".6"/><rect x="9.5" y="2" width="4.5" height="4.5" rx=".6"/><rect x="2" y="9.5" width="4.5" height="4.5" rx=".6"/><path d="M9.5 9.5h2v2h-2zM12.5 12.5h1.5v1.5h-1.5zM9.5 13h1.5M13 9.5v1.5"/></svg>' +
              '<span>QR</span>' +
            '</button>' +
            '<a class="btn inst-sub hidden" id="stremioBtn" href="#">' +
              '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6.5 3.5H3.5v9h9v-3"/><path d="M9.5 2.5h4v4"/><path d="M13.5 2.5L7.5 8.5"/></svg>' +
              '<span id="stremioBtnLbl" data-i18n="stremioBtn">' + esc(tr('stremioBtn')) + '</span>' +
            '</a>' +
          '</footer>' +
          '<span class="status" id="status"></span>' +
        '</section>' +
        '<section class="don-card" id="donCard">' +
          '<header class="don-banner">' +
            '<svg class="don-ico" aria-hidden="true" viewBox="0 0 24 24" width="24" height="24" fill="none"><path d="M12 21.2C11.7 21.2 11.4 21.1 11.2 20.9C6.1 16.4 2.8 13.4 2.8 9.2C2.8 6.1 5.2 3.8 8.2 3.8C9.9 3.8 11.3 4.6 12 5.9C12.7 4.6 14.1 3.8 15.8 3.8C18.8 3.8 21.2 6.1 21.2 9.2C21.2 13.4 17.9 16.4 12.8 20.9C12.6 21.1 12.3 21.2 12 21.2Z" fill="#ff3b5c" stroke="#fff" stroke-width="1.3" stroke-linejoin="round"/><path d="M6.4 8.8C6.6 7.4 7.5 6.5 8.8 6.3" stroke="#ffd6de" stroke-width="1.5" stroke-linecap="round"/><path d="M19.6 1.6L20.3 3.4L22.1 4.1L20.3 4.8L19.6 6.6L18.9 4.8L17.1 4.1L18.9 3.4Z" fill="#fde047"/></svg>' +
            '<h3 class="don-title" data-i18n="secDonate">' + esc(tr('secDonate')) + '</h3>' +
            '<div class="don-banner-right">' +
              '<span class="don-status" id="donStatus"></span>' +
              '<button type="button" class="don-toggle" id="donToggleBtn" aria-expanded="true" aria-label="Toggle">' +
                '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 6 8 10 12 6"/></svg>' +
              '</button>' +
            '</div>' +
            '<p class="don-desc" data-i18n="donateDesc">' + esc(tr('donateDesc')) + '</p>' +
          '</header>' +
          '<div class="don-body" id="donBody">' +
          '<a class="don-bmc" href="https://buymeacoffee.com/mamiis" target="_blank" rel="noopener noreferrer">' +
            '<span class="don-bmc-left">' +
              '<span class="don-bmc-ico"><svg viewBox="0 0 24 24" width="26" height="26" fill="currentColor" aria-hidden="true"><path d="M20.216 6.415l-.132-.666c-.119-.598-.388-1.163-1.001-1.379-.197-.069-.42-.098-.57-.241-.152-.143-.196-.366-.231-.572-.065-.378-.125-.756-.192-1.133-.057-.325-.102-.69-.25-.987-.195-.4-.597-.634-.996-.788a5.723 5.723 0 00-.626-.194c-1-.263-2.05-.36-3.077-.416a25.834 25.834 0 00-3.7.062c-.915.083-1.88.184-2.75.5-.318.116-.646.256-.888.501-.297.302-.393.77-.177 1.146.154.267.415.456.692.58.36.162.737.284 1.123.366 1.075.238 2.189.331 3.287.37 1.218.05 2.437.01 3.65-.118.299-.033.598-.073.896-.119.352-.054.578-.513.474-.834-.124-.383-.457-.531-.834-.473-.466.074-.96.108-1.382.146-1.177.08-2.358.082-3.536.006a22.228 22.228 0 01-1.157-.107c-.086-.01-.18-.025-.258-.036-.243-.036-.484-.08-.724-.13-.111-.027-.111-.185 0-.212h.005c.277-.06.557-.108.838-.147h.002c.131-.009.263-.032.394-.048a25.076 25.076 0 013.426-.12c.674.019 1.347.067 2.017.144l.228.031c.267.04.533.088.798.145.392.085.895.113 1.07.542.055.137.08.288.111.431l.319 1.484a.237.237 0 01-.199.284h-.003c-.037.006-.075.01-.112.015a36.704 36.704 0 01-4.743.295 37.059 37.059 0 01-4.699-.304c-.14-.017-.293-.042-.417-.06-.326-.048-.649-.108-.973-.161-.393-.065-.768-.032-1.123.161-.29.16-.527.404-.675.701-.154.316-.199.66-.267 1-.069.34-.176.707-.135 1.056.087.753.613 1.365 1.37 1.502a39.69 39.69 0 0011.343.376.483.483 0 01.535.53l-.071.697-1.018 9.907c-.041.41-.047.832-.125 1.237-.122.637-.553 1.028-1.182 1.171-.577.131-1.165.2-1.756.205-.656.004-1.31-.025-1.966-.022-.699.004-1.556-.06-2.095-.58-.475-.458-.54-1.174-.605-1.793l-.731-7.013-.322-3.094c-.037-.351-.286-.695-.678-.678-.336.015-.718.3-.678.679l.228 2.185.949 9.112c.147 1.344 1.174 2.068 2.446 2.272.742.12 1.503.144 2.257.156.966.016 1.942.053 2.892-.122 1.408-.258 2.465-1.198 2.616-2.657.34-3.332.683-6.663 1.024-9.995l.215-2.087a.484.484 0 01.39-.426c.402-.078.787-.212 1.074-.518.455-.488.546-1.124.385-1.766zm-1.478.772c-.145.137-.363.201-.578.233-2.416.359-4.866.54-7.308.46-1.748-.06-3.477-.254-5.207-.498-.17-.024-.353-.055-.47-.18-.22-.236-.111-.71-.054-.995.052-.26.152-.609.463-.646.484-.057 1.046.148 1.526.22.577.088 1.156.159 1.737.212 2.48.226 5.002.19 7.472-.14.45-.06.899-.13 1.345-.21.399-.072.84-.206 1.08.206.166.281.188.657.162.974a.544.544 0 01-.169.364zm-6.159 3.9c-.862.37-1.84.788-3.109.788a5.884 5.884 0 01-1.569-.217l.877 9.004c.065.78.717 1.38 1.5 1.38 0 0 1.243.065 1.658.065.447 0 1.786-.065 1.786-.065.783 0 1.434-.6 1.499-1.38l.94-9.95a3.996 3.996 0 00-1.322-.238c-.826 0-1.491.284-2.26.613z"/></svg></span>' +
              '<span class="don-bmc-txt"><span class="don-bmc-name">Buy Me a Coffee</span><span class="don-bmc-sub">buymeacoffee.com/mamiis</span></span>' +
            '</span>' +
            '<svg class="don-bmc-arr" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 11L11 5"/><path d="M6 5h5v5"/></svg>' +
          '</a>' +
          '<article class="don-row is-xlayer">' +
            '<span class="don-net-lbl">' +
              '<svg class="don-net-ico" aria-hidden="true" viewBox="0 0 24 24" width="17" height="17" fill="currentColor"><rect x="3" y="3" width="6" height="6" rx="1"/><rect x="15" y="3" width="6" height="6" rx="1"/><rect x="9" y="9" width="6" height="6" rx="1"/><rect x="3" y="15" width="6" height="6" rx="1"/><rect x="15" y="15" width="6" height="6" rx="1"/></svg>' +
              '<span>USDT · X Layer</span>' +
            '</span>' +
            '<button type="button" class="don-copy" data-don-addr="XKOde2f6fbcdace36d5ceebdf545e992d3036269259">' +
              '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="5" y="5" width="9" height="9" rx="2"/><path d="M11 5V3a1 1 0 0 0-1-1H3a1 1 0 0 0-1 1v7a1 1 0 0 0 1 1h2"/></svg>' +
              '<span data-i18n="copyAddr">' + esc(tr('copyAddr')) + '</span>' +
            '</button>' +
            '<code class="don-addr">XKOde2f6fbcdace36d5ceebdf545e992d3036269259</code>' +
          '</article>' +
          '<article class="don-row is-arbitrum">' +
            '<span class="don-net-lbl">' +
              '<svg class="don-net-ico" aria-hidden="true" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2.2L20.5 7.1V16.9L12 21.8L3.5 16.9V7.1Z"/><path d="M8.4 16.4L12.6 8.2L15.6 16.4"/><path d="M10.4 13.6H14.5"/></svg>' +
              '<span>USDT · Arbitrum One</span>' +
            '</span>' +
            '<button type="button" class="don-copy" data-don-addr="0xde2f6fbcdace36d5ceebdf545e992d3036269259">' +
              '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="5" y="5" width="9" height="9" rx="2"/><path d="M11 5V3a1 1 0 0 0-1-1H3a1 1 0 0 0-1 1v7a1 1 0 0 0 1 1h2"/></svg>' +
              '<span data-i18n="copyAddr">' + esc(tr('copyAddr')) + '</span>' +
            '</button>' +
            '<code class="don-addr">0xde2f6fbcdace36d5ceebdf545e992d3036269259</code>' +
          '</article>' +
          '</div>' +
        '</section>' +
      '</aside>' +
    '</div>' +
    '</main></div>' +
    '<div class="modal-backdrop hidden" id="bugReportModal" role="dialog" aria-modal="true" aria-labelledby="bugModalTitle">' +
      '<div class="modal-card">' +
        '<div class="modal-head">' +
          '<div class="modal-title-row">' +
            '<svg class="modal-ico" aria-hidden="true" viewBox="0 0 18 18" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M15.5 2.5L8.2 9.8"/><path d="M15.5 2.5l-4.6 13-2.7-5.7-5.7-2.7 13-4.6z"/></svg>' +
            '<h2 class="modal-title" id="bugModalTitle" data-i18n="bugModalTitle">' + esc(tr('bugModalTitle')) + '</h2>' +
          '</div>' +
          '<button type="button" class="modal-close" id="bugCloseBtn" aria-label="Close">×</button>' +
        '</div>' +
        '<div class="modal-body">' +
          '<p class="modal-sub" data-i18n="bugModalSub">' + esc(tr('bugModalSub')) + '</p>' +
          '<div class="modal-field">' +
            '<span class="modal-lbl" data-i18n="bugReasonLabel">' + esc(tr('bugReasonLabel')) + '</span>' +
            '<div class="bug-reasons" id="bugReasonGroup" role="radiogroup">' +
              '<button type="button" class="bug-chip is-active" data-bug-reason="video_load" data-i18n="bugReasonVideoLoad">' + esc(tr('bugReasonVideoLoad')) + '</button>' +
              '<button type="button" class="bug-chip" data-bug-reason="audio_sync" data-i18n="bugReasonAudioSync">' + esc(tr('bugReasonAudioSync')) + '</button>' +
              '<button type="button" class="bug-chip" data-bug-reason="missing_sources" data-i18n="bugReasonMissingSources">' + esc(tr('bugReasonMissingSources')) + '</button>' +
              '<button type="button" class="bug-chip" data-bug-reason="update_install" data-i18n="bugReasonUpdateInstall">' + esc(tr('bugReasonUpdateInstall')) + '</button>' +
              '<button type="button" class="bug-chip" data-bug-reason="performance" data-i18n="bugReasonPerformance">' + esc(tr('bugReasonPerformance')) + '</button>' +
              '<button type="button" class="bug-chip" data-bug-reason="other" data-i18n="bugReasonOther">' + esc(tr('bugReasonOther')) + '</button>' +
            '</div>' +
          '</div>' +
          '<div class="modal-field">' +
            '<label class="modal-lbl" for="bugDescInp" data-i18n="bugDescLabel">' + esc(tr('bugDescLabel')) + '</label>' +
            '<textarea class="bug-textarea" id="bugDescInp" maxlength="2000" data-i18n-ph="bugDescPh" placeholder="' + esc(tr('bugDescPh')) + '"></textarea>' +
          '</div>' +
          '<div class="bug-info">' +
            '<span class="bug-info-title" data-i18n="bugInfoTitle">' + esc(tr('bugInfoTitle')) + '</span>' +
            '<span data-i18n="bugInfoBody">' + esc(tr('bugInfoBody')) + '</span>' +
            '<span class="bug-log-list' + (telemetryState.logSummary.length ? '' : ' hidden') + '" id="bugLogSummaryLine">' + (telemetryState.logSummary.length ? esc(trf('bugLogsIncluded', { files: telemetryState.logSummary.map((x) => x.name).join(', ') })) : '') + '</span>' +
          '</div>' +
          '<label class="bug-chk-row">' +
            '<input type="checkbox" id="bugAcceptLogs" checked required />' +
            '<span><span data-i18n="bugAcceptLogsLabel">' + esc(tr('bugAcceptLogsLabel')) + '</span> <strong class="req-star">*</strong></span>' +
          '</label>' +
          '<div class="modal-msg hidden" id="bugReportMsg" role="status" aria-live="polite"></div>' +
        '</div>' +
        '<div class="modal-foot">' +
          '<button type="button" class="btn btn-flat" id="bugCancelBtn" data-i18n="bugCancelBtn">' + esc(tr('bugCancelBtn')) + '</button>' +
          '<button type="button" class="btn btn-primary" id="bugSubmitBtn" data-i18n="bugSubmitBtn">' + esc(tr('bugSubmitBtn')) + '</button>' +
        '</div>' +
      '</div>' +
    '</div>' +
    '<div class="modal-backdrop hidden" id="suggestModal" role="dialog" aria-modal="true" aria-labelledby="suggestModalTitle">' +
      '<div class="modal-card">' +
        '<div class="modal-head">' +
          '<div class="modal-title-row">' +
            '<svg class="modal-ico is-suggest" aria-hidden="true" viewBox="0 0 18 18" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6.7 13.5h4.6"/><path d="M7.5 16h3"/><path d="M9 2a4.6 4.6 0 0 0-2.7 8.3c.6.5 1 1.2 1 2h3.4c0-.8.4-1.5 1-2A4.6 4.6 0 0 0 9 2z"/></svg>' +
            '<h2 class="modal-title" id="suggestModalTitle" data-i18n="suggestModalTitle">' + esc(tr('suggestModalTitle')) + '</h2>' +
          '</div>' +
          '<button type="button" class="modal-close" id="suggestCloseBtn" aria-label="Close">×</button>' +
        '</div>' +
        '<div class="modal-body">' +
          '<p class="modal-sub" data-i18n="suggestModalSub">' + esc(tr('suggestModalSub')) + '</p>' +
          '<div class="modal-field">' +
            '<span class="modal-lbl" data-i18n="suggestCatLabel">' + esc(tr('suggestCatLabel')) + '</span>' +
            '<div class="bug-reasons" id="suggestCatGroup" role="radiogroup">' +
              '<button type="button" class="bug-chip is-suggest is-active" data-suggest-cat="feature" data-i18n="suggestCatFeature">' + esc(tr('suggestCatFeature')) + '</button>' +
              '<button type="button" class="bug-chip is-suggest" data-suggest-cat="new_source" data-i18n="suggestCatSource">' + esc(tr('suggestCatSource')) + '</button>' +
              '<button type="button" class="bug-chip is-suggest" data-suggest-cat="ui_design" data-i18n="suggestCatUi">' + esc(tr('suggestCatUi')) + '</button>' +
              '<button type="button" class="bug-chip is-suggest" data-suggest-cat="language" data-i18n="suggestCatLang">' + esc(tr('suggestCatLang')) + '</button>' +
              '<button type="button" class="bug-chip is-suggest" data-suggest-cat="performance" data-i18n="suggestCatPerf">' + esc(tr('suggestCatPerf')) + '</button>' +
              '<button type="button" class="bug-chip is-suggest" data-suggest-cat="other" data-i18n="suggestCatOther">' + esc(tr('suggestCatOther')) + '</button>' +
            '</div>' +
          '</div>' +
          '<div class="modal-field">' +
            '<label class="modal-lbl" for="suggestTitleInp" data-i18n="suggestTitleLabel">' + esc(tr('suggestTitleLabel')) + '</label>' +
            '<input type="text" class="suggest-inp" id="suggestTitleInp" maxlength="120" data-i18n-ph="suggestTitlePh" placeholder="' + esc(tr('suggestTitlePh')) + '" />' +
          '</div>' +
          '<div class="modal-field">' +
            '<label class="modal-lbl" for="suggestDescInp" data-i18n="suggestDescLabel">' + esc(tr('suggestDescLabel')) + '</label>' +
            '<textarea class="bug-textarea is-suggest" id="suggestDescInp" maxlength="2000" data-i18n-ph="suggestDescPh" placeholder="' + esc(tr('suggestDescPh')) + '"></textarea>' +
          '</div>' +
          '<div class="bug-info">' +
            '<span class="bug-info-title" data-i18n="bugInfoTitle">' + esc(tr('bugInfoTitle')) + '</span>' +
            '<span data-i18n="suggestPrivacyNote">' + esc(tr('suggestPrivacyNote')) + '</span>' +
            '<span class="bug-log-list' + (telemetryState.logSummary.length ? '' : ' hidden') + '" id="suggestLogSummaryLine">' + (telemetryState.logSummary.length ? esc(trf('bugLogsIncluded', { files: telemetryState.logSummary.map((x) => x.name).join(', ') })) : '') + '</span>' +
          '</div>' +
          '<label class="bug-chk-row">' +
            '<input type="checkbox" id="suggestAcceptLogs" />' +
            '<span data-i18n="suggestAcceptLogsLabel">' + esc(tr('suggestAcceptLogsLabel')) + '</span>' +
          '</label>' +
          '<div class="modal-msg hidden" id="suggestMsg" role="status" aria-live="polite"></div>' +
        '</div>' +
        '<div class="modal-foot">' +
          '<button type="button" class="btn btn-flat" id="suggestCancelBtn" data-i18n="bugCancelBtn">' + esc(tr('bugCancelBtn')) + '</button>' +
          '<button type="button" class="btn btn-suggest" id="suggestSubmitBtn" disabled data-i18n="suggestSubmitBtn">' + esc(tr('suggestSubmitBtn')) + '</button>' +
        '</div>' +
      '</div>' +
    '</div>' +
    '<div class="float-save-bar" id="floatSaveBar" role="region" aria-live="polite">' +
      '<button class="btn float-save-btn" id="floatSaveBtn" type="button">' +
        '<span class="unsaved-dot" aria-hidden="true"></span>' +
        '<svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 2.5h8l2.5 2.5V13.5H3V2.5z"/><path d="M5.5 2.5v3.5h5V2.5"/><rect x="5.5" y="9" width="5" height="4.5"/></svg>' +
        '<span data-i18n="saveBtn">' + esc(tr('saveBtn')) + '</span>' +
      '</button>' +
      '<button class="btn float-cancel-btn" id="floatCancelBtn" type="button" data-i18n="cancel">' + esc(tr('cancel')) + '</button>' +
    '</div>' +
    '<div class="arc-toasts" id="arcToasts" aria-live="polite" aria-atomic="false"></div>' +
    '<div class="notif-pop hidden" id="notifModal" role="dialog" aria-labelledby="notifModalTitle">' +
      '<div class="notif-pop-head">' +
        '<div class="notif-pop-title-row">' +
          '<svg aria-hidden="true" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>' +
          '<h2 class="notif-pop-title" id="notifModalTitle" data-i18n="notifTitle">' + esc(tr('notifTitle')) + '</h2>' +
        '</div>' +
        '<div class="notif-pop-acts">' +
          '<button type="button" class="notif-mini-btn" id="notifRefreshBtn" data-i18n="notifRefreshBtn">' + esc(tr('notifRefreshBtn')) + '</button>' +
          '<button type="button" class="notif-pop-x" id="notifCloseBtn" aria-label="Close">&times;</button>' +
        '</div>' +
      '</div>' +
      '<div class="notif-pop-body">' +
        '<div class="modal-msg hidden" id="notifStatusMsg" role="status" aria-live="polite"></div>' +
        '<div class="notif-list" id="notifList"></div>' +
        '<button type="button" class="hidden" id="notifDoneBtn" data-i18n="bugCancelBtn">' + esc(tr('bugCancelBtn')) + '</button>' +
      '</div>' +
    '</div>' +
    '<div class="modal-backdrop' + (telemetryState.consent === null ? '' : ' hidden') + '" id="telemetryConsentModal" role="dialog" aria-modal="true" aria-labelledby="telModalTitle">' +
      '<div class="modal-card is-consent">' +
        '<div class="modal-head">' +
          '<div class="modal-title-row">' +
            '<svg class="modal-ico" aria-hidden="true" viewBox="0 0 18 18" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 2.5l5.5 2.2v4.1c0 3.3-2.3 5.7-5.5 6.7-3.2-1-5.5-3.4-5.5-6.7V4.7L9 2.5z"/><polyline points="6.5,9.2 8.2,10.9 11.8,7.3"/></svg>' +
            '<h2 class="modal-title" id="telModalTitle" data-i18n="telModalTitle">' + esc(tr('telModalTitle')) + '</h2>' +
          '</div>' +
        '</div>' +
        '<div class="modal-body">' +
          '<p class="tel-consent-body" data-i18n="telModalBody">' + esc(tr('telModalBody')) + '</p>' +
          '<div class="modal-msg hidden" id="telemetryConsentMsg" role="alert" aria-live="assertive"></div>' +
        '</div>' +
        '<div class="modal-foot is-split">' +
          '<button type="button" class="btn btn-flat" id="telemetryDeclineBtn" data-i18n="telModalDecline">' + esc(tr('telModalDecline')) + '</button>' +
          '<button type="button" class="btn btn-primary" id="telemetryAcceptBtn" data-i18n="telModalAccept">' + esc(tr('telModalAccept')) + '</button>' +
        '</div>' +
      '</div>' +
    '</div>' +
    '<div class="modal-backdrop hidden" id="resetConfirmModal" role="dialog" aria-modal="true" aria-labelledby="resetModalTitle">' +
      '<div class="modal-card is-consent">' +
        '<div class="modal-head">' +
          '<div class="modal-title-row">' +
            '<svg class="modal-ico is-danger" aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>' +
            '<h2 class="modal-title" id="resetModalTitle" data-i18n="bkResetBtn">' + esc(tr('bkResetBtn')) + '</h2>' +
          '</div>' +
          '<button type="button" class="modal-close" id="resetCloseBtn" aria-label="Close">×</button>' +
        '</div>' +
        '<div class="modal-body">' +
          '<p class="tel-consent-body" data-i18n="bkResetConfirm">' + esc(tr('bkResetConfirm')) + '</p>' +
        '</div>' +
        '<div class="modal-foot is-split">' +
          '<button type="button" class="btn btn-flat" id="resetCancelBtn" data-i18n="cancel">' + esc(tr('cancel')) + '</button>' +
          '<button type="button" class="btn btn-danger" id="resetConfirmBtn" data-i18n="bkResetBtn">' + esc(tr('bkResetBtn')) + '</button>' +
        '</div>' +
      '</div>' +
    '</div>' +
    '<script>' +
    'const SERVER_ORIGIN = ' + safeScriptJson(origin) + ';' +
    'const ORIGIN = (window.location && /^https?:$/.test(window.location.protocol) && window.location.origin && window.location.origin !== "null") ? window.location.origin : SERVER_ORIGIN;' +
    'const ADMIN_TOKEN = ' + safeScriptJson(adminToken) + ';' +
    'let activeAdminToken = ADMIN_TOKEN;' +
    'async function apiFetch(path, opts) {' +
    '  const o = Object.assign({ credentials: "same-origin" }, opts || {});' +
    '  const h = Object.assign({}, o.headers || {});' +
    '  if (activeAdminToken) h["X-Lanettirr-Token"] = activeAdminToken;' +
    '  o.headers = h;' +
    '  const res = await fetch(path, o);' +
    '  if (res.status === 403 && path !== "/api/admin-token") {' +
    '    try {' +
    '      const tr = await fetch("/api/admin-token", { credentials: "same-origin" });' +
    '      if (tr.ok) {' +
    '        const tj = await tr.json().catch(() => null);' +
    '        if (tj && tj.ok && typeof tj.token === "string" && tj.token && tj.token !== activeAdminToken) {' +
    '          activeAdminToken = tj.token;' +
    '          const o2 = Object.assign({ credentials: "same-origin" }, opts || {});' +
    '          const h2 = Object.assign({}, o2.headers || {});' +
    '          h2["X-Lanettirr-Token"] = activeAdminToken;' +
    '          o2.headers = h2;' +
    '          return fetch(path, o2);' +
    '        }' +
    '      }' +
    '    } catch (_e) {}' +
    '  }' +
    '  return res;' +
    '}' +
    'const APP_VERSION = ' + safeScriptJson(appVersion) + ';' +
    'const INIT_TELEMETRY = ' + safeScriptJson(telemetryState) + ';' +
    'const INIT_NOTIFICATIONS = ' + safeScriptJson(notificationState) + ';' +
    'const INIT_NETWORK = ' + safeScriptJson(networkState) + ';' +
    'const INIT_AUTOSTART = ' + safeScriptJson(autoStartState) + ';' +
    'const HAS_URL_CFG = ' + safeScriptJson(hasUrlCfg) + ';' +
    'const HAS_SAVED_CFG = ' + safeScriptJson(Boolean(cfg && cfg.raw)) + ';' +
    'const INIT_QUALS = ' + safeScriptJson([...selectedQuals]) + ';' +
    'const INIT_UI_LANG = ' + safeScriptJson(initUiLang) + ';' +
    'const EXPLICIT_UI_LANG = ' + safeScriptJson(explicitUiLang) + ';' +
    'const UI_LANG_META = ' + safeScriptJson(UI_LANG_META) + ';' +
    'const I18N = ' + safeScriptJson(I18N) + ';' +
    'const STORAGE_KEY = "nuvio_mega_cfg_v1";' +
    'const UI_PREFS_KEY = "nuvio_mega_ui_prefs_v1";' +
    'const CATALOG_ORDER = ' + safeScriptJson(catalogOrder) + ';' +
    'const CATALOG_NAMES = ' + safeScriptJson(catalogNames) + ';' +
    'const REPOS_BY_LANG = ' + safeScriptJson(reposByLang) + ';' +
    'const LIVETV_INDEX = ' + safeScriptJson(liveTvIndex) + ';' +
    'const FLAG_SVGS = ' + safeScriptJson(FLAG_SVGS) + ';' +
    'let langOrder = ' + safeScriptJson(selectedArr) + ';' +
    'let mixMode = ' + safeScriptJson(mixMode) + ';' +
    'let mixLim = ' + safeScriptJson(mixLim) + ';' +
    'let mixScope = ' + safeScriptJson(mixScope) + ';' +
    'let mixLangsSet = new Set(' + safeScriptJson(mixLangsInit) + ');' +
    'let mixQualScope = ' + safeScriptJson(mixQualScope) + ';' +
    'let mixQualsSet = new Set(' + safeScriptJson(mixQualsInit) + ');' +
    'let disabledRepos = new Set(' + safeScriptJson(disabledReposInit) + ');' +
    'let disabledProvs = new Set(' + safeScriptJson(disabledProvsInit) + ');' +
    'let offLtvSet = new Set(' + safeScriptJson(offLtvInit) + ');' +
    'let ltvAllOn = ' + safeScriptJson(ltvAllInit) + ';' +
    'let ktAllOn = ' + safeScriptJson(ktAllInit) + ';' +
    'const TOR_SOURCES = ' + safeScriptJson(torSources) + ';' +
    'const OFF_TOR_INIT = ' + safeScriptJson(offTorInit) + ';' +
    'let torMode = ' + safeScriptJson(torModeInit) + ';' +
    'let mixTorUserTouched = ' + safeScriptJson(mixTorInit !== (torModeInit !== 'hub')) + ';' +
    'let trCatLangMode = ' + safeScriptJson(trCatLangModeInit) + ';' +
    'let trCatLang = ' + safeScriptJson(trCatLangInit) + ';' +
    'let offCatSet = new Set(' + safeScriptJson(offCatInit) + ');' +
    'let failoverAuto = ' + safeScriptJson(failoverAutoInit) + ';' +
    'let netSpeedState = ' + safeScriptJson(netSpeedInit) + ';' +
    'let netSpeedLoading = false;' +
    'const TR_CAT_DEFS = ' + safeScriptJson(trCatDefs.map(d => ({ key: d.key, label: d.label, i18n: d.i18n || '' }))) + ';' +
    'let trCatMerge = ' + safeScriptJson(trCatMergeInit) + ';' +
    'let rpdbKeyVal = ' + safeScriptJson(rpdbInit) + ';' +
    'let dohState = ' + safeScriptJson(dohState) + ';' +
    'let lastMdbLists = [];' +
    'let provHealthMap = { providers: {}, repos: {}, torrents: {} };' +
    'let provHealthLastAt = 0;' +
    'let torOvState = ' + safeScriptJson(torOvInit) + ';' +
    'const openTorOv = {};' +
    'const srcCache = {};' +
    'const srcPending = {};' +
    'const provLangMap = {};' +
    'const openDrawers = {};' +
    'const openRepoGroups = {};' +
    'const openLtvGroups = {};' +
    'const openKtGroups = {};' +
    'let ktByLang = {};' +
    'let ktLoadedKey = "";' +
    'let ktLoading = false;' +
    'let installMode = "nuvio";' +
    'let linkMode = "saved";' +
    'let lanState = Object.assign({ enabled: false, envLocked: false, bindHost: "127.0.0.1", port: 17410, ips: [], primaryIp: "", platform: "", isTermux: false }, INIT_NETWORK || {});' +
    'let lanBusy = false;' +
    'let lanErrMsg = "";' +
    'let activeLanIp = lanState.primaryIp || (lanState.ips && lanState.ips[0] && lanState.ips[0].ip) || "";' +
    'function isLoopbackPageOrigin() { try { const h = (new URL(ORIGIN)).hostname.replace(/^\\[|\\]$/g, "").toLowerCase(); return h === "127.0.0.1" || h === "localhost" || h === "::1"; } catch (_e) { return true; } }' +
    'function pageOriginHostname() { try { return (new URL(ORIGIN)).hostname.replace(/^\\[|\\]$/g, "").toLowerCase(); } catch (_e) { return ""; } }' +
    'function isLanIpPageOrigin() { const h = pageOriginHostname(); return Boolean(h && Array.isArray(lanState.ips) && lanState.ips.some(x => x.ip === h)); }' +
    'let hostMode = (lanState.enabled && isLanIpPageOrigin()) ? "lan" : "local";' +
    'if (isLanIpPageOrigin()) activeLanIp = pageOriginHostname();' +
    'function getActiveOrigin() {' +
    '  if (lanState.enabled && hostMode === "lan" && activeLanIp) {' +
    '    const p = Number(lanState.port) > 0 ? Number(lanState.port) : 17410;' +
    '    return "http://" + activeLanIp + ":" + p;' +
    '  }' +
    '  return ORIGIN;' +
    '}' +
    'function hasI18nLang(k) { return Boolean(k && Object.prototype.hasOwnProperty.call(I18N, k)); }' +
    'let uiLangPref = hasI18nLang(EXPLICIT_UI_LANG) ? EXPLICIT_UI_LANG : "auto";' +
    'let activeUiLang = INIT_UI_LANG;' +
    'let lastBlItems = null;' +
    'let lastCfgStr = "";' +
    'let savedCfgSnapshot = null; let savedLangOrder = null;' +
    'const shareTokenCache = Object.create(null); let shareTokenSeq = 0;' +
    'const SHARE_OMIT_DEFAULTS = new Set(["quals=2160p,1440p,1080p,720p","qlm=all","qlim=1","hublim=0","ssort=qual:desc,dub:desc,bitrate:desc,speed:asc","hsort=code_asc","to=20","mixm=mixhub","mixlim=1","mixby=qual","mixaud=audio","mixsc=all","mixqs=all","torm=both","torms=20","trcat=1","mode=direct"]);' +
    'function compactShareCfg(cfgStr) { const kept = String(cfgStr || "").split("&").filter((kv) => kv && !SHARE_OMIT_DEFAULTS.has(kv)); return kept.length ? kept.join("&") : "langs=en"; }' +
    'async function compressShareToken(str) {' +
    '  try {' +
    '    const cs = new CompressionStream("deflate-raw");' +
    '    const w = cs.writable.getWriter();' +
    '    w.write(new TextEncoder().encode(str));' +
    '    w.close();' +
    '    const buf = new Uint8Array(await new Response(cs.readable).arrayBuffer());' +
    '    let bin = ""; for (let i = 0; i < buf.length; i++) bin += String.fromCharCode(buf[i]);' +
    '    return "z:" + btoa(bin).split("+").join("-").split("/").join("_").replace(/=+$/, "");' +
    '  } catch (_e) { return ""; }' +
    '}' +
    'let themePref = "auto";' +
    'let langOnlySelOn = false;' +
    'let statusTimer = null;' +
    'const ALL_SORT_KEYS = ["dub", "qual", "bitrate", "speed", "prov"];' +
    'const VALID_SORT_KEYS = new Set(ALL_SORT_KEYS);' +
    'function matchBrowserLang(list) {' +
    '  for (const raw of (list || [])) {' +
    '    const tag = String(raw || "").trim().toLowerCase().replace(/_/g, "-");' +
    '    if (!tag) continue;' +
    '    const exact = tag.replace(/-/g, "_");' +
    '    if (hasI18nLang(exact)) return exact;' +
    '    const parts = tag.split("-"); const base = parts[0]; const reg = parts[1] || ""; const reg2 = parts[2] || "";' +
    '    if (base === "zh") { if (reg === "hk" || reg === "mo") return "yue"; if (reg === "tw" || reg === "hant" || reg2 === "tw") return "zh_tw"; if (reg === "cn" || reg === "sg" || reg === "hans" || reg2 === "cn") return "zh_cn"; return "zh"; }' +
    '    if (base === "es") { if (reg === "es") return "es_es"; if (reg && reg !== "es") return "es_la"; return "es"; }' +
    '    if (base === "pt") { if (reg === "br") return "pt_br"; return "pt"; }' +
    '    if (base === "en") return "en";' +
    '    if (base === "fr") { if (reg === "ca") return "fr_ca"; return "fr"; }' +
    '    if (base === "fil") return "tl";' +
    '    if (base === "nb" || base === "nn") return "no";' +
    '    if (base === "yue") return "yue";' +
    '    if (hasI18nLang(base)) return base;' +
    '  }' +
    '  return INIT_UI_LANG || "en";' +
    '}' +
    'function detectBrowserUiLang() {' +
    '  try { const nav = (Array.isArray(navigator.languages) && navigator.languages.length) ? navigator.languages : (navigator.language ? [navigator.language] : []); if (nav.length) return matchBrowserLang(nav); } catch (_e) {}' +
    '  return INIT_UI_LANG || "en";' +
    '}' +
    'function t(k) { const d = hasI18nLang(activeUiLang) ? I18N[activeUiLang] : I18N.en; return (d && Object.prototype.hasOwnProperty.call(d, k) && d[k]) || (Object.prototype.hasOwnProperty.call(I18N.en, k) && I18N.en[k]) || k; }' +
    'function tf(k, vars) { return String(t(k)).replace(/\\{(\\w+)\\}/g, (_, n) => (vars && vars[n] !== undefined ? String(vars[n]) : "")); }' +
    'function activeLocale() { return (UI_LANG_META[activeUiLang] && UI_LANG_META[activeUiLang].bcp47) || "en-US"; }' +
    'let _dnLoc = "", _dnObj = null;' +
    'const LANG_BCP47_MAP = { es_es: "es-ES", es_la: "es-419", pt_br: "pt-BR", fr_ca: "fr-CA", zh_cn: "zh-Hans", zh_tw: "zh-Hant" };' +
    'function locLangName(code) {' +
    '  const c = String(code || "").toLowerCase();' +
    '  if (!c) return "";' +
    '  if (activeUiLang === "tr" && CATALOG_NAMES[c]) return CATALOG_NAMES[c];' +
    '  try {' +
    '    const loc = activeLocale();' +
    '    if (_dnLoc !== loc) { _dnLoc = loc; _dnObj = (typeof Intl !== "undefined" && Intl.DisplayNames) ? new Intl.DisplayNames([loc], { type: "language" }) : null; }' +
    '    if (_dnObj) {' +
    '      const tag = LANG_BCP47_MAP[c] || c.replace(/_/g, "-");' +
    '      const dn = _dnObj.of(tag);' +
    '      if (dn && dn.toLowerCase() !== tag.toLowerCase()) return dn.charAt(0).toLocaleUpperCase(loc) + dn.slice(1);' +
    '    }' +
    '  } catch (_e) {}' +
    '  return CATALOG_NAMES[c] || c;' +
    '}' +
    'function locRepoName(r) { return r && r.id === "tr_nuvio" ? t("repoTrNuvio") : (r && r.name) || ""; }' +
    'function locRepoSub(r) {' +
    '  const s = String((r && r.sub) || "");' +
    '  if (!s) return "";' +
    '  if (s === "Dahili sağlayıcı") return t("repoBuiltinProv");' +
    '  if (s === "Çoklu-dil / Çapraz ses") return t("repoMultiLangFallback");' +
    '  const ml = s.match(/^(\\d+)\\s+çoklu-dil sağlayıcı$/i);' +
    '  if (ml) return tf("repoMultiLangProv", { n: ml[1] });' +
    '  return s.replace(/\\bkaynak\\b/g, t("repoSourcesUnit"));' +
    '}' +
    'function getSortMeta() {' +
    '  return {' +
    '    dub: { name: t("smDubName"), desc: t("smDubDesc"), asc: t("smDubAsc") },' +
    '    qual: { name: t("smQualName"), desc: "4K↓", asc: "480p↑" },' +
    '    bitrate: { name: t("smBitName"), desc: t("smBitDesc"), asc: t("smBitAsc") },' +
    '    speed: { name: t("smSpeedName"), asc: t("smSpeedAsc"), desc: t("smSpeedDesc") },' +
    '    prov: { name: t("smProvName"), asc: "A→Z", desc: "Z→A" }' +
    '  };' +
    '}' +
    'function parseSortUi(str) {' +
    '  const map = { dub_qual: "dub:desc,qual:desc,bitrate:desc,speed:asc", qual_desc: "qual:desc,bitrate:desc,speed:asc,dub:desc", qual_asc: "qual:asc,speed:asc,bitrate:desc,dub:desc", sub_qual: "dub:asc,qual:desc,bitrate:desc,speed:asc", speed_asc: "speed:asc,qual:desc,bitrate:desc,dub:desc", bitrate_desc: "qual:desc,bitrate:desc,speed:asc,dub:desc", provider_asc: "prov:asc,qual:desc,speed:asc", provider_desc: "prov:desc,qual:desc,speed:asc" };' +
    '  const raw = map[str] || str || "qual:desc,dub:desc,bitrate:desc,speed:asc";' +
    '  const active = []; const seen = new Set();' +
    '  raw.split(",").forEach(p => { const [k, d] = p.trim().split(":"); if (VALID_SORT_KEYS.has(k) && !seen.has(k)) { seen.add(k); active.push({ k, d: d === "asc" ? "asc" : "desc", on: true }); } });' +
    '  ALL_SORT_KEYS.forEach(k => { if (!seen.has(k)) active.push({ k, d: k === "speed" || k === "prov" ? "asc" : "desc", on: false }); });' +
    '  return active;' +
    '}' +
    'let sortState = parseSortUi(' + safeScriptJson(streamSort) + ');' +
    'let sDragFrom = -1;' +
    'const out = document.getElementById("out");' +
    'const sbtn = document.getElementById("stremioBtn");' +
    'const statusEl = document.getElementById("status");' +
    'const selCount = document.getElementById("selCount");' +
    'const qualCount = document.getElementById("qualCount");' +
    'const previewChips = document.getElementById("previewChips");' +
    'const previewHint = document.getElementById("previewHint");' +
    'const hubOrderBox = document.getElementById("hubOrderBox");' +
    'const hubOrderList = document.getElementById("hubOrderList");' +
    'const repoGroups = document.getElementById("repoGroups");' +
    'const repoCount = document.getElementById("repoCount");' +
    'const uiLangSel = document.getElementById("uiLangSel");' +
    'let dragFrom = -1;' +
    'const inputs = [...document.querySelectorAll("input[name=lang]")];' +
    'const qInputs = [...document.querySelectorAll("input[name=qual]")];' +
    'const qlimAllToggle = document.getElementById("qlimAllToggle");' +
    'const qlimAllBox = document.getElementById("qlimAllBox");' +
    'const qlimPerBox = document.getElementById("qlimPerBox");' +
    'const qlimAllInp = document.getElementById("qlimAllInp");' +
    'const hubLimInp = document.getElementById("hubLimInp");' +
    'const torMinSeedInp = document.getElementById("torMinSeedInp");' +
    'const torDebridSel = document.getElementById("torDebridSel");' +
    'const torDebridKeyWrap = document.getElementById("torDebridKeyWrap");' +
    'const torDebridKeyInp = document.getElementById("torDebridKeyInp");' +
    'const sortOrderList = document.getElementById("sortOrderList");' +
    'const hubSortSel = document.getElementById("hubSort");' +
    'const hubSeqOnEl = document.getElementById("hubSeqOn");' +
    'const failoverOnEl = document.getElementById("failoverOn");' +
    'const failoverBox = document.getElementById("failoverBox");' +
    'const failoverInp = document.getElementById("failoverInp");' +
    'const failoverStepper = document.getElementById("failoverStepper");' +
    'const failoverToHintEl = document.getElementById("failoverToHint");' +
    'const failoverAutoBar = document.getElementById("failoverAutoBar");' +
    'const failoverAutoMsg = document.getElementById("failoverAutoMsg");' +
    'const failoverRetestBtn = document.getElementById("failoverRetestBtn");' +
    'const stopSels = ["stopQual", "stopLang", "stopVideo", "stopAudio"].map(id => document.getElementById(id));' +
    'const stopMbpsInp = document.getElementById("stopMbps");' +
    'const stopCountInp = document.getElementById("stopCount");' +
    'const timeoutInp = document.getElementById("timeoutInp");' +
    'const stopAutoOnEl = document.getElementById("stopAutoOn");' +
    'let stopMode = ' + safeScriptJson(cfg.stopRule ? 'rule' : 'time') + ';' +
    'let stopManual = null;' +
    // While automatic is on, the locked fields show what it really looks for (same rules as buildAutoStopRule in index.js).
    'function showAutoStop() {' +
    '  const now = document.getElementById("stopAutoNow");' +
    '  const isAuto = stopMode === "rule" && stopAutoOnEl.checked;' +
    '  now.classList.toggle("hidden", !isAuto);' +
    '  const put = (v) => { stopSels.forEach((s, i) => { s.value = v[i]; }); stopMbpsInp.value = v[4]; stopCountInp.value = v[5]; syncArcSelects(); };' +
    '  if (!isAuto) { if (stopManual) { put(stopManual); stopManual = null; } return; }' +
    '  if (!stopManual) stopManual = stopSels.map(s => s.value).concat(stopMbpsInp.value, stopCountInp.value);' +
    '  const picked = qInputs.filter(i => i.checked).map(i => i.value);' +
    '  const quals = ["2160p", "1440p", "1080p", "720p", "480p"].filter(q => (picked.length ? picked : ["2160p", "1440p", "1080p", "720p"]).includes(q));' +
    '  const usual = quals.find(q => parseInt(q, 10) <= 1080) || quals[0];' +
    '  const first = getStopSort();' +
    '  const want = first === "qual:desc" || first.startsWith("bitrate") ? quals[0] : usual;' +
    '  const dubOnly = Boolean(dubOnlyOnEl && dubOnlyOnEl.checked);' +
    '  const lang = !dubOnly && first === "dub:asc" ? "sub" : "dub";' +
    '  const bases = [...new Set((langOrder.length ? langOrder : ["en", "tr"]).map(c => c.split("_")[0]))].slice(0, 4);' +
    '  const each = bases.length > 2 ? 1 : 2;' +
    '  put([[...stopSels[0].options].some(o => o.value === want) ? want : "any", lang, "any", "any", 0, 2]);' +
    '  const label = (q) => (q === "2160p" ? "4K" : q);' +
    '  now.textContent = tf("stopAutoNow", { q: label(want), langs: bases.map(c => locLangName(c) + (c === "en" ? "" : " " + t(lang === "sub" ? "stopSub" : "stopDub").toLowerCase())).join(" + "), n: each, s: clamp(timeoutInp.value, 10, 34) / 2, u: label(usual) });' +
    '}' +
    'function getStopSort() { return String(getSortString() || "qual:desc").split(",")[0]; }' +
    'function getStopString() { if (stopMode !== "rule") return "time"; if (stopAutoOnEl.checked) return "auto"; const v = stopSels.map(s => s.value || "any"); const mbps = clamp(stopMbpsInp.value, 0, 100); return v.every(x => x === "any") && !mbps ? "time" : v.concat(mbps, clamp(stopCountInp.value, 1, 10)).join(","); }' +
    'const liveTvOnEl = document.getElementById("liveTvOn");' +
    'const liveTvOnAltEl = document.getElementById("liveTvOnAlt");' +
    'const ltvSettingsBodyEl = document.getElementById("ltvSettingsBody");' +
    'const ltvLangVisBox = document.getElementById("ltvLangVisBox");' +
    'const ktOnEl = document.getElementById("ktOn");' +
    'const ktOnAltEl = document.getElementById("ktOnAlt");' +
    'const ktSettingsBodyEl = document.getElementById("ktSettingsBody");' +
    'const ktPlatChipsEl = document.getElementById("ktPlatChips");' +
    'const ktLangVisBox = document.getElementById("ktLangVisBox");' +
    'const ktPlatInputs = [...document.querySelectorAll("input[data-ktplat]")];' +
    'const ktGroupsEl = document.getElementById("ktGroups");' +
    'const ktSearchEl = document.getElementById("ktSearch");' +
    'const ktSrcCountEl = document.getElementById("ktSrcCount");' +
    'const ktAllOnBtn = document.getElementById("ktAllOn");' +
    'const ktAllOffBtn = document.getElementById("ktAllOff");' +
    'const torOnEl = document.getElementById("torOn");' +
    'const torOnPanelEl = document.getElementById("torOnPanel");' +
    'const secTorSettingsEl = document.getElementById("sec-tor-settings");' +
    'const torSettingsBox = document.getElementById("torSettingsBox");' +
    'const torModeHint = document.getElementById("torModeHint");' +
    'const catLangModeHint = document.getElementById("catLangModeHint");' +
    'const trCatLangWrap = document.getElementById("trCatLangWrap");' +
    'const trCatLangSel = document.getElementById("trCatLangSel");' +
    'const trCatOnAltEl = document.getElementById("trCatOnAlt");' +
    'const rpdbKeyInp = document.getElementById("rpdbKeyInp");' +
    'const rpdbFreeBtn = document.getElementById("rpdbFreeBtn");' +
    'const rpdbClearBtn = document.getElementById("rpdbClearBtn");' +
    'const colLinkUrl = document.getElementById("colLinkUrl");' +
    'const colCopyBtn = document.getElementById("colCopyBtn");' +
    'const healthRefreshBtn = document.getElementById("healthRefreshBtn");' +
    'const noDvOnEl = document.getElementById("noDvOn");' +
    'const noHdrOnEl = document.getElementById("noHdrOn");' +
    'const noRemuxOnEl = document.getElementById("noRemuxOn");' +
    'const maxGbSel = document.getElementById("maxGbSel");' +
    'const torDebridTestBtn = document.getElementById("torDebridTestBtn");' +
    'const torDebridTestMsg = document.getElementById("torDebridTestMsg");' +
    'const dohMsg = document.getElementById("dohMsg");' +
    'const diagRunBtn = document.getElementById("diagRunBtn");' +
    'const diagTargetSel = document.getElementById("diagTargetSel");' +
    'const diagQueryInp = document.getElementById("diagQueryInp");' +
    'const diagMetaSum = document.getElementById("diagMetaSum");' +
    'const diagResultBox = document.getElementById("diagResultBox");' +
    'const diagGrid = document.getElementById("diagGrid");' +
    'const diagHints = document.getElementById("diagHints");' +
    'const mdbUrlInp = document.getElementById("mdbUrlInp");' +
    'const mdbNameInp = document.getElementById("mdbNameInp");' +
    'const mdbKeyInp = document.getElementById("mdbKeyInp");' +
    'const mdbAddBtn = document.getElementById("mdbAddBtn");' +
    'const mdbListEl = document.getElementById("mdbList");' +
    'const mdbMsgEl = document.getElementById("mdbMsg");' +
    'function cleanRpdbKey(v) { const s = String(v || "").trim(); return /^[A-Za-z0-9_-]{4,64}$/.test(s) ? s : ""; }' +
    'function fmtDurShort(sec) { const n = Math.max(1, Math.round(Number(sec) || 0)); return n >= 60 ? (Math.ceil(n / 60) + "m") : (n + "s"); }' +
    'function fmtMsShort(ms) { const n = Math.max(1, Math.round(Number(ms) || 0)); return n >= 1000 ? ((n / 1000).toFixed(1) + "s") : (n + "ms"); }' +
    'function makeHealthPill(st) {' +
    '  if (!st || !st.status || st.status === "idle") return null;' +
    '  const el = document.createElement("span");' +
    '  const cls = st.status === "fast" ? "is-fast" : (st.status === "ok" ? "is-ok" : (st.status === "slow" ? "is-slow" : (st.status === "cooldown" ? "is-cd" : "is-fail")));' +
    '  el.className = "src-hp " + cls;' +
    '  if (st.status === "cooldown" && st.cooldownSec > 0) el.textContent = tf("healthCd", { time: fmtDurShort(st.cooldownSec) });' +
    '  else if (st.status === "fail") el.textContent = st.avgMs > 0 ? (t("healthFail") + " · " + fmtMsShort(st.avgMs)) : t("healthFail");' +
    '  else if (st.avgMs > 0) el.textContent = fmtMsShort(st.avgMs);' +
    '  else el.textContent = t("healthSlow");' +
    '  const msTxt = st.avgMs > 0 ? (st.avgMs + " ms") : "-";' +
    '  el.title = tf("healthTooltip", { ms: msTxt, runs: Number(st.runs || 0), hits: Number(st.hits || 0), to: Number(st.timeouts || st.failures || 0) });' +
    '  return el;' +
    '}' +
    'async function loadProviderHealth(showSpin) {' +
    '  if (!showSpin && provHealthLastAt && (Date.now() - provHealthLastAt) < 15000) return;' +
    '  if (showSpin && healthRefreshBtn) healthRefreshBtn.disabled = true;' +
    '  try {' +
    '    const r = await apiFetch("/api/provider-health?t=" + Date.now(), { cache: "no-store" });' +
    '    if (r.ok) {' +
    '      const j = await r.json();' +
    '      if (j && j.ok) {' +
    '        provHealthLastAt = Date.now();' +
    '        provHealthMap = { providers: j.providers || {}, repos: j.repos || {}, torrents: j.torrents || {} };' +
    '        renderRepoGroups();' +
    '        renderTorSources();' +
    '      }' +
    '    }' +
    '  } catch (_e) {} finally {' +
    '    if (showSpin && healthRefreshBtn) healthRefreshBtn.disabled = false;' +
    '  }' +
    '}' +
    'if (healthRefreshBtn) healthRefreshBtn.addEventListener("click", () => { loadProviderHealth(true); });' +
    'const catVisGlobalWrapEl = document.getElementById("catVisGlobalWrap");' +
    'const catVisGlobalRowsEl = document.getElementById("catVisGlobalRows");' +
    'const catVisCountEl = document.getElementById("catVisCount");' +
    'const catVisAllOnBtn = document.getElementById("catVisAllOn");' +
    'const catVisAllOffBtn = document.getElementById("catVisAllOff");' +
    'const catMergeHint = document.getElementById("catMergeHint");' +
    'function syncTrCatHints(){ if (catLangModeHint) { const k = trCatLangMode === "all" ? "catLangAllHint" : (trCatLangMode === "custom" ? "catLangCustomHint" : "catLangSingleHint"); catLangModeHint.dataset.i18n = k; catLangModeHint.textContent = t(k); } if (trCatLangWrap) trCatLangWrap.classList.toggle("hidden", trCatLangMode !== "custom"); if (catMergeHint) { const k = trCatMerge ? "catMergeJoinHint" : "catMergeSepHint"; catMergeHint.dataset.i18n = k; catMergeHint.textContent = t(k); } }' +
    'function renderFailoverAutoUi() {' +
    '  if (failoverToHintEl) { const hk = failoverAuto ? "failoverAutoHint" : "failoverToHint"; failoverToHintEl.dataset.i18n = hk; failoverToHintEl.textContent = t(hk); }' +
    '  if (failoverStepper) failoverStepper.classList.toggle("is-auto", failoverAuto);' +
    '  if (!failoverAutoBar || !failoverAutoMsg) return;' +
    '  failoverAutoBar.classList.toggle("hidden", !failoverAuto || !failoverOnEl.checked);' +
    '  failoverAutoBar.classList.remove("is-ok", "is-err");' +
    '  if (!failoverAuto) return;' +
    '  if (netSpeedLoading) {' +
    '    failoverAutoMsg.textContent = t("failoverAutoMeasuring");' +
    '    if (failoverRetestBtn) failoverRetestBtn.disabled = true;' +
    '    return;' +
    '  }' +
    '  if (failoverRetestBtn) failoverRetestBtn.disabled = false;' +
    '  if (netSpeedState && netSpeedState.ok && Number.isFinite(netSpeedState.mbps)) {' +
    '    failoverAutoBar.classList.add("is-ok");' +
    '    const sec = Number.isFinite(netSpeedState.recommendedSec) ? netSpeedState.recommendedSec : 15;' +
    '    failoverInp.value = clamp(sec, 5, 45);' +
    '    failoverAutoMsg.textContent = tf("failoverAutoResult", { mbps: netSpeedState.mbps, rtt: netSpeedState.rttMs || 0, sec });' +
    '  } else if (netSpeedState && netSpeedState.ok === false) {' +
    '    failoverAutoBar.classList.add("is-err");' +
    '    failoverInp.value = 15;' +
    '    failoverAutoMsg.textContent = tf("failoverAutoFail", { sec: 15 });' +
    '  } else {' +
    '    failoverAutoMsg.textContent = t("failoverAutoMeasuring");' +
    '  }' +
    '}' +
    'async function fetchNetSpeed(force) {' +
    '  if (netSpeedLoading) return;' +
    '  if (!force && netSpeedState && netSpeedState.ok && Number.isFinite(netSpeedState.mbps)) { renderFailoverAutoUi(); return; }' +
    '  netSpeedLoading = true;' +
    '  renderFailoverAutoUi();' +
    '  try {' +
    '    const r = await apiFetch("/api/net-speed" + (force ? "?refresh=1" : ""), { cache: "no-store" });' +
    '    const j = await r.json();' +
    '    if (j && typeof j === "object") netSpeedState = j;' +
    '  } catch (_e) {' +
    '    netSpeedState = { ok: false, mbps: null, rttMs: null, recommendedSec: 15 };' +
    '  } finally {' +
    '    netSpeedLoading = false;' +
    '    renderFailoverAutoUi();' +
    '  }' +
    '}' +
    'const torGroupsEl = document.getElementById("torGroups");' +
    'const torSrcCountEl = document.getElementById("torSrcCount");' +
    'const torAllOnBtn = document.getElementById("torAllOn");' +
    'const torAllOffBtn = document.getElementById("torAllOff");' +
    'let offTorSet = new Set(OFF_TOR_INIT);' +
    'const ltvCatChipsEl = document.getElementById("ltvCatChips");' +
    'const ltvCatInputs = [...document.querySelectorAll("input[data-ltvcat]")];' +
    'const ltvGroupsEl = document.getElementById("ltvGroups");' +
    'const ltvSearchEl = document.getElementById("ltvSearch");' +
    'const ltvSrcCountEl = document.getElementById("ltvSrcCount");' +
    'const ltvAllOnBtn = document.getElementById("ltvAllOn");' +
    'const ltvAllOffBtn = document.getElementById("ltvAllOff");' +
    'const dubOnlyOnEl = document.getElementById("dubOnlyOn");' +
    'const trCatOnEl = document.getElementById("trCatOn");' +
    'const trCatChipsEl = document.getElementById("trCatChips");' +
    'const trCatInputs = [...document.querySelectorAll("input[data-trcat]")];' +
    'const mixOnEl = document.getElementById("mixOn");' +
    'const mixOnQuickEl = document.getElementById("mixOnQuick");' +
    'const mixSettingsBox = document.getElementById("mixSettingsBox");' +
    'const mixOnlyWrap = document.getElementById("mixOnlyWrap");' +
    'const mixOnlyOnEl = document.getElementById("mixOnlyOn");' +
    'const mixLimWrap = document.getElementById("mixLimWrap");' +
    'const mixBySel = document.getElementById("mixBySel");' +
    'const mixAudSel = document.getElementById("mixAudSel");' +
    'const mixLangChips = document.getElementById("mixLangChips");' +
    'const mixQualChips = document.getElementById("mixQualChips");' +
    'const mixSyncOnEl = document.getElementById("mixSyncOn");' +
    'const mixTorOnEl = document.getElementById("mixTorOn");' +
    'const mixP2pOnEl = document.getElementById("mixP2pOn");' +
    'const mixModeHint = document.getElementById("mixModeHint");' +
    'const mixSingleLangWarn = document.getElementById("mixSingleLangWarn");' +
    'const mixQuickSingleLangWarn = document.getElementById("mixQuickSingleLangWarn");' +
    'const qMapInputs = [...document.querySelectorAll("input[data-qmap]")];' +
    'function clamp(v, min, max) { const n = parseInt(v, 10); return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : min; }' +
    'function orderedLangs(ls, mode) {' +
    '  const a = ls.slice();' +
    '  if (mode === "catalog") a.sort((x, y) => CATALOG_ORDER.indexOf(x) - CATALOG_ORDER.indexOf(y));' +
    '  else if (mode === "code_asc") a.sort((x, y) => x.localeCompare(y));' +
    '  else if (mode === "code_desc") a.sort((x, y) => y.localeCompare(x));' +
  '  else if (mode === "name_asc") a.sort((x, y) => locLangName(x).localeCompare(locLangName(y), activeLocale()));' +
  '  else if (mode === "name_desc") a.sort((x, y) => locLangName(y).localeCompare(locLangName(x), activeLocale()));' +
    '  return a;' +
    '}' +
    'function syncLangOrder() {' +
    '  const checkedSet = new Set(inputs.filter(i => i.checked).map(i => i.value));' +
    '  langOrder = langOrder.filter(c => checkedSet.has(c));' +
    '  for (const c of checkedSet) {' +
    '    if (langOrder.includes(c)) continue;' +
    '    const origIdx = Array.isArray(savedLangOrder) ? savedLangOrder.indexOf(c) : -1;' +
    '    if (origIdx >= 0) {' +
    '      let insAt = langOrder.length;' +
    '      for (let i = 0; i < langOrder.length; i++) { const oi = savedLangOrder.indexOf(langOrder[i]); if (oi > origIdx) { insAt = i; break; } }' +
    '      langOrder.splice(insAt, 0, c);' +
    '    } else { langOrder.push(c); }' +
    '  }' +
    '}' +
    'function syncQuickChips(group, val) {' +
    '  document.querySelectorAll("[data-qgroup=" + group + "] .qchip").forEach(b => b.classList.toggle("is-active", String(b.dataset.val) === String(val)));' +
    '}' +
    'let toastAudioCtx = null;' +
    'let lastToastSoundAt = 0;' +
    'function playNotifSound(kind) {' +
    '  try {' +
    '    const nowMs = Date.now();' +
    '    if (nowMs - lastToastSoundAt < 220) return;' +
    '    lastToastSoundAt = nowMs;' +
    '    const AC = window.AudioContext || window.webkitAudioContext;' +
    '    if (!AC) return;' +
    '    if (!toastAudioCtx) toastAudioCtx = new AC();' +
    '    if (toastAudioCtx.state === "suspended" && toastAudioCtx.resume) toastAudioCtx.resume().catch(() => {});' +
    '    const t0 = toastAudioCtx.currentTime;' +
    '    const notes = kind === "err" ? [[311.13, 0, 0.11], [246.94, 0.08, 0.15]] : (kind === "ok" ? [[587.33, 0, 0.10], [880, 0.07, 0.14]] : [[659.25, 0, 0.12]]);' +
    '    notes.forEach(([freq, off, dur]) => {' +
    '      const osc = toastAudioCtx.createOscillator();' +
    '      const gain = toastAudioCtx.createGain();' +
    '      osc.type = kind === "err" ? "triangle" : "sine";' +
    '      osc.frequency.setValueAtTime(freq, t0 + off);' +
    '      gain.gain.setValueAtTime(0.0001, t0 + off);' +
    '      gain.gain.exponentialRampToValueAtTime(kind === "err" ? 0.055 : 0.05, t0 + off + 0.015);' +
    '      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + off + dur);' +
    '      osc.connect(gain); gain.connect(toastAudioCtx.destination);' +
    '      osc.start(t0 + off); osc.stop(t0 + off + dur + 0.02);' +
    '    });' +
    '  } catch (_e) {}' +
    '}' +
    'function attachSwipeDismiss(el, onDismiss, opts) {' +
    '  if (!el || typeof onDismiss !== "function") return;' +
    '  const allowUp = Boolean(opts && opts.allowUp);' +
    '  const ignoreSel = (opts && opts.ignoreSel) || "";' +
    '  let sx = 0, sy = 0, st = 0, dx = 0, dy = 0, axis = "", active = false, suppressed = false;' +
    '  const reset = () => { active = false; axis = ""; dx = 0; dy = 0; el.classList.remove("is-dragging"); el.style.transform = ""; el.style.opacity = ""; };' +
    '  el.addEventListener("touchstart", (e) => {' +
    '    if (!e.touches || e.touches.length !== 1) return;' +
    '    if (ignoreSel && e.target && e.target.closest && e.target.closest(ignoreSel)) return;' +
    '    const t0 = e.touches[0]; sx = t0.clientX; sy = t0.clientY; st = Date.now(); dx = 0; dy = 0; axis = ""; active = true;' +
    '  }, { passive: true });' +
    '  el.addEventListener("touchmove", (e) => {' +
    '    if (!active || !e.touches || e.touches.length !== 1) return;' +
    '    const t1 = e.touches[0]; dx = t1.clientX - sx; dy = t1.clientY - sy;' +
    '    if (!axis) {' +
    '      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;' +
    '      if (Math.abs(dx) > Math.abs(dy) * 1.15) axis = "x";' +
    '      else if (allowUp && dy < -8 && Math.abs(dy) > Math.abs(dx) * 1.2) axis = "y";' +
    '      else { active = false; return; }' +
    '      el.classList.add("is-dragging");' +
    '    }' +
    '    if (e.cancelable) e.preventDefault();' +
    '    if (axis === "x") {' +
    '      const w = Math.max(180, el.offsetWidth || 280);' +
    '      el.style.transform = "translateX(" + dx + "px)";' +
    '      el.style.opacity = String(Math.max(0.18, 1 - Math.abs(dx) / (w * 0.9)));' +
    '    } else if (axis === "y") {' +
    '      const cy = Math.min(0, dy);' +
    '      el.style.transform = "translateY(" + cy + "px)";' +
    '      el.style.opacity = String(Math.max(0.2, 1 - Math.abs(cy) / 110));' +
    '    }' +
    '  }, { passive: false });' +
    '  const finish = () => {' +
    '    if (!active) return;' +
    '    const dt = Math.max(1, Date.now() - st);' +
    '    const w = Math.max(180, el.offsetWidth || 280);' +
    '    if (axis === "x") {' +
    '      const vx = Math.abs(dx) / dt;' +
    '      if (Math.abs(dx) >= Math.min(84, w * 0.28) || (Math.abs(dx) >= 38 && vx >= 0.45)) {' +
    '        suppressed = true; setTimeout(() => { suppressed = false; }, 260);' +
    '        active = false; axis = ""; el.classList.remove("is-dragging");' +
    '        onDismiss(dx < 0 ? -Math.round(w * 1.15) : Math.round(w * 1.15), 0);' +
    '        return;' +
    '      }' +
    '    } else if (axis === "y") {' +
    '      const vy = Math.abs(dy) / dt;' +
    '      if (dy <= -36 || (dy <= -20 && vy >= 0.45)) {' +
    '        suppressed = true; setTimeout(() => { suppressed = false; }, 260);' +
    '        active = false; axis = ""; el.classList.remove("is-dragging");' +
    '        onDismiss(0, -Math.max(72, el.offsetHeight || 56));' +
    '        return;' +
    '      }' +
    '    }' +
    '    if (axis) { suppressed = true; setTimeout(() => { suppressed = false; }, 120); }' +
    '    reset();' +
    '  };' +
    '  el.addEventListener("touchend", finish, { passive: true });' +
    '  el.addEventListener("touchcancel", reset, { passive: true });' +
    '  if (opts && opts.suppressClick) el.addEventListener("click", (e) => { if (suppressed) { e.preventDefault(); e.stopPropagation(); } }, true);' +
    '}' +
    'let lastToastKey = ""; let lastToastAt = 0;' +
    'function showToast(msg, kind, ms) {' +
    '  const txt = String(msg || "").trim();' +
    '  if (!txt) return;' +
    '  const tone = kind === "err" ? "err" : (kind === "red" ? "red" : (kind === "ok" ? "ok" : "info"));' +
    '  const nowMs = Date.now();' +
    '  const key = tone + "|" + txt;' +
    '  if (key === lastToastKey && nowMs - lastToastAt < 650) return;' +
    '  lastToastKey = key; lastToastAt = nowMs;' +
    '  const host = document.getElementById("arcToasts");' +
    '  if (!host) return;' +
    '  const el = document.createElement("div");' +
    '  el.className = "arc-toast is-" + tone;' +
    '  el.setAttribute("role", tone === "err" ? "alert" : "status");' +
    '  const ico = (tone === "ok" || tone === "red") ? "<svg class=\\"arc-toast-ico\\" viewBox=\\"0 0 20 20\\" fill=\\"none\\" stroke=\\"currentColor\\" stroke-width=\\"1.9\\" stroke-linecap=\\"round\\" stroke-linejoin=\\"round\\" aria-hidden=\\"true\\"><circle cx=\\"10\\" cy=\\"10\\" r=\\"7.5\\"/><path d=\\"M6.8 10.2l2.1 2.1 4.3-4.5\\"/></svg>" : (tone === "err" ? "<svg class=\\"arc-toast-ico\\" viewBox=\\"0 0 20 20\\" fill=\\"none\\" stroke=\\"currentColor\\" stroke-width=\\"1.9\\" stroke-linecap=\\"round\\" stroke-linejoin=\\"round\\" aria-hidden=\\"true\\"><circle cx=\\"10\\" cy=\\"10\\" r=\\"7.5\\"/><path d=\\"M10 6.5v4.2M10 13.5h.01\\"/></svg>" : "<svg class=\\"arc-toast-ico\\" viewBox=\\"0 0 20 20\\" fill=\\"none\\" stroke=\\"currentColor\\" stroke-width=\\"1.9\\" stroke-linecap=\\"round\\" stroke-linejoin=\\"round\\" aria-hidden=\\"true\\"><circle cx=\\"10\\" cy=\\"10\\" r=\\"7.5\\"/><path d=\\"M10 9.2v4.3M10 6.6h.01\\"/></svg>");' +
    '  el.insertAdjacentHTML("beforeend", ico);' +
    '  const sp = document.createElement("span"); sp.className = "arc-toast-msg"; sp.textContent = txt;' +
    '  const clsBtn = document.createElement("button"); clsBtn.type = "button"; clsBtn.className = "arc-toast-x"; clsBtn.setAttribute("aria-label", "Close"); clsBtn.innerHTML = "&times;";' +
    '  el.append(sp, clsBtn);' +
    '  while (host.children.length >= 3) host.removeChild(host.firstChild);' +
    '  host.appendChild(el);' +
    '  let gone = false; let hideTimer = 0;' +
    '  const dismiss = (swipeX, swipeY) => { if (gone) return; gone = true; clearTimeout(hideTimer); el.classList.remove("is-show", "is-dragging"); el.classList.add("is-out"); if (swipeX) { el.style.transform = "translateX(" + swipeX + "px)"; el.style.opacity = "0"; } else if (swipeY) { el.style.transform = "translateY(" + swipeY + "px)"; el.style.opacity = "0"; } setTimeout(() => { if (el.parentNode) el.parentNode.removeChild(el); }, 180); };' +
    '  clsBtn.addEventListener("click", () => dismiss());' +
    '  attachSwipeDismiss(el, (dx, dy) => dismiss(dx, dy), { allowUp: true, ignoreSel: ".arc-toast-x" });' +
    '  requestAnimationFrame(() => el.classList.add("is-show"));' +
    '  const ttl = ms && ms > 0 ? ms : (tone === "err" ? 4200 : 3200);' +
    '  hideTimer = setTimeout(() => dismiss(), ttl);' +
    '  playNotifSound(tone === "red" ? "ok" : tone);' +
    '}' +
    'function setStatus(msg, ms, isErr) {' +
    '  clearTimeout(statusTimer);' +
    '  if (statusEl) { statusEl.textContent = ""; statusEl.classList.remove("is-err"); }' +
    '  if (msg) showToast(msg, isErr ? "err" : "ok", ms || 3200);' +
    '}' +
    'function saveUiPrefs() {' +
    '  try { localStorage.setItem(UI_PREFS_KEY, JSON.stringify({ installMode, linkMode, hostMode, lanIp: activeLanIp, uiLang: uiLangPref, theme: themePref })); } catch (_e) {}' +
    '}' +
    'let rerenderCustomLists = null;' +
    'function applyUiLang(pref, rerender) {' +
    '  uiLangPref = (pref && pref !== "auto" && hasI18nLang(pref)) ? pref : "auto";' +
    '  activeUiLang = uiLangPref === "auto" ? detectBrowserUiLang() : uiLangPref;' +
    '  const meta = UI_LANG_META[activeUiLang] || UI_LANG_META.en;' +
    '  document.documentElement.lang = (meta && meta.bcp47) || "en";' +
    '  document.documentElement.dir = (meta && meta.rtl) ? "rtl" : "ltr";' +
    '  if (uiLangSel) {' +
    '    uiLangSel.value = uiLangPref;' +
    '    const autoOpt = uiLangSel.querySelector("option[value=auto]");' +
    '    if (autoOpt) autoOpt.textContent = t("uiLangAuto");' +
    '  }' +
    '  document.querySelectorAll("[data-i18n]").forEach(el => { el.textContent = t(el.dataset.i18n); });' +
    '  document.querySelectorAll("[data-i18n-ph]").forEach(el => { el.placeholder = t(el.dataset.i18nPh); });' +
    '  document.querySelectorAll("[data-i18n-aria]").forEach(el => { const v = t(el.dataset.i18nAria); el.setAttribute("aria-label", v); if (el.hasAttribute("title")) el.setAttribute("title", v); });' +
    '  document.querySelectorAll("[data-badge-kind]").forEach(el => {' +
    '    const code = el.dataset.badgeCode || ""; const kind = el.dataset.badgeKind; const n = el.dataset.badgeN || "0"; const cs3 = el.dataset.badgeCs3 ? " + CS3" : "";' +
    '    const b = kind === "trhub" ? "CS3 + Nuvio" : kind === "enhub" ? ("10 " + t("badgeRepo") + cs3) : kind === "repos" ? (n + " " + t("badgeRepo") + cs3) : (t("badgeBuiltin") + cs3);' +
    '    el.textContent = code + " · " + b;' +
    '  });' +
    '  document.querySelectorAll("[data-lang-name]").forEach(el => { el.textContent = locLangName(el.dataset.langName); });' +
    '  if (typeof applyTheme === "function") applyTheme(themePref);' +
    '  if (rerender) { renderAll(false); if (lastBlItems !== null) renderBlacklist(lastBlItems); }' +
    '  const lsInp = document.getElementById("langSearch"); if (lsInp) lsInp.placeholder = tf("srcSearchPh", { name: t("secLangs") });' +
    '  if (typeof filterLangCards === "function") filterLangCards();' +
    '  if (typeof renderUpdateBar === "function") renderUpdateBar();' +
    '  if (typeof syncArcSelects === "function") syncArcSelects();' +
    '  if (typeof syncTelemetryUi === "function") syncTelemetryUi();' +
    '  if (typeof syncBugSubmitState === "function") syncBugSubmitState();' +
    '  if (typeof syncSuggestSubmitState === "function") syncSuggestSubmitState();' +
    '  if (typeof renderLanUi === "function") renderLanUi();' +
    '  if (typeof renderAutoStartUi === "function") renderAutoStartUi();' +
    '  if (typeof renderQrIfOpen === "function") renderQrIfOpen();' +
    '  if (typeof rerenderCustomLists === "function") rerenderCustomLists();' +
    '  if (typeof renderNotificationsUi === "function") renderNotificationsUi();' +
    '  if (typeof renderFailoverAutoUi === "function") renderFailoverAutoUi();' +
    '  if (typeof syncTrCatHints === "function") syncTrCatHints();' +
    '}' +
    'function getSortString() {' +
    '  const activeSort = sortState.filter(x => x.on);' +
    '  return (activeSort.length ? activeSort : sortState.slice(0, 1)).map(x => x.k + ":" + x.d).join(",");' +
    '}' +
    'function syncStopMode() {' +
    '  const byRule = stopMode === "rule";' +
    '  document.querySelectorAll(".seg button[data-stopmode]").forEach(b => { const on = b.dataset.stopmode === stopMode; b.classList.toggle("is-active", on); b.setAttribute("aria-pressed", String(on)); });' +
    '  document.getElementById("stopGrid").classList.toggle("hidden", !byRule);' +
    '  document.getElementById("stopGrid").disabled = stopAutoOnEl.checked;' +
    '  document.getElementById("stopAutoRow").classList.toggle("hidden", !byRule);' +
    '  [["stopHint", byRule ? "stopHintRule" : "stopHintTime"], ["timeoutLbl", byRule ? "stopMaxTime" : "stopTime"]].forEach(([id, key]) => { const el = document.getElementById(id); el.dataset.i18n = key; el.textContent = t(key); });' +
    '  syncQuickChips("timeoutSec", clamp(timeoutInp.value, 10, 34));' +
    '}' +
    'function syncControlStates() {' +
    '  syncStopMode();' +
    '  syncLangOrder();' +
    '  inputs.forEach(i => i.closest(".lang-item").classList.toggle("is-selected", i.checked));' +
    '  selCount.textContent = tf("selCount", { n: langOrder.length });' +
    '  const loBtn = document.getElementById("langOnlySel"); const loCnt = document.getElementById("langOnlySelCnt"); if (loCnt) loCnt.textContent = String(langOrder.length); if (loBtn) loBtn.classList.toggle("is-active", langOnlySelOn);' +
    '  if (typeof filterLangCards === "function") filterLangCards();' +
    '  const qPicked = qInputs.filter(i => i.checked).map(i => i.value);' +
    '  const qs = qPicked.length ? qPicked : ["2160p", "1440p", "1080p", "720p"];' +
    '  const qSet = new Set(qs);' +
    '  qInputs.forEach(i => i.closest(".qual-item").classList.toggle("is-selected", i.checked));' +
    '  qualCount.textContent = tf("qualCount", { n: qPicked.length });' +
    '  const allMode = qlimAllToggle.checked;' +
    '  qlimAllBox.classList.toggle("hidden", !allMode);' +
    '  qlimPerBox.classList.toggle("hidden", allMode);' +
    '  qMapInputs.forEach(inp => {' +
    '    const card = inp.closest(".qlim-card");' +
    '    if (card) card.classList.toggle("is-off", !qSet.has(inp.dataset.qmap));' +
    '  });' +
    '  syncQuickChips("qlimAll", clamp(qlimAllInp.value, 0, 50));' +
    '  syncQuickChips("hubLim", clamp(hubLimInp.value, 0, 200));' +
    '  if (torMinSeedInp) syncQuickChips("torMinSeed", clamp(torMinSeedInp.value, 0, 500));' +
    '  if (torDebridKeyWrap && torDebridSel) torDebridKeyWrap.classList.toggle("hidden", !torDebridSel.value);' +
    '  if (torOnEl) { const tOn = torOnEl.checked; if (torOnPanelEl && torOnPanelEl.checked !== tOn) torOnPanelEl.checked = tOn; if (secTorSettingsEl) secTorSettingsEl.classList.toggle("is-mix-off", !tOn); if (torSettingsBox) torSettingsBox.classList.toggle("hidden", !tOn); }' +
    '  if (trCatOnEl) { const cOn = trCatOnEl.checked; if (trCatOnAltEl && trCatOnAltEl.checked !== cOn) trCatOnAltEl.checked = cOn; if (trCatChipsEl) trCatChipsEl.classList.toggle("hidden", !cOn); }' +
    '  if (liveTvOnEl) { const lOn = liveTvOnEl.checked; if (liveTvOnAltEl && liveTvOnAltEl.checked !== lOn) liveTvOnAltEl.checked = lOn; if (ltvSettingsBodyEl) ltvSettingsBodyEl.classList.toggle("hidden", !lOn); }' +
    '  if (ktOnEl) { const kOn = ktOnEl.checked; if (ktOnAltEl && ktOnAltEl.checked !== kOn) ktOnAltEl.checked = kOn; if (ktSettingsBodyEl) ktSettingsBodyEl.classList.toggle("hidden", !kOn); }' +
    '  failoverBox.classList.toggle("hidden", !failoverOnEl.checked);' +
    '  syncQuickChips("failoverSec", failoverAuto ? "auto" : clamp(failoverInp.value, 5, 45));' +
    '  renderFailoverAutoUi();' +
    '  if (mixOnEl && mixSettingsBox) {' +
    '    const mOn = mixOnEl.checked;' +
    '    if (mixOnQuickEl && mixOnQuickEl.checked !== mOn) mixOnQuickEl.checked = mOn;' +
    '    const secMixEl = document.getElementById("sec-mix");' +
    '    if (secMixEl) secMixEl.classList.toggle("is-mix-off", !mOn);' +
    '    mixSettingsBox.classList.toggle("hidden", !mOn);' +
    '    if (mixOnlyWrap) mixOnlyWrap.classList.toggle("hidden", mixMode !== "mixhub");' +
    '    if (mixLimWrap) mixLimWrap.classList.toggle("hidden", mixMode !== "mixhub" && mixMode !== "both");' +
    '    if (mixLangChips) mixLangChips.classList.toggle("hidden", mixScope !== "custom");' +
    '    if (mixQualChips) mixQualChips.classList.toggle("hidden", mixQualScope !== "custom");' +
    '    document.querySelectorAll(".seg button[data-mixmode]").forEach(x => x.classList.toggle("is-active", x.dataset.mixmode === mixMode));' +
    '    document.querySelectorAll(".seg button[data-mixlim]").forEach(x => x.classList.toggle("is-active", Number(x.dataset.mixlim) === mixLim));' +
    '    document.querySelectorAll(".seg button[data-mixscope]").forEach(x => x.classList.toggle("is-active", x.dataset.mixscope === mixScope));' +
    '    document.querySelectorAll(".seg button[data-mixqualscope]").forEach(x => x.classList.toggle("is-active", x.dataset.mixqualscope === mixQualScope));' +
    '    if (mixModeHint) { const hk = mixMode === "both" ? "mixModeBothHint" : (mixMode === "mixhub" ? "mixModeMixHubHint" : "mixModeHubHint"); mixModeHint.dataset.i18n = hk; mixModeHint.textContent = t(hk); }' +
    '    renderMixLangChips();' +
    '    renderMixQualChips();' +
    '    syncMixLangWarnings();' +
    '  }' +
    '}' +
    'function isMixLangsTooFew(arr) {' +
    '  return mixMode !== "hub" ? arr.length < 2 : (arr.length < 2 && (arr.length === 0 || arr[0] === "en"));' +
    '}' +
    'function syncMixLangWarnings(notify) {' +
    '  const mOn = !!(mixOnEl && mixOnEl.checked);' +
    '  const rawLs = langOrder.length ? langOrder.slice() : ["en", "tr"];' +
    '  let effLangs = mixScope === "custom" ? [...mixLangsSet].filter(c => rawLs.includes(c)) : rawLs;' +
    '  if (mOn && mixScope === "custom" && isMixLangsTooFew(effLangs) && !isMixLangsTooFew(rawLs)) {' +
    '    mixScope = "all";' +
    '    effLangs = rawLs;' +
    '    if (mixLangChips) mixLangChips.classList.add("hidden");' +
    '    document.querySelectorAll(".seg button[data-mixscope]").forEach(x => x.classList.toggle("is-active", x.dataset.mixscope === mixScope));' +
    '  }' +
    '  const tooFew = mOn && isMixLangsTooFew(effLangs);' +
    '  if (mixSingleLangWarn) mixSingleLangWarn.classList.add("hidden");' +
    '  if (mixQuickSingleLangWarn) mixQuickSingleLangWarn.classList.add("hidden");' +
    '  if (tooFew) {' +
    '    if (mixOnEl) mixOnEl.checked = false;' +
    '    if (mixOnQuickEl) mixOnQuickEl.checked = false;' +
    '    const secMixEl = document.getElementById("sec-mix");' +
    '    if (secMixEl) secMixEl.classList.add("is-mix-off");' +
    '    if (mixSettingsBox) mixSettingsBox.classList.add("hidden");' +
    '    if (notify !== false && savedCfgSnapshot !== null) showToast(t("mixNeedTwoLangsWarn"), "err", 4800);' +
    '  }' +
    '}' +
    'function renderMixLangChips() {' +
    '  if (!mixLangChips) return;' +
    '  const rawLs = langOrder.length ? langOrder.slice() : ["en", "tr"];' +
    '  const ls = orderedLangs(rawLs, hubSortSel ? hubSortSel.value : "custom");' +
    '  const activeSet = new Set(ls);' +
    '  const minMix = mixMode !== "hub" ? Math.min(2, ls.length) : 1;' +
    '  for (const c of [...mixLangsSet]) if (!activeSet.has(c)) mixLangsSet.delete(c);' +
    '  if (mixScope === "custom" && mixLangsSet.size < minMix) {' +
    '    for (const c of ls) { if (mixLangsSet.size >= minMix) break; mixLangsSet.add(c); }' +
    '  }' +
    '  mixLangChips.innerHTML = "";' +
    '  ls.forEach(code => {' +
    '    const on = mixLangsSet.has(code);' +
    '    const ch = document.createElement("button");' +
    '    ch.type = "button";' +
    '    ch.className = "src-chip" + (on ? "" : " is-off");' +
    '    ch.textContent = code.toUpperCase() + " · " + locLangName(code);' +
    '    ch.addEventListener("click", () => {' +
    '      const minMixClick = mixMode !== "hub" ? Math.min(2, ls.length) : 1;' +
    '      if (mixLangsSet.has(code)) { if (mixLangsSet.size > minMixClick) mixLangsSet.delete(code); }' +
    '      else mixLangsSet.add(code);' +
    '      renderMixLangChips(); syncMixLangWarnings(); syncOutputUrl(true);' +
    '    });' +
    '    mixLangChips.appendChild(ch);' +
    '  });' +
    '}' +
    'const MIX_QUAL_OPTS = [["2160p","4K · 2160p"],["1440p","2K · 1440p"],["1080p","1080p"],["720p","720p"],["480p","480p"]];' +
    'function getOrderedMixQuals() { return MIX_QUAL_OPTS.map(x => x[0]).filter(q => mixQualsSet.has(q)); }' +
    'function renderMixQualChips() {' +
    '  if (!mixQualChips) return;' +
    '  if (mixQualScope === "custom" && mixQualsSet.size === 0) {' +
    '    const base = [...document.querySelectorAll("input[name=qual]:checked")].map(i => i.value);' +
    '    (base.length ? base : ["2160p", "1440p", "1080p", "720p"]).forEach(q => mixQualsSet.add(q));' +
    '  }' +
    '  mixQualChips.innerHTML = "";' +
    '  MIX_QUAL_OPTS.forEach(([q, lbl]) => {' +
    '    const on = mixQualsSet.has(q);' +
    '    const ch = document.createElement("button"); ch.type = "button"; ch.className = "src-chip" + (on ? "" : " is-off");' +
    '    ch.dataset.mixq = q; ch.textContent = lbl;' +
    '    ch.addEventListener("click", () => {' +
    '      if (mixQualsSet.has(q)) { if (mixQualsSet.size > 1) mixQualsSet.delete(q); }' +
    '      else mixQualsSet.add(q);' +
    '      renderMixQualChips(); syncOutputUrl(true);' +
    '    });' +
    '    mixQualChips.appendChild(ch);' +
    '  });' +
    '}' +
    'function renderSortList() {' +
    '  const ssort = getSortString();' +
    '  const SORT_META = getSortMeta();' +
    '  document.querySelectorAll("#sortPresets .qchip").forEach(b => b.classList.toggle("is-active", b.dataset.sp === ssort));' +
    '  sortOrderList.innerHTML = "";' +
    '  let ordNo = 0;' +
    '  sortState.forEach((item, idx) => {' +
    '    const meta = SORT_META[item.k];' +
    '    const ch = document.createElement("div"); ch.className = "s-chip" + (item.on ? "" : " is-off"); ch.draggable = true;' +
    '    ch.addEventListener("dragstart", () => { sDragFrom = idx; ch.classList.add("is-drag"); });' +
    '    ch.addEventListener("dragend", () => { sDragFrom = -1; ch.classList.remove("is-drag"); document.querySelectorAll(".s-chip.is-over").forEach(x => x.classList.remove("is-over")); });' +
    '    ch.addEventListener("dragover", e => { e.preventDefault(); if (sDragFrom >= 0 && sDragFrom !== idx) ch.classList.add("is-over"); });' +
    '    ch.addEventListener("dragleave", () => ch.classList.remove("is-over"));' +
    '    ch.addEventListener("drop", e => { e.preventDefault(); ch.classList.remove("is-over"); if (sDragFrom >= 0 && sDragFrom !== idx) { const [mv] = sortState.splice(sDragFrom, 1); sortState.splice(idx, 0, mv); sDragFrom = -1; renderSortList(); syncOutputUrl(true); } });' +
    '    const left = document.createElement("div"); left.className = "s-left";' +
    '    const grip = document.createElement("span"); grip.className = "s-grip"; grip.setAttribute("aria-hidden", "true"); grip.innerHTML = "<svg viewBox=\x270 0 12 16\x27 width=\x2711\x27 height=\x2714\x27 fill=\x27currentColor\x27><circle cx=\x273.5\x27 cy=\x273\x27 r=\x271.2\x27/><circle cx=\x278.5\x27 cy=\x273\x27 r=\x271.2\x27/><circle cx=\x273.5\x27 cy=\x278\x27 r=\x271.2\x27/><circle cx=\x278.5\x27 cy=\x278\x27 r=\x271.2\x27/><circle cx=\x273.5\x27 cy=\x2713\x27 r=\x271.2\x27/><circle cx=\x278.5\x27 cy=\x2713\x27 r=\x271.2\x27/></svg>";' +
    '    const num = document.createElement("span"); num.className = "s-rank"; num.textContent = item.on ? String(++ordNo) : "–";' +
    '    const lbl = document.createElement("span"); lbl.className = "s-name"; lbl.textContent = meta.name;' +
    '    left.append(grip, num, lbl);' +
    '    const right = document.createElement("div"); right.className = "s-right";' +
    '    const bDir = document.createElement("button"); bDir.type = "button"; bDir.className = "s-dir"; bDir.title = t("sortDirTitle"); bDir.textContent = item.d === "asc" ? meta.asc : meta.desc;' +
    '    bDir.addEventListener("click", () => { item.d = item.d === "asc" ? "desc" : "asc"; item.on = true; renderSortList(); syncOutputUrl(true); });' +
    '    const mvWrap = document.createElement("div"); mvWrap.className = "s-move";' +
    '    const bL = document.createElement("button"); bL.type = "button"; bL.className = "mv-btn"; bL.textContent = "\u2191"; bL.disabled = idx === 0;' +
    '    bL.addEventListener("click", () => { if (idx > 0) { [sortState[idx-1], sortState[idx]] = [sortState[idx], sortState[idx-1]]; renderSortList(); syncOutputUrl(true); } });' +
    '    const bR = document.createElement("button"); bR.type = "button"; bR.className = "mv-btn"; bR.textContent = "\u2193"; bR.disabled = idx === sortState.length - 1;' +
    '    bR.addEventListener("click", () => { if (idx < sortState.length - 1) { [sortState[idx+1], sortState[idx]] = [sortState[idx], sortState[idx+1]]; renderSortList(); syncOutputUrl(true); } });' +
    '    mvWrap.append(bL, bR);' +
    '    const bOn = document.createElement("button"); bOn.type = "button"; bOn.className = "s-on"; bOn.title = item.on ? t("sortOffTitle") : t("sortOnTitle"); bOn.textContent = "✓";' +
    '    bOn.addEventListener("click", () => { item.on = !item.on; renderSortList(); syncOutputUrl(true); });' +
    '    right.append(bDir, mvWrap, bOn);' +
    '    ch.append(left, right);' +
    '    sortOrderList.appendChild(ch);' +
    '  });' +
    '}' +
    'function renderLiveTvGroups() {' +
    '  if (!ltvGroupsEl) return;' +
    '  ltvGroupsEl.innerHTML = "";' +
    '  const ltvOn = !liveTvOnEl || liveTvOnEl.checked;' +
    '  if (!ltvOn) {' +
    '    if (ltvSrcCountEl) ltvSrcCountEl.textContent = "0";' +
    '    const note = document.createElement("div"); note.className = "lim-hint"; note.textContent = t("ltvSourcesHintOff");' +
    '    ltvGroupsEl.appendChild(note);' +
    '    return;' +
    '  }' +
    '  const ls = langOrder.length ? langOrder.slice() : ["en", "tr"];' +
    '  const dispLangs = orderedLangs(ls, hubSortSel.value);' +
    '  const byLang = (LIVETV_INDEX && LIVETV_INDEX.byLang) || {};' +
    '  const plCounts = (LIVETV_INDEX && LIVETV_INDEX.playlistCounts) || {};' +
    '  const LTV_CAT_KEYS = { National: "ltvCatNational", News: "ltvCatNews", Sports: "ltvCatSports", Documentary: "ltvCatDoc", Kids: "ltvCatKids", Music: "ltvCatMusic", Cinema: "ltvCatCinema", Entertainment: "ltvCatEnt", General: "ltvCatGeneral", Business: "ltvCatBusiness", Education: "ltvCatEducation" };' +
    '  const locLtvCat = (cat) => { const k = LTV_CAT_KEYS[cat]; return k ? t(k) : String(cat || ""); };' +
    '  const q = ltvSearchEl ? String(ltvSearchEl.value || "").trim().toLowerCase() : "";' +
    '  let totalCh = 0, activeCh = 0;' +
    '  dispLangs.forEach(code => {' +
    '    const allChs = Array.isArray(byLang[code]) ? byLang[code] : [];' +
    '    const chs = q ? allChs.filter(c => String(c.name || "").toLowerCase().includes(q) || String(c.category || "").toLowerCase().includes(q) || locLtvCat(c.category).toLowerCase().includes(q) || code.includes(q)) : allChs;' +
    '    const hasPl = Boolean(plCounts[code]);' +
    '    if (q ? !chs.length : (!allChs.length && !hasPl)) return;' +
    '    const langDisabled = offLtvSet.has(code);' +
    '    const gOn = langDisabled ? 0 : chs.filter(c => !offLtvSet.has(c.key)).length;' +
    '    totalCh += chs.length; activeCh += gOn;' +
    '    const grpOpen = Boolean(q || openLtvGroups[code]);' +
    '    const grp = document.createElement("div"); grp.className = "repo-group" + (grpOpen ? " is-open" : "");' +
    '    const gh = document.createElement("div"); gh.className = "repo-ghead";' +
    '    const gt = document.createElement("button"); gt.type = "button"; gt.className = "repo-gtog"; gt.setAttribute("aria-expanded", String(grpOpen));' +
    '    const chev = document.createElement("span"); chev.className = "repo-chev"; chev.setAttribute("aria-hidden", "true"); chev.innerHTML = "<svg viewBox=\\"0 0 12 12\\" width=\\"11\\" height=\\"11\\" fill=\\"none\\" stroke=\\"currentColor\\" stroke-width=\\"2\\" stroke-linecap=\\"square\\"><polyline points=\\"4,2 8,6 4,10\\"/></svg>";' +
    '    const flagSp = document.createElement("span"); flagSp.className = "flag";' +
    '    if (Object.prototype.hasOwnProperty.call(FLAG_SVGS, code)) flagSp.innerHTML = FLAG_SVGS[code];' +
    '    const titleTxt = document.createElement("span"); titleTxt.className = "repo-gtog-txt"; titleTxt.textContent = code.toUpperCase() + " " + t("liveTvTitle") + " · " + locLangName(code);' +
    '    gt.append(chev, flagSp, titleTxt);' +
    '    const ga = document.createElement("span"); ga.className = "repo-gact";' +
    '    const gc = document.createElement("span"); gc.className = "count";' +
    '    gc.textContent = (chs.length ? tf("ltvCuratedCount", { on: gOn, total: chs.length }) : "") + (hasPl ? (chs.length ? " " : "") + t("ltvPlaylistTag") : "");' +
    '    const gBtn = document.createElement("button"); gBtn.type = "button"; gBtn.className = "link-btn"; gBtn.textContent = langDisabled ? t("allOn") : t("allOff");' +
    '    gBtn.addEventListener("click", (e) => { e.stopPropagation(); if (langDisabled) { offLtvSet.delete(code); offCatSet.delete("lanettirr_tv_" + code); allChs.forEach(c => offLtvSet.delete(c.key)); } else { offLtvSet.add(code); } renderLiveTvGroups(); renderCatLangQuickChips(); renderCatalogVis(); syncOutputUrl(true); });' +
    '    gh.addEventListener("click", (e) => { if (e.target && e.target.closest && e.target.closest(".repo-gact button")) return; if (openLtvGroups[code]) delete openLtvGroups[code]; else openLtvGroups[code] = true; renderLiveTvGroups(); });' +
    '    ga.append(gc, gBtn); gh.append(gt, ga); grp.appendChild(gh);' +
    '    if (grpOpen) {' +
    '      const dw = document.createElement("div"); dw.className = "src-drawer"; ' +
    '      const chips = document.createElement("div"); chips.className = "src-chips";' +
    '      chs.forEach(c => {' +
    '        const isOff = langDisabled || offLtvSet.has(c.key);' +
    '        const btn = document.createElement("button"); btn.type = "button"; btn.className = "src-chip" + (isOff ? " is-off" : ""); btn.setAttribute("aria-pressed", String(!isOff));' +
    '        const nm = document.createElement("span"); nm.textContent = c.name;' +
    '        const sub = document.createElement("span"); sub.className = "src-chip-sub"; sub.textContent = locLtvCat(c.category);' +
    '        btn.append(nm, sub);' +
    '        btn.addEventListener("click", () => { if (langDisabled) { offLtvSet.delete(code); allChs.forEach(x => { if (x.key !== c.key) offLtvSet.add(x.key); }); } else if (offLtvSet.has(c.key)) { offLtvSet.delete(c.key); } else { offLtvSet.add(c.key); } renderLiveTvGroups(); syncOutputUrl(true); });' +
    '        chips.appendChild(btn);' +
    '      });' +
    '      dw.appendChild(chips); grp.appendChild(dw);' +
    '    }' +
    '    ltvGroupsEl.appendChild(grp);' +
    '  });' +
    '  if (ltvSrcCountEl) ltvSrcCountEl.textContent = tf("grpActive", { on: activeCh, total: totalCh });' +
    '}' +
    'function setKtPlatChecked(plat, val) {' +
    '  const inp = ktPlatInputs.find(i => i.dataset.ktplat === plat);' +
    '  if (inp) { inp.checked = Boolean(val); const lb = inp.closest(".trcat-chip"); if (lb) lb.classList.toggle("is-on", inp.checked); }' +
    '}' +
    'function isKtPlatChecked(plat) {' +
    '  const inp = ktPlatInputs.find(i => i.dataset.ktplat === plat);' +
    '  return !inp || inp.checked;' +
    '}' +
    'function fmtKtViewers(n) { const v = Number(n) || 0; return v >= 1000 ? (v / 1000).toFixed(v >= 10000 ? 0 : 1) + "K" : String(v); }' +
    'async function loadKtChannels(force) {' +
    '  const ls = langOrder.length ? langOrder.slice() : ["en", "tr"];' +
    '  const reqList = ktAllOn ? ls.concat(["all"]) : ls.slice();' +
    '  const reqKey = reqList.join(",");' +
    '  if (!force && (ktLoading || (ktLoadedKey === reqKey && Object.keys(ktByLang).length))) return;' +
    '  ktLoading = true;' +
    '  ktLoadedKey = reqKey;' +
    '  renderKtGroups();' +
    '  try {' +
    '    const r = await apiFetch("/api/kick-twitch-channels?langs=" + encodeURIComponent(reqKey));' +
    '    const j = await r.json();' +
    '    if (r.ok && j && j.ok && j.byLang) ktByLang = Object.assign({}, ktByLang, j.byLang);' +
    '  } catch (_e) {}' +
    '  ktLoading = false;' +
    '  renderKtGroups();' +
    '}' +
    'function renderKtGroups() {' +
    '  if (!ktGroupsEl) return;' +
    '  ktGroupsEl.innerHTML = "";' +
    '  const ktOnVal = !ktOnEl || ktOnEl.checked;' +
    '  if (!ktOnVal) {' +
    '    if (ktSrcCountEl) ktSrcCountEl.textContent = "0";' +
    '    const note = document.createElement("div"); note.className = "lim-hint"; note.textContent = t("ktSourcesHintOff");' +
    '    ktGroupsEl.appendChild(note);' +
    '    return;' +
    '  }' +
    '  const ls = langOrder.length ? langOrder.slice() : ["en", "tr"];' +
    '  const dispLangs = orderedLangs(ls, hubSortSel.value);' +
    '  const ktListLangs = ktAllOn ? dispLangs.concat(["all"]) : dispLangs.slice();' +
    '  const hasAnyLoaded = ktListLangs.some(c => Array.isArray(ktByLang[c]));' +
    '  if (!hasAnyLoaded && ktLoading) {' +
    '    if (ktSrcCountEl) ktSrcCountEl.textContent = "...";' +
    '    const note = document.createElement("div"); note.className = "lim-hint"; note.textContent = t("ktLoading");' +
    '    ktGroupsEl.appendChild(note);' +
    '    return;' +
    '  }' +
    '  const q = ktSearchEl ? String(ktSearchEl.value || "").trim().toLowerCase() : "";' +
    '  let totalCh = 0, activeCh = 0, totalLive = 0;' +
    '  ktListLangs.forEach(code => {' +
    '    const rawChs = Array.isArray(ktByLang[code]) ? ktByLang[code] : [];' +
    '    const allChs = rawChs.filter(c => isKtPlatChecked(c.platform));' +
    '    const chs = q ? allChs.filter(c => String(c.name || "").toLowerCase().includes(q) || String(c.platform || "").toLowerCase().includes(q) || String(c.game || "").toLowerCase().includes(q) || code.includes(q)) : allChs;' +
    '    if (q && !chs.length) return;' +
    '    const langKey = "kt_" + code;' +
    '    const langDisabled = offLtvSet.has(langKey);' +
    '    const gLive = chs.length;' +
    '    const gOn = langDisabled ? 0 : chs.filter(c => !offLtvSet.has(c.key)).length;' +
    '    totalCh += chs.length; activeCh += gOn; totalLive += gLive;' +
    '    const grpOpen = Boolean(q || openKtGroups[code]);' +
    '    const grp = document.createElement("div"); grp.className = "repo-group" + (grpOpen ? " is-open" : "");' +
    '    const gh = document.createElement("div"); gh.className = "repo-ghead";' +
    '    const gt = document.createElement("button"); gt.type = "button"; gt.className = "repo-gtog"; gt.setAttribute("aria-expanded", String(grpOpen));' +
    '    const chev = document.createElement("span"); chev.className = "repo-chev"; chev.setAttribute("aria-hidden", "true"); chev.innerHTML = "<svg viewBox=\\"0 0 12 12\\" width=\\"11\\" height=\\"11\\" fill=\\"none\\" stroke=\\"currentColor\\" stroke-width=\\"2\\" stroke-linecap=\\"square\\"><polyline points=\\"4,2 8,6 4,10\\"/></svg>";' +
    '    const flagSp = document.createElement("span"); flagSp.className = "flag";' +
    '    if (code === "all") { flagSp.innerHTML = ' + safeScriptJson('<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a13 13 0 0 1 0 18M12 3a13 13 0 0 0 0 18"/></svg>') + '; } else if (Object.prototype.hasOwnProperty.call(FLAG_SVGS, code)) { flagSp.innerHTML = FLAG_SVGS[code]; }' +
    '    const titleTxt = document.createElement("span"); titleTxt.className = "repo-gtog-txt"; titleTxt.textContent = code === "all" ? ("Kick & Twitch · " + t("ktLangAll")) : (code.toUpperCase() + " Kick & Twitch · " + locLangName(code));' +
    '    gt.append(chev, flagSp, titleTxt);' +
    '    const ga = document.createElement("span"); ga.className = "repo-gact";' +
    '    const gc = document.createElement("span"); gc.className = "count";' +
    '    gc.textContent = tf("ktLiveCount", { live: gLive, on: gOn, total: chs.length });' +
    '    const gBtn = document.createElement("button"); gBtn.type = "button"; gBtn.className = "link-btn"; gBtn.textContent = langDisabled ? t("allOn") : t("allOff");' +
    '    gBtn.addEventListener("click", (e) => { e.stopPropagation(); if (langDisabled) { offLtvSet.delete(langKey); offCatSet.delete("lanettirr_tv_kt_" + code); allChs.forEach(c => offLtvSet.delete(c.key)); } else { offLtvSet.add(langKey); } renderKtGroups(); renderCatLangQuickChips(); renderCatalogVis(); renderPreview(); syncOutputUrl(true); });' +
    '    gh.addEventListener("click", (e) => { if (e.target && e.target.closest && e.target.closest(".repo-gact button")) return; if (openKtGroups[code]) delete openKtGroups[code]; else openKtGroups[code] = true; renderKtGroups(); });' +
    '    ga.append(gc, gBtn); gh.append(gt, ga); grp.appendChild(gh);' +
    '    if (grpOpen) {' +
    '      const dw = document.createElement("div"); dw.className = "src-drawer"; ' +
    '      const chips = document.createElement("div"); chips.className = "src-chips";' +
    '      if (!chs.length) {' +
    '        const empty = document.createElement("div"); empty.className = "lim-hint"; empty.textContent = t("ktEmpty"); dw.appendChild(empty);' +
    '      } else {' +
    '        chs.forEach(c => {' +
    '          const isOff = langDisabled || offLtvSet.has(c.key);' +
    '          const btn = document.createElement("button"); btn.type = "button"; btn.className = "src-chip" + (isOff ? " is-off" : ""); btn.setAttribute("aria-pressed", String(!isOff));' +
    '          const nm = document.createElement("span"); nm.textContent = c.name;' +
    '          const sub = document.createElement("span"); sub.className = "src-chip-sub";' +
    '          sub.classList.add(c.platform === "Kick" ? "is-kick" : "is-twitch");' +
    '          sub.textContent = c.platform + (c.viewers ? (" · " + fmtKtViewers(c.viewers)) : "");' +
    '          btn.append(nm, sub);' +
    '          btn.addEventListener("click", () => { if (langDisabled) { offLtvSet.delete(langKey); allChs.forEach(x => { if (x.key !== c.key) offLtvSet.add(x.key); else offLtvSet.delete(x.key); }); } else if (offLtvSet.has(c.key)) { offLtvSet.delete(c.key); } else { offLtvSet.add(c.key); } renderKtGroups(); syncOutputUrl(true); });' +
    '          chips.appendChild(btn);' +
    '        });' +
    '        dw.appendChild(chips);' +
    '      }' +
    '      grp.appendChild(dw);' +
    '    }' +
    '    ktGroupsEl.appendChild(grp);' +
    '  });' +
    '  if (ktSrcCountEl) ktSrcCountEl.textContent = totalCh ? tf("ktLiveCount", { live: totalLive, on: activeCh, total: totalCh }) : "0";' +
    '}' +
    'function setTorSrcChecked(id, val) { if (val) offTorSet.delete(id); else offTorSet.add(id); }' +
    'function isTorSrcChecked(id) { return !offTorSet.has(id); }' +
    'const TOR_ISO_FULL = { tr:"turkish", ru:"russian", de:"german", es:"spanish", fr:"french", it:"italian", pt:"portuguese", ja:"japanese", ko:"korean", zh:"chinese", hi:"hindi", pl:"polish", nl:"dutch", ar:"arabic", uk:"ukrainian" };' +
    'const TOR_ISO_MT = new Set(["tr","en","de","es","fr","it","pt","ru","ja","ko","ar","hi","pl","nl"]);' +
    'const TOR_ISO_PF = { tr:"tr", en:"en", es:"es-es", de:"de", fr:"fr", it:"it", pt:"pt", ru:"ru", ja:"ja", ko:"ko", nl:"nl" };' +
    'function getEffectiveTorDefaults(s) {' +
    '  const base = {};' +
    '  if (s && s.defaults) { for (const [k, v] of Object.entries(s.defaults)) base[k] = Array.isArray(v) ? v.slice() : v; }' +
    '  const ls = (langOrder.length ? langOrder : ["tr", "en"]).map(l => String(l || "").toLowerCase().split(/[-_]/)[0]);' +
    '  const qSet = new Set(qInputs.filter(i => i.checked).map(i => i.value.toLowerCase()));' +
    '  if (!qSet.size) ["2160p","1440p","1080p","720p","480p"].forEach(q => qSet.add(q));' +
    '  const qlAll = (qlimAllToggle && qlimAllToggle.checked && qlimAllInp) ? clamp(qlimAllInp.value, 0, 50) : 0;' +
    '  const topRule = Array.isArray(sortState) && sortState[0] ? sortState[0] : null;' +
    '  const fullLangs = [...new Set(ls.map(l => TOR_ISO_FULL[l]).filter(Boolean))];' +
    '  if (s.id === "torrentio" || s.id === "torrentsdb") {' +
    '    if (fullLangs.length) base.language = fullLangs;' +
    '    const ex = new Set(base.qualityfilter || []);' +
    '    if (!qSet.has("2160p")) ex.add("4k"); if (!qSet.has("1080p")) ex.add("1080p"); if (!qSet.has("720p")) ex.add("720p"); if (!qSet.has("480p")) ex.add("480p");' +
    '    base.qualityfilter = [...ex];' +
    '    if (qlAll > 0) base.limit = qlAll;' +
    '    if (topRule && (topRule.k === "size" || topRule.k === "br")) base.sort = "qualitysize";' +
    '  } else if (s.id === "meteor") {' +
    '    const ml = [...new Set(ls.filter(l => TOR_ISO_MT.has(l)))];' +
    '    if (ml.length) base.preferredLangs = ml;' +
    '    const mRes = [["2160p","4k"],["1080p","1080p"],["720p","720p"],["480p","480p"]].filter(([k]) => qSet.has(k)).map(([,v]) => v);' +
    '    if (mRes.length && mRes.length < 4) base.resolutions = mRes;' +
    '    if (qlAll > 0) base.maxPerResolution = qlAll;' +
    '    if (topRule && (topRule.k === "size" || topRule.k === "br")) base.sortOrder = "size";' +
    '    else if (topRule && topRule.k === "lang") base.sortOrder = "language";' +
    '  } else if (s.id === "peerflix") {' +
    '    const pl = [...new Set(ls.map(l => TOR_ISO_PF[l]).filter(Boolean))];' +
    '    if (pl.length) base.language = pl;' +
    '    const ex = new Set(base.qualityfilter || []);' +
    '    if (!qSet.has("2160p")) { ex.add("remux4k"); ex.add("4k"); ex.add("micro4k"); }' +
    '    if (!qSet.has("1080p")) { ex.add("remux1080p"); ex.add("1080p"); ex.add("micro1080p"); }' +
    '    if (!qSet.has("720p")) { ex.add("remux720p"); ex.add("720p"); ex.add("micro720p"); }' +
    '    if (!qSet.has("480p")) ex.add("480p");' +
    '    base.qualityfilter = [...ex];' +
    '    if (qlAll > 0) base.limitpq = qlAll;' +
    '    if (topRule && (topRule.k === "size" || topRule.k === "br")) base.sort = topRule.d === "asc" ? "size-asc" : "size-desc";' +
    '    else if (topRule && topRule.k === "qual" && topRule.d === "asc") base.sort = "quality-asc";' +
    '  } else if (s.id === "supreme") {' +
    '    const sRes = [["2160p","4k"],["1080p","1080p"],["720p","720p"],["480p","480p"]].filter(([k]) => qSet.has(k)).map(([,v]) => v);' +
    '    if (sRes.length) base.qualityFilter = sRes;' +
    '    if (topRule && (topRule.k === "size" || topRule.k === "br")) base.sortOrder = "bitrate_desc";' +
    '  } else if (s.id === "knaben") {' +
    '    if (topRule && (topRule.k === "size" || topRule.k === "br")) { base.order_by = "bytes"; base.order_direction = topRule.d === "asc" ? "asc" : "desc"; }' +
    '  } else if (s.id === "yts") {' +
    '    const yq = ["2160p","1080p","720p"].filter(q => qSet.has(q));' +
    '    if (yq.length === 1) base.quality = yq[0];' +
    '  }' +
    '  return base;' +
    '}' +
    'function renderTorSources() {' +
    '  if (!torGroupsEl) return;' +
    '  const prevScroll = torGroupsEl.scrollTop;' +
    '  if (typeof openArcSelect !== "undefined" && openArcSelect && torGroupsEl.contains(openArcSelect.wrap)) closeArcSelect(openArcSelect, false);' +
    '  torGroupsEl.innerHTML = "";' +
    '  if (typeof arcSelectApi !== "undefined" && Array.isArray(arcSelectApi)) { for (let i = arcSelectApi.length - 1; i >= 0; i--) { if (!arcSelectApi[i].wrap.isConnected) arcSelectApi.splice(i, 1); } }' +
    '  const torOnVal = Boolean(torOnEl && torOnEl.checked);' +
    '  if (!torOnVal) {' +
    '    torGroupsEl.classList.remove("has-open");' +
    '    if (torSrcCountEl) torSrcCountEl.textContent = "0";' +
    '    const note = document.createElement("div"); note.className = "lim-hint"; note.textContent = t("torSourcesHintOff");' +
    '    torGroupsEl.appendChild(note);' +
    '    return;' +
    '  }' +
    '  if (!window._openTorSubs) window._openTorSubs = {};' +
    '  const hasAnyOpen = TOR_SOURCES.some(s => Boolean(openTorOv[s.id]));' +
    '  torGroupsEl.classList.toggle("has-open", hasAnyOpen);' +
    '  let onCnt = 0;' +
    '  const saveOv = (sid, mutator) => {' +
    '    const cur = Object.assign({}, torOvState[sid] || {});' +
    '    mutator(cur);' +
    '    if (Object.keys(cur).length) torOvState[sid] = cur; else delete torOvState[sid];' +
    '    renderTorSources(); syncOutputUrl(true);' +
    '  };' +
    '  TOR_SOURCES.forEach(s => {' +
    '    const isOn = isTorSrcChecked(s.id);' +
    '    if (isOn) onCnt++;' +
    '    const ov = (torOvState && torOvState[s.id]) || {};' +
    '    const effDef = getEffectiveTorDefaults(s);' +
    '    const eff = Object.assign({}, effDef, ov);' +
    '    const hasOv = Object.keys(ov).length > 0;' +
    '    const isOpen = Boolean(openTorOv[s.id]);' +
    '    const grp = document.createElement("div"); grp.className = "tor-card" + (isOpen ? " is-open" : "") + (isOn ? "" : " is-off");' +
    '    const gh = document.createElement("div"); gh.className = "tor-head";' +
    '    const gm = document.createElement("div"); gm.className = "tor-head-main";' +
    '    const sw = document.createElement("span"); sw.className = "switch-wrap tor-sw";' +
    '    const swInp = document.createElement("input"); swInp.type = "checkbox"; swInp.className = "sr"; swInp.checked = isOn;' +
    '    const swTrk = document.createElement("span"); swTrk.className = "switch-track"; swTrk.innerHTML = "<span class=\\"switch-thumb\\"></span>";' +
    '    sw.append(swInp, swTrk);' +
    '    sw.addEventListener("click", (e) => { e.stopPropagation(); setTorSrcChecked(s.id, !isOn); renderTorSources(); syncOutputUrl(true); });' +
    '    const topRow = document.createElement("div"); topRow.className = "tor-head-top";' +
    '    const titleTxt = document.createElement("span"); titleTxt.className = "tor-name"; titleTxt.textContent = s.name; titleTxt.title = s.name;' +
    '    gm.append(sw, titleTxt);' +
    '    const tagsRow = document.createElement("div"); tagsRow.className = "tor-tags";' +
    '    const kindTag = document.createElement("span"); kindTag.className = "tor-kind"; kindTag.textContent = s.kind || "Torrent";' +
    '    tagsRow.appendChild(kindTag);' +
    '    if (hasOv) { const ovTag = document.createElement("span"); ovTag.className = "tor-ov-pill"; ovTag.textContent = t("torOvBadge"); tagsRow.appendChild(ovTag); }' +
    '    else { const aTag = document.createElement("span"); aTag.className = "tor-auto-pill"; aTag.textContent = "Oto · Lanettirr"; tagsRow.appendChild(aTag); }' +
    '    const torSt = (provHealthMap && provHealthMap.torrents) ? provHealthMap.torrents[s.id] : null;' +
    '    const torHp = makeHealthPill(torSt);' +
    '    if (torHp) tagsRow.appendChild(torHp);' +
    '    const ovBtn = document.createElement("button"); ovBtn.type = "button"; ovBtn.className = "tor-ov-btn" + (isOpen ? " is-open" : "") + (hasOv ? " has-ov" : "");' +
    '    ovBtn.insertAdjacentHTML("beforeend", "<svg class=\\"tor-ov-ico\\" width=\\"13\\" height=\\"13\\" viewBox=\\"0 0 16 16\\" fill=\\"none\\" stroke=\\"currentColor\\" stroke-width=\\"1.6\\" stroke-linecap=\\"round\\" aria-hidden=\\"true\\"><path d=\\"M2.5 4.5h7M12.5 4.5h1M2.5 11.5h1M6.5 11.5h7\\"/><circle cx=\\"11\\" cy=\\"4.5\\" r=\\"1.5\\"/><circle cx=\\"5\\" cy=\\"11.5\\" r=\\"1.5\\"/></svg>");' +
    '    const ovLbl = document.createElement("span"); ovLbl.textContent = t("torOvBtn");' +
    '    ovBtn.appendChild(ovLbl);' +
    '    ovBtn.insertAdjacentHTML("beforeend", "<svg class=\\"tor-ov-chev\\" width=\\"12\\" height=\\"12\\" viewBox=\\"0 0 16 16\\" fill=\\"none\\" stroke=\\"currentColor\\" stroke-width=\\"1.8\\" stroke-linecap=\\"round\\" stroke-linejoin=\\"round\\" aria-hidden=\\"true\\"><path d=\\"M4 6l4 4 4-4\\"/></svg>");' +
    '    ovBtn.addEventListener("click", (e) => { e.stopPropagation(); if (openTorOv[s.id]) delete openTorOv[s.id]; else openTorOv[s.id] = true; renderTorSources(); });' +
    '    gh.addEventListener("click", (e) => { if (e.target && e.target.closest && (e.target.closest(".tor-ov-btn") || e.target.closest(".switch-wrap"))) return; if (openTorOv[s.id]) delete openTorOv[s.id]; else openTorOv[s.id] = true; renderTorSources(); });' +
    '    topRow.append(gm, ovBtn); gh.append(topRow, tagsRow); grp.appendChild(gh);' +
    '    if (isOpen) {' +
    '      const dw = document.createElement("div"); dw.className = "tor-drawer";' +
    '      if (s.desc || hasOv) {' +
    '        const top = document.createElement("div"); top.className = "tor-drawer-top";' +
    '        if (s.desc) { const dsc = document.createElement("div"); dsc.className = "tor-desc"; dsc.textContent = s.desc; top.appendChild(dsc); }' +
    '        if (hasOv) { const rst = document.createElement("button"); rst.type = "button"; rst.className = "tor-reset-btn"; rst.textContent = t("torOvReset"); rst.addEventListener("click", () => { delete torOvState[s.id]; renderTorSources(); syncOutputUrl(true); }); top.appendChild(rst); }' +
    '        dw.appendChild(top);' +
    '      }' +
    '      const fields = Array.isArray(s.nativeFields) ? s.nativeFields : [];' +
    '      const inlineFields = fields.filter(f => f.t === "select" || f.t === "num" || f.t === "text");' +
    '      if (inlineFields.length) {' +
    '        const row = document.createElement("div"); row.className = "tor-fields";' +
    '        inlineFields.forEach(f => {' +
    '          const lb = document.createElement("label"); lb.className = "tor-field";' +
    '          const sp = document.createElement("span"); sp.className = "tor-field-lbl"; sp.textContent = f.l;' +
    '          if (f.t === "select") {' +
    '            const sel = document.createElement("select"); sel.className = "tor-sel"; sel.id = "torNf_" + s.id + "_" + f.k;' +
    '            const defVal = (effDef[f.k] !== undefined && effDef[f.k] !== null) ? String(effDef[f.k]) : String(f.def || "");' +
    '            const curVal = (eff[f.k] !== undefined && eff[f.k] !== null) ? String(eff[f.k]) : defVal;' +
    '            f.opts.forEach(([val, lbl]) => { const o = document.createElement("option"); o.value = val; o.textContent = lbl; if (curVal === val) o.selected = true; sel.appendChild(o); });' +
    '            sel.addEventListener("change", () => saveOv(s.id, cur => { if (sel.value === defVal) delete cur[f.k]; else cur[f.k] = sel.value; }));' +
    '            lb.append(sp, sel);' +
    '            if (typeof mountArcSelect === "function" && typeof arcSelectApi !== "undefined" && Array.isArray(arcSelectApi)) mountArcSelect(sel, { full: false, minWidth: 146 });' +
    '          } else if (f.t === "num") {' +
    '            const inp = document.createElement("input"); inp.type = "number"; inp.className = "tor-num-inp";' +
    '            if (f.min !== undefined) inp.min = String(f.min); if (f.max !== undefined) inp.max = String(f.max);' +
    '            const defNum = (effDef[f.k] !== undefined && effDef[f.k] !== null && effDef[f.k] !== "") ? String(effDef[f.k]) : "";' +
    '            const curNum = (eff[f.k] !== undefined && eff[f.k] !== null && eff[f.k] !== "") ? String(eff[f.k]) : "";' +
    '            inp.placeholder = f.ph || ""; inp.value = curNum;' +
    '            inp.addEventListener("change", () => saveOv(s.id, cur => { if (inp.value === "" || inp.value === defNum) delete cur[f.k]; else cur[f.k] = clamp(inp.value, f.min != null ? f.min : 0, f.max != null ? f.max : 9999); }));' +
    '            lb.append(sp, inp);' +
    '          } else {' +
    '            const inp = document.createElement("input"); inp.type = "text"; inp.className = "tor-txt-inp";' +
    '            inp.placeholder = f.ph || ""; inp.value = eff[f.k] || "";' +
    '            inp.addEventListener("change", () => saveOv(s.id, cur => { const v = inp.value.trim(); if (!v) delete cur[f.k]; else cur[f.k] = v; }));' +
    '            lb.append(sp, inp);' +
    '          }' +
    '          row.appendChild(lb);' +
    '        });' +
    '        dw.appendChild(row);' +
    '      }' +
    '      fields.filter(f => f.t === "chips").forEach(f => {' +
    '        const allVals = f.opts.map(o => o[0]);' +
    '        const defVals = Array.isArray(effDef[f.k]) ? effDef[f.k] : (f.mode === "allOn" ? (Array.isArray(f.def) ? f.def : allVals) : (Array.isArray(f.def) ? f.def : []));' +
    '        const curArr = Array.isArray(ov[f.k]) ? ov[f.k] : defVals;' +
    '        const curSet = new Set(curArr);' +
    '        const buildChipGrid = () => {' +
    '          const qRow = document.createElement("div"); qRow.className = "tor-qchips";' +
    '          f.opts.forEach(([val, lbl]) => {' +
    '            const active = curSet.has(val);' +
    '            const btn = document.createElement("button"); btn.type = "button";' +
    '            btn.className = "tor-qchip" + (active ? (f.mode === "excl" ? " is-excl" : " is-on") : "");' +
    '            btn.textContent = lbl;' +
    '            btn.addEventListener("click", () => saveOv(s.id, cur => {' +
    '              const base = Array.isArray(cur[f.k]) ? cur[f.k] : defVals;' +
    '              const ns = new Set(base);' +
    '              if (ns.has(val)) ns.delete(val); else ns.add(val);' +
    '              const next = [...ns];' +
    '              const sameAsDef = next.length === defVals.length && defVals.every(x => next.includes(x));' +
    '              if (sameAsDef || (f.mode === "allOn" && next.length === 0)) delete cur[f.k]; else cur[f.k] = next;' +
    '            }));' +
    '            qRow.appendChild(btn);' +
    '          });' +
    '          return qRow;' +
    '        };' +
    '        if (f.collapse) {' +
    '          const subKey = s.id + ":" + f.k;' +
    '          const det = document.createElement("details"); det.className = "tor-sub"; det.open = Boolean(window._openTorSubs[subKey]);' +
    '          det.addEventListener("toggle", () => { if (det.open) window._openTorSubs[subKey] = true; else delete window._openTorSubs[subKey]; });' +
    '          const sum = document.createElement("summary"); sum.className = "tor-sub-head";' +
    '          const sTitle = document.createElement("span"); sTitle.textContent = f.l;' +
    '          const sMeta = document.createElement("span"); sMeta.className = "tor-sub-meta"; sMeta.textContent = curSet.size + " / " + f.opts.length;' +
    '          sum.append(sTitle, sMeta);' +
    '          const body = document.createElement("div"); body.className = "tor-sub-body";' +
    '          const acts = document.createElement("div"); acts.className = "tor-sub-acts";' +
    '          const bAll = document.createElement("button"); bAll.type = "button"; bAll.className = "link-btn"; bAll.textContent = t("allOn"); bAll.addEventListener("click", () => saveOv(s.id, cur => { delete cur[f.k]; }));' +
    '          const bOne = document.createElement("button"); bOne.type = "button"; bOne.className = "link-btn"; bOne.textContent = "Sadece 1. Açık"; bOne.addEventListener("click", () => saveOv(s.id, cur => { cur[f.k] = [f.opts[0][0]]; }));' +
    '          acts.append(bAll, bOne);' +
    '          body.append(acts, buildChipGrid());' +
    '          det.append(sum, body); dw.appendChild(det);' +
    '        } else {' +
    '          const qWrap = document.createElement("div"); qWrap.className = "tor-quals-row";' +
    '          const qLbl = document.createElement("span"); qLbl.className = "tor-field-lbl"; qLbl.textContent = f.l;' +
    '          qWrap.append(qLbl, buildChipGrid()); dw.appendChild(qWrap);' +
    '        }' +
    '      });' +
    '      fields.filter(f => f.t === "debrid").forEach(f => {' +
    '        const subKey = s.id + ":debrid";' +
    '        const det = document.createElement("details"); det.className = "tor-sub"; det.open = Boolean(window._openTorSubs[subKey] || ov.debrid);' +
    '        det.addEventListener("toggle", () => { if (det.open) window._openTorSubs[subKey] = true; else delete window._openTorSubs[subKey]; });' +
    '        const sum = document.createElement("summary"); sum.className = "tor-sub-head";' +
    '        const sTitle = document.createElement("span"); sTitle.textContent = f.l;' +
    '        const curProv = f.providers.find(p => p[0] === (ov.debrid || ""));' +
    '        const sMeta = document.createElement("span"); sMeta.className = "tor-sub-meta"; sMeta.textContent = curProv ? curProv[1] : "Yok (P2P)";' +
    '        sum.append(sTitle, sMeta);' +
    '        const body = document.createElement("div"); body.className = "tor-sub-body";' +
    '        const dRow = document.createElement("div"); dRow.className = "tor-fields";' +
    '        const pLb = document.createElement("label"); pLb.className = "tor-field";' +
    '        const pSp = document.createElement("span"); pSp.className = "tor-field-lbl"; pSp.textContent = "Sağlayıcı";' +
    '        const pSel = document.createElement("select"); pSel.className = "tor-sel"; pSel.id = "torDeb_" + s.id;' +
    '        f.providers.forEach(([val, lbl]) => { const o = document.createElement("option"); o.value = val; o.textContent = lbl; if ((ov.debrid || "") === val) o.selected = true; pSel.appendChild(o); });' +
    '        pSel.addEventListener("change", () => saveOv(s.id, cur => { if (!pSel.value) { delete cur.debrid; delete cur.debridKey; delete cur.debridoptions; delete cur.cachedOnly; } else cur.debrid = pSel.value; }));' +
    '        pLb.append(pSp, pSel);' +
    '        if (typeof mountArcSelect === "function" && typeof arcSelectApi !== "undefined" && Array.isArray(arcSelectApi)) mountArcSelect(pSel, { full: false, minWidth: 152 });' +
    '        dRow.appendChild(pLb);' +
    '        if (ov.debrid) {' +
    '          const kLb = document.createElement("label"); kLb.className = "tor-field";' +
    '          const kSp = document.createElement("span"); kSp.className = "tor-field-lbl"; kSp.textContent = ov.debrid === "putio" ? "ClientID@Token" : "API Key";' +
    '          const kIn = document.createElement("input"); kIn.type = "password"; kIn.className = "tor-txt-inp is-wide"; kIn.placeholder = "API anahtarını gir..."; kIn.value = ov.debridKey || "";' +
    '          kIn.addEventListener("change", () => saveOv(s.id, cur => { const v = kIn.value.trim(); if (!v) delete cur.debridKey; else cur.debridKey = v; }));' +
    '          kLb.append(kSp, kIn); dRow.appendChild(kLb);' +
    '        }' +
    '        body.appendChild(dRow);' +
    '        if (ov.debrid && f.opts && f.opts.length) {' +
    '          const oRow = document.createElement("div"); oRow.className = "tor-qchips";' +
    '          const dSet = new Set(Array.isArray(ov.debridoptions) ? ov.debridoptions : []);' +
    '          f.opts.forEach(([val, lbl]) => {' +
    '            const btn = document.createElement("button"); btn.type = "button"; btn.className = "tor-qchip" + (dSet.has(val) ? " is-on" : ""); btn.textContent = lbl;' +
    '            btn.addEventListener("click", () => saveOv(s.id, cur => { const ns = new Set(Array.isArray(cur.debridoptions) ? cur.debridoptions : []); if (ns.has(val)) ns.delete(val); else ns.add(val); if (ns.size) cur.debridoptions = [...ns]; else delete cur.debridoptions; }));' +
    '            oRow.appendChild(btn);' +
    '          });' +
    '          body.appendChild(oRow);' +
    '        }' +
    '        if (ov.debrid && f.cachedToggle) {' +
    '          const oRow = document.createElement("div"); oRow.className = "tor-qchips";' +
    '          const btn = document.createElement("button"); btn.type = "button"; btn.className = "tor-qchip" + (ov.cachedOnly ? " is-on" : ""); btn.textContent = "Sadece Önbellekli (Cached Only)";' +
    '          btn.addEventListener("click", () => saveOv(s.id, cur => { if (cur.cachedOnly) delete cur.cachedOnly; else cur.cachedOnly = true; }));' +
    '          oRow.appendChild(btn); body.appendChild(oRow);' +
    '        }' +
    '        det.append(sum, body); dw.appendChild(det);' +
    '      });' +
    '      grp.appendChild(dw);' +
    '    }' +
    '    torGroupsEl.appendChild(grp);' +
    '  });' +
    '  if (torSrcCountEl) torSrcCountEl.textContent = tf("grpActive", { on: onCnt, total: TOR_SOURCES.length });' +
    '  torGroupsEl.scrollTop = prevScroll;' +
    '}' +
    'function renderRepoGroups() {' +
    '  const ls = langOrder.length ? langOrder.slice() : ["en", "tr"];' +
    '  const hsort = hubSortSel.value;' +
    '  const dispLangs = orderedLangs(ls, hsort);' +
    '  repoGroups.innerHTML = "";' +
    '  let totalR = 0, activeR = 0;' +
    '  dispLangs.forEach(code => {' +
    '    const list = REPOS_BY_LANG[code] || [];' +
    '    if (!list.length) return;' +
    '    const grpOpen = Boolean(openRepoGroups[code]);' +
    '    const grp = document.createElement("div"); grp.className = "repo-group" + (grpOpen ? " is-open" : "");' +
    '    const gOn = list.filter(r => !disabledRepos.has(r.id)).length;' +
    '    totalR += list.length; activeR += gOn;' +
    '    const gh = document.createElement("div"); gh.className = "repo-ghead";' +
    '    const gt = document.createElement("button"); gt.type = "button"; gt.className = "repo-gtog"; gt.setAttribute("aria-expanded", String(grpOpen));' +
    '    const chev = document.createElement("span"); chev.className = "repo-chev"; chev.setAttribute("aria-hidden", "true"); chev.innerHTML = "<svg viewBox=\\"0 0 12 12\\" width=\\"11\\" height=\\"11\\" fill=\\"none\\" stroke=\\"currentColor\\" stroke-width=\\"2\\" stroke-linecap=\\"square\\"><polyline points=\\"4,2 8,6 4,10\\"/></svg>";' +
    '    const flagSp = document.createElement("span"); flagSp.className = "flag";' +
    '    if (Object.prototype.hasOwnProperty.call(FLAG_SVGS, code)) flagSp.innerHTML = FLAG_SVGS[code];' +
    '    const titleTxt = document.createElement("span"); titleTxt.className = "repo-gtog-txt"; titleTxt.textContent = code.toUpperCase() + " Hub · " + locLangName(code);' +
    '    gt.append(chev, flagSp, titleTxt);' +
    '    const ga = document.createElement("span"); ga.className = "repo-gact";' +
    '    const gc = document.createElement("span"); gc.className = "count"; gc.textContent = tf("grpActive", { on: gOn, total: list.length });' +
    '    const gBtn = document.createElement("button"); gBtn.type = "button"; gBtn.className = "link-btn"; gBtn.textContent = gOn === list.length ? t("grpClose") : t("grpOpenAll");' +
    '    gBtn.addEventListener("click", (e) => { e.stopPropagation(); if (gOn === list.length) list.forEach(r => disabledRepos.add(r.id)); else list.forEach(r => disabledRepos.delete(r.id)); renderRepoGroups(); syncOutputUrl(true); });' +
    '    gh.addEventListener("click", (e) => { if (e.target && e.target.closest && e.target.closest(".repo-gact button")) return; if (openRepoGroups[code]) { delete openRepoGroups[code]; delete openDrawers[code]; } else { openRepoGroups[code] = true; } renderRepoGroups(); });' +
    '    ga.append(gc, gBtn); gh.append(gt, ga); grp.appendChild(gh);' +
    '    if (!grpOpen) { repoGroups.appendChild(grp); return; }' +
    '    const grid = document.createElement("div"); grid.className = "repo-grid";' +
    '    const drawerHost = document.createElement("div");' +
    '    async function renderDrawer(code, r) {' +
    '      const dk = code + "|" + r.id;' +
    '      drawerHost.innerHTML = "";' +
    '      if (openDrawers[code] !== r.id) return;' +
    '      const dw = document.createElement("div"); dw.className = "src-drawer";' +
    '      drawerHost.appendChild(dw);' +
    '      if (!srcCache[dk]) {' +
    '        const loadingSp = document.createElement("span"); loadingSp.className = "count"; loadingSp.textContent = t("srcLoading"); dw.appendChild(loadingSp);' +
    '        if (!srcPending[dk]) {' +
    '          srcPending[dk] = apiFetch("/api/repo-sources?lang=" + encodeURIComponent(code) + "&repo=" + encodeURIComponent(r.id))' +
    '            .then(res => res.ok ? res.json() : Promise.reject(new Error("HTTP " + res.status)))' +
    '            .then(j => { const arr = Array.isArray(j.sources) ? j.sources : []; srcCache[dk] = arr; arr.forEach(it => { if (!provLangMap[it.id]) provLangMap[it.id] = new Set(); provLangMap[it.id].add(code); }); return arr; })' +
    '            .catch(() => { srcCache[dk] = []; return []; })' +
    '            .finally(() => { delete srcPending[dk]; });' +
    '        }' +
    '        await srcPending[dk];' +
    '        if (!drawerHost.isConnected || openDrawers[code] !== r.id) return;' +
    '      }' +
    '      const items = srcCache[dk] || [];' +
    '      dw.innerHTML = "";' +
    '      const bar = document.createElement("div"); bar.className = "src-bar";' +
    '      const barTop = document.createElement("div"); barTop.className = "src-bar-top";' +
    '      const titleSp = document.createElement("span"); titleSp.className = "count";' +
    '      const rDispName = locRepoName(r);' +
    '      const srch = document.createElement("input"); srch.type = "text"; srch.className = "src-search"; srch.placeholder = tf("srcSearchPh", { name: rDispName });' +
    '      const actSp = document.createElement("span"); actSp.className = "repo-gact";' +
    '      const bOn = document.createElement("button"); bOn.type = "button"; bOn.className = "link-btn"; bOn.textContent = t("srcAllOn");' +
    '      const bOff = document.createElement("button"); bOff.type = "button"; bOff.className = "link-btn"; bOff.textContent = t("srcAllOff");' +
    '      const bCls = document.createElement("button"); bCls.type = "button"; bCls.className = "link-btn"; bCls.textContent = t("srcClose");' +
    '      actSp.append(bOn, bOff, bCls);' +
    '      barTop.append(titleSp, actSp);' +
    '      bar.append(barTop, srch);' +
    '      const chips = document.createElement("div"); chips.className = "src-chips";' +
    '      dw.append(bar, chips);' +
    '      function drawChips() {' +
    '        const altProvId = (pid) => pid.startsWith("tr_nuvio:") ? ("tr_cs3:" + pid.slice(9)) : (pid.startsWith("tr_cs3:") ? ("tr_nuvio:" + pid.slice(7)) : "");' +
    '        const isProvOff = (pid) => { const alt = altProvId(pid); return disabledProvs.has(pid) || Boolean(alt && disabledProvs.has(alt)); };' +
    '        const q = srch.value.trim().toLowerCase();' +
    '        const activeCnt = items.filter(it => !isProvOff(it.id)).length;' +
    '        titleSp.textContent = tf("srcActiveCnt", { name: rDispName, on: activeCnt, total: items.length });' +
    '        chips.innerHTML = "";' +
    '        const shown = q ? items.filter(it => it.name.toLowerCase().includes(q)) : items;' +
    '        if (!shown.length) { const emptySp = document.createElement("span"); emptySp.className = "count"; emptySp.textContent = t("srcEmpty"); chips.appendChild(emptySp); return; }' +
    '        const frag = document.createDocumentFragment();' +
    '        shown.forEach(it => {' +
    '          const off = isProvOff(it.id);' +
    '          const ch = document.createElement("button"); ch.type = "button"; ch.className = "src-chip" + (off ? " is-off" : "");' +
    '          const lblSp = document.createElement("span"); lblSp.textContent = it.name; ch.appendChild(lblSp);' +
    '          const pSt = (provHealthMap && provHealthMap.providers) ? provHealthMap.providers[it.id] : null;' +
    '          const pHp = makeHealthPill(pSt);' +
    '          if (pHp) ch.appendChild(pHp);' +
    '          ch.addEventListener("click", () => { const alt = altProvId(it.id); if (isProvOff(it.id)) { disabledProvs.delete(it.id); if (alt) disabledProvs.delete(alt); } else { disabledProvs.add(it.id); } drawChips(); syncOutputUrl(true); });' +
    '          frag.appendChild(ch);' +
    '        });' +
    '        chips.appendChild(frag);' +
    '      }' +
    '      let srchTimer = null;' +
    '      srch.addEventListener("input", () => { clearTimeout(srchTimer); srchTimer = setTimeout(drawChips, 100); });' +
    '      bOn.addEventListener("click", () => { items.forEach(it => { disabledProvs.delete(it.id); const alt = it.id.startsWith("tr_nuvio:") ? ("tr_cs3:" + it.id.slice(9)) : (it.id.startsWith("tr_cs3:") ? ("tr_nuvio:" + it.id.slice(7)) : ""); if (alt) disabledProvs.delete(alt); }); drawChips(); syncOutputUrl(true); });' +
    '      bOff.addEventListener("click", () => { items.forEach(it => disabledProvs.add(it.id)); drawChips(); syncOutputUrl(true); });' +
    '      bCls.addEventListener("click", () => { delete openDrawers[code]; drawerHost.innerHTML = ""; renderRepoGroups(); syncOutputUrl(true); });' +
    '      drawChips();' +
    '    }' +
    '    list.forEach(r => {' +
    '      const isOff = disabledRepos.has(r.id);' +
    '      const isOpen = openDrawers[code] === r.id;' +
    '      const wrap = document.createElement("div"); wrap.className = "repo-wrap" + (isOff ? " is-off" : "") + (isOpen ? " is-expanded" : "");' +
    '      const btn = document.createElement("button"); btn.type = "button"; btn.className = "repo-card" + (isOff ? " is-off" : "");' +
    '      btn.setAttribute("aria-pressed", String(!isOff));' +
    '      const meta = document.createElement("span"); meta.className = "repo-meta";' +
    '      const rn = document.createElement("span"); rn.className = "repo-name"; rn.textContent = locRepoName(r);' +
    '      const rs = document.createElement("span"); rs.className = "repo-sub repo-sub-row";' +
    '      const rsTxt = document.createElement("span"); rsTxt.textContent = locRepoSub(r); rs.appendChild(rsTxt);' +
    '      const rSt = (provHealthMap && provHealthMap.repos) ? provHealthMap.repos[r.id] : null;' +
    '      if (rSt && rSt.measured > 0) {' +
    '        if (rSt.avgMs > 0) {' +
    '          const rPill = document.createElement("span");' +
    '          const rCls = rSt.avgMs <= 1200 ? "is-fast" : (rSt.avgMs >= 3500 ? "is-slow" : "is-ok");' +
    '          rPill.className = "src-hp " + rCls; rPill.textContent = fmtMsShort(rSt.avgMs); rs.appendChild(rPill);' +
    '        }' +
    '        if (rSt.cooldown > 0) {' +
    '          const cdPill = document.createElement("span"); cdPill.className = "src-hp is-cd"; cdPill.textContent = tf("healthRepoCd", { n: rSt.cooldown }); rs.appendChild(cdPill);' +
    '        }' +
    '      }' +
    '      meta.append(rn, rs);' +
    '      btn.append(meta);' +
    '      btn.addEventListener("click", () => { if (disabledRepos.has(r.id)) disabledRepos.delete(r.id); else disabledRepos.add(r.id); renderRepoGroups(); syncOutputUrl(true); });' +
    '      const foot = document.createElement("div"); foot.className = "repo-foot";' +
    '      const exp = document.createElement("button"); exp.type = "button"; exp.className = "repo-exp";' +
    '      exp.textContent = (isOpen ? t("srcHide") : (r.count ? tf("srcCount", { n: r.count }) : t("srcShow")));' +
    '      exp.addEventListener("click", () => { const opening = openDrawers[code] !== r.id; if (!opening) delete openDrawers[code]; else openDrawers[code] = r.id; renderRepoGroups(); if (opening) requestAnimationFrame(() => { const dw = repoGroups.querySelector(".src-drawer"); if (dw && dw.scrollIntoView) dw.scrollIntoView({ behavior: "smooth", block: "center" }); }); });' +
    '      foot.appendChild(exp);' +
    '      wrap.append(btn, foot);' +
    '      grid.appendChild(wrap);' +
    '      if (isOpen) renderDrawer(code, r);' +
    '    });' +
    '    grp.append(grid, drawerHost); repoGroups.appendChild(grp);' +
    '  });' +
    '  repoCount.textContent = tf("repoCount", { on: activeR, total: totalR });' +
    '}' +
    'function renderHubOrder() {' +
    '  const ls = langOrder.length ? langOrder.slice() : ["en", "tr"];' +
    '  const hsort = hubSortSel.value;' +
    '  const dispLangs = orderedLangs(ls, hsort);' +
    '  document.querySelectorAll("[data-ord]").forEach(el => {' +
    '    const idx = dispLangs.indexOf(el.dataset.ord);' +
    '    const showNum = hsort === "custom" && langOrder.includes(el.dataset.ord) && idx >= 0;' +
    '    el.textContent = showNum ? String(idx + 1) : "";' +
    '    el.classList.toggle("hidden", !showNum);' +
    '  });' +
    '  hubOrderBox.classList.toggle("hidden", hsort !== "custom");' +
    '  if (hsort === "custom") {' +
    '    hubOrderList.innerHTML = "";' +
    '    ls.forEach((code, idx) => {' +
    '      const chip = document.createElement("span");' +
    '      chip.className = "h-chip";' +
    '      chip.draggable = ls.length > 1;' +
    '      chip.addEventListener("dragstart", () => { dragFrom = idx; chip.classList.add("is-drag"); });' +
    '      chip.addEventListener("dragend", () => { dragFrom = -1; chip.classList.remove("is-drag"); document.querySelectorAll(".h-chip.is-over").forEach(x => x.classList.remove("is-over")); });' +
    '      chip.addEventListener("dragover", e => { e.preventDefault(); if (dragFrom >= 0 && dragFrom !== idx) chip.classList.add("is-over"); });' +
    '      chip.addEventListener("dragleave", () => chip.classList.remove("is-over"));' +
    '      chip.addEventListener("drop", e => { e.preventDefault(); chip.classList.remove("is-over"); if (dragFrom >= 0 && dragFrom !== idx) { const arr = ls.slice(); const [mv] = arr.splice(dragFrom, 1); arr.splice(idx, 0, mv); langOrder = arr; dragFrom = -1; renderRepoGroups(); renderHubOrder(); renderPreview(); syncOutputUrl(true); } });' +
    "      const bL = document.createElement(\"button\"); bL.type = \"button\"; bL.className = \"mv-btn\"; bL.innerHTML = \"<svg viewBox='0 0 16 16' fill='none' stroke='currentColor' stroke-width='1.8' stroke-linecap='round' stroke-linejoin='round' aria-hidden='true'><path d='M10 3.5L5.5 8 10 12.5'/></svg>\"; bL.title = t(\"moveLeft\"); bL.setAttribute(\"aria-label\", t(\"moveLeft\")); bL.disabled = idx === 0;" +
    '      bL.addEventListener("click", () => { if (idx > 0) { const arr = ls.slice(); [arr[idx-1], arr[idx]] = [arr[idx], arr[idx-1]]; langOrder = arr; renderRepoGroups(); renderHubOrder(); renderPreview(); syncOutputUrl(true); } });' +
    '      const num = document.createElement("span"); num.className = "h-num"; num.textContent = (idx + 1) + ".";' +
    '      const lbl = document.createElement("span"); lbl.className = "h-lbl"; lbl.textContent = code.toUpperCase() + " Hub";' +
    "      const bR = document.createElement(\"button\"); bR.type = \"button\"; bR.className = \"mv-btn\"; bR.innerHTML = \"<svg viewBox='0 0 16 16' fill='none' stroke='currentColor' stroke-width='1.8' stroke-linecap='round' stroke-linejoin='round' aria-hidden='true'><path d='M6 3.5L10.5 8 6 12.5'/></svg>\"; bR.title = t(\"moveRight\"); bR.setAttribute(\"aria-label\", t(\"moveRight\")); bR.disabled = idx === ls.length - 1;" +
    '      bR.addEventListener("click", () => { if (idx < ls.length - 1) { const arr = ls.slice(); [arr[idx+1], arr[idx]] = [arr[idx], arr[idx+1]]; langOrder = arr; renderRepoGroups(); renderHubOrder(); renderPreview(); syncOutputUrl(true); } });' +
    '      chip.append(bL, num, lbl, bR);' +
    '      hubOrderList.appendChild(chip);' +
    '    });' +
    '  }' +
    '}' +
    'function renderPreview() {' +
    '  const ls = langOrder.length ? langOrder.slice() : ["en", "tr"];' +
    '  const hsort = hubSortSel.value;' +
    '  const dispLangs = orderedLangs(ls, hsort);' +
    '  const showMix = Boolean(mixOnEl && mixOnEl.checked && (mixMode === "mixhub" || mixMode === "both"));' +
    '  const byLang = (LIVETV_INDEX && LIVETV_INDEX.byLang) || {};' +
    '  const plCounts = (LIVETV_INDEX && LIVETV_INDEX.playlistCounts) || {};' +
    '  const ltvLangs = dispLangs.filter(c => (Array.isArray(byLang[c]) && byLang[c].length) || plCounts[c]);' +
    '  const m3uListEl = document.getElementById("m3uList");' +
    '  const hasCustomM3u = Boolean(m3uListEl && m3uListEl.querySelector(".cr-item"));' +
    '  const hasActiveLiveTv = Boolean(liveTvOnEl && liveTvOnEl.checked && (ltvLangs.some(c => !offLtvSet.has(c) && !offCatSet.has("lanettirr_tv_" + c)) || (ltvAllOn && !offLtvSet.has("all") && !offCatSet.has("lanettirr_tv_all")) || hasCustomM3u));' +
    '  const hasActiveKt = Boolean(ktOnEl && ktOnEl.checked && (!ktPlatInputs.length || ktPlatInputs.some(i => i.checked)) && (dispLangs.some(c => !offLtvSet.has("kt_" + c) && !offCatSet.has("lanettirr_tv_kt_" + c)) || (ktAllOn && !offLtvSet.has("kt_all") && !offCatSet.has("lanettirr_tv_kt_all"))));' +
    '  const trRowsPrev = getExpectedTrCatRows();' +
    '  const hasActiveTrCat = Boolean(trCatOnEl && trCatOnEl.checked && trRowsPrev.some(r => !offCatSet.has(r.id)));' +
    '  previewChips.innerHTML = "";' +
    '  if (installMode === "nuvio") {' +
    '    previewHint.textContent = t("previewNuvio");' +
    '    if (showMix) {' +
    '      const mc = document.createElement("span");' +
    '      mc.className = "p-chip";' +
    '      mc.textContent = "Mix Hub";' +
    '      previewChips.appendChild(mc);' +
    '    }' +
    '    if (!showMix || !(mixOnlyOnEl && mixOnlyOnEl.checked)) dispLangs.forEach(code => {' +
    '      const c = document.createElement("span");' +
    '      c.className = "p-chip";' +
    '      c.textContent = code.toUpperCase() + " Hub";' +
    '      previewChips.appendChild(c);' +
    '    });' +
    '    if (torOnEl && torOnEl.checked && (torMode === "hub" || torMode === "both")) {' +
    '      const thc = document.createElement("span");' +
    '      thc.className = "p-chip";' +
    '      thc.textContent = "Torrent Hub";' +
    '      previewChips.appendChild(thc);' +
    '    }' +
    '  } else if (installMode === "cs3") {' +
    '    previewHint.textContent = t("previewCs3");' +
    '    if (showMix) { const mc = document.createElement("span"); mc.className = "p-chip"; mc.textContent = "Mix Hub"; previewChips.appendChild(mc); }' +
    '    if (!showMix || !(mixOnlyOnEl && mixOnlyOnEl.checked)) dispLangs.forEach(code => { const c = document.createElement("span"); c.className = "p-chip"; c.textContent = code.toUpperCase(); previewChips.appendChild(c); });' +
    '    if (hasActiveLiveTv) { const lc = document.createElement("span"); lc.className = "p-chip"; lc.textContent = t("liveTvTitle"); previewChips.appendChild(lc); }' +
    '    if (hasActiveKt) { const kc = document.createElement("span"); kc.className = "p-chip"; kc.textContent = "Kick & Twitch"; previewChips.appendChild(kc); }' +
    '    if (hasActiveTrCat) { const tc = document.createElement("span"); tc.className = "p-chip"; tc.textContent = t("catPreview"); previewChips.appendChild(tc); }' +
    '  } else {' +
    '    previewHint.textContent = t("previewAio");' +
    '    if (showMix) { const mc = document.createElement("span"); mc.className = "p-chip"; mc.textContent = "Mix Hub"; previewChips.appendChild(mc); }' +
    '    if (!showMix || !(mixOnlyOnEl && mixOnlyOnEl.checked)) dispLangs.forEach(code => { const c = document.createElement("span"); c.className = "p-chip"; c.textContent = code.toUpperCase(); previewChips.appendChild(c); });' +
    '    if (torOnEl && torOnEl.checked) { const thc = document.createElement("span"); thc.className = "p-chip"; thc.textContent = "Torrent"; previewChips.appendChild(thc); }' +
    '    if (hasActiveLiveTv) { const lc = document.createElement("span"); lc.className = "p-chip"; lc.textContent = t("liveTvTitle"); previewChips.appendChild(lc); }' +
    '    if (hasActiveKt) { const kc = document.createElement("span"); kc.className = "p-chip"; kc.textContent = "Kick & Twitch"; previewChips.appendChild(kc); }' +
    '    if (hasActiveTrCat) { const tc = document.createElement("span"); tc.className = "p-chip"; tc.textContent = t("catPreview"); previewChips.appendChild(tc); }' +
    '  }' +
    '}' +
    'function syncOutputUrl(persistLocal) {' +
    '  showAutoStop();' +
    '  if (persistLocal === undefined) persistLocal = true;' +
    '  const ls = langOrder.length ? langOrder.slice() : ["en", "tr"];' +
    '  const hsort = hubSortSel.value;' +
    '  const dispLangs = orderedLangs(ls, hsort);' +
    '  const qPicked = qInputs.filter(i => i.checked).map(i => i.value);' +
    '  const qs = qPicked.length ? qPicked : ["2160p", "1440p", "1080p", "720p"];' +
    '  const allMode = qlimAllToggle.checked;' +
    '  const qlimAllVal = clamp(qlimAllInp.value, 0, 50);' +
    '  const hubLimVal = clamp(hubLimInp.value, 0, 200);' +
    '  const stopVal = getStopString();' +
    '  const fbOn = failoverOnEl.checked;' +
    '  const fbVal = clamp(failoverInp.value, 5, 45);' +
    '  const ssort = getSortString();' +
    '  const parts = [' +
    '    "langs=" + ls.join(","),' +
    '    "quals=" + qs.join(","),' +
    '    "qlm=" + (allMode ? "all" : "per"),' +
    '  ];' +
    '  if (allMode) parts.push("qlim=" + qlimAllVal);' +
    '  else parts.push("qmap=" + qMapInputs.map(inp => inp.dataset.qmap + ":" + clamp(inp.value, 0, 50)).join(","));' +
    '  parts.push("hublim=" + hubLimVal);' +
    '  parts.push("ssort=" + ssort);' +
    '  parts.push("hsort=" + hsort);' +
    '  parts.push("to=" + clamp(timeoutInp.value, 10, 34));' +
    '  parts.push("stop=" + stopVal);' +
    '  if (hubSeqOnEl.checked) parts.push("hseq=1");' +
    '  if (fbOn) { parts.push("fb=1"); parts.push("fbto=" + (failoverAuto ? "auto" : fbVal)); }' +
    '  const mOn = !!(mixOnEl && mixOnEl.checked);' +
    '  const mOnly = !!(mixOnlyOnEl && mixOnlyOnEl.checked);' +
    '  const mLim = clamp(mixLim, 1, 3);' +
    '  const mBy = (mixBySel && mixBySel.value) || "qual";' +
    '  const mAud = (mixAudSel && mixAudSel.value) || "audio";' +
    '  const mSync = mixSyncOnEl ? mixSyncOnEl.checked : true;' +
    '  const mTor = mixTorOnEl ? mixTorOnEl.checked : (torMode !== "hub");' +
    '  const mP2p = !!(mixP2pOnEl && mixP2pOnEl.checked);' +
    '  const mLangs = [...mixLangsSet].filter(c => ls.includes(c));' +
    '  const mQuals = getOrderedMixQuals();' +
    '  if (mOn) {' +
    '    parts.push("mix=1");' +
    '    parts.push("mixm=" + mixMode);' +
    '    if (mixMode === "mixhub" && mOnly) parts.push("mixonly=1");' +
    '    if (mixMode === "mixhub" || mixMode === "both") parts.push("mixlim=" + mLim);' +
    '    parts.push("mixby=" + mBy);' +
    '    parts.push("mixaud=" + mAud);' +
    '    parts.push("mixsc=" + mixScope);' +
    '    if (mixScope === "custom" && mLangs.length) parts.push("mixl=" + mLangs.join(","));' +
    '    parts.push("mixqs=" + mixQualScope);' +
    '    if (mixQualScope === "custom" && mQuals.length) parts.push("mixq=" + mQuals.join(","));' +
    '    if (!mSync) parts.push("mixsync=0");' +
    '    const effTorModeForMix = (torOnEl && torOnEl.checked) ? torMode : "both";' +
    '    const defMixTor = (effTorModeForMix === "inline" || effTorModeForMix === "both");' +
    '    if (mTor !== defMixTor) parts.push("mixtor=" + (mTor ? "1" : "0"));' +
    '    if (mP2p) parts.push("mixp2p=1");' +
    '  }' +
    '  const ltvOn = !liveTvOnEl || liveTvOnEl.checked;' +
    '  if (!ltvOn) parts.push("ltv=0");' +
    '  if (ltvOn && ltvAllOn) parts.push("ltvall=1");' +
    '  const ktOnVal = !ktOnEl || ktOnEl.checked;' +
    '  const selKtPlats = ktPlatInputs.length ? ktPlatInputs.filter(i => i.checked).map(i => i.dataset.ktplat) : [];' +
    '  const ktEffOn = ktOnVal && (!ktPlatInputs.length || selKtPlats.length > 0);' +
    '  if (!ktEffOn) parts.push("kt=0"); else if (!ltvOn) parts.push("kt=1");' +
    '  if (ktEffOn && ktAllOn) parts.push("ktall=1");' +
    '  if (ktEffOn && ktPlatInputs.length && selKtPlats.length && selKtPlats.length < ktPlatInputs.length) parts.push("ktplats=" + selKtPlats.join(","));' +
    '  const selLtvCats = ltvCatInputs.length ? ltvCatInputs.filter(i => i.checked).map(i => i.dataset.ltvcat) : [];' +
    '  if (ltvOn && ltvCatInputs.length && selLtvCats.length && selLtvCats.length < ltvCatInputs.length) parts.push("ltvcats=" + selLtvCats.join(","));' +
    '  const activeLtvOff = [...offLtvSet].filter(k => {' +
    '    const langCode = k.includes(":") ? k.split(":")[0] : k;' +
    '    if (langCode === "kt" || langCode.startsWith("kt_")) return ktEffOn;' +
    '    return ltvOn && dispLangs.includes(langCode);' +
    '  }).sort();' +
    '  if (activeLtvOff.length) parts.push("offltv=" + activeLtvOff.join(","));' +
    '  const torOnVal = Boolean(torOnEl && torOnEl.checked);' +
    '  const torMinSeedVal = torMinSeedInp ? clamp(torMinSeedInp.value, 0, 500) : 20;' +
    '  const torDebridVal = torDebridSel ? String(torDebridSel.value || "").trim().toLowerCase() : "";' +
    '  const torDebridKeyVal = (torDebridVal && torDebridKeyInp) ? String(torDebridKeyInp.value || "").trim().slice(0, 256) : "";' +
    '  const offTorList = [...offTorSet].sort();' +
    '  const torOvKeys = Object.keys(torOvState || {});' +
    '  parts.push("torms=" + torMinSeedVal);' +
    '  if (torDebridVal) { parts.push("tordb=" + encodeURIComponent(torDebridVal)); if (torDebridKeyVal) parts.push("tordbk=" + encodeURIComponent(torDebridKeyVal)); }' +
    '  if (torOnVal) {' +
    '    parts.push("tor=1");' +
    '    parts.push("torm=" + (torMode === "hub" ? "hub" : (torMode === "both" ? "both" : "inline")));' +
    '    if (offTorList.length) parts.push("offtor=" + offTorList.join(","));' +
    '    if (torOvKeys.length) { try { const b64 = btoa(unescape(encodeURIComponent(JSON.stringify(torOvState)))).replace(/\\+/g, "-").replace(/\\//g, "_").replace(/=+$/, ""); parts.push("torov=" + b64); } catch (_e) {} }' +
    '  }' +
    '  const dubOnlyVal = Boolean(dubOnlyOnEl && dubOnlyOnEl.checked);' +
    '  if (dubOnlyVal) parts.push("dubonly=1");' +
    '  const trcOn = Boolean(trCatOnEl && trCatOnEl.checked);' +
    '  parts.push("trcat=" + (trcOn ? "1" : "0"));' +
    '  const selTrCats = trCatInputs.length ? trCatInputs.filter(i => i.checked).map(i => i.dataset.trcat) : [];' +
    '  if (trcOn && trCatInputs.length) {' +
    '    const isDefTrCats = selTrCats.length === 3 && selTrCats[0] === "tr_trending" && selTrCats[1] === "tr_new" && selTrCats[2] === "tr_top";' +
    '    if (selTrCats.length && !isDefTrCats) parts.push("trcatl=" + selTrCats.join(","));' +
    '    if (trCatLangMode === "all") parts.push("trcatm=all");' +
    '    else if (trCatLangMode === "custom") { parts.push("trcatm=custom"); if (trCatLang) parts.push("trcatlang=" + trCatLang); }' +
    '    if (trCatMerge) parts.push("trcatj=1");' +
    '  }' +
    '  const activeOffCat = [...offCatSet].filter(Boolean).sort();' +
    '  if (activeOffCat.length) parts.push("offcat=" + activeOffCat.join(","));' +
    '  const curRpdb = rpdbKeyInp ? cleanRpdbKey(rpdbKeyInp.value) : cleanRpdbKey(rpdbKeyVal);' +
    '  rpdbKeyVal = curRpdb;' +
    '  if (rpdbClearBtn) rpdbClearBtn.classList.toggle("hidden", !(rpdbKeyInp && rpdbKeyInp.value.trim()));' +
    '  if (curRpdb) parts.push("rpdb=" + encodeURIComponent(curRpdb));' +
    '  const noDvVal = Boolean(noDvOnEl && noDvOnEl.checked);' +
    '  const noHdrVal = Boolean(noHdrOnEl && noHdrOnEl.checked);' +
    '  const noRemuxVal = Boolean(noRemuxOnEl && noRemuxOnEl.checked);' +
    '  const maxGbVal = maxGbSel ? clamp(maxGbSel.value, 0, 500) : 0;' +
    '  if (noDvVal) parts.push("nodv=1");' +
    '  if (noHdrVal) parts.push("nohdr=1");' +
    '  if (noRemuxVal) parts.push("noremux=1");' +
    '  if (maxGbVal > 0) parts.push("maxgb=" + maxGbVal);' +
    '  const activeRepoIds = new Set(dispLangs.reduce((acc, c) => acc.concat((REPOS_BY_LANG[c] || []).map(r => r.id)), []));' +
    '  const offList = [...disabledRepos].filter(id => activeRepoIds.has(id)).sort();' +
    '  if (offList.length) parts.push("off=" + offList.join(","));' +
    '  const activeLangSet = new Set(dispLangs);' +
    '  const offPList = [...disabledProvs].filter(pid => {' +
    '    const pl = provLangMap[pid];' +
    '    if (!pl || !pl.size) return true;' +
    '    for (const c of pl) if (activeLangSet.has(c)) return true;' +
    '    return false;' +
    '  }).sort();' +
    '  if (offPList.length) parts.push("offp=" + offPList.join(","));' +
    '  if (persistLocal) {' +
    '    try {' +
    '      const qmapObj = {}; qMapInputs.forEach(inp => { qmapObj[inp.dataset.qmap] = clamp(inp.value, 0, 50); });' +
    '      localStorage.setItem(STORAGE_KEY, JSON.stringify({ langs: langOrder.slice(), quals: qPicked.slice(), qlm: allMode ? "all" : "per", qlim: qlimAllVal, qmap: qmapObj, hublim: hubLimVal, ssort, hsort, hseq: hubSeqOnEl.checked, fb: fbOn, fbauto: failoverAuto, fbto: fbVal, to: clamp(timeoutInp.value, 10, 34), stop: stopVal, ltv: ltvOn, ltvall: ltvAllOn, kt: ktOnVal, ktall: ktAllOn, ktplats: selKtPlats, ltvcats: selLtvCats, offltv: [...offLtvSet], tor: torOnVal, torm: torMode, torms: torMinSeedVal, tordb: torDebridVal, tordbk: torDebridKeyVal, offtor: offTorList, torov: torOvState, trcat: trcOn, trcatl: selTrCats, trcatm: trCatLangMode, trcatlang: trCatLang, trcatj: trCatMerge, offcat: activeOffCat, rpdb: curRpdb, nodv: noDvVal, nohdr: noHdrVal, noremux: noRemuxVal, maxgb: maxGbVal, dubonly: dubOnlyVal, mix: mOn, mixm: mixMode, mixonly: mOnly, mixlim: mLim, mixby: mBy, mixaud: mAud, mixsc: mixScope, mixl: mLangs, mixqs: mixQualScope, mixq: mQuals, mixsync: mSync, mixtor: mTor, mixp2p: mP2p, off: [...disabledRepos], offp: [...disabledProvs] }));' +
    '    } catch (_e) {}' +
    '    saveUiPrefs();' +
    '  }' +
    '  const cfg = parts.join("&");' +
    '  lastCfgStr = cfg;' +
    '  if (savedCfgSnapshot === null) { savedCfgSnapshot = cfg; savedLangOrder = langOrder.slice(); }' +
    '  const isDirty = savedCfgSnapshot !== cfg; const sb = document.getElementById("saveBtn"); if (sb) sb.classList.toggle("is-dirty", isDirty); const fsb = document.getElementById("floatSaveBar"); if (fsb) fsb.classList.toggle("is-show", isDirty);' +
    '  const baseOrigin = getActiveOrigin();' +
    '  const applyUrls = (tok) => {' +
    '    if (colLinkUrl) colLinkUrl.value = linkMode === "saved" ? (baseOrigin + "/saved/collections.json") : (baseOrigin + "/c/" + tok + "/collections.json");' +
    '    const url = linkMode === "saved" ? (installMode === "nuvio" ? (baseOrigin + "/saved/nuvio-repo/manifest.json") : (installMode === "cs3" ? (baseOrigin + "/saved/cs3/repo.json") : (baseOrigin + "/saved/manifest.json"))) : (installMode === "nuvio" ? (baseOrigin + "/c/" + tok + "/nuvio-repo/manifest.json") : (installMode === "cs3" ? (baseOrigin + "/c/" + tok + "/cs3/repo.json") : (baseOrigin + "/c/" + tok + "/manifest.json")));' +
    '    out.textContent = url;' +
    '    if (typeof renderQrIfOpen === "function") renderQrIfOpen(url);' +
      '  sbtn.href = installMode === "cs3" ? ("cloudstreamrepo://" + (url.startsWith("http://") ? url : url.replace(/^https:\\/\\//i, ""))) : ("stremio://" + url.replace(/^https?:\\/\\//i, ""));' +
    '  };' +
    '  document.getElementById("saveBtn").classList.remove("hidden");' +
    '  sbtn.classList.toggle("hidden", installMode === "nuvio");' +
    '  const sbtnLbl = document.getElementById("stremioBtnLbl");' +
    '  if (sbtnLbl) sbtnLbl.textContent = t(installMode === "cs3" ? "cs3Btn" : "stremioBtn");' +
    '  const compact = compactShareCfg(cfg);' +
    '  const syncTok = (shareTokenCache[compact] && typeof shareTokenCache[compact] === "string") ? shareTokenCache[compact] : encodeURIComponent(compact);' +
    '  applyUrls(syncTok);' +
    '  if (linkMode !== "saved" && !shareTokenCache[compact] && typeof CompressionStream === "function") {' +
    '    const mySeq = ++shareTokenSeq;' +
    '    compressShareToken(compact).then((zTok) => { if (!zTok) return; const best = zTok.length < encodeURIComponent(compact).length ? zTok : encodeURIComponent(compact); shareTokenCache[compact] = best; if (mySeq === shareTokenSeq && linkMode !== "saved" && compactShareCfg(lastCfgStr) === compact) applyUrls(best); });' +
    '  }' +
    '}' +
    'function renderAll(persistLocal) {' +
    '  syncControlStates();' +
    '  renderSortList();' +
    '  renderRepoGroups();' +
    '  renderLiveTvGroups();' +
    '  renderKtGroups();' +
    '  renderCatLangQuickChips();' +
    '  renderCatalogVis();' +
    '  renderTorSources();' +
    '  renderHubOrder();' +
    '  renderPreview();' +
    '  syncOutputUrl(persistLocal);' +
    '}' +
    'function getExpectedTrCatRows() {' +
    '  const ls = langOrder.length ? langOrder.slice() : ["en", "tr"];' +
    '  const dispLangs = orderedLangs(ls, hubSortSel.value);' +
    '  const targetLangs = trCatLangMode === "all" ? dispLangs.slice(0, 8) : (trCatLangMode === "custom" && trCatLang ? [trCatLang] : [dispLangs[0] || "en"]);' +
    '  const selKeys = trCatInputs.filter(i => i.checked).map(i => i.dataset.trcat);' +
    '  const activeSet = new Set(selKeys.length ? selKeys : ["tr_trending", "tr_new", "tr_top"]);' +
    '  const multi = targetLangs.length > 1;' +
    '  const rows = [];' +
    '  targetLangs.forEach(lc => {' +
    '    const tag = multi ? (" [" + lc.toUpperCase() + "]") : "";' +
    '    TR_CAT_DEFS.forEach(def => {' +
    '      if (!activeSet.has(def.key)) return;' +
    '      const slug = def.key.replace(/^tr_/, "");' +
    '      const lbl = def.i18n ? t(def.i18n) : def.label;' +
    '      if (trCatMerge) {' +
    '        rows.push({ id: "lanettirr_cat_" + lc + "_" + slug + "_all", label: lbl + tag });' +
    '      } else {' +
    '        rows.push({ id: "lanettirr_cat_" + lc + "_" + slug + "_movie", label: lbl + " (" + t("catChipMovies") + ")" + tag });' +
    '        rows.push({ id: "lanettirr_cat_" + lc + "_" + slug + "_series", label: lbl + " (" + t("catChipSeries") + ")" + tag });' +
    '      }' +
    '    });' +
    '  });' +
    '  return rows;' +
    '}' +
    'function renderCatLangQuickChips() {' +
    '  const ls = langOrder.length ? langOrder.slice() : ["en", "tr"];' +
    '  const dispLangs = orderedLangs(ls, hubSortSel.value);' +
    '  const byLang = (LIVETV_INDEX && LIVETV_INDEX.byLang) || {};' +
    '  const plCounts = (LIVETV_INDEX && LIVETV_INDEX.playlistCounts) || {};' +
    '  if (ltvLangVisBox) {' +
    '    const ltvOn = !liveTvOnEl || liveTvOnEl.checked;' +
    '    const ltvLangs = dispLangs.filter(c => (Array.isArray(byLang[c]) && byLang[c].length) || plCounts[c]);' +
    '    const showLtv = ltvOn;' +
    '    ltvLangVisBox.classList.toggle("hidden", !showLtv);' +
    '    ltvLangVisBox.innerHTML = "";' +
    '    if (showLtv) {' +
    '      const lbl = document.createElement("span"); lbl.className = "cat-vis-lbl"; lbl.textContent = t("catVisLangsLbl"); ltvLangVisBox.appendChild(lbl);' +
    '      const ltvAllActive = Boolean(ltvAllOn && !offLtvSet.has("all") && !offCatSet.has("lanettirr_tv_all"));' +
    '      const ltvAllBtn = document.createElement("button"); ltvAllBtn.type = "button"; ltvAllBtn.className = "trcat-chip" + (ltvAllActive ? " is-on" : ""); ltvAllBtn.dataset.ltvall = "1";' +
    '      ltvAllBtn.textContent = t("ktLangAll");' +
    '      ltvAllBtn.addEventListener("click", () => { if (ltvAllActive) { ltvAllOn = false; } else { ltvAllOn = true; offLtvSet.delete("all"); offCatSet.delete("lanettirr_tv_all"); } renderLiveTvGroups(); renderCatLangQuickChips(); renderCatalogVis(); renderPreview(); syncOutputUrl(true); });' +
    '      ltvLangVisBox.appendChild(ltvAllBtn);' +
    '      ltvLangs.forEach(code => {' +
    '        const on = !offLtvSet.has(code) && !offCatSet.has("lanettirr_tv_" + code);' +
    '        const btn = document.createElement("button"); btn.type = "button"; btn.className = "trcat-chip" + (on ? " is-on" : "");' +
    '        btn.textContent = code.toUpperCase() + " · " + locLangName(code);' +
    '        btn.addEventListener("click", () => { if (on) { offLtvSet.add(code); } else { offLtvSet.delete(code); offCatSet.delete("lanettirr_tv_" + code); } renderLiveTvGroups(); renderCatLangQuickChips(); renderCatalogVis(); renderPreview(); syncOutputUrl(true); });' +
    '        ltvLangVisBox.appendChild(btn);' +
    '      });' +
    '    }' +
    '  }' +
    '  if (ktLangVisBox) {' +
    '    const ktOnVal = !ktOnEl || ktOnEl.checked;' +
    '    const showKt = ktOnVal;' +
    '    ktLangVisBox.classList.toggle("hidden", !showKt);' +
    '    ktLangVisBox.innerHTML = "";' +
    '    if (showKt) {' +
    '      const lbl = document.createElement("span"); lbl.className = "cat-vis-lbl"; lbl.textContent = t("catVisLangsLbl"); ktLangVisBox.appendChild(lbl);' +
    '      const allOn = Boolean(ktAllOn && !offLtvSet.has("kt_all") && !offCatSet.has("lanettirr_tv_kt_all"));' +
    '      const allBtn = document.createElement("button"); allBtn.type = "button"; allBtn.className = "trcat-chip" + (allOn ? " is-on" : ""); allBtn.dataset.ktall = "1";' +
    '      allBtn.textContent = t("ktLangAll");' +
    '      allBtn.addEventListener("click", () => { if (allOn) { ktAllOn = false; } else { ktAllOn = true; offLtvSet.delete("kt_all"); offCatSet.delete("lanettirr_tv_kt_all"); loadKtChannels(false); } renderKtGroups(); renderCatLangQuickChips(); renderCatalogVis(); renderPreview(); syncOutputUrl(true); });' +
    '      ktLangVisBox.appendChild(allBtn);' +
    '      dispLangs.forEach(code => {' +
    '        const lk = "kt_" + code;' +
    '        const cid = "lanettirr_tv_kt_" + code;' +
    '        const on = !offLtvSet.has(lk) && !offCatSet.has(cid);' +
    '        const btn = document.createElement("button"); btn.type = "button"; btn.className = "trcat-chip" + (on ? " is-on" : "");' +
    '        btn.textContent = code.toUpperCase() + " · " + locLangName(code);' +
    '        btn.addEventListener("click", () => { if (on) { offLtvSet.add(lk); } else { offLtvSet.delete(lk); offCatSet.delete(cid); } renderKtGroups(); renderCatLangQuickChips(); renderCatalogVis(); renderPreview(); syncOutputUrl(true); });' +
    '        ktLangVisBox.appendChild(btn);' +
    '      });' +
    '    }' +
    '  }' +
    '}' +
    'function renderCatalogVis() {' +
    '  const ls = langOrder.length ? langOrder.slice() : ["en", "tr"];' +
    '  const dispLangs = orderedLangs(ls, hubSortSel.value);' +
    '  const byLang = (LIVETV_INDEX && LIVETV_INDEX.byLang) || {};' +
    '  const plCounts = (LIVETV_INDEX && LIVETV_INDEX.playlistCounts) || {};' +
    '  let totalRows = 0, activeRows = 0;' +
    '  const trcOn = Boolean(trCatOnEl && trCatOnEl.checked);' +
    '  const trRows = getExpectedTrCatRows();' +
    '  const targetLangs = trCatLangMode === "all" ? dispLangs.slice(0, 8) : (trCatLangMode === "custom" && trCatLang ? [trCatLang] : [dispLangs[0] || "en"]);' +
    '  const showRowChips = trcOn && trRows.length > 0 && (!trCatMerge || targetLangs.length > 1 || trRows.some(r => offCatSet.has(r.id)));' +
    '  if (catVisGlobalWrapEl) catVisGlobalWrapEl.classList.toggle("hidden", !showRowChips);' +
    '  if (catVisGlobalRowsEl) catVisGlobalRowsEl.innerHTML = "";' +
    '  trRows.forEach(r => {' +
    '    const isOn = trcOn && !offCatSet.has(r.id);' +
    '    totalRows++; if (isOn) activeRows++;' +
    '    if (showRowChips && catVisGlobalRowsEl) {' +
    '      const btn = document.createElement("button"); btn.type = "button"; btn.className = "src-chip" + (isOn ? "" : " is-off"); btn.setAttribute("aria-pressed", String(isOn));' +
    '      btn.textContent = r.label;' +
    '      btn.addEventListener("click", () => { if (offCatSet.has(r.id)) { offCatSet.delete(r.id); } else { offCatSet.add(r.id); } renderCatalogVis(); renderPreview(); syncOutputUrl(true); });' +
    '      catVisGlobalRowsEl.appendChild(btn);' +
    '    }' +
    '  });' +
    '  const ltvOn = !liveTvOnEl || liveTvOnEl.checked;' +
    '  const ltvLangs = dispLangs.filter(c => (Array.isArray(byLang[c]) && byLang[c].length) || plCounts[c]);' +
    '  ltvLangs.forEach(code => {' +
    '    const cid = "lanettirr_tv_" + code;' +
    '    const isOn = ltvOn && !offLtvSet.has(code) && !offCatSet.has(cid);' +
    '    totalRows++; if (isOn) activeRows++;' +
    '  });' +
    '  if (ltvAllOn) {' +
    '    const isLtvAllOn = ltvOn && !offLtvSet.has("all") && !offCatSet.has("lanettirr_tv_all");' +
    '    totalRows++; if (isLtvAllOn) activeRows++;' +
    '  }' +
    '  const ktOnVal = !ktOnEl || ktOnEl.checked;' +
    '  const hasPlat = !ktPlatInputs.length || ktPlatInputs.some(i => i.checked);' +
    '  dispLangs.forEach(code => {' +
    '    const lk = "kt_" + code;' +
    '    const cid = "lanettirr_tv_kt_" + code;' +
    '    const isOn = ktOnVal && hasPlat && !offLtvSet.has(lk) && !offCatSet.has(cid);' +
    '    totalRows++; if (isOn) activeRows++;' +
    '  });' +
    '  if (ktAllOn) {' +
    '    const isAllOn = ktOnVal && hasPlat && !offLtvSet.has("kt_all") && !offCatSet.has("lanettirr_tv_kt_all");' +
    '    totalRows++; if (isAllOn) activeRows++;' +
    '  }' +
    '  if (catVisCountEl) catVisCountEl.textContent = tf("grpActive", { on: activeRows, total: totalRows });' +
    '}' +
    'function bindClampedNumber(inp, min, max) {' +
    '  inp.addEventListener("input", () => { syncControlStates(); syncOutputUrl(true); });' +
    '  const commit = () => { inp.value = clamp(inp.value, min, max); syncControlStates(); syncOutputUrl(true); };' +
    '  inp.addEventListener("change", commit);' +
    '  inp.addEventListener("blur", commit);' +
    '}' +
    'inputs.forEach(i => i.addEventListener("change", () => { syncControlStates(); renderRepoGroups(); renderLiveTvGroups(); renderKtGroups(); renderCatLangQuickChips(); renderCatalogVis(); renderTorSources(); loadKtChannels(false); renderHubOrder(); renderPreview(); syncOutputUrl(true); }));' +
    'qInputs.forEach(i => i.addEventListener("change", () => { syncControlStates(); renderTorSources(); syncOutputUrl(true); }));' +
    'qlimAllToggle.addEventListener("change", () => { syncControlStates(); renderTorSources(); syncOutputUrl(true); });' +
    'bindClampedNumber(qlimAllInp, 0, 50);' +
    'bindClampedNumber(hubLimInp, 0, 200);' +
    'qMapInputs.forEach(i => bindClampedNumber(i, 0, 50));' +
    'document.querySelectorAll("#sortPresets .qchip").forEach(b => b.addEventListener("click", () => { sortState = parseSortUi(b.dataset.sp); renderSortList(); renderTorSources(); syncOutputUrl(true); }));' +
    'hubSortSel.addEventListener("change", () => { renderRepoGroups(); renderHubOrder(); renderPreview(); syncOutputUrl(true); });' +
    'hubSeqOnEl.addEventListener("change", () => { syncControlStates(); syncOutputUrl(true); });' +
    'failoverOnEl.addEventListener("change", () => { syncControlStates(); if (failoverOnEl.checked && failoverAuto) fetchNetSpeed(false); syncOutputUrl(true); });' +
    'if (failoverRetestBtn) failoverRetestBtn.addEventListener("click", () => { fetchNetSpeed(true); });' +
    'function setLiveTvEnabled(v) { if (liveTvOnEl) liveTvOnEl.checked = v; if (liveTvOnAltEl) liveTvOnAltEl.checked = v; if (ltvSettingsBodyEl) ltvSettingsBodyEl.classList.toggle("hidden", !v); renderLiveTvGroups(); renderCatLangQuickChips(); renderCatalogVis(); renderPreview(); syncOutputUrl(true); }' +
    'if (liveTvOnEl) liveTvOnEl.addEventListener("change", () => setLiveTvEnabled(liveTvOnEl.checked));' +
    'if (liveTvOnAltEl) liveTvOnAltEl.addEventListener("change", () => setLiveTvEnabled(liveTvOnAltEl.checked));' +
    'function setKtEnabled(v) { if (ktOnEl) ktOnEl.checked = v; if (ktOnAltEl) ktOnAltEl.checked = v; if (ktSettingsBodyEl) ktSettingsBodyEl.classList.toggle("hidden", !v); if (v) loadKtChannels(false); renderKtGroups(); renderCatLangQuickChips(); renderCatalogVis(); renderPreview(); syncOutputUrl(true); }' +
    'if (ktOnEl) ktOnEl.addEventListener("change", () => setKtEnabled(ktOnEl.checked));' +
    'if (ktOnAltEl) ktOnAltEl.addEventListener("change", () => setKtEnabled(ktOnAltEl.checked));' +
    'ktPlatInputs.forEach(inp => inp.addEventListener("change", () => { const lb = inp.closest(".trcat-chip"); if (lb) lb.classList.toggle("is-on", inp.checked); renderKtGroups(); renderCatalogVis(); renderPreview(); syncOutputUrl(true); }));' +
    'if (ktAllOnBtn) ktAllOnBtn.addEventListener("click", () => { ktPlatInputs.forEach(inp => setKtPlatChecked(inp.dataset.ktplat, true)); for (const k of [...offLtvSet]) { if (k === "kt" || k.startsWith("kt:") || k.startsWith("kt_")) offLtvSet.delete(k); } offCatSet.delete("lanettirr_tv_kt_all"); renderKtGroups(); renderCatLangQuickChips(); renderCatalogVis(); renderPreview(); syncOutputUrl(true); });' +
    'if (ktAllOffBtn) ktAllOffBtn.addEventListener("click", () => { const ls = langOrder.length ? langOrder.slice() : ["en", "tr"]; ls.forEach(c => offLtvSet.add("kt_" + c)); if (ktAllOn) offLtvSet.add("kt_all"); renderKtGroups(); renderCatLangQuickChips(); renderCatalogVis(); renderPreview(); syncOutputUrl(true); });' +
    'if (ktSearchEl) ktSearchEl.addEventListener("input", () => { renderKtGroups(); });' +
    'function setTorEnabled(v) { if (torOnEl) torOnEl.checked = v; if (torOnPanelEl) torOnPanelEl.checked = v; if (secTorSettingsEl) secTorSettingsEl.classList.toggle("is-mix-off", !v); if (torSettingsBox) torSettingsBox.classList.toggle("hidden", !v); renderTorSources(); renderPreview(); syncOutputUrl(true); }' +
    'if (torOnEl) torOnEl.addEventListener("change", () => setTorEnabled(torOnEl.checked));' +
    'if (torOnPanelEl) torOnPanelEl.addEventListener("change", () => setTorEnabled(torOnPanelEl.checked));' +
    'document.querySelectorAll(".seg button[data-tormode]").forEach(b => b.addEventListener("click", () => { torMode = (b.dataset.tormode === "inline" || b.dataset.tormode === "both") ? b.dataset.tormode : "hub"; if (!mixTorUserTouched && mixTorOnEl) mixTorOnEl.checked = (torMode !== "hub"); document.querySelectorAll(".seg button[data-tormode]").forEach(x => x.classList.toggle("is-active", x.dataset.tormode === torMode)); if (torModeHint) { const hk = torMode === "inline" ? "torModeInlineHint" : (torMode === "both" ? "torModeBothHint" : "torModeHubHint"); torModeHint.dataset.i18n = hk; torModeHint.textContent = t(hk); } renderTorSources(); renderPreview(); syncOutputUrl(true); }));' +
    'if (torAllOnBtn) torAllOnBtn.addEventListener("click", () => { offTorSet.clear(); renderTorSources(); syncOutputUrl(true); });' +
    'if (torAllOffBtn) torAllOffBtn.addEventListener("click", () => { TOR_SOURCES.forEach(s => offTorSet.add(s.id)); renderTorSources(); syncOutputUrl(true); });' +
    'ltvCatInputs.forEach(inp => inp.addEventListener("change", () => { const lb = inp.closest(".trcat-chip"); if (lb) lb.classList.toggle("is-on", inp.checked); syncOutputUrl(true); }));' +
    'if (ltvAllOnBtn) ltvAllOnBtn.addEventListener("click", () => { for (const k of [...offLtvSet]) { if (k !== "kt" && !k.startsWith("kt:") && !k.startsWith("kt_")) offLtvSet.delete(k); } renderLiveTvGroups(); renderCatLangQuickChips(); renderCatalogVis(); syncOutputUrl(true); });' +
    'if (ltvAllOffBtn) ltvAllOffBtn.addEventListener("click", () => { const ls = langOrder.length ? langOrder.slice() : ["en", "tr"]; ls.forEach(c => offLtvSet.add(c)); renderLiveTvGroups(); renderCatLangQuickChips(); renderCatalogVis(); syncOutputUrl(true); });' +
    'if (ltvSearchEl) ltvSearchEl.addEventListener("input", () => { renderLiveTvGroups(); });' +
    'if (dubOnlyOnEl) dubOnlyOnEl.addEventListener("change", () => { syncOutputUrl(true); });' +
    'if (rpdbKeyInp) rpdbKeyInp.addEventListener("input", () => { syncOutputUrl(true); });' +
    'if (rpdbFreeBtn) rpdbFreeBtn.addEventListener("click", () => { if (rpdbKeyInp) { rpdbKeyInp.value = "t0-free-rpdb"; syncOutputUrl(true); } });' +
    'if (rpdbClearBtn) rpdbClearBtn.addEventListener("click", () => { if (rpdbKeyInp) { rpdbKeyInp.value = ""; syncOutputUrl(true); } });' +
    'if (colCopyBtn) colCopyBtn.addEventListener("click", async () => { const u = colLinkUrl ? colLinkUrl.value : (getActiveOrigin() + "/saved/collections.json"); const ok = await copyText(u); setStatus(ok ? t("colCopied") : t("bkCopyFail"), 2600, !ok); });' +
    '[noDvOnEl, noHdrOnEl, noRemuxOnEl].forEach(el => { if (el) el.addEventListener("change", () => { const lb = el.closest(".trcat-chip"); if (lb) lb.classList.toggle("is-on", el.checked); syncOutputUrl(true); }); });' +
    'if (maxGbSel) maxGbSel.addEventListener("change", () => { syncOutputUrl(true); });' +
    'function setCompatCheck(el, v) { if (!el) return; el.checked = Boolean(v); const lb = el.closest(".trcat-chip"); if (lb) lb.classList.toggle("is-on", el.checked); }' +
    'function applyDevicePreset(kind) {' +
    '  const setLangs = (arr) => { const s = new Set(arr); langOrder = arr.slice(); inputs.forEach(i => { i.checked = s.has(i.value); }); };' +
    '  const setQuals = (arr) => { const s = new Set(arr); qInputs.forEach(i => { i.checked = s.has(i.value); }); };' +
    '  if (hubSortSel) hubSortSel.value = "code_asc";' +
    '  torMode = "both";' +
    '  document.querySelectorAll(".seg button[data-tormode]").forEach(x => x.classList.toggle("is-active", x.dataset.tormode === torMode));' +
    '  if (torModeHint) { torModeHint.dataset.i18n = "torModeBothHint"; torModeHint.textContent = t("torModeBothHint"); }' +
    '  mixScope = "all";' +
    '  mixQualScope = "all";' +
    '  if (mixTorOnEl) mixTorOnEl.checked = true;' +
    '  mixTorUserTouched = false;' +
    '  if (mixP2pOnEl) mixP2pOnEl.checked = true;' +
    '  let labelKey = "presetCinema4k";' +
    '  if (kind === "cinema4k") {' +
    '    setLangs(["en", "tr"]); setQuals(["2160p", "1440p", "1080p", "720p"]);' +
    '    setCompatCheck(noDvOnEl, false); setCompatCheck(noHdrOnEl, false); setCompatCheck(noRemuxOnEl, false); if (maxGbSel) maxGbSel.value = "0";' +
    '    qlimAllToggle.checked = true; qlimAllInp.value = 1; hubLimInp.value = 0;' +
    '    if (mixOnEl) mixOnEl.checked = true; mixMode = "mixhub"; if (mixOnlyOnEl) mixOnlyOnEl.checked = false;' +
    '    failoverOnEl.checked = true; failoverAuto = true; setTrCatEnabled(true); setLiveTvEnabled(false); setKtEnabled(false);' +
    '  } else if (kind === "lighttv") {' +
    '    labelKey = "presetLightTv";' +
    '    setLangs(["en", "tr"]); setQuals(["1080p", "720p"]);' +
    '    setCompatCheck(noDvOnEl, true); setCompatCheck(noHdrOnEl, true); setCompatCheck(noRemuxOnEl, true); if (maxGbSel) maxGbSel.value = "15";' +
    '    qlimAllToggle.checked = true; qlimAllInp.value = 1; hubLimInp.value = 6;' +
    '    if (mixOnEl) mixOnEl.checked = true; mixMode = "mixhub"; if (mixOnlyOnEl) mixOnlyOnEl.checked = false; setTorEnabled(false);' +
    '    failoverOnEl.checked = true; failoverAuto = true; setTrCatEnabled(true); setLiveTvEnabled(false); setKtEnabled(false);' +
    '  } else if (kind === "fasttr") {' +
    '    labelKey = "presetFastTr";' +
    '    setLangs(["tr"]); setQuals(["1080p", "720p"]);' +
    '    setCompatCheck(noDvOnEl, false); setCompatCheck(noHdrOnEl, false); setCompatCheck(noRemuxOnEl, true); if (maxGbSel) maxGbSel.value = "15";' +
    '    qlimAllToggle.checked = true; qlimAllInp.value = 1; hubLimInp.value = 0;' +
    '    if (mixOnEl) mixOnEl.checked = false; setTorEnabled(false);' +
    '    failoverOnEl.checked = true; failoverAuto = true; setTrCatEnabled(true); setLiveTvEnabled(false); setKtEnabled(false);' +
    '  }' +
    '  document.querySelectorAll("#devicePresetBar [data-devpreset]").forEach(b => b.classList.toggle("is-active", b.dataset.devpreset === kind));' +
    '  if (typeof syncArcSelects === "function") syncArcSelects();' +
    '  renderAll(true);' +
    '  setStatus(tf("presetApplied", { name: t(labelKey) }), 3200, false);' +
    '}' +
    'document.querySelectorAll("#devicePresetBar [data-devpreset]").forEach(b => b.addEventListener("click", () => applyDevicePreset(b.dataset.devpreset)));' +
    'function setDebridTestMsg(txt, cls) { if (!torDebridTestMsg) return; torDebridTestMsg.textContent = txt || ""; torDebridTestMsg.className = "cr-msg" + (cls ? (" " + cls) : "") + (txt ? "" : " hidden"); }' +
    'if (torDebridTestBtn) torDebridTestBtn.addEventListener("click", async () => {' +
    '  const prov = torDebridSel ? String(torDebridSel.value || "").trim().toLowerCase() : "";' +
    '  const key = torDebridKeyInp ? String(torDebridKeyInp.value || "").trim() : "";' +
    '  if (!prov || !key) { setDebridTestMsg(t("debridNeedKey"), "is-err"); return; }' +
    '  torDebridTestBtn.disabled = true; setDebridTestMsg(t("debridTesting"), "");' +
    '  try {' +
    '    const r = await apiFetch("/api/debrid/test", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ provider: prov, apiKey: key }) });' +
    '    const j = await r.json().catch(() => null);' +
    '    if (r.ok && j && j.valid) {' +
    '      const ms = Number(j.latencyMs || 1);' +
    '      if (j.premium && j.daysLeft !== null && j.daysLeft !== undefined) setDebridTestMsg(tf("debridValidPrem", { days: j.daysLeft, ms }), "is-ok");' +
    '      else if (j.premium === false) setDebridTestMsg(tf("debridValidFree", { ms }), "is-warn");' +
    '      else setDebridTestMsg(tf("debridValidOk", { ms }), "is-ok");' +
    '    } else {' +
    '      setDebridTestMsg((j && j.error) || t("crConnErr"), "is-err");' +
    '    }' +
    '  } catch (_e) { setDebridTestMsg(t("crConnErr"), "is-err"); } finally { torDebridTestBtn.disabled = false; }' +
    '});' +
    'if (torDebridSel) torDebridSel.addEventListener("change", () => setDebridTestMsg("", ""));' +
    'if (torDebridKeyInp) torDebridKeyInp.addEventListener("input", () => setDebridTestMsg("", ""));' +
    'function setDohMsg(txt, cls) { if (dohMsg) { dohMsg.textContent = txt || ""; dohMsg.className = "cr-msg" + (cls ? (" " + cls) : "") + (txt ? "" : " hidden"); } if (txt && (cls === "is-ok" || cls === "is-err")) showToast(txt, cls === "is-err" ? "err" : "ok"); }' +
    'const dohCustomWrap = document.getElementById("dohCustomWrap");' +
    'const dohCustomInp = document.getElementById("dohCustomInp");' +
    'const dohCustomSaveBtn = document.getElementById("dohCustomSaveBtn");' +
    'function renderDohUi() {' +
    '  document.querySelectorAll("#dohModeSeg button[data-doh]").forEach(b => { b.classList.toggle("is-active", b.dataset.doh === dohState.mode); b.disabled = Boolean(dohState.envLocked); });' +
    '  if (dohCustomWrap) dohCustomWrap.classList.toggle("hidden", dohState.mode !== "custom");' +
    '  if (dohCustomInp) dohCustomInp.disabled = Boolean(dohState.envLocked);' +
    '  if (dohCustomSaveBtn) dohCustomSaveBtn.disabled = Boolean(dohState.envLocked);' +
    '}' +
    'async function applyDohMode(next, customUrl) {' +
    '  if (dohState.envLocked) return;' +
    '  const btns = [...document.querySelectorAll("#dohModeSeg button[data-doh]")];' +
    '  btns.forEach(x => { x.disabled = true; });' +
    '  if (dohCustomSaveBtn) dohCustomSaveBtn.disabled = true;' +
    '  setDohMsg(t("dohSaving"), "");' +
    '  try {' +
    '    const payload = customUrl !== undefined ? { mode: next, customUrl } : { mode: next };' +
    '    const r = await apiFetch("/api/doh", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });' +
    '    const j = await r.json().catch(() => null);' +
    '    if (r.ok && j && j.ok) {' +
    '      dohState.mode = j.mode || next;' +
    '      if (typeof j.customUrl === "string") dohState.customUrl = j.customUrl;' +
    '      if (dohState.mode === "off") setDohMsg(t("dohOffOk"), "is-ok");' +
    '      else if (j.test && j.test.ok) setDohMsg(tf("dohOk", { mode: dohState.mode.toUpperCase(), ms: j.test.ms || 1 }), "is-ok");' +
    '      else setDohMsg(tf("dohFail", { err: (j.test && j.test.error) || "timeout" }), "is-warn");' +
    '    } else { setDohMsg((j && j.error) || t("crConnErr"), "is-err"); }' +
    '  } catch (_e) { setDohMsg(t("crConnErr"), "is-err"); } finally { renderDohUi(); }' +
    '}' +
    'document.querySelectorAll("#dohModeSeg button[data-doh]").forEach(b => b.addEventListener("click", async () => {' +
    '  if (dohState.envLocked) return;' +
    '  const next = b.dataset.doh || "off";' +
    '  if (next === "custom") {' +
    '    dohState.mode = "custom";' +
    '    renderDohUi();' +
    '    const cur = dohCustomInp ? dohCustomInp.value.trim() : (dohState.customUrl || "");' +
    '    if (cur) { await applyDohMode("custom", cur); } else if (dohCustomInp) { dohCustomInp.focus(); setDohMsg("", ""); }' +
    '    return;' +
    '  }' +
    '  await applyDohMode(next);' +
    '}));' +
    'if (dohCustomSaveBtn) dohCustomSaveBtn.addEventListener("click", () => { applyDohMode("custom", dohCustomInp ? dohCustomInp.value.trim() : ""); });' +
    'if (dohCustomInp) dohCustomInp.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); applyDohMode("custom", dohCustomInp.value.trim()); } });' +
    'if (diagTargetSel) diagTargetSel.addEventListener("change", () => { if (diagQueryInp) diagQueryInp.classList.toggle("hidden", diagTargetSel.value !== "custom"); });' +
    'if (diagRunBtn) diagRunBtn.addEventListener("click", async () => {' +
    '  const runLbl = diagRunBtn.querySelector("[data-i18n=diagRunBtn]");' +
    '  diagRunBtn.disabled = true; if (runLbl) runLbl.textContent = t("diagRunning"); else diagRunBtn.textContent = t("diagRunning");' +
    '  if (diagResultBox) diagResultBox.classList.add("hidden");' +
    '  try {' +
    '    const sel = diagTargetSel ? diagTargetSel.value : "bb";' +
    '    const payload = sel === "inc" ? { mediaType: "movie", imdbId: "tt1375666", label: "Inception" } : (sel === "custom" ? { mediaType: "movie", query: diagQueryInp ? diagQueryInp.value.trim() : "" } : { mediaType: "series", imdbId: "tt0903747", season: 1, episode: 1, label: "Breaking Bad S01E01" });' +
    '    const r = await apiFetch("/api/diagnostics/probe", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });' +
    '    const j = await r.json().catch(() => null);' +
    '    if (r.ok && j && j.ok && j.checks) {' +
    '      const fmtMs = (ms) => { const n = Number(ms) || 0; return n >= 1000 ? (n / 1000).toFixed(1) + "s" : Math.round(n) + " ms"; };' +
    '      if (diagMetaSum) { diagMetaSum.textContent = tf("diagSummary", { title: (j.target && j.target.label) || "", dur: fmtMs(j.elapsedMs || 0) }); diagMetaSum.classList.remove("hidden"); }' +
    '      const c = j.checks;' +
    '      let anyErr = false, anyWarn = false;' +
    '      if (diagGrid) {' +
    '        diagGrid.innerHTML = "";' +
    '        const infraRow = document.createElement("div"); infraRow.className = "diag-infra-row";' +
    '        const srcRow = document.createElement("div"); srcRow.className = "diag-src-row";' +
    '        const addInfra = (name, ok, detail, ms) => {' +
    '          if (!ok) anyErr = true;' +
    '          const el = document.createElement("div"); el.className = "diag-infra";' +
    '          const left = document.createElement("div"); left.className = "diag-infra-l";' +
    '          const dot = document.createElement("span"); dot.className = "diag-dot " + (ok ? "is-ok" : "is-err");' +
    '          const nm = document.createElement("span"); nm.className = "diag-infra-name"; nm.textContent = name;' +
    '          const val = document.createElement("span"); val.className = "diag-infra-val"; val.textContent = detail;' +
    '          left.append(dot, nm, val);' +
    '          const bg = document.createElement("span"); bg.className = "src-hp " + (ok ? "is-fast" : "is-fail"); bg.textContent = fmtMs(ms);' +
    '          el.append(left, bg); infraRow.appendChild(el);' +
    '        };' +
    '        const addSrc = (name, ok, warnOnly, count, unit, ms, tags) => {' +
    '          const st = ok ? "ok" : (warnOnly ? "warn" : "err");' +
    '          if (st === "err") anyErr = true; else if (st === "warn") anyWarn = true;' +
    '          const card = document.createElement("div"); card.className = "diag-card is-" + st;' +
    '          const top = document.createElement("div"); top.className = "diag-card-top";' +
    '          const title = document.createElement("span"); title.className = "diag-card-title";' +
    '          const dot = document.createElement("span"); dot.className = "diag-dot is-" + st;' +
    '          const nm = document.createElement("span"); nm.textContent = name;' +
    '          title.append(dot, nm);' +
    '          const bg = document.createElement("span"); bg.className = "src-hp " + (ok ? "is-fast" : (warnOnly ? "is-slow" : "is-fail")); bg.textContent = ms !== null ? fmtMs(ms) : (ok ? "OK" : "-");' +
    '          top.append(title, bg);' +
    '          const met = document.createElement("div"); met.className = "diag-metric";' +
    '          const num = document.createElement("span"); num.className = "diag-num"; num.textContent = String(count);' +
    '          const un = document.createElement("span"); un.className = "diag-unit"; un.textContent = unit;' +
    '          met.append(num, un);' +
    '          const tg = document.createElement("div"); tg.className = "diag-tags";' +
    '          (tags || []).forEach(it => { const sp = document.createElement("span"); sp.className = "diag-tag" + (it.cls ? (" " + it.cls) : ""); sp.textContent = it.txt; tg.appendChild(sp); });' +
    '          card.append(top, met, tg); srcRow.appendChild(card);' +
    '        };' +
    '        const dohLbl = (!j.dohMode || j.dohMode === "off") ? t("diagSysDns") : ("DoH (" + j.dohMode + ")");' +
    '        addInfra("DNS", Boolean(c.dns && c.dns.ok), (c.dns && c.dns.ok) ? (dohLbl + (c.dns.ip ? " · " + c.dns.ip : "")) : ((c.dns && c.dns.error) || "Fail"), c.dns && c.dns.ms);' +
    '        addInfra("TMDB", Boolean(c.tmdb && c.tmdb.ok), (c.tmdb && c.tmdb.ok) ? (c.tmdb.title || "OK") : ((c.tmdb && c.tmdb.error) || "Fail"), c.tmdb && c.tmdb.ms);' +
    '        const trTags = [{ txt: "4K · " + ((c.trHub && c.trHub.q4k) || 0), cls: (c.trHub && c.trHub.q4k > 0) ? "is-4k" : "" }, { txt: "1080p · " + ((c.trHub && c.trHub.q1080) || 0) }, { txt: "720p · " + ((c.trHub && c.trHub.q720) || 0) }];' +
    '        addSrc("TR Hub", Boolean(c.trHub && c.trHub.ok), Boolean(c.trHub && c.trHub.reachable), (c.trHub && c.trHub.total) || 0, t("diagStreamsUnit"), (c.trHub && c.trHub.ms) || 0, trTags);' +
    '        const enTags = [{ txt: "4K · " + ((c.enHub && c.enHub.q4k) || 0), cls: (c.enHub && c.enHub.q4k > 0) ? "is-4k" : "" }, { txt: "1080p · " + ((c.enHub && c.enHub.q1080) || 0) }];' +
    '        if (c.enHub && c.enHub.coolingDown > 0) enTags.push({ txt: tf("healthRepoCd", { n: c.enHub.coolingDown }), cls: "is-warn" });' +
    '        addSrc("EN Hub", Boolean(c.enHub && c.enHub.ok), false, (c.enHub && c.enHub.total) || 0, t("diagStreamsUnit"), (c.enHub && c.enHub.ms) || 0, enTags);' +
    '        if (c.torrents && c.torrents.enabled) {' +
    '          const torTags = [{ txt: "4K · " + (c.torrents.q4k || 0), cls: c.torrents.q4k > 0 ? "is-4k" : "" }, { txt: "1080p · " + (c.torrents.q1080 || 0) }, { txt: c.torrents.debrid ? "Debrid" : "P2P" }];' +
    '          addSrc("Torrent", Boolean(c.torrents.ok), true, c.torrents.total || 0, t("diagStreamsUnit"), c.torrents.ms || 0, torTags);' +
    '        }' +
    '        if (c.customStremio && c.customStremio.configured > 0) {' +
    '          addSrc("Stremio", c.customStremio.hits > 0, true, c.customStremio.hits || 0, t("diagStreamsUnit"), null, [{ txt: c.customStremio.configured + " " + t("diagAddonsUnit") }]);' +
    '        }' +
    '        diagGrid.append(infraRow, srcRow);' +
    '      }' +
    '      if (diagHints) {' +
    '        diagHints.innerHTML = "";' +
    '        const hCls = anyErr ? "is-err" : (anyWarn ? "is-warn" : "is-ok");' +
    '        diagHints.className = "diag-hints " + hCls;' +
    '        const icoSvg = anyErr || anyWarn ? "<svg viewBox=\\"0 0 16 16\\" fill=\\"none\\" stroke=\\"currentColor\\" stroke-width=\\"1.7\\" stroke-linecap=\\"round\\" stroke-linejoin=\\"round\\"><circle cx=\\"8\\" cy=\\"8\\" r=\\"6\\"/><path d=\\"M8 5v3.5M8 11h.01\\"/></svg>" : "<svg viewBox=\\"0 0 16 16\\" fill=\\"none\\" stroke=\\"currentColor\\" stroke-width=\\"1.8\\" stroke-linecap=\\"round\\" stroke-linejoin=\\"round\\"><circle cx=\\"8\\" cy=\\"8\\" r=\\"6\\"/><path d=\\"M5.5 8.2l1.7 1.7 3.5-3.6\\"/></svg>";' +
    '        (Array.isArray(j.hints) ? j.hints : []).forEach(h => { const d = document.createElement("div"); d.className = "diag-hint-row"; d.innerHTML = icoSvg; const sp = document.createElement("span"); sp.textContent = h; d.appendChild(sp); diagHints.appendChild(d); });' +
    '      }' +
    '      if (diagResultBox) diagResultBox.classList.remove("hidden");' +
    '    }' +
    '  } catch (_e) {} finally { diagRunBtn.disabled = false; if (runLbl) runLbl.textContent = t("diagRunBtn"); else diagRunBtn.textContent = t("diagRunBtn"); }' +
    '});' +
    'function setMdbMsg(txt, cls) { if (mdbMsgEl) { mdbMsgEl.textContent = txt || ""; mdbMsgEl.className = "cr-msg" + (cls ? (" " + cls) : ""); } if (txt && (cls === "is-ok" || cls === "is-err")) showToast(txt, cls === "is-err" ? "err" : "ok"); }' +
    'function renderMdbLists(items) {' +
    '  lastMdbLists = Array.isArray(items) ? items : [];' +
    '  if (!mdbListEl) return;' +
    '  mdbListEl.innerHTML = "";' +
    '  mdbListEl.classList.toggle("hidden", !lastMdbLists.length);' +
    '  if (lastMdbLists.length) { const ex = document.getElementById("catExtrasDetails"); if (ex) ex.open = true; }' +
    '  if (!lastMdbLists.length) return;' +
    '  lastMdbLists.forEach(it => {' +
    '    const row = document.createElement("div"); row.className = "cr-item";' +
    '    const meta = document.createElement("div"); meta.className = "cr-meta";' +
    '    const top = document.createElement("div"); top.className = "cr-top";' +
    '    const bdg = document.createElement("span"); bdg.className = "cr-badge"; bdg.textContent = "MDBList";' +
    '    const nm = document.createElement("span"); nm.className = "cr-name"; nm.textContent = it.name || it.displayUrl;' +
    '    const st = document.createElement("span"); st.className = "cr-pill"; st.textContent = tf("mdbStats", { movies: it.movieCount || 0, series: it.seriesCount || 0 });' +
    '    top.append(bdg, nm, st);' +
    '    const uEl = document.createElement("div"); uEl.className = "cr-url"; uEl.textContent = it.displayUrl || "";' +
    '    meta.append(top, uEl);' +
    '    const del = document.createElement("button"); del.type = "button"; del.className = "btn btn-flat btn-sm"; del.textContent = t("crRemoveBtn");' +
    '    del.addEventListener("click", async () => {' +
    '      del.disabled = true;' +
    '      try { const r = await apiFetch("/api/mdblist/remove", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: it.id }) }); const j = await r.json(); if (r.ok && j.ok) { renderMdbLists(j.items); setMdbMsg(t("mdbRemoved"), "is-ok"); } else setMdbMsg((j && j.error) || t("crRemoveErr"), "is-err"); } catch (_e) { setMdbMsg(t("crConnErr"), "is-err"); } finally { del.disabled = false; }' +
    '    });' +
    '    row.append(meta, del); mdbListEl.appendChild(row);' +
    '  });' +
    '}' +
    'async function loadMdbLists() { try { const r = await apiFetch("/api/mdblist"); const j = await r.json(); if (r.ok && j && j.ok) renderMdbLists(j.items); } catch (_e) {} }' +
    'if (mdbAddBtn) mdbAddBtn.addEventListener("click", async () => {' +
    '  const url = mdbUrlInp ? mdbUrlInp.value.trim() : "";' +
    '  if (!url) { setMdbMsg(t("crNeedUrl"), "is-err"); return; }' +
    '  mdbAddBtn.disabled = true; setMdbMsg(t("mdbAdding"), "");' +
    '  try {' +
    '    const r = await apiFetch("/api/mdblist/add", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url, name: mdbNameInp ? mdbNameInp.value.trim() : "", apiKey: mdbKeyInp ? mdbKeyInp.value.trim() : "" }) });' +
    '    const j = await r.json().catch(() => null);' +
    '    if (r.ok && j && j.ok) { if (mdbUrlInp) mdbUrlInp.value = ""; if (mdbNameInp) mdbNameInp.value = ""; if (mdbKeyInp) mdbKeyInp.value = ""; renderMdbLists(j.items); setMdbMsg(t("mdbAdded"), "is-ok"); }' +
    '    else setMdbMsg((j && j.error) || t("crAddErr"), "is-err");' +
    '  } catch (_e) { setMdbMsg(t("crConnErr"), "is-err"); } finally { mdbAddBtn.disabled = false; }' +
    '});' +
    'document.querySelectorAll(".seg button[data-trcatlang]").forEach(b => b.addEventListener("click", () => { trCatLangMode = (b.dataset.trcatlang === "all" || b.dataset.trcatlang === "custom") ? b.dataset.trcatlang : "single"; document.querySelectorAll(".seg button[data-trcatlang]").forEach(x => x.classList.toggle("is-active", x.dataset.trcatlang === trCatLangMode)); syncTrCatHints(); renderCatalogVis(); syncOutputUrl(true); }));' +
    'if (trCatLangSel) trCatLangSel.addEventListener("change", () => { trCatLang = trCatLangSel.value || ""; renderCatalogVis(); syncOutputUrl(true); });' +
    'document.querySelectorAll(".seg button[data-trcatmerge]").forEach(b => b.addEventListener("click", () => { trCatMerge = b.dataset.trcatmerge === "1"; document.querySelectorAll(".seg button[data-trcatmerge]").forEach(x => x.classList.toggle("is-active", (x.dataset.trcatmerge === "1") === trCatMerge)); syncTrCatHints(); renderCatalogVis(); syncOutputUrl(true); }));' +
    'function setTrCatEnabled(v) { if (trCatOnEl) trCatOnEl.checked = v; if (trCatOnAltEl) trCatOnAltEl.checked = v; if (trCatChipsEl) trCatChipsEl.classList.toggle("hidden", !v); renderCatalogVis(); renderPreview(); syncOutputUrl(true); }' +
    'if (trCatOnEl) trCatOnEl.addEventListener("change", () => setTrCatEnabled(trCatOnEl.checked));' +
    'if (trCatOnAltEl) trCatOnAltEl.addEventListener("change", () => setTrCatEnabled(trCatOnAltEl.checked));' +
    'trCatInputs.forEach(inp => inp.addEventListener("change", () => { const lb = inp.closest(".trcat-chip"); if (lb) lb.classList.toggle("is-on", inp.checked); renderCatalogVis(); syncOutputUrl(true); }));' +
    'if (catVisAllOnBtn) catVisAllOnBtn.addEventListener("click", () => { offCatSet.clear(); if (trCatOnEl) trCatOnEl.checked = true; if (liveTvOnEl) liveTvOnEl.checked = true; if (ktOnEl) ktOnEl.checked = true; ktPlatInputs.forEach(inp => setKtPlatChecked(inp.dataset.ktplat, true)); const ls = langOrder.length ? langOrder.slice() : ["en", "tr"]; ls.forEach(c => { offLtvSet.delete(c); offLtvSet.delete("kt_" + c); }); syncControlStates(); loadKtChannels(false); renderLiveTvGroups(); renderKtGroups(); renderCatLangQuickChips(); renderCatalogVis(); renderPreview(); syncOutputUrl(true); });' +
    'if (catVisAllOffBtn) catVisAllOffBtn.addEventListener("click", () => { if (trCatOnEl) trCatOnEl.checked = false; if (liveTvOnEl) liveTvOnEl.checked = false; if (ktOnEl) ktOnEl.checked = false; syncControlStates(); renderLiveTvGroups(); renderKtGroups(); renderCatLangQuickChips(); renderCatalogVis(); renderPreview(); syncOutputUrl(true); });' +
    'failoverInp.addEventListener("input", () => { failoverAuto = false; syncControlStates(); syncOutputUrl(true); });' +
    'const commitFailoverInp = () => { failoverAuto = false; failoverInp.value = clamp(failoverInp.value, 5, 45); syncControlStates(); syncOutputUrl(true); };' +
    'failoverInp.addEventListener("change", commitFailoverInp);' +
    'failoverInp.addEventListener("blur", commitFailoverInp);' +
    'bindClampedNumber(timeoutInp, 10, 34);' +
    'document.querySelectorAll("[data-qgroup=timeoutSec] .qchip").forEach(btn => btn.addEventListener("click", () => { timeoutInp.value = btn.dataset.val; syncControlStates(); syncOutputUrl(true); }));' +
    'document.querySelectorAll(".seg button[data-stopmode]").forEach(b => b.addEventListener("click", () => {' +
    '  stopMode = b.dataset.stopmode;' +
    '  syncControlStates(); syncOutputUrl(true);' +
    '}));' +
    'stopAutoOnEl.addEventListener("change", () => { showAutoStop(); if (getStopString() === "time") { stopSels[0].value = "1080p"; syncArcSelects(); } syncControlStates(); syncOutputUrl(true); });' +
    'bindClampedNumber(stopMbpsInp, 0, 100);' +
    'bindClampedNumber(stopCountInp, 1, 10);' +
    'stopSels.forEach(s => s.addEventListener("change", () => { syncOutputUrl(true); }));' +
    'if (torMinSeedInp) bindClampedNumber(torMinSeedInp, 0, 500);' +
    'if (torDebridSel) torDebridSel.addEventListener("change", () => { syncControlStates(); syncOutputUrl(true); });' +
    'if (torDebridKeyInp) torDebridKeyInp.addEventListener("input", () => { syncOutputUrl(true); });' +
    'if (mixOnEl) mixOnEl.addEventListener("change", () => { syncControlStates(); renderPreview(); syncOutputUrl(true); });' +
    'if (mixOnQuickEl) mixOnQuickEl.addEventListener("change", () => { if (mixOnEl) mixOnEl.checked = mixOnQuickEl.checked; syncControlStates(); renderPreview(); syncOutputUrl(true); });' +
    'if (mixOnlyOnEl) mixOnlyOnEl.addEventListener("change", () => { syncControlStates(); renderPreview(); syncOutputUrl(true); });' +
    'if (mixSyncOnEl) mixSyncOnEl.addEventListener("change", () => { syncOutputUrl(true); });' +
    'if (mixTorOnEl) mixTorOnEl.addEventListener("change", () => { mixTorUserTouched = true; syncOutputUrl(true); });' +
    'if (mixP2pOnEl) mixP2pOnEl.addEventListener("change", () => { syncOutputUrl(true); });' +
    'if (mixBySel) mixBySel.addEventListener("change", () => { syncOutputUrl(true); });' +
    'if (mixAudSel) mixAudSel.addEventListener("change", () => { syncOutputUrl(true); });' +
    'document.querySelectorAll(".seg button[data-mixmode]").forEach(b => b.addEventListener("click", () => { mixMode = (b.dataset.mixmode === "both" || b.dataset.mixmode === "mixhub") ? b.dataset.mixmode : "hub"; syncControlStates(); renderPreview(); syncOutputUrl(true); }));' +
    'document.querySelectorAll(".seg button[data-mixlim]").forEach(b => b.addEventListener("click", () => { mixLim = clamp(b.dataset.mixlim, 1, 3); syncControlStates(); syncOutputUrl(true); }));' +
    'document.querySelectorAll(".seg button[data-mixscope]").forEach(b => b.addEventListener("click", () => { mixScope = b.dataset.mixscope === "custom" ? "custom" : "all"; syncControlStates(); syncOutputUrl(true); }));' +
    'document.querySelectorAll(".seg button[data-mixqualscope]").forEach(b => b.addEventListener("click", () => { mixQualScope = b.dataset.mixqualscope === "custom" ? "custom" : "all"; syncControlStates(); syncOutputUrl(true); }));' +
    'document.querySelectorAll(".step-btn").forEach(btn => btn.addEventListener("click", () => {' +
    '  const inp = document.getElementById(btn.dataset.target);' +
    '  if (!inp) return;' +
    '  const delta = parseInt(btn.dataset.step, 10) || 0;' +
    '  if (btn.dataset.target === "failoverInp") failoverAuto = false;' +
    '  inp.value = clamp((parseInt(inp.value, 10) || 0) + delta, parseInt(inp.min, 10) || 0, parseInt(inp.max, 10) || 200);' +
    '  syncControlStates(); syncOutputUrl(true);' +
    '}));' +
    'document.querySelectorAll("[data-qgroup=qlimAll] .qchip").forEach(btn => btn.addEventListener("click", () => { qlimAllInp.value = btn.dataset.val; syncControlStates(); syncOutputUrl(true); }));' +
    'document.querySelectorAll("[data-qgroup=hubLim] .qchip").forEach(btn => btn.addEventListener("click", () => { hubLimInp.value = btn.dataset.val; syncControlStates(); syncOutputUrl(true); }));' +
    'document.querySelectorAll("[data-qgroup=failoverSec] .qchip").forEach(btn => btn.addEventListener("click", () => { if (btn.dataset.val === "auto") { failoverAuto = true; syncControlStates(); syncOutputUrl(true); fetchNetSpeed(false); } else { failoverAuto = false; failoverInp.value = btn.dataset.val; syncControlStates(); syncOutputUrl(true); } }));' +
    'document.querySelectorAll("[data-qgroup=torMinSeed] .qchip").forEach(btn => btn.addEventListener("click", () => { if (!torMinSeedInp) return; torMinSeedInp.value = btn.dataset.val; syncControlStates(); syncOutputUrl(true); }));' +
    'const blListEl = document.getElementById("blList");' +
    'const blCountEl = document.getElementById("blCount");' +
    'const blMediaInp = document.getElementById("blMediaInp");' +
    'const blProvInp = document.getElementById("blProvInp");' +
    'const blUrlInp = document.getElementById("blUrlInp");' +
    'function renderBlacklist(items) {' +
    '  const arr = Array.isArray(items) ? items : [];' +
    '  lastBlItems = arr;' +
    '  blCountEl.textContent = tf("blCount", { n: arr.length });' +
    '  blListEl.innerHTML = "";' +
    '  if (!arr.length) { const sp = document.createElement("div"); sp.className = "bl-empty"; sp.textContent = t("blEmpty"); blListEl.appendChild(sp); return; }' +
    '  arr.forEach(it => {' +
    '    const row = document.createElement("div"); row.className = "bl-item";' +
    '    const meta = document.createElement("div"); meta.className = "bl-meta";' +
    '    const top = document.createElement("div"); top.className = "bl-top";' +
    '    const prov = document.createElement("span"); prov.className = "bl-prov"; prov.textContent = it.provider || t("blUrlEntry");' +
    '    const tag = document.createElement("span"); const isAuto = String(it.reason || "").startsWith("auto"); tag.className = "bl-tag " + (isAuto ? "is-auto" : "is-man");' +
    '    tag.textContent = it.reason === "auto_timeout" ? t("blAutoTimeout") : it.reason === "auto_error" ? t("blAutoError") : t("blManual");' +
    '    const mk = document.createElement("span"); mk.className = "bl-tag"; mk.textContent = it.mediaKey === "*" ? t("blAllMedia") : (it.mediaLabel || it.mediaKey);' +
    '    const dt = it.createdAt ? new Date(it.createdAt).toLocaleString(activeLocale()) : "";' +
    '    top.append(prov, tag, mk);' +
    '    if (dt) { const dtEl = document.createElement("span"); dtEl.className = "bl-date"; dtEl.textContent = dt; top.appendChild(dtEl); }' +
    '    meta.appendChild(top);' +
    '    if (it.url) { const sub = document.createElement("div"); sub.className = "bl-sub"; sub.textContent = it.url; sub.title = it.url; meta.appendChild(sub); }' +
    '    const del = document.createElement("button"); del.type = "button"; del.className = "bl-del"; del.textContent = t("remove");' +
    '    del.addEventListener("click", async () => {' +
    '      if (del.disabled) return;' +
    '      del.disabled = true;' +
    '      try {' +
    '        const r = await apiFetch("/api/blacklist/remove", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: it.id }) });' +
    '        if (!r.ok) throw new Error("HTTP " + r.status);' +
    '        const j = await r.json();' +
    '        renderBlacklist(j.items);' +
    '      } catch (_e) { del.disabled = false; setStatus(t("blRemoveErr"), 3500, true); }' +
    '    });' +
    '    row.append(meta, del); blListEl.appendChild(row);' +
    '  });' +
    '}' +
    'async function loadBlacklistUi() { try { const r = await apiFetch("/api/blacklist"); if (!r.ok) throw new Error("HTTP " + r.status); const j = await r.json(); renderBlacklist(j.items); } catch (_e) { lastBlItems = null; blListEl.innerHTML = ""; const sp = document.createElement("div"); sp.className = "bl-empty"; sp.textContent = t("blReadErr"); blListEl.appendChild(sp); } }' +
    'document.getElementById("blRefreshBtn").addEventListener("click", loadBlacklistUi);' +
    'document.getElementById("blClearBtn").addEventListener("click", async () => {' +
    '  if (!confirm(t("blClearConfirm"))) return;' +
    '  try {' +
    '    const r = await apiFetch("/api/blacklist/clear", { method: "POST" });' +
    '    if (!r.ok) throw new Error("HTTP " + r.status);' +
    '    const j = await r.json();' +
    '    renderBlacklist(j.items);' +
    '  } catch (_e) { setStatus(t("blClearErr"), 3500, true); }' +
    '});' +
    'document.getElementById("blAddBtn").addEventListener("click", async () => {' +
    '  const provider = blProvInp.value.trim(); const url = blUrlInp.value.trim(); const mediaKey = blMediaInp.value.trim() || "*";' +
    '  if (!provider && !url) return;' +
    '  try {' +
    '    const r = await apiFetch("/api/blacklist/add", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mediaKey, mediaLabel: mediaKey, provider, url }) });' +
    '    if (!r.ok) throw new Error("HTTP " + r.status);' +
    '    const j = await r.json();' +
    '    renderBlacklist(j.items);' +
    '    blMediaInp.value = ""; blProvInp.value = ""; blUrlInp.value = "";' +
    '  } catch (_e) { setStatus(t("blAddErr"), 3500, true); }' +
    '});' +
    'document.getElementById("qAll").addEventListener("click", () => { qInputs.forEach(i => i.checked = true); syncControlStates(); syncOutputUrl(true); });' +
    'document.getElementById("qNo4k").addEventListener("click", () => { qInputs.forEach(i => i.checked = (i.value !== "2160p")); syncControlStates(); syncOutputUrl(true); });' +
    'document.getElementById("q1080").addEventListener("click", () => { qInputs.forEach(i => i.checked = (i.value === "2160p" || i.value === "1440p" || i.value === "1080p")); syncControlStates(); syncOutputUrl(true); });' +
    'document.querySelectorAll(".seg button[data-install]").forEach(b => b.addEventListener("click", () => {' +
    '  installMode = b.dataset.install;' +
    '  document.querySelectorAll(".seg button[data-install]").forEach(x => x.classList.toggle("is-active", x === b));' +
    '  saveUiPrefs(); renderPreview(); syncOutputUrl(false);' +
    '}));' +
    'document.querySelectorAll(".seg button[data-linkmode]").forEach(b => b.addEventListener("click", () => {' +
    '  linkMode = b.dataset.linkmode;' +
    '  document.querySelectorAll(".seg button[data-linkmode]").forEach(x => x.classList.toggle("is-active", x === b));' +
    '  saveUiPrefs(); renderPreview(); syncOutputUrl(false);' +
    '}));' +
    'const lanBoxEl = document.getElementById("lanBox"); let lanPendingNext = null;' +
    'const lanAccessToggle = document.getElementById("lanAccessToggle");' +
    'const lanStatusBadge = document.getElementById("lanStatusBadge");' +
    'const lanRefreshBtn = document.getElementById("lanRefreshBtn");' +
    'const lanDetailsEl = document.getElementById("lanDetails");' +
    'const lanTargetSeg = document.getElementById("lanTargetSeg");' +
    'const lanIpChips = document.getElementById("lanIpChips");' +
    'const lanHintEl = document.getElementById("lanHint");' +
    'function normalizeLanSelection() {' +
    '  const list = Array.isArray(lanState.ips) ? lanState.ips : [];' +
    '  if (!list.length) { activeLanIp = ""; hostMode = "local"; return; }' +
    '  if (!activeLanIp || !list.some(x => x.ip === activeLanIp)) {' +
    '    activeLanIp = lanState.primaryIp && list.some(x => x.ip === lanState.primaryIp) ? lanState.primaryIp : list[0].ip;' +
    '  }' +
    '  if (!lanState.enabled) hostMode = "local";' +
    '}' +
    'function renderLanUi() {' +
    '  normalizeLanSelection();' +
    '  const on = Boolean(lanState.enabled);' +
    '  const list = Array.isArray(lanState.ips) ? lanState.ips : [];' +
    '  if (lanBoxEl) { lanBoxEl.classList.toggle("is-on", on); lanBoxEl.classList.toggle("is-busy", Boolean(lanBusy)); }' +
    '  const lanDispOn = (lanBusy && lanPendingNext !== null) ? lanPendingNext : on;' +
    '  if (lanAccessToggle) { lanAccessToggle.checked = lanDispOn; lanAccessToggle.disabled = Boolean(lanState.envLocked || lanBusy); }' +
    '  if (lanRefreshBtn) {' +
    '    lanRefreshBtn.classList.toggle("hidden", !on);' +
    '    lanRefreshBtn.disabled = lanBusy;' +
    '    lanRefreshBtn.title = t("lanRefreshTitle");' +
    '    lanRefreshBtn.setAttribute("aria-label", t("lanRefreshTitle"));' +
    '  }' +
    '  if (lanStatusBadge) {' +
    '    lanStatusBadge.classList.toggle("is-on", on && !lanBusy);' +
    '    lanStatusBadge.textContent = lanBusy ? t("lanStatusBusy") : (lanState.envLocked ? t("lanStatusEnv") : (on ? t("lanStatusOn") : t("lanStatusOff")));' +
    '  }' +
    '  if (lanDetailsEl) lanDetailsEl.classList.toggle("hidden", !on);' +
    '  const showTargetSeg = on && list.length > 0 && !isLanIpPageOrigin();' +
    '  if (lanTargetSeg) {' +
    '    lanTargetSeg.classList.toggle("hidden", !showTargetSeg);' +
    '    lanTargetSeg.querySelectorAll("button[data-hostmode]").forEach(b => b.classList.toggle("is-active", b.dataset.hostmode === hostMode));' +
    '  }' +
    '  if (lanIpChips) {' +
    '    lanIpChips.innerHTML = "";' +
    '    const showChips = on && list.length > 0 && (hostMode === "lan" || isLanIpPageOrigin());' +
    '    lanIpChips.classList.toggle("hidden", !showChips);' +
    '    if (showChips) {' +
    '      list.forEach(item => {' +
    '        const btn = document.createElement("button");' +
    '        btn.type = "button";' +
    '        btn.className = "lan-ip-chip" + (item.ip === activeLanIp ? " is-active" : "");' +
    '        const codeEl = document.createElement("code"); codeEl.textContent = item.ip;' +
    '        btn.appendChild(codeEl);' +
    '        if (item.iface) {' +
    '          const ifEl = document.createElement("span"); ifEl.className = "lan-iface"; ifEl.textContent = item.iface;' +
    '          btn.appendChild(ifEl);' +
    '        }' +
    '        btn.addEventListener("click", () => { activeLanIp = item.ip; hostMode = "lan"; saveUiPrefs(); renderLanUi(); syncOutputUrl(false); });' +
    '        lanIpChips.appendChild(btn);' +
    '      });' +
    '    }' +
    '  }' +
    '  if (lanHintEl) {' +
    '    lanHintEl.classList.toggle("is-err", Boolean(lanErrMsg));' +
    '    if (lanErrMsg) lanHintEl.textContent = lanErrMsg;' +
    '    else if (lanState.envLocked) lanHintEl.textContent = tf("lanHintEnv", { host: lanState.bindHost || "0.0.0.0" });' +
    '    else if (!on) lanHintEl.textContent = t("lanHintOff");' +
    '    else if (!list.length) lanHintEl.textContent = t("lanHintNoIp");' +
    '    else lanHintEl.textContent = t(lanState.platform === "win32" ? "lanHintOnWin" : "lanHintOn");' +
    '  }' +
    '}' +
    'document.querySelectorAll("#lanTargetSeg button[data-hostmode]").forEach(b => b.addEventListener("click", () => {' +
    '  hostMode = b.dataset.hostmode === "lan" ? "lan" : "local";' +
    '  saveUiPrefs(); renderLanUi(); syncOutputUrl(false);' +
    '}));' +
    'async function refreshLanStatus() {' +
    '  lanBusy = true; lanErrMsg = ""; renderLanUi();' +
    '  try {' +
    '    const r = await apiFetch("/api/network/status?t=" + Date.now(), { cache: "no-store" });' +
    '    const j = await r.json().catch(() => null);' +
    '    if (r.ok && j && j.ok) { lanState = Object.assign({}, lanState, j); }' +
    '  } catch (_e) {} finally { lanBusy = false; renderLanUi(); syncOutputUrl(false); }' +
    '}' +
    'if (lanRefreshBtn) lanRefreshBtn.addEventListener("click", refreshLanStatus);' +
    'if (lanAccessToggle) lanAccessToggle.addEventListener("change", async () => {' +
    '  if (lanState.envLocked || lanBusy) return;' +
    '  const next = Boolean(lanAccessToggle.checked);' +
    '  lanPendingNext = next; lanBusy = true; lanErrMsg = ""; renderLanUi();' +
    '  try {' +
    '    const r = await apiFetch("/api/network/lan", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled: next }) });' +
    '    const j = await r.json().catch(() => null);' +
    '    if (!r.ok || !j || !j.ok) throw new Error((j && j.error) || ("HTTP " + r.status));' +
    '    lanState = Object.assign({}, lanState, j, { enabled: next });' +
    '    if (j.rebindPending) {' +
    '      for (let attempt = 0; attempt < 4; attempt++) {' +
    '        await new Promise(res => setTimeout(res, 220));' +
    '        try { const sr = await apiFetch("/api/network/status?t=" + Date.now(), { cache: "no-store" }); const sj = await sr.json().catch(() => null); if (sr.ok && sj && sj.ok) { lanState = Object.assign({}, lanState, sj); if (Boolean(sj.enabled) === next) break; } } catch (_e) {}' +
    '      }' +
    '    }' +
    '    if (lanState.enabled && lanState.ips && lanState.ips.length) { hostMode = "lan"; activeLanIp = activeLanIp && lanState.ips.some(x => x.ip === activeLanIp) ? activeLanIp : (lanState.primaryIp || lanState.ips[0].ip); }' +
    '    else { hostMode = "local"; }' +
    '    saveUiPrefs();' +
    '  } catch (err) {' +
    '    lanErrMsg = tf("lanErrToggle", { err: (err && err.message) || "error" });' +
    '    lanState.enabled = !next;' +
    '  } finally {' +
    '    lanBusy = false; lanPendingNext = null; renderLanUi(); syncOutputUrl(false);' +
    '  }' +
    '});' +
    'let autoStartState = Object.assign({ enabled: true, supported: true, platform: "", method: "", envLocked: false, noteKey: "" }, INIT_AUTOSTART || {});' +
    'let autoStartBusy = false;' +
    'let autoStartErrState = { key: "", text: "" };' +
    'const autoStartToggle = document.getElementById("autoStartToggle");' +
    'const autoStartMsg = document.getElementById("autoStartMsg");' +
    'function renderAutoStartUi() {' +
    '  if (autoStartToggle) {' +
    '    autoStartToggle.checked = Boolean(autoStartState.enabled);' +
    '    autoStartToggle.disabled = Boolean(autoStartBusy || autoStartState.envLocked || autoStartState.supported === false);' +
    '  }' +
    '  if (autoStartMsg) {' +
    '    let txt = ""; let cls = "";' +
    '    if (autoStartErrState.key || autoStartErrState.text) {' +
    '      txt = autoStartErrState.key ? t(autoStartErrState.key) : autoStartErrState.text;' +
    '      cls = "is-err";' +
    '    } else if (autoStartState.envLocked) {' +
    '      txt = t("autoStartEnvLocked");' +
    '    } else if (autoStartState.supported === false) {' +
    '      txt = t("autoStartUnsupported");' +
    '    } else if (autoStartState.noteKey) {' +
    '      txt = t(autoStartState.noteKey);' +
    '    }' +
    '    autoStartMsg.textContent = txt;' +
    '    autoStartMsg.className = "cr-msg" + (cls ? (" " + cls) : "") + (txt ? "" : " hidden");' +
    '  }' +
    '}' +
    'async function refreshAutoStartStatus() {' +
    '  try {' +
    '    const r = await apiFetch("/api/autostart/status?t=" + Date.now(), { cache: "no-store" });' +
    '    const j = await r.json().catch(() => null);' +
    '    if (r.ok && j && j.ok !== false) {' +
    '      autoStartState = Object.assign({}, autoStartState, {' +
    '        enabled: typeof j.enabled === "boolean" ? j.enabled : autoStartState.enabled,' +
    '        supported: typeof j.supported === "boolean" ? j.supported : autoStartState.supported,' +
    '        platform: typeof j.platform === "string" ? j.platform : autoStartState.platform,' +
    '        method: typeof j.method === "string" ? j.method : autoStartState.method,' +
    '        envLocked: typeof j.envLocked === "boolean" ? j.envLocked : autoStartState.envLocked,' +
    '        noteKey: typeof j.noteKey === "string" ? j.noteKey : "",' +
    '      });' +
    '    }' +
    '  } catch (_e) {}' +
    '  try {' +
    '    if (window.LanettirrAndroid && typeof window.LanettirrAndroid.getAutoStartEnabled === "function") {' +
    '      autoStartState.enabled = Boolean(window.LanettirrAndroid.getAutoStartEnabled());' +
    '    }' +
    '  } catch (_e) {}' +
    '  renderAutoStartUi();' +
    '}' +
    'if (autoStartToggle) autoStartToggle.addEventListener("change", async () => {' +
    '  if (autoStartBusy || autoStartState.envLocked || autoStartState.supported === false) return;' +
    '  const prev = Boolean(autoStartState.enabled);' +
    '  const next = Boolean(autoStartToggle.checked);' +
    '  autoStartBusy = true;' +
    '  autoStartErrState = { key: "", text: "" };' +
    '  autoStartToggle.disabled = true;' +
    '  try {' +
    '    const r = await apiFetch("/api/autostart", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled: next }) });' +
    '    const j = await r.json().catch(() => null);' +
    '    if (!r.ok || !j || j.ok === false) throw new Error((j && j.error) || ("HTTP " + r.status));' +
    '    autoStartState = Object.assign({}, autoStartState, {' +
    '      enabled: typeof j.enabled === "boolean" ? j.enabled : next,' +
    '      supported: typeof j.supported === "boolean" ? j.supported : autoStartState.supported,' +
    '      platform: typeof j.platform === "string" ? j.platform : autoStartState.platform,' +
    '      method: typeof j.method === "string" ? j.method : autoStartState.method,' +
    '      envLocked: typeof j.envLocked === "boolean" ? j.envLocked : autoStartState.envLocked,' +
    '      noteKey: typeof j.noteKey === "string" ? j.noteKey : "",' +
    '    });' +
    '    try { if (window.LanettirrAndroid && typeof window.LanettirrAndroid.setAutoStartEnabled === "function") window.LanettirrAndroid.setAutoStartEnabled(Boolean(autoStartState.enabled)); } catch (_e) {}' +
    '    setStatus(t(autoStartState.enabled ? "autoStartSavedOn" : "autoStartSavedOff"), 3000, false);' +
    '  } catch (err) {' +
    '    autoStartState.enabled = prev;' +
    '    autoStartErrState = (err && err.message) ? { key: "", text: t("autoStartErr") + " (" + err.message + ")" } : { key: "autoStartErr", text: "" };' +
    '    setStatus(t("autoStartErr"), 3500, true);' +
    '  } finally {' +
    '    autoStartBusy = false; renderAutoStartUi();' +
    '  }' +
    '});' +
    'refreshAutoStartStatus();' +
    'async function saveToServer(silent) {' +
    '  try {' +
    '    const res = await apiFetch("/api/save-config", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ cfg: lastCfgStr }) });' +
    '    if (res.ok) { savedCfgSnapshot = lastCfgStr; savedLangOrder = langOrder.slice(); const sb = document.getElementById("saveBtn"); if (sb) sb.classList.remove("is-dirty"); const fsb = document.getElementById("floatSaveBar"); if (fsb) fsb.classList.remove("is-show"); }' +
    '    if (res.ok && !silent) showToast(t("stSaved"), "red", 5500);' +
    '    else if (!res.ok && !silent) setStatus(t("stSaveErr"), 3500, true);' +
    '    return res.ok;' +
    '  } catch (_e) { if (!silent) setStatus(t("stSaveErr"), 3500, true); return false; }' +
    '}' +
    'document.getElementById("saveBtn").addEventListener("click", () => saveToServer(false));' +
    'const floatSaveBtn = document.getElementById("floatSaveBtn"); if (floatSaveBtn) floatSaveBtn.addEventListener("click", () => saveToServer(false));' +
    'const floatCancelBtn = document.getElementById("floatCancelBtn"); if (floatCancelBtn) floatCancelBtn.addEventListener("click", () => { try { localStorage.removeItem(STORAGE_KEY); } catch (_e) {} window.location.reload(); });' +
    'sbtn.addEventListener("click", async (e) => {' +
    '  const hasAndroidBridge = Boolean(window.LanettirrAndroid && typeof window.LanettirrAndroid.openExternal === "function");' +
    '  const needsSave = linkMode === "saved" && savedCfgSnapshot !== lastCfgStr;' +
    '  if (hasAndroidBridge) {' +
    '    e.preventDefault();' +
    '    if (needsSave) await saveToServer(true);' +
    '    try { window.LanettirrAndroid.openExternal(sbtn.href); } catch (_) { window.location.href = sbtn.href; }' +
    '    return;' +
    '  }' +
    '  if (needsSave) {' +
    '    e.preventDefault();' +
    '    await saveToServer(true);' +
    '    window.location.href = sbtn.href;' +
    '  }' +
    '});' +
    'document.getElementById("presetAllLangs").addEventListener("click", () => {' +
    '  const allSelected = inputs.length > 0 && inputs.every(i => i.checked);' +
    '  inputs.forEach(i => i.checked = !allSelected);' +
    '  langOrder = allSelected ? [] : inputs.map(i => i.value);' +
    '  syncControlStates(); renderRepoGroups(); renderLiveTvGroups(); renderHubOrder(); renderPreview(); syncOutputUrl(true);' +
    '});' +
    'document.getElementById("clearBtn").addEventListener("click", () => {' +
    '  inputs.forEach(i => i.checked = false);' +
    '  langOrder = [];' +
    '  syncControlStates(); renderRepoGroups(); renderLiveTvGroups(); renderHubOrder(); renderPreview(); syncOutputUrl(true);' +
    '});' +
    'document.getElementById("reposAllOn").addEventListener("click", () => { disabledRepos.clear(); disabledProvs.clear(); renderRepoGroups(); syncOutputUrl(true); });' +
    'document.getElementById("reposAllOff").addEventListener("click", () => { const ls = langOrder.length ? langOrder : ["en", "tr"]; ls.forEach(c => (REPOS_BY_LANG[c] || []).forEach(r => disabledRepos.add(r.id))); renderRepoGroups(); syncOutputUrl(true); });' +
    'async function copyText(str) {' +
    '  const val = String(str == null ? "" : str);' +
    '  try {' +
    '    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {' +
    '      await navigator.clipboard.writeText(val);' +
    '      return true;' +
    '    }' +
    '  } catch (_e) {}' +
    '  try {' +
    '    const ta = document.createElement("textarea");' +
    '    ta.value = val;' +
    '    ta.setAttribute("readonly", "");' +
    '    ta.style.position = "fixed";' +
    '    ta.style.top = "-9999px";' +
    '    ta.style.left = "-9999px";' +
    '    ta.style.opacity = "0";' +
    '    document.body.appendChild(ta);' +
    '    ta.focus();' +
    '    ta.select();' +
    '    if (typeof ta.setSelectionRange === "function") ta.setSelectionRange(0, val.length);' +
    '    const ok = typeof document.execCommand === "function" && document.execCommand("copy");' +
    '    ta.remove();' +
    '    return Boolean(ok);' +
    '  } catch (_e) {' +
    '    return false;' +
    '  }' +
    '}' +
    'const outCopyBtn = document.getElementById("outCopyBtn");' +
    'const donCardEl = document.getElementById("donCard");' +
    'const donToggleBtn = document.getElementById("donToggleBtn");' +
    'if (donCardEl && donToggleBtn) {' +
    '  const DON_COLLAPSE_KEY = "lanettirr_don_collapsed";' +
    '  const setDonCollapsed = (v) => {' +
    '    donCardEl.classList.toggle("is-collapsed", v);' +
    '    donToggleBtn.setAttribute("aria-expanded", v ? "false" : "true");' +
    '  };' +
    '  try { if (localStorage.getItem(DON_COLLAPSE_KEY) === "1") setDonCollapsed(true); } catch (_e) {}' +
    '  donToggleBtn.addEventListener("click", () => {' +
    '    const next = !donCardEl.classList.contains("is-collapsed");' +
    '    setDonCollapsed(next);' +
    '    try { localStorage.setItem(DON_COLLAPSE_KEY, next ? "1" : "0"); } catch (_e) {}' +
    '  });' +
    '}' +
    'const topnavEl = document.querySelector(".topnav");' +
    'const syncTopnavH = () => {' +
    '  if (!topnavEl) return;' +
    '  const h = Math.round(topnavEl.getBoundingClientRect().height);' +
    '  if (h > 0) document.documentElement.style.setProperty("--topnav-h", h + "px");' +
    '};' +
    'syncTopnavH();' +
    'window.addEventListener("resize", syncTopnavH);' +
    'if (typeof ResizeObserver === "function" && topnavEl) { try { new ResizeObserver(syncTopnavH).observe(topnavEl); } catch (_e) {} }' +
    'const settingsJumpEl = document.getElementById("settingsJumpBar");' +
    'if (settingsJumpEl) {' +
    '  const jLinks = [...settingsJumpEl.querySelectorAll("a[href^=\\"#\\"]")];' +
    '  const setJumpActive = (hash) => {' +
    '    let activeEl = null;' +
    '    jLinks.forEach(a => { const on = a.getAttribute("href") === hash; a.classList.toggle("is-active", on); if (on) activeEl = a; });' +
    '    if (activeEl && settingsJumpEl.scrollWidth > settingsJumpEl.clientWidth + 1) {' +
    '      const left = Math.max(0, activeEl.offsetLeft - Math.max(0, (settingsJumpEl.clientWidth - activeEl.offsetWidth) / 2));' +
    '      try { settingsJumpEl.scrollTo({ left, behavior: "smooth" }); } catch (_e) { settingsJumpEl.scrollLeft = left; }' +
    '    }' +
    '  };' +
    '  jLinks.forEach(a => a.addEventListener("click", () => setJumpActive(a.getAttribute("href"))));' +
    '  settingsJumpEl.addEventListener("wheel", (e) => {' +
    '    if (settingsJumpEl.scrollWidth <= settingsJumpEl.clientWidth + 1) return;' +
    '    const d = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;' +
    '    if (!d) return;' +
    '    e.preventDefault();' +
    '    settingsJumpEl.scrollLeft += d;' +
    '  }, { passive: false });' +
    '  if (typeof IntersectionObserver === "function") {' +
    '    const io = new IntersectionObserver((entries) => {' +
    '      const vis = entries.filter(e => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);' +
    '      if (vis.length && vis[0].target && vis[0].target.id) setJumpActive("#" + vis[0].target.id);' +
    '    }, { rootMargin: "-128px 0px -60% 0px", threshold: 0 });' +
    '    jLinks.forEach(a => { const tEl = document.getElementById(a.getAttribute("href").slice(1)); if (tEl) io.observe(tEl); });' +
    '  }' +
    '}' +
    'if (outCopyBtn) outCopyBtn.addEventListener("click", async () => {' +
    '  if (linkMode === "saved") await saveToServer(true);' +
    '  const copied = await copyText(out.textContent);' +
    '  if (copied) { outCopyBtn.classList.add("is-ok"); setTimeout(() => outCopyBtn.classList.remove("is-ok"), 1200); }' +
    '  setStatus(copied ? (linkMode === "saved" ? t("stSavedCopied") : t("stCopied")) : t("stSelectCopy"), copied ? 2500 : 3000, false);' +
    '});' +
    'function encodeQrMatrix(str) {' +
    '  const bytes = Array.from(new TextEncoder().encode(String(str || "")));' +
    '  const VER = [null,[26,7,1,19,0,0],[44,10,1,34,0,0],[70,15,1,55,0,0],[100,20,1,80,0,0],[134,26,1,108,0,0],[172,18,2,68,0,0],[196,20,2,78,0,0],[242,24,2,97,0,0],[292,30,2,116,0,0],[346,18,2,68,2,69]];' +
    '  const ALIGN = [null,[],[6,18],[6,22],[6,26],[6,30],[6,34],[6,22,38],[6,24,42],[6,26,46],[6,28,50]];' +
    '  let ver = 0;' +
    '  for (let v = 1; v <= 10; v++) { const capBits = (VER[v][2]*VER[v][3] + VER[v][4]*VER[v][5]) * 8; if (4 + (v < 10 ? 8 : 16) + bytes.length * 8 <= capBits) { ver = v; break; } }' +
    '  if (!ver) return null;' +
    '  const ecLen = VER[ver][1], b1 = VER[ver][2], d1 = VER[ver][3], b2 = VER[ver][4], d2 = VER[ver][5];' +
    '  const totalDataCw = b1 * d1 + b2 * d2; const bits = [];' +
    '  const pushBits = (val, len) => { for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1); };' +
    '  pushBits(4, 4); pushBits(bytes.length, ver < 10 ? 8 : 16); bytes.forEach(b => pushBits(b, 8));' +
    '  const maxBits = totalDataCw * 8;' +
    '  for (let i = 0; i < 4 && bits.length < maxBits; i++) bits.push(0);' +
    '  while (bits.length % 8 !== 0) bits.push(0);' +
    '  const data = [];' +
    '  for (let i = 0; i < bits.length; i += 8) { let v = 0; for (let j = 0; j < 8; j++) v = (v << 1) | bits[i + j]; data.push(v); }' +
    '  for (let i = 0; data.length < totalDataCw; i++) data.push(i % 2 === 0 ? 236 : 17);' +
    '  const gfMul = (x, y) => { let z = 0; for (let i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 285); z ^= ((y >>> i) & 1) * x; } return z; };' +
    '  const rsDiv = (deg) => { const r = new Array(deg).fill(0); r[deg - 1] = 1; let rt = 1; for (let i = 0; i < deg; i++) { for (let j = 0; j < deg; j++) { r[j] = gfMul(r[j], rt); if (j + 1 < deg) r[j] ^= r[j + 1]; } rt = gfMul(rt, 2); } return r; };' +
    '  const rsRem = (bl, div) => { const r = new Array(div.length).fill(0); for (const b of bl) { const f = b ^ r.shift(); r.push(0); for (let i = 0; i < div.length; i++) r[i] ^= gfMul(div[i], f); } return r; };' +
    '  const div = rsDiv(ecLen); const blocks = []; const eccs = []; let off = 0;' +
    '  for (let i = 0; i < b1; i++) { const bl = data.slice(off, off + d1); off += d1; blocks.push(bl); eccs.push(rsRem(bl, div)); }' +
    '  for (let i = 0; i < b2; i++) { const bl = data.slice(off, off + d2); off += d2; blocks.push(bl); eccs.push(rsRem(bl, div)); }' +
    '  const cw = []; const maxD = Math.max(d1, d2);' +
    '  for (let i = 0; i < maxD; i++) for (const bl of blocks) if (i < bl.length) cw.push(bl[i]);' +
    '  for (let i = 0; i < ecLen; i++) for (const ec of eccs) cw.push(ec[i]);' +
    '  const sz = ver * 4 + 17;' +
    '  const mod = Array.from({ length: sz }, () => new Uint8Array(sz));' +
    '  const isFn = Array.from({ length: sz }, () => new Uint8Array(sz));' +
    '  const setFn = (x, y, dk) => { if (x >= 0 && y >= 0 && x < sz && y < sz) { mod[y][x] = dk ? 1 : 0; isFn[y][x] = 1; } };' +
    '  for (let i = 0; i < sz; i++) { setFn(6, i, i % 2 === 0); setFn(i, 6, i % 2 === 0); }' +
    '  const drawFinder = (cx, cy) => { for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) { const d = Math.max(Math.abs(dx), Math.abs(dy)); setFn(cx + dx, cy + dy, d !== 2 && d !== 4); } };' +
    '  drawFinder(3, 3); drawFinder(sz - 4, 3); drawFinder(3, sz - 4);' +
    '  const ap = ALIGN[ver];' +
    '  for (let i = 0; i < ap.length; i++) for (let j = 0; j < ap.length; j++) { if ((i === 0 && j === 0) || (i === 0 && j === ap.length - 1) || (i === ap.length - 1 && j === 0)) continue; const cx = ap[i], cy = ap[j]; for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) setFn(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1); }' +
    '  let rem = 8; for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 1335); const fmt = ((8 << 10) | rem) ^ 21522;' +
    '  for (let i = 0; i <= 5; i++) setFn(8, i, ((fmt >>> i) & 1) !== 0); setFn(8, 7, ((fmt >>> 6) & 1) !== 0); setFn(8, 8, ((fmt >>> 7) & 1) !== 0); setFn(7, 8, ((fmt >>> 8) & 1) !== 0);' +
    '  for (let i = 9; i < 15; i++) setFn(14 - i, 8, ((fmt >>> i) & 1) !== 0); for (let i = 0; i < 8; i++) setFn(sz - 1 - i, 8, ((fmt >>> i) & 1) !== 0); for (let i = 8; i < 15; i++) setFn(8, sz - 15 + i, ((fmt >>> i) & 1) !== 0); setFn(8, sz - 8, true);' +
    '  if (ver >= 7) { let vr = ver; for (let i = 0; i < 12; i++) vr = (vr << 1) ^ ((vr >>> 11) * 7973); const vb = (ver << 12) | vr; for (let i = 0; i < 18; i++) { const bt = ((vb >>> i) & 1) !== 0; const a = sz - 11 + (i % 3), b = Math.floor(i / 3); setFn(a, b, bt); setFn(b, a, bt); } }' +
    '  let bi = 0;' +
    '  for (let right = sz - 1; right >= 1; right -= 2) { if (right === 6) right = 5; for (let vert = 0; vert < sz; vert++) { for (let j = 0; j < 2; j++) { const x = right - j; const y = (((right + 1) & 2) === 0) ? (sz - 1 - vert) : vert; if (!isFn[y][x]) { let dk = false; if (bi < cw.length * 8) { dk = ((cw[bi >>> 3] >>> (7 - (bi & 7))) & 1) !== 0; bi++; } if (((x + y) & 1) === 0) dk = !dk; mod[y][x] = dk ? 1 : 0; } } } }' +
    '  return mod;' +
    '}' +
    'function makeQrSvg(text) {' +
    '  const m = encodeQrMatrix(text); if (!m) return "";' +
    '  const sz = m.length, pad = 2, vb = sz + pad * 2; let d = "";' +
    '  for (let y = 0; y < sz; y++) for (let x = 0; x < sz; x++) if (m[y][x]) d += "M" + (x + pad) + "," + (y + pad) + "h1v1h-1z";' +
    '  return "<svg xmlns=\'http://www.w3.org/2000/svg\' viewBox=\'0 0 " + vb + " " + vb + "\'><rect width=\'100%\' height=\'100%\' fill=\'#fff\'/><path d=\'" + d + "\' fill=\'#111\'/></svg>";' +
    '}' +
    'const qrBoxEl = document.getElementById("qrBox");' +
    'const qrSvgWrapEl = document.getElementById("qrSvgWrap");' +
    'const qrHintEl = document.getElementById("qrHint");' +
    'const qrBtnEl = document.getElementById("qrBtn");' +
    'function renderQrIfOpen(url) {' +
    '  if (!qrBoxEl || qrBoxEl.classList.contains("hidden")) return;' +
    '  const u = String(url || (out ? out.textContent : "") || "").trim();' +
    '  const svg = makeQrSvg(u);' +
    '  if (qrSvgWrapEl) qrSvgWrapEl.innerHTML = svg || "";' +
    '  if (qrHintEl) {' +
    '    if (!svg) qrHintEl.textContent = t("qrHintTooLong");' +
    '    else if (/127\\.0\\.0\\.1|localhost/.test(u)) qrHintEl.textContent = t("qrHintLan");' +
    '    else qrHintEl.textContent = t("qrHintScan");' +
    '  }' +
    '}' +
    'if (qrBtnEl && qrBoxEl) qrBtnEl.addEventListener("click", async () => {' +
    '  const willShow = qrBoxEl.classList.contains("hidden");' +
    '  if (willShow && linkMode === "saved") await saveToServer(true);' +
    '  qrBoxEl.classList.toggle("hidden", !willShow);' +
    '  if (willShow) renderQrIfOpen(out ? out.textContent : "");' +
    '});' +
    'let donTimer = null;' +
    'document.querySelectorAll(".don-copy[data-don-addr]").forEach(btn => btn.addEventListener("click", async () => {' +
    '  const addr = btn.dataset.donAddr || "";' +
    '  const ds = document.getElementById("donStatus");' +
    '  const copied = await copyText(addr);' +
    '  if (copied) {' +
    '    btn.classList.add("is-done");' +
    '    setTimeout(() => btn.classList.remove("is-done"), 1400);' +
    '    if (ds) { ds.textContent = ""; ds.classList.remove("is-show"); } showToast(t("donateCopied"), "ok", 2600);' +
    '  } else {' +
    '    if (ds) { ds.textContent = ""; ds.classList.remove("is-show"); } showToast(t("stSelectCopy"), "info", 2800);' +
    '  }' +
    '}));' +
    'if (uiLangSel) uiLangSel.addEventListener("change", () => { applyUiLang(uiLangSel.value, true); saveUiPrefs(); });' +
    'var arcSelectApi = [];' +
    'var openArcSelect = null;' +
    'function closeArcSelect(api, focusTrigger) {' +
    '  if (!api) api = openArcSelect; if (!api || !api.open) return;' +
    '  api.open = false;' +
    '  api.wrap.classList.remove("is-open"); api.trigger.setAttribute("aria-expanded", "false");' +
    '  api.popover.classList.remove("is-open");' +
    '  const pop = api.popover;' +
    '  clearTimeout(api.closeTimer);' +
    '  api.closeTimer = setTimeout(() => { if (!api.open && pop.parentNode) pop.parentNode.removeChild(pop); }, 150);' +
    '  if (openArcSelect === api) openArcSelect = null;' +
    '  if (focusTrigger) api.trigger.focus();' +
    '}' +
    'function mountArcSelect(sel, opts) {' +
    '  if (!sel || sel.dataset.arcMounted) return null;' +
    '  sel.dataset.arcMounted = "1";' +
    '  sel.classList.add("arc-select-native");' +
    '  sel.tabIndex = -1;' +
    '  sel.setAttribute("aria-hidden", "true");' +
    '  const wrap = document.createElement("div");' +
    '  wrap.className = "arc-select " + (opts && opts.full ? "arc-select--full" : "arc-select--compact");' +
    '  sel.parentNode.insertBefore(wrap, sel);' +
    '  wrap.appendChild(sel);' +
    '  const listId = sel.id + "_listbox";' +
    '  const trigger = document.createElement("button");' +
    '  trigger.type = "button";' +
    '  trigger.id = sel.id + "_trigger";' +
    '  trigger.className = "arc-select__trigger";' +
    '  trigger.setAttribute("role", "combobox");' +
    '  trigger.setAttribute("aria-haspopup", "listbox");' +
    '  trigger.setAttribute("aria-expanded", "false");' +
    '  trigger.setAttribute("aria-controls", listId);' +
    '  if (sel.getAttribute("aria-label")) trigger.setAttribute("aria-label", sel.getAttribute("aria-label"));' +
    '  const valSpan = document.createElement("span");' +
    '  valSpan.className = "arc-select__value";' +
    '  const hasPrefix = !!(opts && typeof opts.renderPrefix === "function");' +
    '  let prefixSpan = null;' +
    '  if (hasPrefix) {' +
    '    prefixSpan = document.createElement("span");' +
    '    prefixSpan.className = "arc-select__prefix";' +
    '    prefixSpan.setAttribute("aria-hidden", "true");' +
    '    trigger.appendChild(prefixSpan);' +
    '  }' +
    '  const ind = document.createElement("span");' +
    '  ind.className = "arc-select__indicator";' +
    '  ind.setAttribute("aria-hidden", "true");' +
    '  ind.innerHTML = ' + safeScriptJson('<svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6l4 4 4-4"/></svg>') + ';' +
    '  trigger.appendChild(valSpan);' +
    '  trigger.appendChild(ind);' +
    '  wrap.appendChild(trigger);' +
    '  const popover = document.createElement("div");' +
    '  popover.className = "arc-select__popover";' +
    '  const listbox = document.createElement("div");' +
    '  listbox.className = "arc-listbox";' +
    '  listbox.id = listId;' +
    '  listbox.setAttribute("role", "listbox");' +
    '  listbox.tabIndex = -1;' +
    '  popover.appendChild(listbox);' +
    '  const api = { sel, wrap, trigger, valSpan, popover, listbox, open: false, activeIdx: 0, closeTimer: 0, typeBuf: "", typeTimer: 0 };' +
    '  function syncLabel() {' +
    '    const chosen = sel.options[sel.selectedIndex] || sel.options[0];' +
    '    valSpan.textContent = chosen ? chosen.textContent : "";' +
    '    if (prefixSpan) {' +
    '      const html = chosen ? opts.renderPrefix(chosen.value) : "";' +
    '      prefixSpan.innerHTML = html || "";' +
    '      prefixSpan.style.display = html ? "inline-flex" : "none";' +
    '    }' +
    '    if (sel.getAttribute("aria-label")) trigger.setAttribute("aria-label", sel.getAttribute("aria-label"));' +
    '  }' +
    '  function setActive(idx, scrollIntoView) {' +
    '    const items = [...listbox.querySelectorAll(".arc-option")];' +
    '    if (!items.length) return;' +
    '    api.activeIdx = (idx + items.length) % items.length;' +
    '    items.forEach((el, i) => el.classList.toggle("is-active", i === api.activeIdx));' +
    '    const act = items[api.activeIdx];' +
    '    if (act && act.id) trigger.setAttribute("aria-activedescendant", act.id);' +
    '    if (scrollIntoView && act) act.scrollIntoView({ block: "nearest" });' +
    '  }' +
    '  function selectValue(val) {' +
    '    const changed = sel.value !== val;' +
    '    sel.value = val;' +
    '    syncLabel();' +
    '    closeArcSelect(api, true);' +
    '    if (changed) sel.dispatchEvent(new Event("change", { bubbles: true }));' +
    '  }' +
    '  function renderOptions() {' +
    '    listbox.innerHTML = "";' +
    '    [...sel.options].forEach((o, idx) => {' +
    '      const btn = document.createElement("button");' +
    '      btn.type = "button";' +
    '      btn.id = listId + "_opt_" + idx;' +
    '      btn.className = "arc-option";' +
    '      btn.setAttribute("role", "option");' +
    '      btn.setAttribute("aria-selected", o.value === sel.value ? "true" : "false");' +
    '      if (hasPrefix) {' +
    '        const pHtml = opts.renderPrefix(o.value);' +
    '        if (pHtml) {' +
    '          const pSp = document.createElement("span");' +
    '          pSp.className = "arc-option__prefix";' +
    '          pSp.setAttribute("aria-hidden", "true");' +
    '          pSp.innerHTML = pHtml;' +
    '          btn.appendChild(pSp);' +
    '        }' +
    '      }' +
    '      const lbl = document.createElement("span");' +
    '      lbl.className = "arc-option__label";' +
    '      lbl.textContent = o.textContent;' +
    '      const chk = document.createElement("span");' +
    '      chk.className = "arc-option__check";' +
    '      chk.setAttribute("aria-hidden", "true");' +
    '      chk.innerHTML = ' + safeScriptJson('<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 8.5l3 3 6-6.5"/></svg>') + ';' +
    '      btn.appendChild(lbl);' +
    '      btn.appendChild(chk);' +
    '      btn.addEventListener("click", () => selectValue(o.value));' +
    '      btn.addEventListener("mouseenter", () => setActive(idx, false));' +
    '      listbox.appendChild(btn);' +
    '    });' +
    '    api.activeIdx = Math.max(0, sel.selectedIndex);' +
    '    setActive(api.activeIdx, false);' +
    '  }' +
    '  function positionPopover() {' +
    '    const rect = trigger.getBoundingClientRect();' +
    '    const vw = window.innerWidth;' +
    '    const vh = window.innerHeight;' +
    '    if (rect.bottom < 0 || rect.top > vh) { closeArcSelect(api, false); return; }' +
    '    const width = Math.min(Math.max(rect.width, opts && opts.minWidth ? opts.minWidth : 180), vw - 16);' +
    '    const spaceBelow = vh - rect.bottom - 12;' +
    '    const spaceAbove = rect.top - 12;' +
    '    const placeTop = spaceBelow < 210 && spaceAbove > spaceBelow;' +
    '    const maxH = Math.max(120, Math.min(308, (placeTop ? spaceAbove : spaceBelow) - 8));' +
    '    let left = document.documentElement.dir === "rtl" ? (rect.right - width) : rect.left;' +
    '    left = Math.max(8, Math.min(left, vw - width - 8));' +
    '    popover.dataset.placement = placeTop ? "top" : "bottom";' +
    '    popover.style.width = width + "px";' +
    '    popover.style.maxHeight = maxH + "px";' +
    '    popover.style.left = left + "px";' +
    '    if (placeTop) { popover.style.top = "auto"; popover.style.bottom = (vh - rect.top + 6) + "px"; }' +
    '    else { popover.style.bottom = "auto"; popover.style.top = (rect.bottom + 6) + "px"; }' +
    '  }' +
    '  function openMenu() {' +
    '    if (openArcSelect && openArcSelect !== api) closeArcSelect(openArcSelect, false);' +
    '    clearTimeout(api.closeTimer);' +
    '    renderOptions();' +
    '    if (!popover.parentNode) document.body.appendChild(popover);' +
    '    positionPopover();' +
    '    api.open = true;' +
    '    openArcSelect = api;' +
    '    wrap.classList.add("is-open"); trigger.setAttribute("aria-expanded", "true");' +
    '    requestAnimationFrame(() => {' +
    '      if (!api.open) return;' +
    '      popover.classList.add("is-open");' +
    '      const cur = listbox.querySelector("[aria-selected=true]");' +
    '      if (cur) cur.scrollIntoView({ block: "nearest" });' +
    '    });' +
    '  }' +
    '  trigger.addEventListener("click", (e) => { e.preventDefault(); if (api.open) closeArcSelect(api, false); else openMenu(); });' +
    '  trigger.addEventListener("keydown", (e) => {' +
    '    if (e.key === "ArrowDown" || e.key === "ArrowUp") {' +
    '      e.preventDefault();' +
    '      if (!api.open) openMenu();' +
    '      else setActive(api.activeIdx + (e.key === "ArrowDown" ? 1 : -1), true);' +
    '    } else if (e.key === "Enter" || e.key === " ") {' +
    '      e.preventDefault();' +
    '      if (!api.open) openMenu();' +
    '      else { const opt = sel.options[api.activeIdx]; if (opt) selectValue(opt.value); }' +
    '    } else if (e.key === "Escape" && api.open) {' +
    '      e.preventDefault();' +
    '      closeArcSelect(api, true);' +
    '    } else if (e.key === "Tab" && api.open) {' +
    '      closeArcSelect(api, false);' +
    '    } else if (e.key === "Home" && api.open) {' +
    '      e.preventDefault();' +
    '      setActive(0, true);' +
    '    } else if (e.key === "End" && api.open) {' +
    '      e.preventDefault();' +
    '      setActive(sel.options.length - 1, true);' +
    '    } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {' +
    '      clearTimeout(api.typeTimer);' +
    '      api.typeBuf += e.key.toLowerCase();' +
    '      api.typeTimer = setTimeout(() => { api.typeBuf = ""; }, 650);' +
    '      const optsArr = [...sel.options];' +
    '      const match = optsArr.findIndex(o => o.textContent.trim().toLowerCase().startsWith(api.typeBuf));' +
    '      if (match >= 0) {' +
    '        if (api.open) setActive(match, true);' +
    '        else { sel.selectedIndex = match; syncLabel(); sel.dispatchEvent(new Event("change", { bubbles: true })); }' +
    '      }' +
    '    }' +
    '  });' +
    '  sel.addEventListener("change", syncLabel);' +
    '  api.sync = () => { syncLabel(); if (api.open) renderOptions(); };' +
    '  api.reposition = positionPopover;' +
    '  syncLabel();' +
    '  arcSelectApi.push(api);' +
    '  return api;' +
    '}' +
    'function syncArcSelects() { arcSelectApi.forEach(a => a.sync()); }' +
    'document.addEventListener("pointerdown", (e) => {' +
    '  if (!openArcSelect) return;' +
    '  if (openArcSelect.wrap.contains(e.target) || openArcSelect.popover.contains(e.target)) return;' +
    '  closeArcSelect(openArcSelect, false);' +
    '});' +
    'document.addEventListener("keydown", (e) => {' +
    '  if (e.key === "Escape" && openArcSelect) { e.preventDefault(); closeArcSelect(openArcSelect, true); }' +
    '});' +
    'document.addEventListener("click", (e) => { if (!openArcSelect) return; if (openArcSelect.wrap.contains(e.target) || openArcSelect.popover.contains(e.target)) return; closeArcSelect(openArcSelect, false); });' +
    'window.addEventListener("resize", () => { if (openArcSelect) closeArcSelect(openArcSelect, false); });' +
    'window.addEventListener("scroll", (e) => {' +
    '  if (!openArcSelect) return;' +
    '  if (e.target && openArcSelect.popover.contains(e.target)) return;' +
    '  openArcSelect.reposition();' +
    '}, true);' +
    'const AUTO_LANG_ICON = ' + safeScriptJson('<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="var(--primary)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m5 8 6 6"/><path d="m4 14 6-6 2-3"/><path d="M2 5h12"/><path d="M7 2h1"/><path d="m22 22-5-10-5 10"/><path d="M14 18h6"/></svg>') + ';' +
    'function renderUiLangPrefix(code) {' +
    '  if (!code || code === "auto") return AUTO_LANG_ICON;' +
    '  if (Object.prototype.hasOwnProperty.call(FLAG_SVGS, code)) return ' + safeScriptJson('<span class="flag">') + ' + FLAG_SVGS[code] + "</span>";' +
    '  return AUTO_LANG_ICON;' +
    '}' +
    'mountArcSelect(uiLangSel, { full: false, minWidth: 230, renderPrefix: renderUiLangPrefix });' +
    'mountArcSelect(hubSortSel, { full: true, minWidth: 220 });' +
    'stopSels.forEach(s => mountArcSelect(s, { full: true, minWidth: 150 }));' +
    'if (mixBySel) mountArcSelect(mixBySel, { full: true, minWidth: 220 });' +
    'if (torDebridSel) mountArcSelect(torDebridSel, { full: true, minWidth: 190 });' +
    'if (trCatLangSel) mountArcSelect(trCatLangSel, { full: false, minWidth: 210, renderPrefix: renderUiLangPrefix });' +
    'if (mixAudSel) mountArcSelect(mixAudSel, { full: true, minWidth: 220 });' +
    'if (maxGbSel) mountArcSelect(maxGbSel, { full: false, minWidth: 120 });' +
    'if (diagTargetSel) mountArcSelect(diagTargetSel, { full: false, minWidth: 255 });' +
    'try {' +
    '  const uiRaw = localStorage.getItem(UI_PREFS_KEY);' +
    '  const uiSrc = uiRaw ? JSON.parse(uiRaw) : JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");' +
    '  if (uiSrc && typeof uiSrc === "object") {' +
    '    if (uiSrc.installMode === "nuvio" || uiSrc.installMode === "aio" || uiSrc.installMode === "cs3") { installMode = uiSrc.installMode; document.querySelectorAll(".seg button[data-install]").forEach(x => x.classList.toggle("is-active", x.dataset.install === installMode)); }' +
    '    if (uiSrc.linkMode === "saved" || uiSrc.linkMode === "inline") { linkMode = uiSrc.linkMode; document.querySelectorAll(".seg button[data-linkmode]").forEach(x => x.classList.toggle("is-active", x.dataset.linkmode === linkMode)); }' +
    '    if (lanState.enabled && (uiSrc.hostMode === "lan" || uiSrc.hostMode === "local")) hostMode = uiSrc.hostMode;' +
    '    if (typeof uiSrc.lanIp === "string" && uiSrc.lanIp && lanState.ips && lanState.ips.some(x => x.ip === uiSrc.lanIp)) activeLanIp = uiSrc.lanIp;' +
    '    if (!hasI18nLang(EXPLICIT_UI_LANG) && typeof uiSrc.uiLang === "string") uiLangPref = uiSrc.uiLang;' +
    '    if (uiSrc.theme === "dark" || uiSrc.theme === "light" || uiSrc.theme === "auto") themePref = uiSrc.theme;' +
    '  }' +
    '} catch (_e) {}' +
    'if (!HAS_URL_CFG && !HAS_SAVED_CFG) {' +
    '  try {' +
    '    const raw = localStorage.getItem(STORAGE_KEY);' +
    '    if (raw) {' +
    '      const s = JSON.parse(raw);' +
    '      if (Array.isArray(s.langs)) { const lSet = new Set(s.langs); inputs.forEach(i => { i.checked = lSet.has(i.value); }); langOrder = s.langs.filter(c => CATALOG_ORDER.includes(c)); }' +
    '      if (Array.isArray(s.quals)) { const qS = new Set(s.quals); qInputs.forEach(i => { i.checked = qS.has(i.value); }); }' +
    '      if (s.qlm === "all" || s.qlm === "per") qlimAllToggle.checked = (s.qlm === "all");' +
    '      if (s.qlim !== undefined) qlimAllInp.value = clamp(s.qlim, 0, 50);' +
    '      if (s.qmap && typeof s.qmap === "object") qMapInputs.forEach(inp => { if (s.qmap[inp.dataset.qmap] !== undefined) inp.value = clamp(s.qmap[inp.dataset.qmap], 0, 50); });' +
    '      if (s.hublim !== undefined) hubLimInp.value = clamp(s.hublim, 0, 200);' +
    '      if (s.ssort) sortState = parseSortUi(s.ssort);' +
    '      if (s.hsort && [...hubSortSel.options].some(o => o.value === s.hsort)) hubSortSel.value = s.hsort;' +
    '      if (typeof s.hseq === "boolean") hubSeqOnEl.checked = s.hseq;' +
    '      if (typeof s.fb === "boolean") failoverOnEl.checked = s.fb;' +
    '      if (typeof s.fbauto === "boolean") failoverAuto = s.fbauto;' +
    '      if (s.fbto !== undefined) failoverInp.value = clamp(s.fbto, 5, 45);' +
    '      if (s.to !== undefined) timeoutInp.value = clamp(s.to, 10, 34);' +
    '      if (typeof s.stop === "string") stopMode = s.stop === "time" ? "time" : "rule";' +
    '      if (s.stop && s.stop !== "auto" && s.stop !== "time") { stopAutoOnEl.checked = false; const sv = s.stop.split(","); stopSels.forEach((el, i) => { if ([...el.options].some(o => o.value === sv[i])) el.value = sv[i]; }); stopMbpsInp.value = clamp(sv[4], 0, 100); stopCountInp.value = clamp(sv[5], 1, 10); }' +
    '      if (typeof s.mix === "boolean" && mixOnEl) mixOnEl.checked = s.mix;' +
    '      if (s.mixm === "hub" || s.mixm === "mixhub" || s.mixm === "both") mixMode = s.mixm;' +
    '      if (typeof s.mixonly === "boolean" && mixOnlyOnEl) mixOnlyOnEl.checked = s.mixonly;' +
    '      if (s.mixlim !== undefined) mixLim = clamp(s.mixlim, 1, 3);' +
    '      if (s.mixby && mixBySel && [...mixBySel.options].some(o => o.value === s.mixby)) mixBySel.value = s.mixby;' +
    '      if (s.mixaud && mixAudSel && [...mixAudSel.options].some(o => o.value === s.mixaud)) mixAudSel.value = s.mixaud;' +
    '      if (s.mixsc === "all" || s.mixsc === "custom") mixScope = s.mixsc;' +
    '      if (Array.isArray(s.mixl)) mixLangsSet = new Set(s.mixl);' +
    '      if (mixScope === "custom") {' +
    '        const _rawLs = langOrder.length ? langOrder.slice() : ["en", "tr"];' +
    '        const _customLs = [...mixLangsSet].filter(c => _rawLs.includes(c));' +
    '        if (isMixLangsTooFew(_customLs) && !isMixLangsTooFew(_rawLs)) mixScope = "all";' +
    '      }' +
    '      if (s.mixqs === "all" || s.mixqs === "custom") mixQualScope = s.mixqs;' +
    '      if (Array.isArray(s.mixq)) mixQualsSet = new Set(s.mixq);' +
    '      if (typeof s.mixsync === "boolean" && mixSyncOnEl) mixSyncOnEl.checked = s.mixsync;' +
    '      if (typeof s.mixtor === "boolean" && mixTorOnEl) { mixTorOnEl.checked = s.mixtor; const rTm = (s.torm === "hub" || s.torm === "inline" || s.torm === "both") ? s.torm : torMode; mixTorUserTouched = (s.mixtor !== (rTm !== "hub")); }' +
    '      if (typeof s.mixp2p === "boolean" && mixP2pOnEl) mixP2pOnEl.checked = s.mixp2p;' +
    '      if (typeof s.ltv === "boolean" && liveTvOnEl) { liveTvOnEl.checked = s.ltv; if (liveTvOnAltEl) liveTvOnAltEl.checked = s.ltv; if (ltvSettingsBodyEl) ltvSettingsBodyEl.classList.toggle("hidden", !s.ltv); }' +
    '      if (typeof s.ltvall === "boolean") ltvAllOn = s.ltvall;' +
    '      if (typeof s.kt === "boolean" && ktOnEl) { ktOnEl.checked = s.kt; if (ktOnAltEl) ktOnAltEl.checked = s.kt; if (ktSettingsBodyEl) ktSettingsBodyEl.classList.toggle("hidden", !s.kt); }' +
    '      if (typeof s.ktall === "boolean") ktAllOn = s.ktall;' +
    '      if (Array.isArray(s.ktplats) && ktPlatInputs.length) { const ks = new Set(s.ktplats); ktPlatInputs.forEach(inp => { inp.checked = ks.has(inp.dataset.ktplat); const lb = inp.closest(".trcat-chip"); if (lb) lb.classList.toggle("is-on", inp.checked); }); }' +
    '      if (Array.isArray(s.ltvcats) && s.ltvcats.length && ltvCatInputs.length) { const ls2 = new Set(s.ltvcats); ltvCatInputs.forEach(inp => { inp.checked = ls2.has(inp.dataset.ltvcat); const lb = inp.closest(".trcat-chip"); if (lb) lb.classList.toggle("is-on", inp.checked); }); }' +
    '      if (Array.isArray(s.offltv)) offLtvSet = new Set(s.offltv);' +
    '      if (typeof s.tor === "boolean" && torOnEl) { torOnEl.checked = s.tor; if (torOnPanelEl) torOnPanelEl.checked = s.tor; if (secTorSettingsEl) secTorSettingsEl.classList.toggle("is-mix-off", !s.tor); if (torSettingsBox) torSettingsBox.classList.toggle("hidden", !s.tor); }' +
    '      if (s.torm === "hub" || s.torm === "inline" || s.torm === "both") { torMode = s.torm; document.querySelectorAll(".seg button[data-tormode]").forEach(x => x.classList.toggle("is-active", x.dataset.tormode === torMode)); if (torModeHint) { const hk = torMode === "inline" ? "torModeInlineHint" : (torMode === "both" ? "torModeBothHint" : "torModeHubHint"); torModeHint.dataset.i18n = hk; torModeHint.textContent = t(hk); } }' +
    '      if (s.torms !== undefined && torMinSeedInp) torMinSeedInp.value = clamp(s.torms, 0, 500);' +
    '      if (typeof s.tordb === "string" && torDebridSel && [...torDebridSel.options].some(o => o.value === s.tordb)) torDebridSel.value = s.tordb;' +
    '      if (typeof s.tordbk === "string" && torDebridKeyInp) torDebridKeyInp.value = s.tordbk;' +
    '      if (s.torov && typeof s.torov === "object") torOvState = s.torov;' +
    '      if (Array.isArray(s.offtor)) offTorSet = new Set(s.offtor);' +
    '      if (typeof s.trcat === "boolean" && trCatOnEl) { trCatOnEl.checked = s.trcat; if (trCatOnAltEl) trCatOnAltEl.checked = s.trcat; if (trCatChipsEl) trCatChipsEl.classList.toggle("hidden", !s.trcat); }' +
    '      if (s.trcatm === "all" || s.trcatm === "single" || s.trcatm === "custom") { trCatLangMode = s.trcatm; document.querySelectorAll(".seg button[data-trcatlang]").forEach(x => x.classList.toggle("is-active", x.dataset.trcatlang === trCatLangMode)); }' +
    '      if (typeof s.trcatlang === "string" && trCatLangSel && [...trCatLangSel.options].some(o => o.value === s.trcatlang)) { trCatLang = s.trcatlang; trCatLangSel.value = s.trcatlang; }' +
    '      if (Array.isArray(s.offcat)) offCatSet = new Set(s.offcat);' +
    '      if (typeof s.rpdb === "string" && rpdbKeyInp) { rpdbKeyVal = cleanRpdbKey(s.rpdb); rpdbKeyInp.value = rpdbKeyVal; if (rpdbClearBtn) rpdbClearBtn.classList.toggle("hidden", !rpdbKeyVal); }' +
    '      if (typeof s.nodv === "boolean") setCompatCheck(noDvOnEl, s.nodv);' +
    '      if (typeof s.nohdr === "boolean") setCompatCheck(noHdrOnEl, s.nohdr);' +
    '      if (typeof s.noremux === "boolean") setCompatCheck(noRemuxOnEl, s.noremux);' +
    '      if (s.maxgb !== undefined && maxGbSel) { const mg = String(clamp(s.maxgb, 0, 500)); if ([...maxGbSel.options].some(o => o.value === mg)) maxGbSel.value = mg; }' +
    '      if (typeof s.trcatj === "boolean") { trCatMerge = s.trcatj; document.querySelectorAll(".seg button[data-trcatmerge]").forEach(x => x.classList.toggle("is-active", (x.dataset.trcatmerge === "1") === trCatMerge)); }' +
    '      syncTrCatHints();' +
    '      if (Array.isArray(s.trcatl) && s.trcatl.length && trCatInputs.length) { const ts = new Set(s.trcatl); trCatInputs.forEach(inp => { inp.checked = ts.has(inp.dataset.trcat); const lb = inp.closest(".trcat-chip"); if (lb) lb.classList.toggle("is-on", inp.checked); }); }' +
    '      if (typeof s.dubonly === "boolean" && dubOnlyOnEl) dubOnlyOnEl.checked = s.dubonly;' +
    '      if (Array.isArray(s.off)) disabledRepos = new Set(s.off);' +
    '      if (Array.isArray(s.offp)) disabledProvs = new Set(s.offp);' +
    '    }' +
    '  } catch (_e) {}' +
    '} else if (Array.isArray(INIT_QUALS) && INIT_QUALS.length) {' +
    '  const initQS = new Set(INIT_QUALS);' +
    '  qInputs.forEach(i => { i.checked = initQS.has(i.value); });' +
    '}' +
    'window.addEventListener("pageshow", (e) => { if (e && e.persisted) window.location.reload(); });' +
    'const updBarEl = document.getElementById("updBar");' +
    'const updMsgEl = document.getElementById("updMsg");' +
    'const updPctEl = document.getElementById("updPct");' +
    'const updCheckBtn = document.getElementById("updCheckBtn");' +
    'const updNowBtn = document.getElementById("updNowBtn");' +
    'const updManualBtn = document.getElementById("updManualBtn");' +
    'const updReloadBtn = document.getElementById("updReloadBtn");' +
    'const updAutoWrap = document.getElementById("updAutoWrap");' +
    'const updAutoToggle = document.getElementById("updAutoToggle");' +
    'const updTrackEl = document.getElementById("updTrack");' +
    'const updFillEl = document.getElementById("updFill");' +
    'const IS_ANDROID_APK_UI = Boolean(window.LanettirrAndroid && typeof window.LanettirrAndroid.checkApkUpdate === "function");' +
    'const updState = { mode: "checking", currentVersion: APP_VERSION, latestVersion: null, canSelfUpdate: false, isAndroidApk: IS_ANDROID_APK_UI, autoUpdate: true, repoUrl: "https://github.com/0mamiis/lanettirr", stage: "idle", percent: 0, error: "", targetVersion: null };' +
    'if (IS_ANDROID_APK_UI && updAutoWrap) updAutoWrap.classList.add("hidden");' +
    '(function initAndroidUnifiedBar(){' +
    '  const bar = document.getElementById("apkCtrls");' +
    '  if (!bar || !window.LanettirrAndroid || typeof window.LanettirrAndroid.openLogs !== "function") return;' +
    '  bar.classList.add("is-on"); if (bar.parentElement) bar.parentElement.classList.add("has-apk");' +
    '  const stPill = document.getElementById("apkStatPill");' +
    '  const stTxt = document.getElementById("apkStatTxt");' +
    '  const batBtn = document.getElementById("apkBatBtn");' +
    '  const logBtn = document.getElementById("apkLogBtn");' +
    '  const stopBtn = document.getElementById("apkStopBtn");' +
    '  window.__lanettirrNativeState = function(s) {' +
    '    if (!s) return;' +
    '    const r = Number(s.ready || 0), tot = Number(s.total || 5);' +
    '    if (stTxt) stTxt.textContent = r + "/" + tot;' +
    '    if (stPill) stPill.classList.toggle("is-warn", r < tot);' +
    '    if (batBtn) batBtn.classList.toggle("hidden", !s.batteryNeeded);' +
    '    if (typeof s.autoStartBoot === "boolean") { autoStartState.enabled = s.autoStartBoot; if (typeof renderAutoStartUi === "function") renderAutoStartUi(); }' +
    '  };' +
    '  if (logBtn) logBtn.addEventListener("click", () => window.LanettirrAndroid.openLogs());' +
    '  if (stopBtn) stopBtn.addEventListener("click", () => window.LanettirrAndroid.stopServer());' +
    '  if (batBtn) batBtn.addEventListener("click", () => window.LanettirrAndroid.openBatterySettings());' +
    '  try { if (typeof window.LanettirrAndroid.getNativeState === "function") window.__lanettirrNativeState(JSON.parse(window.LanettirrAndroid.getNativeState())); } catch (_e) {}' +
    '})();' +
    'let updPollTimer = null; let updReconnecting = false;' +
    'function updStageText(stage) {' +
    '  if (stage === "starting") return t("updStStarting");' +
    '  if (stage === "backup") return t("updStBackup");' +
    '  if (stage === "download") return t("updStDownload");' +
    '  if (stage === "extract") return t("updStExtract");' +
    '  if (stage === "install") return t("updStInstall");' +
    '  if (stage === "restart") return t("updStRestart");' +
    '  if (stage === "done") return tf("updStDone", { ver: updState.targetVersion || updState.currentVersion });' +
    '  if (stage === "error") return t("updStErr");' +
    '  return t("updStStarting");' +
    '}' +
    'function renderUpdateBar() {' +
    '  if (!updBarEl) return;' +
    '  updBarEl.classList.remove("is-ok", "is-avail", "is-busy", "is-done", "is-err");' +
    '  const pct = Math.max(0, Math.min(100, Math.round(Number(updState.percent) || 0)));' +
    '  const m = updState.mode;' +
    '  updPctEl.classList.add("hidden");' +
    '  updCheckBtn.classList.add("hidden");' +
    '  updNowBtn.classList.add("hidden");' +
    '  updManualBtn.classList.add("hidden");' +
    '  updReloadBtn.classList.add("hidden");' +
    '  updTrackEl.classList.add("hidden");' +
    '  updNowBtn.disabled = false;' +
    '  updNowBtn.textContent = t("updNowBtn");' +
    '  updCheckBtn.innerHTML = ' + safeScriptJson('<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13.5 8a5.5 5.5 0 1 1-1.35-3.6"/><path d="M13.5 2.5v2.6h-2.6"/></svg>') + ';' +
    '  updCheckBtn.title = t("updCheckBtn");' +
    '  updCheckBtn.setAttribute("aria-label", t("updCheckBtn"));' +
    '  if (m === "checking") {' +
    '    updMsgEl.textContent = "v" + updState.currentVersion;' +
    '    updMsgEl.title = t("updChecking");' +
    '  } else if (m === "ok") {' +
    '    updBarEl.classList.add("is-ok");' +
    '    updMsgEl.textContent = "v" + updState.currentVersion;' +
    '    updMsgEl.title = "v" + updState.currentVersion + " · " + t("updUpToDate");' +
    '    updCheckBtn.classList.remove("hidden");' +
    '  } else if (m === "avail") {' +
    '    updBarEl.classList.add("is-avail");' +
    '    updMsgEl.textContent = tf("updAvailable", { cur: updState.currentVersion, new: updState.latestVersion || "" });' +
    '    updCheckBtn.classList.remove("hidden");' +
    '    if (updState.canSelfUpdate) { updNowBtn.classList.remove("hidden"); }' +
    '    else { updManualBtn.href = (typeof updState.repoUrl === "string" && updState.repoUrl.slice(0, 8).toLowerCase() === "https://") ? updState.repoUrl : "https://github.com/0mamiis/lanettirr"; updManualBtn.classList.remove("hidden"); }' +
    '  } else if (m === "busy") {' +
    '    updBarEl.classList.add("is-busy");' +
    '    updMsgEl.textContent = updStageText(updState.stage);' +
    '    updPctEl.textContent = pct + "%";' +
    '    updPctEl.classList.remove("hidden");' +
    '    updTrackEl.classList.remove("hidden");' +
    '    updFillEl.style.width = pct + "%";' +
    '  } else if (m === "done") {' +
    '    updBarEl.classList.add("is-done");' +
    '    updMsgEl.textContent = tf("updStDone", { ver: updState.currentVersion });' +
    '    updPctEl.textContent = "100%";' +
    '    updPctEl.classList.remove("hidden");' +
    '    updTrackEl.classList.remove("hidden");' +
    '    updFillEl.style.width = "100%";' +
    '    updReloadBtn.classList.remove("hidden");' +
    '  } else if (m === "err") {' +
    '    updBarEl.classList.add("is-err");' +
    '    updMsgEl.textContent = updState.error ? (t("updStErr") + " · " + updState.error) : t("updCheckErr");' +
    '    updCheckBtn.classList.remove("hidden");' +
    '    if (updState.canSelfUpdate && updState.latestVersion) { updNowBtn.textContent = t("updRetryBtn"); updNowBtn.classList.remove("hidden"); }' +
    '  }' +
    '  if (updBarEl.parentElement) updBarEl.parentElement.classList.toggle("has-upd-expanded", m === "avail" || m === "busy" || m === "err");' +
    '}' +
    'async function checkForUpdateUi(force) {' +
    '  if (updState.mode === "busy") return;' +
    '  updState.mode = "checking"; updState.error = ""; renderUpdateBar();' +
    '  try {' +
    '    const r = await apiFetch("/api/update/check" + (force ? "?force=1" : ""), { cache: "no-store" });' +
    '    const j = await r.json();' +
    '    if (j.currentVersion) updState.currentVersion = j.currentVersion;' +
    '    if (j.latestVersion) updState.latestVersion = j.latestVersion;' +
    '    updState.canSelfUpdate = Boolean(j.canSelfUpdate);' +
    '    if (j.isAndroidApk) { updState.isAndroidApk = true; }' +
    '    if (typeof j.autoUpdate === "boolean") { updState.autoUpdate = j.autoUpdate; if (updAutoToggle) updAutoToggle.checked = j.autoUpdate; }' +
    '    if (j.repoUrl) updState.repoUrl = j.repoUrl;' +
    '    if (!j.ok) { updState.mode = "err"; updState.error = ""; }' +
    '    else if (j.updateAvailable) { updState.mode = "avail"; }' +
    '    else { updState.mode = "ok"; }' +
    '  } catch (_e) { updState.mode = "err"; updState.error = ""; }' +
    '  renderUpdateBar();' +
    '  if (updState.mode === "avail" && updState.autoUpdate && updState.canSelfUpdate) { schedulePoll(3500, () => pollUpdateStatus(true)); }' +
    '}' +
    'function schedulePoll(ms, fn) { clearTimeout(updPollTimer); updPollTimer = setTimeout(fn, ms); }' +
    'async function waitForBridgeOnline(tries) {' +
    '  updReconnecting = true;' +
    '  updState.mode = "busy"; updState.stage = "restart"; updState.percent = Math.max(updState.percent, 92);' +
    '  renderUpdateBar();' +
    '  try {' +
    '    const r = await fetch("/health?t=" + Date.now(), { cache: "no-store" });' +
    '    if (r.ok) { pollUpdateStatus(); return; }' +
    '  } catch (_e) {}' +
    '  if (window.location.port === "3001") {' +
    '    try {' +
    '      const nextOrigin = window.location.protocol + "//" + window.location.hostname + ":17410";' +
    '      const r2 = await fetch(nextOrigin + "/health?t=" + Date.now(), { cache: "no-store" });' +
    '      if (r2.ok) { updReconnecting = false; updState.mode = "done"; updState.percent = 100; renderUpdateBar(); schedulePoll(1200, () => { window.location.href = nextOrigin + window.location.pathname + window.location.search; }); return; }' +
    '    } catch (_e) {}' +
    '  }' +
    '  if (tries > 100) { updReconnecting = false; updState.mode = "err"; updState.error = "Timeout"; renderUpdateBar(); return; }' +
    '  schedulePoll(1200, () => waitForBridgeOnline(tries + 1));' +
    '}' +
    'async function pollUpdateStatus(silent) {' +
    '  try {' +
    '    const r = await apiFetch("/api/update/status?t=" + Date.now(), { cache: "no-store" });' +
    '    if (!r.ok) throw new Error("HTTP " + r.status);' +
    '    const j = await r.json();' +
    '    if (j.currentVersion) updState.currentVersion = j.currentVersion;' +
    '    if (j.targetVersion) updState.targetVersion = j.targetVersion;' +
    '    if (typeof j.canSelfUpdate === "boolean") updState.canSelfUpdate = j.canSelfUpdate;' +
    '    if (typeof j.autoUpdate === "boolean") { updState.autoUpdate = j.autoUpdate; if (updAutoToggle) updAutoToggle.checked = j.autoUpdate; }' +
    '    if (j.running) {' +
    '      updState.mode = "busy"; updState.stage = j.stage || "starting"; updState.percent = Math.max(updState.percent, Number(j.percent) || 5);' +
    '      renderUpdateBar();' +
    '      schedulePoll(900, pollUpdateStatus);' +
    '    } else if (j.stage === "error" || j.error) {' +
    '      updReconnecting = false; updState.mode = "err"; updState.error = j.error || "";' +
    '      renderUpdateBar();' +
    '    } else if (j.done || j.stage === "done" || updReconnecting) {' +
    '      updReconnecting = false; updState.mode = "done"; updState.percent = 100;' +
    '      renderUpdateBar();' +
    '      schedulePoll(1600, () => window.location.reload());' +
    '    } else if (!silent) {' +
    '      checkForUpdateUi(false);' +
    '    }' +
    '  } catch (_e) {' +
    '    if (updState.mode === "busy" || updReconnecting) { waitForBridgeOnline(1); }' +
    '    else if (!silent) { updState.mode = "err"; updState.error = ""; renderUpdateBar(); }' +
    '  }' +
    '}' +
    'async function startUpdateUi() {' +
    '  if (updState.mode === "busy") return;' +
    '  updReconnecting = false; updState.mode = "busy"; updState.stage = "starting"; updState.percent = 5; updState.error = "";' +
    '  updState.targetVersion = updState.latestVersion || updState.currentVersion;' +
    '  renderUpdateBar();' +
    '  try {' +
    '    const r = await apiFetch("/api/update/start", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ targetVersion: updState.latestVersion || "" }) });' +
    '    const j = await r.json();' +
    '    if (r.ok || r.status === 409) { schedulePoll(700, pollUpdateStatus); }' +
    '    else { updState.mode = "err"; updState.error = (j && j.error) || ("HTTP " + r.status); renderUpdateBar(); }' +
    '  } catch (_e) { updState.mode = "err"; updState.error = "Network"; renderUpdateBar(); }' +
    '}' +
    'if (updCheckBtn) updCheckBtn.addEventListener("click", () => { if (window.LanettirrAndroid && typeof window.LanettirrAndroid.checkApkUpdate === "function") { window.LanettirrAndroid.checkApkUpdate(); return; } checkForUpdateUi(true); });' +
    'if (updNowBtn) updNowBtn.addEventListener("click", startUpdateUi);' +
    'if (updReloadBtn) updReloadBtn.addEventListener("click", () => window.location.reload());' +
    'if (updAutoToggle) updAutoToggle.addEventListener("change", async () => { const next = updAutoToggle.checked; updAutoToggle.disabled = true; try { const r = await apiFetch("/api/update/auto", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled: next }) }); const j = await r.json(); if (r.ok && typeof j.autoUpdate === "boolean") { updState.autoUpdate = j.autoUpdate; updAutoToggle.checked = j.autoUpdate; if (j.autoUpdate) schedulePoll(1500, () => pollUpdateStatus(true)); } else { updAutoToggle.checked = !next; } } catch (_e) { updAutoToggle.checked = !next; } finally { updAutoToggle.disabled = false; } });' +
    'const themeBtn = document.getElementById("themeBtn");' +
    'function applyTheme(pref) {' +
    '  themePref = (pref === "dark" || pref === "light") ? pref : "auto";' +
    '  if (themePref === "auto") document.documentElement.removeAttribute("data-theme");' +
    '  else document.documentElement.setAttribute("data-theme", themePref);' +
    '  if (themeBtn) {' +
    '    const ico = themePref === "dark" ? ' + safeScriptJson("<svg viewBox=\"0 0 24 24\" width=\"20\" height=\"20\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z\"/></svg>") + ' : themePref === "light" ? ' + safeScriptJson("<svg viewBox=\"0 0 24 24\" width=\"20\" height=\"20\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><circle cx=\"12\" cy=\"12\" r=\"4.5\"/><path d=\"M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M18.7 5.3l-1.6 1.6M6.9 17.1l-1.6 1.6\"/></svg>") + ' : ' + safeScriptJson("<svg viewBox=\"0 0 24 24\" width=\"20\" height=\"20\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><rect x=\"3\" y=\"4\" width=\"18\" height=\"12\" rx=\"2.5\"/><path d=\"M8 20h8M12 16v4\"/></svg>") + ';' +
    '    themeBtn.innerHTML = ico;' +
    '    const tmLbl = tf("themeTitle", { mode: t(themePref === "dark" ? "themeDark" : themePref === "light" ? "themeLight" : "themeAuto") });' +
    '    themeBtn.title = tmLbl;' +
    '    themeBtn.setAttribute("aria-label", tmLbl);' +
    '  }' +
    '}' +
    'if (themeBtn) themeBtn.addEventListener("click", () => { const next = themePref === "auto" ? "dark" : themePref === "dark" ? "light" : "auto"; applyTheme(next); saveUiPrefs(); });' +
    'const langSearchEl = document.getElementById("langSearch");' +
    'const langSearchClearEl = document.getElementById("langSearchClear");' +
    'const langOnlySelEl = document.getElementById("langOnlySel");' +
    'const langsGridEl = document.getElementById("langs");' +
    'function filterLangCards() {' +
    '  const q = langSearchEl ? langSearchEl.value.trim().toLowerCase() : "";' +
    '  if (langSearchClearEl) langSearchClearEl.classList.toggle("hidden", !q);' +
    '  let visible = 0;' +
    '  inputs.forEach(inp => {' +
    '    const card = inp.closest(".lang-item"); if (!card) return;' +
    '    const code = (card.dataset.code || "").toLowerCase();' +
    '    const nm = (locLangName(code) + " " + (CATALOG_NAMES[code] || "") + " " + (card.textContent || "")).toLowerCase();' +
    '    const matchQ = !q || code.includes(q) || nm.includes(q);' +
    '    const matchSel = !langOnlySelOn || inp.checked;' +
    '    const show = matchQ && matchSel;' +
    '    card.classList.toggle("hidden", !show);' +
    '    if (show) visible++;' +
    '  });' +
    '  if (langsGridEl) {' +
    '    let emp = document.getElementById("langEmptyMsg");' +
    '    if (visible === 0) {' +
    '      if (!emp) { emp = document.createElement("div"); emp.id = "langEmptyMsg"; emp.className = "lang-empty"; langsGridEl.appendChild(emp); }' +
    '      emp.textContent = t("srcEmpty");' +
    '    } else if (emp) { emp.remove(); }' +
    '  }' +
    '}' +
    'if (langSearchEl) langSearchEl.addEventListener("input", filterLangCards);' +
    'if (langSearchClearEl) langSearchClearEl.addEventListener("click", () => { if (langSearchEl) { langSearchEl.value = ""; langSearchEl.focus(); } filterLangCards(); });' +
    'if (langOnlySelEl) langOnlySelEl.addEventListener("click", () => { langOnlySelOn = !langOnlySelOn; langOnlySelEl.classList.toggle("is-active", langOnlySelOn); filterLangCards(); });' +
    '[blMediaInp, blProvInp, blUrlInp].forEach(el => { if (el) el.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); const b = document.getElementById("blAddBtn"); if (b) b.click(); } }); });' +
    '(function initPaneRouter() {' +
    'const app = document.querySelector(".app");' +
    'const links = [...document.querySelectorAll("#secNav [data-pane]")];' +
    'const panes = [...document.querySelectorAll(".pane[data-pane]")];' +
    'const titleEl = document.getElementById("activePaneTitle");' +
    'const TITLE_KEYS = { genel: "navGeneral", kaynaklar: "navSources", siralama: "navSort", destek: "navHelp", kurulum: "navInstall" };' +
    'const LEGACY_PANES = { gelismis: "siralama" };' +
    'if (!app || !links.length || !panes.length) return;' +
    'const KEY = "lanettirr.pane";' +
    'const mq = window.matchMedia ? window.matchMedia("(min-width: 1040px)") : { matches: false };' +
    'const ids = panes.map(p => p.dataset.pane);' +
    'let lastMain = "genel";' +
    'let cur = "genel";' +
    'const valid = (id) => id === "kurulum" || ids.indexOf(id) !== -1;' +
    'function show(id, userNav) {' +
    'if (typeof closeArcSelect === "function" && openArcSelect) closeArcSelect(openArcSelect, false);' +
    'if (!valid(id)) id = "genel";' +
    'cur = id;' +
    'if (id !== "kurulum") lastMain = id;' +
    'const mainId = id === "kurulum" ? (mq.matches ? lastMain : "") : id;' +
    'panes.forEach(p => p.classList.toggle("is-active", p.dataset.pane === mainId));' +
    'const navId = (id === "kurulum" && mq.matches) ? lastMain : id;' +
    'links.forEach(a => { const on = a.dataset.pane === navId; a.classList.toggle("is-active", on); if (on) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); });' +
    'if (titleEl) { const tk = TITLE_KEYS[navId] || "navGeneral"; titleEl.setAttribute("data-i18n", tk); titleEl.textContent = t(tk); }' +
    'app.setAttribute("data-pane", id);' +
    'if (mainId === "kaynaklar" && typeof loadProviderHealth === "function") loadProviderHealth(false);' +
    'try { localStorage.setItem(KEY, id); } catch (_e) {}' +
    'if (userNav) window.scrollTo({ top: 0, behavior: "auto" });' +
    '}' +
    'function route(initial) {' +
    'const rawH = decodeURIComponent((location.hash || "").slice(1));' +
    'const h = LEGACY_PANES[rawH] || rawH;' +
    'if (h && valid(h)) { show(h, !initial); if (h !== rawH) { try { history.replaceState(null, "", "#" + h); } catch (_e) {} } return; }' +
    'if (h) {' +
    'const el = document.getElementById(h);' +
    'const host = el && el.closest ? el.closest(".pane[data-pane]") : null;' +
    'if (h === "sec-install") { show("kurulum", !initial); return; }' +
    'if (host) { const changed = cur !== host.dataset.pane; show(host.dataset.pane, false); const go = () => el.scrollIntoView({ block: "start", behavior: changed ? "auto" : "smooth" }); if (changed && typeof requestAnimationFrame === "function") requestAnimationFrame(() => requestAnimationFrame(go)); else go(); return; }' +
    '}' +
    'let saved = "";' +
    'try { saved = localStorage.getItem(KEY) || ""; } catch (_e) {}' +
    'saved = LEGACY_PANES[saved] || saved;' +
    'show(valid(saved) ? saved : "genel", false);' +
    'try { history.replaceState(null, "", "#" + cur); } catch (_e) {}' +
    '}' +
    'window.addEventListener("hashchange", () => route(false));' +
    'if (mq.addEventListener) mq.addEventListener("change", () => show(cur, false));' +
    'route(true);' +
    '})();' +
    'applyTheme(themePref);' +
    'let telemetryState = Object.assign({ consent: null, consentAt: null, lastTelemetryAt: null, intervalHours: 24, installIdShort: "", ingestEnabled: true, logSummary: [] }, INIT_TELEMETRY || {});' +
    'let telemetryBusy = false;' +
    'let bugReason = "video_load";' +
    'let bugSubmitting = false;' +
    'let suggestCategory = "feature";' +
    'let suggestSubmitting = false;' +
    'const telemetryConsentModal = document.getElementById("telemetryConsentModal");' +
    'const telemetryConsentMsg = document.getElementById("telemetryConsentMsg");' +
    'const telemetryAcceptBtn = document.getElementById("telemetryAcceptBtn");' +
    'const telemetryDeclineBtn = document.getElementById("telemetryDeclineBtn");' +
    'const telemetryConsentToggle = document.getElementById("telemetryConsentToggle");' +
    'const telemetryStatusBadge = document.getElementById("telemetryStatusBadge");' +
    'const telemetryInlineMsg = document.getElementById("telemetryInlineMsg");' +
    'const openBugReportBtn = document.getElementById("openBugReportBtn");' +
    'const bugReportModal = document.getElementById("bugReportModal");' +
    'const bugCloseBtn = document.getElementById("bugCloseBtn");' +
    'const bugCancelBtn = document.getElementById("bugCancelBtn");' +
    'const bugSubmitBtn = document.getElementById("bugSubmitBtn");' +
    'const bugDescInp = document.getElementById("bugDescInp");' +
    'const bugAcceptLogs = document.getElementById("bugAcceptLogs");' +
    'const bugReportMsg = document.getElementById("bugReportMsg");' +
    'const bugLogSummaryLine = document.getElementById("bugLogSummaryLine");' +
    'const bugReasonBtns = [...document.querySelectorAll("[data-bug-reason]")];' +
    'const openSuggestBtn = document.getElementById("openSuggestBtn");' +
    'const suggestModal = document.getElementById("suggestModal");' +
    'const suggestCloseBtn = document.getElementById("suggestCloseBtn");' +
    'const suggestCancelBtn = document.getElementById("suggestCancelBtn");' +
    'const suggestSubmitBtn = document.getElementById("suggestSubmitBtn");' +
    'const suggestTitleInp = document.getElementById("suggestTitleInp");' +
    'const suggestDescInp = document.getElementById("suggestDescInp");' +
    'const suggestAcceptLogs = document.getElementById("suggestAcceptLogs");' +
    'const suggestLogSummaryLine = document.getElementById("suggestLogSummaryLine");' +
    'const suggestMsg = document.getElementById("suggestMsg");' +
    'const suggestCatBtns = [...document.querySelectorAll("[data-suggest-cat]")];' +
    'function getActiveModalEl() {' +
    '  const ids = ["resetConfirmModal", "suggestModal", "bugReportModal", "telemetryConsentModal"];' +
    '  for (let i = 0; i < ids.length; i++) {' +
    '    const el = document.getElementById(ids[i]);' +
    '    if (el && !el.classList.contains("hidden")) return el;' +
    '  }' +
    '  return null;' +
    '}' +
    'function getModalFocusables(modalEl) {' +
    '  if (!modalEl) return [];' +
    '  const list = [...modalEl.querySelectorAll("a[href],button:not([disabled]),input:not([disabled]):not([type=hidden]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex=\\"-1\\"])")];' +
    '  return list.filter(el => el.offsetParent !== null && !el.classList.contains("sr"));' +
    '}' +
    'function enterModalFocus(modalEl, preferredEl) {' +
    '  if (!modalEl) return;' +
    '  const active = document.activeElement;' +
    '  if (active && active !== document.body && !modalEl.contains(active)) modalEl._prevFocus = active;' +
    '  const target = (preferredEl && preferredEl.offsetParent !== null && !preferredEl.disabled) ? preferredEl : (getModalFocusables(modalEl)[0] || modalEl.querySelector(".modal-card") || modalEl);' +
    '  if (target) {' +
    '    if (target.classList && target.classList.contains("modal-card") && !target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");' +
    '    try { target.focus(); } catch (_e) {}' +
    '  }' +
    '}' +
    'function exitModalFocus(modalEl) {' +
    '  if (!modalEl) return;' +
    '  const prev = modalEl._prevFocus;' +
    '  modalEl._prevFocus = null;' +
    '  if (prev && document.body.contains(prev) && typeof prev.focus === "function") {' +
    '    try { prev.focus(); } catch (_e) {}' +
    '  }' +
    '}' +
    'document.addEventListener("keydown", (e) => {' +
    '  if (e.key !== "Tab") return;' +
    '  const modalEl = getActiveModalEl();' +
    '  if (!modalEl) return;' +
    '  const items = getModalFocusables(modalEl);' +
    '  if (!items.length) { e.preventDefault(); return; }' +
    '  const first = items[0];' +
    '  const last = items[items.length - 1];' +
    '  const cur = document.activeElement;' +
    '  if (e.shiftKey) {' +
    '    if (cur === first || !modalEl.contains(cur)) { e.preventDefault(); last.focus(); }' +
    '  } else {' +
    '    if (cur === last || !modalEl.contains(cur)) { e.preventDefault(); first.focus(); }' +
    '  }' +
    '});' +
    'function syncBodyScrollLock() {' +
    '  const consentOpen = telemetryConsentModal && !telemetryConsentModal.classList.contains("hidden");' +
    '  const bugOpen = bugReportModal && !bugReportModal.classList.contains("hidden");' +
    '  const suggestOpen = suggestModal && !suggestModal.classList.contains("hidden");' +
    '  const notifEl = document.getElementById("notifModal");' +
    '  const notifOpen = notifEl && !notifEl.classList.contains("hidden");' +
    '  const resetEl = document.getElementById("resetConfirmModal");' +
    '  const resetOpen = resetEl && !resetEl.classList.contains("hidden");' +
    '  document.body.style.overflow = (consentOpen || bugOpen || suggestOpen || notifOpen || resetOpen) ? "hidden" : "";' +
    '}' +
    'function syncTelemetryUi() {' +
    '  const c = telemetryState.consent;' +
    '  if (telemetryConsentToggle) telemetryConsentToggle.checked = c === true;' +
    '  if (telemetryStatusBadge) {' +
    '    telemetryStatusBadge.className = "tel-badge " + (c === true ? "is-on" : c === false ? "is-off" : "is-pending");' +
    '    telemetryStatusBadge.textContent = t(c === true ? "telStatusAccepted" : c === false ? "telStatusDeclined" : "telStatusUndecided");' +
    '  }' +
    '  if (telemetryConsentModal) { const wasOpen = !telemetryConsentModal.classList.contains("hidden"); const willOpen = c === null; if (willOpen && typeof closeArcSelect === "function" && openArcSelect) closeArcSelect(openArcSelect, false); telemetryConsentModal.classList.toggle("hidden", !willOpen); if (willOpen && !wasOpen) enterModalFocus(telemetryConsentModal); else if (!willOpen && wasOpen) exitModalFocus(telemetryConsentModal); }' +
    '  if (bugLogSummaryLine) {' +
    '    const files = Array.isArray(telemetryState.logSummary) ? telemetryState.logSummary.map(x => x && x.name).filter(Boolean) : [];' +
    '    bugLogSummaryLine.classList.toggle("hidden", !files.length);' +
    '    bugLogSummaryLine.textContent = files.length ? tf("bugLogsIncluded", { files: files.join(", ") }) : "";' +
    '  }' +
    '  if (suggestLogSummaryLine) {' +
    '    const files = Array.isArray(telemetryState.logSummary) ? telemetryState.logSummary.map(x => x && x.name).filter(Boolean) : [];' +
    '    suggestLogSummaryLine.classList.toggle("hidden", !files.length);' +
    '    suggestLogSummaryLine.textContent = files.length ? tf("bugLogsIncluded", { files: files.join(", ") }) : "";' +
    '  }' +
    '  syncBodyScrollLock();' +
    '}' +
    'async function submitTelemetryConsent(val, fromModal) {' +
    '  if (telemetryBusy) return;' +
    '  telemetryBusy = true;' +
    '  if (telemetryAcceptBtn) telemetryAcceptBtn.disabled = true;' +
    '  if (telemetryDeclineBtn) telemetryDeclineBtn.disabled = true;' +
    '  if (telemetryConsentToggle) telemetryConsentToggle.disabled = true;' +
    '  if (fromModal && telemetryConsentMsg) { telemetryConsentMsg.className = "modal-msg hidden"; telemetryConsentMsg.textContent = ""; }' +
    '  if (!fromModal && telemetryInlineMsg) { telemetryInlineMsg.className = "tel-inline-msg"; telemetryInlineMsg.textContent = t("telSaving"); }' +
    '  try {' +
    '    let r, j;' +
    '    for (let attempt = 0; attempt < 2; attempt++) {' +
    '      try {' +
    '        r = await apiFetch("/api/telemetry/consent", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ consent: Boolean(val) }) });' +
    '        j = await r.json().catch(() => ({}));' +
    '        if (r.ok && j && j.ok) break;' +
    '        if (attempt === 0 && r.status >= 500) { await new Promise(res => setTimeout(res, 600)); continue; }' +
    '        throw new Error((j && j.error) || ("HTTP " + r.status));' +
    '      } catch (e) {' +
    '        if (attempt === 0 && (!r || r.status >= 500)) { await new Promise(res => setTimeout(res, 600)); continue; }' +
    '        throw e;' +
    '      }' +
    '    }' +
    '    telemetryState.consent = Boolean(j.consent);' +
    '    if (j.consentAt !== undefined) telemetryState.consentAt = j.consentAt;' +
    '    if (j.lastTelemetryAt !== undefined) telemetryState.lastTelemetryAt = j.lastTelemetryAt;' +
    '    if (j.intervalHours !== undefined) telemetryState.intervalHours = j.intervalHours;' +
    '    syncTelemetryUi();' +
    '    if (!fromModal && telemetryInlineMsg) { telemetryInlineMsg.className = "tel-inline-msg"; telemetryInlineMsg.textContent = t(telemetryState.consent ? "telSavedOn" : "telSavedOff"); }' +
    '  } catch (err) {' +
    '    syncTelemetryUi();' +
    '    const detail = (err && err.message && err.message !== "Failed to fetch") ? (" (" + String(err.message).slice(0, 80) + ")") : "";' +
    '    if (fromModal && telemetryConsentMsg) { telemetryConsentMsg.className = "modal-msg is-err"; telemetryConsentMsg.textContent = t("telSaveErr") + detail; }' +
    '    else if (telemetryInlineMsg) { telemetryInlineMsg.className = "tel-inline-msg is-err"; telemetryInlineMsg.textContent = t("telSaveErr") + detail; }' +
    '  } finally {' +
    '    telemetryBusy = false;' +
    '    if (telemetryAcceptBtn) telemetryAcceptBtn.disabled = false;' +
    '    if (telemetryDeclineBtn) telemetryDeclineBtn.disabled = false;' +
    '    if (telemetryConsentToggle) telemetryConsentToggle.disabled = false;' +
    '  }' +
    '}' +
    'if (telemetryAcceptBtn) telemetryAcceptBtn.addEventListener("click", () => submitTelemetryConsent(true, true));' +
    'if (telemetryDeclineBtn) telemetryDeclineBtn.addEventListener("click", () => submitTelemetryConsent(false, true));' +
    'if (telemetryConsentToggle) telemetryConsentToggle.addEventListener("change", () => submitTelemetryConsent(telemetryConsentToggle.checked, false));' +
    'function syncBugSubmitState() {' +
    '  if (!bugSubmitBtn) return;' +
    '  const logsOk = Boolean(bugAcceptLogs && bugAcceptLogs.checked);' +
    '  bugSubmitBtn.disabled = bugSubmitting || !bugReason || !logsOk;' +
    '  bugSubmitBtn.textContent = t(bugSubmitting ? "bugSubmittingBtn" : "bugSubmitBtn");' +
    '}' +
    'function openBugModal() {' +
    '  if (typeof closeArcSelect === "function" && openArcSelect) closeArcSelect(openArcSelect, false);' +
    '  if (!bugReportModal) return;' +
    '  if (bugReportMsg) { bugReportMsg.className = "modal-msg hidden"; bugReportMsg.textContent = ""; }' +
    '  if (bugAcceptLogs) bugAcceptLogs.checked = true;' +
    '  bugReportModal.classList.remove("hidden");' +
    '  syncBugSubmitState();' +
    '  syncBodyScrollLock();' +
    '  enterModalFocus(bugReportModal);' +
    '}' +
    'function closeBugModal() {' +
    '  if (!bugReportModal || bugSubmitting) return;' +
    '  bugReportModal.classList.add("hidden");' +
    '  syncBodyScrollLock();' +
    '  exitModalFocus(bugReportModal);' +
    '}' +
    'if (openBugReportBtn) openBugReportBtn.addEventListener("click", openBugModal);' +
    'if (bugCloseBtn) bugCloseBtn.addEventListener("click", closeBugModal);' +
    'if (bugCancelBtn) bugCancelBtn.addEventListener("click", closeBugModal);' +
    'if (bugReportModal) bugReportModal.addEventListener("click", (e) => { if (e.target === bugReportModal && !bugSubmitting) closeBugModal(); });' +
    'bugReasonBtns.forEach(btn => btn.addEventListener("click", () => {' +
    '  if (bugSubmitting) return;' +
    '  bugReason = btn.dataset.bugReason || "other";' +
    '  bugReasonBtns.forEach(b => b.classList.toggle("is-active", b === btn));' +
    '  syncBugSubmitState();' +
    '}));' +
    'if (bugAcceptLogs) bugAcceptLogs.addEventListener("change", syncBugSubmitState);' +
    'if (bugSubmitBtn) bugSubmitBtn.addEventListener("click", async () => {' +
    '  if (bugSubmitting || !(bugAcceptLogs && bugAcceptLogs.checked)) return;' +
    '  bugSubmitting = true;' +
    '  if (bugCancelBtn) bugCancelBtn.disabled = true;' +
    '  if (bugCloseBtn) bugCloseBtn.disabled = true;' +
    '  if (bugReportMsg) { bugReportMsg.className = "modal-msg hidden"; bugReportMsg.textContent = ""; }' +
    '  syncBugSubmitState();' +
    '  try {' +
    '    const desc = bugDescInp ? String(bugDescInp.value || "").trim().slice(0, 2000) : "";' +
    '    const acceptLogs = Boolean(bugAcceptLogs && bugAcceptLogs.checked);' +
    '    const r = await apiFetch("/api/bug-report", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reason: bugReason, description: desc, acceptLogs }) });' +
    '    const j = await r.json().catch(() => ({}));' +
    '    if (!r.ok || !j || !j.ok) throw new Error((j && j.error) || ("HTTP " + r.status));' +
    '    if (bugDescInp) bugDescInp.value = "";' +
    '    if (bugAcceptLogs) bugAcceptLogs.checked = true;' +
    '    if (bugReportMsg) { bugReportMsg.className = "modal-msg is-ok"; bugReportMsg.textContent = tf("bugSuccessMsg", { id: j.reportId || "-" }); }' +
    '  } catch (err) {' +
    '    if (bugReportMsg) { bugReportMsg.className = "modal-msg is-err"; bugReportMsg.textContent = tf("bugErrMsg", { err: (err && err.message) || "error" }); }' +
    '  } finally {' +
    '    bugSubmitting = false;' +
    '    if (bugCancelBtn) bugCancelBtn.disabled = false;' +
    '    if (bugCloseBtn) bugCloseBtn.disabled = false;' +
    '    syncBugSubmitState();' +
    '  }' +
    '});' +
    'function syncSuggestSubmitState() {' +
    '  if (!suggestSubmitBtn) return;' +
    '  const descLen = suggestDescInp ? String(suggestDescInp.value || "").trim().length : 0;' +
    '  suggestSubmitBtn.disabled = suggestSubmitting || !suggestCategory || descLen < 3;' +
    '  suggestSubmitBtn.textContent = t(suggestSubmitting ? "suggestSubmittingBtn" : "suggestSubmitBtn");' +
    '}' +
    'function openSuggestModal() {' +
    '  if (typeof closeArcSelect === "function" && openArcSelect) closeArcSelect(openArcSelect, false);' +
    '  if (!suggestModal) return;' +
    '  if (suggestMsg) { suggestMsg.className = "modal-msg hidden"; suggestMsg.textContent = ""; }' +
    '  suggestModal.classList.remove("hidden");' +
    '  syncSuggestSubmitState();' +
    '  syncBodyScrollLock();' +
    '  enterModalFocus(suggestModal, suggestTitleInp);' +
    '}' +
    'function closeSuggestModal() {' +
    '  if (!suggestModal || suggestSubmitting) return;' +
    '  suggestModal.classList.add("hidden");' +
    '  syncBodyScrollLock();' +
    '  exitModalFocus(suggestModal);' +
    '}' +
    'if (openSuggestBtn) openSuggestBtn.addEventListener("click", openSuggestModal);' +
    'if (suggestCloseBtn) suggestCloseBtn.addEventListener("click", closeSuggestModal);' +
    'if (suggestCancelBtn) suggestCancelBtn.addEventListener("click", closeSuggestModal);' +
    'if (suggestModal) suggestModal.addEventListener("click", (e) => { if (e.target === suggestModal && !suggestSubmitting) closeSuggestModal(); });' +
    'suggestCatBtns.forEach(btn => btn.addEventListener("click", () => {' +
    '  if (suggestSubmitting) return;' +
    '  suggestCategory = btn.dataset.suggestCat || "other";' +
    '  suggestCatBtns.forEach(b => b.classList.toggle("is-active", b === btn));' +
    '  syncSuggestSubmitState();' +
    '}));' +
    'if (suggestDescInp) suggestDescInp.addEventListener("input", syncSuggestSubmitState);' +
    'if (suggestSubmitBtn) suggestSubmitBtn.addEventListener("click", async () => {' +
    '  if (suggestSubmitting) return;' +
    '  const desc = suggestDescInp ? String(suggestDescInp.value || "").trim().slice(0, 2000) : "";' +
    '  if (desc.length < 3) {' +
    '    if (suggestMsg) { suggestMsg.className = "modal-msg is-err"; suggestMsg.textContent = t("suggestNeedDesc"); }' +
    '    syncSuggestSubmitState();' +
    '    return;' +
    '  }' +
    '  suggestSubmitting = true;' +
    '  if (suggestCancelBtn) suggestCancelBtn.disabled = true;' +
    '  if (suggestCloseBtn) suggestCloseBtn.disabled = true;' +
    '  if (suggestMsg) { suggestMsg.className = "modal-msg hidden"; suggestMsg.textContent = ""; }' +
    '  syncSuggestSubmitState();' +
    '  try {' +
    '    const title = suggestTitleInp ? String(suggestTitleInp.value || "").trim().slice(0, 120) : "";' +
    '    const acceptLogs = Boolean(suggestAcceptLogs && suggestAcceptLogs.checked);' +
    '    const r = await apiFetch("/api/suggestion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ category: suggestCategory, title, description: desc, acceptLogs }) });' +
    '    const j = await r.json().catch(() => ({}));' +
    '    if (!r.ok || !j || !j.ok) throw new Error((j && j.error) || ("HTTP " + r.status));' +
    '    if (suggestTitleInp) suggestTitleInp.value = "";' +
    '    if (suggestDescInp) suggestDescInp.value = "";' +
    '    if (suggestAcceptLogs) suggestAcceptLogs.checked = false;' +
    '    if (suggestMsg) { suggestMsg.className = "modal-msg is-ok"; suggestMsg.textContent = tf("suggestSuccessMsg", { id: j.suggestionId || "-" }); }' +
    '  } catch (err) {' +
    '    if (suggestMsg) { suggestMsg.className = "modal-msg is-err"; suggestMsg.textContent = tf("suggestErrMsg", { err: (err && err.message) || "error" }); }' +
    '  } finally {' +
    '    suggestSubmitting = false;' +
    '    if (suggestCancelBtn) suggestCancelBtn.disabled = false;' +
    '    if (suggestCloseBtn) suggestCloseBtn.disabled = false;' +
    '    syncSuggestSubmitState();' +
    '  }' +
    '});' +
    'let notifState = Object.assign({ ingestEnabled: true, lastCheckedAt: null, unreadCount: 0, notifications: [] }, INIT_NOTIFICATIONS || {});' +
    'let notifBannerDismissedSession = false;' +
    'let notifRefreshing = false;' +
    'const notifBtn = document.getElementById("notifBtn");' +
    'const notifBadge = document.getElementById("notifBadge");' +
    'const notifBanner = document.getElementById("notifBanner");' +
    'const notifBannerMain = document.getElementById("notifBannerMain");' +
    'const notifBannerTxt = document.getElementById("notifBannerTxt");' +
    'const notifBannerOpenBtn = document.getElementById("notifBannerOpenBtn");' +
    'const notifBannerCloseBtn = document.getElementById("notifBannerCloseBtn");' +
    'const notifModal = document.getElementById("notifModal");' +
    'const notifCloseBtn = document.getElementById("notifCloseBtn");' +
    'const notifDoneBtn = document.getElementById("notifDoneBtn");' +
    'const notifRefreshBtn = document.getElementById("notifRefreshBtn");' +
    'const notifStatusMsg = document.getElementById("notifStatusMsg");' +
    'const notifList = document.getElementById("notifList");' +
    'function formatNotifDate(iso) {' +
    '  if (!iso) return "";' +
    '  try {' +
    '    const d = new Date(iso);' +
    '    if (isNaN(d.getTime())) return "";' +
    '    return d.toLocaleString(document.documentElement.lang || undefined, { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });' +
    '  } catch (_) { return ""; }' +
    '}' +
    'function safeNotifUrl(raw) {' +
    '  if (typeof raw !== "string" || !raw.trim()) return "";' +
    '  try { const u = new URL(raw.trim()); return (u.protocol === "https:" || u.protocol === "http:") ? u.toString() : ""; } catch (_) { return ""; }' +
    '}' +
    'function renderNotificationsUi() {' +
    '  const items = Array.isArray(notifState.notifications) ? notifState.notifications : [];' +
    '  const unreadItems = items.filter(x => x && !x.read);' +
    '  const unread = unreadItems.length;' +
    '  notifState.unreadCount = unread;' +
    '  if (notifBadge) {' +
    '    notifBadge.textContent = unread > 9 ? "9+" : String(unread || "");' +
    '    notifBadge.classList.toggle("hidden", unread <= 0);' +
    '  }' +
    '  if (notifBtn) { notifBtn.title = t("notifBellLabel") + (unread > 0 ? (" (" + unread + ")") : ""); }' +
    '  if (notifBanner && notifBannerTxt) {' +
    '    const top = unreadItems[0] || null;' +
    '    if (top && !notifBannerDismissedSession) {' +
    '      notifBanner.className = "notif-banner is-show" + (top.severity === "success" ? " is-success" : top.severity === "warning" ? " is-warning" : "");' +
    '      notifBannerTxt.textContent = "";' +
    '      const st = document.createElement("strong");' +
    '      st.textContent = top.scope === "direct" ? t("notifBannerDirect") : t("notifBannerBroadcast");' +
    '      const sp = document.createElement("span");' +
    '      sp.textContent = top.title + (unread > 1 ? (" (+" + (unread - 1) + ")") : "");' +
    '      notifBannerTxt.appendChild(st);' +
    '      notifBannerTxt.appendChild(sp);' +
    '    } else {' +
    '      notifBanner.className = "notif-banner";' +
    '    }' +
    '  }' +
    '  if (!notifList) return;' +
    '  notifList.textContent = "";' +
    '  if (notifState.ingestEnabled === false) {' +
    '    const em = document.createElement("div"); em.className = "notif-empty"; em.textContent = t("notifDisabled"); notifList.appendChild(em); return;' +
    '  }' +
    '  if (items.length === 0) {' +
    '    const em = document.createElement("div"); em.className = "notif-empty"; em.textContent = t("notifEmpty"); notifList.appendChild(em); return;' +
    '  }' +
    '  items.forEach((item) => {' +
    '    const card = document.createElement("article");' +
    '    card.className = "notif-item " + (item.read ? "is-read" : "is-unread") + (item.severity === "success" ? " is-success" : item.severity === "warning" ? " is-warning" : "");' +
    '    const top = document.createElement("div"); top.className = "notif-item-top";' +
    '    const chips = document.createElement("div"); chips.className = "notif-chips";' +
    '    if (!item.read) { const cNew = document.createElement("span"); cNew.className = "notif-chip is-new"; cNew.textContent = t("notifNewBadge"); chips.appendChild(cNew); }' +
    '    const cScope = document.createElement("span"); cScope.className = "notif-chip"; cScope.textContent = item.scope === "direct" ? t("notifScopeDirect") : t("notifScopeBroadcast"); chips.appendChild(cScope);' +
    '    const cSev = document.createElement("span"); cSev.className = "notif-chip" + (item.severity === "success" ? " is-success" : item.severity === "warning" ? " is-warning" : ""); cSev.textContent = item.severity === "success" ? t("notifSevSuccess") : item.severity === "warning" ? t("notifSevWarning") : t("notifSevInfo"); chips.appendChild(cSev);' +
    '    if (item.refId) { const cRef = document.createElement("span"); cRef.className = "notif-chip is-mono"; cRef.textContent = item.refId; chips.appendChild(cRef); }' +
    '    top.appendChild(chips);' +
    '    const btnDis = document.createElement("button"); btnDis.type = "button"; btnDis.className = "notif-banner-x"; btnDis.title = t("notifDismissBtn"); btnDis.setAttribute("aria-label", t("notifDismissBtn")); btnDis.textContent = "\u00D7";' +
    '    btnDis.addEventListener("click", () => dismissNotifIds([item.id]));' +
    '    top.appendChild(btnDis);' +
    '    card.appendChild(top);' +
    '    const h = document.createElement("h3"); h.className = "notif-item-title"; h.textContent = item.title || ""; card.appendChild(h);' +
    '    const p = document.createElement("p"); p.className = "notif-item-msg"; p.textContent = item.message || ""; card.appendChild(p);' +
    '    const foot = document.createElement("div"); foot.className = "notif-item-foot";' +
    '    const dt = document.createElement("span"); dt.className = "notif-item-date"; dt.textContent = formatNotifDate(item.createdAt); foot.appendChild(dt);' +
    '    const acts = document.createElement("div"); acts.className = "notif-item-acts";' +
    '    const safeUrl = safeNotifUrl(item.actionUrl);' +
    '    if (safeUrl) { const a = document.createElement("a"); a.className = "notif-mini-btn is-primary"; a.href = safeUrl; a.target = "_blank"; a.rel = "noopener noreferrer"; a.textContent = item.actionLabel || t("notifBannerOpen"); acts.appendChild(a); }' +
    '    foot.appendChild(acts);' +
    '    card.appendChild(foot);' +
    '    notifList.appendChild(card);' +
    '  });' +
    '}' +
    'async function refreshNotifications(force) {' +
    '  if (notifRefreshing || notifState.ingestEnabled === false) return;' +
    '  notifRefreshing = true;' +
    '  if (notifRefreshBtn) { notifRefreshBtn.disabled = true; notifRefreshBtn.textContent = t("notifRefreshing"); }' +
    '  if (notifStatusMsg) { notifStatusMsg.className = "modal-msg hidden"; notifStatusMsg.textContent = ""; }' +
    '  try {' +
    '    const qs = force ? "?refresh=1&force=1" : "?refresh=1";' +
    '    const r = await apiFetch("/api/notifications" + qs);' +
    '    const j = await r.json().catch(() => ({}));' +
    '    if (r.ok && j && j.ok) {' +
    '      notifState = Object.assign({}, notifState, { ingestEnabled: j.ingestEnabled !== false, lastCheckedAt: j.lastCheckedAt || null, unreadCount: Number(j.unreadCount) || 0, notifications: Array.isArray(j.notifications) ? j.notifications : [] });' +
    '      renderNotificationsUi();' +
    '      if (notifModal && !notifModal.classList.contains("hidden") && notifState.unreadCount > 0) markNotifRead({ all: true });' +
    '    } else if (force && notifStatusMsg) {' +
    '      notifStatusMsg.className = "modal-msg is-err"; notifStatusMsg.textContent = t("notifErrLoad");' +
    '    }' +
    '  } catch (_) {' +
    '    if (force && notifStatusMsg) { notifStatusMsg.className = "modal-msg is-err"; notifStatusMsg.textContent = t("notifErrLoad"); }' +
    '  } finally {' +
    '    notifRefreshing = false;' +
    '    if (notifRefreshBtn) { notifRefreshBtn.disabled = false; notifRefreshBtn.textContent = t("notifRefreshBtn"); }' +
    '  }' +
    '}' +
    'async function markNotifRead(payload) {' +
    '  try {' +
    '    const r = await apiFetch("/api/notifications/read", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload || {}) });' +
    '    const j = await r.json().catch(() => ({}));' +
    '    if (r.ok && j && j.ok) {' +
    '      notifState = Object.assign({}, notifState, { unreadCount: Number(j.unreadCount) || 0, notifications: Array.isArray(j.notifications) ? j.notifications : [] });' +
    '      renderNotificationsUi();' +
    '    }' +
    '  } catch (_) {}' +
    '}' +
    'async function dismissNotifIds(ids) {' +
    '  try {' +
    '    const r = await apiFetch("/api/notifications/dismiss", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids }) });' +
    '    const j = await r.json().catch(() => ({}));' +
    '    if (r.ok && j && j.ok) {' +
    '      notifState = Object.assign({}, notifState, { unreadCount: Number(j.unreadCount) || 0, notifications: Array.isArray(j.notifications) ? j.notifications : [] });' +
    '      renderNotificationsUi();' +
    '    }' +
    '  } catch (_) {}' +
    '}' +
    'function positionNotifPop() {' +
    '  if (!notifModal || notifModal.classList.contains("hidden")) return;' +
    '  const popW = Math.min(360, Math.max(240, window.innerWidth - 24));' +
    '  const r = notifBtn ? notifBtn.getBoundingClientRect() : null;' +
    '  if (r && r.width > 0 && r.bottom > 0 && r.top < window.innerHeight) {' +
    '    const left = Math.max(12, Math.min(window.innerWidth - popW - 12, r.right - popW));' +
    '    notifModal.style.left = Math.round(left) + "px";' +
    '    notifModal.style.top = Math.round(r.bottom + 8) + "px";' +
    '  } else {' +
    '    notifModal.style.left = Math.max(12, Math.round(window.innerWidth - popW - 16)) + "px";' +
    '    notifModal.style.top = "64px";' +
    '  }' +
    '}' +
    'function openNotifModal() {' +
    '  if (typeof closeArcSelect === "function" && openArcSelect) closeArcSelect(openArcSelect, false);' +
    '  if (!notifModal) return;' +
    '  if (notifStatusMsg) { notifStatusMsg.className = "modal-msg hidden"; notifStatusMsg.textContent = ""; }' +
    '  renderNotificationsUi();' +
    '  notifModal.classList.remove("hidden");' +
    '  positionNotifPop();' +
    '  if (notifBtn) notifBtn.setAttribute("aria-expanded", "true");' +
    '  if (notifState.unreadCount > 0) markNotifRead({ all: true });' +
    '  refreshNotifications(false);' +
    '}' +
    'function closeNotifModal() {' +
    '  if (!notifModal) return;' +
    '  notifModal.classList.add("hidden");' +
    '  if (notifBtn) notifBtn.setAttribute("aria-expanded", "false");' +
    '}' +
    'if (notifBtn) notifBtn.addEventListener("click", (e) => { e.stopPropagation(); if (notifModal && !notifModal.classList.contains("hidden")) closeNotifModal(); else openNotifModal(); });' +
    'if (notifBannerMain) notifBannerMain.addEventListener("click", (e) => { e.stopPropagation(); openNotifModal(); });' +
    'if (notifBannerMain) notifBannerMain.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openNotifModal(); } });' +
    'if (notifBannerOpenBtn) notifBannerOpenBtn.addEventListener("click", (e) => { e.stopPropagation(); openNotifModal(); });' +
    'if (notifBannerCloseBtn) notifBannerCloseBtn.addEventListener("click", () => { notifBannerDismissedSession = true; renderNotificationsUi(); });' +
    'if (notifBanner) attachSwipeDismiss(notifBanner, (dx) => { notifBanner.style.transform = "translateX(" + dx + "px)"; notifBanner.style.opacity = "0"; setTimeout(() => { notifBannerDismissedSession = true; notifBanner.style.transform = ""; notifBanner.style.opacity = ""; renderNotificationsUi(); }, 180); }, { ignoreSel: "button,a", suppressClick: true });' +
    'if (notifCloseBtn) notifCloseBtn.addEventListener("click", closeNotifModal);' +
    'if (notifDoneBtn) notifDoneBtn.addEventListener("click", closeNotifModal);' +
    'document.addEventListener("click", (e) => { if (!notifModal || notifModal.classList.contains("hidden")) return; if (notifModal.contains(e.target) || (notifBtn && notifBtn.contains(e.target))) return; closeNotifModal(); });' +
    'window.addEventListener("resize", positionNotifPop); window.addEventListener("scroll", positionNotifPop, true);' +
    'if (notifRefreshBtn) notifRefreshBtn.addEventListener("click", () => refreshNotifications(true));' +
    'document.addEventListener("keydown", (e) => {' +
    '  if (e.key !== "Escape") return;' +
    '  if (telemetryConsentModal && !telemetryConsentModal.classList.contains("hidden")) { e.preventDefault(); return; }' +
    '  if (bugReportModal && !bugReportModal.classList.contains("hidden") && !bugSubmitting) closeBugModal();' +
    '  if (suggestModal && !suggestModal.classList.contains("hidden") && !suggestSubmitting) closeSuggestModal();' +
    '  if (notifModal && !notifModal.classList.contains("hidden")) closeNotifModal();' +
    '});' +
    'applyUiLang(uiLangPref, false);' +
    'syncArcSelects();' +
    'renderAll(false);' +
    'if (failoverOnEl && failoverOnEl.checked && failoverAuto) fetchNetSpeed(false);' +
    'loadBlacklistUi();' +
    'renderNotificationsUi();' +
    'setTimeout(() => refreshNotifications(false), 1200);' +
    '(function initCustomReposAndBackup(){' +
    '  let crType = "nuvio";' +
    '  let lastCustomRepos = [];' +
    '  let lastCustomM3u = [];' +
    '  const crList = document.getElementById("crList");' +
    '  const crCount = document.getElementById("crCount");' +
    '  const crMsg = document.getElementById("crMsg");' +
    '  const crUrlInp = document.getElementById("crUrlInp");' +
    '  const crAddBtn = document.getElementById("crAddBtn");' +
    '  const crCheckBtn = document.getElementById("crCheckBtn");' +
    '  const crHealthSum = document.getElementById("crHealthSum");' +
    '  const crCs3OptRow = document.getElementById("crCs3OptRow");' +
    '  const crNameInp = document.getElementById("crNameInp");' +
    '  const crAddonBox = document.getElementById("crAddonBox");' +
    '  const crAddonUrl = document.getElementById("crAddonUrl");' +
    '  const crAddonCopy = document.getElementById("crAddonCopy");' +
    '  const crCustomCatChk = document.getElementById("crCustomCatChk");' +
    '  let crHealthMap = {};' +
    '  let crCheckingNow = false;' +
    '  const setCrMsg = (txt, cls) => { if (crMsg) { crMsg.textContent = txt || ""; crMsg.className = "cr-msg" + (cls ? (" " + cls) : ""); } if (txt && (cls === "is-ok" || cls === "is-err")) showToast(txt, cls === "is-err" ? "err" : "ok"); };' +
    '  document.querySelectorAll("#crTypeSeg button[data-crtype]").forEach(b => b.addEventListener("click", () => {' +
    '    crType = b.dataset.crtype === "cs3" ? "cs3" : (b.dataset.crtype === "stremio" ? "stremio" : "nuvio");' +
    '    document.querySelectorAll("#crTypeSeg button[data-crtype]").forEach(x => x.classList.toggle("is-active", x === b));' +
    '    if (crCs3OptRow) crCs3OptRow.classList.toggle("hidden", crType !== "cs3");' +
    '  }));' +
    '  function renderCustomRepos(items) {' +
    '    const list = Array.isArray(items) ? items : [];' +
    '    lastCustomRepos = list;' +
    '    if (crCount) crCount.textContent = String(list.length);' +
    '    if (crAddonBox) { const showAddon = list.some(it => it && it.customCatalog); crAddonBox.classList.toggle("hidden", !showAddon); if (showAddon && crAddonUrl) crAddonUrl.value = ORIGIN + "/saved/custom/manifest.json"; }' +
    '    if (crCheckBtn) crCheckBtn.classList.toggle("hidden", list.length === 0);' +
    '    if (crHealthSum) {' +
    '      if (!list.length) { crHealthSum.classList.add("hidden"); crHealthSum.textContent = ""; }' +
    '      else {' +
    '        let okN = 0, checkedN = 0;' +
    '        list.forEach(it => { const h = crHealthMap[it.id]; if (h) { checkedN++; if (h.status === "ok") okN++; } });' +
    '        if (checkedN > 0) { crHealthSum.textContent = tf("crSumOk", { ok: okN, total: list.length }); crHealthSum.classList.remove("hidden"); }' +
    '        else { crHealthSum.classList.add("hidden"); }' +
    '      }' +
    '    }' +
    '    if (!crList) return;' +
    '    crList.innerHTML = "";' +
    '    if (!list.length) { const sp = document.createElement("span"); sp.className = "count is-plain"; sp.textContent = t("crEmpty"); crList.appendChild(sp); return; }' +
    '    list.forEach(it => {' +
    '      const row = document.createElement("div"); row.className = "cr-item";' +
    '      const meta = document.createElement("div"); meta.className = "cr-meta";' +
    '      const top = document.createElement("div"); top.className = "cr-top";' +
    '      const bdg = document.createElement("span"); bdg.className = "cr-badge" + (it.type === "stremio" ? " is-stremio" : ""); bdg.textContent = it.type === "cs3" ? "CS3" : (it.type === "stremio" ? "Stremio" : "Nuvio");' +
    '      const nm = document.createElement("span"); nm.className = "cr-name"; nm.textContent = it.name || it.url;' +
    '      top.append(bdg, nm);' +
    '      const uEl = document.createElement("div"); uEl.className = "cr-url"; uEl.textContent = it.url;' +
    '      meta.append(top, uEl);' +
    '      const h = crHealthMap[it.id];' +
    '      const hRow = document.createElement("div"); hRow.className = "cr-health";' +
    '      if (h) {' +
    '        const stPill = document.createElement("span");' +
    '        stPill.className = "cr-pill " + (h.status === "ok" ? "is-ok" : (h.status === "warn" ? "is-warn" : "is-err"));' +
    '        stPill.textContent = h.status === "ok" ? t("crStOk") : (h.status === "warn" ? t("crStWarn") : t("crStErr"));' +
    '        hRow.appendChild(stPill);' +
    '        if (h.latencyMs > 0) { const pMs = document.createElement("span"); pMs.className = "cr-pill"; pMs.textContent = h.latencyMs + " ms"; hRow.appendChild(pMs); }' +
    '        if (h.total > 0) { const pCmp = document.createElement("span"); pCmp.className = "cr-pill"; pCmp.textContent = tf("crStatCompat", { compat: h.compatible, total: h.total }); hRow.appendChild(pCmp); }' +
    '        if (h.status !== "err" && (h.total > 0 || h.loaded > 0)) { const pLd = document.createElement("span"); pLd.className = "cr-pill"; pLd.textContent = tf("crStatLoaded", { loaded: h.loaded }); hRow.appendChild(pLd); }' +
    '        if ((h.okCount || 0) + (h.failCount || 0) > 0) { const pHit = document.createElement("span"); pHit.className = "cr-pill"; pHit.textContent = tf("crStatHits", { ok: h.okCount || 0, fail: h.failCount || 0 }); hRow.appendChild(pHit); }' +
    '        if (h.skipReasons && h.skipReasons.nsfw > 0) { const pNs = document.createElement("span"); pNs.className = "cr-pill is-warn"; pNs.textContent = "Tür filtresi: " + h.skipReasons.nsfw; hRow.appendChild(pNs); }' +
    '        meta.appendChild(hRow);' +
    '        if (h.note) { const nt = document.createElement("div"); nt.className = "cr-note" + (h.status === "err" ? " is-err" : (h.status === "warn" ? " is-warn" : "")); nt.textContent = h.note; meta.appendChild(nt); }' +
    '      } else if (crCheckingNow) {' +
    '        const pWait = document.createElement("span"); pWait.className = "cr-pill"; pWait.textContent = t("crChecking"); hRow.appendChild(pWait); meta.appendChild(hRow);' +
    '      }' +
    '      const del = document.createElement("button"); del.type = "button"; del.className = "btn btn-flat btn-sm"; del.textContent = t("crRemoveBtn");' +
    '      del.addEventListener("click", async () => {' +
    '        del.disabled = true;' +
    '        try { const r = await apiFetch("/api/custom-repos/remove", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: it.id }) }); const j = await r.json(); if (r.ok && j.ok) { delete crHealthMap[it.id]; renderCustomRepos(j.items); setCrMsg(t("crRemoved"), "is-ok"); } else setCrMsg((j && j.error) || t("crRemoveErr"), "is-err"); }' +
    '        catch (_e) { setCrMsg(t("crConnErr"), "is-err"); } finally { del.disabled = false; }' +
    '      });' +
    '      const acts = document.createElement("div"); acts.className = "cr-actions";' +
    '      if (it.type === "cs3") {' +
    '        const catBtn = document.createElement("button"); catBtn.type = "button"; catBtn.className = "btn btn-flat cr-cat-btn" + (it.customCatalog ? " is-on" : "");' +
    '        catBtn.textContent = it.customCatalog ? t("crCatOn") : t("crCatOff");' +
    '        catBtn.addEventListener("click", async () => {' +
    '          catBtn.disabled = true;' +
    '          try {' +
    '            const r = await apiFetch("/api/custom-repos/toggle-catalog", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: it.id, enabled: !it.customCatalog }) });' +
    '            const j = await r.json();' +
    '            if (r.ok && j && j.ok) { if (j.health && j.health.id) crHealthMap[j.health.id] = j.health; renderCustomRepos(j.items); setCrMsg(t("crCatUpdated"), "is-ok"); }' +
    '            else setCrMsg((j && j.error) || t("crAddErr"), "is-err");' +
    '          } catch (_e) { setCrMsg(t("crConnErr"), "is-err"); } finally { catBtn.disabled = false; }' +
    '        });' +
    '        acts.appendChild(catBtn);' +
    '      }' +
    '      acts.appendChild(del);' +
    '      row.append(meta, acts); crList.appendChild(row);' +
    '    });' +
    '  }' +
    '  async function loadCustomRepoHealth(forceRefresh) {' +
    '    if (!lastCustomRepos.length) return;' +
    '    crCheckingNow = true;' +
    '    if (crCheckBtn) { crCheckBtn.disabled = true; crCheckBtn.textContent = t("crChecking"); }' +
    '    renderCustomRepos(lastCustomRepos);' +
    '    try {' +
    '      const r = await apiFetch("/api/custom-repos/health" + (forceRefresh ? "?refresh=1" : ""));' +
    '      const j = await r.json();' +
    '      if (r.ok && j && j.ok && j.results) { crHealthMap = j.results; }' +
    '    } catch (_e) {} finally {' +
    '      crCheckingNow = false;' +
    '      if (crCheckBtn) { crCheckBtn.disabled = false; crCheckBtn.textContent = t("crCheckBtn"); }' +
    '      renderCustomRepos(lastCustomRepos);' +
    '    }' +
    '  }' +
    '  if (crCheckBtn) crCheckBtn.addEventListener("click", () => { loadCustomRepoHealth(true); });' +
    '  if (crAddonCopy) crAddonCopy.addEventListener("click", async () => { const ok = await copyText(crAddonUrl ? crAddonUrl.value : ""); setCrMsg(ok ? t("crAddonCopied") : t("bkCopyFail"), ok ? "is-ok" : "is-err"); });' +
    '  async function loadCustomRepos() { try { const r = await apiFetch("/api/custom-repos"); const j = await r.json(); if (r.ok && j.ok) { renderCustomRepos(j.items); if (Array.isArray(j.items) && j.items.length) loadCustomRepoHealth(false); } } catch (_e) {} }' +
    '  if (crAddBtn) crAddBtn.addEventListener("click", async () => {' +
    '    const url = crUrlInp ? crUrlInp.value.trim() : "";' +
    '    if (!url) { setCrMsg(t("crNeedUrl"), "is-err"); return; }' +
    '    crAddBtn.disabled = true; setCrMsg(t("crAdding"), "");' +
    '    try {' +
    '      const wantCat = crType === "cs3" && Boolean(crCustomCatChk && crCustomCatChk.checked);' +
    '      const r = await apiFetch("/api/custom-repos/add", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type: crType, url, name: crNameInp ? crNameInp.value.trim() : "", customCatalog: wantCat }) });' +
    '      const j = await r.json();' +
    '      if (r.ok && j.ok) { if (crUrlInp) crUrlInp.value = ""; if (crNameInp) crNameInp.value = ""; if (crCustomCatChk) crCustomCatChk.checked = false; if (j.health && j.health.id) crHealthMap[j.health.id] = j.health; renderCustomRepos(j.items); setCrMsg(j.resolved && j.resolvedUrl ? (t("crAdded") + " → " + j.resolvedUrl) : t("crAdded"), "is-ok"); if (!j.health) loadCustomRepoHealth(true); }' +
    '      else setCrMsg((j && j.error) || t("crAddErr"), "is-err");' +
    '    } catch (_e) { setCrMsg(t("crConnErr"), "is-err"); } finally { crAddBtn.disabled = false; }' +
    '  });' +
    '  loadCustomRepos();' +
    '  const bkMsg = document.getElementById("bkMsg");' +
    '  const setBkMsg = (txt, cls) => { if (bkMsg) { bkMsg.textContent = txt || ""; bkMsg.className = "cr-msg" + (cls ? (" " + cls) : ""); } if (txt && (cls === "is-ok" || cls === "is-err")) showToast(txt, cls === "is-err" ? "err" : "ok"); };' +
    '  async function fetchBackupJson() {' +
    '    if (linkMode === "saved") await saveToServer(true);' +
    '    const r = await apiFetch("/api/backup/export"); const j = await r.json();' +
    '    if (!r.ok || !j || !j.ok) throw new Error((j && j.error) || t("bkFetchErr"));' +
    '    return JSON.stringify(j.backup, null, 2);' +
    '  }' +
    '  const bkExportBtn = document.getElementById("bkExportBtn");' +
    '  if (bkExportBtn) bkExportBtn.addEventListener("click", async () => {' +
    '    try {' +
    '      const txt = await fetchBackupJson();' +
    '      const fname = "lanettirr-backup-v" + APP_VERSION + ".json";' +
    '      if (window.LanettirrAndroid && typeof window.LanettirrAndroid.saveTextFile === "function") {' +
    '        const rawRes = window.LanettirrAndroid.saveTextFile(fname, txt, "application/json");' +
    '        let res = null;' +
    '        try { res = JSON.parse(String(rawRes || "")); } catch (_e) {}' +
    '        if (!res || !res.ok) throw new Error((res && res.error) || t("bkErrGeneric"));' +
    '        if (res.pending) {' +
    '          setBkMsg(t("bkExportSavePicker"), "is-ok");' +
    '        } else {' +
    '          const savedPath = String(res.path || ("Download/" + (res.fileName || fname)));' +
    '          setBkMsg(t("bkExportSavedTo").replace("{path}", savedPath), "is-ok");' +
    '        }' +
    '        return;' +
    '      }' +
    '      const blob = new Blob([txt], { type: "application/json" });' +
    '      const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = fname; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 400);' +
    '      const copied = await copyText(txt);' +
    '      setBkMsg(copied ? t("bkExportDownloadedCopied") : t("bkExportDownloaded"), "is-ok");' +
    '    } catch (e) { setBkMsg((e && e.message) || t("bkErrGeneric"), "is-err"); }' +
    '  });' +
    '  const bkCopyBtn = document.getElementById("bkCopyBtn");' +
    '  if (bkCopyBtn) bkCopyBtn.addEventListener("click", async () => {' +
    '    try { const txt = await fetchBackupJson(); const copied = await copyText(txt); if (copied) setBkMsg(t("bkCopied"), "is-ok"); else setBkMsg(t("bkCopyFail"), "is-err"); } catch (e) { setBkMsg((e && e.message) || t("bkCopyFail"), "is-err"); }' +
    '  });' +
    '  async function applyBackupText(rawTxt) {' +
    '    let parsed;' +
    '    try { parsed = JSON.parse(String(rawTxt || "").trim()); } catch (_e) { setBkMsg(t("bkInvalidJson"), "is-err"); return; }' +
    '    setBkMsg(t("bkRestoring"), "");' +
    '    try {' +
    '      const r = await apiFetch("/api/backup/import", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ backup: parsed }) });' +
    '      const j = await r.json();' +
    '      if (r.ok && j.ok) { setBkMsg(t("bkRestored"), "is-ok"); setTimeout(() => window.location.reload(), 900); }' +
    '      else setBkMsg((j && j.error) || t("bkRestoreErr"), "is-err");' +
    '    } catch (_e) { setBkMsg(t("crConnErr"), "is-err"); }' +
    '  }' +
    '  const bkFileBtn = document.getElementById("bkFileBtn");' +
    '  const bkFileInp = document.getElementById("bkFileInp");' +
    '  if (bkFileBtn && bkFileInp) {' +
    '    bkFileBtn.addEventListener("click", () => bkFileInp.click());' +
    '    bkFileInp.addEventListener("change", () => { const f = bkFileInp.files && bkFileInp.files[0]; if (!f) return; const fr = new FileReader(); fr.onload = () => applyBackupText(fr.result); fr.readAsText(f); bkFileInp.value = ""; });' +
    '  }' +
    '  const bkPasteToggleBtn = document.getElementById("bkPasteToggleBtn");' +
    '  const bkPasteBox = document.getElementById("bkPasteBox");' +
    '  const bkPasteTa = document.getElementById("bkPasteTa");' +
    '  const bkPasteApplyBtn = document.getElementById("bkPasteApplyBtn");' +
    '  if (bkPasteToggleBtn && bkPasteBox) bkPasteToggleBtn.addEventListener("click", () => bkPasteBox.classList.toggle("hidden"));' +
    '  const bkResetBtn = document.getElementById("bkResetBtn");' +
    '  const resetModal = document.getElementById("resetConfirmModal");' +
    '  const resetCancelBtn = document.getElementById("resetCancelBtn");' +
    '  const resetCloseBtn = document.getElementById("resetCloseBtn");' +
    '  const resetConfirmBtn = document.getElementById("resetConfirmBtn");' +
    '  const closeResetModal = () => { if (resetModal) { resetModal.classList.add("hidden"); syncBodyScrollLock(); exitModalFocus(resetModal); } };' +
    '  if (bkResetBtn && resetModal) bkResetBtn.addEventListener("click", () => { if (typeof closeArcSelect === "function" && openArcSelect) closeArcSelect(openArcSelect, false); resetModal.classList.remove("hidden"); syncBodyScrollLock(); enterModalFocus(resetModal, resetCancelBtn); });' +
    '  if (resetCancelBtn) resetCancelBtn.addEventListener("click", closeResetModal);' +
    '  if (resetCloseBtn) resetCloseBtn.addEventListener("click", closeResetModal);' +
    '  if (resetModal) resetModal.addEventListener("click", (e) => { if (e.target === resetModal) closeResetModal(); });' +
    '  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && resetModal && !resetModal.classList.contains("hidden")) closeResetModal(); });' +
    '  if (resetConfirmBtn) resetConfirmBtn.addEventListener("click", async () => {' +
    '    resetConfirmBtn.disabled = true;' +
    '    try {' +
    '      const r = await apiFetch("/api/reset-config", { method: "POST" });' +
    '      const j = await r.json().catch(() => null);' +
    '      closeResetModal();' +
    '      if (r.ok && j && j.ok) {' +
    '        try { localStorage.removeItem(STORAGE_KEY); } catch (_e) {}' +
    '        setBkMsg(t("bkResetDone"), "is-ok");' +
    '        setTimeout(() => window.location.reload(), 650);' +
    '      } else {' +
    '        setBkMsg((j && j.error) || t("bkResetErr"), "is-err");' +
    '      }' +
    '    } catch (_e) {' +
    '      closeResetModal();' +
    '      setBkMsg(t("crConnErr"), "is-err");' +
    '    } finally {' +
    '      resetConfirmBtn.disabled = false;' +
    '    }' +
    '  });' +
    '  if (bkPasteApplyBtn && bkPasteTa) bkPasteApplyBtn.addEventListener("click", () => applyBackupText(bkPasteTa.value));' +
    '  const m3uList = document.getElementById("m3uList");' +
    '  const m3uCount = document.getElementById("m3uCount");' +
    '  const m3uMsg = document.getElementById("m3uMsg");' +
    '  const m3uNameInp = document.getElementById("m3uNameInp");' +
    '  const m3uUrlInp = document.getElementById("m3uUrlInp");' +
    '  const m3uAddBtn = document.getElementById("m3uAddBtn");' +
    '  const m3uFileBtn = document.getElementById("m3uFileBtn");' +
    '  const m3uFileInp = document.getElementById("m3uFileInp");' +
    '  const setM3uMsg = (txt, cls) => { if (m3uMsg) { m3uMsg.textContent = txt || ""; m3uMsg.className = "cr-msg" + (cls ? (" " + cls) : ""); } if (txt && (cls === "is-ok" || cls === "is-err")) showToast(txt, cls === "is-err" ? "err" : "ok"); };' +
    '  function renderCustomM3u(items) {' +
    '    const list = Array.isArray(items) ? items : [];' +
    '    lastCustomM3u = list;' +
    '    if (m3uCount) m3uCount.textContent = String(list.length);' +
    '    if (!m3uList) return;' +
    '    m3uList.innerHTML = "";' +
    '    if (!list.length) { const sp = document.createElement("span"); sp.className = "count is-plain"; sp.textContent = t("m3uEmpty"); m3uList.appendChild(sp); return; }' +
    '    list.forEach(it => {' +
    '      const row = document.createElement("div"); row.className = "cr-item";' +
    '      const meta = document.createElement("div"); meta.className = "cr-meta";' +
    '      const top = document.createElement("div"); top.className = "cr-top";' +
    '      const bdg = document.createElement("span"); bdg.className = "cr-badge"; bdg.textContent = it.hasInline ? t("m3uBadgeFile") : "M3U";' +
    '      const nm = document.createElement("span"); nm.className = "cr-name"; nm.textContent = it.name || "M3U";' +
    '      top.append(bdg, nm);' +
    '      const uEl = document.createElement("div"); uEl.className = "cr-url"; uEl.textContent = it.url || t("m3uLocalLabel");' +
    '      meta.append(top, uEl);' +
    '      const del = document.createElement("button"); del.type = "button"; del.className = "btn btn-flat btn-sm"; del.textContent = t("crRemoveBtn");' +
    '      del.addEventListener("click", async () => {' +
    '        del.disabled = true;' +
    '        try { const r = await apiFetch("/api/custom-m3u/remove", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: it.id }) }); const j = await r.json(); if (r.ok && j.ok) { renderCustomM3u(j.items); setM3uMsg(t("m3uRemoved"), "is-ok"); } else setM3uMsg((j && j.error) || t("crRemoveErr"), "is-err"); }' +
    '        catch (_e) { setM3uMsg(t("crConnErr"), "is-err"); } finally { del.disabled = false; }' +
    '      });' +
    '      row.append(meta, del); m3uList.appendChild(row);' +
    '    });' +
    '  }' +
    '  async function loadCustomM3u() { try { const r = await apiFetch("/api/custom-m3u"); const j = await r.json(); if (r.ok && j.ok) renderCustomM3u(j.items); } catch (_e) {} }' +
    '  async function submitM3u(payload) {' +
    '    setM3uMsg(t("crAdding"), "");' +
    '    try {' +
    '      const r = await apiFetch("/api/custom-m3u/add", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });' +
    '      const j = await r.json();' +
    '      if (r.ok && j.ok) { if (m3uUrlInp) m3uUrlInp.value = ""; if (m3uNameInp) m3uNameInp.value = ""; renderCustomM3u(j.items); setM3uMsg(t("m3uAdded"), "is-ok"); }' +
    '      else setM3uMsg((j && j.error) || t("crAddErr"), "is-err");' +
    '    } catch (_e) { setM3uMsg(t("crConnErr"), "is-err"); }' +
    '  }' +
    '  if (m3uAddBtn) m3uAddBtn.addEventListener("click", async () => {' +
    '    const url = m3uUrlInp ? m3uUrlInp.value.trim() : "";' +
    '    const name = m3uNameInp ? m3uNameInp.value.trim() : "";' +
    '    if (!url) { setM3uMsg(t("m3uNeedUrl"), "is-err"); return; }' +
    '    m3uAddBtn.disabled = true; await submitM3u({ name, url }); m3uAddBtn.disabled = false;' +
    '  });' +
    '  if (m3uFileBtn && m3uFileInp) {' +
    '    m3uFileBtn.addEventListener("click", () => m3uFileInp.click());' +
    '    m3uFileInp.addEventListener("change", () => { const f = m3uFileInp.files && m3uFileInp.files[0]; if (!f) return; const nm = (m3uNameInp && m3uNameInp.value.trim()) || f.name.replace(/\\.m3u8?$/i, ""); const fr = new FileReader(); fr.onload = () => submitM3u({ name: nm, content: String(fr.result || "") }); fr.readAsText(f); m3uFileInp.value = ""; });' +
    '  }' +
    '  rerenderCustomLists = () => { renderCustomRepos(lastCustomRepos); renderCustomM3u(lastCustomM3u); renderMdbLists(lastMdbLists); };' +
    '  loadCustomM3u();' +
    '  loadKtChannels();' +
    '  loadProviderHealth(false);' +
    '  loadMdbLists();' +
    '  document.addEventListener("focusin", (e) => { try { if (e.target && typeof e.target.scrollIntoView === "function" && window.matchMedia && window.matchMedia("(hover: none)").matches) e.target.scrollIntoView({ block: "nearest", inline: "nearest" }); } catch (_e) {} });' +
    '})();' +
    '(async () => {' +
    '  try {' +
    '    const r = await apiFetch("/api/update/status?t=" + Date.now(), { cache: "no-store" });' +
    '    if (r.ok) { const j = await r.json(); if (j && j.running) { updState.mode = "busy"; updState.stage = j.stage || "starting"; updState.percent = Number(j.percent) || 5; renderUpdateBar(); schedulePoll(800, pollUpdateStatus); return; } }' +
    '  } catch (_e) {}' +
    '  checkForUpdateUi(false);' +
    '})();' +
    '</script></body></html>';
}

module.exports = { renderConfigureHtml };

