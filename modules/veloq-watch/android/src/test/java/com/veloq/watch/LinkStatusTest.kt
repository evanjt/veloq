package com.veloq.watch

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class LinkStatusTest {
  @Test
  fun anInitialiseErrorThatNeedsAnUpdateIsNotReportedAsNotInstalled() {
    assertEquals(UnavailableReason.NEEDS_UPDATE, unavailableReason("GCM_UPGRADE_NEEDED"))
    assertEquals(UnavailableReason.NOT_INSTALLED, unavailableReason("GCM_NOT_INSTALLED"))
  }

  @Test
  fun anyOtherInitialiseErrorIsTheServiceFailing() {
    assertEquals(UnavailableReason.FAILED, unavailableReason("SERVICE_ERROR"))
    assertEquals(UnavailableReason.FAILED, unavailableReason(null))
  }

  @Test
  fun anUnavailableLinkCarriesItsReasonAndNoWatches() {
    val status = linkStatus(WatchState.UNAVAILABLE, UnavailableReason.NEEDS_UPDATE, listOf("Fenix"))
    assertEquals(UnavailableReason.NEEDS_UPDATE, status.reason)
    assertEquals(emptyList<String>(), status.knownWatches)
  }

  @Test
  fun anUnavailableLinkWithNoReasonSaysItFailed() {
    assertEquals(UnavailableReason.FAILED, linkStatus(WatchState.UNAVAILABLE, null, emptyList()).reason)
  }

  @Test
  fun withOneKnownWatchAndNoneConnectedTheStateCarriesItsName() {
    val status = linkStatus(WatchState.NO_WATCH, null, listOf("Fenix"))
    assertEquals(listOf("Fenix"), status.knownWatches)
    assertNull(status.reason)
  }

  @Test
  fun aLinkNotUpNamesNoWatch() {
    assertEquals(emptyList<String>(), linkStatus(WatchState.STARTING, null, listOf("Fenix")).knownWatches)
    assertEquals(emptyList<String>(), linkStatus(WatchState.STOPPED, null, listOf("Fenix")).knownWatches)
  }
}
