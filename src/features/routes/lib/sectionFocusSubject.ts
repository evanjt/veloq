/**
 * What the section card asks its map to show, read off the host's selection: a stored version of
 * the section's line, or the attempt picked on the chart.
 */
import type { MapSelection } from '@/shared/app/mapSelection';

/** The selection that shows stored version `version` of the section's line on the map. */
export function versionSelection(version: number): MapSelection {
  return { kind: 'version', id: String(version) };
}

function wholeNumber(text: string | undefined): number | null {
  if (text === undefined || text === '') return null;
  const value = Number(text);
  return Number.isInteger(value) ? value : null;
}

/** The version the map draws: the one the selection holds, else a previewed one, else none. */
export function focusedVersion(
  selection: MapSelection | null,
  previewVersion: string | undefined
): number | null {
  if (selection?.kind === 'version') return wholeNumber(selection.id);
  return wholeNumber(previewVersion);
}

interface ChartPoint {
  id: string;
  activityId: string;
}

/**
 * The chart point that is chosen. Over a map the host's effort selection is the pick, so it
 * outlives the chart and survives opening another card, and names the lap when the activity passed
 * the section more than once, else the first shown point of the activity stands; with no map the
 * local pick stands.
 */
export function chosenAttemptPoint<P extends ChartPoint>(
  shown: readonly P[],
  selection: MapSelection | null,
  localPickId: string | null,
  overMap: boolean
): P | undefined {
  if (overMap) {
    if (selection?.kind !== 'effort') return undefined;
    const ofActivity = shown.filter((point) => point.activityId === selection.id);
    return ofActivity.find((point) => point.id === selection.lapId) ?? ofActivity[0];
  }
  return localPickId === null ? undefined : shown.find((point) => point.id === localPickId);
}

/** The selection that marks the attempt of `point` on the map and on the chart. */
export function effortSelection(point: ChartPoint): MapSelection {
  return { kind: 'effort', id: point.activityId, lapId: point.id };
}
