/**
 * Reads the vitals a phone health store holds and hands them to the engine,
 * which composes one record per day: the day cut, the night join, the overlap
 * merge and the daily figures are the engine's, so a day has one owner.
 *
 * A read starts a trailing window before the watermark, because a store takes
 * in the readings of a day late (a watch app syncing after the phone), and a
 * day handed over again replaces the platform's earlier write of it. It starts
 * a day before the window, so a night that ends on its first day is whole. A
 * type granted since the last read has history the watermark has passed, so
 * that read starts from the beginning.
 *
 * The engine answers with the watermark and the zones each day was first cut
 * by, and both are held here and handed back on the next read. A store that
 * sums a day itself is given the held zones of the days the read covers.
 */
import type {
  AppleReading,
  AppleSleepInterval,
  AppleZoneRun,
} from '@/shared/native/appleHealthTypes';

/** A reading of one vital, with the offset of the place it was taken. */
export type WellnessReading = AppleReading;

/** Time asleep. */
export interface SleepInterval extends AppleSleepInterval {
  /** When the night this belongs to ended; the engine joins the stages into nights when absent. */
  nightEndUnix?: number;
}

/** Days cut by one zone: every day from `from` to `to`, both included. */
export type WellnessZoneRun = AppleZoneRun;

export interface WellnessReadings {
  restingHr: WellnessReading[];
  hrv: WellnessReading[];
  bodyMass: WellnessReading[];
  sleep: SleepInterval[];
  /** Step counts; the counts of one local day are summed. */
  steps?: WellnessReading[];
}

/** One read as the engine's platform wellness write takes it. */
export interface PlatformWellnessRead {
  restingHr: WellnessReading[];
  hrv: WellnessReading[];
  bodyMass: WellnessReading[];
  sleep: SleepInterval[];
  steps: WellnessReading[];
  /** `rmssd` or `sdnn`. */
  hrvMethod: string;
  /** Every zone held, not only the ones the read covers. */
  zones: WellnessZoneRun[];
  /** The first day kept; every day when absent. */
  sinceDate?: string;
  /** The first day not kept; every day to the last when absent. */
  untilDate?: string;
  /** The watermark held before the read; none when absent. */
  watermark?: string;
  /** The figure types the read covered; the engine clears none when empty. */
  scopeKinds: PlatformWellnessKind[];
  /** The first day the read can see when it reads whole; the beginning when absent. */
  scopeEarliest?: string;
  today: string;
}

/** The watermark and the zones to hold after a read, each absent where the held one stays. */
export interface PlatformWellnessStored {
  watermark?: string;
  zones?: WellnessZoneRun[];
}

/** The figure types a read can cover, as the engine names them. */
export type PlatformWellnessKind = 'hrv' | 'restingHr' | 'weight' | 'sleep' | 'steps';

/** The types a read covers, and the oldest day the store lets it read. */
interface PlatformWellnessScope {
  kinds: readonly PlatformWellnessKind[];
  /** The first day the read can see when it reads whole; the beginning when absent. */
  earliest?: string | undefined;
  /** The day of the oldest reading the store holds, where a whole read starts paging; one page when absent. Asked only of a whole read. */
  oldest?: (() => Promise<string | undefined>) | undefined;
}

export interface PlatformWellnessEngine {
  storeHealthPlatformReadings(read: PlatformWellnessRead): Promise<PlatformWellnessStored>;
}

export interface PlatformWellnessStore {
  load(): Promise<string | null>;
  save(day: string): Promise<unknown>;
  /** The vital types the last read covered; null before any was recorded. */
  loadKinds?(): Promise<string[] | null>;
  saveKinds?(kinds: string[]): Promise<unknown>;
  /** The oldest reading, in unix seconds, each vital type has been read back to. */
  loadOldest?(): Promise<Record<string, number> | null>;
  saveOldest?(oldest: Record<string, number>): Promise<unknown>;
  /** The zone each day already read was cut by, oldest first; null before any. */
  loadZones?(): Promise<WellnessZoneRun[] | null>;
  saveZones?(runs: WellnessZoneRun[]): Promise<unknown>;
}

/** Whether a held run lies between 1970 and the day after `today`, which no real day falls outside. */
function plausibleRun(run: WellnessZoneRun, today: string): boolean {
  return run.from >= '1970-01-01' && run.to <= shiftDate(today, 1);
}

/** Days before the watermark that every read covers again. */
const TRAILING_WINDOW_DAYS = 14;

/** Days one page keeps, so a read of years of history never crosses the bridge whole. */
export const WELLNESS_PAGE_DAYS = 90;

function shiftDate(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400_000).toISOString().slice(0, 10);
}

function holdsNothing(data: WellnessReadings): boolean {
  return (
    data.restingHr.length === 0 &&
    data.hrv.length === 0 &&
    data.bodyMass.length === 0 &&
    data.sleep.length === 0 &&
    (data.steps ?? []).length === 0
  );
}

/**
 * Hand one read to the engine. The watermark and the held zones move only
 * after the engine stored the read, so a failed write is read again. `kinds`
 * names the vital types the read covers; one the store has not recorded as
 * read reads the whole history. The read is given the held zones of the days
 * it covers, so a store that sums a day itself sums it by them. `scope` names
 * the types the read covered: the engine clears the platform's stored figure
 * of each covered type a covered day no longer holds, so an entry deleted in
 * the store goes from Veloq too. It is told even when the read holds no day,
 * and a type outside `scope` keeps what it stored.
 */
export async function syncPlatformWellness(
  read: (
    sinceDate: string | null,
    zones: WellnessZoneRun[],
    untilDate: string | null
  ) => Promise<WellnessReadings>,
  hrvMethod: string,
  engine: PlatformWellnessEngine,
  store: PlatformWellnessStore,
  today: string,
  kinds?: readonly string[],
  scope?: PlatformWellnessScope
): Promise<void> {
  const storedWatermark = await store.load();
  const storedRuns = (await store.loadZones?.()) ?? [];
  const runs = storedRuns.filter((run) => plausibleRun(run, today));
  // A run no calendar day can hold means an earlier read filed days under a wrong year, so the
  // history is read again rather than from a watermark those days moved.
  const watermark = runs.length === storedRuns.length ? storedWatermark : null;
  const held = kinds && store.loadKinds ? await store.loadKinds() : null;
  const newKind = kinds !== undefined && !!store.loadKinds && kinds.some((k) => !held?.includes(k));
  const sinceDate =
    watermark === null || newKind ? null : shiftDate(watermark, -TRAILING_WINDOW_DAYS);
  // A night that ends on `sinceDate` began the day before, so the read starts a day earlier
  // and the engine drops the days before `sinceDate`.
  const readFrom = sinceDate === null ? null : shiftDate(sinceDate, -1);
  const scoped = !!scope && scope.kinds.length > 0;
  // A whole read pages from the oldest reading; without one it is a single page.
  let first = sinceDate ?? (await scope?.oldest?.()) ?? null;
  if (sinceDate === null && first !== null && scope?.earliest && scope.earliest > first) {
    first = scope.earliest;
  }
  let keepFrom: string | null = sinceDate;
  let heldRuns = runs;
  let mark = watermark;
  for (let start = first; ;) {
    // A page keeps the days before its last, reads a day past them, and the next keeps from there.
    const end = start === null ? null : shiftDate(start, WELLNESS_PAGE_DAYS);
    const untilDate = end !== null && end <= today ? end : null;
    // A night that ends on the first day kept began the day before, so a page reads from a day earlier.
    const readFrom = (keepFrom ?? start) === null ? null : shiftDate((keepFrom ?? start)!, -1);
    const readUntil = untilDate === null ? null : shiftDate(untilDate, 1);
    const covered = heldRuns
      .filter((run) => readFrom === null || run.to >= readFrom)
      .map((run) =>
        readFrom !== null && run.from < readFrom ? { ...run, from: readFrom } : { ...run }
      );
    const data = await read(readFrom, covered, readUntil);
    if (!holdsNothing(data) || scoped) {
      const stored = await engine.storeHealthPlatformReadings({
        restingHr: data.restingHr,
        hrv: data.hrv,
        bodyMass: data.bodyMass,
        sleep: data.sleep,
        steps: data.steps ?? [],
        hrvMethod,
        zones: heldRuns,
        today,
        ...(keepFrom === null ? {} : { sinceDate: keepFrom }),
        ...(untilDate === null ? {} : { untilDate }),
        ...(mark === null ? {} : { watermark: mark }),
        scopeKinds: scoped ? [...scope.kinds] : [],
        ...(scope?.earliest ? { scopeEarliest: scope.earliest } : {}),
      });
      if (stored.watermark !== undefined) {
        await store.save(stored.watermark);
        mark = stored.watermark;
      }
      if (stored.zones !== undefined) {
        heldRuns = stored.zones;
        if (store.saveZones) await store.saveZones(stored.zones);
      }
    }
    if (untilDate === null) break;
    start = untilDate;
    keepFrom = untilDate;
  }
  if (kinds && store.saveKinds && (newKind || held?.length !== kinds.length)) {
    await store.saveKinds([...kinds]);
  }
}
