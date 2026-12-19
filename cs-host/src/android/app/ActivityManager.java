package android.app;

import android.os.Parcel;
import android.os.Parcelable;

/** Minimal JVM stub for Android's ActivityManager so plugins inspecting device RAM initialize cleanly. */
public class ActivityManager {
  public ActivityManager() {}

  public static class MemoryInfo implements Parcelable {
    public static final Parcelable.Creator<MemoryInfo> CREATOR = null;
    public long advertisedMem;
    public long availMem;
    public long freeMem;
    public boolean lowMemory;
    public long threshold;
    public long totalMem;

    public MemoryInfo() {}
    public int describeContents() { return 0; }
    public void readFromParcel(Parcel source) {}
    public void writeToParcel(Parcel dest, int flags) {}
  }

  public void getMemoryInfo(MemoryInfo outInfo) {
    if (outInfo == null) return;
    Runtime rt = Runtime.getRuntime();
    long total = Math.max(rt.maxMemory(), 2L * 1024L * 1024L * 1024L);
    long avail = Math.max(rt.maxMemory() - (rt.totalMemory() - rt.freeMemory()), 512L * 1024L * 1024L);
    outInfo.totalMem = total;
    outInfo.advertisedMem = total;
    outInfo.availMem = avail;
    outInfo.freeMem = avail;
    outInfo.threshold = 128L * 1024L * 1024L;
    outInfo.lowMemory = false;
  }

  public int getMemoryClass() { return 512; }
  public int getLargeMemoryClass() { return 1024; }
  public boolean isLowRamDevice() { return false; }
  public static boolean isLowMemoryKillReportSupported() { return false; }
}
