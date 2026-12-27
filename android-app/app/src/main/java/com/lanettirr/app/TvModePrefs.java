package com.lanettirr.app;

import android.app.UiModeManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.res.Configuration;

public final class TvModePrefs {
    private static final String PREFS = "lanettirr_tv_prefs";
    private static final String KEY_TV_OVERRIDE = "tv_mode_override"; // auto | on | off
    private static final String KEY_LAN_ADMIN = "tv_lan_admin";
    private static final String KEY_PAIR_TOKEN = "tv_pair_token";

    private TvModePrefs() {}

    public static boolean isHardwareTv(Context ctx) {
        if (ctx == null) return false;
        try {
            UiModeManager uiMode = (UiModeManager) ctx.getSystemService(Context.UI_MODE_SERVICE);
            if (uiMode != null && uiMode.getCurrentModeType() == Configuration.UI_MODE_TYPE_TELEVISION) {
                return true;
            }
        } catch (Throwable ignored) {}
        try {
            PackageManager pm = ctx.getPackageManager();
            if (pm != null) {
                if (pm.hasSystemFeature(PackageManager.FEATURE_LEANBACK)) return true;
                if (!pm.hasSystemFeature(PackageManager.FEATURE_TOUCHSCREEN)) return true;
            }
        } catch (Throwable ignored) {}
        return false;
    }

    public static String getTvModeOverride(Context ctx) {
        if (ctx == null) return "auto";
        SharedPreferences sp = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String v = sp.getString(KEY_TV_OVERRIDE, "auto");
        if ("on".equals(v) || "off".equals(v)) return v;
        return "auto";
    }

    public static void setTvModeOverride(Context ctx, String mode) {
        if (ctx == null) return;
        String clean = ("on".equals(mode) || "off".equals(mode)) ? mode : "auto";
        SharedPreferences sp = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        SharedPreferences.Editor ed = sp.edit().putString(KEY_TV_OVERRIDE, clean);
        if ("on".equals(clean) && !sp.contains(KEY_LAN_ADMIN)) {
            ed.putBoolean(KEY_LAN_ADMIN, true);
        }
        ed.apply();
    }

    public static boolean isTvMode(Context ctx) {
        String ov = getTvModeOverride(ctx);
        if ("on".equals(ov)) return true;
        if ("off".equals(ov)) return false;
        return isHardwareTv(ctx);
    }

    public static boolean isTvLanAdminEnabled(Context ctx) {
        if (ctx == null) return false;
        SharedPreferences sp = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        if (sp.contains(KEY_LAN_ADMIN)) {
            return sp.getBoolean(KEY_LAN_ADMIN, false);
        }
        return isTvMode(ctx);
    }

    public static void setTvLanAdminEnabled(Context ctx, boolean enabled) {
        if (ctx == null) return;
        SharedPreferences.Editor ed = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit()
            .putBoolean(KEY_LAN_ADMIN, enabled);
        // Turning remote setup off signs every phone out.
        if (!enabled) ed.remove(KEY_PAIR_TOKEN);
        ed.apply();
    }

    /** Kept across restarts so a phone that scanned the QR once stays signed in. */
    public static synchronized String getOrCreatePairToken(Context ctx) {
        SharedPreferences sp = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        String token = sp.getString(KEY_PAIR_TOKEN, "");
        if (token == null || !token.matches("[0-9a-f]{32}")) {
            byte[] raw = new byte[16];
            new java.security.SecureRandom().nextBytes(raw);
            StringBuilder sb = new StringBuilder(32);
            for (byte b : raw) sb.append(String.format(java.util.Locale.ROOT, "%02x", b));
            token = sb.toString();
            sp.edit().putString(KEY_PAIR_TOKEN, token).apply();
        }
        return token;
    }
}

