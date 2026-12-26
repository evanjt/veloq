import { isPaceSport, measuresPower } from '@/shared/activity/activityUtils';
import type { DataFieldType, RecordingMode } from '../types';
import type { ActivityType } from '@/types';
import type { SensorMetric } from '@/features/sensors/types';
import { getActivityCategory } from '@/shared/activity/sportCategories';

import { getRecordingMode } from './recordingModes';

/** Every field a data tile can show, in the order the field picker lists them. */
export const ALL_DATA_FIELDS: DataFieldType[] = [
  'speed',
  'avgSpeed',
  'pace',
  'avgPace',
  'distance',
  'heartrate',
  'power',
  'cadence',
  'elevation',
  'elevationGain',
  'calories',
  'movingTime',
  'lapTime',
  'lapDistance',
];

type DataFieldGroupKey = 'speedAndPace' | 'body' | 'power' | 'distanceAndClimbing' | 'timeAndLaps';

interface DataFieldGroup {
  key: DataFieldGroupKey;
  fields: readonly DataFieldType[];
}

/**
 * The field picker's groups, in the order it lists them. Each field belongs to
 * exactly one group, and the groups together hold every field in
 * `ALL_DATA_FIELDS`.
 */
const DATA_FIELD_GROUPS: readonly DataFieldGroup[] = [
  { key: 'speedAndPace', fields: ['speed', 'avgSpeed', 'pace', 'avgPace'] },
  { key: 'body', fields: ['heartrate', 'cadence', 'calories'] },
  { key: 'power', fields: ['power'] },
  { key: 'distanceAndClimbing', fields: ['distance', 'elevation', 'elevationGain'] },
  { key: 'timeAndLaps', fields: ['movingTime', 'lapTime', 'lapDistance'] },
];

/**
 * The given fields sorted into `DATA_FIELD_GROUPS`, each group keeping the order
 * its fields were given in. A group with no field given is left out.
 */
export function groupDataFields(fields: readonly DataFieldType[]): DataFieldGroup[] {
  return DATA_FIELD_GROUPS.flatMap((group) => {
    const members = fields.filter((field) => group.fields.includes(field));
    return members.length > 0 ? [{ key: group.key, fields: members }] : [];
  });
}

/**
 * The most tiles a mode shows. Tiles are half width, so an even cap fills whole
 * rows, and three rows leave the controls below them on a phone.
 */
export const MAX_DATA_FIELDS = 6;

/**
 * What a paired sensor supplies to a recording: the three sensor metrics, and a
 * foot pod, the only source of an indoor run's pace.
 */
export type SuppliedMetric = SensorMetric | 'footPod';

/** The field each supplied metric feeds, so a field with no source can be left out. */
const FIELD_NEEDS: Partial<Record<DataFieldType, SuppliedMetric>> = {
  heartrate: 'heartRate',
  power: 'power',
  cadence: 'cadence',
};

/**
 * The tiles a recording of this sport shows until the athlete chooses otherwise.
 * A tile no paired sensor can fill is left out, and recorded facts take its
 * place. Without `supplied`, every sensor counts as paired.
 */
export function defaultDataFields(
  sport: ActivityType,
  supplied?: readonly SuppliedMetric[]
): DataFieldType[] {
  const wanted = baseDefaults(sport);
  if (supplied === undefined) return wanted;
  const mode = getRecordingMode(sport);
  const has = (metric: SuppliedMetric) => supplied.includes(metric);
  const kept = wanted.filter((field) => {
    const need = FIELD_NEEDS[field];
    if (need !== undefined) return has(need);
    // Indoors nothing but a foot pod measures a pace.
    return !(mode === 'indoor' && field === 'pace' && !has('footPod'));
  });
  if (mode === 'manual' || kept.length === wanted.length) return kept;
  const fill: DataFieldType[] =
    mode === 'indoor'
      ? ['movingTime', 'lapTime']
      : [isPaceSport(sport) ? 'pace' : 'speed', 'distance', 'movingTime', 'elevationGain'];
  for (const field of fill) {
    if (kept.length >= wanted.length) break;
    if (!kept.includes(field)) kept.push(field);
  }
  return kept;
}

function baseDefaults(sport: ActivityType): DataFieldType[] {
  const mode = getRecordingMode(sport);
  if (mode === 'manual') return ['movingTime', 'distance'];
  const effort: DataFieldType = measuresPower(sport)
    ? 'power'
    : isPaceSport(sport)
      ? 'pace'
      : 'calories';
  if (mode === 'indoor') return ['heartrate', effort, 'cadence', 'movingTime'];
  if (isPaceSport(sport)) return ['pace', 'distance', 'heartrate', 'movingTime'];
  return ['speed', 'distance', 'heartrate', measuresPower(sport) ? 'power' : 'movingTime'];
}

/**
 * Where a layout is stored: by mode alone for the layout every family shared
 * before, by mode and sport family once a family has its own.
 */
export function layoutKey(mode: string, sport?: ActivityType | null): string {
  return sport ? `${mode}:${getActivityCategory(sport).toLowerCase()}` : mode;
}

interface LayoutCard {
  mode: 'gps' | 'indoor';
  /** The latest sport recorded in this family and mode, or null where none was. */
  sport: ActivityType | null;
  key: string;
}

/**
 * The layouts the data fields page lists: for each mode, one per sport family
 * the athlete has recorded in it, else the mode's own. `recorded` is latest first.
 */
export function layoutCards(recorded: readonly ActivityType[]): LayoutCard[] {
  return (['gps', 'indoor'] as const).flatMap((mode) => {
    const cards: LayoutCard[] = [];
    for (const sport of recorded) {
      if (getRecordingMode(sport) !== mode) continue;
      const key = layoutKey(mode, sport);
      if (!cards.some((card) => card.key === key)) cards.push({ mode, sport, key });
    }
    return cards.length > 0 ? cards : [{ mode, sport: null, key: mode }];
  });
}

/** The sport whose defaults a mode shows where no sport is in hand, as in settings. */
const MODE_DEFAULT_SPORT: Readonly<Record<RecordingMode, ActivityType>> = {
  gps: 'Ride',
  indoor: 'VirtualRide',
  manual: 'Workout',
};

/**
 * The layout every mode stored before defaults followed the sport. A stored
 * layout equal to one of these was never chosen, so it gives way to the sport.
 */
const UNCHOSEN_LAYOUTS: Readonly<Record<string, readonly DataFieldType[]>> = {
  gps: ['speed', 'distance', 'heartrate', 'power'],
  indoor: ['heartrate', 'power', 'cadence', 'timer'],
  manual: ['timer', 'distance'],
};

/**
 * A stored layout with the elapsed timer tile read as moving time, the header
 * already showing elapsed time. A layout that holds moving time loses the timer.
 */
function withoutTimer(fields: DataFieldType[]): DataFieldType[] {
  if (!fields.includes('timer')) return fields;
  const hasMoving = fields.includes('movingTime');
  return fields.flatMap((f) => (f !== 'timer' ? [f] : hasMoving ? [] : ['movingTime' as const]));
}

/**
 * The stored layouts with every unchosen one dropped, so the sport default shows
 * instead, and the retired timer tile read as moving time.
 */
export function chosenLayouts(
  dataFields: Readonly<Record<string, DataFieldType[]>>
): Record<string, DataFieldType[]> {
  const chosen: Record<string, DataFieldType[]> = {};
  for (const [mode, fields] of Object.entries(dataFields)) {
    const unchosen = UNCHOSEN_LAYOUTS[mode];
    const isUnchosen =
      unchosen !== undefined &&
      Array.isArray(fields) &&
      fields.length === unchosen.length &&
      fields.every((f, i) => f === unchosen[i]);
    if (!isUnchosen) chosen[mode] = Array.isArray(fields) ? withoutTimer(fields) : fields;
  }
  return chosen;
}

/**
 * The sport a mode's layout is edited against: the athlete's latest recording in
 * that mode. Null when the athlete has never recorded one, so the mode default shows.
 */
export function latestSportInMode(
  mode: string,
  recorded: readonly ActivityType[]
): ActivityType | null {
  return recorded.find((sport) => getRecordingMode(sport) === mode) ?? null;
}

/** A layout trimmed to the cap. */
export function capFields(fields: DataFieldType[]): DataFieldType[] {
  return fields.length > MAX_DATA_FIELDS ? fields.slice(0, MAX_DATA_FIELDS) : fields;
}

/**
 * The tiles a mode shows: the sport family's stored layout, else the one stored
 * for the whole mode, else the sport's default, or the mode's own default where
 * no sport is given.
 */
export function fieldsForMode(
  dataFields: Readonly<Record<string, DataFieldType[]>>,
  mode: string,
  sport?: ActivityType | null,
  supplied?: readonly SuppliedMetric[]
): DataFieldType[] {
  const stored = dataFields[layoutKey(mode, sport)] ?? dataFields[mode];
  if (stored) return capFields(stored);
  if (sport) return defaultDataFields(sport, supplied);
  return Object.hasOwn(MODE_DEFAULT_SPORT, mode)
    ? defaultDataFields(MODE_DEFAULT_SPORT[mode as RecordingMode])
    : [];
}

/**
 * The layout with `field` in tile `index`. A field already shown in another tile
 * swaps places with the one it displaces, so no field appears twice. Returns the
 * same array when nothing changes or the tile is outside the layout.
 */
export function placeFieldInSlot(
  fields: DataFieldType[],
  index: number,
  field: DataFieldType
): DataFieldType[] {
  if (!Number.isInteger(index) || index < 0) return fields;
  const displaced = fields[index];
  if (displaced === undefined || displaced === field) return fields;
  const next = [...fields];
  const existing = next.indexOf(field);
  if (existing >= 0) next[existing] = displaced;
  next[index] = field;
  return next;
}
