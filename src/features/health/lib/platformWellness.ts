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
 */
import { epochDayKeyUtc } from '@/shared/format/format';
import type { AppleReading, AppleSleepInterval } from '@/shared/native/appleHealthTypes';

/** A reading of one vital, with the offset of the place it was taken. */
export type WellnessReading = AppleReading;

/** Time asleep. */
export interface SleepInterval extends AppleSleepInterval {
  /** When the night this belongs to ended; the interval's own end when absent. */
  nightEndUnix?: number;
}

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
}

/** Days before the watermark that every read covers again. */
export const TRAILING_WINDOW_DAYS = 14;

function localDate(unix: number, utcOffsetSecs: number): string {
  return epochDayKeyUtc(unix + utcOffsetSecs);
}

function shiftDate(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400_000).toISOString().slice(0, 10);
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

function readings(list: WellnessReading[]): Map<string, WellnessReading[]> {
  const byDay = new Map<string, WellnessReading[]>();
  for (const r of list) {
    if (!Number.isFinite(r.value) || !Number.isFinite(r.unix)) continue;
    const date = localDate(r.unix, r.utcOffsetSecs);
    byDay.set(date, [...(byDay.get(date) ?? []), r]);
  }
  for (const group of byDay.values()) group.sort((a, b) => a.unix - b.unix);
  return byDay;
}

/**
 * The asleep intervals with their overlaps merged, so samples one night holds
 * from two sources count once. Intervals that only touch stay apart, so the
 * stages of one source keep summing. A merged block belongs to the latest
 * night end among its intervals, with that interval's offset.
 */
function sleepBlocks(list: SleepInterval[]): Required<SleepInterval>[] {
  const valid = list.filter((s) => {
    const secs = s.endUnix - s.startUnix;
    return Number.isFinite(secs) && secs > 0;
  });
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
  sinceDate: string | null
): PlatformWellnessDay[] {
  const days = new Map<string, PlatformWellnessDay>();
  for (const [date, group] of readings(data.restingHr)) {
    dayOf(days, date).restingHr = lastValue(group);
  }
  for (const [date, group] of readings(data.bodyMass)) {
    dayOf(days, date).weight = lastValue(group);
  }
  for (const [date, group] of readings(data.hrv)) {
    const day = dayOf(days, date);
    day.hrv = group.reduce((sum, r) => sum + r.value, 0) / group.length;
    day.hrvMethod = hrvMethod;
  }
  for (const [date, group] of readings(data.steps ?? [])) {
    dayOf(days, date).steps = group.reduce((sum, r) => sum + r.value, 0);
  }
  const slept = new Map<string, number>();
  for (const block of sleepBlocks(data.sleep)) {
    const date = localDate(block.nightEndUnix, block.utcOffsetSecs);
    slept.set(date, (slept.get(date) ?? 0) + (block.endUnix - block.startUnix));
  }
  for (const [date, secs] of slept) dayOf(days, date).sleepSecs = Math.round(secs);
  return [...days.values()]
    .filter((d) => sinceDate === null || d.date >= sinceDate)
    .sort((a, b) => (a.date < b.date ? -1 : 1));
}

/**
 * Hand the days of one read to the engine. The watermark moves only after the
 * engine took them, so a failed write is read again. `kinds` names the vital
 * types the read covers; one the store has not recorded as read reads the
 * whole history.
 */
export async function syncPlatformWellness(
  read: (sinceDate: string | null) => Promise<WellnessReadings>,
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
  const days = wellnessDays(await read(sinceDate), hrvMethod, sinceDate);
  const last = days[days.length - 1];
  if (last) {
    engine.upsertHealthPlatformWellness(days);
    const after = shiftDate(last.date, 1);
    const next = after < today ? after : today;
    // The window never moves the watermark back.
    if (watermark === null || next > watermark) await store.save(next);
  }
  if (kinds && store.saveKinds && (newKind || held?.length !== kinds.length)) {
    await store.saveKinds([...kinds]);
  }
}
