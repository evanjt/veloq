package com.veloq

import android.content.Intent
import org.junit.Assert.assertEquals
import org.junit.Test

class ZoneChangeReceiverTest {
  @Test
  fun zoneChangeBroadcastReachesTheEmitter() {
    var emitted = 0
    ZoneChangeReceiver { emitted++ }.deliver(Intent.ACTION_TIMEZONE_CHANGED)
    assertEquals(1, emitted)
  }

  @Test
  fun otherBroadcastsAreIgnored() {
    var emitted = 0
    val receiver = ZoneChangeReceiver { emitted++ }
    receiver.deliver(Intent.ACTION_TIME_CHANGED)
    receiver.deliver(null)
    assertEquals(0, emitted)
  }
}
