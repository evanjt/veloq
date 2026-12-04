/**
 * Scenario: one week's load read differently on two cards, a whole figure on
 * one and a decimal on the other, and the week's change was printed signed in
 * its row and unsigned in the title above it.
 *
 * Expected behaviour: a load prints the same wherever it is shown, and the
 * period comparison prints its change once, the title and the change row
 * carrying the same string.
 */

import { generatePeriodComparisonInsights } from '@/features/insights/generators/periodComparison';
import type { Insight, PeriodComparison, TFunc } from '@/features/insights/types';
import { seasonValueText } from '@/features/stats/lib/seasonValue';
import { initialiseI18n } from '@/i18n';
import { formatLoad } from '@/shared/format/format';

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub'));

const t: TFunc = (key, params) => (params ? `${key}:${JSON.stringify(params)}` : key);
const NOW = Date.UTC(2026, 8, 20);

const stats = (totalTss: number, count = 4) => ({
  count,
  totalDuration: 4 * 3600,
  totalDistance: 100_000,
  totalTss,
});

const comparison = (current: number, previous: number): PeriodComparison => ({
  metric: 'tss',
  current,
  previous,
  ratio: current / previous - 1,
  comparedStart: 0,
  direction: current > previous ? 'up' : 'down',
  verdict: 'moved',
});

function titlePercent(card: Insight): string {
  const params = JSON.parse(card.title.slice(card.title.indexOf(':') + 1)) as { percent: string };
  return params.percent;
}

beforeAll(async () => {
  await initialiseI18n('en-GB');
});

describe('a load prints one way', () => {
  it('prints the Season Comparison load as the Weekly Summary prints it', () => {
    expect(seasonValueText(412.3, 'tss', true)).toBe(formatLoad(412.3));
    expect(seasonValueText(1234.6, 'tss', true)).toBe('1,235');
  });

  it('keeps the unit on hours and distance', () => {
    expect(seasonValueText(12.34, 'hours', true)).toBe('12.3 h');
    expect(seasonValueText(80, 'distance', true)).toBe('80 km');
  });
});

describe('the period comparison prints its change once', () => {
  it('carries the same percent in the title and the change row on a rise', () => {
    const [card] = generatePeriodComparisonInsights(
      stats(450),
      stats(340),
      stats(1300),
      [],
      comparison(450, 340),
      null,
      NOW,
      t
    );

    expect(titlePercent(card)).toBe('+32%');
    expect(card.supportingData?.change?.value).toBe('+32%');
  });

  it('carries the same percent in the title and the change row on a fall', () => {
    const [card] = generatePeriodComparisonInsights(
      stats(250),
      stats(340),
      stats(1300),
      [],
      comparison(250, 340),
      null,
      NOW,
      t
    );

    expect(titlePercent(card)).toBe(card.supportingData?.change?.value);
    expect(titlePercent(card)).toBe('-26%');
  });

  it('carries the same percent in a rest week against the four-week average', () => {
    const [card] = generatePeriodComparisonInsights(
      stats(0, 0),
      stats(200),
      stats(1300),
      [],
      null,
      comparison(200, 325),
      NOW,
      t
    );

    expect(titlePercent(card)).toBe(card.supportingData?.change?.value);
    expect(titlePercent(card)).toBe('-38%');
  });
});
