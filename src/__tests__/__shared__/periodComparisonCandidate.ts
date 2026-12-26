/**
 * A volume candidate as the engine sends one, for the suites that draw the
 * card. Whether the change is worth a card is the engine's, and its own tests
 * hold that; this makes the card the comparison given would make.
 */
import type { FfiInsightCandidate } from 'veloqrs';

import type {
  Insight,
  PeriodComparison,
  PeriodStats,
  TFunc,
  WeeklyTotal,
} from '@/features/insights/types';
import { periodComparisonInsight } from '@/features/insights/generators/periodComparison';

export function periodComparisonCandidate(
  key: 'period_comparison.week' | 'period_comparison.average',
  comparison: PeriodComparison,
  population: number,
  now: number = Date.now()
): FfiInsightCandidate {
  return {
    category: 'period_comparison',
    key,
    args: [
      { name: 'ratio', number: comparison.ratio },
      { name: 'current', number: comparison.current },
      { name: 'previous', number: comparison.previous },
      { name: 'metric', text: comparison.metric },
    ],
    sourceDate: Math.floor(now / 1000),
    priority: 2,
    confidence: population > 0 ? Math.min(1, population / 10) : 0,
    direction: comparison.direction,
    verdict: comparison.verdict,
    rows: [],
    history: [],
    changes: [],
  };
}

/**
 * The card the app words for these weeks: this week against last, or last
 * week against the average once this week holds nothing. None where the
 * weeks carry no comparison to word.
 */
export function periodComparisonCards(
  current: PeriodStats | null,
  previous: PeriodStats | null,
  chronic: PeriodStats | null | undefined,
  weeks: WeeklyTotal[] | undefined,
  weekOverWeek: PeriodComparison | null | undefined,
  weekAgainstChronic: PeriodComparison | null | undefined,
  now: number,
  t: TFunc
): Insight[] {
  if (!current || !previous) return [];
  const average = current.count === 0;
  if (average && !chronic) return [];
  const comparison = average ? weekAgainstChronic : weekOverWeek;
  if (!comparison) return [];
  const candidate = periodComparisonCandidate(
    average ? 'period_comparison.average' : 'period_comparison.week',
    comparison,
    average ? previous.count + (chronic?.count ?? 0) : current.count + previous.count,
    now
  );
  const card = periodComparisonInsight(candidate, {
    t,
    now,
    sectionTrends: [],
    periods: {
      current,
      previous,
      weeks: weeks ?? [],
      weekOverWeek: weekOverWeek ?? null,
      weekAgainstChronic: weekAgainstChronic ?? null,
    },
  });
  return card ? [card] : [];
}
