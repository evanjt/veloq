package com.veloq.usbwatch

import java.io.ByteArrayOutputStream

/** The simulator's own encoder, never the client's, so one bug cannot hide in both. */
internal class SimulatedWire {
  private val out = ByteArrayOutputStream()

  fun u8(value: Int) = apply { out.write(value and 0xFF) }

  fun u16(value: Int) = apply { u8(value).u8(value shr 8) }

  fun u32(value: Int) = apply { u16(value).u16(value shr 16) }

  fun u64(value: Long) = apply { u32(value.toInt()).u32((value shr 32).toInt()) }

  fun u16s(values: List<Int>) = apply {
    u32(values.size)
    values.forEach { u16(it) }
  }

  fun u32s(values: List<Int>) = apply {
    u32(values.size)
    values.forEach { u32(it) }
  }

  /** MTP counts the terminator in a string's length, and writes an empty one as a single 0. */
  fun string(value: String) = apply {
    if (value.isEmpty()) {
      u8(0)
    } else {
      u8(value.length + 1)
      value.forEach { u16(it.code) }
      u16(0)
    }
  }

  fun bytes(): ByteArray = out.toByteArray()

  companion object {
    const val COMMAND = 1
    const val DATA = 2
    const val RESPONSE = 3

    fun container(type: Int, code: Int, transaction: Int, payload: ByteArray = ByteArray(0)): ByteArray =
      SimulatedWire().u32(12 + payload.size).u16(type).u16(code).u32(transaction).bytes() + payload

    fun command(code: Int, transaction: Int, vararg params: Int): ByteArray =
      container(COMMAND, code, transaction, SimulatedWire().apply { params.forEach { u32(it) } }.bytes())

    fun u16At(bytes: ByteArray, at: Int): Int = (bytes[at].toInt() and 0xFF) or ((bytes[at + 1].toInt() and 0xFF) shl 8)

    fun u32At(bytes: ByteArray, at: Int): Int = u16At(bytes, at) or (u16At(bytes, at + 2) shl 16)
  }
}
