package com.veloq.recording

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Scenario: a recording keeps a foreground service up, and the recording's own notification has
 * not yet been posted over the service's, or the post was missed.
 *
 * Expected behaviour: the service's notification opens the recording when pressed and, once the
 * session it belongs to is known, carries the buttons that end it.
 */
class ServiceNoticeTest {
  private val app = "fit.example.rides"
  private val finish = ServiceAction("stop", "Finish")

  @Test
  fun the_first_notification_opens_the_recording() {
    val spec = ServiceNotice.spec(app, "Recording activity", 7L, listOf(finish))

    assertEquals(RideLink.recording(app), spec.link)
    assertEquals("veloq://record", spec.link.url)
  }

  @Test
  fun the_first_notification_carries_finish_for_its_session() {
    val spec = ServiceNotice.spec(app, "Recording activity", 7L, listOf(finish))

    assertEquals(listOf(finish), spec.actions)
    assertEquals(7L, spec.session)
  }

  // A press names its session so a stale one is dropped, so a button with none to name is left off.
  @Test
  fun a_notification_with_no_session_known_has_no_buttons() {
    val spec = ServiceNotice.spec(app, "Recording activity", 0L, listOf(finish))

    assertTrue(spec.actions.isEmpty())
    assertEquals("veloq://record", spec.link.url)
  }
}
