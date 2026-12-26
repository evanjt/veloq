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
  data class Granted(val link: WatchLink, val name: String? = null, val serial: String? = null) : Access

  /** The athlete has not granted the USB permission. */
  data object NeedsPermission : Access

  /** Not an acceptable watch, or it would not open. */
  data object Refused : Access
}

/** What the last listing of the activity folder found, and on which watch. */
data class WatchListing(val device: String, val files: List<WatchFile>)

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

  /** The folder the copies sit in, below the staging directory, so the engine reads each at its watch folder and name. */
  private val activityDir = File(staging, ACTIVITY_PATH)

  /** The watch's own name and a stable id for it, from its USB descriptor, while a session holds it. */
  var watchName: String? = null
    private set
  var watchSerial: String? = null
    private set

  /** Where copies are staged, for the engine to scan. */
  val stagingPath: String
    get() = staging.absolutePath

  /**
   * The activity folder as last listed on the plugged-in watch, null before a listing and once the
   * reader lets go. A pick or a single download names only files it holds.
   */
  @Volatile var listing: WatchListing? = null
    private set

  /** Files the last import finished, by name. */
  val finishedFiles: List<String>
    get() = activityDir.listFiles()?.filter { it.isFile && !it.name.endsWith(PART) }?.map { it.name }?.sorted() ?: emptyList()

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
    listing = null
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
    return finishRead(copyAll(active))
  }

  private fun finishRead(outcome: Copied): Boolean {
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

  /** The watch's activity files, newest listed last as the watch gives them. Null when the session is not ready or the listing fails. */
  fun list(): List<WatchFile>? {
    val active: WatchReader
    synchronized(this) {
      if (state != WatchState.Ready) return null
      active = reader ?: return null
    }
    return when (val folders = list(active)) {
      is WatchResult.Done -> folders.value.also { listing = listingOf(active, it) }
      WatchResult.Unsupported -> synchronized(this) {
        release()
        move(WatchState.Unsupported)
        null
      }
      else -> synchronized(this) {
        if (state == WatchState.Ready) fault()
        null
      }
    }
  }

  /** Copies only the named files of the last listing that are not already finished. Same outcomes as [read]. */
  fun readNamed(names: List<String>): Boolean {
    val active: WatchReader
    val wanted: List<WatchFile>
    synchronized(this) {
      if (state != WatchState.Ready) return false
      active = reader ?: return false
      val picked = names.toSet()
      wanted = listing?.files.orEmpty().filter { it.name in picked }
      cancelled = false
      move(WatchState.Reading)
    }
    return finishRead(copyFiles(active, wanted))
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
    staging.listFiles()?.forEach { it.deleteRecursively() }
    awaitingDetach = false
    vanishedReady = false
    saved = SavedSession(enabled = saved.enabled)
    store.save(saved)
    if (state != WatchState.Off) move(WatchState.Absent)
  }

  /** The athlete took a staged file into the library. */
  @Synchronized
  fun consumed(name: String) {
    File(activityDir, name).takeIf { it.parentFile == activityDir && !name.endsWith(PART) }?.delete()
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
        is Access.Granted -> {
          watchName = result.name
          watchSerial = result.serial
          result.link
        }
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
      is WatchResult.Done -> {
        when (val folders = list(fresh)) {
          is WatchResult.Stalled -> fault()
          else -> {
            listing = (folders as? WatchResult.Done)?.value?.let { listingOf(fresh, it) }
            move(WatchState.Ready)
          }
        }
      }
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

  private fun list(active: WatchReader): WatchResult<List<WatchFile>> = active.list(ACTIVITY_PATH)

  /** The watch is named by the same id the watch screen's imports record, else by the serial it reports itself. */
  private fun listingOf(active: WatchReader, files: List<WatchFile>) = WatchListing(watchSerial ?: active.serial ?: "", files)

  /**
   * Copies the one listed file into staging, for an activity's own download. Returns its staged
   * name, or null when the session is not ready or the file is not on the last listing.
   */
  fun readFile(folder: String, name: String): String? {
    val active: WatchReader
    val file: WatchFile
    synchronized(this) {
      if (state != WatchState.Ready || folder != ACTIVITY_PATH) return null
      active = reader ?: return null
      val held = listing ?: return null
      file = held.files.firstOrNull { it.name == name } ?: return null
      cancelled = false
      move(WatchState.Reading)
    }
    activityDir.mkdirs()
    val outcome = if (File(activityDir, file.name).exists()) WatchResult.Done(File(activityDir, file.name)) else active.copy(file, activityDir)
    synchronized(this) {
      if (state != WatchState.Reading) return null
      return when (outcome) {
        is WatchResult.Done -> {
          move(WatchState.Ready)
          file.name
        }
        is WatchResult.Stalled -> {
          fault()
          null
        }
        else -> {
          // One refused file leaves the session whole, as in a full read.
          if (active.stalled != null) fault() else move(WatchState.Ready)
          null
        }
      }
    }
  }

  private fun copyAll(active: WatchReader): Copied {
    val listing =
      when (val folders = list(active)) {
        is WatchResult.Done -> folders.value.also { this.listing = listingOf(active, it) }
        WatchResult.Unsupported -> return Copied.Unsupported
        else -> return Copied.Fault
      }
    return copyFiles(active, listing)
  }

  private fun copyFiles(active: WatchReader, listing: List<WatchFile>): Copied {
    activityDir.mkdirs()
    val todo = listing.filter { !File(activityDir, it.name).exists() }
    var done = listing.size - todo.size
    onProgress(done, listing.size)
    for (file in todo) {
      if (cancelled) return Copied.Cancelled
      when (active.copy(file, activityDir)) {
        is WatchResult.Done -> onProgress(++done, listing.size)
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
    listing = null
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
    listing = null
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
    activityDir.listFiles()?.filter { it.name.endsWith(PART) }?.forEach { it.delete() }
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
