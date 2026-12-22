package com.veloq.recording

import android.app.NotificationManager
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * Scenario: a strength workout runs with no foreground service, so there is no service
 * notification to replace.
 *
 * Expected behaviour: it posts its own notification under a fixed id, on a channel the default
 * lock screen still shows, while a ride waits for its service's.
 */
class StrengthNotificationTest {
  private val app = "fit.example.rides"
  private val channel = RecordingChannel.workoutId(app)

  @Test
  fun a_workout_with_no_service_posts_under_its_own_id() {
    assertEquals(PostTarget(STRENGTH_NOTIFICATION_ID, channel), postTarget(null, channel))
  }

  @Test
  fun a_service_notification_is_replaced_in_place() {
    val service = PostTarget(42, "fit.example.rides:other")

    assertEquals(service, postTarget(service, channel))
  }

  // A service that starts during a workout, such as the watch link's, takes the workout over, so
  // the notification posted before it would otherwise stay beside it as a second one.
  @Test
  fun posting_onto_a_service_takes_down_the_workouts_own_notification() {
    val service = PostTarget(42, "fit.example.rides:other")

    assertEquals(STRENGTH_NOTIFICATION_ID, replacedOwnId(postTarget(service, channel)!!))
    assertNull(replacedOwnId(postTarget(null, channel)!!))
  }

  @Test
  fun a_ride_with_no_service_notification_yet_has_no_target() {
    assertNull(postTarget(null, null))
  }

  // With no foreground service behind it, a notification below default importance is one of the
  // silent ones a lock screen leaves out unless the athlete asks for them.
  @Test
  fun the_workout_channel_is_not_one_of_the_silent_ones() {
    val spec = RecordingChannel.workoutSpec(app, "Weight Training")!!

    assertEquals(channel, spec.id)
    assertEquals(NotificationManager.IMPORTANCE_DEFAULT, spec.importance)
  }

  @Test
  fun a_workout_channel_with_no_name_is_not_made() {
    assertNull(RecordingChannel.workoutSpec(app, " "))
  }
}
