package com.veloq

import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import java.util.concurrent.TimeUnit
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class GarminCheckDecisionTest {
  @Test
  fun a_held_key_with_the_check_wanted_keeps_one_schedule_with_no_widget() {
    assertEquals(ExistingPeriodicWorkPolicy.KEEP, GarminCheckDecision.periodic(keyHeld = true, wanted = true))
  }

  @Test
  fun no_key_or_no_wish_for_the_check_cancels_it() {
    assertNull(GarminCheckDecision.periodic(keyHeld = false, wanted = true))
    assertNull(GarminCheckDecision.periodic(keyHeld = true, wanted = false))
    assertNull(GarminCheckDecision.periodic(keyHeld = false, wanted = false))
  }

  @Test
  fun the_check_runs_every_two_to_three_hours_and_only_with_a_network() {
    val spec = GarminCheckDecision.request().workSpec
    assertEquals(TimeUnit.HOURS.toMillis(3), spec.intervalDuration)
    assertEquals(TimeUnit.HOURS.toMillis(1), spec.flexDuration)
    assertEquals(NetworkType.CONNECTED, spec.constraints.requiredNetworkType)
  }

  @Test
  fun every_owed_entry_is_read_with_the_token_to_keep() {
    val answer = GarminCheckDecision.read(
      """{"outcome":"checked","stored":2,"holdUntil":null,"token":"t2",
         "owed":[{"key":"src-garmin-1","title":"Hill Loop","body":"42 km"},
                 {"key":"src-garmin-2","title":"Lap","body":""}]}""")!!
    assertEquals("t2", answer.token)
    assertEquals(2, answer.stored)
    assertEquals(
      listOf(
        GarminCheckDecision.Owed("src-garmin-1", "Hill Loop", "42 km"),
        GarminCheckDecision.Owed("src-garmin-2", "Lap", "")),
      answer.owed)
    assertFalse(answer.endsSchedule)
  }

  @Test
  fun an_owed_entry_carries_its_kind_and_whether_it_updates_a_confirmed_entry() {
    val answer = GarminCheckDecision.read(
      """{"outcome":"checked","owed":[
         {"key":"a","title":"PR","body":"","type":"sectionPr"},
         {"key":"b","title":"New","body":"","type":"newSection","replace":true},
         {"key":"c","title":"Old","body":""}]}""")!!
    assertEquals(
      listOf(
        GarminCheckDecision.Owed("a", "PR", "", "sectionPr", false),
        GarminCheckDecision.Owed("b", "New", "", "newSection", true),
        GarminCheckDecision.Owed("c", "Old", "", null, false)),
      answer.owed)
  }

  @Test
  fun the_kept_token_stays_when_the_answer_names_none() {
    assertNull(GarminCheckDecision.read("""{"outcome":"checked","token":null,"owed":[]}""")!!.token)
  }

  @Test
  fun an_entry_with_no_key_or_title_is_not_posted() {
    val answer = GarminCheckDecision.read(
      """{"outcome":"checked","owed":[{"key":"","title":"A"},{"key":"k"},{"title":"B"}]}""")!!
    assertEquals(emptyList<GarminCheckDecision.Owed>(), answer.owed)
  }

  @Test
  fun a_check_turned_off_or_with_no_usable_key_ends_the_schedule() {
    for (outcome in listOf("off", "noKey", "keyRejected")) {
      assertTrue(outcome, GarminCheckDecision.read("""{"outcome":"$outcome","owed":[]}""")!!.endsSchedule)
    }
    for (outcome in listOf("checked", "held", "unreachable", "busy", "stopped", "closed")) {
      assertFalse(outcome, GarminCheckDecision.read("""{"outcome":"$outcome","owed":[]}""")!!.endsSchedule)
    }
  }

  @Test
  fun a_refused_post_is_not_confirmed_and_is_not_counted() {
    val confirmed = mutableListOf<String>()
    val accepted = GarminCheckDecision.postOwed(
      listOf(
        GarminCheckDecision.Owed("src-garmin-1", "Refused", ""),
        GarminCheckDecision.Owed("src-garmin-2", "Accepted", "")),
      post = { it.key == "src-garmin-2" },
      confirm = { confirmed += it.key })
    assertEquals(listOf("src-garmin-2"), confirmed)
    assertEquals(1, accepted)
  }

  @Test
  fun a_check_whose_every_post_is_refused_confirms_nothing() {
    val confirmed = mutableListOf<String>()
    val accepted = GarminCheckDecision.postOwed(
      listOf(GarminCheckDecision.Owed("src-garmin-1", "Refused", "")),
      post = { false },
      confirm = { confirmed += it.key })
    assertEquals(emptyList<String>(), confirmed)
    assertEquals(0, accepted)
  }

  @Test
  fun a_check_that_stores_a_ride_asks_for_the_widget_to_be_redrawn() {
    assertTrue(GarminCheckDecision.redraws(GarminCheckDecision.read("""{"outcome":"checked","stored":1,"owed":[]}""")!!))
    assertFalse(GarminCheckDecision.redraws(GarminCheckDecision.read("""{"outcome":"checked","stored":0,"owed":[]}""")!!))
  }

  @Test
  fun a_failed_call_reads_as_nothing() {
    assertNull(GarminCheckDecision.read(null))
    assertNull(GarminCheckDecision.read("not json"))
  }

  @Test
  fun a_token_kept_for_another_key_is_not_handed_back() {
    val kept = GarminCheckDecision.keyFingerprint("key-a")
    assertEquals("t", GarminCheckDecision.keptToken("t", kept, "key-a"))
    assertNull(GarminCheckDecision.keptToken("t", kept, "key-b"))
    assertNull(GarminCheckDecision.keptToken("t", null, "key-a"))
    assertNull(GarminCheckDecision.keptToken(null, kept, "key-a"))
  }
}
