package com.lanettirr.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.util.Enumeration;
import java.util.concurrent.CopyOnWriteArraySet;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class LanettirrService extends Service {
    public static final String ACTION_START = "com.lanettirr.app.START";
    public static final String ACTION_STOP = "com.lanettirr.app.STOP";
    public static final String ACTION_RESTART = "com.lanettirr.app.RESTART";
    public static final String ACTION_OTA_UPDATE = "com.lanettirr.app.OTA_UPDATE";
    public static final String EXTRA_TARGET_VERSION = "target_version";

    private static final String CHANNEL_ID = "lanettirr_service";
    private static final int NOTIF_ID = 17410;

    public static final class StatusSnapshot {
        public final String phase;
        public final boolean csReady;
        public final boolean egressReady;
        public final boolean kraptorReady;
        public final boolean trhubReady;
        public final boolean megaReady;
        public final int csPlugins;
        public final String detail;
        public final String error;

        public StatusSnapshot(String phase, boolean csReady, boolean egressReady, boolean kraptorReady,
                              boolean trhubReady, boolean megaReady, int csPlugins, String detail, String error) {
            this.phase = phase;
            this.csReady = csReady;
            this.egressReady = egressReady;
            this.kraptorReady = kraptorReady;
            this.trhubReady = trhubReady;
            this.megaReady = megaReady;
            this.csPlugins = csPlugins;
            this.detail = detail;
            this.error = error;
        }

        public int readyCount() {
            int c = 0;
            if (csReady) c++;
            if (egressReady) c++;
            if (kraptorReady) c++;
            if (trhubReady) c++;
            if (megaReady) c++;
            return c;
        }

        public boolean isActive() {
            return "EXTRACTING".equals(phase) || "STARTING".equals(phase) || "RUNNING".equals(phase);
        }
    }

    public interface StateListener {
        void onStateChanged(StatusSnapshot snapshot);
    }

    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static final CopyOnWriteArraySet<StateListener> LISTENERS = new CopyOnWriteArraySet<>();
    private static volatile StatusSnapshot currentState = new StatusSnapshot(
        "STOPPED", false, false, false, false, false, 0, "Durduruldu", null
    );
    private static volatile boolean userStopped = false;

    public static StatusSnapshot getState() { return currentState; }
    public static boolean wasUserStopped() { return userStopped; }

    public static void addListener(StateListener l) {
        if (l != null) {
            LISTENERS.add(l);
            final StatusSnapshot snap = currentState;
            MAIN.post(() -> l.onStateChanged(snap));
        }
    }

    public static void removeListener(StateListener l) {
        if (l != null) LISTENERS.remove(l);
    }

    public static void startService(Context ctx) {
        userStopped = false;
        Intent i = new Intent(ctx, LanettirrService.class);
        i.setAction(ACTION_START);
        if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(i);
        else ctx.startService(i);
    }

    public static void stopService(Context ctx) {
        userStopped = true;
        Intent i = new Intent(ctx, LanettirrService.class);
        i.setAction(ACTION_STOP);
        try {
            ctx.startService(i);
        } catch (IllegalStateException e) {
            ctx.stopService(new Intent(ctx, LanettirrService.class));
        }
    }

    public static void restartService(Context ctx) {
        userStopped = false;
        Intent i = new Intent(ctx, LanettirrService.class);
        i.setAction(ACTION_RESTART);
        if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(i);
        else ctx.startService(i);
    }

    public static void requestOtaUpdate(Context ctx, String targetVersion) {
        Intent i = new Intent(ctx, LanettirrService.class);
        i.setAction(ACTION_OTA_UPDATE);
        if (targetVersion != null && !targetVersion.trim().isEmpty()) {
            i.putExtra(EXTRA_TARGET_VERSION, targetVersion.trim());
        }
        if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(i);
        else ctx.startService(i);
    }

    private final ExecutorService lifecyclePool = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "lanettirr-lifecycle");
        t.setDaemon(true);
        return t;
    });

    private NodeProcessManager nodeManager;
    private CsHostNativeServer csHost;
    private PowerManager.WakeLock wakeLock;
    private WifiManager.WifiLock wifiLock;
    private volatile boolean started = false;
    private volatile boolean otaInProgress = false;

    @Override
    public void onCreate() {
        super.onCreate();
        nodeManager = new NodeProcessManager(this);
        ensureChannel();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent != null ? intent.getAction() : ACTION_START;
        if (ACTION_STOP.equals(action)) {
            userStopped = true;
            lifecyclePool.execute(() -> {
                stopAllInternal();
                try {
                    if (Build.VERSION.SDK_INT >= 24) stopForeground(STOP_FOREGROUND_REMOVE);
                    else stopForeground(true);
                } catch (Throwable ignored) {}
                stopSelf();
            });
            return START_NOT_STICKY;
        }

        startForegroundCompat("Başlatılıyor...");

        if (ACTION_OTA_UPDATE.equals(action)) {
            final String reqVer = intent != null ? intent.getStringExtra(EXTRA_TARGET_VERSION) : null;
            lifecyclePool.execute(() -> performOtaUpdateInternal(reqVer));
        } else if (ACTION_RESTART.equals(action)) {
            lifecyclePool.execute(() -> {
                stopAllInternal();
                startAllInternal();
            });
        } else {
            lifecyclePool.execute(() -> {
                if (!started) startAllInternal();
                else publishState("RUNNING", null);
            });
        }
        return START_STICKY;
    }

    private void performOtaUpdateInternal(String requestedVersion) {
        if (otaInProgress) return;
        otaInProgress = true;
        java.io.File bundleFile = null;
        try {
            nodeManager.writeUpdateStatus(true, "check", 8, "Güncelleme kontrol ediliyor...", false, null, requestedVersion);
            ApkUpdater.UpdateInfo info = ApkUpdater.checkForUpdateSync(this);
            if (info.error != null) {
                nodeManager.writeUpdateStatus(false, "error", 0, "", false, info.error, requestedVersion);
                return;
            }
            if (!info.otaAvailable) {
                String msg = info.updateAvailable ? "APK güncellemesi gerekiyor" : "Zaten güncel";
                nodeManager.writeUpdateStatus(false, info.updateAvailable ? "error" : "idle", 0, msg, false, info.updateAvailable ? msg : null, info.latestVersion);
                return;
            }
            final String targetVer = info.latestVersion;
            bundleFile = ApkUpdater.downloadAndVerifyBundleSync(this, info, (pct, stg, txt) ->
                nodeManager.writeUpdateStatus(true, stg, pct, txt, false, null, targetVer)
            );
            nodeManager.writeUpdateStatus(true, "extract", 78, "Dosyalar uygulanıyor...", false, null, targetVer);
            stopAllInternal();
            nodeManager.applyOtaBundle(bundleFile, targetVer);
            nodeManager.writeUpdateStatus(true, "restart", 90, "Servisler yeniden başlatılıyor...", false, null, targetVer);
            startAllInternal();
            if (!nodeManager.isMegaReady()) {
                LogBuffer.add("updater", "OTA restart failed; rolling back to built-in bundle!");
                stopAllInternal();
                nodeManager.rollbackToBuiltinBundle();
                startAllInternal();
                nodeManager.writeUpdateStatus(false, "error", 0, "", false, "OTA başlatılamadı, eski sürüme dönüldü", targetVer);
                return;
            }
            nodeManager.writeUpdateStatus(false, "done", 100, "Güncellendi", true, null, targetVer);
            LogBuffer.add("updater", "OTA update complete: v" + targetVer);
        } catch (Throwable t) {
            String err = t.getMessage() != null ? t.getMessage() : t.getClass().getSimpleName();
            LogBuffer.add("updater", "OTA failed: " + err);
            if (!started) {
                try { nodeManager.rollbackToBuiltinBundle(); startAllInternal(); } catch (Throwable ignored) {}
            }
            nodeManager.writeUpdateStatus(false, "error", 0, "", false, err, requestedVersion);
        } finally {
            if (bundleFile != null && bundleFile.exists()) bundleFile.delete();
            otaInProgress = false;
        }
    }

    private void startAllInternal() {
        if (started) return;
        started = true;
        acquireLocks();
        LogBuffer.add("service", "Starting Lanettirr stack...");
        publishState("EXTRACTING", null);

        try {
            nodeManager.ensureExtracted(() -> publishState(nodeManager.isExtracting() ? "EXTRACTING" : "STARTING", null));

            // Yalnizca Nuvio'nun baglandigi 17410 sabit; dolu ise Lanettirr buyuk ihtimalle baska bir yerde zaten calisiyor.
            int busyPort = nodeManager.findBusyPort(NodeProcessManager.MEGA_PORT);
            if (busyPort > 0) {
                String msg = "Port :" + busyPort + " kullanımda. Lanettirr başka bir yerde zaten çalışıyor olabilir (Termux sürümü ya da eski bir oturum). "
                    + "Termux kullanıyorsanız 'lanettirr-stop' yazın; kullanmıyorsanız uygulamayı Durdur ile kapatıp tekrar Başlat'a basın, düzelmezse cihazı yeniden başlatın.";
                LogBuffer.add("service", "PORT_CONFLICT: " + msg);
                started = false;
                releaseLocks();
                publishState("ERROR", msg);
                if (!otaInProgress) {
                    try { stopForeground(STOP_FOREGROUND_REMOVE); } catch (Throwable ignored) {}
                    stopSelf();
                }
                return;
            }
            // Ic portlardan biri baska bir uygulamada ise (or. Google TV'de AirPlay alicisi :7000) bos bir porta gec
            String moved = nodeManager.resolveInternalPorts();
            if (!moved.isEmpty()) LogBuffer.add("service", "Dolu port atlandi, yeni portlar: " + moved);

            publishState("STARTING", null);
            csHost = new CsHostNativeServer(this, nodeManager.getAppRootDir(), NodeProcessManager.getBbPort(), nodeManager.getCsHostToken());
            try {
                csHost.start();
                LogBuffer.add("cs-host", "Native ART CS host started on :" + NodeProcessManager.getBbPort());
            } catch (Throwable e) {
                LogBuffer.add("cs-host", "WARN: CS host failed: " + e.getMessage());
            }
            publishState("STARTING", null);

            nodeManager.startAll(() -> publishState(nodeManager.isMegaReady() ? "RUNNING" : "STARTING", nodeManager.getLastError()));

            if (nodeManager.isMegaReady()) {
                publishState("RUNNING", null);
                LogBuffer.add("service", "Lanettirr ready at http://127.0.0.1:17410/configure");
            } else {
                String err = nodeManager.getLastError();
                if (err == null) err = "Servisler başlatılamadı";
                cleanupFailedStart();
                publishState("ERROR", err);
                if (!otaInProgress) {
                    try { stopForeground(STOP_FOREGROUND_REMOVE); } catch (Throwable ignored) {}
                    stopSelf();
                }
            }
        } catch (Throwable e) {
            LogBuffer.add("service", "ERROR: " + e.getMessage());
            cleanupFailedStart();
            publishState("ERROR", e.getMessage());
            if (!otaInProgress) {
                try { stopForeground(STOP_FOREGROUND_REMOVE); } catch (Throwable ignored) {}
                stopSelf();
            }
        }
    }

    private void cleanupFailedStart() {
        started = false;
        try {
            if (nodeManager != null) nodeManager.stopAll();
        } catch (Throwable ignored) {}
        try {
            if (csHost != null) {
                csHost.stop();
                csHost = null;
            }
        } catch (Throwable ignored) {}
        releaseLocks();
    }

    private void stopAllInternal() {
        started = false;
        publishState("STOPPING", null);
        LogBuffer.add("service", "Stopping Lanettirr stack...");
        try {
            if (nodeManager != null) nodeManager.stopAll();
        } catch (Throwable ignored) {}
        try {
            if (csHost != null) {
                csHost.stop();
                csHost = null;
            }
        } catch (Throwable ignored) {}
        releaseLocks();
        publishState("STOPPED", null);
    }

    private void publishState(String phase, String error) {
        boolean csR = csHost != null && csHost.isRunning();
        int csPlug = csHost != null ? csHost.getLoadedPluginCount() : 0;
        boolean egR = nodeManager != null && nodeManager.isEgressReady();
        boolean krR = nodeManager != null && nodeManager.isKraptorReady();
        boolean trR = nodeManager != null && nodeManager.isTrhubReady();
        boolean mgR = nodeManager != null && nodeManager.isMegaReady();

        int ready = (csR ? 1 : 0) + (egR ? 1 : 0) + (krR ? 1 : 0) + (trR ? 1 : 0) + (mgR ? 1 : 0);
        String detail;
        if ("EXTRACTING".equals(phase)) {
            detail = "Dosyalar hazırlanıyor...";
        } else if ("STARTING".equals(phase)) {
            detail = "Başlatılıyor (" + ready + "/5)...";
        } else if ("RUNNING".equals(phase)) {
            String ip = getLanIp();
            detail = ready + "/5 Hazır" + (ip != null ? " • " + ip + ":17410" : " • :17410");
        } else if ("STOPPING".equals(phase)) {
            detail = "Durduruluyor...";
        } else if ("ERROR".equals(phase)) {
            detail = "Hata (" + ready + "/5)";
        } else {
            detail = "Durduruldu";
        }

        final StatusSnapshot snap = new StatusSnapshot(phase, csR, egR, krR, trR, mgR, csPlug, detail, error);
        currentState = snap;

        if ("EXTRACTING".equals(phase) || "STARTING".equals(phase) || "RUNNING".equals(phase) || "ERROR".equals(phase)) {
            updateNotification(detail);
        }

        MAIN.post(() -> {
            for (StateListener l : LISTENERS) {
                try { l.onStateChanged(snap); } catch (Throwable ignored) {}
            }
        });
    }

    private void ensureChannel() {
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel ch = new NotificationChannel(
                CHANNEL_ID,
                "Lanettirr Sunucu",
                NotificationManager.IMPORTANCE_LOW
            );
            ch.setDescription("Lanettirr yerel medya sunucusu durumu");
            ch.setShowBadge(false);
            NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            if (nm != null) nm.createNotificationChannel(ch);
        }
    }

    private Notification buildNotification(String text) {
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0);

        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent openPi = PendingIntent.getActivity(this, 1, openIntent, piFlags);

        Intent stopIntent = new Intent(this, LanettirrService.class);
        stopIntent.setAction(ACTION_STOP);
        PendingIntent stopPi = PendingIntent.getService(this, 2, stopIntent, piFlags);

        Notification.Builder b = Build.VERSION.SDK_INT >= 26
            ? new Notification.Builder(this, CHANNEL_ID)
            : new Notification.Builder(this);

        b.setSmallIcon(R.mipmap.ic_launcher)
         .setContentTitle("Lanettirr")
         .setContentText(text)
         .setOngoing(true)
         .setContentIntent(openPi)
         .addAction(new Notification.Action.Builder(0, "Durdur", stopPi).build());

        return b.build();
    }

    private void startForegroundCompat(String text) {
        Notification n = buildNotification(text);
        try {
            if (Build.VERSION.SDK_INT >= 34) {
                startForeground(NOTIF_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
            } else {
                startForeground(NOTIF_ID, n);
            }
        } catch (Throwable e) {
            LogBuffer.add("service", "startForeground warning: " + e.getMessage());
            if (Build.VERSION.SDK_INT >= 34) {
                stopSelf();
            } else {
                startForeground(NOTIF_ID, n);
            }
        }
    }

    private void updateNotification(String text) {
        try {
            NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            if (nm != null) nm.notify(NOTIF_ID, buildNotification(text));
        } catch (Throwable ignored) {}
    }

    private void acquireLocks() {
        try {
            PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
            if (pm != null && (wakeLock == null || !wakeLock.isHeld())) {
                wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "lanettirr:server");
                wakeLock.setReferenceCounted(false);
                wakeLock.acquire();
            }
        } catch (Throwable ignored) {}
        try {
            WifiManager wm = (WifiManager) getApplicationContext().getSystemService(WIFI_SERVICE);
            if (wm != null && (wifiLock == null || !wifiLock.isHeld())) {
                int mode = Build.VERSION.SDK_INT >= 29
                    ? WifiManager.WIFI_MODE_FULL_LOW_LATENCY
                    : WifiManager.WIFI_MODE_FULL_HIGH_PERF;
                wifiLock = wm.createWifiLock(mode, "lanettirr:wifi");
                wifiLock.setReferenceCounted(false);
                wifiLock.acquire();
            }
        } catch (Throwable ignored) {}
    }

    private void releaseLocks() {
        try { if (wakeLock != null && wakeLock.isHeld()) wakeLock.release(); } catch (Throwable ignored) {}
        wakeLock = null;
        try { if (wifiLock != null && wifiLock.isHeld()) wifiLock.release(); } catch (Throwable ignored) {}
        wifiLock = null;
    }

    public static String getLanIp() {
        try {
            Enumeration<NetworkInterface> nics = NetworkInterface.getNetworkInterfaces();
            String fallback = null;
            while (nics != null && nics.hasMoreElements()) {
                NetworkInterface nic = nics.nextElement();
                if (!nic.isUp() || nic.isLoopback() || nic.isVirtual()) continue;
                String name = nic.getName().toLowerCase();
                if (name.startsWith("tun") || name.startsWith("tap") || name.startsWith("ppp") || name.startsWith("rmnet")) continue;
                Enumeration<InetAddress> addrs = nic.getInetAddresses();
                while (addrs.hasMoreElements()) {
                    InetAddress a = addrs.nextElement();
                    if (a instanceof Inet4Address && !a.isLoopbackAddress() && a.isSiteLocalAddress()) {
                        String ip = a.getHostAddress();
                        if (name.startsWith("wlan") || name.startsWith("eth")) return ip;
                        if (fallback == null) fallback = ip;
                    }
                }
            }
            return fallback;
        } catch (Throwable t) {
            return null;
        }
    }

    @Override
    public void onDestroy() {
        stopAllInternal();
        lifecyclePool.shutdownNow();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
