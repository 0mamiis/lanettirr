import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8');
const repoFiles = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], {
  cwd: root,
  encoding: 'utf8',
}).split('\0').filter(Boolean);

test('versions agree across project, Mega Bridge package, lockfile and Android manifest', () => {
  const top = read('VERSION').trim().replace(/^v/i, '');
  const mega = read('mega-bridge/VERSION').trim().replace(/^v/i, '');
  const pkg = JSON.parse(read('mega-bridge/package.json'));
  const lock = JSON.parse(read('mega-bridge/package-lock.json'));
  const android = read('android-app/app/src/main/AndroidManifest.xml');
  const manifest = android.match(/android:versionName="([^"]+)"/);
  assert.ok(manifest);
  assert.deepEqual([mega, pkg.version, lock.version, lock.packages?.['']?.version, manifest[1]], [top, top, top, top, top]);
});

test('all repository JSON configuration and data files parse', () => {
  const jsonFiles = repoFiles.filter(file => file.toLowerCase().endsWith('.json')
    && !file.split(/[\\/]/).some(part => part === 'node_modules' || part === '.git' || part === '.runtime'));
  assert.ok(jsonFiles.length > 0);
  for (const file of jsonFiles) {
    assert.doesNotThrow(() => JSON.parse(read(file)), 'valid JSON: ' + file);
  }
});

test('release and Android helper scripts do not contain developer-specific absolute paths', () => {
  const candidates = repoFiles.filter(file =>
    /^scripts\/[^/]+\.(?:cjs|mjs|ps1)$/i.test(file)
    || file === 'android-app/build-apk.cjs'
    || file === 'android-app/scripts/fetch-binaries.cjs');
  for (const file of candidates) {
    assert.doesNotMatch(read(file), /Users\/memin|Users\\memin/i, file);
  }
});

test('.gitignore protects custom runtime state and rotated old logs', () => {
  const rules = read('.gitignore').split(/\r?\n/).map(line => line.trim());
  for (const expected of ['mega-bridge/custom-repos.json', 'mega-bridge/custom-m3u.json', 'mega-bridge/custom-mdblist.json', '*.log.old']) {
    assert.ok(rules.includes(expected), 'missing ignore rule: ' + expected);
  }
});

test('compiled Java and DEX outputs have expected file signatures and versions', () => {
  const csOutDir = path.join(root, 'cs-host/out');
  const hostClasses = fs.readdirSync(csOutDir)
    .filter(name => name.startsWith('Host') && name.endsWith('.class'))
    .sort();
  assert.ok(hostClasses.includes('Host.class'), 'cs-host/out/Host.class must exist');
  assert.ok(hostClasses.includes('Host$PendingPlugin.class'), 'cs-host/out/Host$PendingPlugin.class must exist');
  for (const name of hostClasses) {
    const classFile = fs.readFileSync(path.join(csOutDir, name));
    assert.equal(classFile.readUInt32BE(0), 0xcafebabe, name + ' must have Java class magic');
    assert.equal(classFile.readUInt16BE(6), 61, name + ' must target Java 17 (major 61)');
  }
  const dexFile = fs.readFileSync(path.join(root, 'mega-bridge/cs3/classes.dex'));
  assert.equal(dexFile.subarray(0, 8).toString('latin1'), 'dex\n035\0');
});

test('cross-module entrypoints, release copying and Android boot permission stay connected', () => {
  const hub = read('trhub/hub.mjs');
  assert.match(hub, /loadScrapersAsync/);
  assert.match(hub, /cachedTextAsync/);
  assert.doesNotMatch(hub, /\bcachedText\s*\(/);

  const npmJava = read('android-app/app/src/main/java/com/lanettirr/app/NodeProcessManager.java');
  assert.match(npmJava, /env\.put\("NU_CONC",\s*is32\s*\?\s*"3"\s*:\s*"4"\)/);
  assert.match(npmJava, /env\.put\("BB_CONC",\s*is32\s*\?\s*"3"\s*:\s*"4"\)/);
  assert.ok(fs.existsSync(path.join(root, 'android-app/app/src/main/java/coil3/SingletonImageLoader.java')));
  for (const svc of ['egress/egress.mjs', 'kraptor-bridge/server.mjs', 'trhub/hub.mjs', 'unified/aggregator.mjs']) {
    assert.match(read(svc), /realpathSync/, svc + ' must resolve symlinks in isMain check');
  }
  const trPackage = JSON.parse(read('trhub/package.json'));
  assert.equal(path.resolve(root, 'trhub', trPackage.main), path.join(root, 'trhub/hub.mjs'));
  assert.ok(fs.existsSync(path.resolve(root, 'trhub', trPackage.main)));

  const updater = read('update.sh');
  const dynamicallyCopiesMegaBridge = /cd\s+"\$SRC_ROOT\/mega-bridge"[\s\S]{0,250}find\s+\.\s+-type\s+f/.test(updater);
  if (!dynamicallyCopiesMegaBridge) assert.match(updater, /tr-catalog\.js/);

  const windowsUpdater = read('scripts/update.ps1');
  assert.match(windowsUpdater, /mega-bridge[\\/]custom-repos\.json/);
  assert.match(windowsUpdater, /mega-bridge[\\/]custom-m3u\.json/);
  assert.match(windowsUpdater, /mega-bridge[\\/]custom-mdblist\.json/);
  assert.match(updater, /mega-bridge\/custom-mdblist\.json/);
  assert.match(read('termux-install.sh'), /mega-bridge\/custom-mdblist\.json/);
  assert.match(read('scripts/auto-release.cjs'), /mega-bridge\/custom-mdblist\.json/);
  assert.match(npmJava, /"mega-bridge\/custom-mdblist\.json"/);

  const manifest = read('android-app/app/src/main/AndroidManifest.xml');
  assert.match(manifest, /<uses-permission[^>]+android:name="android\.permission\.RECEIVE_BOOT_COMPLETED"/);
  assert.match(manifest, /<receiver[\s\S]*?android:name="\.BootReceiver"[\s\S]*?android:permission="android\.permission\.RECEIVE_BOOT_COMPLETED"/);
});

test('Android service teardown prevents late startup leaks', () => {
  const serviceJava = read('android-app/app/src/main/java/com/lanettirr/app/LanettirrService.java');
  const onDestroyMatch = serviceJava.match(/public void onDestroy\(\)\s*\{[\s\S]*?\n    \}/);
  assert.ok(onDestroyMatch, 'LanettirrService.onDestroy() must exist');
  assert.match(onDestroyMatch[0], /nodeManager\.markDestroyed\(\)/, 'onDestroy() must call nodeManager.markDestroyed()');

  const startAllMatch = serviceJava.match(/private void startAllInternal\(\)\s*\{[\s\S]*?\n    \}/);
  assert.ok(startAllMatch, 'LanettirrService.startAllInternal() must exist');
  assert.match(startAllMatch[0], /if\s*\(\s*destroyed\s*\|\|\s*started\s*\)/, 'startAllInternal() must bail out when destroyed');
  assert.match(startAllMatch[0], /isStartAborted\s*\(/, 'startAllInternal() must guard startup steps with isStartAborted()');

  const npmJava = read('android-app/app/src/main/java/com/lanettirr/app/NodeProcessManager.java');
  assert.match(npmJava, /private\s+volatile\s+boolean\s+permanentlyStopped\s*=\s*false;/);
  assert.match(npmJava, /public\s+void\s+markDestroyed\s*\(\)/);
  const npmStartAllMatch = npmJava.match(/public void startAll\([^\)]*\)\s*throws IOException\s*\{[\s\S]*?\n    \}/);
  assert.ok(npmStartAllMatch, 'NodeProcessManager.startAll() must exist');
  assert.match(
    npmStartAllMatch[0],
    /if\s*\(\s*permanentlyStopped\s*\)\s*\{[\s\S]*?this\.stopping\s*=\s*true;\s*return;\s*\}/,
    'NodeProcessManager.startAll() must abort before clearing stopping when permanentlyStopped'
  );
});
