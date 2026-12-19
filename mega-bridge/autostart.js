'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');

const WIN_RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
const WIN_RUN_VALUE = 'Lanettirr';
const WIN_LEGACY_LNK = 'Lanettirr-Nuvio.lnk';
const LINUX_SERVICE_NAME = 'lanettirr.service';
const LINUX_DESKTOP_NAME = 'lanettirr.desktop';
const MAC_PLIST_LABEL = 'com.lanettirr.hub';
const MAC_PLIST_NAME = 'com.lanettirr.hub.plist';
const TERMUX_BOOT_SCRIPT = 'lanettirr-start.sh';

function parseAutoStartEnv(env = process.env) {
  const raw = String((env && env.AUTO_START) || '').trim().toLowerCase();
  if (raw === '0' || raw === 'false' || raw === 'off') {
    return { envLocked: true, envValue: false };
  }
  if (raw === '1' || raw === 'true' || raw === 'on') {
    return { envLocked: true, envValue: true };
  }
  return { envLocked: false, envValue: null };
}

function shouldSkipOsReconcile(env = process.env) {
  const e = env || {};
  const parsed = parseAutoStartEnv(e);
  if (parsed.envLocked && parsed.envValue === false) return true;
  if (String(e.LANETTIRR_NO_AUTOSTART || '').trim() === '1') return true;
  if (String(e.NODE_ENV || '').trim().toLowerCase() === 'test') return true;
  if (String(e.IS_ANDROID_APK || '').trim() === '1') return true;
  return false;
}

function detectPlatform(opts = {}) {
  const env = opts.env || process.env;
  const rawPlatform = opts.platform || process.platform;
  const isAndroidApk = typeof opts.isAndroidApk === 'boolean'
    ? opts.isAndroidApk
    : String((env && env.IS_ANDROID_APK) || '').trim() === '1';
  if (isAndroidApk) return 'android-apk';

  const isTermux = typeof opts.isTermux === 'boolean'
    ? opts.isTermux
    : Boolean(
      rawPlatform === 'android' ||
      String((env && env.IS_TERMUX) || '').trim() === '1' ||
      (env && env.TERMUX_VERSION) ||
      (env && env.PREFIX && String(env.PREFIX).includes('/data/data/com.termux'))
    );
  if (isTermux) return 'termux';

  if (rawPlatform === 'win32') return 'win32';
  if (rawPlatform === 'linux') return 'linux';
  if (rawPlatform === 'darwin') return 'darwin';
  return String(rawPlatform || 'unknown');
}

function escapeXml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function escapeDoubleQuoted(str) {
  return String(str).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function escapeShellDoubleQuoted(str) {
  return String(str)
    .replace(/[\r\n\0]+/g, '')
    .replace(/([\\"$`])/g, '\\$1');
}

function runExecFile(execFileFn, file, args, options = {}) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const done = (err, stdout, stderr) => {
      if (settled) return;
      settled = true;
      if (err) {
        if (stdout !== undefined && err.stdout === undefined) err.stdout = stdout;
        if (stderr !== undefined && err.stderr === undefined) err.stderr = stderr;
        reject(err);
      } else {
        resolve({
          stdout: typeof stdout === 'string' ? stdout : String(stdout || ''),
          stderr: typeof stderr === 'string' ? stderr : String(stderr || ''),
        });
      }
    };
    try {
      const ret = execFileFn(file, args, options, done);
      if (ret && typeof ret.then === 'function') {
        ret.then(
          (val) => {
            if (val && typeof val === 'object') {
              done(null, val.stdout || '', val.stderr || '');
            } else {
              done(null, val || '', '');
            }
          },
          (err) => done(err)
        );
      }
    } catch (err) {
      done(err);
    }
  });
}

function safeUnlink(fsImpl, filePath) {
  try {
    if (filePath && fsImpl.existsSync(filePath)) {
      fsImpl.unlinkSync(filePath);
      return true;
    }
  } catch (err) {
    if (err && err.code === 'ENOENT') return false;
    throw err;
  }
  return false;
}

function isRegNotFoundError(err) {
  if (!err) return false;
  const combined = String(err.stderr || '') + ' ' + String(err.stdout || '') + ' ' + String(err.message || '');
  if (/unable to find|cannot find|not found|bulunamad/i.test(combined)) return true;
  return false;
}

function resolveOpts(opts = {}) {
  const env = opts.env || process.env;
  const platform = detectPlatform({ ...opts, env });
  const fsImpl = opts.fs || fs;
  const execFileFn = opts.execFile || cp.execFile;
  const homeDir = opts.homeDir !== undefined ? opts.homeDir : os.homedir();
  const appDataDir = opts.appDataDir !== undefined
    ? opts.appDataDir
    : (env && env.APPDATA) || (platform === 'win32' && homeDir ? path.win32.join(homeDir, 'AppData', 'Roaming') : '');
  const repoRoot = opts.repoRoot || path.resolve(__dirname, '..');
  const envState = parseAutoStartEnv(env);
  return { env, platform, fsImpl, execFileFn, homeDir, appDataDir, repoRoot, envLocked: envState.envLocked };
}

function getWinPaths(repoRoot, appDataDir) {
  const vbsPath = path.win32.join(repoRoot, 'scripts', 'start-hidden.vbs');
  const command = 'wscript.exe "' + vbsPath + '"';
  const legacyShortcut = appDataDir
    ? path.win32.join(appDataDir, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', WIN_LEGACY_LNK)
    : '';
  return { vbsPath, command, legacyShortcut };
}

function getLinuxPaths(homeDir, repoRoot) {
  const unitDir = path.posix.join(homeDir, '.config', 'systemd', 'user');
  const unitPath = path.posix.join(unitDir, LINUX_SERVICE_NAME);
  const desktopDir = path.posix.join(homeDir, '.config', 'autostart');
  const desktopPath = path.posix.join(desktopDir, LINUX_DESKTOP_NAME);
  const startSh = path.posix.join(repoRoot, 'start.sh');
  const stopSh = path.posix.join(repoRoot, 'stop.sh');
  return { unitDir, unitPath, desktopDir, desktopPath, startSh, stopSh };
}

function buildSystemdUnit(startSh, stopSh) {
  return [
    '[Unit]',
    'Description=Lanettirr Media Hub',
    'After=network-online.target',
    '',
    '[Service]',
    'Type=oneshot',
    'RemainAfterExit=yes',
    'KillMode=process',
    'ExecStart=/bin/bash "' + escapeDoubleQuoted(startSh) + '"',
    'ExecStop=/bin/bash "' + escapeDoubleQuoted(stopSh) + '"',
    '',
    '[Install]',
    'WantedBy=default.target',
    '',
  ].join('\n');
}

function buildXdgDesktop(startSh) {
  return [
    '[Desktop Entry]',
    'Type=Application',
    'Name=Lanettirr',
    'Exec=/bin/bash "' + escapeDoubleQuoted(startSh) + '"',
    'Terminal=false',
    'X-GNOME-Autostart-enabled=true',
    '',
  ].join('\n');
}

function getMacPaths(homeDir, repoRoot) {
  const agentsDir = path.posix.join(homeDir, 'Library', 'LaunchAgents');
  const plistPath = path.posix.join(agentsDir, MAC_PLIST_NAME);
  const startSh = path.posix.join(repoRoot, 'start.sh');
  return { agentsDir, plistPath, startSh };
}

function buildMacPlist(startSh) {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    '<dict>',
    '  <key>Label</key>',
    '  <string>' + MAC_PLIST_LABEL + '</string>',
    '  <key>ProgramArguments</key>',
    '  <array>',
    '    <string>/bin/bash</string>',
    '    <string>' + escapeXml(startSh) + '</string>',
    '  </array>',
    '  <key>RunAtLoad</key>',
    '  <true/>',
    '  <key>KeepAlive</key>',
    '  <false/>',
    '</dict>',
    '</plist>',
    '',
  ].join('\n');
}

function getTermuxPaths(homeDir, repoRoot) {
  const bootDir = path.posix.join(homeDir, '.termux', 'boot');
  const scriptPath = path.posix.join(bootDir, TERMUX_BOOT_SCRIPT);
  const startSh = path.posix.join(repoRoot, 'start.sh');
  return { bootDir, scriptPath, startSh };
}

function buildTermuxBootScript(startSh) {
  return [
    '#!/data/data/com.termux/files/usr/bin/sh',
    'termux-wake-lock 2>/dev/null || true',
    'exec bash "' + escapeShellDoubleQuoted(startSh) + '"',
    '',
  ].join('\n');
}

function getDefaultMetaForPlatform(platform) {
  switch (platform) {
    case 'win32':
      return { supported: true, method: 'windows-run', noteKey: null };
    case 'linux':
      return { supported: true, method: 'systemd-user', noteKey: null };
    case 'darwin':
      return { supported: true, method: 'launch-agent', noteKey: null };
    case 'termux':
      return { supported: true, method: 'termux-boot', noteKey: 'autoStartNoteTermux' };
    case 'android-apk':
      return { supported: true, method: 'android-boot-receiver', noteKey: 'autoStartNoteAndroid' };
    default:
      return { supported: false, method: 'unsupported', noteKey: null };
  }
}

function getAutoStartStateSync(opts = {}) {
  const ctx = resolveOpts(opts);
  const meta = getDefaultMetaForPlatform(ctx.platform);
  let method = opts.method || meta.method;
  if (ctx.platform === 'linux' && !opts.method) {
    try {
      const { unitPath, desktopPath } = getLinuxPaths(ctx.homeDir, ctx.repoRoot);
      if (!ctx.fsImpl.existsSync(unitPath) && ctx.fsImpl.existsSync(desktopPath)) {
        method = 'xdg-autostart';
      }
    } catch {}
  }
  return {
    enabled: Boolean(opts.enabled),
    supported: meta.supported,
    platform: ctx.platform,
    method,
    envLocked: ctx.envLocked,
    noteKey: meta.noteKey,
    error: opts.error || null,
  };
}

async function inspectAutoStart(opts = {}) {
  const ctx = resolveOpts(opts);
  const { platform, fsImpl, execFileFn, homeDir, appDataDir, repoRoot, envLocked } = ctx;

  if (platform === 'android-apk') {
    return {
      supported: true,
      platform,
      method: 'android-boot-receiver',
      installed: null,
      envLocked,
      noteKey: 'autoStartNoteAndroid',
      error: null,
    };
  }

  if (platform === 'termux') {
    const { scriptPath } = getTermuxPaths(homeDir, repoRoot);
    return {
      supported: true,
      platform,
      method: 'termux-boot',
      installed: Boolean(fsImpl.existsSync(scriptPath)),
      envLocked,
      noteKey: 'autoStartNoteTermux',
      error: null,
    };
  }

  if (platform === 'win32') {
    const { legacyShortcut } = getWinPaths(repoRoot, appDataDir);
    let installed = false;
    try {
      const res = await runExecFile(
        execFileFn,
        'reg.exe',
        ['query', WIN_RUN_KEY, '/v', WIN_RUN_VALUE],
        { windowsHide: true }
      );
      installed = Boolean(res && (res.stdout.includes(WIN_RUN_VALUE) || res.stdout === ''));
    } catch {
      installed = false;
    }
    return {
      supported: true,
      platform,
      method: 'windows-run',
      installed,
      legacyShortcutExists: Boolean(legacyShortcut && fsImpl.existsSync(legacyShortcut)),
      envLocked,
      noteKey: null,
      error: null,
    };
  }

  if (platform === 'linux') {
    const { unitPath, desktopPath } = getLinuxPaths(homeDir, repoRoot);
    const hasUnit = Boolean(fsImpl.existsSync(unitPath));
    const hasDesktop = Boolean(fsImpl.existsSync(desktopPath));
    if (hasUnit) {
      let enabledInSystemd = true;
      try {
        await runExecFile(execFileFn, 'systemctl', ['--user', 'is-enabled', LINUX_SERVICE_NAME], {});
      } catch {
        enabledInSystemd = hasUnit;
      }
      return {
        supported: true,
        platform,
        method: 'systemd-user',
        installed: enabledInSystemd,
        envLocked,
        noteKey: null,
        error: null,
      };
    }
    if (hasDesktop) {
      return {
        supported: true,
        platform,
        method: 'xdg-autostart',
        installed: true,
        envLocked,
        noteKey: null,
        error: null,
      };
    }
    return {
      supported: true,
      platform,
      method: 'systemd-user',
      installed: false,
      envLocked,
      noteKey: null,
      error: null,
    };
  }

  if (platform === 'darwin') {
    const { plistPath } = getMacPaths(homeDir, repoRoot);
    return {
      supported: true,
      platform,
      method: 'launch-agent',
      installed: Boolean(fsImpl.existsSync(plistPath)),
      envLocked,
      noteKey: null,
      error: null,
    };
  }

  return {
    supported: false,
    platform,
    method: 'unsupported',
    installed: false,
    envLocked,
    noteKey: null,
    error: 'Unsupported platform: ' + platform,
  };
}

async function applyAutoStart(enabled, opts = {}) {
  const enable = Boolean(enabled);
  const ctx = resolveOpts(opts);
  const { platform, fsImpl, execFileFn, homeDir, appDataDir, repoRoot, envLocked } = ctx;

  if (platform === 'android-apk') {
    return {
      ok: true,
      enabled: enable,
      supported: true,
      platform,
      method: 'android-boot-receiver',
      envLocked,
      noteKey: 'autoStartNoteAndroid',
      error: null,
    };
  }

  if (platform === 'win32') {
    const { vbsPath, command, legacyShortcut } = getWinPaths(repoRoot, appDataDir);
    if (enable) {
      if (!fsImpl.existsSync(vbsPath)) {
        return {
          ok: false,
          enabled: false,
          supported: true,
          platform,
          method: 'windows-run',
          envLocked,
          noteKey: null,
          error: 'start-hidden.vbs not found: ' + vbsPath,
        };
      }
      try {
        await runExecFile(
          execFileFn,
          'reg.exe',
          ['add', WIN_RUN_KEY, '/v', WIN_RUN_VALUE, '/t', 'REG_SZ', '/d', command, '/f'],
          { windowsHide: true }
        );
        if (legacyShortcut) {
          try { safeUnlink(fsImpl, legacyShortcut); } catch {}
        }
        return {
          ok: true,
          enabled: true,
          supported: true,
          platform,
          method: 'windows-run',
          envLocked,
          noteKey: null,
          error: null,
        };
      } catch (err) {
        return {
          ok: false,
          enabled: false,
          supported: true,
          platform,
          method: 'windows-run',
          envLocked,
          noteKey: null,
          error: (err && err.message) ? err.message : String(err),
        };
      }
    }

    try {
      await runExecFile(
        execFileFn,
        'reg.exe',
        ['delete', WIN_RUN_KEY, '/v', WIN_RUN_VALUE, '/f'],
        { windowsHide: true }
      );
    } catch (err) {
      if (!isRegNotFoundError(err)) {
        let stillPresent = false;
        try {
          await runExecFile(
            execFileFn,
            'reg.exe',
            ['query', WIN_RUN_KEY, '/v', WIN_RUN_VALUE],
            { windowsHide: true }
          );
          stillPresent = true;
        } catch {
          stillPresent = false;
        }
        if (stillPresent) {
          return {
            ok: false,
            enabled: true,
            supported: true,
            platform,
            method: 'windows-run',
            envLocked,
            noteKey: null,
            error: (err && err.message) ? err.message : String(err),
          };
        }
      }
    }
    if (legacyShortcut) {
      try { safeUnlink(fsImpl, legacyShortcut); } catch {}
    }
    return {
      ok: true,
      enabled: false,
      supported: true,
      platform,
      method: 'windows-run',
      envLocked,
      noteKey: null,
      error: null,
    };
  }

  if (platform === 'linux') {
    const { unitDir, unitPath, desktopDir, desktopPath, startSh, stopSh } = getLinuxPaths(homeDir, repoRoot);
    if (enable) {
      let systemdOk = false;
      try {
        fsImpl.mkdirSync(unitDir, { recursive: true });
        fsImpl.writeFileSync(unitPath, buildSystemdUnit(startSh, stopSh), 'utf8');
        await runExecFile(execFileFn, 'systemctl', ['--user', 'daemon-reload'], {});
        await runExecFile(execFileFn, 'systemctl', ['--user', 'enable', LINUX_SERVICE_NAME], {});
        systemdOk = true;
      } catch {
        systemdOk = false;
      }

      if (systemdOk) {
        try { safeUnlink(fsImpl, desktopPath); } catch {}
        return {
          ok: true,
          enabled: true,
          supported: true,
          platform,
          method: 'systemd-user',
          envLocked,
          noteKey: null,
          error: null,
        };
      }

      try { safeUnlink(fsImpl, unitPath); } catch {}
      try {
        fsImpl.mkdirSync(desktopDir, { recursive: true });
        fsImpl.writeFileSync(desktopPath, buildXdgDesktop(startSh), 'utf8');
        return {
          ok: true,
          enabled: true,
          supported: true,
          platform,
          method: 'xdg-autostart',
          envLocked,
          noteKey: null,
          error: null,
        };
      } catch (err) {
        return {
          ok: false,
          enabled: false,
          supported: true,
          platform,
          method: 'xdg-autostart',
          envLocked,
          noteKey: null,
          error: (err && err.message) ? err.message : String(err),
        };
      }
    }

    try {
      await runExecFile(execFileFn, 'systemctl', ['--user', 'disable', LINUX_SERVICE_NAME], {});
    } catch {}
    try {
      safeUnlink(fsImpl, unitPath);
      safeUnlink(fsImpl, desktopPath);
    } catch (err) {
      return {
        ok: false,
        enabled: true,
        supported: true,
        platform,
        method: 'systemd-user',
        envLocked,
        noteKey: null,
        error: (err && err.message) ? err.message : String(err),
      };
    }
    try {
      await runExecFile(execFileFn, 'systemctl', ['--user', 'daemon-reload'], {});
    } catch {}
    return {
      ok: true,
      enabled: false,
      supported: true,
      platform,
      method: 'systemd-user',
      envLocked,
      noteKey: null,
      error: null,
    };
  }

  if (platform === 'darwin') {
    const { agentsDir, plistPath, startSh } = getMacPaths(homeDir, repoRoot);
    if (enable) {
      try {
        fsImpl.mkdirSync(agentsDir, { recursive: true });
        fsImpl.writeFileSync(plistPath, buildMacPlist(startSh), 'utf8');
      } catch (err) {
        return {
          ok: false,
          enabled: false,
          supported: true,
          platform,
          method: 'launch-agent',
          envLocked,
          noteKey: null,
          error: (err && err.message) ? err.message : String(err),
        };
      }
      try {
        await runExecFile(execFileFn, 'launchctl', ['load', '-w', plistPath], {});
      } catch {}
      return {
        ok: true,
        enabled: true,
        supported: true,
        platform,
        method: 'launch-agent',
        envLocked,
        noteKey: null,
        error: null,
      };
    }

    try {
      await runExecFile(execFileFn, 'launchctl', ['unload', '-w', plistPath], {});
    } catch {}
    try {
      safeUnlink(fsImpl, plistPath);
    } catch (err) {
      return {
        ok: false,
        enabled: true,
        supported: true,
        platform,
        method: 'launch-agent',
        envLocked,
        noteKey: null,
        error: (err && err.message) ? err.message : String(err),
      };
    }
    return {
      ok: true,
      enabled: false,
      supported: true,
      platform,
      method: 'launch-agent',
      envLocked,
      noteKey: null,
      error: null,
    };
  }

  if (platform === 'termux') {
    const { bootDir, scriptPath, startSh } = getTermuxPaths(homeDir, repoRoot);
    if (enable) {
      try {
        fsImpl.mkdirSync(bootDir, { recursive: true });
        fsImpl.writeFileSync(scriptPath, buildTermuxBootScript(startSh), { encoding: 'utf8', mode: 0o700 });
        if (typeof fsImpl.chmodSync === 'function') {
          fsImpl.chmodSync(scriptPath, 0o700);
        }
        return {
          ok: true,
          enabled: true,
          supported: true,
          platform,
          method: 'termux-boot',
          envLocked,
          noteKey: 'autoStartNoteTermux',
          error: null,
        };
      } catch (err) {
        return {
          ok: false,
          enabled: false,
          supported: true,
          platform,
          method: 'termux-boot',
          envLocked,
          noteKey: 'autoStartNoteTermux',
          error: (err && err.message) ? err.message : String(err),
        };
      }
    }

    try {
      safeUnlink(fsImpl, scriptPath);
      return {
        ok: true,
        enabled: false,
        supported: true,
        platform,
        method: 'termux-boot',
        envLocked,
        noteKey: 'autoStartNoteTermux',
        error: null,
      };
    } catch (err) {
      return {
        ok: false,
        enabled: true,
        supported: true,
        platform,
        method: 'termux-boot',
        envLocked,
        noteKey: 'autoStartNoteTermux',
        error: (err && err.message) ? err.message : String(err),
      };
    }
  }

  return {
    ok: false,
    enabled: false,
    supported: false,
    platform,
    method: 'unsupported',
    envLocked,
    noteKey: null,
    error: 'Unsupported platform: ' + platform,
  };
}

module.exports = {
  WIN_RUN_KEY,
  WIN_RUN_VALUE,
  WIN_LEGACY_LNK,
  LINUX_SERVICE_NAME,
  LINUX_DESKTOP_NAME,
  MAC_PLIST_LABEL,
  MAC_PLIST_NAME,
  TERMUX_BOOT_SCRIPT,
  parseAutoStartEnv,
  shouldSkipOsReconcile,
  detectPlatform,
  escapeXml,
  buildSystemdUnit,
  buildXdgDesktop,
  buildMacPlist,
  buildTermuxBootScript,
  getAutoStartStateSync,
  inspectAutoStart,
  applyAutoStart,
};
