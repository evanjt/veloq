package com.veloq;

/**
 * The watch link's route into Rust for a section acknowledgement.
 *
 * <p>The watch can answer while Veloq is closed and no JavaScript runs, so the message goes to the
 * engine itself. The symbol is exported by libveloqrs.so directly, for the reason {@link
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
}
