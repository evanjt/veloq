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

/**
 * The rule for an SDK level, while the lock is on or a screen holds a reason to hide. A secure hold
 * is a screen drawing a secret the athlete may not capture: it takes the secure flag on every level.
 */
fun pictureRule(
  sdk: Int,
  lockOn: Boolean,
  reasonHeld: Boolean,
  secureHeld: Boolean = false,
): PictureRule =
  when {
    secureHeld -> PictureRule.SECURE
    !lockOn && !reasonHeld -> PictureRule.NONE
    sdk >= Build.VERSION_CODES.TIRAMISU -> PictureRule.RECENTS
    else -> PictureRule.SECURE
  }

/** What to do to a window's secure flag so it matches the rule. */
enum class SecureFlagChange {
  ADD,
  CLEAR,
  KEEP,
}

/**
 * The change that brings a window's secure flag in line with the rule. It is keyed to the window
 * itself: a recreated activity has a fresh window without the flag, whatever was set on the last.
 */
fun secureFlagChange(rule: PictureRule, windowHasFlag: Boolean): SecureFlagChange =
  when {
    rule == PictureRule.SECURE && !windowHasFlag -> SecureFlagChange.ADD
    rule != PictureRule.SECURE && windowHasFlag -> SecureFlagChange.CLEAR
    else -> SecureFlagChange.KEEP
  }
