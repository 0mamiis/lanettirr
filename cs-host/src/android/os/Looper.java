package android.os;

import android.util.Printer;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicReference;

/** Minimal JVM stub for Android's Looper so kotlinx.coroutines Dispatchers.Main and plugins initialize cleanly. */
public final class Looper {
  private static final ThreadLocal<Looper> TLS = new ThreadLocal<>();
  private static final Looper MAIN = new Looper("cs-main-looper");

  private final String name;
  private final AtomicReference<Thread> threadRef = new AtomicReference<>();
  private final ScheduledExecutorService exec;

  Looper() {
    this("cs-looper");
  }

  private Looper(String name) {
    this.name = name;
    this.exec = Executors.newSingleThreadScheduledExecutor(r -> {
      Thread t = new Thread(() -> {
        TLS.set(Looper.this);
        r.run();
      }, name);
      t.setDaemon(true);
      threadRef.set(t);
      return t;
    });
  }

  ScheduledExecutorService executor() {
    return exec;
  }

  public static Looper getMainLooper() {
    return MAIN;
  }

  public static Looper myLooper() {
    return TLS.get();
  }

  public static void prepare() {
    if (TLS.get() == null) TLS.set(MAIN);
  }

  public static void prepareMainLooper() {
    TLS.set(MAIN);
  }

  public static void loop() {}

  public static MessageQueue myQueue() {
    return null;
  }

  public MessageQueue getQueue() {
    return null;
  }

  public Thread getThread() {
    Thread t = threadRef.get();
    if (t == null) {
      try {
        exec.submit(() -> {}).get(2, TimeUnit.SECONDS);
      } catch (Throwable ignored) {}
      t = threadRef.get();
    }
    return t != null ? t : Thread.currentThread();
  }

  public boolean isCurrentThread() {
    return Thread.currentThread() == threadRef.get();
  }

  public void quit() {}
  public void quitSafely() {}
  public void dump(Printer pw, String prefix) {}
  public void setMessageLogging(Printer printer) {}

  @Override
  public String toString() {
    return "Looper (" + name + ")";
  }
}
