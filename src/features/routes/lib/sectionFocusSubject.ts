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

/** The selection that shows a change's line before it and the line it drew, those two alone. */
export function versionPairSelection(before: number, after: number): MapSelection {
  return { kind: 'version', id: versionPairId(before, after) };
}

/** How a pair travels as one id: a selection's, or a card's `previewVersion` parameter. */
export function versionPairId(before: number, after: number): string {
  return `${before}:${after}`;
}

/**
 * The versions the map draws: one stored line drawn behind the section, or a change's pair drawn
 * alone, `before` behind `after`.
 */
export type FocusedVersions =
  { kind: 'one'; version: number } | { kind: 'pair'; before: number; after: number };

function versionsOf(id: string | undefined): FocusedVersions | null {
  const [first, second, ...rest] = (id ?? '').split(':');
  if (rest.length > 0) return null;
  const before = wholeNumber(first);
  if (before === null) return null;
  if (second === undefined) return { kind: 'one', version: before };
  const after = wholeNumber(second);
  return after === null ? null : { kind: 'pair', before, after };
}

/** What the map draws: what the selection holds, else what was previewed, else nothing. */
export function focusedVersions(
  selection: MapSelection | null,
  previewVersion: string | undefined
): FocusedVersions | null {
  if (selection?.kind === 'version') return versionsOf(selection.id);
  return versionsOf(previewVersion);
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
