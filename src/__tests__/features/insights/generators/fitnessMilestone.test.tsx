import { createInstance } from 'i18next';
import { routeCards } from '@/__tests__/__shared__/routeCandidate';
import { sectionChangedCards } from '@/__tests__/__shared__/sectionChangedCandidate';
import { printedValue } from '@/features/insights/lib/printedValue';
import type { Insight, TFunc, FtpTrend, PaceTrend, SeriesPoint } from '@/features/insights/types';
import { loadableLocales } from '@/i18n/localeBundles';
import type { StalePrOpportunity } from 'veloqrs';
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
import { seriesChartModel } from '@/shared/charts/seriesChart';
import { paceSeriesFormat } from '@/features/insights/lib/paceSeriesFormat';
import { formatEpochDayUtcWithYear, paceSecondsForUnit } from '@/shared/format/format';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { sectionPrCards } from '@/__tests__/__shared__/sectionPrCandidate';
import { hrvCards } from '@/__tests__/__shared__/hrvCandidate';
import { periodComparisonCards } from '@/__tests__/__shared__/periodComparisonCandidate';
import { fitnessMilestoneCards } from '@/__tests__/__shared__/fitnessMilestoneCandidate';
import { stalePrCards } from '@/__tests__/__shared__/stalePrCandidate';
import { strengthCards } from '@/__tests__/__shared__/strengthCandidate';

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
    latestPaceMetricText: '4:46',
    latestPaceImperialText: '7:40',
    previousPaceMetricText: '5:12',
    previousPaceImperialText: '8:23',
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
    ...sectionPrCards(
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
    ...fitnessMilestoneCards(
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
    ...periodComparisonCards(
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
    ...periodComparisonCards(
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
    ...periodComparisonCards(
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
    ...hrvCards(hrv('trendingDown'), NOW, t),
    ...hrvCards(hrv('trendingDown', 'lastTwoDays'), NOW, t),
    ...hrvCards(hrv('stable'), NOW, t),
    ...routeCards([route('hill', false, 1)], NOW, t),
    ...routeCards([route('dale', false, -1)], NOW, t),
    ...routeCards(
      [route('hill', true, 0), route('dale', false, 1), route('vale', false, -1)],
      NOW,
      t,
      { counts: { records: 1, faster: 1, slower: 1 } }
    ),
    ...stalePrCards([stale('quarry', 'pace', '/km')], t, NOW),
    ...stalePrCards([stale('pool', 'pace', '/100m')], t, NOW),
    ...stalePrCards([stale('quarry', 'power', 'W'), stale('ridge', 'pace', '/km')], t, NOW),
    ...sectionChangedCards(
      ['split', 'restored'].map((kind, i) => ({
        sectionId: `weir-${kind}`,
        sectionName: 'Weir',
        kind,
        at: NOW - i,
      })),
      NOW,
      t
    ),
    ...sectionChangedCards(
      [{ sectionId: 'weir-back', sectionName: 'Weir', kind: 'reverted', at: NOW }],
      NOW,
      t
    ),
    ...strengthCards(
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
      let others: Insight[] = [];

      beforeAll(async () => {
        const t = await translatorFor(locale);
        others = otherShapes(t);
        cards = [...oneOfEach(t, [easedOff]), ...others];
      });

      it('names the day of the reading it compares with, for eFTP, run and swim', () => {
        const milestones = others.filter((card) => card.category === 'fitness_milestone');
        expect(milestones.map((card) => card.id).sort()).toHaveLength(3);
        for (const card of milestones) {
          expect({ id: card.id, line: card.line }).toEqual({
            id: card.id,
            line: expect.stringContaining(formatEpochDayUtcWithYear(1_700_000_000)),
          });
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
        const ids = fitnessMilestoneCards(trend, null, null, Date.now(), (k) => k).map((i) => i.id);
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

      describe('fitnessMilestoneCards', () => {
        it('states the FTP step the trend carries', () => {
          const insight = fitnessMilestoneCards(
            ftp({ deltaWatts: 13 }),
            null,
            null,
            NOWDemoFitnessMilestone,
            t
          )[0];

          expect(dataPoint(insight, 'insights.data.change')).toBe('+13');
        });

        it('credits intervals.icu for the eFTP', () => {
          const [insight] = fitnessMilestoneCards(
            ftp({ deltaWatts: 13 }),
            null,
            null,
            NOWDemoFitnessMilestone,
            t
          );

          expect(insight.methodology!.description).toBe('insights.methodology.ftpEstimation');
        });

        it('credits intervals.icu for the eFTP even when the newest day was computed here', () => {
          const [insight] = fitnessMilestoneCards(
            ftp({ deltaWatts: 13, latestComputed: true }),
            null,
            null,
            NOWDemoFitnessMilestone,
            t
          );

          expect(insight.methodology!.description).toBe('insights.methodology.ftpEstimation');
        });

        it('holds the step back when the trend carries none, rather than subtracting its own', () => {
          expect(
            fitnessMilestoneCards(ftp({}), null, null, NOWDemoFitnessMilestone, t)
          ).toHaveLength(0);
        });

        it('states the pace gain the trend carries', () => {
          const insight = fitnessMilestoneCards(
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
            fitnessMilestoneCards({}, pace({}), null, NOWDemoFitnessMilestone, t)
          ).toHaveLength(0);
        });

        it('paces the swim trend in the unit the engine measured it in', () => {
          const insight = fitnessMilestoneCards(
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
          const [milestone] = fitnessMilestoneCards(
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
          const [insight] = stalePrCards([opportunity(over)], t, NOW, isMetric);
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
          const [metric] = fitnessMilestoneCards(null, trend(), null, NOW, t, true);
          const [imperial] = fitnessMilestoneCards(null, trend(), null, NOW, t, false);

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
          const [insight] = fitnessMilestoneCards(null, trend({}), null, NOW, t, false);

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
          const [insight] = fitnessMilestoneCards(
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
          const [insight] = fitnessMilestoneCards(null, trend({}), null, NOW, t, true);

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
          const [insight] = stalePrCards([opportunity('/km', 3.5, 3.2)], t, NOW, false);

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
          const [insight] = stalePrCards([opportunity('/100m', 1.2, 1.1)], t, NOW, false);

          expect(insight.subtitle).toContain('i-river-now/100yd');
          expect(insight.subtitle).not.toContain('/100m');
        });

        it('prints the group card paces per mile and per 100 yd', () => {
          const [group] = stalePrCards(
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
          const [insight] = stalePrCards([opportunity('/km', 3.5, 3.2)], t, NOW, true);

          expect(insight.subtitle).toContain('m-river-now/km');
        });
      });
    });
  });
});
