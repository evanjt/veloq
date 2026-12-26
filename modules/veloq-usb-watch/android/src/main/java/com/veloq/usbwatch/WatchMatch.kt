package com.veloq.usbwatch

data class WatchInterface(val interfaceClass: Int, val interfaceSubclass: Int, val interfaceProtocol: Int, val endpointCount: Int)

data class WatchDescriptor(val vendorId: Int, val configurationCount: Int, val interfaces: List<WatchInterface>)

/** Interface class and the watch's own manifest decide, never a name or a product id. */
object WatchMatch {
  private const val VENDOR = 0x091E

  /** Protocol 255 is a watch still getting ready, and a storage class is drive mode, which Android writes to. */
  fun accepts(descriptor: WatchDescriptor): Boolean {
    val face = descriptor.interfaces.singleOrNull() ?: return false
    return descriptor.vendorId == VENDOR &&
      descriptor.configurationCount == 1 &&
      face.interfaceClass == 255 &&
      face.interfaceSubclass == 255 &&
      face.interfaceProtocol == 0 &&
      face.endpointCount == 3
  }
}
