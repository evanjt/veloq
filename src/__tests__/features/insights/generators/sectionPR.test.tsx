import { generateSectionPRInsights } from '@/features/insights/generators/sectionPR';
import { generateHrvTrendInsight } from '@/features/insights/generators/hrvTrend';
import { generatePeriodComparisonInsights } from '@/features/insights/generators/periodComparison';
import { generateSectionChangedInsights } from '@/features/insights/generators/sectionChanged';
import { generateEfficiencyTrendInsights } from '@/features/insights/generators/efficiencyTrend';
import { generateFitnessMilestoneInsights } from '@/features/insights/generators/fitnessMilestone';
import {
  generateStalePRInsights,
  stalePROpportunityToInsight,
  type StalePROpportunity,
} from '@/features/insights/generators/stalePr';
import { historyRange } from '@/features/insights/lib/sparkline';
import type {
  InsightHistory,
  SectionPR,
  Insight,
  TFunc,
  SectionTrendData,
} from '@/features/insights/types';
import type { EfficiencyTrend, StalePrOpportunity } from 'veloqrs';
import React from 'react';
import { render } from '@testing-library/react-native';
import { createInstance } from 'i18next';
import { TodayRows } from '@/features/routes/components/TodayRows';
import { localWallClockToEpochSeconds } from '@/shared/time/startDate';
import { TIME } from '@/shared/app/time';
import enGB from '@/i18n/locales/en-GB.json';
import { sectionRowKey } from '@/features/insights/lib/cardSport';
import { i18n, initialiseI18n } from '@/i18n';
import { printedValue } from '@/features/insights/lib/printedValue';
import { generateSectionTrendInsights } from '@/features/insights/generators/sectionTrend';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
    () => require('@/__tests__/__shared__/veloqrsStub'),
  ])
);

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app', [
    () => jest.requireActual('@/shared/app'),
    () => ({ useTheme: () => ({ isDark: false }) }),
  ])
);

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-i18next', [
    () => jest.requireActual('react-i18next'),
    () => ({
      ...jest.requireActual('react-i18next'),
      useTranslation: () => ({
        i18n: { language: 'en-GB' },
        t: (key: string, params?: Record<string, unknown>) => mockT(key, params),
      }),
    }),
  ])
);

jest.mock('@/features/home/hooks/useTodayWorkout', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/home/hooks/useTodayWorkout',
    [
      () => jest.requireActual('@/features/home/hooks/useTodayWorkout'),
      () => ({
        useTodayWorkout: () => ({
          todayWorkout: {
            id: 1,
            name: 'Hill repeats',
            day: '2026-01-02',
            sport: 'Run',
            movingTime: 3600,
            lines: [],
            bar: [],
          },
          tomorrowWorkout: null,
          isLoading: false,
        }),
      }),
    ]
  )
);

const t = (key: string) => key;

const NOW = 1_700_000_000_000;

const DAY = 86_400;

function printedEdges(history: InsightHistory | undefined) {
  if (!history || !('series' in history)) throw new Error('no dated history');
  const [first] = history.series;
  const format = first?.format;
  if (!format) throw new Error('the series carries no formatter');
  const range = historyRange(
    history.kind,
    history.series.flatMap((s) => s.points.map((point) => point.value))
  );
  return { top: format(range.top), bottom: format(range.bottom) };
}

let mockT: (key: string, params?: Record<string, unknown>) => string = (key) => key;

const tSectionPrInsightLines = (key: string, params?: Record<string, unknown>) =>
  mockT(key, params);

const RUN_PR: SectionPR = {
  sectionId: 'auto1',
  sectionName: 'Shared Climb',
  bestTime: 300,
  daysAgo: 2,
  sportType: 'Run',
  traversalCount: 3,
};

const tSectionSportLabels = (key: string, params?: Record<string, string | number>) =>
  params ? `${key} ${JSON.stringify(params)}` : key;

const pr = (sportType?: string): SectionPR => ({
  sectionId: 'cedar',
  sectionName: 'Cedar Hill',
  bestTime: 300,
  daysAgo: 2,
  ...(sportType ? { sportType } : {}),
  traversalCount: 6,
});

const trend = (sportType?: string): SectionTrendData => ({
  sectionId: 'cedar',
  sectionName: 'Cedar Hill',
  trend: 1,
  medianRecentSecs: 320,
  bestTimeSecs: 300,
  traversalCount: 8,
  sportType,
  daysSinceLast: 3,
});

const stale = (sectionId: string, sportType: string): StalePrOpportunity => ({
  sectionId,
  sectionName: 'Cedar Hill',
  bestTimeSecs: 263,
  daysSinceLast: 10,
  traversalCount: 9,
  fitnessMetric: 'power',
  currentValue: 220,
  previousValue: 200,
  gainPercent: 10,
  unit: 'W',
  sportType,
  recentEfforts: [],
  prDate: 1_700_000_000,
  fitnessHistory: [],
});

afterAll(settleVariants);

describe('insightHistory', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('@/shared/app', 0);
    useVariant('react-i18next', 0);
    useVariant('@/features/home/hooks/useTodayWorkout', 0);
  });

  /** The values at a history's top and bottom edge, printed in its series' own unit. */

  describe('insight card histories', () => {
    it('marks the best effort and opens its activity', () => {
      const [card] = generateSectionPRInsights(
        [
          {
            sectionId: 'ridge',
            sectionName: 'Ridge',
            bestTime: 240,
            daysAgo: 1,
            traversalCount: 4,
            bestActivityId: 'ride-2',
            recentEfforts: [
              { value: 260, date: DAY, activityId: 'ride-1' },
              { value: 240, date: DAY * 2, activityId: 'ride-2' },
              { value: 250, date: DAY * 3, activityId: 'ride-3' },
              { value: 255, date: DAY * 4, activityId: 'ride-4' },
              { value: 245, date: DAY * 5, activityId: 'ride-5' },
              { value: 250, date: DAY * 6, activityId: 'ride-6' },
            ],
          },
        ],
        NOW,
        t
      );

      expect(card.supportingData?.history).toEqual({
        kind: 'timeline',
        series: [
          {
            label: 'insights.data.recentEfforts',
            format: expect.any(Function),
            points: [
              { value: 260, date: DAY, activityId: 'ride-1' },
              { value: 240, date: DAY * 2, activityId: 'ride-2' },
              { value: 250, date: DAY * 3, activityId: 'ride-3' },
              { value: 255, date: DAY * 4, activityId: 'ride-4' },
              { value: 245, date: DAY * 5, activityId: 'ride-5' },
              { value: 250, date: DAY * 6, activityId: 'ride-6' },
            ],
          },
        ],
        mark: { date: DAY * 2 },
        target: '/section/ridge?activityId=ride-2',
      });
      expect(printedEdges(card.supportingData?.history)).toEqual({ top: '4:00', bottom: '4:20' });
    });

    vaultIt('does not mark a best effort outside the capped tail', () => {
      const [card] = generateSectionPRInsights(
        [
          {
            sectionId: 'ridge',
            sectionName: 'Ridge',
            bestTime: 220,
            daysAgo: 10,
            traversalCount: 4,
            bestActivityId: 'older-ride',
            recentEfforts: [
              { value: 260, date: DAY },
              { value: 250, date: DAY * 2 },
              { value: 240, date: DAY * 3 },
              { value: 245, date: DAY * 4 },
              { value: 255, date: DAY * 5 },
              { value: 250, date: DAY * 6 },
            ],
          },
        ],
        NOW,
        t
      );
      expect(card.supportingData?.history).not.toHaveProperty('mark');
    });

    vaultIt('marks the stale record at its activity', () => {
      const row = {
        sectionId: 'ridge',
        sectionName: 'Ridge',
        bestTimeSecs: 240,
        daysSinceLast: 60,
        traversalCount: 4,
        fitnessMetric: 'power',
        currentValue: 260,
        previousValue: 240,
        gainPercent: 8,
        unit: 'W',
        sportType: 'Ride',
        bestActivityId: 'ride-2',
        recentEfforts: [
          { value: 260, date: DAY, activityId: 'ride-1' },
          { value: 240, date: DAY * 2, activityId: 'ride-2' },
          { value: 250, date: DAY * 3, activityId: 'ride-3' },
          { value: 255, date: DAY * 4, activityId: 'ride-4' },
          { value: 245, date: DAY * 5, activityId: 'ride-5' },
          { value: 250, date: DAY * 6, activityId: 'ride-6' },
        ],
      } as StalePrOpportunity;
      const [card] = generateStalePRInsights([row], t, NOW);
      expect(card.supportingData?.history).toMatchObject({
        kind: 'timeline',
        mark: { date: DAY * 2 },
        target: '/section/ridge?activityId=ride-2',
        series: [{ points: row.recentEfforts }],
      });
    });

    function hrvCard(readings: number) {
      const [card] = generateHrvTrendInsight(
        {
          label: 'trendingUp',
          avg: 52,
          latest: 55,
          dataPoints: readings,
          sparkline: Array.from({ length: readings }, (_, index) => ({
            value: 50 + index,
            date: DAY * (index + 1),
          })),
        },
        NOW,
        t
      );
      return card;
    }

    vaultIt('omits a history of five readings, too few to draw', () => {
      expect(hrvCard(5).supportingData?.history).toBeUndefined();
    });

    vaultIt('draws a history from six readings', () => {
      expect(hrvCard(6).supportingData?.history).toMatchObject({ kind: 'sparkline' });
    });

    vaultIt('marks the HRV split over dated readings', () => {
      const [card] = generateHrvTrendInsight(
        {
          label: 'trendingUp',
          avg: 52,
          latest: 55,
          dataPoints: 6,
          windowSplit: DAY * 2,
          sparkline: [
            { value: 50, date: DAY },
            { value: 52, date: DAY * 2 },
            { value: 55, date: DAY * 3 },
            { value: 53, date: DAY * 4 },
            { value: 54, date: DAY * 5 },
            { value: 55, date: DAY * 6 },
          ],
        },
        NOW,
        t
      );
      expect(card.supportingData?.history).toMatchObject({
        kind: 'sparkline',
        mark: { from: DAY * 2, to: DAY * 6 },
        series: [
          {
            points: [
              { date: DAY },
              { date: DAY * 2 },
              { date: DAY * 3 },
              { date: DAY * 4 },
              { date: DAY * 5 },
              { date: DAY * 6 },
            ],
          },
        ],
      });
    });

    vaultIt('marks the matched efficiency efforts', () => {
      const trend = {
        sectionId: 'ridge',
        sectionName: 'Ridge',
        sportType: 'Ride',
        points: [1, 2, 3, 4, 5, 6].map((day, index) => ({
          date: day * DAY,
          paceSecsPerKm: 240,
          avgHr: 150,
          hrAtReferencePace: 36000 - index * 100,
        })),
        hrChangeIntervalBpm: 2,
        effortsNeeded: 0,
        direction: 0,
        hrChangeBpm: -5,
        effortCount: 6,
      } as EfficiencyTrend;
      const [card] = generateEfficiencyTrendInsights([trend], NOW, t);
      expect(card.supportingData?.history).toMatchObject({
        kind: 'sparkline',
        mark: { from: DAY, to: DAY * 6 },
        target: '/section/ridge',
        series: [
          {
            points: [
              { date: DAY, value: 36000 },
              { date: DAY * 2, value: 35900 },
              { date: DAY * 3, value: 35800 },
              { date: DAY * 4, value: 35700 },
              { date: DAY * 5, value: 35600 },
              { date: DAY * 6, value: 35500 },
            ],
          },
        ],
      });
    });

    vaultIt('marks the FTP and pace comparison dates', () => {
      const previousDate = 1_700_000_000;
      const latestDate = previousDate + DAY * 2;
      const points = [1, 2, 3, 4, 5, 6].map((day) => ({
        value: 220 + day * 10,
        date: previousDate + (day - 1) * DAY,
      }));
      const cards = generateFitnessMilestoneInsights(
        {
          previousFtp: 220,
          latestFtp: 250,
          deltaWatts: 30,
          previousDate,
          latestDate,
          sampleCount: 3,
          history: points,
        },
        {
          previousPace: 3,
          latestPace: 3.5,
          latestPaceMetricText: '4:46',
          previousPaceMetricText: '5:33',
          latestPaceImperialText: '7:40',
          previousPaceImperialText: '8:56',
          gainPercent: 16,
          deltaSeconds: 20,
          previousDate,
          latestDate,
          sampleCount: 3,
          history: points,
        },
        null,
        NOW,
        t
      );
      expect(cards).toHaveLength(2);
      for (const card of cards) {
        expect(card.supportingData?.history).toMatchObject({
          kind: 'sparkline',
          mark: { from: previousDate, to: latestDate },
          series: [{ points }],
        });
        expect(card.supportingData?.history).toMatchObject({
          target: expect.stringContaining('/fitness?date='),
        });
      }
    });

    it('uses engine week starts for bars and marks the compared week', () => {
      const week = (totalTss: number) => ({
        count: 2,
        totalDuration: 3600,
        totalDistance: 1,
        totalTss,
      });
      const [card] = generatePeriodComparisonInsights(
        week(400),
        week(300),
        week(200),
        [
          { start: DAY, stats: week(100), partial: false },
          { start: DAY * 8, stats: week(200), partial: false },
          { start: DAY * 15, stats: week(300), partial: false },
          { start: DAY * 22, stats: week(250), partial: false },
          { start: DAY * 29, stats: week(350), partial: false },
          { start: DAY * 36, stats: week(400), partial: false },
        ],
        {
          metric: 'tss',
          current: 400,
          previous: 300,
          ratio: 1 / 3,
          comparedStart: DAY * 15,
          direction: 'up',
          verdict: 'moved',
        },
        null,
        NOW,
        t
      );
      expect(card.supportingData?.history).toMatchObject({
        kind: 'bars',
        mark: { date: DAY * 15 },
        series: [
          {
            points: [
              { date: DAY, value: 100 },
              { date: DAY * 8, value: 200 },
              { date: DAY * 15, value: 300 },
              { date: DAY * 22, value: 250 },
              { date: DAY * 29, value: 350 },
              { date: DAY * 36, value: 400 },
            ],
          },
        ],
      });
    });

    vaultIt('carries the decoded section line', () => {
      const points = [
        { lat: 1, lng: 2 },
        { lat: 3, lng: 4 },
      ];
      const [card] = generateSectionChangedInsights(
        [{ sectionId: 'ridge', sectionName: 'Ridge', kind: 'recut', at: NOW, points }],
        NOW,
        t
      );
      expect(card.supportingData?.history).toEqual({
        kind: 'line',
        points,
        target: '/section/ridge',
      });
    });
  });

  describe('the values a history prints at its edges, in its own unit', () => {
    const hrvCard = () =>
      generateHrvTrendInsight(
        {
          label: 'trendingUp',
          avg: 52,
          latest: 55,
          dataPoints: 6,
          windowSplit: DAY * 2,
          sparkline: [
            { value: 50.4, date: DAY },
            { value: 52, date: DAY * 2 },
            { value: 55.2, date: DAY * 3 },
            { value: 53, date: DAY * 4 },
            { value: 51, date: DAY * 5 },
            { value: 54, date: DAY * 6 },
          ],
        },
        NOW,
        t
      )[0];

    vaultIt('prints the fastest time at the top of a stale record timeline', () => {
      const [card] = generateStalePRInsights(
        [
          {
            sectionId: 'ridge',
            sectionName: 'Ridge',
            bestTimeSecs: 240,
            daysSinceLast: 60,
            traversalCount: 4,
            fitnessMetric: 'power',
            currentValue: 260,
            previousValue: 240,
            gainPercent: 8,
            unit: 'W',
            sportType: 'Ride',
            bestActivityId: 'ride-2',
            recentEfforts: [
              { value: 260, date: DAY, activityId: 'ride-1' },
              { value: 240, date: DAY * 2, activityId: 'ride-2' },
              { value: 250, date: DAY * 3, activityId: 'ride-3' },
              { value: 255, date: DAY * 4, activityId: 'ride-4' },
              { value: 245, date: DAY * 5, activityId: 'ride-5' },
              { value: 250, date: DAY * 6, activityId: 'ride-6' },
            ],
          } as StalePrOpportunity,
        ],
        t,
        NOW
      );
      expect(printedEdges(card.supportingData?.history)).toEqual({ top: '4:00', bottom: '4:20' });
    });

    vaultIt('prints the highest reading at the top of the HRV sparkline, in milliseconds', () => {
      expect(printedEdges(hrvCard().supportingData?.history)).toEqual({
        top: '55 ms',
        bottom: '50 ms',
      });
    });

    it('prints the FTP and threshold pace in their units, the faster pace at the top', () => {
      const previousDate = 1_700_000_000;
      const latestDate = previousDate + DAY * 2;
      const watts = [230, 240, 235, 245, 240, 250].map((value, index) => ({
        value,
        date: previousDate + index * DAY,
      }));
      const paceTexts: Record<number, string> = { 3: '5:33', 3.5: '4:46' };
      const speeds = [3, 3.2, 3.1, 3.3, 3.4, 3.5].map((value, index) => ({
        value,
        date: previousDate + index * DAY,
        metricText: paceTexts[value] ?? '5:00',
        imperialText: '8:00',
      }));
      const [ftp, pace] = generateFitnessMilestoneInsights(
        {
          previousFtp: 230,
          latestFtp: 250,
          deltaWatts: 20,
          previousDate,
          latestDate,
          sampleCount: 3,
          history: watts,
        },
        {
          previousPace: 3,
          latestPace: 3.5,
          latestPaceMetricText: '4:46',
          previousPaceMetricText: '5:33',
          latestPaceImperialText: '7:40',
          previousPaceImperialText: '8:56',
          gainPercent: 16,
          deltaSeconds: 20,
          previousDate,
          latestDate,
          sampleCount: 3,
          history: speeds,
        },
        null,
        NOW,
        t
      );
      expect(printedEdges(ftp.supportingData?.history)).toEqual({ top: '250 W', bottom: '230 W' });
      // 3.5 m/s is 4:46 a kilometre and 3 m/s is 5:33.
      expect(printedEdges(pace.supportingData?.history)).toEqual({
        top: '4:46/km',
        bottom: '5:33/km',
      });
    });

    it('prints the tallest week and the zero line of weekly bars', () => {
      const week = (totalTss: number, totalDuration = 3600) => ({
        count: 2,
        totalDuration,
        totalDistance: 1,
        totalTss,
      });
      const weeks = [
        { start: DAY, stats: week(100, 3600), partial: false },
        { start: DAY * 8, stats: week(320, 7200), partial: false },
        { start: DAY * 15, stats: week(300, 5400), partial: false },
        { start: DAY * 22, stats: week(250, 3600), partial: false },
        { start: DAY * 29, stats: week(200, 5400), partial: false },
        { start: DAY * 36, stats: week(150, 3600), partial: false },
      ];
      const [byLoad] = generatePeriodComparisonInsights(
        week(400),
        week(300),
        week(200),
        weeks,
        {
          metric: 'tss',
          current: 400,
          previous: 300,
          ratio: 1 / 3,
          comparedStart: 0,
          direction: 'up',
          verdict: 'moved',
        },
        null,
        NOW,
        t
      );
      expect(printedEdges(byLoad.supportingData?.history)).toEqual({ top: '320', bottom: '0' });

      const [byTime] = generatePeriodComparisonInsights(
        week(0, 9000),
        week(0, 5400),
        week(0, 3600),
        weeks.map((row) => ({ ...row, stats: { ...row.stats, totalTss: 0 } })),
        {
          metric: 'duration',
          current: 9000,
          previous: 5400,
          ratio: 2 / 3,
          comparedStart: 0,
          direction: 'up',
          verdict: 'improved',
        },
        null,
        NOW,
        t
      );
      expect(printedEdges(byTime.supportingData?.history)).toEqual({ top: '2 h', bottom: '0 s' });
    });

    vaultIt('prints the efficiency scale in bpm', () => {
      const [card] = generateEfficiencyTrendInsights(
        [
          {
            sectionId: 'ridge',
            sectionName: 'Ridge',
            sportType: 'Ride',
            points: [159, 158, 157, 157.5, 158.5, 158].map((hrAtReferencePace, index) => ({
              date: (index + 1) * DAY,
              paceSecsPerKm: 240,
              avgHr: 150,
              hrAtReferencePace,
            })),
            hrChangeIntervalBpm: 2,
            effortsNeeded: 0,
            direction: 0,
            hrChangeBpm: -5,
            effortCount: 6,
          } as EfficiencyTrend,
        ],
        NOW,
        t
      );
      expect(printedEdges(card.supportingData?.history)).toEqual({
        top: '159 bpm',
        bottom: '157 bpm',
      });
    });
  });
});

describe('sectionPrInsightLines', () => {
  beforeAll(() => {
    useVariant('veloqrs', 1);
    useVariant('@/shared/app', 1);
    useVariant('react-i18next', 1);
    useVariant('@/features/home/hooks/useTodayWorkout', 1);
  });

  /**
   * Scenario: a record set yesterday, a heart rate that fell 6 bpm at average
   * pace, and a Today banner over five sections of which four hold a record from
   * this week.
   *
   * Expected behaviour: the record line joins its parts with a middle dot and
   * names the day in words, the improving efficiency line carries the sign of
   * its change rather than reading as a heart rate of 6 bpm, and the banner
   * counts all four records rather than the ones it has room to show.
   */

  beforeAll(async () => {
    const instance = createInstance();
    await instance.init({
      lng: 'en-GB',
      resources: { 'en-GB': { translation: enGB } },
      interpolation: { escapeValue: false },
    });
    const translate = instance.t as unknown as (key: string, params?: object) => string;
    mockT = (key, params) => translate(key, params);
  });

  describe('the section record subtitle', () => {
    const record: SectionPR = {
      sectionId: 'quarry-lane',
      sectionName: 'Quarry Lane',
      bestTime: 312,
      daysAgo: 1,
      sportType: 'Run',
      traversalCount: 9,
    };

    vaultIt('names the day the record was set, the time being the sheet hero', () => {
      const [insight] = generateSectionPRInsights([record], Date.now(), tSectionPrInsightLines);

      expect(insight.subtitle).not.toContain(' - ');
      expect(insight.subtitle).not.toMatch(/\dd ago/);
      expect(insight.subtitle).toBe('Yesterday');
    });

    vaultIt('names a record set today', () => {
      const [insight] = generateSectionPRInsights(
        [{ ...record, daysAgo: 0 }],
        Date.now(),
        tSectionPrInsightLines
      );

      expect(insight.subtitle).toBe('Today');
    });

    vaultIt('names the stored day when the whole-day count disagrees with it', () => {
      const setAt = new Date();
      setAt.setDate(setAt.getDate() - 1);
      setAt.setHours(18, 15, 0, 0);
      const [insight] = generateSectionPRInsights(
        [{ ...record, daysAgo: 5, achievedDate: localWallClockToEpochSeconds(setAt) }],
        Date.now(),
        tSectionPrInsightLines
      );

      expect(insight.subtitle).toBe('Yesterday');
      expect(insight.meta?.sourceTimestamp).toBe(setAt.getTime());
    });

    vaultIt('dates the day from the moment the bundle was read', () => {
      const now = Date.now() + 3 * TIME.DAY;
      const [insight] = generateSectionPRInsights(
        [{ ...record, daysAgo: 3 }],
        now,
        tSectionPrInsightLines
      );

      expect(insight.subtitle).toBe('Today');
    });
  });

  describe('the efficiency subtitle', () => {
    function trend(overrides: Partial<EfficiencyTrend>): EfficiencyTrend {
      return {
        sectionId: 'quarry-lane',
        sectionName: 'Quarry Lane',
        sportType: 'Run',
        points: [],
        hrChangeIntervalBpm: 2,
        effortsNeeded: 0,
        direction: 0,
        hrChangeBpm: -6.2,
        effortCount: 6,
        ...overrides,
      } as EfficiencyTrend;
    }

    it('signs a fall when efficiency improves', () => {
      const [insight] = generateEfficiencyTrendInsights(
        [trend({})],
        Date.now(),
        tSectionPrInsightLines
      );

      expect(insight.supportingData?.hero?.value).toMatch(/^[-−]6$/);
      expect(insight.line).toMatch(/[-−]6 bpm/);
    });

    it('signs a rise once when heart rate at the matched pace rose', () => {
      const [insight] = generateEfficiencyTrendInsights(
        [trend({ direction: 2, hrChangeBpm: 6.2 })],
        Date.now(),
        tSectionPrInsightLines
      );

      expect(insight.title).toContain('+6 bpm');
      expect(`${insight.title}${insight.subtitle}${insight.body}`).not.toContain('++');
    });

    vaultIt('carries the same signed value on its data row', () => {
      const [improving] = generateEfficiencyTrendInsights(
        [trend({})],
        Date.now(),
        tSectionPrInsightLines
      );
      const row = improving.supportingData?.dataPoints?.find((point) => point.key === 'hrChange');

      expect(row?.value).toMatch(/^[-−]6$/);
    });
  });

  describe('the Today banner record count', () => {
    it('prints the engine count, past the five rows the workout list holds', async () => {
      const { getByText } = await render(
        <TodayRows form={null} recentPrCounts={{ Run: 7 }} recentRecordDays={7} />
      );

      expect(getByText('7 section PRs in the last 7 days')).toBeTruthy();
    });

    it('prints one record in the singular', async () => {
      const { getByText } = await render(
        <TodayRows form={null} recentPrCounts={{ Run: 1 }} recentRecordDays={7} />
      );

      expect(getByText('1 section PR in the last 7 days')).toBeTruthy();
    });
  });
});

describe('sectionPrSport', () => {
  beforeAll(() => {
    useVariant('veloqrs', 1);
    useVariant('@/shared/app', 0);
    useVariant('react-i18next', 0);
    useVariant('@/features/home/hooks/useTodayWorkout', 0);
  });

  /**
   * Scenario: a section ridden forty times and run three times. A run record in
   * the last week produced a card whose confidence stood on 43 traversals, whose
   * icon was a bicycle, and which named no sport anywhere.
   *
   * Expected behaviour: the card carries the record's sport and that sport's
   * traversals, and labels itself with the record's sport rather than the
   * section's.
   */

  describe('a section PR card', () => {
    it('carries the sport the record was set in', () => {
      const [insight] = generateSectionPRInsights([RUN_PR], NOW, t);
      expect(insight.supportingData?.sections?.[0].sportType).toBe('Run');
    });

    it("carries that sport's traversals, not the section's", () => {
      const [insight] = generateSectionPRInsights([RUN_PR], NOW, t);
      expect(insight.supportingData?.sections?.[0].traversalCount).toBe(3);
    });

    it('stands its confidence on the three runs', () => {
      const [runInsight] = generateSectionPRInsights([RUN_PR], NOW, t);
      const [rideInsight] = generateSectionPRInsights(
        [{ ...RUN_PR, sportType: 'Ride', traversalCount: 43 }],
        NOW,
        t
      );
      expect(runInsight.confidence).toBeLessThan(rideInsight.confidence as number);
    });
  });

  vaultDescribe('insightSheetStatesFigureOnce', () => {
    // Scenario: a section record, a heart rate and HRV trend, and an efficiency
    // trend each print their headline figure in the sheet's hero, and the same
    // figure again in the header subtitle and the body under it.
    //
    // Expected behaviour: where a sheet leads with a hero, neither its subtitle nor
    // its body prints the hero's value. The subtitle keeps what the hero does not
    // (the day of a record, the mean of an HRV trend, the effort count of an
    // efficiency trend), and the body keeps the rule that fired.

    const t = i18n.t.bind(i18n) as unknown as TFunc;

    const NOW = Date.now();

    const DAY_S = 86_400;

    const NOW_S = NOW / 1000;

    beforeAll(() => initialiseI18n('en-GB'));

    function expectHeroOnce(insight: Insight) {
      const hero = insight.supportingData?.hero;
      expect(hero).toBeDefined();
      const figure = printedValue(hero as NonNullable<typeof hero>);
      expect(insight.subtitle ?? '').not.toContain(figure);
      expect(insight.body ?? '').not.toContain(figure);
    }

    describe('a section record sheet', () => {
      vaultIt('does not print the record time in its subtitle or body', () => {
        const [insight] = generateSectionPRInsights(
          [
            {
              sectionId: 'quarry-lane',
              sectionName: 'Quarry Lane',
              bestTime: 312,
              daysAgo: 1,
              sportType: 'Run',
              traversalCount: 9,
            },
          ],
          NOW,
          t
        );

        expect(insight.supportingData?.hero?.value).toBe('5:12');
        expectHeroOnce(insight);
        expect(insight.subtitle).toBe('Yesterday');
      });
    });

    describe('an HRV trend sheet', () => {
      const trend = (label: string, reason?: string) => ({
        label,
        ...(reason ? { reason } : {}),
        avg: 50,
        latest: 52,
        dataPoints: 6,
        sparkline: [
          { value: 50, date: NOW_S - 2 * DAY_S },
          { value: 52, date: NOW_S - DAY_S },
        ],
      });

      vaultIt.each([
        ['a rise', trend('trendingUp', 'halves')],
        ['a fall', trend('trendingDown', 'halves')],
        ['a steady week', trend('stable', 'halves')],
        ['two low readings', trend('trendingDown', 'lastTwoDays')],
      ])('does not print the latest reading again for %s', (_, shape) => {
        const [insight] = generateHrvTrendInsight(shape, NOW, t);

        expectHeroOnce(insight);
        expect(insight.subtitle).toBe('Mean 50 ms');
      });
    });

    describe('an efficiency trend sheet', () => {
      const trend = (overrides: Partial<EfficiencyTrend>): EfficiencyTrend =>
        ({
          sectionId: 'quarry-lane',
          sectionName: 'Quarry Lane',
          sportType: 'Run',
          points: [
            { date: NOW_S - 3 * DAY_S, hrAtReferencePace: 150 },
            { date: NOW_S - DAY_S, hrAtReferencePace: 146 },
          ],
          hrChangeIntervalBpm: 2,
          effortsNeeded: 0,
          direction: 0,
          hrChangeBpm: -6.2,
          effortCount: 6,
          ...overrides,
        }) as EfficiencyTrend;

      vaultIt(
        'does not print the modelled heart rate change again when efficiency improves',
        () => {
          const [insight] = generateEfficiencyTrendInsights([trend({})], NOW, t);

          expectHeroOnce(insight);
          expect(insight.subtitle).toMatch(/\b6\b/);
        }
      );

      vaultIt('does not print the modelled heart rate change again when efficiency worsens', () => {
        const [insight] = generateEfficiencyTrendInsights(
          [trend({ direction: 2, hrChangeBpm: 6.2 })],
          NOW,
          t
        );

        expectHeroOnce(insight);
      });
    });
  });
});

describe('sectionSportLabels', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('@/shared/app', 0);
    useVariant('react-i18next', 0);
    useVariant('@/features/home/hooks/useTodayWorkout', 0);
  });

  /**
   * Scenario: a section ridden and run, or ridden and gravel-ridden, yields one
   * claim per sport. Titles and bodies named only the section, so two cards read
   * alike, and sheet rows keyed on the section alone shared state.
   *
   * Expected behaviour: every claim names its own sport from the activity-type
   * labels, and a (section, sport) pair is the row key.
   */

  describe('a section PR card', () => {
    vaultIt('names its own sport in the title when it is the only card', () => {
      const [run] = generateSectionPRInsights([pr('Run')], NOW, tSectionSportLabels);
      const [ride] = generateSectionPRInsights([pr('Ride')], NOW, tSectionSportLabels);
      expect(run.title).toContain('activityTypes.Run');
      expect(ride.title).toContain('activityTypes.Ride');
      expect(run.title).not.toBe(ride.title);
    });

    vaultIt('keeps the plain section name when the record carries no sport', () => {
      const [insight] = generateSectionPRInsights([pr(undefined)], NOW, tSectionSportLabels);
      expect(insight.title).not.toContain('activityTypes');
    });
  });

  describe('a section trend card', () => {
    it('carries each sport on its drill-down row', () => {
      const [run] = generateSectionTrendInsights(
        [trend('Run')],
        new Set(),
        NOW,
        tSectionSportLabels
      );
      const [gravel] = generateSectionTrendInsights(
        [trend('GravelRide')],
        new Set(),
        NOW,
        tSectionSportLabels
      );
      expect(run.supportingData?.sections?.[0]?.sportType).toBe('Run');
      expect(gravel.supportingData?.sections?.[0]?.sportType).toBe('GravelRide');
    });

    vaultIt('keeps a row without a sport distinct from a sport row', () => {
      const [insight] = generateSectionTrendInsights(
        [trend(undefined)],
        new Set(),
        NOW,
        tSectionSportLabels
      );
      expect(insight.supportingData?.sections?.[0]?.sportType).toBeUndefined();
    });

    it('lists faster rows first by relative gain, then unchanged, then slower', () => {
      const row = ({
        sectionId,
        sectionName,
        direction,
        change,
        relevance,
        bestTimeSecs,
      }: {
        sectionId: string;
        sectionName: string;
        direction: number;
        change: number;
        relevance: number;
        bestTimeSecs: number;
      }): SectionTrendData => ({
        sectionId,
        sectionName,
        trend: direction,
        medianRecentSecs: bestTimeSecs,
        bestTimeSecs,
        traversalCount: 8,
        sportType: 'Run',
        daysSinceLast: 3,
        ranking: {
          relevance,
          recency: 0.5,
          improvement: 0.5,
          anomaly: 0.5,
          engagement: 0.5,
          improvementChange: change,
          improvementBasis: 0,
        },
      });
      const [insight] = generateSectionTrendInsights(
        [
          row({
            sectionId: 'slip-big',
            sectionName: 'Slip Big',
            direction: -1,
            change: -0.12,
            relevance: 0.7,
            bestTimeSecs: 900,
          }),
          row({
            sectionId: 'flat-rail',
            sectionName: 'Flat Rail',
            direction: 0,
            change: 0.01,
            relevance: 1,
            bestTimeSecs: 300,
          }),
          row({
            sectionId: 'long-climb',
            sectionName: 'Long Climb',
            direction: 1,
            change: 0.04,
            relevance: 0.9,
            bestTimeSecs: 1200,
          }),
          row({
            sectionId: 'slip-small',
            sectionName: 'Slip Small',
            direction: -1,
            change: -0.02,
            relevance: 0.8,
            bestTimeSecs: 900,
          }),
          row({
            sectionId: 'quick-loop',
            sectionName: 'Quick Loop',
            direction: 1,
            change: 0.1,
            relevance: 0.5,
            bestTimeSecs: 60,
          }),
          row({
            sectionId: 'mid-ridge',
            sectionName: 'Mid Ridge',
            direction: 1,
            change: 0.1,
            relevance: 0.1,
            bestTimeSecs: 420,
          }),
        ],
        new Set(),
        NOW,
        tSectionSportLabels,
        { faster: 3, slower: 2 }
      );
      expect(insight.supportingData?.sections?.map((section) => section.sectionId)).toEqual([
        'mid-ridge',
        'quick-loop',
        'long-climb',
        'flat-rail',
        'slip-small',
        'slip-big',
      ]);
    });
  });

  describe('a stale PR card', () => {
    vaultIt('names its own sport in the title', () => {
      const insight = stalePROpportunityToInsight(
        stale('a', 'Run') as StalePROpportunity,
        tSectionSportLabels,
        NOW
      );
      expect(insight.title).toContain('activityTypes.Run');
    });

    vaultIt('names each sport in the group body, Ride apart from GravelRide', () => {
      const [group] = generateStalePRInsights(
        [stale('a', 'Ride'), stale('b', 'GravelRide')],
        tSectionSportLabels,
        NOW
      );
      const named = (key: string, params?: Record<string, string | number>) =>
        key === 'insights.sectionWithSport'
          ? `${params?.name} / ${params?.sport}`
          : (key as string);
      const [namedGroup] = generateStalePRInsights(
        [stale('a', 'Ride'), stale('b', 'GravelRide')],
        named,
        NOW
      );
      expect(namedGroup.body).toBe(
        'Cedar Hill / activityTypes.Ride, Cedar Hill / activityTypes.GravelRide'
      );
      expect(group.body).toContain('activityTypes.GravelRide');
    });
  });

  describe('the sheet row key', () => {
    it('differs between sports on the same section', () => {
      expect(sectionRowKey({ sectionId: 'cedar', sportType: 'Run' })).not.toBe(
        sectionRowKey({ sectionId: 'cedar', sportType: 'Ride' })
      );
    });

    vaultIt('does not depend on position', () => {
      expect(sectionRowKey({ sectionId: 'cedar', sportType: 'Run' })).toBe(
        sectionRowKey({ sectionId: 'cedar', sportType: 'Run' })
      );
    });

    vaultIt('is stable for a row with no sport', () => {
      expect(sectionRowKey({ sectionId: 'cedar' })).toBe('cedar:');
    });
  });
});
