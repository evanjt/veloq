package com.veloq

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ActivityChannelsTest {
  private val registry = listOf(
    "sectionPr",
    "fasterThanUsual",
    "fitnessMilestone",
    "slowerThanUsual",
    "newSection",
    "strengthSession"
  )

  @Test
  fun every_registry_type_and_recorded_has_its_own_channel() {
    val ids = (registry + "recorded").map { ActivityChannels.channelFor(it) }
    assertEquals(ids.size, ids.toSet().size)
    assertEquals("veloq-activity-sectionPr", ActivityChannels.channelFor("sectionPr"))
    assertEquals(registry + "recorded", ActivityChannels.TYPES)
  }

  @Test
  fun a_missing_or_unknown_type_posts_on_the_recorded_channel() {
    assertEquals("veloq-activity-recorded", ActivityChannels.channelFor(null))
    assertEquals("veloq-activity-recorded", ActivityChannels.channelFor(""))
    assertEquals("veloq-activity-recorded", ActivityChannels.channelFor("somethingNew"))
  }

  @Test
  fun a_type_is_named_by_its_generated_string() {
    assertEquals("notification_channel_sectionPr_name", ActivityChannels.nameResource("sectionPr"))
    assertEquals("notification_channel_recorded_name", ActivityChannels.nameResource("recorded"))
  }

  @Test
  fun a_muted_old_channel_stays_muted_and_an_absent_one_is_the_default() {
    assertEquals(ActivityChannels.IMPORTANCE_NONE, ActivityChannels.importanceToCopy(ActivityChannels.IMPORTANCE_NONE))
    assertEquals(ActivityChannels.IMPORTANCE_LOW, ActivityChannels.importanceToCopy(ActivityChannels.IMPORTANCE_LOW))
    assertEquals(ActivityChannels.IMPORTANCE_DEFAULT, ActivityChannels.importanceToCopy(null))
  }

  @Test
  fun a_retired_channel_is_the_old_insights_one_and_the_single_activity_one() {
    assertEquals(listOf("veloq-insights", "veloq-activity"), ActivityChannels.RETIRED_CHANNEL_IDS)
    assertNull(ActivityChannels.TYPES.firstOrNull { ActivityChannels.channelFor(it) == "veloq-activity" })
  }
}
