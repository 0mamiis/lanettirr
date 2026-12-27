package com.lanettirr.app;

import android.content.Context;
import android.content.pm.PackageInfo;
import android.os.Build;
import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStreamWriter;
import java.net.HttpURLConnection;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

public final class NodeProcessManager {
    private static final String BUNDLE_ASSET = "lanettirr-bundle.zip";
    private static final long MAX_LOG_BYTES = 512L * 1024L;
    private static final int MAX_AUTO_RESTARTS = 3;

    private static final Set<String> PRESERVE_PATHS = Collections.unmodifiableSet(new HashSet<>(Arrays.asList(
        "mega-bridge/saved-config.json",
        "mega-bridge/blacklist.json",
        "mega-bridge/custom-repos.json",
        "mega-bridge/custom-m3u.json",
        "mega-bridge/custom-mdblist.json",
        "mega-bridge/telemetry-state.json",
        "mega-bridge/notifications-state.json",
        "mega-bridge/telemetry-meta.json",
        "mega-bridge/.proxy-hmac-key",
        "trhub/settings.json",
        "trhub/speed.json",
        "trhub/provstat.json",
        ".env"
    )));

    private static final Set<String> BLOCKED_ENV_KEYS = Collections.unmodifiableSet(new HashSet<>(Arrays.asList(
        "LD_PRELOAD", "LD_LIBRARY_PATH", "DYLD_INSERT_LIBRARIES", "DYLD_LIBRARY_PATH",
        "BASH_ENV", "ENV", "IFS", "PROMPT_COMMAND", "SHELLOPTS", "BASHOPTS",
        "JAVA_TOOL_OPTIONS", "_JAVA_OPTIONS", "PATH",
        "NODE_OPTIONS", "FFMPEG_PATH", "FFPROBE_PATH", "MEGA_FFPROBE", "CURL_BIN",
        "OPENSSL_CONF", "NODE_EXTRA_CA_CERTS", "NODE_TLS_REJECT_UNAUTHORIZED",
        "PORT", "BB_PORT", "HUB_PORT", "BRIDGE_PORT", "EGRESS_PORT", "CS_HOST_TOKEN",
        "LANETTIRR_TV_PAIR_TOKEN", "LANETTIRR_TV_PAIR_CODE", "LANETTIRR_TV_LAN_ADMIN"
    )));
    private static final String[] CODE_SUBDIRS = new String[]{
        "mega-bridge", "trhub", "kraptor-bridge", "egress", "cs-host", "unified"
    };
    private static volatile String tvPairToken = "";
    public static String getTvPairToken() { return tvPairToken; }
    private static volatile String tvPairCode = "";
    public static String getTvPairCode() { return tvPairCode; }
    private final String csHostToken = generateRandomHex(32);
    private static String generateRandomHex(int bytes) {
        byte[] b = new byte[bytes];
        new java.security.SecureRandom().nextBytes(b);
        StringBuilder sb = new StringBuilder(bytes * 2);
        for (byte x : b) sb.append(String.format("%02x", x));
        return sb.toString();
    }
    public String getCsHostToken() { return csHostToken; }

    private final Context appContext;
    private final File appRootDir;
    private final File nativeLibDir;
    private final File cacheTmpDir;
    private final File logDir;

    private final Map<String, Process> processes = new ConcurrentHashMap<>();
    private final Map<String, AtomicInteger> restartCounts = new ConcurrentHashMap<>();
    private final Map<String, Thread> readerThreads = new ConcurrentHashMap<>();
    private final Object lifecycleLock = new Object();
    private final AtomicLong runGeneration = new AtomicLong(0L);

    private volatile boolean stopping = false;
    private volatile boolean permanentlyStopped = false;
    private volatile boolean extracting = false;
    private volatile boolean egressReady = false;
    private volatile boolean kraptorReady = false;
    private volatile boolean trhubReady = false;
    private volatile boolean megaReady = false;
    private volatile String lastError = null;
    private volatile Runnable stateCallback = null;

    // Nuvio'nun baglandigi port sabittir. Diger portlar yalnizca cihaz icinde kullanilir; doluysa bos bir porta kaydirilir
    // (or. Google TV'lerde dahili AirPlay alicisi 7000'i dinler ve eskiden uygulama hic acilmiyordu).
    public static final int MEGA_PORT = 17410;
    private static volatile int bbPort = 7200;
    private static volatile int hubPort = 7100;
    private static volatile int bridgePort = 7000;
    private static volatile int egressPort = 7301;
    public static int getBbPort() { return bbPort; }
    public static int getHubPort() { return hubPort; }
    public static int getBridgePort() { return bridgePort; }
    public static int getEgressPort() { return egressPort; }

    public NodeProcessManager(Context context) {
        this.appContext = context.getApplicationContext();
        this.appRootDir = new File(appContext.getFilesDir(), "app");
        this.nativeLibDir = new File(appContext.getApplicationInfo().nativeLibraryDir);
        this.cacheTmpDir = new File(appContext.getCacheDir(), "tmp");
        this.logDir = new File(new File(appRootDir, ".runtime"), "logs");
    }

    public File getAppRootDir() { return appRootDir; }
    public boolean isExtracting() { return extracting; }
    public boolean isEgressReady() { return egressReady; }
    public boolean isKraptorReady() { return kraptorReady; }
    public boolean isTrhubReady() { return trhubReady; }
    public boolean isMegaReady() { return megaReady; }
    public String getLastError() { return lastError; }

    public int findBusyPort(int... ports) {
        for (int port : ports) {
            try (Socket s = new Socket()) {
                s.connect(new InetSocketAddress("127.0.0.1", port), 250);
                return port;
            } catch (IOException ignored) {}
        }
        return -1;
    }

    // Port bos mu: ne yerel dinleyici var ne de 127.0.0.1 uzerinde bind engelleniyor (0.0.0.0'da dinleyen uygulamalar dahil)
    private static boolean isPortFree(int port) {
        try (Socket s = new Socket()) {
            s.connect(new InetSocketAddress("127.0.0.1", port), 200);
            return false;
        } catch (IOException ignored) {}
        try (ServerSocket ss = new ServerSocket()) {
            ss.setReuseAddress(true);
            ss.bind(new InetSocketAddress("127.0.0.1", port));
            return true;
        } catch (IOException e) {
            return false;
        }
    }

    private static int pickPort(int preferred, Set<Integer> taken) {
        if (!taken.contains(preferred) && isPortFree(preferred)) return preferred;
        for (int p = 17420; p < 17500; p++) {
            if (!taken.contains(p) && isPortFree(p)) return p;
        }
        return preferred;
    }

    // Ic portlari secer; varsayilan port doluysa 17420-17499 araligindan bos olanini kullanir.
    // Donus: degisen portlarin ozeti (bos ise hepsi varsayilan).
    public synchronized String resolveInternalPorts() {
        Set<Integer> taken = new HashSet<>();
        taken.add(MEGA_PORT);
        StringBuilder moved = new StringBuilder();
        int[] defaults = {7200, 7100, 7000, 7301};
        String[] names = {"cs-host", "trhub", "kraptor-bridge", "egress"};
        int[] chosen = new int[defaults.length];
        for (int i = 0; i < defaults.length; i++) {
            chosen[i] = pickPort(defaults[i], taken);
            taken.add(chosen[i]);
            if (chosen[i] != defaults[i]) {
                if (moved.length() > 0) moved.append(", ");
                moved.append(names[i]).append(" :").append(defaults[i]).append(" -> :").append(chosen[i]);
            }
        }
        bbPort = chosen[0];
        hubPort = chosen[1];
        bridgePort = chosen[2];
        egressPort = chosen[3];
        return moved.toString();
    }

    private void notifyState() {
        Runnable cb = stateCallback;
        if (cb != null) {
            try { cb.run(); } catch (Throwable ignored) {}
        }
    }

    private String computeExpectedStamp() {
        try {
            PackageInfo pi = appContext.getPackageManager().getPackageInfo(appContext.getPackageName(), 0);
            long vc = android.os.Build.VERSION.SDK_INT >= 28 ? pi.getLongVersionCode() : pi.versionCode;
            return vc + "_" + pi.lastUpdateTime + "_" + (pi.versionName == null ? "" : pi.versionName);
        } catch (Throwable t) {
            return "v2.1.18";
        }
    }

    public synchronized void ensureExtracted(Runnable onStateChange) throws IOException {
        this.stateCallback = onStateChange;
        if (!appRootDir.exists()) appRootDir.mkdirs();
        if (!cacheTmpDir.exists()) cacheTmpDir.mkdirs();
        if (!logDir.exists()) logDir.mkdirs();

        String expectedStamp = computeExpectedStamp();
        File stampFile = new File(appRootDir, ".bundle_stamp");
        File otaVerFile = new File(appRootDir, ".ota_version");
        File megaEntry = new File(appRootDir, "mega-bridge/index.js");
        File certFile = new File(appRootDir, "cacert.pem");

        if (stampFile.isFile() && megaEntry.isFile() && certFile.isFile()) {
            String cur = readSmallText(stampFile).trim();
            String otaVer = otaVerFile.isFile() ? readSmallText(otaVerFile).trim() : "";
            if (!otaVer.isEmpty() && ApkUpdater.compareSemver(otaVer, ApkUpdater.getInstalledVersion(appContext)) > 0) {
                LogBuffer.add("bundle", "OTA bundle active (v" + otaVer + ")");
                return;
            }
            if (expectedStamp.equals(cur)) {
                LogBuffer.add("bundle", "Bundle up-to-date (" + expectedStamp + ")");
                return;
            }
        }

        extracting = true;
        notifyState();
        long t0 = System.currentTimeMillis();
        LogBuffer.add("bundle", "Extracting " + BUNDLE_ASSET + "...");
        int[] counts;
        try (InputStream raw = appContext.getAssets().open(BUNDLE_ASSET)) {
            counts = extractZipStream(raw);
        } finally {
            extracting = false;
            notifyState();
        }

        if (otaVerFile.exists()) otaVerFile.delete();
        writeSmallText(stampFile, expectedStamp);
        long dt = System.currentTimeMillis() - t0;
        LogBuffer.add("bundle", "Extracted " + counts[0] + " files (preserved " + counts[1] + ") in " + dt + "ms");
    }

    private int[] extractZipStream(InputStream raw) throws IOException {
        int filesCount = 0;
        int preservedCount = 0;
        String canonicalRoot = appRootDir.getCanonicalPath();
        byte[] buf = new byte[32768];
        try (ZipInputStream zis = new ZipInputStream(new BufferedInputStream(raw, 65536))) {
            ZipEntry entry;
            while ((entry = zis.getNextEntry()) != null) {
                String name = entry.getName().replace('\\', '/');
                while (name.startsWith("/")) name = name.substring(1);
                if (name.isEmpty() || name.startsWith("META-INF/")) {
                    zis.closeEntry();
                    continue;
                }
                File out = new File(appRootDir, name);
                String outCanon = out.getCanonicalPath();
                if (!outCanon.equals(canonicalRoot) && !outCanon.startsWith(canonicalRoot + File.separator)) {
                    throw new IOException("Zip Slip blocked: " + name);
                }
                if (entry.isDirectory()) {
                    out.mkdirs();
                } else {
                    if (PRESERVE_PATHS.contains(name) && out.isFile() && out.length() > 0) {
                        preservedCount++;
                        zis.closeEntry();
                        continue;
                    }
                    File parent = out.getParentFile();
                    if (parent != null && !parent.exists()) parent.mkdirs();
                    try (BufferedOutputStream bos = new BufferedOutputStream(new FileOutputStream(out), 32768)) {
                        int r;
                        while ((r = zis.read(buf)) > 0) {
                            bos.write(buf, 0, r);
                        }
                    }
                    filesCount++;
                }
                zis.closeEntry();
            }
        }
        return new int[]{filesCount, preservedCount};
    }

    public synchronized void applyOtaBundle(File zipFile, String targetVersion) throws IOException {
        extracting = true;
        notifyState();
        long t0 = System.currentTimeMillis();
        int[] counts;
        try (InputStream raw = new FileInputStream(zipFile)) {
            counts = extractZipStream(raw);
        } finally {
            extracting = false;
            notifyState();
        }
        writeSmallText(new File(appRootDir, ".ota_version"), targetVersion != null ? targetVersion.trim() : "");
        writeSmallText(new File(appRootDir, ".bundle_stamp"), computeExpectedStamp());
        long dt = System.currentTimeMillis() - t0;
        LogBuffer.add("bundle", "Applied OTA v" + targetVersion + " (" + counts[0] + " files, preserved " + counts[1] + ") in " + dt + "ms");
    }

    public synchronized void rollbackToBuiltinBundle() throws IOException {
        File otaVerFile = new File(appRootDir, ".ota_version");
        File stampFile = new File(appRootDir, ".bundle_stamp");
        if (otaVerFile.exists()) otaVerFile.delete();
        if (stampFile.exists()) stampFile.delete();
        for (String subdir : CODE_SUBDIRS) {
            File dir = new File(appRootDir, subdir);
            if (dir.isDirectory()) {
                if (purgeDirPreserving(dir, subdir)) {
                    dir.delete();
                }
            }
        }
        ensureExtracted(this.stateCallback);
    }

    private static boolean purgeDirPreserving(File dir, String relPrefix) {
        if (dir == null || !dir.exists()) return true;
        File[] children = dir.listFiles();
        boolean allDeleted = true;
        if (children != null) {
            for (File child : children) {
                String rel = relPrefix.isEmpty() ? child.getName() : (relPrefix + "/" + child.getName());
                if (child.isDirectory()) {
                    boolean subEmpty = purgeDirPreserving(child, rel);
                    if (subEmpty) {
                        if (!child.delete()) allDeleted = false;
                    } else {
                        allDeleted = false;
                    }
                } else {
                    if (PRESERVE_PATHS.contains(rel)) {
                        allDeleted = false;
                    } else {
                        if (!child.delete()) allDeleted = false;
                    }
                }
            }
        }
        return allDeleted;
    }

    public void writeUpdateStatus(boolean running, String stage, int percent, String message, boolean done, String error, String targetVersion) {
        try {
            File statusFile = new File(new File(appRootDir, "mega-bridge"), "update-status.json");
            File parent = statusFile.getParentFile();
            if (parent != null && !parent.exists()) parent.mkdirs();
            org.json.JSONObject obj = new org.json.JSONObject();
            obj.put("running", running);
            obj.put("stage", stage != null ? stage : "idle");
            obj.put("percent", Math.max(0, Math.min(100, percent)));
            obj.put("message", message != null ? message : "");
            obj.put("done", done);
            if (error != null && !error.isEmpty()) obj.put("error", error); else obj.put("error", org.json.JSONObject.NULL);
            obj.put("currentVersion", ApkUpdater.getRunningVersion(appContext));
            if (targetVersion != null && !targetVersion.isEmpty()) obj.put("targetVersion", targetVersion); else obj.put("targetVersion", org.json.JSONObject.NULL);
            java.text.SimpleDateFormat iso = new java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", java.util.Locale.US);
            iso.setTimeZone(java.util.TimeZone.getTimeZone("UTC"));
            obj.put("updatedAt", iso.format(new java.util.Date()));
            File tmp = new File(parent, "update-status.json.tmp");
            writeSmallText(tmp, obj.toString(2));
            if (!tmp.renameTo(statusFile)) writeSmallText(statusFile, obj.toString(2));
        } catch (Throwable ignored) {}
    }

    public void startAll(Runnable onStateChange) throws IOException {
        final long gen;
        synchronized (lifecycleLock) {
            if (permanentlyStopped) {
                this.stopping = true;
                return;
            }
            this.stateCallback = onStateChange;
            this.stopping = false;
            gen = this.runGeneration.incrementAndGet();
            this.lastError = null;
            this.egressReady = false;
            this.kraptorReady = false;
            this.trhubReady = false;
            this.megaReady = false;
            this.restartCounts.clear();
            boolean lanAdmin = TvModePrefs.isTvLanAdminEnabled(appContext);
            tvPairToken = lanAdmin ? TvModePrefs.getOrCreatePairToken(appContext) : "";
            tvPairCode = lanAdmin ? String.format(java.util.Locale.ROOT, "%06d", new java.security.SecureRandom().nextInt(1000000)) : "";
        }
        notifyState();

        File nodeBin = new File(nativeLibDir, "libnode.so");
        if (!nodeBin.isFile()) {
            String err = "Missing libnode.so in " + nativeLibDir.getAbsolutePath();
            lastError = err;
            LogBuffer.add("node", "ERROR: " + err);
            throw new IOException(err);
        }
        LogBuffer.add("node", "nativeLibDir=" + nativeLibDir.getAbsolutePath() + " node=" + nodeBin.length() + "B");

        if (!cacheTmpDir.exists()) cacheTmpDir.mkdirs();
        if (!logDir.exists()) logDir.mkdirs();

        final boolean is32 = is32BitDevice();
        if (stopping || permanentlyStopped || gen != runGeneration.get()) return;
        Process pEgress = spawnNodeService("egress", new File(appRootDir, "egress"), "egress.mjs", is32 ? "--max-old-space-size=64" : "--max-old-space-size=96", gen);
        if (pEgress == null) return;
        egressReady = waitTcp(pEgress, egressPort, 10000);
        LogBuffer.add("egress", (egressReady ? "Ready on :" : "Failed/timed out on :") + egressPort);
        notifyState();

        if (stopping || permanentlyStopped || gen != runGeneration.get()) return;
        Process pKraptor = spawnNodeService("kraptor-bridge", new File(appRootDir, "kraptor-bridge"), "server.mjs", is32 ? "--max-old-space-size=96" : "--max-old-space-size=128", gen);
        if (pKraptor == null) return;
        kraptorReady = waitTcp(pKraptor, bridgePort, 14000);
        LogBuffer.add("kraptor-bridge", (kraptorReady ? "Ready on :" : "Failed/timed out on :") + bridgePort);
        notifyState();

        if (stopping || permanentlyStopped || gen != runGeneration.get()) return;
        Process pTrhub = spawnNodeService("trhub", new File(appRootDir, "trhub"), "hub.mjs", is32 ? "--max-old-space-size=128" : "--max-old-space-size=192", gen);
        if (pTrhub == null) return;
        trhubReady = waitHttp(pTrhub, "http://127.0.0.1:" + hubPort + "/en-repo/manifest.json", 20000) || waitTcp(pTrhub, hubPort, 2000);
        LogBuffer.add("trhub", (trhubReady ? "Ready on :" : "Failed/timed out on :") + hubPort);
        notifyState();

        if (stopping || permanentlyStopped || gen != runGeneration.get()) return;
        Process pMega = spawnNodeService("mega-bridge", new File(appRootDir, "mega-bridge"), "index.js", is32 ? "--max-old-space-size=224" : "--max-old-space-size=320", gen);
        if (pMega == null) return;
        megaReady = waitHttp(pMega, "http://127.0.0.1:17410/health", 25000);
        if (!megaReady && !stopping && !permanentlyStopped && gen == runGeneration.get()) {
            lastError = "mega-bridge :17410 yanit vermedi (loglari kontrol edin)";
            LogBuffer.add("mega-bridge", "ERROR: " + lastError);
        } else if (megaReady) {
            LogBuffer.add("mega-bridge", "Ready on :17410");
        }
        notifyState();
    }

    private Process spawnNodeService(final String name, final File workDir, final String scriptName, final String nodeOpts, final long gen) throws IOException {
        File nodeBin = new File(nativeLibDir, "libnode.so");
        File scriptFile = new File(workDir, scriptName);
        if (!scriptFile.isFile()) {
            throw new IOException("Script not found: " + scriptFile.getAbsolutePath());
        }

        ProcessBuilder pb = new ProcessBuilder(nodeBin.getAbsolutePath(), scriptFile.getAbsolutePath());
        pb.directory(workDir);
        pb.redirectErrorStream(true);

        Map<String, String> env = pb.environment();
        applyCommonEnv(env, nodeOpts);

        final Process proc;
        final long startMs;
        synchronized (lifecycleLock) {
            if (stopping || permanentlyStopped || gen != runGeneration.get()) {
                return null;
            }
            stopProcessLocked(name);
            LogBuffer.add(name, "Starting " + scriptName + " (" + nodeOpts + ")");
            startMs = System.currentTimeMillis();
            proc = pb.start();
            if (stopping || permanentlyStopped || gen != runGeneration.get()) {
                try { destroyProcessForcibly(proc); } catch (Throwable ignored) {}
                return null;
            }
            processes.put(name, proc);
        }

        Thread reader = new Thread(() -> {
            try {
                File outLog = new File(logDir, name + ".out.log");
                long writtenBytes = 0L;
                try {
                    if (outLog.isFile() && outLog.length() > MAX_LOG_BYTES) {
                        new FileOutputStream(outLog, false).close();
                    } else if (outLog.isFile()) {
                        writtenBytes = outLog.length();
                    }
                } catch (IOException ignored) {}

                OutputStreamWriter fw = null;
                try (BufferedReader br = new BufferedReader(new InputStreamReader(proc.getInputStream(), StandardCharsets.UTF_8))) {
                    try {
                        fw = new OutputStreamWriter(new FileOutputStream(outLog, true), StandardCharsets.UTF_8);
                    } catch (IOException ignored) {}
                    String line;
                    while ((line = br.readLine()) != null) {
                        LogBuffer.add(name, line);
                        if (fw != null) {
                            try {
                                if (writtenBytes > MAX_LOG_BYTES) {
                                    try { fw.close(); } catch (IOException ignored) {}
                                    fw = new OutputStreamWriter(new FileOutputStream(outLog, false), StandardCharsets.UTF_8);
                                    writtenBytes = 0L;
                                }
                                fw.write(line);
                                fw.write('\n');
                                fw.flush();
                                writtenBytes += line.getBytes(StandardCharsets.UTF_8).length + 1L;
                            } catch (IOException ignored) {}
                        }
                    }
                } catch (Throwable ignored) {
                } finally {
                    if (fw != null) {
                        try { fw.close(); } catch (IOException ignored) {}
                    }
                }

                int code = -1;
                try {
                    code = proc.waitFor();
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                    return;
                }

                processes.remove(name, proc);
                if (!stopping && !permanentlyStopped && gen == runGeneration.get()) {
                    markReady(name, false);
                    LogBuffer.add(name, "Exited unexpectedly (code=" + code + ")");
                    notifyState();

                    long livedMs = System.currentTimeMillis() - startMs;
                    AtomicInteger cnt = restartCounts.computeIfAbsent(name, k -> new AtomicInteger(0));
                    if (livedMs > 8000L && cnt.incrementAndGet() <= MAX_AUTO_RESTARTS) {
                        LogBuffer.add(name, "Auto-restarting (" + cnt.get() + "/" + MAX_AUTO_RESTARTS + ")...");
                        try {
                            Thread.sleep(2000L);
                        } catch (InterruptedException e) {
                            Thread.currentThread().interrupt();
                            return;
                        }
                        if (!stopping && !permanentlyStopped && gen == runGeneration.get()) {
                            readerThreads.remove(name, Thread.currentThread());
                            try {
                                Process restarted = spawnNodeService(name, workDir, scriptName, nodeOpts, gen);
                                if (restarted != null && !stopping && !permanentlyStopped && gen == runGeneration.get()) {
                                    boolean ok = waitForService(name);
                                    if (!stopping && !permanentlyStopped && gen == runGeneration.get()) {
                                        markReady(name, ok);
                                        notifyState();
                                    }
                                }
                            } catch (Throwable e) {
                                LogBuffer.add(name, "Restart failed: " + e.getMessage());
                            }
                        }
                    }
                }
            } finally {
                readerThreads.remove(name, Thread.currentThread());
            }
        }, "lanettirr-log-" + name);
        reader.setDaemon(true);
        synchronized (lifecycleLock) {
            if (stopping || permanentlyStopped || gen != runGeneration.get()) {
                stopProcessLocked(name);
                return null;
            }
            Thread prevReader = readerThreads.put(name, reader);
            if (prevReader != null && prevReader != reader && prevReader != Thread.currentThread()) {
                prevReader.interrupt();
            }
        }
        reader.start();
        return proc;
    }

    private boolean waitForService(String name) {
        Process proc = processes.get(name);
        if ("egress".equals(name)) return waitTcp(proc, egressPort, 10000);
        if ("kraptor-bridge".equals(name)) return waitTcp(proc, bridgePort, 14000);
        if ("trhub".equals(name)) return waitHttp(proc, "http://127.0.0.1:" + hubPort + "/en-repo/manifest.json", 18000);
        if ("mega-bridge".equals(name)) return waitHttp(proc, "http://127.0.0.1:17410/health", 20000);
        return false;
    }

    private void markReady(String name, boolean ready) {
        if ("egress".equals(name)) egressReady = ready;
        else if ("kraptor-bridge".equals(name)) kraptorReady = ready;
        else if ("trhub".equals(name)) trhubReady = ready;
        else if ("mega-bridge".equals(name)) megaReady = ready;
    }

    private static boolean is32BitDevice() {
        String[] abis64 = android.os.Build.SUPPORTED_64_BIT_ABIS;
        return abis64 == null || abis64.length == 0;
    }

    private void applyCommonEnv(Map<String, String> env, String nodeOpts) {
        String libDir = nativeLibDir.getAbsolutePath();
        String certPath = new File(appRootDir, "cacert.pem").getAbsolutePath();
        boolean is32 = is32BitDevice();

        env.put("LD_LIBRARY_PATH", libDir);
        env.put("OPENSSL_CONF", "/dev/null");
        env.put("OPENSSL_MODULES", "/dev/null");
        env.put("TMPDIR", cacheTmpDir.getAbsolutePath());
        env.put("HOME", appRootDir.getAbsolutePath());
        env.put("SSL_CERT_FILE", certPath);
        env.put("NODE_EXTRA_CA_CERTS", certPath);
        env.put("CURL_CA_BUNDLE", certPath);
        env.put("CURL_BIN", new File(nativeLibDir, "libcurlbin.so").getAbsolutePath());
        env.put("FFMPEG_PATH", new File(nativeLibDir, "libffmpeg.so").getAbsolutePath());
        env.put("FFPROBE_PATH", new File(nativeLibDir, "libffprobe.so").getAbsolutePath());
        env.put("MEGA_FFPROBE", new File(nativeLibDir, "libffprobe.so").getAbsolutePath());
        env.put("FFMPEG_HTTP_PROXY", "1");

        env.put("IS_TERMUX", "1");
        env.put("IS_LOW_MEM", "1");
        env.put("IS_ANDROID_APK", "1");
        env.put("MALLOC_ARENA_MAX", "2");

        env.put("NU_CONC", is32 ? "3" : "4");
        env.put("UNPROVEN_CAP_MS", is32 ? "4000" : "4500");
        env.put("BB_CONC", is32 ? "3" : "4");
        env.put("BB_THREADS", is32 ? "3" : "4");
        env.put("BB_HTTP_THREADS", is32 ? "4" : "6");
        env.put("BB_DYN_MAX_PER_LANG", is32 ? "6" : "10");
        env.put("BB_DYN_MAX_TOTAL", is32 ? "20" : "32");
        env.put("UV_THREADPOOL_SIZE", is32 ? "8" : "12");
        env.put("MEGA_PROV_CONC", is32 ? "5" : "8");
        env.put("MEGA_HTTP_CONC", is32 ? "16" : "24");
        env.put("MEGA_FFPROBE_CONC", is32 ? "1" : "2");
        env.put("EGRESS_CACHE_MB", "20");
        env.put("EGRESS_PREFETCH", "0");
        env.put("KRAPTOR_MEDIA_CACHE_MB", "16");
        env.put("TL_LITE", "1");
        env.put("TRHUB_PREFETCH", "0");
        env.put("TRHUB_SPEED_PROBE", "0");

        env.put("BB_PORT", String.valueOf(bbPort));
        env.put("BB_HOST", "http://127.0.0.1:" + bbPort);
        env.put("CS_HOST_TOKEN", csHostToken);
        env.put("EGRESS_PORT", String.valueOf(egressPort));
        env.put("EGRESS_HOST", "127.0.0.1");
        env.put("BRIDGE_PORT", String.valueOf(bridgePort));
        env.put("BRIDGE_HOST", "127.0.0.1");
        env.put("BRIDGE_ORIGIN", "http://127.0.0.1:" + bridgePort);
        env.put("HUB_PORT", String.valueOf(hubPort));
        env.put("HUB_HOST", "127.0.0.1");
        env.put("HUB_URL", "http://127.0.0.1:" + hubPort);
        env.put("UNIFIED_PORT", String.valueOf(hubPort));
        env.put("PORT", "17410");
        env.put("HOST", "127.0.0.1");
        env.put("NODE_OPTIONS", nodeOpts);
        if (TvModePrefs.isTvLanAdminEnabled(appContext)) {
            env.put("LAN_ACCESS", "1");
            env.put("LANETTIRR_TV_LAN_ADMIN", "1");
            String token = tvPairToken;
            if (token != null && !token.isEmpty()) {
                env.put("LANETTIRR_TV_PAIR_TOKEN", token);
            }
            String code = tvPairCode;
            if (code != null && !code.isEmpty()) {
                env.put("LANETTIRR_TV_PAIR_CODE", code);
            }
        } else if (TvModePrefs.isTvMode(appContext)) {
            env.put("LAN_ACCESS", "0");
        }

        Map<String, String> dotEnv = loadDotEnv(new File(appRootDir, ".env"));
        for (Map.Entry<String, String> e : dotEnv.entrySet()) {
            if (!BLOCKED_ENV_KEYS.contains(e.getKey())) {
                env.put(e.getKey(), e.getValue());
            }
        }
    }

    private static Map<String, String> loadDotEnv(File f) {
        Map<String, String> out = new LinkedHashMap<>();
        if (!f.isFile()) return out;
        try (BufferedReader br = new BufferedReader(new InputStreamReader(new FileInputStream(f), StandardCharsets.UTF_8))) {
            String raw;
            while ((raw = br.readLine()) != null) {
                String line = raw.trim();
                if (line.isEmpty() || line.startsWith("#")) continue;
                int eq = line.indexOf('=');
                if (eq <= 0) continue;
                String k = line.substring(0, eq).trim();
                String v = line.substring(eq + 1).trim();
                if (!k.matches("[A-Za-z_][A-Za-z0-9_]*")) continue;
                if (v.length() >= 2 && ((v.startsWith("\"") && v.endsWith("\"")) || (v.startsWith("'") && v.endsWith("'")))) {
                    v = v.substring(1, v.length() - 1);
                }
                out.put(k, v);
            }
        } catch (Throwable ignored) {}
        return out;
    }

    public void markDestroyed() {
        synchronized (lifecycleLock) {
            permanentlyStopped = true;
            stopping = true;
            runGeneration.incrementAndGet();
            tvPairToken = "";
            tvPairCode = "";
        }
    }

    public void stopAll() {
        synchronized (lifecycleLock) {
            stopping = true;
            runGeneration.incrementAndGet();
            tvPairToken = "";
            tvPairCode = "";
            for (Thread t : readerThreads.values()) {
                if (t != null) t.interrupt();
            }
            readerThreads.clear();
            Map<String, Process> toStop = new LinkedHashMap<>();
            String[] order = new String[]{"mega-bridge", "trhub", "kraptor-bridge", "egress"};
            for (String name : order) {
                Process p = processes.remove(name);
                if (p != null) toStop.put(name, p);
            }
            for (String name : processes.keySet().toArray(new String[0])) {
                Process p = processes.remove(name);
                if (p != null) toStop.put(name, p);
            }
            for (Process p : toStop.values()) {
                try { p.destroy(); } catch (Throwable ignored) {}
            }
            long deadline = System.currentTimeMillis() + 1500L;
            for (Process p : toStop.values()) {
                if (!isProcessAlive(p)) continue;
                long rem = deadline - System.currentTimeMillis();
                if (rem <= 0L) break;
                try {
                    waitForProcess(p, rem);
                } catch (InterruptedException ie) {
                    Thread.currentThread().interrupt();
                    break;
                } catch (Throwable ignored) {}
            }
            boolean anyForced = false;
            for (Process p : toStop.values()) {
                if (isProcessAlive(p)) {
                    anyForced = true;
                    try { destroyProcessForcibly(p); } catch (Throwable ignored) {}
                }
            }
            if (anyForced) {
                long forceDeadline = System.currentTimeMillis() + 400L;
                for (Process p : toStop.values()) {
                    if (!isProcessAlive(p)) continue;
                    long rem = forceDeadline - System.currentTimeMillis();
                    if (rem <= 0L) break;
                    try {
                        waitForProcess(p, rem);
                    } catch (InterruptedException ie) {
                        Thread.currentThread().interrupt();
                        break;
                    } catch (Throwable ignored) {}
                }
            }
            for (String name : toStop.keySet()) {
                LogBuffer.add(name, "Stopped");
            }
            egressReady = false;
            kraptorReady = false;
            trhubReady = false;
            megaReady = false;
        }
        notifyState();
    }

    private void stopProcessLocked(String name) {
        Process p = processes.remove(name);
        if (p == null) return;
        try {
            p.destroy();
            if (!waitForProcess(p, 1500L)) {
                destroyProcessForcibly(p);
                waitForProcess(p, 500L);
            }
        } catch (Throwable ignored) {
            try { destroyProcessForcibly(p); } catch (Throwable ignored2) {}
        }
        LogBuffer.add(name, "Stopped");
    }

    private static boolean isProcessAlive(Process p) {
        if (p == null) return false;
        if (Build.VERSION.SDK_INT >= 26) {
            return p.isAlive();
        }
        try {
            p.exitValue();
            return false;
        } catch (IllegalThreadStateException e) {
            return true;
        }
    }

    private static void destroyProcessForcibly(Process p) {
        if (p == null) return;
        if (Build.VERSION.SDK_INT >= 26) {
            p.destroyForcibly();
        } else {
            p.destroy();
        }
    }

    private static boolean waitForProcess(Process p, long timeoutMs) throws InterruptedException {
        if (p == null) return true;
        if (Build.VERSION.SDK_INT >= 26) {
            return p.waitFor(timeoutMs, TimeUnit.MILLISECONDS);
        }
        long deadline = System.currentTimeMillis() + Math.max(0L, timeoutMs);
        while (isProcessAlive(p)) {
            if (System.currentTimeMillis() >= deadline) return false;
            Thread.sleep(50L);
        }
        return true;
    }

    private boolean waitTcp(Process proc, int port, long timeoutMs) {
        long deadline = System.currentTimeMillis() + timeoutMs;
        while (!stopping && !permanentlyStopped && System.currentTimeMillis() < deadline) {
            if (proc != null && !isProcessAlive(proc)) return false;
            try (Socket s = new Socket()) {
                s.connect(new InetSocketAddress("127.0.0.1", port), 350);
                return true;
            } catch (IOException ignored) {}
            try { Thread.sleep(250); } catch (InterruptedException e) { Thread.currentThread().interrupt(); return false; }
        }
        return false;
    }

    private boolean waitHttp(Process proc, String urlStr, long timeoutMs) {
        long deadline = System.currentTimeMillis() + timeoutMs;
        while (!stopping && !permanentlyStopped && System.currentTimeMillis() < deadline) {
            if (proc != null && !isProcessAlive(proc)) return false;
            HttpURLConnection c = null;
            try {
                c = (HttpURLConnection) new URL(urlStr).openConnection();
                c.setConnectTimeout(600);
                c.setReadTimeout(1200);
                c.setRequestMethod("GET");
                int code = c.getResponseCode();
                if (code >= 200 && code < 400) return true;
            } catch (Throwable ignored) {
            } finally {
                if (c != null) c.disconnect();
            }
            try { Thread.sleep(350); } catch (InterruptedException e) { Thread.currentThread().interrupt(); return false; }
        }
        return false;
    }

    private static String readSmallText(File f) {
        try (FileInputStream fis = new FileInputStream(f)) {
            byte[] b = new byte[(int) Math.min(f.length(), 4096)];
            int n = fis.read(b);
            return n > 0 ? new String(b, 0, n, StandardCharsets.UTF_8) : "";
        } catch (IOException e) {
            return "";
        }
    }

    private static void writeSmallText(File f, String text) {
        try (FileOutputStream fos = new FileOutputStream(f)) {
            fos.write(text.getBytes(StandardCharsets.UTF_8));
        } catch (IOException e) {
            LogBuffer.add("node", "WARN: failed to write " + f.getName() + ": " + e.getMessage());
        }
    }
}
