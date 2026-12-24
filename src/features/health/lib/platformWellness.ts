/**
 * Turns the vitals a phone health store holds into one record per day and
 * hands them to the engine.
 *
 * A day is the local calendar day of the reading. A night of sleep belongs to
 * the day it ends, and what was slept is summed, with time two sources both
 * recorded counted once. HRV is the day's mean, stored with the method the
 * store measures by, so RMSSD and SDNN are never compared. Resting heart rate
 * is the day's last reading, body mass the day's last weighing, and steps
 * are the day's counts summed.
 *
 * The watermark moves to the day after the last one handed over, and never
 * past today, which can still gain readings. A read starts a trailing window
 * before it, because a store takes in the readings of a day late (a watch
 * app syncing after the phone), and a day handed over again replaces the
 * platform's earlier write of it. A type granted since the last read has
 * history the watermark has passed, so that read starts from the beginning.
 *
 * A store that names no zone for a reading gives the phone's zone at the time
 * of the read, so a day read again after a flight would be cut by another
 * zone and its readings would move a day. A store that keeps zones holds the
 * offset each day was first cut by, and a reading falls on the held day its
 * instant lies in under that day's offset. A day not yet held is cut by the
 * reading's own offset and held from then on.
 */
import { epochDayKeyUtc } from '@/shared/format/format';
import type {
  AppleReading,
  AppleSleepInterval,
  AppleZoneRun,
} from '@/shared/native/appleHealthTypes';

/** A reading of one vital, with the offset of the place it was taken. */
export type WellnessReading = AppleReading;

/** Time asleep. */
export interface SleepInterval extends AppleSleepInterval {
  /** When the night this belongs to ended; the interval's own end when absent. */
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

/** One day as the engine's platform wellness write takes it. */
export interface PlatformWellnessDay {
  date: string;
  hrv?: number;
  hrvMethod?: string;
  restingHr?: number;
  weight?: number;
  sleepSecs?: number;
  steps?: number;
}

export interface PlatformWellnessEngine {
  upsertHealthPlatformWellness(days: PlatformWellnessDay[]): void;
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

/** Days before the watermark that every read covers again. */
const TRAILING_WINDOW_DAYS = 14;

/** A silence this long between two asleep stages ends the night. */
const NIGHT_GAP_SECS = 3 * 3600;

function localDate(unix: number, utcOffsetSecs: number): string {
  return epochDayKeyUtc(unix + utcOffsetSecs);
}

function shiftDate(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400_000).toISOString().slice(0, 10);
}

function heldOffset(runs: readonly WellnessZoneRun[], date: string): number | undefined {
  return runs.find((run) => run.from <= date && date <= run.to)?.utcOffsetSecs;
}

// Offsets run from -12 h to +14 h, so a held day lies at most two days from
// the day a reading's own offset names.
const NEIGHBOURS = [0, -1, 1, -2, 2];

/**
 * Cuts readings into days by the held zones, and keeps, for each day not held,
 * the offset of its earliest reading, which is the zone it is held by after.
 */
class DayCutter {
  readonly fresh = new Map<string, { unix: number; utcOffsetSecs: number }>();

  constructor(private readonly runs: readonly WellnessZoneRun[]) {}

  /** The day of a reading; `given` is a day the store already cut it into. */
  day(unix: number, utcOffsetSecs: number, given?: string): string {
    const date = given ?? this.heldDay(unix, utcOffsetSecs);
    if (heldOffset(this.runs, date) === undefined) {
      const seen = this.fresh.get(date);
      if (!seen || unix < seen.unix) this.fresh.set(date, { unix, utcOffsetSecs });
    }
    return date;
  }

  private heldDay(unix: number, utcOffsetSecs: number): string {
    const own = localDate(unix, utcOffsetSecs);
    if (this.runs.length === 0) return own;
    for (const step of NEIGHBOURS) {
      const date = step === 0 ? own : shiftDate(own, step);
      const held = heldOffset(this.runs, date);
      if (held !== undefined && localDate(unix, held) === date) return date;
    }
    return own;
  }

  /**
   * The held runs with the days of `dates` this read held for the first time.
   * Neighbouring runs of one offset join, across days that hold nothing.
   */
  runsWith(dates: readonly string[]): WellnessZoneRun[] {
    const added = dates.flatMap((date) => {
      const seen = this.fresh.get(date);
      return seen ? [{ from: date, to: date, utcOffsetSecs: seen.utcOffsetSecs }] : [];
    });
    const all = [...this.runs, ...added].sort((a, b) => (a.from < b.from ? -1 : 1));
    const joined: WellnessZoneRun[] = [];
    for (const run of all) {
      const last = joined[joined.length - 1];
      if (last && last.utcOffsetSecs === run.utcOffsetSecs) {
        if (run.to > last.to) last.to = run.to;
      } else {
        joined.push({ ...run });
      }
    }
    return joined;
  }
}

function dayOf(days: Map<string, PlatformWellnessDay>, date: string): PlatformWellnessDay {
  let day = days.get(date);
  if (!day) {
    day = { date };
    days.set(date, day);
  }
  return day;
}

function lastValue(group: WellnessReading[]): number {
  return group.reduce((_, r) => r.value, Number.NaN);
}

function readings(list: WellnessReading[], cut: DayCutter): Map<string, WellnessReading[]> {
  const byDay = new Map<string, WellnessReading[]>();
  for (const r of list) {
    if (!Number.isFinite(r.value) || !Number.isFinite(r.unix)) continue;
    const date = cut.day(r.unix, r.utcOffsetSecs, r.date);
    byDay.set(date, [...(byDay.get(date) ?? []), r]);
  }
  for (const group of byDay.values()) group.sort((a, b) => a.unix - b.unix);
  return byDay;
}

/**
 * Gives each interval that names no night end the end of its night: intervals
 * whose gap to the one before is under `NIGHT_GAP_SECS` are one night, as the
 * stages a watch writes are, so a stage that ends before midnight is filed
 * with the rest of the night and not on the day before.
 */
function nightsEnded(list: SleepInterval[]): SleepInterval[] {
  const named = list.filter((s) => s.nightEndUnix !== undefined);
  const bare = list.filter((s) => s.nightEndUnix === undefined);
  bare.sort((a, b) => a.startUnix - b.startUnix);
  const out: SleepInterval[] = [...named];
  let group: SleepInterval[] = [];
  let groupEnd = Number.NEGATIVE_INFINITY;
  const close = () => {
    const last = group.reduce((a, b) => (b.endUnix > a.endUnix ? b : a), group[0]);
    for (const s of group) {
      out.push({ ...s, nightEndUnix: last.endUnix, utcOffsetSecs: last.utcOffsetSecs });
    }
    group = [];
  };
  for (const s of bare) {
    if (group.length > 0 && s.startUnix - groupEnd >= NIGHT_GAP_SECS) close();
    group.push(s);
    groupEnd = group.length === 1 ? s.endUnix : Math.max(groupEnd, s.endUnix);
  }
  if (group.length > 0) close();
  return out;
}

/**
 * The asleep intervals with their overlaps merged, so samples one night holds
 * from two sources count once. Intervals that only touch stay apart, so the
 * stages of one source keep summing. A merged block belongs to the latest
 * night end among its intervals, with that interval's offset.
 */
function sleepBlocks(list: SleepInterval[]): Required<SleepInterval>[] {
  const valid = nightsEnded(
    list.filter((s) => {
      const secs = s.endUnix - s.startUnix;
      return Number.isFinite(secs) && secs > 0;
    })
  );
  valid.sort((a, b) => a.startUnix - b.startUnix);
  const blocks: Required<SleepInterval>[] = [];
  for (const s of valid) {
    const nightEndUnix = s.nightEndUnix ?? s.endUnix;
    const last = blocks[blocks.length - 1];
    if (last && s.startUnix < last.endUnix) {
      last.endUnix = Math.max(last.endUnix, s.endUnix);
      if (nightEndUnix > last.nightEndUnix) {
        last.nightEndUnix = nightEndUnix;
        last.utcOffsetSecs = s.utcOffsetSecs;
      }
    } else {
      blocks.push({ ...s, nightEndUnix });
    }
  }
  return blocks;
}

/** The days a read holds, oldest first, from `sinceDate` on. */
function wellnessDays(
  data: WellnessReadings,
  hrvMethod: string,
  sinceDate: string | null,
  cut: DayCutter
): PlatformWellnessDay[] {
  const days = new Map<string, PlatformWellnessDay>();
  for (const [date, group] of readings(data.restingHr, cut)) {
    dayOf(days, date).restingHr = lastValue(group);
  }
  for (const [date, group] of readings(data.bodyMass, cut)) {
    dayOf(days, date).weight = lastValue(group);
  }
  for (const [date, group] of readings(data.hrv, cut)) {
    const day = dayOf(days, date);
    day.hrv = group.reduce((sum, r) => sum + r.value, 0) / group.length;
    day.hrvMethod = hrvMethod;
  }
  for (const [date, group] of readings(data.steps ?? [], cut)) {
    dayOf(days, date).steps = group.reduce((sum, r) => sum + r.value, 0);
  }
  const slept = new Map<string, number>();
  for (const block of sleepBlocks(data.sleep)) {
    const date = cut.day(block.nightEndUnix, block.utcOffsetSecs);
    slept.set(date, (slept.get(date) ?? 0) + (block.endUnix - block.startUnix));
  }
  for (const [date, secs] of slept) dayOf(days, date).sleepSecs = Math.round(secs);
  return [...days.values()]
    .filter((d) => sinceDate === null || d.date >= sinceDate)
    .sort((a, b) => (a.date < b.date ? -1 : 1));
}

/**
 * Hand the days of one read to the engine. The watermark and the held zones
 * move only after the engine took them, so a failed write is read again.
 * `kinds` names the vital types the read covers; one the store has not
 * recorded as read reads the whole history. The read is given the held zones
 * of the days it covers, so a store that sums a day itself sums it by them.
 */
export async function syncPlatformWellness(
  read: (sinceDate: string | null, zones: WellnessZoneRun[]) => Promise<WellnessReadings>,
  hrvMethod: string,
  engine: PlatformWellnessEngine,
  store: PlatformWellnessStore,
  today: string,
  kinds?: readonly string[]
): Promise<void> {
  const watermark = await store.load();
  const held = kinds && store.loadKinds ? await store.loadKinds() : null;
  const newKind = kinds !== undefined && !!store.loadKinds && kinds.some((k) => !held?.includes(k));
  const sinceDate =
    watermark === null || newKind ? null : shiftDate(watermark, -TRAILING_WINDOW_DAYS);
  // A night that ends on `sinceDate` began the day before, so the read starts a day earlier
  // and the days before `sinceDate` are dropped after.
  const readFrom = sinceDate === null ? null : shiftDate(sinceDate, -1);
  const runs = (await store.loadZones?.()) ?? [];
  const covered = runs
    .filter((run) => readFrom === null || run.to >= readFrom)
    .map((run) =>
      readFrom !== null && run.from < readFrom ? { ...run, from: readFrom } : { ...run }
    );
  const cut = new DayCutter(runs);
  const days = wellnessDays(await read(readFrom, covered), hrvMethod, sinceDate, cut);
  const last = days[days.length - 1];
  if (last) {
    engine.upsertHealthPlatformWellness(days);
    const after = shiftDate(last.date, 1);
    const next = after < today ? after : today;
    // The window never moves the watermark back.
    if (watermark === null || next > watermark) await store.save(next);
    const firstHeld = days.some((day) => cut.fresh.has(day.date));
    if (store.saveZones && firstHeld) await store.saveZones(cut.runsWith(days.map((d) => d.date)));
  }
  if (kinds && store.saveKinds && (newKind || held?.length !== kinds.length)) {
    await store.saveKinds([...kinds]);
  }
}
