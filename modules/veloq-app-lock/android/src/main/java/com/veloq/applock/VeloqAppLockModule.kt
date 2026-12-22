package com.veloq.applock

import android.content.Context
import android.os.SystemClock
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * The app lock's phone-local store: whether it is on, how long to stay away before it asks, and
 * whether Veloq is locked now. App preferences are read synchronously, before the library opens
 * and before JavaScript runs, and stay out of a Veloq backup. The time reads from the elapsed
 * realtime clock, which keeps counting while the phone sleeps and cannot be set.
 */
class VeloqAppLockModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  private val preferences
    get() = context.getSharedPreferences(FILE, Context.MODE_PRIVATE)

  override fun definition() = ModuleDefinition {
    Name("VeloqAppLock")

    Function("getSettings") {
      mapOf(
        "on" to preferences.getBoolean(KEY_ON, false),
        "askAfterMs" to preferences.getLong(KEY_ASK_AFTER_MS, 0L).toDouble(),
      )
    }

    Function("setSettings") { on: Boolean, askAfterMs: Double ->
      preferences.edit().putBoolean(KEY_ON, on).putLong(KEY_ASK_AFTER_MS, askAfterMs.toLong()).apply()
    }

    Function("monotonicMs") { SystemClock.elapsedRealtime().toDouble() }

    Function("setLocked") { locked: Boolean ->
      preferences.edit().putBoolean(KEY_LOCKED, locked).apply()
    }
  }

  private companion object {
    const val FILE = "veloq_app_lock"
    const val KEY_ON = "on"
    const val KEY_ASK_AFTER_MS = "ask_after_ms"
    const val KEY_LOCKED = "locked"
  }
}
