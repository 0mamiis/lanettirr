package com.lanettirr.app;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.content.pm.SigningInfo;
import android.net.Uri;
import android.os.Build;
import android.os.Process;
import android.provider.Settings;
import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Standalone Android APK updater. Strictly separated from Termux/PC update.sh:
 * - Queries GitHub Releases API over HTTPS only.
 * - Offers an update ONLY when latestVersion > installed version AND the release
 *   contains Lanettirr-arm64-v8a.apk.
 * - Restricts every redirect hop to official GitHub HTTPS hosts.
 * - Verifies SHA-256 hash (when .sha256 asset is present) and packageName before install.
 */
public final class ApkUpdater {
    public static final String REPO = "0mamiis/lanettirr";
    public static final String RELEASES_API = "https://api.github.com/repos/" + REPO + "/releases/latest";

    public static String getDeviceAbi() {
        if (Process.is64Bit()) {
            if (Build.SUPPORTED_64_BIT_ABIS != null) {
                for (String abi : Build.SUPPORTED_64_BIT_ABIS) {
                    if ("arm64-v8a".equals(abi)) return "arm64-v8a";
                }
            }
            if (Build.SUPPORTED_ABIS != null) {
                for (String abi : Build.SUPPORTED_ABIS) {
                    if ("arm64-v8a".equals(abi)) return "arm64-v8a";
                }
            }
        }
        return "armeabi-v7a";
    }

    public static String getAssetApkName() {
        return "Lanettirr-" + getDeviceAbi() + ".apk";
    }

    public static String getAssetShaName() {
        return getAssetApkName() + ".sha256";
    }

    private static final int CONNECT_TIMEOUT_MS = 12000;
    private static final int READ_TIMEOUT_MS = 25000;
    private static final int MAX_REDIRECTS = 6;
    public static final String BUNDLE_ASSET_NAME = "lanettirr-bundle.zip";
    public static final String BUNDLE_SHA_NAME = "lanettirr-bundle.zip.sha256";
    private static final long MAX_APK_BYTES = 150L * 1024L * 1024L;
    private static final long MAX_BUNDLE_BYTES = 40L * 1024L * 1024L;
    private static final int MAX_META_BYTES = 512 * 1024;
    private static final Pattern HEX64 = Pattern.compile("\\b([a-fA-F0-9]{64})\\b");
    private static final Pattern MIN_APK_RE = Pattern.compile("min-apk\\s*:\\s*v?([0-9]+\\.[0-9]+(?:\\.[0-9]+)?)", Pattern.CASE_INSENSITIVE);

    private static final Set<String> ALLOWED_HOSTS = Collections.unmodifiableSet(new HashSet<>(Arrays.asList(
        "api.github.com",
        "github.com",
        "objects.githubusercontent.com",
        "release-assets.githubusercontent.com",
        "github-releases.githubusercontent.com"
    )));

    private static final ExecutorService EXEC = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "lanettirr-apk-updater");
        t.setDaemon(true);
        return t;
    });

    public static final class UpdateInfo {
        public final String currentVersion;
        public final String latestVersion;
        public final boolean updateAvailable;
        public final String apkUrl;
        public final String shaUrl;
        public final long apkSize;
        public final String releaseUrl;
        public final String error;
        public final String bundleUrl;
        public final String bundleShaUrl;
        public final long bundleSize;
        public final boolean otaAvailable;

        public UpdateInfo(String currentVersion, String latestVersion, boolean updateAvailable,
                          String apkUrl, String shaUrl, long apkSize, String releaseUrl, String error,
                          String bundleUrl, String bundleShaUrl, long bundleSize, boolean otaAvailable) {
            this.currentVersion = currentVersion;
            this.latestVersion = latestVersion;
            this.updateAvailable = updateAvailable;
            this.apkUrl = apkUrl;
            this.shaUrl = shaUrl;
            this.apkSize = apkSize;
            this.releaseUrl = releaseUrl;
            this.error = error;
            this.bundleUrl = bundleUrl;
            this.bundleShaUrl = bundleShaUrl;
            this.bundleSize = bundleSize;
            this.otaAvailable = otaAvailable;
        }
    }

    public interface OtaProgressCallback {
        void onProgress(int percent, String stage, String statusText);
    }

    public interface CheckCallback {
        void onResult(UpdateInfo info);
    }

    public interface DownloadCallback {
        void onProgress(int percent, long downloadedBytes, long totalBytes, String statusText);
        void onReady(File apkFile);
        void onError(String message);
    }

    private ApkUpdater() {}

    public static String getInstalledVersion(Context ctx) {
        try {
            PackageInfo pi = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0);
            return pi.versionName != null ? pi.versionName.trim() : "0.0.0";
        } catch (Throwable t) {
            return "0.0.0";
        }
    }

    public static String getRunningVersion(Context ctx) {
        String installed = getInstalledVersion(ctx);
        try {
            File appDir = new File(ctx.getApplicationContext().getFilesDir(), "app");
            File[] candidates = new File[]{
                new File(appDir, ".ota_version"),
                new File(appDir, "VERSION")
            };
            for (File vf : candidates) {
                if (vf.isFile() && vf.length() > 0 && vf.length() < 64) {
                    byte[] b = new byte[(int) vf.length()];
                    try (java.io.FileInputStream fis = new java.io.FileInputStream(vf)) {
                        int r = fis.read(b);
                        if (r > 0) {
                            String v = new String(b, 0, r, StandardCharsets.UTF_8).trim().replaceFirst("^[vV]", "");
                            if (v.matches("[0-9]+\\.[0-9]+.*") && compareSemver(v, installed) >= 0) {
                                return v;
                            }
                        }
                    }
                }
            }
        } catch (Throwable ignored) {}
        return installed;
    }

    public static void cleanupStaleCachedApk(Context ctx) {
        try {
            File f = ApkFileProvider.getUpdateFile(ctx);
            if (!f.isFile()) return;
            PackageInfo pi = ctx.getPackageManager().getPackageArchiveInfo(f.getAbsolutePath(), 0);
            String installed = getInstalledVersion(ctx);
            if (pi == null || pi.versionName == null || compareSemver(pi.versionName, installed) <= 0) {
                f.delete();
            }
        } catch (Throwable ignored) {}
    }

    public static boolean isAllowedUrl(String rawUrl) {
        if (rawUrl == null || rawUrl.trim().isEmpty()) return false;
        try {
            URL u = new URL(rawUrl.trim());
            if (!"https".equalsIgnoreCase(u.getProtocol())) return false;
            String host = u.getHost() == null ? "" : u.getHost().toLowerCase(Locale.ROOT);
            return ALLOWED_HOSTS.contains(host);
        } catch (Throwable t) {
            return false;
        }
    }

    public static int compareSemver(String a, String b) {
        int[] pa = parseSemver(a);
        int[] pb = parseSemver(b);
        for (int i = 0; i < 3; i++) {
            if (pa[i] != pb[i]) return Integer.compare(pa[i], pb[i]);
        }
        return 0;
    }

    private static int[] parseSemver(String raw) {
        int[] out = new int[]{0, 0, 0};
        if (raw == null) return out;
        String s = raw.trim();
        if (s.startsWith("v") || s.startsWith("V")) s = s.substring(1);
        int dash = s.indexOf('-');
        if (dash >= 0) s = s.substring(0, dash);
        String[] parts = s.split("\\.");
        for (int i = 0; i < Math.min(3, parts.length); i++) {
            String digits = parts[i].replaceAll("[^0-9]", "");
            if (!digits.isEmpty()) {
                try { out[i] = Integer.parseInt(digits); } catch (NumberFormatException ignored) {}
            }
        }
        return out;
    }

    public static void checkForUpdate(final Context ctx, final CheckCallback cb) {
        final Context appCtx = ctx.getApplicationContext();
        EXEC.execute(() -> {
            UpdateInfo res = checkForUpdateSync(appCtx);
            if (cb != null) cb.onResult(res);
        });
    }

    public static UpdateInfo checkForUpdateSync(Context ctx) {
        String installedApk = getInstalledVersion(ctx);
        String runningVer = getRunningVersion(ctx);
        try {
            String body = fetchSmallText(RELEASES_API, "application/vnd.github+json");
            JSONObject obj = new JSONObject(body);
            String tag = obj.optString("tag_name", "").trim();
            String latest = tag.startsWith("v") || tag.startsWith("V") ? tag.substring(1) : tag;
            String htmlUrl = obj.optString("html_url", "https://github.com/" + REPO + "/releases/latest");
            String releaseBody = obj.optString("body", "");
            String minApkVer = "0.0.0";
            Matcher minM = MIN_APK_RE.matcher(releaseBody);
            if (minM.find()) minApkVer = minM.group(1);

            String apkUrl = null;
            String shaUrl = null;
            long apkSize = 0L;
            String bundleUrl = null;
            String bundleShaUrl = null;
            long bundleSize = 0L;
            String wantApk = getAssetApkName();
            String wantSha = getAssetShaName();
            JSONArray assets = obj.optJSONArray("assets");
            if (assets != null) {
                for (int i = 0; i < assets.length(); i++) {
                    JSONObject a = assets.optJSONObject(i);
                    if (a == null) continue;
                    String name = a.optString("name", "");
                    String dl = a.optString("browser_download_url", "");
                    if (wantApk.equals(name) && isAllowedUrl(dl)) {
                        apkUrl = dl;
                        apkSize = a.optLong("size", 0L);
                    } else if (wantSha.equals(name) && isAllowedUrl(dl)) {
                        shaUrl = dl;
                    } else if (BUNDLE_ASSET_NAME.equals(name) && isAllowedUrl(dl)) {
                        bundleUrl = dl;
                        bundleSize = a.optLong("size", 0L);
                    } else if (BUNDLE_SHA_NAME.equals(name) && isAllowedUrl(dl)) {
                        bundleShaUrl = dl;
                    }
                }
            }

            boolean apkMeetsMin = compareSemver(installedApk, minApkVer) >= 0;
            boolean otaAvailable = bundleUrl != null && bundleShaUrl != null && !latest.isEmpty()
                && compareSemver(latest, runningVer) > 0 && apkMeetsMin;
            boolean apkRequired = apkUrl != null && !latest.isEmpty()
                && compareSemver(latest, installedApk) > 0 && (!apkMeetsMin || bundleUrl == null || bundleShaUrl == null);
            LogBuffer.add("updater", "Check: apk=v" + installedApk + " running=v" + runningVer + " latest=v" + latest
                + " ota=" + otaAvailable + " apkReq=" + apkRequired);
            return new UpdateInfo(runningVer, latest, apkRequired, apkUrl, shaUrl, apkSize, htmlUrl, null,
                bundleUrl, bundleShaUrl, bundleSize, otaAvailable);
        } catch (Throwable t) {
            String err = t.getMessage() != null ? t.getMessage() : t.getClass().getSimpleName();
            LogBuffer.add("updater", "Check failed: " + err);
            return new UpdateInfo(runningVer, "", false, null, null, 0L, null, err, null, null, 0L, false);
        }
    }

    public static File downloadAndVerifyBundleSync(Context ctx, UpdateInfo info, OtaProgressCallback cb) throws IOException {
        if (info == null || !info.otaAvailable || !isAllowedUrl(info.bundleUrl) || !isAllowedUrl(info.bundleShaUrl)) {
            throw new IOException("OTA bundle bulunamadı veya adres geçersiz.");
        }
        if (cb != null) cb.onProgress(12, "download", "SHA-256 doğrulanıyor...");
        String shaTxt = fetchSmallText(info.bundleShaUrl, "text/plain");
        Matcher m = HEX64.matcher(shaTxt);
        if (!m.find()) throw new IOException("Bundle SHA-256 dosyası geçersiz.");
        String expectedSha = m.group(1).toLowerCase(Locale.ROOT);

        File outDir = ctx.getFilesDir();
        File partFile = new File(outDir, "ota-bundle.zip.part");
        File finalFile = new File(outDir, "ota-bundle.zip");
        HttpURLConnection conn = null;
        try {
            if (cb != null) cb.onProgress(18, "download", "Güncelleme indiriliyor...");
            conn = openFollowingAllowedRedirects(info.bundleUrl, "application/octet-stream");
            long total = conn.getContentLengthLong();
            if (total <= 0) total = info.bundleSize;
            if (total > MAX_BUNDLE_BYTES) throw new IOException("Bundle boyutu sınırı aşıyor.");
            MessageDigest md;
            try { md = MessageDigest.getInstance("SHA-256"); } catch (Exception e) { throw new IOException(e); }
            long downloaded = 0L;
            int lastPct = 18;
            byte[] first4 = new byte[4];
            int first4Read = 0;
            try (InputStream in = new BufferedInputStream(conn.getInputStream(), 32768);
                 BufferedOutputStream out = new BufferedOutputStream(new FileOutputStream(partFile), 32768)) {
                byte[] buf = new byte[32768];
                int r;
                while ((r = in.read(buf)) != -1) {
                    if (first4Read < 4) {
                        int take = Math.min(4 - first4Read, r);
                        System.arraycopy(buf, 0, first4, first4Read, take);
                        first4Read += take;
                    }
                    downloaded += r;
                    if (downloaded > MAX_BUNDLE_BYTES) throw new IOException("Bundle boyutu sınırı aşıyor.");
                    md.update(buf, 0, r);
                    out.write(buf, 0, r);
                    if (total > 0) {
                        int pct = 18 + (int) Math.min(54L, (downloaded * 54L) / total);
                        if (pct != lastPct && cb != null) {
                            lastPct = pct;
                            cb.onProgress(pct, "download", "İndiriliyor...");
                        }
                    }
                }
            }
            if (first4Read < 4 || first4[0] != 0x50 || first4[1] != 0x4B || first4[2] != 0x03 || first4[3] != 0x04) {
                throw new IOException("İndirilen bundle geçerli ZIP değil.");
            }
            String actualSha = toHex(md.digest());
            if (!expectedSha.equals(actualSha)) {
                throw new IOException("Bundle SHA-256 doğrulaması başarısız!");
            }
            if (finalFile.exists()) finalFile.delete();
            if (!partFile.renameTo(finalFile)) throw new IOException("Bundle kaydedilemedi.");
            LogBuffer.add("updater", "OTA bundle verified (" + downloaded + "B, sha256=" + actualSha.substring(0, 12) + "...)");
            return finalFile;
        } catch (IOException e) {
            if (partFile.exists()) partFile.delete();
            throw e;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    public static void downloadAndVerify(final Context ctx, final UpdateInfo info, final DownloadCallback cb) {
        final Context appCtx = ctx.getApplicationContext();
        EXEC.execute(() -> {
            if (info == null || !isAllowedUrl(info.apkUrl)) {
                if (cb != null) cb.onError("Geçersiz indirme adresi.");
                return;
            }
            File finalFile = ApkFileProvider.getUpdateFile(appCtx);
            File parent = finalFile.getParentFile();
            if (parent != null && !parent.exists()) parent.mkdirs();
            File partFile = new File(parent, "Lanettirr-update.apk.part");

            HttpURLConnection conn = null;
            try {
                String installedVersion = getInstalledVersion(appCtx);
                if (info.latestVersion == null || compareSemver(info.latestVersion, installedVersion) <= 0) {
                    throw new IOException("Güncelleme sürümü mevcut sürümden daha yeni değil.");
                }
                if (info.shaUrl == null || !isAllowedUrl(info.shaUrl)) {
                    throw new IOException("SHA-256 doğrulama dosyası bulunamadı.");
                }
                if (cb != null) cb.onProgress(0, 0, info.apkSize, "SHA-256 bilgisi alınıyor...");
                String shaTxt = fetchSmallText(info.shaUrl, "text/plain");
                Matcher m = HEX64.matcher(shaTxt);
                if (!m.find()) {
                    throw new IOException("SHA-256 doğrulama dosyası geçersiz.");
                }
                String expectedSha = m.group(1).toLowerCase(Locale.ROOT);

                if (cb != null) cb.onProgress(0, 0, info.apkSize, "İndiriliyor...");
                conn = openFollowingAllowedRedirects(info.apkUrl, "application/octet-stream");
                long total = conn.getContentLengthLong();
                if (total <= 0) total = info.apkSize;
                if (total > MAX_APK_BYTES) {
                    throw new IOException("APK boyutu sınırı aşıyor.");
                }

                MessageDigest md = MessageDigest.getInstance("SHA-256");
                long downloaded = 0L;
                int lastPct = -1;
                byte[] first4 = new byte[4];
                int first4Read = 0;

                try (InputStream in = new BufferedInputStream(conn.getInputStream(), 32768);
                     BufferedOutputStream out = new BufferedOutputStream(new FileOutputStream(partFile, false), 32768)) {
                    byte[] buf = new byte[32768];
                    int r;
                    while ((r = in.read(buf)) != -1) {
                        downloaded += r;
                        if (downloaded > MAX_APK_BYTES) {
                            throw new IOException("APK boyutu sınırı aşıyor.");
                        }
                        if (first4Read < 4) {
                            int take = Math.min(r, 4 - first4Read);
                            System.arraycopy(buf, 0, first4, first4Read, take);
                            first4Read += take;
                        }
                        md.update(buf, 0, r);
                        out.write(buf, 0, r);
                        int pct = (total > 0) ? (int) Math.min(99L, (downloaded * 100L) / total) : 0;
                        if (pct != lastPct && cb != null) {
                            lastPct = pct;
                            cb.onProgress(pct, downloaded, total, "İndiriliyor...");
                        }
                    }
                }

                if (cb != null) cb.onProgress(100, downloaded, total, "Doğrulanıyor...");

                // ZIP magic bytes check (PK\x03\x04)
                if (first4Read < 4 || first4[0] != 0x50 || first4[1] != 0x4B || first4[2] != 0x03 || first4[3] != 0x04) {
                    throw new IOException("İndirilen dosya geçerli bir APK değil.");
                }

                String actualSha = toHex(md.digest());
                if (!expectedSha.equals(actualSha)) {
                    throw new IOException("SHA-256 doğrulaması başarısız! Dosya bozuk olabilir.");
                }

                // Validate APK package identity, version (anti-downgrade), and signing certificate
                int sigFlags = getSigningFlags();
                PackageInfo pi = appCtx.getPackageManager().getPackageArchiveInfo(partFile.getAbsolutePath(), sigFlags);
                if (pi == null || !appCtx.getPackageName().equals(pi.packageName)) {
                    throw new IOException("APK paket adı uyuşmuyor.");
                }
                if (pi.versionName == null || compareSemver(pi.versionName, installedVersion) <= 0) {
                    throw new IOException("APK sürümü mevcut sürümden daha yeni değil.");
                }
                Set<String> installedCerts = getInstalledSigningDigests(appCtx);
                Set<String> apkCerts = extractSigningDigests(pi);
                if (installedCerts.isEmpty() || apkCerts.isEmpty() || !installedCerts.equals(apkCerts)) {
                    throw new IOException("APK imza sertifikası mevcut kurulumla eşleşmiyor.");
                }

                File bakFile = new File(parent, finalFile.getName() + ".bak");
                if (bakFile.exists()) bakFile.delete();
                boolean hadExisting = finalFile.exists();
                if (hadExisting && !finalFile.renameTo(bakFile)) {
                    throw new IOException("Mevcut APK yedeklenemedi.");
                }
                if (!partFile.renameTo(finalFile)) {
                    if (hadExisting && bakFile.exists()) {
                        bakFile.renameTo(finalFile);
                    }
                    throw new IOException("APK dosyası kaydedilemedi.");
                }
                if (bakFile.exists()) bakFile.delete();

                LogBuffer.add("updater", "Downloaded & verified APK (" + downloaded + "B, sha256=" + actualSha.substring(0, 12) + "...)");
                if (cb != null) cb.onReady(finalFile);
            } catch (Throwable t) {
                if (partFile.exists()) partFile.delete();
                String err = t.getMessage() != null ? t.getMessage() : t.getClass().getSimpleName();
                LogBuffer.add("updater", "Download failed: " + err);
                if (cb != null) cb.onError(err);
            } finally {
                if (conn != null) conn.disconnect();
            }
        });
    }

    public static boolean canInstallPackages(Context ctx) {
        if (Build.VERSION.SDK_INT >= 26) {
            try {
                return ctx.getPackageManager().canRequestPackageInstalls();
            } catch (Throwable t) {
                return false;
            }
        }
        return true;
    }

    public static Intent buildUnknownSourcesIntent(Context ctx) {
        Intent i = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES);
        i.setData(Uri.parse("package:" + ctx.getPackageName()));
        return i;
    }

    public static Intent buildInstallIntent() {
        Intent i = new Intent(Intent.ACTION_VIEW);
        i.setDataAndType(ApkFileProvider.getUpdateUri(), ApkFileProvider.APK_MIME);
        i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        return i;
    }

    private static String fetchSmallText(String url, String accept) throws IOException {
        HttpURLConnection conn = null;
        try {
            conn = openFollowingAllowedRedirects(url, accept);
            try (InputStream in = new BufferedInputStream(conn.getInputStream())) {
                ByteArrayOutputStream baos = new ByteArrayOutputStream();
                byte[] buf = new byte[4096];
                int r;
                while ((r = in.read(buf)) != -1) {
                    if (baos.size() + r > MAX_META_BYTES) throw new IOException("Yanıt çok büyük");
                    baos.write(buf, 0, r);
                }
                return new String(baos.toByteArray(), StandardCharsets.UTF_8);
            }
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static HttpURLConnection openFollowingAllowedRedirects(String startUrl, String accept) throws IOException {
        String current = startUrl;
        for (int hop = 0; hop <= MAX_REDIRECTS; hop++) {
            if (!isAllowedUrl(current)) {
                throw new IOException("İzin verilmeyen sunucu: " + current);
            }
            HttpURLConnection conn = (HttpURLConnection) new URL(current).openConnection();
            try {
                conn.setInstanceFollowRedirects(false);
                conn.setConnectTimeout(CONNECT_TIMEOUT_MS);
                conn.setReadTimeout(READ_TIMEOUT_MS);
                conn.setRequestProperty("User-Agent", "Lanettirr-Android-Updater");
                if (accept != null) conn.setRequestProperty("Accept", accept);
                int code = conn.getResponseCode();
                if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                    String loc = conn.getHeaderField("Location");
                    conn.disconnect();
                    if (loc == null || loc.trim().isEmpty()) throw new IOException("Boş yönlendirme");
                    current = new URL(new URL(current), loc.trim()).toString();
                    continue;
                }
                if (code < 200 || code >= 300) {
                    conn.disconnect();
                    throw new IOException("HTTP " + code);
                }
                return conn;
            } catch (IOException e) {
                conn.disconnect();
                throw e;
            }
        }
        throw new IOException("Çok fazla yönlendirme");
    }

    @SuppressWarnings("deprecation")
    private static int getSigningFlags() {
        return Build.VERSION.SDK_INT >= 28
            ? PackageManager.GET_SIGNING_CERTIFICATES
            : PackageManager.GET_SIGNATURES;
    }

    private static Set<String> getInstalledSigningDigests(Context ctx) {
        try {
            PackageInfo pi = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), getSigningFlags());
            return extractSigningDigests(pi);
        } catch (Throwable t) {
            return Collections.emptySet();
        }
    }

    @SuppressWarnings("deprecation")
    private static Set<String> extractSigningDigests(PackageInfo pi) {
        Set<String> out = new HashSet<>();
        if (pi == null) return out;
        Signature[] sigs = null;
        if (Build.VERSION.SDK_INT >= 28 && pi.signingInfo != null) {
            SigningInfo si = pi.signingInfo;
            sigs = si.hasMultipleSigners() ? si.getApkContentsSigners() : si.getSigningCertificateHistory();
        } else {
            sigs = pi.signatures;
        }
        if (sigs == null) return out;
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            for (Signature sig : sigs) {
                if (sig == null) continue;
                md.reset();
                out.add(toHex(md.digest(sig.toByteArray())));
            }
        } catch (Throwable ignored) {}
        return out;
    }

    private static String toHex(byte[] bytes) {
        StringBuilder sb = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) {
            sb.append(Character.forDigit((b >>> 4) & 0xF, 16));
            sb.append(Character.forDigit(b & 0xF, 16));
        }
        return sb.toString();
    }
}
