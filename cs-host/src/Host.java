
import java.io.*;
import java.lang.reflect.*;
import java.net.*;
import java.net.http.*;
import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLSocketFactory;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.security.MessageDigest;
import java.time.Duration;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.*;
import java.util.zip.*;
import com.fasterxml.jackson.databind.*;
import com.sun.net.httpserver.*;
import kotlin.coroutines.EmptyCoroutineContext;
import kotlinx.coroutines.BuildersKt;

/** Runs CloudStream (.cs3) provider plugins on the JVM and exposes them over a small local HTTP API. */
public class Host {
  static final boolean IS_TERMUX = detectTermux();
  static final boolean IS_LOW_MEM = detectLowMem();
  static final String PLUGINS_URL = env("BB_PLUGINS_URL", "https://raw.githubusercontent.com/F0Rextasy/bigbullapp-cs/builds/plugins.json");
  static final Path CACHE = Paths.get(env("BB_CACHE", "cache"));
  static final long SYNC_MS = Long.parseLong(env("BB_SYNC_MIN", "30")) * 60_000L;
  static final ExecutorService POOL = boundedPool(envInt("BB_THREADS", IS_TERMUX ? 4 : IS_LOW_MEM ? 5 : 12), "bb-worker", true);
  static final ExecutorService SYNC_EXEC = Executors.newSingleThreadExecutor(r -> {
    Thread t = new Thread(r, "bb-sync");
    t.setDaemon(true);
    return t;
  });
  static final ExecutorService DL_POOL = boundedPool(Math.max(2, Math.min(8, envInt("BB_DL_THREADS", 4))), "bb-dl", true);
  static final HttpClient HTTP = HttpClient.newBuilder().followRedirects(HttpClient.Redirect.NEVER).connectTimeout(Duration.ofSeconds(15)).build();
  static final ObjectMapper MAPPER = new ObjectMapper();
  static final Map<String, Entry> REG = new ConcurrentHashMap<>();   // plugin internalName -> entry
  static final ConcurrentHashMap<String, Long> FAILED_KEYS = new ConcurrentHashMap<>();
  static final long FAILED_KEY_TTL_MS = 86_400_000L;
  static final AtomicBoolean OKHTTP_CONFIGURED = new AtomicBoolean(false);
  static final Object LOAD_LOCK = new Object();
  static final Object DYN_SYNC_LOCK = new Object();
  static final Map<String, List<String>> DYN_REPOS = new ConcurrentHashMap<>();
  static volatile long lastSync = 0; static volatile String lastSyncNote = "never";
  static volatile long lastDynSync = 0; static volatile String lastDynSyncNote = "idle";
  static final Set<String> SKIP = new HashSet<>(Arrays.asList("class", "recommendations", "actors", "trailers", "syncData", "comingSoon", "posterHeaders", "backgroundPosterUrl", "logoUrl", "plot", "tags", "contentRating", "duration"));

  static class Entry {
    String name, key, version, lang, url, scope = "core", repoUrl = ""; int status; List<String> tvTypes = new ArrayList<>();
    Set<String> dynLangs = ConcurrentHashMap.newKeySet();
    boolean customCatalog = false;
    List<Object> providers = new ArrayList<>(); URLClassLoader loader; String error; AtomicInteger ok = new AtomicInteger(), fail = new AtomicInteger();
  }

  static class PendingPlugin {
    final JsonNode node;
    final String name, key, hash, url, scope, repoUrl;
    final int status;
    final Entry old;
    final Set<String> dynLangs;
    final boolean unrestricted;
    volatile byte[] bytes;
    volatile Throwable downloadError;
    PendingPlugin(JsonNode node, String name, String key, String hash, String url, int status, Entry old, String scope, String repoUrl, Set<String> dynLangs, boolean unrestricted) {
      this.node = node; this.name = name; this.key = key; this.hash = hash; this.url = url;
      this.status = status; this.old = old; this.scope = scope; this.repoUrl = repoUrl;
      this.dynLangs = dynLangs; this.unrestricted = unrestricted;
    }
  }

  static String env(String k, String d) { String v = System.getenv(k); return v == null || v.isBlank() ? d : v; }
  static int envInt(String k, int d) { try { return Integer.parseInt(env(k, String.valueOf(d)).trim()); } catch (Throwable t) { return d; } }
  static boolean detectTermux() {
    if ("1".equals(System.getenv("IS_TERMUX"))) return true;
    String prefix = System.getenv("PREFIX");
    return prefix != null && prefix.contains("com.termux");
  }
  static boolean detectLowMem() {
    String explicit = System.getenv("IS_LOW_MEM");
    if (explicit != null) {
      String t = explicit.trim();
      if (t.equals("1")) return true;
      if (t.equals("0")) return false;
    }
    String os = System.getProperty("os.name", "").toLowerCase(Locale.ROOT);
    if (!os.contains("linux")) return false;
    long effective = Long.MAX_VALUE;
    long sentinel = 1L << 50;
    for (String cgPath : new String[]{"/sys/fs/cgroup/memory.max", "/sys/fs/cgroup/memory/memory.limit_in_bytes"}) {
      try {
        Path p = Paths.get(cgPath);
        if (Files.isReadable(p)) {
          String s = Files.readString(p, StandardCharsets.UTF_8).trim();
          if (!s.isEmpty() && !s.equalsIgnoreCase("max")) {
            long v = Long.parseLong(s);
            if (v > 0 && v < sentinel && v < effective) effective = v;
          }
        }
      } catch (Throwable ignored) {}
    }
    try {
      Path mi = Paths.get("/proc/meminfo");
      if (Files.isReadable(mi)) {
        for (String line : Files.readAllLines(mi, StandardCharsets.UTF_8)) {
          if (line.startsWith("MemTotal:")) {
            String[] parts = line.trim().split("\\s+");
            if (parts.length >= 2) {
              long kb = Long.parseLong(parts[1]);
              if (kb > 0) {
                long bytes = kb * 1024L;
                if (bytes > 0 && bytes < effective) effective = bytes;
              }
            }
            break;
          }
        }
      }
    } catch (Throwable ignored) {}
    return effective != Long.MAX_VALUE && effective <= 4_831_838_208L;
  }
  static ExecutorService boundedPool(int maxThreads, String name, boolean daemon) {
    int n = Math.max(2, Math.min(32, maxThreads));
    ThreadPoolExecutor ex = new ThreadPoolExecutor(n, n, 60L, TimeUnit.SECONDS, new LinkedBlockingQueue<>(256), r -> {
      Thread t = new Thread(r, name);
      t.setDaemon(daemon);
      return t;
    }, new ThreadPoolExecutor.CallerRunsPolicy());
    ex.allowCoreThreadTimeOut(true);
    return ex;
  }
  static final String CS_HOST_TOKEN = initAuthToken();
  static String initAuthToken() {
    String envTok = env("CS_HOST_TOKEN", "").trim();
    if (!envTok.isEmpty()) return envTok;
    Path tokFile = Paths.get(env("CS_HOST_TOKEN_FILE", ".cs-host-token")).toAbsolutePath().normalize();
    try {
      if (Files.exists(tokFile)) {
        String existing = Files.readString(tokFile, StandardCharsets.UTF_8).trim();
        if (existing.length() >= 32) return existing;
      }
    } catch (Throwable ignored) {}
    byte[] rnd = new byte[32];
    new java.security.SecureRandom().nextBytes(rnd);
    String fresh = hex(rnd);
    try {
      Files.writeString(tokFile, fresh + "\n", StandardCharsets.UTF_8);
      try {
        tokFile.toFile().setReadable(false, false);
        tokFile.toFile().setReadable(true, true);
        tokFile.toFile().setWritable(false, false);
        tokFile.toFile().setWritable(true, true);
      } catch (Throwable ignored) {}
    } catch (Throwable ignored) {}
    return fresh;
  }
  static boolean hasValidToken(HttpExchange ex) {
    String got = ex.getRequestHeaders().getFirst("X-CS-Host-Token");
    if (got == null || got.isBlank()) return false;
    return MessageDigest.isEqual(got.trim().getBytes(StandardCharsets.UTF_8), CS_HOST_TOKEN.getBytes(StandardCharsets.UTF_8));
  }
  static void log(String m) { System.out.println(java.time.LocalTime.now().withNano(0) + " " + m); System.out.flush(); }

  // ---- plugin sync ----
  static void warmUp() {
    for (String c : new String[]{"com.lagradost.cloudstream3.MainAPIKt", "com.lagradost.cloudstream3.utils.AppUtils", "com.lagradost.cloudstream3.utils.ExtractorApiKt", "com.lagradost.cloudstream3.utils.Qualities"}) {
      try { Class.forName(c, true, Host.class.getClassLoader()); } catch (Throwable t) { log("warmup " + c + ": " + describe(t)); }
    }
    configureOkHttpPool();
  }

  static void configureOkHttpPool() {
    if (!(IS_LOW_MEM || IS_TERMUX)) return;
    if (!OKHTTP_CONFIGURED.compareAndSet(false, true)) return;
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

  static void evictOkHttpPools() {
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

  static boolean isCoreVodPlugin(JsonNode p, String name) {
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

  static Set<String> loadUnrestrictedRepos() {
    Set<String> out = new HashSet<>();
    try {
      Path rf = Paths.get(env("BB_REPOS_FILE", "repos.txt"));
      Path parent = rf.toAbsolutePath().getParent();
      Path uf = parent != null ? parent.resolve("unrestricted-repos.txt") : Paths.get("unrestricted-repos.txt");
      if (Files.isReadable(uf)) {
        for (String l : Files.readAllLines(uf)) {
          l = l.trim();
          if (!l.isEmpty() && !l.startsWith("#")) out.add(l);
        }
      }
    } catch (Throwable ignored) {}
    return out;
  }

  static Set<String> loadHiddenCs3Names() {
    Set<String> out = new HashSet<>();
    if (!"1".equals(env("BB_SKIP_HIDDEN", "0").trim())) return out;
    try {
      Path sf = Paths.get(env("BB_TRHUB_SETTINGS", "../trhub/settings.json"));
      if (!Files.isReadable(sf)) return out;
      JsonNode root = MAPPER.readTree(Files.readAllBytes(sf));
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

  static synchronized void sync() {
    try {
      warmUp();
      Files.createDirectories(CACHE);
      JsonNode arr = collectPlugins();
      Set<String> hidden = loadHiddenCs3Names();
      Set<String> unrestricted = loadUnrestrictedRepos();
      long now = System.currentTimeMillis();
      FAILED_KEYS.entrySet().removeIf(en -> now - en.getValue() >= FAILED_KEY_TTL_MS);
      int loaded = 0, skipped = 0, failed = 0; List<String> seen = new ArrayList<>();
      List<PendingPlugin> toLoad = new ArrayList<>();
      for (JsonNode p : arr) {
        String name = p.path("internalName").asText("").trim();
        String dispName = p.path("name").asText("").trim();
        int status = p.path("status").asInt(1);
        String hash = p.path("fileHash").asText(""); String url = p.path("url").asText("");
        String repoUrl = p.path("_repoUrl").asText("").trim();
        boolean isUnrestricted = !repoUrl.isEmpty() && unrestricted.contains(repoUrl);
        if (isUnrestricted) {
          if (name.isEmpty() || url.isEmpty() || status == 0) { skipped++; continue; }
        } else {
          if (!isCoreVodPlugin(p, name)) { skipped++; continue; }
        }
        if (hidden.contains(name.toLowerCase(Locale.ROOT)) || (!dispName.isEmpty() && hidden.contains(dispName.toLowerCase(Locale.ROOT)))) { skipped++; continue; }
        seen.add(name);
        String cleanHash = hash.replace("sha256-", "").trim();
        String verTag = cleanHash.isEmpty() ? p.path("version").asText("").trim() : cleanHash.substring(0, Math.min(10, cleanHash.length()));
        String key = (name + "-" + verTag).replaceAll("[^A-Za-z0-9._-]", "_");
        Entry old = REG.get(name);
        if (old != null && old.key.equals(key) && old.error == null) { old.status = status; old.scope = "core"; old.repoUrl = repoUrl; old.customCatalog = isUnrestricted; continue; }
        Long failedAt = FAILED_KEYS.get(key);
        if (failedAt != null && (now - failedAt) < FAILED_KEY_TTL_MS) { skipped++; continue; }
        toLoad.add(new PendingPlugin(p, name, key, hash, url, status, old, "core", repoUrl, null, isUnrestricted));
      }
      prefetchPluginBytes(toLoad);
      for (PendingPlugin item : toLoad) {
        try {
          if (item.downloadError != null) throw item.downloadError;
          loadPlugin(item.node, item.name, item.key, item.hash, item.url, item.status, item.old, item.scope, item.repoUrl, item.dynLangs, item.bytes);
          Entry loadedEn = REG.get(item.name);
          if (loadedEn != null) loadedEn.customCatalog = item.unrestricted;
          FAILED_KEYS.remove(item.key); loaded++;
        }
        catch (Throwable t) {
          FAILED_KEYS.put(item.key, now);
          failed++;
          if (item.old == null || item.old.error != null) {
            Entry e = item.old != null ? item.old : new Entry();
            e.name = item.name; e.key = item.key; e.error = String.valueOf(t); e.status = item.status; e.scope = "core";
            REG.putIfAbsent(item.name, e);
          }
          log("plugin " + item.name + " FAILED: " + t);
        }
      }
      for (String n : new ArrayList<>(REG.keySet())) {
        Entry cur = REG.get(n);
        if (cur != null && "core".equals(cur.scope) && !seen.contains(n)) { removeProviders(REG.remove(n)); log("plugin removed from repo: " + n); }
      }
      if (loaded > 0) { evictOkHttpPools(); System.gc(); }
      lastSync = System.currentTimeMillis(); lastSyncNote = "loaded=" + loaded + " failed=" + failed + " skipped=" + skipped + " total=" + REG.size();
      log("sync: " + lastSyncNote);
    } catch (Throwable t) { lastSyncNote = "sync error: " + t; log(lastSyncNote); }
  }

  static String normBaseLang(String raw) {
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

  static boolean langMatchesDyn(String pluginLang, String wantLang, int repoTotal) {
    String wb = normBaseLang(wantLang);
    if (wb.isEmpty()) return false;
    String pb = normBaseLang(pluginLang);
    if (!pb.isEmpty()) return pb.equals(wb);
    return repoTotal > 0 && repoTotal <= 20;
  }

  static boolean isDynVodPlugin(JsonNode p, String name) {
    if (name == null || name.isEmpty()) return false;
    if (p.path("url").asText("").isEmpty() || p.path("status").asInt(1) == 0) return false;
    if (name.matches("(?i).*(porn|xham|spank|hentai|uncut|xnxx|xvideo|torrent|magnet|iptv|live[-_ ]?tv|pluto[-_ ]?tv|radio|manga|novel|comic|audiobook|podcast|sports?live).*")) return false;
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

  static List<JsonNode> fetchRepoPluginList(String repoUrl) {
    List<JsonNode> out = new ArrayList<>();
    try {
      JsonNode root = MAPPER.readTree(get(repoUrl));
      if (root.isArray()) { for (JsonNode p : root) out.add(p); }
      else {
        for (JsonNode pl : root.path("pluginLists")) {
          try {
            JsonNode arr = MAPPER.readTree(get(pl.asText().replace("%s", "")));
            if (arr.isArray()) for (JsonNode p : arr) out.add(p);
          } catch (Throwable t) { log("dyn pluginList failed " + pl + ": " + t.getMessage()); }
        }
      }
    } catch (Throwable t) { log("dyn repo failed " + repoUrl + ": " + t.getMessage()); }
    return out;
  }

  static Map<String, Object> syncDynamic(Map<String, List<String>> langRepos) {
    synchronized (Host.class) {
      Map<String, Object> res = new LinkedHashMap<>();
      try {
        warmUp();
        Files.createDirectories(CACHE);
        DYN_REPOS.clear();
        if (langRepos != null) {
          for (Map.Entry<String, List<String>> me : langRepos.entrySet()) {
            if (me.getKey() != null && !me.getKey().isBlank() && me.getValue() != null && !me.getValue().isEmpty()) {
              DYN_REPOS.put(me.getKey().trim().toLowerCase(Locale.ROOT), new ArrayList<>(me.getValue()));
            }
          }
        }
        int maxPerLang = Math.max(5, Math.min(80, envInt("BB_DYN_MAX_PER_LANG", IS_TERMUX ? 10 : IS_LOW_MEM ? 15 : 30)));
        int maxTotal = Math.max(10, Math.min(240, envInt("BB_DYN_MAX_TOTAL", IS_TERMUX ? 32 : IS_LOW_MEM ? 48 : 120)));
        Map<String, List<JsonNode>> fetchedCache = new HashMap<>();
        Map<String, JsonNode> desiredNode = new LinkedHashMap<>();
        Map<String, String> desiredRepo = new HashMap<>();
        Map<String, Set<String>> desiredLangs = new HashMap<>();
        Map<String, Integer> byLangCount = new LinkedHashMap<>();
        for (Map.Entry<String, List<String>> me : DYN_REPOS.entrySet()) {
          String lang = me.getKey();
          int langCount = 0;
          for (String repoUrl : me.getValue()) {
            if (langCount >= maxPerLang || desiredNode.size() >= maxTotal) break;
            List<JsonNode> list = fetchedCache.computeIfAbsent(repoUrl, Host::fetchRepoPluginList);
            int repoSize = list.size();
            for (JsonNode p : list) {
              if (langCount >= maxPerLang || desiredNode.size() >= maxTotal) break;
              String name = p.path("internalName").asText("").trim();
              if (!isDynVodPlugin(p, name)) continue;
              if (!langMatchesDyn(p.path("language").asText(""), lang, repoSize)) continue;
              Entry existingCore = REG.get(name);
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
        for (String n : new ArrayList<>(REG.keySet())) {
          Entry cur = REG.get(n);
          if (cur != null && "dyn".equals(cur.scope) && !desiredNode.containsKey(n)) {
            removeProviders(REG.remove(n));
            unloaded++;
          }
        }
        int loaded = 0, reused = 0, skipped = 0, failed = 0;
        long now = System.currentTimeMillis();
        List<PendingPlugin> toLoad = new ArrayList<>();
        for (Map.Entry<String, JsonNode> de : desiredNode.entrySet()) {
          String name = de.getKey();
          JsonNode p = de.getValue();
          int status = p.path("status").asInt(1);
          String hash = p.path("fileHash").asText("");
          String url = p.path("url").asText("");
          String cleanHash = hash.replace("sha256-", "").trim();
          String verTag = cleanHash.isEmpty() ? p.path("version").asText("").trim() : cleanHash.substring(0, Math.min(10, cleanHash.length()));
          String key = (name + "-" + verTag).replaceAll("[^A-Za-z0-9._-]", "_");
          Entry old = REG.get(name);
          Set<String> dLangs = desiredLangs.get(name);
          String rUrl = desiredRepo.getOrDefault(name, "");
          if (old != null && old.key.equals(key) && old.error == null) {
            old.status = status;
            old.repoUrl = rUrl;
            old.dynLangs.clear();
            if (dLangs != null) old.dynLangs.addAll(dLangs);
            reused++;
            continue;
          }
          Long failedAt = FAILED_KEYS.get(key);
          if (failedAt != null && (now - failedAt) < FAILED_KEY_TTL_MS) {
            skipped++;
            continue;
          }
          toLoad.add(new PendingPlugin(p, name, key, hash, url, status, old, "dyn", rUrl, dLangs, false));
        }
        prefetchPluginBytes(toLoad);
        for (PendingPlugin item : toLoad) {
          try {
            if (item.downloadError != null) throw item.downloadError;
            loadPlugin(item.node, item.name, item.key, item.hash, item.url, item.status, item.old, item.scope, item.repoUrl, item.dynLangs, item.bytes);
            FAILED_KEYS.remove(item.key);
            loaded++;
          }
          catch (Throwable t) {
            FAILED_KEYS.put(item.key, now);
            failed++;
            log("dyn plugin " + item.name + " FAILED: " + rootCauseString(t));
          }
        }
        int activeDyn = 0;
        for (Entry e : REG.values()) if ("dyn".equals(e.scope) && e.error == null) activeDyn++;
        if (loaded > 0 || unloaded > 0) { evictOkHttpPools(); System.gc(); }
        lastDynSync = System.currentTimeMillis();
        lastDynSyncNote = "loaded=" + loaded + " reused=" + reused + " unloaded=" + unloaded + (skipped > 0 ? " skipped=" + skipped : "") + " failed=" + failed + " activeDyn=" + activeDyn;
        log("dyn-sync: " + lastDynSyncNote);
        res.put("ok", true); res.put("loaded", loaded); res.put("reused", reused); res.put("unloaded", unloaded); res.put("skipped", skipped); res.put("failed", failed); res.put("activeDyn", activeDyn); res.put("byLang", byLangCount);
        return res;
      } catch (Throwable t) {
        lastDynSyncNote = "error: " + t;
        log("dyn-sync error: " + t);
        res.put("ok", false); res.put("error", String.valueOf(t));
        return res;
      }
    }
  }

  /** Repo URLs come from repos.txt (one per line, # = disabled) or BB_PLUGINS_URL. repo.json (pluginLists) and plugins.json arrays are both accepted. */
  static JsonNode collectPlugins() throws Exception {
    List<String> urls = new ArrayList<>();
    Path rf = Paths.get(env("BB_REPOS_FILE", "repos.txt"));
    if (Files.exists(rf)) for (String l : Files.readAllLines(rf)) { l = l.trim(); if (!l.isEmpty() && !l.startsWith("#")) urls.add(l); }
    if (urls.isEmpty()) urls.add(PLUGINS_URL);
    Set<String> prio = loadUnrestrictedRepos();
    if (!prio.isEmpty()) {
      List<String> ordered = new ArrayList<>();
      for (String u : urls) if (prio.contains(u)) ordered.add(u);
      for (String u : urls) if (!prio.contains(u)) ordered.add(u);
      urls = ordered;
    }
    com.fasterxml.jackson.databind.node.ArrayNode merged = MAPPER.createArrayNode();
    Set<String> seenNames = new HashSet<>();
    for (String u : urls) {
      try {
        JsonNode root = MAPPER.readTree(get(u));
        List<JsonNode> lists = new ArrayList<>();
        if (root.isArray()) lists.add(root);
        else for (JsonNode pl : root.path("pluginLists")) { try { lists.add(MAPPER.readTree(get(pl.asText().replace("%s", "")))); } catch (Throwable t) { log("pluginList failed " + pl + ": " + t); } }
        for (JsonNode l : lists) for (JsonNode p : l) if (seenNames.add(p.path("internalName").asText())) merged.add(p);
        for (JsonNode l : lists) for (JsonNode p : l) {
          if (p instanceof com.fasterxml.jackson.databind.node.ObjectNode && !((com.fasterxml.jackson.databind.node.ObjectNode) p).has("_repoUrl")) {
            ((com.fasterxml.jackson.databind.node.ObjectNode) p).put("_repoUrl", u);
          }
        }
      } catch (Throwable t) { log("repo failed " + u + ": " + t); }
    }
    return merged;
  }

  static Path[] pluginCachePaths(String key) throws IOException {
    String safeKey = key.replace("..", "_").replaceAll("[^A-Za-z0-9._-]", "_").replaceAll("^\\.+", "");
    if (safeKey.isEmpty()) safeKey = "plugin";
    Path cacheRoot = CACHE.toAbsolutePath().normalize();
    Path cs3 = cacheRoot.resolve(safeKey + ".cs3").normalize();
    Path jar = cacheRoot.resolve(safeKey + ".jar").normalize();
    if (!cs3.startsWith(cacheRoot) || !jar.startsWith(cacheRoot)) throw new IOException("unsafe plugin cache key");
    return new Path[]{cacheRoot, cs3, jar};
  }

  static void prefetchPluginBytes(List<PendingPlugin> pending) {
    if (pending == null || pending.size() <= 1) return;
    List<Future<?>> futs = new ArrayList<>();
    for (PendingPlugin item : pending) {
      boolean needDownload;
      try {
        Path[] paths = pluginCachePaths(item.key);
        needDownload = !Files.exists(paths[1]) || !Files.exists(paths[2]);
      } catch (Throwable t) {
        item.downloadError = t;
        continue;
      }
      if (!needDownload) continue;
      futs.add(DL_POOL.submit(() -> {
        try {
          byte[] data = getBytes(item.url);
          String want = item.hash.replace("sha256-", "").trim().toLowerCase(Locale.ROOT);
          String got = hex(MessageDigest.getInstance("SHA-256").digest(data));
          if (!want.isEmpty() && !want.equals(got)) {
            throw new IOException("hash mismatch (expected " + want.substring(0, Math.min(8, want.length())) + " got " + got.substring(0, Math.min(8, got.length())) + ")");
          }
          item.bytes = data;
        } catch (Throwable t) {
          item.downloadError = t;
        }
      }));
    }
    for (Future<?> f : futs) {
      try { f.get(); } catch (Throwable ignored) {}
    }
  }

  static void loadPlugin(JsonNode p, String name, String key, String hash, String url, int status, Entry old, String scope, String repoUrl, Set<String> dynLangs) throws Exception {
    loadPlugin(p, name, key, hash, url, status, old, scope, repoUrl, dynLangs, null);
  }

  static void loadPlugin(JsonNode p, String name, String key, String hash, String url, int status, Entry old, String scope, String repoUrl, Set<String> dynLangs, byte[] prefetched) throws Exception {
    String safeKey = key.replace("..", "_").replaceAll("[^A-Za-z0-9._-]", "_").replaceAll("^\\.+", "");
    if (safeKey.isEmpty()) safeKey = "plugin";
    Path[] paths = pluginCachePaths(key);
    Path cacheRoot = paths[0], cs3 = paths[1], jar = paths[2];
    if (!Files.exists(jar) || !Files.exists(cs3)) {
      byte[] data = prefetched != null ? prefetched : getBytes(url);
      if (prefetched == null) {
        String want = hash.replace("sha256-", "").trim().toLowerCase(Locale.ROOT);
        String got = hex(MessageDigest.getInstance("SHA-256").digest(data));
        if (!want.isEmpty() && !want.equals(got)) throw new IOException("hash mismatch (expected " + want.substring(0, Math.min(8, want.length())) + " got " + got.substring(0, Math.min(8, got.length())) + ")");
      }
      Path tmpCs3 = cacheRoot.resolve("." + safeKey + "." + System.nanoTime() + ".cs3.tmp");
      Path tmpJar = cacheRoot.resolve("." + safeKey + "." + System.nanoTime() + ".jar.tmp");
      try {
        Files.write(tmpCs3, data);
        dex2jar(tmpCs3, tmpJar);
        try { Files.move(tmpCs3, cs3, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING); }
        catch (Throwable ignored) { Files.move(tmpCs3, cs3, StandardCopyOption.REPLACE_EXISTING); }
        try { Files.move(tmpJar, jar, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING); }
        catch (Throwable ignored) { Files.move(tmpJar, jar, StandardCopyOption.REPLACE_EXISTING); }
      } finally {
        try { Files.deleteIfExists(tmpCs3); } catch (Throwable ignored) {}
        try { Files.deleteIfExists(tmpJar); } catch (Throwable ignored) {}
      }
    }
    String pluginClass;
    try (ZipFile z = new ZipFile(cs3.toFile())) {
      ZipEntry mf = z.getEntry("manifest.json");
      if (mf == null) throw new IOException("missing manifest.json in " + cs3.getFileName());
      pluginClass = MAPPER.readTree(z.getInputStream(mf)).path("pluginClassName").asText();
    }
    Entry e = new Entry(); e.name = name; e.key = key; e.status = status; e.version = p.path("version").asText(); e.lang = p.path("language").asText(""); e.url = url; e.scope = scope != null ? scope : "core"; e.repoUrl = repoUrl != null ? repoUrl : "";
    if (dynLangs != null) e.dynLangs.addAll(dynLangs);
    for (JsonNode t : p.path("tvTypes")) e.tvTypes.add(t.asText());
    synchronized (LOAD_LOCK) {
      URLClassLoader cl = new URLClassLoader(new URL[]{jar.toUri().toURL()}, Host.class.getClassLoader());
      int before = -1;
      try {
        Class<?> pc = Class.forName(pluginClass, true, cl);
        Object plugin = pc.getDeclaredConstructor().newInstance();
        List<Object> all = allProviders(); before = all.size();
        boolean did = false;
        for (Method m : pc.getMethods()) if (m.getName().equals("load") && m.getParameterCount() == 1) { m.invoke(plugin, new android.content.Context()); did = true; break; }
        if (!did) pc.getMethod("load").invoke(plugin);
        all = allProviders();
        e.providers = new ArrayList<>(all.subList(before, all.size()));
        e.loader = cl;
        if (old != null) { removeProviders(old); }
        REG.put(name, e);
      } catch (Throwable t) {
        if (before >= 0) {
          try {
            List<Object> all = allProviders();
            if (all.size() > before) all.subList(before, all.size()).clear();
          } catch (Throwable ignored) {}
        }
        try { cl.close(); } catch (Throwable ignored) {}
        throw t;
      }
    }
    log("plugin " + name + " v" + e.version + " -> " + e.providers.size() + " provider(s)");
  }

  @SuppressWarnings("unchecked") static List<Object> allProviders() throws Exception {
    Class<?> holder = Class.forName("com.lagradost.cloudstream3.APIHolder");
    return (List<Object>) holder.getMethod("getAllProviders").invoke(holder.getField("INSTANCE").get(null));
  }
  static void removeProviders(Entry e) {
    if (e == null) return;
    synchronized (LOAD_LOCK) {
      try { allProviders().removeAll(e.providers); } catch (Throwable ignored) {}
      if (e.loader != null) { try { e.loader.close(); } catch (Throwable ignored) {} e.loader = null; }
    }
  }

  static String rootCauseString(Throwable t) {
    Throwable cur = t;
    int depth = 0;
    while (cur != null && cur.getCause() != null && depth < 6
        && (cur instanceof InvocationTargetException || cur instanceof ExceptionInInitializerError)) {
      cur = cur.getCause();
      depth++;
    }
    if (cur == null) return "unknown";
    String msg = cur.getMessage();
    return (msg == null || msg.isBlank()) ? cur.getClass().getName() : (cur.getClass().getSimpleName() + ": " + msg);
  }

  static long totalPhysicalMemoryBytes() {
    try {
      Object osBean = java.lang.management.ManagementFactory.getOperatingSystemMXBean();
      for (String mName : new String[]{"getTotalMemorySize", "getTotalPhysicalMemorySize"}) {
        try {
          Method m = osBean.getClass().getMethod(mName);
          m.setAccessible(true);
          Object val = m.invoke(osBean);
          if (val instanceof Number && ((Number) val).longValue() > 0) return ((Number) val).longValue();
        } catch (Throwable ignored) {}
      }
    } catch (Throwable ignored) {}
    return -1L;
  }

  static void dex2jar(Path in, Path out) throws Exception {
    String explicitXmx = System.getenv("BB_DEX2JAR_XMX");
    String xmx;
    if (explicitXmx != null && !explicitXmx.isBlank()) {
      xmx = explicitXmx.trim();
    } else if (IS_TERMUX || IS_LOW_MEM) {
      xmx = "256m";
    } else {
      long totalMem = totalPhysicalMemoryBytes();
      xmx = totalMem >= (3500L * 1024L * 1024L) ? "2048m" : (totalMem >= (2000L * 1024L * 1024L) ? "1024m" : "256m");
    }
    String err = runDex2JarOnce(in, out, xmx);
    if (err == null) return;
    throw new IOException(err);
  }

  static String runDex2JarOnce(Path in, Path out, String xmx) throws Exception {
    boolean win = System.getProperty("os.name").toLowerCase().contains("win");
    Path d2jDir = Paths.get(env("BB_DEX2JAR", "tools/dex-tools-v2.4")).toAbsolutePath();
    Path libDir = d2jDir.resolve("lib");
    ProcessBuilder pb;
    if (Files.isDirectory(libDir)) {
      String javaBin = Paths.get(System.getProperty("java.home"), "bin", win ? "java.exe" : "java").toString();
      String cp = libDir.toString() + File.separator + "*";
      List<String> cmd = new ArrayList<>();
      cmd.add(javaBin);
      cmd.add("-Xms32m");
      cmd.add("-Xmx" + xmx);
      if ("256m".equals(xmx)) cmd.add("-XX:+UseSerialGC");
      cmd.add("-cp");
      cmd.add(cp);
      cmd.add("com.googlecode.dex2jar.tools.Dex2jarCmd");
      cmd.add("-f");
      cmd.add("-o");
      cmd.add(out.toAbsolutePath().toString());
      cmd.add(in.toAbsolutePath().toString());
      pb = new ProcessBuilder(cmd);
      Map<String, String> envMap = pb.environment();
      envMap.remove("JAVA_TOOL_OPTIONS");
      envMap.remove("_JAVA_OPTIONS");
    } else {
      Path tool = d2jDir.resolve(win ? "d2j-dex2jar.bat" : "d2j-dex2jar.sh");
      pb = new ProcessBuilder(tool.toAbsolutePath().toString(), "-f", "-o", out.toAbsolutePath().toString(), in.toAbsolutePath().toString());
      Map<String, String> envMap = pb.environment();
      envMap.remove("JAVA_TOOL_OPTIONS");
      envMap.put("_JAVA_OPTIONS", "-Xms64m -Xmx" + xmx);
    }
    Files.createDirectories(CACHE);
    Path tmpOut = Files.createTempFile(CACHE, "d2j-", ".log");
    pb.redirectErrorStream(true);
    pb.redirectOutput(tmpOut.toFile());
    try {
      Process pr = pb.start();
      boolean ok = pr.waitFor(120, TimeUnit.SECONDS);
      if (!ok) { pr.destroyForcibly(); pr.waitFor(5, TimeUnit.SECONDS); }
      String outp = Files.exists(tmpOut) ? new String(Files.readAllBytes(tmpOut), StandardCharsets.UTF_8) : "";
      if (!ok) return "dex2jar timeout: " + outp;
      if (pr.exitValue() != 0 || !Files.exists(out)) return "dex2jar failed: " + outp;
      return null;
    } finally {
      try { Files.deleteIfExists(tmpOut); } catch (Throwable ignored) {}
    }
  }

  static final int MAX_HTTP_BYTES = 24 * 1024 * 1024;
  static boolean sameOrigin(URI a, URI b) {
    if (a == null || b == null) return false;
    String sa = a.getScheme(), sb = b.getScheme();
    String ha = a.getHost(), hb = b.getHost();
    if (sa == null || sb == null || ha == null || hb == null) return false;
    if (!sa.equalsIgnoreCase(sb) || !ha.equalsIgnoreCase(hb)) return false;
    int pa = a.getPort() > 0 ? a.getPort() : ("https".equalsIgnoreCase(sa) ? 443 : 80);
    int pb = b.getPort() > 0 ? b.getPort() : ("https".equalsIgnoreCase(sb) ? 443 : 80);
    return pa == pb;
  }
  static SSLSocketFactory createPinnedSslSocketFactory(final InetAddress pinnedAddr, final int connectTimeoutMs) {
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
  static InetAddress resolveSafePublicAddress(URI u) throws IOException {
    if (u == null) throw new IOException("null URI");
    String sch = u.getScheme();
    if (sch == null || !sch.equalsIgnoreCase("https")) throw new IOException("HTTPS required: " + u);
    String host = u.getHost();
    if (host == null || host.isBlank()) throw new IOException("missing host");
    String lh = host.toLowerCase(Locale.ROOT).replaceAll("\\.+$", "");
    if (lh.isEmpty() || lh.equals("localhost") || lh.endsWith(".localhost") || lh.endsWith(".local") || lh.endsWith(".internal") || lh.equals("metadata.google.internal") || lh.equals("metadata")) {
      throw new IOException("forbidden host: " + host);
    }
    InetAddress[] addrs = InetAddress.getAllByName(host);
    if (addrs == null || addrs.length == 0) throw new IOException("unresolved host: " + host);
    for (InetAddress ia : addrs) {
      if (!isSafePublicInetAddress(ia)) throw new IOException("forbidden address for host: " + host);
    }
    return addrs[0];
  }
  static String get(String url) throws Exception { return new String(getBytes(url), StandardCharsets.UTF_8); }
  static byte[] getBytes(String url) throws Exception {
    String cur = url.trim().replace(" ", "%20");
    Map<String, String> headers = new LinkedHashMap<>();
    headers.put("User-Agent", "bb-host");
    URI prevUri = null;
    for (int hop = 0; hop <= 5; hop++) {
      URI curUri = URI.create(cur);
      InetAddress pinnedAddr = resolveSafePublicAddress(curUri);
      if (prevUri != null && !sameOrigin(prevUri, curUri)) {
        headers.keySet().removeIf(k -> k.equalsIgnoreCase("Authorization") || k.equalsIgnoreCase("Cookie"));
      }
      HttpsURLConnection conn = (HttpsURLConnection) curUri.toURL().openConnection();
      conn.setSSLSocketFactory(createPinnedSslSocketFactory(pinnedAddr, 15000));
      conn.setInstanceFollowRedirects(false);
      conn.setConnectTimeout(15000);
      conn.setReadTimeout(60000);
      for (Map.Entry<String, String> he : headers.entrySet()) conn.setRequestProperty(he.getKey(), he.getValue());
      try {
        int sc = conn.getResponseCode();
        if (sc == 301 || sc == 302 || sc == 303 || sc == 307 || sc == 308) {
          if (hop == 5) throw new IOException("too many redirects: " + url);
          String loc = conn.getHeaderField("Location");
          if (loc == null || loc.isBlank()) throw new IOException("empty redirect from " + cur);
          URI nextUri = curUri.resolve(loc.trim().replace(" ", "%20"));
          if (!"https".equalsIgnoreCase(nextUri.getScheme())) throw new IOException("HTTPS downgrade blocked: " + nextUri);
          String next = nextUri.toString();
          if (!isSafePublicRepoUrl(next)) throw new IOException("forbidden redirect URL: " + next);
          prevUri = curUri;
          cur = next;
          continue;
        }
        if (sc != 200) throw new IOException("HTTP " + sc + " " + cur);
        long cl = conn.getContentLengthLong();
        if (cl > MAX_HTTP_BYTES) throw new IOException("response too large");
        try (InputStream is = conn.getInputStream()) {
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        byte[] buf = new byte[16384];
        int n, total = 0;
        while ((n = is.read(buf)) >= 0) {
          if (n == 0) continue;
          total += n;
          if (total > MAX_HTTP_BYTES) throw new IOException("response too large");
          bos.write(buf, 0, n);
        }
        return bos.toByteArray();
        }
      } finally {
        conn.disconnect();
      }
    }
    throw new IOException("too many redirects: " + url);
  }
  static String hex(byte[] b) { StringBuilder s = new StringBuilder(); for (byte x : b) s.append(String.format("%02x", x)); return s.toString(); }

  // ---- provider calls ----
  static Object findProvider(String name) {
    for (Entry e : REG.values()) for (Object p : e.providers) { try { if (name.equalsIgnoreCase(String.valueOf(p.getClass().getMethod("getName").invoke(p)))) return p; } catch (Throwable ignored) {} }
    return null;
  }
  static Entry entryOf(Object prov) { for (Entry e : REG.values()) if (e.providers.contains(prov)) return e; return null; }

  @SuppressWarnings({"rawtypes", "unchecked"})
  static Object blocking(java.util.function.Function<Object, Object> f) throws Exception {
    return BuildersKt.runBlocking(EmptyCoroutineContext.INSTANCE, (kotlin.jvm.functions.Function2) (scope, cont) -> f.apply(cont));
  }
  static Object invoke(Method m, Object target, Object... args) { try { return m.invoke(target, args); } catch (InvocationTargetException e) { throw new RuntimeException(e.getCause()); } catch (Exception e) { throw new RuntimeException(e); } }

  static Object search(Object prov, String q) throws Exception {
    Method two = null, three = null;
    for (Method m : prov.getClass().getMethods()) if (m.getName().equals("search")) {
      boolean own = m.getDeclaringClass() != Class.forName("com.lagradost.cloudstream3.MainAPI");
      if (m.getParameterCount() == 2 && (two == null || own)) two = m; else if (m.getParameterCount() == 3 && (three == null || own)) three = m;
    }
    boolean twoOwn = two != null && two.getDeclaringClass() != Class.forName("com.lagradost.cloudstream3.MainAPI");
    final Method a = twoOwn || three == null ? two : null, b = three;
    if (a == null && b == null) throw new NoSuchMethodException("search method not found on " + prov.getClass().getName());
    return blocking(c -> a != null ? invoke(a, prov, q, c) : invoke(b, prov, q, 1, c));
  }
  static Object load(Object prov, String url) throws Exception {
    Method m = null; for (Method x : prov.getClass().getMethods()) if (x.getName().equals("load") && x.getParameterCount() == 2 && x.getParameterTypes()[0] == String.class) m = x;
    if (m == null) throw new NoSuchMethodException("load method not found on " + prov.getClass().getName());
    final Method mm = m; return blocking(c -> invoke(mm, prov, url, c));
  }
  static Object home(Object prov) throws Exception {
    Method mp = null;
    for (Method x : prov.getClass().getMethods()) {
      if (x.getName().equals("getMainPage") && x.getParameterCount() == 3) { mp = x; break; }
    }
    if (mp == null) return Collections.emptyList();
    Method getList = null;
    for (Method x : prov.getClass().getMethods()) {
      if (x.getName().equals("getMainPage") && x.getParameterCount() == 0) { getList = x; break; }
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
  static Map<String, Object> links(Entry e, Object prov, String data) throws Exception {
    return links(e, prov, data, 45000);
  }
  @SuppressWarnings({"rawtypes", "unchecked"})
  static Map<String, Object> links(Entry e, Object prov, String data, long waitMs) throws Exception {
    List<Object> links = Collections.synchronizedList(new ArrayList<>()), subs = Collections.synchronizedList(new ArrayList<>());
    Method m = null; for (Method x : prov.getClass().getMethods()) if (x.getName().equals("loadLinks") && x.getParameterCount() == 5) m = x;
    if (m == null) throw new NoSuchMethodException("loadLinks method not found on " + prov.getClass().getName());
    final Method mm = m;
    kotlin.jvm.functions.Function1 onSub = s -> { subs.add(s); return kotlin.Unit.INSTANCE; };
    kotlin.jvm.functions.Function1 onLink = l -> { links.add(l); return kotlin.Unit.INSTANCE; };
    Future<Object> f = POOL.submit(() -> blocking(c -> invoke(mm, prov, data, false, onSub, onLink, c)));
    try { f.get(Math.max(1L, Math.min(45000L, waitMs)), TimeUnit.MILLISECONDS); }
    catch (TimeoutException te) { f.cancel(true); }
    catch (ExecutionException ee) { if (links.isEmpty()) { if (e != null) e.fail.incrementAndGet(); Throwable c2 = ee.getCause(); throw new RuntimeException(c2 == null ? ee : c2); } }
    if (e != null) e.ok.incrementAndGet();
    List<Object> linksSnap;
    synchronized (links) { linksSnap = new ArrayList<>(links); }
    List<Object> subsSnap;
    synchronized (subs) { subsSnap = new ArrayList<>(subs); }
    Map<String, Object> out = new LinkedHashMap<>(); out.put("links", linksSnap); out.put("subs", subsSnap); return out;
  }

  // ---- JSON ----
  static void ser(Object o, StringBuilder sb, int depth, IdentityHashMap<Object, Boolean> path) {
    if (o == null) { sb.append("null"); return; }
    if (o instanceof CharSequence || o instanceof Character) { str(o.toString(), sb); return; }
    if (o instanceof Double) { double d = (Double) o; sb.append(Double.isFinite(d) ? d : "null"); return; }
    if (o instanceof Float) { float f = (Float) o; sb.append(Float.isFinite(f) ? f : "null"); return; }
    if (o instanceof Number || o instanceof Boolean) { sb.append(o); return; }
    if (o instanceof Enum) { str(((Enum<?>) o).name(), sb); return; }
    if (path.containsKey(o) || depth > 4) { str(String.valueOf(o).length() > 120 ? String.valueOf(o).substring(0, 120) : String.valueOf(o), sb); return; }
    path.put(o, true);
    try {
      if (o instanceof Map) { sb.append('{'); boolean f = true; for (Map.Entry<?, ?> e : ((Map<?, ?>) o).entrySet()) { if (!f) sb.append(','); f = false; str(String.valueOf(e.getKey()), sb); sb.append(':'); ser(e.getValue(), sb, depth + 1, path); } sb.append('}'); }
      else if (o instanceof Iterable) {
        sb.append('['); boolean f = true; int n = 0;
        for (Object x : (Iterable<?>) o) { if (n++ >= 1500) break; if (!f) sb.append(','); f = false; ser(x, sb, depth + 1, path); }
        sb.append(']');
      } else if (o.getClass().isArray()) {
        sb.append('['); boolean f = true; int len = Math.min(Array.getLength(o), 1500);
        for (int i = 0; i < len; i++) { if (!f) sb.append(','); f = false; ser(Array.get(o, i), sb, depth + 1, path); }
        sb.append(']');
      } else {
        sb.append('{'); boolean f = true; Set<String> done = new HashSet<>();
        for (Method m : o.getClass().getMethods()) {
          String n = m.getName(); if (m.getParameterCount() != 0 || Modifier.isStatic(m.getModifiers()) || m.getDeclaringClass() == Object.class) continue;
          String prop = n.startsWith("get") && n.length() > 3 ? Character.toLowerCase(n.charAt(3)) + n.substring(4) : (n.startsWith("is") && n.length() > 2 ? Character.toLowerCase(n.charAt(2)) + n.substring(3) : null);
          if (prop == null || SKIP.contains(prop) || !done.add(prop)) continue;
          Object v; try { v = m.invoke(o); } catch (Throwable t) { continue; }
          if (!f) sb.append(','); f = false; str(prop, sb); sb.append(':'); ser(v, sb, depth + 1, path);
        }
        sb.append('}');
      }
    } finally { path.remove(o); }
  }
  static String describe(Throwable t) {
    StringBuilder sb = new StringBuilder(); int n = 0;
    for (Throwable c = t; c != null && n < 5; c = c.getCause(), n++) { StackTraceElement[] st = c.getStackTrace(); sb.append(n > 0 ? " <- " : "").append(c.getClass().getSimpleName()).append(": ").append(String.valueOf(c.getMessage()), 0, Math.min(120, String.valueOf(c.getMessage()).length())); if (st.length > 0) sb.append(" @").append(st[0].getClassName()).append(".").append(st[0].getMethodName()); }
    return sb.toString();
  }
  static void str(String s, StringBuilder sb) {
    sb.append('"');
    for (int i = 0; i < s.length(); i++) { char c = s.charAt(i);
      switch (c) { case '"': sb.append("\\\""); break; case '\\': sb.append("\\\\"); break; case '\n': sb.append("\\n"); break; case '\r': sb.append("\\r"); break; case '\t': sb.append("\\t"); break;
        default: if (c < 0x20) sb.append(String.format("\\u%04x", (int) c)); else sb.append(c); } }
    sb.append('"');
  }
  static String json(Object o) { StringBuilder sb = new StringBuilder(); ser(o, sb, 0, new IdentityHashMap<>()); return sb.toString(); }

  // ---- HTTP ----
  static Map<String, String> query(URI u) {
    Map<String, String> m = new HashMap<>(); String q = u.getRawQuery(); if (q == null) return m;
    for (String kv : q.split("&")) {
      int i = kv.indexOf('='); if (i < 0) continue;
      String rawK = kv.substring(0, i), rawV = kv.substring(i + 1);
      String k, v;
      try { k = URLDecoder.decode(rawK, StandardCharsets.UTF_8); } catch (IllegalArgumentException e) { k = rawK; }
      try { v = URLDecoder.decode(rawV, StandardCharsets.UTF_8); } catch (IllegalArgumentException e) { v = rawV; }
      m.put(k, v);
    }
    return m;
  }
  static void reply(HttpExchange ex, int code, String body) throws IOException {
    byte[] b = body.getBytes(StandardCharsets.UTF_8);
    ex.getResponseHeaders().set("Content-Type", "application/json; charset=utf-8"); ex.sendResponseHeaders(code, b.length);
    try (OutputStream os = ex.getResponseBody()) { os.write(b); }
  }
  static Object timed(Entry e, long ms, Callable<Object> c) throws Exception {
    return timed(e, ms, false, c);
  }
  // cut=true: sure istemcinin son tarihi (dl) yuzunden kisaldi; zaman asimi saglayici hatasi sayilmaz
  static Object timed(Entry e, long ms, boolean cut, Callable<Object> c) throws Exception {
    Future<Object> f = POOL.submit(c);
    try { Object r = f.get(Math.max(1L, ms), TimeUnit.MILLISECONDS); if (e != null) e.ok.incrementAndGet(); return r; }
    catch (TimeoutException t) { f.cancel(true); if (e != null && !cut) e.fail.incrementAndGet(); throw new RuntimeException("timeout"); }
    catch (ExecutionException x) { if (e != null) e.fail.incrementAndGet(); Throwable c2 = x.getCause(); throw new RuntimeException(c2 == null ? x : c2); }
  }
  // Istemcinin gonderdigi son tarih (epoch ms). Istemci vazgectiyse is kuyrukta beklese bile baslamaz,
  // calisan is de son tarihte iptal edilir; boylece onceki taramadan kalan isler yeni taramanin slotlarini tutmaz.
  static long deadlineLeft(Map<String, String> q) {
    String raw = q.get("dl");
    if (raw == null || raw.isEmpty()) return Long.MAX_VALUE;
    try { long dl = Long.parseLong(raw.trim()); return dl > 0 ? dl - System.currentTimeMillis() : Long.MAX_VALUE; }
    catch (NumberFormatException nfe) { return Long.MAX_VALUE; }
  }

  static boolean isSafePublicInetAddress(InetAddress ia) {
    if (ia == null || ia.isAnyLocalAddress() || ia.isLoopbackAddress() || ia.isLinkLocalAddress() || ia.isSiteLocalAddress() || ia.isMulticastAddress()) return false;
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
      int b0 = b[0] & 0xFF, b1 = b[1] & 0xFF, b2 = b[2] & 0xFF, b3 = b[3] & 0xFF;
      int b4 = b[4] & 0xFF, b5 = b[5] & 0xFF, b6 = b[6] & 0xFF, b7 = b[7] & 0xFF;
      int b8 = b[8] & 0xFF, b9 = b[9] & 0xFF, b10 = b[10] & 0xFF, b11 = b[11] & 0xFF;
      if ((b0 & 0xFE) == 0xFC) return false;
      boolean z0_7 = (b0 | b1 | b2 | b3 | b4 | b5 | b6 | b7) == 0;
      if (z0_7 && (b8 | b9 | b10 | b11) == 0) return false;
      if (z0_7 && b8 == 0 && b9 == 0 && b10 == 0xFF && b11 == 0xFF) return false;
      if (z0_7 && b8 == 0xFF && b9 == 0xFF && b10 == 0 && b11 == 0) return false;
      if (b0 == 0x00 && b1 == 0x64 && b2 == 0xFF && b3 == 0x9B && ((b4 | b5 | b6 | b7 | b8 | b9 | b10 | b11) == 0 || (b4 == 0x00 && b5 == 0x01))) return false;
      if (b0 == 0x01 && b1 == 0x00 && (b2 | b3 | b4 | b5 | b6 | b7) == 0) return false;
      if (b0 == 0x20 && b1 == 0x02) return false;
      if (b0 == 0x20 && b1 == 0x01 && ((b2 == 0x00 && b3 == 0x00) || (b2 == 0x0D && b3 == 0xB8) || (b2 == 0x00 && b3 == 0x02 && b4 == 0 && b5 == 0))) return false;
      return true;
    }
    return false;
  }
  static boolean isSafePublicRepoUrl(String raw) {
    try {
      URI u = URI.create(raw.trim().replace(" ", "%20"));
      resolveSafePublicAddress(u);
      return true;
    } catch (Throwable t) { return false; }
  }
  static boolean isBrowserCrossOrigin(HttpExchange ex) {
    String host = ex.getRequestHeaders().getFirst("Host");
    if (host != null && !host.isBlank()) {
      String h = host.trim().toLowerCase(Locale.ROOT);
      if (h.startsWith("[")) {
        if (!h.equals("[::1]") && !h.startsWith("[::1]:")) return true;
      } else {
        int col = h.indexOf(':');
        String hn = col >= 0 ? h.substring(0, col) : h;
        if (!hn.equals("127.0.0.1") && !hn.equals("localhost")) return true;
      }
    }
    String sfs = ex.getRequestHeaders().getFirst("Sec-Fetch-Site");
    if (sfs != null && !sfs.isBlank() && !sfs.equalsIgnoreCase("same-origin") && !sfs.equalsIgnoreCase("none")) return true;
    String orig = ex.getRequestHeaders().getFirst("Origin");
    return orig != null && !orig.isBlank();
  }
  static void handle(HttpExchange ex) throws IOException {
    try {
      URI u = ex.getRequestURI(); String path = u.getPath(); Map<String, String> q = query(u);
      if (path.equals("/health")) {
        int dynCnt = 0; for (Entry e : REG.values()) if ("dyn".equals(e.scope) && e.error == null) dynCnt++;
        reply(ex, 200, "{\"plugins\":" + REG.size() + ",\"dynPlugins\":" + dynCnt + ",\"lastSync\":" + lastSync + ",\"note\":" + json(lastSyncNote) + ",\"dynNote\":" + json(lastDynSyncNote) + "}"); return;
      }
      if (path.equals("/providers")) {
        if (isBrowserCrossOrigin(ex) || !hasValidToken(ex)) { reply(ex, 403, "{\"error\":\"forbidden\"}"); return; }
        List<Object> out = new ArrayList<>();
        for (Entry e : REG.values()) for (Object p : e.providers) {
          Map<String, Object> m = new LinkedHashMap<>(); try { m.put("name", p.getClass().getMethod("getName").invoke(p)); m.put("mainUrl", p.getClass().getMethod("getMainUrl").invoke(p)); } catch (Throwable t) { continue; }
          m.put("plugin", e.name); m.put("version", e.version); m.put("status", e.status); m.put("lang", e.lang); m.put("tvTypes", e.tvTypes); m.put("scope", e.scope); m.put("repoUrl", e.repoUrl); m.put("customCatalog", e.customCatalog); m.put("dynLangs", new ArrayList<>(e.dynLangs)); m.put("ok", e.ok.get()); m.put("fail", e.fail.get()); out.add(m);
        }
        reply(ex, 200, json(out)); return;
      }
      if (path.equals("/sync")) {
        if (isBrowserCrossOrigin(ex) || !hasValidToken(ex)) { reply(ex, 403, "{\"error\":\"forbidden\"}"); return; }
        try { SYNC_EXEC.submit(Host::sync); reply(ex, 200, "{\"started\":true}"); }
        catch (RejectedExecutionException ree) { reply(ex, 503, "{\"error\":\"busy\"}"); }
        return;
      }
      if (path.equals("/dyn-sync") && "POST".equalsIgnoreCase(ex.getRequestMethod())) {
        if (isBrowserCrossOrigin(ex) || !hasValidToken(ex)) { reply(ex, 403, "{\"error\":\"forbidden\"}"); return; }
        byte[] bodyBytes = ex.getRequestBody().readNBytes(131072);
        JsonNode root = bodyBytes.length > 0 ? MAPPER.readTree(bodyBytes) : MAPPER.createObjectNode();
        Map<String, List<String>> reqLangs = new LinkedHashMap<>();
        JsonNode langsNode = root.path("langs");
        if (langsNode.isObject()) {
          Iterator<Map.Entry<String, JsonNode>> it = langsNode.fields();
          while (it.hasNext()) {
            Map.Entry<String, JsonNode> fe = it.next();
            List<String> urls = new ArrayList<>();
            if (fe.getValue().isArray()) for (JsonNode uNode : fe.getValue()) { String us = uNode.asText("").trim(); if (isSafePublicRepoUrl(us)) urls.add(us); }
            if (!urls.isEmpty()) reqLangs.put(fe.getKey(), urls);
          }
        }
        if ("1".equals(q.get("async"))) {
          try { SYNC_EXEC.submit(() -> syncDynamic(reqLangs)); reply(ex, 200, "{\"ok\":true,\"started\":true}"); }
          catch (RejectedExecutionException ree) { reply(ex, 503, "{\"error\":\"busy\"}"); }
        } else {
          reply(ex, 200, json(syncDynamic(reqLangs)));
        }
        return;
      }
      if (isBrowserCrossOrigin(ex) || !hasValidToken(ex)) { reply(ex, 403, "{\"error\":\"forbidden\"}"); return; }
      Object prov = findProvider(q.getOrDefault("p", "")); if (prov == null) { reply(ex, 404, "{\"error\":\"unknown provider\"}"); return; }
      Entry en = entryOf(prov);
      final long left = deadlineLeft(q);
      if (left < 300) { reply(ex, 200, "{\"error\":\"expired\"}"); return; }
      try {
        if (path.equals("/search")) reply(ex, 200, json(timed(en, Math.min(25000L, left), left < 25000L, () -> search(prov, q.get("q")))));
        else if (path.equals("/home")) reply(ex, 200, json(timed(en, Math.min(20000L, left), left < 20000L, () -> home(prov))));
        else if (path.equals("/load")) reply(ex, 200, json(timed(en, Math.min(30000L, left), left < 30000L, () -> load(prov, q.get("url")))));
        else if (path.equals("/links")) reply(ex, 200, json(links(en, prov, q.get("data"), Math.min(45000L, left))));
        else reply(ex, 404, "{\"error\":\"not found\"}");
      } catch (RuntimeException re) { log("ERR " + path + " " + q.getOrDefault("p", "") + ": " + describe(re)); reply(ex, 200, "{\"error\":" + json(describe(re)) + "}"); }
    } catch (Throwable t) { reply(ex, 500, "{\"error\":" + json(String.valueOf(t)) + "}"); }
  }

  public static void main(String[] a) throws Exception {
    int port = Integer.parseInt(env("BB_PORT", "7200"));
    HttpServer s = HttpServer.create(new InetSocketAddress("127.0.0.1", port), 0);
    s.setExecutor(boundedPool(envInt("BB_HTTP_THREADS", IS_TERMUX ? 6 : IS_LOW_MEM ? 8 : 16), "bb-http", false));
    s.createContext("/", Host::handle); s.start();
    log("bigbull host on http://127.0.0.1:" + port);
    SYNC_EXEC.submit(Host::sync);
    ScheduledExecutorService sch = Executors.newSingleThreadScheduledExecutor(r -> { Thread t = new Thread(r, "bb-sched"); t.setDaemon(true); return t; });
    sch.scheduleWithFixedDelay(() -> SYNC_EXEC.submit(() -> { sync(); if (!DYN_REPOS.isEmpty()) syncDynamic(new LinkedHashMap<>(DYN_REPOS)); }), SYNC_MS, SYNC_MS, TimeUnit.MILLISECONDS);
    sch.scheduleWithFixedDelay(Host::evictOkHttpPools, 5, 5, TimeUnit.MINUTES);
  }
}

