package android.os;

/** Minimal JVM stub for android.os.Build so plugins checking Build.* / VERSION.SDK_INT don't hit null/0 stubs. */
public class Build {
  public static final String UNKNOWN = "unknown";
  public static final String BOARD = "generic";
  public static final String BOOTLOADER = "unknown";
  public static final String BRAND = "google";
  public static final String CPU_ABI = "arm64-v8a";
  public static final String CPU_ABI2 = "armeabi-v7a";
  public static final String DEVICE = "generic_arm64";
  public static final String DISPLAY = "UP1A.231005.007";
  public static final String FINGERPRINT = "google/sdk_gphone64/generic_arm64:14/UP1A.231005.007/10754064:user/release-keys";
  public static final String HARDWARE = "ranchu";
  public static final String HOST = "localhost";
  public static final String ID = "UP1A.231005.007";
  public static final String MANUFACTURER = "Google";
  public static final String MODEL = "Pixel 8";
  public static final String PRODUCT = "sdk_gphone64";
  public static final String RADIO = "unknown";
  public static final String SERIAL = "unknown";
  public static final String TAGS = "release-keys";
  public static final long TIME = 1700000000000L;
  public static final String TYPE = "user";
  public static final String USER = "android-build";
  public static final String[] SUPPORTED_ABIS = new String[]{"arm64-v8a", "armeabi-v7a"};
  public static final String[] SUPPORTED_32_BIT_ABIS = new String[]{"armeabi-v7a"};
  public static final String[] SUPPORTED_64_BIT_ABIS = new String[]{"arm64-v8a"};

  public static String getRadioVersion() { return UNKNOWN; }

  public static class VERSION {
    public static final String BASE_OS = "";
    public static final String CODENAME = "REL";
    public static final String INCREMENTAL = "10754064";
    public static final int MEDIA_PERFORMANCE_CLASS = 0;
    public static final int PREVIEW_SDK_INT = 0;
    public static final String RELEASE = "14";
    public static final String RELEASE_OR_CODENAME = "14";
    public static final String RELEASE_OR_PREVIEW_DISPLAY = "14";
    public static final String SDK = "0";
    public static final int SDK_INT = 0;
    public static final String SECURITY_PATCH = "2024-01-05";
  }

  public static class VERSION_CODES {
    public static final int BASE = 1;
    public static final int LOLLIPOP = 21;
    public static final int M = 23;
    public static final int N = 24;
    public static final int O = 26;
    public static final int P = 28;
    public static final int Q = 29;
    public static final int R = 30;
    public static final int S = 31;
    public static final int TIRAMISU = 33;
    public static final int UPSIDE_DOWN_CAKE = 34;
    public static final int VANILLA_ICE_CREAM = 35;
  }
}
