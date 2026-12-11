/**
 * Reads the vitals Apple Health holds and hands the engine one record per day.
 *
 * The platform is a port, so the read logic holds no native import. A day is
 * the local calendar day of the reading. A night of sleep belongs to the day
 * it ends, and its stages are summed, with time two sources both recorded
 * counted once. SDNN is the day's mean, stored with the
 * method `sdnn` so it is never compared with an RMSSD day. Resting heart rate
 * is the day's last reading, body mass the day's last weighing. Sleep score,
 * load and self-report are not Apple Health's to give and are never sent.
 *
 * The engine fills only the fields a day holds none of, so a day another
 * source wrote is kept. The watermark keeps a settled day from being read
 * again: it moves to the day after the last one handed over, and never past
 * today, which can still gain readings.
 */

import { epochDayKeyUtc } from '@/shared/format/format';

const APPLE_HRV_METHOD = 'sdnn';

/** One reading, with the offset of the zone it was taken in. */
interface AppleReading {
  unix: number;
  value: number;
  utcOffsetSecs: number;
}

/** One interval of the asleep stages (core, deep, REM or unspecified). */
interface AppleSleepInterval {
  startUnix: number;
  endUnix: number;
  utcOffsetSecs: number;
}

export interface AppleWellnessRead {
  /** Beats per minute. */
  restingHr: AppleReading[];
  /** Milliseconds. */
  sdnn: AppleReading[];
  /** Kilograms. */
  bodyMass: AppleReading[];
  sleep: AppleSleepInterval[];
}

export interface AppleWellnessPlatform {
  /** Whether the athlete granted the wellness types; false asks for nothing. */
  wellnessGranted(): Promise<boolean>;
  /** Readings from the local day `sinceDate` (YYYY-MM-DD) on; all of them when null. */
  readWellness(query: { sinceDate: string | null }): Promise<AppleWellnessRead>;
}

/** One day as the engine's platform wellness write takes it. */
export interface PlatformWellnessDay {
  date: string;
  hrv?: number;
  hrvMethod?: string;
  restingHr?: number;
  weight?: number;
  sleepSecs?: number;
}

export interface AppleWellnessEngine {
  upsertHealthPlatformWellness(days: PlatformWellnessDay[]): void;
}

export interface AppleWellnessStore {
  load(): Promise<string | null>;
  save(day: string): Promise<void>;
}

function localDate(unix: number, utcOffsetSecs: number): string {
  return epochDayKeyUtc(unix + utcOffsetSecs);
}

function nextDate(date: string): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + 86400_000).toISOString().slice(0, 10);
}

function dayOf(days: Map<string, PlatformWellnessDay>, date: string): PlatformWellnessDay {
  let day = days.get(date);
  if (!day) {
    day = { date };
    days.set(date, day);
  }
  return day;
}

function lastValue(group: AppleReading[]): number {
  return group.reduce((_, r) => r.value, Number.NaN);
}

function readings(list: AppleReading[]): Map<string, AppleReading[]> {
  const byDay = new Map<string, AppleReading[]>();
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
 * stages of one source keep summing. A merged block takes the offset of the
 * interval that ends it, so it lands on the day it ends.
 */
function sleepBlocks(list: AppleSleepInterval[]): AppleSleepInterval[] {
  const valid = list.filter((s) => {
    const secs = s.endUnix - s.startUnix;
    return Number.isFinite(secs) && secs > 0;
  });
  valid.sort((a, b) => a.startUnix - b.startUnix);
  const blocks: AppleSleepInterval[] = [];
  for (const s of valid) {
    const last = blocks[blocks.length - 1];
    if (last && s.startUnix < last.endUnix) {
      if (s.endUnix > last.endUnix) {
        last.endUnix = s.endUnix;
        last.utcOffsetSecs = s.utcOffsetSecs;
      }
    } else {
      blocks.push({ ...s });
    }
  }
  return blocks;
}

/** The days a read holds, oldest first, from `sinceDate` on. */
function wellnessDays(data: AppleWellnessRead, sinceDate: string | null): PlatformWellnessDay[] {
  const days = new Map<string, PlatformWellnessDay>();
  for (const [date, group] of readings(data.restingHr)) {
    dayOf(days, date).restingHr = lastValue(group);
  }
  for (const [date, group] of readings(data.bodyMass)) {
    dayOf(days, date).weight = lastValue(group);
  }
  for (const [date, group] of readings(data.sdnn)) {
    const day = dayOf(days, date);
    day.hrv = group.reduce((sum, r) => sum + r.value, 0) / group.length;
    day.hrvMethod = APPLE_HRV_METHOD;
  }
  const slept = new Map<string, number>();
  for (const block of sleepBlocks(data.sleep)) {
    const date = localDate(block.endUnix, block.utcOffsetSecs);
    slept.set(date, (slept.get(date) ?? 0) + (block.endUnix - block.startUnix));
  }
  for (const [date, secs] of slept) dayOf(days, date).sleepSecs = Math.round(secs);
  return [...days.values()]
    .filter((d) => sinceDate === null || d.date >= sinceDate)
    .sort((a, b) => (a.date < b.date ? -1 : 1));
}

/**
 * Run one read. A denied grant reads nothing and writes nothing. The watermark
 * moves only after the engine took the days, so a failed write is read again.
 */
export async function syncAppleWellness(
  platform: AppleWellnessPlatform,
  engine: AppleWellnessEngine,
  store: AppleWellnessStore,
  today: string
): Promise<void> {
  if (!(await platform.wellnessGranted())) return;
  const sinceDate = await store.load();
  const days = wellnessDays(await platform.readWellness({ sinceDate }), sinceDate);
  const last = days[days.length - 1];
  if (!last) return;
  engine.upsertHealthPlatformWellness(days);
  const after = nextDate(last.date);
  await store.save(after < today ? after : today);
}
