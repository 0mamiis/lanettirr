package com.lanettirr.app;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.Outline;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.StateListDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.provider.Settings;
import android.text.TextUtils;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.ViewOutlineProvider;
import android.view.WindowInsets;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;
import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import org.json.JSONObject;

public final class MainActivity extends Activity implements LanettirrService.StateListener {
    private static final String CONFIGURE_URL = "http://127.0.0.1:17410/configure";
    private static final String NUVIO_LOCAL_URL = "http://127.0.0.1:17410/saved/nuvio-repo/manifest.json";
    private static final int CONFIGURE_PORT = 17410;
    private static final int REQ_FILE_CHOOSER = 1002;
    private static final int REQ_CREATE_DOCUMENT = 1003;
    private static final int MAX_CLIPBOARD_LEN = 16384;
    private static final int MAX_EXPORT_FILE_BYTES = 2 * 1024 * 1024;

    private ValueCallback<Uri[]> pendingFileChooserCallback;
    private final Object pendingSaveLock = new Object();
    private byte[] pendingSaveBytes;
    private String pendingSaveFileName;

    private static final Set<String> ALLOWED_EXTERNAL_SCHEMES = Collections.unmodifiableSet(
        new HashSet<>(Arrays.asList("http", "https", "stremio", "nuvio", "cloudstreamrepo"))
    );

    // ArcUI Dark + Amber palette (matches mega-bridge/configure-ui.js)
    private static final int BG_ROOT = 0xFF09090B;
    private static final int BG_SURFACE = 0xFF111113;
    private static final int BG_SURFACE_2 = 0xFF18181B;
    private static final int BG_SURFACE_3 = 0xFF27272A;
    private static final int BG_CODE = 0xFF141417;
    private static final int BORDER = 0xFF27272A;
    private static final int BORDER_STRONG = 0xFF3F3F46;
    private static final int FG = 0xFFFAFAFA;
    private static final int FG_2 = 0xFFD4D4D8;
    private static final int FG_MUTED = 0xFFA1A1AA;
    private static final int PRIMARY = 0xFFF59E0B;
    private static final int PRIMARY_PRESSED = 0xFFD97706;
    private static final int PRIMARY_FG = 0xFF111113;
    private static final int OK = 0xFF22C55E;
    private static final int OK_SOFT = 0x2422C55E;
    private static final int WARN = 0xFFF59E0B;
    private static final int WARN_SOFT = 0x24F59E0B;
    private static final int DANGER = 0xFFEF4444;
    private static final int DANGER_SOFT = 0x24EF4444;
    private static final int NEUTRAL_SOFT = 0xFF18181B;

    private final Handler ui = new Handler(Looper.getMainLooper());
    private LinearLayout topBar;
    private View topDivider;
    private LinearLayout statusPill;
    private View statusDot;
    private TextView statusText;
    private Button btnBattery;
    private Button btnReload;
    private Button btnLogs;
    private Button btnToggle;
    private LinearLayout updateBanner;
    private TextView updateBannerTitle;
    private TextView updateBannerText;
    private TextView updateVersionPill;
    private Button btnUpdateAction;
    private Button btnUpdateDismiss;
    private FrameLayout updateProgressTrack;
    private View updateProgressFill;
    private ApkUpdater.UpdateInfo pendingUpdateInfo = null;
    private String dismissedUpdateVersion = null;
    private File pendingInstallApk = null;
    private File downloadedUpdateApk = null;
    private boolean apkDownloading = false;
    private boolean startupUpdateChecked = false;
    private long lastApkUpdateCheckMs = 0L;
    private final Runnable periodicApkUpdateCheck = new Runnable() {
        @Override
        public void run() {
            if (isFinishing() || isDestroyed()) return;
            if (!apkDownloading && pendingUpdateInfo == null) {
                runApkUpdateCheck(false);
            }
            ui.postDelayed(this, 5L * 60L * 1000L);
        }
    };

    private ScrollView bootOverlay;
    private TextView bootSubtitle;
    private TextView bootCountPill;
    private View bootProgressFill;
    private ServiceRowViews rowCs, rowEgress, rowKraptor, rowTrhub, rowMega;
    private TextView bootLogPreview;
    private Button btnBootAction;

    private WebView webView;
    private volatile String lastWebViewUrl = null;
    private boolean webLoadedOnce = false;
    private boolean webPageReady = false;
    private boolean mainFrameFailed = false;
    private int webRetryAttempts = 0;
    private boolean autoStarted = false;
    private boolean tvModeActive = false;
    private boolean tvWebViewOpen = false;
    private boolean tvCursorPreferred = true;
    private LinearLayout tvWebBar;
    private Button btnTvBackDashboard;
    private Button btnTvCursorToggle;
    private Button btnTvWebReload;
    private TvCursorOverlay tvCursorOverlay;
    private ScrollView tvDashboard;
    private TextView tvStatusPill;
    private TextView tvQrUrlText;
    private TextView tvQrHintText;
    private TextView tvNuvioUrlText;
    private ImageView tvQrImage;
    private Button btnTvOpenWeb;
    private Button btnTvCopyNuvio;
    private Button btnTvLanToggle;
    private Button btnTvAutoStart;
    private Button btnTvRestart;
    private Button btnTvLogs;
    private Button btnTvSwitchPhone;
    private ServiceRowViews tvRowCs, tvRowEgress, tvRowKraptor, tvRowTrhub, tvRowMega;
    private String lastQrUrl = "";

    private static final class ServiceRowViews {
        final View dot;
        final TextView badge;
        TextView port;
        ServiceRowViews(View dot, TextView badge) {
            this.dot = dot;
            this.badge = badge;
        }
    }

    private final Runnable logPreviewTicker = new Runnable() {
        @Override
        public void run() {
            if (bootOverlay != null && bootOverlay.getVisibility() == View.VISIBLE) {
                refreshBootLogPreview();
                ui.postDelayed(this, 800);
            }
        }
    };

    private final Runnable webRetryRunnable = new Runnable() {
        @Override
        public void run() {
            if (webView == null || isFinishing() || isDestroyed()) return;
            if (!LanettirrService.getState().megaReady || webPageReady) return;
            mainFrameFailed = false;
            webView.loadUrl(CONFIGURE_URL);
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        configureSystemBars();
        buildUi();
        LanettirrService.addListener(this);

        if (!autoStarted && !LanettirrService.wasUserStopped() && !LanettirrService.getState().isActive()) {
            autoStarted = true;
            LanettirrService.startService(this);
        }
        if (!startupUpdateChecked) {
            startupUpdateChecked = true;
            ApkUpdater.cleanupStaleCachedApk(this);
            ui.postDelayed(() -> {
                if (!isFinishing() && !isDestroyed()) {
                    runApkUpdateCheck(false);
                }
            }, 3500L);
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) webView.onResume();
        updateBatteryButtonVisibility();
        LanettirrService.StatusSnapshot snap = LanettirrService.getState();
        onStateChanged(snap);
        if (snap.megaReady) {
            if (tvModeActive && !tvWebViewOpen) {
                refreshTvDashboardQr();
            } else if (!webPageReady && webView != null) {
                triggerConfigureLoad();
            }
        }
        if (pendingInstallApk != null && pendingInstallApk.isFile() && ApkUpdater.canInstallPackages(this)) {
            File apkToInstall = pendingInstallApk;
            pendingInstallApk = null;
            launchApkInstaller(apkToInstall);
        }
        if (!apkDownloading && pendingUpdateInfo == null && (System.currentTimeMillis() - lastApkUpdateCheckMs >= 15_000L)) {
            runApkUpdateCheck(false);
        }
        ui.removeCallbacks(periodicApkUpdateCheck);
        ui.postDelayed(periodicApkUpdateCheck, 5L * 60L * 1000L);
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (webView != null) webView.onPause();
        ui.removeCallbacks(periodicApkUpdateCheck);
    }

    @Override
    protected void onDestroy() {
        ui.removeCallbacksAndMessages(null);
        LanettirrService.removeListener(this);
        if (pendingFileChooserCallback != null) {
            try { pendingFileChooserCallback.onReceiveValue(null); } catch (Throwable ignored) {}
            pendingFileChooserCallback = null;
        }
        synchronized (pendingSaveLock) {
            pendingSaveBytes = null;
            pendingSaveFileName = null;
        }
        lastWebViewUrl = null;
        if (webView != null) {
            try {
                webView.stopLoading();
                webView.removeJavascriptInterface("LanettirrAndroid");
                webView.loadUrl("about:blank");
                android.view.ViewParent vp = webView.getParent();
                if (vp instanceof ViewGroup) ((ViewGroup) vp).removeView(webView);
                webView.destroy();
            } catch (Throwable ignored) {}
            webView = null;
        }
        super.onDestroy();
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_FILE_CHOOSER) {
            ValueCallback<Uri[]> cb = pendingFileChooserCallback;
            pendingFileChooserCallback = null;
            if (cb == null) return;
            Uri[] results = null;
            try {
                results = WebChromeClient.FileChooserParams.parseResult(resultCode, data);
                if (resultCode == RESULT_OK && results == null && data != null) {
                    if (data.getClipData() != null && data.getClipData().getItemCount() > 0) {
                        int count = data.getClipData().getItemCount();
                        results = new Uri[count];
                        for (int i = 0; i < count; i++) {
                            results[i] = data.getClipData().getItemAt(i).getUri();
                        }
                    } else if (data.getData() != null) {
                        results = new Uri[]{ data.getData() };
                    }
                }
            } catch (Throwable ignored) {}
            cb.onReceiveValue(results);
        } else if (requestCode == REQ_CREATE_DOCUMENT) {
            final byte[] bytes;
            final String fallbackName;
            synchronized (pendingSaveLock) {
                bytes = pendingSaveBytes;
                fallbackName = pendingSaveFileName;
                pendingSaveBytes = null;
                pendingSaveFileName = null;
            }
            if (resultCode != RESULT_OK || data == null || data.getData() == null || bytes == null) {
                return;
            }
            final Uri targetUri = data.getData();
            new Thread(() -> {
                try (OutputStream os = getContentResolver().openOutputStream(targetUri, "wt")) {
                    if (os == null) throw new java.io.IOException("openOutputStream null");
                    os.write(bytes);
                    os.flush();
                    final String savedName = queryDisplayName(targetUri, fallbackName);
                    ui.post(() -> Toast.makeText(MainActivity.this, "Kaydedildi: " + savedName, Toast.LENGTH_LONG).show());
                } catch (Throwable t) {
                    LogBuffer.add("backup", "backup save uri err: " + t.getMessage());
                    ui.post(() -> Toast.makeText(MainActivity.this, "Dosya kaydedilemedi", Toast.LENGTH_LONG).show());
                }
            }, "LanettirrBackupSave").start();
        }
    }

    @Override
    public void onBackPressed() {
        if (tvModeActive && tvWebViewOpen) {
            if (webView != null && webView.getVisibility() == View.VISIBLE && webView.canGoBack()) {
                webView.goBack();
                return;
            }
            closeTvWebView();
            return;
        }
        if (webView != null && webView.getVisibility() == View.VISIBLE && webView.canGoBack()) {
            webView.goBack();
            return;
        }
        super.onBackPressed();
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        if (tvModeActive && tvWebViewOpen && tvCursorOverlay != null && webView != null && webView.getVisibility() == View.VISIBLE) {
            int code = event.getKeyCode();
            if (code == KeyEvent.KEYCODE_MENU && event.getAction() == KeyEvent.ACTION_DOWN) {
                toggleTvCursorMode();
                return true;
            }
            View focused = getCurrentFocus();
            boolean focusInTvWebBar = focused != null && tvWebBar != null && isDescendantOf(focused, tvWebBar);
            boolean focusInUpdateBanner = focused != null && updateBanner != null && isDescendantOf(focused, updateBanner);
            boolean focusInTopBar = focusInTvWebBar || focusInUpdateBanner;
            if (focusInTopBar) {
                if (code == KeyEvent.KEYCODE_DPAD_DOWN && event.getAction() == KeyEvent.ACTION_DOWN) {
                    if (focusInUpdateBanner && tvWebBar != null && tvWebBar.getVisibility() == View.VISIBLE && btnTvBackDashboard != null) {
                        btnTvBackDashboard.requestFocus();
                        return true;
                    }
                    if (tvCursorOverlay.isCursorEnabled()) {
                        webView.requestFocus();
                        return true;
                    }
                }
            } else if (tvCursorOverlay.isCursorEnabled()) {
                if (tvCursorOverlay.handleKeyEvent(event)) {
                    return true;
                }
            }
        }
        return super.dispatchKeyEvent(event);
    }

    private static boolean isDescendantOf(View child, View ancestor) {
        View cur = child;
        while (cur != null) {
            if (cur == ancestor) return true;
            if (cur.getParent() instanceof View) cur = (View) cur.getParent();
            else break;
        }
        return false;
    }

    private void configureSystemBars() {
        try {
            getWindow().setStatusBarColor(BG_ROOT);
            getWindow().setNavigationBarColor(BG_ROOT);
        } catch (Throwable ignored) {}
    }

    private int dp(int v) {
        return Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics()));
    }

    private GradientDrawable roundedRect(int fill, int stroke, int radiusDp) {
        GradientDrawable d = new GradientDrawable();
        d.setColor(fill);
        d.setCornerRadius(dp(radiusDp));
        if (stroke != 0) d.setStroke(dp(1), stroke);
        return d;
    }

    private StateListDrawable focusablePill(int normalFill, int pressedFill, int stroke, int radiusDp) {
        StateListDrawable sld = new StateListDrawable();
        GradientDrawable focused = roundedRect(pressedFill, PRIMARY, radiusDp);
        focused.setStroke(dp(2), PRIMARY);
        sld.addState(new int[]{android.R.attr.state_focused}, focused);
        sld.addState(new int[]{android.R.attr.state_pressed}, roundedRect(pressedFill, stroke, radiusDp));
        sld.addState(new int[]{}, roundedRect(normalFill, stroke, radiusDp));
        return sld;
    }

    private Button makeToolbarPill(String label, int fill, int pressedFill, int stroke, int textColor) {
        Button b = new Button(this);
        b.setText(label);
        b.setAllCaps(false);
        b.setTextColor(textColor);
        b.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        b.setTypeface(Typeface.create("sans-serif-medium", Typeface.BOLD));
        b.setBackground(focusablePill(fill, pressedFill, stroke, 999));
        b.setPadding(dp(12), 0, dp(12), 0);
        b.setGravity(Gravity.CENTER);
        b.setMinHeight(dp(32));
        b.setMinimumHeight(dp(32));
        b.setMinWidth(0);
        b.setMinimumWidth(0);
        b.setSingleLine(true);
        b.setFocusable(true);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, dp(32));
        lp.setMarginStart(dp(6));
        b.setLayoutParams(lp);
        return b;
    }

    private void clipRounded(View v, final int radiusDp) {
        v.setOutlineProvider(new ViewOutlineProvider() {
            @Override
            public void getOutline(View view, Outline outline) {
                outline.setRoundRect(0, 0, view.getWidth(), view.getHeight(), dp(radiusDp));
            }
        });
        v.setClipToOutline(true);
    }

    private static boolean isTrustedConfigureOrigin(Uri uri) {
        if (uri == null) return false;
        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
        String host = uri.getHost() == null ? "" : uri.getHost().toLowerCase(Locale.ROOT);
        int port = uri.getPort();
        return "http".equals(scheme)
            && ("127.0.0.1".equals(host) || "localhost".equals(host))
            && port == CONFIGURE_PORT;
    }

    private void resetWebViewState() {
        webLoadedOnce = false;
        webPageReady = false;
        mainFrameFailed = false;
        webRetryAttempts = 0;
        lastWebViewUrl = null;
        ui.removeCallbacks(webRetryRunnable);
        if (webView != null) {
            try {
                webView.stopLoading();
                webView.loadUrl("about:blank");
            } catch (Throwable ignored) {}
            webView.setVisibility(View.GONE);
        }
        setNativeTopBarVisible(true);
    }

    private void setNativeTopBarVisible(boolean visible) {
        int vis = visible ? View.VISIBLE : View.GONE;
        if (topBar != null) topBar.setVisibility(vis);
        if (topDivider != null) topDivider.setVisibility(vis);
    }

    private void triggerConfigureLoad() {
        if (webView == null || !LanettirrService.getState().megaReady) return;
        webLoadedOnce = true;
        webPageReady = false;
        mainFrameFailed = false;
        webRetryAttempts = 0;
        ui.removeCallbacks(webRetryRunnable);
        webView.loadUrl(CONFIGURE_URL);
    }

    private void scheduleConfigureRetry() {
        if (webView == null || !LanettirrService.getState().megaReady || webPageReady) return;
        ui.removeCallbacks(webRetryRunnable);
        long delayMs = webRetryAttempts < 4 ? 700L : 1400L;
        webRetryAttempts++;
        ui.postDelayed(webRetryRunnable, delayMs);
    }

    @SuppressLint("SetJavaScriptEnabled")
    @SuppressWarnings("deprecation")
    private void buildUi() {
        tvModeActive = TvModePrefs.isTvMode(this);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(BG_ROOT);

        if (Build.VERSION.SDK_INT >= 30) {
            root.setOnApplyWindowInsetsListener((v, insets) -> {
                android.graphics.Insets bars = insets.getInsets(WindowInsets.Type.systemBars());
                v.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                return insets;
            });
        }

        // ---- Nuvio minimalist top bar ----
        topBar = new LinearLayout(this);
        topBar.setOrientation(LinearLayout.HORIZONTAL);
        topBar.setGravity(Gravity.CENTER_VERTICAL);
        topBar.setBackgroundColor(BG_ROOT);
        topBar.setPadding(dp(14), dp(10), dp(14), dp(10));

        ImageView topLogo = new ImageView(this);
        topLogo.setImageResource(R.mipmap.ic_launcher);
        topLogo.setScaleType(ImageView.ScaleType.CENTER_CROP);
        clipRounded(topLogo, 8);
        LinearLayout.LayoutParams topLogoLp = new LinearLayout.LayoutParams(dp(28), dp(28));
        topLogoLp.setMarginEnd(dp(10));
        topBar.addView(topLogo, topLogoLp);

        LinearLayout titleWrap = new LinearLayout(this);
        titleWrap.setOrientation(LinearLayout.VERTICAL);

        TextView title = new TextView(this);
        title.setText("Lanettirr");
        title.setTextColor(FG);
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        title.setTypeface(Typeface.create("sans-serif-medium", Typeface.BOLD));
        title.setSingleLine(true);
        titleWrap.addView(title);

        statusPill = new LinearLayout(this);
        statusPill.setOrientation(LinearLayout.HORIZONTAL);
        statusPill.setGravity(Gravity.CENTER_VERTICAL);
        statusPill.setBackground(roundedRect(WARN_SOFT, 0, 999));
        statusPill.setPadding(dp(7), dp(2), dp(8), dp(2));
        LinearLayout.LayoutParams pillLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        pillLp.topMargin = dp(2);

        statusDot = new View(this);
        GradientDrawable dotBg = new GradientDrawable();
        dotBg.setShape(GradientDrawable.OVAL);
        dotBg.setColor(WARN);
        statusDot.setBackground(dotBg);
        LinearLayout.LayoutParams dotLp = new LinearLayout.LayoutParams(dp(6), dp(6));
        dotLp.setMarginEnd(dp(5));
        statusPill.addView(statusDot, dotLp);

        statusText = new TextView(this);
        statusText.setText("Başlatılıyor...");
        statusText.setTextColor(WARN);
        statusText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 10);
        statusText.setTypeface(Typeface.create("sans-serif-medium", Typeface.BOLD));
        statusText.setSingleLine(true);
        statusText.setEllipsize(TextUtils.TruncateAt.END);
        statusPill.addView(statusText);

        titleWrap.addView(statusPill, pillLp);
        topBar.addView(titleWrap, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        btnBattery = makeToolbarPill("Pil", WARN_SOFT, 0x3DFFC857, 0x55FFC857, WARN);
        btnBattery.setOnClickListener(v -> openBatteryOptimizationSettings());
        topBar.addView(btnBattery);

        btnReload = makeToolbarPill("Yenile", BG_SURFACE_2, BG_SURFACE_3, BORDER_STRONG, FG);
        btnReload.setOnClickListener(v -> {
            if (LanettirrService.getState().megaReady) {
                triggerConfigureLoad();
            }
        });
        topBar.addView(btnReload);

        btnLogs = makeToolbarPill("Log", BG_SURFACE_2, BG_SURFACE_3, BORDER_STRONG, FG_2);
        btnLogs.setOnClickListener(v -> showLogsDialog());
        topBar.addView(btnLogs);

        btnToggle = makeToolbarPill("Durdur", DANGER_SOFT, 0x3DE36A8A, 0x55E36A8A, DANGER);
        btnToggle.setOnClickListener(v -> {
            if (LanettirrService.getState().isActive()) {
                resetWebViewState();
                LanettirrService.stopService(this);
            } else {
                resetWebViewState();
                LanettirrService.startService(this);
            }
        });
        topBar.addView(btnToggle);

        root.addView(topBar, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        // ---- Nuvio collapsible APK update banner (shown only when a newer APK release exists) ----
        updateBanner = new LinearLayout(this);
        updateBanner.setOrientation(LinearLayout.VERTICAL);
        updateBanner.setBackground(roundedRect(BG_SURFACE, 0x4466BB6A, 14));
        updateBanner.setPadding(dp(12), dp(10), dp(12), dp(10));
        updateBanner.setVisibility(View.GONE);

        LinearLayout updateRow = new LinearLayout(this);
        updateRow.setOrientation(LinearLayout.HORIZONTAL);
        updateRow.setGravity(Gravity.CENTER_VERTICAL);

        View updateDot = new View(this);
        GradientDrawable uDotBg = new GradientDrawable();
        uDotBg.setShape(GradientDrawable.OVAL);
        uDotBg.setColor(OK);
        updateDot.setBackground(uDotBg);
        LinearLayout.LayoutParams uDotLp = new LinearLayout.LayoutParams(dp(8), dp(8));
        uDotLp.setMarginEnd(dp(10));
        updateRow.addView(updateDot, uDotLp);

        LinearLayout updateTextCol = new LinearLayout(this);
        updateTextCol.setOrientation(LinearLayout.VERTICAL);

        LinearLayout updateTitleRow = new LinearLayout(this);
        updateTitleRow.setOrientation(LinearLayout.HORIZONTAL);
        updateTitleRow.setGravity(Gravity.CENTER_VERTICAL);

        updateBannerTitle = new TextView(this);
        updateBannerTitle.setText("Yeni güncelleme hazır");
        updateBannerTitle.setTextColor(FG);
        updateBannerTitle.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f);
        updateBannerTitle.setTypeface(Typeface.create("sans-serif-medium", Typeface.BOLD));
        updateBannerTitle.setSingleLine(true);
        updateTitleRow.addView(updateBannerTitle);

        updateVersionPill = new TextView(this);
        updateVersionPill.setText("v2.1.11");
        updateVersionPill.setTextColor(OK);
        updateVersionPill.setTextSize(TypedValue.COMPLEX_UNIT_SP, 10);
        updateVersionPill.setTypeface(Typeface.create("sans-serif-medium", Typeface.BOLD));
        updateVersionPill.setBackground(roundedRect(OK_SOFT, 0, 999));
        updateVersionPill.setPadding(dp(7), dp(1), dp(7), dp(1));
        LinearLayout.LayoutParams uvLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        uvLp.setMarginStart(dp(6));
        updateTitleRow.addView(updateVersionPill, uvLp);
        updateTextCol.addView(updateTitleRow);

        updateBannerText = new TextView(this);
        updateBannerText.setTextColor(FG_MUTED);
        updateBannerText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
        updateBannerText.setSingleLine(true);
        updateBannerText.setEllipsize(TextUtils.TruncateAt.END);
        LinearLayout.LayoutParams ubSubLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        ubSubLp.topMargin = dp(2);
        updateTextCol.addView(updateBannerText, ubSubLp);

        updateRow.addView(updateTextCol, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        btnUpdateAction = makeToolbarPill("Güncelle", PRIMARY, PRIMARY_PRESSED, 0, PRIMARY_FG);
        btnUpdateAction.setId(View.generateViewId());
        btnUpdateAction.setOnClickListener(v -> {
            if (apkDownloading) return;
            if (downloadedUpdateApk != null && downloadedUpdateApk.isFile()) {
                launchApkInstaller(downloadedUpdateApk);
            } else if (pendingUpdateInfo != null) {
                startApkDownloadAndInstall(pendingUpdateInfo);
            }
        });
        updateRow.addView(btnUpdateAction);

        btnUpdateDismiss = makeToolbarPill("×", BG_SURFACE_2, BG_SURFACE_3, BORDER_STRONG, FG_2);
        btnUpdateDismiss.setOnClickListener(v -> {
            if (!apkDownloading && updateBanner != null) {
                if (pendingUpdateInfo != null && pendingUpdateInfo.latestVersion != null) {
                    dismissedUpdateVersion = pendingUpdateInfo.latestVersion;
                }
                pendingUpdateInfo = null;
                updateBanner.setVisibility(View.GONE);
                syncTvWebBarFocusUp();
            }
        });
        updateRow.addView(btnUpdateDismiss);
        updateBanner.addView(updateRow, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        updateProgressTrack = new FrameLayout(this);
        updateProgressTrack.setBackground(roundedRect(BG_SURFACE_3, 0, 999));
        updateProgressTrack.setVisibility(View.GONE);
        updateProgressFill = new View(this);
        updateProgressFill.setBackground(roundedRect(OK, 0, 999));
        updateProgressTrack.addView(updateProgressFill, new FrameLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT));
        LinearLayout.LayoutParams upTrackLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, dp(4));
        upTrackLp.topMargin = dp(8);
        updateBanner.addView(updateProgressTrack, upTrackLp);

        LinearLayout.LayoutParams bannerOuterLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        bannerOuterLp.setMargins(dp(12), dp(2), dp(12), dp(8));
        root.addView(updateBanner, bannerOuterLp);

        topDivider = new View(this);
        topDivider.setBackgroundColor(BORDER);
        root.addView(topDivider, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(1)));

        // ---- Compact TV WebView control bar (shown only when TV mode opens WebView) ----
        tvWebBar = new LinearLayout(this);
        tvWebBar.setOrientation(LinearLayout.HORIZONTAL);
        tvWebBar.setGravity(Gravity.CENTER_VERTICAL);
        tvWebBar.setBackgroundColor(BG_SURFACE);
        tvWebBar.setPadding(dp(14), dp(8), dp(14), dp(8));
        tvWebBar.setVisibility(View.GONE);

        btnTvBackDashboard = makeToolbarPill("← TV Paneli", PRIMARY, PRIMARY_PRESSED, 0, PRIMARY_FG);
        btnTvBackDashboard.setOnClickListener(v -> closeTvWebView());
        tvWebBar.addView(btnTvBackDashboard);

        btnTvCursorToggle = makeToolbarPill("İmleç: Açık", OK_SOFT, 0x3D66BB6A, 0x5566BB6A, OK);
        btnTvCursorToggle.setOnClickListener(v -> toggleTvCursorMode());
        tvWebBar.addView(btnTvCursorToggle);

        btnTvWebReload = makeToolbarPill("Yenile", BG_SURFACE_2, BG_SURFACE_3, BORDER_STRONG, FG);
        btnTvWebReload.setOnClickListener(v -> {
            if (LanettirrService.getState().megaReady) triggerConfigureLoad();
        });
        tvWebBar.addView(btnTvWebReload);
        syncTvWebBarFocusUp();

        TextView tvWebHint = new TextView(this);
        tvWebHint.setText("Yön tuşları: İmleç · OK: Tıkla · Geri: TV Paneli");
        tvWebHint.setTextColor(FG_MUTED);
        tvWebHint.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        tvWebHint.setSingleLine(true);
        tvWebHint.setEllipsize(TextUtils.TruncateAt.END);
        tvWebHint.setPadding(dp(14), 0, 0, 0);
        tvWebBar.addView(tvWebHint, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        root.addView(tvWebBar, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        // ---- Main content area (WebView + Nuvio boot card) ----
        FrameLayout content = new FrameLayout(this);
        content.setBackgroundColor(BG_ROOT);

        webView = new WebView(this);
        webView.setBackgroundColor(BG_ROOT);
        webView.setVisibility(View.GONE);
        webView.setFocusable(true);
        webView.setFocusableInTouchMode(true);
        webView.setHorizontalScrollBarEnabled(false);
        WebSettings ws = webView.getSettings();
        ws.setJavaScriptEnabled(true);
        ws.setDomStorageEnabled(true);
        ws.setDatabaseEnabled(true);
        ws.setAllowFileAccess(false);
        ws.setAllowContentAccess(false);
        ws.setAllowFileAccessFromFileURLs(false);
        ws.setAllowUniversalAccessFromFileURLs(false);
        ws.setGeolocationEnabled(false);
        ws.setSaveFormData(false);
        ws.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        ws.setMediaPlaybackRequiresUserGesture(false);
        ws.setUseWideViewPort(true);
        ws.setLoadWithOverviewMode(true);
        ws.setCacheMode(WebSettings.LOAD_DEFAULT);

        webView.addJavascriptInterface(new AndroidBridge(), "LanettirrAndroid");
        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> filePathCallback, FileChooserParams fileChooserParams) {
                if (pendingFileChooserCallback != null) {
                    try { pendingFileChooserCallback.onReceiveValue(null); } catch (Throwable ignored) {}
                    pendingFileChooserCallback = null;
                }
                String curUrl = view != null ? view.getUrl() : null;
                if (curUrl == null || !isTrustedConfigureOrigin(Uri.parse(curUrl))) {
                    if (filePathCallback != null) filePathCallback.onReceiveValue(null);
                    return false;
                }
                pendingFileChooserCallback = filePathCallback;
                Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("*/*");
                try {
                    startActivityForResult(intent, REQ_FILE_CHOOSER);
                    return true;
                } catch (Throwable t1) {
                    try {
                        Intent fallback = new Intent(Intent.ACTION_GET_CONTENT);
                        fallback.addCategory(Intent.CATEGORY_OPENABLE);
                        fallback.setType("*/*");
                        startActivityForResult(Intent.createChooser(fallback, "Dosya Seç"), REQ_FILE_CHOOSER);
                        return true;
                    } catch (Throwable t2) {
                        pendingFileChooserCallback = null;
                        if (filePathCallback != null) filePathCallback.onReceiveValue(null);
                        return false;
                    }
                }
            }
        });
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                Uri uri = req.getUrl();
                if (uri == null) return true;
                if (isTrustedConfigureOrigin(uri)) {
                    return false;
                }
                openExternalUri(uri);
                return true;
            }

            @Override
            public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
                super.onPageStarted(view, url, favicon);
                lastWebViewUrl = url;
                if (url != null && isTrustedConfigureOrigin(Uri.parse(url))) {
                    mainFrameFailed = false;
                }
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                lastWebViewUrl = url;
                if (url == null) return;
                Uri parsed = Uri.parse(url);
                if (isTrustedConfigureOrigin(parsed) && !mainFrameFailed && LanettirrService.getState().megaReady) {
                    webPageReady = true;
                    webRetryAttempts = 0;
                    ui.removeCallbacks(webRetryRunnable);
                    ui.removeCallbacks(logPreviewTicker);
                    injectClipboardBridge(view);
                    if (tvModeActive && !tvWebViewOpen) {
                        showTvDashboardUi();
                    } else {
                        bootOverlay.setVisibility(View.GONE);
                        if (tvDashboard != null) tvDashboard.setVisibility(View.GONE);
                        webView.setVisibility(View.VISIBLE);
                        setNativeTopBarVisible(false);
                        if (tvModeActive && tvWebViewOpen) {
                            if (tvWebBar != null) tvWebBar.setVisibility(View.VISIBLE);
                            if (tvCursorOverlay != null) tvCursorOverlay.setCursorEnabled(tvCursorPreferred);
                            updateTvCursorToggleUi();
                            webView.requestFocus();
                        }
                    }
                    pushNativeStateToWebView(LanettirrService.getState());
                }
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest req, WebResourceError error) {
                super.onReceivedError(view, req, error);
                if (req != null && req.isForMainFrame()) {
                    mainFrameFailed = true;
                    webPageReady = false;
                    webView.setVisibility(View.GONE);
                    bootOverlay.setVisibility(View.VISIBLE);
                    if (LanettirrService.getState().megaReady) {
                        bootSubtitle.setText("Arayüze bağlanılıyor...");
                        scheduleConfigureRetry();
                    }
                }
            }

            @Override
            public void onReceivedHttpError(WebView view, WebResourceRequest req, WebResourceResponse resp) {
                super.onReceivedHttpError(view, req, resp);
                if (req != null && req.isForMainFrame() && resp != null && resp.getStatusCode() >= 500) {
                    mainFrameFailed = true;
                    webPageReady = false;
                    webView.setVisibility(View.GONE);
                    bootOverlay.setVisibility(View.VISIBLE);
                    if (LanettirrService.getState().megaReady) {
                        bootSubtitle.setText("Arayüz hazırlanıyor...");
                        scheduleConfigureRetry();
                    }
                }
            }
        });
        content.addView(webView, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        tvCursorOverlay = new TvCursorOverlay(this);
        tvCursorOverlay.setVisibility(View.GONE);
        tvCursorOverlay.attach(webView, () -> {
            if (btnTvBackDashboard != null) btnTvBackDashboard.requestFocus();
        });
        content.addView(tvCursorOverlay, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        tvDashboard = buildTvDashboard();
        tvDashboard.setVisibility(View.GONE);
        content.addView(tvDashboard, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        // ---- Nuvio-style Boot / Status Card ----
        bootOverlay = new ScrollView(this);
        bootOverlay.setFillViewport(true);
        bootOverlay.setBackgroundColor(BG_ROOT);

        LinearLayout centerWrap = new LinearLayout(this);
        centerWrap.setOrientation(LinearLayout.VERTICAL);
        centerWrap.setGravity(Gravity.CENTER);
        centerWrap.setPadding(dp(18), dp(22), dp(18), dp(26));

        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setBackground(roundedRect(BG_SURFACE, BORDER, 24));
        card.setPadding(dp(20), dp(20), dp(20), dp(20));

        LinearLayout headerRow = new LinearLayout(this);
        headerRow.setOrientation(LinearLayout.HORIZONTAL);
        headerRow.setGravity(Gravity.CENTER_VERTICAL);

        ImageView logo = new ImageView(this);
        logo.setImageResource(R.mipmap.ic_launcher);
        logo.setScaleType(ImageView.ScaleType.CENTER_CROP);
        clipRounded(logo, 12);
        LinearLayout.LayoutParams logoLp = new LinearLayout.LayoutParams(dp(44), dp(44));
        logoLp.setMarginEnd(dp(14));
        headerRow.addView(logo, logoLp);

        LinearLayout hdrTexts = new LinearLayout(this);
        hdrTexts.setOrientation(LinearLayout.VERTICAL);
        TextView hdrTitle = new TextView(this);
        hdrTitle.setText("Lanettirr");
        hdrTitle.setTextColor(FG);
        hdrTitle.setTextSize(TypedValue.COMPLEX_UNIT_SP, 20);
        hdrTitle.setTypeface(Typeface.create("sans-serif-medium", Typeface.BOLD));
        hdrTexts.addView(hdrTitle);

        bootSubtitle = new TextView(this);
        bootSubtitle.setText("Yerel sunucular başlatılıyor...");
        bootSubtitle.setTextColor(FG_MUTED);
        bootSubtitle.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        bootSubtitle.setPadding(0, dp(2), 0, 0);
        hdrTexts.addView(bootSubtitle);
        headerRow.addView(hdrTexts, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        bootCountPill = new TextView(this);
        bootCountPill.setText("0/5");
        bootCountPill.setTextColor(FG);
        bootCountPill.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        bootCountPill.setTypeface(Typeface.create("sans-serif-medium", Typeface.BOLD));
        bootCountPill.setBackground(roundedRect(BG_SURFACE_2, BORDER_STRONG, 999));
        bootCountPill.setPadding(dp(10), dp(4), dp(10), dp(4));
        headerRow.addView(bootCountPill);
        card.addView(headerRow);

        // Nuvio sleek progress track
        FrameLayout progTrack = new FrameLayout(this);
        progTrack.setBackground(roundedRect(BG_SURFACE_2, 0, 999));
        LinearLayout.LayoutParams progTrackLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, dp(4));
        progTrackLp.topMargin = dp(16);
        progTrackLp.bottomMargin = dp(16);

        bootProgressFill = new View(this);
        bootProgressFill.setBackground(roundedRect(PRIMARY, 0, 999));
        progTrack.addView(bootProgressFill, new FrameLayout.LayoutParams(dp(12), ViewGroup.LayoutParams.MATCH_PARENT));
        card.addView(progTrack, progTrackLp);

        // 5 service rows in Nuvio surface-2 chips
        rowCs = makeServiceRow(card, "CloudStream Host", ":7200");
        rowEgress = makeServiceRow(card, "Egress Proxy", ":7301");
        rowKraptor = makeServiceRow(card, "Kraptor Bridge", ":7000");
        rowTrhub = makeServiceRow(card, "TR/EN Hub", ":7100");
        rowMega = makeServiceRow(card, "Mega Bridge", ":17410");

        bootLogPreview = new TextView(this);
        bootLogPreview.setBackground(roundedRect(BG_CODE, BORDER, 14));
        bootLogPreview.setPadding(dp(12), dp(10), dp(12), dp(10));
        bootLogPreview.setTextColor(FG_2);
        bootLogPreview.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
        bootLogPreview.setTypeface(Typeface.MONOSPACE);
        bootLogPreview.setLineSpacing(dp(2), 1f);
        bootLogPreview.setText("Başlatılıyor...");
        LinearLayout.LayoutParams logLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        logLp.topMargin = dp(12);
        card.addView(bootLogPreview, logLp);

        // Nuvio signature white primary pill button
        btnBootAction = new Button(this);
        btnBootAction.setText("Sunucuyu Başlat");
        btnBootAction.setAllCaps(false);
        btnBootAction.setTextColor(PRIMARY_FG);
        btnBootAction.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        btnBootAction.setTypeface(Typeface.create("sans-serif-medium", Typeface.BOLD));
        btnBootAction.setBackground(focusablePill(PRIMARY, PRIMARY_PRESSED, 0, 999));
        btnBootAction.setFocusable(true);
        btnBootAction.setVisibility(View.GONE);
        btnBootAction.setOnClickListener(v -> {
            resetWebViewState();
            LanettirrService.startService(this);
        });
        LinearLayout.LayoutParams actLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, dp(46));
        actLp.topMargin = dp(16);
        card.addView(btnBootAction, actLp);

        LinearLayout.LayoutParams cardLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        centerWrap.addView(card, cardLp);
        bootOverlay.addView(centerWrap, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        content.addView(bootOverlay, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        root.addView(content, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

        setContentView(root);
        updateBatteryButtonVisibility();
    }

    private Button makeTvActionButton(String label, int fill, int pressedFill, int stroke, int textColor) {
        Button b = new Button(this);
        b.setText(label);
        b.setAllCaps(false);
        b.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        b.setTypeface(Typeface.create("sans-serif-medium", Typeface.BOLD));
        b.setTextColor(textColor);
        b.setPadding(dp(16), dp(10), dp(16), dp(10));
        b.setMinHeight(dp(46));
        b.setMinimumHeight(dp(46));
        b.setSingleLine(true);
        b.setEllipsize(TextUtils.TruncateAt.END);
        b.setBackground(focusablePill(fill, pressedFill, stroke, 14));
        b.setFocusable(true);
        b.setFocusableInTouchMode(false);
        return b;
    }

    private ScrollView buildTvDashboard() {
        ScrollView sv = new ScrollView(this);
        sv.setFillViewport(true);
        sv.setBackgroundColor(BG_ROOT);

        LinearLayout outer = new LinearLayout(this);
        outer.setOrientation(LinearLayout.VERTICAL);
        outer.setPadding(dp(28), dp(22), dp(28), dp(22));

        // Top TV header
        LinearLayout hdr = new LinearLayout(this);
        hdr.setOrientation(LinearLayout.HORIZONTAL);
        hdr.setGravity(Gravity.CENTER_VERTICAL);

        ImageView logo = new ImageView(this);
        logo.setImageResource(R.mipmap.ic_launcher);
        logo.setScaleType(ImageView.ScaleType.CENTER_CROP);
        clipRounded(logo, 12);
        LinearLayout.LayoutParams logoLp = new LinearLayout.LayoutParams(dp(42), dp(42));
        logoLp.setMarginEnd(dp(12));
        hdr.addView(logo, logoLp);

        LinearLayout titleCol = new LinearLayout(this);
        titleCol.setOrientation(LinearLayout.VERTICAL);
        TextView ttl = new TextView(this);
        ttl.setText("Lanettirr TV  ·  v" + ApkUpdater.getRunningVersion(this));
        ttl.setTextColor(FG);
        ttl.setTextSize(TypedValue.COMPLEX_UNIT_SP, 20);
        ttl.setTypeface(Typeface.create("sans-serif-medium", Typeface.BOLD));
        titleCol.addView(ttl);

        TextView sub = new TextView(this);
        sub.setText("Kumanda dostu kontrol paneli ve QR ile telefondan kurulum");
        sub.setTextColor(FG_MUTED);
        sub.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        titleCol.addView(sub);
        hdr.addView(titleCol, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        tvStatusPill = new TextView(this);
        tvStatusPill.setText("5/5 Hazır");
        tvStatusPill.setTextColor(OK);
        tvStatusPill.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        tvStatusPill.setTypeface(Typeface.create("sans-serif-medium", Typeface.BOLD));
        tvStatusPill.setBackground(roundedRect(OK_SOFT, 0x5566BB6A, 999));
        tvStatusPill.setPadding(dp(14), dp(6), dp(14), dp(6));
        hdr.addView(tvStatusPill);

        LinearLayout.LayoutParams hdrLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        hdrLp.bottomMargin = dp(18);
        outer.addView(hdr, hdrLp);

        // Two-column main TV body
        LinearLayout cols = new LinearLayout(this);
        cols.setOrientation(LinearLayout.HORIZONTAL);

        // Left column: 5 services + actions
        LinearLayout leftCol = new LinearLayout(this);
        leftCol.setOrientation(LinearLayout.VERTICAL);
        leftCol.setBackground(roundedRect(BG_SURFACE, BORDER, 20));
        leftCol.setPadding(dp(18), dp(18), dp(18), dp(18));

        TextView svcHdr = new TextView(this);
        svcHdr.setText("Yerel Servisler");
        svcHdr.setTextColor(FG);
        svcHdr.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        svcHdr.setTypeface(Typeface.create("sans-serif-medium", Typeface.BOLD));
        LinearLayout.LayoutParams svcHdrLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        svcHdrLp.bottomMargin = dp(10);
        leftCol.addView(svcHdr, svcHdrLp);

        tvRowCs = makeServiceRow(leftCol, "CloudStream Host", ":7200");
        tvRowEgress = makeServiceRow(leftCol, "Egress Proxy", ":7301");
        tvRowKraptor = makeServiceRow(leftCol, "Kraptor Bridge", ":7000");
        tvRowTrhub = makeServiceRow(leftCol, "TR/EN Hub", ":7100");
        tvRowMega = makeServiceRow(leftCol, "Mega Bridge", ":17410");

        btnTvOpenWeb = makeTvActionButton("TV'de Ayarları Aç (İmleçli)", PRIMARY, PRIMARY_PRESSED, 0, PRIMARY_FG);
        btnTvOpenWeb.setOnClickListener(v -> openTvWebView());
        LinearLayout.LayoutParams b1Lp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, dp(48));
        b1Lp.topMargin = dp(12);
        leftCol.addView(btnTvOpenWeb, b1Lp);

        btnTvCopyNuvio = makeTvActionButton("Nuvio Adresini Kopyala", BG_SURFACE_2, BG_SURFACE_3, BORDER_STRONG, FG);
        btnTvCopyNuvio.setOnClickListener(v -> copyToClipboard(NUVIO_LOCAL_URL));
        LinearLayout.LayoutParams b2Lp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, dp(46));
        b2Lp.topMargin = dp(8);
        leftCol.addView(btnTvCopyNuvio, b2Lp);

        LinearLayout secRow = new LinearLayout(this);
        secRow.setOrientation(LinearLayout.HORIZONTAL);
        LinearLayout.LayoutParams secRowLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        secRowLp.topMargin = dp(8);

        btnTvRestart = makeTvActionButton("Yeniden Başlat", BG_SURFACE_2, BG_SURFACE_3, BORDER_STRONG, FG_2);
        btnTvRestart.setOnClickListener(v -> {
            resetWebViewState();
            LanettirrService.restartService(this);
        });
        LinearLayout.LayoutParams sr1 = new LinearLayout.LayoutParams(0, dp(44), 1f);
        sr1.setMarginEnd(dp(6));
        secRow.addView(btnTvRestart, sr1);

        btnTvLogs = makeTvActionButton("Log & Güncelle", BG_SURFACE_2, BG_SURFACE_3, BORDER_STRONG, FG_2);
        btnTvLogs.setOnClickListener(v -> showLogsDialog());
        LinearLayout.LayoutParams sr2 = new LinearLayout.LayoutParams(0, dp(44), 1f);
        sr2.setMarginEnd(dp(6));
        secRow.addView(btnTvLogs, sr2);

        btnTvSwitchPhone = makeTvActionButton("Telefon Modu", BG_SURFACE_2, BG_SURFACE_3, BORDER_STRONG, FG_MUTED);
        btnTvSwitchPhone.setOnClickListener(v -> {
            TvModePrefs.setTvModeOverride(this, "off");
            tvModeActive = false;
            tvWebViewOpen = false;
            if (tvDashboard != null) tvDashboard.setVisibility(View.GONE);
            if (tvWebBar != null) tvWebBar.setVisibility(View.GONE);
            if (tvCursorOverlay != null) tvCursorOverlay.setCursorEnabled(false);
            Toast.makeText(this, "Telefon arayüzüne geçildi", Toast.LENGTH_SHORT).show();
            onStateChanged(LanettirrService.getState());
        });
        secRow.addView(btnTvSwitchPhone, new LinearLayout.LayoutParams(0, dp(44), 1f));
        leftCol.addView(secRow, secRowLp);

        btnTvAutoStart = makeTvActionButton("Otomatik Başlat: Açık", OK_SOFT, 0x3D66BB6A, 0x5566BB6A, OK);
        btnTvAutoStart.setOnClickListener(v -> {
            boolean next = !BootReceiver.isAutoStartEnabled(this);
            BootReceiver.setAutoStartEnabled(this, next);
            updateTvAutoStartToggleUi();
            pushNativeStateToWebView(LanettirrService.getState());
            Toast.makeText(this, next ? "Açılışta otomatik başlatma açıldı" : "Açılışta otomatik başlatma kapatıldı", Toast.LENGTH_SHORT).show();
        });
        LinearLayout.LayoutParams autoStartLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, dp(44));
        autoStartLp.topMargin = dp(8);
        leftCol.addView(btnTvAutoStart, autoStartLp);
        updateTvAutoStartToggleUi();

        LinearLayout.LayoutParams leftLp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1.05f);
        leftLp.setMarginEnd(dp(16));
        cols.addView(leftCol, leftLp);

        // Right column: QR Code + LAN phone setup + Nuvio URL
        LinearLayout rightCol = new LinearLayout(this);
        rightCol.setOrientation(LinearLayout.VERTICAL);
        rightCol.setGravity(Gravity.CENTER_HORIZONTAL);
        rightCol.setBackground(roundedRect(BG_SURFACE, BORDER, 20));
        rightCol.setPadding(dp(20), dp(18), dp(20), dp(18));

        TextView qrTitle = new TextView(this);
        qrTitle.setText("Telefonla Ayarla (QR Kod)");
        qrTitle.setTextColor(FG);
        qrTitle.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        qrTitle.setTypeface(Typeface.create("sans-serif-medium", Typeface.BOLD));
        rightCol.addView(qrTitle);

        tvQrHintText = new TextView(this);
        tvQrHintText.setText("Aynı Wi-Fi'daki telefonundan okut; dil, kaynak ve 4K dublaj ayarlarını kumandasız yap.");
        tvQrHintText.setTextColor(FG_2);
        tvQrHintText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        tvQrHintText.setGravity(Gravity.CENTER);
        tvQrHintText.setPadding(0, dp(6), 0, dp(12));
        rightCol.addView(tvQrHintText);

        FrameLayout qrFrame = new FrameLayout(this);
        qrFrame.setBackground(roundedRect(0xFFFFFFFF, BORDER_STRONG, 16));
        qrFrame.setPadding(dp(10), dp(10), dp(10), dp(10));
        tvQrImage = new ImageView(this);
        tvQrImage.setScaleType(ImageView.ScaleType.FIT_CENTER);
        qrFrame.addView(tvQrImage, new FrameLayout.LayoutParams(dp(176), dp(176)));
        rightCol.addView(qrFrame, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        tvQrUrlText = new TextView(this);
        tvQrUrlText.setText("IP bekleniyor...");
        tvQrUrlText.setTextColor(FG);
        tvQrUrlText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        tvQrUrlText.setTypeface(Typeface.MONOSPACE);
        tvQrUrlText.setGravity(Gravity.CENTER);
        tvQrUrlText.setBackground(roundedRect(BG_CODE, BORDER, 12));
        tvQrUrlText.setPadding(dp(12), dp(8), dp(12), dp(8));
        LinearLayout.LayoutParams qrUrlLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        qrUrlLp.topMargin = dp(12);
        rightCol.addView(tvQrUrlText, qrUrlLp);

        btnTvLanToggle = makeTvActionButton("Ağdan Yönetim (QR): Açık", OK_SOFT, 0x3D66BB6A, 0x5566BB6A, OK);
        btnTvLanToggle.setOnClickListener(v -> {
            boolean next = !TvModePrefs.isTvLanAdminEnabled(this);
            TvModePrefs.setTvLanAdminEnabled(this, next);
            updateTvLanToggleUi();
            Toast.makeText(this, next ? "Ağdan yönetim açıldı, servis yenileniyor..." : "Ağdan yönetim kapatıldı, servis yenileniyor...", Toast.LENGTH_SHORT).show();
            resetWebViewState();
            LanettirrService.restartService(this);
        });
        LinearLayout.LayoutParams lanBtnLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, dp(44));
        lanBtnLp.topMargin = dp(10);
        rightCol.addView(btnTvLanToggle, lanBtnLp);

        TextView nuvioLbl = new TextView(this);
        nuvioLbl.setText("TV'deki Nuvio Eklenti Adresi:");
        nuvioLbl.setTextColor(FG_MUTED);
        nuvioLbl.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
        LinearLayout.LayoutParams nLblLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        nLblLp.topMargin = dp(14);
        rightCol.addView(nuvioLbl, nLblLp);

        tvNuvioUrlText = new TextView(this);
        tvNuvioUrlText.setText(NUVIO_LOCAL_URL);
        tvNuvioUrlText.setTextColor(FG_2);
        tvNuvioUrlText.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
        tvNuvioUrlText.setTypeface(Typeface.MONOSPACE);
        tvNuvioUrlText.setBackground(roundedRect(BG_CODE, BORDER, 10));
        tvNuvioUrlText.setPadding(dp(10), dp(7), dp(10), dp(7));
        LinearLayout.LayoutParams nUrlLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        nUrlLp.topMargin = dp(4);
        rightCol.addView(tvNuvioUrlText, nUrlLp);

        cols.addView(rightCol, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 0.95f));
        outer.addView(cols, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        sv.addView(outer, new FrameLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        return sv;
    }

    private void updateTvLanToggleUi() {
        if (btnTvLanToggle == null) return;
        boolean on = TvModePrefs.isTvLanAdminEnabled(this);
        btnTvLanToggle.setText(on ? "Ağdan Yönetim (QR): Açık" : "Ağdan Yönetim (QR): Kapalı");
        btnTvLanToggle.setTextColor(on ? OK : FG_MUTED);
        btnTvLanToggle.setBackground(focusablePill(
            on ? OK_SOFT : BG_SURFACE_2,
            on ? 0x3D66BB6A : BG_SURFACE_3,
            on ? 0x5566BB6A : BORDER_STRONG,
            14
        ));
    }

    private void updateTvAutoStartToggleUi() {
        if (btnTvAutoStart == null) return;
        boolean on = BootReceiver.isAutoStartEnabled(this);
        btnTvAutoStart.setText(on ? "Otomatik Başlat: Açık" : "Otomatik Başlat: Kapalı");
        btnTvAutoStart.setTextColor(on ? OK : FG_MUTED);
        btnTvAutoStart.setBackground(focusablePill(
            on ? OK_SOFT : BG_SURFACE_2,
            on ? 0x3D66BB6A : BG_SURFACE_3,
            on ? 0x5566BB6A : BORDER_STRONG,
            14
        ));
    }

    private void refreshTvDashboardQr() {
        if (tvQrImage == null || tvQrUrlText == null) return;
        updateTvLanToggleUi();
        updateTvAutoStartToggleUi();
        boolean lanOn = TvModePrefs.isTvLanAdminEnabled(this);
        if (!lanOn) {
            tvQrUrlText.setText("Ağdan yönetim kapalı");
            tvQrHintText.setText("Telefondan ayarlamak için aşağıdaki 'Ağdan Yönetim (QR)' düğmesini aç.");
            tvQrImage.setImageBitmap(null);
            lastQrUrl = "";
            return;
        }
        String ip = LanettirrService.getLanIp();
        if (ip == null || ip.isEmpty()) {
            tvQrUrlText.setText("Wi-Fi / Ethernet IP bulunamadı");
            tvQrHintText.setText("TV ağa bağlandığında QR kod otomatik oluşur. Şimdilik soldan 'TV'de Ayarları Aç' kullanabilirsin.");
            tvQrImage.setImageBitmap(null);
            lastQrUrl = "";
            return;
        }
        String displayUrl = "http://" + ip + ":" + CONFIGURE_PORT + "/configure";
        String pair = NodeProcessManager.getTvPairToken();
        String code = NodeProcessManager.getTvPairCode();
        if (pair == null || pair.isEmpty() || code == null || code.length() != 6) {
            tvQrUrlText.setText("QR kod hazırlanıyor...");
            tvQrHintText.setText("Servis başlayınca QR kod ve giriş kodu burada görünür.");
            tvQrImage.setImageBitmap(null);
            lastQrUrl = "";
            return;
        }
        String qrUrl = displayUrl + "?pair=" + pair;
        // Large enough to read from the sofa.
        android.text.SpannableString urlAndCode = new android.text.SpannableString(displayUrl + "\nKod: " + code.substring(0, 3) + " " + code.substring(3));
        int codeStart = displayUrl.length() + 1;
        int codeEnd = urlAndCode.length();
        urlAndCode.setSpan(new android.text.style.RelativeSizeSpan(1.9f), codeStart, codeEnd, android.text.Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        urlAndCode.setSpan(new android.text.style.StyleSpan(Typeface.BOLD), codeStart, codeEnd, android.text.Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        urlAndCode.setSpan(new android.text.style.ForegroundColorSpan(PRIMARY), codeStart, codeEnd, android.text.Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        tvQrUrlText.setText(urlAndCode);
        tvQrHintText.setText("Aynı Wi-Fi'daki telefonundan QR'ı okut. Telefon kod isterse alttaki 6 haneli kodu yaz.");
        if (!qrUrl.equals(lastQrUrl)) {
            Bitmap bmp = QrCodeGenerator.generateBitmap(qrUrl, dp(176));
            if (bmp != null) {
                tvQrImage.setImageBitmap(bmp);
                lastQrUrl = qrUrl;
            }
        }
    }

    private void syncTvWebBarFocusUp() {
        int upId = (updateBanner != null && updateBanner.getVisibility() == View.VISIBLE && btnUpdateAction != null)
            ? btnUpdateAction.getId()
            : View.NO_ID;
        if (btnTvBackDashboard != null) btnTvBackDashboard.setNextFocusUpId(upId);
        if (btnTvCursorToggle != null) btnTvCursorToggle.setNextFocusUpId(upId);
        if (btnTvWebReload != null) btnTvWebReload.setNextFocusUpId(upId);
    }

    private void showTvDashboardUi() {
        tvWebViewOpen = false;
        if (bootOverlay != null) bootOverlay.setVisibility(View.GONE);
        if (webView != null) webView.setVisibility(View.GONE);
        if (tvWebBar != null) tvWebBar.setVisibility(View.GONE);
        if (tvCursorOverlay != null) tvCursorOverlay.setCursorEnabled(false);
        setNativeTopBarVisible(false);
        if (tvDashboard != null) {
            tvDashboard.setVisibility(View.VISIBLE);
            refreshTvDashboardQr();
            View focused = getCurrentFocus();
            if (btnTvOpenWeb != null && (focused == null || !isDescendantOf(focused, tvDashboard))) {
                btnTvOpenWeb.post(() -> { if (btnTvOpenWeb != null) btnTvOpenWeb.requestFocus(); });
            }
        }
    }

    private void openTvWebView() {
        tvWebViewOpen = true;
        if (tvDashboard != null) tvDashboard.setVisibility(View.GONE);
        setNativeTopBarVisible(false);
        if (tvWebBar != null) tvWebBar.setVisibility(View.VISIBLE);
        if (webPageReady && webView != null) {
            if (bootOverlay != null) bootOverlay.setVisibility(View.GONE);
            webView.setVisibility(View.VISIBLE);
            if (tvCursorOverlay != null) tvCursorOverlay.setCursorEnabled(tvCursorPreferred);
            updateTvCursorToggleUi();
            webView.requestFocus();
        } else {
            if (bootOverlay != null) bootOverlay.setVisibility(View.VISIBLE);
            if (webView != null) webView.setVisibility(View.GONE);
            triggerConfigureLoad();
        }
    }

    private void closeTvWebView() {
        tvWebViewOpen = false;
        if (tvCursorOverlay != null) tvCursorOverlay.setCursorEnabled(false);
        if (tvWebBar != null) tvWebBar.setVisibility(View.GONE);
        onStateChanged(LanettirrService.getState());
    }

    private void toggleTvCursorMode() {
        if (tvCursorOverlay == null) return;
        boolean next = !tvCursorOverlay.isCursorEnabled();
        tvCursorPreferred = next;
        tvCursorOverlay.setCursorEnabled(next);
        updateTvCursorToggleUi();
        if (next && webView != null) webView.requestFocus();
        Toast.makeText(this, next ? "Sanal imleç açıldı (Yön tuşları + OK)" : "Sanal imleç kapatıldı (D-pad odak)", Toast.LENGTH_SHORT).show();
    }

    private void updateTvCursorToggleUi() {
        if (btnTvCursorToggle == null || tvCursorOverlay == null) return;
        boolean on = tvCursorOverlay.isCursorEnabled();
        btnTvCursorToggle.setText(on ? "İmleç: Açık" : "İmleç: Kapalı");
        btnTvCursorToggle.setTextColor(on ? OK : FG_2);
        btnTvCursorToggle.setBackground(focusablePill(
            on ? OK_SOFT : BG_SURFACE_2,
            on ? 0x3D66BB6A : BG_SURFACE_3,
            on ? 0x5566BB6A : BORDER_STRONG,
            999
        ));
    }

    private ServiceRowViews makeServiceRow(LinearLayout parent, String label, String portLabel) {
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setBackground(roundedRect(BG_SURFACE_2, BORDER, 14));
        row.setPadding(dp(12), dp(10), dp(12), dp(10));

        View dot = new View(this);
        GradientDrawable dotBg = new GradientDrawable();
        dotBg.setShape(GradientDrawable.OVAL);
        dotBg.setColor(FG_MUTED);
        dot.setBackground(dotBg);
        LinearLayout.LayoutParams dotLp = new LinearLayout.LayoutParams(dp(7), dp(7));
        dotLp.setMarginEnd(dp(10));
        row.addView(dot, dotLp);

        LinearLayout nameCol = new LinearLayout(this);
        nameCol.setOrientation(LinearLayout.HORIZONTAL);
        nameCol.setGravity(Gravity.CENTER_VERTICAL);

        TextView name = new TextView(this);
        name.setText(label);
        name.setTextColor(FG);
        name.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        name.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        nameCol.addView(name);

        TextView port = new TextView(this);
        port.setText(" " + portLabel);
        port.setTextColor(FG_MUTED);
        port.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
        port.setTypeface(Typeface.MONOSPACE);
        nameCol.addView(port);

        row.addView(nameCol, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        TextView badge = new TextView(this);
        badge.setText("Kapalı");
        badge.setTextColor(FG_MUTED);
        badge.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
        badge.setTypeface(Typeface.create("sans-serif-medium", Typeface.BOLD));
        badge.setBackground(roundedRect(BG_SURFACE_3, 0, 999));
        badge.setPadding(dp(9), dp(3), dp(9), dp(3));
        row.addView(badge);

        LinearLayout.LayoutParams rowLp = new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        rowLp.bottomMargin = dp(8);
        parent.addView(row, rowLp);
        ServiceRowViews views = new ServiceRowViews(dot, badge);
        views.port = port;
        return views;
    }

    private void setRowPort(ServiceRowViews r, int portNum) {
        if (r == null || r.port == null) return;
        String want = " :" + portNum;
        if (!want.contentEquals(r.port.getText())) r.port.setText(want);
    }

    private void setRowBadge(ServiceRowViews r, boolean ready, boolean active) {
        int color = ready ? OK : (active ? WARN : FG_MUTED);
        int bg = ready ? OK_SOFT : (active ? WARN_SOFT : BG_SURFACE_3);
        String text = ready ? "Hazır" : (active ? "Başlatılıyor" : "Kapalı");
        if (r.dot.getBackground() instanceof GradientDrawable) {
            ((GradientDrawable) r.dot.getBackground()).setColor(color);
        }
        r.badge.setText(text);
        r.badge.setTextColor(color);
        r.badge.setBackground(roundedRect(bg, 0, 999));
    }

    private void updateProgressBar(int readyCount, boolean active) {
        if (bootProgressFill == null) return;
        View parent = (View) bootProgressFill.getParent();
        if (parent == null) return;
        parent.post(() -> {
            int fullW = parent.getWidth();
            if (fullW <= 0) return;
            float frac = active ? Math.max(0.08f, readyCount / 5f) : (readyCount / 5f);
            ViewGroup.LayoutParams lp = bootProgressFill.getLayoutParams();
            lp.width = Math.max(active ? dp(14) : 0, Math.round(fullW * frac));
            bootProgressFill.setLayoutParams(lp);
        });
    }

    @Override
    public void onStateChanged(LanettirrService.StatusSnapshot s) {
        if (statusText == null) return;
        statusText.setText(s.detail);

        int pillFg = FG_MUTED;
        int pillBg = NEUTRAL_SOFT;
        if ("RUNNING".equals(s.phase) && s.megaReady) {
            pillFg = OK;
            pillBg = OK_SOFT;
        } else if ("EXTRACTING".equals(s.phase) || "STARTING".equals(s.phase)) {
            pillFg = WARN;
            pillBg = WARN_SOFT;
        } else if ("ERROR".equals(s.phase)) {
            pillFg = DANGER;
            pillBg = DANGER_SOFT;
        }
        statusText.setTextColor(pillFg);
        statusPill.setBackground(roundedRect(pillBg, 0, 999));
        if (statusDot.getBackground() instanceof GradientDrawable) {
            ((GradientDrawable) statusDot.getBackground()).setColor(pillFg);
        }

        boolean active = s.isActive();
        if (active) {
            btnToggle.setText("Durdur");
            btnToggle.setTextColor(DANGER);
            btnToggle.setBackground(focusablePill(DANGER_SOFT, 0x3DE36A8A, 0x55E36A8A, 999));
        } else {
            btnToggle.setText("Başlat");
            btnToggle.setTextColor(PRIMARY_FG);
            btnToggle.setBackground(focusablePill(PRIMARY, PRIMARY_PRESSED, 0, 999));
        }
        btnReload.setVisibility(s.megaReady ? View.VISIBLE : View.GONE);

        int ready = s.readyCount();
        bootCountPill.setText(ready + "/5");
        bootCountPill.setTextColor(ready == 5 ? OK : FG);
        updateProgressBar(ready, active);

        setRowBadge(rowCs, s.csReady, active);
        setRowBadge(rowEgress, s.egressReady, active);
        setRowBadge(rowKraptor, s.kraptorReady, active);
        setRowBadge(rowTrhub, s.trhubReady, active);
        setRowBadge(rowMega, s.megaReady, active);
        setRowPort(rowCs, NodeProcessManager.getBbPort());
        setRowPort(rowEgress, NodeProcessManager.getEgressPort());
        setRowPort(rowKraptor, NodeProcessManager.getBridgePort());
        setRowPort(rowTrhub, NodeProcessManager.getHubPort());

        if (tvRowCs != null) {
            setRowBadge(tvRowCs, s.csReady, active);
            setRowBadge(tvRowEgress, s.egressReady, active);
            setRowBadge(tvRowKraptor, s.kraptorReady, active);
            setRowBadge(tvRowTrhub, s.trhubReady, active);
            setRowBadge(tvRowMega, s.megaReady, active);
            setRowPort(tvRowCs, NodeProcessManager.getBbPort());
            setRowPort(tvRowEgress, NodeProcessManager.getEgressPort());
            setRowPort(tvRowKraptor, NodeProcessManager.getBridgePort());
            setRowPort(tvRowTrhub, NodeProcessManager.getHubPort());
            if (tvStatusPill != null) {
                tvStatusPill.setText(ready + "/5 " + (ready == 5 ? "Hazır" : (active ? "Başlatılıyor" : "Kapalı")));
                tvStatusPill.setTextColor(ready == 5 ? OK : (active ? WARN : FG_MUTED));
                tvStatusPill.setBackground(roundedRect(ready == 5 ? OK_SOFT : (active ? WARN_SOFT : BG_SURFACE_3), 0, 999));
            }
        }

        if ("EXTRACTING".equals(s.phase)) {
            bootSubtitle.setText("İlk kurulum dosyaları açılıyor (birkaç saniye)...");
        } else if ("STARTING".equals(s.phase)) {
            bootSubtitle.setText("Servisler hazırlanıyor (" + ready + "/5)...");
        } else if ("ERROR".equals(s.phase)) {
            bootSubtitle.setText("Hata: " + (s.error != null ? s.error : "Servis başlatılamadı"));
        } else if ("STOPPED".equals(s.phase)) {
            bootSubtitle.setText("Sunucu durduruldu.");
        } else if (s.megaReady && !webPageReady) {
            bootSubtitle.setText("Arayüz yükleniyor...");
        } else {
            bootSubtitle.setText(s.detail);
        }

        btnBootAction.setVisibility(("STOPPED".equals(s.phase) || "ERROR".equals(s.phase)) ? View.VISIBLE : View.GONE);

        if (s.megaReady) {
            if (tvModeActive && !tvWebViewOpen) {
                ui.removeCallbacks(logPreviewTicker);
                showTvDashboardUi();
            } else {
                if (webPageReady) {
                    bootOverlay.setVisibility(View.GONE);
                    if (tvDashboard != null) tvDashboard.setVisibility(View.GONE);
                    ui.removeCallbacks(logPreviewTicker);
                    webView.setVisibility(View.VISIBLE);
                    setNativeTopBarVisible(false);
                    if (tvModeActive && tvWebViewOpen) {
                        if (tvWebBar != null) tvWebBar.setVisibility(View.VISIBLE);
                        if (tvCursorOverlay != null) tvCursorOverlay.setCursorEnabled(tvCursorPreferred);
                        updateTvCursorToggleUi();
                    }
                    pushNativeStateToWebView(s);
                } else {
                    if (tvDashboard != null) tvDashboard.setVisibility(View.GONE);
                    setNativeTopBarVisible(!tvModeActive);
                    if (tvWebBar != null) tvWebBar.setVisibility(tvModeActive ? View.VISIBLE : View.GONE);
                    bootOverlay.setVisibility(View.VISIBLE);
                    webView.setVisibility(View.GONE);
                    if (!webLoadedOnce) {
                        triggerConfigureLoad();
                    } else {
                        scheduleConfigureRetry();
                    }
                }
            }
        } else {
            if (tvDashboard != null) tvDashboard.setVisibility(View.GONE);
            if (tvWebBar != null) tvWebBar.setVisibility(View.GONE);
            if (tvCursorOverlay != null) tvCursorOverlay.setCursorEnabled(false);
            if (webLoadedOnce || webPageReady) {
                resetWebViewState();
            } else {
                webView.setVisibility(View.GONE);
                setNativeTopBarVisible(true);
            }
            bootOverlay.setVisibility(View.VISIBLE);
            refreshBootLogPreview();
            ui.removeCallbacks(logPreviewTicker);
            if (active) ui.postDelayed(logPreviewTicker, 800);
        }
    }

    private boolean isBatteryOptNeeded() {
        try {
            PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
            return pm != null && !pm.isIgnoringBatteryOptimizations(getPackageName());
        } catch (Throwable ignored) {
            return false;
        }
    }

    private String buildNativeStateJson(LanettirrService.StatusSnapshot snap) {
        int ready = snap != null ? snap.readyCount() : 0;
        boolean active = snap != null && snap.isActive();
        boolean bat = isBatteryOptNeeded();
        boolean autoBoot = BootReceiver.isAutoStartEnabled(this);
        return "{\"ready\":" + ready + ",\"total\":5,\"active\":" + active + ",\"batteryNeeded\":" + bat + ",\"autoStartBoot\":" + autoBoot + "}";
    }

    private void pushNativeStateToWebView(LanettirrService.StatusSnapshot snap) {
        if (webView == null || !webPageReady || isFinishing() || isDestroyed()) return;
        final String json = buildNativeStateJson(snap);
        ui.post(() -> {
            if (webView == null || isFinishing() || isDestroyed()) return;
            try {
                webView.evaluateJavascript("if(window.__lanettirrNativeState)window.__lanettirrNativeState(" + json + ");", null);
            } catch (Throwable ignored) {}
        });
    }

    private void refreshBootLogPreview() {
        List<String> lines = LogBuffer.tail(7);
        if (lines.isEmpty()) {
            bootLogPreview.setText("Bekleniyor...");
            return;
        }
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < lines.size(); i++) {
            if (i > 0) sb.append('\n');
            sb.append(lines.get(i));
        }
        bootLogPreview.setText(sb.toString());
    }

    private void updateBatteryButtonVisibility() {
        if (btnBattery == null) return;
        btnBattery.setVisibility(isBatteryOptNeeded() ? View.VISIBLE : View.GONE);
        pushNativeStateToWebView(LanettirrService.getState());
    }

    @SuppressLint("BatteryLife")
    private void openBatteryOptimizationSettings() {
        try {
            Intent i = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
            i.setData(Uri.parse("package:" + getPackageName()));
            startActivity(i);
        } catch (Throwable e) {
            try {
                startActivity(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));
            } catch (Throwable e2) {
                Toast.makeText(this, "Pil ayarları açılamadı", Toast.LENGTH_SHORT).show();
            }
        }
    }

    private void showLogsDialog() {
        String dump = LogBuffer.dump();
        if (dump.isEmpty()) dump = "(Henüz log yok)";

        LinearLayout container = new LinearLayout(this);
        container.setOrientation(LinearLayout.VERTICAL);
        container.setBackgroundColor(BG_CODE);

        LinearLayout metaBar = new LinearLayout(this);
        metaBar.setOrientation(LinearLayout.HORIZONTAL);
        metaBar.setGravity(Gravity.CENTER_VERTICAL);
        metaBar.setBackgroundColor(BG_SURFACE);
        metaBar.setPadding(dp(14), dp(10), dp(14), dp(10));

        TextView verLabel = new TextView(this);
        verLabel.setText("APK v" + ApkUpdater.getInstalledVersion(this));
        verLabel.setTextColor(FG_2);
        verLabel.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        verLabel.setTypeface(Typeface.create("sans-serif-medium", Typeface.BOLD));
        metaBar.addView(verLabel, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        Button btnCheckApk = makeToolbarPill("APK Güncelleme Kontrolü", BG_SURFACE_2, BG_SURFACE_3, BORDER_STRONG, FG);
        metaBar.addView(btnCheckApk);
        container.addView(metaBar, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        LinearLayout bootBar = new LinearLayout(this);
        bootBar.setOrientation(LinearLayout.HORIZONTAL);
        bootBar.setGravity(Gravity.CENTER_VERTICAL);
        bootBar.setBackgroundColor(BG_SURFACE);
        bootBar.setPadding(dp(14), dp(4), dp(14), dp(10));

        TextView bootLabel = new TextView(this);
        bootLabel.setText("Cihaz açılınca otomatik başlat");
        bootLabel.setTextColor(FG_2);
        bootLabel.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        bootBar.addView(bootLabel, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        final boolean initAutoBoot = BootReceiver.isAutoStartEnabled(this);
        final Button btnAutoBoot = makeToolbarPill(
            initAutoBoot ? "Açık" : "Kapalı",
            initAutoBoot ? OK_SOFT : BG_SURFACE_2,
            initAutoBoot ? 0x3D66BB6A : BG_SURFACE_3,
            initAutoBoot ? 0x5566BB6A : BORDER_STRONG,
            initAutoBoot ? OK : FG_MUTED
        );
        btnAutoBoot.setOnClickListener(v -> {
            boolean next = !BootReceiver.isAutoStartEnabled(this);
            BootReceiver.setAutoStartEnabled(this, next);
            btnAutoBoot.setText(next ? "Açık" : "Kapalı");
            btnAutoBoot.setTextColor(next ? OK : FG_MUTED);
            btnAutoBoot.setBackground(focusablePill(
                next ? OK_SOFT : BG_SURFACE_2,
                next ? 0x3D66BB6A : BG_SURFACE_3,
                next ? 0x5566BB6A : BORDER_STRONG,
                999
            ));
            updateTvAutoStartToggleUi();
            pushNativeStateToWebView(LanettirrService.getState());
            Toast.makeText(this, next ? "Açılışta otomatik başlatma açıldı" : "Açılışta otomatik başlatma kapatıldı", Toast.LENGTH_SHORT).show();
        });
        bootBar.addView(btnAutoBoot);
        container.addView(bootBar, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        LinearLayout tvBar = new LinearLayout(this);
        tvBar.setOrientation(LinearLayout.HORIZONTAL);
        tvBar.setGravity(Gravity.CENTER_VERTICAL);
        tvBar.setBackgroundColor(BG_SURFACE);
        tvBar.setPadding(dp(14), dp(4), dp(14), dp(10));

        TextView tvModeLbl = new TextView(this);
        tvModeLbl.setText("TV Modu (Kumanda & QR)");
        tvModeLbl.setTextColor(FG_2);
        tvModeLbl.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        tvBar.addView(tvModeLbl, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));

        final boolean initTvMode = TvModePrefs.isTvMode(this);
        final Button btnTvModeToggle = makeToolbarPill(
            initTvMode ? "Açık" : "Kapalı",
            initTvMode ? OK_SOFT : BG_SURFACE_2,
            initTvMode ? 0x3D66BB6A : BG_SURFACE_3,
            initTvMode ? 0x5566BB6A : BORDER_STRONG,
            initTvMode ? OK : FG_MUTED
        );
        tvBar.addView(btnTvModeToggle);
        container.addView(tvBar, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        ScrollView sv = new ScrollView(this);
        sv.setBackgroundColor(BG_CODE);
        TextView tv = new TextView(this);
        tv.setText(dump);
        tv.setTextColor(FG_2);
        tv.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
        tv.setTypeface(Typeface.MONOSPACE);
        tv.setTextIsSelectable(true);
        tv.setPadding(dp(14), dp(14), dp(14), dp(14));
        sv.addView(tv);
        sv.post(() -> sv.fullScroll(View.FOCUS_DOWN));
        container.addView(sv, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, dp(360)));

        final String finalDump = dump;
        final AlertDialog dlg = new AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
            .setTitle("Lanettirr Loglar")
            .setView(container)
            .setPositiveButton("Kopyala", (d, w) -> copyToClipboard(finalDump))
            .setNeutralButton("Yeniden Başlat", (d, w) -> {
                resetWebViewState();
                LanettirrService.restartService(this);
            })
            .setNegativeButton("Kapat", null)
            .create();
        btnCheckApk.setOnClickListener(v -> {
            dlg.dismiss();
            runApkUpdateCheck(true);
        });
        btnTvModeToggle.setOnClickListener(v -> {
            boolean next = !TvModePrefs.isTvMode(this);
            TvModePrefs.setTvModeOverride(this, next ? "on" : "off");
            if (next) TvModePrefs.setTvLanAdminEnabled(this, true);
            tvModeActive = next;
            tvWebViewOpen = false;
            dlg.dismiss();
            Toast.makeText(this, next ? "TV Modu açıldı, servis yenileniyor..." : "TV Modu kapatıldı", Toast.LENGTH_SHORT).show();
            if (next) {
                resetWebViewState();
                LanettirrService.restartService(this);
            } else {
                if (tvDashboard != null) tvDashboard.setVisibility(View.GONE);
                if (tvWebBar != null) tvWebBar.setVisibility(View.GONE);
                if (tvCursorOverlay != null) tvCursorOverlay.setCursorEnabled(false);
                onStateChanged(LanettirrService.getState());
            }
        });
        dlg.show();
    }

    private void runApkUpdateCheck(final boolean interactive) {
        if (apkDownloading) {
            if (interactive) Toast.makeText(this, "Güncelleme zaten indiriliyor...", Toast.LENGTH_SHORT).show();
            return;
        }
        lastApkUpdateCheckMs = System.currentTimeMillis();
        if (interactive) {
            Toast.makeText(this, "Güncelleme kontrol ediliyor...", Toast.LENGTH_SHORT).show();
        }
        ApkUpdater.checkForUpdate(this, info -> ui.post(() -> {
            if (isFinishing() || isDestroyed()) return;
            if (info.error != null) {
                if (interactive) {
                    Toast.makeText(this, "Güncelleme kontrol edilemedi: " + info.error, Toast.LENGTH_SHORT).show();
                }
                return;
            }
            if (info.updateAvailable) {
                if (!interactive && dismissedUpdateVersion != null && dismissedUpdateVersion.equals(info.latestVersion)) {
                    return;
                }
                dismissedUpdateVersion = null;
                pendingUpdateInfo = info;
                downloadedUpdateApk = null;
                String sizeTxt = info.apkSize > 0
                    ? String.format(Locale.US, " · %.1f MB", info.apkSize / 1048576.0)
                    : "";
                updateBannerTitle.setText("Yeni güncelleme hazır");
                updateVersionPill.setText("v" + info.latestVersion);
                updateBannerText.setText("v" + info.currentVersion + " → v" + info.latestVersion + sizeTxt);
                btnUpdateAction.setText("Güncelle");
                btnUpdateAction.setEnabled(true);
                btnUpdateDismiss.setVisibility(View.VISIBLE);
                updateProgressTrack.setVisibility(View.GONE);
                updateBanner.setVisibility(View.VISIBLE);
                syncTvWebBarFocusUp();
            } else if (info.otaAvailable) {
                if (interactive) {
                    String sizeTxt = info.bundleSize > 0
                        ? String.format(Locale.US, " (%.1f MB)", info.bundleSize / 1048576.0)
                        : "";
                    new AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
                        .setTitle("Hızlı Güncelleme Hazır (v" + info.latestVersion + ")")
                        .setMessage("Mevcut sürüm: v" + info.currentVersion
                            + "\nYeni sürüm: v" + info.latestVersion + sizeTxt
                            + "\n\nAPK kurmadan uygulama içi güncelleme uygulanabilir. Şimdi güncellemek ister misiniz?")
                        .setPositiveButton("Güncelle", (d, w) -> {
                            Toast.makeText(this, "OTA güncellemesi başlatılıyor (v" + info.latestVersion + ")...", Toast.LENGTH_LONG).show();
                            LanettirrService.requestOtaUpdate(this, info.latestVersion);
                        })
                        .setNegativeButton("Sonra", null)
                        .show();
                }
            } else if (interactive) {
                Toast.makeText(this, "Uygulama güncel (v" + info.currentVersion + ")", Toast.LENGTH_SHORT).show();
            }
        }));
    }

    private void startApkDownloadAndInstall(final ApkUpdater.UpdateInfo info) {
        if (apkDownloading || info == null) return;
        apkDownloading = true;
        btnUpdateAction.setEnabled(false);
        btnUpdateAction.setText("İndiriliyor");
        btnUpdateDismiss.setVisibility(View.GONE);
        updateProgressTrack.setVisibility(View.VISIBLE);
        updateBanner.setVisibility(View.VISIBLE);
        syncTvWebBarFocusUp();
        setApkProgress(0);
        updateBannerTitle.setText("Güncelleme indiriliyor");
        updateBannerText.setText("İndiriliyor...");

        ApkUpdater.downloadAndVerify(this, info, new ApkUpdater.DownloadCallback() {
            @Override
            public void onProgress(final int percent, final long downloaded, final long total, final String status) {
                ui.post(() -> {
                    if (isFinishing() || isDestroyed()) return;
                    setApkProgress(percent);
                    if (total > 0 && downloaded > 0 && percent < 100) {
                        updateBannerText.setText(String.format(Locale.US, "%s %%%d (%.1f/%.1f MB)",
                            status, percent, downloaded / 1048576.0, total / 1048576.0));
                    } else {
                        updateBannerText.setText(status);
                    }
                });
            }

            @Override
            public void onReady(final File apkFile) {
                ui.post(() -> {
                    apkDownloading = false;
                    downloadedUpdateApk = apkFile;
                    if (isFinishing() || isDestroyed()) return;
                    setApkProgress(100);
                    btnUpdateAction.setText("Kur");
                    btnUpdateAction.setEnabled(true);
                    btnUpdateDismiss.setVisibility(View.VISIBLE);
                    updateBannerTitle.setText("Doğrulandı · Kuruluma hazır");
                    updateBannerText.setText("SHA-256 doğrulandı · v" + info.latestVersion);
                    launchApkInstaller(apkFile);
                });
            }

            @Override
            public void onError(final String message) {
                ui.post(() -> {
                    apkDownloading = false;
                    downloadedUpdateApk = null;
                    if (isFinishing() || isDestroyed()) return;
                    btnUpdateAction.setText("Tekrar Dene");
                    btnUpdateAction.setEnabled(true);
                    btnUpdateDismiss.setVisibility(View.VISIBLE);
                    updateProgressTrack.setVisibility(View.GONE);
                    updateBannerTitle.setText("Güncelleme başarısız");
                    updateBannerText.setText("İndirme hatası: " + message);
                    Toast.makeText(MainActivity.this, "Güncelleme hatası: " + message, Toast.LENGTH_LONG).show();
                });
            }
        });
    }

    private void setApkProgress(final int percent) {
        if (updateProgressTrack == null || updateProgressFill == null) return;
        final int clamped = Math.max(0, Math.min(100, percent));
        updateProgressTrack.post(() -> {
            int w = updateProgressTrack.getWidth();
            if (w <= 0) return;
            ViewGroup.LayoutParams lp = updateProgressFill.getLayoutParams();
            lp.width = (w * clamped) / 100;
            updateProgressFill.setLayoutParams(lp);
        });
    }

    private void launchApkInstaller(final File apkFile) {
        if (apkFile == null || !apkFile.isFile()) {
            Toast.makeText(this, "Güncelleme dosyası bulunamadı", Toast.LENGTH_SHORT).show();
            return;
        }
        if (!ApkUpdater.canInstallPackages(this)) {
            pendingInstallApk = apkFile;
            new AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
                .setTitle("Kurulum İzni Gerekli")
                .setMessage("Lanettirr'in yeni APK sürümünü kurabilmesi için 'Bu kaynaktan izin ver' seçeneğini açın. Geri döndüğünüzde kurulum otomatik başlayacaktır.")
                .setPositiveButton("Ayarları Aç", (d, w) -> {
                    try {
                        startActivity(ApkUpdater.buildUnknownSourcesIntent(this));
                    } catch (Throwable e) {
                        Toast.makeText(this, "Ayarlar açılamadı", Toast.LENGTH_SHORT).show();
                    }
                })
                .setNegativeButton("İptal", (d, w) -> pendingInstallApk = null)
                .show();
            return;
        }
        try {
            startActivity(ApkUpdater.buildInstallIntent());
        } catch (Throwable e) {
            LogBuffer.add("updater", "Install intent failed: " + e.getMessage());
            Toast.makeText(this, "Kurulum ekranı açılamadı: " + e.getMessage(), Toast.LENGTH_LONG).show();
        }
    }

    private void copyToClipboard(String text) {
        if (text == null) return;
        String safe = text.length() > MAX_CLIPBOARD_LEN ? text.substring(0, MAX_CLIPBOARD_LEN) : text;
        try {
            ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
            if (cm != null) {
                cm.setPrimaryClip(ClipData.newPlainText("Lanettirr", safe));
                Toast.makeText(this, "Panoya kopyalandı", Toast.LENGTH_SHORT).show();
            }
        } catch (Throwable ignored) {}
    }

    private void openExternalUri(Uri uri) {
        if (uri == null) return;
        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
        if (!ALLOWED_EXTERNAL_SCHEMES.contains(scheme)) {
            LogBuffer.add("security", "Blocked disallowed external URI scheme: " + scheme);
            return;
        }
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, uri);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(i);
        } catch (Throwable e) {
            Toast.makeText(this, "Bağlantıyı açacak uygulama bulunamadı", Toast.LENGTH_SHORT).show();
        }
    }

    private void injectClipboardBridge(WebView view) {
        String js = "(function(){"
            + "if(!window.LanettirrAndroid)return;"
            + "try{"
            + "  var origWrite = navigator.clipboard && navigator.clipboard.writeText ? navigator.clipboard.writeText.bind(navigator.clipboard) : null;"
            + "  var wrap = function(txt){"
            + "    try{ window.LanettirrAndroid.copyText(String(txt || '')); return Promise.resolve(); }"
            + "    catch(e){ return origWrite ? origWrite(txt) : Promise.reject(e); }"
            + "  };"
            + "  if(!navigator.clipboard){ Object.defineProperty(navigator,'clipboard',{value:{writeText:wrap},configurable:true}); }"
            + "  else { try{ navigator.clipboard.writeText = wrap; }catch(e){} }"
            + "}catch(e){}"
            + "})();";
        view.evaluateJavascript(js, null);
    }

    private boolean isTrustedBridgeCaller() {
        String url = lastWebViewUrl;
        if (url == null || url.isEmpty()) return false;
        try {
            return isTrustedConfigureOrigin(Uri.parse(url));
        } catch (Throwable t) {
            return false;
        }
    }

    private final class AndroidBridge {
        @JavascriptInterface
        public void copyText(final String text) {
            if (!isTrustedBridgeCaller()) return;
            ui.post(() -> copyToClipboard(text));
        }

        @JavascriptInterface
        public void openExternal(final String url) {
            if (!isTrustedBridgeCaller()) return;
            if (url == null || url.trim().isEmpty()) return;
            ui.post(() -> openExternalUri(Uri.parse(url.trim())));
        }

        @JavascriptInterface
        public void checkApkUpdate() {
            if (!isTrustedBridgeCaller()) return;
            ui.post(() -> runApkUpdateCheck(true));
        }

        @JavascriptInterface
        public void openLogs() {
            if (!isTrustedBridgeCaller()) return;
            ui.post(() -> showLogsDialog());
        }

        @JavascriptInterface
        public void stopServer() {
            if (!isTrustedBridgeCaller()) return;
            ui.post(() -> {
                resetWebViewState();
                LanettirrService.stopService(MainActivity.this);
            });
        }

        @JavascriptInterface
        public void openBatterySettings() {
            if (!isTrustedBridgeCaller()) return;
            ui.post(() -> openBatteryOptimizationSettings());
        }

        @JavascriptInterface
        public String getNativeState() {
            if (!isTrustedBridgeCaller()) return "{}";
            return buildNativeStateJson(LanettirrService.getState());
        }

        @JavascriptInterface
        public boolean getAutoStartEnabled() {
            if (!isTrustedBridgeCaller()) return false;
            return BootReceiver.isAutoStartEnabled(MainActivity.this);
        }

        @JavascriptInterface
        public boolean setAutoStartEnabled(final boolean enabled) {
            if (!isTrustedBridgeCaller()) return false;
            BootReceiver.setAutoStartEnabled(MainActivity.this, enabled);
            ui.post(() -> {
                updateTvAutoStartToggleUi();
                pushNativeStateToWebView(LanettirrService.getState());
            });
            return BootReceiver.isAutoStartEnabled(MainActivity.this);
        }

        @JavascriptInterface
        public String saveTextFile(final String fileName, final String content, final String mimeType) {
            if (!isTrustedBridgeCaller()) return buildSaveResultJson(false, null, null, false, "untrusted");
            return saveExportedTextFile(fileName, content, mimeType);
        }
    }

    private static String sanitizeExportFileName(String rawName, String safeMime) {
        String name = rawName == null ? "" : rawName.trim();
        int slash = Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\'));
        if (slash >= 0) name = name.substring(slash + 1);
        name = name.replaceAll("[^A-Za-z0-9._-]", "_");
        while (name.startsWith(".")) name = name.substring(1);
        if (name.length() > 96) name = name.substring(0, 96);
        if (name.isEmpty()) name = "lanettirr-backup.json";
        if ("application/json".equals(safeMime) && !name.toLowerCase(Locale.US).endsWith(".json")) {
            name = name + ".json";
        }
        return name;
    }

    private static String buildSaveResultJson(boolean ok, String path, String fileName, boolean pending, String error) {
        try {
            JSONObject o = new JSONObject();
            o.put("ok", ok);
            if (path != null) o.put("path", path);
            if (fileName != null) o.put("fileName", fileName);
            if (pending) o.put("pending", true);
            if (error != null) o.put("error", error);
            return o.toString();
        } catch (Throwable t) {
            return ok ? "{\"ok\":true}" : "{\"ok\":false,\"error\":\"json_error\"}";
        }
    }

    private String queryDisplayName(Uri uri, String fallbackName) {
        if (uri == null) return fallbackName != null ? fallbackName : "lanettirr-backup.json";
        try (Cursor c = getContentResolver().query(uri, new String[]{ OpenableColumns.DISPLAY_NAME }, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                String n = c.getString(0);
                if (n != null && !n.trim().isEmpty()) return n.trim();
            }
        } catch (Throwable ignored) {}
        return fallbackName != null ? fallbackName : "lanettirr-backup.json";
    }

    private String saveToAppDownloadsDir(String safeName, byte[] bytes) {
        try {
            File dir = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
            if (dir == null) dir = getFilesDir();
            if (dir != null && !dir.exists()) dir.mkdirs();
            File outFile = new File(dir, safeName);
            try (FileOutputStream fos = new FileOutputStream(outFile, false)) {
                fos.write(bytes);
                fos.flush();
            }
            return buildSaveResultJson(true, outFile.getAbsolutePath(), outFile.getName(), false, null);
        } catch (Throwable t) {
            LogBuffer.add("backup", "backup fallback save err: " + t.getMessage());
            return buildSaveResultJson(false, null, safeName, false, t.getMessage() != null ? t.getMessage() : "save_failed");
        }
    }

    private String saveExportedTextFile(String rawFileName, String content, String rawMimeType) {
        if (content == null) return buildSaveResultJson(false, null, null, false, "empty_content");
        final String safeMime = "text/plain".equalsIgnoreCase(rawMimeType != null ? rawMimeType.trim() : "")
            ? "text/plain"
            : "application/json";
        final String safeName = sanitizeExportFileName(rawFileName, safeMime);
        final byte[] bytes = content.getBytes(StandardCharsets.UTF_8);
        if (bytes.length == 0) return buildSaveResultJson(false, null, safeName, false, "empty_content");
        if (bytes.length > MAX_EXPORT_FILE_BYTES) {
            return buildSaveResultJson(false, null, safeName, false, "file_too_large");
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ContentResolver resolver = getContentResolver();
            Uri inserted = null;
            try {
                ContentValues values = new ContentValues();
                values.put(MediaStore.MediaColumns.DISPLAY_NAME, safeName);
                values.put(MediaStore.MediaColumns.MIME_TYPE, safeMime);
                values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
                values.put(MediaStore.MediaColumns.IS_PENDING, 1);
                inserted = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                if (inserted == null) throw new java.io.IOException("mediastore_insert_null");
                try (OutputStream os = resolver.openOutputStream(inserted, "w")) {
                    if (os == null) throw new java.io.IOException("mediastore_stream_null");
                    os.write(bytes);
                    os.flush();
                }
                ContentValues done = new ContentValues();
                done.put(MediaStore.MediaColumns.IS_PENDING, 0);
                resolver.update(inserted, done, null, null);
                String actualName = queryDisplayName(inserted, safeName);
                return buildSaveResultJson(true, "Download/" + actualName, actualName, false, null);
            } catch (Throwable t) {
                if (inserted != null) {
                    try { resolver.delete(inserted, null, null); } catch (Throwable ignored) {}
                }
                LogBuffer.add("backup", "backup mediastore err: " + t.getMessage());
                return saveToAppDownloadsDir(safeName, bytes);
            }
        }

        try {
            Intent createIntent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
            createIntent.addCategory(Intent.CATEGORY_OPENABLE);
            createIntent.setType(safeMime);
            createIntent.putExtra(Intent.EXTRA_TITLE, safeName);
            if (createIntent.resolveActivity(getPackageManager()) != null) {
                synchronized (pendingSaveLock) {
                    pendingSaveBytes = bytes;
                    pendingSaveFileName = safeName;
                }
                ui.post(() -> {
                    try {
                        startActivityForResult(createIntent, REQ_CREATE_DOCUMENT);
                    } catch (Throwable t) {
                        synchronized (pendingSaveLock) {
                            pendingSaveBytes = null;
                            pendingSaveFileName = null;
                        }
                        LogBuffer.add("backup", "backup picker err: " + t.getMessage());
                        Toast.makeText(MainActivity.this, "Dosya kaydedilemedi", Toast.LENGTH_LONG).show();
                    }
                });
                return buildSaveResultJson(true, null, safeName, true, null);
            }
        } catch (Throwable t) {
            LogBuffer.add("backup", "backup saf resolve err: " + t.getMessage());
        }
        return saveToAppDownloadsDir(safeName, bytes);
    }
}
