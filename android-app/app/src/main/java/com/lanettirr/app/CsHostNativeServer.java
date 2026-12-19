package com.lanettirr.app;

import android.content.Context;
import android.os.Build;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import dalvik.system.DexClassLoader;
import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.lang.reflect.Constructor;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.Inet6Address;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URI;
import java.net.URL;
import java.net.URLDecoder;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLSocketFactory;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.concurrent.RejectedExecutionException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.IdentityHashMap;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.Callable;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;
import kotlin.coroutines.EmptyCoroutineContext;
import kotlinx.coroutines.BuildersKt;

/**
 * Native Android ART CloudStream (.cs3) host server listening on 127.0.0.1:7200.
 * Loads .cs3 classes.dex directly via InMemoryDexClassLoader (API 26+) or DexClassLoader (API 24-25).
 */
public final class CsHostNativeServer {
    private static final class Api26DexLoader {
        static ClassLoader load(byte[] dexBytes, ClassLoader parent) {
            return new dalvik.system.InMemoryDexClassLoader(ByteBuffer.wrap(dexBytes), parent);
        }
    }

    private final int port;
    private static final long SYNC_MS = 30L * 60_000L;
    private static final long FAILED_KEY_TTL_MS = 86_400_000L;
    private static final ObjectMapper MAPPER = new ObjectMapper();
    private static final Set<String> SKIP = new HashSet<>(Arrays.asList(
        "class", "recommendations", "actors", "trailers", "syncData", "comingSoon",
        "posterHeaders", "backgroundPosterUrl", "logoUrl", "plot", "tags", "contentRating", "duration"
    ));

    private final Context appContext;
    private final File appRootDir;
    private final File cacheDir;
    private final File reposFile;
    private final String authToken;
    private final Map<String, Entry> reg = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, Long> failedKeys = new ConcurrentHashMap<>();
    private final AtomicBoolean okHttpConfigured = new AtomicBoolean(false);
    private static final AtomicBoolean crashGuardInstalled = new AtomicBoolean(false);
    private final Object loadLock = new Object();
    private final Object dynSyncLock = new Object();
    private final Map<String, List<String>> dynRepos = new ConcurrentHashMap<>();

    private volatile ServerSocket serverSocket;
    private volatile boolean running = false;
    private volatile long lastSync = 0;
    private volatile String lastSyncNote = "never";
    private volatile long lastDynSync = 0;
    private volatile String lastDynSyncNote = "idle";

    private ExecutorService workerPool;
    private ExecutorService httpPool;
    private ScheduledExecutorService scheduler;
    private Thread acceptThread;

    static final class Entry {
        String name, key, version, lang, url, scope = "core", repoUrl = "";
        int status;
        List<String> tvTypes = new ArrayList<>();
        Set<String> dynLangs = ConcurrentHashMap.newKeySet();
        boolean customCatalog = false;
        List<Object> providers = new ArrayList<>();
        ClassLoader loader;
        String error;
        AtomicInteger ok = new AtomicInteger();
        AtomicInteger fail = new AtomicInteger();
    }

    public CsHostNativeServer(Context context, File appRootDir) {
        this(context, appRootDir, 7200);
    }

    public CsHostNativeServer(Context context, File appRootDir, int port) {
        this(context, appRootDir, port, null);
    }

    public CsHostNativeServer(Context context, File appRootDir, int port, String authToken) {
        this.appContext = context.getApplicationContext();
        this.appRootDir = appRootDir;
        this.cacheDir = new File(appRootDir, "cs-cache");
        this.reposFile = new File(new File(appRootDir, "cs-host"), "repos.txt");
        this.port = port;
        this.authToken = initAuthToken(appRootDir, authToken);
    }

    private static String initAuthToken(File appRootDir, String provided) {
        if (provided != null && !provided.trim().isEmpty()) return provided.trim();
        byte[] rnd = new byte[32];
        new java.security.SecureRandom().nextBytes(rnd);
        String fresh = hex(rnd);
        try {
            File tf = new File(new File(appRootDir, "cs-host"), ".cs-host-token");
            tf.getParentFile().mkdirs();
            try (FileOutputStream fos = new FileOutputStream(tf)) { fos.write((fresh + "\n").getBytes(StandardCharsets.UTF_8)); }
            tf.setReadable(false, false); tf.setReadable(true, true);
            tf.setWritable(false, false); tf.setWritable(true, true);
        } catch (Throwable ignored) {}
        return fresh;
    }

    private boolean hasValidToken(Map<String, String> hdrs) {
        String got = hdrs.get("x-cs-host-token");
        if (got == null || got.trim().isEmpty()) return false;
        return MessageDigest.isEqual(got.trim().getBytes(StandardCharsets.UTF_8), authToken.getBytes(StandardCharsets.UTF_8));
    }

    private static ExecutorService boundedPool(int maxThreads, final String name, final boolean daemon) {
        int n = Math.max(1, maxThreads);
        ThreadPoolExecutor ex = new ThreadPoolExecutor(n, n, 60L, TimeUnit.SECONDS, new LinkedBlockingQueue<>(64), r -> {
            Thread t = new Thread(r, name);
            t.setDaemon(daemon);
            return t;
        });
        ex.allowCoreThreadTimeOut(true);
        return ex;
    }

    private static void log(String m) {
        LogBuffer.add("cs-host", m);
    }

    public synchronized void start() throws IOException {
        if (running) return;
        cacheDir.mkdirs();
        ServerSocket ss = new ServerSocket(port, 32, InetAddress.getByName("127.0.0.1"));
        ExecutorService wp = null;
        ExecutorService hp = null;
        ScheduledExecutorService sc = null;
        try {
            wp = boundedPool(4, "cs-worker", true);
            hp = boundedPool(6, "cs-http", true);
            sc = Executors.newSingleThreadScheduledExecutor(r -> {
                Thread t = new Thread(r, "cs-sync");
                t.setDaemon(true);
                return t;
            });
            serverSocket = ss;
            workerPool = wp;
            httpPool = hp;
            scheduler = sc;
            running = true;
            acceptThread = new Thread(this::acceptLoop, "cs-accept");
            acceptThread.setDaemon(true);
            acceptThread.start();
            log("native ART cs-host listening on 127.0.0.1:" + port);
            workerPool.submit(this::sync);
            scheduler.scheduleWithFixedDelay(() -> {
                if (!running) return;
                sync();
                if (!dynRepos.isEmpty()) syncDynamic(new LinkedHashMap<>(dynRepos));
            }, SYNC_MS, SYNC_MS, TimeUnit.MILLISECONDS);
            scheduler.scheduleWithFixedDelay(this::evictOkHttpPools, 5L, 5L, TimeUnit.MINUTES);
        } catch (Throwable t) {
            running = false;
            serverSocket = null;
            workerPool = null;
            httpPool = null;
            scheduler = null;
            try { ss.close(); } catch (Throwable ignored) {}
            try { if (sc != null) sc.shutdownNow(); } catch (Throwable ignored) {}
            try { if (hp != null) hp.shutdownNow(); } catch (Throwable ignored) {}
            try { if (wp != null) wp.shutdownNow(); } catch (Throwable ignored) {}
            if (t instanceof IOException) throw (IOException) t;
            if (t instanceof RuntimeException) throw (RuntimeException) t;
            if (t instanceof Error) throw (Error) t;
            throw new IOException("Failed to start cs-host", t);
        }
    }

    public synchronized void stop() {
        running = false;
        try { if (serverSocket != null) serverSocket.close(); } catch (Throwable ignored) {}
        serverSocket = null;
        try { if (scheduler != null) scheduler.shutdownNow(); } catch (Throwable ignored) {}
        try { if (httpPool != null) httpPool.shutdownNow(); } catch (Throwable ignored) {}
        try { if (workerPool != null) workerPool.shutdownNow(); } catch (Throwable ignored) {}
        log("native ART cs-host stopped");
    }

    public boolean isRunning() {
        return running && serverSocket != null && !serverSocket.isClosed();
    }

    public int getLoadedPluginCount() {
        return reg.size();
    }

    private void acceptLoop() {
        while (running) {
            try {
                final Socket sock = serverSocket.accept();
                try {
                    httpPool.submit(() -> handleSocket(sock));
                } catch (RejectedExecutionException ree) {
                    try {
                        writeReply(sock.getOutputStream(), 503, "{\"error\":\"busy\"}");
                    } catch (Throwable ignored) {
                    } finally {
                        try { sock.close(); } catch (Throwable ignored) {}
                    }
                }
            } catch (IOException e) {
                if (running) log("accept error: " + e.getMessage());
            }
        }
    }

    private void handleSocket(Socket sock) {
        try (Socket s = sock) {
            s.setSoTimeout(30000);
            InputStream in = new BufferedInputStream(s.getInputStream(), 8192);
            OutputStream out = s.getOutputStream();

            String reqLine = readLine(in);
            if (reqLine == null || reqLine.isEmpty()) return;
            String[] parts = reqLine.split(" ");
            if (parts.length < 2) {
                writeReply(out, 400, "{\"error\":\"bad request\"}");
                return;
            }
            String method = parts[0].toUpperCase(Locale.ROOT);
            String rawTarget = parts[1];

            Map<String, String> headers = new HashMap<>();
            int contentLength = 0;
            int headerCount = 0;
            String line;
            while ((line = readLine(in)) != null && !line.isEmpty()) {
                if (++headerCount > 64) {
                    writeReply(out, 400, "{\"error\":\"too many headers\"}");
                    return;
                }
                int col = line.indexOf(':');
                if (col > 0) {
                    String k = line.substring(0, col).trim().toLowerCase(Locale.ROOT);
                    String v = line.substring(col + 1).trim();
                    headers.put(k, v);
                    if ("content-length".equals(k)) {
                        try { contentLength = Integer.parseInt(v); } catch (NumberFormatException ignored) {}
                    }
                }
            }
            if (contentLength < 0 || contentLength > 262144) {
                writeReply(out, 413, "{\"error\":\"payload too large\"}");
                return;
            }
            byte[] bodyBytes;
            String te = headers.get("transfer-encoding");
            if (te != null && te.toLowerCase(Locale.ROOT).contains("chunked")) {
                try {
                    bodyBytes = readChunkedBody(in, 262144);
                } catch (PayloadTooLargeException ptle) {
                    writeReply(out, 413, "{\"error\":\"payload too large\"}");
                    return;
                } catch (IOException ce) {
                    writeReply(out, 400, "{\"error\":\"invalid chunked encoding\"}");
                    return;
                }
            } else {
                bodyBytes = new byte[contentLength];
                int readOff = 0;
                while (readOff < contentLength) {
                    int n = in.read(bodyBytes, readOff, contentLength - readOff);
                    if (n < 0) break;
                    readOff += n;
                }
                if (readOff < contentLength) bodyBytes = Arrays.copyOf(bodyBytes, readOff);
            }

            handleHttp(method, rawTarget, headers, bodyBytes, out);
        } catch (Throwable t) {
            // ignore broken pipe from client disconnects
        }
    }

    private static final class PayloadTooLargeException extends IOException {
        PayloadTooLargeException() { super("payload too large"); }
    }

    private static byte[] readChunkedBody(InputStream in, int maxBytes) throws IOException {
        ByteArrayOutputStream bos = new ByteArrayOutputStream(1024);
        while (true) {
            String sizeLine = readLine(in);
            if (sizeLine == null) throw new IOException("unexpected EOF in chunked body");
            int semi = sizeLine.indexOf(';');
            if (semi >= 0) sizeLine = sizeLine.substring(0, semi);
            sizeLine = sizeLine.trim();
            if (sizeLine.isEmpty()) throw new IOException("empty chunk size");
            int chunkSize;
            try {
                chunkSize = Integer.parseInt(sizeLine, 16);
            } catch (NumberFormatException e) {
                throw new IOException("malformed chunk size");
            }
            if (chunkSize < 0) throw new IOException("negative chunk size");
            if (chunkSize == 0) {
                String trailer;
                int trailerCount = 0;
                while ((trailer = readLine(in)) != null && !trailer.isEmpty()) {
                    if (++trailerCount > 32) throw new IOException("too many chunk trailers");
                }
                break;
            }
            if (bos.size() + chunkSize > maxBytes) throw new PayloadTooLargeException();
            byte[] buf = new byte[Math.min(chunkSize, 8192)];
            int rem = chunkSize;
            while (rem > 0) {
                int n = in.read(buf, 0, Math.min(buf.length, rem));
                if (n < 0) throw new IOException("truncated chunk");
                bos.write(buf, 0, n);
                rem -= n;
            }
            String crlf = readLine(in);
            if (crlf == null || !crlf.isEmpty()) throw new IOException("missing chunk terminator");
        }
        return bos.toByteArray();
    }

    private static String readLine(InputStream in) throws IOException {
        ByteArrayOutputStream bos = new ByteArrayOutputStream(128);
        int b;
        while ((b = in.read()) != -1) {
            if (b == '\n') break;
            if (b != '\r') bos.write(b);
            if (bos.size() > 16384) throw new IOException("header line too long");
        }
        if (b == -1 && bos.size() == 0) return null;
        return new String(bos.toByteArray(), StandardCharsets.UTF_8);
    }

    private static void writeReply(OutputStream out, int code, String body) throws IOException {
        byte[] b = body.getBytes(StandardCharsets.UTF_8);
        String reason = code == 200 ? "OK" : code == 403 ? "Forbidden" : code == 404 ? "Not Found" : code == 400 ? "Bad Request" : "Error";
        String hdr = "HTTP/1.1 " + code + " " + reason + "\r\n"
            + "Content-Type: application/json; charset=utf-8\r\n"
            + "Content-Length: " + b.length + "\r\n"
            + "Connection: close\r\n\r\n";
        out.write(hdr.getBytes(StandardCharsets.US_ASCII));
        out.write(b);
        out.flush();
    }

    private static boolean isBrowserCrossOrigin(Map<String, String> hdrs) {
        String host = hdrs.get("host");
        if (host != null && !host.isEmpty()) {
            String h = host.trim().toLowerCase(Locale.ROOT);
            if (h.startsWith("[")) {
                if (!h.equals("[::1]") && !h.startsWith("[::1]:")) return true;
            } else {
                int col = h.indexOf(':');
                String hn = col >= 0 ? h.substring(0, col) : h;
                if (!hn.equals("127.0.0.1") && !hn.equals("localhost")) return true;
            }
        }
        String sfs = hdrs.get("sec-fetch-site");
        if (sfs != null && !sfs.isEmpty() && !sfs.equalsIgnoreCase("same-origin") && !sfs.equalsIgnoreCase("none")) return true;
        String orig = hdrs.get("origin");
        return orig != null && !orig.isEmpty();
    }

    private void handleHttp(String method, String rawTarget, Map<String, String> hdrs, byte[] bodyBytes, OutputStream out) throws IOException {
        try {
            URI u = URI.create("http://127.0.0.1" + (rawTarget.startsWith("/") ? rawTarget : "/" + rawTarget));
            String path = u.getPath();
            Map<String, String> q = query(u);

            if ("/health".equals(path)) {
                int dynCnt = 0;
                for (Entry e : reg.values()) if ("dyn".equals(e.scope) && e.error == null) dynCnt++;
                writeReply(out, 200, "{\"plugins\":" + reg.size() + ",\"dynPlugins\":" + dynCnt + ",\"lastSync\":" + lastSync + ",\"note\":" + json(lastSyncNote) + ",\"dynNote\":" + json(lastDynSyncNote) + ",\"nativeArt\":true}");
                return;
            }
            if ("/providers".equals(path)) {
                if (isBrowserCrossOrigin(hdrs) || !hasValidToken(hdrs)) { writeReply(out, 403, "{\"error\":\"forbidden\"}"); return; }
                List<Object> list = new ArrayList<>();
                for (Entry e : reg.values()) {
                    for (Object p : e.providers) {
                        Map<String, Object> m = new LinkedHashMap<>();
                        try {
                            m.put("name", p.getClass().getMethod("getName").invoke(p));
                            m.put("mainUrl", p.getClass().getMethod("getMainUrl").invoke(p));
                        } catch (Throwable t) { continue; }
                        m.put("plugin", e.name); m.put("version", e.version); m.put("status", e.status);
                        m.put("lang", e.lang); m.put("tvTypes", e.tvTypes); m.put("scope", e.scope);
                        m.put("repoUrl", e.repoUrl); m.put("customCatalog", e.customCatalog);
                        m.put("dynLangs", new ArrayList<>(e.dynLangs));
                        m.put("ok", e.ok.get()); m.put("fail", e.fail.get());
                        list.add(m);
                    }
                }
                writeReply(out, 200, json(list));
                return;
            }
            if ("/sync".equals(path)) {
                if (isBrowserCrossOrigin(hdrs) || !hasValidToken(hdrs)) { writeReply(out, 403, "{\"error\":\"forbidden\"}"); return; }
                try { workerPool.submit(this::sync); writeReply(out, 200, "{\"started\":true}"); }
                catch (RejectedExecutionException ree) { writeReply(out, 503, "{\"error\":\"busy\"}"); }
                return;
            }
            if ("/ota/start".equals(path) && "POST".equals(method)) {
                if (isBrowserCrossOrigin(hdrs) || !hasValidToken(hdrs)) { writeReply(out, 403, "{\"error\":\"forbidden\"}"); return; }
                String targetVer = "";
                try {
                    if (bodyBytes.length > 0) {
                        JsonNode root = MAPPER.readTree(bodyBytes);
                        targetVer = root.path("targetVersion").asText("").trim();
                    }
                } catch (Throwable ignored) {}
                LanettirrService.requestOtaUpdate(appContext, targetVer);
                writeReply(out, 200, "{\"ok\":true,\"started\":true}");
                return;
            }
            if ("/dyn-sync".equals(path) && "POST".equals(method)) {
                if (isBrowserCrossOrigin(hdrs) || !hasValidToken(hdrs)) { writeReply(out, 403, "{\"error\":\"forbidden\"}"); return; }
                JsonNode root = bodyBytes.length > 0 ? MAPPER.readTree(bodyBytes) : MAPPER.createObjectNode();
                Map<String, List<String>> reqLangs = new LinkedHashMap<>();
                JsonNode langsNode = root.path("langs");
                if (langsNode.isObject()) {
                    Iterator<Map.Entry<String, JsonNode>> it = langsNode.fields();
                    while (it.hasNext()) {
                        Map.Entry<String, JsonNode> fe = it.next();
                        List<String> urls = new ArrayList<>();
                        if (fe.getValue().isArray()) {
                            for (JsonNode uNode : fe.getValue()) {
                                String us = uNode.asText("").trim();
                                if (isSafePublicRepoUrl(us)) urls.add(us);
                            }
                        }
                        if (!urls.isEmpty()) reqLangs.put(fe.getKey(), urls);
                    }
                }
                if ("1".equals(q.get("async"))) {
                    try { workerPool.submit(() -> syncDynamic(reqLangs)); writeReply(out, 200, "{\"ok\":true,\"started\":true}"); }
                    catch (RejectedExecutionException ree) { writeReply(out, 503, "{\"error\":\"busy\"}"); }
                } else {
                    writeReply(out, 200, json(syncDynamic(reqLangs)));
                }
                return;
            }

            if (isBrowserCrossOrigin(hdrs) || !hasValidToken(hdrs)) { writeReply(out, 403, "{\"error\":\"forbidden\"}"); return; }
            Object prov = findProvider(q.containsKey("p") ? q.get("p") : "");
            if (prov == null) { writeReply(out, 404, "{\"error\":\"unknown provider\"}"); return; }
            Entry en = entryOf(prov);
            final long left = deadlineLeft(q);
            if (left < 300) { writeReply(out, 200, "{\"error\":\"expired\"}"); return; }
            try {
                if ("/search".equals(path)) writeReply(out, 200, json(timed(en, Math.min(25000L, left), left < 25000L, () -> search(prov, q.get("q")))));
                else if ("/home".equals(path)) writeReply(out, 200, json(timed(en, Math.min(20000L, left), left < 20000L, () -> home(prov))));
                else if ("/load".equals(path)) writeReply(out, 200, json(timed(en, Math.min(30000L, left), left < 30000L, () -> load(prov, q.get("url")))));
                else if ("/links".equals(path)) writeReply(out, 200, json(links(en, prov, q.get("data"), Math.min(45000L, left))));
                else writeReply(out, 404, "{\"error\":\"not found\"}");
            } catch (RuntimeException re) {
                log("ERR " + path + " " + q.get("p") + ": " + describe(re));
                writeReply(out, 200, "{\"error\":" + json(describe(re)) + "}");
            }
        } catch (Throwable t) {
            writeReply(out, 500, "{\"error\":" + json(String.valueOf(t)) + "}");
        }
    }

    // ---- CloudStream plugin runtime & sync ----
    private static boolean isPluginBackgroundThrowable(Thread t, Throwable e) {
        if (t == null || e == null) return false;
        try {
            if (t == android.os.Looper.getMainLooper().getThread()) return false;
        } catch (Throwable ignored) {}
        for (Throwable cur = e; cur != null; cur = cur.getCause()) {
            if (cur instanceof VirtualMachineError) return false;
        }
        if (e instanceof LinkageError) return true;
        String tn = t.getName() != null ? t.getName() : "";
        if (tn.startsWith("OkHttp") || tn.startsWith("cs-") || tn.startsWith("DefaultDispatcher-worker")) {
            return true;
        }
        for (StackTraceElement ste : e.getStackTrace()) {
            String cn = ste.getClassName();
            if (cn.startsWith("okhttp3.") || cn.startsWith("com.lagradost.cloudstream3.")
                || cn.startsWith("kotlinx.coroutines.")) {
                return true;
            }
        }
        return false;
    }

    private static void installBackgroundCrashGuard() {
        if (!crashGuardInstalled.compareAndSet(false, true)) return;
        final Thread.UncaughtExceptionHandler prev = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler((thread, throwable) -> {
            if (isPluginBackgroundThrowable(thread, throwable)) {
                LogBuffer.add("cs-host", "Isolated plugin background crash on "
                    + (thread != null ? thread.getName() : "?") + ": " + describe(throwable));
                return;
            }
            if (prev != null) prev.uncaughtException(thread, throwable);
        });
    }

    private void warmUp() {
        installBackgroundCrashGuard();
        for (String c : new String[]{
            "com.lagradost.cloudstream3.CloudStreamApp",
            "com.lagradost.cloudstream3.MainAPIKt",
            "com.lagradost.cloudstream3.utils.AppUtils",
            "com.lagradost.cloudstream3.utils.ExtractorApiKt",
            "com.lagradost.cloudstream3.utils.Qualities"
        }) {
            try { Class.forName(c, true, CsHostNativeServer.class.getClassLoader()); }
            catch (Throwable t) { log("warmup " + c + ": " + describe(t)); }
        }
        try {
            Class<?> csApp = Class.forName("com.lagradost.cloudstream3.CloudStreamApp", true, CsHostNativeServer.class.getClassLoader());
            Object comp = csApp.getField("Companion").get(null);
            if (comp != null && appContext != null) {
                Method setCtx = comp.getClass().getDeclaredMethod("access$setContext", comp.getClass(), Context.class);
                setCtx.setAccessible(true);
                setCtx.invoke(null, comp, appContext);
            }
        } catch (Throwable t) {
            log("warmup CloudStreamApp context: " + describe(t));
        }
        configureOkHttpPool();
    }

    private void configureOkHttpPool() {
        if (!okHttpConfigured.compareAndSet(false, true)) return;
        try {
            Class<?> mainAct = Class.forName("com.lagradost.cloudstream3.MainActivityKt");
            Class<?> clientCls = Class.forName("okhttp3.OkHttpClient");
            Class<?> poolCls = Class.forName("okhttp3.ConnectionPool");
            Constructor<?> poolCtor = poolCls.getConstructor(int.class, long.class, TimeUnit.class);
            for (String getter : new String[]{"getApp", "getInsecureApp"}) {
                try {
                    Object req = mainAct.getMethod(getter).invoke(null);
                    if (req == null) continue;
                    Object client = req.getClass().getMethod("getBaseClient").invoke(req);
                    if (client == null) continue;
                    Object builder = client.getClass().getMethod("newBuilder").invoke(client);
                    Object pool = poolCtor.newInstance(8, 30L, TimeUnit.SECONDS);
                    builder.getClass().getMethod("connectionPool", poolCls).invoke(builder, pool);
                    Object nextClient = builder.getClass().getMethod("build").invoke(builder);
                    req.getClass().getMethod("setBaseClient", clientCls).invoke(req, nextClient);
                } catch (Throwable ignored) {}
            }
        } catch (Throwable ignored) {}
    }

    private void evictOkHttpPools() {
        try {
            Class<?> mainAct = Class.forName("com.lagradost.cloudstream3.MainActivityKt");
            for (String getter : new String[]{"getApp", "getInsecureApp"}) {
                try {
                    Object req = mainAct.getMethod(getter).invoke(null);
                    if (req == null) continue;
                    Object client = req.getClass().getMethod("getBaseClient").invoke(req);
                    if (client == null) continue;
                    Object pool = client.getClass().getMethod("connectionPool").invoke(client);
                    if (pool != null) pool.getClass().getMethod("evictAll").invoke(pool);
                } catch (Throwable ignored) {}
            }
        } catch (Throwable ignored) {}
    }

    private static boolean isCoreVodPlugin(JsonNode p, String name) {
        if (p == null || name == null || name.isEmpty()) return false;
        if (p.path("url").asText("").isEmpty() || p.path("status").asInt(1) == 0) return false;
        if (name.matches("(?i).*(porn|xham|spank|hentai|uncut|xnxx|xvideo|torrent|magnet|iptv|live[-_ ]?tv|canli[-_ ]?tv|pluto[-_ ]?tv|radio|manga|novel|comic|audiobook|podcast|sports?live|spor(paketi|ts)|trgoals|betmatik|catcast|ardaspor|papazsports|mahsunsports|beyazelma|ailetv|mrc-live|newtvlive).*")) return false;
        JsonNode tv = p.path("tvTypes");
        if (tv.isArray() && tv.size() > 0) {
            boolean hasVod = false;
            for (JsonNode t : tv) {
                String v = t.asText("");
                if (v.equalsIgnoreCase("NSFW")) return false;
                if (v.equalsIgnoreCase("Movie") || v.equalsIgnoreCase("TvSeries") || v.equalsIgnoreCase("Anime") || v.equalsIgnoreCase("AnimeMovie") || v.equalsIgnoreCase("OVA") || v.equalsIgnoreCase("Cartoon") || v.equalsIgnoreCase("AsianDrama") || v.equalsIgnoreCase("Documentary")) hasVod = true;
            }
            if (!hasVod) return false;
        }
        return true;
    }

    private static boolean isDynVodPlugin(JsonNode p, String name) {
        if (name == null || name.isEmpty()) return false;
        if (p.path("status").asInt(1) == 0 || p.path("url").asText("").isEmpty()) return false;
        if (name.matches("(?i).*(porn|xham|spank|hentai|uncut|xnxx|xvideo|torrent|magnet|iptv|live[-_ ]?tv|radio|manga|novel|comic|audiobook|podcast).*")) return false;
        JsonNode tv = p.path("tvTypes");
        if (tv.isArray() && tv.size() > 0) {
            boolean hasVod = false;
            for (JsonNode t : tv) {
                String v = t.asText("");
                if (v.equalsIgnoreCase("NSFW")) return false;
                if (v.equalsIgnoreCase("Movie") || v.equalsIgnoreCase("TvSeries") || v.equalsIgnoreCase("Anime") || v.equalsIgnoreCase("AnimeMovie") || v.equalsIgnoreCase("OVA") || v.equalsIgnoreCase("Cartoon") || v.equalsIgnoreCase("AsianDrama") || v.equalsIgnoreCase("Documentary")) hasVod = true;
            }
            if (!hasVod) return false;
        }
        return true;
    }

    private Set<String> loadHiddenCs3Names() {
        Set<String> out = new HashSet<>();
        String skip = System.getenv("BB_SKIP_HIDDEN");
        if (skip == null || !"1".equals(skip.trim())) return out;
        try {
            String envPath = System.getenv("BB_TRHUB_SETTINGS");
            File sf = (envPath != null && !envPath.trim().isEmpty())
                ? new File(envPath.trim())
                : new File(new File(appRootDir, "trhub"), "settings.json");
            if (!sf.isFile() || !sf.canRead()) return out;
            JsonNode root = MAPPER.readTree(readFileUtf8(sf));
            JsonNode arr = root.path("hidden");
            if (!arr.isArray()) return out;
            for (JsonNode n : arr) {
                if (!n.isTextual()) continue;
                String raw = n.asText("").trim();
                if (raw.isEmpty()) continue;
                int idx = raw.indexOf("::");
                if (idx < 0) {
                    out.add(raw.toLowerCase(Locale.ROOT));
                } else {
                    String scope = raw.substring(0, idx).trim().toLowerCase(Locale.ROOT);
                    if ("cs3".equals(scope)) {
                        String target = raw.substring(idx + 2).trim().toLowerCase(Locale.ROOT);
                        if (!target.isEmpty()) out.add(target);
                    }
                }
            }
        } catch (Throwable ignored) {}
        return out;
    }

    private static String normBaseLang(String raw) {
        String s = raw == null ? "" : raw.trim().toLowerCase(Locale.ROOT).replace('_', '-');
        if (s.isEmpty() || s.equals("none") || s.equals("multi") || s.equals("all")) return "";
        if (s.equals("mx") || s.equals("lat") || s.equals("la") || s.equals("latam") || s.startsWith("es-")) return "es";
        if (s.equals("br") || s.startsWith("pt-")) return "pt";
        if (s.equals("cn") || s.equals("tw") || s.equals("hk") || s.equals("yue") || s.startsWith("zh-")) return "zh";
        if (s.equals("gb") || s.equals("uk") || s.equals("us") || s.startsWith("en-")) return "en";
        if (s.equals("jp")) return "ja";
        if (s.equals("kr")) return "ko";
        if (s.equals("ua")) return "uk";
        if (s.equals("gr")) return "el";
        if (s.equals("cz")) return "cs";
        if (s.equals("dk")) return "da";
        if (s.equals("se")) return "sv";
        if (s.equals("nb") || s.equals("nn")) return "no";
        if (s.equals("ir")) return "fa";
        if (s.equals("vn")) return "vi";
        if (s.equals("ph")) return "tl";
        int dash = s.indexOf('-');
        return dash > 0 ? s.substring(0, dash) : s;
    }

    private static boolean langMatchesDyn(String pluginLang, String targetLang, int repoSize) {
        String wb = normBaseLang(targetLang);
        if (wb.isEmpty()) return false;
        String pb = normBaseLang(pluginLang);
        if (!pb.isEmpty()) return pb.equals(wb);
        return repoSize > 0 && repoSize <= 20;
    }

    private synchronized void sync() {
        try {
            warmUp();
            cacheDir.mkdirs();
            long nowMs = System.currentTimeMillis();
            failedKeys.entrySet().removeIf(fe -> (nowMs - fe.getValue()) >= FAILED_KEY_TTL_MS);
            List<JsonNode> list = fetchPlugins();
            Set<String> hidden = loadHiddenCs3Names();
            Set<String> unrestricted = loadUnrestrictedRepos();
            Set<String> seen = new HashSet<>();
            int loaded = 0, failed = 0, skipped = 0;
            for (JsonNode p : list) {
                String name = p.path("internalName").asText("");
                String dispName = p.path("name").asText("").trim();
                String url = p.path("url").asText("");
                int status = p.path("status").asInt(1);
                String repoUrl = p.path("_repoUrl").asText("").trim();
                boolean isUnrestricted = !repoUrl.isEmpty() && unrestricted.contains(repoUrl);
                if (isUnrestricted) {
                    if (name.isEmpty() || url.isEmpty() || status == 0) { skipped++; continue; }
                } else {
                    if (!isCoreVodPlugin(p, name)) { skipped++; continue; }
                }
                if (hidden.contains(name.toLowerCase(Locale.ROOT)) || (!dispName.isEmpty() && hidden.contains(dispName.toLowerCase(Locale.ROOT)))) {
                    skipped++;
                    continue;
                }
                seen.add(name);
                String hash = p.path("fileHash").asText("");
                String ver = p.path("version").asText("");
                String cleanHash = hash.replace("sha256-", "");
                String suffix = cleanHash.isEmpty() ? ver : cleanHash.substring(0, Math.min(10, cleanHash.length()));
                String key = (name + "-" + suffix).replaceAll("[^A-Za-z0-9._-]", "_");
                Entry old = reg.get(name);
                if (old != null && old.key.equals(key) && old.error == null) {
                    old.status = status; old.scope = "core"; old.repoUrl = repoUrl; old.customCatalog = isUnrestricted; skipped++; continue;
                }
                Long failAt = failedKeys.get(key);
                if (failAt != null && (nowMs - failAt) < FAILED_KEY_TTL_MS) { skipped++; continue; }
                try {
                    loadPlugin(p, name, key, hash, url, status, old, "core", repoUrl, null);
                    Entry loadedEn = reg.get(name);
                    if (loadedEn != null) loadedEn.customCatalog = isUnrestricted;
                    failedKeys.remove(key);
                    loaded++;
                } catch (Throwable t) {
                    failed++;
                    failedKeys.put(key, System.currentTimeMillis());
                    if (old == null || old.error != null) {
                        Entry err = new Entry(); err.name = name; err.key = key; err.status = status; err.scope = "core"; err.error = t.toString();
                        reg.put(name, err);
                    }
                    log("plugin " + name + " FAILED: " + t.getMessage());
                }
            }
            for (String n : new ArrayList<>(reg.keySet())) {
                Entry cur = reg.get(n);
                if (cur != null && "core".equals(cur.scope) && !seen.contains(n)) removeProviders(reg.remove(n));
            }
            if (loaded > 0) { evictOkHttpPools(); System.gc(); }
            lastSync = System.currentTimeMillis();
            lastSyncNote = "loaded=" + loaded + " failed=" + failed + " skipped=" + skipped + " total=" + reg.size();
            log("sync: " + lastSyncNote);
        } catch (Throwable t) {
            lastSyncNote = "sync error: " + t;
            log(lastSyncNote);
        }
    }

    private List<JsonNode> fetchRepoPluginList(String repoUrl) {
        List<JsonNode> out = new ArrayList<>();
        try {
            JsonNode root = MAPPER.readTree(httpGetString(repoUrl));
            List<JsonNode> lists = new ArrayList<>();
            if (root.isArray()) lists.add(root);
            else for (JsonNode pl : root.path("pluginLists")) {
                try { lists.add(MAPPER.readTree(httpGetString(pl.asText().replace("%s", "")))); }
                catch (Throwable t) { log("dyn pluginList failed " + pl + ": " + t.getMessage()); }
            }
            Set<String> seen = new HashSet<>();
            for (JsonNode l : lists) {
                for (JsonNode p : l) {
                    String nm = p.path("internalName").asText("").trim();
                    if (!nm.isEmpty() && seen.add(nm)) out.add(p);
                }
            }
        } catch (Throwable t) { log("dyn repo failed " + repoUrl + ": " + t.getMessage()); }
        return out;
    }

    private Map<String, Object> syncDynamic(Map<String, List<String>> langRepos) {
        synchronized (dynSyncLock) {
            Map<String, Object> res = new LinkedHashMap<>();
            try {
                warmUp();
                cacheDir.mkdirs();
                dynRepos.clear();
                if (langRepos != null) {
                    for (Map.Entry<String, List<String>> me : langRepos.entrySet()) {
                        if (me.getKey() != null && !me.getKey().trim().isEmpty() && me.getValue() != null && !me.getValue().isEmpty()) {
                            dynRepos.put(me.getKey().trim().toLowerCase(Locale.ROOT), new ArrayList<>(me.getValue()));
                        }
                    }
                }
                boolean is32 = android.os.Build.SUPPORTED_64_BIT_ABIS == null || android.os.Build.SUPPORTED_64_BIT_ABIS.length == 0;
                int maxPerLang = is32 ? 6 : 10;
                int maxTotal = is32 ? 20 : 32;
                Map<String, List<JsonNode>> fetchedCache = new HashMap<>();
                Map<String, JsonNode> desiredNode = new LinkedHashMap<>();
                Map<String, String> desiredRepo = new HashMap<>();
                Map<String, Set<String>> desiredLangs = new HashMap<>();
                Map<String, Integer> byLangCount = new LinkedHashMap<>();
                for (Map.Entry<String, List<String>> me : dynRepos.entrySet()) {
                    String lang = me.getKey();
                    int langCount = 0;
                    for (String repoUrl : me.getValue()) {
                        if (langCount >= maxPerLang || desiredNode.size() >= maxTotal) break;
                        List<JsonNode> list = fetchedCache.computeIfAbsent(repoUrl, this::fetchRepoPluginList);
                        int repoSize = list.size();
                        for (JsonNode p : list) {
                            if (langCount >= maxPerLang || desiredNode.size() >= maxTotal) break;
                            String name = p.path("internalName").asText("").trim();
                            if (!isDynVodPlugin(p, name)) continue;
                            if (!langMatchesDyn(p.path("language").asText(""), lang, repoSize)) continue;
                            Entry existingCore = reg.get(name);
                            if (existingCore != null && "core".equals(existingCore.scope)) continue;
                            if (!desiredNode.containsKey(name)) {
                                desiredNode.put(name, p);
                                desiredRepo.put(name, repoUrl);
                                desiredLangs.put(name, new LinkedHashSet<>());
                            }
                            if (desiredLangs.get(name).add(lang)) langCount++;
                        }
                    }
                    byLangCount.put(lang, langCount);
                }
                int unloaded = 0;
                for (String n : new ArrayList<>(reg.keySet())) {
                    Entry cur = reg.get(n);
                    if (cur != null && "dyn".equals(cur.scope) && !desiredNode.containsKey(n)) {
                        removeProviders(reg.remove(n));
                        unloaded++;
                    }
                }
                int loaded = 0, reused = 0, failed = 0;
                for (Map.Entry<String, JsonNode> de : desiredNode.entrySet()) {
                    String name = de.getKey();
                    JsonNode p = de.getValue();
                    int status = p.path("status").asInt(1);
                    String hash = p.path("fileHash").asText("");
                    String url = p.path("url").asText("");
                    String cleanHash = hash.replace("sha256-", "").trim();
                    String verTag = cleanHash.isEmpty() ? p.path("version").asText("").trim() : cleanHash.substring(0, Math.min(10, cleanHash.length()));
                    String key = (name + "-" + verTag).replaceAll("[^A-Za-z0-9._-]", "_");
                    Entry old = reg.get(name);
                    Set<String> dLangs = desiredLangs.get(name);
                    String rUrl = desiredRepo.getOrDefault(name, "");
                    if (old != null && old.key.equals(key) && old.error == null) {
                        old.status = status; old.repoUrl = rUrl; old.dynLangs.clear();
                        if (dLangs != null) old.dynLangs.addAll(dLangs);
                        reused++;
                        continue;
                    }
                    try { loadPlugin(p, name, key, hash, url, status, old, "dyn", rUrl, dLangs); loaded++; }
                    catch (Throwable t) { failed++; log("dyn plugin " + name + " FAILED: " + t.getMessage()); }
                }
                int activeDyn = 0;
                for (Entry e : reg.values()) if ("dyn".equals(e.scope) && e.error == null) activeDyn++;
                if (loaded > 0 || unloaded > 0) { evictOkHttpPools(); System.gc(); }
                lastDynSync = System.currentTimeMillis();
                lastDynSyncNote = "loaded=" + loaded + " reused=" + reused + " unloaded=" + unloaded + " failed=" + failed + " activeDyn=" + activeDyn;
                log("dyn-sync: " + lastDynSyncNote);
                res.put("ok", true); res.put("loaded", loaded); res.put("reused", reused);
                res.put("unloaded", unloaded); res.put("failed", failed); res.put("activeDyn", activeDyn);
                res.put("byLang", byLangCount);
            } catch (Throwable t) {
                lastDynSyncNote = "error: " + t;
                log("dyn-sync error: " + t);
                res.put("ok", false); res.put("error", String.valueOf(t));
            }
            return res;
        }
    }

    private Set<String> loadUnrestrictedRepos() {
        Set<String> out = new HashSet<>();
        try {
            File uf = new File(new File(appRootDir, "cs-host"), "unrestricted-repos.txt");
            if (uf.exists() && uf.canRead()) {
                for (String l : readFileUtf8(uf).split("\r?\n")) {
                    l = l.trim();
                    if (!l.isEmpty() && !l.startsWith("#")) out.add(l);
                }
            }
        } catch (Throwable ignored) {}
        return out;
    }

    private List<JsonNode> fetchPlugins() throws Exception {
        List<String> urls = new ArrayList<>();
        if (reposFile.exists() && reposFile.canRead()) {
            String raw = readFileUtf8(reposFile);
            for (String l : raw.split("\r?\n")) {
                l = l.trim();
                if (!l.isEmpty() && !l.startsWith("#")) urls.add(l);
            }
        }
        if (urls.isEmpty()) {
            urls.add("https://raw.githubusercontent.com/F0Rextasy/bigbullapp-cs/builds/plugins.json");
        }
        Set<String> prio = loadUnrestrictedRepos();
        if (!prio.isEmpty()) {
            List<String> ordered = new ArrayList<>();
            for (String u : urls) if (prio.contains(u)) ordered.add(u);
            for (String u : urls) if (!prio.contains(u)) ordered.add(u);
            urls = ordered;
        }
        List<JsonNode> merged = new ArrayList<>();
        Set<String> seenNames = new HashSet<>();
        for (String u : urls) {
            try {
                JsonNode root = MAPPER.readTree(httpGetString(u));
                List<JsonNode> lists = new ArrayList<>();
                if (root.isArray()) lists.add(root);
                else for (JsonNode pl : root.path("pluginLists")) {
                    try { lists.add(MAPPER.readTree(httpGetString(pl.asText().replace("%s", "")))); }
                    catch (Throwable t) { log("pluginList failed " + pl + ": " + t.getMessage()); }
                }
                for (JsonNode l : lists) for (JsonNode p : l) {
                    if (p instanceof ObjectNode && !((ObjectNode) p).has("_repoUrl")) {
                        ((ObjectNode) p).put("_repoUrl", u);
                    }
                    if (seenNames.add(p.path("internalName").asText())) merged.add(p);
                }
            } catch (Throwable t) { log("repo failed " + u + ": " + t.getMessage()); }
        }
        return merged;
    }

    private void loadPlugin(JsonNode p, String name, String key, String hash, String url, int status, Entry old, String scope, String repoUrl, Set<String> dynLangs) throws Exception {
        String safeKey = key.replace("..", "_").replaceAll("[^A-Za-z0-9._-]", "_").replaceAll("^\\.+", "");
        if (safeKey.isEmpty()) safeKey = "plugin";
        File cacheRoot = cacheDir.getCanonicalFile();
        File cs3 = new File(cacheRoot, safeKey + ".cs3").getCanonicalFile();
        if (!cs3.getPath().startsWith(cacheRoot.getPath() + File.separator)) {
            throw new IOException("unsafe plugin cache key");
        }
        if (!cs3.exists() || cs3.length() == 0) {
            byte[] data = httpGetBytes(url);
            String want = hash.replace("sha256-", "").toLowerCase(Locale.ROOT);
            String got = hex(MessageDigest.getInstance("SHA-256").digest(data));
            if (!want.isEmpty() && !want.equals(got)) {
                throw new IOException("hash mismatch");
            }
            File tmpCs3 = new File(cacheRoot, safeKey + ".cs3.tmp." + Thread.currentThread().getId());
            try {
                try (FileOutputStream fos = new FileOutputStream(tmpCs3)) { fos.write(data); }
                if (cs3.exists()) cs3.delete();
                if (!tmpCs3.renameTo(cs3)) {
                    throw new IOException("failed to persist plugin cache file");
                }
            } finally {
                if (tmpCs3.exists()) tmpCs3.delete();
            }
        }
        String pluginClass;
        byte[] dexBytes;
        try (ZipFile z = new ZipFile(cs3)) {
            ZipEntry mfEntry = z.getEntry("manifest.json");
            ZipEntry dexEntry = z.getEntry("classes.dex");
            if (mfEntry == null || dexEntry == null) throw new IOException("invalid cs3 archive");
            try (InputStream mis = z.getInputStream(mfEntry)) {
                pluginClass = MAPPER.readTree(mis).path("pluginClassName").asText();
            }
            try (InputStream dis = z.getInputStream(dexEntry)) {
                dexBytes = readAllBytes(dis, 32 * 1024 * 1024);
            }
        }
        Entry e = new Entry();
        e.name = name; e.key = key; e.status = status; e.version = p.path("version").asText();
        e.lang = p.path("language").asText(""); e.url = url; e.scope = scope != null ? scope : "core";
        e.repoUrl = repoUrl != null ? repoUrl : "";
        if (dynLangs != null) e.dynLangs.addAll(dynLangs);
        for (JsonNode t : p.path("tvTypes")) e.tvTypes.add(t.asText());

        synchronized (loadLock) {
            ClassLoader parentCl = CsHostNativeServer.class.getClassLoader();
            ClassLoader cl;
            if (Build.VERSION.SDK_INT >= 26) {
                cl = Api26DexLoader.load(dexBytes, parentCl);
            } else {
                File odexDir = new File(appContext.getCodeCacheDir(), "cs-odex");
                odexDir.mkdirs();
                cl = new DexClassLoader(cs3.getAbsolutePath(), odexDir.getAbsolutePath(), null, parentCl);
            }
            Class<?> pc = cl.loadClass(pluginClass);
            Object plugin = pc.getDeclaredConstructor().newInstance();
            List<Object> all = allProviders();
            int before = all.size();
            try {
                boolean did = false;
                for (Method m : pc.getMethods()) {
                    if (m.getName().equals("load") && m.getParameterTypes().length == 1) {
                        m.invoke(plugin, appContext);
                        did = true;
                        break;
                    }
                }
                if (!did) pc.getMethod("load").invoke(plugin);
                all = allProviders();
                e.providers = new ArrayList<>(all.subList(before, all.size()));
                e.loader = cl;
                if (old != null) removeProvidersLocked(old);
                reg.put(name, e);
            } catch (Throwable t) {
                try {
                    List<Object> after = allProviders();
                    if (after.size() > before) {
                        after.subList(before, after.size()).clear();
                    }
                } catch (Throwable ignored) {}
                throw t;
            }
        }
        log("plugin " + name + " v" + e.version + " -> " + e.providers.size() + " provider(s)");
    }

    @SuppressWarnings("unchecked")
    private static List<Object> allProviders() throws Exception {
        Class<?> holder = Class.forName("com.lagradost.cloudstream3.APIHolder");
        return (List<Object>) holder.getMethod("getAllProviders").invoke(holder.getField("INSTANCE").get(null));
    }

    private void removeProviders(Entry e) {
        synchronized (loadLock) {
            removeProvidersLocked(e);
        }
    }

    private static void removeProvidersLocked(Entry e) {
        if (e == null) return;
        try { allProviders().removeAll(e.providers); } catch (Throwable ignored) {}
        e.loader = null;
    }

    // ---- HTTP download with strict SSRF guard ----
    private static boolean isSafePublicAddress(InetAddress ia) {
        if (ia == null) return false;
        if (ia.isAnyLocalAddress() || ia.isLoopbackAddress() || ia.isLinkLocalAddress() || ia.isSiteLocalAddress() || ia.isMulticastAddress()) return false;
        byte[] b = ia.getAddress();
        if (b.length == 4) {
            int a = b[0] & 0xFF, b1 = b[1] & 0xFF, c = b[2] & 0xFF;
            if (a == 0 || a == 10 || a == 127
                || (a == 100 && b1 >= 64 && b1 <= 127)
                || (a == 169 && b1 == 254)
                || (a == 172 && b1 >= 16 && b1 <= 31)
                || (a == 192 && b1 == 0 && (c == 0 || c == 2))
                || (a == 192 && b1 == 168)
                || (a == 198 && (b1 == 18 || b1 == 19))
                || (a == 198 && b1 == 51 && c == 100)
                || (a == 203 && b1 == 0 && c == 113)
                || a >= 224) return false;
            return true;
        } else if (b.length == 16) {
            int f0 = b[0] & 0xFF;
            int f1 = b[1] & 0xFF;
            // ULA fc00::/7
            if ((f0 & 0xFE) == 0xFC) return false;
            // 6to4 2002::/16
            if (f0 == 0x20 && f1 == 0x02) return false;
            // Teredo 2001:0::/32
            if (f0 == 0x20 && f1 == 0x01 && (b[2] & 0xFF) == 0x00 && (b[3] & 0xFF) == 0x00) return false;
            // Discard 100::/64
            if (f0 == 0x01 && f1 == 0x00 && b[2] == 0 && b[3] == 0 && b[4] == 0 && b[5] == 0 && b[6] == 0 && b[7] == 0) return false;
            // NAT64 local-use 64:ff9b:1::/48
            if (f0 == 0x00 && f1 == 0x64 && (b[2] & 0xFF) == 0xFF && (b[3] & 0xFF) == 0x9B && (b[4] & 0xFF) == 0x00 && (b[5] & 0xFF) == 0x01) return false;
            // NAT64 well-known 64:ff9b::/96
            if (f0 == 0x00 && f1 == 0x64 && (b[2] & 0xFF) == 0xFF && (b[3] & 0xFF) == 0x9B
                && b[4] == 0 && b[5] == 0 && b[6] == 0 && b[7] == 0 && b[8] == 0 && b[9] == 0 && b[10] == 0 && b[11] == 0) return false;
            boolean zero0to7 = b[0] == 0 && b[1] == 0 && b[2] == 0 && b[3] == 0 && b[4] == 0 && b[5] == 0 && b[6] == 0 && b[7] == 0;
            if (zero0to7) {
                // ::/96 (including ::127.0.0.1)
                if (b[8] == 0 && b[9] == 0 && b[10] == 0 && b[11] == 0) return false;
                // IPv4-mapped ::ffff:0:0/96
                if (b[8] == 0 && b[9] == 0 && (b[10] & 0xFF) == 0xFF && (b[11] & 0xFF) == 0xFF) return false;
                // SIIT ::ffff:0:0:0/96
                if ((b[8] & 0xFF) == 0xFF && (b[9] & 0xFF) == 0xFF && b[10] == 0 && b[11] == 0) return false;
            }
            return true;
        }
        return false;
    }

    private static InetAddress resolveSafePublicAddress(URI u) throws IOException {
        if (u == null) throw new IOException("invalid URL");
        String sch = u.getScheme();
        if (sch == null || !sch.equalsIgnoreCase("https")) {
            throw new IOException("HTTPS required: " + sch);
        }
        String host = u.getHost();
        if (host == null || host.trim().isEmpty()) throw new IOException("missing host");
        String lh = host.toLowerCase(Locale.ROOT).replaceAll("\\.+$", "");
        if (lh.isEmpty() || lh.equals("localhost") || lh.endsWith(".localhost") || lh.endsWith(".local") || lh.endsWith(".internal") || lh.equals("metadata.google.internal") || lh.equals("metadata")) {
            throw new IOException("forbidden host: " + host);
        }
        InetAddress[] addrs = InetAddress.getAllByName(host);
        if (addrs == null || addrs.length == 0) throw new IOException("unresolved host: " + host);
        for (InetAddress ia : addrs) {
            if (!isSafePublicAddress(ia)) throw new IOException("forbidden address for host: " + host);
        }
        return addrs[0];
    }

    private static boolean isSafePublicRepoUrl(String raw) {
        try {
            URI u = URI.create(raw.trim().replace(" ", "%20"));
            resolveSafePublicAddress(u);
            return true;
        } catch (Throwable t) { return false; }
    }

    private static String httpGetString(String url) throws Exception {
        return new String(httpGetBytes(url), StandardCharsets.UTF_8);
    }

    private static SSLSocketFactory createPinnedSslSocketFactory(final InetAddress pinnedAddr, final int connectTimeoutMs) {
        final SSLSocketFactory base = (SSLSocketFactory) SSLSocketFactory.getDefault();
        return new SSLSocketFactory() {
            @Override public String[] getDefaultCipherSuites() { return base.getDefaultCipherSuites(); }
            @Override public String[] getSupportedCipherSuites() { return base.getSupportedCipherSuites(); }
            @Override public Socket createSocket(Socket s, String host, int port, boolean autoClose) throws IOException {
                return base.createSocket(s, host, port, autoClose);
            }
            @Override public Socket createSocket(String host, int port) throws IOException {
                Socket raw = new Socket();
                try {
                    raw.connect(new InetSocketAddress(pinnedAddr, port), connectTimeoutMs);
                    return base.createSocket(raw, host, port, true);
                } catch (IOException | RuntimeException ex) {
                    try { raw.close(); } catch (Throwable ignored) {}
                    throw ex;
                }
            }
            @Override public Socket createSocket(String host, int port, InetAddress localHost, int localPort) throws IOException {
                Socket raw = new Socket();
                try {
                    raw.bind(new InetSocketAddress(localHost, localPort));
                    raw.connect(new InetSocketAddress(pinnedAddr, port), connectTimeoutMs);
                    return base.createSocket(raw, host, port, true);
                } catch (IOException | RuntimeException ex) {
                    try { raw.close(); } catch (Throwable ignored) {}
                    throw ex;
                }
            }
            @Override public Socket createSocket(InetAddress host, int port) throws IOException {
                Socket raw = new Socket();
                try {
                    raw.connect(new InetSocketAddress(pinnedAddr, port), connectTimeoutMs);
                    return base.createSocket(raw, host.getHostName(), port, true);
                } catch (IOException | RuntimeException ex) {
                    try { raw.close(); } catch (Throwable ignored) {}
                    throw ex;
                }
            }
            @Override public Socket createSocket(InetAddress address, int port, InetAddress localAddress, int localPort) throws IOException {
                Socket raw = new Socket();
                try {
                    raw.bind(new InetSocketAddress(localAddress, localPort));
                    raw.connect(new InetSocketAddress(pinnedAddr, port), connectTimeoutMs);
                    return base.createSocket(raw, address.getHostName(), port, true);
                } catch (IOException | RuntimeException ex) {
                    try { raw.close(); } catch (Throwable ignored) {}
                    throw ex;
                }
            }
        };
    }

    private static byte[] httpGetBytes(String url) throws Exception {
        String cur = url.trim().replace(" ", "%20");
        for (int hop = 0; hop <= 5; hop++) {
            URI uri = URI.create(cur);
            InetAddress pinnedAddr = resolveSafePublicAddress(uri);
            boolean isHttps = "https".equalsIgnoreCase(uri.getScheme());
            HttpURLConnection conn;
            if (isHttps) {
                HttpsURLConnection httpsConn = (HttpsURLConnection) new URL(cur).openConnection();
                httpsConn.setSSLSocketFactory(createPinnedSslSocketFactory(pinnedAddr, 15000));
                conn = httpsConn;
            } else {
                String ipHost = pinnedAddr instanceof Inet6Address ? "[" + pinnedAddr.getHostAddress() + "]" : pinnedAddr.getHostAddress();
                int p = uri.getPort();
                String rawPath = uri.getRawPath();
                if (rawPath == null || rawPath.isEmpty()) rawPath = "/";
                String rawQuery = uri.getRawQuery();
                String pinnedUrl = "http://" + ipHost + (p > 0 ? ":" + p : "") + rawPath + (rawQuery != null ? "?" + rawQuery : "");
                conn = (HttpURLConnection) new URL(pinnedUrl).openConnection();
                String hostHdr = uri.getHost() + (p > 0 && p != 80 ? ":" + p : "");
                conn.setRequestProperty("Host", hostHdr);
            }
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(15000);
            conn.setReadTimeout(45000);
            conn.setRequestProperty("User-Agent", "bb-host-android");
            try {
                int sc = conn.getResponseCode();
                if (sc == 301 || sc == 302 || sc == 303 || sc == 307 || sc == 308) {
                    String loc = conn.getHeaderField("Location");
                    if (loc == null || loc.trim().isEmpty()) throw new IOException("empty redirect");
                    URI nextUri = uri.resolve(loc.trim().replace(" ", "%20"));
                    if (!"https".equalsIgnoreCase(nextUri.getScheme())) throw new IOException("HTTPS downgrade blocked: " + nextUri);
                    cur = nextUri.toString();
                    if (!isSafePublicRepoUrl(cur)) throw new IOException("forbidden redirect URL: " + cur);
                    continue;
                }
                if (sc != 200) throw new IOException("HTTP " + sc + " " + cur);
                try (InputStream is = conn.getInputStream()) {
                    return readAllBytes(is, 24 * 1024 * 1024);
                }
            } finally {
                conn.disconnect();
            }
        }
        throw new IOException("too many redirects");
    }

    private static byte[] readAllBytes(InputStream is, int maxBytes) throws IOException {
        ByteArrayOutputStream bos = new ByteArrayOutputStream(8192);
        byte[] buf = new byte[8192];
        int n;
        while ((n = is.read(buf)) != -1) {
            if (bos.size() + n > maxBytes) throw new IOException("response too large");
            bos.write(buf, 0, n);
        }
        return bos.toByteArray();
    }

    private static String readFileUtf8(File f) throws IOException {
        try (FileInputStream fis = new FileInputStream(f)) {
            return new String(readAllBytes(fis, 1024 * 1024), StandardCharsets.UTF_8);
        }
    }

    private static String hex(byte[] b) {
        StringBuilder s = new StringBuilder(b.length * 2);
        for (byte x : b) s.append(String.format("%02x", x));
        return s.toString();
    }

    // ---- provider invocation ----
    private Object findProvider(String name) {
        for (Entry e : reg.values()) {
            for (Object p : e.providers) {
                try {
                    if (name.equalsIgnoreCase(String.valueOf(p.getClass().getMethod("getName").invoke(p)))) return p;
                } catch (Throwable ignored) {}
            }
        }
        return null;
    }

    private Entry entryOf(Object prov) {
        for (Entry e : reg.values()) if (e.providers.contains(prov)) return e;
        return null;
    }

    @SuppressWarnings({"rawtypes", "unchecked"})
    private static Object blocking(java.util.function.Function<Object, Object> f) throws Exception {
        return BuildersKt.runBlocking(EmptyCoroutineContext.INSTANCE, (kotlin.jvm.functions.Function2) (scope, cont) -> f.apply(cont));
    }

    private static Object invoke(Method m, Object target, Object... args) {
        try { return m.invoke(target, args); }
        catch (InvocationTargetException e) { throw new RuntimeException(e.getCause()); }
        catch (Exception e) { throw new RuntimeException(e); }
    }

    private static Object search(Object prov, String q) throws Exception {
        Method two = null, three = null;
        Class<?> mainApi = Class.forName("com.lagradost.cloudstream3.MainAPI");
        for (Method m : prov.getClass().getMethods()) {
            if (m.getName().equals("search")) {
                boolean own = m.getDeclaringClass() != mainApi;
                int pc = m.getParameterTypes().length;
                if (pc == 2 && (two == null || own)) two = m;
                else if (pc == 3 && (three == null || own)) three = m;
            }
        }
        boolean twoOwn = two != null && two.getDeclaringClass() != mainApi;
        final Method a = twoOwn || three == null ? two : null, b = three;
        if (a == null && b == null) {
            throw new NoSuchMethodException("search method not found on " + prov.getClass().getName());
        }
        return blocking(c -> a != null ? invoke(a, prov, q, c) : invoke(b, prov, q, 1, c));
    }

    private static Object load(Object prov, String url) throws Exception {
        Method m = null;
        for (Method x : prov.getClass().getMethods()) {
            if (x.getName().equals("load") && x.getParameterTypes().length == 2 && x.getParameterTypes()[0] == String.class) m = x;
        }
        final Method mm = m;
        if (mm == null) {
            throw new NoSuchMethodException("load method not found on " + prov.getClass().getName());
        }
        return blocking(c -> invoke(mm, prov, url, c));
    }

    private static Object home(Object prov) throws Exception {
        Method mp = null;
        for (Method x : prov.getClass().getMethods()) {
            if (x.getName().equals("getMainPage") && x.getParameterTypes().length == 3) { mp = x; break; }
        }
        if (mp == null) return Collections.emptyList();
        Method getList = null;
        for (Method x : prov.getClass().getMethods()) {
            if (x.getName().equals("getMainPage") && x.getParameterTypes().length == 0) { getList = x; break; }
        }
        Object firstReq = null;
        if (getList != null) {
            Object listObj = getList.invoke(prov);
            if (listObj instanceof List && !((List<?>) listObj).isEmpty()) {
                Object item = ((List<?>) listObj).get(0);
                String reqData = ""; String reqName = "";
                try { reqData = String.valueOf(item.getClass().getMethod("getData").invoke(item)); } catch (Throwable ignored) {}
                try { reqName = String.valueOf(item.getClass().getMethod("getName").invoke(item)); } catch (Throwable ignored) {}
                Class<?> reqCls = mp.getParameterTypes()[1];
                for (Constructor<?> ctor : reqCls.getConstructors()) {
                    Class<?>[] pt = ctor.getParameterTypes();
                    if (pt.length == 3 && pt[0] == String.class && pt[1] == String.class && pt[2] == boolean.class) {
                        firstReq = ctor.newInstance(reqData, reqName, false);
                        break;
                    }
                }
            }
        }
        if (firstReq == null) return Collections.emptyList();
        final Method mm = mp; final Object reqArg = firstReq;
        return blocking(c -> invoke(mm, prov, 1, reqArg, c));
    }

    @SuppressWarnings({"rawtypes", "unchecked"})
    private Map<String, Object> links(Entry e, Object prov, String data) throws Exception {
        return links(e, prov, data, 45000L);
    }

    @SuppressWarnings({"rawtypes", "unchecked"})
    private Map<String, Object> links(Entry e, Object prov, String data, long waitMs) throws Exception {
        List<Object> links = Collections.synchronizedList(new ArrayList<>());
        List<Object> subs = Collections.synchronizedList(new ArrayList<>());
        Method m = null;
        for (Method x : prov.getClass().getMethods()) {
            if (x.getName().equals("loadLinks") && x.getParameterTypes().length == 5) m = x;
        }
        final Method mm = m;
        if (mm == null) {
            throw new NoSuchMethodException("loadLinks method not found on " + prov.getClass().getName());
        }
        kotlin.jvm.functions.Function1 onSub = s -> { subs.add(s); return kotlin.Unit.INSTANCE; };
        kotlin.jvm.functions.Function1 onLink = l -> { links.add(l); return kotlin.Unit.INSTANCE; };
        Future<Object> f = workerPool.submit(() -> blocking(c -> invoke(mm, prov, data, false, onSub, onLink, c)));
        try { f.get(Math.max(1L, Math.min(45000L, waitMs)), TimeUnit.MILLISECONDS); }
        catch (TimeoutException te) { f.cancel(true); }
        catch (ExecutionException ee) {
            if (links.isEmpty()) {
                if (e != null) e.fail.incrementAndGet();
                Throwable c2 = ee.getCause();
                throw new RuntimeException(c2 == null ? ee : c2);
            }
        }
        if (e != null) e.ok.incrementAndGet();
        List<Object> linksSnap;
        synchronized (links) {
            linksSnap = new ArrayList<>(links);
        }
        List<Object> subsSnap;
        synchronized (subs) {
            subsSnap = new ArrayList<>(subs);
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("links", linksSnap);
        out.put("subs", subsSnap);
        return out;
    }

    private Object timed(Entry e, long ms, Callable<Object> c) throws Exception {
        return timed(e, ms, false, c);
    }

    // cut=true: sure istemcinin son tarihi (dl) yuzunden kisaldi; zaman asimi saglayici hatasi sayilmaz
    private Object timed(Entry e, long ms, boolean cut, Callable<Object> c) throws Exception {
        Future<Object> f = workerPool.submit(c);
        try {
            Object r = f.get(Math.max(1L, ms), TimeUnit.MILLISECONDS);
            if (e != null) e.ok.incrementAndGet();
            return r;
        } catch (TimeoutException t) {
            f.cancel(true);
            if (e != null && !cut) e.fail.incrementAndGet();
            throw new RuntimeException("timeout");
        } catch (ExecutionException x) {
            if (e != null) e.fail.incrementAndGet();
            Throwable c2 = x.getCause();
            throw new RuntimeException(c2 == null ? x : c2);
        }
    }

    // Istemcinin gonderdigi son tarih (epoch ms). Istemci vazgectiyse is kuyrukta beklese bile baslamaz,
    // calisan is de son tarihte iptal edilir; onceki taramadan kalan isler yeni taramanin slotlarini tutmaz.
    private static long deadlineLeft(Map<String, String> q) {
        String raw = q.get("dl");
        if (raw == null || raw.isEmpty()) return Long.MAX_VALUE;
        try {
            long dl = Long.parseLong(raw.trim());
            return dl > 0 ? dl - System.currentTimeMillis() : Long.MAX_VALUE;
        } catch (NumberFormatException nfe) {
            return Long.MAX_VALUE;
        }
    }

    // ---- JSON serialization ----
    private static void ser(Object o, StringBuilder sb, int depth, IdentityHashMap<Object, Boolean> path) {
        if (o == null) { sb.append("null"); return; }
        if (o instanceof CharSequence || o instanceof Character) { str(o.toString(), sb); return; }
        if (o instanceof Double) {
            double d = (Double) o;
            sb.append(Double.isFinite(d) ? String.valueOf(d) : "null");
            return;
        }
        if (o instanceof Float) {
            float fl = (Float) o;
            sb.append(Float.isFinite(fl) ? String.valueOf(fl) : "null");
            return;
        }
        if (o instanceof Number || o instanceof Boolean) { sb.append(o); return; }
        if (o instanceof Enum) { str(((Enum<?>) o).name(), sb); return; }
        if (path.containsKey(o) || depth > 4) {
            String sv = String.valueOf(o);
            str(sv.length() > 120 ? sv.substring(0, 120) : sv, sb);
            return;
        }
        path.put(o, true);
        try {
            if (o instanceof Map) {
                sb.append('{');
                boolean f = true;
                for (Map.Entry<?, ?> e : ((Map<?, ?>) o).entrySet()) {
                    if (!f) sb.append(',');
                    f = false;
                    str(String.valueOf(e.getKey()), sb);
                    sb.append(':');
                    ser(e.getValue(), sb, depth + 1, path);
                }
                sb.append('}');
            } else if (o instanceof Iterable) {
                sb.append('[');
                boolean f = true;
                int n = 0;
                for (Object x : (Iterable<?>) o) {
                    if (n++ >= 1500) break;
                    if (!f) sb.append(',');
                    f = false;
                    ser(x, sb, depth + 1, path);
                }
                sb.append(']');
            } else if (o.getClass().isArray()) {
                sb.append('[');
                int len = Math.min(java.lang.reflect.Array.getLength(o), 1500);
                for (int i = 0; i < len; i++) {
                    if (i > 0) sb.append(',');
                    ser(java.lang.reflect.Array.get(o, i), sb, depth + 1, path);
                }
                sb.append(']');
            } else {
                sb.append('{');
                boolean f = true;
                Set<String> done = new HashSet<>();
                for (Method m : o.getClass().getMethods()) {
                    String n = m.getName();
                    if (m.getParameterTypes().length != 0 || Modifier.isStatic(m.getModifiers()) || m.getDeclaringClass() == Object.class) continue;
                    String prop = n.startsWith("get") && n.length() > 3
                        ? Character.toLowerCase(n.charAt(3)) + n.substring(4)
                        : (n.startsWith("is") && n.length() > 2 ? Character.toLowerCase(n.charAt(2)) + n.substring(3) : null);
                    if (prop == null || SKIP.contains(prop) || !done.add(prop)) continue;
                    Object v;
                    try { v = m.invoke(o); } catch (Throwable t) { continue; }
                    if (!f) sb.append(',');
                    f = false;
                    str(prop, sb);
                    sb.append(':');
                    ser(v, sb, depth + 1, path);
                }
                sb.append('}');
            }
        } finally {
            path.remove(o);
        }
    }

    private static void str(String s, StringBuilder sb) {
        sb.append('"');
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case '"': sb.append("\\\""); break;
                case '\\': sb.append("\\\\"); break;
                case '\n': sb.append("\\n"); break;
                case '\r': sb.append("\\r"); break;
                case '\t': sb.append("\\t"); break;
                default:
                    if (c < 0x20) sb.append(String.format("\\u%04x", (int) c));
                    else sb.append(c);
            }
        }
        sb.append('"');
    }

    private static String json(Object o) {
        StringBuilder sb = new StringBuilder();
        ser(o, sb, 0, new IdentityHashMap<>());
        return sb.toString();
    }

    private static String describe(Throwable t) {
        StringBuilder sb = new StringBuilder();
        int n = 0;
        for (Throwable c = t; c != null && n < 5; c = c.getCause(), n++) {
            StackTraceElement[] st = c.getStackTrace();
            String msg = String.valueOf(c.getMessage());
            sb.append(n > 0 ? " <- " : "").append(c.getClass().getSimpleName()).append(": ")
              .append(msg, 0, Math.min(120, msg.length()));
            if (st.length > 0) sb.append(" @").append(st[0].getClassName()).append(".").append(st[0].getMethodName());
        }
        return sb.toString();
    }

    private static Map<String, String> query(URI u) {
        Map<String, String> m = new HashMap<>();
        String q = u.getRawQuery();
        if (q == null) return m;
        for (String kv : q.split("&")) {
            int i = kv.indexOf('=');
            if (i < 0) continue;
            try {
                m.put(URLDecoder.decode(kv.substring(0, i), "UTF-8"), URLDecoder.decode(kv.substring(i + 1), "UTF-8"));
            } catch (Exception ignored) {}
        }
        return m;
    }
}

