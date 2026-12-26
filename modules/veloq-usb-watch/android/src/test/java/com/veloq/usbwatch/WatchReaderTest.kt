package com.veloq.usbwatch

import java.io.File
import java.nio.file.Files
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

/**
 * Scenario: the real client reads the simulated watch through its link. The simulated watch
 * refuses any byte outside the eight reads, so a clean run proves the client sends nothing else.
 *
 * Expected behaviour: a session lists the manifest's folders and copies whole files. A fault at
 * any byte of any reply ends all traffic or fails one file, and never leaves a wrong finished
 * file or a `.part`. A changed size fails its file only. A refused folder list is not an empty one.
 */
class WatchReaderTest {
  private class SimulatedLink(private val connection: SimulatedConnection) : WatchLink {
    override fun claim() = connection.claimInterface(false)

    override fun reconfigure() = connection.setConfiguration()

    override fun send(buffer: ByteArray, length: Int, timeoutMs: Int) = connection.bulkTransferOut(buffer, length, timeoutMs)

    override fun receive(buffer: ByteArray, length: Int, timeoutMs: Int) = connection.bulkTransferIn(buffer, length, timeoutMs)

    override fun release() {
      connection.releaseInterface()
    }

    override fun close() = connection.close()
  }

  private class Outcome(
    val stalled: String?,
    val opened: WatchResult<Unit>,
    val folders: WatchResult<List<DataFolder>>?,
    val listing: WatchResult<List<WatchFile>>?,
    val copied: Map<String, File>,
    val failed: List<String>,
  )

  private fun staging(): File = Files.createTempDirectory("watch-staging").toFile().also { it.deleteOnExit() }

  /** The one session the app makes: open, read the manifest, list activities, copy each, finish. */
  private fun session(watch: SimulatedWatch, dir: File = staging()): Pair<WatchReader, Outcome> {
    val reader = WatchReader(SimulatedLink(watch.connect()))
    val opened = reader.open()
    var folders: WatchResult<List<DataFolder>>? = null
    var listing: WatchResult<List<WatchFile>>? = null
    val copied = LinkedHashMap<String, File>()
    val failed = mutableListOf<String>()
    if (opened is WatchResult.Done) {
      folders = reader.folders()
      listing = reader.list("GARMIN/Activity")
      if (listing is WatchResult.Done) {
        for (file in listing.value) {
          when (val result = reader.copy(file, dir)) {
            is WatchResult.Done -> copied[file.name] = result.value
            is WatchResult.Failed -> failed += file.name
            else -> break
          }
        }
      }
    }
    reader.finish()
    return reader to Outcome(reader.stalled, opened, folders, listing, copied, failed)
  }

  private fun assertNoPartial(dir: File, watch: SimulatedWatch, where: String) {
    for (file in dir.listFiles().orEmpty()) {
      assertFalse("$where: ${file.name} left behind", file.name.endsWith(".part"))
      assertArrayEquals("$where: ${file.name}", watch.tree.at("GARMIN/Activity/${file.name}").content, file.readBytes())
    }
  }

  @Test
  fun a_clean_session_lists_the_manifests_folders_and_copies_every_file_whole() {
    val watch = SimulatedWatch()
    val dir = staging()
    val (reader, outcome) = session(watch, dir)

    watch.assertClean()
    assertNull(reader.stalled)
    val folders = (outcome.folders as WatchResult.Done).value
    assertEquals(SimulatedTree.DATA_FOLDERS.map { it.path }, folders.map { it.path })
    assertEquals(SimulatedTree.DATA_FOLDERS.map { it.direction }, folders.map { it.direction })
    val listed = (outcome.listing as WatchResult.Done).value
    assertEquals(watch.tree.files("GARMIN/Activity").map { it.name }, listed.map { it.name })
    assertEquals(listed.map { it.name }, outcome.copied.keys.toList())
    outcome.copied.forEach { (name, file) -> assertArrayEquals(name, watch.tree.at("GARMIN/Activity/$name").content, file.readBytes()) }
    assertEquals(listed.size, dir.listFiles()!!.size)
  }

  @Test
  fun a_reply_split_across_reads_joins_whole() {
    val splits = (1..13).map { ReplySplit.Chunks(it) } + (1L..20L).map { ReplySplit.Seeded(it) }
    for (split in splits) {
      val watch = SimulatedWatch(tree = SimulatedTree.generated(activities = 3), split = split)
      val dir = staging()
      val (reader, outcome) = session(watch, dir)
      watch.assertClean()
      assertNull("$split", reader.stalled)
      assertEquals("$split", 3, outcome.copied.size)
      assertNoPartial(dir, watch, "$split")
    }
  }

  @Test
  fun a_file_ending_on_a_packet_boundary_copies_whole() {
    val watch = SimulatedWatch()
    val (_, outcome) = session(watch)
    val boundary = watch.tree.files("GARMIN/Activity")[1]
    assertArrayEquals(boundary.content, outcome.copied.getValue(boundary.name).readBytes())
  }

  @Test
  fun a_fault_at_every_byte_stalls_or_fails_one_file_and_leaves_nothing_wrong() {
    val tree = SimulatedTree.generated(activities = 2)
    val dry = SimulatedWatch(tree = tree)
    session(dry)
    dry.assertClean()
    val traffic = dry.traffic

    val faults =
      (0L until traffic.replyBytes).map { SimulatedFault.SilenceAt(it) } +
        (0L until traffic.wireBytes).map { SimulatedFault.VanishAt(it) } +
        (0 until traffic.writes).map { SimulatedFault.WriteFailsAt(it) } +
        (0 until traffic.commands).flatMap { listOf(SimulatedFault.WrongTransactionAt(it), SimulatedFault.BrokenFramingAt(it)) }
    for (fault in faults) {
      val watch = SimulatedWatch(tree = tree, faults = listOf(fault), split = ReplySplit.Seeded(fault.hashCode().toLong()))
      val dir = staging()
      val (reader, outcome) = session(watch, dir)
      val where = "$fault"
      try {
        watch.assertClean()
      } catch (violation: WatchViolation) {
        fail("$where: ${violation.message}")
      }
      assertNoPartial(dir, watch, where)
      if (watch.fault != null) {
        assertNotNull("$where: the client saw the fault", reader.stalled)
        // Nothing more is sent, not a listing, a copy or a close.
        val before = watch.traffic.writes
        val file = WatchFile(tree.files("GARMIN/Activity").first().handle, "a.FIT", 10)
        assertTrue(reader.list("GARMIN/Activity") is WatchResult.Stalled)
        assertTrue(reader.copy(file, dir) is WatchResult.Stalled)
        reader.finish()
        assertEquals(where, before, watch.traffic.writes)
        watch.assertClean()
      } else {
        assertNull(where, outcome.stalled)
      }
    }
  }

  @Test
  fun a_changed_size_or_a_refused_file_fails_that_file_only_and_the_next_still_copies() {
    val tree = SimulatedTree.generated(activities = 3)
    val names = tree.files("GARMIN/Activity").map { it.name }
    for (fault in listOf(SimulatedFault.ChangedSize(names[1]), SimulatedFault.RefuseFile(names[1]))) {
      val watch = SimulatedWatch(tree = tree, faults = listOf(fault))
      val dir = staging()
      val (reader, outcome) = session(watch, dir)
      watch.assertClean()
      assertNull("$fault", reader.stalled)
      assertEquals("$fault", listOf(names[1]), outcome.failed)
      assertEquals("$fault", listOf(names[0], names[2]), outcome.copied.keys.toList())
      assertNoPartial(dir, watch, "$fault")
      assertFalse(File(dir, names[1]).exists())
    }
  }

  @Test
  fun a_refused_folder_list_is_not_supported_and_never_an_empty_folder() {
    val watch = SimulatedWatch(faults = listOf(SimulatedFault.RefuseFolderList))
    val (reader, outcome) = session(watch)
    watch.assertClean()
    assertNull(reader.stalled)
    assertTrue(outcome.folders.toString(), outcome.folders is WatchResult.Unsupported)
    assertTrue(outcome.listing.toString(), outcome.listing is WatchResult.Unsupported)
  }

  @Test
  fun a_missing_folder_is_a_failure_and_never_an_empty_listing() {
    val watch = SimulatedWatch()
    val reader = WatchReader(SimulatedLink(watch.connect()))
    assertTrue(reader.open() is WatchResult.Done)
    assertTrue(reader.list("GARMIN/Nowhere") is WatchResult.Failed)
    reader.finish()
    watch.assertClean()
  }

  @Test
  fun a_first_claim_that_fails_recovers_with_one_configuration_and_one_more_claim() {
    val watch = SimulatedWatch(faults = listOf(SimulatedFault.FirstClaimFails))
    val (reader, outcome) = session(watch)
    watch.assertClean()
    assertNull(reader.stalled)
    assertTrue(outcome.opened is WatchResult.Done)
    assertTrue(outcome.copied.isNotEmpty())
  }

  @Test
  fun a_watch_another_app_holds_is_busy_after_one_configuration_and_sends_nothing() {
    val calls = mutableListOf<String>()
    val link =
      object : WatchLink {
        override fun claim(): Boolean = false.also { calls += "claim" }

        override fun reconfigure(): Boolean = true.also { calls += "reconfigure" }

        override fun send(buffer: ByteArray, length: Int, timeoutMs: Int): Int = fail("sent on a link never claimed").let { -1 }

        override fun receive(buffer: ByteArray, length: Int, timeoutMs: Int): Int = fail("read on a link never claimed").let { -1 }

        override fun release() {
          calls += "release"
        }

        override fun close() {
          calls += "close"
        }
      }
    val reader = WatchReader(link)
    assertTrue(reader.open() is WatchResult.Busy)
    assertTrue(reader.open() is WatchResult.Busy)
    reader.finish()
    assertEquals(listOf("claim", "reconfigure", "claim", "release", "close"), calls)
  }

  @Test
  fun a_second_session_in_one_plug_in_is_refused_and_the_client_sends_nothing_after() {
    val watch = SimulatedWatch()
    val first = WatchReader(SimulatedLink(watch.connect()))
    assertTrue(first.open() is WatchResult.Done)

    val second = WatchReader(SimulatedLink(watch.connect()))
    assertTrue(second.open() is WatchResult.Failed)
    val before = watch.traffic.writes
    assertTrue(second.list("GARMIN") is WatchResult.Stalled)
    second.finish()
    assertEquals(before, watch.traffic.writes)
    watch.assertClean()
  }

  @Test
  fun a_file_name_that_climbs_out_of_the_staging_directory_is_refused_before_any_send() {
    val watch = SimulatedWatch()
    val reader = WatchReader(SimulatedLink(watch.connect()))
    assertTrue(reader.open() is WatchResult.Done)
    val before = watch.traffic.writes
    val dir = staging()
    for (name in listOf("../escape.FIT", "a/b.FIT", "a\\b.FIT", "", "..", ".part", "x.FIT.part")) {
      assertTrue(name, reader.copy(WatchFile(1, name, 1), dir) is WatchResult.Failed)
    }
    assertEquals(before, watch.traffic.writes)
    assertEquals(0, dir.listFiles()!!.size)
  }

  @Test
  fun only_the_ready_watch_with_one_interface_of_class_255_and_protocol_0_matches() {
    fun match(d: SimulatedDescriptor) =
      WatchMatch.accepts(
        WatchDescriptor(d.vendorId, d.configurationCount, d.interfaces.map { WatchInterface(it.interfaceClass, it.interfaceSubclass, it.interfaceProtocol, it.endpointCount) })
      )
    val ready = SimulatedDescriptor.ready()
    assertTrue(match(ready))
    assertTrue("a null interface name", match(SimulatedDescriptor.ready(interfaceName = null)))
    assertTrue("any product id", match(ready.copy(productId = 0x1234, productName = "Something")))
    assertFalse("getting ready (protocol 255)", match(SimulatedDescriptor.gettingReady()))
    assertFalse("a storage class", match(SimulatedDescriptor.driveMode()))
    assertFalse("two interfaces", match(ready.copy(interfaces = ready.interfaces + ready.interfaces)))
    assertFalse("two configurations", match(ready.copy(configurationCount = 2)))
    assertFalse("another vendor", match(ready.copy(vendorId = 0x1234)))
    assertFalse("two endpoints", match(ready.copy(interfaces = listOf(ready.interfaces.single().copy(endpointCount = 2)))))
    assertFalse("no interface", match(ready.copy(interfaces = emptyList())))
  }
}
