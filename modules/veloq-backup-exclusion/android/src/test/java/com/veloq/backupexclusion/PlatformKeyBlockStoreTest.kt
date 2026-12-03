package com.veloq.backupexclusion

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Test

class PlatformKeyBlockStoreTest {
  @Test
  fun eachKeyIdHasItsOwnLabel() {
    assertEquals("veloq.platform-key.0102030405060708", PlatformKeyBlockStore.label("0102030405060708"))
    assertNotEquals(PlatformKeyBlockStore.label("aa"), PlatformKeyBlockStore.label("bb"))
  }
}
