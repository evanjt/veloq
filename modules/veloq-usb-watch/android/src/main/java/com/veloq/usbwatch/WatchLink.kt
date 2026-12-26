package com.veloq.usbwatch

/** What the reader needs of a USB connection, so the reader holds no Android class. There is no forced claim and no control transfer. */
interface WatchLink {
  /** Claims the interface without taking it from another owner. */
  fun claim(): Boolean

  /** Sets the configuration, once per plug-in; the reader claims once more after it. */
  fun reconfigure(): Boolean

  fun send(buffer: ByteArray, length: Int, timeoutMs: Int): Int

  fun receive(buffer: ByteArray, length: Int, timeoutMs: Int): Int

  fun release()

  fun close()
}

/** How a read ended. Only [Stalled] ends all traffic; [Failed] is one request the watch answered with no. */
sealed interface WatchResult<out T> {
  data class Done<out T>(val value: T) : WatchResult<T>

  data class Failed(val reason: String, val resultCode: Int? = null) : WatchResult<Nothing>

  /** The watch refuses the folder listing: not supported yet, never an empty folder. */
  data object Unsupported : WatchResult<Nothing>

  /** Another app holds the interface. */
  data object Busy : WatchResult<Nothing>

  data class Stalled(val reason: String) : WatchResult<Nothing>
}

/** [modified] is the watch's own stamp, `YYYYMMDDThhmmss`, or blank when the watch gave none. */
data class WatchFile(val handle: Int, val name: String, val size: Long, val modified: String = "")

/** A folder the watch's own manifest declares. */
data class DataFolder(val name: String, val path: String, val extension: String, val direction: String)
