package com.veloq.watch

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WatchChoiceTest {
  private val bikeComputer = WatchDevice(1, "Bike computer")
  private val watch = WatchDevice(2, "Trail watch")

  @Test
  fun theDeviceWithTheLiftScreenIsChosenOverOneListedFirst() {
    val choice = chooseWatch(listOf(bikeComputer, watch), current = null, hasLift = mapOf(1L to false, 2L to true))
    assertEquals(watch, choice.device)
    assertTrue(!choice.liftMissing)
  }

  @Test
  fun aDeviceListedFirstDoesNotMoveTheLinkOffTheCurrentOne() {
    val choice = chooseWatch(listOf(bikeComputer, watch), current = watch, hasLift = mapOf(1L to true, 2L to true))
    assertEquals(watch, choice.device)
  }

  @Test
  fun theLinkLeavesTheCurrentDeviceOnceItIsNoLongerConnected() {
    val choice = chooseWatch(listOf(bikeComputer), current = watch, hasLift = mapOf(1L to true))
    assertEquals(bikeComputer, choice.device)
  }

  @Test
  fun withNoLiftScreenAnywhereTheFirstDeviceIsNamedAndTheScreenReadsMissing() {
    val choice = chooseWatch(listOf(bikeComputer, watch), current = null, hasLift = mapOf(1L to false, 2L to false))
    assertEquals(bikeComputer, choice.device)
    assertTrue(choice.liftMissing)
  }

  @Test
  fun noDevicesChooseNothing() {
    assertNull(chooseWatch(emptyList(), current = watch, hasLift = emptyMap()).device)
  }

  @Test
  fun aCurrentDeviceKnownToLackTheLiftScreenGivesWayToOneThatHasIt() {
    val choice = chooseWatch(listOf(bikeComputer, watch), current = bikeComputer, hasLift = mapOf(1L to false, 2L to true))
    assertEquals(watch, choice.device)
  }

  @Test
  fun aDeviceThatHasNotAnsweredIsTakenBeforeOneKnownToLackTheScreenAndReadsNotMissing() {
    val choice = chooseWatch(listOf(bikeComputer, watch), current = null, hasLift = mapOf(1L to false))
    assertEquals(watch, choice.device)
    assertTrue(!choice.liftMissing)
  }

  @Test
  fun aCurrentDeviceThatHasNotAnsweredGivesWayToOneKnownToHaveTheScreen() {
    val choice = chooseWatch(listOf(bikeComputer, watch), current = bikeComputer, hasLift = mapOf(2L to true))
    assertEquals(watch, choice.device)
  }

  @Test
  fun aCurrentDeviceWithNoLiftScreenStaysWhenNoOtherHasOne() {
    val choice = chooseWatch(listOf(bikeComputer, watch), current = bikeComputer, hasLift = mapOf(1L to false, 2L to false))
    assertEquals(bikeComputer, choice.device)
    assertTrue(choice.liftMissing)
  }

  @Test
  fun theDeviceTheLiftWasOnIsTakenBackWhenItReturns() {
    val choice = chooseWatch(listOf(bikeComputer, watch), current = bikeComputer, hasLift = mapOf(1L to true, 2L to true), preferred = 2L)
    assertEquals(watch, choice.device)
  }
}
