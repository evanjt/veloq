import { colourTokens, type ColourToken, type InsightTone, type VerdictRung } from '@/theme';
import type { IconName } from '@/shared/ui/Icon';
import type { InsightCategory } from '../types';

/** The measure colours an insight's graphic is drawn in. */
type GraphicToken = Extract<
  ColourToken,
  'achievement' | 'fitness-ctl' | 'chart-series' | 'sport-strength'
>;

/**
 * Each category's icon, which names the category on a row in the colour of the
 * row's tone (see `insightRowIcon`), and the colour of what its graphic
 * measures. A category has no colour of its own in its graphic: a record draws
 * in the achievement gold, fitness in the fitness line's blue, strength in its
 * sport's hue, and every comparison and trend in the single chart series.
 */
export const insightCategories: Record<InsightCategory, { icon: IconName; graphic: GraphicToken }> =
  {
    section_pr: { icon: 'trophy-outline', graphic: 'achievement' },
    stale_pr: { icon: 'timer-sand', graphic: 'achievement' },
    fitness_milestone: { icon: 'flag-checkered', graphic: 'fitness-ctl' },
    period_comparison: { icon: 'calendar-week', graphic: 'chart-series' },
    hrv_trend: { icon: 'heart-pulse', graphic: 'chart-series' },
    section_trend: { icon: 'chart-line', graphic: 'chart-series' },
    route: { icon: 'map-marker-path', graphic: 'chart-series' },
    efficiency_trend: { icon: 'speedometer', graphic: 'chart-series' },
    section_changed: { icon: 'vector-polyline-edit', graphic: 'chart-series' },
    strength_progression: { icon: 'dumbbell', graphic: 'sport-strength' },
    strength_balance: { icon: 'scale-balance', graphic: 'sport-strength' },
  };

export function insightCategoryIcon(category: InsightCategory): IconName {
  return insightCategories[category].icon;
}

/**
 * The one icon a row draws, and the verdict rung its colour is read from. The
 * category's icon takes its tone's rung. `info` and `opportunity` are not
 * judgements, so they take neutral. A record draws the trophy in the record
 * rung whatever the category.
 */
export function insightRowIcon(
  category: InsightCategory,
  tone: InsightTone
): { icon: IconName; rung: VerdictRung } {
  if (tone === 'record') return { icon: 'trophy-outline', rung: 'record' };
  if (tone === 'info' || tone === 'opportunity') {
    return { icon: insightCategoryIcon(category), rung: 'neutral' };
  }
  return { icon: insightCategoryIcon(category), rung: tone };
}

const ROW_TONE_KEYS = {
  positive: 'systemSurfaces.spoken.tonePositive',
  negative: 'systemSurfaces.spoken.toneNegative',
  caution: 'systemSurfaces.spoken.toneCaution',
  record: 'systemSurfaces.spoken.toneRecord',
  neutral: null,
  info: null,
  opportunity: null,
} as const satisfies Record<InsightTone, string | null>;

/**
 * The key of the tone word a row speaks after its sentence, or null where the
 * sentence already says what the tone is: neutral, information and opportunity.
 * The keys are literals, so the translation function checks them.
 */
export function insightRowToneKey(tone: InsightTone) {
  return ROW_TONE_KEYS[tone];
}

export function insightGraphicColour(category: InsightCategory, isDark: boolean): string {
  return colourTokens[isDark ? 'dark' : 'light'][insightCategories[category].graphic];
}

/**
 * The types whose row ends in a small trend, because its shape answers the
 * card's question faster than its number: HRV, the fitness estimates, a
 * section's record timeline, a single route and the weekly load. Every other
 * type states its change in the sentence alone and keeps its history for the
 * sheet. A type here still draws nothing when its history has no dated
 * series, as a route group has none.
 */
const ROW_TREND: ReadonlySet<InsightCategory> = new Set([
  'hrv_trend',
  'fitness_milestone',
  'section_pr',
  'route',
  'period_comparison',
]);

export function drawsRowTrend(category: InsightCategory): boolean {
  return ROW_TREND.has(category);
}
