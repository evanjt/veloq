package com.veloq

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Scenario: the messaging service reads one FCM data map and decides whether
 * the push is an activity event it takes, or one it hands to Expo.
 *
 * Expected behaviour: the worker's `{ event_type, activity_id }` is found
 * whether Expo wrapped it under `body` or left it flat, only the two activity
 * events count, and anything malformed is Expo's. A sealed `{ v, sealed }` is
 * handed to the engine's opener as the wire form, and one that does not open
 * is dropped rather than passed on.
 */
class ActivityPushEventTest {
  @Test
  fun an_activity_event_keeps_the_athlete_for_the_handler() {
    val data = mapOf(
      "body" to """{"event_type":"ACTIVITY_UPLOADED","athlete_id":"i1","activity_id":"i123"}"""
    )
    assertEquals("i1", ActivityPushEvent.activityOf(data)?.athleteId)
    assertNull(ActivityPushEvent.activityOf(mapOf("event_type" to "ACTIVITY_UPLOADED", "activity_id" to "i123")))
  }

  @Test
  fun an_activity_event_wrapped_under_body_names_its_activity() {
    val data = mapOf(
      "body" to """{"event_type":"ACTIVITY_UPLOADED","athlete_id":"i1","activity_id":"i123"}""",
      "experienceId" to "@example/veloq"
    )
    assertEquals("i123", ActivityPushEvent.activityOf(data)?.activityId)
  }

  @Test
  fun a_flat_activity_event_names_its_activity() {
    val data = mapOf("event_type" to "ACTIVITY_ANALYZED", "athlete_id" to "i1", "activity_id" to "i123")
    assertEquals("i123", ActivityPushEvent.activityOf(data)?.activityId)
    assertEquals("ACTIVITY_ANALYZED", ActivityPushEvent.activityOf(data)?.eventType)
  }

  @Test
  fun a_numeric_id_reads_as_the_same_id() {
    val data = mapOf("body" to """{"event_type":"ACTIVITY_UPLOADED","athlete_id":"i1","activity_id":123}""")
    assertEquals("123", ActivityPushEvent.activityOf(data)?.activityId)
  }

  @Test
  fun the_visible_push_carries_the_event_beside_its_tap_data() {
    val data = mapOf(
      "body" to """{"activityId":"i5","route":"/activity/i5","event_type":"ACTIVITY_UPLOADED","athlete_id":"i1","activity_id":"i5"}"""
    )
    assertEquals("i5", ActivityPushEvent.activityOf(data)?.activityId)
  }

  @Test
  fun a_wellness_event_is_not_taken() {
    val data = mapOf("body" to """{"event_type":"WELLNESS_UPDATED","athlete_id":"i1"}""")
    assertNull(ActivityPushEvent.activityOf(data)?.activityId)
  }

  @Test
  fun an_activity_event_with_no_id_is_not_taken() {
    assertNull(ActivityPushEvent.activityOf(mapOf("body" to """{"event_type":"ACTIVITY_UPLOADED"}""")))
    assertNull(ActivityPushEvent.activityOf(mapOf("event_type" to "ACTIVITY_UPLOADED", "activity_id" to "")))
  }

  @Test
  fun a_wake_with_no_event_or_a_body_that_will_not_parse_is_not_taken() {
    assertNull(ActivityPushEvent.activityOf(emptyMap()))
    assertNull(ActivityPushEvent.activityOf(mapOf("body" to "not json")))
    assertNull(ActivityPushEvent.activityOf(mapOf("body" to "[1,2]")))
  }

  private val sealedWire = """{"v":1,"sealed":"c2VhbGVk"}"""
  private val openedUpload =
    """{"event_type":"ACTIVITY_UPLOADED","athlete_id":"i1","activity_id":"i123","sent_at":"2026-12-22T10:00:00.000Z"}"""

  @Test
  fun a_sealed_push_under_body_is_opened_and_taken_as_sealed() {
    var handed: String? = null
    val reading = ActivityPushEvent.read(mapOf("body" to sealedWire)) { wire ->
      handed = wire
      openedUpload
    }
    val activity = (reading as ActivityPushEvent.Reading.Take).activity
    assertEquals("i123", activity.activityId)
    assertEquals("i1", activity.athleteId)
    assertTrue(activity.sealed)
    assertEquals(sealedWire, handed)
  }

  @Test
  fun a_flat_sealed_push_hands_the_engine_its_version_as_a_number() {
    var handed: String? = null
    ActivityPushEvent.read(mapOf("v" to "1", "sealed" to "c2VhbGVk")) { wire ->
      handed = wire
      openedUpload
    }
    assertEquals(sealedWire, handed)
  }

  @Test
  fun a_sealed_push_that_does_not_open_is_dropped_not_handed_to_expo() {
    assertSame(
      ActivityPushEvent.Reading.Drop,
      ActivityPushEvent.read(mapOf("body" to sealedWire)) { null }
    )
    assertSame(
      ActivityPushEvent.Reading.Drop,
      ActivityPushEvent.read(mapOf("body" to sealedWire)) { "not json" }
    )
  }

  @Test
  fun a_sealed_event_with_no_activity_is_handed_to_expo() {
    assertSame(
      ActivityPushEvent.Reading.Pass,
      ActivityPushEvent.read(mapOf("body" to sealedWire)) {
        """{"event_type":"WELLNESS_UPDATED","athlete_id":"i1","activity_id":null,"sent_at":"x"}"""
      }
    )
  }

  @Test
  fun a_plain_push_is_read_without_the_engine_and_taken_as_plain() {
    val reading = ActivityPushEvent.read(
      mapOf("body" to """{"event_type":"ACTIVITY_ANALYZED","athlete_id":"i1","activity_id":"i9"}""")
    ) { throw AssertionError("a plain push is not opened") }
    val activity = (reading as ActivityPushEvent.Reading.Take).activity
    assertEquals("i9", activity.activityId)
    assertFalse(activity.sealed)
    assertSame(
      ActivityPushEvent.Reading.Pass,
      ActivityPushEvent.read(mapOf("body" to """{"event_type":"WELLNESS_UPDATED"}""")) { null }
    )
  }
}
