package com.veloq.recording

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/**
 * Scenario: Finish is pressed on a lift's notification while no JavaScript runtime listens, and
 * the app opens minutes later.
 *
 * Expected behaviour: the queued line carries the session, the action and the press time, oldest
 * first, so the drain can end the lift at the press and not at launch. The read empties the queue.
 */
class PendingActionsTest {
  @get:Rule val folder = TemporaryFolder()

  private fun queue() = File(folder.root, "queue.txt")

  @Test
  fun a_press_is_queued_with_its_session_action_and_press_time() {
    RecordingActionReceiver.appendPendingTo(queue(), "finishLift", 7L, 1_700_000_123_456L)

    assertEquals("7\tfinishLift\t1700000123456\n", queue().readText())
  }

  @Test
  fun presses_drain_oldest_first_and_empty_the_queue() {
    RecordingActionReceiver.appendPendingTo(queue(), "lap", 7L, 1_000L)
    RecordingActionReceiver.appendPendingTo(queue(), "finishLift", 7L, 2_000L)

    assertEquals(
      listOf("7\tlap\t1000", "7\tfinishLift\t2000"),
      RecordingActionReceiver.drainPendingFrom(queue())
    )
    assertFalse(queue().exists())
    assertTrue(RecordingActionReceiver.drainPendingFrom(queue()).isEmpty())
  }
}
