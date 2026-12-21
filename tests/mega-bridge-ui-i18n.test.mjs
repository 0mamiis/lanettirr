import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { createRequire } from 'node:module';

process.env.LANETTIRR_NO_AUTOSTART = '1';

const require = createRequire(import.meta.url);
const { I18N, resolveUiLang } = require('../mega-bridge/configure-i18n.js');
const { renderConfigureHtml } = require('../mega-bridge/configure-ui.js');
const html = renderConfigureHtml('http://127.0.0.1:17410', { langs: ['en', 'tr'] }, {}, {}, { uiLang: 'de' });

test('UI language resolution guards prototype names and honors explicit language precedence', () => {
  assert.equal(resolveUiLang('tr-TR', 'de'), 'de');
  assert.equal(resolveUiLang('tr-TR', 'auto'), 'tr');
  assert.equal(resolveUiLang('tr-TR', 'constructor'), 'tr');
  for (const key of ['constructor', '__proto__', 'toString']) {
    assert.equal(resolveUiLang('de-DE', key), 'de', key);
  }
});

test('all 46 language dictionaries match English keys and placeholders', () => {
  assert.equal(Object.keys(I18N).length, 46);
  const englishKeys = Object.keys(I18N.en).sort();
  const placeholders = value => [...String(value).matchAll(/\{([A-Za-z0-9_]+)\}/g)].map(match => match[1]).sort();
  for (const [language, dictionary] of Object.entries(I18N)) {
    assert.deepEqual(Object.keys(dictionary).sort(), englishKeys, 'key parity for ' + language);
    for (const key of englishKeys) {
      assert.deepEqual(placeholders(dictionary[key]), placeholders(I18N.en[key]), 'placeholder parity for ' + language + '.' + key);
    }
  }
});

test('configure HTML script compiles and emitted code avoids unsupported WebView APIs', () => {
  const scripts = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)].map(match => match[1]);
  assert.ok(scripts.length > 0);
  for (const script of scripts) assert.doesNotThrow(() => new vm.Script(script));
  assert.doesNotMatch(html, /\?\./);
  assert.doesNotMatch(html, /\?\?/);
  assert.doesNotMatch(html, /\.replaceAll\s*\(/);
  assert.doesNotMatch(html, /Object\.fromEntries\s*\(/);
  assert.doesNotMatch(html, /\.flatMap\s*\(/);
  assert.doesNotMatch(html, /Promise\.allSettled\s*\(/);
});

test('configure CSS keeps Android 9 selectors and modal sizing compatible', () => {
  const modal = html.match(/\.modal-backdrop\s*\{([^}]*)\}/);
  assert.ok(modal, 'modal backdrop CSS rule exists');
  for (const declaration of ['top:0', 'right:0', 'bottom:0', 'left:0']) assert.match(modal[1].replace(/\s/g, ''), new RegExp(declaration));
  assert.doesNotMatch(modal[1], /\binset\s*:/i);
  assert.match(html, /\.qual-item:focus-within/);
  assert.doesNotMatch(html, /\.q-item\b/);
  const style = html.match(/<style[^>]*>([\s\S]*?)<\/style>/i);
  assert.ok(style, 'stylesheet exists');
  const rules = [...style[1].matchAll(/([^{}]+)\{[^{}]*\}/g)];
  const topLevelGroups = selector => {
    const groups = [];
    let depth = 0;
    let start = 0;
    let quote = '';
    for (let i = 0; i < selector.length; i++) {
      const char = selector[i];
      if (quote) {
        if (char === quote && selector[i - 1] !== '\\') quote = '';
      } else if (char === '"' || char === "'") quote = char;
      else if (char === '(' || char === '[') depth++;
      else if (char === ')' || char === ']') depth--;
      else if (char === ',' && depth === 0) {
        groups.push(selector.slice(start, i).trim());
        start = i + 1;
      }
    }
    groups.push(selector.slice(start).trim());
    return groups;
  };
  for (const [, selector] of rules) {
    const directFocusVisible = /:focus-visible/.test(selector) && !/:not\(:focus-visible\)/.test(selector);
    if (directFocusVisible || /:has\(/.test(selector)) assert.equal(topLevelGroups(selector).length, 1, selector);
  }
});

test('configure HTML includes copy fallback, emitted regexes and escapes adversarial script payloads', () => {
  const payload = '</script><img src=x onerror=1>';
  const payloadHtml = renderConfigureHtml('http://127.0.0.1:17410', { langs: ['en', 'tr'], cfg: payload }, {}, {}, { uiLang: 'de', adminToken: payload });
  assert.match(payloadHtml, /execCommand\(['"]copy['"]\)/i);
  assert.ok(payloadHtml.includes('/127\\.0\\.0\\.1|localhost/'));
  assert.ok(payloadHtml.includes('/^\\[|\\]$/g'));
  assert.doesNotMatch(payloadHtml, /<img src=x onerror=1>/i);
  assert.equal((payloadHtml.match(/<\/script>/gi) || []).length, 1);
  assert.doesNotMatch(payloadHtml, /verPill/i);
  assert.match(payloadHtml, /EXPLICIT_UI_LANG\s*=\s*"de"/);
});

test('configure HTML startup initializes top-level bindings referenced by applyUiLang before calling it', () => {
  const scripts = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)].map(match => match[1]);
  const mainScript = scripts.join('\n');
  const initCallIdx = mainScript.indexOf('applyUiLang(uiLangPref, false);');
  assert.ok(initCallIdx > 0, 'startup applyUiLang call exists');
  const rerenderDeclIdx = mainScript.indexOf('let rerenderCustomLists = null;');
  assert.ok(rerenderDeclIdx >= 0 && rerenderDeclIdx < initCallIdx, 'rerenderCustomLists must be declared before initial applyUiLang() call to avoid TDZ ReferenceError');
  const guardedIds = [...mainScript.matchAll(/typeof\s+([A-Za-z_$][\w$]*)\s*===\s*["']function["']/g)].map(m => m[1]);
  for (const id of new Set(guardedIds)) {
    const lateLexical = new RegExp('(?:^|[;\\n])\\s*(?:let|const)\\s+' + id + '\\b');
    assert.doesNotMatch(mainScript.slice(initCallIdx), lateLexical, id + ' must not be lexically declared after initial applyUiLang() call');
  }
});

test('BUG-10: configure HTML renders CS3 custom catalog toggle controls and has zero dangling static getElementById references', async () => {
  const fs = await import('node:fs/promises');
  const langCatalog = require('../mega-bridge/lang-repos.json');
  const fullHtml = renderConfigureHtml(
    'http://127.0.0.1:17410',
    { langs: ['en', 'tr'] },
    langCatalog,
    { repos: [] },
    { uiLang: 'tr' }
  );
  assert.match(fullHtml, /id="crCs3OptRow"/);
  assert.match(fullHtml, /id="crCustomCatChk"/);
  assert.match(fullHtml, /data-i18n="crCatOpt"/);
  assert.match(fullHtml, /data-i18n="crCatHint"/);

  const uiSrc = await fs.readFile(new URL('../mega-bridge/configure-ui.js', import.meta.url), 'utf8');
  for (const retiredId of ['catAddonBox', 'catAddonTitleEl', 'catAddonUrl', 'catAddonCopy', 'mixStatusBadge']) {
    assert.doesNotMatch(uiSrc, new RegExp('getElementById\\(["\']' + retiredId + '["\']\\)'));
  }
  const dynamicIds = new Set(['langEmptyMsg']);
  const staticIds = [...new Set([...uiSrc.matchAll(/document\.getElementById\(["']([^"']+)["']\)/g)].map(m => m[1]))]
    .filter(id => !dynamicIds.has(id));
  const missing = staticIds.filter(id => !fullHtml.includes('id="' + id + '"'));
  assert.deepEqual(missing, [], 'all static getElementById targets must exist in rendered HTML');
});

test('configure HTML renders mixP2pOn toggle unchecked by default and checked when mixP2pEqual is enabled', () => {
  const langCatalog = require('../mega-bridge/lang-repos.json');
  const htmlOff = renderConfigureHtml('http://127.0.0.1:17410', { langs: ['en', 'tr'], mixOn: true, mixP2pEqual: false }, langCatalog, { repos: [] }, { uiLang: 'tr' });
  const htmlOn = renderConfigureHtml('http://127.0.0.1:17410', { langs: ['en', 'tr'], mixOn: true, mixP2pEqual: true }, langCatalog, { repos: [] }, { uiLang: 'tr' });
  assert.match(htmlOff, /id="mixP2pOn"\s*\/>/);
  assert.match(htmlOn, /id="mixP2pOn"\s+checked\s*\/>/);
});

test('configure HTML renders mixTorOn toggle respecting torMode default and explicit mixTor override', () => {
  const langCatalog = require('../mega-bridge/lang-repos.json');
  const htmlHubOff = renderConfigureHtml('http://127.0.0.1:17410', { langs: ['en', 'tr'], mixOn: true, torOn: true, torMode: 'hub' }, langCatalog, { repos: [] }, { uiLang: 'tr' });
  const htmlHubOn = renderConfigureHtml('http://127.0.0.1:17410', { langs: ['en', 'tr'], mixOn: true, torOn: true, torMode: 'hub', mixTor: true }, langCatalog, { repos: [] }, { uiLang: 'tr' });
  const htmlBothOn = renderConfigureHtml('http://127.0.0.1:17410', { langs: ['en', 'tr'], mixOn: true, torOn: true, torMode: 'both' }, langCatalog, { repos: [] }, { uiLang: 'tr' });
  const htmlBothOff = renderConfigureHtml('http://127.0.0.1:17410', { langs: ['en', 'tr'], mixOn: true, torOn: true, torMode: 'both', mixTor: false }, langCatalog, { repos: [] }, { uiLang: 'en' });
  assert.match(htmlHubOff, /id="mixTorOn"\s*\/>/);
  assert.match(htmlHubOn, /id="mixTorOn"\s+checked\s*\/>/);
  assert.match(htmlBothOn, /id="mixTorOn"\s+checked\s*\/>/);
  assert.match(htmlBothOff, /id="mixTorOn"\s*\/>/);
  assert.match(htmlHubOff, /Mix Hub&#39;da Torrent Kullan|Mix Hub'da Torrent Kullan/);
  assert.match(htmlBothOff, /Use Torrents in Mix Hub/);
});

test('configure HTML shows single-language Mix Hub warning only when mixOn is enabled with fewer than 2 languages', () => {
  const langCatalog = require('../mega-bridge/lang-repos.json');
  const htmlSingleOn = renderConfigureHtml('http://127.0.0.1:17410', { langs: ['en'], mixOn: true, mixMode: 'mixhub' }, langCatalog, { repos: [] }, { uiLang: 'tr' });
  const htmlDualOn = renderConfigureHtml('http://127.0.0.1:17410', { langs: ['en', 'tr'], mixOn: true, mixMode: 'mixhub' }, langCatalog, { repos: [] }, { uiLang: 'tr' });
  const htmlSingleOff = renderConfigureHtml('http://127.0.0.1:17410', { langs: ['en'], mixOn: false, mixMode: 'mixhub' }, langCatalog, { repos: [] }, { uiLang: 'tr' });
  const htmlHubSingleTr = renderConfigureHtml('http://127.0.0.1:17410', { langs: ['tr'], mixOn: true, mixMode: 'hub' }, langCatalog, { repos: [] }, { uiLang: 'tr' });
  const htmlHubSingleEn = renderConfigureHtml('http://127.0.0.1:17410', { langs: ['en'], mixOn: true, mixMode: 'hub' }, langCatalog, { repos: [] }, { uiLang: 'tr' });
  assert.match(htmlSingleOn, /class="mix-notice is-warn hidden" id="mixSingleLangWarn"/);
  assert.doesNotMatch(htmlSingleOn, /id="mixOnQuick"\s+checked/);
  assert.doesNotMatch(htmlSingleOn, /id="mixRefreshHint"/);
  assert.match(htmlDualOn, /class="mix-notice is-warn hidden" id="mixSingleLangWarn"/);
  assert.match(htmlSingleOff, /class="mix-notice is-warn hidden" id="mixSingleLangWarn"/);
  assert.match(htmlHubSingleTr, /class="mix-notice is-warn hidden" id="mixSingleLangWarn"/);
  assert.match(htmlHubSingleEn, /class="mix-notice is-warn hidden" id="mixSingleLangWarn"/);

  const htmlStaleCustom = renderConfigureHtml(
    'http://127.0.0.1:17410',
    { langs: ['en', 'tr'], mixOn: true, mixMode: 'mixhub', mixScope: 'custom', mixLangs: ['en'] },
    langCatalog,
    { repos: [] },
    { uiLang: 'tr' }
  );
  assert.match(htmlStaleCustom, /id="mixOnQuick"\s+checked/);
  assert.match(htmlStaleCustom, /data-mixscope="all"\s+class="is-active"/);
  assert.doesNotMatch(htmlStaleCustom, /id="mixSettingsBox"[^>]*hidden/);

  const htmlHubCustomTr = renderConfigureHtml(
    'http://127.0.0.1:17410',
    { langs: ['en', 'tr'], mixOn: true, mixMode: 'hub', mixScope: 'custom', mixLangs: ['tr'] },
    langCatalog,
    { repos: [] },
    { uiLang: 'tr' }
  );
  assert.match(htmlHubCustomTr, /id="mixOnQuick"\s+checked/);
  assert.match(htmlHubCustomTr, /data-mixscope="custom"\s+class="is-active"/);
});

test("configure HTML renders Watch Next chip, Catalog Language custom selector, Catalog Visibility panel, Torrent Both mode, and Auto Failover speed bar", () => {
  const langCatalog = require("../mega-bridge/lang-repos.json");
  const html = renderConfigureHtml(
    "http://127.0.0.1:17410",
    {
      langs: ["en", "tr"],
      failover: true,
      failoverAuto: true,
      failoverSec: 10,
      torOn: true,
      torMode: "both",
      trCat: true,
      trCatLangs: "custom",
      trCatLang: "tr",
      trCatList: ["tr_trending", "tr_watchnext"],
    },
    langCatalog,
    { repos: [] },
    { uiLang: "tr", netSpeedState: { ok: true, mbps: 92.4, rttMs: 28, recommendedSec: 10 } }
  );
  assert.match(html, /data-trcat="tr_watchnext"/);
  assert.match(html, /data-trcatlang="custom" class="is-active"/);
  assert.match(html, /id="trCatLangSel"/);
  assert.match(html, /id="sec-catalog-vis"/);
  assert.match(html, /id="ltvLangVisBox"/);
  assert.match(html, /id="ktLangVisBox"/);
  assert.match(html, /data-tormode="both" class="is-active"/);
  assert.match(html, /data-val="auto" data-i18n="failoverAutoChip"/);
  assert.match(html, /id="failoverAutoBar"/);
  assert.match(html, /id="failoverRetestBtn"/);
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.ok(scripts.length >= 1);
  for (const m of scripts) assert.doesNotThrow(() => new Function(m[1]));
});

test("configure HTML merges Advanced into Settings and deduplicates General and Sources panes", () => {
  const langCatalog = require("../mega-bridge/lang-repos.json");
  const out = renderConfigureHtml(
    "http://127.0.0.1:17410",
    { langs: ["en", "tr"], torOn: true, torMode: "both", trCat: true, liveTv: true, kickTwitch: true },
    langCatalog,
    { repos: [] },
    { uiLang: "tr" }
  );
  assert.doesNotMatch(out, /id="pane-gelismis"/);
  assert.doesNotMatch(out, /data-pane="gelismis"/);
  assert.match(out, /LEGACY_PANES\s*=\s*\{\s*gelismis:\s*"siralama"\s*\}/);
  const iGenel = out.indexOf('id="pane-genel"');
  const iKaynak = out.indexOf('id="pane-kaynaklar"');
  const iAyar = out.indexOf('id="pane-siralama"');
  const iDestek = out.indexOf('id="pane-destek"');
  assert.ok(iGenel > 0 && iKaynak > iGenel && iAyar > iKaynak && iDestek > iAyar);
  const genelHtml = out.slice(iGenel, iKaynak);
  const kaynakHtml = out.slice(iKaynak, iAyar);
  const ayarHtml = out.slice(iAyar, iDestek);
  for (const id of ["sec-langs", "sec-quals", "sec-livetv-cat", "mixOnQuick", "liveTvOn", "ktOn", "trCatOn", "torOn"]) assert.ok(genelHtml.includes('id="' + id + '"'), "Genel has " + id);
  for (const id of ["ltvCatChips", "ktPlatChips", "trCatLangSel", "ltvLangVisBox", "ktLangVisBox", "torSettingsBox"]) assert.ok(!genelHtml.includes('id="' + id + '"'), "Genel excludes " + id);
  assert.ok(!kaynakHtml.includes('id="sec-catalog-vis"'), "Kaynaklar excludes sec-catalog-vis");
  for (const id of ["reposPanel", "sec-tor-sources", "sec-livetv-sources", "sec-kt-sources", "sec-custom-repos", "sec-custom-m3u"]) assert.ok(kaynakHtml.includes('id="' + id + '"'), "Kaynaklar has " + id);
  for (const id of ["settingsJumpBar", "sec-sort", "sec-limits", "sec-catalog-vis", "catCfgGlobalBox", "catCfgLiveBox", "catCfgKtBox", "trCatOnAlt", "liveTvOnAlt", "ktOnAlt", "trCatLangSel", "catVisGlobalRows", "ltvCatChips", "ltvLangVisBox", "ktPlatChips", "ktLangVisBox", "sec-mix", "sec-tor-settings", "torOnPanel", "torSettingsBox", "sec-blacklist", "failoverAutoBar", "sec-system", "sec-backup"]) assert.ok(ayarHtml.includes('id="' + id + '"'), "Ayarlar has " + id);
  assert.match(ayarHtml, /data-tormode="both" class="is-active"/);
  assert.doesNotMatch(out, /id="mixRefreshHint"/);
  assert.match(out, /\.mix-ctrl\{[^}]*justify-content:flex-end/);
  assert.match(out, /mountArcSelect\(torDebridSel,\s*\{\s*full:\s*true,\s*minWidth:\s*190\s*\}\)/);
  assert.match(out, /allBtn\.dataset\.ktall\s*=\s*"1"/);
  assert.match(out, /ktall=1/);
});

test('configure HTML exposes custom Stremio option, RPDB key input, collections link, and live provider health controls', () => {
  const langCatalog = require('../mega-bridge/lang-repos.json');
  const out = renderConfigureHtml(
    'http://127.0.0.1:17410',
    { langs: ['tr', 'en'], trCat: true, rpdb: 't0-free-rpdb' },
    langCatalog,
    {},
    { uiLang: 'tr' }
  );
  assert.match(out, /data-crtype="stremio"/);
  assert.match(out, /id="rpdbKeyInp"[^>]*value="t0-free-rpdb"/);
  assert.match(out, /id="rpdbFreeBtn"/);
  assert.match(out, /id="colLinkUrl"/);
  assert.match(out, /id="colCopyBtn"/);
  assert.match(out, /id="healthRefreshBtn"/);
  assert.match(out, /\/api\/provider-health/);
  assert.match(out, /\/saved\/collections\.json/);
  assert.doesNotMatch(out, /showStatus\(/);
});

test('configure HTML renders device presets, player compat filters, DoH, Debrid tester, diagnostics probe, and MDBList', () => {
  const langCatalog = require('../mega-bridge/lang-repos.json');
  const out = renderConfigureHtml(
    'http://127.0.0.1:17410',
    { langs: ['tr', 'en'], trCat: true, torOn: true, torDebrid: 'realdebrid', noDv: true, noHdr: true, noRemux: true, maxGb: 15 },
    langCatalog,
    {},
    { uiLang: 'tr', dohState: { mode: 'cloudflare', envLocked: false } }
  );
  assert.match(out, /id="devicePresetBar"/);
  assert.match(out, /data-devpreset="cinema4k"/);
  assert.match(out, /data-devpreset="lighttv"/);
  assert.match(out, /data-devpreset="fasttr"/);
  assert.match(out, /id="noDvOn"[^>]*checked/);
  assert.match(out, /id="noHdrOn"[^>]*checked/);
  assert.match(out, /id="noRemuxOn"[^>]*checked/);
  assert.match(out, /id="maxGbSel"/);
  assert.match(out, /id="torDebridTestBtn"/);
  assert.match(out, /id="dohModeSeg"/);
  assert.match(out, /data-doh="cloudflare" class="is-active"/);
  assert.match(out, /id="diagProbeBox"/);
  assert.match(out, /id="diagRunBtn"/);
  assert.match(out, /id="mdbSection"/);
  assert.match(out, /id="mdbAddBtn"/);
});

test('configure HTML uses Arc UI tokens, arc-select, weights 400/500, and zero HeroUI/gradient/uppercase/em-dash remnants', () => {
  const out = renderConfigureHtml('http://127.0.0.1:17410', { langs: ['en', 'tr'] }, {}, {}, { uiLang: 'tr' });
  const css = (out.match(/<style[^>]*>([\s\S]*?)<\/style>/i) || ['', ''])[1];
  assert.doesNotMatch(out, /\bhui-/i);
  assert.doesNotMatch(out, /HeroSelect/);
  assert.match(out, /\.arc-select__trigger/);
  assert.match(out, /mountArcSelect\(/);
  assert.match(css, /--surface-raised:/);
  assert.match(css, /--control-thumb-shadow:/);
  assert.match(css, /--font-display:/);
  assert.match(css, /--font-body:/);
  assert.doesNotMatch(css, /font-weight:\s*(?:600|650|700|750|800|900|bold)\b/i);
  assert.doesNotMatch(css, /text-transform:\s*uppercase/i);
  assert.doesNotMatch(css, /(?:linear|radial)-gradient/i);
  assert.doesNotMatch(out, /\u2014/);
});
