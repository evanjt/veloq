// What a period comparison may print as a change. The engine withholds every move while either
// period is only partly on the phone and the load move while the two loads measure different
// things; a page that subtracts the totals itself would print the move the engine refused.

import type { Methods } from './schema';

type Comparison = Methods['fitness.screen']['result']['seasonYear'];

/** Which changes of one comparison may be drawn, and the note a withheld one carries. */
export type Changes = {
  /** The count, time and distance changes. */
  figures: boolean;
  /** The load change. */
  load: boolean;
  /** Why a change is withheld: a period not fully held, or activities with no recorded load. */
  note: { key: 'partial' } | { key: 'loadless'; n: number } | null;
};

/**
 * Whether each change may be drawn. No change at all while either period is not fully on the
 * phone. The load change follows the engine's own verdict, its load trend, and where that is
 * absent only a zero earlier load with no activity of unknown load in either period is a true rise
 * after a rest week, since the engine also answers no trend against a zero earlier total.
 */
export function changesOf(comparison: Comparison): Changes {
  if (comparison.currentCoverage === 'notFetched' || comparison.previousCoverage === 'notFetched') {
    return { figures: false, load: false, note: { key: 'partial' } };
  }
  const now = comparison.currentStats;
  const before = comparison.previousStats;
  const loadless = Math.max(now.loadlessCount, before.loadlessCount);
  const load =
    comparison.load != null ||
    (before.totalTss <= 0 && now.loadlessCount + before.loadlessCount === 0);
  return {
    figures: true,
    load,
    note: load || loadless === 0 ? null : { key: 'loadless', n: loadless },
  };
}
