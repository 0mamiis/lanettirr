package android.content.pm;

/** Minimal JVM stub for Android's PackageManager (e.g. hasSystemFeature checks). */
public class PackageManager {
  public PackageManager() {}
  public boolean hasSystemFeature(String name) { return false; }
  public boolean hasSystemFeature(String name, int version) { return false; }
  public String getInstallerPackageName(String packageName) { return null; }
}
