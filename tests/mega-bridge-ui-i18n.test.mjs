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
