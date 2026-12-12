/**
 * The phone's capacity split into Veloq's data, everything else on the device,
 * and free space. The three parts always sum to the capacity, so the bar draws
 * the whole phone and not Veloq against the free space alone.
 */

import { deviceUsage } from '@/features/settings/lib/deviceUsage';

const MB = 1_000_000;
const GB = 1_000_000_000;

describe('deviceUsage', () => {
  it('splits the phone into Veloq, everything else and free space', () => {
    const usage = deviceUsage({
      appBytes: 43_100_000,
      freeBytes: 1_800_000_000,
      capacityBytes: 128 * GB,
    });
    expect(usage).not.toBeNull();
    expect(usage!.app.bytes).toBe(43_100_000);
    expect(usage!.app.fraction).toBeCloseTo(43_100_000 / (128 * GB), 12);
    expect(usage!.other.bytes).toBe(128 * GB - 1_800_000_000 - 43_100_000);
    expect(usage!.other.fraction).toBeCloseTo(
      (128 * GB - 1_800_000_000 - 43_100_000) / (128 * GB),
      12
    );
    expect(usage!.free.bytes).toBe(1_800_000_000);
    expect(usage!.free.fraction).toBeCloseTo(1_800_000_000 / (128 * GB), 12);
  });

  vaultIt('reads no split while the capacity or the free space is unknown', () => {
    expect(deviceUsage({ appBytes: 10 * MB, freeBytes: 2 * GB, capacityBytes: null })).toBeNull();
    expect(deviceUsage({ appBytes: 10 * MB, freeBytes: null, capacityBytes: 128 * GB })).toBeNull();
    expect(deviceUsage({ appBytes: 10 * MB, freeBytes: 2 * GB, capacityBytes: 0 })).toBeNull();
  });

  vaultIt('keeps Veloq within the room free space leaves, so parts sum to the capacity', () => {
    const usage = deviceUsage({
      appBytes: 10 * GB,
      freeBytes: 120 * GB,
      capacityBytes: 128 * GB,
    });
    expect(usage!.app.bytes).toBe(8 * GB);
    expect(usage!.other.bytes).toBe(0);
    expect(usage!.app.bytes + usage!.other.bytes + usage!.free.bytes).toBe(128 * GB);
  });

  vaultIt('gives everything the phone holds beyond Veloq and free space to other use', () => {
    const usage = deviceUsage({ appBytes: 0, freeBytes: 2 * GB, capacityBytes: 10 * GB });
    expect(usage!.app.bytes).toBe(0);
    expect(usage!.other.bytes).toBe(8 * GB);
    expect(usage!.free.bytes).toBe(2 * GB);
  });
});
