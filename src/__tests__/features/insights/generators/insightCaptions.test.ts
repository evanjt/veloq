/**
 * Scenario: the card's caption sits under its graphic and states the number
 * the graphic shows. The HRV, weekly comparison and fitness milestone cards
 * carried no caption, and the number they showed came from a metric beside
 * the card that the graphic replaced.
 *
 * Expected behaviour: each caption states its numbers, the latest against the
 * mean and the week against the one compared, and never a reading of the
 * athlete's state. A fitness milestone's sheet leads with the estimate and its
 * change, so its caption names the estimate's source in words and its row
 * sentence states the estimate against the earlier one.
 */

import { generateHrvTrendInsight } from '@/features/insights/generators/hrvTrend';
import { generateSectionPRInsights } from '@/features/insights/generators/sectionPR';
import type { TFunc } from '@/features/insights/types';
import { datedSeries } from '@/__tests__/__shared__/datedSeries';
import type { HrvTrend } from 'veloqrs';
import { resolvedLocale } from '@/__tests__/i18n/resolvedLocale';

jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub'));

const t: TFunc = (key, params) => (params ? `${key}:${JSON.stringify(params)}` : key);
const NOW = Date.UTC(2026, 8, 20);

describe('insight card captions', () => {
  it('reads a section PR time the way the rest of the app does', () => {
    const caption = (bestTime: number) =>
      generateSectionPRInsights(
        [{ sectionId: 's1', sectionName: 'Orchard Lane', bestTime, daysAgo: 2, traversalCount: 5 }],
        NOW,
        t
      )[0]?.line ?? '';

    // 59.7 s past the minute carries into the next minute rather than reading "1:60".
    expect(caption(119.7)).toContain('"time":"2:00"');
    expect(caption(65)).toContain('"time":"1:05"');
    expect(caption(3725)).toContain('"time":"1:02:05"');
    for (let secs = 100; secs < 130; secs += 0.1) {
      const time = JSON.parse(caption(secs).split(':').slice(1).join(':')).time as string;
      expect(Number(time.split(':')[1])).toBeLessThan(60);
    }
  });
});

describe('hrvCardSaysWhatItMeasured', () => {
  // Scenario: the HRV card described a 7-day rolling average that is computed
  // nowhere. The engine takes the 7 calendar days ending today, keeps the days
  // with a reading, needs five, and compares the mean of the older half with the
  // mean of the newer half against the spread of the readings themselves, with
  // an override for two consecutive readings below the window mean that pass the
  // same test. A window whose halves were steady could still be labelled
  // `trendingDown` by that override, and the card then said the average was
  // declining. The average had not declined.
  //
  // Expected behaviour: the body names what actually moved. Halves say halves,
  // and the override says two consecutive readings below the window mean.

  const enAU = resolvedLocale('en-AU');

  const NOW = 1_700_000_000_000;

  /**
   * The real en-AU strings, resolved and interpolated the way i18next would.
   * Rendering through the locale file is the point: a body that reads correctly
   * with a stub key and wrongly with the shipped string is the defect itself.
   */
  function t(key: string, vars: Record<string, string | number> = {}): string {
    const value = key
      .split('.')
      .reduce<unknown>((node, part) => (node as Record<string, unknown>)?.[part], enAU);
    if (typeof value !== 'string') throw new Error(`missing key ${key}`);
    return value.replace(/{{(\w+)}}/g, (_, name: string) => String(vars[name] ?? ''));
  }

  function hrv(overrides: Partial<HrvTrend> = {}): HrvTrend {
    return {
      label: 'stable',
      reason: 'halves',
      avg: 50,
      latest: 49,
      dataPoints: 5,
      sparkline: datedSeries([50, 50, 50, 51, 49]),
      ...overrides,
    } as HrvTrend;
  }

  function bodyFor(trend: HrvTrend): string {
    const [insight] = generateHrvTrendInsight(trend, NOW, t);
    return insight.body ?? '';
  }

  describe('the HRV card says what it measured', () => {
    it('leaves the figures to the sheet, so the body restates none of them', () => {
      const body = bodyFor(hrv({ label: 'trendingUp', reason: 'halves', avg: 61, latest: 66 }));

      expect(body).not.toContain('61 ms');
      expect(body).not.toContain('5 readings');
      expect(body).not.toContain('66 ms');
    });
  });
});
