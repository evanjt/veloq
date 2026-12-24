/**
 * A route candidate as the engine sends one, for the suites that draw the
 * card. One row makes a card about that route and two or more a group card,
 * as the engine's rule has it; which routes qualify is the engine's, and its
 * own tests hold that.
 */
import type { FfiInsightArg, FfiInsightCandidate, FfiRouteInsight } from 'veloqrs';

import type { Insight, TFunc } from '@/features/insights/types';
import { routeInsight } from '@/features/insights/generators/routeInsights';

interface Counts {
  records: number;
  faster: number;
  slower: number;
}

interface Options {
  /** The read's counts, counted from the rows when absent. */
  counts?: Counts;
  /** Epoch ms the card is dated from. */
  now?: number;
}

function single(row: FfiRouteInsight): Pick<FfiInsightCandidate, 'key' | 'args'> & {
  direction?: string;
  verdict?: string;
} {
  const args: FfiInsightArg[] = [{ name: 'best_time', number: row.bestTime }];
  if (row.isRecentRecord) return { key: 'route.record', args };
  const key = row.trend > 0 ? 'route.faster' : 'route.slower';
  const change =
    row.trendSeconds != null && Number.isFinite(row.trendSeconds) ? row.trendSeconds : undefined;
  const since = row.trendSince;
  if (change !== undefined) args.push({ name: 'change', number: change });
  if (since != null && Number.isFinite(since)) args.push({ name: 'since', number: since });
  if (change === undefined) return { key, args };
  return change < 0
    ? { key, args, direction: 'down', verdict: 'improved' }
    : { key, args, direction: 'up', verdict: 'declined' };
}

export function routeCandidate(
  rows: readonly FfiRouteInsight[],
  options: Options = {}
): FfiInsightCandidate {
  const counts = options.counts ?? {
    records: rows.filter((row) => row.isRecentRecord).length,
    faster: rows.filter((row) => row.trend > 0).length,
    slower: rows.filter((row) => row.trend < 0).length,
  };
  const now = options.now ?? Date.now();
  const thinnest = rows.length > 0 ? Math.min(...rows.map((row) => row.attemptCount)) : 0;
  const newestAge = rows.length > 0 ? Math.min(...rows.map((row) => row.daysSinceLast)) : 0;
  const [first] = rows;
  const better = counts.records + counts.faster;
  const message =
    rows.length === 1 && first
      ? single(first)
      : {
          key: 'route.group',
          args: [
            { name: 'records', number: counts.records },
            { name: 'faster', number: counts.faster },
            { name: 'slower', number: counts.slower },
          ],
          direction: better > counts.slower ? 'up' : counts.slower > better ? 'down' : 'flat',
          verdict:
            better > counts.slower ? 'improved' : counts.slower > better ? 'declined' : 'flat',
        };
  return {
    category: 'route',
    ...message,
    sourceDate: Math.floor(now / 1000) - newestAge * 86_400,
    ...(rows.length === 1 && first ? { routeId: first.routeId, sportType: first.sportType } : {}),
    priority: rows.some((row) => row.isRecentRecord) ? 2 : 3,
    confidence: thinnest > 0 ? Math.min(1, thinnest / 10) : 0,
    repetitionCount: thinnest,
    rows: rows.map((row) => ({ id: row.routeId, sportType: row.sportType })),
    history: [],
    changes: [],
  };
}

/** The route cards the app words from that candidate, over the same rows: none for no rows. */
export function routeCards(
  rows: readonly FfiRouteInsight[],
  now: number,
  t: TFunc,
  options: Omit<Options, 'now'> = {}
): Insight[] {
  if (rows.length === 0) return [];
  const card = routeInsight(routeCandidate(rows, { ...options, now }), {
    t,
    now,
    sectionTrends: [],
    routeInsights: rows,
  });
  return card ? [card] : [];
}
