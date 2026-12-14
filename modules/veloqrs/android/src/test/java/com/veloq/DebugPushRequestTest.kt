package com.veloq

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class DebugPushRequestTest {
  @Test
  fun test_from_ids_accepts_both_nonempty_ids() {
    assertEquals(
      DebugPushRequest("ride-123", "athlete-456"),
      DebugPushRequest.fromIds("ride-123", "athlete-456")
    )
  }

  @Test
  fun test_from_ids_rejects_missing_or_blank_ids() {
    assertNull(DebugPushRequest.fromIds(null, "athlete-456"))
    assertNull(DebugPushRequest.fromIds("ride-123", null))
    assertNull(DebugPushRequest.fromIds(" ", "athlete-456"))
    assertNull(DebugPushRequest.fromIds("ride-123", " "))
  }

  @Test
  fun test_wake_data_names_the_event_the_wake_id_and_the_kind() {
    assertEquals(
      mapOf("event_type" to "LINK_WAKE", "wake" to "abc", "kind" to "visible"),
      DebugPushRequest.wakeData("abc", "visible")
    )
  }

  @Test
  fun test_wake_data_is_quiet_unless_visible_is_asked_for() {
    assertEquals("quiet", DebugPushRequest.wakeData("abc", null)?.get("kind"))
    assertEquals("quiet", DebugPushRequest.wakeData("abc", "loud")?.get("kind"))
  }

  @Test
  fun test_wake_data_rejects_a_missing_or_blank_wake_id() {
    assertNull(DebugPushRequest.wakeData(null, "quiet"))
    assertNull(DebugPushRequest.wakeData(" ", "quiet"))
  }
}
