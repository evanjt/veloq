import {
  trendVerdict,
  type TrendDirection,
  type TrendMetric,
  type TrendVerdict,
} from '@/shared/format/trend';
import { formatSignedPercentage } from '@/shared/format';

/** What the season card compares, and the trend metric whose polarity judges it. */
const SEASON_METRIC: Record<'hours' | 'distance' | 'tss', TrendMetric> = {
  hours: 'weekHours',
  distance: 'weekDistance',
  tss: 'weekTss',
};

/**
 * A season percentage as the card prints it, and the trend a change chip draws
 * it with. The move is the printed whole percentage, so a change that rounds to
 * nothing is '0%' and flat rather than a green '+0%' or a red '-0%', and the
 * metric's polarity decides the verdict, so load moves with no judgement.
 */
export function seasonChange(
  metric: 'hours' | 'distance' | 'tss',
  pct: number
): { text: string; trend: { direction: TrendDirection; verdict: TrendVerdict } } {
  const whole = Math.round(Math.abs(pct)) * Math.sign(pct);
  const text = formatSignedPercentage(pct, 0);
  const direction: TrendDirection = whole === 0 ? 'flat' : whole > 0 ? 'up' : 'down';
  return {
    text,
    trend: { direction, verdict: trendVerdict(SEASON_METRIC[metric], direction) },
  };
}
