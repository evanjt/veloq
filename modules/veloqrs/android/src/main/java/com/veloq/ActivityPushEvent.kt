package com.veloq

import org.json.JSONObject

/**
 * Which pushes the native service takes for itself.
 *
 * The worker at `auth.veloq.fit` sends `{ event_type, athlete_id, activity_id }`,
 * and Expo hands it to FCM as the `body` key holding that object as a JSON
 * string, or flat when the wrapping is dropped. The visible push carries the
 * same fields beside its tap data. So one reading covers every message: an
 * activity event names the activity, anything else is somebody else's.
 *
 * An install that registered a push key gets `{ v, sealed }` instead, which
 * the engine opens under that key into the same fields. A sealed push that
 * does not open is dropped: Android has no entry it must post for it.
 */
object ActivityPushEvent {
  private val ACTIVITY_EVENTS = setOf("ACTIVITY_UPLOADED", "ACTIVITY_ANALYZED")

  data class Activity(
    val activityId: String,
    val athleteId: String,
    val eventType: String,
    val sealed: Boolean = false
  )

  /** What the service does with one message. */
  sealed class Reading {
    /** An activity event, for the native worker. */
    data class Take(val activity: Activity) : Reading()

    /** Somebody else's push, which Expo hands to the JavaScript task as before. */
    object Pass : Reading()

    /** A sealed push that did not open under this install's key. */
    object Drop : Reading()
  }

  /**
   * The activity and athlete ids for an activity event, or null when either
   * is absent, the event is another type, or the body will not parse.
   */
  @JvmStatic
  fun activityOf(data: Map<String, String>): Activity? {
    val fields = data["body"]?.let(::parse) ?: data
    return activityIn(fields, sealed = false)
  }

  /**
   * One message read whole. `open` is the engine's sealed reader under this
   * install's push key: it takes `{ v, sealed }` as JSON and answers the event
   * in the plain fields' shape, or null when it will not open or there is no
   * key. A sealed event that is not an activity is Expo's, whose task opens it
   * the same way.
   */
  @JvmStatic
  fun read(data: Map<String, String>, open: (String) -> String?): Reading {
    val fields = data["body"]?.let(::parse) ?: data
    val sealed = fields["sealed"]
    if (sealed == null) {
      return activityIn(fields, sealed = false)?.let { Reading.Take(it) } ?: Reading.Pass
    }
    val wire = JSONObject()
      .put("v", fields["v"]?.toIntOrNull() ?: fields["v"])
      .put("sealed", sealed)
      .toString()
    val opened = open(wire)?.let(::parse) ?: return Reading.Drop
    return activityIn(opened, sealed = true)?.let { Reading.Take(it) } ?: Reading.Pass
  }

  private fun activityIn(fields: Map<String, String>, sealed: Boolean): Activity? {
    val event = fields["event_type"] ?: return null
    if (event !in ACTIVITY_EVENTS) return null
    val activityId = fields["activity_id"]?.takeIf { it.isNotEmpty() } ?: return null
    val athleteId = fields["athlete_id"]?.takeIf { it.isNotEmpty() } ?: return null
    return Activity(activityId, athleteId, event, sealed)
  }

  private fun parse(body: String): Map<String, String>? {
    val json = try {
      JSONObject(body)
    } catch (e: Exception) {
      return null
    }
    val fields = HashMap<String, String>()
    for (key in json.keys()) {
      val value = json.opt(key) ?: continue
      // The worker sends the id as a string, and a number is the same id.
      if (value is String || value is Number) fields[key] = value.toString()
    }
    return fields
  }
}
