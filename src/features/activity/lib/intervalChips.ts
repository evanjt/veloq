import type { TFunction } from 'i18next';

import { intervalBandToken } from './streamLanes';
import { resolveBandColour } from './streamLaneColours';
import type { ActivityInterval } from '@/types';
import { intervalTypeName } from './intervalTypeLabel';

/** One chip in the key above the intervals table: a kind of interval, how many, and for how long. */
interface IntervalChip {
  label: string;
  /** The fill of the interval's band behind the chart, so the chip keys it; null where it has none. */
  color: string | null;
  count: number;
  totalTime: number;
}

/**
 * Folds the intervals into one chip per zone or role, in order of first
 * appearance, each role named in the athlete's language. An interval with no moving time still counts as one, it just
 * adds nothing to the total.
 */
export function intervalChips(
  intervals: readonly ActivityInterval[],
  scale: 'power' | 'hr',
  isDark: boolean,
  t?: TFunction
): IntervalChip[] {
  const chips: IntervalChip[] = [];
  const byKey = new Map<string, IntervalChip>();

  for (const interval of intervals) {
    const token = intervalBandToken(interval, scale);
    let key: string;
    let label: string;
    if (token.kind === 'zone') {
      key = label = `Z${token.zone}`;
    } else {
      key = token.role;
      label = intervalTypeName(token.role, 'short', t);
    }

    const movingTime = interval.movingTime ?? 0;
    const chip = byKey.get(key);
    if (chip) {
      chip.count++;
      chip.totalTime += movingTime;
    } else {
      const created = {
        label,
        color: resolveBandColour(token, isDark),
        count: 1,
        totalTime: movingTime,
      };
      byKey.set(key, created);
      chips.push(created);
    }
  }
  return chips;
}
