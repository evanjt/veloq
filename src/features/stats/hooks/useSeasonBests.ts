import { formatDurationHuman, epochDayKeyUtc, formatTimeSince } from '@/shared/format/format';
import {
  bestEffortCheckpointLabel,
  PRIMARY_SPORT_ENGINE_TYPE,
  type PrimarySport,
} from '@/features/fitness';
import { localWallClockToEpochSeconds } from '@/shared/time/startDate';
import type { BestEffortsData, BestEffort as ReadBestEffort } from 'veloqrs';
import type { TFunction } from 'i18next';

/** What the climb read says about the rows behind empty windows. */
export interface ClimbStatus {
  /** Activities whose climb rows are still being computed. */
  owed: number;
  /** Activities whose track has no elevation. */
  sourceExcluded: number;
}

/** The activity a best was set in, as a row names it. */
interface BestActivityLabel {
  name: string;
  /** The start's `YYYY-MM-DD` day. */
  date: string;
}

export interface BestEffort {
  /** The checkpoint in the athlete's language. */
  label: string;
  value: number | null; // watts for power, m/s for pace
  time: number | null; // elapsed time in seconds (pace curves only)
  /** Watts per kilogram beside the watts, for power only. */
  wattsPerKg: number | null;
  activityId: string | undefined;
  /** Empty when the device does not hold the activity, which the row shows as not cached. */
  activity: BestActivityLabel | undefined;
  /** Whether the engine marks the best new since the athlete's last visit. */
  isNew: boolean;
  checkpoint: number; // secs for power, meters for pace
  /** The engine's running pace text per kilometre and per mile, for running only. */
  paceMetricText: string | null;
  paceImperialText: string | null;
}

/** A climbing best as the rows draw it. */
export interface ClimbBest {
  label: string;
  windowS: number;
  /** Vertical metres per hour. */
  vam: number | null;
  wattsPerKg: number | null;
  activityId: string | undefined;
  activity: BestActivityLabel | undefined;
  isNew: boolean;
}

/**
 * The name and date the read gives the activity holding a best, the date written
 * by `dateOf` from the start in epoch seconds. The start is the wall clock stamped
 * as UTC, so a day is read in UTC: a local reading moves a late start onto the
 * next or previous day.
 */
function bestActivityLabel(
  activity: ReadBestEffort['activity'],
  dateOf: (seconds: number) => string
): BestActivityLabel | undefined {
  return activity && { name: activity.name, date: dateOf(activity.date) };
}

/** One sport's bests from the screen read, as the rows draw them. */
export function bestEffortsOf(
  data: BestEffortsData | null | undefined,
  sport: PrimarySport,
  t: TFunction,
  now: number
): BestEffort[] {
  const row = data?.sports.find((s) => s.sport === PRIMARY_SPORT_ENGINE_TYPE[sport]);
  // Power checkpoints are durations, written in the locale's units; pace
  // checkpoints are distances and keep the read's label. A new best's activity
  // reads as the time since its start, so the row says how recent it is.
  return (row?.efforts ?? []).map((e) => ({
    label: bestEffortCheckpointLabel(e, t),
    value: e.value ?? null,
    time: e.time ?? null,
    wattsPerKg: e.wattsPerKg ?? null,
    activityId: e.activityId,
    activity: bestActivityLabel(e.activity, (seconds) =>
      e.isNew ? formatTimeSince(seconds, now) : epochDayKeyUtc(seconds)
    ),
    isNew: e.isNew,
    checkpoint: e.checkpoint,
    paceMetricText: e.paceMetricText ?? null,
    paceImperialText: e.paceImperialText ?? null,
  }));
}

/** One sport's climbing bests from the screen read: Ride and Run have them, Swim does not. */
export function climbBestsOf(
  data: BestEffortsData | null | undefined,
  sport: PrimarySport,
  now: number
): ClimbBest[] {
  const row = data?.climbing.find((c) => c.sport === PRIMARY_SPORT_ENGINE_TYPE[sport]);
  return (row?.bests ?? []).map((b) => ({
    label: formatDurationHuman(b.windowS),
    windowS: b.windowS,
    vam: b.vam ?? null,
    wattsPerKg: b.wattsPerKg ?? null,
    activityId: b.activityId,
    activity: bestActivityLabel(b.activity, (seconds) =>
      b.isNew ? formatTimeSince(seconds, now) : epochDayKeyUtc(seconds)
    ),
    isNew: b.isNew,
  }));
}

/** One sport's owed and excluded counts from the climb read, zero when it has no row. */
export function climbStatusOf(
  data: BestEffortsData | null | undefined,
  sport: PrimarySport
): ClimbStatus {
  const row = data?.climbing.find((c) => c.sport === PRIMARY_SPORT_ENGINE_TYPE[sport]);
  return { owed: row?.owed ?? 0, sourceExcluded: row?.sourceExcluded ?? 0 };
}

/**
 * The clock a new best's age is read against, in the same wall-clock-as-UTC form as the start it
 * is subtracted from. `Date.now()` is a true instant and would be off by the device's offset.
 */
export function wallClockNowMs(): number {
  return localWallClockToEpochSeconds(new Date()) * 1000;
}

export type NewBestSection = 'power' | 'running' | 'swimming' | 'climbing';

/** The sections of the page holding a new best, in the order the page draws them. */
export function newBestSectionsOf(
  data: BestEffortsData | null | undefined,
  climbingShown: boolean
): NewBestSection[] {
  if (!data) return [];
  const sections: NewBestSection[] = [];
  const hasNew = (sport: string) =>
    data.sports.find((s) => s.sport === sport)?.efforts.some((e) => e.isNew) ?? false;
  if (hasNew('Ride')) sections.push('power');
  if (hasNew('Run')) sections.push('running');
  if (hasNew('Swim')) sections.push('swimming');
  if (climbingShown && data.climbing.some((c) => c.bests.some((b) => b.isNew))) {
    sections.push('climbing');
  }
  return sections;
}
