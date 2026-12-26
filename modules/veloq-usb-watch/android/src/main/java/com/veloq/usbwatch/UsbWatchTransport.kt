package com.veloq.usbwatch

import android.hardware.usb.UsbConstants
import android.hardware.usb.UsbDevice
import android.hardware.usb.UsbDeviceConnection
import android.hardware.usb.UsbEndpoint
import android.hardware.usb.UsbInterface
import android.hardware.usb.UsbManager

/** The one file that touches the USB connection. It claims without force and sends no control transfer. */
class UsbWatchTransport private constructor(
  private val device: UsbDevice,
  private val connection: UsbDeviceConnection,
  private val face: UsbInterface,
  private val input: UsbEndpoint,
  private val output: UsbEndpoint,
) : WatchLink {
  override fun claim(): Boolean = connection.claimInterface(face, false)

  override fun reconfigure(): Boolean {
    val configuration = if (device.configurationCount > 0) device.getConfiguration(0) else null
    return configuration != null && connection.setConfiguration(configuration)
  }

  override fun send(buffer: ByteArray, length: Int, timeoutMs: Int): Int = connection.bulkTransfer(output, buffer, length, timeoutMs)

  override fun receive(buffer: ByteArray, length: Int, timeoutMs: Int): Int = connection.bulkTransfer(input, buffer, length, timeoutMs)

  override fun release() {
    connection.releaseInterface(face)
  }

  override fun close() = connection.close()

  companion object {
    fun describe(device: UsbDevice): WatchDescriptor =
      WatchDescriptor(
        device.vendorId,
        device.configurationCount,
        (0 until device.interfaceCount).map {
          val face = device.getInterface(it)
          WatchInterface(face.interfaceClass, face.interfaceSubclass, face.interfaceProtocol, face.endpointCount)
        },
      )

    /** Null when the device is not an acceptable watch, permission is missing or it will not open. */
    fun open(manager: UsbManager, device: UsbDevice): UsbWatchTransport? {
      if (!WatchMatch.accepts(describe(device)) || !manager.hasPermission(device)) return null
      val face = device.getInterface(0)
      val bulk = (0 until face.endpointCount).map { face.getEndpoint(it) }.filter { it.type == UsbConstants.USB_ENDPOINT_XFER_BULK }
      val input = bulk.singleOrNull { it.direction == UsbConstants.USB_DIR_IN } ?: return null
      val output = bulk.singleOrNull { it.direction == UsbConstants.USB_DIR_OUT } ?: return null
      val connection = manager.openDevice(device) ?: return null
      return UsbWatchTransport(device, connection, face, input, output)
    }
  }
}
