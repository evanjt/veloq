package com.veloq.applock

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Scenario: the athlete leaves Veloq with the lock on and comes back, with or without the recorder
 * in front, before or after JavaScript has given its verdict on the return.
 *
 * Expected behaviour: the cover goes up as the app leaves, so the system's picture and the first
 * frame on return show nothing; it comes down only once the verdict says unlocked or the recorder
 * is in front, and it never goes up on its own while the app is in front.
 */
class LockCoverTest {
  private fun cover(lockOn: Boolean = true, locked: Boolean = false) = LockCover(lockOn, locked)

  @Test
  fun leaving_with_the_lock_on_raises_the_cover() {
    val c = cover()
    c.enteredBackground()
    assertTrue(c.shows)
  }

  @Test
  fun returning_holds_the_cover_until_the_verdict() {
    val c = cover()
    c.enteredBackground()
    c.becameActive()
    assertTrue(c.shows)
    c.verdict(locked = false)
    assertFalse(c.shows)
  }

  @Test
  fun a_locked_verdict_keeps_the_cover() {
    val c = cover()
    c.enteredBackground()
    c.becameActive()
    c.verdict(locked = true)
    assertTrue(c.shows)
    c.verdict(locked = false)
    assertFalse(c.shows)
  }

  @Test
  fun a_verdict_that_arrives_while_away_does_not_drop_the_cover_on_return() {
    val c = cover()
    c.enteredBackground()
    c.verdict(locked = false)
    c.becameActive()
    assertTrue(c.shows)
  }

  @Test
  fun the_recorder_in_front_drops_the_cover_on_return_even_when_locked() {
    val c = cover(locked = true)
    c.recorder(inFront = true)
    c.enteredBackground()
    assertTrue(c.shows)
    c.becameActive()
    assertFalse(c.shows)
  }

  @Test
  fun an_unknown_recorder_counts_as_not_in_front() {
    val c = cover(locked = true)
    c.enteredBackground()
    c.becameActive()
    assertTrue(c.shows)
  }

  @Test
  fun the_lock_off_raises_nothing() {
    val c = cover(lockOn = false)
    c.enteredBackground()
    assertFalse(c.shows)
  }

  @Test
  fun turning_the_lock_off_drops_a_held_cover() {
    val c = cover()
    c.enteredBackground()
    c.becameActive()
    c.settings(on = false)
    assertFalse(c.shows)
  }

  @Test
  fun the_cover_never_goes_up_by_itself_while_in_front() {
    val c = cover(locked = true)
    c.verdict(locked = true)
    c.settings(on = true)
    assertFalse(c.shows)
  }

  @Test
  fun a_reason_held_raises_the_cover_with_the_lock_off_and_drops_it_on_return() {
    val c = cover(lockOn = false)
    c.picture("secret", on = true)
    c.enteredBackground()
    assertTrue(c.shows)
    c.becameActive()
    assertFalse(c.shows)
  }

  @Test
  fun a_released_reason_raises_nothing() {
    val c = cover(lockOn = false)
    c.picture("secret", on = true)
    c.picture("secret", on = false)
    c.enteredBackground()
    assertFalse(c.shows)
  }

  @Test
  fun resigning_active_raises_the_cover_unless_the_recorder_is_in_front() {
    val c = cover()
    c.resignedActive()
    assertTrue(c.shows)
    c.becameActive()
    assertFalse(c.shows)

    val recording = cover()
    recording.recorder(inFront = true)
    recording.resignedActive()
    assertFalse(recording.shows)
    recording.enteredBackground()
    assertTrue(recording.shows)
  }

  @Test
  fun resigning_and_returning_without_a_background_needs_no_verdict() {
    val c = cover()
    c.resignedActive()
    c.becameActive()
    assertFalse(c.shows)
  }

  @Test
  fun resigning_and_returning_while_locked_keeps_the_cover() {
    val c = cover(locked = true)
    c.resignedActive()
    c.becameActive()
    assertTrue(c.shows)
  }

  @Test
  fun a_locked_return_gives_way_once_the_lock_screen_is_drawn() {
    val c = cover()
    c.enteredBackground()
    c.becameActive()
    c.verdict(locked = true)
    assertTrue(c.shows)
    c.lockScreen(shown = true)
    assertFalse(c.shows)
  }

  @Test
  fun a_lock_screen_drawn_before_leaving_lets_the_locked_return_through_at_the_verdict() {
    val c = cover(locked = true)
    c.lockScreen(shown = true)
    c.enteredBackground()
    assertTrue(c.shows)
    c.becameActive()
    assertTrue(c.shows)
    c.verdict(locked = true)
    assertFalse(c.shows)
  }

  @Test
  fun a_lock_screen_gone_keeps_a_locked_cover() {
    val c = cover(locked = true)
    c.lockScreen(shown = true)
    c.lockScreen(shown = false)
    c.resignedActive()
    c.becameActive()
    assertTrue(c.shows)
  }
}
