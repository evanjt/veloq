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

import * as fs from 'fs';
import * as path from 'path';

import { aboutInsightsBody } from '@/features/insights/lib/aboutCopy';
import { resolvedLocale } from '../i18n/resolvedLocale';

const LOCALES_DIR = path.join(__dirname, '../../i18n/locales');

const locales = fs
  .readdirSync(LOCALES_DIR)
  .filter((f) => f.endsWith('.json'))
  .map((f) => f.replace('.json', ''));

/** Stands in for i18next: returns the key so the composition is visible. */
const t = ((key: string) => key) as unknown as Parameters<typeof aboutInsightsBody>[0];

describe('the About Insights body', () => {
  it('explains the ranking on the tab that is ranked', () => {
    expect(aboutInsightsBody(t, 'insights').split('\n\n').slice(0, 2)).toEqual([
      'insights.aboutBody',
      'insights.aboutRanking',
    ]);
  });

  it('names each kind of card on the tab that is ranked, after the ranking', () => {
    expect(aboutInsightsBody(t, 'insights')).toContain(
      'insights.explanation.kinds.week.label: insights.explanation.kinds.week.text'
    );
  });

  it.each(['strength', 'routes', 'sections'] as const)(
    'says nothing about ranking on the %s tab',
    (tab) => {
      expect(aboutInsightsBody(t, tab)).toBe('insights.aboutBody');
    }
  );
});

describe('the ranking copy', () => {
  function ranking(locale: string): string {
    return resolvedLocale(locale).insights.aboutRanking;
  }

  it('names no weight, so tuning the ranker cannot make it a lie', () => {
    for (const locale of locales) {
      expect(ranking(locale)).not.toMatch(/[0-9]/);
    }
  });
});
