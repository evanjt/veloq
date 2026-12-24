package com.veloq.applock

import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * Scenario: the app lock is on, or a screen holding a secret asks for the picture to be hidden,
 * on a phone that offers the recents call from API 33 and only the secure flag before it.
 *
 * Expected behaviour: API 33 and later take the recents call, which leaves the athlete's own
 * screenshots working; API 32 and earlier take the secure flag; with the lock off and no reason
 * held, neither is chosen.
 */
class PictureRuleTest {
  @Test
  fun api_33_with_the_lock_on_takes_the_recents_call() {
    assertEquals(PictureRule.RECENTS, pictureRule(sdk = 33, lockOn = true, reasonHeld = false))
  }

  @Test
  fun api_32_with_the_lock_on_takes_the_secure_flag() {
    assertEquals(PictureRule.SECURE, pictureRule(sdk = 32, lockOn = true, reasonHeld = false))
  }

  @Test
  fun the_oldest_supported_api_takes_the_secure_flag() {
    assertEquals(PictureRule.SECURE, pictureRule(sdk = 28, lockOn = true, reasonHeld = false))
  }

  @Test
  fun a_reason_held_with_the_lock_off_hides_the_picture_too() {
    assertEquals(PictureRule.RECENTS, pictureRule(sdk = 35, lockOn = false, reasonHeld = true))
    assertEquals(PictureRule.SECURE, pictureRule(sdk = 30, lockOn = false, reasonHeld = true))
  }

  @Test
  fun neither_is_chosen_with_the_lock_off_and_no_reason_held() {
    assertEquals(PictureRule.NONE, pictureRule(sdk = 33, lockOn = false, reasonHeld = false))
    assertEquals(PictureRule.NONE, pictureRule(sdk = 32, lockOn = false, reasonHeld = false))
  }

  @Test
  fun a_fresh_window_under_the_secure_rule_is_told_to_add_the_flag() {
    assertEquals(SecureFlagChange.ADD, secureFlagChange(PictureRule.SECURE, windowHasFlag = false))
  }

  @Test
  fun a_window_already_secure_is_left_alone() {
    assertEquals(SecureFlagChange.KEEP, secureFlagChange(PictureRule.SECURE, windowHasFlag = true))
  }

  @Test
  fun a_secure_window_is_cleared_once_the_rule_no_longer_asks() {
    assertEquals(SecureFlagChange.CLEAR, secureFlagChange(PictureRule.NONE, windowHasFlag = true))
    assertEquals(SecureFlagChange.CLEAR, secureFlagChange(PictureRule.RECENTS, windowHasFlag = true))
  }

  @Test
  fun a_plain_window_without_the_secure_rule_is_left_alone() {
    assertEquals(SecureFlagChange.KEEP, secureFlagChange(PictureRule.NONE, windowHasFlag = false))
  }

  @Test
  fun a_secure_hold_takes_the_secure_flag_on_every_api_level() {
    for (sdk in listOf(28, 32, 33, 35)) {
      assertEquals(
        PictureRule.SECURE,
        pictureRule(sdk, lockOn = false, reasonHeld = false, secureHeld = true),
      )
      assertEquals(
        PictureRule.SECURE,
        pictureRule(sdk, lockOn = true, reasonHeld = true, secureHeld = true),
      )
    }
  }

  @Test
  fun no_secure_hold_leaves_api_33_with_the_lock_off_unflagged() {
    assertEquals(
      PictureRule.NONE,
      pictureRule(33, lockOn = false, reasonHeld = false, secureHeld = false),
    )
  }
}
