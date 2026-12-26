import type { FfiSectionBestEffort, FfiSectionChartPoint } from 'veloqrs';

import type { ChartDirection } from './scatterData';

/** The effort the card has selected: its activity, and the lap when one ride ran the section twice. */
interface SelectedEffort {
  activityId: string;
  lapId?: string | undefined;
}

export interface BestEffortRow {
  effort: FfiSectionBestEffort;
  /** Drawn below the five because it is the selected effort and ranks lower. */
  pinned: boolean;
}

/** The chart point as the list's row, for an effort the engine's five do not name. */
function effortOfPoint(point: FfiSectionChartPoint, rank: number): FfiSectionBestEffort {
  return {
    rank,
    activityId: point.activityId,
    lapId: point.lapId,
    activityName: point.activityName,
    activityDate: point.activityDate,
    timeSecs: point.sectionTime,
    speed: point.speed,
    ...(point.speedPace !== undefined && { paceText: point.speedPace }),
    ...(point.avgPower !== undefined && { avgPower: point.avgPower }),
    isRecord: point.isBest,
    isRecentRecord: point.isRecentBest,
    estimated: point.estimated,
  };
}

/**
 * The rows of a direction's best efforts: the engine's five in its order, then the selected
 * effort as a sixth row with its own rank when it is not one of them. An effort with no rank
 * (excluded, or not counted) and one of the other direction are not pinned.
 */
export function bestEffortRows(
  efforts: readonly FfiSectionBestEffort[],
  selected: SelectedEffort | null,
  points: readonly FfiSectionChartPoint[],
  direction: ChartDirection = 'forward'
): BestEffortRow[] {
  const rows: BestEffortRow[] = efforts.map((effort) => ({ effort, pinned: false }));
  if (selected === null) return rows;
  const matches = (activityId: string, lapId: string) =>
    activityId === selected.activityId &&
    (selected.lapId === undefined || lapId === selected.lapId);
  if (efforts.some((effort) => matches(effort.activityId, effort.lapId))) return rows;
  const point = points.find(
    (each) =>
      matches(each.activityId, each.lapId) &&
      (each.direction === 'reverse' ? 'reverse' : 'forward') === direction
  );
  if (point?.rank === undefined) return rows;
  return [...rows, { effort: effortOfPoint(point, point.rank), pinned: true }];
}
