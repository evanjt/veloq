import {
  INSIGHT_KIND,
  insightsExplanation,
  aboutInsights,
} from '@/features/insights/lib/aboutCopy';
import type { InsightCategory } from '@/types';
import type { ExplanationRow } from '@/shared/ui/ExplanationCard';

const t = ((key: string, values?: Record<string, unknown>) =>
  values ? `${key}:${JSON.stringify(values)}` : key) as unknown as Parameters<
  typeof insightsExplanation
>[0];

const ALL_CATEGORIES: InsightCategory[] = [
  'section_pr',
  'section_trend',
  'route',
  'stale_pr',
  'fitness_milestone',
  'period_comparison',
  'strength_progression',
  'strength_balance',
  'hrv_trend',
  'efficiency_trend',
  'section_changed',
];

const rowKeys = (rows: readonly ExplanationRow[]) => rows.map((row) => row.key);

describe('subTabExplanations', () => {
  /**
   * Scenario: each Insights sub-tab ends in a card that says how its cards or
   * rows are found, what each kind means and where the numbers come from, as
   * the Fitness tab ends in one for fitness, fatigue and form.
   *
   * Expected behaviour: the Insights card names every kind of insight the
   * pipeline can produce, so a kind added later cannot go unexplained, and every
   * line it reads is translated in every locale.
   */

  /** Stands in for i18next: returns the key, then any values, so the composition is visible. */

  describe('the Insights explanation', () => {
    const explanation = insightsExplanation(t);

    it('has a line for the kind every category is shown under', () => {
      for (const category of ALL_CATEGORIES) {
        expect(rowKeys(explanation.rows)).toContain(`kind:${INSIGHT_KIND[category]}`);
      }
    });

    const sourcesText = (
      wellness: Parameters<typeof insightsExplanation>[1],
      origins: Parameters<typeof insightsExplanation>[2]
    ) =>
      insightsExplanation(t, wellness, origins).rows.find((row) => row.key === 'sources')?.text ??
      '';

    it.each([
      [{ intervals: true, veloq: true }, 'sourcesFiguresBoth'],
      [{ intervals: true, veloq: false }, 'sourcesFiguresIntervals'],
      [{ intervals: false, veloq: true }, 'sourcesFiguresVeloq'],
    ])('names each figure origin the library holds: %o', (origins, key) => {
      const text = sourcesText('garmin', origins);

      expect(text).toContain(`insights.explanation.${key}`);
      expect(text.match(/sourcesFigures/g)).toHaveLength(1);
      expect(text).toContain('insights.explanation.sourcesHrvGarmin');
    });

    it('follows the rides the library holds over the connected account', () => {
      const text = JSON.stringify(
        aboutInsights(t, 'insights', null, true, { scored: 3, served: 0 }).rows
      );

      expect(text).toContain('insights.explanation.sourcesFiguresVeloq');
      expect(text).not.toContain('sourcesFiguresIntervals');
    });
  });
});
