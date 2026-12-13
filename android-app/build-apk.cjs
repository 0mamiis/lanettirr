#!/usr/bin/env node
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ANDROID_APP_DIR = __dirname;
const APP_DIR = path.join(ANDROID_APP_DIR, 'app');
const SRC_MAIN = path.join(APP_DIR, 'src', 'main');
const RES_DIR = path.join(SRC_MAIN, 'res');
const ASSETS_DIR = path.join(SRC_MAIN, 'assets');
const TARGET_ABI = (() => {
  const a = process.argv.find(x => x.startsWith('--abi='));
  const v = a ? a.slice('--abi='.length).trim() : 'arm64-v8a';
  if (v !== 'arm64-v8a' && v !== 'armeabi-v7a') throw new Error('Unsupported ABI: ' + v);
  return v;
})();
const JNILIBS_DIR = path.join(SRC_MAIN, 'jniLibs', TARGET_ABI);
const JAVA_SRC_DIR = path.join(SRC_MAIN, 'java');
const LIBS_DIR = path.join(APP_DIR, 'libs');
const MANIFEST = path.join(SRC_MAIN, 'AndroidManifest.xml');
const BUILD_DIR = path.join(ANDROID_APP_DIR, 'build');
const WORK_DIR = path.join(BUILD_DIR, 'work-' + TARGET_ABI);
const CACHE_DIR = path.join(ANDROID_APP_DIR, '.build-cache');
const OUT_APK = path.join(BUILD_DIR, 'Lanettirr-' + TARGET_ABI + '.apk');

function findSdk() {
  const candidates = [
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Android', 'Sdk') : '',
    process.env.HOME ? path.join(process.env.HOME, 'Android', 'Sdk') : '',
    process.env.HOME ? path.join(process.env.HOME, 'Library', 'Android', 'sdk') : ''
  ].filter(Boolean);
  for (const c of candidates) {
    if (fs.existsSync(path.join(c, 'build-tools')) && fs.existsSync(path.join(c, 'platforms'))) {
      return c;
    }
  }
  throw new Error('Android SDK not found. Set ANDROID_HOME or ANDROID_SDK_ROOT.');
}

function findPython() {
  const bins = process.platform === 'win32' ? ['py', 'python3', 'python'] : ['python3', 'python'];
  for (const bin of bins) {
    try {
      execFileSync(bin, ['--version'], { stdio: 'ignore', windowsHide: true });
      return bin;
    } catch (_) {}
  }
  throw new Error('Python 3 not found in PATH (tried ' + bins.join(', ') + ').');
}

function highestSubdir(parent) {
  const entries = fs.readdirSync(parent).filter(e => fs.statSync(path.join(parent, e)).isDirectory());
  entries.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  if (!entries.length) throw new Error('No subdirectories in ' + parent);
  return path.join(parent, entries[entries.length - 1]);
}

function walkFiles(dir, ext) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walkFiles(p, ext));
    else if (!ext || p.endsWith(ext)) out.push(p);
  }
  return out;
}

function run(bin, args, opts = {}) {
  const t0 = Date.now();
  const label = opts.label || path.basename(bin);
  console.log('\n>>> [' + label + '] ' + bin + ' ' + args.slice(0, 8).join(' ') + (args.length > 8 ? ' ...' : ''));
  try {
    const out = execFileSync(bin, args, {
      cwd: opts.cwd || ANDROID_APP_DIR,
      env: opts.env ? { ...process.env, ...opts.env } : process.env,
      stdio: opts.capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
      maxBuffer: 32 * 1024 * 1024,
      windowsHide: true
    });
    console.log('[OK] ' + label + ' (' + ((Date.now() - t0) / 1000).toFixed(1) + 's)');
    return out ? out.toString('utf8') : '';
  } catch (e) {
    if (opts.capture) {
      if (e.stdout) console.error(e.stdout.toString('utf8'));
      if (e.stderr) console.error(e.stderr.toString('utf8'));
    }
    throw e;
  }
}

function loadKeystoreConfig() {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  const envFile = path.join(CACHE_DIR, 'keystore.env');
  const fileCfg = {};
  if (fs.existsSync(envFile)) {
    for (const rawLine of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
      const m = rawLine.trim().match(/^([A-Z0-9_]+)=(.*)$/);
      if (m) fileCfg[m[1]] = m[2].trim();
    }
  }
  const ks = process.env.LANETTIRR_KS_PATH || fileCfg.LANETTIRR_KS_PATH || path.join(CACHE_DIR, 'lanettirr-release.jks');
  const alias = process.env.LANETTIRR_KS_ALIAS || fileCfg.LANETTIRR_KS_ALIAS || 'lanettirr';
  let pass = process.env.LANETTIRR_KS_PASS || fileCfg.LANETTIRR_KS_PASS || '';
  if (!fs.existsSync(ks)) {
    if (!pass) {
      pass = require('crypto').randomBytes(16).toString('hex');
      fs.writeFileSync(envFile, 'LANETTIRR_KS_PASS=' + pass + '\nLANETTIRR_KS_ALIAS=' + alias + '\n', { encoding: 'utf8', mode: 0o600 });
      console.log('[INFO] Generated local dev keystore credentials in .build-cache/keystore.env (gitignored)');
    }
    run('keytool', [
      '-genkeypair', '-v',
      '-keystore', ks,
      '-storepass:env', 'LANETTIRR_KS_PASS',
      '-keypass:env', 'LANETTIRR_KS_PASS',
      '-alias', alias,
      '-keyalg', 'RSA',
      '-keysize', '2048',
      '-validity', '10000',
      '-dname', 'CN=Lanettirr, OU=Mobile, O=Lanettirr, L=TR, C=TR'
    ], { label: 'keytool', env: { ...process.env, LANETTIRR_KS_PASS: pass } });
  } else if (!pass) {
    throw new Error('Keystore exists at ' + ks + ' but LANETTIRR_KS_PASS is not set (set env var or android-app/.build-cache/keystore.env)');
  }
  return { ks, alias, pass };
}

function main() {
  const tStart = Date.now();
  const sdk = findSdk();
  const buildTools = highestSubdir(path.join(sdk, 'build-tools'));
  const platformDir = highestSubdir(path.join(sdk, 'platforms'));
  const androidJar = path.join(platformDir, 'android.jar');
  const isWin = process.platform === 'win32';
  const aapt2 = path.join(buildTools, isWin ? 'aapt2.exe' : 'aapt2');
  const zipalign = path.join(buildTools, isWin ? 'zipalign.exe' : 'zipalign');
  const d8Jar = path.join(buildTools, 'lib', 'd8.jar');
  const apksignerJar = path.join(buildTools, 'lib', 'apksigner.jar');

  console.log('SDK        :', sdk);
  console.log('BuildTools :', buildTools);
  console.log('Platform   :', platformDir);
  console.log('Target ABI :', TARGET_ABI);

  if (!fs.existsSync(path.join(JNILIBS_DIR, 'libnode.so'))) {
    throw new Error('Missing jniLibs for ' + TARGET_ABI + '. Run: node android-app/scripts/fetch-binaries.cjs --abi=' + TARGET_ABI);
  }
  if (!fs.existsSync(path.join(LIBS_DIR, 'cs-runtime.jar'))) {
    throw new Error('Missing cs-runtime.jar. Run: node android-app/scripts/fetch-binaries.cjs');
  }
  if (!fs.existsSync(path.join(ASSETS_DIR, 'lanettirr-bundle.zip'))) {
    throw new Error('Missing lanettirr-bundle.zip. Run: node android-app/scripts/fetch-binaries.cjs');
  }
  // Always repack assets/lanettirr-bundle.zip from current repo so APK never ships stale JS/VERSION!
  run(process.execPath, [path.join(ANDROID_APP_DIR, 'scripts', 'fetch-binaries.cjs'), '--bundle-only'], { label: 'repack lanettirr-bundle.zip' });

  // Clean ABI-specific work dir safely (preserves sibling ABI APKs in build/)
  fs.mkdirSync(BUILD_DIR, { recursive: true });
  if (fs.existsSync(WORK_DIR)) {
    fs.rmSync(WORK_DIR, { recursive: true, force: true });
  }
  const genDir = path.join(WORK_DIR, 'gen');
  const classesDir = path.join(WORK_DIR, 'classes');
  const dexDir = path.join(WORK_DIR, 'dex');
  fs.mkdirSync(genDir, { recursive: true });
  fs.mkdirSync(classesDir, { recursive: true });
  fs.mkdirSync(dexDir, { recursive: true });

  // 1. aapt2 compile
  const resZip = path.join(WORK_DIR, 'res.zip');
  run(aapt2, ['compile', '--dir', RES_DIR, '-o', resZip], { label: 'aapt2 compile' });

  // 2. aapt2 link
  const resLinkedApk = path.join(WORK_DIR, 'res-linked.apk');
  run(aapt2, [
    'link',
    '-I', androidJar,
    '--manifest', MANIFEST,
    '-A', ASSETS_DIR,
    '--java', genDir,
    '-o', resLinkedApk,
    resZip,
    '--min-sdk-version', '24',
    '--target-sdk-version', '35',
    '--auto-add-overlay',
    '-0', 'zip'
  ], { label: 'aapt2 link' });

  // 3. javac
  const libJars = walkFiles(LIBS_DIR, '.jar').sort();
  const cp = [androidJar, ...libJars].join(path.delimiter);
  const javaSources = [...walkFiles(genDir, '.java'), ...walkFiles(JAVA_SRC_DIR, '.java')].sort();
  console.log('Java sources:', javaSources.length, '| Lib JARs:', libJars.length);

  run('javac', [
    '--release', '11',
    '-encoding', 'UTF-8',
    '-cp', cp,
    '-d', classesDir,
    ...javaSources
  ], { label: 'javac' });

  // 4. Package app classes into a JAR for D8
  const appClassesJar = path.join(WORK_DIR, 'app-classes.jar');
  run('jar', ['cf', appClassesJar, '-C', classesDir, '.'], { label: 'jar app-classes' });

  // 5. Split j$/ desugared library classes out of cs-runtime.jar (D8 requires j$.* in its own DEX)
  const csRuntimeJar = path.join(LIBS_DIR, 'cs-runtime.jar');
  const csMainJar = path.join(WORK_DIR, 'cs-main.jar');
  const csDesugarJar = path.join(WORK_DIR, 'cs-desugar.jar');
  const pySplit = [
    'import sys, zipfile',
    'src, main_out, desugar_out = sys.argv[1:4]',
    'mc = dc = sc = 0',
    'with zipfile.ZipFile(src, "r") as zin, \\',
    '     zipfile.ZipFile(main_out, "w", compression=zipfile.ZIP_STORED) as zmain, \\',
    '     zipfile.ZipFile(desugar_out, "w", compression=zipfile.ZIP_STORED) as zdes:',
    '    for info in zin.infolist():',
    '        n = info.filename',
    '        if n.endswith("/") or not n.endswith(".class"):',
    '            continue',
    '        if n.startswith("j$/"):',
    '            zdes.writestr(n, zin.read(n))',
    '            dc += 1',
    '        elif n.startswith("java/"):',
    '            sc += 1',
    '        else:',
    '            zmain.writestr(n, zin.read(n))',
    '            mc += 1',
    'print(f"Split cs-runtime.jar -> main={mc} classes, j$={dc} classes, skipped_java={sc}")'
  ].join('\n');
  const pythonBin = findPython();
  run(pythonBin, ['-c', pySplit, csRuntimeJar, csMainJar, csDesugarJar], { label: 'split cs-runtime' });

  const otherLibJars = libJars.filter(j => path.basename(j) !== 'cs-runtime.jar');
  const dexMainDir = path.join(WORK_DIR, 'dex-main');
  const dexDesugarDir = path.join(WORK_DIR, 'dex-desugar');
  fs.mkdirSync(dexMainDir, { recursive: true });
  fs.mkdirSync(dexDesugarDir, { recursive: true });

  // 5a. D8 main classes (app + cs-main + support jars)
  const d8MainOut = run('java', [
    '-Xmx2048m',
    '-cp', d8Jar,
    'com.android.tools.r8.D8',
    '--release',
    '--min-api', '24',
    '--lib', androidJar,
    '--classpath', csDesugarJar,
    '--output', dexMainDir,
    appClassesJar,
    csMainJar,
    ...otherLibJars
  ], { label: 'd8 main', capture: true });
  if (d8MainOut.trim()) console.log('d8 main output lines:', d8MainOut.trim().split(/\r?\n/).length);

  // 5b. D8 desugared j$/ classes into separate DEX
  const d8DesOut = run('java', [
    '-Xmx1024m',
    '-cp', d8Jar,
    'com.android.tools.r8.D8',
    '--release',
    '--min-api', '24',
    '--lib', androidJar,
    '--classpath', csMainJar,
    '--output', dexDesugarDir,
    csDesugarJar
  ], { label: 'd8 desugar (j$)', capture: true });
  if (d8DesOut.trim()) console.log('d8 desugar output lines:', d8DesOut.trim().split(/\r?\n/).length);

  // Number all DEX files sequentially in build/dex/ (classes.dex, classes2.dex, ...)
  const mainDexes = walkFiles(dexMainDir, '.dex').sort((a, b) => path.basename(a).localeCompare(path.basename(b), undefined, { numeric: true }));
  const desugarDexes = walkFiles(dexDesugarDir, '.dex').sort((a, b) => path.basename(a).localeCompare(path.basename(b), undefined, { numeric: true }));
  let dexIdx = 1;
  for (const df of [...mainDexes, ...desugarDexes]) {
    const targetName = dexIdx === 1 ? 'classes.dex' : ('classes' + dexIdx + '.dex');
    fs.copyFileSync(df, path.join(dexDir, targetName));
    dexIdx++;
  }

  const dexFiles = walkFiles(dexDir, '.dex').sort();
  console.log('DEX files generated:', dexFiles.map(f => path.basename(f) + ' (' + (fs.statSync(f).size / 1048576).toFixed(2) + ' MB)').join(', '));

  // 6. Assemble APK (preserve STORED entries from res-linked.apk, add classes*.dex, Java resources from libs, and jniLibs)
  const unalignedApk = path.join(WORK_DIR, 'unaligned.apk');
  const pyAssembler = [
    'import os, sys, zipfile, glob',
    'res_apk, dex_dir, jni_dir, libs_dir, out_apk, abi = sys.argv[1:7]',
    'seen = set()',
    'services = {}',
    'with zipfile.ZipFile(out_apk, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zout:',
    '    # 1. Copy linked resources & manifest & assets preserving STORED flags',
    '    with zipfile.ZipFile(res_apk, "r") as zin:',
    '        for info in zin.infolist():',
    '            data = zin.read(info.filename)',
    '            zi = zipfile.ZipInfo(info.filename, date_time=(2026, 1, 1, 0, 0, 0))',
    '            zi.compress_type = info.compress_type',
    '            zout.writestr(zi, data)',
    '            seen.add(info.filename)',
    '    # 2. Add DEX files',
    '    for dp in sorted(glob.glob(os.path.join(dex_dir, "*.dex"))):',
    '        name = os.path.basename(dp)',
    '        zout.write(dp, name, compress_type=zipfile.ZIP_DEFLATED)',
    '        seen.add(name)',
    '    # 3. Merge required Java resources from app/libs/*.jar',
    '    for jp in sorted(glob.glob(os.path.join(libs_dir, "*.jar"))):',
    '        with zipfile.ZipFile(jp, "r") as zj:',
    '            for info in zj.infolist():',
    '                n = info.filename',
    '                if n.endswith("/") or n.endswith(".class"):',
    '                    continue',
    '                if n.startswith("META-INF/services/"):',
    '                    txt = zj.read(n).decode("utf-8", errors="ignore")',
    '                    services.setdefault(n, [])',
    '                    for line in txt.splitlines():',
    '                        s = line.strip()',
    '                        if s and not s.startswith("#") and s not in services[n]:',
    '                            services[n].append(s)',
    '                    continue',
    '                keep = (',
    '                    n.startswith("kotlin/") or',
    '                    n.startswith("okhttp3/") or',
    '                    (n.startswith("META-INF/") and n.endswith(".kotlin_module"))',
    '                )',
    '                if keep and n not in seen:',
    '                    zout.writestr(n, zj.read(n), compress_type=zipfile.ZIP_DEFLATED)',
    '                    seen.add(n)',
    '    for svc_name, lines in sorted(services.items()):',
    '        if svc_name not in seen and lines:',
    '            zout.writestr(svc_name, (chr(10).join(lines) + chr(10)).encode("utf-8"), compress_type=zipfile.ZIP_DEFLATED)',
    '            seen.add(svc_name)',
    '    # 4. Add ABI native libs (DEFLATED, extracted at install time since extractNativeLibs=true)',
    '    so_count = 0',
    '    for sp in sorted(glob.glob(os.path.join(jni_dir, "lib*.so"))):',
    '        arc = "lib/" + abi + "/" + os.path.basename(sp)',
    '        zout.write(sp, arc, compress_type=zipfile.ZIP_DEFLATED)',
    '        so_count += 1',
    'print(f"Assembled APK: {len(seen)} entries + {so_count} {abi} libs, {len(services)} service files")'
  ].join('\n');

  run(pythonBin, ['-c', pyAssembler, resLinkedApk, dexDir, JNILIBS_DIR, LIBS_DIR, unalignedApk, TARGET_ABI], { label: 'assemble APK' });

  // 7. zipalign
  const alignedApk = path.join(WORK_DIR, 'aligned.apk');
  run(zipalign, ['-f', '-p', '4', unalignedApk, alignedApk], { label: 'zipalign' });

  // 8. Sign APK
  const { ks, alias: ksAlias, pass: ksPass } = loadKeystoreConfig();
  run('java', [
    '-jar', apksignerJar,
    'sign',
    '--v1-signing-enabled', 'true',
    '--ks', ks,
    '--ks-pass', 'env:LANETTIRR_KS_PASS',
    '--key-pass', 'env:LANETTIRR_KS_PASS',
    '--ks-key-alias', ksAlias,
    '--out', OUT_APK,
    alignedApk
  ], { label: 'apksigner sign', env: { LANETTIRR_KS_PASS: ksPass } });

  // 9. Verify signature & badging
  const verifyOut = run('java', ['-jar', apksignerJar, 'verify', '--verbose', OUT_APK], { label: 'apksigner verify', capture: true });
  console.log(verifyOut.trim());

  // 9b. Write SHA-256 sidecar for ApkUpdater verification
  const crypto = require('crypto');
  const apkSha = crypto.createHash('sha256').update(fs.readFileSync(OUT_APK)).digest('hex');
  const shaFile = OUT_APK + '.sha256';
  fs.writeFileSync(shaFile, apkSha + '  ' + path.basename(OUT_APK) + '\n', 'utf8');
  console.log('[OK] SHA-256:', apkSha, '->', shaFile);
  // 9c. Copy OTA bundle + SHA-256 sidecar into build/ for GitHub Releases
  const srcBundle = path.join(ASSETS_DIR, 'lanettirr-bundle.zip');
  const outBundle = path.join(BUILD_DIR, 'lanettirr-bundle.zip');
  fs.copyFileSync(srcBundle, outBundle);
  const bundleSha = crypto.createHash('sha256').update(fs.readFileSync(outBundle)).digest('hex');
  const bundleShaFile = outBundle + '.sha256';
  fs.writeFileSync(bundleShaFile, bundleSha + '  lanettirr-bundle.zip\n', 'utf8');
  console.log('[OK] OTA Bundle SHA-256:', bundleSha, '->', bundleShaFile);

  const badgingOut = run(aapt2, ['dump', 'badging', OUT_APK], { label: 'aapt2 badging', capture: true });
  const badgingLines = badgingOut.split(/\r?\n/).filter(l => /^(package:|sdkVersion:|targetSdkVersion:|application-label:|native-code:|launchable-activity:)/.test(l));
  console.log('\n=== APK Badging ===\n' + badgingLines.join('\n'));

  const sizeMb = (fs.statSync(OUT_APK).size / 1048576).toFixed(2);
  console.log('\n========================================');
  console.log('SUCCESS! Built: ' + OUT_APK);
  console.log('APK Size      : ' + sizeMb + ' MB');
  console.log('Total Time    : ' + ((Date.now() - tStart) / 1000).toFixed(1) + 's');
  console.log('========================================');
}

main();
