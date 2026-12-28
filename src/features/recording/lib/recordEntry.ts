/**
 * What the record entry screen offers before a ride: the sport Start begins,
 * the icon row beside it, and the route a Start takes.
 *
 * The screen is the recording, before it begins. One Start labelled with the sport, the
 * recent sports as icons and the full list behind More, so the choice never
 * owns the screen.
 */
import type { RoutePath } from '@/shared/app/navigation';
import { FfiPlanOwner, type FfiPlannedEvent, type FfiStepBlock, type FfiWeekPlanLine } from 'veloqrs';
import { planLine, type PlanLine } from './planFollow';
import type { ActivityType } from '@/types';
import type { LocationPrecision } from '@/shared/app/permissions/locationGrant';
import { isAnsweredLine, isAnsweredWorkout, isDoableLine } from '@/features/home/light';

import { ENTRY_SCREEN_ENTRY } from './armCountdown';
import { canRecordSport } from './recordingModes';
import { gpsQuality } from './gpsQuality';
import { sportIcon } from '@/shared/activity/sportIcon';
import { SPORT_FAMILIES } from '@/shared/native/sportTaxonomy.generated';

/** The sports offered before the athlete has recorded anything. */
const DEFAULT_ENTRY_SPORTS: readonly ActivityType[] = ['Ride', 'Run', 'Walk', 'Hike'];

/** Icons shown beside More. Enough to hold a week's habits on a narrow phone. */
const ENTRY_CHIP_COUNT = 4;

/**
 * The sport Start begins before the athlete chooses one: the last one recorded, then the
 * library's most common sport the recorder can start, then Ride for an empty library.
 */
export function defaultEntrySport(
  recent: readonly ActivityType[],
  library: readonly ActivityType[]
): ActivityType {
  return recent[0] ?? library.find(canRecordSport) ?? DEFAULT_ENTRY_SPORTS[0];
}

/** The families a tapped sport may stand in for a planned one, by the engine's taxonomy. */
const PLAN_FAMILIES: readonly (readonly string[])[] = [
  SPORT_FAMILIES.cycling,
  SPORT_FAMILIES.running,
];

/**
 * The sport a plan row starts. A tapped sport starts the plan only within its family, so an indoor
 * ride keeps the plan. Any other tap, or none, starts the plan's own sport, since a default must
 * never turn an outdoor plan into one with no GPS.
 */
export function planStartSport(tapped: ActivityType | null, planned: ActivityType): ActivityType {
  if (tapped == null) return planned;
  const sameFamily = PLAN_FAMILIES.some(
    (family) => family.includes(tapped) && family.includes(planned)
  );
  return sameFamily ? tapped : planned;
}

/** What a sport's icon looks like: its glyph and badge. Two sports that match are one cell. */
function iconLook(type: ActivityType): string {
  const { glyph, badge } = sportIcon(type);
  return `${glyph}/${badge ?? ''}`;
}

/**
 * The icon row. The recent sports, most recent first, then the sports the library holds most
 * activities in, then the fixed defaults. A sport whose glyph and badge another already shows
 * is left out, and the chosen sport takes its look-alike's place. The chosen sport is always
 * in the row, so a pick from More is shown as the one Start begins.
 */
export function entrySportChips(
  recent: readonly ActivityType[],
  chosen: ActivityType,
  library: readonly ActivityType[] = [],
  count: number = ENTRY_CHIP_COUNT
): ActivityType[] {
  const chosenLook = iconLook(chosen);
  const seen = new Set<string>();
  const row: ActivityType[] = [];
  for (const type of new Set([...recent, ...library, ...DEFAULT_ENTRY_SPORTS])) {
    const shown = type !== chosen && iconLook(type) === chosenLook ? chosen : type;
    const look = iconLook(shown);
    if (seen.has(look)) continue;
    seen.add(look);
    row.push(shown);
  }
  const base = row.slice(0, count);
  if (base.includes(chosen)) return base;
  return [chosen, ...base.slice(0, count - 1)];
}

/**
 * The route a Start takes: the recording screen, which begins on arrival. A
 * source's workout travels as its event number, and a line of the athlete's
 * week plan as its key, apart from it: only the number is ever sent to the source.
 */
export function recordingEntryHref(
  type: ActivityType,
  pairedEventId?: number,
  lineId?: string
): RoutePath {
  const paired = pairedEventId != null ? `&pairedEventId=${pairedEventId}` : '';
  const line = lineId ? `&lineId=${encodeURIComponent(lineId)}` : '';
  return `/recording/${type}?from=${ENTRY_SCREEN_ENTRY}${paired}${line}`;
}

/**
 * The entry a plan row starts: an own line by its key, a received entry by its event number,
 * which a copy changed in Veloq does not send.
 */
export function planEntryHref(entry: {
  sport: string;
  eventId?: number | null | undefined;
  changedHere?: unknown;
  line?: { id: string } | null | undefined;
}): RoutePath {
  const type = entry.sport as ActivityType;
  if (entry.line) return recordingEntryHref(type, undefined, entry.line.id);
  return recordingEntryHref(type, entry.changedHere ? undefined : (entry.eventId ?? undefined));
}

/**
 * The plan entry a recording was opened for, by the id its address carries: a line's key is the
 * athlete's own, an event number is the source's.
 */
export function plannedEntryRef(
  pairedEventId: number | undefined,
  lineId: string | undefined
): { owner: FfiPlanOwner; key: string } | null {
  if (lineId) return { owner: FfiPlanOwner.Athlete, key: lineId };
  if (pairedEventId != null) return { owner: FfiPlanOwner.Source, key: String(pairedEventId) };
  return null;
}

/**
 * `servicesOff` is the device's own location switch, apart from the app's
 * permission: Android grants the permission with the switch off and sends no
 * fix, and iOS reports the permission denied.
 */
export type EntryGpsState = 'checking' | 'ready' | 'weak' | 'approximate' | 'none' | 'servicesOff';

/**
 * What a fix says about readiness: ready when the recording would keep it. A fix
 * with no accuracy is not a ready one. An approximate grant is its own state
 * whatever the fix: its fixes are too coarse for the recording to keep, and the
 * cause is the setting, not the sky.
 */
export function entryGpsState(
  accuracy: number | null | undefined,
  rejectThreshold: number,
  precision: LocationPrecision = 'precise'
): EntryGpsState {
  if (precision === 'approximate') return 'approximate';
  const quality = gpsQuality(accuracy, rejectThreshold);
  return quality === 'good' || quality === 'coarse' ? 'ready' : 'weak';
}

/** What the entry screen knows about location before a ride. */
interface EntryGpsInput {
  /** The device's location switch, null until it has been read. */
  servicesEnabled: boolean | null;
  permission: 'unknown' | 'granted' | 'denied';
  /** The latest fix, null before the first. */
  fix: { accuracy: number | null } | null;
  /** The first fix has taken longer than the screen waits for one. */
  timedOut: boolean;
  /** How precise the granted location is; precise until the grant is read. */
  precision: LocationPrecision;
  /** Metres past which the recording discards a fix. */
  rejectThreshold: number;
}

/**
 * The GPS state the entry screen shows. The switch comes first: with it off no
 * fix will come and a permission reads as denied, so naming either would send
 * the athlete to the wrong place.
 */
export function resolveEntryGps({
  servicesEnabled,
  permission,
  fix,
  timedOut,
  precision,
  rejectThreshold,
}: EntryGpsInput): EntryGpsState {
  if (servicesEnabled === false) return 'servicesOff';
  if (permission === 'denied') return 'none';
  if (fix) return entryGpsState(fix.accuracy, rejectThreshold, precision);
  // An approximate grant is known before any fix, so it does not wait out the timeout.
  if (timedOut || precision === 'approximate')
    return entryGpsState(null, rejectThreshold, precision);
  return 'checking';
}

/**
 * The lines of the athlete's week plan the record screen offers with Start:
 * today's sessions and races, and the ones on no day of the week, less any
 * already recorded from.
 * `lines` is the week as the engine lists it and `today` is `YYYY-MM-DD`.
 */
export function startableLines(
  lines: readonly FfiWeekPlanLine[],
  today: string
): FfiWeekPlanLine[] {
  return lines.filter(
    (line) =>
      isDoableLine(line) && !isAnsweredLine(line) && (line.day == null || line.day === today)
  );
}

/**
 * The source's workouts the record screen offers with Start: those no activity has answered.
 * A paired workout is done, and a second recording of it would name the same event.
 */
export function startableWorkouts(events: readonly FfiPlannedEvent[]): FfiPlannedEvent[] {
  return events.filter((event) => !isAnsweredWorkout(event));
}

/** Where a strength session started from a line takes its sets from. */
interface LineStrengthStart {
  kind: 'Entry' | 'Activity';
  id: string;
}

/**
 * A line holding a workout starts from its own copy, named by the line, and never from the
 * saved workout it was copied from. A copied session starts from the one it was copied from.
 * A line of text alone starts a plain recording of its sport.
 */
export function lineStrengthStart(line: FfiWeekPlanLine): LineStrengthStart | null {
  if (line.workoutId) return { kind: 'Entry', id: line.id };
  if (line.copiedFromActivityId) return { kind: 'Activity', id: line.copiedFromActivityId };
  return null;
}

/**
 * The steps a recording of a line follows, as the engine reads them with their targets and bar:
 * its own workout's steps, or its words' once the athlete accepted them. Null for a line with
 * nothing to follow. A swim is listed by its steps and never counted down by distance, so a step
 * set by distance waits for the athlete.
 */
export function followableLine(
  line: FfiWeekPlanLine | undefined
): { name: string; lines: PlanLine[]; bar: FfiStepBlock[] } | null {
  if (!line?.lines?.length) return null;
  const swim = line.sport === 'Swim' || line.sport === 'OpenWaterSwim';
  const lines = line.lines.map((step): PlanLine => {
    const followed = planLine(step);
    if (!swim || followed.distanceMetres == null) return followed;
    const { distanceMetres: _byDistance, ...waits } = followed;
    return { ...waits, durationSeconds: null };
  });
  return { name: line.text || (line.savedWorkoutName ?? ''), lines, bar: line.bar ?? [] };
}
