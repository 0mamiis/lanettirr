#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const zlib = require('zlib');
const { execFileSync } = require('child_process');

const ANDROID_ROOT = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(ANDROID_ROOT, '..');
const CACHE_DIR = path.join(ANDROID_ROOT, '.build-cache');
const TARGET_ABI = (() => {
  const a = process.argv.find(x => x.startsWith('--abi='));
  const v = a ? a.slice('--abi='.length).trim() : 'arm64-v8a';
  if (v !== 'arm64-v8a' && v !== 'armeabi-v7a') throw new Error('Unsupported ABI: ' + v);
  return v;
})();
const IS_ARM32 = TARGET_ABI === 'armeabi-v7a';
const EXPECTED_EMACHINE = IS_ARM32 ? 40 : 183;
const TERMUX_ARCH = IS_ARM32 ? 'arm' : 'aarch64';
const JNI_DIR = path.join(ANDROID_ROOT, 'app', 'src', 'main', 'jniLibs', TARGET_ABI);
const ASSETS_DIR = path.join(ANDROID_ROOT, 'app', 'src', 'main', 'assets');
const LIBS_DIR = path.join(ANDROID_ROOT, 'app', 'libs');

const TERMUX_BASE = 'https://packages-cf.termux.dev/apt/termux-main';
const HUSEN_FFMPEG_URL = 'https://github.com/husen-hn/ffmpeg-android-binary/releases/download/v2.0.0/' + TARGET_ABI + '.zip';
const PINNED_HUSEN_FFMPEG_SHA256 = {
  'arm64-v8a': 'a7085d380586aed79f8d12a294ee294025a4ce05ebb2e44caad4928073a64293',
  'armeabi-v7a': '8e8d858e0277ee12d4217599fbf7e6a309efef9f60c8972e915fa3d9148bd4d7',
};

const ANDROID_SYSTEM_LIBS = new Set([
  'libc.so', 'libm.so', 'libdl.so', 'liblog.so', 'libz.so',
  'libandroid.so', 'libmediandk.so', 'libOpenSLES.so', 'libstdc++.so',
  'libEGL.so', 'libGLESv2.so', 'libjnigraphics.so',
]);

fs.mkdirSync(CACHE_DIR, { recursive: true });
fs.mkdirSync(JNI_DIR, { recursive: true });
fs.mkdirSync(ASSETS_DIR, { recursive: true });
fs.mkdirSync(LIBS_DIR, { recursive: true });

function findPython() {
  for (const bin of ['python3', 'python']) {
    try {
      execFileSync(bin, ['--version'], { stdio: 'ignore', windowsHide: true });
      return bin;
    } catch (_) {}
  }
  throw new Error('Python 3 not found in PATH (tried python3, python).');
}

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

async function downloadFile(url, dest) {
  if (fs.existsSync(dest) && fs.statSync(dest).size > 0) return dest;
  console.log('[DL]', path.basename(dest), '<-', url);
  const r = await fetch(url, { headers: { 'User-Agent': 'lanettirr-android-builder' }, signal: AbortSignal.timeout(60000) });
  if (!r.ok) throw new Error('Download failed ' + r.status + ': ' + url);
  const buf = Buffer.from(await r.arrayBuffer());
  const tmp = dest + '.tmp';
  fs.writeFileSync(tmp, buf);
  fs.renameSync(tmp, dest);
  return dest;
}

// Parse Debian .deb (standard ar archive) and return { name, buf } for data.tar.*
function extractDebDataTar(debBuf) {
  if (debBuf.subarray(0, 8).toString('ascii') !== '!<arch>\n') {
    throw new Error('Invalid .deb ar magic');
  }
  let off = 8;
  while (off + 60 <= debBuf.length) {
    const rawName = debBuf.subarray(off, off + 16).toString('ascii').trim().replace(/\/$/, '');
    const size = parseInt(debBuf.subarray(off + 48, off + 58).toString('ascii').trim(), 10);
    const bodyStart = off + 60;
    const bodyEnd = bodyStart + size;
    if (rawName.startsWith('data.tar')) {
      return { name: rawName, buf: debBuf.subarray(bodyStart, bodyEnd) };
    }
    off = bodyEnd + (size % 2);
  }
  throw new Error('No data.tar.* found in .deb');
}

// Pure-Node POSIX ustar/pax tar reader (handles regular files + symlinks cleanly on Windows!)
function parseTarEntries(tarBuf) {
  const entries = [];
  let off = 0;
  let paxPath = null;
  let paxLink = null;
  let gnuLongName = null;
  let gnuLongLink = null;
  while (off + 512 <= tarBuf.length) {
    const hdr = tarBuf.subarray(off, off + 512);
    if (hdr.every(b => b === 0)) break;
    const readStr = (s, n) => {
      const slice = hdr.subarray(s, s + n);
      const z = slice.indexOf(0);
      return (z >= 0 ? slice.subarray(0, z) : slice).toString('utf8');
    };
    const nameRaw = readStr(0, 100);
    const prefix = readStr(345, 155);
    const typeFlag = String.fromCharCode(hdr[156] || 48);
    const sizeStr = readStr(124, 12).trim();
    const size = sizeStr ? parseInt(sizeStr, 8) : 0;
    const linkRaw = readStr(157, 100);
    off += 512;
    const data = size > 0 ? tarBuf.subarray(off, off + size) : Buffer.alloc(0);
    off += Math.ceil(size / 512) * 512;

    if (typeFlag === 'L') { gnuLongName = data.toString('utf8').replace(/\0+$/, ''); continue; }
    if (typeFlag === 'K') { gnuLongLink = data.toString('utf8').replace(/\0+$/, ''); continue; }
    if (typeFlag === 'x') {
      const txt = data.toString('utf8');
      let p = 0;
      while (p < txt.length) {
        const sp = txt.indexOf(' ', p);
        if (sp < 0) break;
        const len = parseInt(txt.slice(p, sp), 10);
        if (!len) break;
        const rec = txt.slice(sp + 1, p + len - 1);
        const eq = rec.indexOf('=');
        if (eq > 0) {
          const k = rec.slice(0, eq);
          const v = rec.slice(eq + 1);
          if (k === 'path') paxPath = v;
          if (k === 'linkpath') paxLink = v;
        }
        p += len;
      }
      continue;
    }
    if (typeFlag === 'g') continue;

    let fullPath = paxPath || gnuLongName || (prefix ? prefix + '/' + nameRaw : nameRaw);
    let linkTarget = paxLink || gnuLongLink || linkRaw;
    paxPath = null; paxLink = null; gnuLongName = null; gnuLongLink = null;
    fullPath = fullPath.replace(/^\.\//, '');
    entries.push({ path: fullPath, type: typeFlag, data, linkTarget });
  }
  return entries;
}

function decompressDataTar(name, buf) {
  if (name.endsWith('.gz')) return zlib.gunzipSync(buf);
  if (name.endsWith('.tar')) return buf;
  const tmpIn = path.join(CACHE_DIR, 'tmp-' + process.pid + '-' + Math.random().toString(36).slice(2) + '-' + name);
  const tmpOut = tmpIn + '.tar';
  try {
    fs.writeFileSync(tmpIn, buf);
    if (name.endsWith('.xz')) {
      for (const py of ['python', 'python3', 'py']) {
        try {
          execFileSync(py, ['-c', 'import lzma,sys; open(sys.argv[2],"wb").write(lzma.decompress(open(sys.argv[1],"rb").read()))', tmpIn, tmpOut], { stdio: 'ignore' });
          if (fs.existsSync(tmpOut)) return fs.readFileSync(tmpOut);
        } catch {}
      }
      try { return execFileSync('xz', ['-dc', tmpIn], { maxBuffer: 256 * 1024 * 1024 }); } catch {}
    }
    if (name.endsWith('.zst')) {
      try { return execFileSync('zstd', ['-dc', tmpIn], { maxBuffer: 256 * 1024 * 1024 }); } catch {}
    }
    throw new Error('No decompressor found for ' + name);
  } finally {
    try { fs.unlinkSync(tmpIn); } catch {}
    try { fs.unlinkSync(tmpOut); } catch {}
  }
}

// Rename versioned ELF soname libfoo.so.1.2 -> libfoo_1_2.so (EXACT SAME BYTE LENGTH!)
function flattenSoName(name) {
  const m = /^(lib.+?)\.so\.([0-9.]+)$/.exec(name);
  if (!m) return name;
  const ver = m[2].replace(/\./g, '_');
  const next = m[1] + '_' + ver + '.so';
  if (next.length !== name.length) {
    throw new Error('Length mismatch renaming ' + name + ' -> ' + next);
  }
  return next;
}

// Inspect & patch ELF32 (arm LE) or ELF64 (aarch64 LE) DT_NEEDED, DT_SONAME, DT_RUNPATH/DT_RPATH in-place!
function inspectAndPatchElf(buf, { patch = true, forceSoname = null } = {}) {
  if (buf.length < 52 || buf[0] !== 0x7f || buf[1] !== 0x45 || buf[2] !== 0x4c || buf[3] !== 0x46) {
    return null;
  }
  const eiClass = buf[4]; // 1 = ELF32, 2 = ELF64
  if ((eiClass !== 1 && eiClass !== 2) || buf[5] !== 1) throw new Error('Not little-endian ELF32/ELF64');
  const is64 = eiClass === 2;
  const eMachine = buf.readUInt16LE(18);
  const eShoff = is64 ? Number(buf.readBigUInt64LE(40)) : buf.readUInt32LE(32);
  const eShentsize = is64 ? buf.readUInt16LE(58) : buf.readUInt16LE(46);
  const eShnum = is64 ? buf.readUInt16LE(60) : buf.readUInt16LE(48);

  let dynSec = null;
  let dynstrSec = null;
  for (let i = 0; i < eShnum; i++) {
    const off = eShoff + i * eShentsize;
    const shType = buf.readUInt32LE(off + 4);
    if (shType === 6) { // SHT_DYNAMIC
      const shLink = is64 ? buf.readUInt32LE(off + 40) : buf.readUInt32LE(off + 24);
      dynSec = {
        offset: is64 ? Number(buf.readBigUInt64LE(off + 24)) : buf.readUInt32LE(off + 16),
        size: is64 ? Number(buf.readBigUInt64LE(off + 32)) : buf.readUInt32LE(off + 20),
        entsize: (is64 ? Number(buf.readBigUInt64LE(off + 56)) : buf.readUInt32LE(off + 36)) || (is64 ? 16 : 8),
        link: shLink,
      };
      const strOff = eShoff + shLink * eShentsize;
      dynstrSec = {
        offset: is64 ? Number(buf.readBigUInt64LE(strOff + 24)) : buf.readUInt32LE(strOff + 16),
        size: is64 ? Number(buf.readBigUInt64LE(strOff + 32)) : buf.readUInt32LE(strOff + 20),
      };
      break;
    }
  }
  if (!dynSec || !dynstrSec) return { eMachine, needed: [], soname: '', runpath: '' };

  const readCstr = (relOff) => {
    const start = dynstrSec.offset + relOff;
    const end = buf.indexOf(0, start);
    return buf.subarray(start, end >= 0 ? end : start).toString('utf8');
  };
  const writeCstrInPlace = (relOff, oldStr, newStr) => {
    const oldLen = Buffer.byteLength(oldStr, 'utf8');
    const newBuf = Buffer.from(newStr, 'utf8');
    if (newBuf.length > oldLen) {
      throw new Error('Cannot patch in-place: ' + newStr + ' longer than ' + oldStr);
    }
    const start = dynstrSec.offset + relOff;
    newBuf.copy(buf, start);
    buf.fill(0, start + newBuf.length, start + oldLen);
  };

  const needed = [];
  let soname = '';
  let runpath = '';
  for (let pos = dynSec.offset; pos + dynSec.entsize <= dynSec.offset + dynSec.size; pos += dynSec.entsize) {
    const tag = is64 ? Number(buf.readBigInt64LE(pos)) : buf.readInt32LE(pos);
    const val = is64 ? Number(buf.readBigUInt64LE(pos + 8)) : buf.readUInt32LE(pos + 4);
    if (tag === 0) break; // DT_NULL
    if (tag === 1) { // DT_NEEDED
      const orig = readCstr(val);
      const next = patch ? flattenSoName(orig) : orig;
      if (patch && next !== orig) writeCstrInPlace(val, orig, next);
      needed.push(next);
    } else if (tag === 14) { // DT_SONAME
      const orig = readCstr(val);
      const next = patch ? (forceSoname || flattenSoName(orig)) : orig;
      if (patch && next !== orig) writeCstrInPlace(val, orig, next);
      soname = next;
    } else if (tag === 15 || tag === 29) { // DT_RPATH / DT_RUNPATH
      const orig = readCstr(val);
      let next = orig;
      if (patch && orig.includes('com.termux')) {
        next = '$ORIGIN';
        writeCstrInPlace(val, orig, next);
      }
      runpath = next;
    }
  }
  return { eMachine, needed, soname, runpath };
}

async function fetchTermuxNodeAndCurl() {
  console.log('\n=== [1/4] Fetching Termux ' + TERMUX_ARCH + ' (' + TARGET_ABI + ') nodejs-lts + curl + ca-certificates ===');
  const pkgIdxPath = path.join(CACHE_DIR, 'Packages-' + TERMUX_ARCH + '.gz');
  await downloadFile(TERMUX_BASE + '/dists/stable/main/binary-' + TERMUX_ARCH + '/Packages.gz', pkgIdxPath);
  const txt = zlib.gunzipSync(fs.readFileSync(pkgIdxPath)).toString('utf8');
  const pkgs = new Map();
  for (const blk of txt.split(/\r?\n\r?\n/)) {
    const obj = {};
    for (const line of blk.split(/\r?\n/)) {
      const i = line.indexOf(':');
      if (i > 0) obj[line.slice(0, i)] = line.slice(i + 1).trim();
    }
    if (obj.Package) pkgs.set(obj.Package, obj);
  }

  const roots = ['nodejs-lts', 'curl', 'ca-certificates'];
  const seen = new Set();
  const q = [...roots];
  while (q.length) {
    const n = q.shift();
    if (seen.has(n) || !pkgs.has(n)) continue;
    seen.add(n);
    const depStr = pkgs.get(n).Depends || '';
    for (const part of depStr.split(',')) {
      const first = part.split('|')[0].trim().split(/\s+/)[0];
      if (first && !seen.has(first)) q.push(first);
    }
  }

  // Collect all virtual filesystem files & symlinks from the 15 .deb packages
  const files = new Map();    // relPath -> Buffer
  const symlinks = new Map(); // relPath -> targetRelPath
  const prefix = 'data/data/com.termux/files/usr/';

  for (const name of seen) {
    const info = pkgs.get(name);
    const debFile = path.join(CACHE_DIR, path.basename(info.Filename).replace(/[:*?"<>|]/g, '_'));
    await downloadFile(TERMUX_BASE + '/' + info.Filename, debFile);
    if (!info.SHA256 || !/^[a-f0-9]{64}$/i.test(info.SHA256.trim())) {
      try { fs.unlinkSync(debFile); } catch (_) {}
      throw new Error('Missing or invalid SHA-256 in Termux package index for ' + path.basename(debFile));
    }
    const expected = info.SHA256.trim().toLowerCase();
    const actual = sha256File(debFile);
    if (actual !== expected) {
      try { fs.unlinkSync(debFile); } catch (_) {}
      throw new Error('SHA-256 mismatch for ' + path.basename(debFile) + ': expected ' + expected + ', got ' + actual);
    }
    const { name: tarName, buf: compBuf } = extractDebDataTar(fs.readFileSync(debFile));
    const tarBuf = decompressDataTar(tarName, compBuf);
    const entries = parseTarEntries(tarBuf);
    for (const e of entries) {
      if (!e.path.startsWith(prefix)) continue;
      const rel = e.path.slice(prefix.length);
      if (e.type === '0' || e.type === '\0') {
        files.set(rel, e.data);
      } else if (e.type === '2') {
        const resolved = e.linkTarget.startsWith('/')
          ? e.linkTarget.replace(/^\//, '').replace(prefix, '')
          : path.posix.normalize(path.posix.join(path.posix.dirname(rel), e.linkTarget));
        symlinks.set(rel, resolved);
      }
    }
  }

  function resolveVfs(rel, depth = 0) {
    if (depth > 8) return null;
    if (files.has(rel)) return { rel, buf: files.get(rel) };
    if (symlinks.has(rel)) return resolveVfs(symlinks.get(rel), depth + 1);
    return null;
  }

  // Extract CA bundle
  const caHit = resolveVfs('etc/tls/cert.pem');
  if (!caHit) throw new Error('Missing etc/tls/cert.pem in ca-certificates');
  fs.writeFileSync(path.join(CACHE_DIR, 'cacert.pem'), caHit.buf);
  console.log('[OK] cacert.pem:', (caHit.buf.length / 1024).toFixed(0), 'KB');

  // Start BFS from bin/node and bin/curl to copy ONLY actually needed .so files!
  const written = new Set();
  const libQueue = [];

  function writeBinary(vfsPath, outName) {
    const hit = resolveVfs(vfsPath);
    if (!hit) throw new Error('Missing binary: ' + vfsPath);
    const copy = Buffer.from(hit.buf);
    const meta = inspectAndPatchElf(copy, { patch: true });
    if (!meta || meta.eMachine !== EXPECTED_EMACHINE) throw new Error(vfsPath + ' is not ' + TARGET_ABI + ' ELF');
    fs.writeFileSync(path.join(JNI_DIR, outName), copy);
    written.add(outName);
    console.log('[BIN]', outName, (copy.length / 1048576).toFixed(2), 'MB | needed:', meta.needed.join(', '));
    for (const dep of meta.needed) libQueue.push(dep);
  }

  writeBinary('bin/node', 'libnode.so');
  writeBinary('bin/curl', 'libcurlbin.so');

  // Map flattened name -> original lib/<name> in VFS
  const flatToOrig = new Map();
  for (const k of [...files.keys(), ...symlinks.keys()]) {
    if (!k.startsWith('lib/')) continue;
    const base = path.posix.basename(k);
    if (!base.includes('.so')) continue;
    flatToOrig.set(flattenSoName(base), k);
    flatToOrig.set(base, k);
  }

  while (libQueue.length) {
    const need = libQueue.shift();
    if (ANDROID_SYSTEM_LIBS.has(need) || written.has(need)) continue;
    const vfsLib = flatToOrig.get(need);
    if (!vfsLib) throw new Error('Missing shared library in Termux packages: ' + need);
    const hit = resolveVfs(vfsLib);
    if (!hit) throw new Error('Broken symlink for ' + need + ' -> ' + vfsLib);
    const copy = Buffer.from(hit.buf);
    const meta = inspectAndPatchElf(copy, { patch: true, forceSoname: need });
    if (!meta || meta.eMachine !== EXPECTED_EMACHINE) throw new Error(need + ' is not ' + TARGET_ABI + ' ELF');
    fs.writeFileSync(path.join(JNI_DIR, need), copy);
    written.add(need);
    console.log('[LIB]', need, (copy.length / 1048576).toFixed(2), 'MB');
    for (const dep of meta.needed) {
      if (!ANDROID_SYSTEM_LIBS.has(dep) && !written.has(dep)) libQueue.push(dep);
    }
  }
}

async function fetchHusenFfmpeg() {
  console.log('\n=== [2/4] Fetching husen-hn/ffmpeg-android-binary v2.0.0 ' + TARGET_ABI + ' ===');
  const zipPath = path.join(CACHE_DIR, 'husen-ffmpeg-' + TARGET_ABI + '.zip');
  await downloadFile(HUSEN_FFMPEG_URL, zipPath);
  const actualZipSha = sha256File(zipPath);
  const expectedZipSha = (
    process.env.LANETTIRR_FFMPEG_SHA256 ||
    (IS_ARM32 ? process.env.LANETTIRR_FFMPEG_SHA256_ARM32 : process.env.LANETTIRR_FFMPEG_SHA256_ARM64) ||
    PINNED_HUSEN_FFMPEG_SHA256[TARGET_ABI] ||
    ''
  ).trim().toLowerCase();
  if (expectedZipSha) {
    if (!/^[a-f0-9]{64}$/.test(expectedZipSha)) {
      throw new Error('Invalid LANETTIRR_FFMPEG_SHA256 value (expected 64 hex chars)');
    }
    if (actualZipSha !== expectedZipSha) {
      try { fs.unlinkSync(zipPath); } catch (_) {}
      throw new Error('SHA-256 mismatch for ' + path.basename(zipPath) + ': expected ' + expectedZipSha + ', got ' + actualZipSha);
    }
    console.log('[SHA256] Verified husen-ffmpeg zip:', actualZipSha);
  } else {
    if (process.env.LANETTIRR_ALLOW_UNPINNED_FFMPEG !== '1') {
      try { fs.unlinkSync(zipPath); } catch (_) {}
      throw new Error('Refusing unpinned husen-ffmpeg zip (actual SHA-256: ' + actualZipSha + '). Set LANETTIRR_FFMPEG_SHA256 or LANETTIRR_FFMPEG_SHA256_' + (IS_ARM32 ? 'ARM32' : 'ARM64') + ' to pin.');
    }
    console.log('[SHA256] husen-ffmpeg zip:', actualZipSha, '(unpinned override enabled)');
  }
  const extractDir = path.join(CACHE_DIR, 'husen-ff-out-' + TARGET_ABI);
  fs.rmSync(extractDir, { recursive: true, force: true });
  fs.mkdirSync(extractDir, { recursive: true });
  const pyUnzip = 'import os, sys, zipfile; dst=os.path.realpath(sys.argv[2]); z=zipfile.ZipFile(sys.argv[1], "r"); [(_ for _ in ()).throw(RuntimeError("Zip Slip blocked: " + n)) for n in z.namelist() if os.path.isabs(n) or not (os.path.realpath(os.path.join(dst, n)) == dst or os.path.realpath(os.path.join(dst, n)).startswith(dst + os.sep))]; z.extractall(dst)';
  execFileSync(findPython(), ['-c', pyUnzip, zipPath, extractDir], { stdio: 'inherit', windowsHide: true });

  const copyAndPatch = (src, destName) => {
    const buf = Buffer.from(fs.readFileSync(src));
    const meta = inspectAndPatchElf(buf, { patch: true });
    if (!meta || meta.eMachine !== EXPECTED_EMACHINE) throw new Error(src + ' is not ' + TARGET_ABI + ' ELF');
    fs.writeFileSync(path.join(JNI_DIR, destName), buf);
    console.log('[FF]', destName, (buf.length / 1048576).toFixed(2), 'MB');
  };

  copyAndPatch(path.join(extractDir, TARGET_ABI, 'bin', 'ffmpeg'), 'libffmpeg.so');
  copyAndPatch(path.join(extractDir, TARGET_ABI, 'bin', 'ffprobe'), 'libffprobe.so');
  const libDir = path.join(extractDir, TARGET_ABI, 'lib');
  for (const f of fs.readdirSync(libDir)) {
    if (f.startsWith('lib') && f.endsWith('.so')) {
      copyAndPatch(path.join(libDir, f), f);
    }
  }
}

function verifyAllJniLibs() {
  console.log('\n=== [3/4] Verifying ALL jniLibs/' + TARGET_ABI + ' ELF integrity ===');
  const all = fs.readdirSync(JNI_DIR).sort();
  const have = new Set(all);
  let totalBytes = 0;
  for (const f of all) {
    if (!/^lib.+\.so$/.test(f)) throw new Error('Invalid jniLib filename (Android will NOT extract!): ' + f);
    const buf = fs.readFileSync(path.join(JNI_DIR, f));
    totalBytes += buf.length;
    const meta = inspectAndPatchElf(buf, { patch: false });
    if (!meta || meta.eMachine !== EXPECTED_EMACHINE) throw new Error('Not ' + TARGET_ABI + ' ELF: ' + f);
    if (meta.runpath && meta.runpath.includes('com.termux')) throw new Error('Termux RUNPATH left in ' + f + ': ' + meta.runpath);
    for (const dep of meta.needed) {
      if (!ANDROID_SYSTEM_LIBS.has(dep) && !have.has(dep)) {
        throw new Error('Unresolved DT_NEEDED in ' + f + ': ' + dep);
      }
    }
  }
  console.log('[VERIFIED]', all.length, TARGET_ABI, 'libs | total raw:', (totalBytes / 1048576).toFixed(1), 'MB | ZERO unresolved deps!');
}

function buildTrimmedCsRuntimeJar() {
  console.log('\n=== [4/4] Building trimmed cs-runtime.jar for native Android ART ===');
  const libCandidates = [
    process.env.LANETTIRR_CS_HOST_LIB,
    path.join(REPO_ROOT, 'cs-host', 'lib'),
    process.env.LANETTIRR_INSTALL_DIR ? path.join(process.env.LANETTIRR_INSTALL_DIR, 'cs-host', 'lib') : null,
  ].filter(Boolean);
  const srcLibDir = libCandidates.find(d => fs.existsSync(path.join(d, 'cs-app.jar')));
  if (!srcLibDir) {
    throw new Error('cs-app.jar not found. Place it in cs-host/lib or set LANETTIRR_CS_HOST_LIB / LANETTIRR_INSTALL_DIR.');
  }

  // Copy small runtime support jars directly
  const keepJars = [
    'okhttp-jvm.jar',
    'kotlin-reflect.jar',
    'cryptography-bigint-jvm.jar',
    'cryptography-core-jvm.jar',
    'cryptography-provider-base-jvm.jar',
    'cryptography-provider-jdk-jvm.jar',
    'cryptography-provider-optimal-jvm.jar',
    'cryptography-random-jvm.jar',
    'cryptography-serialization-asn1-jvm.jar',
    'cryptography-serialization-asn1-modules-jvm.jar',
    'cryptography-serialization-pem-jvm.jar',
  ];
  for (const j of keepJars) {
    const sp = path.join(srcLibDir, j);
    if (fs.existsSync(sp)) fs.copyFileSync(sp, path.join(LIBS_DIR, j));
  }

  const csRuntimeOut = path.join(LIBS_DIR, 'cs-runtime.jar');
  const csAppJar = path.join(srcLibDir, 'cs-app.jar');
  const builtinsDir = path.join(srcLibDir, 'builtins');
  const pyCode = [
    'import os, sys, zipfile',
    'src_jar, out_jar, builtins_dir, libs_dir = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4]',
    'drop = (',
    '  "androidx/compose/", "androidx/media3/", "androidx/appcompat/", "androidx/constraintlayout/",',
    '  "androidx/room/", "androidx/navigation/", "androidx/window/", "androidx/work/", "androidx/biometric/",',
    '  "androidx/mediarouter/", "androidx/activity/", "androidx/fragment/", "androidx/recyclerview/",',
    '  "androidx/viewpager/", "androidx/viewpager2/", "androidx/drawerlayout/", "androidx/swiperefreshlayout/",',
    '  "androidx/transition/", "androidx/cardview/", "androidx/coordinatorlayout/", "androidx/leanback/",',
    '  "androidx/tvprovider/", "androidx/palette/", "androidx/emoji2/", "androidx/savedstate/",',
    '  "androidx/vectordrawable/", "androidx/dynamicanimation/", "androidx/browser/", "androidx/webkit/",',
    '  "com/google/android/material/", "com/google/android/gms/", "com/google/android/exoplayer2/",',
    '  "com/bumptech/", "coil/", "coil3/", "io/coil/", "nl/dionsegijn/", "com/facebook/",',
    '  "okhttp3/", "dev/whyoleg/cryptography/",',
    '  "res/", "assets/", "AndroidManifest.xml", "resources.arsc", "classes.dex"',
    ')',
    'external_classes = set()',
    'for fn in os.listdir(libs_dir):',
    '  if fn.endswith(".jar") and fn != "cs-runtime.jar":',
    '    with zipfile.ZipFile(os.path.join(libs_dir, fn), "r") as zext:',
    '      for en in zext.namelist():',
    '        if en.endswith(".class"): external_classes.add(en)',
    'overrides = {}',
    'if os.path.isdir(builtins_dir):',
    '  for root, _, files in os.walk(builtins_dir):',
    '    for fn in files:',
    '      fp = os.path.join(root, fn)',
    '      rel = os.path.relpath(fp, builtins_dir).replace(os.sep, "/")',
    '      overrides[rel] = fp',
    'kept = 0',
    'seen = set()',
    'with zipfile.ZipFile(src_jar, "r") as zin, zipfile.ZipFile(out_jar, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zout:',
    '  for rel, fp in overrides.items():',
    '    zout.write(fp, rel)',
    '    seen.add(rel)',
    '    kept += 1',
    '  for info in zin.infolist():',
    '    n = info.filename',
    '    if n.endswith("/") or n in seen or n in external_classes: continue',
    '    if n.startswith("META-INF/") and (n.endswith((".SF",".DSA",".RSA",".EC")) or n == "META-INF/MANIFEST.MF" or n.startswith("META-INF/services/") == False and n.endswith(".kotlin_module") == False): continue',
    '    is_shared_syn = ("$$ExternalSynthetic" in n and "$$ExternalSyntheticLambda" not in n)',
    '    if not is_shared_syn and any(n.startswith(p) for p in drop): continue',
    '    zout.writestr(n, zin.read(info))',
    '    seen.add(n)',
    '    kept += 1',
    'print(f"CS_RUNTIME_KEPT={kept}")',
  ].join('\n');
  execFileSync(findPython(), ['-c', pyCode, csAppJar, csRuntimeOut, builtinsDir, LIBS_DIR], { stdio: 'inherit', windowsHide: true });
  console.log('[OK] cs-runtime.jar:', (fs.statSync(csRuntimeOut).size / 1048576).toFixed(1), 'MB (trimmed from', (fs.statSync(csAppJar).size / 1048576).toFixed(1), 'MB)');
}

function buildLanettirrBundleZip() {
  console.log('\n=== [BONUS] Building assets/lanettirr-bundle.zip ===');
  const stage = path.join(CACHE_DIR, 'bundle-stage');
  fs.rmSync(stage, { recursive: true, force: true });
  fs.mkdirSync(stage, { recursive: true });

  const copyTree = (src, dest, excludeRe) => {
    fs.mkdirSync(dest, { recursive: true });
    for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
      if (excludeRe && excludeRe.test(ent.name)) continue;
      const sp = path.join(src, ent.name);
      const dp = path.join(dest, ent.name);
      if (ent.isDirectory()) copyTree(sp, dp, excludeRe);
      else if (ent.isFile()) fs.copyFileSync(sp, dp);
    }
  };

  const skipRuntime = /^(saved-config\.json|blacklist\.json|custom-repos\.json|custom-m3u\.json|telemetry-state\.json|telemetry-meta\.json|notifications-state\.json|\.proxy-hmac-key|speed\.json|provstat\.json|.*\.log|cache|tx|tl|\.runtime|\.git|out|lib|tools)$/i;
  for (const dir of ['mega-bridge', 'trhub', 'kraptor-bridge', 'egress', 'unified']) {
    copyTree(path.join(REPO_ROOT, dir), path.join(stage, dir), skipRuntime);
  }
  // Copy cs-host/repos.txt for native CsHostServer
  fs.mkdirSync(path.join(stage, 'cs-host'), { recursive: true });
  fs.copyFileSync(path.join(REPO_ROOT, 'cs-host', 'repos.txt'), path.join(stage, 'cs-host', 'repos.txt'));
  fs.copyFileSync(path.join(REPO_ROOT, 'VERSION'), path.join(stage, 'VERSION'));
  const cacertPath = path.join(CACHE_DIR, 'cacert.pem');
  if (!fs.existsSync(cacertPath)) {
    throw new Error('Missing ' + cacertPath + '. Run: node android-app/scripts/fetch-binaries.cjs (without --bundle-only) first.');
  }
  fs.copyFileSync(cacertPath, path.join(stage, 'cacert.pem'));

  // Copy node_modules for mega-bridge and trhub (pure JS packages!)
  for (const nmDir of ['mega-bridge', 'trhub']) {
    let hasDeps = true;
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, nmDir, 'package.json'), 'utf8'));
      hasDeps = Boolean(pkg && pkg.dependencies && Object.keys(pkg.dependencies).length > 0);
    } catch {}
    const srcNm = [
      path.join(REPO_ROOT, nmDir, 'node_modules'),
      process.env.LANETTIRR_INSTALL_DIR ? path.join(process.env.LANETTIRR_INSTALL_DIR, nmDir, 'node_modules') : null,
    ].filter(Boolean).find(d => fs.existsSync(d));
    if (srcNm) {
      // Exclude native .node addons if any (pure JS deps only; cheerio/ws/etc are pure JS!)
      copyTree(srcNm, path.join(stage, nmDir, 'node_modules'), /^(\.cache|\.bin)$/);
      console.log('[NM] Bundled', nmDir + '/node_modules');
    } else if (hasDeps) {
      throw new Error('Missing required ' + nmDir + '/node_modules. Run npm install in ' + nmDir + ' (or set LANETTIRR_INSTALL_DIR).');
    }
  }

  const outZip = path.join(ASSETS_DIR, 'lanettirr-bundle.zip');
  if (fs.existsSync(outZip)) fs.unlinkSync(outZip);
  // jar cf creates standard DEFLATE zip readable by java.util.zip.ZipInputStream!
  execFileSync('jar', ['cf', outZip, '.'], { cwd: stage });
  fs.rmSync(stage, { recursive: true, force: true });
  console.log('[OK] assets/lanettirr-bundle.zip:', (fs.statSync(outZip).size / 1048576).toFixed(2), 'MB');
}

(async () => {
  if (process.argv.includes('--bundle-only')) {
    buildLanettirrBundleZip();
    console.log('\nBUNDLE_READY');
    return;
  }
  const force = process.argv.includes('--force');
  const rebuildCs = force || process.argv.includes('--cs');
  if (force || !fs.existsSync(path.join(JNI_DIR, 'libnode.so')) || !fs.existsSync(path.join(CACHE_DIR, 'cacert.pem'))) {
    await fetchTermuxNodeAndCurl();
  } else {
    console.log('[SKIP] Termux ' + TARGET_ABI + ' jniLibs already extracted');
  }
  if (force || !fs.existsSync(path.join(JNI_DIR, 'libffmpeg.so'))) {
    await fetchHusenFfmpeg();
  } else {
    console.log('[SKIP] FFmpeg ' + TARGET_ABI + ' jniLibs already extracted');
  }
  verifyAllJniLibs();
  if (rebuildCs || !fs.existsSync(path.join(LIBS_DIR, 'cs-runtime.jar'))) {
    buildTrimmedCsRuntimeJar();
  } else {
    console.log('[SKIP] cs-runtime.jar already built');
  }
  buildLanettirrBundleZip();
  console.log('\nALL_BINARIES_AND_ASSETS_READY');
})().catch((e) => {
  console.error('FETCH_FAILED:', e && e.stack ? e.stack : e);
  process.exit(1);
});

