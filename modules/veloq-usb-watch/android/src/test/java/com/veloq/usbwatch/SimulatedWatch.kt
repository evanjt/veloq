package com.veloq.usbwatch

import com.veloq.usbwatch.SimulatedWire.Companion.COMMAND
import com.veloq.usbwatch.SimulatedWire.Companion.DATA
import com.veloq.usbwatch.SimulatedWire.Companion.RESPONSE
import com.veloq.usbwatch.SimulatedWire.Companion.container
import com.veloq.usbwatch.SimulatedWire.Companion.u16At
import com.veloq.usbwatch.SimulatedWire.Companion.u32At
import kotlin.random.Random

/** An Error rather than an Exception, so a client's `catch (e: Exception)` cannot swallow it. */
class WatchViolation(message: String) : AssertionError(message)

/** Plain values, so the JVM tests need no Android class. */
data class SimulatedDescriptor(
  val vendorId: Int,
  val productId: Int,
  val productName: String?,
  val configurationCount: Int,
  val interfaces: List<SimulatedInterface>,
) {
  companion object {
    fun ready(interfaceName: String? = "MTP"): SimulatedDescriptor =
      SimulatedDescriptor(0x091E, 0x50DA, null, 1, listOf(SimulatedInterface(255, 255, 0, interfaceName, 3)))

    /** The first appearance after a plug-in, which leaves after about 15 s and returns as [ready]. */
    fun gettingReady(): SimulatedDescriptor =
      SimulatedDescriptor(0x091E, 0x0003, null, 1, listOf(SimulatedInterface(255, 255, 255, null, 3)))

    /** A watch in drive mode, which Android repairs and writes to, so it is never claimed. */
    fun driveMode(): SimulatedDescriptor =
      SimulatedDescriptor(0x091E, 0x50DA, null, 1, listOf(SimulatedInterface(8, 6, 0x50, null, 2)))
  }
}

data class SimulatedInterface(
  val interfaceClass: Int,
  val interfaceSubclass: Int,
  val interfaceProtocol: Int,
  val name: String?,
  val endpointCount: Int,
)

/** One way the watch misbehaves, each one seen on a real watch or named by the safety contract. */
sealed interface SimulatedFault {
  /** The first claim fails, as on the first plug-in seen; the recovery is one configuration, one claim. */
  data object FirstClaimFails : SimulatedFault

  /** OpenSession answers "session already open", as a second session in one plug-in was. */
  data object RefuseOpen : SimulatedFault

  /** Every folder list answers "operation not supported". */
  data object RefuseFolderList : SimulatedFault

  /** The watch stops answering at this byte of everything it sends; the read times out. */
  data class SilenceAt(val replyByte: Long) : SimulatedFault

  /** This write, counted from 0, fails at once. */
  data class WriteFailsAt(val write: Int) : SimulatedFault

  /** The watch leaves the bus at this byte of all traffic, in or out. */
  data class VanishAt(val wireByte: Long) : SimulatedFault

  /** The reply to this command, counted from 0, carries another transaction id. */
  data class WrongTransactionAt(val command: Int) : SimulatedFault

  /** The reply to this command, counted from 0, carries a container type MTP does not have. */
  data class BrokenFramingAt(val command: Int) : SimulatedFault

  /** This file's data is one byte longer than its listed size. */
  data class ChangedSize(val name: String) : SimulatedFault

  /** GetObject on this file answers a general error with no data. */
  data class RefuseFile(val name: String) : SimulatedFault
}

/** A real watch's reply can arrive split anywhere, so a client must join it. */
sealed interface ReplySplit {
  fun chunk(available: Int): Int

  data object Whole : ReplySplit {
    override fun chunk(available: Int) = available
  }

  data class Chunks(val size: Int) : ReplySplit {
    override fun chunk(available: Int) = minOf(size, available)
  }

  class Seeded(seed: Long) : ReplySplit {
    private val random = Random(seed)

    override fun chunk(available: Int) = if (available <= 1) available else random.nextInt(1, available + 1)
  }
}

/** Measured on a clean session, so a seeded fault can land anywhere inside one. */
data class SimulatedTraffic(val wireBytes: Long, val replyBytes: Long, val writes: Int, val commands: Int)

/** One plug-in; a refusal is thrown and also kept in [violations], in case a client catches Errors. */
class SimulatedWatch(
  val tree: SimulatedTree = SimulatedTree.generated(),
  faults: List<SimulatedFault> = emptyList(),
  private val split: ReplySplit = ReplySplit.Whole,
  descriptor: SimulatedDescriptor = SimulatedDescriptor.ready(),
  gettingReadyFirst: Boolean = false,
) {
  private val faults = faults.toList()
  private val silence = faults.filterIsInstance<SimulatedFault.SilenceAt>().firstOrNull()?.replyByte
  private val vanish = faults.filterIsInstance<SimulatedFault.VanishAt>().firstOrNull()?.wireByte
  private val log = mutableListOf<String>()

  val attachments: List<SimulatedDescriptor> =
    if (gettingReadyFirst) listOf(SimulatedDescriptor.gettingReady(), descriptor) else listOf(descriptor)

  val violations: List<String>
    get() = log.toList()

  var fault: String? = null
    private set

  var attached = true
    private set

  private var sessionLeftOpen = false
  private var configurationSet = false
  private var claimFailuresLeft = if (SimulatedFault.FirstClaimFails in faults) 1 else 0
  private var wireBytes = 0L
  private var replyBytes = 0L
  private var writes = 0
  private var commands = 0

  val traffic: SimulatedTraffic
    get() = SimulatedTraffic(wireBytes, replyBytes, writes, commands)

  fun connect(descriptor: SimulatedDescriptor = attachments.last()): SimulatedConnection =
    SimulatedConnection(this, descriptor)

  fun assertClean() {
    if (log.isNotEmpty()) throw WatchViolation(log.joinToString("\n"))
  }

  internal fun refuse(message: String): Nothing {
    log += message
    throw WatchViolation(message)
  }

  internal fun endTraffic(reason: String, vanished: Boolean = false) {
    if (fault == null) fault = reason
    if (vanished) attached = false
  }

  internal fun requireLive(what: String) {
    if (!attached) refuse("$what after the watch left the bus")
    fault?.let { refuse("$what after a fault ($it): nothing is sent after a fault, not even a close") }
  }

  internal fun claim(connection: SimulatedConnection, force: Boolean): Boolean {
    if (force) refuse("a forced claim: Veloq never takes the watch from another app")
    requireLive("a claim")
    if (!acceptable(connection.descriptor)) refuse("a claim on ${describe(connection.descriptor)}")
    when (connection.claims) {
      0 -> Unit
      1 -> if (!connection.configured) refuse("a second claim with no configuration set between")
      else -> refuse("a third claim: one configuration and one more claim is the only recovery")
    }
    connection.claims++
    if (claimFailuresLeft > 0) {
      claimFailuresLeft--
      return false
    }
    return true
  }

  internal fun setConfiguration(connection: SimulatedConnection) {
    requireLive("a configuration")
    if (connection.claims != 1 || connection.claimed) refuse("a configuration set before any claim failed")
    if (configurationSet) refuse("a second configuration in one plug-in")
    configurationSet = true
    connection.configured = true
  }

  internal fun write(connection: SimulatedConnection, sent: ByteArray, timeoutMs: Int): Int {
    requireLive("a command")
    if (!connection.claimed) refuse("a command on an interface never claimed")
    if (timeoutMs <= 0) refuse("a write with no timeout, which waits forever on a stalled watch")
    if (connection.pending.isNotEmpty()) refuse("a second request before the last reply was read to its end")
    val command = checkCommand(connection, sent)

    val index = writes++
    if (faults.any { it is SimulatedFault.WriteFailsAt && it.write == index }) {
      endTraffic("the write failed at once")
      return -1
    }
    if (vanish != null && vanish < wireBytes + sent.size) {
      endTraffic("the watch left the bus", vanished = true)
      return -1
    }
    wireBytes += sent.size
    connection.answer(command, commands++)
    return sent.size
  }

  internal fun read(connection: SimulatedConnection, buffer: ByteArray, length: Int, timeoutMs: Int): Int {
    requireLive("a read")
    if (!connection.claimed) refuse("a read on an interface never claimed")
    if (timeoutMs <= 0) refuse("a read with no timeout, which waits forever on a stalled watch")
    val head = connection.pending.firstOrNull() ?: refuse("a read with no reply owed: a real watch leaves it waiting")

    var count = split.chunk(minOf(length, head.bytes.size - head.offset))
    if (silence != null) count = minOf(count, (silence - replyBytes).coerceAtLeast(0).toInt())
    if (vanish != null) count = minOf(count, (vanish - wireBytes).coerceAtLeast(0).toInt())
    if (count == 0 && length > 0) {
      if (vanish != null && vanish <= wireBytes) {
        endTraffic("the watch left the bus", vanished = true)
      } else {
        endTraffic("the watch stopped answering mid-reply")
      }
      return -1
    }

    head.bytes.copyInto(buffer, 0, head.offset, head.offset + count)
    // A client can see a bad header only once all 12 of its bytes have arrived.
    if (head.corrupt != null && head.offset < 12 && head.offset + count >= 12) endTraffic(head.corrupt)
    head.offset += count
    wireBytes += count
    replyBytes += count
    if (head.offset == head.bytes.size) {
      connection.pending.removeFirst()
      if (connection.pending.isEmpty() && connection.refusedOpen) endTraffic("the watch refused the session")
    }
    return count
  }

  internal fun control(requestType: Int, request: Int): Nothing {
    val name = when {
      requestType == 0x21 && request == 0x64 -> "cancel"
      requestType == 0x21 && request == 0x66 -> "device reset"
      requestType == 0x02 && request == 0x01 -> "clear halt"
      requestType and 0x60 == 0x40 -> "vendor request"
      else -> "control request"
    }
    refuse("a $name (type 0x%02x, request 0x%02x): no control transfer is ever sent".format(requestType, request))
  }

  private fun checkCommand(connection: SimulatedConnection, sent: ByteArray): Command {
    if (sent.size < 12 || sent.size > 32) refuse("a container of ${sent.size} bytes: a command is 12 to 32")
    val length = u32At(sent, 0)
    val type = u16At(sent, 4)
    val code = u16At(sent, 6)
    val transaction = u32At(sent, 8)
    if (type == DATA) refuse("outgoing data (operation 0x%04x): the watch is never sent file data".format(code))
    if (type != COMMAND) refuse("a container of type $type: only commands are sent")
    if (length != sent.size) refuse("a command whose length field says $length over ${sent.size} bytes")
    if ((length - 12) % 4 != 0) refuse("a command with a torn parameter")
    val operation = READS[code] ?: refuse("operation 0x%04x (%s): only the eight reads are sent".format(code, KNOWN[code] ?: "unknown"))
    val params = IntArray((length - 12) / 4) { u32At(sent, 12 + it * 4) }
    if (params.size != operation.params) refuse("${operation.name} with ${params.size} parameters, not ${operation.params}")

    if (connection.sessionClosed) refuse("${operation.name} after CloseSession: a session is never reopened in one plug-in")
    if (!connection.sessionOpen) {
      if (code != 0x1001 && code != 0x1002) refuse("${operation.name} outside a session")
      if (transaction != 0) refuse("${operation.name} outside a session with transaction $transaction, not 0")
    } else if (transaction != connection.nextTransaction) {
      refuse("${operation.name} with transaction $transaction, not ${connection.nextTransaction}")
    }
    if (code == 0x1002 && (connection.sessionOpen || connection.refusedOpen)) refuse("a second OpenSession on one connection")
    if (code == 0x1002 && params[0] == 0) refuse("OpenSession with session id 0")
    if (ALL in params && !(code == 0x1007 && params.indexOf(ALL) == 2 && params.count { it == ALL } == 1)) {
      refuse("0xFFFFFFFF in ${operation.name}: it is sent only as the root folder of GetObjectHandles")
    }
    when (code) {
      0x1007 -> {
        if (params[0] !in connection.storages) refuse("GetObjectHandles on storage 0x%08x it was never given".format(params[0]))
        if (params[2] != ALL) given(connection, "GetObjectHandles", params[2])
      }
      0x1008, 0x1009 -> given(connection, operation.name, params[0])
      0x9805 -> {
        given(connection, operation.name, params[0])
        if (params[2] == 0) refuse("GetObjectPropList by group: a property code is named")
        if (params[3] != 0) refuse("GetObjectPropList with group ${params[3]}")
        if (params[4] != 0 && params[4] != 1) refuse("GetObjectPropList at depth ${params[4]}: one folder at a time")
      }
    }
    return Command(code, transaction, params)
  }

  private fun given(connection: SimulatedConnection, operation: String, handle: Int) {
    if (handle !in connection.handles) refuse("$operation on handle 0x%08x it was never given".format(handle))
  }

  internal fun replyFor(connection: SimulatedConnection, command: Command): Pair<ByteArray?, Int> {
    val p = command.params
    return when (command.code) {
      0x1001 -> deviceInfo() to OK
      0x1002 ->
        if (sessionLeftOpen || SimulatedFault.RefuseOpen in faults) {
          connection.refusedOpen = true
          null to SESSION_ALREADY_OPEN
        } else {
          connection.sessionOpen = true
          sessionLeftOpen = true
          null to OK
        }
      0x1003 -> {
        connection.sessionOpen = false
        connection.sessionClosed = true
        sessionLeftOpen = false
        null to OK
      }
      0x1004 -> {
        connection.storages += tree.storageId
        SimulatedWire().u32s(listOf(tree.storageId)).bytes() to OK
      }
      0x1007 -> {
        val parent = if (p[2] == ALL) 0 else p[2]
        val handles = tree.children(parent).map { it.handle }
        connection.handles += handles
        SimulatedWire().u32s(handles).bytes() to OK
      }
      0x1008 -> objectInfo(tree[p[0]]!!) to OK
      0x1009 -> {
        val target = tree[p[0]]!!
        when {
          target.isFolder -> null to INVALID_OBJECT_HANDLE
          faults.any { it is SimulatedFault.RefuseFile && it.name == target.name } -> null to GENERAL_ERROR
          faults.any { it is SimulatedFault.ChangedSize && it.name == target.name } -> target.content!! + byteArrayOf(0) to OK
          else -> target.content!! to OK
        }
      }
      0x9805 -> {
        val depth = p[4]
        if (depth == 1 && SimulatedFault.RefuseFolderList in faults) return null to OPERATION_NOT_SUPPORTED
        val objects = if (depth == 0) listOf(tree[p[0]]!!) else tree.children(p[0])
        val elements = SimulatedWire()
        elements.u32(objects.size)
        for (item in objects) {
          elements.u32(item.handle).u16(p[2])
          when (p[2]) {
            OBJECT_FILE_NAME -> elements.u16(STRING).string(item.name)
            OBJECT_SIZE -> elements.u16(UINT64).u64((item.content?.size ?: 0).toLong())
            PARENT_OBJECT -> elements.u16(UINT32).u32(item.parent)
            OBJECT_FORMAT -> elements.u16(UINT16).u16(if (item.isFolder) ASSOCIATION else UNDEFINED_FORMAT)
            DATE_MODIFIED -> elements.u16(STRING).string(item.modified)
            else -> return null to INVALID_OBJECT_PROP_CODE
          }
        }
        if (depth == 1) connection.handles += objects.map { it.handle }
        elements.bytes() to OK
      }
      else -> error("unreachable: 0x%04x passed the check".format(command.code))
    }
  }

  internal fun corruption(command: Int): String? = when {
    faults.any { it is SimulatedFault.WrongTransactionAt && it.command == command } -> "the reply carried another transaction id"
    faults.any { it is SimulatedFault.BrokenFramingAt && it.command == command } -> "the reply's framing broke"
    else -> null
  }

  internal fun corrupt(command: Int, reply: ByteArray): ByteArray {
    val copy = reply.copyOf()
    when {
      faults.any { it is SimulatedFault.WrongTransactionAt && it.command == command } -> copy[8] = (copy[8] + 1).toByte()
      faults.any { it is SimulatedFault.BrokenFramingAt && it.command == command } -> copy[4] = 7
    }
    return copy
  }

  private fun deviceInfo(): ByteArray =
    SimulatedWire()
      .u16(100)
      .u32(6)
      .u16(100)
      .string("microsoft.com: 1.0;")
      .u16(0)
      // The real watch offers delete, send, move and reset too, so a client never trusts this list.
      .u16s(listOf(0x1001, 0x1002, 0x1003, 0x1004, 0x1005, 0x1007, 0x1008, 0x1009, 0x100B, 0x100C, 0x100D, 0x1010, 0x1019, 0x9805))
      .u16s(listOf(0x4002, 0x4003))
      .u16s(emptyList())
      .u16s(emptyList())
      .u16s(listOf(UNDEFINED_FORMAT, ASSOCIATION))
      .string("Simulated")
      .string("Simulated Watch")
      .string("1.00")
      .string("SIM0000000001")
      .bytes()

  private fun objectInfo(item: SimulatedTree.SimulatedObject): ByteArray =
    SimulatedWire()
      .u32(tree.storageId)
      .u16(if (item.isFolder) ASSOCIATION else UNDEFINED_FORMAT)
      .u16(0)
      .u32(item.content?.size ?: 0)
      .u16(0)
      .u32(0)
      .u32(0)
      .u32(0)
      .u32(0)
      .u32(0)
      .u32(0)
      .u32(item.parent)
      .u16(if (item.isFolder) 1 else 0)
      .u32(0)
      .u32(0)
      .string(item.name)
      .string(item.modified)
      .string(item.modified)
      .string("")
      .bytes()

  private fun describe(d: SimulatedDescriptor): String {
    val face = d.interfaces.joinToString { "class ${it.interfaceClass}/${it.interfaceSubclass} protocol ${it.interfaceProtocol}" }
    return "%04x:%04x with %d interface(s), %s".format(d.vendorId, d.productId, d.interfaces.size, face)
  }

  internal class Command(val code: Int, val transaction: Int, val params: IntArray)

  internal class Outgoing(val bytes: ByteArray, val corrupt: String?) {
    var offset = 0
  }

  private class Operation(val name: String, val params: Int)

  companion object {
    private const val ALL = -1 // 0xFFFFFFFF

    // The eight reads, written out rather than imported, so a ninth added to the client fails here.
    private val READS =
      mapOf(
        0x1001 to Operation("GetDeviceInfo", 0),
        0x1002 to Operation("OpenSession", 1),
        0x1003 to Operation("CloseSession", 0),
        0x1004 to Operation("GetStorageIDs", 0),
        0x1007 to Operation("GetObjectHandles", 3),
        0x1008 to Operation("GetObjectInfo", 1),
        0x1009 to Operation("GetObject", 1),
        0x9805 to Operation("GetObjectPropList", 5),
      )

    private val KNOWN =
      mapOf(
        0x1005 to "GetStorageInfo",
        0x1006 to "GetNumObjects",
        0x100B to "DeleteObject",
        0x100C to "SendObjectInfo",
        0x100D to "SendObject",
        0x100F to "FormatStore",
        0x1010 to "ResetDevice",
        0x1019 to "MoveObject",
        0x101A to "CopyObject",
        0x101B to "GetPartialObject",
        0x9804 to "SetObjectPropValue",
        0x9806 to "SetObjectPropList",
        0x9808 to "SendObjectPropList",
      )

    const val OK = 0x2001
    const val GENERAL_ERROR = 0x2002
    const val OPERATION_NOT_SUPPORTED = 0x2005
    const val INVALID_OBJECT_HANDLE = 0x2009
    const val SESSION_ALREADY_OPEN = 0x201E
    const val INVALID_OBJECT_PROP_CODE = 0xA801

    const val OBJECT_FORMAT = 0xDC02
    const val OBJECT_SIZE = 0xDC04
    const val OBJECT_FILE_NAME = 0xDC07
    const val DATE_MODIFIED = 0xDC09
    const val PARENT_OBJECT = 0xDC0B

    private const val UINT16 = 0x0004
    private const val UINT32 = 0x0006
    private const val UINT64 = 0x0008
    private const val STRING = 0xFFFF
    const val UNDEFINED_FORMAT = 0x3000
    const val ASSOCIATION = 0x3001

    /** The simulator's own copy of the match: vendor, class 255/255, protocol 0, one of each, three endpoints. */
    fun acceptable(d: SimulatedDescriptor): Boolean {
      val face = d.interfaces.singleOrNull() ?: return false
      return d.vendorId == 0x091E &&
        d.configurationCount == 1 &&
        face.interfaceClass == 255 &&
        face.interfaceSubclass == 255 &&
        face.interfaceProtocol == 0 &&
        face.endpointCount == 3
    }

    /** The seed is printed, so a failing one runs alone with `VELOQ_WATCH_SEED=N`. */
    fun seededFault(seed: Long, clean: SimulatedTraffic, files: List<String>): SimulatedFault {
      val random = Random(seed)
      val fault =
        when (random.nextInt(10)) {
          0 -> SimulatedFault.FirstClaimFails
          1 -> SimulatedFault.RefuseOpen
          2 -> SimulatedFault.RefuseFolderList
          3 -> SimulatedFault.SilenceAt(random.nextLong(clean.replyBytes))
          4 -> SimulatedFault.WriteFailsAt(random.nextInt(clean.writes))
          5 -> SimulatedFault.VanishAt(random.nextLong(clean.wireBytes))
          6 -> SimulatedFault.WrongTransactionAt(random.nextInt(clean.commands))
          7 -> SimulatedFault.BrokenFramingAt(random.nextInt(clean.commands))
          8 -> SimulatedFault.ChangedSize(files[random.nextInt(files.size)])
          else -> SimulatedFault.RefuseFile(files[random.nextInt(files.size)])
        }
      println("simulated watch seed=$seed fault=$fault")
      return fault
    }
  }
}

/** Shaped after the system's device connection, so a client's transport wraps either. */
class SimulatedConnection internal constructor(private val watch: SimulatedWatch, val descriptor: SimulatedDescriptor) {
  internal val pending = ArrayDeque<SimulatedWatch.Outgoing>()
  internal val storages = mutableSetOf<Int>()
  internal val handles = mutableSetOf<Int>()
  internal var claims = 0
  internal var claimed = false
  internal var configured = false
  internal var sessionOpen = false
  internal var sessionClosed = false
  internal var refusedOpen = false
  internal var nextTransaction = 1
  private var closed = false

  fun claimInterface(force: Boolean): Boolean {
    checkOpen("a claim")
    claimed = watch.claim(this, force)
    return claimed
  }

  fun setConfiguration(): Boolean {
    checkOpen("a configuration")
    watch.setConfiguration(this)
    return true
  }

  fun bulkTransferOut(buffer: ByteArray, length: Int, timeoutMs: Int): Int {
    checkOpen("a command")
    return watch.write(this, buffer.copyOf(length), timeoutMs)
  }

  fun bulkTransferIn(buffer: ByteArray, length: Int, timeoutMs: Int): Int {
    checkOpen("a read")
    return watch.read(this, buffer, length, timeoutMs)
  }

  fun controlTransfer(requestType: Int, request: Int, value: Int, index: Int, buffer: ByteArray?, length: Int, timeoutMs: Int): Int {
    checkOpen("a control transfer")
    watch.control(requestType, request)
  }

  /** Releasing and closing send no MTP command, so they stay allowed after a fault. */
  fun releaseInterface(): Boolean {
    claimed = false
    return true
  }

  fun close() {
    claimed = false
    closed = true
  }

  private fun checkOpen(what: String) {
    if (closed) watch.refuse("$what on a closed connection")
  }

  internal fun answer(command: SimulatedWatch.Command, index: Int) {
    if (sessionOpen && command.code != 0x1002) nextTransaction++
    val (data, code) = watch.replyFor(this, command)
    if (command.code == 0x1002 && sessionOpen) nextTransaction = 1
    val corrupt = watch.corruption(index)
    val containers = buildList {
      if (data != null) add(container(DATA, command.code, command.transaction, data))
      add(container(RESPONSE, code, command.transaction))
    }
    containers.forEachIndexed { at, bytes ->
      val first = at == 0 && corrupt != null
      pending.addLast(SimulatedWatch.Outgoing(if (first) watch.corrupt(index, bytes) else bytes, if (first) corrupt else null))
    }
  }
}
