package com.veloq.applock

import android.app.Activity
import android.app.Application
import android.content.Context
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.PixelFormat
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.TypedValue
import android.view.View
import android.view.WindowManager
import java.lang.ref.WeakReference

/**
 * The app lock's native side on the main activity: the stored settings, the picture rule and the
 * cover. The cover is a window of its own over the activity, added after any dialog already open,
 * so it stays above an alert as well as above sheets drawn in the activity's content. It goes up
 * when the athlete chooses to leave (Home or Overview, `onUserLeaveHint`) and when the activity
 * stops, so the frame Android redraws on return shows it before JavaScript can say anything, and
 * comes down only when [LockCover] allows. Everything here runs on the main thread.
 */
object AppLockCover {
  const val FILE = "veloq_app_lock"
  const val KEY_ON = "on"
  const val KEY_ASK_AFTER_MS = "ask_after_ms"
  const val KEY_LOCKED = "locked"

  private val main = Handler(Looper.getMainLooper())
  private var state: LockCover? = null
  private var activity: WeakReference<Activity>? = null
  private var callbacksRegistered = false
  private var cover: View? = null

  private fun state(context: Context): LockCover =
    state
      ?: context.getSharedPreferences(FILE, Context.MODE_PRIVATE).let { prefs ->
        LockCover(prefs.getBoolean(KEY_ON, false), prefs.getBoolean(KEY_LOCKED, false))
      }.also { state = it }

  /** Called from the activity's create: applies the stored rule before the first frame. */
  fun attach(activity: Activity) {
    this.activity = WeakReference(activity)
    state(activity)
    if (!callbacksRegistered) {
      activity.application.registerActivityLifecycleCallbacks(stops)
      callbacksRegistered = true
    }
    apply()
  }

  fun detach(activity: Activity) {
    if (this.activity?.get() !== activity) return
    removeCover(activity)
    this.activity = null
  }

  /** The athlete chose to leave, for Home or Overview: the picture is taken from here on. */
  fun userLeaving(activity: Activity) {
    if (activity !== this.activity?.get()) return
    state?.resignedActive()
    apply()
  }

  fun resumed(activity: Activity) {
    if (activity !== this.activity?.get()) return
    state?.becameActive()
    apply()
  }

  /** Change the state from any thread and apply the result on the main thread. */
  fun update(context: Context, change: LockCover.() -> Unit) {
    val appContext = context.applicationContext
    main.post {
      state(appContext).change()
      apply()
    }
  }

  private val stops =
    object : Application.ActivityLifecycleCallbacks {
      override fun onActivityStopped(stopped: Activity) {
        if (stopped !== activity?.get()) return
        state?.enteredBackground()
        apply()
      }

      override fun onActivityCreated(created: Activity, savedInstanceState: Bundle?) = Unit

      override fun onActivityStarted(started: Activity) = Unit

      override fun onActivityResumed(resumed: Activity) = Unit

      override fun onActivityPaused(paused: Activity) = Unit

      override fun onActivitySaveInstanceState(saved: Activity, outState: Bundle) = Unit

      override fun onActivityDestroyed(destroyed: Activity) = Unit
    }

  private fun apply() {
    val activity = activity?.get() ?: return
    val state = state ?: return
    applyPictureRule(
      activity,
      pictureRule(Build.VERSION.SDK_INT, state.lockOn, state.reasonHeld, state.secureHeld),
    )
    if (state.shows) showCover(activity) else removeCover(activity)
  }

  private fun applyPictureRule(activity: Activity, rule: PictureRule) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      activity.setRecentsScreenshotEnabled(rule != PictureRule.RECENTS)
    }
    val window = activity.window ?: return
    val hasFlag = window.attributes.flags and WindowManager.LayoutParams.FLAG_SECURE != 0
    when (secureFlagChange(rule, hasFlag)) {
      SecureFlagChange.ADD -> window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
      SecureFlagChange.CLEAR -> window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
      SecureFlagChange.KEEP -> Unit
    }
  }

  private fun showCover(activity: Activity) {
    if (cover != null || activity.isFinishing || activity.isDestroyed) return
    val view = View(activity)
    view.setBackgroundColor(backgroundColour(activity))
    // It takes every touch, and with input focus it is the window a screen reader reads.
    view.isClickable = true
    view.isFocusable = true
    val params =
      WindowManager.LayoutParams(
        WindowManager.LayoutParams.MATCH_PARENT,
        WindowManager.LayoutParams.MATCH_PARENT,
        WindowManager.LayoutParams.TYPE_APPLICATION,
        WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or
          WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
        PixelFormat.OPAQUE,
      )
    params.windowAnimations = 0
    params.layoutInDisplayCutoutMode =
      WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) params.fitInsetsTypes = 0
    params.title = "Veloq cover"
    try {
      activity.windowManager.addView(view, params)
      cover = view
    } catch (_: WindowManager.BadTokenException) {
      // The activity is going away; its picture goes with it.
    }
  }

  private fun removeCover(activity: Activity) {
    val view = cover ?: return
    cover = null
    try {
      activity.windowManager.removeViewImmediate(view)
    } catch (_: IllegalArgumentException) {
      // Already gone with its window.
    }
  }

  /** The theme's window colour, so the cover reads as the app's own background in either scheme. */
  private fun backgroundColour(activity: Activity): Int {
    val value = TypedValue()
    if (
      activity.theme.resolveAttribute(android.R.attr.colorBackground, value, true) &&
        value.type >= TypedValue.TYPE_FIRST_COLOR_INT &&
        value.type <= TypedValue.TYPE_LAST_COLOR_INT
    ) {
      return value.data
    }
    val night =
      (activity.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) ==
        Configuration.UI_MODE_NIGHT_YES
    return if (night) Color.BLACK else Color.WHITE
  }
}
