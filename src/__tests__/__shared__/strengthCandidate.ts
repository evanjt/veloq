/**
 * Strength candidates as the engine sends them, for the suites that draw the
 * cards. Which strength cards are worth making is the engine's, and its own
 * tests hold that; this makes the snapshot, one card for each pair that is
 * not balanced, and one for each muscle that moved.
 */
import type { FfiInsightCandidate } from 'veloqrs';

import type { StrengthProgressionRecord, StrengthSummary } from '@/features/strength/light';
import type { Insight, TFunc } from '@/features/insights/types';
import { strengthInsight } from '@/features/insights/generators/strength';

function candidate(
  category: string,
  key: string,
  priority: number,
  rows: string[],
  now: number,
  extra: Partial<FfiInsightCandidate> = {}
): FfiInsightCandidate {
  return {
    category,
    key,
    args: [],
    sourceDate: Math.floor(now / 1000),
    priority,
    rows: rows.map((id) => ({ id, sportType: '' })),
    history: [],
    changes: [],
    ...extra,
  };
}

const BALANCE_KEYS: Readonly<Record<string, string>> = {
  watch: 'strength_balance.watch',
  imbalanced: 'strength_balance.imbalanced',
  'one-sided': 'strength_balance.one_sided',
};

export function strengthCandidates(
  monthly: StrengthSummary,
  progressions: readonly StrengthProgressionRecord[],
  now: number = Date.now()
): FfiInsightCandidate[] {
  const found = [
    candidate('strength_progression', 'strength.snapshot', 4, [], now, {
      confidence: Math.min(1, monthly.activityCount / 6),
    }),
  ];
  for (const pair of monthly.balance) {
    const key = BALANCE_KEYS[pair.status];
    if (!key) continue;
    found.push(
      candidate('strength_balance', key, pair.status === 'watch' ? 3 : 2, [pair.id], now, {
        confidence: Math.min(1, (pair.leftWeightedSets + pair.rightWeightedSets) / 8),
      })
    );
  }
  for (const progression of progressions) {
    if (progression.trend === 'flat') continue;
    found.push(
      candidate(
        'strength_progression',
        `strength_progression.${progression.trend}`,
        3,
        [progression.muscleSlug],
        now,
        {
          confidence: Math.min(
            1,
            progression.weeklyWeightedSets.filter((sets) => sets > 0).length / 6
          ),
          ...(progression.signalDelta != null ? { signalDelta: progression.signalDelta } : {}),
          direction: progression.trend,
          verdict: 'moved',
        }
      )
    );
  }
  return found;
}

/** The cards the app words for that month: none with no month or no weeks. */
export function strengthCards(
  monthly: StrengthSummary | null,
  weekly: StrengthSummary[],
  progressions: StrengthProgressionRecord[],
  now: number,
  t: TFunc
): Insight[] {
  if (!monthly || weekly.length === 0) return [];
  const context = {
    t,
    now,
    sectionTrends: [],
    strength: { monthly, weekly, progressions },
  };
  return strengthCandidates(monthly, progressions, now).flatMap((found) => {
    const card = strengthInsight(found, context);
    return card ? [card] : [];
  });
}
