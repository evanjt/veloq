package com.veloq;

/**
 * The push worker's route into Rust.
 *
 * <p>A data push wakes the app process and, on a cold start, no JavaScript runs
 * in it: nothing has opened the engine and nothing has set the credential. So
 * the worker carries both and hands them over before it asks for anything.
 *
 * <p>The symbols are exported by libveloqrs.so directly rather than through a
 * generated Kotlin binding. uniffi-bindgen cannot generate one without its
 * callback-interface initialisation, and a second installer of that vtable in
 * one process makes Rust dispatch a JavaScript-registered observer through
 * another language's handle map.
 *
 * <p>Every call blocks. The caller is an expedited worker, already off the main
 * thread and holding a budget measured in seconds.
 */
public final class PushBridge {
  private static volatile boolean loaded = false;

  private PushBridge() {}

  /**
   * Open the engine and set the credential, and say whether a fetch can be
   * attempted. Neither is replaced if the app is already running with its own.
   */
  public static boolean prepare(String dbPath, String authMethod, String secret, String athleteId) {
    load();
    return nativePrepare(dbPath, authMethod, secret, athleteId);
  }

  /**
   * Hand Rust the Garmin Personal key for the push about to run, or null when
   * the athlete has none. It is kept in process memory only, and a key the
   * app already holds is not replaced.
   */
  public static void holdGarminKey(String garminKey) {
    load();
    nativeHoldGarminKey(garminKey);
  }

  /**
   * Open the engine with no credential, so a failed run can still be recorded
   * and the plain entry can read the stored title. Nothing is replaced if the
   * app already has the engine open.
   */
  public static boolean open(String dbPath) {
    load();
    return nativeOpen(dbPath);
  }

  /**
   * Open the library for the foreground before JavaScript asks, when the last
   * session opened it and it owes no upgrade. Answers what it did, as the
   * position of Rust's {@code Prewarm}. Blocks for the open, so call it off the
   * main thread.
   */
  public static int prewarm(String dbPath) {
    load();
    return nativePrewarm(dbPath);
  }

  /**
   * One activity push end to end: the gate, the detail body, the track and
   * its index, then the sentence. Returns {@code {"title","body"}} as JSON, or
   * {@code {"skip":true}} when the gate says to post nothing or the push is
   * for a different athlete. {@code eventType} is the webhook event, or null
   * when the push carried none. Null means the call failed, and the worker
   * answers it with the plain fallback entry.
   */
  public static String activityPush(String activityId, String athleteId, String eventType) {
    load();
    return nativeActivityPush(activityId, athleteId, eventType);
  }

  /**
   * Open a sealed activity push under the install's push key, in hex, with no
   * engine open: the event as the plain push's JSON fields, or null when it is
   * not sealed or does not open.
   */
  public static String openSealed(String keyHex, String dataJson) {
    load();
    return nativeOpenSealed(keyHex, dataJson);
  }

  /**
   * Whether the push in hand is acted on, once the engine is open: a sealed
   * one always, and it is remembered; a plain one only while no sealed one has
   * opened since the app last registered. Call after {@link #open} or
   * {@link #prepare}.
   */
  public static boolean admitPush(boolean sealed) {
    load();
    return nativeAdmitPush(sealed);
  }

  /**
   * The stored notification switch from the opened database: 1 off, 0 on,
   * -1 when it could not be read. Call after {@link #open} or {@link #prepare}.
   */
  public static int notificationsOff() {
    load();
    return nativeNotificationsOff();
  }

  public static String fallbackNotification() {
    load();
    return nativeFallbackNotification();
  }

  public static void recordFailure(String activityId, String reason) {
    load();
    nativeRecordFailure(activityId, reason);
  }

  /**
   * The home-screen widget snapshot, composed by the same Rust the app
   * composes it with, from the context the app last stored. Null when there
   * is nothing to compose from, and the widgets keep the file they have.
   */
  public static String widgetSnapshot() {
    load();
    return nativeWidgetSnapshot();
  }

  /**
   * The widget snapshot from the stored rows, marked as being from the last
   * sync, for a refresh that runs no pull. Null as {@link #widgetSnapshot}.
   */
  public static String widgetSnapshotAsOfLastSync() {
    load();
    return nativeWidgetSnapshotAsOfLastSync();
  }

  /**
   * Opens the engine, pulls the last fortnight of wellness and composes the
   * widget snapshot, as one object holding the pull's status and the
   * snapshot. Null when the engine will not open or no context is stored,
   * and the widgets keep the file they have.
   */
  public static String widgetRefresh(
      String dbPath, String authMethod, String secret, String athleteId) {
    load();
    return nativeWidgetRefresh(dbPath, authMethod, secret, athleteId);
  }

  /**
   * The background Garmin check: lists the last two days, stores and announces
   * each new ride within {@code deadlineMs}, and answers every entry still owed
   * as JSON, {@code {"outcome","stored","holdUntil","token","owed":[{"key",
   * "title","body"}]}}. {@code keptToken} is the token kept from an earlier
   * check, or null; {@code token} in the answer is the one to keep when it
   * differs. Neither is ever logged. Call after {@link #open} or {@link
   * #prepare} and {@link #holdGarminKey}. Null means the call failed.
   */
  public static String garminCheck(String keptToken, long deadlineMs) {
    load();
    return nativeGarminCheck(keptToken, deadlineMs);
  }

  /**
   * Whether the library open now wants the background Garmin check: ride alerts on and the check
   * chosen. False when no engine is open. The schedule follows it.
   */
  public static boolean garminCheckWanted() {
    load();
    return nativeGarminCheckWanted();
  }

  /**
   * Record that the owed entry for {@code key} was posted with this title and
   * body, so neither a later check nor the app posts it again.
   */
  public static void confirmPulledRide(String key, String title, String body) {
    load();
    nativeConfirmPulledRide(key, title, body);
  }

  /**
   * Record that the platform put {@code title} and {@code body} in the tray for
   * {@code key}. The first one is the ride's one alert; later ones record what
   * a replacement left there.
   */
  public static void confirmPushPosted(String key, String title, String body) {
    load();
    nativeConfirmPushPosted(key, title, body);
  }

  private static void load() {
    if (!loaded) {
      synchronized (PushBridge.class) {
        if (!loaded) {
          // Already in the process via the JSI adapter when the app is warm,
          // but Java needs its own registration before it will resolve a
          // native method against it.
          System.loadLibrary("veloqrs");
          loaded = true;
        }
      }
    }
  }

  private static native boolean nativePrepare(
      String dbPath, String authMethod, String secret, String athleteId);

  private static native void nativeHoldGarminKey(String garminKey);

  private static native boolean nativeOpen(String dbPath);

  private static native int nativePrewarm(String dbPath);

  private static native String nativeActivityPush(
      String activityId, String athleteId, String eventType);

  private static native String nativeOpenSealed(String keyHex, String dataJson);

  private static native boolean nativeAdmitPush(boolean sealed);

  private static native int nativeNotificationsOff();

  private static native String nativeFallbackNotification();

  private static native void nativeRecordFailure(String activityId, String reason);

  private static native String nativeWidgetSnapshot();

  private static native String nativeWidgetSnapshotAsOfLastSync();

  private static native String nativeWidgetRefresh(
      String dbPath, String authMethod, String secret, String athleteId);

  private static native String nativeGarminCheck(String keptToken, long deadlineMs);

  private static native boolean nativeGarminCheckWanted();

  private static native void nativeConfirmPulledRide(String key, String title, String body);

  private static native void nativeConfirmPushPosted(String key, String title, String body);
}
