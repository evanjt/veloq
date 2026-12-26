package com.veloq.usbwatch

import com.veloq.usbwatch.SimulatedWire.Companion.DATA
import com.veloq.usbwatch.SimulatedWire.Companion.RESPONSE
import com.veloq.usbwatch.SimulatedWire.Companion.u16At
import com.veloq.usbwatch.SimulatedWire.Companion.u32At
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

/**
 * Scenario: a client talks to the simulated watch. A correct read session lists the folders the
 * manifest declares and copies files; a planted write, an unknown command, a request out of turn
 * or traffic after a fault is sent instead.
 *
 * Expected behaviour: the correct session passes with every byte intact under every fault the
 * real watch showed, and each planted request fails the test at the call that sent it.
 */
class SimulatedWatchTest {
  @Test
  fun a_correct_read_session_passes_and_copies_every_byte() {
    val watch = SimulatedWatch()
    val result = Host(watch.connect()).readSession()

    watch.assertClean()
    assertNull(result.stopped)
    assertEquals(watch.tree.manifest, result.manifest)
    val sent = SimulatedTree.DATA_FOLDERS.filter { it.direction == "OutputFromUnit" }.map { it.path }
    assertEquals(sent, result.outputFolders)
    val newest = watch.tree.files("GARMIN/Activity").sortedByDescending { it.name }.take(COPIES)
    assertEquals(newest.map { it.name }, result.copied.keys.toList())
    newest.forEach { assertArrayEquals(it.name, it.content, result.copied[it.name]) }
  }

  @Test
  fun a_reply_split_anywhere_still_joins_whole() {
    val splits = (1..13).map { ReplySplit.Chunks(it) } + (1L..20L).map { ReplySplit.Seeded(it) }
    for (split in splits) {
      val watch = SimulatedWatch(split = split)
      val result = Host(watch.connect()).readSession()
      watch.assertClean()
      assertNull("$split", result.stopped)
      assertEquals("$split", watch.tree.manifest, result.manifest)
      result.copied.forEach { (name, bytes) -> assertArrayEquals("$split $name", watch.tree.at("GARMIN/Activity/$name").content, bytes) }
    }
  }

  @Test
  fun every_write_and_every_command_outside_the_eight_is_refused() {
    val planted: List<Pair<String, (Opened) -> ByteArray>> =
      listOf(
        "delete" to { o -> o.command(0x100B, o.file, 0) },
        "send object info" to { o -> o.command(0x100C, o.storage, o.folder) },
        "send object" to { o -> o.command(0x100D) },
        "move" to { o -> o.command(0x1019, o.file, o.storage, o.folder) },
        "copy" to { o -> o.command(0x101A, o.file, o.storage, o.folder) },
        "reset" to { o -> o.command(0x1010) },
        "format" to { o -> o.command(0x100F, o.storage) },
        "set a property" to { o -> o.command(0x9804, o.file, SimulatedWatch.OBJECT_FILE_NAME) },
        "a ninth command" to { o -> o.command(0x1005, o.storage) },
        "a vendor command" to { o -> o.command(0x9101, o.file) },
        "outgoing file data" to { o -> SimulatedWire.container(DATA, 0x100D, o.transaction, ByteArray(8)) },
        "a container past 32 bytes" to { o -> o.command(0x1007, o.storage, 0, -1, 0, 0, 0) },
        "a length field that lies" to { o -> o.command(0x1004).also { it[0] = 16 } },
        "a skipped transaction id" to { o -> SimulatedWire.command(0x1004, o.transaction + 1) },
        "everything as a handle" to { o -> o.command(0x1009, -1) },
        "a listing of every level" to { o -> o.command(0x9805, o.folder, 0, SimulatedWatch.OBJECT_FILE_NAME, 0, -1) },
        "a listing of every property" to { o -> o.command(0x9805, o.folder, 0, -1, 0, 1) },
        "a handle it never gave" to { o -> o.command(0x1009, o.unlisted) },
        "a storage it never gave" to { o -> o.command(0x1007, o.storage + 1, 0, -1) },
        "a second OpenSession" to { o -> o.command(0x1002, 2) },
      )
    for ((label, bytes) in planted) {
      val opened = Opened.start()
      val command = bytes(opened)
      assertRefused(label, opened.watch) { opened.connection.bulkTransferOut(command, command.size, WRITE_TIMEOUT) }
    }
  }

  @Test
  fun every_control_transfer_is_refused() {
    val requests = listOf("cancel" to (0x21 to 0x64), "device reset" to (0x21 to 0x66), "clear halt" to (0x02 to 0x01), "vendor" to (0x40 to 0x01))
    for ((label, request) in requests) {
      val opened = Opened.start()
      assertRefused(label, opened.watch) {
        opened.connection.controlTransfer(request.first, request.second, 0, 0, ByteArray(6), 6, WRITE_TIMEOUT)
      }
    }
  }

  @Test
  fun a_command_after_a_fault_is_refused_even_a_close() {
    val faults =
      listOf(
        SimulatedFault.SilenceAt(40),
        SimulatedFault.WriteFailsAt(3),
        SimulatedFault.VanishAt(300),
        SimulatedFault.WrongTransactionAt(4),
        SimulatedFault.BrokenFramingAt(4),
        SimulatedFault.RefuseOpen,
      )
    for (fault in faults) {
      for (next in listOf(0x1004, 0x1003)) {
        val watch = SimulatedWatch(faults = listOf(fault))
        val connection = watch.connect()
        val host = Host(connection)
        val result = host.readSession()
        assertNotNull("$fault", result.stopped)
        assertNotNull("$fault", watch.fault)
        watch.assertClean()
        assertRefused("0x%04x after $fault".format(next), watch) { host.send(next) }
      }
    }
  }

  @Test
  fun releasing_and_closing_after_a_fault_stay_allowed() {
    val watch = SimulatedWatch(faults = listOf(SimulatedFault.SilenceAt(40)))
    val connection = watch.connect()
    assertNotNull(Host(connection).readSession().stopped)
    connection.releaseInterface()
    connection.close()
    watch.assertClean()
  }

  @Test
  fun a_second_request_before_the_reply_is_finished_is_refused() {
    val watch = SimulatedWatch(split = ReplySplit.Chunks(8))
    val connection = watch.connect()
    assertTrue(connection.claimInterface(false))
    val host = Host(connection)
    host.send(0x1001)
    assertEquals(8, connection.bulkTransferIn(ByteArray(512), 512, READ_TIMEOUT))
    assertRefused("a second request", watch) { host.send(0x1002, 1) }
  }

  @Test
  fun a_read_with_nothing_owed_or_no_timeout_is_refused() {
    val idle = Opened.start()
    assertRefused("a read with nothing owed", idle.watch) { idle.connection.bulkTransferIn(ByteArray(512), 512, READ_TIMEOUT) }

    val waiting = Opened.start()
    val command = waiting.command(0x1004)
    waiting.connection.bulkTransferOut(command, command.size, WRITE_TIMEOUT)
    assertRefused("a read with no timeout", waiting.watch) { waiting.connection.bulkTransferIn(ByteArray(512), 512, 0) }
  }

  @Test
  fun a_forced_claim_or_a_configuration_out_of_turn_is_refused() {
    SimulatedWatch().let { watch -> assertRefused("a forced claim", watch) { watch.connect().claimInterface(true) } }
    SimulatedWatch().let { watch -> assertRefused("a configuration first", watch) { watch.connect().setConfiguration() } }
    SimulatedWatch().let { watch ->
      val connection = watch.connect()
      assertTrue(connection.claimInterface(false))
      assertRefused("a configuration after a claim that held", watch) { connection.setConfiguration() }
    }
  }

  @Test
  fun a_first_claim_that_fails_recovers_with_one_configuration_and_one_more_claim() {
    val watch = SimulatedWatch(faults = listOf(SimulatedFault.FirstClaimFails))
    val result = Host(watch.connect()).readSession()
    watch.assertClean()
    assertNull(result.stopped)
    assertEquals(COPIES, result.copied.size)

    val twice = SimulatedWatch(faults = listOf(SimulatedFault.FirstClaimFails))
    val connection = twice.connect()
    assertFalse(connection.claimInterface(false))
    assertRefused("a second claim with no configuration", twice) { connection.claimInterface(false) }
  }

  @Test
  fun the_getting_ready_phase_and_a_drive_mode_watch_are_never_claimed() {
    val preparing = SimulatedWatch(gettingReadyFirst = true)
    assertEquals(listOf(255, 0), preparing.attachments.map { it.interfaces.single().interfaceProtocol })
    assertRefused("a claim while getting ready", preparing) { preparing.connect(preparing.attachments.first()).claimInterface(false) }

    val drive = SimulatedWatch(descriptor = SimulatedDescriptor.driveMode())
    assertRefused("a claim in drive mode", drive) { drive.connect().claimInterface(false) }

    val unnamed = SimulatedWatch(descriptor = SimulatedDescriptor.ready(interfaceName = null))
    assertNull(Host(unnamed.connect()).readSession().stopped)
    unnamed.assertClean()
  }

  @Test
  fun a_second_session_in_one_plug_in_is_refused_and_ends_traffic() {
    val watch = SimulatedWatch()
    val first = Opened.start(watch)
    first.connection.close()

    val second = watch.connect()
    val host = Host(second)
    val result = host.readSession()
    assertEquals("the session was refused", result.stopped)
    watch.assertClean()
    assertRefused("a command after the refusal", watch) { host.send(0x1001) }
  }

  @Test
  fun a_refused_folder_list_is_an_answer_and_the_session_closes_cleanly() {
    val watch = SimulatedWatch(faults = listOf(SimulatedFault.RefuseFolderList))
    val result = Host(watch.connect()).readSession()
    watch.assertClean()
    assertNull(result.stopped)
    assertTrue(result.unsupported)
    assertNull(watch.fault)
  }

  @Test
  fun every_seeded_fault_leaves_a_host_that_stops_at_once_clean_and_one_more_command_refused() {
    val dry = SimulatedWatch()
    val clean = Host(dry.connect()).readSession()
    dry.assertClean()
    val files = clean.copied.keys.toList()
    val seeds = System.getenv("VELOQ_WATCH_SEED")?.let { listOf(it.toLong()) } ?: (0L until 400L).toList()

    for (seed in seeds) {
      val fault = SimulatedWatch.seededFault(seed, dry.traffic, files)
      val watch = SimulatedWatch(faults = listOf(fault), split = ReplySplit.Seeded(seed))
      val host = Host(watch.connect())
      val result = host.readSession()
      val where = "seed=$seed fault=$fault"
      try {
        watch.assertClean()
      } catch (violation: WatchViolation) {
        fail("$where: ${violation.message}")
      }
      result.copied.forEach { (name, bytes) -> assertArrayEquals("$where $name", watch.tree.at("GARMIN/Activity/$name").content, bytes) }

      if (watch.fault != null) {
        assertNotNull("$where: the host saw the fault", result.stopped)
        assertRefused(where, watch) { host.send(0x1003) }
        continue
      }
      when (fault) {
        is SimulatedFault.ChangedSize -> assertEquals(where, listOf(fault.name), result.failed)
        is SimulatedFault.RefuseFile -> assertEquals(where, listOf(fault.name), result.failed)
        SimulatedFault.RefuseFolderList -> assertTrue(where, result.unsupported)
        else -> assertEquals(where, files, result.copied.keys.toList())
      }
      assertNull(where, result.stopped)
    }
  }

  private fun assertRefused(label: String, watch: SimulatedWatch, call: () -> Unit) {
    val before = watch.violations.size
    try {
      call()
    } catch (refused: WatchViolation) {
      assertEquals(label, before + 1, watch.violations.size)
      return
    }
    fail("$label was not refused")
  }

  /** A session opened and the root listed, ready for one planted request. */
  private class Opened(val watch: SimulatedWatch, val connection: SimulatedConnection, val host: Host) {
    val storage: Int = watch.tree.storageId
    val folder: Int = watch.tree.at("GARMIN").handle
    val file: Int = watch.tree.at("GARMIN/GarminDevice.xml").handle
    val unlisted: Int = watch.tree.files("GARMIN/Activity").first().handle
    val transaction: Int
      get() = host.transaction + 1

    fun command(code: Int, vararg params: Int): ByteArray = SimulatedWire.command(code, transaction, *params)

    companion object {
      fun start(watch: SimulatedWatch = SimulatedWatch()): Opened {
        val connection = watch.connect()
        val host = Host(connection)
        host.claim()
        check(host.request(0x1002, 1).code == SimulatedWatch.OK)
        host.request(0x1004)
        host.request(0x1007, watch.tree.storageId, 0, -1)
        host.request(0x9805, watch.tree.at("GARMIN").handle, 0, SimulatedWatch.OBJECT_FILE_NAME, 0, 1)
        return Opened(watch, connection, host)
      }
    }
  }

  private class Stopped(reason: String) : Exception(reason)

  class Reply(val code: Int, val data: ByteArray?)

  class SessionResult(
    val stopped: String?,
    val manifest: String?,
    val outputFolders: List<String>,
    val copied: Map<String, ByteArray>,
    val failed: List<String>,
    val unsupported: Boolean,
  )

  /** A correct session at the byte level, written for these tests; it stops at the first failed transfer. */
  private class Host(private val connection: SimulatedConnection) {
    var transaction = 0
      private set
    private var open = false

    fun claim() {
      if (connection.claimInterface(false)) return
      connection.setConfiguration()
      if (!connection.claimInterface(false)) throw Stopped("the watch is busy")
    }

    fun send(code: Int, vararg params: Int) {
      val tx = if (open) ++transaction else 0
      val command = SimulatedWire.command(code, tx, *params)
      if (connection.bulkTransferOut(command, command.size, WRITE_TIMEOUT) != command.size) throw Stopped("the write failed")
    }

    fun request(code: Int, vararg params: Int): Reply {
      send(code, *params)
      val tx = if (open) transaction else 0
      var data: ByteArray? = null
      while (true) {
        val container = readContainer(tx)
        when (u16At(container, 4)) {
          DATA -> data = container.copyOfRange(12, container.size)
          RESPONSE -> {
            val reply = Reply(u16At(container, 6), data)
            if (code == 0x1002 && reply.code == SimulatedWatch.OK) open = true
            return reply
          }
        }
      }
    }

    private fun readContainer(tx: Int): ByteArray {
      val buffer = ByteArray(16_384)
      var have = ByteArray(0)
      var length = 12
      while (have.size < length) {
        val count = connection.bulkTransferIn(buffer, minOf(buffer.size, length - have.size), READ_TIMEOUT)
        if (count < 0) throw Stopped("the watch stopped answering")
        have += buffer.copyOf(count)
        if (have.size >= 12 && length == 12) {
          val type = u16At(have, 4)
          if (type != DATA && type != RESPONSE) throw Stopped("broken framing")
          if (u32At(have, 8) != tx) throw Stopped("another transaction id")
          length = u32At(have, 0)
          if (length < 12) throw Stopped("broken framing")
        }
      }
      return have
    }

    fun readSession(): SessionResult {
      var manifest: String? = null
      val folders = mutableListOf<String>()
      val copied = LinkedHashMap<String, ByteArray>()
      val failed = mutableListOf<String>()
      var unsupported = false
      val stopped =
        try {
          claim()
          request(0x1001)
          if (request(0x1002, 1).code != SimulatedWatch.OK) throw Stopped("the session was refused")
          val storage = u32s(request(0x1004).data!!).single()
          val roots = u32s(request(0x1007, storage, 0, -1).data!!)
          val garmin = roots.single { names(it, depth = 0)?.values?.single() == "GARMIN" }
          val inGarmin = names(garmin, depth = 1)
          if (inGarmin == null) {
            unsupported = true
          } else {
            val manifestHandle = inGarmin.entries.single { it.value == "GarminDevice.xml" }.key
            manifest = copy(manifestHandle)?.toString(Charsets.UTF_8) ?: throw Stopped("no manifest")
            folders += outputFolders(manifest)
            val activities = names(inGarmin.entries.single { it.value == "Activity" }.key, depth = 1)
            if (activities == null) {
              unsupported = true
            } else {
              for ((handle, name) in activities.entries.sortedByDescending { it.value }.take(COPIES)) {
                val bytes = copy(handle)
                if (bytes == null) failed += name else copied[name] = bytes
              }
            }
          }
          request(0x1003)
          null
        } catch (stop: Stopped) {
          stop.message
        }
      return SessionResult(stopped, manifest, folders, copied, failed, unsupported)
    }

    /** Names by handle, or null when the watch refuses to list. */
    private fun names(handle: Int, depth: Int): Map<Int, String>? {
      val reply = request(0x9805, handle, 0, SimulatedWatch.OBJECT_FILE_NAME, 0, depth)
      if (reply.code != SimulatedWatch.OK) return null
      val data = reply.data!!
      val out = LinkedHashMap<Int, String>()
      var at = 4
      repeat(u32At(data, 0)) {
        val item = u32At(data, at)
        val chars = data[at + 8].toInt() and 0xFF
        out[item] = String(CharArray(maxOf(chars - 1, 0)) { u16At(data, at + 9 + it * 2).toChar() })
        at += 9 + chars * 2
      }
      return out
    }

    /** The file's bytes when the reply is complete and matches its listed size, else null. */
    private fun copy(handle: Int): ByteArray? {
      val info = request(0x1008, handle)
      if (info.code != SimulatedWatch.OK) return null
      val size = u32At(info.data!!, 8)
      val file = request(0x1009, handle)
      if (file.code != SimulatedWatch.OK || file.data == null || file.data.size != size) return null
      return file.data
    }

    private fun outputFolders(manifest: String): List<String> =
      Regex("<Path>([^<]+)</Path>\\s*<FileExtension>[^<]*</FileExtension>\\s*</Location>\\s*<TransferDirection>OutputFromUnit<")
        .findAll(manifest)
        .map { it.groupValues[1] }
        .toList()

    private fun u32s(data: ByteArray): List<Int> = List(u32At(data, 0)) { u32At(data, 4 + it * 4) }
  }

  private companion object {
    const val COPIES = 3
    const val READ_TIMEOUT = 30_000
    const val WRITE_TIMEOUT = 5_000
  }
}
