package com.veloq

import org.json.JSONObject

internal object ActivityPushResponse {
  data class Decision(val notification: JSONObject?, val failureReason: String?) {
    /**
     * Rust answered with an entry, so the run got past the gate and whatever it
     * stored is in the database the widget is composed from. A refusal stored
     * nothing, and a call that failed outright has nothing to say about it.
     */
    val refreshesWidget: Boolean
      get() = notification != null && failureReason == null

    /**
     * Whether the entry goes in the tray. Rust marks it a repeat when an
     * earlier push for the same ride already posted it, or posted something
     * this adds nothing to: intervals.icu sends an uploaded and an analysed
     * event a minute apart, and posting both would sound the phone twice and
     * bring back an entry the athlete dismissed.
     */
    val posts: Boolean
      get() = notification != null && !notification.optBoolean("repeat") && !replaces

    /**
     * Rust marks the plain entry a replacement when the tray holds a highlight
     * the event no longer supports. It stands in for that entry only.
     */
    val replaces: Boolean
      get() = notification?.optBoolean("replace") == true

    /**
     * Whether the entry is posted, given whether the ride's entry is still in
     * the tray. A replacement is not brought back after the athlete dismissed
     * what it replaces.
     */
    fun postsWhen(inTray: () -> Boolean): Boolean = posts || (replaces && inTray())

    /**
     * The key the library holds the ride under, which the entry is tagged by
     * and a tap opens. Rust names it when the ride lives on a row the push's
     * id does not key, an uploaded recording, a health session or a Garmin
     * original, and the push's own id stands in when it names none.
     */
    fun keyOr(activityId: String): String =
      notification?.optString("key")?.takeIf { it.isNotEmpty() } ?: activityId
  }

  sealed class Gate {
    /** Nothing is posted: the device is signed out, or the push is another athlete's. */
    object Silent : Gate()
    /** A stored entry gave no credential, so the plain entry is posted and the failure recorded. */
    object Unreadable : Gate()
    data class Ready(val credential: PushCredential) : Gate()
  }

  /** The stored notification switch as the engine reads it. */
  enum class Switch {
    On,
    Off,
    /** The engine is closed or the row would not read, so the fallback stays. */
    Unknown;

    companion object {
      fun of(code: Int): Switch = when (code) {
        1 -> Off
        0 -> On
        else -> Unknown
      }
    }
  }

  /** A fallback entry is posted unless the stored switch reads off. */
  fun fallbackAllowed(switch: Switch): Boolean = switch != Switch.Off

  /**
   * `switch` is read only when the store is unreadable, because that is the one
   * answer that would otherwise post a fallback with no word from the switch.
   */
  fun gate(
    stored: PushCredential.Stored,
    pushAthleteId: String,
    switch: () -> Switch = { Switch.Unknown }
  ): Gate = when (stored) {
    PushCredential.Stored.SignedOut -> Gate.Silent
    PushCredential.Stored.Unreadable -> if (fallbackAllowed(switch())) Gate.Unreadable else Gate.Silent
    is PushCredential.Stored.Ready ->
      if (stored.credential.athleteId == pushAthleteId.trim()) Gate.Ready(stored.credential) else Gate.Silent
  }

  fun resolve(
    json: String?,
    unavailableReason: String?,
    fallback: () -> String?,
    recordFailure: (String) -> Unit = {}
  ): Decision {
    if (unavailableReason == null && json != null) {
      val answer = runCatching { JSONObject(json) }.getOrNull()
      if (answer?.optBoolean("skip") == true) return Decision(null, null)
      if (answer?.optString("title")?.isNotEmpty() == true) return Decision(answer, null)
    }
    val reason = unavailableReason ?: if (json == null) "native answer missing" else "native answer malformed"
    recordFailure(reason)
    val notification = fallback()?.let { runCatching { JSONObject(it) }.getOrNull() }
    return Decision(notification, reason)
  }
}
