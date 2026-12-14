package com.lanettirr.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import org.json.JSONObject;

/**
 * Auto-start on device boot / package update (enabled by default; synced with mega-bridge/saved-config.json).
 */
public final class BootReceiver extends BroadcastReceiver {
    private static final String PREFS = "lanettirr_prefs";
    private static final String KEY_AUTO_BOOT = "auto_start_boot";
    private static final String KEY_AUTO_BOOT_TS = "auto_start_boot_ts";
    private static final Object CONFIG_LOCK = new Object();

    private static File getSavedConfigFile(Context ctx) {
        File appRootDir = new File(ctx.getApplicationContext().getFilesDir(), "app");
        return new File(new File(appRootDir, "mega-bridge"), "saved-config.json");
    }

    private static String readUtf8File(File file) throws Exception {
        try (FileInputStream fis = new FileInputStream(file);
             ByteArrayOutputStream bos = new ByteArrayOutputStream()) {
            byte[] buf = new byte[4096];
            int n;
            while ((n = fis.read(buf)) != -1) {
                bos.write(buf, 0, n);
            }
            return new String(bos.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    public static boolean isAutoStartEnabled(Context ctx) {
        if (ctx == null) return true;
        try {
            Context appCtx = ctx.getApplicationContext();
            SharedPreferences sp = appCtx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            boolean hasPref = sp.contains(KEY_AUTO_BOOT);
            boolean prefVal = sp.getBoolean(KEY_AUTO_BOOT, true);
            long prefTs = sp.getLong(KEY_AUTO_BOOT_TS, 0L);

            synchronized (CONFIG_LOCK) {
                File cfgFile = getSavedConfigFile(appCtx);
                if (cfgFile.isFile()) {
                    try {
                        String raw = readUtf8File(cfgFile).trim();
                        if (!raw.isEmpty()) {
                            JSONObject obj = new JSONObject(raw);
                            Object val = obj.opt("autoStart");
                            if (val instanceof Boolean) {
                                boolean cfgVal = (Boolean) val;
                                long cfgTs = obj.optLong("autoStartUpdatedAt", 0L);
                                if (!hasPref || cfgTs > prefTs) {
                                    sp.edit()
                                        .putBoolean(KEY_AUTO_BOOT, cfgVal)
                                        .putLong(KEY_AUTO_BOOT_TS, Math.max(0L, cfgTs))
                                        .apply();
                                    return cfgVal;
                                }
                            }
                        }
                    } catch (Throwable ignored) {}
                }
            }
            return prefVal;
        } catch (Throwable ignored) {
            return true;
        }
    }

    public static void setAutoStartEnabled(Context ctx, boolean enabled) {
        if (ctx == null) return;
        long now = System.currentTimeMillis();
        Context appCtx = ctx.getApplicationContext();
        try {
            SharedPreferences sp = appCtx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            sp.edit()
                .putBoolean(KEY_AUTO_BOOT, enabled)
                .putLong(KEY_AUTO_BOOT_TS, now)
                .apply();
        } catch (Throwable ignored) {}

        try {
            synchronized (CONFIG_LOCK) {
                File cfgFile = getSavedConfigFile(appCtx);
                File parent = cfgFile.getParentFile();
                if (parent != null && (cfgFile.isFile() || parent.isDirectory())) {
                    JSONObject obj = new JSONObject();
                    if (cfgFile.isFile()) {
                        try {
                            String raw = readUtf8File(cfgFile).trim();
                            if (!raw.isEmpty()) {
                                obj = new JSONObject(raw);
                            }
                        } catch (Throwable ignored) {
                            obj = new JSONObject();
                        }
                    }
                    obj.put("autoStart", enabled);
                    obj.put("autoStartUpdatedAt", now);
                    byte[] out = (obj.toString(2) + "\n").getBytes(StandardCharsets.UTF_8);
                    File tmp = new File(parent, "saved-config.json.tmp");
                    try (FileOutputStream fos = new FileOutputStream(tmp)) {
                        fos.write(out);
                        fos.getFD().sync();
                    }
                    if (!tmp.renameTo(cfgFile)) {
                        try (FileOutputStream fos = new FileOutputStream(cfgFile)) {
                            fos.write(out);
                            fos.getFD().sync();
                        }
                        //noinspection ResultOfMethodCallIgnored
                        tmp.delete();
                    }
                }
            }
        } catch (Throwable ignored) {}
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) return;
        String action = intent.getAction();
        if (!Intent.ACTION_BOOT_COMPLETED.equals(action)
            && !"android.intent.action.QUICKBOOT_POWERON".equals(action)
            && !"com.htc.intent.action.QUICKBOOT_POWERON".equals(action)
            && !Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)) {
            return;
        }
        if (!isAutoStartEnabled(context)) return;
        try {
            LogBuffer.add("boot", "Trigger (" + action + "); starting LanettirrService...");
            LanettirrService.startService(context.getApplicationContext());
        } catch (Throwable t) {
            LogBuffer.add("boot", "Auto-start skipped: " + t.getMessage());
        }
    }
}
