package com.veloq.recording

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Scenario: the athlete opens a strength screen and goes straight back, so the link's stop
 * arrives while its start is still waiting to reach the foreground.
 *
 * Expected behaviour: a stop asked for while a start is pending is held, and the service stops
 * itself straight after it reaches the foreground. Stopping it before then would end a foreground
 * service that never got there, which takes the app down.
 */
class ForegroundStopGateTest {
  @Test
  fun a_stop_with_no_start_pending_stops_now() {
    assertTrue(ForegroundStopGate().stopAsked())
  }

  @Test
  fun a_stop_while_a_start_is_pending_waits_for_the_foreground() {
    val gate = ForegroundStopGate()
    gate.startAsked()
    assertFalse(gate.stopAsked())
    assertTrue(gate.foregroundReached())
  }

  @Test
  fun a_stop_once_in_the_foreground_stops_now() {
    val gate = ForegroundStopGate()
    gate.startAsked()
    assertFalse(gate.foregroundReached())
    assertTrue(gate.stopAsked())
  }

  @Test
  fun a_start_that_reaches_the_foreground_with_no_stop_does_not_stop() {
    val gate = ForegroundStopGate()
    gate.startAsked()
    assertFalse(gate.foregroundReached())
  }

  @Test
  fun a_stop_waits_for_every_pending_start() {
    val gate = ForegroundStopGate()
    gate.startAsked()
    gate.startAsked()
    assertFalse(gate.stopAsked())
    assertFalse(gate.foregroundReached())
    assertTrue(gate.foregroundReached())
  }

  @Test
  fun a_refused_start_with_a_held_stop_makes_the_stop_due() {
    val gate = ForegroundStopGate()
    gate.startAsked()
    assertFalse(gate.stopAsked())
    assertTrue(gate.startRefused())
  }

  @Test
  fun a_refused_start_with_no_stop_is_not_due() {
    val gate = ForegroundStopGate()
    gate.startAsked()
    assertFalse(gate.startRefused())
  }

  @Test
  fun a_held_stop_does_not_outlive_its_start() {
    val gate = ForegroundStopGate()
    gate.startAsked()
    assertFalse(gate.stopAsked())
    assertTrue(gate.foregroundReached())
    gate.startAsked()
    assertFalse(gate.foregroundReached())
    assertTrue(gate.stopAsked())
  }

  @Test
  fun a_start_after_a_held_stop_cancels_the_stop() {
    val gate = ForegroundStopGate()
    gate.startAsked()
    assertFalse(gate.stopAsked())
    gate.startAsked()
    assertFalse(gate.foregroundReached())
    assertFalse(gate.foregroundReached())
  }
}
