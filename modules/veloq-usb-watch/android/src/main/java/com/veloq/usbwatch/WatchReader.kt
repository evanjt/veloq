package com.veloq.usbwatch

import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.io.IOException

/**
 * Reads a watch over a [WatchLink]: lists folders and copies files, and sends nothing else.
 *
 * A timeout, short write, wrong transaction id or broken framing is a stall and ends all traffic,
 * with no retry and no close. A complete reply with an error code fails that request only.
 */
class WatchReader(private val link: WatchLink) {
  /** Why all traffic ended, or null while the session is whole. */
  var stalled: String? = null
    private set

  private var claimed = false
  private var busy = false
  private var sessionOpen = false
  private var transaction = 0
  private var storage = 0
  private var root: Map<Int, String>? = null
  private val folderNames = HashMap<Int, Map<Int, String>>()

  /** The watch's serial number from its device info, once opened. */
  var serial: String? = null
    private set

  private val inbox = ByteArray(RECEIVE_CHUNK)
  private var inboxAt = 0
  private var inboxEnd = 0
  private var emptyReads = 0

  private class Stall(val reason: String) : Exception(reason)

  private class Stop(val result: WatchResult<Nothing>) : Exception()

  private class Reply(val result: Int, val dataLength: Long)

  private class Entry(val handle: Int, val name: String, val size: Long, val isFolder: Boolean)

  fun open(): WatchResult<Unit> {
    if (sessionOpen) return WatchResult.Done(Unit)
    if (busy) return WatchResult.Busy
    return guarded {
      if (!claimed) {
        if (!link.claim()) {
          if (!link.reconfigure() || !link.claim()) {
            busy = true
            return@guarded WatchResult.Busy
          }
        }
        claimed = true
      }
      val infoBytes = ByteArrayOutputStream()
      val info = transact(OP_GET_DEVICE_INFO, intArrayOf(), MAX_REPLY) { chunk, from, count -> infoBytes.write(chunk, from, count) }
      if (info.result != RESULT_OK) throw Refused("the watch refused its device info")
      serial = parseSerial(infoBytes.toByteArray())
      val opened = transact(OP_OPEN_SESSION, intArrayOf(1), MAX_REPLY, null)
      if (opened.result != RESULT_OK) throw Refused("the watch refused the session", opened.result)
      sessionOpen = true
      transaction = 0
      val storages = u32List(memory(OP_GET_STORAGE_IDS, intArrayOf()))
      storage = storages.firstOrNull() ?: throw Stop(WatchResult.Failed("the watch has no storage"))
      WatchResult.Done(Unit)
    }
  }

  /** The folders the watch's own manifest declares, from `GARMIN/GarminDevice.xml`. */
  fun folders(): WatchResult<List<DataFolder>> =
    guarded {
      needOpen()
      val garmin = resolve("GARMIN")
      val manifest = entries(garmin).firstOrNull { it.name == "GarminDevice.xml" && !it.isFolder } ?: throw Stop(WatchResult.Failed("the watch has no manifest"))
      val text = memoryFile(manifest).toString(Charsets.UTF_8)
      WatchResult.Done(parseFolders(text))
    }

  /** The files in one folder, by path under the storage root. A listing that cannot be read is never an empty folder. */
  fun list(path: String): WatchResult<List<WatchFile>> =
    guarded {
      needOpen()
      val folder = resolve(path)
      val modified = modifiedDates(folder)
      val files = entries(folder).filter { !it.isFolder }.map { WatchFile(it.handle, it.name, it.size, modified[it.handle] ?: "") }
      WatchResult.Done(files)
    }

  /** Copies to `<name>.part` in [staging], checks the reply against the listed size, syncs, then renames. */
  fun copy(file: WatchFile, staging: File): WatchResult<File> =
    guarded {
      needOpen()
      if (!safeName(file.name)) throw Stop(WatchResult.Failed("the watch named a file ${file.name}"))
      val part = File(staging, file.name + PART)
      val finished = File(staging, file.name)
      var out: FileOutputStream? = null
      var diskError: IOException? = null
      var renamed = false
      try {
        val reply =
          transact(OP_GET_OBJECT, intArrayOf(file.handle), file.size + SIZE_SLACK) { chunk, from, count ->
            if (diskError == null) {
              try {
                val stream = out ?: FileOutputStream(part).also { out = it }
                stream.write(chunk, from, count)
              } catch (e: IOException) {
                diskError = e
              }
            }
          }
        if (reply.result != RESULT_OK) throw Stop(WatchResult.Failed("the watch answered ${"0x%04x".format(reply.result)}", reply.result))
        if (reply.dataLength != file.size) throw Stop(WatchResult.Failed("the file is ${reply.dataLength} bytes, listed as ${file.size}"))
        diskError?.let { throw Stop(WatchResult.Failed("the file could not be written: ${it.message}")) }
        try {
          val stream = out ?: FileOutputStream(part).also { out = it }
          stream.flush()
          stream.fd.sync()
          stream.close()
          out = null
        } catch (e: IOException) {
          throw Stop(WatchResult.Failed("the file could not be written: ${e.message}"))
        }
        if (!part.renameTo(finished)) throw Stop(WatchResult.Failed("the file could not be finished"))
        renamed = true
        WatchResult.Done(finished)
      } finally {
        try {
          out?.close()
        } catch (_: IOException) {
        }
        if (!renamed) part.delete()
      }
    }

  /** Closes the session when the traffic is whole, and always lets go of the interface. */
  fun finish() {
    if (stalled == null && sessionOpen) {
      try {
        transact(OP_CLOSE_SESSION, intArrayOf(), MAX_REPLY, null)
      } catch (stall: Stall) {
        end(stall.reason)
      } catch (_: IOException) {
        end("the connection failed")
      }
    }
    sessionOpen = false
    link.release()
    link.close()
  }

  private class Refused(val reason: String, val resultCode: Int? = null) : Exception(reason)

  private fun <T> guarded(block: () -> WatchResult<T>): WatchResult<T> =
    try {
      stalled?.let { throw Stall(it) }
      block()
    } catch (stall: Stall) {
      end(stall.reason)
      WatchResult.Stalled(stalled ?: stall.reason)
    } catch (stop: Stop) {
      stop.result
    } catch (refused: Refused) {
      // Nothing more is sent after a refused session, so it ends traffic like a stall.
      end(refused.reason)
      WatchResult.Failed(refused.reason, refused.resultCode)
    } catch (_: IOException) {
      end("the connection failed")
      WatchResult.Stalled("the connection failed")
    } catch (_: SecurityException) {
      end("the connection failed")
      WatchResult.Stalled("the connection failed")
    }

  private fun end(reason: String) {
    if (stalled == null) stalled = reason
  }

  private fun needOpen() {
    if (!sessionOpen) throw Stop(WatchResult.Failed("the watch is not open"))
  }

  private fun safeName(name: String): Boolean =
    name.isNotEmpty() &&
      name != "." &&
      name != ".." &&
      !name.endsWith(PART) &&
      name.none { it == '/' || it == '\\' || it == '\u0000' }

  /** Walks a path from the storage root, one folder listing a level. */
  private fun resolve(path: String): Int {
    var handle = 0
    var names = rootNames()
    for ((index, part) in path.split('/').withIndex()) {
      if (index > 0) names = folderNames.getOrPut(handle) { propertyStrings(handle, 1) }
      handle = names.entries.firstOrNull { it.value == part }?.key ?: throw Stop(WatchResult.Failed("the watch has no folder $part"))
    }
    return handle
  }

  private fun rootNames(): Map<Int, String> =
    root
      ?: u32List(memory(OP_GET_OBJECT_HANDLES, intArrayOf(storage, 0, ROOT_FOLDER)))
        .associateWith { propertyStrings(it, 0).values.singleOrNull() ?: throw Stall("unreadable reply") }
        .also { root = it }

  private fun entries(folder: Int): List<Entry> {
    val names = propertyStrings(folder, 1)
    val sizes = propertyNumbers(folder, PROP_OBJECT_SIZE, TYPE_UINT64)
    val formats = propertyNumbers(folder, PROP_OBJECT_FORMAT, TYPE_UINT16)
    return names.map { (handle, name) ->
      val size = sizes[handle] ?: throw Stop(WatchResult.Failed("the listing is incomplete"))
      val format = formats[handle] ?: throw Stop(WatchResult.Failed("the listing is incomplete"))
      Entry(handle, name, size, format == FORMAT_FOLDER.toLong())
    }
  }

  /** The modified stamps as the watch writes them. A watch that will not give them leaves them blank, and the file still lists. */
  private fun modifiedDates(folder: Int): Map<Int, String> =
    try {
      propertyStrings(folder, 1, PROP_DATE_MODIFIED)
    } catch (_: Stop) {
      emptyMap()
    }

  /** The serial is the last string of the device info dataset, after five arrays and three strings. */
  private fun parseSerial(data: ByteArray): String? =
    try {
      val cursor = Cursor(data)
      cursor.u16()
      cursor.u32()
      cursor.u16()
      cursor.string()
      cursor.u16()
      repeat(5) { cursor.skipU16s() }
      cursor.string()
      cursor.string()
      cursor.string()
      cursor.string().takeIf { it.isNotEmpty() }
    } catch (_: Stall) {
      null
    }

  private fun propertyStrings(handle: Int, depth: Int, property: Int = PROP_OBJECT_FILE_NAME): Map<Int, String> {
    val cursor = propertyList(handle, property, depth)
    val out = LinkedHashMap<Int, String>()
    repeat(cursor.u32()) {
      val item = cursor.u32()
      cursor.expectProperty(property, TYPE_STRING)
      out[item] = cursor.string()
    }
    cursor.expectEnd()
    return out
  }

  private fun propertyNumbers(handle: Int, property: Int, type: Int): Map<Int, Long> {
    val cursor = propertyList(handle, property, 1)
    val out = LinkedHashMap<Int, Long>()
    repeat(cursor.u32()) {
      val item = cursor.u32()
      cursor.expectProperty(property, type)
      out[item] = if (type == TYPE_UINT64) cursor.u64() else cursor.u16().toLong()
    }
    cursor.expectEnd()
    return out
  }

  private fun propertyList(handle: Int, property: Int, depth: Int): Cursor {
    val out = ByteArrayOutputStream()
    val reply = transact(OP_GET_OBJECT_PROP_LIST, intArrayOf(handle, 0, property, 0, depth), MAX_REPLY) { chunk, from, count -> out.write(chunk, from, count) }
    if (reply.result == RESULT_NOT_SUPPORTED) throw Stop(WatchResult.Unsupported)
    if (reply.result != RESULT_OK) throw Stop(WatchResult.Failed("the watch refused a folder listing", reply.result))
    return Cursor(out.toByteArray())
  }

  private fun memory(operation: Int, params: IntArray): ByteArray {
    val out = ByteArrayOutputStream()
    val reply = transact(operation, params, MAX_REPLY) { chunk, from, count -> out.write(chunk, from, count) }
    if (reply.result != RESULT_OK) throw Stop(WatchResult.Failed("the watch answered ${"0x%04x".format(reply.result)}", reply.result))
    return out.toByteArray()
  }

  private fun memoryFile(entry: Entry): ByteArray {
    if (entry.size > MAX_MANIFEST) throw Stop(WatchResult.Failed("the manifest is too large"))
    val out = ByteArrayOutputStream()
    val reply = transact(OP_GET_OBJECT, intArrayOf(entry.handle), entry.size + SIZE_SLACK) { chunk, from, count -> out.write(chunk, from, count) }
    if (reply.result != RESULT_OK) throw Stop(WatchResult.Failed("the watch refused the manifest", reply.result))
    if (reply.dataLength != entry.size) throw Stop(WatchResult.Failed("the manifest is not the size listed"))
    return out.toByteArray()
  }

  private fun u32List(data: ByteArray): List<Int> {
    val cursor = Cursor(data)
    val list = List(cursor.u32()) { cursor.u32() }
    cursor.expectEnd()
    return list
  }

  private fun parseFolders(text: String): List<DataFolder> =
    Regex("<DataType>(.*?)</DataType>", RegexOption.DOT_MATCHES_ALL).findAll(text).mapNotNull { block ->
      fun tag(name: String) = Regex("<$name>\\s*([^<]*?)\\s*</$name>").find(block.groupValues[1])?.groupValues?.get(1)
      val path = tag("Path") ?: return@mapNotNull null
      DataFolder(tag("Name") ?: "", path, tag("FileExtension") ?: "", tag("TransferDirection") ?: "")
    }.toList()

  /**
   * One request and its reply. Data goes to [onData] as it arrives, never past [limit], and the
   * reply is read to its end so the next request starts on a clean wire.
   */
  private fun transact(operation: Int, params: IntArray, limit: Long, onData: ((ByteArray, Int, Int) -> Unit)?): Reply {
    val id = if (sessionOpen && operation != OP_OPEN_SESSION) ++transaction else 0
    val request = outgoing(operation, id, params)
    if (link.send(request, request.size, WRITE_TIMEOUT_MS) != request.size) throw Stall("the write failed")

    var dataLength = 0L
    var sawData = false
    while (true) {
      val head = ByteArray(HEADER)
      take(head, 0, HEADER)
      val length = u32(head, 0).toLong() and 0xFFFFFFFFL
      val type = u16(head, 4)
      val code = u16(head, 6)
      if (u32(head, 8) != id) throw Stall("another transaction id")
      if (length < HEADER) throw Stall("broken framing")
      val payload = length - HEADER
      when (type) {
        TYPE_DATA -> {
          if (sawData || code != operation) throw Stall("broken framing")
          if (payload > limit) throw Stall("a reply larger than its listing")
          sawData = true
          dataLength = payload
          var left = payload
          while (left > 0) {
            if (inboxAt == inboxEnd) fill()
            val count = minOf(left, (inboxEnd - inboxAt).toLong()).toInt()
            onData?.invoke(inbox, inboxAt, count)
            inboxAt += count
            left -= count
          }
        }
        TYPE_RESPONSE -> {
          if (payload > MAX_RESPONSE_PARAMS) throw Stall("broken framing")
          take(ByteArray(payload.toInt()), 0, payload.toInt())
          if (inboxAt != inboxEnd) throw Stall("bytes past the end of a reply")
          return Reply(code, dataLength)
        }
        else -> throw Stall("broken framing")
      }
    }
  }

  private fun take(into: ByteArray, from: Int, count: Int) {
    var done = 0
    while (done < count) {
      if (inboxAt == inboxEnd) fill()
      val chunk = minOf(count - done, inboxEnd - inboxAt)
      inbox.copyInto(into, from + done, inboxAt, inboxAt + chunk)
      inboxAt += chunk
      done += chunk
    }
  }

  private fun fill() {
    val count = link.receive(inbox, inbox.size, READ_TIMEOUT_MS)
    if (count < 0) throw Stall("the watch stopped answering")
    if (count == 0 && ++emptyReads > MAX_EMPTY_READS) throw Stall("the watch stopped answering")
    if (count > 0) emptyReads = 0
    inboxAt = 0
    inboxEnd = count
  }

  /** The gate every request passes: 12 to 32 bytes, a command container, one of the eight reads. */
  private fun outgoing(operation: Int, id: Int, params: IntArray): ByteArray {
    val bytes = ByteArray(HEADER + params.size * 4)
    put32(bytes, 0, bytes.size)
    put16(bytes, 4, TYPE_COMMAND)
    put16(bytes, 6, operation)
    put32(bytes, 8, id)
    params.forEachIndexed { at, value -> put32(bytes, HEADER + at * 4, value) }
    check(bytes.size in HEADER..MAX_COMMAND && u16(bytes, 4) == TYPE_COMMAND && u16(bytes, 6) in READS) { "not one of the eight reads" }
    return bytes
  }

  private class Cursor(private val bytes: ByteArray) {
    private var at = 0

    private fun need(count: Int) {
      if (count < 0 || bytes.size - at < count) throw Stall("unreadable reply")
    }

    fun u16(): Int {
      need(2)
      return (u16(bytes, at)).also { at += 2 }
    }

    fun u32(): Int {
      need(4)
      return u32(bytes, at).also { at += 4 }
    }

    fun skipU16s() {
      val count = u32()
      need(count * 2)
      at += count * 2
    }

    fun u64(): Long = (u32().toLong() and 0xFFFFFFFFL) or (u32().toLong() shl 32)

    fun expectProperty(property: Int, type: Int) {
      if (u16() != property || u16() != type) throw Stall("unreadable reply")
    }

    /** A length counting its terminator, then UTF-16 units. */
    fun string(): String {
      need(1)
      val units = bytes[at++].toInt() and 0xFF
      if (units == 0) return ""
      need(units * 2)
      val text = CharArray(units - 1) { (u16(bytes, at + it * 2)).toChar() }
      at += units * 2
      return String(text)
    }

    fun expectEnd() {
      if (at != bytes.size) throw Stall("unreadable reply")
    }
  }

  private companion object {
    // The eight reads. Nothing else is ever sent.
    const val OP_GET_DEVICE_INFO = 0x1001
    const val OP_OPEN_SESSION = 0x1002
    const val OP_CLOSE_SESSION = 0x1003
    const val OP_GET_STORAGE_IDS = 0x1004
    const val OP_GET_OBJECT_HANDLES = 0x1007
    const val OP_GET_OBJECT_INFO = 0x1008
    const val OP_GET_OBJECT = 0x1009
    const val OP_GET_OBJECT_PROP_LIST = 0x9805
    val READS = setOf(OP_GET_DEVICE_INFO, OP_OPEN_SESSION, OP_CLOSE_SESSION, OP_GET_STORAGE_IDS, OP_GET_OBJECT_HANDLES, OP_GET_OBJECT_INFO, OP_GET_OBJECT, OP_GET_OBJECT_PROP_LIST)

    /** The root folder, in the third parameter of the folder list alone. */
    const val ROOT_FOLDER = 0xFFFFFFFF.toInt()

    const val RESULT_OK = 0x2001
    const val RESULT_NOT_SUPPORTED = 0x2005

    const val PROP_OBJECT_FORMAT = 0xDC02
    const val PROP_OBJECT_SIZE = 0xDC04
    const val PROP_OBJECT_FILE_NAME = 0xDC07
    const val PROP_DATE_MODIFIED = 0xDC09
    const val TYPE_UINT16 = 0x0004
    const val TYPE_UINT64 = 0x0008
    const val TYPE_STRING = 0xFFFF
    const val FORMAT_FOLDER = 0x3001

    const val TYPE_COMMAND = 1
    const val TYPE_DATA = 2
    const val TYPE_RESPONSE = 3
    const val HEADER = 12
    const val MAX_COMMAND = 32
    const val MAX_RESPONSE_PARAMS = 20

    const val PART = ".part"
    const val RECEIVE_CHUNK = 16_384
    const val READ_TIMEOUT_MS = 30_000
    const val WRITE_TIMEOUT_MS = 5_000
    const val MAX_EMPTY_READS = 2
    const val MAX_REPLY = 16L * 1024 * 1024
    const val MAX_MANIFEST = 1L * 1024 * 1024
    const val SIZE_SLACK = 64L * 1024

    private fun u16(bytes: ByteArray, at: Int): Int = (bytes[at].toInt() and 0xFF) or ((bytes[at + 1].toInt() and 0xFF) shl 8)

    private fun u32(bytes: ByteArray, at: Int): Int = u16(bytes, at) or (u16(bytes, at + 2) shl 16)

    private fun put16(bytes: ByteArray, at: Int, value: Int) {
      bytes[at] = value.toByte()
      bytes[at + 1] = (value shr 8).toByte()
    }

    private fun put32(bytes: ByteArray, at: Int, value: Int) {
      put16(bytes, at, value)
      put16(bytes, at + 2, value shr 16)
    }
  }
}
