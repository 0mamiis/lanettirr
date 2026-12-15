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
      '<input class="sr" type="checkbox" name="lang" value="' + esc(l.code) + '" ' + checked + ' />' +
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
      '<input class="sr" type="checkbox" name="qual" value="' + esc(q.id) + '" ' + qChecked + ' />' +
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
  const failoverSec = Number.isInteger(cfg.failoverSec) ? cfg.failoverSec : 15;
  const timeoutSec = Number.isInteger(cfg.timeoutSec) ? cfg.timeoutSec : 20;
  const mixOn = cfg.mixOn ? 'checked' : '';
  const mixMode = cfg.mixMode === 'hub' ? 'hub' : 'mixhub';
  const mixOnlyOn = cfg.mixOnly ? 'checked' : '';
  const mixLim = Math.min(3, Math.max(1, Number.isInteger(cfg.mixLim) ? cfg.mixLim : 1));
  const mixBy = cfg.mixBy || 'qual';
  const mixAud = cfg.mixAud || 'audio';
  const mixScope = cfg.mixScope === 'custom' ? 'custom' : 'all';
  const mixLangsInit = Array.isArray(cfg.mixLangs) ? cfg.mixLangs.slice() : [];
  const mixSyncOn = cfg.mixSync !== false ? 'checked' : '';
  const liveTvOn = cfg.liveTv !== false ? 'checked' : '';
  const ktOn = cfg.kickTwitch !== false ? 'checked' : '';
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
  const torModeInit = cfg.torMode === 'hub' ? 'hub' : 'inline';
  const torMinSeed = Number.isInteger(cfg.torMinSeed) ? Math.max(0, Math.min(500, cfg.torMinSeed)) : 40;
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
  const trCatLangModeInit = cfg.trCatLangs === 'all' ? 'all' : 'single';
  const trCatMergeInit = Boolean(cfg.trCatMerge);
  const trCatDefs = [
    { key: 'tr_trending', label: tr('catChipTrending'), i18n: 'catChipTrending' },
    { key: 'tr_new', label: tr('catChipNew'), i18n: 'catChipNew' },
    { key: 'tr_top', label: tr('catChipTop'), i18n: 'catChipTop' },
    { key: 'tr_netflix', label: 'Netflix' },
    { key: 'tr_disney', label: 'Disney+' },
    { key: 'tr_prime', label: 'Prime Video' },
    { key: 'tr_max', label: 'Max' },
    { key: 'tr_apple', label: 'Apple TV+' },
    { key: 'tr_local', label: tr('catChipLocal'), i18n: 'catChipLocal' }
  ];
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

  return '<!doctype html><html lang="' + esc(htmlLang) + '" dir="' + esc(htmlDir) + '"><head>' +
    '<meta charset="utf-8"/>' +
    '<meta name="viewport" content="width=device-width,initial-scale=1"/>' +
    '<meta name="color-scheme" content="light dark"/>' +
    '<title>Lanettirr</title>' +
    '<style>' +
    ':root{--bg:#f4f4f5;--bg-glow:transparent;--surface:#ffffff;--surface-2:#f3f3f4;--surface-3:#e7e7ea;--surface-hover:#ececee;--border:#e4e4e7;--border-strong:#d0d0d6;--fg:#111111;--fg-2:#3f4348;--fg-muted:#6b7077;--primary:#111111;--primary-hover:#2b2b2b;--primary-fg:#f5f5f5;--primary-soft:rgba(17,17,17,.07);--primary-ring:rgba(17,17,17,.2);--sel-bg:rgba(17,17,17,.06);--sel-chip:rgba(17,17,17,.1);--hover-bg:rgba(17,17,17,.05);--border-sel:rgba(17,17,17,.55);--code-bg:#f1f1f3;--code-fg:#2a2d31;--shadow-sm:none;--shadow-md:0 14px 34px -18px rgba(15,23,42,.18);--flag-ring:rgba(15,23,42,.15);--ok:#2e8b3a;--ok-soft:rgba(102,187,106,.14);--warn:#b7791f;--warn-soft:rgba(255,200,87,.14);--danger:#c2410c;--danger-soft:rgba(227,106,138,.14);--info:#42a5f5;--don-border:#e4e4e7;--inst-border:#e4e4e7;--r-xs:6px;--r-sm:8px;--r-md:12px;--r-lg:16px;--r-card:24px;--r-pill:999px;}' +
    '@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){--bg:#0d0d0d;--bg-glow:transparent;--surface:#1a1a1a;--surface-2:#222222;--surface-3:#2c2c2c;--surface-hover:#292929;--border:#252a2a;--border-strong:#3a4040;--fg:#f5f7f8;--fg-2:#b8bec5;--fg-muted:#969ca3;--primary:#f5f5f5;--primary-hover:#ffffff;--primary-fg:#111111;--primary-soft:rgba(245,245,245,.12);--primary-ring:rgba(245,245,245,.28);--sel-bg:rgba(245,245,245,.08);--sel-chip:rgba(245,245,245,.15);--hover-bg:rgba(245,245,245,.06);--border-sel:rgba(245,245,245,.62);--code-bg:#131313;--code-fg:#b8bec5;--shadow-sm:none;--shadow-md:0 16px 40px -18px rgba(0,0,0,.7);--flag-ring:rgba(255,255,255,.16);--ok:#66bb6a;--ok-soft:rgba(102,187,106,.14);--warn:#ffc857;--warn-soft:rgba(255,200,87,.14);--danger:#e36a8a;--danger-soft:rgba(227,106,138,.14);--info:#42a5f5;--don-border:#252a2a;--inst-border:#252a2a;--r-xs:6px;--r-sm:8px;--r-md:12px;--r-lg:16px;--r-card:24px;--r-pill:999px;}}' +
    'html[data-theme="dark"]{--bg:#0d0d0d;--bg-glow:transparent;--surface:#1a1a1a;--surface-2:#222222;--surface-3:#2c2c2c;--surface-hover:#292929;--border:#252a2a;--border-strong:#3a4040;--fg:#f5f7f8;--fg-2:#b8bec5;--fg-muted:#969ca3;--primary:#f5f5f5;--primary-hover:#ffffff;--primary-fg:#111111;--primary-soft:rgba(245,245,245,.12);--primary-ring:rgba(245,245,245,.28);--sel-bg:rgba(245,245,245,.08);--sel-chip:rgba(245,245,245,.15);--hover-bg:rgba(245,245,245,.06);--border-sel:rgba(245,245,245,.62);--code-bg:#131313;--code-fg:#b8bec5;--shadow-sm:none;--shadow-md:0 16px 40px -18px rgba(0,0,0,.7);--flag-ring:rgba(255,255,255,.16);--ok:#66bb6a;--ok-soft:rgba(102,187,106,.14);--warn:#ffc857;--warn-soft:rgba(255,200,87,.14);--danger:#e36a8a;--danger-soft:rgba(227,106,138,.14);--info:#42a5f5;--don-border:#252a2a;--inst-border:#252a2a;--r-xs:6px;--r-sm:8px;--r-md:12px;--r-lg:16px;--r-card:24px;--r-pill:999px;}' +
    '*{box-sizing:border-box}' +
    'html{scroll-behavior:smooth}' +
    'html,body{margin:0;padding:0;background:var(--bg);color:var(--fg);font-family:Inter,system-ui,-apple-system,Segoe UI,Roboto,sans-serif;-webkit-font-smoothing:antialiased;line-height:1.45;overflow-x:hidden;-webkit-text-size-adjust:100%}' +
    'body{background-image:radial-gradient(900px 380px at 50% -120px,var(--bg-glow),transparent 72%);background-repeat:no-repeat}' +
    'button,label,select,input,a{touch-action:manipulation}' +
    ':focus-visible{outline:2px solid var(--primary);outline-offset:2px}' +
    '.shell{max-width:1180px;margin:0 auto;padding:24px 20px 64px}' +
    '.shell>*{min-width:0;max-width:100%}' +
    '.hdr{display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap;padding-bottom:16px;margin-bottom:14px;border-bottom:1px solid var(--border)}' +
    '.brand{display:flex;flex-direction:column;gap:4px}' +
    '.brand-row{display:flex;align-items:center;gap:10px}' +
    '.brand-logo{width:34px;height:34px;border-radius:6px;object-fit:cover;display:block;flex-shrink:0;border:1px solid var(--border-strong)}' +
    'h1{margin:0;font-size:20px;font-weight:700;letter-spacing:-.025em}' +
    '.hdr-discord{display:inline-flex;align-items:center;justify-content:center;margin-inline-start:6px;color:#5865F2;text-decoration:none;flex-shrink:0;transition:transform .14s ease,color .14s ease,filter .14s ease;filter:drop-shadow(0 2px 8px rgba(88,101,242,.38))}' +
    '.hdr-discord:hover{color:#7983f5;transform:scale(1.1);filter:drop-shadow(0 4px 12px rgba(88,101,242,.58))}' +
    '.hdr-discord:active{transform:scale(.98)}' +
    '.hdr-telegram{display:inline-flex;align-items:center;justify-content:center;margin-inline-start:6px;color:#26A5E4;text-decoration:none;flex-shrink:0;transition:transform .14s ease,color .14s ease,filter .14s ease;filter:drop-shadow(0 2px 8px rgba(38,165,228,.36))}' +
    '.hdr-telegram:hover{color:#45b8f0;transform:scale(1.1);filter:drop-shadow(0 4px 12px rgba(38,165,228,.56))}' +
    '.hdr-telegram:active{transform:scale(.98)}' +
    '.hdr-right{display:flex;align-items:center;justify-content:flex-end;gap:10px;flex-wrap:wrap;min-width:0}' +
    '.hdr-ctrls{display:inline-flex;align-items:center;gap:8px;min-width:0}' +
    '.ui-lang-wrap{display:inline-flex;align-items:center;gap:8px;min-width:0}' +
    '.ui-lang-sel{height:36px;min-width:0;padding:0 12px;font-size:12.5px;font-weight:500;font-family:inherit;color:var(--fg);background:var(--surface);border:1px solid var(--border-strong);border-radius:5px;cursor:pointer;outline:none;max-width:210px;box-shadow:var(--shadow-sm);transition:border-color .15s,background .15s}' +
    '.ui-lang-sel:hover{border-color:var(--primary)}' +
    '.ui-lang-sel:focus{border-color:var(--primary);box-shadow:0 0 0 3px var(--primary-ring)}' +
    '.hui-select-native{position:absolute!important;width:1px!important;height:1px!important;padding:0!important;margin:-1px!important;overflow:hidden!important;clip:rect(0,0,0,0)!important;white-space:nowrap!important;border:0!important;pointer-events:none!important}' +
    '.hui-select{position:relative;display:inline-flex;min-width:0}' +
    '.hui-select--full{display:flex;width:100%}' +
    '.hui-select__trigger{position:relative;isolation:isolate;display:inline-flex;align-items:center;justify-content:space-between;gap:8px;min-height:36px;padding:0 34px 0 12px;border-radius:6px;border:1px solid var(--border-strong);background:var(--surface);color:var(--fg);font:inherit;font-size:12.5px;font-weight:500;line-height:1.25;text-align:start;cursor:pointer;outline:none;user-select:none;-webkit-tap-highlight-color:transparent;box-shadow:var(--shadow-sm);transition:background-color 150ms cubic-bezier(.4,0,.2,1),border-color 150ms cubic-bezier(.4,0,.2,1),box-shadow 150ms ease-out,transform 120ms ease}' +
    '.hui-select--full .hui-select__trigger{width:100%;min-height:38px;font-size:13px}' +
    '.hui-select--compact .hui-select__trigger{min-width:162px;max-width:218px}' +
    '.hui-select__trigger:hover{background:var(--surface-2);border-color:var(--primary)}' +
    '.hui-select__trigger:active{transform:scale(.99)}' +
    '.hui-select__trigger[aria-expanded="true"]{border-color:var(--primary);box-shadow:0 0 0 3px var(--primary-ring);outline:none}' +
    '.hui-select__trigger:focus-visible{border-color:var(--primary);box-shadow:0 0 0 3px var(--primary-ring);outline:none}' +
    '.hui-select__value{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
    '.hui-select__prefix,.hui-option__prefix{display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;color:var(--fg-muted)}' +
    '.hui-select__prefix .flag svg,.hui-option__prefix .flag svg{width:18px;height:12px;display:block}' +
    '.hui-option[aria-selected="true"] .hui-option__prefix{color:var(--primary)}' +
    '.hui-select__indicator{position:absolute;inset-block:0;inset-inline-end:10px;margin:auto 0;width:16px;height:16px;display:inline-flex;align-items:center;justify-content:center;color:var(--fg-muted);pointer-events:none;transition:transform 160ms cubic-bezier(.4,0,.2,1),color 150ms ease}' +
    '.hui-select__trigger[aria-expanded="true"] .hui-select__indicator{transform:rotate(180deg);color:var(--primary)}' +
    '.hui-select__popover{position:fixed;z-index:9999;box-sizing:border-box;border-radius:8px;background:var(--surface);border:1px solid var(--border-strong);box-shadow:0 16px 38px -12px rgba(15,23,42,.24),0 4px 12px -2px rgba(15,23,42,.08);padding:5px;overflow-y:auto;overscroll-behavior:contain;max-height:min(308px,48vh);scrollbar-width:thin;opacity:0;transform:translateY(-4px) scale(.96);transform-origin:top center;transition:opacity 140ms cubic-bezier(.4,0,.2,1),transform 140ms cubic-bezier(.4,0,.2,1)}' +
    'html[data-theme="dark"] .hui-select__popover{background:#151923;box-shadow:0 20px 44px -12px rgba(0,0,0,.68),0 0 0 1px rgba(255,255,255,.07) inset}' +
    '@media (prefers-color-scheme:dark){:root:not([data-theme="light"]) .hui-select__popover{background:#151923;box-shadow:0 20px 44px -12px rgba(0,0,0,.68),0 0 0 1px rgba(255,255,255,.07) inset}}' +
    '.hui-select__popover[data-placement="top"]{transform:translateY(4px) scale(.96);transform-origin:bottom center}' +
    '.hui-select__popover.is-open{opacity:1;transform:translateY(0) scale(1)}' +
    '.hui-listbox{display:flex;flex-direction:column;gap:2px;outline:none}' +
    '.hui-option{position:relative;display:flex;align-items:center;gap:8px;width:100%;padding:8px 32px 8px 10px;border:0;border-radius:5px;background:transparent;color:var(--fg);font:inherit;font-size:13px;font-weight:500;line-height:1.3;text-align:start;cursor:pointer;outline:none;user-select:none;-webkit-tap-highlight-color:transparent;transition:background-color 110ms ease,color 110ms ease,transform 90ms ease}' +
    '.hui-option:hover,.hui-option.is-active{background:var(--surface-2)}' +
    '.hui-option:active{transform:scale(.99)}' +
    '.hui-option[aria-selected="true"]{background:var(--primary-soft);color:var(--primary);font-weight:600}' +
    '.hui-option[aria-selected="true"].is-active{background:var(--primary-soft)}' +
    '.hui-option__label{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
    '.hui-option__check{position:absolute;inset-block:0;inset-inline-end:10px;margin:auto 0;width:15px;height:15px;display:inline-flex;align-items:center;justify-content:center;color:var(--primary);opacity:0;transform:scale(.75);transition:opacity 120ms ease,transform 120ms cubic-bezier(.4,0,.2,1)}' +
    '.hui-option[aria-selected="true"] .hui-option__check{opacity:1;transform:scale(1)}' +
    '@media (prefers-reduced-motion:reduce){.hui-select__trigger,.hui-select__indicator,.hui-select__popover,.hui-option,.hui-option__check{transition:none}}' +
    '.icon-btn{width:auto;height:auto;padding:2px;border:0;background:transparent;color:var(--fg-muted);display:inline-flex;align-items:center;justify-content:center;cursor:pointer;flex-shrink:0;box-shadow:none;transition:transform .14s,opacity .14s,color .15s}' +
    '.icon-btn:hover{color:var(--fg);transform:scale(1.12)}' +
    '.upd-bar{background:var(--surface);border:1px solid var(--border);border-radius:5px;padding:6px 12px;min-height:36px;display:flex;flex-direction:column;justify-content:center;gap:6px;transition:border-color .15s,box-shadow .15s;max-width:100%;box-shadow:var(--shadow-sm)}' +
    '.upd-bar.is-avail,.upd-bar.is-busy{border-color:var(--primary);box-shadow:0 0 0 1px var(--primary-soft)}' +
    '.upd-bar.is-done{border-color:var(--ok)}' +
    '.upd-bar.is-err{border-color:var(--danger)}' +
    '.upd-top{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px}' +
    '.upd-left{display:flex;align-items:center;gap:8px;min-width:0;font-size:12px;font-weight:500;color:var(--fg)}' +
    '.upd-dot{width:8px;height:8px;border-radius:var(--r-pill);background:var(--fg-muted);flex-shrink:0}' +
    '.upd-bar.is-ok .upd-dot,.upd-bar.is-done .upd-dot{background:var(--ok)}' +
    '.upd-bar.is-avail .upd-dot,.upd-bar.is-busy .upd-dot{background:var(--primary);box-shadow:0 0 0 3px var(--primary-soft)}' +
    '.upd-bar.is-err .upd-dot{background:var(--danger)}' +
    '.upd-msg{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
    '.upd-act{display:flex;align-items:center;gap:8px;flex-shrink:0}' +
    '.upd-pct{font-size:11.5px;font-weight:700;color:var(--primary);font-variant-numeric:tabular-nums}' +
    '.upd-bar.is-done .upd-pct{color:var(--ok)}' +
    '.upd-btn{height:26px;padding:0 11px;font-size:11.5px;font-weight:600;font-family:inherit;border-radius:var(--r-md);border:1px solid transparent;cursor:pointer;display:inline-flex;align-items:center;gap:6px;text-decoration:none;transition:background .12s,border-color .12s,transform .08s}' +
    '.upd-btn:active{transform:translateY(1px)}' +
    '.upd-btn-primary{background:var(--primary);color:var(--primary-fg)}' +
    '.upd-btn-primary:hover{background:var(--primary-hover)}' +
    '.upd-btn-primary:disabled{opacity:.55;cursor:default}' +
    '.upd-btn-ghost{background:var(--surface-2);color:var(--fg);border-color:var(--border-strong)}' +
    '.upd-btn-ghost:hover{background:var(--surface-hover)}' +
    '.upd-auto{display:inline-flex;align-items:center;gap:6px;cursor:pointer;user-select:none;font-size:11.5px;font-weight:600;color:var(--fg-muted);padding:3px 8px;border-radius:var(--r-md);border:1px solid var(--border);background:var(--surface-2);transition:border-color .12s,color .12s}' +
    '.upd-auto:hover{border-color:var(--primary);color:var(--fg)}' +
    '.upd-auto .switch-track{width:28px;height:16px}' +
    '.upd-auto .switch-thumb{width:10px;height:10px;top:2px;left:2px}' +
    '.upd-auto input:checked + .switch-track .switch-thumb{transform:translateX(12px)}' +
    'html[dir="rtl"] .upd-auto .switch-thumb{left:auto;right:2px}' +
    'html[dir="rtl"] .upd-auto input:checked + .switch-track .switch-thumb{transform:translateX(-12px)}' +
    '.upd-track{width:100%;height:5px;background:var(--surface-2);border-radius:var(--r-pill);overflow:hidden;position:relative}' +
    '.upd-fill{height:100%;width:0%;border-radius:var(--r-pill);background:var(--primary);transition:width .35s ease}' +
    '.upd-bar.is-done .upd-fill{background:var(--ok)}' +
    '.upd-bar.is-err .upd-fill{background:var(--danger)}' +
    '@keyframes upd-pulse{0%,100%{opacity:1}50%{opacity:.55}}' +
    '.upd-bar.is-busy .upd-fill{animation:upd-pulse 1.3s ease-in-out infinite}' +
    '.sec-nav{display:flex;align-items:center;gap:6px;margin-bottom:18px;overflow-x:auto;padding-bottom:2px;scrollbar-width:none;-webkit-overflow-scrolling:touch}' +
    '.sec-nav::-webkit-scrollbar{display:none}' +
    '.sec-pill{display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 12px;border-radius:var(--r-md);background:var(--surface);border:1px solid var(--border);color:var(--fg-muted);font-size:12px;font-weight:500;text-decoration:none;white-space:nowrap;flex-shrink:0;transition:border-color .14s,color .14s,background .14s}' +
    '.sec-pill:hover{border-color:var(--border-strong);color:var(--fg);background:var(--surface-2)}' +
    '.sec-pill.is-active{background:var(--primary-soft);border-color:var(--primary);color:var(--primary);font-weight:600}' +
    '.sec-pill-inst{display:none}' +
    '.layout{display:grid;grid-template-columns:minmax(0,1fr) 368px;gap:20px;align-items:start}' +
    '.col-main{min-width:0;display:flex;flex-direction:column;gap:16px}' +
    '.col-side{min-width:0;position:sticky;top:18px;display:flex;flex-direction:column;gap:16px}' +
    '@media (max-width:1039px){.layout{grid-template-columns:1fr}.col-side{position:static}.sec-pill-inst{display:inline-flex}}' +
    '.panel{background:var(--surface);border:1px solid var(--border);border-radius:var(--r-lg);box-shadow:var(--shadow-sm);overflow:hidden;scroll-margin-top:16px}' +
    '.panel-body,.setting-block,.lim-ctrls,.repo-group{min-width:0}' +
    '.inst-card{display:flex;flex-direction:column;gap:10px;padding:14px;border-radius:8px;border:1px solid var(--inst-border);background:linear-gradient(155deg,#2563eb 0%,#1d4ed8 100%);color:#fff;box-shadow:var(--shadow-md);scroll-margin-top:16px}' +
    '.inst-banner{display:flex;align-items:center;gap:8px;margin-bottom:2px}' +
    '.inst-ico{display:block;color:#bae6fd;flex-shrink:0}' +
    '.inst-title{font-size:14.5px;font-weight:800;color:#fff;letter-spacing:-.01em;margin:0;line-height:1.2}' +
    '.inst-card .seg{background:#172554;border:1px solid #3b82f6;padding:3px;gap:3px}' +
    '.inst-card .seg button{white-space:nowrap;padding:7px 8px;font-size:12px;color:#bfdbfe;font-weight:700}' +
    '.inst-card .seg button:hover{color:#fff}' +
    '.inst-card .seg button.is-active{background:#0284c7;color:#fff;box-shadow:none}' +
    '.inst-block{display:flex;flex-direction:column;gap:8px;padding:11px 12px;border-radius:6px;background:linear-gradient(135deg,#1e3a8a 0%,#1e40af 100%);border:1px solid #60a5fa}' +
    '.inst-card .preview-lbl{font-size:11.5px;color:#dbeafe;margin:0;line-height:1.4;font-weight:500}' +
    '.inst-card .preview-chips{display:flex;flex-wrap:wrap;gap:6px}' +
    '.inst-card .p-chip{display:inline-flex;align-items:center;gap:5px;padding:3px 9px;border-radius:4px;font-size:11.5px;font-weight:700;background:#172554;border:1px solid #38bdf8;color:#e0f2fe}' +
    '.inst-url{display:block;padding:9px 11px;border-radius:5px;background:#0c1a3d;border:1px solid #38bdf8;font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:11.5px;font-weight:600;color:#e0f2fe;overflow-wrap:anywhere;word-break:normal;user-select:all;line-height:1.45;max-height:92px;overflow-y:auto}' +
    '.inst-actions{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}' +
    '.inst-actions .inst-save{grid-column:1/-1;background:#06b6d4;color:#fff;border:0;font-weight:700;box-shadow:none}' +
    '.inst-actions .inst-save:hover{background:#0891b2}' +
    '.inst-actions .inst-sub{background:#172554;color:#fff;border:1px solid #60a5fa;font-weight:700}' +
    '.inst-actions .inst-sub:hover{background:#1e3a8a;border-color:#93c5fd}' +
    '.inst-actions .inst-sub:only-of-type{grid-column:1/-1}' +
    '.inst-actions #copyBtn:has(+ #stremioBtn.hidden){grid-column:1/-1}' +
    '.inst-card .status{font-size:12px;color:#a7f3d0;font-weight:700;text-align:center}' +
    '.inst-card .status:empty{display:none}' +
    '.panel-head{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;padding:14px 18px;border-bottom:1px solid var(--border);background:linear-gradient(180deg,var(--surface),var(--surface-2) 160%)}' +
    '.panel-title-wrap{display:inline-flex;align-items:center;gap:9px;min-width:0}' +
    '.panel-ico{display:block;width:22px;height:22px;color:var(--primary);flex-shrink:0}' +
    '.panel-title{font-size:13.5px;font-weight:650;letter-spacing:-.01em;color:var(--fg)}' +
    '.panel-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}' +
    '.count{font-size:11.5px;font-weight:600;color:var(--fg-muted);background:var(--surface-2);border:1px solid var(--border);border-radius:var(--r-sm);padding:3px 9px;font-variant-numeric:tabular-nums;white-space:nowrap}' +
    '.count.is-plain{background:transparent;border:0;padding:0;font-weight:500}' +
    '.link-btn{background:var(--surface-2);border:1px solid var(--border);border-radius:var(--r-md);padding:4px 10px;font-size:11.5px;font-weight:600;color:var(--fg);cursor:pointer;font-family:inherit;transition:border-color .12s,background .12s,color .12s;white-space:nowrap}' +
    '.link-btn:hover{border-color:var(--primary);color:var(--primary);background:var(--primary-soft)}' +
    '.link-btn.is-active{background:var(--primary-soft);border-color:var(--primary);color:var(--primary)}' +
    '.panel-body{padding:16px 18px}' +
    '.lang-toolbar{display:flex;align-items:center;gap:8px;margin-bottom:12px;flex-wrap:wrap}' +
    '.search-wrap{position:relative;flex:1;min-width:190px;display:flex;align-items:center}' +
    '.search-ico{position:absolute;inset-inline-start:11px;color:var(--fg-muted);pointer-events:none;display:inline-flex}' +
    '.search-inp{width:100%;height:36px;padding:0 32px 0 34px;border-radius:5px;border:1px solid var(--border-strong);background:var(--surface-2);color:var(--fg);font:inherit;font-size:12.5px;outline:none;transition:border-color .15s,background .15s,box-shadow .15s}' +
    'html[dir="rtl"] .search-inp{padding:0 34px 0 32px}' +
    '.search-inp:focus{border-color:var(--primary);background:var(--surface);box-shadow:0 0 0 3px var(--primary-ring)}' +
    '.search-clr{position:absolute;inset-inline-end:6px;width:24px;height:24px;border:0;border-radius:var(--r-pill);background:transparent;color:var(--fg-muted);font-size:15px;line-height:1;cursor:pointer;display:inline-flex;align-items:center;justify-content:center}' +
    '.search-clr:hover{background:var(--surface-hover);color:var(--fg)}' +
    '.lang-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(172px,1fr));gap:8px;align-content:start;max-height:228px;overflow-y:auto;overflow-x:hidden;padding-inline-end:6px;-webkit-overflow-scrolling:touch}' +
    '.lang-empty{grid-column:1/-1;padding:18px 12px;text-align:center;font-size:12.5px;color:var(--fg-muted);background:var(--surface-2);border:1px dashed var(--border-strong);border-radius:var(--r-md)}' +
    '.qual-grid{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:8px}' +
    '.qual-item{position:relative;display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:56px;padding:10px 12px;background:var(--surface-2);border:1px solid var(--border);border-radius:var(--r-md);cursor:pointer;transition:background .12s,border-color .12s,transform .08s;user-select:none}' +
    '.qual-badge-img{display:block;height:28px;width:auto;max-width:calc(100% - 26px);object-fit:contain;object-position:left center;opacity:.75;transition:opacity .12s,transform .12s}' +
    '.qual-item.is-selected .qual-badge-img,.qual-item:hover .qual-badge-img{opacity:1}' +
    ':root[data-theme="light"] .qual-badge-img{filter:drop-shadow(0 1px 2px rgba(15,23,42,.38)) contrast(1.08)}' +
    '.qual-item,.lang-item,.qlim-card{min-width:0}' +
    '.qual-item:hover{background:var(--surface-hover);border-color:var(--border-strong)}' +
    '.qual-item.is-selected{background:var(--primary-soft);border-color:var(--primary)}' +
    '.qual-item.is-selected .chk{background:var(--primary);border-color:var(--primary);color:var(--primary-fg)}' +
    '.qual-meta{display:flex;flex-direction:column;min-width:0;flex:1;gap:1px}' +
    '.link-btn{display:inline-flex;align-items:center;gap:5px}' +
    '.qual-name{font-size:13.5px;font-weight:700;color:var(--fg);font-variant-numeric:tabular-nums}' +
    '.qual-sub{font-size:11px;color:var(--fg-muted)}' +
    '.sr{position:absolute;opacity:0;pointer-events:none;width:1px;height:1px}' +
    '.lang-item{position:relative;display:flex;align-items:center;gap:10px;padding:10px 11px;background:var(--surface-2);border:1px solid var(--border);border-radius:6px;cursor:pointer;transition:background .12s,border-color .12s;user-select:none}' +
    '.lang-item:hover{background:var(--surface-hover);border-color:var(--border-strong)}' +
    '.lang-item.is-selected{background:var(--primary-soft);border-color:var(--primary)}' +
    '.flag{display:inline-flex;flex-shrink:0;border-radius:2px;overflow:hidden;box-shadow:0 0 0 1px var(--flag-ring);line-height:0}' +
    '.flag svg{display:block}' +
    '.lang-meta{display:flex;flex-direction:column;min-width:0;flex:1;gap:1px}' +
    '.lang-name{font-size:13px;font-weight:600;color:var(--fg);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
    '.lang-sub{font-size:10.5px;color:var(--fg-muted);font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
    '.chk{width:18px;height:18px;border-radius:3px;border:1.5px solid var(--border-strong);background:var(--surface);display:inline-flex;align-items:center;justify-content:center;color:transparent;flex-shrink:0;transition:background .12s,border-color .12s,color .12s}' +
    '.lang-item.is-selected .chk{background:var(--primary);border-color:var(--primary);color:var(--primary-fg)}' +
    '.ord-badge{min-width:20px;height:20px;padding:0 6px;border-radius:var(--r-pill);background:var(--primary);color:var(--primary-fg);font-size:11px;font-weight:700;font-variant-numeric:tabular-nums;display:inline-flex;align-items:center;justify-content:center;flex-shrink:0}' +
    '.hub-order-box{margin-top:12px;padding:12px 14px;background:var(--surface-2);border:1px solid var(--border);border-radius:var(--r-md)}' +
    '.hub-order-lbl{font-size:11.5px;color:var(--fg-muted);margin-bottom:8px;display:block}' +
    '.hub-order-list{display:flex;flex-wrap:wrap;gap:6px}' +
    '.h-chip{display:inline-flex;align-items:center;gap:6px;padding:5px 9px;border-radius:5px;font-size:12px;font-weight:600;background:var(--surface);border:1px solid var(--border-strong);color:var(--fg);cursor:grab;user-select:none;box-shadow:var(--shadow-sm)}' +
    '.h-chip:active{cursor:grabbing}' +
    '.h-chip.is-drag{opacity:.45;border-color:var(--primary)}' +
    '.h-chip.is-over{border-color:var(--primary);background:var(--primary-soft)}' +
    '.h-num{font-size:11px;font-weight:700;color:var(--primary);font-variant-numeric:tabular-nums}' +
    '.sort-box{padding:12px 14px;background:var(--surface-2);border:1px solid var(--border);border-radius:var(--r-md);margin-bottom:12px}' +
    '.hub-sort-ctrl{min-width:220px;flex:0 1 280px}' +
    '@media (max-width:680px){.hub-sort-ctrl{min-width:0;width:100%;flex:1 1 auto}}' +
    '.sort-top{display:flex;flex-direction:column;align-items:stretch;gap:7px;margin-bottom:10px}' +
    '.sort-list{display:flex;flex-direction:column;gap:0;background:var(--surface);border:1px solid var(--border);border-radius:12px;overflow:hidden}' +
    '.s-chip{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:5px 10px;border-radius:0;font-size:12.5px;font-weight:600;background:transparent;border:0;color:var(--fg);cursor:grab;user-select:none;transition:background .12s,opacity .12s}' +
    '.s-chip + .s-chip{border-top:1px solid var(--border)}' +
    '.s-chip:active{cursor:grabbing}' +
    '.s-chip:hover{background:var(--surface-2)}' +
    '.s-chip.is-off{background:var(--surface-2);opacity:.52}' +
    '.s-chip.is-drag{opacity:.4}' +
    '.s-chip.is-over{background:var(--sel-bg)}' +
    '.s-left{display:flex;align-items:center;gap:8px;min-width:0;flex:1}' +
    '.s-grip{display:inline-flex;align-items:center;color:var(--fg-muted);opacity:.5;flex-shrink:0}' +
    '.s-rank{display:inline-flex;align-items:center;justify-content:center;width:19px;height:19px;border-radius:6px;font-size:11px;font-weight:700;font-variant-numeric:tabular-nums;background:var(--primary);color:var(--primary-fg);flex-shrink:0}' +
    '.s-chip.is-off .s-rank{background:var(--surface-3);color:var(--fg-muted)}' +
    '.s-name{font-size:12.5px;font-weight:600;color:var(--fg);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
    '.s-right{display:flex;align-items:center;gap:6px;flex-shrink:0}' +
    '.s-dir{min-width:54px;height:24px;border:1px solid var(--border);border-radius:7px;background:var(--surface-2);color:var(--fg);font-size:11px;font-weight:600;padding:0 8px;cursor:pointer;font-family:inherit;text-align:center;transition:border-color .12s,background .12s}' +
    '.s-dir:hover{border-color:var(--border-sel);background:var(--surface-3)}' +
    '.s-move{display:inline-flex;align-items:center;border:1px solid var(--border);border-radius:7px;overflow:hidden;background:var(--surface-2)}' +
    '.s-move .mv-btn{width:22px;height:22px;padding:0;border:0;border-radius:0;background:transparent;color:var(--fg-muted);font-size:11px;display:inline-flex;align-items:center;justify-content:center;cursor:pointer}' +
    '.s-move .mv-btn + .mv-btn{border-inline-start:1px solid var(--border)}' +
    '.s-move .mv-btn:hover:not(:disabled){background:var(--surface-3);color:var(--fg)}' +
    '.s-move .mv-btn:disabled{opacity:.3;cursor:default}' +
    '.s-on{width:19px;height:19px;border-radius:5px;border:1.5px solid var(--primary);background:var(--primary);color:var(--primary-fg);font-size:11px;font-weight:700;cursor:pointer;padding:0;display:inline-flex;align-items:center;justify-content:center;font-family:inherit;transition:background .12s,border-color .12s}' +
    '.s-chip.is-off .s-on{background:transparent;border-color:var(--border-strong);color:transparent}' +
    '.s-chip.is-off .s-on:hover{border-color:var(--fg-muted)}' +
    '.repo-groups{display:flex;flex-direction:column;gap:10px}' +
    '.repo-group{border:1px solid var(--border);border-radius:var(--r-md);background:var(--surface-2);flex-shrink:0;overflow:hidden}' +
    '.repo-ghead{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 13px;background:var(--surface);cursor:pointer;user-select:none;transition:background .12s}' +
    '.repo-ghead:hover{background:var(--surface-2)}' +
    '.repo-group.is-open .repo-ghead{border-bottom:1px solid var(--border)}' +
    '.repo-gtog{display:inline-flex;align-items:center;gap:9px;background:none;border:0;padding:0;font-size:13px;font-weight:600;color:var(--fg);font-family:inherit;cursor:pointer;text-align:start;min-width:0;flex:1}' +
    '.repo-gtog-txt{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
    '.repo-chev{display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;border-radius:3px;background:var(--surface-2);color:var(--fg-muted);flex-shrink:0;transition:transform .16s,color .16s,background .16s}' +
    'html[dir="rtl"] .repo-chev{transform:rotate(180deg)}' +
    '.repo-group.is-open .repo-chev{transform:rotate(90deg);color:var(--primary);background:var(--primary-soft)}' +
    '.repo-gact{display:inline-flex;align-items:center;gap:8px;flex-shrink:0}' +
    '.repo-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:8px;padding:12px;align-content:start}' +
    '.repo-wrap{display:flex;flex-direction:column;border:1px solid var(--border-strong);border-radius:12px;background:var(--surface);overflow:hidden;transition:background .14s,border-color .14s,opacity .14s}' +
    '.repo-wrap:hover{background:var(--surface-hover);border-color:var(--fg-muted)}' +
    '.repo-wrap.is-expanded{border-color:var(--border-sel);background:var(--surface-hover)}' +
    '.repo-wrap.is-off{background:transparent;border-color:var(--border);opacity:.42}' +
    '.repo-wrap.is-off:hover{opacity:.75;border-color:var(--border-strong)}' +
    '.repo-card{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:11px 13px 6px;border:0;background:transparent;width:100%;cursor:pointer;text-align:start;font-family:inherit}' +
    '.repo-meta{display:flex;flex-direction:column;min-width:0;flex:1;gap:2px}' +
    '.repo-name{font-size:13px;font-weight:600;color:var(--fg);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
    '.repo-card.is-off .repo-name{text-decoration:line-through;color:var(--fg-muted)}' +
    '.repo-sub{font-size:11px;color:var(--fg-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
    '.repo-foot{display:flex;align-items:center;justify-content:flex-start;padding:4px 13px 10px;background:transparent}' +
    '.repo-exp{background:var(--surface-2);border:1px solid var(--border);border-radius:999px;padding:3px 10px;font-size:11px;font-weight:500;color:var(--fg-2);cursor:pointer;font-family:inherit;display:inline-flex;align-items:center;gap:4px;transition:background .12s,border-color .12s,color .12s}' +
    '.repo-exp:hover{background:var(--surface-3);border-color:var(--border-strong);color:var(--fg)}' +
    '.src-drawer{border-top:1px solid var(--border);background:var(--surface);padding:12px 13px}' +
    '.src-bar{display:flex;flex-direction:column;gap:8px;margin-bottom:10px}' +
    '.src-bar-top{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px}' +
    '.src-search{height:34px;padding:0 12px;font-size:12.5px;font-family:inherit;color:var(--fg);background:var(--surface-2);border:1px solid var(--border-strong);border-radius:4px;outline:none;width:100%;max-width:none}' +
    '.src-search:focus{border-color:var(--primary);box-shadow:0 0 0 3px var(--primary-ring)}' +
    '.src-chips{display:flex;flex-wrap:wrap;gap:6px;max-height:260px;overflow-y:auto;padding:2px 4px 6px 0}' +
    '.src-chip{display:inline-flex;align-items:center;gap:6px;padding:5px 12px;border-radius:999px;font-size:12px;font-weight:500;font-family:inherit;background:var(--surface-2);border:1px solid var(--border-strong);color:var(--fg);cursor:pointer;transition:background .12s,border-color .12s,opacity .12s,color .12s}' +
    '.src-chip-sub{font-size:10.5px;color:var(--fg-muted);font-weight:400}' +
    '.src-chip.is-off{background:transparent;border:1px solid var(--border);color:var(--fg-muted);text-decoration:line-through;opacity:.42}' +
    '.src-chip.is-off .src-chip-sub{text-decoration:none;opacity:.8}' +
    '*{scrollbar-width:thin;scrollbar-color:var(--border-strong) transparent}' +
    '::-webkit-scrollbar{width:6px;height:6px}' +
    '::-webkit-scrollbar-track{background:transparent}' +
    '::-webkit-scrollbar-thumb{background:var(--border-strong);border-radius:var(--r-pill)}' +
    '::-webkit-scrollbar-thumb:hover{background:var(--primary)}' +
    '::-webkit-scrollbar-button{display:none;width:0;height:0}' +
    '::-webkit-scrollbar-corner{background:transparent}' +
    '.setting-stack{display:flex;flex-direction:column;gap:10px}' +
    '.setting-block{padding:13px 14px;background:var(--surface-2);border:1px solid var(--border);border-radius:var(--r-md);display:flex;flex-direction:column;gap:12px}' +
    '.ctrl-row{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px 14px}' +
    '.divider{height:1px;background:var(--border);margin:2px 0}' +
    '.field-grid{display:grid;grid-template-columns:1fr;gap:12px}' +
    '.field{display:flex;flex-direction:column;gap:6px}' +
    '.field-lbl{font-size:12px;font-weight:600;color:var(--fg-muted)}' +
    '.sel{width:100%;height:38px;padding:0 12px;font-size:13px;font-weight:500;font-family:inherit;color:var(--fg);background:var(--surface);border:1px solid var(--border-strong);border-radius:5px;cursor:pointer;outline:none;transition:border-color .15s}' +
    '.sel:focus{border-color:var(--primary);box-shadow:0 0 0 3px var(--primary-ring)}' +
    '.lim-row{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px}' +
    '.lim-info{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1}' +
    '.lim-title{font-size:13px;font-weight:600;color:var(--fg)}' +
    '.lim-hint{font-size:11.5px;color:var(--fg-muted);line-height:1.4}' +
    '.lim-ctrls{display:flex;flex-wrap:wrap;align-items:center;gap:8px}' +
    '.stepper{display:inline-flex;align-items:stretch;border:1px solid var(--border-strong);border-radius:5px;background:var(--surface);overflow:hidden}' +
    '.step-btn{width:30px;height:32px;border:0;background:transparent;color:var(--fg);font-size:15px;font-weight:600;cursor:pointer;font-family:inherit;display:inline-flex;align-items:center;justify-content:center;transition:background .12s}' +
    '.step-btn:hover{background:var(--surface-hover)}' +
    '.num-inp{width:46px;height:32px;border:0;border-inline:1px solid var(--border);background:var(--surface);color:var(--fg);text-align:center;font-size:13px;font-weight:700;font-family:inherit;font-variant-numeric:tabular-nums;outline:none;-moz-appearance:textfield}' +
    '.num-inp::-webkit-outer-spin-button,.num-inp::-webkit-inner-spin-button{-webkit-appearance:none;margin:0}' +
    '.quick-chips{display:inline-flex;flex-wrap:wrap;gap:5px}' +
    '.qchip{height:32px;padding:0 10px;border-radius:4px;font-size:12px;font-weight:500;font-family:inherit;background:var(--surface);color:var(--fg-muted);border:1px solid var(--border);cursor:pointer;transition:border-color .12s,background .12s,color .12s}' +
    '.qchip:hover{background:var(--surface-hover);color:var(--fg);border-color:var(--border-strong)}' +
    '.qchip.is-active{background:var(--primary-soft);border-color:var(--primary);color:var(--primary);font-weight:600}' +
    '.qlim-grid{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:8px}' +
    '.qlim-card{display:flex;flex-direction:column;gap:8px;padding:10px;background:var(--surface);border:1px solid var(--border);border-radius:5px}' +
    '.qlim-card.is-off{opacity:.42;pointer-events:none}' +
    '.qlim-card .stepper{width:100%}' +
    '.qlim-card .num-inp{flex:1;width:0;min-width:28px}' +
    '.qlim-top{display:flex;align-items:baseline;justify-content:space-between;gap:4px}' +
    '.qlim-name{font-size:13px;font-weight:700;color:var(--fg)}' +
    '.qlim-sub{font-size:10.5px;color:var(--fg-muted)}' +
    '.seg{display:inline-flex;border:1px solid var(--border);border-radius:5px;background:var(--surface-2);padding:3px;gap:2px}' +
    '.seg.seg-full{display:flex;width:100%}' +
    '.seg.seg-full button{flex:1;min-width:0;text-align:center}' +
    '.seg button{border:0;border-radius:4px;background:transparent;color:var(--fg-muted);padding:7px 9px;font-size:11.5px;line-height:1.25;font-weight:600;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;font-family:inherit;transition:background .12s,color .12s,box-shadow .12s}' +
    '.seg button:hover{color:var(--fg)}' +
    '.seg button.is-active{background:var(--surface);color:var(--fg);box-shadow:var(--shadow-sm)}' +
    '.switch-wrap{display:inline-flex;align-items:center;gap:10px;cursor:pointer;user-select:none;font-size:13px;font-weight:600;color:var(--fg)}' +
    '.switch-track{position:relative;width:38px;height:22px;border-radius:var(--r-pill);background:var(--surface-3);border:1px solid var(--border-strong);transition:background .15s,border-color .15s;display:inline-block;flex-shrink:0}' +
    '.switch-thumb{position:absolute;top:2px;left:2px;width:16px;height:16px;border-radius:var(--r-pill);background:var(--fg-muted);transition:transform .16s,background .15s;box-shadow:0 1px 2px rgba(0,0,0,.18)}' +
    'input:checked + .switch-track{background:var(--primary);border-color:var(--primary)}' +
    'input:checked + .switch-track .switch-thumb{transform:translateX(16px);background:var(--primary-fg)}' +
    'html[dir="rtl"] .switch-thumb{left:auto;right:2px}' +
    'html[dir="rtl"] input:checked + .switch-track .switch-thumb{transform:translateX(-16px)}' +
    '.inst-stack{display:flex;flex-direction:column;gap:12px}' +
    '.preview-box{padding:11px 12px;border-radius:var(--r-md);background:var(--surface-2);border:1px solid var(--border);display:flex;flex-direction:column;gap:9px}' +
    '.preview-head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}' +
    '.preview-lbl{font-size:11.5px;color:var(--fg-muted);line-height:1.35}' +
    '.preview-chips{display:flex;flex-wrap:wrap;gap:6px}' +
    '.p-chip{display:inline-flex;align-items:center;gap:5px;padding:4px 9px;border-radius:var(--r-md);font-size:11.5px;font-weight:600;background:var(--surface);border:1px solid var(--border);color:var(--fg)}' +
    '.url-row{display:flex;align-items:stretch;border:1px solid var(--border);border-radius:5px;background:var(--code-bg);overflow:hidden}' +
    '.url-text{flex:1;padding:10px 12px;font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:11px;color:var(--code-fg);overflow-wrap:anywhere;word-break:normal;user-select:all;line-height:1.45;max-height:92px;overflow-y:auto}' +
    '.btn-stack{display:flex;flex-direction:column;gap:8px}' +
    '.btn-row-sub{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:8px}' +
    '.btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;height:40px;padding:0 15px;border-radius:5px;font-size:13px;font-weight:600;font-family:inherit;cursor:pointer;text-decoration:none;border:1px solid transparent;transition:background .12s,border-color .12s,transform .08s,box-shadow .15s}' +
    '.btn:active{transform:translateY(1px)}' +
    '.btn-primary{background:var(--primary);color:var(--primary-fg);box-shadow:0 6px 16px -8px rgba(0,111,238,.75)}' +
    '.btn-primary:hover{background:var(--primary-hover)}' +
    '.btn-suggest{background:#7c3aed;color:#fff;box-shadow:0 6px 16px -8px rgba(124,58,237,.75)}' +
    '.btn-suggest:hover{background:#6d28d9}' +
    '.btn-suggest:disabled{opacity:.48;cursor:not-allowed}' +
    '.btn-flat{background:var(--surface-2);color:var(--fg);border-color:var(--border-strong)}' +
    '.btn-flat:hover{background:var(--surface-hover);border-color:var(--primary)}' +
    '.unsaved-dot{width:7px;height:7px;border-radius:var(--r-pill);background:#fde047;display:none;flex-shrink:0}' +
    '.btn.is-dirty .unsaved-dot{display:inline-block}' +
    '.status{font-size:12px;color:var(--ok);font-weight:600;min-height:18px;text-align:center}' +
    '.mv-btn{border:0;border-radius:3px;background:transparent;color:var(--fg-muted);cursor:pointer;padding:1px 4px;font-size:13px;line-height:1;font-family:inherit}' +
    '.mv-btn:hover{color:var(--primary);background:var(--surface-2)}' +
    '.mv-btn:disabled{opacity:.3;cursor:default}' +
    '.bl-form{display:grid;grid-template-columns:1fr 1fr 1.2fr auto;gap:8px;margin-bottom:12px}' +
    '@media (max-width:720px){.bl-form{grid-template-columns:1fr}}' +
    '.bl-inp{height:38px;padding:0 11px;border:1px solid var(--border-strong);border-radius:5px;background:var(--surface-2);color:var(--fg);font:inherit;font-size:12.5px;outline:none;transition:border-color .15s,background .15s}' +
    '.bl-inp:focus{border-color:var(--primary);background:var(--surface);box-shadow:0 0 0 3px var(--primary-ring)}' +
    '.bl-form .btn{height:38px;padding:0 16px}' +
    '.bl-list{display:flex;flex-direction:column;gap:7px;max-height:276px;overflow-y:auto;overflow-x:hidden;padding-inline-end:4px}' +
    '.bl-item{flex-shrink:0;display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 12px;border:1px solid var(--border);border-radius:5px;background:var(--surface-2);font-size:12px}' +
    '.bl-meta{display:flex;flex-direction:column;gap:3px;min-width:0;flex:1}' +
    '.bl-top{display:flex;align-items:center;gap:6px;flex-wrap:wrap}' +
    '.bl-prov{font-weight:650;color:var(--fg)}' +
    '.bl-tag{font-size:10px;font-weight:700;padding:2px 7px;border-radius:var(--r-sm);border:1px solid var(--border-strong);background:var(--surface);color:var(--fg-muted);text-transform:uppercase;letter-spacing:.02em}' +
    '.bl-tag.is-auto{border-color:var(--warn);background:var(--warn-soft);color:var(--warn)}' +
    '.bl-tag.is-man{border-color:var(--primary);background:var(--primary-soft);color:var(--primary)}' +
    '.bl-sub{font-size:11px;color:var(--fg-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
    '.bl-del{height:28px;padding:0 11px;border:1px solid var(--border-strong);border-radius:4px;background:var(--surface);color:var(--fg);font:inherit;font-size:11.5px;font-weight:600;cursor:pointer;flex-shrink:0;transition:border-color .12s,color .12s,background .12s}' +
    '.bl-del:hover{border-color:var(--danger);color:var(--danger);background:var(--danger-soft)}' +
    '.don-card{display:flex;flex-direction:column;gap:10px;padding:14px;border-radius:8px;border:1px solid var(--don-border);background:linear-gradient(155deg,#059669 0%,#0d9488 100%);color:#fff;box-shadow:var(--shadow-sm)}' +
    '.don-banner{display:grid;grid-template-columns:auto 1fr auto;align-items:center;gap:8px;margin-bottom:2px}' +
    '.don-ico{display:block;flex-shrink:0;filter:drop-shadow(0 1px 2px rgba(0,0,0,.22))}' +
    '.don-title{font-size:14.5px;font-weight:800;color:#fff;letter-spacing:-.01em;margin:0;line-height:1.2}' +
    '.don-desc{grid-column:1/-1;font-size:11.5px;color:#d1fae5;margin:0;line-height:1.45;font-weight:500}' +
    '.don-status{font-size:11px;font-weight:700;color:#fff;background:#064e3b;border:1px solid #34d399;border-radius:4px;padding:3px 8px;white-space:nowrap;display:none}' +
    '.don-status.is-show{display:inline-flex;align-items:center}' +
    '.don-row{display:grid;grid-template-columns:1fr auto;align-items:center;gap:8px;padding:11px 12px;border-radius:6px;transition:transform .12s,filter .12s}' +
    '.don-row.is-xlayer{background:#3f3f46;border:1px solid #71717a}' +
    '.don-row.is-arbitrum{background:#1b4d89;border:1px solid #28a0f0}' +
    '.don-net-lbl{display:inline-flex;align-items:center;gap:7px;font-size:12px;font-weight:800;color:#fff;letter-spacing:.01em}' +
    '.don-net-ico{display:block;flex-shrink:0;color:#fff}' +
    '.don-copy{display:inline-flex;align-items:center;gap:5px;height:28px;padding:0 10px;border-radius:4px;border:0;color:#fff;font:inherit;font-size:11.5px;font-weight:700;cursor:pointer;transition:background .15s,transform .08s}' +
    '.don-copy:active{transform:translateY(1px)}' +
    '.don-row.is-xlayer .don-copy{background:#52525b}' +
    '.don-row.is-xlayer .don-copy:hover{background:#71717a}' +
    '.don-row.is-arbitrum .don-copy{background:#28a0f0}' +
    '.don-row.is-arbitrum .don-copy:hover{background:#38bdf8}' +
    '.don-copy.is-done{background:#22c55e!important}' +
    '.don-addr{grid-column:1/-1;display:block;padding:8px 10px;border-radius:4px;font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:11.5px;font-weight:600;word-break:break-all;user-select:all;line-height:1.4}' +
    '.don-row.is-xlayer .don-addr{background:#18181b;border:1px solid #52525b;color:#f4f4f5}' +
    '.don-row.is-arbitrum .don-addr{background:#0d223d;border:1px solid #28a0f0;color:#e0f2fe}' +
    '.tel-badge{display:inline-flex;align-items:center;gap:5px;padding:3px 9px;border-radius:var(--r-sm);font-size:11.5px;font-weight:700;border:1px solid var(--border);white-space:nowrap}' +
    '.tel-badge.is-on{background:var(--ok);border-color:var(--ok);color:#fff}' +
    '.tel-badge.is-off{background:var(--surface-3);border-color:var(--border-strong);color:var(--fg-muted)}' +
    '.tel-badge.is-pending{background:var(--warn);border-color:var(--warn);color:#fff}' +
    '.support-row{display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap}' +
    '.support-row .lim-info{flex:1;min-width:220px}' +
    '.support-btn{height:38px;padding:0 15px;flex-shrink:0}' +
    '.tel-inline-msg{font-size:12px;font-weight:600;color:var(--ok);min-height:0}' +
    '.sup-social-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}' +
    '.sup-social-card{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:13px 16px;border-radius:16px;text-decoration:none;color:#fff;transition:transform .12s,filter .15s,border-color .15s}' +
    '.sup-social-card:hover{transform:translateY(-1px);filter:brightness(1.07)}' +
    '.sup-social-card.is-discord{background:linear-gradient(135deg,#5865f2 0%,#4752c4 100%);border:1px solid rgba(165,180,252,.32)}' +
    '.sup-social-card.is-telegram{background:linear-gradient(135deg,#26a5e4 0%,#1a8bc4 100%);border:1px solid rgba(125,211,252,.34)}' +
    '.sup-social-card.is-github{background:linear-gradient(135deg,#27272a 0%,#18181b 100%);border:1px solid rgba(161,161,170,.28)}' +
    '.sup-social-left{display:flex;align-items:center;gap:12px;min-width:0}' +
    '.sup-social-ico{width:38px;height:38px;border-radius:11px;background:rgba(255,255,255,.14);display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;color:#fff}' +
    '.sup-social-txt{display:flex;flex-direction:column;gap:2px;min-width:0}' +
    '.sup-social-name{font-size:14px;font-weight:700;color:#fff;line-height:1.2}' +
    '.sup-social-sub{font-size:11.5px;color:rgba(255,255,255,.82);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
    '.sup-social-arr{flex-shrink:0;opacity:.75;color:#fff}' +
    '@media (max-width:680px){.sup-social-grid{grid-template-columns:1fr}}' +
    '.tel-inline-msg.is-err{color:var(--danger)}' +
    '.tel-inline-msg:empty{display:none}' +
    '.modal-backdrop{position:fixed;top:0;right:0;bottom:0;left:0;z-index:200;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(7,10,18,.74)}' +
    '.modal-card{width:100%;max-width:520px;max-height:calc(100vh - 32px);max-height:calc(100dvh - 32px);display:flex;flex-direction:column;background:var(--surface);border:1px solid var(--border-strong);border-radius:var(--r-lg);box-shadow:0 24px 60px -16px rgba(0,0,0,.65);overflow:hidden}' +
    '.modal-card.is-consent{max-width:480px}' +
    '.modal-head{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:15px 18px;border-bottom:1px solid var(--border);background:var(--surface-2)}' +
    '.modal-title-row{display:inline-flex;align-items:center;gap:9px;min-width:0}' +
    '.modal-ico{display:block;width:20px;height:20px;color:var(--primary);flex-shrink:0}' +
    '.modal-title{margin:0;font-size:15px;font-weight:700;letter-spacing:-.015em;color:var(--fg)}' +
    '.modal-close{width:30px;height:30px;border:1px solid var(--border-strong);border-radius:var(--r-sm);background:var(--surface);color:var(--fg-muted);font-size:18px;line-height:1;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;transition:border-color .12s,color .12s,background .12s}' +
    '.modal-close:hover{border-color:var(--primary);color:var(--fg);background:var(--surface-hover)}' +
    '.modal-body{padding:16px 18px;display:flex;flex-direction:column;gap:13px;overflow-y:auto}' +
    '.modal-sub{margin:0;font-size:12.5px;color:var(--fg-muted);line-height:1.45}' +
    '.modal-field{display:flex;flex-direction:column;gap:6px}' +
    '.modal-lbl{font-size:12px;font-weight:650;color:var(--fg)}' +
    '.bug-reasons{display:flex;flex-wrap:wrap;gap:7px}' +
    '.bug-chip{padding:6px 11px;border-radius:var(--r-md);border:1px solid var(--border-strong);background:var(--surface-2);color:var(--fg);font:inherit;font-size:12px;font-weight:600;cursor:pointer;transition:background .12s,border-color .12s,color .12s}' +
    '.bug-chip:hover{border-color:var(--primary);background:var(--primary-soft)}' +
    '.bug-chip.is-active{background:var(--primary);border-color:var(--primary);color:#fff}' +
    '.bug-chip.is-suggest:hover{border-color:#7c3aed;background:rgba(124,58,237,.16)}' +
    '.bug-chip.is-suggest.is-active{background:#7c3aed;border-color:#7c3aed;color:#fff}' +
    '.suggest-inp{width:100%;height:38px;padding:0 12px;border:1px solid var(--border-strong);border-radius:var(--r-md);background:var(--surface-2);color:var(--fg);font:inherit;font-size:12.5px;outline:none;transition:border-color .15s,background .15s,box-shadow .15s}' +
    '.suggest-inp:focus{border-color:#7c3aed;background:var(--surface);box-shadow:0 0 0 3px rgba(124,58,237,.25)}' +
    '.bug-textarea.is-suggest:focus{border-color:#7c3aed;box-shadow:0 0 0 3px rgba(124,58,237,.25)}' +
    '.bug-textarea{width:100%;min-height:92px;max-height:220px;resize:vertical;padding:10px 12px;border:1px solid var(--border-strong);border-radius:var(--r-md);background:var(--surface-2);color:var(--fg);font:inherit;font-size:12.5px;line-height:1.45;outline:none;transition:border-color .15s,background .15s,box-shadow .15s}' +
    '.bug-textarea:focus{border-color:var(--primary);background:var(--surface);box-shadow:0 0 0 3px var(--primary-ring)}' +
    '.bug-info{display:flex;flex-direction:column;gap:5px;padding:10px 12px;border-radius:var(--r-md);border:1px solid var(--border-strong);background:var(--surface-2);font-size:12px;color:var(--fg-muted);line-height:1.45}' +
    '.bug-info-title{font-size:12px;font-weight:700;color:var(--fg)}' +
    '.bug-log-list{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:11px;color:var(--fg);overflow-wrap:anywhere}' +
    '.bug-chk-row{display:flex;align-items:flex-start;gap:9px;font-size:12px;color:var(--fg);line-height:1.42;cursor:pointer;user-select:none}' +
    '.bug-chk-row input{width:16px;height:16px;margin:2px 0 0;accent-color:var(--primary);flex-shrink:0;cursor:pointer}' +
    '.modal-msg{padding:9px 11px;border-radius:var(--r-md);font-size:12px;font-weight:600;line-height:1.4;border:1px solid var(--border)}' +
    '.modal-msg.is-ok{background:var(--ok-soft);border-color:var(--ok);color:var(--ok)}' +
    '.modal-msg.is-err{background:var(--danger-soft);border-color:var(--danger);color:var(--danger)}' +
    '.tel-consent-body{margin:0;font-size:13px;line-height:1.58;color:var(--fg)}' +
    '.modal-foot{display:flex;align-items:center;justify-content:flex-end;gap:8px;padding:13px 18px;border-top:1px solid var(--border);background:var(--surface-2);flex-wrap:wrap}' +
    '.modal-foot.is-split{display:grid;grid-template-columns:1fr 1fr;gap:10px}' +
    '.modal-foot .btn{height:38px;padding:0 16px}' +
    '.modal-foot .btn:disabled{opacity:.48;cursor:not-allowed;transform:none}' +
    '.hidden{display:none!important}' +
    '@media (max-width:640px){' +
      '.shell{padding:14px 12px 44px}' +
      '.hdr{flex-direction:column;align-items:stretch;gap:12px;padding-bottom:14px;margin-bottom:12px}' +
      '.hdr-right{width:100%;flex-direction:column;align-items:stretch;gap:8px}' +
      '.hdr-ctrls{width:100%}' +
      '.ui-lang-wrap{flex:1;min-width:0;justify-content:space-between}' +
      '.ui-lang-sel{flex:1;min-width:0;width:100%;max-width:100%;height:40px;font-size:16px}' +
      '.hui-select--compact{flex:1;min-width:0;width:100%}' +
      '.hui-select--compact .hui-select__trigger{width:100%;min-width:0;max-width:100%;min-height:40px;font-size:15px}' +
      '.hui-select--full .hui-select__trigger{min-height:42px;font-size:15px}' +
      '.hui-option{min-height:40px;font-size:14.5px}' +
      '.icon-btn{padding:4px}' +
      '.upd-bar{padding:8px 12px;width:100%}' +
      '.upd-top{flex-direction:column;align-items:stretch;gap:8px}' +
      '.upd-msg{white-space:normal;line-height:1.35}' +
      '.upd-act{width:100%;flex-wrap:wrap;gap:8px}' +
      '.upd-btn{min-height:36px;padding:0 14px;flex:1;justify-content:center}' +
      '.sec-nav{margin-bottom:14px}' +
      '.panel-head{padding:12px 14px;gap:8px}' +
      '.panel-actions{flex-wrap:wrap;gap:6px}' +
      '.link-btn{min-height:30px;padding:4px 10px;font-size:12px}' +
      '.panel-body{padding:13px 14px}' +
      '.search-inp{height:40px;font-size:16px}' +
      '.lang-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:7px;max-height:212px;padding-inline-end:4px}' +
      '.lang-item{padding:9px 8px;gap:7px}' +
      '.lang-name{font-size:12.5px}' +
      '.lang-sub{font-size:10px}' +
      '.qual-grid,.qlim-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:7px}' +
      '.qual-item{padding:10px}' +
      '.repo-groups{gap:8px}' +
      '.repo-grid{grid-template-columns:1fr;padding:8px}' +
      '.repo-ghead{flex-wrap:wrap;padding:10px 11px;min-height:44px}' +
      '.repo-card{padding:9px 10px}' +
      '.repo-foot{padding:6px 10px}' +
      '.repo-exp{min-height:28px;font-size:12px}' +
      '.src-drawer{padding:10px}' +
      '.src-search{min-width:0;max-width:none;width:100%;height:40px;font-size:16px}' +
      '.src-chip{padding:7px 11px;font-size:12.5px}' +
      '.sel{height:42px;font-size:16px}' +
      '.ctrl-row{flex-direction:column;align-items:stretch;gap:8px}' +
      '.lim-row{flex-direction:column;align-items:stretch;gap:10px}' +
      '.lim-ctrls{width:100%;justify-content:space-between;gap:8px}' +
      '.quick-chips{flex-wrap:wrap;gap:6px}' +
      '.qchip{height:36px;padding:0 12px;font-size:13px}' +
      '.step-btn{width:38px;height:38px;font-size:17px}' +
      '.num-inp{height:38px;font-size:16px;min-width:48px}' +
      '.seg{display:flex;width:100%}' +
      '.seg button{flex:1;padding:10px 6px;min-height:40px;font-size:12.5px;text-align:center}' +
      '.switch-wrap{min-height:36px}' +
      '.h-chip{padding:6px 8px;gap:6px}' +
      '.s-chip{padding:8px 10px;gap:8px}' +
      '.mv-btn{min-width:28px;min-height:28px;font-size:16px;display:inline-flex;align-items:center;justify-content:center;background:var(--surface-2);border:1px solid var(--border)}' +
      '.s-move .mv-btn{min-width:30px;min-height:30px;font-size:13px;border:0;background:transparent}' +
      '.s-dir{min-height:30px;padding:0 10px;font-size:12px}' +
      '.s-on{width:24px;height:24px}' +
      '.inst-url{padding:10px;font-size:11.5px;line-height:1.45}' +
      '.btn{min-height:44px;font-size:14px}' +
      '.inst-actions{grid-template-columns:1fr}' +
      '.bl-inp{height:40px;font-size:16px}' +
      '.bl-form .btn{height:42px}' +
      '.bl-item{flex-direction:column;align-items:stretch;gap:8px;padding:10px}' +
      '.bl-sub{white-space:normal;word-break:break-all}' +
      '.bl-del{height:34px;padding:0 14px;align-self:flex-end;font-size:12px}' +
      '.don-row{grid-template-columns:1fr;gap:8px}' +
      '.don-copy{width:100%;justify-content:center;height:36px;font-size:12.5px}' +
      '.support-row{flex-direction:column;align-items:stretch}' +
      '.support-btn{width:100%}' +
      '.modal-foot.is-split{grid-template-columns:1fr}' +
    '}' +
    '@media (max-width:359px){.lang-grid{grid-template-columns:1fr}}' +
    'html,body{font-family:"JetBrains Sans","Inter",system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;overflow-x:hidden;overflow-x:clip;max-width:100%}' +
    'body{background-image:none}' +
    'h1,.pane-title,.side-name{letter-spacing:-.02em}' +
    '.app{display:flex;flex-direction:column;min-height:100vh;min-height:100dvh;max-width:100%;overflow-x:hidden;overflow-x:clip}' +
    '.topnav{position:sticky;top:0;z-index:55;width:100%;background:var(--bg);background:color-mix(in srgb,var(--bg) 86%,transparent);backdrop-filter:blur(16px);-webkit-backdrop-filter:blur(16px);border-bottom:1px solid var(--border)}' +
    '.topnav-in{max-width:1180px;width:100%;margin:0 auto;padding:12px 28px;display:flex;align-items:center;justify-content:space-between;gap:18px}' +
    '.topnav-brand{display:flex;align-items:center;gap:11px;flex-shrink:0}' +
    '.topnav-home{display:inline-flex;align-items:center;gap:11px;text-decoration:none;color:inherit;border-radius:12px;transition:opacity .15s ease}' +
    '.topnav-home:hover{opacity:.82}' +
    '.topnav-home:focus-visible{outline:2px solid var(--border-sel);outline-offset:3px}' +
    '.topnav-brand .brand-logo{width:36px;height:36px;border-radius:12px;border-color:var(--border)}' +
    '.side-name{font-size:18px;font-weight:700;color:var(--fg)}' +
    '.topnav-brand .hdr-discord{margin-inline-start:0;width:auto;height:auto;padding:2px;border-radius:0;background:transparent;filter:none}' +
    '.topnav-brand .hdr-discord:hover{background:transparent;color:#7983f5;transform:scale(1.12);filter:none}' +
    '.topnav-brand .hdr-discord svg{width:23px;height:23px;display:block}' +
    '.topnav-social{display:inline-flex;align-items:center;gap:10px;margin-inline-start:6px}' +
    '.topnav-brand .hdr-github{display:inline-flex;align-items:center;justify-content:center;width:auto;height:auto;padding:2px;border-radius:0;background:transparent;color:var(--fg);text-decoration:none;flex-shrink:0;transition:transform .14s ease,opacity .14s ease,color .14s ease}' +
    '.topnav-brand .hdr-github:hover{background:transparent;opacity:.85;transform:scale(1.12)}' +
    '.topnav-brand .hdr-github:active{transform:scale(.98)}' +
    '.topnav-brand .hdr-github svg{width:23px;height:23px;display:block}' +
    '.topnav-social .hdr-discord{margin-inline-start:0}' +
    '.topnav-brand .hdr-telegram{margin-inline-start:0;width:auto;height:auto;padding:2px;border-radius:0;background:transparent;filter:none}' +
    '.topnav-brand .hdr-telegram:hover{background:transparent;color:#45b8f0;transform:scale(1.12);filter:none}' +
    '.topnav-brand .hdr-telegram svg{width:21px;height:21px;display:block}' +
    '.topnav-social .hdr-telegram{margin-inline-start:0}' +
    '.apk-ctrls{display:none;align-items:center;gap:6px;margin-inline-start:auto;flex-shrink:0}' +
    '.apk-ctrls.is-on{display:inline-flex}' +
    '.apk-pill{display:inline-flex;align-items:center;gap:5px;height:30px;padding:0 10px;border-radius:999px;font-size:11.5px;font-weight:700;border:1px solid var(--border-strong);background:var(--surface-2);color:var(--fg);cursor:pointer;white-space:nowrap;line-height:1;transition:background .15s,border-color .15s}' +
    '.apk-pill:active{transform:scale(.97)}' +
    '.apk-pill-stat{cursor:default;background:rgba(102,187,106,.14);border-color:rgba(102,187,106,.32);color:#66bb6a;padding:0 9px;font-size:11px}' +
    '.apk-pill-stat.is-warn{background:rgba(255,200,87,.14);border-color:rgba(255,200,87,.32);color:#ffc857}' +
    '.apk-dot{width:6px;height:6px;border-radius:50%;background:currentColor;flex-shrink:0}' +
    '.apk-pill-warn{background:rgba(255,200,87,.14);border-color:rgba(255,200,87,.35);color:#ffc857}' +
    '.apk-pill-stop{background:rgba(227,106,138,.14);border-color:rgba(227,106,138,.35);color:#e36a8a}' +
    '@media (max-width:460px){.topnav-brand{gap:7px}.topnav-home{gap:8px}.topnav-brand .brand-logo{width:30px;height:30px;border-radius:10px}.side-name{font-size:15.5px}.topnav-brand .hdr-github,.topnav-brand .hdr-discord,.topnav-brand .hdr-telegram{width:auto;height:auto}.topnav-brand .hdr-github svg,.topnav-brand .hdr-discord svg{width:19px;height:19px}.topnav-brand .hdr-telegram svg{width:18px;height:18px}.apk-ctrls{gap:5px}.apk-pill{height:28px;padding:0 8px;font-size:11px}}' +
    '.topnav-nav{display:inline-flex;align-items:center;gap:4px;padding:4px;border-radius:16px;background:var(--surface);border:1px solid var(--border);box-shadow:0 4px 18px -12px rgba(0,0,0,.22);max-width:100%;overflow-x:auto;scrollbar-width:none}' +
    '.topnav-nav::-webkit-scrollbar{display:none}' +
    '.nav-item{display:inline-flex;align-items:center;gap:8px;height:38px;padding:0 14px;border-radius:12px;color:var(--fg-muted);text-decoration:none;font-size:13.5px;font-weight:500;line-height:1;white-space:nowrap;flex-shrink:0;transition:background .16s cubic-bezier(.2,0,0,1),color .16s cubic-bezier(.2,0,0,1),box-shadow .16s cubic-bezier(.2,0,0,1)}' +
    '.nav-ico{display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;flex-shrink:0;transition:color .16s}' +
    '.nav-ico svg{width:18px;height:18px;display:block}' +
    '.nav-label{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
    '.nav-item:hover{background:var(--hover-bg);color:var(--fg)}' +
    '.nav-item.is-active{background:var(--primary);color:var(--primary-fg);font-weight:600;box-shadow:0 4px 12px -6px rgba(0,0,0,.35)}' +
    '.nav-item.is-active .nav-ico{background:transparent;color:var(--primary-fg)}' +
    '.nav-item:focus-visible{outline:2px solid var(--border-sel);outline-offset:1px}' +
    '.shell{max-width:1180px;width:100%;margin:0 auto;padding:22px 28px 64px}' +
    '.hdr{justify-content:space-between;align-items:center;border-bottom:0;padding-bottom:0;margin-bottom:18px}' +
    '.hdr .brand{display:none}' +
    '.hdr-right{margin-inline-start:auto}' +
    '.hdr-install{display:none;align-items:center;gap:8px;height:36px;padding:0 14px;border-radius:999px;background:var(--primary);color:var(--primary-fg);font-size:13px;font-weight:600;text-decoration:none;white-space:nowrap}' +
    '.hdr-install:hover{background:var(--primary-hover)}' +
    '.hdr-install svg{width:16px;height:16px}' +
    '.upd-bar{border-radius:12px;background:var(--surface);border-color:var(--border);padding:0 10px;min-height:36px;gap:4px;box-shadow:none}' +
    '.upd-top{gap:6px;flex-wrap:nowrap}' +
    '.upd-left{font-size:12px;font-weight:600;gap:6px;font-variant-numeric:tabular-nums}' +
    '.upd-dot{width:6px;height:6px}' +
    '.upd-act{gap:5px}' +
    '.upd-bar .link-btn{display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;padding:0;border-radius:999px;background:transparent;border:0;color:var(--fg-muted);text-decoration:none;white-space:nowrap}' +
    '.upd-bar .link-btn:hover{background:var(--surface-3);color:var(--fg)}' +
    '.upd-bar .link-btn svg{width:13px;height:13px;display:block}' +
    '.upd-bar.is-avail,.upd-bar.is-busy{border-color:var(--border-sel);box-shadow:none}' +
    '.upd-bar.is-avail .upd-dot,.upd-bar.is-busy .upd-dot{background:var(--fg);box-shadow:0 0 0 3px var(--sel-chip)}' +
    '.upd-btn,.upd-auto{border-radius:999px}' +
    '.ui-lang-sel{height:36px;border-radius:12px;background:var(--surface);border-color:var(--border)}' +
    '.hui-select__trigger{border-radius:12px;background:var(--surface-2);border-color:var(--border)}' +
    '.hui-select--compact .hui-select__trigger{height:36px;min-height:36px;padding:0 11px;font-size:12.5px}' +
    '.hdr-ctrls .icon-btn{width:36px;height:36px;padding:0;border-radius:12px;background:var(--surface);border:1px solid var(--border);color:var(--fg-2)}' +
    '.hdr-ctrls .icon-btn:hover{background:var(--surface-3);border-color:var(--border-strong);transform:none}' +
    '.hdr-ctrls .icon-btn svg{width:20px;height:20px}' +
    '.hui-select--compact .hui-select__trigger{background:var(--surface);}' +
    '.hui-select__trigger:hover{border-color:var(--border-sel);background:var(--surface-3)}' +
    '.hui-select__popover,html[data-theme="dark"] .hui-select__popover,:root:not([data-theme="light"]) .hui-select__popover{border-radius:16px;background:var(--surface);border-color:var(--border-strong);padding:6px}' +
    '.hui-option{border-radius:10px}' +
    '.hui-option[aria-selected="true"]{background:var(--sel-chip);color:var(--fg)}' +
    '.hui-option[aria-selected="true"] .hui-option__prefix,.hui-option__check{color:var(--fg)}' +
    '.icon-btn{width:38px;height:38px;border-radius:12px;background:var(--surface);border:1px solid var(--border);color:var(--fg-2);padding:0}' +
    '.icon-btn svg{width:20px;height:20px}' +
    '.icon-btn:hover{transform:none;background:var(--surface-3);color:var(--fg)}' +
    '.hdr-discord,.hdr-telegram{margin-inline-start:0}' +
    '.layout{grid-template-columns:minmax(0,1fr);gap:20px}' +
    '.col-main{gap:0}' +
    '.col-side{display:none;position:sticky;top:84px;align-self:start}' +
    '.app[data-pane="kurulum"] .col-side{display:flex}' +
    '.app[data-pane="kurulum"] .col-main{display:none}' +
    '.pane{display:none;flex-direction:column;gap:16px;min-width:0}' +
    '.pane.is-active{display:flex;animation:pane-in .22s cubic-bezier(.2,0,0,1)}' +
    '@keyframes pane-in{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}' +
    '.pane-title{margin:0;font-size:28px;line-height:34px;font-weight:600;color:var(--fg)}' +
    '.panel{background:var(--surface);border:1px solid var(--border);border-radius:var(--r-card);box-shadow:none}' +
    '.panel-head{background:transparent;padding:16px 20px;border-bottom:1px solid var(--border)}' +
    '.panel-title-wrap{gap:12px}' +
    '.panel-ico{box-sizing:content-box;width:22px;height:22px;padding:7px;border-radius:12px;background:var(--sel-chip);color:var(--fg)}' +
    '.panel-ico{filter:grayscale(1) brightness(1.25)}' +
    '.panel-title{font-size:15px;font-weight:600;letter-spacing:-.005em}' +
    '.panel-body{padding:18px 20px}' +
    '.count{border-radius:999px;background:var(--surface-2);border-color:var(--border);padding:3px 11px}' +
    '.link-btn{border-radius:999px;background:var(--surface-2);border-color:var(--border);padding:5px 12px}' +
    '.link-btn:hover,.link-btn.is-active{background:var(--sel-chip);border-color:var(--border-sel);color:var(--fg)}' +
    '.search-inp,.src-search,.bl-inp,.suggest-inp,.bug-textarea,.sel{border-radius:14px;background:var(--surface-2);border-color:var(--border)}' +
    '.search-inp:focus,.bl-inp:focus,.sel:focus,.bug-textarea:focus,.src-search:focus{background:var(--surface);border-color:var(--border-sel);box-shadow:0 0 0 3px var(--primary-ring)}' +
    '.setting-block{background:var(--surface-2);border-color:var(--border);border-radius:16px;padding:14px 16px}' +
    '.opt-stack{display:flex;flex-direction:column;gap:12px}' +
    '.bl-box{background:var(--surface-2);border:1px solid var(--border);border-radius:16px;overflow:hidden}' +
    '.bl-box-head{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:11px 16px;border-bottom:1px solid var(--border);flex-wrap:wrap}' +
    '.bl-box-title{display:inline-flex;align-items:center;gap:8px;font-size:13px;font-weight:600;color:var(--fg)}' +
    '.bl-box-body{padding:12px 14px;display:flex;flex-direction:column;gap:10px}' +
    '.bl-box .bl-form{margin-bottom:0}' +
    '.bl-box .bl-inp{background:var(--surface);border-radius:12px;height:38px;border:1px solid var(--border)}' +
    '.bl-box .bl-form .btn{height:38px;border-radius:12px}' +
    '.bl-box .bl-item{background:var(--surface);border-radius:12px;padding:10px 14px;transition:border-color .12s}' +
    '.bl-box .bl-item:hover{border-color:var(--border-strong)}' +
    '.bl-box .bl-tag{border-radius:999px;padding:2px 8px}' +
    '.bl-del{height:30px;padding:0 13px;border-radius:999px;border:1px solid var(--border);background:var(--surface-2);color:var(--fg-muted)}' +
    '.bl-del:hover{border-color:var(--danger);color:var(--danger);background:var(--danger-soft)}' +
    '.mix-head-text{display:flex;flex-direction:column;gap:2px;min-width:0}' +
    '.mix-head-sub{font-size:11.5px;font-weight:400;line-height:1.35;color:var(--fg-muted)}' +
    '#sec-mix .panel-head{flex-wrap:nowrap;align-items:center;gap:16px}' +
    '#sec-mix .panel-title-wrap{flex:1;min-width:0;align-items:center}' +
    '#sec-mix.is-mix-off .panel-head{border-bottom:0}' +
    '#sec-mix .panel-actions{gap:10px;flex-shrink:0}' +
    '#sec-mix .panel-actions .switch-wrap{gap:0}' +
    '.mix-group{background:var(--surface-2);border:1px solid var(--border);border-radius:16px;overflow:hidden}' +
    '.mix-row{display:flex;align-items:center;justify-content:space-between;gap:14px;padding:12px 16px}' +
    '.mix-row + .mix-row,.mix-row-sep{border-top:1px solid var(--border)}' +
    '.mix-row-col{display:flex;flex-direction:column;gap:8px;padding:12px 16px;border-top:1px solid var(--border)}' +
    '.mix-row-top{display:flex;align-items:center;justify-content:space-between;gap:14px}' +
    '.mix-info{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1}' +
    '.mix-info .lim-title{margin:0;font-size:13px;font-weight:600;color:var(--fg)}' +
    '.mix-info .lim-hint{margin:0;font-size:11.5px;line-height:1.4;color:var(--fg-muted)}' +
    '.mix-ctrl{flex-shrink:0;display:inline-flex;align-items:center}' +
    '.mix-ctrl .switch-wrap{gap:0}' +
    '.mix-prio-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;padding:14px 16px;background:var(--surface-2);border:1px solid var(--border);border-radius:16px}' +
    '.mix-prio-col{display:flex;flex-direction:column;gap:6px;min-width:0}' +
    '.mix-prio-col .lim-title{margin:0;font-size:12.5px;font-weight:600;color:var(--fg)}' +
    '.mix-prio-col .lim-hint{margin:0;font-size:11px;line-height:1.35;color:var(--fg-muted)}' +
    '@media (max-width:680px){#sec-mix .panel-head{flex-wrap:wrap}.mix-row,.mix-row-top{flex-direction:column;align-items:stretch;gap:10px}.mix-ctrl{justify-content:flex-end}.mix-prio-grid{grid-template-columns:1fr}}' +
    '.sort-box,.hub-order-box{border-radius:16px;border-color:var(--border)}' +
    '.lang-item,.qual-item,.qlim-card,.bl-item{border-radius:12px;border-color:var(--border)}' +
    '.lang-item:hover,.qual-item:hover{border-color:var(--border-strong)}' +
    '.lang-item.is-selected,.qual-item.is-selected{background:var(--sel-chip);border-color:var(--border-sel)}' +
    '.chk{border-radius:6px}' +
    '.lang-item.is-selected .chk,.qual-item.is-selected .chk{background:var(--primary);border-color:var(--primary);color:var(--primary-fg)}' +
    '.repo-group{border-radius:16px;border-color:var(--border)}' +
    '.repo-ghead{background:var(--surface-2)}' +
    '.repo-wrap{border-radius:12px;border-color:var(--border-strong);background:var(--surface)}' +
    '.repo-wrap.is-off{background:transparent;border-color:var(--border);opacity:.42}' +
    '.repo-chev{border-radius:8px}' +
    '.src-chip{border-radius:999px;border-color:var(--border-strong);background:var(--surface-2);color:var(--fg)}' +
    '.src-chip:hover{background:var(--surface-3);border-color:var(--fg-muted)}' +
    '.src-chip.is-off{background:transparent;border-color:var(--border);color:var(--fg-muted);opacity:.42}' +
    '.src-chip.is-off:hover{opacity:.82;border-color:var(--border-strong);background:var(--surface-2)}' +
    '.stepper{border-radius:12px;border-color:var(--border)}' +
    '.qchip{border-radius:999px;background:var(--surface);border-color:var(--border);padding:0 14px}' +
    '.qchip.is-active{background:var(--sel-chip);border-color:var(--border-sel);color:var(--fg)}' +
    '.h-chip{border-radius:12px}' +
    '.s-dir{border-radius:7px;color:var(--fg)}' +
    '#sortPresets{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:6px;width:100%}' +
    '#sortPresets .qchip{height:28px;padding:0 10px;font-size:11.5px;text-align:center;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
    '@media (max-width:680px){#sortPresets{display:flex;flex-wrap:wrap}#sortPresets .qchip{flex:1 1 auto}}' +
    '.seg{border-radius:14px;background:var(--surface-2);padding:4px;border-color:var(--border)}' +
    '.seg button{border-radius:10px;padding:8px 12px}' +
    '.seg button.is-active{background:var(--surface-3);color:var(--fg);box-shadow:none}' +
    '.switch-track{width:46px;height:28px;background:var(--border-strong);border:0}' +
    '.switch-thumb{top:4px;left:4px;width:20px;height:20px;background:var(--fg-muted)}' +
    'input:checked + .switch-track{background:var(--primary);border:0}' +
    'input:checked + .switch-track .switch-thumb{transform:translateX(18px);background:var(--primary-fg)}' +
    'html[dir="rtl"] .switch-thumb{left:auto;right:4px}' +
    'html[dir="rtl"] input:checked + .switch-track .switch-thumb{transform:translateX(-18px)}' +
    'input:focus-visible + .switch-track{outline:2px solid var(--border-sel);outline-offset:2px}' +
    '.upd-auto .switch-track{width:30px;height:18px}' +
    '.upd-auto .switch-thumb{width:12px;height:12px;top:3px;left:3px}' +
    '.upd-auto input:checked + .switch-track .switch-thumb{transform:translateX(12px)}' +
    'html[dir="rtl"] .upd-auto .switch-thumb{left:auto;right:3px}' +
    '.btn{border-radius:16px;height:44px}' +
    '.btn-primary,.inst-actions .inst-save{background:var(--primary);color:var(--primary-fg);box-shadow:none;border:0}' +
    '.btn-primary:hover,.inst-actions .inst-save:hover{background:var(--primary-hover)}' +
    '.btn-suggest,.btn-flat,.inst-actions .inst-sub{background:var(--surface-2);color:var(--fg);border:1px solid var(--border-strong);box-shadow:none}' +
    '.btn-suggest:hover,.btn-flat:hover,.inst-actions .inst-sub:hover{background:var(--surface-3);border-color:var(--border-sel)}' +
    '.bug-chip{border-radius:999px}' +
    '.bug-chip.is-active,.bug-chip.is-suggest.is-active{background:var(--primary);border-color:var(--primary);color:var(--primary-fg)}' +
    '.bug-chip:hover,.bug-chip.is-suggest:hover{border-color:var(--border-sel);background:var(--sel-bg)}' +
    '.suggest-inp:focus,.bug-textarea.is-suggest:focus{border-color:var(--border-sel);box-shadow:0 0 0 3px var(--primary-ring)}' +
    '.tel-badge{border-radius:999px}' +
    '.tel-badge.is-on{color:#0d0d0d}' +
    '.tel-badge.is-pending{color:#111}' +
    '.inst-card{background:var(--surface);border:1px solid var(--border);border-radius:var(--r-card);color:var(--fg);box-shadow:none;padding:18px;gap:14px}' +
    '.inst-ico{color:var(--fg-2)}' +
    '.inst-title{color:var(--fg);font-size:16px;font-weight:600}' +
    '.inst-card .seg{background:var(--surface-2);border:1px solid var(--border)}' +
    '.inst-card .seg button{color:var(--fg-muted);font-weight:600}' +
    '.inst-card .seg button:hover{color:var(--fg)}' +
    '.inst-card .seg button.is-active{background:var(--surface-3);color:var(--fg)}' +
    '.inst-block{background:var(--surface-2);border:1px solid var(--border);border-radius:16px;min-width:0;overflow:hidden}' +
    '.inst-card .preview-lbl{color:var(--fg-muted)}' +
    '.inst-card .preview-chips{min-width:0;max-width:100%;max-height:112px;overflow-y:auto;padding-right:2px}' +
    '.inst-card .p-chip{background:var(--surface);border:1px solid var(--border-strong);color:var(--fg);border-radius:10px;max-width:100%;overflow-wrap:anywhere;word-break:break-word;white-space:normal;line-height:1.35}' +
    '.inst-card .p-chip.is-head{background:var(--primary);border-color:var(--primary);color:var(--primary-fg)}' +
    '.inst-url{background:var(--code-bg);border:1px solid var(--border);color:var(--code-fg);border-radius:14px}' +
    '.qr-box{display:flex;flex-direction:column;align-items:center;gap:8px;padding:12px;border-radius:14px;background:var(--surface-2);border:1px solid var(--border)}' +
    '.qr-box.hidden{display:none}' +
    '.qr-svg-wrap{background:#fff;padding:8px;border-radius:10px;line-height:0;box-shadow:0 2px 10px rgba(0,0,0,.25)}' +
    '.qr-svg-wrap svg{display:block;width:152px;height:152px;shape-rendering:crispEdges}' +
    '.qr-hint{font-size:11px;color:var(--fg-muted);text-align:center;line-height:1.35;margin:0}' +
    '.cr-form{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:12px}' +
    '.cr-form-m3u{display:grid;grid-template-columns:minmax(185px,0.9fr) minmax(220px,1.5fr) auto auto;gap:8px;align-items:center;margin-bottom:12px}' +
    '.cr-seg{display:inline-flex;align-items:center;height:40px;background:var(--surface-2);border:1px solid var(--border);border-radius:12px;padding:3px;gap:2px;flex-shrink:0}' +
    '.cr-seg button{height:32px;padding:0 12px;border:0;border-radius:9px;background:transparent;color:var(--fg-muted);font-size:12px;font-weight:600;cursor:pointer;transition:background .12s,color .12s}' +
    '.cr-seg button:hover{color:var(--fg)}' +
    '.cr-seg button.is-active{background:var(--surface);color:var(--fg);box-shadow:var(--shadow-sm)}' +
    '.cr-inp{flex:1 1 220px;min-width:0;height:40px;padding:0 13px;border-radius:12px;border:1px solid var(--border);background:var(--surface-2);color:var(--fg);font-size:12.5px;outline:none;transition:border-color .12s,background .12s,box-shadow .12s}' +
    '.cr-inp:focus{background:var(--surface);border-color:var(--border-sel);box-shadow:0 0 0 3px var(--primary-ring)}' +
    '.cr-inp.cr-inp-name{flex:0 1 170px}' +
    '.cr-addon{cursor:default;flex-wrap:wrap}' +
    '.cr-addon.hidden{display:none}' +
    '.cr-addon .cr-addon-ctrl{display:flex;gap:8px;align-items:center;flex:1 1 280px;justify-content:flex-end}' +
    '.cr-addon .cr-inp{flex:1 1 200px;max-width:340px;height:36px}' +
    '.cr-btn{height:40px;padding:0 16px;border-radius:12px;font-size:12.5px;font-weight:600;display:inline-flex;align-items:center;justify-content:center;gap:6px;white-space:nowrap}' +
    '.cr-list{display:flex;flex-direction:column;gap:8px}' +
    '.cr-list > .count.is-plain{display:block;width:100%;padding:15px 14px;border-radius:12px;border:1px dashed var(--border-strong);background:var(--surface-2);text-align:center;font-size:12px;color:var(--fg-muted)}' +
    '.cr-item{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 12px;border-radius:12px;background:var(--surface-2);border:1px solid var(--border)}' +
    '.cr-meta{min-width:0;flex:1;display:flex;flex-direction:column;gap:2px}' +
    '.cr-top{display:flex;align-items:center;gap:6px;flex-wrap:wrap}' +
    '.cr-badge{font-size:10px;font-weight:700;padding:2px 7px;border-radius:999px;background:var(--sel-chip);color:var(--fg);text-transform:uppercase}' +
    '.cr-name{font-size:12.5px;font-weight:600;color:var(--fg)}' +
    '.cr-url{font-size:11px;color:var(--fg-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
    '.cr-health{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:4px}' +
    '.cr-pill{display:inline-flex;align-items:center;gap:4px;font-size:10.5px;font-weight:600;padding:2px 8px;border-radius:999px;background:var(--surface);border:1px solid var(--border);color:var(--fg-muted)}' +
    '.cr-pill.is-ok{background:var(--ok-soft);border-color:var(--ok);color:var(--ok)}' +
    '.cr-pill.is-warn{background:var(--warn-soft);border-color:var(--warn);color:var(--warn)}' +
    '.cr-pill.is-err{background:var(--danger-soft);border-color:var(--danger);color:var(--danger)}' +
    '.cr-note{font-size:11px;color:var(--fg-muted);margin-top:3px;line-height:1.35}' +
    '.cr-note.is-warn{color:var(--warn)}' +
    '.cr-note.is-err{color:var(--danger)}' +
    '.cr-check-btn{height:28px;padding:0 10px;font-size:11.5px;border-radius:999px}' +
    '.cr-opt-card{display:flex;align-items:center;justify-content:space-between;gap:14px;padding:11px 14px;margin:10px 0;border-radius:12px;background:var(--surface-2);border:1px solid var(--border);cursor:pointer;transition:border-color .15s,background .15s}' +
    '.cr-opt-card:hover{border-color:var(--border-strong);background:var(--surface-hover)}' +
    '.cr-opt-card.hidden{display:none}' +
    '.cr-opt-card .switch-wrap{gap:0}' +
    '.opt-stack > .cr-opt-card{margin:0;border-radius:16px;padding:12px 16px}' +
    '.cr-actions{display:flex;align-items:center;gap:6px;flex-shrink:0}' +
    '.cr-cat-btn{height:30px;padding:0 10px;font-size:11px;border-radius:999px}' +
    '.cr-cat-btn.is-on{background:var(--ok-soft);border-color:var(--ok);color:var(--ok)}' +
    '.cr-msg{font-size:12px;margin-top:8px;min-height:0;color:var(--fg-muted)}' +
    '.cr-msg:empty{display:none;margin-top:0}' +
    '@media (max-width:740px){.cr-form-m3u{grid-template-columns:1fr 1fr}.cr-form-m3u #m3uNameInp,.cr-form-m3u #m3uUrlInp{grid-column:1/-1}}' +
    '.cr-msg.is-ok{color:var(--ok)}' +
    '.cr-msg.is-err{color:var(--danger)}' +
    '.bk-actions{display:flex;flex-wrap:wrap;gap:8px}' +
    '.bk-actions .btn{height:38px;padding:0 14px;font-size:12.5px}' +
    '.bk-actions .btn-reset{border-color:var(--border-strong);color:var(--fg-muted)}' +
    '.bk-actions .btn-reset:hover{border-color:var(--danger);color:var(--danger);background:var(--danger-soft)}' +
    '.btn-danger{background:var(--danger);color:#fff;border:0;box-shadow:none}' +
    '.btn-danger:hover{filter:brightness(1.08)}' +
    '.bk-paste{margin-top:10px;display:flex;flex-direction:column;gap:8px}' +
    '.bk-paste.hidden{display:none}' +
    '.bk-ta{width:100%;min-height:96px;padding:10px 12px;border-radius:12px;border:1px solid var(--border-strong);background:var(--code-bg);color:var(--fg);font-family:ui-monospace,Consolas,monospace;font-size:11.5px;resize:vertical;outline:none}' +
    '.trcat-chips{display:flex;flex-wrap:wrap;gap:8px;margin-top:4px}' +
    '.trcat-chips.hidden{display:none}' +
    '.trcat-chip{display:inline-flex;align-items:center;height:30px;padding:0 12px;border-radius:999px;font-size:12px;font-weight:500;cursor:pointer;user-select:none;background:var(--surface);border:1px solid var(--border);color:var(--fg-muted);transition:background .15s,border-color .15s,color .15s}' +
    '.trcat-chip:hover{border-color:var(--border-strong);color:var(--fg)}' +
    '.trcat-chip.is-on{background:var(--sel-chip);border-color:var(--border-sel);color:var(--fg);font-weight:600}' +
    '.tor-card{flex:0 0 auto;border:1px solid var(--border);border-radius:14px;background:var(--surface-2);overflow:hidden;transition:border-color .15s,background .15s}' +
    '.tor-card:hover,.tor-card.is-open{border-color:var(--border-strong)}' +
    '.tor-head{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 12px;cursor:pointer;user-select:none}' +
    '.tor-head-main{display:flex;align-items:center;gap:10px;min-width:0;flex:1;transition:opacity .15s}' +
    '.tor-card.is-off .tor-head-main{opacity:.5}' +
    '.tor-sw{gap:0;flex-shrink:0}' +
    '.tor-sw .switch-track{width:32px;height:18px}' +
    '.tor-sw .switch-thumb{width:12px;height:12px;top:3px;left:3px}' +
    '.tor-sw input:checked + .switch-track .switch-thumb{transform:translateX(14px)}' +
    'html[dir="rtl"] .tor-sw .switch-thumb{left:auto;right:3px}' +
    'html[dir="rtl"] .tor-sw input:checked + .switch-track .switch-thumb{transform:translateX(-14px)}' +
    '.tor-name{font-size:13.5px;font-weight:600;color:var(--fg);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
    '.tor-kind{font-size:10.5px;font-weight:600;padding:2px 8px;border-radius:999px;background:var(--surface-3);color:var(--fg-muted);border:1px solid var(--border);flex-shrink:0;line-height:1.3}' +
    '.tor-ov-pill{font-size:10.5px;font-weight:600;padding:2px 8px;border-radius:999px;background:rgba(249,115,22,.14);color:#fb923c;border:1px solid rgba(249,115,22,.32);flex-shrink:0;white-space:nowrap;line-height:1.3}' +
    '.tor-auto-pill{font-size:10.5px;font-weight:600;padding:2px 8px;border-radius:999px;background:rgba(66,165,245,.13);color:var(--info);border:1px solid rgba(66,165,245,.3);flex-shrink:0;white-space:nowrap;line-height:1.3}' +
    '.tor-def-pill{font-size:10.5px;font-weight:500;padding:2px 8px;border-radius:999px;background:var(--surface-3);color:var(--fg-muted);border:1px solid var(--border);flex-shrink:0;white-space:nowrap;line-height:1.3}' +
    '.tor-ov-btn{display:inline-flex;align-items:center;gap:5px;height:28px;padding:0 11px;border-radius:999px;border:1px solid var(--border);background:var(--surface);color:var(--fg-muted);font:inherit;font-size:12px;font-weight:600;cursor:pointer;flex-shrink:0;transition:background .15s,border-color .15s,color .15s}' +
    '.tor-ov-btn:hover{border-color:var(--border-strong);color:var(--fg);background:var(--surface-3)}' +
    '.tor-ov-btn.is-open,.tor-ov-btn.has-ov{background:var(--sel-chip);border-color:var(--border-sel);color:var(--fg)}' +
    '.tor-ov-btn svg{width:12px;height:12px;transition:transform .16s ease;flex-shrink:0}' +
    '.tor-ov-btn.is-open svg{transform:rotate(180deg)}' +
    '.tor-drawer{padding:10px 12px 12px;border-top:1px solid var(--border);background:var(--surface);display:flex;flex-direction:column;gap:9px}' +
    '.tor-drawer-top{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}' +
    '.tor-desc{font-size:12px;color:var(--fg-muted);line-height:1.45}' +
    '.tor-reset-btn{height:26px;padding:0 10px;border-radius:999px;border:1px solid rgba(249,115,22,.35);background:rgba(249,115,22,.1);color:#fb923c;font:inherit;font-size:11.5px;font-weight:600;cursor:pointer;flex-shrink:0;transition:background .15s}' +
    '.tor-reset-btn:hover{background:rgba(249,115,22,.2)}' +
    '.tor-fields{display:flex;flex-wrap:wrap;align-items:flex-end;gap:12px}' +
    '.tor-field{display:flex;flex-direction:column;gap:5px;min-width:0}' +
    '.tor-field-lbl{font-size:11.5px;font-weight:600;color:var(--fg-muted);white-space:nowrap}' +
    '.tor-num-inp{width:96px;height:34px;padding:0 10px;border-radius:10px;border:1px solid var(--border-strong);background:var(--surface-2);color:var(--fg);font:inherit;font-size:12.5px;font-weight:600;font-variant-numeric:tabular-nums;outline:none;transition:border-color .15s,background .15s;-moz-appearance:textfield}' +
    '.tor-num-inp::placeholder{color:var(--fg-muted);font-weight:500;opacity:.75}' +
    '.tor-num-inp:focus{background:var(--surface);border-color:var(--border-sel);box-shadow:0 0 0 3px var(--primary-ring)}' +
    '.tor-num-inp::-webkit-outer-spin-button,.tor-num-inp::-webkit-inner-spin-button{-webkit-appearance:none;margin:0}' +
    '.tor-sel{width:auto;min-width:116px;height:34px;padding:0 10px;border-radius:10px;border:1px solid var(--border-strong);background:var(--surface-2);color:var(--fg);font:inherit;font-size:12.5px;font-weight:500;cursor:pointer;outline:none;transition:border-color .15s,background .15s}' +
    '.tor-sel:focus{background:var(--surface);border-color:var(--border-sel);box-shadow:0 0 0 3px var(--primary-ring)}' +
    '#torGroups{max-height:240px;overflow-y:auto;overflow-x:hidden;padding-inline-end:6px;scrollbar-width:thin;scrollbar-color:var(--border-strong) transparent;-webkit-overflow-scrolling:touch;transition:max-height .18s ease}' +
    '#torGroups.has-open{max-height:480px}' +
    '.tor-txt-inp{width:140px;height:34px;padding:0 10px;border-radius:10px;border:1px solid var(--border-strong);background:var(--surface-2);color:var(--fg);font:inherit;font-size:12.5px;outline:none;transition:border-color .15s,background .15s}' +
    '.tor-txt-inp.is-wide{width:220px;max-width:100%}' +
    '.tor-txt-inp::placeholder{color:var(--fg-muted);opacity:.72}' +
    '.tor-txt-inp:focus{background:var(--surface);border-color:var(--border-sel);box-shadow:0 0 0 3px var(--primary-ring)}' +
    '.tor-sub{border:1px solid var(--border);border-radius:12px;background:var(--surface-2);overflow:hidden}' +
    '.tor-sub-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 11px;cursor:pointer;user-select:none;font-size:12px;font-weight:600;color:var(--fg);list-style:none}' +
    '.tor-sub-head::-webkit-details-marker{display:none}' +
    '.tor-sub-meta{font-size:11px;font-weight:600;color:var(--fg-muted)}' +
    '.tor-sub-body{padding:0 11px 11px;display:flex;flex-direction:column;gap:9px;border-top:1px solid var(--border);padding-top:9px}' +
    '.tor-sub-acts{display:flex;align-items:center;gap:6px}' +
    '#torGroups::-webkit-scrollbar{width:6px}' +
    '#torGroups::-webkit-scrollbar-track{background:rgba(128,128,128,.08);border-radius:999px}' +
    '#torGroups::-webkit-scrollbar-thumb{background:var(--border-strong);border-radius:999px}' +
    '#torGroups::-webkit-scrollbar-thumb:hover{background:var(--fg-muted)}' +
    '.tor-field .hui-select--compact .hui-select__trigger{min-width:124px;width:auto;height:34px;min-height:34px;padding:0 30px 0 12px;font-size:12.5px;border-radius:10px;background:var(--surface-2);border-color:var(--border-strong)}' +
    '.tor-field .hui-select--compact .hui-select__trigger:hover{background:var(--surface-3);border-color:var(--border-sel)}' +
    '.tor-quals-row{display:flex;flex-direction:column;gap:6px}' +
    '.tor-qchips{display:flex;flex-wrap:wrap;gap:6px}' +
    '.tor-qchip{display:inline-flex;align-items:center;justify-content:center;height:28px;padding:0 12px;border-radius:999px;border:1px solid var(--border);background:var(--surface-2);color:var(--fg-muted);font:inherit;font-size:12px;font-weight:500;cursor:pointer;user-select:none;transition:background .15s,border-color .15s,color .15s}' +
    '.tor-qchip:hover{border-color:var(--border-strong);color:var(--fg);background:var(--surface-3)}' +
    '.tor-qchip.is-on{background:var(--sel-chip);border-color:var(--border-sel);color:var(--fg);font-weight:600}' +
    '.tor-qchip.is-excl{background:var(--danger-soft);border-color:var(--danger);color:var(--danger);font-weight:600}' +
    'button:focus,a:focus,input:focus,select:focus,textarea:focus,[tabindex]:focus,.lang-item:focus-within,.qual-item:focus-within,.switch-wrap:focus-within,.trcat-chip:focus-within{outline:2.5px solid var(--fg);outline-offset:2px;box-shadow:0 0 0 5px rgba(255,255,255,.16)}' +
    'button:focus:not(:focus-visible),a:focus:not(:focus-visible),input:focus:not(:focus-visible),select:focus:not(:focus-visible),textarea:focus:not(:focus-visible),[tabindex]:focus:not(:focus-visible){outline:none;box-shadow:none}' +
    '.tv-remote-bar{display:none;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding:10px 14px;margin:0 0 12px;border-radius:14px;background:rgba(124,92,255,.14);border:1px solid rgba(124,92,255,.45);color:var(--fg);font-size:12.5px;line-height:1.45}' +
    '.tv-remote-bar.is-show{display:flex}' +
    '.tv-remote-bar strong{color:#fff}' +
    '.tv-remote-bar code{padding:2px 7px;border-radius:7px;background:rgba(0,0,0,.35);border:1px solid var(--border);font-size:11.5px;color:#e0e7ff;word-break:break-all}' +
    '.inst-actions #stremioBtn:not(.hidden){grid-column:1/-1}' +
    '.inst-card .status{color:var(--ok)}' +
    '.lan-box{display:flex;flex-direction:column;gap:8px;padding:9px 12px;border-radius:14px;background:var(--surface-2);border:1px solid var(--border);min-width:0;transition:border-color .15s}' +
    '.lan-box.is-on{border-color:rgba(102,187,106,.55);border-color:color-mix(in srgb,var(--ok) 48%,var(--border))}' +
    '.lan-head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:nowrap}' +
    '.lan-switch{display:inline-flex;align-items:center;gap:7px;cursor:pointer;user-select:none;font-size:12.5px;font-weight:600;color:var(--fg);min-width:0;flex:1}' +
    '.lan-box:not(.is-on) .lan-hint:not(.is-err),.lan-box:not(.is-on) .lan-badge{display:none}' +
    '.lan-switch .switch-track{width:32px;height:18px}' +
    '.lan-switch .switch-thumb{width:12px;height:12px;top:2px;left:2px}' +
    '.lan-switch input:checked + .switch-track .switch-thumb{transform:translateX(14px)}' +
    'html[dir="rtl"] .lan-switch .switch-thumb{left:auto;right:2px}' +
    'html[dir="rtl"] .lan-switch input:checked + .switch-track .switch-thumb{transform:translateX(-14px)}' +
    '.lan-ico{color:var(--fg-2);flex-shrink:0}' +
    '.lan-box.is-on .lan-ico{color:var(--ok)}' +
    '.lan-head-right{display:inline-flex;align-items:center;gap:6px;flex-shrink:0}' +
    '.lan-badge{display:inline-flex;align-items:center;gap:5px;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:600;background:var(--surface);border:1px solid var(--border);color:var(--fg-muted);white-space:nowrap}' +
    '.lan-badge.is-on{color:var(--ok);border-color:color-mix(in srgb,var(--ok) 45%,var(--border))}' +
    '.lan-refresh{width:24px;height:24px;padding:0;border-radius:999px;border:1px solid var(--border);background:var(--surface);color:var(--fg-muted);display:inline-flex;align-items:center;justify-content:center;cursor:pointer;transition:color .12s,border-color .12s,background .12s}' +
    '.lan-refresh:hover{color:var(--fg);border-color:var(--border-sel);background:var(--surface-3)}' +
    '.lan-details{display:flex;flex-direction:column;gap:8px}' +
    '.lan-ips{display:flex;flex-wrap:wrap;gap:6px}' +
    '.lan-ip-chip{display:inline-flex;align-items:center;gap:5px;padding:4px 9px;border-radius:999px;border:1px solid var(--border-strong);background:var(--surface);color:var(--fg);font-size:11px;font-weight:600;cursor:pointer;font-family:inherit;transition:background .12s,border-color .12s,color .12s;max-width:100%}' +
    '.lan-ip-chip code{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:11px;font-weight:700}' +
    '.lan-ip-chip .lan-iface{color:var(--fg-muted);font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:110px}' +
    '.lan-ip-chip:hover{background:var(--surface-3);border-color:var(--border-sel)}' +
    '.lan-ip-chip.is-active{background:var(--primary);border-color:var(--primary);color:var(--primary-fg)}' +
    '.lan-ip-chip.is-active .lan-iface{color:color-mix(in srgb,var(--primary-fg) 80%,transparent)}' +
    '.lan-hint{margin:0;font-size:11.5px;line-height:1.4;color:var(--fg-muted)}' +
    '.lan-hint.is-err{color:#f31260}' +
    '.don-card{background:var(--surface);border:1px solid var(--border);border-radius:var(--r-card);padding:18px;gap:12px;box-shadow:none}' +
    '.don-title{color:var(--fg);font-size:16px;font-weight:600}' +
    '.don-desc{color:var(--fg-muted)}' +
    '.don-status{background:var(--sel-chip);border-color:var(--border);color:var(--fg);border-radius:999px}' +
    '.don-card .don-row{border-radius:16px}' +
    '.don-bmc{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 15px;border-radius:16px;text-decoration:none;background:linear-gradient(135deg,#ffdd00 0%,#facc15 100%);border:1px solid rgba(254,240,138,.55);color:#18181b;transition:transform .12s,filter .15s}' +
    '.don-bmc:hover{transform:translateY(-1px);filter:brightness(1.04)}' +
    '.don-bmc-left{display:flex;align-items:center;gap:11px;min-width:0}' +
    '.don-bmc-ico{display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;color:#18181b}' +
    '.don-bmc-txt{display:flex;flex-direction:column;gap:1px;min-width:0}' +
    '.don-bmc-name{font-size:13.5px;font-weight:700;color:#18181b;line-height:1.2}' +
    '.don-bmc-sub{font-size:11px;color:rgba(24,24,27,.72);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
    '.don-bmc-arr{flex-shrink:0;opacity:.75;color:#18181b}' +
    '.don-card .don-row.is-xlayer{background:#3f3f46;border:1px solid #52525b;color:#fafafa}' +
    '.don-card .don-row.is-arbitrum{background:#1b4d89;border:1px solid #28a0f0;color:#ffffff}' +
    '.don-card .don-row.is-xlayer .don-net-lbl,.don-card .don-row.is-xlayer .don-net-ico,.don-card .don-row.is-arbitrum .don-net-lbl,.don-card .don-row.is-arbitrum .don-net-ico{color:#ffffff}' +
    '.don-card .don-copy{border-radius:999px;color:#ffffff}' +
    '.don-card .don-row.is-xlayer .don-copy{background:#52525b;border:1px solid rgba(255,255,255,.16)}' +
    '.don-card .don-row.is-xlayer .don-copy:hover{background:#71717a}' +
    '.don-card .don-row.is-arbitrum .don-copy{background:#28a0f0;border:1px solid rgba(255,255,255,.22)}' +
    '.don-card .don-row.is-arbitrum .don-copy:hover{background:#38bdf8}' +
    '.don-card .don-copy.is-done{background:#16a34a!important;color:#ffffff!important;border-color:#22c55e!important}' +
    '.don-card .don-row.is-xlayer .don-addr{background:#18181b;border:1px solid #52525b;color:#f4f4f5;border-radius:12px}' +
    '.don-card .don-row.is-arbitrum .don-addr{background:#0d223d;border:1px solid #28a0f0;color:#e0f2fe;border-radius:12px}' +
    '.col-side .don-card{margin-top:0}' +
    '.modal-backdrop{background:rgba(0,0,0,.56)}' +
    '.modal-card{border-radius:24px;border-color:var(--border)}' +
    '.modal-head,.modal-foot{background:transparent}' +
    '.modal-close{border-radius:12px}' +
    '.modal-ico{color:var(--fg-2)}' +
    '@media (min-width:1240px){' +
    '.layout{grid-template-columns:minmax(0,1fr) 340px}' +
    '.col-side{display:flex}' +
    '.nav-inst{display:none}' +
    '.app[data-pane="kurulum"] .col-main{display:flex}' +
    '}' +
    '@media (max-width:1239px){' +
    '.app:not([data-pane="kurulum"]) .hdr-install{display:inline-flex}' +
    '.col-side{position:static}' +
    '}' +
    '@media (max-width:899px){' +
    '.topnav-in{flex-direction:column;align-items:stretch;gap:10px;padding:10px 14px}' +
    '.topnav-nav{width:100%;justify-content:flex-start;padding:4px;overflow-x:auto;scrollbar-width:none;-webkit-overflow-scrolling:touch}' +
    '.nav-item{flex:1 1 auto;justify-content:center;height:36px;padding:0 11px;font-size:12.5px;gap:6px;border-radius:11px}' +
    '.nav-ico,.nav-ico svg{width:16px;height:16px}' +
    '.shell{padding:14px 14px 48px}' +
    '.hdr{justify-content:space-between;margin-bottom:14px}' +
    '.pane-title{font-size:24px;line-height:30px}' +
    '}' +
    '@media (max-width:640px){' +
    '.topnav-in{padding:8px 12px;gap:8px}' +
    '.topnav-brand{flex-wrap:nowrap;min-width:0;width:100%;gap:8px;overflow-x:auto;scrollbar-width:none;-webkit-overflow-scrolling:touch}' +
    '.topnav-brand::-webkit-scrollbar{display:none}' +
    '.topnav-brand>*{flex-shrink:0}' +
    '.topnav-brand .brand-logo{width:30px;height:30px;border-radius:10px}' +
    '.side-name{font-size:15.5px}' +
    '.topnav-brand .hdr-github,.topnav-brand .hdr-discord,.topnav-brand .hdr-telegram{width:auto;height:auto}' +
    '.topnav-brand .hdr-github svg,.topnav-brand .hdr-discord svg{width:20px;height:20px}' +
    '.topnav-brand .hdr-telegram svg{width:19px;height:19px}' +
    '.apk-ctrls{gap:4px}' +
    '.apk-pill{height:26px;padding:0 8px;font-size:11px;gap:4px}' +
    '.shell{padding:10px 12px 44px;max-width:100%;overflow-x:hidden;overflow-x:clip}' +
    '.layout,.col-main,.col-side,.pane,.panel,.panel-body{min-width:0;max-width:100%}' +
    '.hdr{gap:0;padding-bottom:0;margin-bottom:10px}' +
    '.pane-title{display:none}' +
    '.hdr-right{margin-inline-start:0;width:100%;flex-direction:row;align-items:center;flex-wrap:nowrap;gap:6px}' +
    '.hdr-right:has(.upd-bar.is-busy,.upd-bar.is-avail,.upd-bar.is-err){flex-wrap:wrap}' +
    '.upd-bar{width:auto;flex:0 0 auto;padding:0 8px 0 10px;min-height:34px;height:34px;border-radius:11px}' +
    '.upd-bar.is-busy,.upd-bar.is-avail,.upd-bar.is-err{width:100%;height:auto;padding:6px 10px}' +
    '.upd-top{flex-direction:row;align-items:center;justify-content:space-between;flex-wrap:nowrap;gap:5px}' +
    '.upd-msg{white-space:nowrap;font-size:11.5px}' +
    '.upd-act{width:auto;gap:4px;flex-wrap:nowrap}' +
    '.upd-btn{min-height:26px;height:26px;padding:0 10px;flex:0 0 auto;font-size:11px}' +
    '.hdr-ctrls{flex:1 1 auto;min-width:0;width:auto;flex-wrap:nowrap;align-items:center;gap:6px}' +
    '.ui-lang-wrap{flex:1 1 auto;min-width:0}' +
    '.ui-lang-sel{height:34px;font-size:12.5px}' +
    '.hui-select--compact .hui-select__trigger{min-width:0;max-width:100%;width:100%;height:34px;min-height:34px;padding:0 10px;font-size:12px;border-radius:11px}' +
    '.hdr-install{width:34px;height:34px;padding:0;justify-content:center;border-radius:11px;flex-shrink:0}' +
    '.hdr-install span{display:none}' +
    '.hdr-install svg{width:16px;height:16px}' +
    '.hdr-ctrls .icon-btn{width:34px;height:34px;padding:0;border-radius:11px;flex-shrink:0}' +
    '.hdr-ctrls .icon-btn svg{width:18px;height:18px}' +
    '.panel{border-radius:20px}' +
    '.panel-head{padding:14px 16px}' +
    '.panel-body{padding:14px 16px}' +
    '.inst-card,.don-card{border-radius:20px;padding:16px}' +
    '}' +
    '@media (max-width:420px){' +
    '.nav-item{padding:0 9px;font-size:11.5px;gap:5px}' +
    '.nav-ico,.nav-ico svg{width:15px;height:15px}' +
    '}' +
    '@media (prefers-reduced-motion:reduce){' +
    'html{scroll-behavior:auto}' +
    '.pane.is-active{animation:none}' +
    '.nav-item,.nav-ico{transition:none}' +
    '}' +
    '@supports not (inset:0){' +
    '.hdr>*+*,.hdr-right>*+*,.hdr-ctrls>*+*,.brand-row>*+*,.topnav-in>*+*,.topnav-nav>*+*,.panel-head>*+*,.panel-actions>*+*,.lang-toolbar>*+*,.cr-form>*+*,.bk-actions>*+*,.upd-top>*+*,.upd-act>*+*,.trcat-chips>*+*,.sort-list>*+*,.hub-order-list>*+*,.preview-chips>*+*,.modal-actions>*+*,.seg>*+*{margin-left:8px}' +
    '.col-main>*+*,.col-side>*+*,.inst-card>*+*,.repo-groups>*+*,.cr-list>*+*{margin-top:10px}' +
    '}' +
    '</style></head><body><div class="app">' +
    '<div class="topnav">' +
    '<div class="topnav-in">' +
    '<div class="topnav-brand"><a class="topnav-home" href="#genel"><img class="brand-logo" src="/brand-icon.jpg" alt="Lanettirr" width="36" height="36" /><span class="side-name">Lanettirr</span></a><span class="topnav-social"><a class="hdr-github" href="https://github.com/0mamiis/lanettirr" target="_blank" rel="noopener noreferrer" aria-label="GitHub" title="GitHub"><svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0 1 12 6.844a9.59 9.59 0 0 1 2.504.337c1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.02 10.02 0 0 0 22 12.017C22 6.484 17.522 2 12 2z"/></svg></a><a class="hdr-discord" href="https://discord.gg/FSAVeeGHe" target="_blank" rel="noopener noreferrer" aria-label="Discord" title="Discord"><svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994a.076.076 0 0 0-.041-.106 13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.028zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z"/></svg></a><a class="hdr-telegram" href="https://t.me/+Aa-AmCLUCIo0ZDNk" target="_blank" rel="noopener noreferrer" aria-label="Telegram" title="Telegram"><svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z"/></svg></a></span><div class="apk-ctrls" id="apkCtrls"><span class="apk-pill apk-pill-stat" id="apkStatPill"><span class="apk-dot"></span><span id="apkStatTxt">5/5</span></span><button type="button" class="apk-pill apk-pill-warn hidden" id="apkBatBtn" data-i18n="apkBatBtn">' + esc(tr('apkBatBtn')) + '</button><button type="button" class="apk-pill" id="apkLogBtn" data-i18n="apkLogBtn">' + esc(tr('apkLogBtn')) + '</button><button type="button" class="apk-pill apk-pill-stop" id="apkStopBtn" data-i18n="apkStopBtn">' + esc(tr('apkStopBtn')) + '</button></div></div>' +
    '<nav class="topnav-nav" id="secNav" data-i18n-aria="navMenu" aria-label="' + esc(tr('navMenu')) + '">' +
    '<a class="nav-item is-active" href="#genel" data-pane="genel" aria-current="page"><span class="nav-ico" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9c-2.5-2.7-3.8-5.7-3.8-9S9.5 5.7 12 3z"/></svg></span><span class="nav-label" data-i18n="navGeneral">' + esc(tr('navGeneral')) + '</span></a>' +
    '<a class="nav-item" href="#kaynaklar" data-pane="kaynaklar"><span class="nav-ico" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3 3 8l9 5 9-5-9-5z"/><path d="m3 13 9 5 9-5"/></svg></span><span class="nav-label" data-i18n="navSources">' + esc(tr('navSources')) + '</span></a>' +
    '<a class="nav-item" href="#siralama" data-pane="siralama"><span class="nav-ico" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/></svg></span><span class="nav-label" data-i18n="navSort">' + esc(tr('navSort')) + '</span></a>' +
    '<a class="nav-item" href="#gelismis" data-pane="gelismis"><span class="nav-ico" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3.2"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1"/></svg></span><span class="nav-label" data-i18n="navAdvanced">' + esc(tr('navAdvanced')) + '</span></a>' +
    '<a class="nav-item" href="#destek" data-pane="destek"><span class="nav-ico" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l7 3v6c0 4.5-3 7.8-7 9-4-1.2-7-4.5-7-9V6l7-3z"/><path d="m9.5 12 1.8 1.8 3.4-3.6"/></svg></span><span class="nav-label" data-i18n="navHelp">' + esc(tr('navHelp')) + '</span></a>' +
    '<a class="nav-item nav-inst" href="#kurulum" data-pane="kurulum"><span class="nav-ico" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19h14"/></svg></span><span class="nav-label" data-i18n="navInstall">' + esc(tr('navInstall')) + '</span></a>' +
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
      '<div class="brand">' +
        '<div class="brand-row">' +
          '<img class="brand-logo" src="/brand-icon.jpg" alt="Lanettirr" width="34" height="34" />' +
          '<h1>Lanettirr</h1>' +
          '<a class="hdr-discord" href="https://discord.gg/FSAVeeGHe" target="_blank" rel="noopener noreferrer" aria-label="Discord" title="Discord">' +
            '<svg viewBox="0 0 24 24" width="30" height="30" fill="currentColor" aria-hidden="true"><path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994a.076.076 0 0 0-.041-.106 13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.028zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z"/></svg>' +
          '</a>' +
          '<a class="hdr-telegram" href="https://t.me/+Aa-AmCLUCIo0ZDNk" target="_blank" rel="noopener noreferrer" aria-label="Telegram" title="Telegram">' +
            '<svg viewBox="0 0 24 24" width="26" height="26" fill="currentColor" aria-hidden="true"><path d="M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z"/></svg>' +
          '</a>' +
        '</div>' +
      '</div>' +
      '<h2 class="pane-title" id="activePaneTitle" data-i18n="navGeneral">' + esc(tr('navGeneral')) + '</h2>' +
      '<div class="hdr-right">' +
        '<div class="upd-bar" id="updBar">' +
          '<div class="upd-top">' +
            '<div class="upd-left"><span class="upd-dot"></span><span class="upd-msg" id="updMsg">' + esc(tr('updChecking')) + '</span></div>' +
            '<div class="upd-act">' +
              '<span class="upd-pct hidden" id="updPct">0%</span>' +
              '<label class="upd-auto" id="updAutoWrap"><input class="sr" type="checkbox" id="updAutoToggle" checked /><span class="switch-track"><span class="switch-thumb"></span></span><span data-i18n="updAutoLabel">' + esc(tr('updAutoLabel')) + '</span></label>' +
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
          '<button type="button" class="icon-btn" id="themeBtn" aria-label="Theme" title="Theme"></button>' +
        '</div>' +
      '</div>' +
    '</header>' +
    '<div class="layout">' +
      '<div class="col-main">' +
        '<div class="pane is-active" id="pane-genel" data-pane="genel">' +
        '<section class="panel" id="sec-langs">' +
          '<div class="panel-head">' +
            '<div class="panel-title-wrap">' +
              '<svg class="panel-ico" aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="none"><g fill="none"><path fill="url(#fcLangG2)" d="M12 22c5.523 0 10-4.477 10-10S17.523 2 12 2S2 6.477 2 12s4.477 10 10 10"/><path fill="url(#fcLangG1)" fill-rule="evenodd" d="M9.115 2.422a9.6 9.6 0 0 0-.85 1.704c-.48 1.23-.838 2.723-1.049 4.374H2.63q-.271.725-.43 1.5h4.87a29 29 0 0 0 .088 5h-4.7q.246.78.61 1.5h4.297c.215 1.255.52 2.397.9 3.374c.246.63.53 1.205.85 1.704A10 10 0 0 0 12 22a10 10 0 0 0 2.885-.422a9.6 9.6 0 0 0 .85-1.704c.38-.977.685-2.119.9-3.374h4.298q.364-.72.61-1.5h-4.7a29 29 0 0 0 .088-5h4.87a10 10 0 0 0-.43-1.5h-4.587c-.21-1.651-.57-3.144-1.05-4.374a9.6 9.6 0 0 0-.849-1.704A10 10 0 0 0 12 2a10 10 0 0 0-2.885.422M8.73 8.5c.2-1.47.522-2.774.934-3.829c.36-.92.77-1.612 1.194-2.062C11.278 2.163 11.663 2 12 2s.723.163 1.143.609c.423.45.835 1.142 1.194 2.062c.412 1.055.734 2.36.934 3.829zM12 22c.338 0 .723-.163 1.143-.609c.423-.45.835-1.142 1.194-2.062c.316-.81.58-1.765.775-2.829H8.888c.196 1.064.46 2.02.775 2.829c.36.92.77 1.612 1.194 2.062c.42.446.805.609 1.143.609M8.5 12c0 1.048.058 2.055.166 3h6.668a27 27 0 0 0 .094-5H8.573a27 27 0 0 0-.073 2" clip-rule="evenodd"/><defs><radialGradient id="fcLangG1" cx="0" cy="0" r="1" gradientTransform="rotate(224.662 12.654 4.738)scale(16.0089 16.0078)" gradientUnits="userSpaceOnUse"><stop stop-color="#25a2f0"/><stop offset=".974" stop-color="#3bd5ff"/></radialGradient><linearGradient id="fcLangG2" x1="6.444" x2="20.889" y1="5.333" y2="18.667" gradientUnits="userSpaceOnUse"><stop stop-color="#29c3ff"/><stop offset="1" stop-color="#2052cb"/></linearGradient></defs></g></svg>' +
              '<span class="panel-title" data-i18n="secLangs">' + esc(tr('secLangs')) + '</span>' +
            '</div>' +
            '<div class="panel-actions">' +
              '<span class="count" id="selCount"></span>' +
              '<button class="link-btn" id="presetTrEn" type="button">EN + TR</button>' +
              '<button class="link-btn" id="presetAllLangs" type="button"><svg aria-hidden="true" viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="#34d399" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polyline points="2.5,8.2 6,11.6 13.5,4"/></svg><span data-i18n="qAll">' + esc(tr('qAll')) + '</span></button>' +
              '<button class="link-btn" id="clearBtn" type="button" data-i18n="clear">' + esc(tr('clear')) + '</button>' +
            '</div>' +
          '</div>' +
          '<div class="panel-body">' +
            '<div class="lang-toolbar">' +
              '<div class="search-wrap">' +
                '<span class="search-ico" aria-hidden="true"><svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><circle cx="7" cy="7" r="4.8"/><path d="M10.8 10.8L14 14"/></svg></span>' +
                '<input type="text" class="search-inp" id="langSearch" placeholder="' + esc(trf('srcSearchPh', { name: tr('secLangs') })) + '" />' +
                '<button type="button" class="search-clr hidden" id="langSearchClear" data-i18n-aria="clear" aria-label="' + esc(tr('clear')) + '">×</button>' +
              '</div>' +
              '<button type="button" class="link-btn" id="langOnlySel">✓</button>' +
            '</div>' +
            '<div class="lang-grid" id="langs">' + cards + '</div>' +
          '</div>' +
        '</section>' +
        '<section class="panel" id="sec-quals">' +
          '<div class="panel-head">' +
            '<div class="panel-title-wrap">' +
              '<svg class="panel-ico" aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="none"><path fill="url(#qualIcoG1)" d="m11 12 8.255-5.704c1.161-.802 2.745.03 2.745 1.44v8.528c0 1.41-1.584 2.242-2.745 1.44z"/><path fill="url(#qualIcoG2)" fill-opacity=".75" d="m11 12 8.255-5.704c1.161-.802 2.745.03 2.745 1.44v8.528c0 1.41-1.584 2.242-2.745 1.44z"/><path fill="url(#qualIcoG3)" d="M2 8.25A3.25 3.25 0 0 1 5.25 5h6.5A3.25 3.25 0 0 1 15 8.25v7.5A3.25 3.25 0 0 1 11.75 19h-6.5A3.25 3.25 0 0 1 2 15.75z"/><path fill="url(#qualIcoG4)" d="M4 15a2 2 0 0 1 2-2h5a2 2 0 1 1 0 4H6a2 2 0 0 1-2-2" opacity=".5"/><path fill="#babaff" d="M6 14a1 1 0 1 0 0 2h2a1 1 0 1 0 0-2zm5 2a1 1 0 1 0 0-2 1 1 0 0 0 0 2"/><defs><radialGradient id="qualIcoG1" cx="0" cy="0" r="1" gradientTransform="matrix(5 18.50003 -31.06105 8.39487 17 3)" gradientUnits="userSpaceOnUse"><stop offset=".081" stop-color="#f08af4"/><stop offset=".394" stop-color="#9c6cfe"/><stop offset="1" stop-color="#4e44db"/></radialGradient><radialGradient id="qualIcoG3" cx="0" cy="0" r="1" gradientTransform="rotate(44.73 -6.966 2.35) scale(21.0535 44.2355)" gradientUnits="userSpaceOnUse"><stop stop-color="#f08af4"/><stop offset=".341" stop-color="#9c6cfe"/><stop offset="1" stop-color="#4e44db"/></radialGradient><linearGradient id="qualIcoG2" x1="14.056" x2="21.993" y1="12" y2="11.767" gradientUnits="userSpaceOnUse"><stop stop-color="#312a9a"/><stop offset="1" stop-color="#312a9a" stop-opacity="0"/></linearGradient><linearGradient id="qualIcoG4" x1="3.796" x2="5.154" y1="13" y2="18.344" gradientUnits="userSpaceOnUse"><stop stop-color="#3b148a"/><stop offset="1" stop-color="#4b20a0"/></linearGradient></defs></svg>' +
              '<span class="panel-title" data-i18n="secQuals">' + esc(tr('secQuals')) + '</span>' +
            '</div>' +
            '<div class="panel-actions">' +
              '<span class="count" id="qualCount"></span>' +
              '<button class="link-btn" id="qAll" type="button"><svg aria-hidden="true" viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="#34d399" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polyline points="2.5,8.2 6,11.6 13.5,4"/></svg><span data-i18n="qAll">' + esc(tr('qAll')) + '</span></button>' +
              '<button class="link-btn" id="qNo4k" type="button"><svg aria-hidden="true" viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="#f59e0b" stroke-width="1.8" stroke-linecap="round"><circle cx="8" cy="8" r="5.5"/><path d="M4.2 4.2l7.6 7.6"/></svg><span data-i18n="qNo4k">' + esc(tr('qNo4k')) + '</span></button>' +
              '<button class="link-btn" id="q1080" type="button"><svg aria-hidden="true" viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="#38bdf8" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M8 12.5V3.5"/><polyline points="4.5,7 8,3.5 11.5,7"/></svg><span>1080p+</span></button>' +
            '</div>' +
          '</div>' +
          '<div class="panel-body"><div class="qual-grid" id="quals">' + qualCards + '</div></div>' +
        '</section>' +
        '<section class="panel" id="sec-livetv-cat">' +
          '<div class="panel-head">' +
            '<div class="panel-title-wrap">' +
              '<svg class="panel-ico" aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="none"><rect x="2" y="4" width="20" height="14" rx="3" fill="url(#fcLtvCatG1)"/><path d="M8.5 20.5h7M12 18v2.5" stroke="#64748b" stroke-width="2" stroke-linecap="round"/><path d="M10 8.5l5 2.5-5 2.5z" fill="#fff"/><defs><linearGradient id="fcLtvCatG1" x1="3" x2="21" y1="4" y2="18" gradientUnits="userSpaceOnUse"><stop stop-color="#38bdf8"/><stop offset="1" stop-color="#6366f1"/></linearGradient></defs></svg>' +
              '<span class="panel-title" data-i18n="secLiveTvCat">' + esc(tr('secLiveTvCat')) + '</span>' +
            '</div>' +
          '</div>' +
          '<div class="panel-body opt-stack">' +
            '<div class="mix-group">' +
              '<div class="mix-row-col">' +
                '<label class="mix-row-top" for="mixOnQuick" style="cursor:pointer">' +
                  '<div class="mix-info">' +
                    '<span class="lim-title" data-i18n="secMix">' + esc(tr('secMix')) + '</span>' +
                    '<span class="lim-hint" data-i18n="mixEnableHint">' + esc(tr('mixEnableHint')) + '</span>' +
                  '</div>' +
                  '<span class="mix-ctrl"><span class="switch-wrap"><input class="sr" type="checkbox" id="mixOnQuick" ' + mixOn + ' /><span class="switch-track"><span class="switch-thumb"></span></span></span></span>' +
                '</label>' +
              '</div>' +
              '<div class="mix-row-col" style="border-top:0">' +
                '<label class="mix-row-top" for="liveTvOn" style="cursor:pointer">' +
                  '<div class="mix-info">' +
                    '<span class="lim-title" data-i18n="liveTvTitle">' + esc(tr('liveTvTitle')) + '</span>' +
                    '<span class="lim-hint" data-i18n="liveTvHint">' + esc(tr('liveTvHint')) + '</span>' +
                  '</div>' +
                  '<span class="mix-ctrl"><span class="switch-wrap"><input class="sr" type="checkbox" id="liveTvOn" ' + liveTvOn + ' /><span class="switch-track"><span class="switch-thumb"></span></span></span></span>' +
                '</label>' +
                '<div class="trcat-chips' + (liveTvOn ? '' : ' hidden') + '" id="ltvCatChips">' + ltvCatChipsHtml + '</div>' +
              '</div>' +
              '<div class="mix-row-col">' +
                '<label class="mix-row-top" for="ktOn" style="cursor:pointer">' +
                  '<div class="mix-info">' +
                    '<span class="lim-title" data-i18n="ktTitle">' + esc(tr('ktTitle')) + '</span>' +
                    '<span class="lim-hint" data-i18n="ktHint">' + esc(tr('ktHint')) + '</span>' +
                  '</div>' +
                  '<span class="mix-ctrl"><span class="switch-wrap"><input class="sr" type="checkbox" id="ktOn" ' + ktOn + ' /><span class="switch-track"><span class="switch-thumb"></span></span></span></span>' +
                '</label>' +
                '<div class="trcat-chips' + (ktOn ? '' : ' hidden') + '" id="ktPlatChips">' + ktPlatChipsHtml + '</div>' +
              '</div>' +
              '<div class="mix-row-col">' +
                '<label class="mix-row-top" for="trCatOn" style="cursor:pointer">' +
                  '<div class="mix-info">' +
                    '<span class="lim-title" data-i18n="catTitle">' + esc(tr('catTitle')) + '</span>' +
                    '<span class="lim-hint" data-i18n="catHint">' + esc(tr('catHint')) + '</span>' +
                  '</div>' +
                  '<span class="mix-ctrl"><span class="switch-wrap"><input class="sr" type="checkbox" id="trCatOn" ' + trCatOn + ' /><span class="switch-track"><span class="switch-thumb"></span></span></span></span>' +
                '</label>' +
                '<div class="opt-stack' + (trCatOn ? '' : ' hidden') + '" id="trCatChips" style="margin-top:8px;gap:10px">' +
                  '<div class="trcat-chips" style="margin-top:0">' + trCatChipsHtml + '</div>' +
                  '<div class="mix-row" style="padding:8px 0 0;border-top:1px solid var(--border)">' +
                    '<div class="mix-info">' +
                      '<span class="lim-title" data-i18n="catLangModeTitle">' + esc(tr('catLangModeTitle')) + '</span>' +
                      '<span class="lim-hint" id="catLangModeHint" data-i18n="' + (trCatLangModeInit === 'all' ? 'catLangAllHint' : 'catLangSingleHint') + '">' + esc(tr(trCatLangModeInit === 'all' ? 'catLangAllHint' : 'catLangSingleHint')) + '</span>' +
                    '</div>' +
                    '<div class="seg" role="group">' +
                      '<button type="button" data-trcatlang="single" class="' + (trCatLangModeInit === 'single' ? 'is-active' : '') + '" data-i18n="catLangSingle">' + esc(tr('catLangSingle')) + '</button>' +
                      '<button type="button" data-trcatlang="all" class="' + (trCatLangModeInit === 'all' ? 'is-active' : '') + '" data-i18n="catLangAll">' + esc(tr('catLangAll')) + '</button>' +
                    '</div>' +
                  '</div>' +
                  '<div class="mix-row" style="padding:8px 0 0;border-top:1px solid var(--border)">' +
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
              '</div>' +
              '<div class="mix-row-col">' +
                '<label class="mix-row-top" for="torOn" style="cursor:pointer">' +
                  '<div class="mix-info">' +
                    '<span class="lim-title" data-i18n="torTitle">' + esc(tr('torTitle')) + '</span>' +
                    '<span class="lim-hint" data-i18n="torHint">' + esc(tr('torHint')) + '</span>' +
                  '</div>' +
                  '<span class="mix-ctrl"><span class="switch-wrap"><input class="sr" type="checkbox" id="torOn" ' + torOn + ' /><span class="switch-track"><span class="switch-thumb"></span></span></span></span>' +
                '</label>' +
                '<div class="opt-stack' + (torOn ? '' : ' hidden') + '" id="torSettingsBox" style="margin-top:8px;gap:10px">' +
                  '<div class="mix-row" style="padding:0;border:0">' +
                    '<div class="mix-info">' +
                      '<span class="lim-title" data-i18n="torModeTitle">' + esc(tr('torModeTitle')) + '</span>' +
                      '<span class="lim-hint" id="torModeHint" data-i18n="' + (torModeInit === 'inline' ? 'torModeInlineHint' : 'torModeHubHint') + '">' + esc(tr(torModeInit === 'inline' ? 'torModeInlineHint' : 'torModeHubHint')) + '</span>' +
                    '</div>' +
                    '<div class="seg" role="group">' +
                      '<button type="button" data-tormode="hub" class="' + (torModeInit === 'hub' ? 'is-active' : '') + '" data-i18n="torModeHub">' + esc(tr('torModeHub')) + '</button>' +
                      '<button type="button" data-tormode="inline" class="' + (torModeInit === 'inline' ? 'is-active' : '') + '" data-i18n="torModeInline">' + esc(tr('torModeInline')) + '</button>' +
                    '</div>' +
                  '</div>' +
                '</div>' +
              '</div>' +
            '</div>' +
          '</div>' +
        '</section>' +
        '</div>' +
        '<div class="pane" id="pane-kaynaklar" data-pane="kaynaklar">' +
        '<section class="panel" id="reposPanel">' +
          '<div class="panel-head">' +
            '<div class="panel-title-wrap">' +
              '<svg class="panel-ico" aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="none"><g fill="none"><path fill="url(#fcRepoG1)" d="M3 5.25A2.25 2.25 0 0 1 5.25 3h5a2.25 2.25 0 0 1 2.25 2.25V11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/><path fill="url(#fcRepoG2)" d="M18.75 11.5A2.25 2.25 0 0 1 21 13.75v5A2.25 2.25 0 0 1 18.75 21H13a1 1 0 0 1-1-1v-7.5a1 1 0 0 1 1-1z"/><path fill="url(#fcRepoG3)" d="M12.5 20a1 1 0 0 1-1 1H5.25A2.25 2.25 0 0 1 3 18.75V12.5a1 1 0 0 1 1-1h7.5a1 1 0 0 1 1 1z"/><path fill="url(#fcRepoG4)" d="M15.41 2.159a2.25 2.25 0 0 1 3.182 0l3.252 3.251a2.25 2.25 0 0 1 0 3.182l-3.252 3.252a2.25 2.25 0 0 1-3.182 0l-3.25-3.252a2.25 2.25 0 0 1 0-3.182z"/><defs><linearGradient id="fcRepoG1" x1="3" x2="11.987" y1="3" y2="12.486" gradientUnits="userSpaceOnUse"><stop stop-color="#b9c0c7"/><stop offset="1" stop-color="#889096"/></linearGradient><linearGradient id="fcRepoG2" x1="21" x2="12.191" y1="20.321" y2="11.976" gradientUnits="userSpaceOnUse"><stop stop-color="#63686e"/><stop offset="1" stop-color="#889096"/></linearGradient><linearGradient id="fcRepoG3" x1="3" x2="12.5" y1="11.5" y2="17.607" gradientUnits="userSpaceOnUse"><stop stop-color="#55595e"/><stop offset="1" stop-color="#383b3d"/></linearGradient><linearGradient id="fcRepoG4" x1="20.565" x2="14.385" y1="10.002" y2="2.38" gradientUnits="userSpaceOnUse"><stop stop-color="#2764e7"/><stop offset="1" stop-color="#36dff1"/></linearGradient></defs></g></svg>' +
              '<span class="panel-title" data-i18n="secRepos">' + esc(tr('secRepos')) + '</span>' +
            '</div>' +
            '<div class="panel-actions">' +
              '<span class="count" id="repoCount"></span>' +
              '<button class="link-btn" id="reposAllOn" type="button" data-i18n="allOn">' + esc(tr('allOn')) + '</button>' +
              '<button class="link-btn" id="reposAllOff" type="button" data-i18n="allOff">' + esc(tr('allOff')) + '</button>' +
            '</div>' +
          '</div>' +
          '<div class="panel-body"><div class="repo-groups" id="repoGroups"></div></div>' +
        '</section>' +
        '<section class="panel" id="sec-tor-sources">' +
          '<div class="panel-head">' +
            '<div class="panel-title-wrap">' +
              '<svg class="panel-ico" aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="none"><rect x="2.5" y="3.5" width="19" height="17" rx="4" fill="url(#fcTorSrcG1)"/><path d="M8.5 7.5v5.5a3.5 3.5 0 0 0 7 0V7.5M8.5 10h2.5m2 0h2.5" stroke="#fff" stroke-width="2" stroke-linecap="round"/><defs><linearGradient id="fcTorSrcG1" x1="2.5" x2="21.5" y1="3.5" y2="20.5" gradientUnits="userSpaceOnUse"><stop stop-color="#f97316"/><stop offset="1" stop-color="#dc2626"/></linearGradient></defs></svg>' +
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
              '<svg class="panel-ico" aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="none"><rect x="2" y="4" width="20" height="14" rx="3" fill="url(#fcLtvSrcG1)"/><path d="M8.5 20.5h7M12 18v2.5" stroke="#64748b" stroke-width="2" stroke-linecap="round"/><path d="M10 8.5l5 2.5-5 2.5z" fill="#fff"/><defs><linearGradient id="fcLtvSrcG1" x1="3" x2="21" y1="4" y2="18" gradientUnits="userSpaceOnUse"><stop stop-color="#34d399"/><stop offset="1" stop-color="#0ea5e9"/></linearGradient></defs></svg>' +
              '<span class="panel-title" data-i18n="secLiveTvSources">' + esc(tr('secLiveTvSources')) + '</span>' +
            '</div>' +
            '<div class="panel-actions">' +
              '<span class="count" id="ltvSrcCount"></span>' +
              '<button class="link-btn" id="ltvAllOn" type="button" data-i18n="allOn">' + esc(tr('allOn')) + '</button>' +
              '<button class="link-btn" id="ltvAllOff" type="button" data-i18n="allOff">' + esc(tr('allOff')) + '</button>' +
            '</div>' +
          '</div>' +
          '<div class="panel-body">' +
            '<div class="lang-toolbar" style="margin-bottom:8px">' +
              '<div class="search-wrap">' +
                '<span class="search-ico" aria-hidden="true"><svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><circle cx="7" cy="7" r="4.8"/><path d="M10.8 10.8L14 14"/></svg></span>' +
                '<input type="text" class="search-inp" id="ltvSearch" data-i18n-ph="ltvSearchPh" placeholder="' + esc(tr('ltvSearchPh')) + '" />' +
              '</div>' +
            '</div>' +
            '<div class="repo-groups" id="ltvGroups"></div>' +
          '</div>' +
        '</section>' +
        '<section class="panel" id="sec-kt-sources">' +
          '<div class="panel-head">' +
            '<div class="panel-title-wrap">' +
              '<svg class="panel-ico" aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="none"><rect x="2.5" y="3.5" width="19" height="17" rx="4" fill="url(#fcKtSrcG1)"/><circle cx="8.5" cy="12" r="2.2" fill="#53fc18"/><path d="M13.2 8.8h5v4.6l-1.5 1.5h-1.8l-1.2 1.2v-1.2h-.5V8.8z" fill="#fff"/><defs><linearGradient id="fcKtSrcG1" x1="2.5" x2="21.5" y1="3.5" y2="20.5" gradientUnits="userSpaceOnUse"><stop stop-color="#1e293b"/><stop offset="1" stop-color="#7c3aed"/></linearGradient></defs></svg>' +
              '<span class="panel-title" data-i18n="secKtSources">' + esc(tr('secKtSources')) + '</span>' +
            '</div>' +
            '<div class="panel-actions">' +
              '<span class="count" id="ktSrcCount"></span>' +
              '<button class="link-btn" id="ktAllOn" type="button" data-i18n="allOn">' + esc(tr('allOn')) + '</button>' +
              '<button class="link-btn" id="ktAllOff" type="button" data-i18n="allOff">' + esc(tr('allOff')) + '</button>' +
            '</div>' +
          '</div>' +
          '<div class="panel-body">' +
            '<div class="lang-toolbar" style="margin-bottom:8px">' +
              '<div class="search-wrap">' +
                '<span class="search-ico" aria-hidden="true"><svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><circle cx="7" cy="7" r="4.8"/><path d="M10.8 10.8L14 14"/></svg></span>' +
                '<input type="text" class="search-inp" id="ktSearch" data-i18n-ph="ktSearchPh" placeholder="' + esc(tr('ktSearchPh')) + '" />' +
              '</div>' +
            '</div>' +
            '<div class="repo-groups" id="ktGroups"></div>' +
          '</div>' +
        '</section>' +
        '<section class="panel" id="sec-custom-repos">' +
          '<div class="panel-head">' +
            '<div class="panel-title-wrap">' +
              '<svg class="panel-ico" aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="none"><circle cx="12" cy="12" r="10" fill="url(#fcAddG1)"/><path d="M12 7.5v9M7.5 12h9" stroke="#fff" stroke-width="2.1" stroke-linecap="round"/><defs><linearGradient id="fcAddG1" x1="4" x2="20" y1="3" y2="21" gradientUnits="userSpaceOnUse"><stop stop-color="#34d399"/><stop offset="1" stop-color="#059669"/></linearGradient></defs></svg>' +
              '<span class="panel-title" data-i18n="secCustomRepos">' + esc(tr('secCustomRepos')) + '</span>' +
            '</div>' +
            '<div class="panel-actions"><span class="count hidden" id="crHealthSum"></span><button type="button" class="btn btn-flat cr-check-btn hidden" id="crCheckBtn" data-i18n="crCheckBtn">' + esc(tr('crCheckBtn')) + '</button><span class="count" id="crCount">0</span></div>' +
          '</div>' +
          '<div class="panel-body">' +
            '<div class="cr-form">' +
              '<div class="cr-seg" id="crTypeSeg"><button type="button" data-crtype="nuvio" class="is-active">Nuvio</button><button type="button" data-crtype="cs3">CS3</button></div>' +
              '<input type="url" class="cr-inp" id="crUrlInp" data-i18n-ph="crUrlPh" placeholder="' + esc(tr('crUrlPh')) + '" />' +
              '<input type="text" class="cr-inp cr-inp-name" id="crNameInp" maxlength="60" data-i18n-ph="crNamePh" placeholder="' + esc(tr('crNamePh')) + '" />' +
              '<button type="button" class="btn btn-primary cr-btn" id="crAddBtn" data-i18n="add">' + esc(tr('add')) + '</button>' +
            '</div>' +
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
              '<svg class="panel-ico" aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="none"><rect x="2" y="4" width="20" height="14" rx="3" fill="url(#fcM3uG1)"/><path d="M8.5 20.5h7M12 18v2.5" stroke="#64748b" stroke-width="2" stroke-linecap="round"/><path d="M10 8.5l5 2.5-5 2.5z" fill="#fff"/><defs><linearGradient id="fcM3uG1" x1="3" x2="21" y1="4" y2="18" gradientUnits="userSpaceOnUse"><stop stop-color="#38bdf8"/><stop offset="1" stop-color="#2563eb"/></linearGradient></defs></svg>' +
              '<span class="panel-title" data-i18n="secCustomM3u">' + esc(tr('secCustomM3u')) + '</span>' +
            '</div>' +
            '<div class="panel-actions"><span class="count" id="m3uCount">0</span></div>' +
          '</div>' +
          '<div class="panel-body">' +
            '<div class="cr-form-m3u">' +
              '<input type="text" class="cr-inp" id="m3uNameInp" data-i18n-ph="m3uNamePh" placeholder="' + esc(tr('m3uNamePh')) + '" />' +
              '<input type="url" class="cr-inp" id="m3uUrlInp" data-i18n-ph="m3uUrlPh" placeholder="' + esc(tr('m3uUrlPh')) + '" />' +
              '<button type="button" class="btn btn-primary cr-btn" id="m3uAddBtn" data-i18n="add">' + esc(tr('add')) + '</button>' +
              '<button type="button" class="btn btn-flat cr-btn" id="m3uFileBtn"><svg aria-hidden="true" viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M8 10.5V3"/><polyline points="5,5.8 8,2.8 11,5.8"/><path d="M2.5 11.5v1.3A1.2 1.2 0 0 0 3.7 14h8.6a1.2 1.2 0 0 0 1.2-1.2v-1.3"/></svg><span data-i18n="m3uFileBtn">' + esc(tr('m3uFileBtn')) + '</span></button>' +
              '<input type="file" id="m3uFileInp" accept=".m3u,.m3u8,text/plain" style="display:none" />' +
            '</div>' +
            '<div class="cr-list" id="m3uList"></div>' +
            '<div class="cr-msg" id="m3uMsg"></div>' +
          '</div>' +
        '</section>' +
        '</div>' +
        '<div class="pane" id="pane-siralama" data-pane="siralama">' +
        '<section class="panel" id="sec-limits">' +
          '<div class="panel-head">' +
            '<div class="panel-title-wrap">' +
              '<svg class="panel-ico" aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="none"><g fill="none"><path fill="url(#fcLimG3)" d="M22 16.75a.75.75 0 0 0-.75-.75H2.75l-.102.007A.75.75 0 0 0 2.75 17.5h18.5l.102-.007A.75.75 0 0 0 22 16.75"/><path fill="url(#fcLimG1)" d="M22 16.75a.75.75 0 0 0-.75-.75H2.75l-.102.007A.75.75 0 0 0 2.75 17.5h18.5l.102-.007A.75.75 0 0 0 22 16.75"/><path fill="url(#fcLimG2)" d="M22 16.75a.75.75 0 0 0-.75-.75H2.75l-.102.007A.75.75 0 0 0 2.75 17.5h18.5l.102-.007A.75.75 0 0 0 22 16.75"/><path fill="url(#fcLimG3)" d="M22 7.25a.75.75 0 0 0-.75-.75H2.75l-.102.007A.75.75 0 0 0 2.75 8h18.5l.102-.007A.75.75 0 0 0 22 7.25"/><path fill="url(#fcLimG1)" d="M22 7.25a.75.75 0 0 0-.75-.75H2.75l-.102.007A.75.75 0 0 0 2.75 8h18.5l.102-.007A.75.75 0 0 0 22 7.25"/><path fill="url(#fcLimG2)" d="M22 7.25a.75.75 0 0 0-.75-.75H2.75l-.102.007A.75.75 0 0 0 2.75 8h18.5l.102-.007A.75.75 0 0 0 22 7.25"/><path fill="url(#fcLimG4)" d="M12 16.75a3.25 3.25 0 1 1-6.5 0a3.25 3.25 0 0 1 6.5 0"/><path fill="url(#fcLimG5)" d="M18.5 7.25a3.25 3.25 0 1 1-6.5 0a3.25 3.25 0 0 1 6.5 0"/><defs><radialGradient id="fcLimG1" cx="0" cy="0" r="1" gradientTransform="rotate(-2.3 186.64 -378.18)scale(4.67043 2.99592)" gradientUnits="userSpaceOnUse"><stop offset=".549" stop-color="#70777d"/><stop offset="1" stop-color="#70777d" stop-opacity="0"/></radialGradient><radialGradient id="fcLimG2" cx="0" cy="0" r="1" gradientTransform="matrix(4.83333 -.31248 .20044 3.1004 8.667 16.813)" gradientUnits="userSpaceOnUse"><stop offset=".549" stop-color="#70777d"/><stop offset="1" stop-color="#70777d" stop-opacity="0"/></radialGradient><linearGradient id="fcLimG3" x1="23.25" x2="14.313" y1="18.6" y2="-1.892" gradientUnits="userSpaceOnUse"><stop stop-color="#8c959b"/><stop offset="1" stop-color="#a3acb5"/></linearGradient><linearGradient id="fcLimG4" x1="6.15" x2="11.35" y1="13.5" y2="20" gradientUnits="userSpaceOnUse"><stop stop-color="#29b4fb"/><stop offset="1" stop-color="#2764e7"/></linearGradient><linearGradient id="fcLimG5" x1="12.65" x2="17.85" y1="4" y2="10.5" gradientUnits="userSpaceOnUse"><stop stop-color="#29b4fb"/><stop offset="1" stop-color="#2764e7"/></linearGradient></defs></g></svg>' +
              '<span class="panel-title" data-i18n="secLimits">' + esc(tr('secLimits')) + '</span>' +
            '</div>' +
          '</div>' +
          '<div class="panel-body opt-stack">' +
            '<div class="mix-group">' +
              '<label class="mix-row" for="qlimAllToggle" style="cursor:pointer">' +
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
        '<section class="panel" id="sec-sort">' +
          '<div class="panel-head">' +
            '<div class="panel-title-wrap">' +
              '<svg class="panel-ico" aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="none"><g fill="none"><path fill="url(#fcSortG1)" d="M8 21h11a2 2 0 0 0 2-2v-1a2 2 0 0 0-2-2H8l-.5 2.5zm0-6.5h11a2 2 0 0 0 2-2v-1a2 2 0 0 0-2-2H8L7.5 12zM8 8h11a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2H8l-.5 2.5z"/><path fill="url(#fcSortG2)" d="M8 9.5v5H5a2 2 0 0 1-2-2v-1a2 2 0 0 1 2-2zM8 3v5H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zm0 13v5H5a2 2 0 0 1-2-2v-1a2 2 0 0 1 2-2z"/><defs><linearGradient id="fcSortG1" x1="5.475" x2="20.939" y1=".429" y2="19.98" gradientUnits="userSpaceOnUse"><stop stop-color="#36dff1"/><stop offset="1" stop-color="#0094f0"/></linearGradient><linearGradient id="fcSortG2" x1="4.189" x2="11.747" y1="5.393" y2="8.745" gradientUnits="userSpaceOnUse"><stop offset=".125" stop-color="#9c6cfe"/><stop offset="1" stop-color="#7a41dc"/></linearGradient></defs></g></svg>' +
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
                '<label class="mix-row" for="dubOnlyOn" style="cursor:pointer">' +
                  '<div class="mix-info">' +
                    '<span class="lim-title" data-i18n="dubOnlyTitle">' + esc(tr('dubOnlyTitle')) + '</span>' +
                    '<span class="lim-hint" data-i18n="dubOnlyHint">' + esc(tr('dubOnlyHint')) + '</span>' +
                  '</div>' +
                  '<span class="mix-ctrl"><span class="switch-wrap"><input class="sr" type="checkbox" id="dubOnlyOn" ' + dubOnlyOn + ' /><span class="switch-track"><span class="switch-thumb"></span></span></span></span>' +
                '</label>' +
                '<div class="mix-row mix-row-sep">' +
                  '<div class="mix-info"><span class="lim-title" data-i18n="timeoutTitle">' + esc(tr('timeoutTitle')) + '</span><span class="lim-hint" data-i18n="timeoutHint">' + esc(tr('timeoutHint')) + '</span></div>' +
                  '<div class="lim-ctrls">' +
                    '<div class="quick-chips" data-qgroup="timeoutSec">' +
                      '<button type="button" class="qchip" data-val="15">15s</button>' +
                      '<button type="button" class="qchip" data-val="20">20s</button>' +
                      '<button type="button" class="qchip" data-val="25">25s</button>' +
                      '<button type="button" class="qchip" data-val="30">30s</button>' +
                      '<button type="button" class="qchip" data-val="45">45s</button>' +
                      '<button type="button" class="qchip" data-val="60">60s</button>' +
                    '</div>' +
                    '<div class="stepper">' +
                      '<button type="button" class="step-btn" data-step="-5" data-target="timeoutInp" data-i18n-aria="decrease" aria-label="' + esc(tr('decrease')) + '">-</button>' +
                      '<input type="number" min="10" max="90" class="num-inp" id="timeoutInp" value="' + esc(timeoutSec) + '" />' +
                      '<button type="button" class="step-btn" data-step="5" data-target="timeoutInp" data-i18n-aria="increase" aria-label="' + esc(tr('increase')) + '">+</button>' +
                    '</div>' +
                  '</div>' +
                '</div>' +
                '<label class="mix-row mix-row-sep" for="hubSeqOn" style="cursor:pointer">' +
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
        '<section class="panel" id="sec-tor-settings">' +
          '<div class="panel-head">' +
            '<div class="panel-title-wrap">' +
              '<svg class="panel-ico" aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="none"><rect x="2.5" y="3.5" width="19" height="17" rx="4" fill="url(#fcTorSetG1)"/><path d="M8.5 7.5v5.5a3.5 3.5 0 0 0 7 0V7.5M8.5 10h2.5m2 0h2.5" stroke="#fff" stroke-width="2" stroke-linecap="round"/><defs><linearGradient id="fcTorSetG1" x1="2.5" x2="21.5" y1="3.5" y2="20.5" gradientUnits="userSpaceOnUse"><stop stop-color="#f97316"/><stop offset="1" stop-color="#dc2626"/></linearGradient></defs></svg>' +
              '<span class="panel-title" data-i18n="secTorSettings">' + esc(tr('secTorSettings')) + '</span>' +
            '</div>' +
          '</div>' +
          '<div class="panel-body opt-stack">' +
            '<div class="mix-group">' +
              '<div class="mix-row">' +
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
                '<div class="mix-ctrl" style="min-width:190px">' +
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
                '<div class="mix-ctrl" style="min-width:220px">' +
                  '<input type="password" class="bl-inp" id="torDebridKeyInp" autocomplete="off" style="width:240px" data-i18n-ph="torDebridKeyPh" placeholder="' + esc(tr('torDebridKeyPh')) + '" value="' + esc(torDebridKeyInit) + '" />' +
                '</div>' +
              '</div>' +
            '</div>' +
          '</div>' +
        '</section>' +
        '</div>' +
        '<div class="pane" id="pane-gelismis" data-pane="gelismis">' +
        '<section class="panel' + (cfg.mixOn ? '' : ' is-mix-off') + '" id="sec-mix">' +
          '<div class="panel-head">' +
            '<div class="panel-title-wrap">' +
              '<svg class="panel-ico" aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="none"><g fill="none"><path fill="url(#fcMixG1)" fill-rule="evenodd" d="M12 4a8 8 0 0 0-8 8v2l-1 1l-1-1v-2C2 6.477 6.477 2 12 2s10 4.477 10 10v2l-1 1l-1-1v-2a8 8 0 0 0-8-8" clip-rule="evenodd"/><path fill="url(#fcMixG2)" d="M3.5 14v7.599c.441.255.954.401 1.5.401h3a1 1 0 0 0 1-1v-6a1 1 0 0 0-1-1z"/><path fill="url(#fcMixG2)" d="M20.5 21.599V14H16a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h3c.546 0 1.059-.146 1.5-.401"/><path fill="url(#fcMixG3)" d="M2 19c0 1.306.835 2.418 2 2.83V14H2z"/><path fill="url(#fcMixG3)" d="M22 19a3 3 0 0 1-2 2.83V14h2z"/><defs><linearGradient id="fcMixG1" x1="-3.429" x2="-.856" y1="3" y2="13.052" gradientUnits="userSpaceOnUse"><stop stop-color="#b9c0c7"/><stop offset="1" stop-color="#70777d"/></linearGradient><linearGradient id="fcMixG2" x1="17.75" x2="17.75" y1="14" y2="22" gradientUnits="userSpaceOnUse"><stop stop-color="#0fafff"/><stop offset="1" stop-color="#0067bf"/></linearGradient><linearGradient id="fcMixG3" x1="3" x2="3" y1="14" y2="21.829" gradientUnits="userSpaceOnUse"><stop stop-color="#0078d4"/><stop offset="1" stop-color="#2052cb"/></linearGradient></defs></g></svg>' +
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
          '<div class="panel-body opt-stack' + (cfg.mixOn ? '' : ' hidden') + '" id="mixSettingsBox">' +
                '<div class="mix-group">' +
                  '<div class="mix-row">' +
                    '<div class="mix-info">' +
                      '<span class="lim-title" data-i18n="mixModeTitle">' + esc(tr('mixModeTitle')) + '</span>' +
                      '<span class="lim-hint" id="mixModeHint" data-i18n="' + (mixMode === 'mixhub' ? 'mixModeMixHubHint' : 'mixModeHubHint') + '">' + esc(tr(mixMode === 'mixhub' ? 'mixModeMixHubHint' : 'mixModeHubHint')) + '</span>' +
                    '</div>' +
                    '<div class="mix-ctrl">' +
                      '<div class="seg" role="tablist">' +
                        '<button type="button" data-mixmode="hub" class="' + (mixMode === 'hub' ? 'is-active' : '') + '" data-i18n="mixModeHub">' + esc(tr('mixModeHub')) + '</button>' +
                        '<button type="button" data-mixmode="mixhub" class="' + (mixMode === 'mixhub' ? 'is-active' : '') + '" data-i18n="mixModeMixHub">' + esc(tr('mixModeMixHub')) + '</button>' +
                      '</div>' +
                    '</div>' +
                  '</div>' +
                  '<label class="mix-row mix-row-sep' + (mixMode === 'mixhub' ? '' : ' hidden') + '" id="mixOnlyWrap" for="mixOnlyOn" style="cursor:pointer">' +
                    '<div class="mix-info">' +
                      '<span class="lim-title" data-i18n="mixOnlyTitle">' + esc(tr('mixOnlyTitle')) + '</span>' +
                      '<span class="lim-hint" data-i18n="mixOnlyHint">' + esc(tr('mixOnlyHint')) + '</span>' +
                    '</div>' +
                    '<span class="mix-ctrl"><span class="switch-wrap"><input class="sr" type="checkbox" id="mixOnlyOn" ' + mixOnlyOn + ' /><span class="switch-track"><span class="switch-thumb"></span></span></span></span>' +
                  '</label>' +
                  '<div class="mix-row mix-row-sep' + (mixMode === 'mixhub' ? '' : ' hidden') + '" id="mixLimWrap">' +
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
                  '<label class="mix-row mix-row-sep" for="mixSyncOn" style="cursor:pointer">' +
                    '<div class="mix-info">' +
                      '<span class="lim-title" data-i18n="mixSyncTitle">' + esc(tr('mixSyncTitle')) + '</span>' +
                      '<span class="lim-hint" data-i18n="mixSyncHint">' + esc(tr('mixSyncHint')) + '</span>' +
                    '</div>' +
                    '<span class="mix-ctrl"><span class="switch-wrap"><input class="sr" type="checkbox" id="mixSyncOn" ' + mixSyncOn + ' /><span class="switch-track"><span class="switch-thumb"></span></span></span></span>' +
                  '</label>' +
                '</div>' +
                '<div class="mix-prio-grid">' +
                  '<div class="mix-prio-col">' +
                    '<label class="lim-title" for="mixBySel_trigger" data-i18n="mixByTitle">' + esc(tr('mixByTitle')) + '</label>' +
                    '<select class="sel" id="mixBySel">' +
                      '<option value="qual"' + (mixBy === 'qual' ? ' selected' : '') + ' data-i18n="mixByQual">' + esc(tr('mixByQual')) + '</option>' +
                      '<option value="bitrate"' + (mixBy === 'bitrate' ? ' selected' : '') + ' data-i18n="mixByBitrate">' + esc(tr('mixByBitrate')) + '</option>' +
                      '<option value="speed"' + (mixBy === 'speed' ? ' selected' : '') + ' data-i18n="mixBySpeed">' + esc(tr('mixBySpeed')) + '</option>' +
                      '<option value="sort"' + (mixBy === 'sort' ? ' selected' : '') + ' data-i18n="mixBySort">' + esc(tr('mixBySort')) + '</option>' +
                    '</select>' +
                    '<span class="lim-hint" data-i18n="mixByHint">' + esc(tr('mixByHint')) + '</span>' +
                  '</div>' +
                  '<div class="mix-prio-col">' +
                    '<label class="lim-title" for="mixAudSel_trigger" data-i18n="mixAudTitle">' + esc(tr('mixAudTitle')) + '</label>' +
                    '<select class="sel" id="mixAudSel">' +
                      '<option value="audio"' + (mixAud === 'audio' ? ' selected' : '') + ' data-i18n="mixAudAudio">' + esc(tr('mixAudAudio')) + '</option>' +
                      '<option value="qual"' + (mixAud === 'qual' ? ' selected' : '') + ' data-i18n="mixAudQual">' + esc(tr('mixAudQual')) + '</option>' +
                      '<option value="bitrate"' + (mixAud === 'bitrate' ? ' selected' : '') + ' data-i18n="mixAudBitrate">' + esc(tr('mixAudBitrate')) + '</option>' +
                      '<option value="speed"' + (mixAud === 'speed' ? ' selected' : '') + ' data-i18n="mixAudSpeed">' + esc(tr('mixAudSpeed')) + '</option>' +
                      '<option value="hub"' + (mixAud === 'hub' ? ' selected' : '') + ' data-i18n="mixAudHub">' + esc(tr('mixAudHub')) + '</option>' +
                    '</select>' +
                    '<span class="lim-hint" data-i18n="mixAudHint">' + esc(tr('mixAudHint')) + '</span>' +
                  '</div>' +
                '</div>' +
          '</div>' +
        '</section>' +
        '<section class="panel" id="sec-blacklist">' +
          '<div class="panel-head">' +
            '<div class="panel-title-wrap">' +
              '<svg class="panel-ico" aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="none"><g fill="none"><path fill="url(#fcBlG1)" d="M12 2c5.523 0 10 4.477 10 10s-4.477 10-10 10S2 17.523 2 12S6.477 2 12 2"/><path fill="url(#fcBlG2)" d="m15.53 8.47l-.084-.073a.75.75 0 0 0-.882-.007l-.094.08L12 10.939l-2.47-2.47l-.084-.072a.75.75 0 0 0-.882-.007l-.094.08l-.073.084a.75.75 0 0 0-.007.882l.08.094L10.939 12l-2.47 2.47l-.072.084a.75.75 0 0 0-.007.882l.08.094l.084.073a.75.75 0 0 0 .882.007l.094-.08L12 13.061l2.47 2.47l.084.072a.75.75 0 0 0 .882.007l.094-.08l.073-.084a.75.75 0 0 0 .007-.882l-.08-.094L13.061 12l2.47-2.47l.072-.084a.75.75 0 0 0 .007-.882z"/><defs><linearGradient id="fcBlG1" x1="5.125" x2="18.25" y1="3.25" y2="22.625" gradientUnits="userSpaceOnUse"><stop stop-color="#f83f54"/><stop offset="1" stop-color="#ca2134"/></linearGradient><linearGradient id="fcBlG2" x1="8.685" x2="12.591" y1="12.332" y2="16.392" gradientUnits="userSpaceOnUse"><stop stop-color="#fdfdfd"/><stop offset="1" stop-color="#fecbe6"/></linearGradient></defs></g></svg>' +
              '<span class="panel-title" data-i18n="secBlacklist">' + esc(tr('secBlacklist')) + '</span>' +
            '</div>' +
          '</div>' +
          '<div class="panel-body opt-stack">' +
            '<div class="mix-group">' +
              '<label class="mix-row" for="failoverOn" style="cursor:pointer">' +
                '<div class="mix-info">' +
                  '<span class="lim-title" data-i18n="failoverTitle">' + esc(tr('failoverTitle')) + '</span>' +
                  '<span class="lim-hint" data-i18n="failoverHint">' + esc(tr('failoverHint')) + '</span>' +
                '</div>' +
                '<span class="mix-ctrl"><span class="switch-wrap"><input class="sr" type="checkbox" id="failoverOn" ' + failoverOn + ' /><span class="switch-track"><span class="switch-thumb"></span></span></span></span>' +
              '</label>' +
              '<div class="mix-row mix-row-sep" id="failoverBox">' +
                '<div class="mix-info">' +
                  '<span class="lim-title" data-i18n="failoverToTitle">' + esc(tr('failoverToTitle')) + '</span>' +
                  '<span class="lim-hint" data-i18n="failoverToHint">' + esc(tr('failoverToHint')) + '</span>' +
                '</div>' +
                '<div class="lim-ctrls">' +
                  '<div class="quick-chips" data-qgroup="failoverSec">' +
                    '<button type="button" class="qchip" data-val="10">10s</button>' +
                    '<button type="button" class="qchip" data-val="15">15s</button>' +
                    '<button type="button" class="qchip" data-val="20">20s</button>' +
                    '<button type="button" class="qchip" data-val="30">30s</button>' +
                    '<button type="button" class="qchip" data-val="45">45s</button>' +
                  '</div>' +
                  '<div class="stepper">' +
                    '<button type="button" class="step-btn" data-step="-5" data-target="failoverInp" data-i18n-aria="decrease" aria-label="' + esc(tr('decrease')) + '">-</button>' +
                    '<input type="number" min="5" max="45" class="num-inp" id="failoverInp" value="' + esc(failoverSec) + '" />' +
                    '<button type="button" class="step-btn" data-step="5" data-target="failoverInp" data-i18n-aria="increase" aria-label="' + esc(tr('increase')) + '">+</button>' +
                  '</div>' +
                '</div>' +
              '</div>' +
            '</div>' +
            '<div class="bl-box">' +
              '<div class="bl-box-head">' +
                '<span class="bl-box-title"><span class="count" id="blCount">' + esc(trf('blCount', { n: 0 })) + '</span></span>' +
                '<div class="panel-actions">' +
                  '<button type="button" class="link-btn" id="blRefreshBtn" data-i18n="refresh">' + esc(tr('refresh')) + '</button>' +
                  '<button type="button" class="link-btn" id="blClearBtn" data-i18n="clearAll">' + esc(tr('clearAll')) + '</button>' +
                '</div>' +
              '</div>' +
              '<div class="bl-box-body">' +
                '<div class="bl-form">' +
                  '<input type="text" class="bl-inp" id="blMediaInp" data-i18n-ph="blMediaPh" placeholder="' + esc(tr('blMediaPh')) + '" />' +
                  '<input type="text" class="bl-inp" id="blProvInp" data-i18n-ph="blProvPh" placeholder="' + esc(tr('blProvPh')) + '" />' +
                  '<input type="text" class="bl-inp" id="blUrlInp" data-i18n-ph="blUrlPh" placeholder="' + esc(tr('blUrlPh')) + '" />' +
                  '<button type="button" class="btn btn-flat cr-btn" id="blAddBtn" data-i18n="add">' + esc(tr('add')) + '</button>' +
                '</div>' +
                '<div class="bl-list" id="blList"><span class="count is-plain" data-i18n="loading">' + esc(tr('loading')) + '</span></div>' +
              '</div>' +
            '</div>' +
          '</div>' +
        '</section>' +
        '<section class="panel" id="sec-system">' +
          '<div class="panel-head">' +
            '<div class="panel-title-wrap">' +
              '<svg class="panel-ico" aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2v10"/><path d="M18.4 6.6a9 9 0 1 1-12.77.04"/></svg>' +
              '<span class="panel-title" data-i18n="secSystem">' + esc(tr('secSystem')) + '</span>' +
            '</div>' +
          '</div>' +
          '<div class="panel-body">' +
            '<div class="mix-group">' +
              '<label class="mix-row" for="autoStartToggle" style="cursor:pointer">' +
                '<div class="mix-info">' +
                  '<span class="lim-title" data-i18n="autoStartTitle">' + esc(tr('autoStartTitle')) + '</span>' +
                  '<span class="lim-hint" data-i18n="autoStartHint">' + esc(tr('autoStartHint')) + '</span>' +
                '</div>' +
                '<span class="mix-ctrl"><span class="switch-wrap"><input class="sr" type="checkbox" id="autoStartToggle"' + (autoStartState.enabled ? ' checked' : '') + ((autoStartState.envLocked || autoStartState.supported === false) ? ' disabled' : '') + ' /><span class="switch-track"><span class="switch-thumb"></span></span></span></span>' +
              '</label>' +
            '</div>' +
            '<div class="cr-msg' + (initAutoStartNote ? '' : ' hidden') + '" id="autoStartMsg">' + (initAutoStartNote ? esc(initAutoStartNote) : '') + '</div>' +
          '</div>' +
        '</section>' +
        '<section class="panel" id="sec-backup">' +
          '<div class="panel-head">' +
            '<div class="panel-title-wrap">' +
              '<svg class="panel-ico" aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12m0 0-4-4m4 4 4-4"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/></svg>' +
              '<span class="panel-title" data-i18n="secBackup">' + esc(tr('secBackup')) + '</span>' +
            '</div>' +
          '</div>' +
          '<div class="panel-body">' +
            '<div class="bk-actions">' +
              '<button type="button" class="btn btn-primary" id="bkExportBtn" data-i18n="bkExportBtn">' + esc(tr('bkExportBtn')) + '</button>' +
              '<button type="button" class="btn btn-flat" id="bkCopyBtn" data-i18n="bkCopyBtn">' + esc(tr('bkCopyBtn')) + '</button>' +
              '<button type="button" class="btn btn-flat" id="bkFileBtn" data-i18n="bkFileBtn">' + esc(tr('bkFileBtn')) + '</button>' +
              '<button type="button" class="btn btn-flat" id="bkPasteToggleBtn" data-i18n="bkPasteToggleBtn">' + esc(tr('bkPasteToggleBtn')) + '</button>' +
              '<button type="button" class="btn btn-flat btn-reset" id="bkResetBtn" data-i18n="bkResetBtn">' + esc(tr('bkResetBtn')) + '</button>' +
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
              '<svg class="panel-ico" aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="none"><g fill="none"><path fill="url(#fcSupG1)" d="M3 5.75A.75.75 0 0 1 3.75 5c2.663 0 5.258-.943 7.8-2.85a.75.75 0 0 1 .9 0C14.992 4.057 17.587 5 20.25 5a.75.75 0 0 1 .75.75V11c0 5.001-2.958 8.676-8.725 10.948a.75.75 0 0 1-.55 0C5.958 19.676 3 16 3 11z"/><path fill="url(#fcSupG2)" fill-opacity=".5" d="M3 5.75A.75.75 0 0 1 3.75 5c2.663 0 5.258-.943 7.8-2.85a.75.75 0 0 1 .9 0C14.992 4.057 17.587 5 20.25 5a.75.75 0 0 1 .75.75V11c0 5.001-2.958 8.676-8.725 10.948a.75.75 0 0 1-.55 0C5.958 19.676 3 16 3 11z"/><path fill="url(#fcSupG3)" d="M17.5 12a5.5 5.5 0 1 1 0 11a5.5 5.5 0 0 1 0-11"/><path fill="url(#fcSupG4)" fill-rule="evenodd" d="M20.854 15.146a.5.5 0 0 1 0 .708l-4 4a.5.5 0 0 1-.708 0l-2-2a.5.5 0 0 1 .708-.708l1.646 1.647l3.646-3.647a.5.5 0 0 1 .708 0" clip-rule="evenodd"/><defs><radialGradient id="fcSupG1" cx="0" cy="0" r="1" gradientTransform="rotate(54.497 6.945 -8.578)scale(47.5993 42.0478)" gradientUnits="userSpaceOnUse"><stop offset=".338" stop-color="#0fafff"/><stop offset=".529" stop-color="#367af2"/><stop offset=".682" stop-color="#5750e2"/><stop offset=".861" stop-color="#cc23d1"/></radialGradient><radialGradient id="fcSupG2" cx="0" cy="0" r="1" gradientTransform="matrix(0 8.125 -8.35714 0 17.786 18.875)" gradientUnits="userSpaceOnUse"><stop offset=".5" stop-color="#1e1868"/><stop offset="1" stop-color="#1e1868" stop-opacity="0"/></radialGradient><linearGradient id="fcSupG3" x1="12.393" x2="19.984" y1="14.063" y2="21.95" gradientUnits="userSpaceOnUse"><stop stop-color="#52d17c"/><stop offset="1" stop-color="#22918b"/></linearGradient><linearGradient id="fcSupG4" x1="15.313" x2="16.45" y1="15.51" y2="21.13" gradientUnits="userSpaceOnUse"><stop stop-color="#fff"/><stop offset="1" stop-color="#e3ffd9"/></linearGradient></defs></g></svg>' +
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
              '<div class="setting-block">' +
                '<div class="support-row">' +
                  '<div class="lim-info">' +
                    '<span class="lim-title" data-i18n="bugCardTitle">' + esc(tr('bugCardTitle')) + '</span>' +
                    '<span class="lim-hint" data-i18n="bugCardHint">' + esc(tr('bugCardHint')) + '</span>' +
                  '</div>' +
                  '<button type="button" class="btn btn-primary support-btn" id="openBugReportBtn">' +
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
                '<label class="mix-row" for="telemetryConsentToggle" style="cursor:pointer">' +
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
                '<label class="lan-switch" style="flex:0 0 auto;gap:0"><input class="sr" type="checkbox" id="lanAccessToggle"' + (networkState.enabled ? ' checked' : '') + (networkState.envLocked ? ' disabled' : '') + ' /><span class="switch-track"><span class="switch-thumb"></span></span></label>' +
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
          '<code class="inst-url" id="out"></code>' +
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
            '<button class="btn inst-sub" id="copyBtn" type="button">' +
              '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="5.5" y="5.5" width="8.5" height="8.5" rx="1.5"/><path d="M10.5 5.5V3a1 1 0 0 0-1-1H3a1 1 0 0 0-1 1v6.5a1 1 0 0 0 1 1h2.5"/></svg>' +
              '<span data-i18n="copyBtn">' + esc(tr('copyBtn')) + '</span>' +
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
        '<section class="don-card">' +
          '<header class="don-banner">' +
            '<svg class="don-ico" aria-hidden="true" viewBox="0 0 24 24" width="24" height="24" fill="none"><path d="M12 21.2C11.7 21.2 11.4 21.1 11.2 20.9C6.1 16.4 2.8 13.4 2.8 9.2C2.8 6.1 5.2 3.8 8.2 3.8C9.9 3.8 11.3 4.6 12 5.9C12.7 4.6 14.1 3.8 15.8 3.8C18.8 3.8 21.2 6.1 21.2 9.2C21.2 13.4 17.9 16.4 12.8 20.9C12.6 21.1 12.3 21.2 12 21.2Z" fill="#ff3b5c" stroke="#fff" stroke-width="1.3" stroke-linejoin="round"/><path d="M6.4 8.8C6.6 7.4 7.5 6.5 8.8 6.3" stroke="#ffd6de" stroke-width="1.5" stroke-linecap="round"/><path d="M19.6 1.6L20.3 3.4L22.1 4.1L20.3 4.8L19.6 6.6L18.9 4.8L17.1 4.1L18.9 3.4Z" fill="#fde047"/></svg>' +
            '<h3 class="don-title" data-i18n="secDonate">' + esc(tr('secDonate')) + '</h3>' +
            '<span class="don-status" id="donStatus"></span>' +
            '<p class="don-desc" data-i18n="donateDesc">' + esc(tr('donateDesc')) + '</p>' +
          '</header>' +
          '<a class="don-bmc" href="https://buymeacoffee.com/lanettirr" target="_blank" rel="noopener noreferrer">' +
            '<span class="don-bmc-left">' +
              '<span class="don-bmc-ico"><svg viewBox="0 0 24 24" width="26" height="26" fill="currentColor" aria-hidden="true"><path d="M20.216 6.415l-.132-.666c-.119-.598-.388-1.163-1.001-1.379-.197-.069-.42-.098-.57-.241-.152-.143-.196-.366-.231-.572-.065-.378-.125-.756-.192-1.133-.057-.325-.102-.69-.25-.987-.195-.4-.597-.634-.996-.788a5.723 5.723 0 00-.626-.194c-1-.263-2.05-.36-3.077-.416a25.834 25.834 0 00-3.7.062c-.915.083-1.88.184-2.75.5-.318.116-.646.256-.888.501-.297.302-.393.77-.177 1.146.154.267.415.456.692.58.36.162.737.284 1.123.366 1.075.238 2.189.331 3.287.37 1.218.05 2.437.01 3.65-.118.299-.033.598-.073.896-.119.352-.054.578-.513.474-.834-.124-.383-.457-.531-.834-.473-.466.074-.96.108-1.382.146-1.177.08-2.358.082-3.536.006a22.228 22.228 0 01-1.157-.107c-.086-.01-.18-.025-.258-.036-.243-.036-.484-.08-.724-.13-.111-.027-.111-.185 0-.212h.005c.277-.06.557-.108.838-.147h.002c.131-.009.263-.032.394-.048a25.076 25.076 0 013.426-.12c.674.019 1.347.067 2.017.144l.228.031c.267.04.533.088.798.145.392.085.895.113 1.07.542.055.137.08.288.111.431l.319 1.484a.237.237 0 01-.199.284h-.003c-.037.006-.075.01-.112.015a36.704 36.704 0 01-4.743.295 37.059 37.059 0 01-4.699-.304c-.14-.017-.293-.042-.417-.06-.326-.048-.649-.108-.973-.161-.393-.065-.768-.032-1.123.161-.29.16-.527.404-.675.701-.154.316-.199.66-.267 1-.069.34-.176.707-.135 1.056.087.753.613 1.365 1.37 1.502a39.69 39.69 0 0011.343.376.483.483 0 01.535.53l-.071.697-1.018 9.907c-.041.41-.047.832-.125 1.237-.122.637-.553 1.028-1.182 1.171-.577.131-1.165.2-1.756.205-.656.004-1.31-.025-1.966-.022-.699.004-1.556-.06-2.095-.58-.475-.458-.54-1.174-.605-1.793l-.731-7.013-.322-3.094c-.037-.351-.286-.695-.678-.678-.336.015-.718.3-.678.679l.228 2.185.949 9.112c.147 1.344 1.174 2.068 2.446 2.272.742.12 1.503.144 2.257.156.966.016 1.942.053 2.892-.122 1.408-.258 2.465-1.198 2.616-2.657.34-3.332.683-6.663 1.024-9.995l.215-2.087a.484.484 0 01.39-.426c.402-.078.787-.212 1.074-.518.455-.488.546-1.124.385-1.766zm-1.478.772c-.145.137-.363.201-.578.233-2.416.359-4.866.54-7.308.46-1.748-.06-3.477-.254-5.207-.498-.17-.024-.353-.055-.47-.18-.22-.236-.111-.71-.054-.995.052-.26.152-.609.463-.646.484-.057 1.046.148 1.526.22.577.088 1.156.159 1.737.212 2.48.226 5.002.19 7.472-.14.45-.06.899-.13 1.345-.21.399-.072.84-.206 1.08.206.166.281.188.657.162.974a.544.544 0 01-.169.364zm-6.159 3.9c-.862.37-1.84.788-3.109.788a5.884 5.884 0 01-1.569-.217l.877 9.004c.065.78.717 1.38 1.5 1.38 0 0 1.243.065 1.658.065.447 0 1.786-.065 1.786-.065.783 0 1.434-.6 1.499-1.38l.94-9.95a3.996 3.996 0 00-1.322-.238c-.826 0-1.491.284-2.26.613z"/></svg></span>' +
              '<span class="don-bmc-txt"><span class="don-bmc-name">Buy Me a Coffee</span><span class="don-bmc-sub">buymeacoffee.com/lanettirr</span></span>' +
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
            '<span><span data-i18n="bugAcceptLogsLabel">' + esc(tr('bugAcceptLogsLabel')) + '</span> <strong style="color:var(--danger)">*</strong></span>' +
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
            '<svg class="modal-ico" style="color:#8b5cf6" aria-hidden="true" viewBox="0 0 18 18" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6.7 13.5h4.6"/><path d="M7.5 16h3"/><path d="M9 2a4.6 4.6 0 0 0-2.7 8.3c.6.5 1 1.2 1 2h3.4c0-.8.4-1.5 1-2A4.6 4.6 0 0 0 9 2z"/></svg>' +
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
            '<svg class="modal-ico" style="color:var(--danger)" aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>' +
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
    'const INIT_NETWORK = ' + safeScriptJson(networkState) + ';' +
    'const INIT_AUTOSTART = ' + safeScriptJson(autoStartState) + ';' +
    'const HAS_URL_CFG = ' + safeScriptJson(hasUrlCfg) + ';' +
    'const HAS_SAVED_CFG = ' + safeScriptJson(Boolean(cfg && cfg.raw)) + ';' +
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
    'let disabledRepos = new Set(' + safeScriptJson(disabledReposInit) + ');' +
    'let disabledProvs = new Set(' + safeScriptJson(disabledProvsInit) + ');' +
    'let offLtvSet = new Set(' + safeScriptJson(offLtvInit) + ');' +
    'const TOR_SOURCES = ' + safeScriptJson(torSources) + ';' +
    'const OFF_TOR_INIT = ' + safeScriptJson(offTorInit) + ';' +
    'let torMode = ' + safeScriptJson(torModeInit) + ';' +
    'let trCatLangMode = ' + safeScriptJson(trCatLangModeInit) + ';' +
    'let trCatMerge = ' + safeScriptJson(trCatMergeInit) + ';' +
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
    'let savedCfgSnapshot = null;' +
    'let themePref = "dark";' +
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
    'const timeoutInp = document.getElementById("timeoutInp");' +
    'const liveTvOnEl = document.getElementById("liveTvOn");' +
    'const ktOnEl = document.getElementById("ktOn");' +
    'const ktPlatChipsEl = document.getElementById("ktPlatChips");' +
    'const ktPlatInputs = [...document.querySelectorAll("input[data-ktplat]")];' +
    'const ktGroupsEl = document.getElementById("ktGroups");' +
    'const ktSearchEl = document.getElementById("ktSearch");' +
    'const ktSrcCountEl = document.getElementById("ktSrcCount");' +
    'const ktAllOnBtn = document.getElementById("ktAllOn");' +
    'const ktAllOffBtn = document.getElementById("ktAllOff");' +
    'const torOnEl = document.getElementById("torOn");' +
    'const torSettingsBox = document.getElementById("torSettingsBox");' +
    'const torModeHint = document.getElementById("torModeHint");' +
    'const catLangModeHint = document.getElementById("catLangModeHint");' +
    'const catMergeHint = document.getElementById("catMergeHint");' +
    'function syncTrCatHints(){ if (catLangModeHint) { const k = trCatLangMode === "all" ? "catLangAllHint" : "catLangSingleHint"; catLangModeHint.dataset.i18n = k; catLangModeHint.textContent = t(k); } if (catMergeHint) { const k = trCatMerge ? "catMergeJoinHint" : "catMergeSepHint"; catMergeHint.dataset.i18n = k; catMergeHint.textContent = t(k); } }' +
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
    'const catAddonBoxEl = document.getElementById("catAddonBox");' +
    'const catAddonTitleEl = document.getElementById("catAddonTitleEl");' +
    'const catAddonUrlEl = document.getElementById("catAddonUrl");' +
    'const catAddonCopyEl = document.getElementById("catAddonCopy");' +
    'const mixOnEl = document.getElementById("mixOn");' +
    'const mixOnQuickEl = document.getElementById("mixOnQuick");' +
    'const mixSettingsBox = document.getElementById("mixSettingsBox");' +
    'const mixOnlyWrap = document.getElementById("mixOnlyWrap");' +
    'const mixOnlyOnEl = document.getElementById("mixOnlyOn");' +
    'const mixLimWrap = document.getElementById("mixLimWrap");' +
    'const mixBySel = document.getElementById("mixBySel");' +
    'const mixAudSel = document.getElementById("mixAudSel");' +
    'const mixLangChips = document.getElementById("mixLangChips");' +
    'const mixSyncOnEl = document.getElementById("mixSyncOn");' +
    'const mixStatusBadge = document.getElementById("mixStatusBadge");' +
    'const mixModeHint = document.getElementById("mixModeHint");' +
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
    '  for (const c of checkedSet) if (!langOrder.includes(c)) langOrder.push(c);' +
    '}' +
    'function syncQuickChips(group, val) {' +
    '  document.querySelectorAll("[data-qgroup=" + group + "] .qchip").forEach(b => b.classList.toggle("is-active", String(b.dataset.val) === String(val)));' +
    '}' +
    'function setStatus(msg, ms, isErr) {' +
    '  clearTimeout(statusTimer);' +
    '  statusEl.textContent = msg || "";' +
    '  statusEl.style.color = isErr ? "#f31260" : "";' +
    '  if (msg && ms > 0) statusTimer = setTimeout(() => { statusEl.textContent = ""; statusEl.style.color = ""; }, ms);' +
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
    '  document.querySelectorAll("[data-i18n-aria]").forEach(el => { el.setAttribute("aria-label", t(el.dataset.i18nAria)); });' +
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
    '  if (typeof syncHeroSelects === "function") syncHeroSelects();' +
    '  if (typeof syncTelemetryUi === "function") syncTelemetryUi();' +
    '  if (typeof syncBugSubmitState === "function") syncBugSubmitState();' +
    '  if (typeof syncSuggestSubmitState === "function") syncSuggestSubmitState();' +
    '  if (typeof renderLanUi === "function") renderLanUi();' +
    '  if (typeof renderAutoStartUi === "function") renderAutoStartUi();' +
    '  if (typeof renderQrIfOpen === "function") renderQrIfOpen();' +
    '  if (typeof rerenderCustomLists === "function") rerenderCustomLists();' +
    '}' +
    'function getSortString() {' +
    '  const activeSort = sortState.filter(x => x.on);' +
    '  return (activeSort.length ? activeSort : sortState.slice(0, 1)).map(x => x.k + ":" + x.d).join(",");' +
    '}' +
    'function syncControlStates() {' +
    '  syncLangOrder();' +
    '  inputs.forEach(i => i.closest(".lang-item").classList.toggle("is-selected", i.checked));' +
    '  selCount.textContent = tf("selCount", { n: langOrder.length });' +
    '  const loBtn = document.getElementById("langOnlySel"); if (loBtn) { loBtn.textContent = "✓ " + langOrder.length; loBtn.classList.toggle("is-active", langOnlySelOn); }' +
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
    '  syncQuickChips("timeoutSec", clamp(timeoutInp.value, 10, 90));' +
    '  if (torMinSeedInp) syncQuickChips("torMinSeed", clamp(torMinSeedInp.value, 0, 500));' +
    '  if (torDebridKeyWrap && torDebridSel) torDebridKeyWrap.classList.toggle("hidden", !torDebridSel.value);' +
    '  failoverBox.classList.toggle("hidden", !failoverOnEl.checked);' +
    '  syncQuickChips("failoverSec", clamp(failoverInp.value, 5, 45));' +
    '  if (mixOnEl && mixSettingsBox) {' +
    '    const mOn = mixOnEl.checked;' +
    '    if (mixOnQuickEl && mixOnQuickEl.checked !== mOn) mixOnQuickEl.checked = mOn;' +
    '    const secMixEl = document.getElementById("sec-mix");' +
    '    if (secMixEl) secMixEl.classList.toggle("is-mix-off", !mOn);' +
    '    mixSettingsBox.classList.toggle("hidden", !mOn);' +
    '    if (mixOnlyWrap) mixOnlyWrap.classList.toggle("hidden", mixMode !== "mixhub");' +
    '    if (mixLimWrap) mixLimWrap.classList.toggle("hidden", mixMode !== "mixhub");' +
    '    if (mixLangChips) mixLangChips.classList.toggle("hidden", mixScope !== "custom");' +
    '    document.querySelectorAll(".seg button[data-mixmode]").forEach(x => x.classList.toggle("is-active", x.dataset.mixmode === mixMode));' +
    '    document.querySelectorAll(".seg button[data-mixlim]").forEach(x => x.classList.toggle("is-active", Number(x.dataset.mixlim) === mixLim));' +
    '    document.querySelectorAll(".seg button[data-mixscope]").forEach(x => x.classList.toggle("is-active", x.dataset.mixscope === mixScope));' +
    '    if (mixStatusBadge) mixStatusBadge.textContent = t(mOn ? (mixMode === "mixhub" ? "mixActiveMixHub" : "mixActiveHub") : "mixOff");' +
    '    if (mixModeHint) { const hk = mixMode === "mixhub" ? "mixModeMixHubHint" : "mixModeHubHint"; mixModeHint.dataset.i18n = hk; mixModeHint.textContent = t(hk); }' +
    '    renderMixLangChips();' +
    '  }' +
    '}' +
    'function renderMixLangChips() {' +
    '  if (!mixLangChips) return;' +
    '  const rawLs = langOrder.length ? langOrder.slice() : ["en", "tr"];' +
    '  const ls = orderedLangs(rawLs, hubSortSel ? hubSortSel.value : "custom");' +
    '  const activeSet = new Set(ls);' +
    '  for (const c of [...mixLangsSet]) if (!activeSet.has(c)) mixLangsSet.delete(c);' +
    '  if (mixScope === "custom" && mixLangsSet.size === 0 && ls.length) mixLangsSet.add(ls[0]);' +
    '  mixLangChips.innerHTML = "";' +
    '  ls.forEach(code => {' +
    '    const on = mixLangsSet.has(code);' +
    '    const ch = document.createElement("button");' +
    '    ch.type = "button";' +
    '    ch.className = "src-chip" + (on ? "" : " is-off");' +
    '    ch.textContent = code.toUpperCase() + " · " + locLangName(code);' +
    '    ch.addEventListener("click", () => {' +
    '      if (mixLangsSet.has(code)) { if (mixLangsSet.size > 1) mixLangsSet.delete(code); }' +
    '      else mixLangsSet.add(code);' +
    '      renderMixLangChips(); syncOutputUrl(true);' +
    '    });' +
    '    mixLangChips.appendChild(ch);' +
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
    '    const note = document.createElement("div"); note.className = "lim-hint"; note.style.padding = "4px 2px"; note.textContent = t("ltvSourcesHintOff");' +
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
    '    gBtn.addEventListener("click", (e) => { e.stopPropagation(); if (langDisabled) { offLtvSet.delete(code); allChs.forEach(c => offLtvSet.delete(c.key)); } else { offLtvSet.add(code); } renderLiveTvGroups(); syncOutputUrl(true); });' +
    '    gh.addEventListener("click", (e) => { if (e.target && e.target.closest && e.target.closest(".repo-gact button")) return; if (openLtvGroups[code]) delete openLtvGroups[code]; else openLtvGroups[code] = true; renderLiveTvGroups(); });' +
    '    ga.append(gc, gBtn); gh.append(gt, ga); grp.appendChild(gh);' +
    '    if (grpOpen) {' +
    '      const dw = document.createElement("div"); dw.className = "src-drawer"; dw.style.borderTop = "0";' +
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
    '  const reqKey = ls.join(",");' +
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
    '    const note = document.createElement("div"); note.className = "lim-hint"; note.style.padding = "4px 2px"; note.textContent = t("ktSourcesHintOff");' +
    '    ktGroupsEl.appendChild(note);' +
    '    return;' +
    '  }' +
    '  const ls = langOrder.length ? langOrder.slice() : ["en", "tr"];' +
    '  const dispLangs = orderedLangs(ls, hubSortSel.value);' +
    '  const hasAnyLoaded = dispLangs.some(c => Array.isArray(ktByLang[c]));' +
    '  if (!hasAnyLoaded && ktLoading) {' +
    '    if (ktSrcCountEl) ktSrcCountEl.textContent = "...";' +
    '    const note = document.createElement("div"); note.className = "lim-hint"; note.style.padding = "4px 2px"; note.textContent = t("ktLoading");' +
    '    ktGroupsEl.appendChild(note);' +
    '    return;' +
    '  }' +
    '  const q = ktSearchEl ? String(ktSearchEl.value || "").trim().toLowerCase() : "";' +
    '  let totalCh = 0, activeCh = 0, totalLive = 0;' +
    '  dispLangs.forEach(code => {' +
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
    '    if (Object.prototype.hasOwnProperty.call(FLAG_SVGS, code)) flagSp.innerHTML = FLAG_SVGS[code];' +
    '    const titleTxt = document.createElement("span"); titleTxt.className = "repo-gtog-txt"; titleTxt.textContent = code.toUpperCase() + " Kick & Twitch · " + locLangName(code);' +
    '    gt.append(chev, flagSp, titleTxt);' +
    '    const ga = document.createElement("span"); ga.className = "repo-gact";' +
    '    const gc = document.createElement("span"); gc.className = "count";' +
    '    gc.textContent = tf("ktLiveCount", { live: gLive, on: gOn, total: chs.length });' +
    '    const gBtn = document.createElement("button"); gBtn.type = "button"; gBtn.className = "link-btn"; gBtn.textContent = langDisabled ? t("allOn") : t("allOff");' +
    '    gBtn.addEventListener("click", (e) => { e.stopPropagation(); if (langDisabled) { offLtvSet.delete(langKey); allChs.forEach(c => offLtvSet.delete(c.key)); } else { offLtvSet.add(langKey); } renderKtGroups(); syncOutputUrl(true); });' +
    '    gh.addEventListener("click", (e) => { if (e.target && e.target.closest && e.target.closest(".repo-gact button")) return; if (openKtGroups[code]) delete openKtGroups[code]; else openKtGroups[code] = true; renderKtGroups(); });' +
    '    ga.append(gc, gBtn); gh.append(gt, ga); grp.appendChild(gh);' +
    '    if (grpOpen) {' +
    '      const dw = document.createElement("div"); dw.className = "src-drawer"; dw.style.borderTop = "0";' +
    '      const chips = document.createElement("div"); chips.className = "src-chips";' +
    '      if (!chs.length) {' +
    '        const empty = document.createElement("div"); empty.className = "lim-hint"; empty.textContent = t("ktEmpty"); dw.appendChild(empty);' +
    '      } else {' +
    '        chs.forEach(c => {' +
    '          const isOff = langDisabled || offLtvSet.has(c.key);' +
    '          const btn = document.createElement("button"); btn.type = "button"; btn.className = "src-chip" + (isOff ? " is-off" : ""); btn.setAttribute("aria-pressed", String(!isOff));' +
    '          const nm = document.createElement("span"); nm.textContent = c.name;' +
    '          const sub = document.createElement("span"); sub.className = "src-chip-sub";' +
    '          sub.style.color = c.platform === "Kick" ? "#4ade80" : "#c084fc";' +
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
    '  if (torMode !== "inline") return base;' +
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
    '  if (typeof openHeroSelect !== "undefined" && openHeroSelect && torGroupsEl.contains(openHeroSelect.wrap)) closeHeroSelect(openHeroSelect, false);' +
    '  torGroupsEl.innerHTML = "";' +
    '  if (typeof heroSelectApi !== "undefined" && Array.isArray(heroSelectApi)) { for (let i = heroSelectApi.length - 1; i >= 0; i--) { if (!heroSelectApi[i].wrap.isConnected) heroSelectApi.splice(i, 1); } }' +
    '  const torOnVal = Boolean(torOnEl && torOnEl.checked);' +
    '  if (!torOnVal) {' +
    '    torGroupsEl.classList.remove("has-open");' +
    '    if (torSrcCountEl) torSrcCountEl.textContent = "0";' +
    '    const note = document.createElement("div"); note.className = "lim-hint"; note.style.padding = "4px 2px"; note.textContent = t("torSourcesHintOff");' +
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
    '    const titleTxt = document.createElement("span"); titleTxt.className = "tor-name"; titleTxt.textContent = s.name;' +
    '    const kindTag = document.createElement("span"); kindTag.className = "tor-kind"; kindTag.textContent = s.kind || "Torrent";' +
    '    gm.append(sw, titleTxt, kindTag);' +
    '    if (hasOv) { const ovTag = document.createElement("span"); ovTag.className = "tor-ov-pill"; ovTag.textContent = t("torOvBadge"); gm.appendChild(ovTag); }' +
    '    else if (torMode === "inline") { const aTag = document.createElement("span"); aTag.className = "tor-auto-pill"; aTag.textContent = "Oto · Lanettirr"; gm.appendChild(aTag); }' +
    '    else { const dTag = document.createElement("span"); dTag.className = "tor-def-pill"; dTag.textContent = "Varsayılan"; gm.appendChild(dTag); }' +
    '    const ovBtn = document.createElement("button"); ovBtn.type = "button"; ovBtn.className = "tor-ov-btn" + (isOpen ? " is-open" : "") + (hasOv ? " has-ov" : "");' +
    '    const ovLbl = document.createElement("span"); ovLbl.textContent = t("torOvBtn");' +
    '    ovBtn.appendChild(ovLbl);' +
    '    ovBtn.insertAdjacentHTML("beforeend", "<svg viewBox=\\"0 0 16 16\\" fill=\\"none\\" stroke=\\"currentColor\\" stroke-width=\\"1.8\\" stroke-linecap=\\"round\\" stroke-linejoin=\\"round\\"><path d=\\"M4 6l4 4 4-4\\"/></svg>");' +
    '    ovBtn.addEventListener("click", (e) => { e.stopPropagation(); if (openTorOv[s.id]) delete openTorOv[s.id]; else openTorOv[s.id] = true; renderTorSources(); });' +
    '    gh.addEventListener("click", (e) => { if (e.target && e.target.closest && (e.target.closest(".tor-ov-btn") || e.target.closest(".switch-wrap"))) return; if (openTorOv[s.id]) delete openTorOv[s.id]; else openTorOv[s.id] = true; renderTorSources(); });' +
    '    gh.append(gm, ovBtn); grp.appendChild(gh);' +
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
    '            if (typeof mountHeroSelect === "function" && typeof heroSelectApi !== "undefined" && Array.isArray(heroSelectApi)) mountHeroSelect(sel, { full: false, minWidth: 146 });' +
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
    '        if (typeof mountHeroSelect === "function" && typeof heroSelectApi !== "undefined" && Array.isArray(heroSelectApi)) mountHeroSelect(pSel, { full: false, minWidth: 152 });' +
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
    '          ch.textContent = it.name;' +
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
    '      const rs = document.createElement("span"); rs.className = "repo-sub"; rs.textContent = locRepoSub(r);' +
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
    '      const bL = document.createElement("button"); bL.type = "button"; bL.className = "mv-btn"; bL.textContent = "\u2039"; bL.title = t("moveLeft"); bL.disabled = idx === 0;' +
    '      bL.addEventListener("click", () => { if (idx > 0) { const arr = ls.slice(); [arr[idx-1], arr[idx]] = [arr[idx], arr[idx-1]]; langOrder = arr; renderRepoGroups(); renderHubOrder(); renderPreview(); syncOutputUrl(true); } });' +
    '      const num = document.createElement("span"); num.className = "h-num"; num.textContent = (idx + 1) + ".";' +
    '      const lbl = document.createElement("span"); lbl.textContent = code.toUpperCase() + " Hub";' +
    '      const bR = document.createElement("button"); bR.type = "button"; bR.className = "mv-btn"; bR.textContent = "\u203a"; bR.title = t("moveRight"); bR.disabled = idx === ls.length - 1;' +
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
    '  previewChips.innerHTML = "";' +
    '  if (installMode === "nuvio") {' +
    '    previewHint.textContent = t("previewNuvio");' +
    '    const showMix = mixOnEl && mixOnEl.checked && mixMode === "mixhub";' +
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
    '    if (liveTvOnEl && liveTvOnEl.checked) {' +
    '      const lc = document.createElement("span");' +
    '      lc.className = "p-chip";' +
    '      lc.textContent = "Live TV";' +
    '      previewChips.appendChild(lc);' +
    '    }' +
    '    if (trCatOnEl && trCatOnEl.checked) {' +
    '      const tc = document.createElement("span");' +
    '      tc.className = "p-chip";' +
    '      tc.textContent = t("catPreview");' +
    '      previewChips.appendChild(tc);' +
    '    }' +
    '  } else if (installMode === "cs3") {' +
    '    previewHint.textContent = t("previewCs3");' +
    '    const h = document.createElement("span"); h.className = "p-chip is-head"; h.textContent = "CloudStream 3"; previewChips.appendChild(h);' +
    '    dispLangs.forEach(code => { const c = document.createElement("span"); c.className = "p-chip"; c.textContent = code.toUpperCase(); previewChips.appendChild(c); });' +
    '  } else {' +
    '    previewHint.textContent = t("previewAio");' +
    '    const h = document.createElement("span"); h.className = "p-chip is-head"; h.textContent = "Stremio"; previewChips.appendChild(h);' +
    '    dispLangs.forEach(code => { const c = document.createElement("span"); c.className = "p-chip"; c.textContent = code.toUpperCase(); previewChips.appendChild(c); });' +
    '  }' +
    '}' +
    'function syncOutputUrl(persistLocal) {' +
    '  if (persistLocal === undefined) persistLocal = true;' +
    '  const ls = langOrder.length ? langOrder.slice() : ["en", "tr"];' +
    '  const hsort = hubSortSel.value;' +
    '  const dispLangs = orderedLangs(ls, hsort);' +
    '  const qPicked = qInputs.filter(i => i.checked).map(i => i.value);' +
    '  const qs = qPicked.length ? qPicked : ["2160p", "1440p", "1080p", "720p"];' +
    '  const allMode = qlimAllToggle.checked;' +
    '  const qlimAllVal = clamp(qlimAllInp.value, 0, 50);' +
    '  const hubLimVal = clamp(hubLimInp.value, 0, 200);' +
    '  const toVal = clamp(timeoutInp.value, 10, 90);' +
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
    '  parts.push("to=" + toVal);' +
    '  if (hubSeqOnEl.checked) parts.push("hseq=1");' +
    '  if (fbOn) { parts.push("fb=1"); parts.push("fbto=" + fbVal); }' +
    '  const mOn = !!(mixOnEl && mixOnEl.checked);' +
    '  const mOnly = !!(mixOnlyOnEl && mixOnlyOnEl.checked);' +
    '  const mLim = clamp(mixLim, 1, 3);' +
    '  const mBy = (mixBySel && mixBySel.value) || "qual";' +
    '  const mAud = (mixAudSel && mixAudSel.value) || "audio";' +
    '  const mSync = mixSyncOnEl ? mixSyncOnEl.checked : true;' +
    '  const mLangs = [...mixLangsSet].filter(c => ls.includes(c));' +
    '  if (mOn) {' +
    '    parts.push("mix=1");' +
    '    parts.push("mixm=" + mixMode);' +
    '    if (mixMode === "mixhub" && mOnly) parts.push("mixonly=1");' +
    '    if (mixMode === "mixhub") parts.push("mixlim=" + mLim);' +
    '    parts.push("mixby=" + mBy);' +
    '    parts.push("mixaud=" + mAud);' +
    '    parts.push("mixsc=" + mixScope);' +
    '    if (mixScope === "custom" && mLangs.length) parts.push("mixl=" + mLangs.join(","));' +
    '    if (!mSync) parts.push("mixsync=0");' +
    '  }' +
    '  const ltvOn = !liveTvOnEl || liveTvOnEl.checked;' +
    '  if (!ltvOn) parts.push("ltv=0");' +
    '  const ktOnVal = !ktOnEl || ktOnEl.checked;' +
    '  const selKtPlats = ktPlatInputs.length ? ktPlatInputs.filter(i => i.checked).map(i => i.dataset.ktplat) : [];' +
    '  const ktEffOn = ktOnVal && (!ktPlatInputs.length || selKtPlats.length > 0);' +
    '  if (!ktEffOn) parts.push("kt=0"); else if (!ltvOn) parts.push("kt=1");' +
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
    '  const torMinSeedVal = torMinSeedInp ? clamp(torMinSeedInp.value, 0, 500) : 40;' +
    '  const torDebridVal = torDebridSel ? String(torDebridSel.value || "").trim().toLowerCase() : "";' +
    '  const torDebridKeyVal = (torDebridVal && torDebridKeyInp) ? String(torDebridKeyInp.value || "").trim().slice(0, 256) : "";' +
    '  const offTorList = [...offTorSet].sort();' +
    '  const torOvKeys = Object.keys(torOvState || {});' +
    '  parts.push("torms=" + torMinSeedVal);' +
    '  if (torDebridVal) { parts.push("tordb=" + encodeURIComponent(torDebridVal)); if (torDebridKeyVal) parts.push("tordbk=" + encodeURIComponent(torDebridKeyVal)); }' +
    '  if (torOnVal) {' +
    '    parts.push("tor=1");' +
    '    parts.push("torm=" + (torMode === "hub" ? "hub" : "inline"));' +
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
    '    if (trCatMerge) parts.push("trcatj=1");' +
    '  }' +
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
    '      localStorage.setItem(STORAGE_KEY, JSON.stringify({ langs: langOrder.slice(), quals: qPicked.slice(), qlm: allMode ? "all" : "per", qlim: qlimAllVal, qmap: qmapObj, hublim: hubLimVal, ssort, hsort, hseq: hubSeqOnEl.checked, fb: fbOn, fbto: fbVal, to: toVal, ltv: ltvOn, kt: ktOnVal, ktplats: selKtPlats, ltvcats: selLtvCats, offltv: [...offLtvSet], tor: torOnVal, torm: torMode, torms: torMinSeedVal, tordb: torDebridVal, tordbk: torDebridKeyVal, offtor: offTorList, torov: torOvState, trcat: trcOn, trcatl: selTrCats, trcatm: trCatLangMode, trcatj: trCatMerge, dubonly: dubOnlyVal, mix: mOn, mixm: mixMode, mixonly: mOnly, mixlim: mLim, mixby: mBy, mixaud: mAud, mixsc: mixScope, mixl: mLangs, mixsync: mSync, off: [...disabledRepos], offp: [...disabledProvs] }));' +
    '    } catch (_e) {}' +
    '    saveUiPrefs();' +
    '  }' +
    '  const cfg = parts.join("&");' +
    '  lastCfgStr = cfg;' +
    '  if (savedCfgSnapshot === null) savedCfgSnapshot = cfg;' +
    '  const sb = document.getElementById("saveBtn"); if (sb) sb.classList.toggle("is-dirty", savedCfgSnapshot !== cfg);' +
    '  const baseOrigin = getActiveOrigin();' +
    '  const url = linkMode === "saved" ? (installMode === "nuvio" ? (baseOrigin + "/saved/nuvio-repo/manifest.json") : (installMode === "cs3" ? (baseOrigin + "/saved/cs3/repo.json") : (baseOrigin + "/saved/manifest.json"))) : (installMode === "nuvio" ? (baseOrigin + "/c/" + encodeURIComponent(cfg) + "/nuvio-repo/manifest.json") : (installMode === "cs3" ? (baseOrigin + "/c/" + encodeURIComponent(cfg) + "/cs3/repo.json") : (baseOrigin + "/c/" + encodeURIComponent(cfg + "&mode=direct") + "/manifest.json")));' +
    '  if (catAddonBoxEl) {' +
    '    const showCatAddon = ltvOn || ktOnVal || trcOn;' +
    '    catAddonBoxEl.classList.toggle("hidden", !showCatAddon);' +
    '    if (catAddonTitleEl) {' +
    '      const titleKey = ((ltvOn || ktOnVal) && trcOn) ? "catAddonTitleBoth" : ((ltvOn || ktOnVal) ? "catAddonTitleLive" : "catAddonTitle");' +
    '      catAddonTitleEl.setAttribute("data-i18n", titleKey);' +
    '      catAddonTitleEl.textContent = t(titleKey);' +
    '    }' +
    '    if (catAddonUrlEl) catAddonUrlEl.value = linkMode === "saved" ? (baseOrigin + "/saved/catalogs/manifest.json") : (baseOrigin + "/c/" + encodeURIComponent(cfg) + "/catalogs/manifest.json");' +
    '  }' +
    '  document.getElementById("saveBtn").classList.toggle("hidden", linkMode !== "saved");' +
    '  out.textContent = url;' +
    '  if (typeof renderQrIfOpen === "function") renderQrIfOpen(url);' +
    '  sbtn.classList.toggle("hidden", installMode === "nuvio");' +
    '  const sbtnLbl = document.getElementById("stremioBtnLbl");' +
    '  if (sbtnLbl) sbtnLbl.textContent = t(installMode === "cs3" ? "cs3Btn" : "stremioBtn");' +
    '  sbtn.href = (installMode === "cs3" ? "cloudstreamrepo://" : "stremio://") + url.replace("https://", "").replace("http://", "");' +
    '}' +
    'function renderAll(persistLocal) {' +
    '  syncControlStates();' +
    '  renderSortList();' +
    '  renderRepoGroups();' +
    '  renderLiveTvGroups();' +
    '  renderKtGroups();' +
    '  renderTorSources();' +
    '  renderHubOrder();' +
    '  renderPreview();' +
    '  syncOutputUrl(persistLocal);' +
    '}' +
    'function bindClampedNumber(inp, min, max) {' +
    '  inp.addEventListener("input", () => { syncControlStates(); syncOutputUrl(true); });' +
    '  const commit = () => { inp.value = clamp(inp.value, min, max); syncControlStates(); syncOutputUrl(true); };' +
    '  inp.addEventListener("change", commit);' +
    '  inp.addEventListener("blur", commit);' +
    '}' +
    'inputs.forEach(i => i.addEventListener("change", () => { syncControlStates(); renderRepoGroups(); renderLiveTvGroups(); renderKtGroups(); renderTorSources(); loadKtChannels(false); renderHubOrder(); renderPreview(); syncOutputUrl(true); }));' +
    'qInputs.forEach(i => i.addEventListener("change", () => { syncControlStates(); if (torMode === "inline") renderTorSources(); syncOutputUrl(true); }));' +
    'qlimAllToggle.addEventListener("change", () => { syncControlStates(); if (torMode === "inline") renderTorSources(); syncOutputUrl(true); });' +
    'bindClampedNumber(qlimAllInp, 0, 50);' +
    'bindClampedNumber(hubLimInp, 0, 200);' +
    'qMapInputs.forEach(i => bindClampedNumber(i, 0, 50));' +
    'document.querySelectorAll("#sortPresets .qchip").forEach(b => b.addEventListener("click", () => { sortState = parseSortUi(b.dataset.sp); renderSortList(); if (torMode === "inline") renderTorSources(); syncOutputUrl(true); }));' +
    'hubSortSel.addEventListener("change", () => { renderRepoGroups(); renderHubOrder(); renderPreview(); syncOutputUrl(true); });' +
    'hubSeqOnEl.addEventListener("change", () => { syncControlStates(); syncOutputUrl(true); });' +
    'failoverOnEl.addEventListener("change", () => { syncControlStates(); syncOutputUrl(true); });' +
    'if (liveTvOnEl) liveTvOnEl.addEventListener("change", () => { if (ltvCatChipsEl) ltvCatChipsEl.classList.toggle("hidden", !liveTvOnEl.checked); renderLiveTvGroups(); renderPreview(); syncOutputUrl(true); });' +
    'if (ktOnEl) ktOnEl.addEventListener("change", () => { if (ktPlatChipsEl) ktPlatChipsEl.classList.toggle("hidden", !ktOnEl.checked); if (ktOnEl.checked) loadKtChannels(false); renderKtGroups(); renderPreview(); syncOutputUrl(true); });' +
    'ktPlatInputs.forEach(inp => inp.addEventListener("change", () => { const lb = inp.closest(".trcat-chip"); if (lb) lb.classList.toggle("is-on", inp.checked); renderKtGroups(); syncOutputUrl(true); }));' +
    'if (ktAllOnBtn) ktAllOnBtn.addEventListener("click", () => { ktPlatInputs.forEach(inp => setKtPlatChecked(inp.dataset.ktplat, true)); for (const k of [...offLtvSet]) { if (k === "kt" || k.startsWith("kt:") || k.startsWith("kt_")) offLtvSet.delete(k); } renderKtGroups(); syncOutputUrl(true); });' +
    'if (ktAllOffBtn) ktAllOffBtn.addEventListener("click", () => { const ls = langOrder.length ? langOrder.slice() : ["en", "tr"]; ls.forEach(c => offLtvSet.add("kt_" + c)); renderKtGroups(); syncOutputUrl(true); });' +
    'if (ktSearchEl) ktSearchEl.addEventListener("input", () => { renderKtGroups(); });' +
    'if (torOnEl) torOnEl.addEventListener("change", () => { if (torSettingsBox) torSettingsBox.classList.toggle("hidden", !torOnEl.checked); renderTorSources(); renderPreview(); syncOutputUrl(true); });' +
    'document.querySelectorAll(".seg button[data-tormode]").forEach(b => b.addEventListener("click", () => { torMode = b.dataset.tormode === "inline" ? "inline" : "hub"; document.querySelectorAll(".seg button[data-tormode]").forEach(x => x.classList.toggle("is-active", x.dataset.tormode === torMode)); if (torModeHint) { const hk = torMode === "inline" ? "torModeInlineHint" : "torModeHubHint"; torModeHint.dataset.i18n = hk; torModeHint.textContent = t(hk); } renderTorSources(); renderPreview(); syncOutputUrl(true); }));' +
    'if (torAllOnBtn) torAllOnBtn.addEventListener("click", () => { offTorSet.clear(); renderTorSources(); syncOutputUrl(true); });' +
    'if (torAllOffBtn) torAllOffBtn.addEventListener("click", () => { TOR_SOURCES.forEach(s => offTorSet.add(s.id)); renderTorSources(); syncOutputUrl(true); });' +
    'ltvCatInputs.forEach(inp => inp.addEventListener("change", () => { const lb = inp.closest(".trcat-chip"); if (lb) lb.classList.toggle("is-on", inp.checked); syncOutputUrl(true); }));' +
    'if (ltvAllOnBtn) ltvAllOnBtn.addEventListener("click", () => { for (const k of [...offLtvSet]) { if (k !== "kt" && !k.startsWith("kt:") && !k.startsWith("kt_")) offLtvSet.delete(k); } renderLiveTvGroups(); syncOutputUrl(true); });' +
    'if (ltvAllOffBtn) ltvAllOffBtn.addEventListener("click", () => { const ls = langOrder.length ? langOrder.slice() : ["en", "tr"]; ls.forEach(c => offLtvSet.add(c)); renderLiveTvGroups(); syncOutputUrl(true); });' +
    'if (ltvSearchEl) ltvSearchEl.addEventListener("input", () => { renderLiveTvGroups(); });' +
    'if (dubOnlyOnEl) dubOnlyOnEl.addEventListener("change", () => { syncOutputUrl(true); });' +
    'document.querySelectorAll(".seg button[data-trcatlang]").forEach(b => b.addEventListener("click", () => { trCatLangMode = b.dataset.trcatlang === "all" ? "all" : "single"; document.querySelectorAll(".seg button[data-trcatlang]").forEach(x => x.classList.toggle("is-active", x.dataset.trcatlang === trCatLangMode)); syncTrCatHints(); syncOutputUrl(true); }));' +
    'document.querySelectorAll(".seg button[data-trcatmerge]").forEach(b => b.addEventListener("click", () => { trCatMerge = b.dataset.trcatmerge === "1"; document.querySelectorAll(".seg button[data-trcatmerge]").forEach(x => x.classList.toggle("is-active", (x.dataset.trcatmerge === "1") === trCatMerge)); syncTrCatHints(); syncOutputUrl(true); }));' +
    'if (trCatOnEl) trCatOnEl.addEventListener("change", () => { if (trCatChipsEl) trCatChipsEl.classList.toggle("hidden", !trCatOnEl.checked); renderPreview(); syncOutputUrl(true); });' +
    'trCatInputs.forEach(inp => inp.addEventListener("change", () => { const lb = inp.closest(".trcat-chip"); if (lb) lb.classList.toggle("is-on", inp.checked); syncOutputUrl(true); }));' +
    'bindClampedNumber(failoverInp, 5, 45);' +
    'bindClampedNumber(timeoutInp, 10, 90);' +
    'if (torMinSeedInp) bindClampedNumber(torMinSeedInp, 0, 500);' +
    'if (torDebridSel) torDebridSel.addEventListener("change", () => { syncControlStates(); syncOutputUrl(true); });' +
    'if (torDebridKeyInp) torDebridKeyInp.addEventListener("input", () => { syncOutputUrl(true); });' +
    'if (mixOnEl) mixOnEl.addEventListener("change", () => { syncControlStates(); renderPreview(); syncOutputUrl(true); });' +
    'if (mixOnQuickEl) mixOnQuickEl.addEventListener("change", () => { if (mixOnEl) mixOnEl.checked = mixOnQuickEl.checked; syncControlStates(); renderPreview(); syncOutputUrl(true); });' +
    'if (mixOnlyOnEl) mixOnlyOnEl.addEventListener("change", () => { syncControlStates(); renderPreview(); syncOutputUrl(true); });' +
    'if (mixSyncOnEl) mixSyncOnEl.addEventListener("change", () => { syncOutputUrl(true); });' +
    'if (mixBySel) mixBySel.addEventListener("change", () => { syncOutputUrl(true); });' +
    'if (mixAudSel) mixAudSel.addEventListener("change", () => { syncOutputUrl(true); });' +
    'document.querySelectorAll(".seg button[data-mixmode]").forEach(b => b.addEventListener("click", () => { mixMode = b.dataset.mixmode === "mixhub" ? "mixhub" : "hub"; syncControlStates(); renderPreview(); syncOutputUrl(true); }));' +
    'document.querySelectorAll(".seg button[data-mixlim]").forEach(b => b.addEventListener("click", () => { mixLim = clamp(b.dataset.mixlim, 1, 3); syncControlStates(); syncOutputUrl(true); }));' +
    'document.querySelectorAll(".seg button[data-mixscope]").forEach(b => b.addEventListener("click", () => { mixScope = b.dataset.mixscope === "custom" ? "custom" : "all"; syncControlStates(); syncOutputUrl(true); }));' +
    'document.querySelectorAll(".step-btn").forEach(btn => btn.addEventListener("click", () => {' +
    '  const inp = document.getElementById(btn.dataset.target);' +
    '  if (!inp) return;' +
    '  const delta = parseInt(btn.dataset.step, 10) || 0;' +
    '  inp.value = clamp((parseInt(inp.value, 10) || 0) + delta, parseInt(inp.min, 10) || 0, parseInt(inp.max, 10) || 200);' +
    '  syncControlStates(); syncOutputUrl(true);' +
    '}));' +
    'document.querySelectorAll("[data-qgroup=qlimAll] .qchip").forEach(btn => btn.addEventListener("click", () => { qlimAllInp.value = btn.dataset.val; syncControlStates(); syncOutputUrl(true); }));' +
    'document.querySelectorAll("[data-qgroup=hubLim] .qchip").forEach(btn => btn.addEventListener("click", () => { hubLimInp.value = btn.dataset.val; syncControlStates(); syncOutputUrl(true); }));' +
    'document.querySelectorAll("[data-qgroup=timeoutSec] .qchip").forEach(btn => btn.addEventListener("click", () => { timeoutInp.value = btn.dataset.val; syncControlStates(); syncOutputUrl(true); }));' +
    'document.querySelectorAll("[data-qgroup=failoverSec] .qchip").forEach(btn => btn.addEventListener("click", () => { failoverInp.value = btn.dataset.val; syncControlStates(); syncOutputUrl(true); }));' +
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
    '  if (!arr.length) { const sp = document.createElement("span"); sp.className = "count is-plain"; sp.textContent = t("blEmpty"); blListEl.appendChild(sp); return; }' +
    '  arr.forEach(it => {' +
    '    const row = document.createElement("div"); row.className = "bl-item";' +
    '    const meta = document.createElement("div"); meta.className = "bl-meta";' +
    '    const top = document.createElement("div"); top.className = "bl-top";' +
    '    const prov = document.createElement("span"); prov.className = "bl-prov"; prov.textContent = it.provider || t("blUrlEntry");' +
    '    const tag = document.createElement("span"); const isAuto = String(it.reason || "").startsWith("auto"); tag.className = "bl-tag " + (isAuto ? "is-auto" : "is-man");' +
    '    tag.textContent = it.reason === "auto_timeout" ? t("blAutoTimeout") : it.reason === "auto_error" ? t("blAutoError") : t("blManual");' +
    '    const mk = document.createElement("span"); mk.className = "bl-tag"; mk.textContent = it.mediaKey === "*" ? t("blAllMedia") : (it.mediaLabel || it.mediaKey);' +
    '    top.append(prov, tag, mk);' +
    '    const sub = document.createElement("div"); sub.className = "bl-sub";' +
    '    const dt = it.createdAt ? new Date(it.createdAt).toLocaleString(activeLocale()) : "";' +
    '    sub.textContent = [it.url || "", dt].filter(Boolean).join(" · ");' +
    '    meta.append(top, sub);' +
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
    'async function loadBlacklistUi() { try { const r = await apiFetch("/api/blacklist"); if (!r.ok) throw new Error("HTTP " + r.status); const j = await r.json(); renderBlacklist(j.items); } catch (_e) { lastBlItems = null; blListEl.innerHTML = ""; const sp = document.createElement("span"); sp.className = "count is-plain"; sp.textContent = t("blReadErr"); blListEl.appendChild(sp); } }' +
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
    'const lanBoxEl = document.getElementById("lanBox");' +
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
    '  if (lanBoxEl) lanBoxEl.classList.toggle("is-on", on);' +
    '  if (lanAccessToggle) { lanAccessToggle.checked = on; lanAccessToggle.disabled = Boolean(lanState.envLocked || lanBusy); }' +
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
    '  lanBusy = true; lanErrMsg = ""; renderLanUi();' +
    '  try {' +
    '    const r = await apiFetch("/api/network/lan", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled: next }) });' +
    '    const j = await r.json().catch(() => null);' +
    '    if (!r.ok || !j || !j.ok) throw new Error((j && j.error) || ("HTTP " + r.status));' +
    '    lanState = Object.assign({}, lanState, j);' +
    '    if (lanState.enabled && lanState.ips && lanState.ips.length) { hostMode = "lan"; activeLanIp = activeLanIp && lanState.ips.some(x => x.ip === activeLanIp) ? activeLanIp : (lanState.primaryIp || lanState.ips[0].ip); }' +
    '    else { hostMode = "local"; }' +
    '    saveUiPrefs();' +
    '  } catch (err) {' +
    '    lanErrMsg = tf("lanErrToggle", { err: (err && err.message) || "error" });' +
    '    lanState.enabled = !next;' +
    '  } finally {' +
    '    lanBusy = false; renderLanUi(); syncOutputUrl(false);' +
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
    '    if (res.ok) { savedCfgSnapshot = lastCfgStr; const sb = document.getElementById("saveBtn"); if (sb) sb.classList.remove("is-dirty"); }' +
    '    if (res.ok && !silent) setStatus(t("stSaved"), 3500, false);' +
    '    else if (!res.ok && !silent) setStatus(t("stSaveErr"), 3500, true);' +
    '    return res.ok;' +
    '  } catch (_e) { if (!silent) setStatus(t("stSaveErr"), 3500, true); return false; }' +
    '}' +
    'document.getElementById("saveBtn").addEventListener("click", () => saveToServer(false));' +
    'sbtn.addEventListener("click", async (e) => {' +
    '  if (linkMode === "saved") {' +
    '    e.preventDefault();' +
    '    await saveToServer(true);' +
    '    window.location.href = sbtn.href;' +
    '  }' +
    '});' +
    'document.getElementById("presetTrEn").addEventListener("click", () => {' +
    '  inputs.forEach(i => i.checked = (i.value === "tr" || i.value === "en"));' +
    '  langOrder = ["en", "tr"];' +
    '  syncControlStates(); renderRepoGroups(); renderLiveTvGroups(); renderHubOrder(); renderPreview(); syncOutputUrl(true);' +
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
    'document.getElementById("copyBtn").addEventListener("click", async () => {' +
    '  if (linkMode === "saved") await saveToServer(true);' +
    '  const copied = await copyText(out.textContent);' +
    '  setStatus(copied ? (linkMode === "saved" ? t("stSavedCopied") : t("stCopied")) : t("stSelectCopy"), copied ? 2500 : 3000, false);' +
    '});' +
    'if (catAddonCopyEl) catAddonCopyEl.addEventListener("click", async () => {' +
    '  if (linkMode === "saved") await saveToServer(true);' +
    '  const ok = await copyText(catAddonUrlEl ? catAddonUrlEl.value : "");' +
    '  setStatus(ok ? t("catAddonCopied") : t("bkCopyFail"), 2500, !ok);' +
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
    '    if (ds) { ds.textContent = t("donateCopied"); ds.classList.add("is-show"); clearTimeout(donTimer); donTimer = setTimeout(() => { ds.classList.remove("is-show"); }, 2200); }' +
    '  } else {' +
    '    if (ds) { ds.textContent = t("stSelectCopy"); ds.classList.add("is-show"); clearTimeout(donTimer); donTimer = setTimeout(() => { ds.classList.remove("is-show"); }, 2800); }' +
    '  }' +
    '}));' +
    'if (uiLangSel) uiLangSel.addEventListener("change", () => { applyUiLang(uiLangSel.value, true); saveUiPrefs(); });' +
    'var heroSelectApi = [];' +
    'var openHeroSelect = null;' +
    'function closeHeroSelect(api, focusTrigger) {' +
    '  if (!api || !api.open) return;' +
    '  api.open = false;' +
    '  api.trigger.setAttribute("aria-expanded", "false");' +
    '  api.popover.classList.remove("is-open");' +
    '  const pop = api.popover;' +
    '  clearTimeout(api.closeTimer);' +
    '  api.closeTimer = setTimeout(() => { if (!api.open && pop.parentNode) pop.parentNode.removeChild(pop); }, 150);' +
    '  if (openHeroSelect === api) openHeroSelect = null;' +
    '  if (focusTrigger) api.trigger.focus();' +
    '}' +
    'function mountHeroSelect(sel, opts) {' +
    '  if (!sel || sel.dataset.huiMounted) return null;' +
    '  sel.dataset.huiMounted = "1";' +
    '  sel.classList.add("hui-select-native");' +
    '  sel.tabIndex = -1;' +
    '  sel.setAttribute("aria-hidden", "true");' +
    '  const wrap = document.createElement("div");' +
    '  wrap.className = "hui-select " + (opts && opts.full ? "hui-select--full" : "hui-select--compact");' +
    '  sel.parentNode.insertBefore(wrap, sel);' +
    '  wrap.appendChild(sel);' +
    '  const listId = sel.id + "_listbox";' +
    '  const trigger = document.createElement("button");' +
    '  trigger.type = "button";' +
    '  trigger.id = sel.id + "_trigger";' +
    '  trigger.className = "hui-select__trigger";' +
    '  trigger.setAttribute("role", "combobox");' +
    '  trigger.setAttribute("aria-haspopup", "listbox");' +
    '  trigger.setAttribute("aria-expanded", "false");' +
    '  trigger.setAttribute("aria-controls", listId);' +
    '  if (sel.getAttribute("aria-label")) trigger.setAttribute("aria-label", sel.getAttribute("aria-label"));' +
    '  const valSpan = document.createElement("span");' +
    '  valSpan.className = "hui-select__value";' +
    '  const hasPrefix = !!(opts && typeof opts.renderPrefix === "function");' +
    '  let prefixSpan = null;' +
    '  if (hasPrefix) {' +
    '    prefixSpan = document.createElement("span");' +
    '    prefixSpan.className = "hui-select__prefix";' +
    '    prefixSpan.setAttribute("aria-hidden", "true");' +
    '    trigger.appendChild(prefixSpan);' +
    '  }' +
    '  const ind = document.createElement("span");' +
    '  ind.className = "hui-select__indicator";' +
    '  ind.setAttribute("aria-hidden", "true");' +
    '  ind.innerHTML = ' + safeScriptJson('<svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6l4 4 4-4"/></svg>') + ';' +
    '  trigger.appendChild(valSpan);' +
    '  trigger.appendChild(ind);' +
    '  wrap.appendChild(trigger);' +
    '  const popover = document.createElement("div");' +
    '  popover.className = "hui-select__popover";' +
    '  const listbox = document.createElement("div");' +
    '  listbox.className = "hui-listbox";' +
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
    '    const items = [...listbox.querySelectorAll(".hui-option")];' +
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
    '    closeHeroSelect(api, true);' +
    '    if (changed) sel.dispatchEvent(new Event("change", { bubbles: true }));' +
    '  }' +
    '  function renderOptions() {' +
    '    listbox.innerHTML = "";' +
    '    [...sel.options].forEach((o, idx) => {' +
    '      const btn = document.createElement("button");' +
    '      btn.type = "button";' +
    '      btn.id = listId + "_opt_" + idx;' +
    '      btn.className = "hui-option";' +
    '      btn.setAttribute("role", "option");' +
    '      btn.setAttribute("aria-selected", o.value === sel.value ? "true" : "false");' +
    '      if (hasPrefix) {' +
    '        const pHtml = opts.renderPrefix(o.value);' +
    '        if (pHtml) {' +
    '          const pSp = document.createElement("span");' +
    '          pSp.className = "hui-option__prefix";' +
    '          pSp.setAttribute("aria-hidden", "true");' +
    '          pSp.innerHTML = pHtml;' +
    '          btn.appendChild(pSp);' +
    '        }' +
    '      }' +
    '      const lbl = document.createElement("span");' +
    '      lbl.className = "hui-option__label";' +
    '      lbl.textContent = o.textContent;' +
    '      const chk = document.createElement("span");' +
    '      chk.className = "hui-option__check";' +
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
    '    if (rect.bottom < 0 || rect.top > vh) { closeHeroSelect(api, false); return; }' +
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
    '    if (openHeroSelect && openHeroSelect !== api) closeHeroSelect(openHeroSelect, false);' +
    '    clearTimeout(api.closeTimer);' +
    '    renderOptions();' +
    '    if (!popover.parentNode) document.body.appendChild(popover);' +
    '    positionPopover();' +
    '    api.open = true;' +
    '    openHeroSelect = api;' +
    '    trigger.setAttribute("aria-expanded", "true");' +
    '    requestAnimationFrame(() => {' +
    '      if (!api.open) return;' +
    '      popover.classList.add("is-open");' +
    '      const cur = listbox.querySelector("[aria-selected=true]");' +
    '      if (cur) cur.scrollIntoView({ block: "nearest" });' +
    '    });' +
    '  }' +
    '  trigger.addEventListener("click", (e) => { e.preventDefault(); if (api.open) closeHeroSelect(api, false); else openMenu(); });' +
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
    '      closeHeroSelect(api, true);' +
    '    } else if (e.key === "Tab" && api.open) {' +
    '      closeHeroSelect(api, false);' +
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
    '  heroSelectApi.push(api);' +
    '  return api;' +
    '}' +
    'function syncHeroSelects() { heroSelectApi.forEach(a => a.sync()); }' +
    'document.addEventListener("pointerdown", (e) => {' +
    '  if (!openHeroSelect) return;' +
    '  if (openHeroSelect.wrap.contains(e.target) || openHeroSelect.popover.contains(e.target)) return;' +
    '  closeHeroSelect(openHeroSelect, false);' +
    '});' +
    'window.addEventListener("resize", () => { if (openHeroSelect) openHeroSelect.reposition(); });' +
    'window.addEventListener("scroll", (e) => {' +
    '  if (!openHeroSelect) return;' +
    '  if (e.target && openHeroSelect.popover.contains(e.target)) return;' +
    '  openHeroSelect.reposition();' +
    '}, true);' +
    'const AUTO_LANG_ICON = ' + safeScriptJson('<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="var(--primary)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m5 8 6 6"/><path d="m4 14 6-6 2-3"/><path d="M2 5h12"/><path d="M7 2h1"/><path d="m22 22-5-10-5 10"/><path d="M14 18h6"/></svg>') + ';' +
    'function renderUiLangPrefix(code) {' +
    '  if (!code || code === "auto") return AUTO_LANG_ICON;' +
    '  if (Object.prototype.hasOwnProperty.call(FLAG_SVGS, code)) return ' + safeScriptJson('<span class="flag">') + ' + FLAG_SVGS[code] + "</span>";' +
    '  return AUTO_LANG_ICON;' +
    '}' +
    'mountHeroSelect(uiLangSel, { full: false, minWidth: 230, renderPrefix: renderUiLangPrefix });' +
    'mountHeroSelect(hubSortSel, { full: true, minWidth: 220 });' +
    'if (mixBySel) mountHeroSelect(mixBySel, { full: true, minWidth: 220 });' +
    'if (torDebridSel) mountHeroSelect(torDebridSel, { full: false, minWidth: 190 });' +
    'if (mixAudSel) mountHeroSelect(mixAudSel, { full: true, minWidth: 220 });' +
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
    '      if (s.fbto !== undefined) failoverInp.value = clamp(s.fbto, 5, 45);' +
    '      if (s.to !== undefined) timeoutInp.value = clamp(s.to, 10, 90);' +
    '      if (typeof s.mix === "boolean" && mixOnEl) mixOnEl.checked = s.mix;' +
    '      if (s.mixm === "hub" || s.mixm === "mixhub") mixMode = s.mixm;' +
    '      if (typeof s.mixonly === "boolean" && mixOnlyOnEl) mixOnlyOnEl.checked = s.mixonly;' +
    '      if (s.mixlim !== undefined) mixLim = clamp(s.mixlim, 1, 3);' +
    '      if (s.mixby && mixBySel && [...mixBySel.options].some(o => o.value === s.mixby)) mixBySel.value = s.mixby;' +
    '      if (s.mixaud && mixAudSel && [...mixAudSel.options].some(o => o.value === s.mixaud)) mixAudSel.value = s.mixaud;' +
    '      if (s.mixsc === "all" || s.mixsc === "custom") mixScope = s.mixsc;' +
    '      if (Array.isArray(s.mixl)) mixLangsSet = new Set(s.mixl);' +
    '      if (typeof s.mixsync === "boolean" && mixSyncOnEl) mixSyncOnEl.checked = s.mixsync;' +
    '      if (typeof s.ltv === "boolean" && liveTvOnEl) { liveTvOnEl.checked = s.ltv; if (ltvCatChipsEl) ltvCatChipsEl.classList.toggle("hidden", !s.ltv); }' +
    '      if (typeof s.kt === "boolean" && ktOnEl) { ktOnEl.checked = s.kt; if (ktPlatChipsEl) ktPlatChipsEl.classList.toggle("hidden", !s.kt); }' +
    '      if (Array.isArray(s.ktplats) && ktPlatInputs.length) { const ks = new Set(s.ktplats); ktPlatInputs.forEach(inp => { inp.checked = ks.has(inp.dataset.ktplat); const lb = inp.closest(".trcat-chip"); if (lb) lb.classList.toggle("is-on", inp.checked); }); }' +
    '      if (Array.isArray(s.ltvcats) && s.ltvcats.length && ltvCatInputs.length) { const ls2 = new Set(s.ltvcats); ltvCatInputs.forEach(inp => { inp.checked = ls2.has(inp.dataset.ltvcat); const lb = inp.closest(".trcat-chip"); if (lb) lb.classList.toggle("is-on", inp.checked); }); }' +
    '      if (Array.isArray(s.offltv)) offLtvSet = new Set(s.offltv);' +
    '      if (typeof s.tor === "boolean" && torOnEl) { torOnEl.checked = s.tor; if (torSettingsBox) torSettingsBox.classList.toggle("hidden", !s.tor); }' +
    '      if (s.torm === "hub" || s.torm === "inline") { torMode = s.torm; document.querySelectorAll(".seg button[data-tormode]").forEach(x => x.classList.toggle("is-active", x.dataset.tormode === torMode)); }' +
    '      if (s.torms !== undefined && torMinSeedInp) torMinSeedInp.value = clamp(s.torms, 0, 500);' +
    '      if (typeof s.tordb === "string" && torDebridSel && [...torDebridSel.options].some(o => o.value === s.tordb)) torDebridSel.value = s.tordb;' +
    '      if (typeof s.tordbk === "string" && torDebridKeyInp) torDebridKeyInp.value = s.tordbk;' +
    '      if (s.torov && typeof s.torov === "object") torOvState = s.torov;' +
    '      if (Array.isArray(s.offtor)) offTorSet = new Set(s.offtor);' +
    '      if (typeof s.trcat === "boolean" && trCatOnEl) { trCatOnEl.checked = s.trcat; if (trCatChipsEl) trCatChipsEl.classList.toggle("hidden", !s.trcat); }' +
    '      if (s.trcatm === "all" || s.trcatm === "single") { trCatLangMode = s.trcatm; document.querySelectorAll(".seg button[data-trcatlang]").forEach(x => x.classList.toggle("is-active", x.dataset.trcatlang === trCatLangMode)); }' +
    '      if (typeof s.trcatj === "boolean") { trCatMerge = s.trcatj; document.querySelectorAll(".seg button[data-trcatmerge]").forEach(x => x.classList.toggle("is-active", (x.dataset.trcatmerge === "1") === trCatMerge)); }' +
    '      syncTrCatHints();' +
    '      if (Array.isArray(s.trcatl) && s.trcatl.length && trCatInputs.length) { const ts = new Set(s.trcatl); trCatInputs.forEach(inp => { inp.checked = ts.has(inp.dataset.trcat); const lb = inp.closest(".trcat-chip"); if (lb) lb.classList.toggle("is-on", inp.checked); }); }' +
    '      if (typeof s.dubonly === "boolean" && dubOnlyOnEl) dubOnlyOnEl.checked = s.dubonly;' +
    '      if (Array.isArray(s.off)) disabledRepos = new Set(s.off);' +
    '      if (Array.isArray(s.offp)) disabledProvs = new Set(s.offp);' +
    '    }' +
    '  } catch (_e) {}' +
    '}' +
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
    '  bar.classList.add("is-on");' +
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
    '  updCheckBtn.innerHTML = ' + safeScriptJson('<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13.5 8a5.5 5.5 0 1 1-1.35-3.6"/><path d="M13.5 2.5v2.6h-2.6"/></svg>') + ';' +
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
    '    const ico = themePref === "dark" ? ' + safeScriptJson("<svg viewBox=\"0 0 24 24\" width=\"26\" height=\"26\" fill=\"none\"><path d=\"M20.354 15.354A9 9 0 0 1 8.646 3.646 9.003 9.003 0 0 0 12 21a9.003 9.003 0 0 0 8.354-5.646z\" fill=\"#818cf8\"/><circle cx=\"17.5\" cy=\"6.5\" r=\"1.3\" fill=\"#fde047\"/><circle cx=\"14.2\" cy=\"4.2\" r=\".85\" fill=\"#fde047\"/></svg>") + ' : themePref === "light" ? ' + safeScriptJson("<svg viewBox=\"0 0 24 24\" width=\"26\" height=\"26\" fill=\"none\"><circle cx=\"12\" cy=\"12\" r=\"5\" fill=\"#f59e0b\"/><g stroke=\"#fbbf24\" stroke-width=\"2.1\" stroke-linecap=\"round\"><path d=\"M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M18.7 5.3l-1.6 1.6M6.9 17.1l-1.6 1.6\"/></g></svg>") + ' : ' + safeScriptJson("<svg viewBox=\"0 0 24 24\" width=\"20\" height=\"20\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.9\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><rect x=\"3\" y=\"4\" width=\"18\" height=\"12\" rx=\"2.5\"/><path d=\"M8 20h8M12 16v4\"/></svg>") + ';' +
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
    'const TITLE_KEYS = { genel: "navGeneral", kaynaklar: "navSources", siralama: "navSort", gelismis: "navAdvanced", destek: "navHelp", kurulum: "navInstall" };' +
    'if (!app || !links.length || !panes.length) return;' +
    'const KEY = "lanettirr.pane";' +
    'const mq = window.matchMedia ? window.matchMedia("(min-width: 1240px)") : { matches: false };' +
    'const ids = panes.map(p => p.dataset.pane);' +
    'let lastMain = "genel";' +
    'let cur = "genel";' +
    'const valid = (id) => id === "kurulum" || ids.indexOf(id) !== -1;' +
    'function show(id, userNav) {' +
    'if (!valid(id)) id = "genel";' +
    'cur = id;' +
    'if (id !== "kurulum") lastMain = id;' +
    'const mainId = id === "kurulum" ? (mq.matches ? lastMain : "") : id;' +
    'panes.forEach(p => p.classList.toggle("is-active", p.dataset.pane === mainId));' +
    'const navId = (id === "kurulum" && mq.matches) ? lastMain : id;' +
    'links.forEach(a => { const on = a.dataset.pane === navId; a.classList.toggle("is-active", on); if (on) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); });' +
    'if (titleEl) { const tk = TITLE_KEYS[navId] || "navGeneral"; titleEl.setAttribute("data-i18n", tk); titleEl.textContent = t(tk); }' +
    'app.setAttribute("data-pane", id);' +
    'try { localStorage.setItem(KEY, id); } catch (_e) {}' +
    'if (userNav) window.scrollTo({ top: 0, behavior: "auto" });' +
    '}' +
    'function route(initial) {' +
    'const h = decodeURIComponent((location.hash || "").slice(1));' +
    'if (h && valid(h)) { show(h, !initial); return; }' +
    'if (h) {' +
    'const el = document.getElementById(h);' +
    'const host = el && el.closest ? el.closest(".pane[data-pane]") : null;' +
    'if (h === "sec-install") { show("kurulum", !initial); return; }' +
    'if (host) { show(host.dataset.pane, false); el.scrollIntoView({ block: "start" }); return; }' +
    '}' +
    'let saved = "";' +
    'try { saved = localStorage.getItem(KEY) || ""; } catch (_e) {}' +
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
    'function syncBodyScrollLock() {' +
    '  const consentOpen = telemetryConsentModal && !telemetryConsentModal.classList.contains("hidden");' +
    '  const bugOpen = bugReportModal && !bugReportModal.classList.contains("hidden");' +
    '  const suggestOpen = suggestModal && !suggestModal.classList.contains("hidden");' +
    '  document.body.style.overflow = (consentOpen || bugOpen || suggestOpen) ? "hidden" : "";' +
    '}' +
    'function syncTelemetryUi() {' +
    '  const c = telemetryState.consent;' +
    '  if (telemetryConsentToggle) telemetryConsentToggle.checked = c === true;' +
    '  if (telemetryStatusBadge) {' +
    '    telemetryStatusBadge.className = "tel-badge " + (c === true ? "is-on" : c === false ? "is-off" : "is-pending");' +
    '    telemetryStatusBadge.textContent = t(c === true ? "telStatusAccepted" : c === false ? "telStatusDeclined" : "telStatusUndecided");' +
    '  }' +
    '  if (telemetryConsentModal) telemetryConsentModal.classList.toggle("hidden", c !== null);' +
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
    '  if (!bugReportModal) return;' +
    '  if (bugReportMsg) { bugReportMsg.className = "modal-msg hidden"; bugReportMsg.textContent = ""; }' +
    '  if (bugAcceptLogs) bugAcceptLogs.checked = true;' +
    '  bugReportModal.classList.remove("hidden");' +
    '  syncBugSubmitState();' +
    '  syncBodyScrollLock();' +
    '}' +
    'function closeBugModal() {' +
    '  if (!bugReportModal || bugSubmitting) return;' +
    '  bugReportModal.classList.add("hidden");' +
    '  syncBodyScrollLock();' +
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
    '  if (!suggestModal) return;' +
    '  if (suggestMsg) { suggestMsg.className = "modal-msg hidden"; suggestMsg.textContent = ""; }' +
    '  suggestModal.classList.remove("hidden");' +
    '  syncSuggestSubmitState();' +
    '  syncBodyScrollLock();' +
    '  if (suggestTitleInp) suggestTitleInp.focus();' +
    '}' +
    'function closeSuggestModal() {' +
    '  if (!suggestModal || suggestSubmitting) return;' +
    '  suggestModal.classList.add("hidden");' +
    '  syncBodyScrollLock();' +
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
    'document.addEventListener("keydown", (e) => {' +
    '  if (e.key !== "Escape") return;' +
    '  if (telemetryConsentModal && !telemetryConsentModal.classList.contains("hidden")) { e.preventDefault(); return; }' +
    '  if (bugReportModal && !bugReportModal.classList.contains("hidden") && !bugSubmitting) closeBugModal();' +
    '  if (suggestModal && !suggestModal.classList.contains("hidden") && !suggestSubmitting) closeSuggestModal();' +
    '});' +
    'applyUiLang(uiLangPref, false);' +
    'syncHeroSelects();' +
    'renderAll(false);' +
    'loadBlacklistUi();' +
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
    '  const setCrMsg = (txt, cls) => { if (!crMsg) return; crMsg.textContent = txt || ""; crMsg.className = "cr-msg" + (cls ? (" " + cls) : ""); };' +
    '  document.querySelectorAll("#crTypeSeg button[data-crtype]").forEach(b => b.addEventListener("click", () => {' +
    '    crType = b.dataset.crtype === "cs3" ? "cs3" : "nuvio";' +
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
    '      const bdg = document.createElement("span"); bdg.className = "cr-badge"; bdg.textContent = it.type === "cs3" ? "CS3" : "Nuvio";' +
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
    '      const del = document.createElement("button"); del.type = "button"; del.className = "btn btn-flat"; del.style.height = "30px"; del.style.padding = "0 10px"; del.style.fontSize = "11.5px"; del.textContent = t("crRemoveBtn");' +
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
    '      if (r.ok && j.ok) { if (crUrlInp) crUrlInp.value = ""; if (crNameInp) crNameInp.value = ""; if (j.health && j.health.id) crHealthMap[j.health.id] = j.health; renderCustomRepos(j.items); setCrMsg(j.resolved && j.resolvedUrl ? (t("crAdded") + " → " + j.resolvedUrl) : t("crAdded"), "is-ok"); if (!j.health) loadCustomRepoHealth(true); }' +
    '      else setCrMsg((j && j.error) || t("crAddErr"), "is-err");' +
    '    } catch (_e) { setCrMsg(t("crConnErr"), "is-err"); } finally { crAddBtn.disabled = false; }' +
    '  });' +
    '  loadCustomRepos();' +
    '  const bkMsg = document.getElementById("bkMsg");' +
    '  const setBkMsg = (txt, cls) => { if (!bkMsg) return; bkMsg.textContent = txt || ""; bkMsg.className = "cr-msg" + (cls ? (" " + cls) : ""); };' +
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
    '  const closeResetModal = () => { if (resetModal) resetModal.classList.add("hidden"); };' +
    '  if (bkResetBtn && resetModal) bkResetBtn.addEventListener("click", () => resetModal.classList.remove("hidden"));' +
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
    '  const setM3uMsg = (txt, cls) => { if (!m3uMsg) return; m3uMsg.textContent = txt || ""; m3uMsg.className = "cr-msg" + (cls ? (" " + cls) : ""); };' +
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
    '      const del = document.createElement("button"); del.type = "button"; del.className = "btn btn-flat"; del.style.height = "30px"; del.style.padding = "0 10px"; del.style.fontSize = "11.5px"; del.textContent = t("crRemoveBtn");' +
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
    '  rerenderCustomLists = () => { renderCustomRepos(lastCustomRepos); renderCustomM3u(lastCustomM3u); };' +
    '  loadCustomM3u();' +
    '  loadKtChannels();' +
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

