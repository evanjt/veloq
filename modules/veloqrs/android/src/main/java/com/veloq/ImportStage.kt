package com.veloq

import android.content.ContentResolver
import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import java.io.File
import java.io.FileInputStream
import java.io.FileNotFoundException
import java.io.FileOutputStream
import java.io.InputStream
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong

/**
 * The copy of a pick into the app's staging directory, made here so it can be counted and stopped.
 *
 * A document from the system picker, or a file under a picked folder, is a content URI the engine
 * cannot open, so it is copied into the cache before the scan. One copy runs at a time. It counts
 * the bytes copied against the pick's size and the files copied against those found, which the
 * import screen and [ImportService] both read, and it stops at its next block once cancelled.
 */
object ImportStage {
  /** The copy ended because [cancel] was called. */
  class Cancelled : Exception("the copy was cancelled")

  /** What the copy has done so far. */
  data class Progress(val bytes: Long, val totalBytes: Long, val files: Int, val totalFiles: Int)

  private class Source(val uri: Uri, val name: String, val size: Long)

  private const val BLOCK = 256 * 1024

  private val active = AtomicBoolean(false)
  private val cancelled = AtomicBoolean(false)
  private val bytes = AtomicLong(0)
  private val totalBytes = AtomicLong(0)
  private val files = AtomicLong(0)
  private val totalFiles = AtomicLong(0)

  /** The copy in hand, or null when none runs. */
  fun progress(): Progress? =
    if (!active.get()) {
      null
    } else {
      Progress(bytes.get(), totalBytes.get(), files.get().toInt(), totalFiles.get().toInt())
    }

  /** Stop the running copy at its next block; [copy] then throws [Cancelled]. */
  fun cancel() {
    cancelled.set(true)
  }

  /**
   * Copy each source, a map of `uri`, `name` (its path under [dir]) and `size` (0 when unknown),
   * into [dir], a `file://` directory made here. Blocks until the copy ends; throws [Cancelled]
   * when cancelled, and refuses a second copy while one runs.
   */
  fun copy(context: Context, sources: List<Map<String, Any?>>, dir: String) {
    check(active.compareAndSet(false, true)) { "a copy is already running" }
    try {
      cancelled.set(false)
      bytes.set(0)
      files.set(0)
      val resolver = context.contentResolver
      val picked = sources.map { source ->
        val uri = Uri.parse(source["uri"] as? String ?: throw FileNotFoundException("no uri"))
        val given = (source["size"] as? Number)?.toLong() ?: 0L
        Source(uri, source["name"] as? String ?: "", if (given > 0) given else sizeOf(resolver, uri))
      }
      totalBytes.set(picked.sumOf { it.size })
      totalFiles.set(picked.size.toLong())
      val root = File(Uri.parse(dir).path ?: dir)
      root.mkdirs()
      val within = root.canonicalPath + File.separator
      val buffer = ByteArray(BLOCK)
      for (source in picked) {
        if (cancelled.get()) throw Cancelled()
        val target = File(root, source.name)
        // A name is a path below the staging directory, never one that climbs out of it.
        if (source.name.isEmpty() || !target.canonicalPath.startsWith(within)) {
          throw FileNotFoundException("not a name under the staging directory: ${source.name}")
        }
        target.parentFile?.mkdirs()
        open(resolver, source.uri).use { input ->
          FileOutputStream(target).use { output ->
            while (true) {
              if (cancelled.get()) throw Cancelled()
              val read = input.read(buffer)
              if (read < 0) break
              output.write(buffer, 0, read)
              bytes.addAndGet(read.toLong())
            }
          }
        }
        files.incrementAndGet()
      }
    } finally {
      active.set(false)
    }
  }

  private fun open(resolver: ContentResolver, uri: Uri): InputStream =
    if (uri.scheme == null || uri.scheme == "file") {
      FileInputStream(File(uri.path ?: throw FileNotFoundException(uri.toString())))
    } else {
      resolver.openInputStream(uri) ?: throw FileNotFoundException(uri.toString())
    }

  /** The size the provider gives, or 0 when it gives none. */
  private fun sizeOf(resolver: ContentResolver, uri: Uri): Long {
    if (uri.scheme == null || uri.scheme == "file") return File(uri.path ?: return 0L).length()
    return try {
      resolver.query(uri, arrayOf(OpenableColumns.SIZE), null, null, null)?.use { cursor ->
        val column = cursor.getColumnIndex(OpenableColumns.SIZE)
        if (column >= 0 && cursor.moveToFirst() && !cursor.isNull(column)) cursor.getLong(column) else 0L
      } ?: 0L
    } catch (e: Exception) {
      // A provider that will not say has its file counted as it is read.
      0L
    }
  }
}
