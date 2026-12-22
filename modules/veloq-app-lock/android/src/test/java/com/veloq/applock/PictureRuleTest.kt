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
}
