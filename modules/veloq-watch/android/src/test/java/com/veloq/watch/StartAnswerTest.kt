package com.veloq.watch

import org.junit.Assert.assertEquals
import org.junit.Test

class StartAnswerTest {
  @Test
  fun aSettledLinkAnswersItsState() {
    assertEquals(WatchState.CONNECTED, startAnswer(WatchState.CONNECTED, 0))
    assertEquals(WatchState.NO_WATCH, startAnswer(WatchState.NO_WATCH, 0))
  }

  @Test
  fun aStartStraightAfterAStopNeverAnswersConnected() {
    assertEquals(WatchState.STARTING, startAnswer(WatchState.CONNECTED, 1))
    assertEquals(WatchState.STARTING, startAnswer(WatchState.NO_WATCH, 2))
  }

  @Test
  fun aLinkNotYetSettledAnswersStarting() {
    assertEquals(WatchState.STARTING, startAnswer(WatchState.STARTING, 0))
    assertEquals(WatchState.STARTING, startAnswer(WatchState.STOPPED, 0))
  }
}
