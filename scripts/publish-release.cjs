#!/usr/bin/env node
'use strict';

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { execFileSync } = require("node:child_process");

const REPO_ROOT = path.resolve(__dirname, "..");
const PUBLISH = process.argv.includes("--publish");

function readTrim(p) {
  return fs.readFileSync(p, "utf8").trim();
}

function sha256File(p) {
  return crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex").toLowerCase();
}

function verifySidecar(binPath, shaPath) {
  if (!fs.existsSync(binPath)) throw new Error("Missing asset: " + binPath);
  if (!fs.existsSync(shaPath)) throw new Error("Missing SHA-256 sidecar: " + shaPath);
  const expectedMatch = readTrim(shaPath).match(/\b([a-fA-F0-9]{64})\b/);
  if (!expectedMatch) throw new Error("Invalid SHA-256 sidecar: " + shaPath);
  const expected = expectedMatch[1].toLowerCase();
  const actual = sha256File(binPath);
  if (actual !== expected) {
    throw new Error("SHA-256 mismatch for " + path.basename(binPath) + " (expected " + expected + ", got " + actual + ")");
  }
  const mb = (fs.statSync(binPath).size / 1048576).toFixed(2);
  console.log("[OK] " + path.basename(binPath) + " (" + mb + " MB) sha256=" + actual.slice(0, 16) + "...");
}

function main() {
  const vRoot = readTrim(path.join(REPO_ROOT, "VERSION"));
  const vMega = readTrim(path.join(REPO_ROOT, "mega-bridge", "VERSION"));
  const vPkg = JSON.parse(readTrim(path.join(REPO_ROOT, "mega-bridge", "package.json"))).version;
  const manifest = fs.readFileSync(path.join(REPO_ROOT, "android-app", "app", "src", "main", "AndroidManifest.xml"), "utf8");
  const mVer = manifest.match(/android:versionName="([^"]+)"/);
  const vApk = mVer ? mVer[1].trim() : "";

  if (vRoot !== vMega || vRoot !== vPkg || vRoot !== vApk) {
    throw new Error("Version mismatch! VERSION=" + vRoot + " mega=" + vMega + " pkg=" + vPkg + " apk=" + vApk);
  }
  const tag = "v" + vRoot;
  console.log("[OK] All 4 version files synced at " + tag);

  const apkPath = path.join(REPO_ROOT, "android-app", "build", "Lanettirr-arm64-v8a.apk");
  const apkShaPath = apkPath + ".sha256";
  const apk32Path = path.join(REPO_ROOT, "android-app", "build", "Lanettirr-armeabi-v7a.apk");
  const apk32ShaPath = apk32Path + ".sha256";
  const depsDir = process.env.LANETTIRR_DEPS_DIR || path.resolve(REPO_ROOT, "..", "lanettirr-release");
  const bundleZipPath = path.join(REPO_ROOT, "android-app", "build", "lanettirr-bundle.zip");
  const bundleShaPath = bundleZipPath + ".sha256";
  const depsZipPath = path.join(depsDir, "cs-host-deps.zip");
  const depsShaPath = path.join(depsDir, "cs-host-deps.sha256");

  verifySidecar(apkPath, apkShaPath);
  verifySidecar(apk32Path, apk32ShaPath);
  verifySidecar(bundleZipPath, bundleShaPath);
  verifySidecar(depsZipPath, depsShaPath);

  // Verify embedded assets/lanettirr-bundle.zip VERSION inside both APKs matches vRoot
  const pyCmd = (() => {
    for (const c of (process.platform === "win32" ? ["py", "python3", "python"] : ["python3", "python"])) {
      try { execFileSync(c, ["--version"], { stdio: "ignore" }); return c; } catch {}
    }
    return "python";
  })();
  for (const ap of [apkPath, apk32Path]) {
    const bVer = execFileSync(pyCmd, ["-c", "import io,sys,zipfile; a=zipfile.ZipFile(sys.argv[1]); b=zipfile.ZipFile(io.BytesIO(a.read('assets/lanettirr-bundle.zip'))); print(b.read('VERSION').decode().strip() + '|' + b.read('mega-bridge/VERSION').decode().strip())", ap], { encoding: "utf8" }).trim();
    if (bVer !== vRoot + "|" + vRoot) {
      throw new Error("Stale bundle inside " + path.basename(ap) + ": expected " + vRoot + ", got " + bVer);
    }
    console.log("[OK] " + path.basename(ap) + " embedded bundle VERSION=" + vRoot);
  }

  const assets = [apkPath, apkShaPath, apk32Path, apk32ShaPath, bundleZipPath, bundleShaPath, depsZipPath, depsShaPath];
  if (!PUBLISH) {
    console.log("\n[DRY-RUN] Ready to publish GitHub Release " + tag + " with " + assets.length + " verified assets.");
    console.log("Run with --publish to create/update the release on GitHub.");
    return;
  }

  let exists = false;
  try {
    execFileSync("gh", ["release", "view", tag], { cwd: REPO_ROOT, stdio: "ignore" });
    exists = true;
  } catch {}

  if (exists) {
    console.log("[PUB] Release " + tag + " exists; uploading all " + assets.length + " assets (--clobber)...");
    execFileSync("gh", ["release", "upload", tag, ...assets, "--clobber"], { cwd: REPO_ROOT, stdio: "inherit" });
  } else {
    console.log("[PUB] Creating release " + tag + " with all " + assets.length + " assets...");
    execFileSync("gh", [
      "release", "create", tag, ...assets,
      "--title", tag + " - Lanettirr",
      "--generate-notes"
    ], { cwd: REPO_ROOT, stdio: "inherit" });
  }
  console.log("[DONE] Published " + tag + " with all " + assets.length + " verified assets!");
}

main();
