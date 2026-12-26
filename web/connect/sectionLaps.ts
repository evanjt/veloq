// A section's laps as rows, and the writes that exclude or include them. The
// engine says which laps are counted and which are excluded; this only turns
// a selection of rows into the writes that change it, and into the writes that
// take it back. Pure, so a test drives it without a browser.

import type { Methods } from './schema';
import type { OrderValue } from './tableOrder';

type PerformanceRecord = Methods['section.performance']['result']['lapRecords'][number];

export type LapRow = {
  /** The lap's own id, which keys the table row. */
  id: string;
  activityId: string;
  activityName: string;
  /** Unix seconds of the activity. */
  date: number;
  direction: string;
  time: number;
  pace: number;
  /** The engine's pace text for a sport read as a pace; null for any other. */
  paceText: { metricText: string; imperialText: string } | null;
  avgHr: number | null;
  avgPower: number | null;
  startIndex: number;
  excluded: boolean;
  outsideBand: boolean;
  isRecord: boolean;
  match: number | null;
};

/** Every lap of every activity: newest activity first, an activity's laps in the order the engine gave. */
export function lapRows(records: readonly PerformanceRecord[]): LapRow[] {
  return records
    .map((record, at) => ({ record, at }))
    .sort((a, b) => b.record.activityDate - a.record.activityDate || a.at - b.at)
    .flatMap(({ record }) =>
      record.laps.map((lap) => ({
        id: lap.id,
        activityId: record.activityId,
        activityName: record.activityName,
        date: record.activityDate,
        direction: lap.direction,
        time: lap.time,
        pace: lap.pace,
        paceText: lap.paceText ?? null,
        avgHr: lap.avgHr,
        avgPower: lap.avgPower,
        startIndex: lap.startIndex,
        excluded: lap.excluded,
        outsideBand: lap.outsideDistanceBand,
        isRecord: lap.isRecord,
        match: lap.matchPercentage,
      }))
    );
}

export type LapMethod =
  | 'section.excludeLap'
  | 'section.includeLap'
  | 'section.excludeActivity'
  | 'section.includeActivity';

export type LapWrite = {
  method: LapMethod;
  params: { id: string; activityId: string; startIndex?: number };
};

const lapWrite = (method: LapMethod, id: string, row: LapRow): LapWrite => ({
  method,
  params: { id, activityId: row.activityId, startIndex: row.startIndex },
});

/** Which of the lap writes a chosen set of rows allows: Exclude needs a counted lap, Include an excluded one. */
export const lapActions = (rows: readonly LapRow[]): { exclude: boolean; include: boolean } => ({
  exclude: rows.some((row) => !row.excluded),
  include: rows.some((row) => row.excluded),
});

/** One write for each of the rows that is still counted. */
export const excludeLaps = (sectionId: string, rows: readonly LapRow[]): LapWrite[] =>
  rows.filter((row) => !row.excluded).map((row) => lapWrite('section.excludeLap', sectionId, row));

/** One write for each of the rows that is excluded. */
export const includeLaps = (sectionId: string, rows: readonly LapRow[]): LapWrite[] =>
  rows.filter((row) => row.excluded).map((row) => lapWrite('section.includeLap', sectionId, row));

const activityWrites = (method: LapMethod, sectionId: string, rows: readonly LapRow[]) =>
  [...new Set(rows.map((row) => row.activityId))].map((activityId): LapWrite => ({
    method,
    params: { id: sectionId, activityId },
  }));

/** One write for each activity the rows belong to, however many of its laps are chosen. */
export const excludeActivities = (sectionId: string, rows: readonly LapRow[]): LapWrite[] =>
  activityWrites('section.excludeActivity', sectionId, rows);

export const includeActivities = (sectionId: string, rows: readonly LapRow[]): LapWrite[] =>
  activityWrites('section.includeActivity', sectionId, rows);

const INVERSE: Record<LapMethod, LapMethod> = {
  'section.excludeLap': 'section.includeLap',
  'section.includeLap': 'section.excludeLap',
  'section.excludeActivity': 'section.includeActivity',
  'section.includeActivity': 'section.excludeActivity',
};

/**
 * The writes that take a batch back, last first. `rows` are every lap of the section as it stood
 * before the batch: a whole-activity write reaches every lap of the activity, chosen or not, so
 * its undo is one write for each lap it changed and none for a lap already in that state.
 */
export const undoOf = (writes: readonly LapWrite[], rows: readonly LapRow[]): LapWrite[] =>
  writes
    .slice()
    .reverse()
    .flatMap((write): LapWrite[] => {
      const excluding = write.method === 'section.excludeActivity';
      if (excluding || write.method === 'section.includeActivity') {
        return rows
          .filter((row) => row.activityId === write.params.activityId && row.excluded !== excluding)
          .map((row) =>
            lapWrite(excluding ? 'section.includeLap' : 'section.excludeLap', write.params.id, row)
          );
      }
      return [{ ...write, method: INVERSE[write.method] }];
    });

/** The laps table's sortable columns. */
export const LAP_COLUMNS = ['date', 'time', 'speed'] as const;
export type LapColumn = (typeof LAP_COLUMNS)[number];

/** Newest first, the order the rows are built in. */
export const LAP_DEFAULT = { column: 'date', descending: true } as const;

/** Date and speed open largest first; the shortest time is the best. */
export const lapFirstDescending = (column: string) => column !== 'time';

/** What a lap row holds in a sortable column. */
export const lapValue = (row: LapRow, column: LapColumn): OrderValue =>
  column === 'date' ? row.date : column === 'time' ? row.time : row.pace;
