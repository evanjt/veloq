/**
 * Reads the vitals Apple Health holds and hands the engine one record per day.
 *
 * The platform is a port, so the read logic holds no native import. How a day
 * is composed is shared with the other health stores; Apple Health's HRV is
 * SDNN. Sleep score, load and self-report are not Apple Health's to give and
 * are never sent. The engine fills only the fields a day holds none of, so a
 * day another source wrote is kept.
 */

import type { AppleWellnessRead } from '@/shared/native/appleHealthTypes';

import {
  syncPlatformWellness,
  type PlatformWellnessDay,
  type PlatformWellnessEngine,
  type PlatformWellnessStore,
} from './platformWellness';

export type { AppleWellnessRead, PlatformWellnessDay };
export type AppleWellnessEngine = PlatformWellnessEngine;
export type AppleWellnessStore = PlatformWellnessStore;

const APPLE_HRV_METHOD = 'sdnn';

export interface AppleWellnessPlatform {
  /** Whether the athlete granted the wellness types; false asks for nothing. */
  wellnessGranted(): Promise<boolean>;
  /** Readings from the local day `sinceDate` (YYYY-MM-DD) on; all of them when null. */
  readWellness(query: { sinceDate: string | null }): Promise<AppleWellnessRead>;
}

/** Run one read. A denied grant reads nothing and writes nothing. */
export async function syncAppleWellness(
  platform: AppleWellnessPlatform,
  engine: AppleWellnessEngine,
  store: AppleWellnessStore,
  today: string
): Promise<void> {
  if (!(await platform.wellnessGranted())) return;
  await syncPlatformWellness(
    async (sinceDate) => {
      const { sdnn, ...rest } = await platform.readWellness({ sinceDate });
      return { ...rest, hrv: sdnn };
    },
    APPLE_HRV_METHOD,
    engine,
    store,
    today
  );
}
