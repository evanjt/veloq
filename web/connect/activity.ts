// What the activity page draws from the phone's detail reads: the chart's
// series decoded from the engine's float buffers, and the lap and section rows
// of the right column. Pure, so a test drives it without a browser.

import { changeCopy } from '@/features/routes/lib/sectionChangeCopy';
import type { ChartData } from './chart';
import type { Detail } from './feedReads';
import type { Facts } from './pages/ActivityPage';
import {
  cadenceUnitLabel,
  totalClock,
  attemptTime,
  km,
  kmh,
  speedOf,
  unitSystemNow,
  climb,
  temperature,
} from './format';
import { bytesOf, PACKED_STREAMS_FROM } from './link';
import { decodeSeries } from '../../modules/veloqrs/src/series';
import type { ParseKeys, TFunction } from 'i18next';
import type {
  FfiActivityRange,
  FfiActivityRecord,
  FfiSourceKind,
  FfiFilledSeries,
  FfiSuppliedPart,
  Methods,
} from './schema';

export type Streams = Methods['activity.streams']['result'];
export type Laps = Methods['activity.intervals']['result'];
export type DetailData = Methods['activity.detail']['result'];

/**
 * The stream selection the phone's own detail charts ask for. The engine keys
 * a stored body on this exact list, so the link asks the same one.
 */
export const DETAIL_STREAM_TYPES = [
  'latlng',
  'altitude',
  'fixed_altitude',
  'heartrate',
  'watts',
  'cadence',
  'distance',
  'time',
  'velocity_smooth',
  'grade_smooth',
  'temp',
  'w_bal',
  'ga_velocity',
];

/** The chart's series name for each stream the engine sends. */
const SERIES: [name: string, field: Exclude<keyof Streams, 'noElevation' | 'elevationOwed'>][] = [
  ['altitude', 'altitude'],
  ['heartrate', 'heartrate'],
  ['watts', 'watts'],
  ['cadence', 'cadence'],
  ['velocity', 'velocitySmooth'],
  ['grade', 'gradeSmooth'],
  ['temp', 'temp'],
  ['wbal', 'wbal'],
  ['gap', 'gap'],
];

/** A run of 64-bit floats the engine wrote as its little-endian bytes. */
export function doublesOf(text: string): number[] {
  const bytes = bytesOf(text);
  const view = new DataView(bytes.buffer);
  return Array.from({ length: Math.floor(bytes.length / 8) }, (_, at) =>
    view.getFloat64(at * 8, true)
  );
}

/** What the page asks `activity.streams` for an activity: packed when the phone answers packed. */
export function streamsAsk(queries: { speaks(version: number): boolean }, id: string) {
  return { id, types: DETAIL_STREAM_TYPES, packed: queries.speaks(PACKED_STREAMS_FROM) };
}

/**
 * Every read the activity page asks for one activity, as it asks them: the
 * series, laps, detail and record it reads together, then the summary, the
 * strength sets and the neighbours. The sync fills the copy with these, so a
 * read the page adds here is kept without a second list.
 */
export function activityPageAsks(queries: { speaks(version: number): boolean }, id: string) {
  return {
    together: [
      { method: 'activity.streams', args: streamsAsk(queries, id) },
      { method: 'activity.intervals', args: { id } },
      { method: 'activity.detail', args: { id } },
      { method: 'activity.record', args: { id } },
    ],
    summary: { id },
    exerciseSets: { id },
    neighbours: { id },
  } satisfies {
    together: { method: keyof Methods; args: object }[];
    summary: Methods['activity.summary']['params'];
    exerciseSets: Methods['activity.exerciseSets']['params'];
    neighbours: Methods['activity.neighbours']['params'];
  };
}

/** The activity page's reads of one activity as one list, in the order the page asks them. */
export function activityReads(
  queries: { speaks(version: number): boolean },
  id: string
): { method: keyof Methods; args: object }[] {
  const asks = activityPageAsks(queries, id);
  return [
    ...asks.together,
    { method: 'activity.summary', args: asks.summary },
    { method: 'activity.exerciseSets', args: asks.exerciseSets },
    { method: 'activity.neighbours', args: asks.neighbours },
  ];
}

/** A series the engine answered in the store's quantised encoding, a gap being NaN. */
export function packedOf(text: string): number[] {
  if (text === '') return [];
  return decodeSeries(bytesOf(text)) ?? [];
}

/**
 * The chart's data from a stream answer, or null when the activity has no
 * time axis to draw against. A series of another length than the time axis is
 * dropped rather than drawn against the wrong samples. `packed` says the
 * answer was asked packed.
 */
export function chartDataOf(streams: Streams | undefined, packed = false): ChartData | null {
  if (!streams) return null;
  const read = packed ? packedOf : doublesOf;
  const time = read(streams.time);
  if (time.length === 0) return null;
  const distance = read(streams.distance);
  const series: Record<string, readonly number[]> = {};
  for (const [name, field] of SERIES) {
    const values = read(streams[field]);
    if (values.length === time.length) series[name] = values;
  }
  return {
    time,
    distance: distance.length === time.length ? distance : time.map(() => 0),
    series,
    ...(streams.noElevation ? { noElevation: true } : {}),
    ...(streams.elevationOwed ? { elevationOwed: true } : {}),
  };
}

const OTHER_KIND: ParseKeys = 'intervalTypes.other.long';

/**
 * A lap's type in the locale, the words the phone's interval table reads. An
 * unknown kind reads as other.
 */
const KIND: Record<string, ParseKeys> = {
  work: 'intervalTypes.work.long',
  recovery: 'intervalTypes.recovery.long',
  rest: 'intervalTypes.rest.long',
  warmup: 'intervalTypes.warmup.long',
  cooldown: 'intervalTypes.cooldown.long',
  activeRecovery: 'intervalTypes.activeRecovery.long',
  lap: 'intervalTypes.lap.long',
  other: OTHER_KIND,
};

type Portion = { from: number; to: number };

/** Whether a sample index lies within a section's portion of the ride. */
export const portionHolds = (portion: Portion | undefined, index: number | null) =>
  portion !== undefined && index !== null && index >= portion.from && index <= portion.to;

/** The rows whose portion meets the brushed samples; every row while no range is set, and a row with no portion only then. */
export function rowsInRange<T extends { portion?: Portion }>(
  rows: readonly T[],
  range: { from: number; to: number } | null
): T[] {
  if (!range) return [...rows];
  return rows.filter(
    (row) =>
      row.portion !== undefined && row.portion.from <= range.to && row.portion.to >= range.from
  );
}

/** A zone band as a value is placed against it: its zone and its upper edge, null for the open top band. */
type Band = { zone: number; max: number | null };

/**
 * The zone a value falls in. A band holds its lower edge and not its upper one,
 * so a value on an edge belongs to the band above it. A value at or above every
 * upper edge falls in the last band. No value, or no bands, places nothing.
 */
function bandOf(value: number | null | undefined, bands: readonly Band[]): number | undefined {
  if (value == null || !Number.isFinite(value)) return undefined;
  const band = bands.find((b) => b.max == null || value < b.max) ?? bands[bands.length - 1];
  return band?.zone;
}

/** A short time with its seconds, `0:45`; null for none. */
const durationOf = (seconds: number | null | undefined) =>
  seconds == null ? null : attemptTime(seconds);

const rowOf = (
  section: { id: string; name: string | null; distanceMeters: number },
  portion?: Portion
) => {
  const distance = km(section.distanceMeters);
  return {
    id: section.id,
    name: section.name ?? section.id,
    ...(distance ? { detail: distance } : {}),
    ...(portion ? { portion } : {}),
  };
};

const signedFigure = (value: number) => `${value < 0 ? '-' : '+'}${Math.abs(value).toFixed(1)}`;

/** The figure each row of the activity's grouped stats stands for. */
export type StatKey =
  | 'distance'
  | 'movingTime'
  | 'elapsedTime'
  | 'climbing'
  | 'averageSpeed'
  | 'topSpeed'
  | 'averageHr'
  | 'maxHr'
  | 'averagePower'
  | 'maxPower'
  | 'descent'
  | 'averageGrade'
  | 'normalisedPower'
  | 'averagePace'
  | 'averageCadence'
  | 'trainingLoad'
  | 'fitness'
  | 'fatigue'
  | 'form'
  | 'calories'
  | 'temperature'
  | 'wind'
  | 'newGround';

export type StatGroupKey =
  | 'time'
  | 'speed'
  | 'heartRate'
  | 'power'
  | 'cadence'
  | 'load'
  | 'energy'
  | 'conditions'
  | 'newGround';

export type StatGroup = { key: StatGroupKey; rows: { key: StatKey; value: string }[] };

const whole = (value: number | null | undefined, unit: string) =>
  value == null || !Number.isFinite(value) ? null : `${Math.round(value)} ${unit}`;

/**
 * The stats beside the map, in groups: time and distance, speed, heart rate,
 * power, load with the fitness impact, energy, conditions and new ground. A
 * figure the activity does not carry is left out and so is a group with none;
 * nothing is drawn before the record has answered.
 */
export function statGroups(input: {
  record: FfiActivityRecord | null | undefined;
  summary: Detail | undefined;
  detail: DetailData | undefined;
}): StatGroup[] {
  const { record, summary, detail } = input;
  if (!record) return [];
  const impact = detail?.fitnessImpact;
  const ground = detail?.highlights?.newGround?.find((entry) => entry.activityId === record.id);
  const groups: [StatGroupKey, [StatKey, string | null | undefined][]][] = [
    [
      'time',
      [
        ['distance', km(record.distance || null)],
        ['movingTime', totalClock(summary?.movingTime)],
        ['elapsedTime', totalClock(summary?.elapsedTime)],
        ['climbing', record.elevationGain ? climb(record.elevationGain) : null],
      ],
    ],
    [
      'speed',
      [
        [
          'averageSpeed',
          speedOf(
            record.sportType,
            summary?.shownAverageSpeed ?? summary?.averageSpeed,
            summary?.shownAveragePaceMetricText,
            summary?.shownAveragePaceImperialText
          ),
        ],
        [
          'topSpeed',
          speedOf(
            record.sportType,
            summary?.maxSpeed,
            summary?.maxPaceMetricText,
            summary?.maxPaceImperialText
          ),
        ],
      ],
    ],
    [
      'heartRate',
      [
        ['averageHr', whole(record.avgHr, 'bpm')],
        ['maxHr', whole(record.maxHr, 'bpm')],
      ],
    ],
    [
      'power',
      [
        ['averagePower', whole(record.avgPower, 'W')],
        ['maxPower', whole(record.maxPower, 'W')],
      ],
    ],
    [
      'load',
      [
        [
          'trainingLoad',
          record.trainingLoad == null ? null : String(Math.round(record.trainingLoad)),
        ],
        ['fitness', impact ? signedFigure(impact.fitness) : null],
        ['fatigue', impact ? signedFigure(impact.fatigue) : null],
        ['form', impact ? signedFigure(impact.form) : null],
      ],
    ],
    ['energy', [['calories', whole(record.calories, 'kcal')]]],
    [
      'conditions',
      [
        ['temperature', temperature(record.weatherTemp ?? record.sensorTemp)],
        ['wind', record.windSpeed == null ? null : kmh(record.windSpeed)],
      ],
    ],
    ['newGround', [['newGround', ground ? `${Math.round(ground.fraction * 100)} %` : null]]],
  ];
  return groups.flatMap(([key, rows]) => {
    const kept = rows.flatMap(([row, value]) => (value ? [{ key: row, value }] : []));
    return kept.length > 0 ? [{ key, rows: kept }] : [];
  });
}

const LEADING: readonly (readonly StatKey[])[] = [
  ['distance'],
  ['movingTime'],
  ['climbing'],
  ['averagePower', 'averageSpeed'],
  ['averageHr'],
  ['trainingLoad'],
];

/**
 * The figures that lead the page, one tile each: distance, moving time,
 * climbing, average power (average speed where there is none), average heart
 * rate and load. A figure the activity does not carry is left out.
 */
export function keyFigures(groups: readonly StatGroup[]): { key: StatKey; value: string }[] {
  const rows = new Map(groups.flatMap((group) => group.rows.map((row) => [row.key, row] as const)));
  return LEADING.flatMap((choices) => {
    const row = choices.map((key) => rows.get(key)).find((found) => found !== undefined);
    return row ? [row] : [];
  });
}

/**
 * The figures the engine gave for a part of an activity, in the page's own stat
 * groups. A figure the engine left out is left out here, and so is a group with none.
 */
export function rangeGroups(range: FfiActivityRange | null | undefined): StatGroup[] {
  if (!range) return [];
  const imperial = unitSystemNow() === 'imperial';
  const groups: [StatGroupKey, [StatKey, string | null | undefined][]][] = [
    [
      'time',
      [
        ['distance', km(range.distance || null)],
        ['movingTime', durationOf(range.movingSeconds)],
        ['elapsedTime', durationOf(range.elapsedSeconds)],
        ['climbing', climb(range.climb)],
        ['descent', climb(range.descent)],
        [
          'averageGrade',
          range.averageGrade == null ? null : `${Math.round(range.averageGrade * 10) / 10} %`,
        ],
      ],
    ],
    [
      'speed',
      [
        ['averageSpeed', kmh(range.averageSpeed)],
        ['averagePace', range.pace ? (imperial ? range.pace.imperial : range.pace.metric) : null],
      ],
    ],
    [
      'heartRate',
      [
        ['averageHr', whole(range.averageHeartRate, 'bpm')],
        ['maxHr', whole(range.maxHeartRate, 'bpm')],
      ],
    ],
    [
      'power',
      [
        ['averagePower', whole(range.averageWatts, 'W')],
        ['maxPower', whole(range.maxWatts, 'W')],
        ['normalisedPower', whole(range.normalisedPower, 'W')],
      ],
    ],
    [
      'cadence',
      [['averageCadence', whole(range.averageCadence, cadenceUnitLabel(range.cadenceUnit))]],
    ],
  ];
  return groups.flatMap(([key, rows]) => {
    const kept = rows.flatMap(([row, value]) => (value ? [{ key: row, value }] : []));
    return kept.length > 0 ? [{ key, rows: kept }] : [];
  });
}

/** What the phone answers when asked for an activity's GPX file. */
export interface ActivityGpxAnswer {
  outcome: string;
  file?: { filename: string; content: string } | null;
}

/**
 * The file to save from the phone's GPX answer: only when it is ready. A track
 * that is missing or that the export privacy trim removed saves nothing, and
 * the file the phone wrote is saved as it is, so the browser's copy holds the
 * same bytes as the phone's own share.
 */
export function gpxToSave(
  answer: ActivityGpxAnswer | null | undefined
): { filename: string; content: string } | null {
  if (answer?.outcome !== 'ready' || !answer.file) return null;
  return answer.file;
}

/** What the phone answers when asked for an activity's FIT file; the bytes are base64. */
export interface ActivityFitAnswer {
  outcome: string;
  file?: { filename: string; content: string } | null;
}

/**
 * The file to save from the phone's FIT answer: only when it is ready. The
 * bytes are the ones the phone wrote, so the browser's copy is the phone's own.
 */
export function fitToSave(
  answer: ActivityFitAnswer | null | undefined
): { filename: string; bytes: Uint8Array<ArrayBuffer> } | null {
  if (answer?.outcome !== 'ready' || !answer.file) return null;
  return { filename: answer.file.filename, bytes: bytesOf(answer.file.content) };
}

const signed = (value: number) => `${value < 0 ? '-' : '+'}${Math.abs(value).toFixed(1)}`;

/**
 * The line a ride names its one source with. The page reads its own bundle,
 * which carries no `activity` namespace, so the lines are its own.
 */
const PROVENANCE_KEYS = {
  intervals: 'connectPage.activity.provenance.intervals',
  garmin: 'connectPage.activity.provenance.garminOnPhone',
  files: 'connectPage.activity.provenance.fileOnPhone',
  phone: 'connectPage.activity.provenance.phone',
  healthConnect: 'connectPage.activity.provenance.healthConnect',
  appleHealth: 'connectPage.activity.provenance.appleHealth',
} as const satisfies Record<FfiSourceKind, ParseKeys>;

/** Each part a source can give, as the phone's list of parts names it. */
const PART_KEYS = {
  track: 'connectPage.activity.provenance.part.track',
  series: 'connectPage.activity.provenance.part.series',
  laps: 'connectPage.activity.provenance.part.laps',
  figures: 'connectPage.activity.provenance.part.figures',
  zones: 'connectPage.activity.provenance.part.zones',
  strength: 'connectPage.activity.provenance.part.strength',
  body: 'connectPage.activity.provenance.part.body',
} as const;

/** How each source reads after "from" in the list of parts, as the phone's list does. */
const FROM_KEYS = {
  intervals: 'connectPage.activity.provenance.from.intervals',
  garmin: 'connectPage.activity.provenance.from.garmin',
  files: 'connectPage.activity.provenance.from.files',
  phone: 'connectPage.activity.provenance.from.phone',
  healthConnect: 'connectPage.activity.provenance.from.healthConnect',
  appleHealth: 'connectPage.activity.provenance.from.appleHealth',
} as const satisfies Record<FfiSourceKind, ParseKeys>;

/**
 * The text that says where a ride's data came from, in the phone's words. When
 * more than one source gave parts, each part is named with its source, a part
 * with no words left out. Otherwise the ride's one source is named. Null when
 * there is nothing to say. The header and the figures both read this, so the
 * two never disagree.
 */
export function sourceTextOf(
  provenance: FfiSourceKind | null | undefined,
  suppliedParts: readonly FfiSuppliedPart[] | null | undefined,
  t: TFunction,
  filledSeries?: readonly FfiFilledSeries[] | null
): string | null {
  const filledFrom = (filledSeries ?? []).map((filled) => ({
    part: 'series',
    source: filled.source,
  }));
  const parts = [...(suppliedParts ?? []), ...filledFrom]
    .flatMap((held) =>
      Object.hasOwn(PART_KEYS, held.part)
        ? [{ key: PART_KEYS[held.part as keyof typeof PART_KEYS], source: held.source }]
        : []
    )
    .filter(
      (held, at, all) =>
        all.findIndex((other) => other.key === held.key && other.source === held.source) === at
    );
  if (new Set(parts.map((held) => held.source)).size > 1) {
    return parts
      .map((held) =>
        t('connectPage.activity.provenance.partFrom', {
          part: t(held.key),
          source: t(FROM_KEYS[held.source]),
        })
      )
      .join(' ');
  }
  return provenance ? t(PROVENANCE_KEYS[provenance]) : null;
}

/**
 * One row per pass over a section, in the order the track meets them: the lap
 * time, the podium place, whether it is the record, and the section's history
 * of times with this pass marked.
 */
function passesOf(
  detail: DetailData | undefined,
  activityId?: string
): NonNullable<Facts['passes']> {
  return [...(detail?.encounters ?? [])]
    .sort((a, b) => a.startIndex - b.startIndex)
    .map((pass) => {
      const at = activityId ? pass.historyActivityIds.indexOf(activityId) : -1;
      return {
        key: `${pass.sectionId}:${pass.direction}:${pass.startIndex}`,
        id: pass.sectionId,
        name: pass.sectionName || pass.sectionId,
        lapTime: attemptTime(pass.lapTime),
        rank: pass.rank,
        pr: pass.isPr,
        history: pass.historyTimes,
        current: at >= 0 ? at : pass.historyTimes.length - 1,
      };
    });
}

/** Where this activity stands on each route it belongs to: the best and mean times and the gap from this one's moving time to the best. */
function standingOf(
  detail: DetailData | undefined,
  movingTime?: number | null
): NonNullable<Facts['standing']> {
  return (detail?.routeGroups ?? []).map((group) => ({
    id: group.groupId,
    name: group.customName ?? group.groupId,
    rides: String(group.activityIds.length),
    best: group.bestTime == null ? '' : attemptTime(group.bestTime),
    average: group.avgTime == null ? '' : attemptTime(group.avgTime),
    gap:
      group.bestTime == null || movingTime == null
        ? ''
        : `${movingTime - group.bestTime < 0 ? '-' : '+'}${attemptTime(Math.abs(movingTime - group.bestTime))}`,
    bestActivityId: group.bestActivityId,
  }));
}

type LapOf = NonNullable<NonNullable<Laps['intervals']>['intervals']>[number];

/**
 * A lap's pace as the engine wrote it, per kilometre or mile (per 100 m or
 * 100 yd for a swim); a sport read as a speed has no pace text, so its mean
 * speed is written instead. Undefined when the lap has neither.
 */
function paceOf(lap: LapOf, imperial: boolean): string | undefined {
  const text = imperial ? lap.averageSpeedImperialText : lap.averageSpeedMetricText;
  if (text) return text;
  if (lap.averageSpeed == null || !(lap.averageSpeed > 0)) return undefined;
  return imperial
    ? `${Math.round(lap.averageSpeed * 2.236936)} mph`
    : `${Math.round(lap.averageSpeed * 3.6)} km/h`;
}

/**
 * The right column's rows: laps, the sections this ride rode with the stretch
 * of it each covers, its route, the time in each zone, its fitness impact,
 * where its data came from and the section changes that name it. The source
 * is the text `sourceTextOf` wrote for the page, so the row reads as the header.
 * Every word the rows carry is read through `t`, so the page speaks the locale
 * it loaded.
 */
export function factsOfDetail(
  laps: Laps | undefined,
  detail: DetailData | undefined,
  activityId: string | undefined,
  movingTime: number | null | undefined,
  imperial: boolean,
  source: string | null,
  t: TFunction
): Facts {
  const sections = new Map<string, NonNullable<Facts['sections']>[number]>();
  for (const section of detail?.matchedSections ?? []) {
    sections.set(section.id, rowOf(section));
  }
  for (const section of detail?.customSections ?? []) {
    if (sections.has(section.id)) continue;
    const mine = section.activityPortions?.find((p) => p.activityId === activityId);
    sections.set(
      section.id,
      rowOf(section, mine ? { from: mine.startIndex, to: mine.endIndex } : undefined)
    );
  }
  const powerBands: Band[] = (detail?.powerZones ?? []).map((band) => ({
    zone: band.zone,
    max: band.maxWatts,
  }));
  const heartBands: Band[] = (detail?.hrZones ?? []).map((band) => ({
    zone: band.zone,
    max: band.maxBpm,
  }));
  const zones: NonNullable<Facts['zones']> = [];
  if (detail?.hrZones?.length) {
    zones.push({
      label: t('connectPage.activity.heartRateZones'),
      rows: detail.hrZones.map((band) => ({
        name: `Z${band.zone} ${band.minBpm}–${band.maxBpm} bpm`,
        share: band.share,
      })),
    });
  }
  if (detail?.powerZones?.length) {
    zones.push({
      label: t('connectPage.activity.powerZones'),
      rows: detail.powerZones.map((band) => ({
        name: `Z${band.zone} ${band.minWatts}${band.maxWatts == null ? '+' : `–${band.maxWatts}`} W`,
        share: band.share,
      })),
    });
  }
  const notes: NonNullable<Facts['notes']> = [];
  const impact = detail?.fitnessImpact;
  if (impact) {
    notes.push({
      label: t('connectPage.activity.fitnessImpact'),
      value: t('connectPage.activity.fitnessImpactValue', {
        fitness: signed(impact.fitness),
        fatigue: signed(impact.fatigue),
        form: signed(impact.form),
      }),
    });
  }
  if (source) notes.push({ label: t('connectPage.sourcesTable.columns.source'), value: source });
  const changes: NonNullable<Facts['changes']> = (detail?.ledgerChanges ?? []).map((change) => {
    const copy = changeCopy(
      t as never,
      {
        kind: change.kind,
        summary: (change.summary ?? undefined) as never,
        relation: change.relation,
      },
      !imperial
    );
    return {
      key: `${change.eventId}-${change.relation}`,
      sectionId: change.sectionId,
      eventId: change.eventId,
      name: change.sectionName ?? copy.headline ?? change.kind,
      headline: change.sectionName != null ? copy.headline : null,
      lines: [copy.reason, ...copy.records, copy.relationLine].filter(
        (line): line is string => line != null
      ),
      at: change.at,
    };
  });
  if (detail?.routeChanges?.length) {
    notes.push({
      label: t('connectPage.activity.routeChanges'),
      value: String(detail.routeChanges.length),
    });
  }
  return {
    sections: [...sections.values()],
    ...(changes.length ? { changes } : {}),
    passes: passesOf(detail, activityId),
    standing: standingOf(detail, movingTime),
    memberships: (detail?.memberships ?? []).map((member) => ({
      kind: member.kind === 'route' ? 'route' : 'section',
      id: member.id,
      name: member.name ?? member.id,
      excluded: member.excluded,
    })),
    routes: (detail?.routeGroups ?? []).map((group) => ({
      id: group.groupId,
      name: group.customName ?? group.groupId,
      detail: t('connectPage.library.count', { count: group.activityIds.length }),
    })),
    intervals: (laps?.intervals?.intervals ?? []).map((lap) => {
      // The mean power places a lap when the ride has power zones to place it in,
      // and the mean heart rate places it otherwise.
      const pace = paceOf(lap, imperial);
      const band = bandOf(lap.averageWatts, powerBands) ?? bandOf(lap.averageHeartrate, heartBands);
      return {
        name: lap.label ?? t(KIND[lap.kind] ?? OTHER_KIND),
        time: durationOf(lap.movingTime) ?? '',
        distance: km(lap.distance) ?? '',
        portion: { from: lap.startIndex, to: lap.endIndex },
        seconds: lap.movingTime ?? null,
        metres: lap.distance ?? null,
        speed: lap.averageSpeed ?? null,
        ...(lap.averageWatts == null ? {} : { power: String(Math.round(lap.averageWatts)) }),
        ...(lap.averageHeartrate == null
          ? {}
          : { heartRate: String(Math.round(lap.averageHeartrate)) }),
        ...(pace === undefined ? {} : { pace }),
        ...(band === undefined ? {} : { band }),
      };
    }),
    zones,
    notes,
  };
}
