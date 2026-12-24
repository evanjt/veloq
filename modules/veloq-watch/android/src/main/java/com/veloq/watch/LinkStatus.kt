package com.veloq.watch

/** Why the link is unavailable, as the bridge names it. */
internal object UnavailableReason {
  const val NOT_INSTALLED = "notInstalled"
  const val NEEDS_UPDATE = "needsUpdate"
  const val FAILED = "failed"
}

/**
 * Where the link stands: its state, why it is unavailable when it is, and the names of the watches
 * Garmin Connect knows, which are held while the link is up so a watch out of reach can still be
 * named.
 */
internal data class LinkStatus(
  val state: String,
  val reason: String?,
  val knownWatches: List<String>,
)

/** The status for [state]: a reason only while unavailable, the known watches only while up. */
internal fun linkStatus(state: String, reason: String?, knownWatches: List<String>): LinkStatus {
  val up = state == WatchState.NO_WATCH || state == WatchState.CONNECTED
  return LinkStatus(
    state,
    if (state == WatchState.UNAVAILABLE) reason ?: UnavailableReason.FAILED else null,
    if (up) knownWatches else emptyList(),
  )
}

/**
 * Why Garmin Connect refused the link, from the name of the library's initialise error. Anything
 * the library does not name as missing or out of date is the service failing.
 */
internal fun unavailableReason(errorName: String?): String = when (errorName) {
  "GCM_NOT_INSTALLED" -> UnavailableReason.NOT_INSTALLED
  "GCM_UPGRADE_NEEDED" -> UnavailableReason.NEEDS_UPDATE
  else -> UnavailableReason.FAILED
}

/** The bridge's form of a status. */
internal fun LinkStatus.toMap(): Map<String, Any?> =
  mapOf("state" to state, "reason" to reason, "knownWatches" to knownWatches)
