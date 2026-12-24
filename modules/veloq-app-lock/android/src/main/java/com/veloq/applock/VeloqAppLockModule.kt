package com.veloq.applock

import android.content.Context
import android.os.Build
import android.os.SystemClock
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * The app lock's phone-local store: whether it is on, how long to stay away before it asks, and
 * whether Veloq is locked now. App preferences are read synchronously, before the library opens
 * and before JavaScript runs, and stay out of a Veloq backup. The time reads from the elapsed
 * realtime clock, which keeps counting while the phone sleeps and cannot be set. Each change also
 * reaches [AppLockCover], which owns the cover and the task switcher picture.
 */
class VeloqAppLockModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  private val preferences
    get() = context.getSharedPreferences(AppLockCover.FILE, Context.MODE_PRIVATE)

  override fun definition() = ModuleDefinition {
    Name("VeloqAppLock")

    Function("getSettings") {
      mapOf(
        "on" to preferences.getBoolean(AppLockCover.KEY_ON, false),
        "askAfterMs" to preferences.getLong(AppLockCover.KEY_ASK_AFTER_MS, 0L).toDouble(),
      )
    }

    Function("setSettings") { on: Boolean, askAfterMs: Double ->
      preferences
        .edit()
        .putBoolean(AppLockCover.KEY_ON, on)
        .putLong(AppLockCover.KEY_ASK_AFTER_MS, askAfterMs.toLong())
        .apply()
      AppLockCover.update(context) { settings(on) }
    }

    Function("monotonicMs") { SystemClock.elapsedRealtime().toDouble() }

    Function("setLocked") { locked: Boolean ->
      preferences.edit().putBoolean(AppLockCover.KEY_LOCKED, locked).apply()
      AppLockCover.update(context) { verdict(locked) }
    }

    Function("setRecorderInFront") { inFront: Boolean ->
      AppLockCover.update(context) { recorder(inFront) }
    }

    Function("hidePicture") { reason: String, on: Boolean ->
      AppLockCover.update(context) { picture(reason, on) }
    }

    Function("holdSecure") { reason: String, on: Boolean ->
      AppLockCover.update(context) { secure(reason, on) }
    }

    Function("setLockScreenShown") { shown: Boolean ->
      AppLockCover.update(context) { lockScreen(shown) }
    }

    // System back on the lock screen: the app goes to the background, not past the lock.
    Function("moveToBack") {
      val activity = appContext.currentActivity
      if (activity != null) activity.runOnUiThread { activity.moveTaskToBack(true) }
    }

    // Below API 33 the lock hides the picture with the secure flag, which also blocks the
    // athlete's own screenshots while it is on, and the settings screen says so.
    Function("screenshotsBlockedWhileOn") {
      pictureRule(Build.VERSION.SDK_INT, lockOn = true, reasonHeld = false) == PictureRule.SECURE
    }
  }
}
