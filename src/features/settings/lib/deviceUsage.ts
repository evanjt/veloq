/**
 * The phone's storage split into three parts: Veloq's data, everything else on
 * the device, and free space. The parts sum to the capacity, so a bar drawn on
 * this split shows the whole phone.
 */

interface DevicePart {
  bytes: number;
  /** The part's share of the phone's capacity, from 0 to 1. */
  fraction: number;
}

interface DeviceUsage {
  app: DevicePart;
  other: DevicePart;
  free: DevicePart;
  capacity: number;
}

/**
 * Null while the capacity or the free space is unknown, or the capacity is not
 * above zero. Free space is held to the capacity, and Veloq's data to the room
 * the free space leaves, so the three parts never sum past the capacity; other
 * use is what remains of that room.
 */
export function deviceUsage({
  appBytes,
  freeBytes,
  capacityBytes,
}: {
  appBytes: number;
  freeBytes: number | null;
  capacityBytes: number | null;
}): DeviceUsage | null {
  if (capacityBytes === null || freeBytes === null || !(capacityBytes > 0)) return null;
  const free = Math.min(Math.max(0, freeBytes), capacityBytes);
  const room = capacityBytes - free;
  const app = Math.min(Math.max(0, appBytes), room);
  const other = room - app;
  const part = (bytes: number): DevicePart => ({ bytes, fraction: bytes / capacityBytes });
  return {
    app: part(app),
    other: part(other),
    free: part(free),
    capacity: capacityBytes,
  };
}
