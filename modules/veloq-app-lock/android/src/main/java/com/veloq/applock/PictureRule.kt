package com.veloq.applock

import android.os.Build

/** How the app's picture is kept out of the task switcher. */
enum class PictureRule {
  /** Nothing is hidden. */
  NONE,

  /** `Activity.setRecentsScreenshotEnabled(false)`: the athlete's own screenshots still work. */
  RECENTS,

  /** `FLAG_SECURE`, the only tool before API 33, which also blocks screenshots inside the app. */
  SECURE,
}

/** The rule for an SDK level, while the lock is on or a screen holds a reason to hide. */
fun pictureRule(sdk: Int, lockOn: Boolean, reasonHeld: Boolean): PictureRule =
  when {
    !lockOn && !reasonHeld -> PictureRule.NONE
    sdk >= Build.VERSION_CODES.TIRAMISU -> PictureRule.RECENTS
    else -> PictureRule.SECURE
  }
