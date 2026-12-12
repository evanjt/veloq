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
import { generatePeriodComparisonInsights } from '@/features/insights/generators/periodComparison';
import { generateFitnessMilestoneInsights } from '@/features/insights/generators/fitnessMilestone';
import { generateSectionPRInsights } from '@/features/insights/generators/sectionPR';
import { generateStrengthInsights } from '@/features/insights/generators/strength';
import type { StrengthSummary } from '@/features/strength/types';
import type { TFunc } from '@/features/insights/types';
import { datedSeries } from '@/__tests__/__shared__/datedSeries';
import fs from 'fs';
import path from 'path';
import type { HrvTrend } from 'veloqrs';
import { resolvedLocale } from '@/__tests__/i18n/resolvedLocale';

jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub'));

const t: TFunc = (key, params) => (params ? `${key}:${JSON.stringify(params)}` : key);
const NOW = Date.UTC(2026, 8, 20);
const DAY = 86_400;

const stats = (totalTss: number, totalDuration = 4 * 3600, count = 4) => ({
  count,
  totalDuration,
  totalDistance: 100_000,
  totalTss,
});

describe('insight card captions', () => {
  vaultIt('states the latest HRV against the window mean', () => {
    const [card] = generateHrvTrendInsight(
      {
        label: 'trendingDown',
        avg: 61.6,
        latest: 57.6,
        dataPoints: 7,
        sparkline: datedSeries([64, 63, 63, 62, 61, 60, 58]),
      },
      NOW,
      t
    );

    expect(card.subtitle).toBe('insights.caption.mean:{"avg":"62 ms"}');
  });

  vaultIt('states this week against last week in the comparison unit', () => {
    const [card] = generatePeriodComparisonInsights(
      stats(450),
      stats(340),
      stats(1300),
      [],
      {
        metric: 'tss',
        current: 450,
        previous: 340,
        ratio: 450 / 340 - 1,
        comparedStart: 0,
        direction: 'up',
        verdict: 'moved',
      },
      null,
      NOW,
      t
    );

    expect(card.subtitle).toBe(
      'insights.caption.thisWeekAgainstLast:{"current":"450","previous":"340"}'
    );
  });

  vaultIt('states a rest week against the four-week average in time', () => {
    const [card] = generatePeriodComparisonInsights(
      stats(0, 0, 0),
      stats(100, 2 * 3600),
      stats(800, 24 * 3600),
      [],
      null,
      {
        metric: 'duration',
        current: 2 * 3600,
        previous: 6 * 3600,
        ratio: -2 / 3,
        comparedStart: 0,
        direction: 'down',
        verdict: 'declined',
      },
      NOW,
      t
    );

    expect(card.subtitle).toBe(
      'insights.caption.lastWeekAgainstAverage:{"current":"2 h","previous":"6 h"}'
    );
  });

  vaultIt('writes summed week time as hours and minutes in both the body and the caption', () => {
    const [card] = generatePeriodComparisonInsights(
      stats(0, 23_400),
      stats(0, 18_000),
      stats(0, 72_000),
      [],
      {
        metric: 'duration',
        current: 23_400,
        previous: 18_000,
        ratio: 0.3,
        comparedStart: 0,
        direction: 'up',
        verdict: 'improved',
      },
      null,
      NOW,
      t
    );

    expect(card.body).toContain('"current":"6 h 30 min","previous":"5 h"');
    expect(card.subtitle).toContain('"current":"6 h 30 min"');
  });

  vaultIt('states the eFTP against the one it was compared with', () => {
    const cards = generateFitnessMilestoneInsights(
      {
        latestFtp: 252,
        previousFtp: 240,
        deltaWatts: 12,
        latestDate: NOW / 1000,
        previousDate: NOW / 1000 - 30 * DAY,
        sampleCount: 31,
      },
      null,
      null,
      NOW,
      t
    );

    expect(cards[0]?.subtitle).toBe('insights.milestone.powerSource');
    expect(cards[0]?.line).toMatch(/"current":"252 ?W"/);
    expect(cards[0]?.line).toMatch(/"previous":"240 ?W"/);
  });

  vaultIt('states the pace against the earlier one in the athlete unit', () => {
    const cards = generateFitnessMilestoneInsights(
      null,
      {
        latestPace: 4.2,
        previousPace: 4.0,
        gainPercent: 5,
        deltaSeconds: 12,
        latestPaceMetricText: '3:58',
        previousPaceMetricText: '4:10',
        latestDate: NOW / 1000,
        previousDate: NOW / 1000 - 20 * DAY,
        sampleCount: 6,
      },
      null,
      NOW,
      t
    );

    expect(cards[0]?.subtitle).toBe('insights.milestone.paceSource');
    expect(cards[0]?.line).toMatch(/"current":"3:58 ?\/km"/);
    expect(cards[0]?.line).toMatch(/"previous":"4:10 ?\/km"/);
  });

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

  vaultIt('states the balance ratio beside the sets on each side', () => {
    const summary: StrengthSummary = {
      muscleVolumes: [],
      activityCount: 4,
      totalSets: 17,
      maxWeightedSets: 12,
      balance: [
        {
          id: 'press_pull',
          leftSlug: 'chest',
          rightSlug: 'upper-back',
          leftWeightedSets: 12,
          rightWeightedSets: 5,
          dominantSlug: 'chest',
          ratio: 2.4,
          status: 'watch',
        },
      ],
    } as unknown as StrengthSummary;
    const balance = generateStrengthInsights(summary, [summary], [], NOW, t).find(
      (insight) => insight.category === 'strength_balance'
    );

    expect(balance?.subtitle).toMatch(/ 12 · .* 5 · 2\.4x$/);
  });
});

interface Json {
  [k: string]: Json | string;
}

const dir = path.join(__dirname, '../../../../../src/i18n/locales');

const locales = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));

function load(file: string): Record<string, Json> {
  return resolvedLocale(file.replace('.json', '')) as unknown as Record<string, Json>;
}

function tFor(bundle: Record<string, Json>) {
  return (key: string, vars: Record<string, string | number> = {}): string => {
    const value = key
      .split('.')
      .reduce<Json | string | undefined>(
        (n, p) => (typeof n === 'object' ? n[p] : undefined),
        bundle
      );
    if (typeof value !== 'string') throw new Error(`missing key ${key}`);
    return value.replace(/{{(\w+)}}/g, (_, n: string) => String(vars[n] ?? ''));
  };
}

const hrv = (o: Partial<HrvTrend>): HrvTrend =>
  ({
    label: 'stable',
    reason: 'halves',
    avg: 50,
    latest: 49,
    dataPoints: 5,
    sparkline: [],
    ...o,
  }) as HrvTrend;

const titleOf = (trend: HrvTrend) =>
  generateHrvTrendInsight(trend, 1_700_000_000_000, tFor(load('en-GB.json')))[0].title;

vaultDescribe('copyOutsideInsightsStatesMeasures', () => {
  // Scenario: copy outside Insights told the athlete what a zone is for, and the
  // HRV card titled a measured change as a judgement on recovery.
  //
  // Expected behaviour: the HRV title states the measured comparison and the rule
  // that fired, the form definition carries no zone sentence, and What's New makes
  // no readiness claim. All 17 locales.

  describe('HRV title states the measurement', () => {
    it('names the halves comparison and no recovery claim', () => {
      for (const label of ['trendingUp', 'trendingDown', 'stable']) {
        expect(titleOf(hrv({ label }))).not.toMatch(/recovery/i);
      }
      expect(titleOf(hrv({ label: 'trendingDown' }))).toMatch(/lower/);
      expect(titleOf(hrv({ label: 'trendingUp' }))).toMatch(/higher/);
    });

    it('names the two-reading rule when that fired, not a lower half', () => {
      const title = titleOf(hrv({ label: 'trendingDown', reason: 'lastTwoDays' }));
      expect(title).toMatch(/last two readings/);
      expect(title).not.toMatch(/half/);
    });
  });

  describe.each(locales)('%s', (file) => {
    const bundle = load(file);

    it('has no form zone sentence keys', () => {
      for (const key of [
        'optimalZone',
        'toBuildFitness',
        'forRaces',
        'highRiskZone',
        'toPreventOvertraining',
      ]) {
        expect((bundle.fitnessScreen as Json)?.[key]).toBeUndefined();
      }
    });

    it("has one sentence in the What's New fitness slide, with no readiness claim", () => {
      const body = ((bundle.whatsNew as Json).v022 as Json).fitnessBody as string;
      expect(body.split(/[.。]\s*/).filter(Boolean)).toHaveLength(1);
      expect(body).not.toMatch(/ready to perform/i);
    });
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
    vaultIt(
      'names two consecutive readings, not a falling average, when the override fired',
      () => {
        // The engine labels `trendingDown` off `lastTwoDays` when the halves sit
        // inside the window's scatter and the window ends on two consecutive
        // readings well under the ones before them.
        const body = bodyFor(hrv({ label: 'trendingDown', reason: 'lastTwoDays' }));

        expect(body).toContain('last two readings');
        expect(body).toContain('consecutive days');
        expect(body).not.toContain('rolling average');
        expect(body).not.toMatch(/average.{0,20}is declining/);
      }
    );

    vaultIt('names the halves when the window itself moved', () => {
      const body = bodyFor(hrv({ label: 'trendingDown', reason: 'halves', avg: 50, latest: 40 }));

      expect(body).toContain('newer half');
      expect(body).toContain('older half');
      expect(body).not.toContain('rolling average');
    });

    it('leaves the figures to the sheet, so the body restates none of them', () => {
      const body = bodyFor(hrv({ label: 'trendingUp', reason: 'halves', avg: 61, latest: 66 }));

      expect(body).not.toContain('61 ms');
      expect(body).not.toContain('5 readings');
      expect(body).not.toContain('66 ms');
    });

    vaultIt('describes the computation the engine actually runs, with no rolling average', () => {
      const [insight] = generateHrvTrendInsight(hrv(), NOW, t);
      const method = insight.methodology?.description ?? '';

      expect(method).toContain('7 calendar days');
      expect(method).toContain('at least five');
      expect(method).toContain('95% interval');
      expect(method).toContain('2%');
      expect(method).toContain('consecutive days');
      expect(method).not.toContain('rolling average');
    });
  });
});
