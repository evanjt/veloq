import * as fs from 'fs';
import * as path from 'path';
import {
  INSIGHT_KIND,
  insightsExplanation,
  strengthExplanation,
  aboutInsights,
} from '@/features/insights/lib/aboutCopy';
import { routesExplanation, sectionsExplanation } from '@/features/routes/lib/explanationCopy';
import { initialiseI18n, i18n } from '@/i18n';
import type { SupportedLocale } from '@/i18n/types';
import type { InsightCategory } from '@/types';
import type { ExplanationRow } from '@/shared/ui/ExplanationCard';
import { resolvedLocale } from '@/__tests__/i18n/resolvedLocale';

const LOCALES_DIR = path.join(__dirname, '../../i18n/locales');

const locales = fs
  .readdirSync(LOCALES_DIR)
  .filter((f) => f.endsWith('.json'))
  .map((f) => f.replace('.json', '') as SupportedLocale);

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

const localesAboutInsightsCopy = fs
  .readdirSync(LOCALES_DIR)
  .filter((f) => f.endsWith('.json'))
  .map((f) => f.replace('.json', ''));

const tAboutInsightsCopy = ((key: string) => key) as unknown as Parameters<typeof aboutInsights>[0];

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

    vaultIt('labels each kind and says what it means', () => {
      for (const row of explanation.rows.filter((r) => r.key.startsWith('kind:'))) {
        const kind = row.key.slice('kind:'.length);
        expect(row.label).toBe(`insights.explanation.kinds.${kind}.label`);
        expect(row.text).toBe(`insights.explanation.kinds.${kind}.text`);
      }
    });

    vaultIt('says how insights are found first, and carries no disclaimer row', () => {
      expect(explanation.rows[0]).toEqual({
        key: 'found',
        label: 'insights.explanation.foundLabel',
        text: 'insights.explanation.found',
      });
      expect(rowKeys(explanation.rows)).not.toContain('disclaimer');
    });

    vaultIt('says where the numbers come from, and leaves the ordering to the header', () => {
      const byKey = new Map(explanation.rows.map((row) => [row.key, row]));
      expect(byKey.has('order')).toBe(false);
      expect(explanation.rows.map((row) => row.text)).not.toContain('insights.aboutRanking');
      expect(byKey.get('sources')).toEqual({
        key: 'sources',
        label: 'insights.explanation.sourcesLabel',
        text: 'insights.explanation.sources:{"howCalculated":"insights.howCalculated"}',
      });
    });

    vaultIt(
      'credits Veloq, not intervals.icu, for eFTP and critical speed in a library with no intervals.icu rows',
      () => {
        const sources = (
          wellness: Parameters<typeof insightsExplanation>[1],
          intervalsServed: boolean
        ) =>
          insightsExplanation(t, wellness, intervalsServed).rows.find(
            (row) => row.key === 'sources'
          )?.text;

        expect(sources(null, false)).toBe(
          'insights.explanation.sourcesVeloq:{"howCalculated":"insights.howCalculated"}'
        );
        expect(sources('garmin', false)).toBe(
          'insights.explanation.sourcesVeloqGarmin:{"howCalculated":"insights.howCalculated"}'
        );
      }
    );

    vaultIt('keeps the intervals.icu credit in a library with an intervals.icu account', () => {
      const sources = (wellness: Parameters<typeof insightsExplanation>[1]) =>
        insightsExplanation(t, wellness, true).rows.find((row) => row.key === 'sources')?.text;

      expect(sources(null)).toBe(
        'insights.explanation.sources:{"howCalculated":"insights.howCalculated"}'
      );
      expect(sources('garmin')).toBe(
        'insights.explanation.sourcesGarmin:{"howCalculated":"insights.howCalculated"}'
      );
    });
  });

  describe('the Strength, Routes and Sections explanations', () => {
    vaultIt('Strength says how sets are weighted and where the data comes from', () => {
      const explanation = strengthExplanation(t);
      expect(explanation.title).toBe('insights.explanation.strengthTitle');
      expect(explanation.rows).toEqual([
        { key: 'weighting', text: 'strength.infoWeighting' },
        { key: 'sources', label: 'insights.explanation.sourcesLabel', text: 'strength.disclaimer' },
      ]);
    });

    vaultIt('Routes says what a route is and where its numbers come from', () => {
      const explanation = routesExplanation(t);
      expect(explanation.title).toBe('routes.explanation.routesTitle');
      expect(explanation.rows).toEqual([
        {
          key: 'what',
          label: 'routes.explanation.routesWhatLabel',
          text: 'routes.explanation.routesWhat',
        },
        {
          key: 'sources',
          label: 'insights.explanation.sourcesLabel',
          text: 'routes.explanation.routesSources',
        },
      ]);
    });

    vaultIt('Sections says what a section is and where its numbers come from', () => {
      const explanation = sectionsExplanation(t);
      expect(explanation.title).toBe('routes.explanation.sectionsTitle');
      expect(explanation.rows).toEqual([
        {
          key: 'what',
          label: 'routes.explanation.sectionsWhatLabel',
          text: 'routes.sectionsDescription',
        },
        {
          key: 'sources',
          label: 'insights.explanation.sourcesLabel',
          text: 'routes.explanation.sectionsSources',
        },
      ]);
    });
  });

  describe('the explanations in every locale', () => {
    vaultIt.each(locales)('%s reads every line as text, never as a key', async (locale) => {
      await initialiseI18n(locale);
      const real = i18n.t.bind(i18n) as unknown as typeof t;
      const explanations = [
        insightsExplanation(real),
        strengthExplanation(real),
        routesExplanation(real),
        sectionsExplanation(real),
      ];
      for (const explanation of explanations) {
        const lines = [
          explanation.title,
          ...explanation.rows.flatMap((row) => [row.label ?? 'x', row.text]),
        ];
        for (const line of lines) {
          expect(line).not.toMatch(/^(insights|routes|strength)\.[a-zA-Z.]+$/);
          expect(line).not.toContain('{{');
        }
      }
    });
  });
});

vaultDescribe('aboutInsightsCopy', () => {
  /**
   * Scenario: the insights header carries one information button, and it sits
   * outside the tab strip, so the same alert opens on all five sub-tabs. The
   * ranking explanation the ordering deserves is only true on the tab that is
   * ordered by ranking; on Routes and Sections it describes something else.
   *
   * Expected behaviour: the disclaimer is on every tab, the ranking paragraph
   * only where the ranking applies, and the ranking copy names the signals
   * rather than the weights, so tuning them does not make it a lie.
   */

  /** Stands in for i18next: returns the key so the composition is visible. */

  describe('the About Insights explanation', () => {
    const texts = (tab: Parameters<typeof aboutInsights>[1]) =>
      aboutInsights(tAboutInsightsCopy, tab).rows.map((row) => row.text);

    it('explains the ranking on the tab that is ranked, after the generic body', () => {
      expect(texts('insights').slice(0, 2)).toEqual([
        'insights.aboutBody',
        'insights.aboutRanking',
      ]);
    });

    it('names each kind of card on the tab that is ranked', () => {
      expect(rowKeys(aboutInsights(tAboutInsightsCopy, 'insights').rows)).toEqual(
        expect.arrayContaining(rowKeys(insightsExplanation(tAboutInsightsCopy).rows))
      );
    });

    it.each([
      ['strength', strengthExplanation],
      ['routes', routesExplanation],
      ['sections', sectionsExplanation],
    ] as const)('holds the %s explanation, the disclaimer and no ranking', (tab, own) => {
      const rows = aboutInsights(tAboutInsightsCopy, tab).rows;

      expect(texts(tab)[0]).toBe('insights.aboutBody');
      expect(texts(tab)).not.toContain('insights.aboutRanking');
      expect(rows.slice(1)).toEqual(own(tAboutInsightsCopy).rows);
    });
  });

  describe('the ranking copy', () => {
    function ranking(locale: string): string {
      return resolvedLocale(locale).insights.aboutRanking;
    }

    it('names no weight, so tuning the ranker cannot make it a lie', () => {
      for (const locale of localesAboutInsightsCopy) {
        expect(ranking(locale)).not.toMatch(/[0-9]/);
      }
    });
  });
});
