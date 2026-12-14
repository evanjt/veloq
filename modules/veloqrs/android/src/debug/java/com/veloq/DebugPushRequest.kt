package com.veloq

internal data class DebugPushRequest(val activityId: String, val athleteId: String) {
  companion object {
    fun fromIds(activityId: String?, athleteId: String?): DebugPushRequest? {
      val activity = activityId?.takeIf { it.isNotBlank() } ?: return null
      val athlete = athleteId?.takeIf { it.isNotBlank() } ?: return null
      return DebugPushRequest(activity, athlete)
    }

    /**
     * The data a link wake push carries: its event, the wake id and whether it is `quiet` or
     * `visible`. A kind that is neither is quiet, as the app reads it. Null with no wake id.
     */
    fun wakeData(wake: String?, kind: String?): Map<String, String>? {
      val id = wake?.takeIf { it.isNotBlank() } ?: return null
      return mapOf(
        "event_type" to "LINK_WAKE",
        "wake" to id,
        "kind" to if (kind == "visible") "visible" else "quiet"
      )
    }
  }
}
