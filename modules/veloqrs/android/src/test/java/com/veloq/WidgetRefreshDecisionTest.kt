package com.veloq

import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.OutOfQuotaPolicy
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WidgetRefreshDecisionTest {
  private val ready = PushCredential.Stored.Ready(PushCredential("oauth", "token", "rider"))

  private class Row(
    val name: String,
    val credential: PushCredential.Stored,
    val garminKeyHeld: Boolean,
    val checkWanted: Boolean,
    val drawn: Boolean,
  )

  @Test
  fun only_an_idle_widget_with_a_credential_or_a_garmin_run_to_start_queues_a_refresh() {
    assertTrue(WidgetRefreshDecision.canQueue(ready, false, garminKeyHeld = false, garminCheckWanted = false))
    assertFalse(WidgetRefreshDecision.canQueue(ready, true, garminKeyHeld = false, garminCheckWanted = false))
    assertFalse(WidgetRefreshDecision.canQueue(PushCredential.Stored.SignedOut, false, garminKeyHeld = true, garminCheckWanted = true))
    assertFalse(WidgetRefreshDecision.canQueue(PushCredential.Stored.Unreadable, false, garminKeyHeld = false, garminCheckWanted = true))
    assertTrue(WidgetRefreshDecision.canQueue(PushCredential.Stored.Unreadable, false, garminKeyHeld = true, garminCheckWanted = true))
    assertFalse(WidgetRefreshDecision.canQueue(PushCredential.Stored.Unreadable, false, garminKeyHeld = true, garminCheckWanted = false))
  }

  @Test
  fun the_refresh_control_is_drawn_only_where_a_tap_queues_a_run() {
    val unreadable = PushCredential.Stored.Unreadable
    val signedOut = PushCredential.Stored.SignedOut
    val rows = listOf(
      Row("signed in", ready, garminKeyHeld = false, checkWanted = false, drawn = true),
      Row("Garmin only, with a key and the check on", unreadable, garminKeyHeld = true, checkWanted = true, drawn = true),
      Row("Garmin only, with a key and the check off", unreadable, garminKeyHeld = true, checkWanted = false, drawn = false),
      Row("Garmin only, without a key", unreadable, garminKeyHeld = false, checkWanted = true, drawn = false),
      Row("files library", signedOut, garminKeyHeld = false, checkWanted = false, drawn = false),
      Row("files library, with a Garmin key", signedOut, garminKeyHeld = true, checkWanted = true, drawn = false),
    )
    for (row in rows) {
      assertEquals(row.name, row.drawn,
        WidgetRefreshDecision.offersRefresh(row.credential, true, row.garminKeyHeld, row.checkWanted))
      assertEquals(row.name, row.drawn,
        WidgetRefreshDecision.canQueue(row.credential, false, row.garminKeyHeld, row.checkWanted))
    }
  }

  @Test
  fun an_empty_library_draws_no_refresh_control_even_when_signed_in() {
    assertFalse(WidgetRefreshDecision.offersRefresh(ready, false, garminKeyHeld = false, garminCheckWanted = false))
  }

  @Test
  fun a_tick_with_no_pull_to_run_draws_the_stored_rows_unless_its_check_already_drew_a_ride() {
    assertTrue(WidgetRefreshDecision.drawsLastSyncRows(PushCredential.Stored.Unreadable, checkStored = false))
    assertFalse(WidgetRefreshDecision.drawsLastSyncRows(PushCredential.Stored.Unreadable, checkStored = true))
    assertFalse(WidgetRefreshDecision.drawsLastSyncRows(ready, checkStored = false))
  }

  @Test
  fun no_native_result_keeps_the_existing_file() {
    assertNull(WidgetRefreshDecision.snapshot(null))
    assertNull(WidgetRefreshDecision.snapshot("not json"))
    assertNull(WidgetRefreshDecision.snapshot("""{"status":"failed"}"""))
  }

  @Test
  fun a_failed_pull_writes_the_stored_rows_with_their_existing_age() {
    val result = WidgetRefreshDecision.snapshot(
      """{"status":"failed","snapshot":{"generatedAt":1700000000,"metrics":{"form":12}}}""")
    assertEquals(1700000000L, org.json.JSONObject(result!!).getLong("generatedAt"))
    assertEquals(12, org.json.JSONObject(result).getJSONObject("metrics").getInt("form"))
  }

  @Test
  fun a_placed_widget_keeps_one_periodic_refresh_without_resetting_its_clock() {
    assertEquals(ExistingPeriodicWorkPolicy.KEEP, WidgetRefreshDecision.periodic(true, 1))
    assertEquals(ExistingPeriodicWorkPolicy.KEEP, WidgetRefreshDecision.periodic(true, 4))
  }

  @Test
  fun signing_out_or_removing_the_last_widget_cancels_the_periodic_refresh() {
    assertNull(WidgetRefreshDecision.periodic(false, 2))
    assertNull(WidgetRefreshDecision.periodic(true, 0))
    assertNull(WidgetRefreshDecision.periodic(false, 0))
  }

  @Test
  fun a_tap_runs_as_expedited_work_where_the_os_allows_it() {
    val expedited = WidgetRefreshDecision.tapRequest(android.os.Build.VERSION_CODES.S).workSpec
    assertTrue(expedited.expedited)
    assertEquals(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST, expedited.outOfQuotaPolicy)
    assertFalse(WidgetRefreshDecision.tapRequest(android.os.Build.VERSION_CODES.R).workSpec.expedited)
  }
}
