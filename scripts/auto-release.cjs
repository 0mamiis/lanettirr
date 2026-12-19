#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const REPO_ROOT = path.resolve(__dirname, '..');
const LIVE_DIR = process.env.LANETTIRR_LIVE_DIR || process.env.LANETTIRR_INSTALL_DIR || null;
const DRY_RUN = process.argv.includes('--dry-run');
const NO_RESTART = process.argv.includes('--no-restart');
const NO_BUMP = process.argv.includes('--no-bump');

function getArgValue(flag) {
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && process.argv[idx + 1]) return process.argv[idx + 1];
  const eq = process.argv.find((a) => a.startsWith(flag + '='));
  return eq ? eq.slice(flag.length + 1) : '';
}

const COMMIT_MSG = (getArgValue('--message') || getArgValue('-m') || '').trim();

function run(cmd, args, opts = {}) {
  console.log(`[RUN] ${cmd} ${args.join(' ')}`);
  return execFileSync(cmd, args, {
    cwd: opts.cwd || REPO_ROOT,
    encoding: 'utf8',
    stdio: opts.capture ? 'pipe' : 'inherit'
  });
}

function readTrim(rel) {
  return fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8').trim();
}

function collectJsFiles(dir, relBase = '', out = []) {
  const SKIP_DIRS = new Set(['node_modules', '.git', '.runtime', '.build-cache', '.codex-attachments', '.agents', '.claude', '.codex', 'build']);
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.isDirectory()) {
      if (SKIP_DIRS.has(ent.name)) continue;
      collectJsFiles(path.join(dir, ent.name), relBase ? relBase + '/' + ent.name : ent.name, out);
    } else if (ent.isFile()) {
      if (ent.name === 'quickjs-emscripten.global.js') continue;
      if (/\.(?:js|mjs|cjs)$/i.test(ent.name)) {
        out.push(relBase ? relBase + '/' + ent.name : ent.name);
      }
    }
  }
  return out;
}

function preflightChecks() {
  const branch = run('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { capture: true }).trim();
  if (branch !== 'main') throw new Error(`Expected branch 'main', got '${branch}'`);

  const status = run('git', ['status', '--porcelain'], { capture: true }).trim();
  if (!status) throw new Error('Working tree has no changes; refusing empty release.');
  const statusLines = status.split(/\r?\n/).filter(Boolean);
  const untracked = statusLines.filter((l) => l.startsWith('?? ')).map((l) => l.slice(3).trim());
  if (untracked.length > 0) {
    throw new Error(`Refusing release with unexpected untracked file(s): ${untracked.join(', ')}`);
  }

  for (const rel of ['mega-bridge/lang-repos.json', 'mega-bridge/livetv-sources.json', 'mega-bridge/package.json', 'trhub/settings.json']) {
    JSON.parse(fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8'));
  }
  for (const rel of collectJsFiles(REPO_ROOT)) {
    const full = path.join(REPO_ROOT, rel);
    if (fs.existsSync(full)) execFileSync(process.execPath, ['--check', full], { stdio: 'pipe' });
  }

  execFileSync('gh', ['auth', 'status'], { cwd: REPO_ROOT, stdio: 'pipe' });

  const depsDir = process.env.LANETTIRR_DEPS_DIR || path.resolve(REPO_ROOT, '..', 'lanettirr-release');
  for (const f of ['cs-host-deps.zip', 'cs-host-deps.sha256']) {
    const p = path.join(depsDir, f);
    if (!fs.existsSync(p)) throw new Error(`Missing release dependency asset: ${p}`);
  }
  console.log('[OK] Preflight checks passed.');
  return statusLines;
}

function bumpPatchVersion() {
  const cur = readTrim('VERSION');
  const m = cur.match(/^(\d+)\.(\d+)\.(\d+)$/);
  if (!m) throw new Error(`Unsupported VERSION format: ${cur}`);
  const major = Number(m[1]);
  const minor = Number(m[2]);
  const patch = Number(m[3]);
  const next = NO_BUMP ? cur : `${major}.${minor}.${patch + 1}`;

  const manifestPath = path.join(REPO_ROOT, 'android-app/app/src/main/AndroidManifest.xml');
  const manifestRaw = fs.readFileSync(manifestPath, 'utf8');
  const codeMatch = manifestRaw.match(/android:versionCode="(\d+)"/);
  const curCode = codeMatch ? Number(codeMatch[1]) : (major * 10000 + minor * 100 + patch);
  const nextCode = NO_BUMP ? curCode : Math.max(curCode + 1, major * 10000 + minor * 100 + (patch + 1));

  if (DRY_RUN) {
    console.log(`[DRY-RUN] Version bump: ${cur} (${curCode}) -> ${next} (${nextCode})`);
    return { cur, next, nextCode };
  }

  if (!NO_BUMP) {
    fs.writeFileSync(path.join(REPO_ROOT, 'VERSION'), next + '\n', 'utf8');
    fs.writeFileSync(path.join(REPO_ROOT, 'mega-bridge/VERSION'), next + '\n', 'utf8');

    const pkgPath = path.join(REPO_ROOT, 'mega-bridge/package.json');
    const pkgObj = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    pkgObj.version = next;
    fs.writeFileSync(pkgPath, JSON.stringify(pkgObj, null, 2) + '\n', 'utf8');

    const lockPath = path.join(REPO_ROOT, 'mega-bridge/package-lock.json');
    if (fs.existsSync(lockPath)) {
      const lockObj = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
      lockObj.version = next;
      if (lockObj.packages && lockObj.packages['']) {
        lockObj.packages[''].version = next;
      }
      fs.writeFileSync(lockPath, JSON.stringify(lockObj, null, 2) + '\n', 'utf8');
    }

    let manUpdated = manifestRaw.replace(/android:versionName="[^"]+"/, `android:versionName="${next}"`);
    manUpdated = manUpdated.replace(/android:versionCode="\d+"/, `android:versionCode="${nextCode}"`);
    fs.writeFileSync(manifestPath, manUpdated, 'utf8');
    console.log(`[OK] Bumped all 5 version files: ${cur} -> ${next} (versionCode=${nextCode})`);
  }
  return { cur, next, nextCode };
}

const SYNC_EXCLUDE_TOP = new Set(['.git', '.runtime', '.codex-attachments', '.agents', '.claude', '.codex', '.mcp.json', 'android-app', 'cs3-plugin', 'node_modules']);
const SYNC_PROTECTED_FILES = new Set([
  '.env',
  'cloudflared.exe',
  'mega-bridge/saved-config.json',
  'mega-bridge/saved-prefs.json',
  'mega-bridge/blacklist.json',
  'mega-bridge/custom-repos.json',
  'mega-bridge/custom-m3u.json',
  'mega-bridge/custom-mdblist.json',
  'mega-bridge/telemetry-state.json',
  'mega-bridge/notifications-state.json',
  'mega-bridge/telemetry-meta.json',
  'mega-bridge/.proxy-hmac-key',
  'mega-bridge/.admin-csrf-token',
  'trhub/speed.json',
  'trhub/provstat.json',
  'cs-host/unrestricted-repos.txt'
]);
const SYNC_PROTECTED_PREFIXES = [
  '.runtime/',
  'node_modules/',
  'mega-bridge/node_modules/',
  'trhub/node_modules/',
  'trhub/tl/',
  'kraptor-bridge/node_modules/',
  'kraptor-bridge/cache/',
  'kraptor-bridge/tx/',
  'cs-host/cache/',
  'cs-host/lib/',
  'cs-host/tools/',
  'cs-host/out/'
];

function isProtectedRel(rel) {
  const norm = rel.replace(/\\/g, '/');
  const top = norm.split('/')[0];
  if (SYNC_EXCLUDE_TOP.has(top)) return true;
  if (SYNC_PROTECTED_FILES.has(norm)) return true;
  if (SYNC_PROTECTED_PREFIXES.some((p) => norm.startsWith(p))) return true;
  if (/\.(log|log\.old|zip|apk|out|err)$/i.test(norm)) return true;
  return false;
}

function syncToLiveDir() {
  if (!LIVE_DIR || !fs.existsSync(LIVE_DIR)) {
    console.log(`[WARN] Live dir not configured or not found, skipping sync: ${LIVE_DIR || '(unset)'}`);
    return 0;
  }
  let copied = 0;
  function walk(dir, relBase) {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const rel = relBase ? relBase + '/' + ent.name : ent.name;
      if (isProtectedRel(rel)) continue;
      const src = path.join(dir, ent.name);
      const dst = path.join(LIVE_DIR, rel);
      if (ent.isDirectory()) {
        walk(src, rel);
      } else if (ent.isFile()) {
        let same = false;
        if (fs.existsSync(dst)) {
          try { same = fs.readFileSync(src).equals(fs.readFileSync(dst)); } catch {}
        }
        if (!same) {
          fs.mkdirSync(path.dirname(dst), { recursive: true });
          fs.copyFileSync(src, dst);
          copied++;
        }
      }
    }
  }
  walk(REPO_ROOT, '');
  console.log(`[OK] Synced ${copied} changed file(s) to ${LIVE_DIR}`);
  return copied;
}

async function restartAndVerifyLocal(expectedVersion) {
  if (NO_RESTART || !LIVE_DIR || !fs.existsSync(LIVE_DIR)) return null;
  const psExe = 'powershell.exe';
  const stopPs = path.join(LIVE_DIR, 'scripts', 'stop-all.ps1');
  const startPs = path.join(LIVE_DIR, 'scripts', 'start-all.ps1');
  if (fs.existsSync(stopPs)) {
    console.log(`[RUN] ${psExe} -NoProfile -ExecutionPolicy Bypass -File ${stopPs}`);
    try { execFileSync(psExe, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', stopPs], { cwd: LIVE_DIR, stdio: 'ignore', timeout: 30000 }); } catch {}
    await new Promise((r) => setTimeout(r, 1200));
  }
  if (fs.existsSync(startPs)) {
    console.log(`[RUN] ${psExe} -NoProfile -ExecutionPolicy Bypass -File ${startPs}`);
    execFileSync(psExe, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', startPs], { cwd: LIVE_DIR, stdio: 'ignore', timeout: 90000 });
  }
  const deadline = Date.now() + 75000;
  let lastHealth = null;
  const healthPort = Number(process.env.MEGA_PORT || process.env.PORT || 17410) || 17410;
  while (Date.now() < deadline) {
    try {
      const r = await fetch('http://127.0.0.1:' + healthPort + '/health', { signal: AbortSignal.timeout(4000) });
      if (r.ok) {
        const j = await r.json();
        lastHealth = j;
        if (j.ok && j.version === expectedVersion && Number(j.providersLoaded) > 0) {
          console.log(`[OK] Local mega-bridge healthy: v${j.version}, providersLoaded=${j.providersLoaded}`);
          return j;
        }
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error('Local mega-bridge failed health check after restart: ' + JSON.stringify(lastHealth));
}

async function main() {
  if (!COMMIT_MSG && !DRY_RUN) {
    throw new Error('Missing --message "<summary>" argument.');
  }
  const changed = preflightChecks();
  const versionFiles = ['VERSION', 'mega-bridge/VERSION', 'mega-bridge/package.json', 'mega-bridge/package-lock.json', 'android-app/app/src/main/AndroidManifest.xml'];
  const preBumpSnapshots = Object.fromEntries(versionFiles.map((f) => [f, fs.readFileSync(path.join(REPO_ROOT, f))]));
  const { next } = bumpPatchVersion();
  const tag = 'v' + next;

  if (DRY_RUN) {
    console.log(`[DRY-RUN] Changed files (${changed.length}):`);
    for (const c of changed) console.log('  ' + c);
    console.log(`[DRY-RUN] Ready to build APKs, sync to ${LIVE_DIR}, commit/tag ${tag}, push, and publish GitHub Release.`);
    return;
  }

  try {
    run(process.execPath, [path.join(REPO_ROOT, 'android-app/build-apk.cjs'), '--abi=arm64-v8a']);
    run(process.execPath, [path.join(REPO_ROOT, 'android-app/build-apk.cjs'), '--abi=armeabi-v7a']);

    run(process.execPath, [path.join(REPO_ROOT, 'scripts/publish-release.cjs')]);

    syncToLiveDir();
    await restartAndVerifyLocal(next);
  } catch (err) {
    for (const f of versionFiles) {
      try { fs.writeFileSync(path.join(REPO_ROOT, f), preBumpSnapshots[f]); } catch {}
    }
    throw err;
  }

  run('git', ['add', '-u']);
  run('git', ['add', '--', 'VERSION', 'mega-bridge/VERSION', 'mega-bridge/package.json', 'mega-bridge/package-lock.json', 'android-app/app/src/main/AndroidManifest.xml']);
  const fullCommitMsg = COMMIT_MSG.includes(tag) ? COMMIT_MSG : `${COMMIT_MSG} (${tag})`;
  run('git', ['commit', '-m', fullCommitMsg]);
  run('git', ['tag', tag]);
  run('git', ['push', 'origin', 'main', tag]);

  run(process.execPath, [path.join(REPO_ROOT, 'scripts/publish-release.cjs'), '--publish']);

  const sha = run('git', ['rev-parse', '--short', 'HEAD'], { capture: true }).trim();
  console.log(`\n[RELEASE_COMPLETE] tag=${tag} commit=${sha} url=https://github.com/0mamiis/lanettirr/releases/tag/${tag}`);
}

main().catch((err) => {
  console.error('[AUTO-RELEASE FAILED]', err && err.stack ? err.stack : err);
  process.exit(1);
});
