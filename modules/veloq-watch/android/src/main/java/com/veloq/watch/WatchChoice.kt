package com.veloq.watch

/** The device the link follows, and whether none of the connected ones has the lift screen. */
internal data class WatchChoice(val device: WatchDevice?, val liftMissing: Boolean)

/**
 * Which of the [connected] devices the link follows. The [preferred] device, the one the lift was
 * last on, is taken back when it is connected and has the lift screen. The [current] one stays
 * while it is connected and not known to lack the lift screen. Otherwise the first with the lift
 * screen in [hasLift] is taken, a [current] device stays when none has one, and with neither the
 * first is named and the screen reads missing.
 */
internal fun chooseWatch(
  connected: List<WatchDevice>,
  current: WatchDevice?,
  hasLift: Map<Long, Boolean>,
  preferred: Long? = null,
): WatchChoice {
  if (connected.isEmpty()) return WatchChoice(null, false)
  connected.firstOrNull { it.id == preferred && hasLift[it.id] == true }?.let { return WatchChoice(it, false) }
  val keep = connected.firstOrNull { it.id == current?.id }
  if (keep != null && hasLift[keep.id] != false) return WatchChoice(keep, false)
  connected.firstOrNull { hasLift[it.id] == true }?.let { return WatchChoice(it, false) }
  if (keep != null) return WatchChoice(keep, true)
  return WatchChoice(connected.first(), true)
}
