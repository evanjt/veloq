import { generateSectionPRInsights } from '@/features/insights/generators/sectionPR';
import { generatePeriodComparisonInsights } from '@/features/insights/generators/periodComparison';
import { generateEfficiencyTrendInsights } from '@/features/insights/generators/efficiencyTrend';
import { generateFitnessMilestoneInsights } from '@/features/insights/generators/fitnessMilestone';
import { historyRange, markedActivity } from '@/features/insights/lib/sparkline';
import { markedIndex } from '@/features/insights/components/InsightHistoryChart';
import type { InsightHistory, SectionPR, SectionTrendData } from '@/features/insights/types';
import type { EfficiencyTrend } from 'veloqrs';
import { render } from '@testing-library/react-native';
import { createInstance } from 'i18next';
import { TodayRows } from '@/features/routes/components/TodayRows';
import enGB from '@/i18n/locales/en-GB.json';
import { sectionRowKey } from '@/features/insights/lib/cardSport';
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
        mark: { date: DAY * 2, activityId: 'ride-2' },
        target: '/section/ridge?activityId=ride-2',
      });
      expect(printedEdges(card.supportingData?.history)).toEqual({ top: '4:00', bottom: '4:20' });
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
  });

  describe('the values a history prints at its edges, in its own unit', () => {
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

  describe('the record row', () => {
    const NOW_SECS = NOW / 1000;
    const record: SectionPR = {
      ...RUN_PR,
      achievedDate: NOW_SECS,
      standingCount: 7,
      deltaSeconds: 12,
    };

    it('says how many efforts the record is the fastest of', () => {
      const [insight] = generateSectionPRInsights([record], NOW, tSectionPrInsightLines);
      expect(insight.line).toContain('fastest of 7');
    });

    it('names the month and year of a previous best over 365 days old', () => {
      const [insight] = generateSectionPRInsights(
        [{ ...record, previousBestTime: 312, previousBestDate: NOW_SECS - 500 * DAY }],
        NOW,
        tSectionPrInsightLines
      );
      expect(insight.line).toContain('last best Jul 2022');
    });

    it('leaves the previous best unnamed when it is within a year', () => {
      const [insight] = generateSectionPRInsights(
        [{ ...record, previousBestTime: 312, previousBestDate: NOW_SECS - 365 * DAY }],
        NOW,
        tSectionPrInsightLines
      );
      expect(insight.line).not.toContain('last best');
    });

    it('says nothing of efforts when the engine counted one', () => {
      const [insight] = generateSectionPRInsights(
        [{ ...record, standingCount: 1 }],
        NOW,
        tSectionPrInsightLines
      );
      expect(insight.line).not.toContain('fastest of');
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
        comparison: {
          recentCount: 5,
          baselineCount: 10,
          recentFrom: 1_700_000_000,
          baselineFrom: 1_690_000_000,
          recentHrBpm: 150,
          baselineHrBpm: 156,
          isNew: false,
        },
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
  });

  describe('the Today banner record count', () => {
    it('prints the engine count, past the five rows the workout list holds', async () => {
      const { getByText } = await render(
        <TodayRows recentPrCounts={{ Run: 7 }} recentRecordDays={7} />
      );

      expect(getByText('7 section PRs in the last 7 days')).toBeTruthy();
    });

    it('prints one record in the singular', async () => {
      const { getByText } = await render(
        <TodayRows recentPrCounts={{ Run: 1 }} recentRecordDays={7} />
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
});

describe('sectionSportLabels', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('@/shared/app', 0);
    useVariant('react-i18next', 0);
    useVariant('@/features/home/hooks/useTodayWorkout', 0);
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

  describe('the sheet row key', () => {
    it('differs between sports on the same section', () => {
      expect(sectionRowKey({ sectionId: 'cedar', sportType: 'Run' })).not.toBe(
        sectionRowKey({ sectionId: 'cedar', sportType: 'Ride' })
      );
    });
  });
});

describe('the record mark', () => {
  it('stands on the record activity when two samples share a date', () => {
    const points = [
      { value: 300, date: DAY, activityId: 'ride-1' },
      { value: 250, date: DAY * 2, activityId: 'ride-2' },
      { value: 240, date: DAY * 2, activityId: 'ride-3' },
    ];
    const mark = markedActivity(points, 'ride-3');
    expect(mark).toEqual({ date: DAY * 2, activityId: 'ride-3' });
    expect(markedIndex(points, mark)).toBe(2);
    expect(markedIndex(points, { date: DAY * 2 })).toBe(1);
  });
});
