
package android.content;
import java.util.*;
public class Context {
  private final Map<String, SharedPreferences> prefs = new HashMap<>();
  public Context getApplicationContext() { return this; }
  public String getPackageName() { return "com.lagradost.cloudstream3"; }
  public synchronized SharedPreferences getSharedPreferences(String name, int mode) { return prefs.computeIfAbsent(name, n -> new MemPrefs()); }
  public android.content.res.Resources getResources() { return null; }
  private final android.app.ActivityManager activityManager = new android.app.ActivityManager();
  private final android.content.pm.PackageManager packageManager = new android.content.pm.PackageManager();
  public Object getSystemService(String name) {
    if ("activity".equals(name)) return activityManager;
    return null;
  }
  public <T> T getSystemService(Class<T> serviceClass) {
    if (serviceClass == android.app.ActivityManager.class) return serviceClass.cast(activityManager);
    return null;
  }
  public android.os.Looper getMainLooper() { return android.os.Looper.getMainLooper(); }
  public ContentResolver getContentResolver() { return null; }
  public android.content.res.AssetManager getAssets() { return null; }
  public android.content.pm.PackageManager getPackageManager() { return packageManager; }
  public ClassLoader getClassLoader() { return Context.class.getClassLoader(); }
  public java.io.File getExternalCacheDir() { return ctxDir("ctx-ext-cache"); }
  public java.io.File getExternalFilesDir(String type) { return ctxDir(type == null || type.isBlank() ? "ctx-ext-files" : ("ctx-ext-files-" + type.replaceAll("[^A-Za-z0-9._-]", "_"))); }
  private static java.io.File ctxDir(String sub) {
    String base = System.getenv("BB_CACHE");
    if (base == null || base.isBlank()) base = "cache";
    java.io.File d = new java.io.File(base, sub).getAbsoluteFile();
    if (!d.exists()) d.mkdirs();
    return d;
  }
  public java.io.File getFilesDir() { return ctxDir("ctx-files"); }
  public java.io.File getCacheDir() { return ctxDir("ctx-cache"); }
  public static class MemPrefs implements SharedPreferences {
    final Map<String, Object> m = Collections.synchronizedMap(new HashMap<>());
    public Map<String, ?> getAll() { synchronized (m) { return new HashMap<>(m); } }
    public String getString(String k, String d) { Object v = m.get(k); return v instanceof String ? (String) v : d; }
    public Set<String> getStringSet(String k, Set<String> d) { Object v = m.get(k); return v instanceof Set ? (Set<String>) v : d; }
    public int getInt(String k, int d) { Object v = m.get(k); return v instanceof Integer ? (Integer) v : d; }
    public long getLong(String k, long d) { Object v = m.get(k); return v instanceof Long ? (Long) v : d; }
    public float getFloat(String k, float d) { Object v = m.get(k); return v instanceof Float ? (Float) v : d; }
    public boolean getBoolean(String k, boolean d) { Object v = m.get(k); return v instanceof Boolean ? (Boolean) v : d; }
    public boolean contains(String k) { return m.containsKey(k); }
    public Editor edit() { return new Ed(); }
    public void registerOnSharedPreferenceChangeListener(OnSharedPreferenceChangeListener l) {}
    public void unregisterOnSharedPreferenceChangeListener(OnSharedPreferenceChangeListener l) {}
    class Ed implements Editor {
      public Editor putString(String k, String v) { m.put(k, v); return this; }
      public Editor putStringSet(String k, Set<String> v) { m.put(k, v); return this; }
      public Editor putInt(String k, int v) { m.put(k, v); return this; }
      public Editor putLong(String k, long v) { m.put(k, v); return this; }
      public Editor putFloat(String k, float v) { m.put(k, v); return this; }
      public Editor putBoolean(String k, boolean v) { m.put(k, v); return this; }
      public Editor remove(String k) { m.remove(k); return this; }
      public Editor clear() { m.clear(); return this; }
      public boolean commit() { return true; }
      public void apply() {}
    }
  }
}
