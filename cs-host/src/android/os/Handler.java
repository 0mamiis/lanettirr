package android.os;

import android.util.Printer;
import java.util.*;
import java.util.concurrent.*;

/** Minimal JVM stub for Android's Handler backed by Looper's single-threaded daemon ScheduledExecutorService. */
public class Handler {
  public interface Callback {
    boolean handleMessage(Message msg);
  }

  private final Looper looper;
  private final Callback callback;
  private final ConcurrentHashMap<Runnable, CopyOnWriteArrayList<ScheduledFuture<?>>> pending = new ConcurrentHashMap<>();

  public Handler() {
    this(defaultLooper(), null, false);
  }

  public Handler(Callback callback) {
    this(defaultLooper(), callback, false);
  }

  public Handler(Looper looper) {
    this(looper, null, false);
  }

  public Handler(Looper looper, Callback callback) {
    this(looper, callback, false);
  }

  public Handler(Looper looper, Callback callback, boolean async) {
    this.looper = looper != null ? looper : Looper.getMainLooper();
    this.callback = callback;
  }

  private static Looper defaultLooper() {
    Looper l = Looper.myLooper();
    return l != null ? l : Looper.getMainLooper();
  }

  public static Handler createAsync(Looper looper) {
    if (looper == null) throw new NullPointerException("looper must not be null");
    return new Handler(looper, null, true);
  }

  public static Handler createAsync(Looper looper, Callback callback) {
    if (looper == null) throw new NullPointerException("looper must not be null");
    return new Handler(looper, callback, true);
  }

  public final Looper getLooper() {
    return looper;
  }

  public void handleMessage(Message msg) {}

  public void dispatchMessage(Message msg) {
    if (msg == null) return;
    if (callback != null && callback.handleMessage(msg)) return;
    handleMessage(msg);
  }

  public String getMessageName(Message message) {
    return message == null ? "null" : ("0x" + Integer.toHexString(message.what));
  }

  public final boolean post(Runnable r) {
    return postDelayed(r, 0L);
  }

  public final boolean postAtFrontOfQueue(Runnable r) {
    return postDelayed(r, 0L);
  }

  public final boolean postDelayed(Runnable r, long delayMillis) {
    if (r == null) return false;
    long delay = Math.max(0L, delayMillis);
    final ScheduledFuture<?>[] holder = new ScheduledFuture<?>[1];
    Runnable wrapped = () -> {
      try {
        r.run();
      } catch (Throwable ignored) {
      } finally {
        CopyOnWriteArrayList<ScheduledFuture<?>> list = pending.get(r);
        if (list != null) {
          if (holder[0] != null) list.remove(holder[0]);
          if (list.isEmpty()) pending.remove(r, list);
        }
      }
    };
    try {
      ScheduledFuture<?> fut = looper.executor().schedule(wrapped, delay, TimeUnit.MILLISECONDS);
      holder[0] = fut;
      pending.computeIfAbsent(r, k -> new CopyOnWriteArrayList<>()).add(fut);
      if (fut.isDone()) {
        CopyOnWriteArrayList<ScheduledFuture<?>> list = pending.get(r);
        if (list != null) {
          list.remove(fut);
          if (list.isEmpty()) pending.remove(r, list);
        }
      }
      return true;
    } catch (RejectedExecutionException e) {
      return false;
    }
  }

  public final boolean postDelayed(Runnable r, Object token, long delayMillis) {
    return postDelayed(r, delayMillis);
  }

  public final boolean postAtTime(Runnable r, long uptimeMillis) {
    long now = System.nanoTime() / 1_000_000L;
    return postDelayed(r, Math.max(0L, uptimeMillis - now));
  }

  public final boolean postAtTime(Runnable r, Object token, long uptimeMillis) {
    return postAtTime(r, uptimeMillis);
  }

  public final void removeCallbacks(Runnable r) {
    if (r == null) return;
    CopyOnWriteArrayList<ScheduledFuture<?>> list = pending.remove(r);
    if (list != null) {
      for (ScheduledFuture<?> f : list) {
        try { f.cancel(false); } catch (Throwable ignored) {}
      }
    }
  }

  public final void removeCallbacks(Runnable r, Object token) {
    removeCallbacks(r);
  }

  public final void removeCallbacksAndMessages(Object token) {
    if (token == null) {
      for (Runnable r : new ArrayList<>(pending.keySet())) removeCallbacks(r);
    }
  }

  public final boolean hasCallbacks(Runnable r) {
    if (r == null) return false;
    CopyOnWriteArrayList<ScheduledFuture<?>> list = pending.get(r);
    if (list == null || list.isEmpty()) return false;
    for (ScheduledFuture<?> f : list) if (!f.isDone() && !f.isCancelled()) return true;
    return false;
  }

  public final boolean hasMessages(int what) { return false; }
  public final boolean hasMessages(int what, Object object) { return false; }
  public final void removeMessages(int what) {}
  public final void removeMessages(int what, Object object) {}

  public final boolean sendMessage(Message msg) {
    return sendMessageDelayed(msg, 0L);
  }

  public final boolean sendMessageDelayed(Message msg, long delayMillis) {
    if (msg == null) return false;
    return postDelayed(() -> dispatchMessage(msg), delayMillis);
  }

  public final boolean sendEmptyMessage(int what) {
    return sendEmptyMessageDelayed(what, 0L);
  }

  public final boolean sendEmptyMessageDelayed(int what, long delayMillis) {
    return postDelayed(() -> {
      Message m = new Message();
      m.what = what;
      dispatchMessage(m);
    }, delayMillis);
  }

  public final void dump(Printer pw, String prefix) {}
}
