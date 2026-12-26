package com.veloq.usbwatch

import kotlin.random.Random

/** A manifest and seeded activity files, so no athlete's watch is ever copied into a test. */
class SimulatedTree private constructor(
  val storageId: Int,
  private val objects: Map<Int, SimulatedObject>,
  val manifestPath: String,
) {
  class SimulatedObject(
    val handle: Int,
    val parent: Int,
    val name: String,
    val content: ByteArray?,
    val modified: String,
  ) {
    val isFolder: Boolean
      get() = content == null
  }

  operator fun get(handle: Int): SimulatedObject? = objects[handle]

  fun children(parent: Int): List<SimulatedObject> = objects.values.filter { it.parent == parent }

  fun at(path: String): SimulatedObject {
    var parent = 0
    var found: SimulatedObject? = null
    for (part in path.split('/')) {
      found = children(parent).single { it.name == part }
      parent = found.handle
    }
    return found ?: error("empty path")
  }

  fun files(folder: String): List<SimulatedObject> = children(at(folder).handle).filter { !it.isFolder }

  val manifest: String
    get() = String(at(manifestPath).content!!, Charsets.UTF_8)

  /** Declared in the manifest, because a client discovers folders and never types them. */
  data class DataFolder(val name: String, val path: String, val extension: String, val direction: String)

  companion object {
    const val STORAGE_ID: Int = 0x00010001

    /** The data folders a watch's manifest declares: two it sends, one it takes, two left empty. */
    val DATA_FOLDERS: List<DataFolder> =
      listOf(
        DataFolder("FIT_TYPE_4", "GARMIN/Activity", "FIT", "OutputFromUnit"),
        DataFolder("FIT_TYPE_6", "GARMIN/Courses", "FIT", "InputToUnit"),
        DataFolder("FIT_TYPE_49", "GARMIN/Sleep", "FIT", "OutputFromUnit"),
        DataFolder("FIT_TYPE_44", "GARMIN/Metrics", "FIT", "OutputFromUnit"),
      )

    /** Handles start at a seeded value and skip seeded gaps, so a client that guesses one is caught. */
    fun generated(seed: Long = 1, activities: Int = 12): SimulatedTree {
      val random = Random(seed)
      val objects = LinkedHashMap<Int, SimulatedObject>()
      var next = 0x10000000 + random.nextInt(0x1000)
      fun add(parent: Int, name: String, content: ByteArray?, modified: String): Int {
        val handle = next
        next += random.nextInt(1, 7)
        objects[handle] = SimulatedObject(handle, parent, name, content, modified)
        return handle
      }

      val garmin = add(0, "GARMIN", null, "20261201T000000")
      add(0, "Music", null, "20261201T000000")
      val manifestPath = "GARMIN/GarminDevice.xml"
      add(garmin, "GarminDevice.xml", manifestXml().toByteArray(Charsets.UTF_8), "20261201T000000")
      val folders = DATA_FOLDERS.associate { it.path to add(garmin, it.path.substringAfter('/'), null, "20261201T000000") }

      val activity = folders.getValue("GARMIN/Activity")
      for (index in 0 until activities) {
        // The second file ends its data container on a 512-byte packet boundary.
        val size = if (index == 1) 512 * 3 - 12 else random.nextInt(100, 40_000)
        val day = 1 + index % 28
        val name = "2026-11-%02d-07-%02d-00.FIT".format(day, index % 60)
        add(activity, name, fitLike(size, random), "202611%02dT07%02d00".format(day, index % 60))
      }
      return SimulatedTree(STORAGE_ID, objects, manifestPath)
    }

    private fun manifestXml(): String = buildString {
      appendLine("""<?xml version="1.0" encoding="UTF-8" standalone="no" ?>""")
      appendLine("""<Device xmlns="http://www.garmin.com/xmlschemas/GarminDevice/v2">""")
      appendLine("  <Model>")
      appendLine("    <PartNumber>000-00000-00</PartNumber>")
      appendLine("    <SoftwareVersion>100</SoftwareVersion>")
      appendLine("    <Description>Simulated Watch</Description>")
      appendLine("  </Model>")
      appendLine("  <Id>1000000001</Id>")
      appendLine("  <MassStorageMode>")
      for (folder in DATA_FOLDERS) {
        appendLine("    <DataType>")
        appendLine("      <Name>${folder.name}</Name>")
        appendLine("      <File>")
        appendLine("        <Location>")
        appendLine("          <Path>${folder.path}</Path>")
        appendLine("          <FileExtension>${folder.extension}</FileExtension>")
        appendLine("        </Location>")
        appendLine("        <TransferDirection>${folder.direction}</TransferDirection>")
        appendLine("      </File>")
        appendLine("    </DataType>")
      }
      appendLine("  </MassStorageMode>")
      appendLine("</Device>")
    }

    /** A 14-byte FIT-shaped header over seeded bytes: shaped like a recording, holding nobody's. */
    private fun fitLike(size: Int, random: Random): ByteArray {
      val bytes = random.nextBytes(size)
      val header = byteArrayOf(14, 0x20, 0x54, 0x08) + le32(size - 16) + ".FIT".toByteArray() + byteArrayOf(0, 0)
      header.copyInto(bytes, 0, 0, minOf(header.size, size))
      return bytes
    }

    private fun le32(value: Int): ByteArray =
      byteArrayOf(value.toByte(), (value shr 8).toByte(), (value shr 16).toByte(), (value shr 24).toByte())
  }
}
