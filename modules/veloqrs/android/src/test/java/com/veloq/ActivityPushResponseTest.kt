package com.veloq

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ActivityPushResponseTest {
  private val fallback = """{"title":"New activity","body":""}"""

  @Test
  fun an_engine_open_failure_posts_the_plain_entry() {
    val decision = ActivityPushResponse.resolve(null, "engine refused", { fallback })
    assertEquals("New activity", decision.notification?.getString("title"))
    assertEquals("engine refused", decision.failureReason)
  }

  @Test
  fun a_missing_or_malformed_answer_posts_the_plain_entry() {
    val recorded = mutableListOf<String>()
    for (answer in listOf(null, "not json")) {
      val decision = ActivityPushResponse.resolve(answer, null, { fallback }) { recorded.add(it) }
      assertEquals("New activity", decision.notification?.getString("title"))
      assertEquals(if (answer == null) "native answer missing" else "native answer malformed", decision.failureReason)
    }
    assertEquals(listOf("native answer missing", "native answer malformed"), recorded)
  }

  @Test
  fun a_switch_or_athlete_refusal_posts_nothing() {
    val decision = ActivityPushResponse.resolve("""{"skip":true}""", null, { fallback })
    assertNull(decision.notification)
    assertNull(decision.failureReason)
  }

  @Test
  fun a_stored_ride_refreshes_the_widget() {
    for (answer in listOf("""{"title":"New PR","body":"Hill climb"}""", """{"title":"New activity","body":"Lunch ride"}""")) {
      assertTrue(ActivityPushResponse.resolve(answer, null, { fallback }).refreshesWidget)
    }
  }

  @Test
  fun an_entry_the_tray_already_holds_is_not_posted_again_and_still_refreshes_the_widget() {
    val repeat = ActivityPushResponse.resolve("""{"title":"New PR","body":"Hill climb","repeat":true}""", null, { fallback })
    assertFalse(repeat.posts)
    assertTrue(repeat.refreshesWidget)
    assertNull(repeat.failureReason)
  }

  @Test
  fun a_replacement_posts_only_while_the_entry_is_still_in_the_tray() {
    val replace = ActivityPushResponse.resolve("""{"title":"Activity Recorded","body":"Ride","replace":true}""", null, { fallback })
    assertFalse(replace.posts)
    assertTrue(replace.postsWhen { true })
    assertFalse(replace.postsWhen { false })
    assertTrue(replace.refreshesWidget)
    val plain = ActivityPushResponse.resolve("""{"title":"New PR","body":"Hill climb"}""", null, { fallback })
    assertTrue(plain.postsWhen { false })
  }

  @Test
  fun a_new_entry_or_the_plain_one_after_a_failure_is_posted() {
    assertTrue(ActivityPushResponse.resolve("""{"title":"New PR","body":"Hill climb"}""", null, { fallback }).posts)
    assertTrue(ActivityPushResponse.resolve("""{"title":"New PR","body":"Hill climb","repeat":false}""", null, { fallback }).posts)
    assertTrue(ActivityPushResponse.resolve(null, "engine refused", { fallback }).posts)
    assertFalse(ActivityPushResponse.resolve("""{"skip":true}""", null, { fallback }).posts)
  }

  @Test
  fun a_refusal_or_a_failed_run_leaves_the_widget_alone() {
    assertFalse(ActivityPushResponse.resolve("""{"skip":true}""", null, { fallback }).refreshesWidget)
    assertFalse(ActivityPushResponse.resolve(null, null, { fallback }).refreshesWidget)
    assertFalse(ActivityPushResponse.resolve(null, "engine refused", { fallback }).refreshesWidget)
    assertFalse(ActivityPushResponse.resolve(null, "engine refused", { null }).refreshesWidget)
  }
}

class ActivityPushGateTest {
  private val ready = PushCredential.Stored.Ready(PushCredential("oauth", "tok", "i2"))

  @Test
  fun a_signed_out_device_posts_nothing() {
    assertEquals(ActivityPushResponse.Gate.Silent, ActivityPushResponse.gate(PushCredential.Stored.SignedOut, "i1"))
  }

  @Test
  fun another_athletes_push_posts_nothing() {
    assertEquals(ActivityPushResponse.Gate.Silent, ActivityPushResponse.gate(ready, "i1"))
  }

  @Test
  fun an_unreadable_store_keeps_the_plain_entry() {
    assertEquals(ActivityPushResponse.Gate.Unreadable, ActivityPushResponse.gate(PushCredential.Stored.Unreadable, "i1"))
  }

  @Test
  fun an_unreadable_store_posts_nothing_when_the_stored_switch_reads_off() {
    val off = { ActivityPushResponse.Switch.Off }
    assertEquals(ActivityPushResponse.Gate.Silent, ActivityPushResponse.gate(PushCredential.Stored.Unreadable, "i1", off))
    assertEquals(ActivityPushResponse.Gate.Unreadable, ActivityPushResponse.gate(PushCredential.Stored.Unreadable, "i1") { ActivityPushResponse.Switch.On })
    assertEquals(ActivityPushResponse.Gate.Unreadable, ActivityPushResponse.gate(PushCredential.Stored.Unreadable, "i1") { ActivityPushResponse.Switch.Unknown })
  }

  @Test
  fun a_switch_is_read_only_for_an_unreadable_store() {
    val unread = { throw AssertionError("the switch was read") }
    assertEquals(ActivityPushResponse.Gate.Silent, ActivityPushResponse.gate(PushCredential.Stored.SignedOut, "i1", unread))
    assertEquals(ActivityPushResponse.Gate.Ready(PushCredential("oauth", "tok", "i2")), ActivityPushResponse.gate(ready, "i2", unread))
  }

  @Test
  fun a_refused_engine_keeps_the_fallback_unless_the_switch_reads_off() {
    assertTrue(ActivityPushResponse.fallbackAllowed(ActivityPushResponse.Switch.On))
    assertTrue(ActivityPushResponse.fallbackAllowed(ActivityPushResponse.Switch.Unknown))
    assertFalse(ActivityPushResponse.fallbackAllowed(ActivityPushResponse.Switch.Off))
  }

  @Test
  fun the_same_athlete_is_ready() {
    assertEquals(ActivityPushResponse.Gate.Ready(PushCredential("oauth", "tok", "i2")), ActivityPushResponse.gate(ready, "i2"))
  }
}
