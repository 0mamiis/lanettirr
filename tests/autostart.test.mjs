import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRootDir = path.resolve(__dirname, '..');

const autoStart = require('../mega-bridge/autostart.js');

function createFakeFs(initialFiles = {}) {
  const files = new Map();
  const dirs = new Set();
  const modes = new Map();
  for (const [k, v] of Object.entries(initialFiles)) {
    files.set(k, String(v));
  }
  return {
    files,
    dirs,
    modes,
    existsSync(p) {
      return files.has(p) || dirs.has(p);
    },
    mkdirSync(p) {
      dirs.add(p);
    },
    writeFileSync(p, content, opts) {
      files.set(p, String(content));
      if (opts && typeof opts === 'object' && typeof opts.mode === 'number') {
        modes.set(p, opts.mode);
      }
    },
    chmodSync(p, mode) {
      modes.set(p, mode);
    },
    unlinkSync(p) {
      if (!files.has(p)) {
        const err = new Error('ENOENT: ' + p);
        err.code = 'ENOENT';
        throw err;
      }
      files.delete(p);
    },
  };
}

test('detectPlatform identifies android-apk, termux, win32, linux, and darwin', () => {
  assert.equal(autoStart.detectPlatform({ platform: 'linux', env: { IS_ANDROID_APK: '1' } }), 'android-apk');
  assert.equal(autoStart.detectPlatform({ platform: 'android', env: {} }), 'termux');
  assert.equal(autoStart.detectPlatform({ platform: 'linux', env: { TERMUX_VERSION: '0.118.0' } }), 'termux');
  assert.equal(autoStart.detectPlatform({ platform: 'linux', env: { PREFIX: '/data/data/com.termux/files/usr' } }), 'termux');
  assert.equal(autoStart.detectPlatform({ platform: 'win32', env: {} }), 'win32');
  assert.equal(autoStart.detectPlatform({ platform: 'linux', env: {} }), 'linux');
  assert.equal(autoStart.detectPlatform({ platform: 'darwin', env: {} }), 'darwin');
});

test('parseAutoStartEnv and shouldSkipOsReconcile enforce env locks and test/disable guards', () => {
  for (const val of ['0', 'false', 'off', 'FALSE']) {
    assert.deepEqual(autoStart.parseAutoStartEnv({ AUTO_START: val }), { envLocked: true, envValue: false });
    assert.equal(autoStart.shouldSkipOsReconcile({ AUTO_START: val }), true);
  }
  for (const val of ['1', 'true', 'on', 'ON']) {
    assert.deepEqual(autoStart.parseAutoStartEnv({ AUTO_START: val }), { envLocked: true, envValue: true });
    assert.equal(autoStart.shouldSkipOsReconcile({ AUTO_START: val }), false);
  }
  assert.deepEqual(autoStart.parseAutoStartEnv({}), { envLocked: false, envValue: null });
  assert.equal(autoStart.shouldSkipOsReconcile({}), false);
  assert.equal(autoStart.shouldSkipOsReconcile({ LANETTIRR_NO_AUTOSTART: '1' }), true);
  assert.equal(autoStart.shouldSkipOsReconcile({ NODE_ENV: 'test' }), true);
  assert.equal(autoStart.shouldSkipOsReconcile({ IS_ANDROID_APK: '1' }), true);
});

test('Windows win32 enable/inspect/disable manages HKCU Run and cleans legacy .lnk', async () => {
  const repoRoot = 'C:\\Users\\tester\\Lanettirr';
  const appDataDir = 'C:\\Users\\tester\\AppData\\Roaming';
  const vbsPath = 'C:\\Users\\tester\\Lanettirr\\scripts\\start-hidden.vbs';
  const legacyLnk = 'C:\\Users\\tester\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Startup\\Lanettirr-Nuvio.lnk';

  // Fails cleanly when start-hidden.vbs is missing
  const emptyFs = createFakeFs({});
  const missingRes = await autoStart.applyAutoStart(true, {
    platform: 'win32',
    fs: emptyFs,
    execFile: async () => { throw new Error('should not run'); },
    repoRoot,
    appDataDir,
    env: {},
  });
  assert.equal(missingRes.ok, false);
  assert.match(missingRes.error, /start-hidden\.vbs/i);

  // Enable adds HKCU Run value and removes legacy shortcut
  const fakeFs = createFakeFs({ [vbsPath]: 'WScript.Echo 1', [legacyLnk]: 'old-shortcut' });
  const calls = [];
  let regPresent = false;
  const fakeExec = async (file, args) => {
    calls.push({ file, args });
    if (args[0] === 'add') { regPresent = true; return { stdout: 'The operation completed successfully.', stderr: '' }; }
    if (args[0] === 'query') {
      if (!regPresent) { const e = new Error('not found'); e.code = 1; throw e; }
      return { stdout: '    Lanettirr    REG_SZ    wscript.exe "' + vbsPath + '"', stderr: '' };
    }
    if (args[0] === 'delete') {
      if (!regPresent) { const e = new Error('ERROR: The system was unable to find the specified registry key or value.'); e.code = 1; throw e; }
      regPresent = false;
      return { stdout: '', stderr: '' };
    }
    throw new Error('unexpected command');
  };

  const enRes = await autoStart.applyAutoStart(true, {
    platform: 'win32',
    fs: fakeFs,
    execFile: fakeExec,
    repoRoot,
    appDataDir,
    env: {},
  });
  assert.equal(enRes.ok, true);
  assert.equal(enRes.enabled, true);
  assert.equal(enRes.method, 'windows-run');
  assert.equal(fakeFs.existsSync(legacyLnk), false);
  assert.equal(calls[0].file, 'reg.exe');
  assert.deepEqual(calls[0].args, [
    'add',
    autoStart.WIN_RUN_KEY,
    '/v',
    'Lanettirr',
    '/t',
    'REG_SZ',
    '/d',
    'wscript.exe "' + vbsPath + '"',
    '/f',
  ]);

  const inspOn = await autoStart.inspectAutoStart({ platform: 'win32', fs: fakeFs, execFile: fakeExec, repoRoot, appDataDir, env: {} });
  assert.equal(inspOn.installed, true);
  assert.equal(inspOn.method, 'windows-run');

  // Put legacy .lnk back to verify disable removes it too, and verify idempotent delete ignores not-found
  fakeFs.writeFileSync(legacyLnk, 'old-shortcut');
  const disRes = await autoStart.applyAutoStart(false, { platform: 'win32', fs: fakeFs, execFile: fakeExec, repoRoot, appDataDir, env: {} });
  assert.equal(disRes.ok, true);
  assert.equal(disRes.enabled, false);
  assert.equal(fakeFs.existsSync(legacyLnk), false);

  const disAgain = await autoStart.applyAutoStart(false, { platform: 'win32', fs: fakeFs, execFile: fakeExec, repoRoot, appDataDir, env: {} });
  assert.equal(disAgain.ok, true);
  assert.equal(disAgain.enabled, false);
});

test('Linux systemd-user enable/disable writes unit and removes duplicate XDG desktop entry', async () => {
  const homeDir = '/home/alice';
  const repoRoot = '/opt/lanettirr';
  const unitPath = '/home/alice/.config/systemd/user/lanettirr.service';
  const desktopPath = '/home/alice/.config/autostart/lanettirr.desktop';
  const fakeFs = createFakeFs({ [desktopPath]: '[Desktop Entry]' });
  const calls = [];
  const fakeExec = async (file, args) => {
    calls.push([file, ...args]);
    return { stdout: 'enabled', stderr: '' };
  };

  const enRes = await autoStart.applyAutoStart(true, {
    platform: 'linux',
    fs: fakeFs,
    execFile: fakeExec,
    homeDir,
    repoRoot,
    env: {},
  });
  assert.equal(enRes.ok, true);
  assert.equal(enRes.method, 'systemd-user');
  assert.equal(fakeFs.existsSync(unitPath), true);
  assert.equal(fakeFs.existsSync(desktopPath), false);
  const unitContent = fakeFs.files.get(unitPath);
  assert.match(unitContent, /Description=Lanettirr Media Hub/);
  assert.match(unitContent, /After=network-online\.target/);
  assert.match(unitContent, /Type=oneshot/);
  assert.match(unitContent, /RemainAfterExit=yes/);
  assert.match(unitContent, /KillMode=process/);
  assert.match(unitContent, /ExecStart=\/bin\/bash "\/opt\/lanettirr\/start\.sh"/);
  assert.match(unitContent, /ExecStop=\/bin\/bash "\/opt\/lanettirr\/stop\.sh"/);
  assert.match(unitContent, /WantedBy=default\.target/);
  assert.deepEqual(calls, [
    ['systemctl', '--user', 'daemon-reload'],
    ['systemctl', '--user', 'enable', 'lanettirr.service'],
  ]);

  const insp = await autoStart.inspectAutoStart({ platform: 'linux', fs: fakeFs, execFile: fakeExec, homeDir, repoRoot, env: {} });
  assert.equal(insp.installed, true);
  assert.equal(insp.method, 'systemd-user');

  const disRes = await autoStart.applyAutoStart(false, { platform: 'linux', fs: fakeFs, execFile: fakeExec, homeDir, repoRoot, env: {} });
  assert.equal(disRes.ok, true);
  assert.equal(fakeFs.existsSync(unitPath), false);
  assert.equal(fakeFs.existsSync(desktopPath), false);
});

test('Linux falls back to XDG autostart when systemctl --user fails', async () => {
  const homeDir = '/home/bob';
  const repoRoot = '/srv/lanettirr';
  const unitPath = '/home/bob/.config/systemd/user/lanettirr.service';
  const desktopPath = '/home/bob/.config/autostart/lanettirr.desktop';
  const fakeFs = createFakeFs({});
  const fakeExec = async () => {
    throw new Error('Failed to connect to bus: No medium found');
  };

  const enRes = await autoStart.applyAutoStart(true, {
    platform: 'linux',
    fs: fakeFs,
    execFile: fakeExec,
    homeDir,
    repoRoot,
    env: {},
  });
  assert.equal(enRes.ok, true);
  assert.equal(enRes.method, 'xdg-autostart');
  assert.equal(fakeFs.existsSync(unitPath), false);
  assert.equal(fakeFs.existsSync(desktopPath), true);
  const desktopContent = fakeFs.files.get(desktopPath);
  assert.match(desktopContent, /Type=Application/);
  assert.match(desktopContent, /Name=Lanettirr/);
  assert.match(desktopContent, /Exec=\/bin\/bash "\/srv\/lanettirr\/start\.sh"/);
  assert.match(desktopContent, /X-GNOME-Autostart-enabled=true/);

  const insp = await autoStart.inspectAutoStart({ platform: 'linux', fs: fakeFs, execFile: fakeExec, homeDir, repoRoot, env: {} });
  assert.equal(insp.installed, true);
  assert.equal(insp.method, 'xdg-autostart');

  const disRes = await autoStart.applyAutoStart(false, { platform: 'linux', fs: fakeFs, execFile: fakeExec, homeDir, repoRoot, env: {} });
  assert.equal(disRes.ok, true);
  assert.equal(fakeFs.existsSync(desktopPath), false);
});

test('macOS darwin enable/disable writes XML-escaped LaunchAgent plist and handles launchctl errors gracefully', async () => {
  const homeDir = '/Users/dev';
  const repoRoot = '/Users/dev/Apps & <Media> "Test"\'s';
  const plistPath = '/Users/dev/Library/LaunchAgents/com.lanettirr.hub.plist';
  const fakeFs = createFakeFs({});
  const calls = [];
  const fakeExec = async (file, args) => {
    calls.push([file, ...args]);
    throw new Error('Bootstrap failed: 5: Input/output error');
  };

  const enRes = await autoStart.applyAutoStart(true, {
    platform: 'darwin',
    fs: fakeFs,
    execFile: fakeExec,
    homeDir,
    repoRoot,
    env: {},
  });
  assert.equal(enRes.ok, true);
  assert.equal(enRes.method, 'launch-agent');
  assert.equal(fakeFs.existsSync(plistPath), true);
  const plist = fakeFs.files.get(plistPath);
  assert.match(plist, /<string>com\.lanettirr\.hub<\/string>/);
  assert.match(plist, /<string>\/Users\/dev\/Apps &amp; &lt;Media&gt; &quot;Test&quot;&apos;s\/start\.sh<\/string>/);
  assert.match(plist, /<key>RunAtLoad<\/key>\n  <true\/>/);
  assert.match(plist, /<key>KeepAlive<\/key>\n  <false\/>/);
  assert.deepEqual(calls[0], ['launchctl', 'load', '-w', plistPath]);

  const insp = await autoStart.inspectAutoStart({ platform: 'darwin', fs: fakeFs, execFile: fakeExec, homeDir, repoRoot, env: {} });
  assert.equal(insp.installed, true);

  const disRes = await autoStart.applyAutoStart(false, { platform: 'darwin', fs: fakeFs, execFile: fakeExec, homeDir, repoRoot, env: {} });
  assert.equal(disRes.ok, true);
  assert.equal(fakeFs.existsSync(plistPath), false);
  assert.deepEqual(calls[1], ['launchctl', 'unload', '-w', plistPath]);
});

test('Termux enable/disable writes executable ~/.termux/boot/lanettirr-start.sh with mode 0o700', async () => {
  const homeDir = '/data/data/com.termux/files/home';
  const repoRoot = '/data/data/com.termux/files/home/lanettirr';
  const scriptPath = '/data/data/com.termux/files/home/.termux/boot/lanettirr-start.sh';
  const fakeFs = createFakeFs({});

  const enRes = await autoStart.applyAutoStart(true, {
    platform: 'linux',
    isTermux: true,
    fs: fakeFs,
    execFile: async () => { throw new Error('should not execute OS binary'); },
    homeDir,
    repoRoot,
    env: {},
  });
  assert.equal(enRes.ok, true);
  assert.equal(enRes.platform, 'termux');
  assert.equal(enRes.method, 'termux-boot');
  assert.equal(enRes.noteKey, 'autoStartNoteTermux');
  assert.equal(fakeFs.existsSync(scriptPath), true);
  assert.equal(fakeFs.modes.get(scriptPath), 0o700);
  const content = fakeFs.files.get(scriptPath);
  assert.match(content, /^#!\/data\/data\/com\.termux\/files\/usr\/bin\/sh/);
  assert.match(content, /termux-wake-lock/);
  assert.match(content, /exec bash "\/data\/data\/com\.termux\/files\/home\/lanettirr\/start\.sh"/);

  const insp = await autoStart.inspectAutoStart({ platform: 'linux', isTermux: true, fs: fakeFs, homeDir, repoRoot, env: {} });
  assert.equal(insp.installed, true);
  assert.equal(insp.noteKey, 'autoStartNoteTermux');

  const disRes = await autoStart.applyAutoStart(false, { platform: 'linux', isTermux: true, fs: fakeFs, homeDir, repoRoot, env: {} });
  assert.equal(disRes.ok, true);
  assert.equal(fakeFs.existsSync(scriptPath), false);
});

test('Android APK does not invoke OS commands and reports android-boot-receiver', async () => {
  let called = false;
  const fakeExec = async () => { called = true; return { stdout: '', stderr: '' }; };
  const enRes = await autoStart.applyAutoStart(true, { isAndroidApk: true, execFile: fakeExec, env: { IS_ANDROID_APK: '1' } });
  assert.equal(enRes.ok, true);
  assert.equal(enRes.supported, true);
  assert.equal(enRes.platform, 'android-apk');
  assert.equal(enRes.method, 'android-boot-receiver');
  assert.equal(enRes.noteKey, 'autoStartNoteAndroid');
  assert.equal(called, false);

  const insp = await autoStart.inspectAutoStart({ isAndroidApk: true, execFile: fakeExec, env: { IS_ANDROID_APK: '1' } });
  assert.equal(insp.supported, true);
  assert.equal(insp.method, 'android-boot-receiver');
  assert.equal(insp.noteKey, 'autoStartNoteAndroid');
  assert.equal(called, false);
});

test('Syntax check passes for mega-bridge/autostart.js and mega-bridge/index.js', () => {
  for (const rel of ['mega-bridge/autostart.js', 'mega-bridge/index.js']) {
    execFileSync(process.execPath, ['--check', path.join(repoRootDir, rel)], { stdio: 'pipe' });
  }
});

test('POST /api/autostart does not persist pref on OS apply failure, and Android APK reads saved-config.json fresh', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lanettirr-autostart-test-'));
  try {
    const savedCfgPath = path.join(tmpDir, 'saved-config.json');
    fs.writeFileSync(savedCfgPath, JSON.stringify({ cfg: '', autoStart: true }), 'utf8');

    const script = [
      "const assert = require('node:assert/strict');",
      "const fs = require('node:fs');",
      "const http = require('node:http');",
      "const path = require('node:path');",
      "const autostartMod = require('./mega-bridge/autostart.js');",
      "let nextApply = { ok: false, enabled: false, supported: true, platform: 'win32', method: 'windows-run', envLocked: false, noteKey: null, error: 'reg_denied' };",
      "autostartMod.applyAutoStart = async () => nextApply;",
      "autostartMod.inspectAutoStart = async () => ({ supported: true, platform: process.env.IS_ANDROID_APK === '1' ? 'android-apk' : 'win32', method: process.env.IS_ANDROID_APK === '1' ? 'android-boot-receiver' : 'windows-run', installed: true, envLocked: false, noteKey: process.env.IS_ANDROID_APK === '1' ? 'autoStartNoteAndroid' : null, error: null });",
      "const { handleHttpRequest } = require('./mega-bridge/index.js');",
      "async function reqJson(srv, method, urlPath, body, extraHeaders = {}) {",
      "  const port = srv.address().port;",
      "  return await new Promise((resolve, reject) => {",
      "    const payload = body !== undefined ? JSON.stringify(body) : null;",
      "    const headers = Object.assign({ Origin: 'http://127.0.0.1:' + port }, extraHeaders);",
      "    if (payload) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = Buffer.byteLength(payload); }",
      "    const r = http.request({ host: '127.0.0.1', port, path: urlPath, method, headers }, (res) => {",
      "      let raw = ''; res.on('data', (c) => raw += c); res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(raw) }));",
      "    });",
      "    r.on('error', reject);",
      "    if (payload) r.write(payload);",
      "    r.end();",
      "  });",
      "}",
      "(async () => {",
      "  const srv = http.createServer(handleHttpRequest);",
      "  await new Promise((r) => srv.listen(0, '127.0.0.1', r));",
      "  try {",
      "    const tokRes = await reqJson(srv, 'GET', '/api/admin-token');",
      "    assert.equal(tokRes.status, 200);",
      "    const failRes = await reqJson(srv, 'POST', '/api/autostart', { enabled: false }, { 'X-Lanettirr-Token': tokRes.body.token });",
      "    assert.equal(failRes.status, 500);",
      "    assert.equal(failRes.body.ok, false);",
      "    assert.equal(failRes.body.enabled, true);",
      "    assert.equal(failRes.body.error, 'reg_denied');",
      "    const onDisk = JSON.parse(fs.readFileSync(path.join(process.env.NUVIO_DATA_DIR, 'saved-config.json'), 'utf8'));",
      "    assert.equal(onDisk.autoStart, true);",
      "    process.env.IS_ANDROID_APK = '1';",
      "    fs.writeFileSync(path.join(process.env.NUVIO_DATA_DIR, 'saved-config.json'), JSON.stringify({ cfg: '', autoStart: false, autoStartUpdatedAt: Date.now() }), 'utf8');",
      "    const apkStatus = await reqJson(srv, 'GET', '/api/autostart/status');",
      "    assert.equal(apkStatus.status, 200);",
      "    assert.equal(apkStatus.body.enabled, false);",
      "  } finally {",
      "    await new Promise((r) => srv.close(r));",
      "  }",
      "})().catch((e) => { console.error(e); process.exit(1); });",
    ].join('\n');

    execFileSync(process.execPath, ['-e', script], {
      cwd: repoRootDir,
      env: { ...process.env, NUVIO_DATA_DIR: tmpDir, LANETTIRR_NO_AUTOSTART: '1', NODE_ENV: 'test', AUTO_START: '' },
      stdio: 'pipe',
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
