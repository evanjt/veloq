/**
 * The phone's capacity split into Veloq's data, everything else on the device,
 * and free space. The three parts always sum to the capacity, so the bar draws
 * the whole phone and not Veloq against the free space alone.
 */

import { deviceUsage } from '@/features/settings/lib/deviceUsage';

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
});
