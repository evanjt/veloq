package com.veloq.devicestorage

import android.content.ContentResolver
import android.content.ContentValues
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import android.annotation.TargetApi
import java.io.File
import java.io.FileNotFoundException
import java.io.IOException

/**
 * The shared `Documents/Veloq` folder, reached through the media store. From Android 10 an app
 * adds files there with no storage permission, they show in the Files app, and they stay after
 * the app is uninstalled. The media store lists only the files this install wrote, so a zip an
 * earlier install left is reached through the system's file picker instead.
 */
object SharedDocuments {
  /** The folder under shared storage, as the media store records it, with its trailing slash. */
  const val RELATIVE_PATH = "Documents/Veloq/"

  /** Whether the media store takes a relative path, which it does from Android 10. */
  fun isSupported(sdk: Int = Build.VERSION.SDK_INT): Boolean = sdk >= Build.VERSION_CODES.Q

  /** Whether a row the media store lists sits in the folder, whichever form of the path it holds. */
  fun isInFolder(relativePath: String?): Boolean =
    relativePath != null && relativePath.trimEnd('/') == RELATIVE_PATH.trimEnd('/')

  @TargetApi(Build.VERSION_CODES.Q)
  private fun collection(): Uri = MediaStore.Files.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)

  /**
   * Copy `from` into the folder as `name`, answering the name the media store gave it, which
   * carries a suffix when the name was taken. The row is pending until the copy has finished,
   * so nothing reads a partial zip, and a copy that fails takes its row with it. With `replace`,
   * the copy is written under a staged name and swapped in by renames once whole, so a readable
   * copy of the name exists at every step and a kill part way never leaves the folder without one.
   */
  @TargetApi(Build.VERSION_CODES.Q)
  fun write(
    resolver: ContentResolver,
    from: String,
    name: String,
    mimeType: String,
    replace: Boolean = false
  ): String {
    val existing = if (replace) find(resolver, name) else null
    val stagedName = if (existing != null) stagedNameFor(name) else name
    val values = ContentValues().apply {
      put(MediaStore.MediaColumns.DISPLAY_NAME, stagedName)
      put(MediaStore.MediaColumns.MIME_TYPE, mimeType)
      put(MediaStore.MediaColumns.RELATIVE_PATH, RELATIVE_PATH)
      put(MediaStore.MediaColumns.IS_PENDING, 1)
    }
    val target = resolver.insert(collection(), values)
      ?: throw IOException("The media store refused a file in $RELATIVE_PATH")
    try {
      val out = resolver.openOutputStream(target, "wt")
        ?: throw IOException("The media store gave no stream for $name")
      out.use { sink -> File(from).inputStream().use { it.copyTo(sink) } }
      resolver.update(target, ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }, null, null)
      if (existing != null) swapByRename(MediaStoreNames(resolver, name), existing, target)
    } catch (e: Exception) {
      try {
        resolver.delete(target, null, null)
      } catch (ignored: Exception) {
        // A store that refused the write may refuse the delete as well.
      }
      throw e
    }
    return displayName(resolver, target) ?: name
  }

  /** The name a replacement is written under until it is whole. */
  fun stagedNameFor(name: String): String = "$name.part"

  /** The renames and deletes a swap takes, so its order can be checked apart from the media store. */
  interface Names<T> {
    fun rename(row: T, to: String)
    fun delete(row: T)
    val finalName: String
    val stagedName: String
    val retiredName: String
  }

  /**
   * Put the whole staged row under the final name in place of the old row. The old row is renamed
   * aside first and deleted last, so after any single step one of the two is a complete copy, and
   * a failure part way puts the old row back under its name.
   */
  fun <T> swapByRename(names: Names<T>, old: T, staged: T) {
    names.rename(old, names.retiredName)
    try {
      names.rename(staged, names.finalName)
    } catch (e: Exception) {
      names.rename(old, names.finalName)
      throw e
    }
    try {
      names.delete(old)
    } catch (e: Exception) {
      // The new row is whole under the final name, and the caller would delete it on a throw.
    }
  }

  private class MediaStoreNames(private val resolver: ContentResolver, name: String) : Names<Uri> {
    override val finalName = name
    override val stagedName = stagedNameFor(name)
    override val retiredName = "$name.old"
    override fun rename(row: Uri, to: String) {
      val changed = resolver.update(
        row,
        ContentValues().apply { put(MediaStore.MediaColumns.DISPLAY_NAME, to) },
        null,
        null
      )
      if (changed < 1) throw IOException("The media store did not rename the file to $to")
    }
    override fun delete(row: Uri) {
      resolver.delete(row, null, null)
    }
  }

  /** The files this install wrote to the folder, by name and size. */
  @TargetApi(Build.VERSION_CODES.Q)
  fun list(resolver: ContentResolver): List<Pair<String, Long>> {
    val files = mutableListOf<Pair<String, Long>>()
    resolver.query(
      collection(),
      arrayOf(
        MediaStore.MediaColumns.DISPLAY_NAME,
        MediaStore.MediaColumns.SIZE,
        MediaStore.MediaColumns.RELATIVE_PATH
      ),
      "${MediaStore.MediaColumns.RELATIVE_PATH} LIKE ? AND ${MediaStore.MediaColumns.IS_PENDING} = 0",
      arrayOf("${RELATIVE_PATH.trimEnd('/')}%"),
      null
    )?.use { cursor ->
      while (cursor.moveToNext()) {
        if (!isInFolder(cursor.getString(2))) continue
        val name = cursor.getString(0) ?: continue
        files.add(name to cursor.getLong(1))
      }
    }
    return files
  }

  /** Copy the file `name` out of the folder to the path `to`. */
  @TargetApi(Build.VERSION_CODES.Q)
  fun read(resolver: ContentResolver, name: String, to: String) {
    val source = find(resolver, name) ?: throw FileNotFoundException("No $name in $RELATIVE_PATH")
    val input = resolver.openInputStream(source)
      ?: throw IOException("The media store gave no stream for $name")
    input.use { from -> File(to).outputStream().use { from.copyTo(it) } }
  }

  /** Delete this install's rows of the name in the folder. A name already gone is not an error. */
  @TargetApi(Build.VERSION_CODES.Q)
  fun delete(resolver: ContentResolver, name: String) {
    var existing = find(resolver, name)
    while (existing != null && resolver.delete(existing, null, null) > 0) {
      existing = find(resolver, name)
    }
  }

  @TargetApi(Build.VERSION_CODES.Q)
  private fun find(resolver: ContentResolver, name: String): Uri? {
    resolver.query(
      collection(),
      arrayOf(MediaStore.MediaColumns._ID, MediaStore.MediaColumns.RELATIVE_PATH),
      "${MediaStore.MediaColumns.DISPLAY_NAME} = ? AND ${MediaStore.MediaColumns.IS_PENDING} = 0",
      arrayOf(name),
      null
    )?.use { cursor ->
      while (cursor.moveToNext()) {
        if (isInFolder(cursor.getString(1))) {
          return Uri.withAppendedPath(collection(), cursor.getLong(0).toString())
        }
      }
    }
    return null
  }

  private fun displayName(resolver: ContentResolver, uri: Uri): String? =
    resolver.query(uri, arrayOf(MediaStore.MediaColumns.DISPLAY_NAME), null, null, null)?.use {
      if (it.moveToFirst()) it.getString(0) else null
    }
}
