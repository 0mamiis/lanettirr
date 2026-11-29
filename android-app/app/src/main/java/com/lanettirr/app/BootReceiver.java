package com.lanettirr.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;

/**
 * Optional auto-start on device boot (disabled by default; ideal for Android TV Box / home server).
 */
public final class BootReceiver extends BroadcastReceiver {
    private static final String PREFS = "lanettirr_prefs";
    private static final String KEY_AUTO_BOOT = "auto_start_boot";

    public static boolean isAutoStartEnabled(Context ctx) {
        if (ctx == null) return false;
        try {
            SharedPreferences sp = ctx.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            return sp.getBoolean(KEY_AUTO_BOOT, false);
        } catch (Throwable ignored) {
            return false;
        }
    }

    public static void setAutoStartEnabled(Context ctx, boolean enabled) {
        if (ctx == null) return;
        try {
            SharedPreferences sp = ctx.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            sp.edit().putBoolean(KEY_AUTO_BOOT, enabled).apply();
        } catch (Throwable ignored) {}
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) return;
        String action = intent.getAction();
        if (!Intent.ACTION_BOOT_COMPLETED.equals(action)
            && !"android.intent.action.QUICKBOOT_POWERON".equals(action)
            && !"com.htc.intent.action.QUICKBOOT_POWERON".equals(action)) {
            return;
        }
        if (!isAutoStartEnabled(context)) return;
        try {
            LogBuffer.add("boot", "Device booted; starting LanettirrService...");
            LanettirrService.startService(context.getApplicationContext());
        } catch (Throwable t) {
            LogBuffer.add("boot", "Auto-start skipped: " + t.getMessage());
        }
    }
}
