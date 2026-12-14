import { createInstance } from 'i18next';
import { generateFitnessMilestoneInsights } from '@/features/insights/generators/fitnessMilestone';
import { generateHrvTrendInsight } from '@/features/insights/generators/hrvTrend';
import { generatePeriodComparisonInsights } from '@/features/insights/generators/periodComparison';
import { generateRouteInsights } from '@/features/insights/generators/routeInsights';
import { generateSectionChangedInsights } from '@/features/insights/generators/sectionChanged';
import { generateSectionPRInsights } from '@/features/insights/generators/sectionPR';
import { generateStalePRInsights } from '@/features/insights/generators/stalePr';
import { printedValue } from '@/features/insights/lib/printedValue';
import type { Insight, TFunc, FtpTrend, PaceTrend, SeriesPoint } from '@/features/insights/types';
import { generateStrengthInsights } from '@/features/insights/generators/strength';
import { loadableLocales } from '@/i18n/localeBundles';
import type { StalePrOpportunity } from 'veloqrs';
import { insightCategories } from '@/__tests__/__shared__/insightCategories';
import {
  DAY,
  NOW,
  easedOff,
  efforts,
  lopsided,
  oneOfEach,
  summary,
} from '@/__tests__/__shared__/insightsOfEveryKind';
import { resolvedLocale } from '@/__tests__/i18n/resolvedLocale';
import { fixtures } from '@/shared/demo/activity/activities';
import { INSIGHTS_CONFIG } from '@/features/insights/lib/config';
import { seriesChartModel } from '@/shared/charts/seriesChart';
import { paceSeriesFormat } from '@/features/insights/lib/paceSeriesFormat';
import { paceSecondsForUnit, paceUnitLabel, swimPaceUnitLabel } from '@/shared/format/format';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { changeLanguage, i18n, initialiseI18n } from '@/i18n';
import { FitnessMilestoneContent } from '@/features/insights/components/content/FitnessMilestoneContent';
import { MethodologySection } from '@/features/insights/components/MethodologySection';
import { InsightListCard } from '@/features/insights/components/InsightListCard';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
    () => require('@/__tests__/__shared__/veloqrsStub'),
  ])
);

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/app',
    [() => jest.requireActual('@/shared/app'), () => ({ useTheme: () => ({ isDark: false }) })],
    1
  )
);

const EN_GB_LINE_CAP = 52;

async function translatorFor(locale: string): Promise<TFunc> {
  const instance = createInstance();
  await instance.init({
    lng: locale,
    resources: { [locale]: { translation: resolvedLocale(locale) } },
    interpolation: { escapeValue: false },
  });
  return instance.t.bind(instance) as unknown as TFunc;
}

const week = (totalTss: number) => ({ count: 2, totalDuration: 3600, totalDistance: 1, totalTss });

function stale(sectionId: string, fitnessMetric: string, unit: string): StalePrOpportunity {
  return {
    sectionId,
    sectionName: 'Quarry',
    bestTimeSecs: 240,
    daysSinceLast: 60,
    traversalCount: 4,
    fitnessMetric,
    currentValue: fitnessMetric === 'power' ? 260 : 3.9,
    previousValue: fitnessMetric === 'power' ? 240 : 3.7,
    gainPercent: 8,
    unit,
    sportType: fitnessMetric === 'power' ? 'Ride' : 'Run',
    bestActivityId: `${sectionId}-2`,
    recentEfforts: efforts([`${sectionId}-1`, `${sectionId}-2`]),
  } as StalePrOpportunity;
}

function otherShapes(t: TFunc): Insight[] {
  const previousDate = 1_700_000_000;
  const paceTrend = (latestPace: number, previousPace: number) => ({
    latestPace,
    previousPace,
    gainPercent: ((latestPace - previousPace) / previousPace) * 100,
    deltaSeconds: latestPace > previousPace ? 12 : -12,
    previousDate,
    latestDate: previousDate + DAY * 2,
    sampleCount: 3,
    history: [previousPace, latestPace].map((value, i) => ({
      value,
      date: previousDate + i * DAY,
    })),
  });
  const hrv = (label: string, reason?: string) => ({
    label,
    ...(reason ? { reason } : {}),
    avg: 52,
    latest: label === 'trendingUp' ? 58 : label === 'stable' ? 52 : 46,
    dataPoints: 7,
    sparkline: [50, 52, 55].map((value, i) => ({ value, date: DAY * (i + 1) })),
  });
  const route = (routeId: string, isRecentRecord: boolean, trend: number) => ({
    routeId,
    routeName: 'Loop',
    sportType: 'Run',
    isReverse: false,
    isRecentRecord,
    trend,
    bestTime: 1500,
    daysSinceLast: 3,
    attemptCount: 8,
    recentEfforts: [],
  });
  const oneSided: typeof lopsided = {
    ...lopsided,
    rightWeightedSets: 0,
    ratio: null,
    status: 'one-sided',
  };
  const weekly = [1000, 2000, 3000, 4000].map((startTs, index) => ({
    ...summary(index + 2, index + 1, [oneSided]),
    startTs,
  }));

  return [
    ...generateSectionPRInsights(
      [
        {
          sectionId: 'ridge',
          sectionName: 'Ridge',
          sportType: 'Ride',
          bestTime: 252,
          daysAgo: 1,
          traversalCount: 4,
          previousBestTime: 258,
          deltaSeconds: 6,
          recentEfforts: [],
        },
      ],
      NOW,
      t
    ),
    ...generateFitnessMilestoneInsights(
      {
        previousFtp: 250,
        latestFtp: 230,
        deltaWatts: -20,
        previousDate,
        latestDate: previousDate + DAY * 2,
        sampleCount: 3,
        history: [],
      },
      paceTrend(3.9, 3.7),
      paceTrend(1.2, 1.3),
      NOW,
      t
    ),
    ...generatePeriodComparisonInsights(
      week(400),
      week(300),
      week(200),
      [],
      {
        metric: 'duration',
        current: 3600,
        previous: 2700,
        ratio: 1 / 3,
        comparedStart: 0,
        direction: 'flat',
        verdict: 'flat',
      },
      null,
      NOW,
      t
    ),
    ...generatePeriodComparisonInsights(
      { ...week(0), count: 0 },
      week(300),
      { ...week(200), count: 8 },
      [],
      null,
      {
        metric: 'tss',
        current: 300,
        previous: 200,
        ratio: 0.5,
        comparedStart: 0,
        direction: 'up',
        verdict: 'moved',
      },
      NOW,
      t
    ),
    ...generatePeriodComparisonInsights(
      { ...week(0), count: 0 },
      week(300),
      { ...week(200), count: 8 },
      [],
      null,
      {
        metric: 'duration',
        current: 2700,
        previous: 3600,
        ratio: -0.25,
        comparedStart: 0,
        direction: 'flat',
        verdict: 'flat',
      },
      NOW,
      t
    ),
    ...generateHrvTrendInsight(hrv('trendingDown'), NOW, t),
    ...generateHrvTrendInsight(hrv('trendingDown', 'lastTwoDays'), NOW, t),
    ...generateHrvTrendInsight(hrv('stable'), NOW, t),
    ...generateRouteInsights([route('hill', false, 1)], undefined, NOW, t),
    ...generateRouteInsights([route('dale', false, -1)], undefined, NOW, t),
    ...generateRouteInsights(
      [route('hill', true, 0), route('dale', false, 1), route('vale', false, -1)],
      { records: 1, faster: 1, slower: 1 },
      NOW,
      t
    ),
    ...generateStalePRInsights([stale('quarry', 'pace', '/km')], t, NOW),
    ...generateStalePRInsights([stale('pool', 'pace', '/100m')], t, NOW),
    ...generateStalePRInsights(
      [stale('quarry', 'power', 'W'), stale('ridge', 'pace', '/km')],
      t,
      NOW
    ),
    ...generateSectionChangedInsights(
      ['split', 'restored'].map((kind, i) => ({
        sectionId: `weir-${kind}`,
        sectionName: 'Weir',
        kind,
        at: NOW - i,
      })),
      NOW,
      t
    ),
    ...generateSectionChangedInsights(
      [{ sectionId: 'weir-back', sectionName: 'Weir', kind: 'reverted', at: NOW }],
      NOW,
      t
    ),
    ...generateStrengthInsights(
      summary(18, 1, [oneSided]),
      weekly,
      [{ ...easedOff, changePct: null, trend: 'up', baselineAverage: 0 }],
      NOW,
      t
    ),
  ];
}

const TREND_LOOKBACK_DAYS = 30;

const DAY_MS = 86_400_000;

function cyclingEftp(day: { sportInfo?: { type: string; eftp?: number }[] }): number {
  return day.sportInfo?.find((s) => s.type === 'Ride')?.eftp ?? 0;
}

const NOWDemoFitnessMilestone = 1_700_000_000_000;

const t = (key: string) => key;

function dataPoint(insight: Insight, label: string): string | number | undefined {
  return insight.supportingData?.dataPoints?.find((p) => p.label === label)?.value;
}

const ftp = (over: Partial<FtpTrend>): FtpTrend => ({
  latestFtp: 168,
  previousFtp: 155,
  latestDate: NOWDemoFitnessMilestone,
  previousDate: NOWDemoFitnessMilestone,
  sampleCount: 20,
  ...over,
});

const pace = (over: Partial<PaceTrend>): PaceTrend => ({
  latestPace: 3.5,
  previousPace: 3.2,
  latestPaceMetricText: '4:46',
  latestPaceImperialText: '7:40',
  previousPaceMetricText: '5:12',
  previousPaceImperialText: '8:23',
  latestDate: NOWDemoFitnessMilestone,
  previousDate: NOWDemoFitnessMilestone,
  sampleCount: 10,
  ...over,
});

afterAll(settleVariants);

describe('fitnessMilestone', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('@/shared/app', 0);
  });

  describe('insightRowLine', () => {
    beforeAll(() => {
      useVariant('veloqrs', 0);
    });

    /**
     * Scenario: the Insights list draws each card as one row holding one sentence
     * that says what changed and by how much, in the athlete's language.
     *
     * Expected behaviour: every card of every shape, as its generator writes it in
     * every locale, carries a translated sentence on one line holding the figure
     * and the change the card states, short enough in en-GB to fit a narrow phone.
     */

    /** About what one line holds at the row's type size on a 360 dp phone, names included. */

    /** The shapes the one-of-each set leaves out: groups, falls, the other sports and rules. */

    describe.each(loadableLocales())('the row sentence in %s', (locale) => {
      let cards: Insight[] = [];

      beforeAll(async () => {
        const t = await translatorFor(locale);
        cards = [...oneOfEach(t, [easedOff]), ...otherShapes(t)];
      });

      vaultIt('is built for a card in every category', () => {
        const built = new Set(cards.map((card) => card.category));
        expect([...built].sort()).toEqual([...insightCategories()].sort());
      });

      vaultIt('is one translated line on every card', () => {
        for (const card of cards) {
          expect({ id: card.id, line: card.line }).toEqual({
            id: card.id,
            line: expect.any(String),
          });
          expect(card.line.trim()).not.toBe('');
          expect(card.line).not.toMatch(/\n/);
          expect(card.line).not.toMatch(/insights\.|\{\{/);
        }
      });

      it('holds the figure and the change the card states', () => {
        for (const card of cards) {
          const { hero, change } = card.supportingData ?? {};
          if (hero)
            expect({ id: card.id, line: card.line }).toEqual({
              id: card.id,
              line: expect.stringContaining(printedValue(hero)),
            });
          if (change)
            expect({ id: card.id, line: card.line }).toEqual({
              id: card.id,
              line: expect.stringContaining(printedValue(change)),
            });
        }
      });
    });

    describe('the row sentence in en-GB', () => {
      vaultIt('fits one line of a narrow phone', async () => {
        const t = await translatorFor('en-GB');
        const cards = [...oneOfEach(t, [easedOff]), ...otherShapes(t)];
        const long = cards.filter((card) => card.line.length > EN_GB_LINE_CAP);
        expect(long.map((card) => `${card.id}: ${card.line}`)).toEqual([]);
      });

      vaultIt('leads a record with its place, then its time and the margin', async () => {
        const t = await translatorFor('en-GB');
        const record = otherShapes(t).find(
          (card) =>
            card.category === 'section_pr' && card.supportingData?.sections?.[0]?.deltaSeconds
        );
        expect(record?.line).toBe('New best on Ridge, 4:12, 0:06 faster');
      });
    });
  });

  describe('demoFitnessMilestone', () => {
    beforeAll(() => {
      useVariant('veloqrs', 1);
    });

    /**
     * Scenario: the demo athlete's daily power estimate never moved by the
     * milestone gate inside the trend window, so the fitness milestone card and
     * its sheet could not be seen in demo mode.
     *
     * Expected behaviour: the newest demo day's cycling estimate sits at least
     * the milestone gate above the one the trend compares against, and the
     * milestone generator turns that pair into an FTP milestone.
     */

    describe('the demo power estimate', () => {
      const days = [...fixtures.wellness].sort((a, b) => a.id.localeCompare(b.id));
      const latest = days[days.length - 1];
      const cutoff = new Date(Date.parse(`${latest.id}T00:00:00Z`) - TREND_LOOKBACK_DAYS * DAY_MS)
        .toISOString()
        .slice(0, 10);
      const previous = [...days].reverse().find((d) => d.id <= cutoff)!;

      it('rises by the milestone gate across the trend window', () => {
        expect(cyclingEftp(latest) - cyclingEftp(previous)).toBeGreaterThanOrEqual(
          INSIGHTS_CONFIG.thresholds.minFtpChangeWatts
        );
      });

      it('yields an FTP milestone insight', () => {
        const trend = {
          latestFtp: cyclingEftp(latest),
          previousFtp: cyclingEftp(previous),
          deltaWatts: cyclingEftp(latest) - cyclingEftp(previous),
          latestDate: Date.parse(`${latest.id}T00:00:00Z`) / 1000,
          previousDate: Date.parse(`${previous.id}T00:00:00Z`) / 1000,
          history: [],
          sampleCount: TREND_LOOKBACK_DAYS,
        } as unknown as FtpTrend;
        const ids = generateFitnessMilestoneInsights(trend, null, null, Date.now(), (k) => k).map(
          (i) => i.id
        );
        expect(ids).toContain('fitness_milestone-ftp');
      });
    });

    describe('fitnessMilestoneReadsTheEngineStep', () => {
      // Scenario: the FTP step and the pace gain were subtracted in TypeScript from
      // trend records the engine returns, so the insights tab, the notification body
      // and the widget snapshot each had to repeat the arithmetic and the rounding to
      // state the same move.
      //
      // Expected behaviour: the generator renders the step the trend carries and
      // derives none of it. The gate stays here, the arithmetic does not.

      describe('generateFitnessMilestoneInsights', () => {
        it('states the FTP step the trend carries', () => {
          const insight = generateFitnessMilestoneInsights(
            ftp({ deltaWatts: 13 }),
            null,
            null,
            NOWDemoFitnessMilestone,
            t
          )[0];

          expect(dataPoint(insight, 'insights.data.change')).toBe('+13');
        });

        it('names Veloq for the eFTP when the library has no intervals.icu rows', () => {
          const [insight] = generateFitnessMilestoneInsights(
            ftp({ deltaWatts: 13 }),
            null,
            null,
            NOWDemoFitnessMilestone,
            t,
            true,
            false
          );

          expect(insight.methodology!.description).toBe('insights.methodology.ftpEstimationVeloq');
        });

        it('keeps the intervals.icu eFTP when the library holds intervals.icu rows', () => {
          const [insight] = generateFitnessMilestoneInsights(
            ftp({ deltaWatts: 13 }),
            null,
            null,
            NOWDemoFitnessMilestone,
            t,
            true,
            true
          );

          expect(insight.methodology!.description).toBe('insights.methodology.ftpEstimation');
        });

        it('holds the step back when the trend carries none, rather than subtracting its own', () => {
          expect(
            generateFitnessMilestoneInsights(ftp({}), null, null, NOWDemoFitnessMilestone, t)
          ).toHaveLength(0);
        });

        it('keeps the watts threshold as a gate over the step the trend states', () => {
          const under = ftp({ latestFtp: 159, previousFtp: 155, deltaWatts: 4 });

          expect(
            generateFitnessMilestoneInsights(under, null, null, NOWDemoFitnessMilestone, t)
          ).toHaveLength(0);
        });

        it('states the pace gain the trend carries', () => {
          const insight = generateFitnessMilestoneInsights(
            {},
            pace({ gainPercent: 9.375, deltaSeconds: 26.785714285 }),
            null,
            NOWDemoFitnessMilestone,
            t
          )[0];

          expect(dataPoint(insight, 'insights.data.improvement')).toBe('+9%');
          expect(insight.title).toBe('insights.milestone.runUp');
        });

        it('holds the pace step back when the trend carries no move', () => {
          expect(
            generateFitnessMilestoneInsights({}, pace({}), null, NOWDemoFitnessMilestone, t)
          ).toHaveLength(0);
        });

        it('holds back a gain the engine arrow reads as flat, however large the percentage', () => {
          const flat = pace({ gainPercent: 1.4, deltaSeconds: 2, glyph: '→' });

          expect(
            generateFitnessMilestoneInsights({}, flat, null, NOWDemoFitnessMilestone, t)
          ).toHaveLength(0);
          expect(
            generateFitnessMilestoneInsights(
              {},
              { ...flat, glyph: '↑' },
              null,
              NOWDemoFitnessMilestone,
              t
            )
          ).toHaveLength(1);
        });

        it('paces the swim trend in the unit the engine measured it in', () => {
          const insight = generateFitnessMilestoneInsights(
            {},
            null,
            pace({
              latestPace: 1.25,
              previousPace: 1.0,
              latestPaceMetricText: '1:20',
              previousPaceMetricText: '1:40',
              gainPercent: 25,
              deltaSeconds: 20,
            }),
            NOWDemoFitnessMilestone,
            t
          )[0];

          expect(dataPoint(insight, 'insights.data.improvement')).toBe('+25%');
        });
      });
    });

    describe('paceSeriesCarriesEngineText', () => {
      // Scenario: the stale record sheet and the pace milestone chart print a pace
      // series, and the engine sent each point's pace text beside its speed.
      //
      // Expected behaviour: a value that is one of the points reads that point's
      // text in the unit system shown, with the unit after it, and the record
      // effort's pace reads the engine's text for it. The texts here match no
      // speed's own format, so a point printed from its speed fails.

      const NOW = 1_700_000_000_000;

      const DAY = 86_400;

      const t = (key: string, params?: Record<string, string | number>) =>
        params ? `${key} ${JSON.stringify(params)}` : key;

      const points = (): SeriesPoint[] =>
        [3.0, 3.1, 3.2, 3.3, 3.4, 3.5].map((value, i) => ({
          value,
          date: 1_690_000_000 + i * DAY,
          metricText: `m-${i}`,
          imperialText: `i-${i}`,
        }));

      describe('paceSeriesFormat', () => {
        const format = (isMetric: boolean) => paceSeriesFormat(points(), isMetric, '/u');

        it('reads a point by its value in the unit system shown', () => {
          expect(format(true)(3.2)).toBe('m-2/u');
          expect(format(false)(3.2)).toBe('i-2/u');
        });

        it('prints a value that is no point as nothing, never a speed formatted here', () => {
          expect(format(true)(3.25)).toBe('');
        });

        it('prints nothing for a series with no text', () => {
          expect(paceSeriesFormat([{ value: 3, date: 1 }], true)(3)).toBe('');
        });
      });

      describe('pace chart axis marks', () => {
        const model = (marksOnSamples: boolean) =>
          seriesChartModel(points(), { formatDate: String, invert: false, marksOnSamples });

        it('marks the top, middle and bottom at points, with no padding past the data', () => {
          const chart = model(true);
          expect(chart?.yMarks).toEqual([3.5, 3.2, 3.0]);
          expect(chart?.yDomain).toEqual([3.0, 3.5]);
        });

        it('marks an inverted series fastest value first', () => {
          const chart = seriesChartModel(points(), {
            formatDate: String,
            invert: true,
            marksOnSamples: true,
          });
          expect(chart?.yMarks).toEqual([3.0, 3.2, 3.5]);
        });

        it('prints every mark from the engine text, unlike the speed format', () => {
          const format = paceSeriesFormat(points(), true, '/km');
          expect(model(true)?.yMarks?.map(format)).toEqual(['m-5/km', 'm-2/km', 'm-0/km']);
        });

        it('pads the domain and marks round values rather than samples by default', () => {
          const chart = model(false);
          expect(chart?.yMarks).not.toEqual([3.5, 3.2, 3.0]);
          expect(chart!.yDomain[0]).toBeLessThan(3.0);
          expect(chart!.yDomain[1]).toBeGreaterThan(3.5);
        });

        it('flags the stale record sheet and milestone pace series', () => {
          const [milestone] = generateFitnessMilestoneInsights(
            null,
            {
              latestPace: 3.5,
              previousPace: 3.2,
              latestPaceMetricText: 'm-now',
              latestPaceImperialText: 'i-now',
              previousPaceMetricText: 'm-then',
              previousPaceImperialText: 'i-then',
              latestDate: NOW,
              previousDate: NOW,
              sampleCount: 10,
              gainPercent: 9,
              deltaSeconds: 10,
              history: points(),
            },
            null,
            NOW,
            t,
            true
          );
          const history = milestone?.supportingData?.history;
          expect(history && 'series' in history && history.series[0]?.marksOnSamples).toBe(true);
        });
      });

      describe('stale record sheet', () => {
        const opportunity = (over: Record<string, unknown>) =>
          ({
            sectionId: 'river',
            sectionName: 'river',
            bestTimeSecs: 1260,
            daysSinceLast: 45,
            traversalCount: 8,
            fitnessMetric: 'pace',
            currentValue: 3.5,
            previousValue: 3.0,
            currentMetricText: 'm-now',
            currentImperialText: 'i-now',
            previousMetricText: 'm-then',
            previousImperialText: 'i-then',
            gainPercent: 5,
            unit: '/km',
            sportType: 'Run',
            prDate: 1_690_000_000,
            prSpeed: 3.3,
            prSpeedMetricText: 'm-effort',
            prSpeedImperialText: 'i-effort',
            prSharePercent: 98,
            fitnessHistory: points(),
            recentEfforts: [],
            ...over,
          }) as unknown as StalePrOpportunity;

        const section = (isMetric: boolean, over: Record<string, unknown> = {}) => {
          const [insight] = generateStalePRInsights([opportunity(over)], t, NOW, isMetric);
          return insight.supportingData?.stalePrSections?.[0];
        };

        it('prints the fitness points and the record effort from the engine text', () => {
          const metric = section(true);
          expect(metric?.fitness.format?.(3.2)).toBe('m-2/km');
          expect(metric?.effort).toContain('m-effort/km');

          const imperial = section(false);
          expect(imperial?.fitness.format?.(3.2)).toBe('i-2/mi');
          expect(imperial?.effort).toContain('i-effort/mi');
        });

        it('prints no effort pace when the engine sent no text for it', () => {
          expect(section(true, { prSpeedMetricText: null })?.effort).toBeUndefined();
        });
      });

      describe('pace milestone chart', () => {
        const trend = (): PaceTrend => ({
          latestPace: 3.5,
          previousPace: 3.2,
          latestPaceMetricText: 'm-now',
          latestPaceImperialText: 'i-now',
          previousPaceMetricText: 'm-then',
          previousPaceImperialText: 'i-then',
          latestDate: NOW,
          previousDate: NOW,
          sampleCount: 10,
          gainPercent: 9,
          deltaSeconds: 10,
          history: points(),
        });

        it('prints a history point from the engine text with the unit', () => {
          const [metric] = generateFitnessMilestoneInsights(null, trend(), null, NOW, t, true);
          const [imperial] = generateFitnessMilestoneInsights(null, trend(), null, NOW, t, false);

          const formatOf = (insight: typeof metric) => {
            const history = insight?.supportingData?.history;
            return history && 'series' in history ? history.series[0]?.format : undefined;
          };
          expect(formatOf(metric)?.(3.4)).toBe('m-4/km');
          expect(formatOf(imperial)?.(3.4)).toBe('i-4/mi');
        });
      });
    });

    describe('paceUnitsFollowPreference', () => {
      // Scenario: an athlete on imperial units reads running pace per kilometre and
      // swim pace per 100 m on the pace milestone and the stale record card, with the
      // engine's metric change in seconds per kilometre printed under a mile label.
      //
      // Expected behaviour: each pace figure and its suffix, on the data points and in
      // the row sentence, follow the unit preference.

      const NOW = 1_700_000_000_000;

      const t = (key: string, params?: Record<string, string | number>) =>
        key === 'units.secondsValue'
          ? `${params?.value} s`
          : params
            ? `${key} ${JSON.stringify(params)}`
            : key;

      const trend = (over: Partial<PaceTrend>): PaceTrend => ({
        latestPace: 3.5,
        previousPace: 3.2,
        latestPaceMetricText: 'm-now',
        latestPaceImperialText: 'i-now',
        previousPaceMetricText: 'm-then',
        previousPaceImperialText: 'i-then',
        latestDate: NOW,
        previousDate: NOW,
        sampleCount: 10,
        gainPercent: 9,
        deltaSeconds: 10,
        ...over,
      });

      const point = (insight: Insight, label: string) =>
        insight.supportingData?.dataPoints?.find((p) => p.label === label);

      describe('pace unit labels', () => {
        vaultIt('names the unit the preference reads', () => {
          expect(paceUnitLabel(true)).toBe('/km');
          expect(paceUnitLabel(false)).toBe('/mi');
          expect(swimPaceUnitLabel(true)).toBe('/100m');
          expect(swimPaceUnitLabel(false)).toBe('/100yd');
        });

        it('converts a change in seconds per kilometre to seconds per mile', () => {
          expect(paceSecondsForUnit(10, 'run', true)).toBe(10);
          expect(paceSecondsForUnit(10, 'run', false)).toBeCloseTo(16.09, 1);
        });

        it('converts a change in seconds per 100 m to seconds per 100 yd', () => {
          expect(paceSecondsForUnit(10, 'swim', true)).toBe(10);
          expect(paceSecondsForUnit(10, 'swim', false)).toBeCloseTo(9.14, 1);
        });
      });

      describe('pace milestone under imperial units', () => {
        it('states the run pace per mile in its points and its sentence', () => {
          const [insight] = generateFitnessMilestoneInsights(null, trend({}), null, NOW, t, false);

          expect(insight.line).toMatch(/i-now ?\/mi/);
          expect(insight.line).toMatch(/i-then ?\/mi/);
          expect(insight.line).not.toContain('/km');
          expect(point(insight, 'insights.data.currentPace')).toMatchObject({
            value: 'i-now',
            unit: '/mi',
          });
          expect(point(insight, 'insights.data.previousPace')).toMatchObject({
            value: 'i-then',
            unit: '/mi',
          });
        });

        it('states the swim pace per 100 yd in its points and its sentence', () => {
          const [insight] = generateFitnessMilestoneInsights(
            null,
            null,
            trend({
              latestPace: 1.2,
              previousPace: 1.1,
              latestPaceImperialText: 'swim-i-now',
              deltaSeconds: 8,
            }),
            NOW,
            t,
            false
          );

          expect(insight.line).toMatch(/swim-i-now ?\/100yd/);
          expect(insight.line).not.toContain('/100m');
          expect(point(insight, 'insights.data.currentPace')).toMatchObject({
            value: 'swim-i-now',
            unit: '/100yd',
          });
        });

        it('keeps the metric figures when metric', () => {
          const [insight] = generateFitnessMilestoneInsights(null, trend({}), null, NOW, t, true);

          expect(insight.line).toMatch(/m-now ?\/km/);
          expect(insight.line).not.toContain('/mi');
          expect(point(insight, 'insights.data.currentPace')).toMatchObject({
            value: 'm-now',
            unit: '/km',
          });
        });
      });

      function opportunity(unit: '/km' | '/100m', current: number, previous: number, id = 'river') {
        return {
          sectionId: id,
          sectionName: id,
          bestTimeSecs: 1260,
          daysSinceLast: 45,
          traversalCount: 8,
          fitnessMetric: 'pace',
          currentValue: current,
          previousValue: previous,
          currentMetricText: `m-${id}-now`,
          currentImperialText: `i-${id}-now`,
          previousMetricText: `m-${id}-then`,
          previousImperialText: `i-${id}-then`,
          gainPercent: 5,
          unit,
          sportType: unit === '/km' ? 'Run' : 'Swim',
        } as unknown as StalePrOpportunity;
      }

      describe('stale record card under imperial units', () => {
        it('prints a run pace per mile', () => {
          const [insight] = generateStalePRInsights([opportunity('/km', 3.5, 3.2)], t, NOW, false);

          expect(insight.subtitle).toContain('i-river-now/mi');
          expect(insight.subtitle).toContain('i-river-then/mi');
          expect(insight.subtitle).not.toContain('/km');
          expect(
            point(
              insight,
              'insights.stalePr.currentMetric {"metric":"insights.stalePr.metricRunningCriticalSpeed"}'
            )
          ).toMatchObject({
            value: 'i-river-now',
            unit: '/mi',
          });
        });

        it('prints a swim pace per 100 yd', () => {
          const [insight] = generateStalePRInsights(
            [opportunity('/100m', 1.2, 1.1)],
            t,
            NOW,
            false
          );

          expect(insight.subtitle).toContain('i-river-now/100yd');
          expect(insight.subtitle).not.toContain('/100m');
        });

        it('prints the group card paces per mile and per 100 yd', () => {
          const [group] = generateStalePRInsights(
            [opportunity('/km', 3.5, 3.2, 'a'), opportunity('/100m', 1.2, 1.1, 'b')],
            t,
            NOW,
            false
          );

          expect(group.subtitle).toContain('i-a-now/mi');
          expect(group.subtitle).toContain('i-b-now/100yd');
          expect(group.subtitle).not.toContain('/km');
          expect(group.subtitle).not.toContain('/100m');
        });

        it('keeps metric units when metric', () => {
          const [insight] = generateStalePRInsights([opportunity('/km', 3.5, 3.2)], t, NOW, true);

          expect(insight.subtitle).toContain('m-river-now/km');
        });
      });
    });
  });
});

vaultDescribe('fitnessMilestoneEftpSheet', () => {
  beforeAll(() => {
    useVariant('veloqrs', 1);
    useVariant('@/shared/app', 1);
  });

  /**
   * Scenario: the FTP milestone reads `sportInfo[].eftp` from the stored wellness
   * body, intervals.icu's estimate from the power curve, and compared it against
   * the value 30 days earlier. Its copy called all of that "your FTP setting".
   *
   * Expected behaviour: an athlete whose setting has been 250 W all year, and
   * whose eFTP moved, is told which number moved and what it was compared with.
   */

  /**
   * Scenario: the card that opens the sheet reads 'Cycling eFTP: 252W (+12W)',
   * and the sheet's context card under it read 'FTP change context' and 'FTP
   * shifted from 240W to 252W', in English whatever the app's language. The pace
   * milestone called a 42-day critical speed a threshold pace and stated
   * neither the window nor the 90-day lookback.
   *
   * Expected behaviour: the sheet names the number that moved and what it was
   * compared with, in the athlete's language, and the pace method states the
   * curve and the lookback it reads.
   */

  describe('the fitness milestone sheet', () => {
    /** The app's own `t`, in whatever language the test switched to. */
    const t = i18n.t.bind(i18n) as unknown as TFunc;
    const NOW = Date.UTC(2026, 8, 20);
    const DAY = 86_400;

    const POWER = {
      latestFtp: 252,
      previousFtp: 240,
      deltaWatts: 12,
      latestDate: NOW / 1000,
      previousDate: NOW / 1000 - 30 * DAY,
      sampleCount: 31,
    };
    const PACE = {
      latestPace: 4.2,
      latestPaceMetricText: '3:58',
      previousPaceMetricText: '4:10',
      latestPaceImperialText: '6:23',
      previousPaceImperialText: '6:42',
      previousPace: 4.0,
      gainPercent: 5,
      deltaSeconds: 12,
      latestDate: NOW / 1000,
      previousDate: NOW / 1000 - 20 * DAY,
      sampleCount: 6,
    };

    function textOf(node: unknown): string[] {
      if (node == null) return [];
      if (typeof node === 'string') return [node];
      if (Array.isArray(node)) return node.flatMap(textOf);
      const { children } = node as { children?: unknown[] };
      return (children ?? []).flatMap(textOf);
    }

    async function rendered(element: React.ReactElement): Promise<string> {
      return textOf((await render(element)).toJSON()).join(' ');
    }

    /** The method as it reads once "How was this calculated?" is open. */
    async function method(insight: Insight): Promise<string> {
      const view = await render(<MethodologySection insight={insight} />);
      await fireEvent.press(view.getByTestId('methodology-toggle'));
      return textOf(view.toJSON()).join(' ');
    }

    function milestones() {
      return generateFitnessMilestoneInsights(POWER, PACE, null, NOW, t);
    }

    function sheet(id: string): Promise<string> {
      const insight = milestones().find((i) => i.id === id);
      if (!insight) throw new Error(`no ${id} milestone`);
      return rendered(<FitnessMilestoneContent insight={insight} />);
    }

    beforeAll(async () => {
      await initialiseI18n('en-AU');
    });

    afterEach(async () => {
      await changeLanguage('en-AU');
    });

    it('names eFTP on the power sheet and never the setting', async () => {
      const text = await sheet('fitness_milestone-ftp');

      expect(text).toContain('eFTP');
      expect(text).not.toContain('FTP shifted');
      expect(text).not.toMatch(/(^|[^e])FTP/);
    });

    it('names eFTP on the power card and states the 30-day comparison in its method', async () => {
      const power = milestones().find((i) => i.id === 'fitness_milestone-ftp');
      if (!power) throw new Error('no power milestone');
      const card = await rendered(<InsightListCard insight={power} onPress={jest.fn()} />);
      const methodText = await method(power);

      expect(card).toContain('eFTP');
      expect(card).not.toMatch(/(^|[^e])FTP/);
      expect(methodText).toContain('eFTP');
      expect(methodText).not.toMatch(/(^|[^e])FTP (?!setting)/);
      expect(methodText).toContain('30 days');
    });

    it('names eFTP and no bare FTP on the power card when eFTP falls', async () => {
      const falling = { ...POWER, latestFtp: 240, previousFtp: 252, deltaWatts: -12 };
      const power = generateFitnessMilestoneInsights(falling, null, null, NOW, t).find(
        (i) => i.id === 'fitness_milestone-ftp'
      );
      if (!power) throw new Error('no falling power milestone');
      const card = await rendered(<InsightListCard insight={power} onPress={jest.fn()} />);

      expect(power.supportingData?.trend?.direction).toBe('down');
      expect(card).toContain('eFTP');
      expect(card).not.toMatch(/(^|[^e])FTP/);
    });

    it('names critical speed on the pace sheet, not a threshold pace', async () => {
      const text = await sheet('fitness_milestone-pace');

      expect(text).toContain('critical speed');
      expect(text.toLowerCase()).not.toContain('threshold');
    });

    it('draws no English on the sheet in German', async () => {
      const ids = ['fitness_milestone-ftp', 'fitness_milestone-pace'];
      const sheetLines = async () => {
        const lines: string[] = [];
        for (const id of ids) lines.push(...(await sheet(id)).split(/(?<=\.) /));
        return lines;
      };
      const english = new Set(await sheetLines());

      await changeLanguage('de-DE');
      const german = await sheetLines();

      const prose = german.filter((line) => /[a-z]{4,}/i.test(line));
      expect(prose.filter((line) => english.has(line))).toEqual([]);
      expect(german.join(' ')).toContain('eFTP');
    });

    it('states the critical speed, the 42-day curve and the 90-day lookback in the pace method', async () => {
      const pace = milestones().find((i) => i.id === 'fitness_milestone-pace');
      if (!pace) throw new Error('no pace milestone');
      const methodText = await method(pace);

      expect(methodText.toLowerCase()).toContain('critical speed');
      expect(methodText).toContain('42-day');
      expect(methodText).toContain('90 days');
      expect(methodText.toLowerCase()).not.toContain('threshold');
    });
  });
});
