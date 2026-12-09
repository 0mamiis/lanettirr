package com.lanettirr.app;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Path;
import android.os.SystemClock;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.webkit.WebView;

/**
 * Virtual D-pad mouse cursor overlay for Android TV / TV Box remotes.
 * Lets users control any WebView button, toggle, country card, or dropdown
 * smoothly with standard D-pad arrows + OK button.
 */
public final class TvCursorOverlay extends View {
    public interface EdgeListener {
        void onRequestTopBarFocus();
    }

    private final Paint fillPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint strokePaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint ringPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Path arrowPath = new Path();
    private final float density;

    private WebView targetWebView;
    private EdgeListener edgeListener;
    private boolean cursorEnabled = false;
    private float cursorX = -1f;
    private float cursorY = -1f;
    private long lastMoveTime = 0L;
    private int holdSteps = 0;
    private boolean clicking = false;
    private final Runnable clearClickingRunnable = () -> {
        clicking = false;
        invalidate();
    };

    public TvCursorOverlay(Context ctx) {
        super(ctx);
        this.density = ctx.getResources().getDisplayMetrics().density;
        setClickable(false);
        setFocusable(false);

        fillPaint.setStyle(Paint.Style.FILL);
        fillPaint.setColor(0xFFFFFFFF);

        strokePaint.setStyle(Paint.Style.STROKE);
        strokePaint.setColor(0xFF0A0A12);
        strokePaint.setStrokeWidth(2.2f * density);
        strokePaint.setStrokeJoin(Paint.Join.ROUND);

        ringPaint.setStyle(Paint.Style.STROKE);
        ringPaint.setColor(0xFF7C5CFF);
        ringPaint.setStrokeWidth(2.2f * density);
    }

    public void attach(WebView wv, EdgeListener listener) {
        this.targetWebView = wv;
        this.edgeListener = listener;
    }

    public void setCursorEnabled(boolean enabled) {
        this.cursorEnabled = enabled;
        setVisibility(enabled ? VISIBLE : GONE);
        if (enabled && (cursorX < 0f || cursorY < 0f) && getWidth() > 0 && getHeight() > 0) {
            cursorX = getWidth() * 0.5f;
            cursorY = getHeight() * 0.35f;
        }
        invalidate();
    }

    public boolean isCursorEnabled() {
        return cursorEnabled;
    }

    @Override
    protected void onSizeChanged(int w, int h, int oldw, int oldh) {
        super.onSizeChanged(w, h, oldw, oldh);
        if (w > 0 && h > 0) {
            if (cursorX < 0f || cursorY < 0f) {
                cursorX = w * 0.5f;
                cursorY = h * 0.35f;
            } else {
                cursorX = Math.max(0f, Math.min(w - 1f, cursorX));
                cursorY = Math.max(0f, Math.min(h - 1f, cursorY));
            }
        }
    }

    public boolean handleKeyEvent(KeyEvent ev) {
        if (!cursorEnabled || targetWebView == null || targetWebView.getVisibility() != VISIBLE) {
            return false;
        }
        int code = ev.getKeyCode();
        int action = ev.getAction();

        if (code == KeyEvent.KEYCODE_DPAD_UP
            || code == KeyEvent.KEYCODE_DPAD_DOWN
            || code == KeyEvent.KEYCODE_DPAD_LEFT
            || code == KeyEvent.KEYCODE_DPAD_RIGHT) {
            if (action == KeyEvent.ACTION_UP) {
                holdSteps = 0;
                return true;
            }
            if (action == KeyEvent.ACTION_DOWN) {
                int w = getWidth();
                int h = getHeight();
                if (w <= 0 || h <= 0) return false;
                if (cursorX < 0f || cursorY < 0f) {
                    cursorX = w * 0.5f;
                    cursorY = h * 0.35f;
                }
                long now = SystemClock.uptimeMillis();
                if (now - lastMoveTime < 220L) {
                    holdSteps = Math.min(18, holdSteps + 1);
                } else {
                    holdSteps = 0;
                }
                lastMoveTime = now;
                float step = (16f + holdSteps * 3.2f) * density;
                int scrollStep = Math.round((48f + holdSteps * 10f) * density);

                if (code == KeyEvent.KEYCODE_DPAD_UP) {
                    if (cursorY <= 2f && !targetWebView.canScrollVertically(-1) && edgeListener != null) {
                        edgeListener.onRequestTopBarFocus();
                        return true;
                    }
                    cursorY -= step;
                    if (cursorY < h * 0.14f && targetWebView.canScrollVertically(-1)) {
                        targetWebView.scrollBy(0, -scrollStep);
                    }
                } else if (code == KeyEvent.KEYCODE_DPAD_DOWN) {
                    cursorY += step;
                    if (cursorY > h * 0.86f && targetWebView.canScrollVertically(1)) {
                        targetWebView.scrollBy(0, scrollStep);
                    }
                } else if (code == KeyEvent.KEYCODE_DPAD_LEFT) {
                    cursorX -= step;
                } else if (code == KeyEvent.KEYCODE_DPAD_RIGHT) {
                    cursorX += step;
                }
                cursorX = Math.max(0f, Math.min(w - 1f, cursorX));
                cursorY = Math.max(0f, Math.min(h - 1f, cursorY));
                invalidate();
                return true;
            }
            return true;
        }

        if (code == KeyEvent.KEYCODE_DPAD_CENTER
            || code == KeyEvent.KEYCODE_ENTER
            || code == KeyEvent.KEYCODE_NUMPAD_ENTER
            || code == KeyEvent.KEYCODE_BUTTON_A) {
            if (action == KeyEvent.ACTION_DOWN && ev.getRepeatCount() == 0) {
                int w = getWidth();
                int h = getHeight();
                if (w <= 0 || h <= 0) return true;
                if (cursorX < 0f || cursorY < 0f) {
                    cursorX = w * 0.5f;
                    cursorY = h * 0.35f;
                }
                clicking = true;
                invalidate();
                dispatchTap(cursorX, cursorY);
                removeCallbacks(clearClickingRunnable);
                postDelayed(clearClickingRunnable, 140L);
                return true;
            }
            return action == KeyEvent.ACTION_DOWN || action == KeyEvent.ACTION_UP;
        }

        return false;
    }

    @Override
    protected void onDetachedFromWindow() {
        removeCallbacks(clearClickingRunnable);
        super.onDetachedFromWindow();
    }

    private void dispatchTap(float x, float y) {
        if (targetWebView == null) return;
        long downTime = SystemClock.uptimeMillis();
        MotionEvent down = MotionEvent.obtain(downTime, downTime, MotionEvent.ACTION_DOWN, x, y, 0);
        MotionEvent up = null;
        try {
            targetWebView.dispatchTouchEvent(down);
            long upTime = Math.max(downTime, SystemClock.uptimeMillis());
            up = MotionEvent.obtain(downTime, upTime, MotionEvent.ACTION_UP, x, y, 0);
            targetWebView.dispatchTouchEvent(up);
        } catch (Throwable ignored) {
        } finally {
            down.recycle();
            if (up != null) up.recycle();
        }
    }

    @Override
    protected void onDraw(Canvas canvas) {
        if (!cursorEnabled || cursorX < 0f || cursorY < 0f) return;
        float s = density;
        if (clicking) {
            canvas.drawCircle(cursorX, cursorY, 13f * s, ringPaint);
        }
        arrowPath.reset();
        arrowPath.moveTo(cursorX, cursorY);
        arrowPath.lineTo(cursorX, cursorY + 21f * s);
        arrowPath.lineTo(cursorX + 5.5f * s, cursorY + 15.8f * s);
        arrowPath.lineTo(cursorX + 10.5f * s, cursorY + 24f * s);
        arrowPath.lineTo(cursorX + 13.8f * s, cursorY + 22.2f * s);
        arrowPath.lineTo(cursorX + 8.8f * s, cursorY + 14.2f * s);
        arrowPath.lineTo(cursorX + 15.8f * s, cursorY + 14.2f * s);
        arrowPath.close();

        canvas.drawPath(arrowPath, strokePaint);
        canvas.drawPath(arrowPath, fillPaint);
    }
}

