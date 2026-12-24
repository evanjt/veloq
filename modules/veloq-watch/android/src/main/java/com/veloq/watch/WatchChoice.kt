package com.veloq.watch

/** The device the link follows, and whether none of the connected ones has the lift screen. */
internal data class WatchChoice(val device: WatchDevice?, val liftMissing: Boolean)

/**
 * Which of the [connected] devices the link follows. The [preferred] device, the one the lift was
 * last on, is taken back when it is connected and has the lift screen. The [current] one stays
 * while it is known to have the lift screen. Otherwise the first with the lift screen in [hasLift]
 * is taken. A device that has not answered is unknown, not missing: the [current] one stays while
 * it is unknown, and an unknown device is taken before one known to lack the screen. With none of
 * those, a [current] device stays, and with no current device the first is named and the screen
 * reads missing.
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
  if (keep != null && hasLift[keep.id] == true) return WatchChoice(keep, false)
  connected.firstOrNull { hasLift[it.id] == true }?.let { return WatchChoice(it, false) }
  if (keep != null && keep.id !in hasLift) return WatchChoice(keep, false)
  connected.firstOrNull { it.id !in hasLift }?.let { return WatchChoice(it, false) }
  if (keep != null) return WatchChoice(keep, true)
  return WatchChoice(connected.first(), true)
}
