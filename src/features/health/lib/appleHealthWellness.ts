/**
 * Reads the vitals Apple Health holds and hands the engine one record per day.
 *
 * The platform is a port, so the read logic holds no native import. The engine
 * composes the days, as it does for the other health stores; Apple Health's
 * HRV is SDNN. Sleep score, load and self-report are not Apple Health's to give
 * and are never sent. The engine fills only the fields a day holds none of, so
 * a day another source wrote is kept.
 */

import type { AppleWellnessRead } from '@/shared/native/appleHealthTypes';

import {
  syncPlatformWellness,
  type PlatformWellnessEngine,
  type PlatformWellnessKind,
  type PlatformWellnessStore,
  type WellnessZoneRun,
} from './platformWellness';

export type { AppleWellnessRead };
export type AppleWellnessEngine = PlatformWellnessEngine;
export type AppleWellnessStore = PlatformWellnessStore;

const APPLE_HRV_METHOD = 'sdnn';

export interface AppleWellnessPlatform {
  /** Whether the athlete granted the wellness types; false asks for nothing. */
  wellnessGranted(): Promise<boolean>;
  /**
   * Readings from the local day `sinceDate` (YYYY-MM-DD) up to the day
   * `untilDate`, which is not read; all of them when null. A day `zones` holds
   * sums its steps by its held offset.
   */
  readWellness(query: {
    sinceDate: string | null;
    untilDate: string | null;
    zones: WellnessZoneRun[];
  }): Promise<AppleWellnessRead>;
  /** The oldest reading, in unix seconds, the store lets us read of each type that holds any. */
  oldestWellness?(): Promise<Record<string, number>>;
}

// The store never says which types were refused, and a refused type reads as empty, so only
// a type that holds data now is one the read can say anything about.
const APPLE_KINDS: Record<string, PlatformWellnessKind> = {
  restingHr: 'restingHr',
  sdnn: 'hrv',
  bodyMass: 'weight',
  sleep: 'sleep',
  steps: 'steps',
};

function coveredKinds(found: Record<string, number>): PlatformWellnessKind[] {
  return Object.keys(found).flatMap((name) => (APPLE_KINDS[name] ? [APPLE_KINDS[name]] : []));
}

/** The UTC day of the oldest reading of any type; a day of slack is read before it. */
function oldestDay(found: Record<string, number>): string | undefined {
  const unix = Object.values(found);
  if (unix.length === 0) return undefined;
  const oldest = Math.min(...unix);
  return new Date(oldest * 1000).toISOString().slice(0, 10); // true-instant: a platform reading time
}

/** Run one read. A denied grant reads nothing and writes nothing. */
export async function syncAppleWellness(
  platform: AppleWellnessPlatform,
  engine: AppleWellnessEngine,
  store: AppleWellnessStore,
  today: string
): Promise<void> {
  if (!(await platform.wellnessGranted())) return;
  // The store lets the athlete widen what it shares after the first read, and a read
  // starts at the watermark. A type with history older than any read so far, or one
  // that first holds data, reads whole.
  const found = platform.oldestWellness && store.saveOldest ? await platform.oldestWellness() : {};
  const kept = (await store.loadOldest?.()) ?? {};
  const widened = Object.entries(found).some(
    ([kind, unix]) => kept[kind] === undefined || unix < kept[kind]
  );
  // A whole read never moves the watermark back.
  const reading: AppleWellnessStore = widened
    ? {
        ...store,
        load: async () => null,
        save: async (day) => {
          const mark = await store.load();
          if (mark === null || day > mark) await store.save(day);
        },
      }
    : store;
  await syncPlatformWellness(
    async (sinceDate, zones, untilDate) => {
      const { sdnn, ...rest } = await platform.readWellness({ sinceDate, untilDate, zones });
      return { ...rest, hrv: sdnn };
    },
    APPLE_HRV_METHOD,
    engine,
    reading,
    today,
    undefined,
    { kinds: coveredKinds(found), oldest: async () => oldestDay(found) }
  );
  if (widened) {
    const next = { ...kept };
    for (const [kind, unix] of Object.entries(found))
      next[kind] = Math.min(unix, kept[kind] ?? unix);
    await store.saveOldest?.(next);
  }
}
