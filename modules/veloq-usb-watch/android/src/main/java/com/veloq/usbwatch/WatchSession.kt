package com.veloq.usbwatch

import java.io.File

enum class WatchState { Absent, Preparing, NeedsTap, Busy, Ready, Reading, Finished, Stalled, Unsupported, Off }

/** What survives a kill: enough to know whether the watch may still hold a session, and whether the athlete turned the feature on. */
data class SavedSession(val enabled: Boolean = false, val trafficMayBeLive: Boolean = false, val faults: Int = 0)

interface SessionStore {
  fun load(): SavedSession

  fun save(saved: SavedSession)
}

/** How a request for the watch's connection came out. */
sealed interface Access {
  data class Granted(val link: WatchLink) : Access

  /** The athlete has not granted the USB permission. */
  data object NeedsPermission : Access

  /** Not an acceptable watch, or it would not open. */
  data object Refused : Access
}

/**
 * The one owner of the watch session in the app's process, outside any screen. One request runs
 * at a time. State is saved before the first byte, so a launch after a kill can tell a watch that
 * may still hold a session from one that does not.
 */
class WatchSession(
  private val store: SessionStore,
  private val staging: File,
  private val onState: (WatchState) -> Unit,
  private val onProgress: (done: Int, total: Int) -> Unit = { _, _ -> },
) {
  var state: WatchState = WatchState.Off
    private set

  private var saved = SavedSession()
  private var link: WatchLink? = null
  private var reader: WatchReader? = null

  /** The watch went while ready, so the next connection waits for a tap. */
  private var vanishedReady = false

  /** A kill left the watch possibly plugged in: send nothing until a detach event. */
  private var awaitingDetach = false

  @Volatile private var cancelled = false

  /** Files the last import finished, by name. */
  val finishedFiles: List<String>
    get() = staging.listFiles()?.filter { it.isFile && !it.name.endsWith(PART) }?.map { it.name }?.sorted() ?: emptyList()

  /** Run once at process start. Deletes every `.part` and sends nothing. */
  @Synchronized
  fun launch() {
    saved = store.load()
    sweepParts()
    awaitingDetach = saved.trafficMayBeLive
    move(if (!saved.enabled) WatchState.Off else if (awaitingDetach) WatchState.Stalled else WatchState.Absent)
  }

  @Synchronized
  fun setEnabled(on: Boolean) {
    if (on == saved.enabled) return
    if (!on) stop()
    saved = if (on) saved.copy(enabled = true, faults = 0) else saved.copy(enabled = false)
    store.save(saved)
    move(if (on) (if (awaitingDetach) WatchState.Stalled else WatchState.Absent) else WatchState.Off)
  }

  /** A watch was plugged in. With the feature off, or after a kill, no byte is sent. */
  @Synchronized
  fun attach(access: () -> Access) {
    if (!saved.enabled || awaitingDetach || state == WatchState.Reading || state == WatchState.Preparing) return
    if (vanishedReady) {
      move(WatchState.NeedsTap)
      return
    }
    connect(access)
  }

  /** The athlete's tap, after a vanish or a permission prompt. */
  @Synchronized
  fun tap(access: () -> Access) {
    if (!saved.enabled || awaitingDetach || state == WatchState.Reading || state == WatchState.Preparing) return
    vanishedReady = false
    connect(access)
  }

  /** The detach event is the only thing that clears a saved session, never a device name. */
  @Synchronized
  fun detach() {
    val wasReady = state == WatchState.Ready
    cancelled = true
    // A reading worker owns the reader; its next transfer fails and it lets go itself.
    if (state != WatchState.Reading) release()
    awaitingDetach = false
    vanishedReady = vanishedReady || wasReady
    if (saved.trafficMayBeLive) {
      saved = saved.copy(trafficMayBeLive = false)
      store.save(saved)
    }
    if (saved.enabled && state != WatchState.Off && state != WatchState.Reading) move(WatchState.Absent)
  }

  /** Copies each listed file not already finished. A second caller is refused while one reads. */
  fun read(): Boolean {
    val active: WatchReader
    synchronized(this) {
      if (state != WatchState.Ready) return false
      active = reader ?: return false
      cancelled = false
      move(WatchState.Reading)
    }
    val outcome = copyAll(active)
    synchronized(this) {
      if (state != WatchState.Reading) return true
      when (outcome) {
        is Copied.Whole -> {
          finishClean()
          move(WatchState.Finished)
        }
        is Copied.Cancelled -> move(WatchState.Ready)
        is Copied.Unsupported -> {
          release()
          move(WatchState.Unsupported)
        }
        is Copied.Fault -> fault()
      }
    }
    return true
  }

  /** Takes effect between files. */
  fun cancel() {
    cancelled = true
  }

  /** Sign-out and library wipe: stop the session, delete the staged files, forget the saved state. */
  @Synchronized
  fun wipe() {
    cancelled = true
    stop()
    staging.listFiles()?.forEach { it.delete() }
    awaitingDetach = false
    vanishedReady = false
    saved = SavedSession(enabled = saved.enabled)
    store.save(saved)
    if (state != WatchState.Off) move(WatchState.Absent)
  }

  /** The athlete took a staged file into the library. */
  @Synchronized
  fun consumed(name: String) {
    File(staging, name).takeIf { it.parentFile == staging && !name.endsWith(PART) }?.delete()
  }

  private sealed interface Copied {
    data object Whole : Copied

    data object Cancelled : Copied

    data object Unsupported : Copied

    data object Fault : Copied
  }

  private fun connect(access: () -> Access) {
    move(WatchState.Preparing)
    val granted =
      when (val result = access()) {
        is Access.Granted -> result.link
        Access.NeedsPermission -> return move(WatchState.NeedsTap)
        Access.Refused -> return move(WatchState.Absent)
      }
    // Saved before the first byte, so a kill from here on is known on the next launch.
    saved = saved.copy(trafficMayBeLive = true)
    store.save(saved)
    val fresh = WatchReader(granted)
    link = granted
    reader = fresh
    when (val opened = fresh.open()) {
      is WatchResult.Done -> move(WatchState.Ready)
      WatchResult.Busy -> {
        release()
        move(WatchState.Busy)
      }
      WatchResult.Unsupported -> {
        release()
        move(WatchState.Unsupported)
      }
      is WatchResult.Failed, is WatchResult.Stalled -> fault()
    }
  }

  private fun copyAll(active: WatchReader): Copied {
    staging.mkdirs()
    val listing =
      when (val folders = active.list(ACTIVITY_PATH)) {
        is WatchResult.Done -> folders.value
        WatchResult.Unsupported -> return Copied.Unsupported
        else -> return Copied.Fault
      }
    val todo = listing.filter { !File(staging, it.name).exists() }
    var done = listing.size - todo.size
    onProgress(done, listing.size)
    for (file in todo) {
      if (cancelled) return Copied.Cancelled
      when (active.copy(file, staging)) {
        is WatchResult.Done -> onProgress(++done, listing.size)
        is WatchResult.Stalled -> return Copied.Fault
        else -> return Copied.Fault
      }
    }
    return Copied.Whole
  }

  /** Two faults in a row turn the feature off until the athlete turns it on. */
  private fun fault() {
    release()
    val faults = saved.faults + 1
    if (faults >= MAX_FAULTS) {
      saved = saved.copy(enabled = false, faults = 0)
      store.save(saved)
      move(WatchState.Off)
    } else {
      saved = saved.copy(faults = faults)
      store.save(saved)
      move(WatchState.Stalled)
    }
  }

  private fun finishClean() {
    reader?.finish()
    link = null
    reader = null
    saved = saved.copy(faults = 0)
    store.save(saved)
  }

  private fun stop() {
    release()
    sweepParts()
  }

  private fun release() {
    val active = reader
    link = null
    reader = null
    if (active != null) {
      try {
        active.finish()
      } catch (_: RuntimeException) {
      }
    }
  }

  private fun sweepParts() {
    staging.listFiles()?.filter { it.name.endsWith(PART) }?.forEach { it.delete() }
  }

  private fun move(next: WatchState) {
    state = next
    onState(next)
  }

  companion object {
    const val ACTIVITY_PATH = "GARMIN/Activity"
    private const val PART = ".part"
    private const val MAX_FAULTS = 2
  }
}
