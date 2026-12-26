import { FfiPairOrigin, FfiPlanOwner, FfiWeekPlanCommand } from 'veloqrs';
import type { FfiOpenPastEntry, FfiPairCandidate } from 'veloqrs';

/** The entry as the page keys its ticks and choices. */
export function openKey(row: FfiOpenPastEntry): string {
  return `${row.entry.owner === FfiPlanOwner.Source ? 'source' : 'athlete'}:${row.entry.key}`;
}

/** The activity a row would assign: the athlete's choice, else the engine's one suggestion. */
export function offered(
  row: FfiOpenPastEntry,
  chosen: ReadonlyMap<string, FfiPairCandidate>
): FfiPairCandidate | null {
  return chosen.get(openKey(row)) ?? row.suggestion ?? null;
}

/** The rows a Select all ticks: the engine's suggestions, never a choice. */
export function suggestedKeys(rows: readonly FfiOpenPastEntry[]): string[] {
  return rows.filter((row) => row.suggestion != null).map(openKey);
}

/** One command for the ticked rows, which the engine writes whole or not at all. */
export function assignCommand(
  rows: readonly FfiOpenPastEntry[],
  ticked: ReadonlySet<string>,
  chosen: ReadonlyMap<string, FfiPairCandidate>,
  today: string
): FfiWeekPlanCommand | null {
  const pairs = rows.flatMap((row) => {
    const activity = ticked.has(openKey(row)) ? offered(row, chosen) : null;
    return activity
      ? [
          {
            activityId: activity.id,
            owner: row.entry.owner,
            entry: row.entry.key,
            origin: FfiPairOrigin.Athlete,
            decidedAt: 0,
          },
        ]
      : [];
  });
  return pairs.length === 0 ? null : FfiWeekPlanCommand.AssignOpen.new({ pairs, today });
}

/**
 * Which entry or activity the engine's refusal names, as `{ kind, id }`. The refusal reads
 * `activity answered: ID`, `entry answered: KEY` or `entry gone: KEY`.
 */
export function namedInRefusal(message: string): { kind: 'activity' | 'entry'; id: string } | null {
  const found = /^(activity|entry) (?:answered|gone): (.+)$/.exec(message);
  return found
    ? { kind: found[1] === 'activity' ? 'activity' : 'entry', id: found[2] ?? '' }
    : null;
}
