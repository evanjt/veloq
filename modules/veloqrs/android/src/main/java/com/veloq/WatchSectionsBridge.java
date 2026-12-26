package com.veloq;

/**
 * The watch link's route into Rust for a section acknowledgement and the background sync.
 *
 * <p>The watch can answer while Veloq is closed and no JavaScript runs, so the message goes to the
 * engine itself, and the background sync composes its batches there too. The symbol is exported by libveloqrs.so directly, for the reason {@link
 * PushBridge} gives.
 */
public final class WatchSectionsBridge {
  private static volatile boolean loaded = false;

  private WatchSectionsBridge() {}

  /**
   * Records one {@code held} message as JSON: {@code {"k":"held","w":watch,"s":[{"i":section,
   * "r":revision}]}}. False when the engine would not open or the message was not a whole one.
   */
  public static boolean held(String dbPath, String message) {
    load();
    return nativeHeld(dbPath, message);
  }

  /**
   * The watches the background sync owes a batch, as a JSON list of ids. Empty unless the athlete
   * chose the experimental background check. Null when the engine would not open.
   */
  public static String owed(String dbPath) {
    load();
    return nativeOwed(dbPath);
  }

  /**
   * The next batch the background sync sends {@code watchId} in sync {@code sync} at {@code
   * place}, as JSON. The sections it carries are recorded as sent. Empty when the watch holds what
   * it should, and null when the engine would not compose it.
   */
  public static String batch(String dbPath, String watchId, long sync, int place) {
    load();
    return nativeBatch(dbPath, watchId, sync, place);
  }

  private static void load() {
    if (!loaded) {
      synchronized (WatchSectionsBridge.class) {
        if (!loaded) {
          System.loadLibrary("veloqrs");
          loaded = true;
        }
      }
    }
  }

  private static native boolean nativeHeld(String dbPath, String message);

  private static native String nativeOwed(String dbPath);

  private static native String nativeBatch(String dbPath, String watchId, long sync, int place);
}
