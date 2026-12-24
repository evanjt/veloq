package com.veloq.watch

import com.garmin.monkeybrains.serialization.MonkeyType
import com.garmin.monkeybrains.serialization.Serializer
import com.google.gson.Gson
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Every message file the engine owns, as the phone module sends it: read as the bridge hands it
 * over, converted for the watch, and put through the library's own encode and decode and hash.
 */
class WireFilesTest {
  private val wire = File("../../../watch/garmin/wire")

  private fun files(): List<File> =
    (wire.listFiles { file -> file.extension == "json" } ?: emptyArray()).sortedBy { it.name }

  private fun read(file: File): Map<String, Any?> {
    @Suppress("UNCHECKED_CAST")
    return Gson().fromJson(file.readText(), Any::class.java) as Map<String, Any?>
  }

  @Test
  fun theEngineHasWrittenItsMessageFiles() {
    assertTrue("no message files under ${wire.absolutePath}", files().size >= 9)
  }

  @Test
  fun everyMessageComesBackFromTheLibraryEqualToWhatWentIn() {
    for (file in files()) {
      val sent = WatchValues.toWatch(read(file)) as Map<*, *>
      val went = MonkeyType.fromJava(sent)
      val bytes = Serializer.serialize(sent)
      val came = Serializer.deserialize(bytes)

      assertEquals("${file.name} comes back as one value", 1, came.size)
      assertEquals("${file.name} after the library", went, came[0])
      assertEquals("${file.name} hashes the same", went.hashCode(), came[0].hashCode())
    }
  }
}
