package com.veloq;

/**
 * The import service's route into Rust.
 *
 * <p>The service runs while the app is out of the foreground, where no JavaScript timer fires, so
 * it reads the engine's import job itself. The symbol is exported by libveloqrs.so directly, for
 * the reason {@link PushBridge} gives.
 */
public final class ImportBridge {
  private static volatile boolean loaded = false;

  private ImportBridge() {}

  /**
   * The job's state and counts as JSON: {@code phase} ({@code idle}, {@code running}, {@code
   * done}, {@code cancelled} or {@code stopped}), {@code seen}, {@code total} (null until the walk
   * reached its end), {@code stored}, {@code held} and {@code failed}. Null when the read failed.
   */
  public static String progress() {
    load();
    return nativeProgress();
  }

  private static void load() {
    if (!loaded) {
      synchronized (ImportBridge.class) {
        if (!loaded) {
          // Already in the process via the JSI adapter, but Java needs its own
          // registration before it will resolve a native method against it.
          System.loadLibrary("veloqrs");
          loaded = true;
        }
      }
    }
  }

  private static native String nativeProgress();
}
