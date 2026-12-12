import {
  EfficiencyDirection,
  type EfficiencyTrend,
  EfficiencyTrend as EfficiencyTrendEfficiencyTrendInsight,
  EfficiencyTrend as EfficiencyTrendInsightSignalDelta,
  HrvTrend,
  EfficiencyTrend as EfficiencyTrendEfficiencyTrendLabels,
} from 'veloqrs';
import { generateEfficiencyTrendInsights } from '@/features/insights/generators/efficiencyTrend';
import { generateFitnessMilestoneInsights } from '@/features/insights/generators/fitnessMilestone';
import { makeInsight } from '@/features/insights/lib/insightBuilder';
import { applyMixAndCap, scoreInsight } from '@/features/insights/lib/rules';
import type { FtpTrend, PaceTrend, Insight } from '@/features/insights/types';
import { formatSeriesValue } from '@/features/insights/components/InsightHistoryChart';
import { verdictRung } from '@/shared/format/trend';
import { generateHrvTrendInsight } from '@/features/insights/generators/hrvTrend';
import { generatePeriodComparisonInsights } from '@/features/insights/generators/periodComparison';
import { generateSectionTrendInsights } from '@/features/insights/generators/sectionTrend';
import { datedSeries } from '@/__tests__/__shared__/datedSeries';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { resolvedLocale } from '@/__tests__/i18n/resolvedLocale';
import React from 'react';
import { render } from '@testing-library/react-native';
import { createInstance } from 'i18next';
import { SectionEfficiencyCard } from '@/features/routes/components/section/SectionEfficiencyCard';
import enGB from '@/i18n/locales/en-GB.json';
import { SUPPORTED_LOCALES } from '@/i18n/types';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
    () => require('@/__tests__/__shared__/veloqrsStub'),
  ])
);

jest.mock('react-native-iap', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'react-native-iap',
    [
      () => ({ useIAP: () => ({}), ErrorCode: {} }),
      () => ({
        useIAP: () => ({}),
        ErrorCode: {},
      }),
    ],
    1
  )
);

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'react-i18next',
    [
      () => jest.requireActual('react-i18next'),
      () => ({
        ...jest.requireActual('react-i18next'),
        useTranslation: () => ({
          t: (key: string, params?: Record<string, unknown>) => mockT(key, params),
        }),
      }),
    ],
    1
  )
);

const NOW = 1_700_000_000_000;

const t = (key: string) => key;

function ftp(deltaWatts: number): FtpTrend {
  return { latestFtp: 240, previousFtp: 240 - deltaWatts, deltaWatts, sampleCount: 20 };
}

function pace(gainPercent: number): PaceTrend {
  return {
    latestPace: 3,
    previousPace: 3.5,
    latestPaceMetricText: '5:33',
    latestPaceImperialText: '8:56',
    previousPaceMetricText: '4:46',
    previousPaceImperialText: '7:40',
    gainPercent,
    deltaSeconds: -47.6,
    sampleCount: 20,
  };
}

function efficiency(
  direction: 'improving' | 'flat' | 'worsening',
  effortCount = 5
): EfficiencyTrend {
  return {
    sectionId: direction,
    sectionName: 'River Rise',
    sportType: 'Ride',
    points: [],
    trendSlope: direction === 'worsening' ? 20 : direction === 'improving' ? -20 : 0,
    direction: {
      improving: EfficiencyDirection.Improving,
      flat: EfficiencyDirection.Flat,
      worsening: EfficiencyDirection.Worsening,
    }[direction],
    hrChangeBpm: direction === 'worsening' ? 6 : -6,
    effortCount,
  } as EfficiencyTrend;
}

function point(ratio: number) {
  return {
    date: 1,
    paceSecsPerKm: 240,
    avgHr: 150,
    hrPaceRatio: ratio,
  };
}

function trend(
  overrides: Partial<EfficiencyTrendEfficiencyTrendInsight> = {}
): EfficiencyTrendEfficiencyTrendInsight {
  return {
    sectionId: 'sec-1',
    sectionName: 'Church Hill',
    sportType: 'Ride',
    points: [point(0.66), point(0.65), point(0.64), point(0.62), point(0.59), point(0.58)],
    trendSlope: -0.0004,
    direction: 0,
    hrChangeBpm: -6.2,
    effortCount: 4,
    ...overrides,
  } as EfficiencyTrendEfficiencyTrendInsight;
}

const tEfficiencyTrendUnits = (key: string) => (key === 'units.bpmSecondsPerKm' ? 'bpm·s/km' : key);

const trendEfficiencyTrendUnits = {
  sectionId: 'quarry-loop',
  sectionName: 'Quarry Loop',
  sportType: 'Run',
  points: [45200, 44900, 44400, 44100, 44000, 43800].map((hrPaceRatio, i) => ({
    date: 1_690_000_000 + i * 7 * 86_400,
    paceSecsPerKm: 300,
    avgHr: hrPaceRatio / 300,
    hrPaceRatio,
  })),
  trendSlope: -12.345678,
  direction: EfficiencyDirection.Improving,
  hrChangeBpm: -4.6,
  effortCount: 5,
} as EfficiencyTrend;

function insight() {
  const [card] = generateEfficiencyTrendInsights(
    [trendEfficiencyTrendUnits],
    NOW,
    tEfficiencyTrendUnits
  );
  if (!card) throw new Error('no efficiency card');
  return card;
}

function hrv(overrides: Partial<HrvTrend> = {}): HrvTrend {
  return {
    label: 'trendingUp',
    avg: 60,
    latest: 70,
    dataPoints: 7,
    sparkline: datedSeries([54, 56, 58, 60, 62, 64, 66]),
    ...overrides,
  } as HrvTrend;
}

function pointInsightSignalDelta(ratio: number) {
  return { date: BigInt(1), paceSecsPerKm: 240, avgHr: 150, hrPaceRatio: ratio };
}

function efficiencyInsightSignalDelta(
  overrides: Partial<EfficiencyTrendInsightSignalDelta> = {}
): EfficiencyTrendInsightSignalDelta {
  return {
    sectionId: 'sec-1',
    sectionName: 'Church Hill',
    points: [
      pointInsightSignalDelta(0.64),
      pointInsightSignalDelta(0.62),
      pointInsightSignalDelta(0.59),
      pointInsightSignalDelta(0.5),
    ],
    trendSlope: -0.0004,
    direction: 0,
    hrChangeBpm: -6.2,
    effortCount: 4,
    signalDelta: 1.4,
    ...overrides,
  } as EfficiencyTrendInsightSignalDelta;
}

function withoutSignalDelta(
  trend: EfficiencyTrendInsightSignalDelta
): EfficiencyTrendInsightSignalDelta {
  const copy = { ...trend };
  delete copy.signalDelta;
  return copy;
}

const enAU = resolvedLocale('en-AU');

const enUS = resolvedLocale('en-US');

let mockT: (key: string, params?: Record<string, unknown>) => string = (key) => key;

const MOCK_PACES = [340, 330, 320, 310, 300];

function mockConstantHeartRateTrend(): EfficiencyTrendEfficiencyTrendLabels {
  return {
    sectionId: 'sec-1',
    sectionName: 'Church Hill',
    sportType: 'Run',
    points: MOCK_PACES.map((pace, i) => ({
      date: 1_700_000_000 + i * 7 * 86_400,
      paceSecsPerKm: pace,
      avgHr: 150,
      hrPaceRatio: 150 * pace,
    })),
    trendSlope: -214,
    direction: 0,
    hrChangeBpm: -18.75,
    effortCount: 5,
  } as EfficiencyTrendEfficiencyTrendLabels;
}

const CLAIMS_HEART_RATE_FELL =
  /(hr|heart rate)[^.]*(trending down|dropped|lower|fell|falling|down)|(lower|dropped)[^.]*(hr|heart rate)/i;

const PACES = [300, 295, 290, 285, 282, 280];

function improvingTrend(): EfficiencyTrendEfficiencyTrendLabels {
  return {
    sectionId: 'sec-1',
    sectionName: 'River Loop',
    sportType: 'Run',
    points: PACES.map((pace, i) => ({
      date: 1_700_000_000 + i * 7 * 86_400,
      paceSecsPerKm: pace,
      avgHr: 150,
      hrPaceRatio: 150 * pace,
    })),
    trendSlope: -107,
    direction: 0,
    hrChangeBpm: -9.4,
    effortCount: 5,
  } as EfficiencyTrendEfficiencyTrendLabels;
}

function seriesHistory(insight: Insight | undefined) {
  const history = insight?.supportingData?.history;
  if (history?.kind !== 'sparkline') throw new Error('expected a sparkline');
  return history;
}

afterAll(settleVariants);

describe('efficiencyTrend', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('react-native-iap', 0);
    useVariant('react-i18next', 0);
  });

  describe('decliningFitnessInsights', () => {
    beforeAll(() => {
      useVariant('veloqrs', 0);
    });

    it('reports a fall at twice the rising eFTP floor and rejects one just below it', () => {
      const [decline] = generateFitnessMilestoneInsights(ftp(-10), null, null, NOW, t);

      expect(decline.title).toBe('insights.milestone.eftpDown');
      expect(
        decline.supportingData?.dataPoints?.find((point) => point.label === 'insights.data.change')
          ?.value
      ).toBe('-10');
      expect(generateFitnessMilestoneInsights(ftp(-22), null, null, NOW, t)).toHaveLength(1);
      expect(generateFitnessMilestoneInsights(ftp(-9), null, null, NOW, t)).toHaveLength(0);
    });

    it('reports a critical speed fall at twice the rising pace floor', () => {
      const [decline] = generateFitnessMilestoneInsights(null, pace(-2), null, NOW, t);

      expect(decline.title).toBe('insights.milestone.runDown');
      expect(generateFitnessMilestoneInsights(null, pace(-1.9), null, NOW, t)).toHaveLength(0);
    });

    it('requires five efforts for worsening efficiency and ignores a flat trend', () => {
      const [decline] = generateEfficiencyTrendInsights([efficiency('worsening')], NOW, t);

      expect(decline.title).toBe('insights.efficiencyTrend.changeTitle');
      expect(decline.supportingData?.trend?.verdict).toBe('declined');
      expect(generateEfficiencyTrendInsights([efficiency('worsening', 4)], NOW, t)).toHaveLength(0);
      expect(generateEfficiencyTrendInsights([efficiency('flat')], NOW, t)).toHaveLength(0);
    });

    it('drops a decline before an improvement when the category is full', () => {
      const decline = generateEfficiencyTrendInsights([efficiency('worsening')], NOW, t)[0];
      const improvements = generateEfficiencyTrendInsights(
        [
          { ...efficiency('improving'), sectionId: 'east' },
          { ...efficiency('improving'), sectionId: 'west' },
        ],
        NOW,
        t
      );
      const { kept } = applyMixAndCap(
        [decline, ...improvements].map((insight) => scoreInsight(insight))
      );

      expect(kept.map((insight) => insight.id)).toEqual(improvements.map((insight) => insight.id));
    });

    it('keeps a well-founded decline ahead of lower-scoring cards from other categories', () => {
      const [decline] = generateFitnessMilestoneInsights(ftp(-10), null, null, NOW, t);
      const categories = [
        'section_changed',
        'section_changed',
        'route',
        'route',
        'strength_balance',
        'strength_balance',
        'hrv_trend',
        'stale_pr',
      ] as const;
      const others = categories.map((category, index) =>
        makeInsight({
          id: `other-${index}`,
          category,
          priority: 5,
          icon: 'information-outline',
          iconTone: 'neutral',
          title: 'A neutral observation',
          line: 'A neutral observation',
          timestamp: NOW,
          confidence: null,
        })
      );
      const declineScore = scoreInsight(decline);
      const otherScores = others.map((insight) => scoreInsight(insight));
      expect(otherScores.every(({ score }) => score < declineScore.score)).toBe(true);

      const { kept, dropped } = applyMixAndCap([...otherScores, declineScore]);

      expect(kept).toHaveLength(8);
      expect(kept[0].id).toBe(decline.id);
      expect(dropped).not.toContainEqual(
        expect.objectContaining({ insight: decline, reason: 'surface_cap' })
      );
    });
  });

  describe('efficiencyTrendInsight', () => {
    beforeAll(() => {
      useVariant('veloqrs', 0);
    });

    /**
     * Scenario: the engine ships a per-effort HR/pace series with every
     * efficiency trend in the insights bundle.
     * Expected behaviour: the insight carries the series, so the detail sheet
     * plots the efforts the claim rests on.
     */

    it('carries the HR/pace series onto the insight', () => {
      const [insight] = generateEfficiencyTrendInsights([trend()], NOW, t);

      expect(insight.supportingData?.history).toMatchObject({
        kind: 'sparkline',
        series: [
          {
            label: 'insights.efficiencyTrend.seriesLabel',
            points: [0.66, 0.65, 0.64, 0.62, 0.59, 0.58].map((value) => ({ date: 1, value })),
          },
        ],
      });
    });

    vaultIt('omits the series when the engine sent no points', () => {
      const [insight] = generateEfficiencyTrendInsights([trend({ points: [] })], NOW, t);

      expect(insight.supportingData?.history).toBeUndefined();
    });

    vaultIt('omits a one-point series, which plots nothing', () => {
      const [insight] = generateEfficiencyTrendInsights([trend({ points: [point(0.6)] })], NOW, t);

      expect(insight.supportingData?.history).toBeUndefined();
    });

    it('keeps one insight per sport on the same section, each naming its own sport', () => {
      const insights = generateEfficiencyTrendInsights(
        [trend({ sportType: 'Ride' }), trend({ sportType: 'Run' })],
        NOW,
        t
      );

      expect(insights.map((i) => i.id)).toEqual([
        'efficiency_trend-sec-1-Ride',
        'efficiency_trend-sec-1-Run',
      ]);
      expect(insights.map((i) => i.supportingData?.sections?.[0]?.sportType)).toEqual([
        'Ride',
        'Run',
      ]);
    });

    vaultIt('draws the methodology formula through the translator', () => {
      const translate = (key: string) => `<${key}>`;
      const [insight] = generateEfficiencyTrendInsights([trend()], NOW, translate);

      expect(insight.methodology?.formula).toBe('<insights.methodology.efficiencyFormula>');
    });
  });

  describe('efficiencyTrendUnits', () => {
    beforeAll(() => {
      useVariant('veloqrs', 1);
    });

    /**
     * Scenario: the aerobic efficiency sheet printed its trend slope as
     * '-12.3457' and its chart ticks as bare five-digit numbers, so neither said
     * it was heart rate times pace, nor that the slope is per day.
     *
     * Expected behaviour: the series and the slope carry the unit of the formula
     * the method states, and the slope is as precise as its size needs.
     */

    vaultDescribe('efficiencyTrendUnits', () => {
      describe('the aerobic efficiency sheet', () => {
        it('gives the slope the unit of heart rate times pace per day', () => {
          const slope = insight().supportingData?.dataPoints?.find(
            (point) => point.label === 'insights.data.trendSlope'
          );

          expect(slope).toMatchObject({ value: '-12.3', unit: 'bpm·s/km/d' });
        });

        it('names the unit of the series it draws', () => {
          const history = insight().supportingData?.history;
          const series = history && 'series' in history ? history.series[0] : undefined;

          expect(series?.unit).toBe('bpm·s/km');
        });
      });

      describe('a supporting series value', () => {
        it('carries the series unit when it has one', () => {
          expect(formatSeriesValue(44100, 0, 'bpm·s/km')).toBe('44,100 bpm·s/km');
        });

        it('prints bare when the series has none', () => {
          expect(formatSeriesValue(3.5, 1, undefined)).toBe('3.5');
        });
      });

      describe('the slope precision', () => {
        function slopeOf(trendSlope: number) {
          const [card] = generateEfficiencyTrendInsights(
            [{ ...trendEfficiencyTrendUnits, trendSlope }],
            NOW,
            tEfficiencyTrendUnits
          );
          return card?.supportingData?.dataPoints?.find(
            (point) => point.label === 'insights.data.trendSlope'
          )?.value;
        }

        it('never prints exponent notation for a large or a vanishing slope', () => {
          expect(slopeOf(-1234.5)).toBe('-1230');
          expect(slopeOf(0.00000012)).toBe('0');
        });
      });
    });

    describe('milestoneIconToneFollowsVerdict', () => {
      // Scenario: a falling eFTP, a falling critical speed or a worsening efficiency
      // trend drew a neutral icon while its sheet drew the verdict's red arrow.
      //
      // Expected behaviour: the icon tone is the rung of the verdict the insight carries.

      const NOW = 1_700_000_000_000;

      const t = (key: string) => key;

      const ftp = (over: Partial<FtpTrend>): FtpTrend => ({
        latestFtp: 150,
        previousFtp: 170,
        deltaWatts: -20,
        latestDate: NOW,
        previousDate: NOW,
        sampleCount: 20,
        ...over,
      });

      const pace = (over: Partial<PaceTrend>): PaceTrend => ({
        latestPace: 3.0,
        previousPace: 3.5,
        latestPaceMetricText: '5:33',
        latestPaceImperialText: '8:56',
        previousPaceMetricText: '4:46',
        previousPaceImperialText: '7:40',
        gainPercent: -14,
        deltaSeconds: -30,
        latestDate: NOW,
        previousDate: NOW,
        sampleCount: 10,
        ...over,
      });

      const point = { date: 1, paceSecsPerKm: 240, avgHr: 150, hrPaceRatio: 0.6 };

      function efficiency(direction: number): EfficiencyTrend {
        return {
          sectionId: 'sec-1',
          sectionName: 'Church Hill',
          sportType: 'Run',
          points: [point, point, point, point],
          trendSlope: direction === 2 ? 0.0004 : -0.0004,
          direction,
          hrChangeBpm: direction === 2 ? 6 : -6,
          effortCount: 8,
        } as EfficiencyTrend;
      }

      describe('icon tone follows the verdict', () => {
        it.each([
          ['a falling eFTP', () => generateFitnessMilestoneInsights(ftp({}), null, null, NOW, t)],
          [
            'a rising eFTP',
            () =>
              generateFitnessMilestoneInsights(
                ftp({ latestFtp: 190, previousFtp: 170, deltaWatts: 20 }),
                null,
                null,
                NOW,
                t
              ),
          ],
          [
            'a falling critical speed',
            () => generateFitnessMilestoneInsights(null, pace({}), null, NOW, t),
          ],
          [
            'a worsening efficiency',
            () => generateEfficiencyTrendInsights([efficiency(2)], NOW, t),
          ],
          [
            'an improving efficiency',
            () => generateEfficiencyTrendInsights([efficiency(0)], NOW, t),
          ],
        ])('%s', (_name, build) => {
          const [insight] = build();
          const verdict = insight.supportingData?.trend?.verdict;

          expect(verdict).toBeDefined();
          if (verdict === 'declined') expect(insight.iconTone).toBe(verdictRung(verdict));
          else expect(insight.iconTone).not.toBe('neutral');
        });
      });
    });
  });

  describe('insightSignalDelta', () => {
    beforeAll(() => {
      useVariant('veloqrs', 0);
    });

    /**
     * Scenario: R6 read `meta.signalDelta` and one emit site of fifteen wrote it,
     * so the flow corridor was inert on every other category.
     *
     * Expected behaviour: a generator whose series the engine holds carries the
     * reading the engine took off it, and one holding two points and no spread
     * declares the absence rather than scaling a ratio into a corridor measured in
     * deviations.
     */

    /** The verdict as the insights bundle carries it. */

    beforeEach(() => jest.clearAllMocks());

    describe('the HRV trend insight', () => {
      vaultIt('measures the latest reading against the window it sits in', () => {
        const [insight] = generateHrvTrendInsight(
          hrv({
            label: 'trendingUp',
            avg: 60,
            latest: 70,
            dataPoints: 7,
            sparkline: datedSeries([54, 56, 58, 60, 62, 64, 66]),
            signalDelta: 2.6,
          }),
          NOW,
          t
        );

        expect(insight.meta?.signalDelta).toBeGreaterThan(0);
      });

      it('declares no delta when every day of the window reads the same', () => {
        const [insight] = generateHrvTrendInsight(
          hrv({
            label: 'stable',
            avg: 60,
            latest: 60,
            dataPoints: 7,
            sparkline: datedSeries([60, 60, 60, 60, 60, 60, 60]),
          }),
          NOW,
          t
        );

        expect(insight.meta?.signalDelta).toBeUndefined();
      });

      it('declares no delta when the engine sends no series at all', () => {
        const [insight] = generateHrvTrendInsight(
          hrv({
            label: 'trendingUp',
            avg: 60,
            latest: 70,
            dataPoints: 2,
            sparkline: datedSeries([]),
          }),
          NOW,
          t
        );

        expect(insight.meta?.signalDelta).toBeUndefined();
      });
    });

    describe("the reading is the engine's", () => {
      it('carries the HRV delta the engine took, not one read off the sparkline', () => {
        const [insight] = generateHrvTrendInsight(
          hrv({
            label: 'trendingUp',
            avg: 60,
            latest: 70,
            dataPoints: 7,
            sparkline: datedSeries([54, 56, 58, 60, 62, 64, 66]),
            signalDelta: 0.25,
          }),
          NOW,
          t
        );

        expect(insight.meta?.signalDelta).toBe(0.25);
      });

      vaultIt('carries the efficiency delta the engine took, not one read off the points', () => {
        const [insight] = generateEfficiencyTrendInsights(
          [efficiencyInsightSignalDelta({ signalDelta: 0.75 })],
          NOW,
          t
        );

        expect(insight.meta?.signalDelta).toBe(0.75);
      });
    });

    describe('the efficiency trend insight', () => {
      vaultIt('measures the newest effort against the series behind it', () => {
        const [insight] = generateEfficiencyTrendInsights([efficiencyInsightSignalDelta()], NOW, t);

        expect(insight.meta?.signalDelta).toBeGreaterThan(0);
      });

      it('declares no delta when the engine sent no per-effort series', () => {
        const [insight] = generateEfficiencyTrendInsights(
          [withoutSignalDelta(efficiencyInsightSignalDelta({ points: [] }))],
          NOW,
          t
        );

        expect(insight.meta?.signalDelta).toBeUndefined();
      });
    });

    describe('a generator with two points and no spread', () => {
      vaultIt('leaves the period comparison delta absent', () => {
        const insights = generatePeriodComparisonInsights(
          { count: 5, totalDuration: 20_000, totalDistance: 100_000, totalTss: 400 },
          { count: 4, totalDuration: 10_000, totalDistance: 60_000, totalTss: 200 },
          null,
          undefined,
          {
            metric: 'tss',
            current: 400,
            previous: 200,
            ratio: 1,
            comparedStart: 0,
            direction: 'up',
            verdict: 'moved',
          },
          null,
          NOW,
          t
        );

        expect(insights.length).toBeGreaterThan(0);
        for (const insight of insights) expect(insight.meta?.signalDelta).toBeUndefined();
      });

      vaultIt('leaves the section trend delta absent', () => {
        const insights = generateSectionTrendInsights(
          [
            {
              sectionId: 's1',
              sectionName: 'Climb',
              trend: 1,
              medianRecentSecs: 300,
              bestTimeSecs: 280,
              traversalCount: 9,
              daysSinceLast: 2,
            },
          ],
          new Set<string>(),
          NOW,
          t
        );

        expect(insights.length).toBeGreaterThan(0);
        for (const insight of insights) expect(insight.meta?.signalDelta).toBeUndefined();
      });
    });
  });
});

vaultDescribe('efficiencyTrendLabels', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('react-native-iap', 1);
    useVariant('react-i18next', 1);
  });

  /**
   * Scenario: five weekly efforts at a constant 150 bpm, run at 340, 330, 320,
   * 310 and 300 s/km. The engine's ratio (heart rate times pace) falls and its
   * trend is improving, but the athlete's heart rate never moved.
   *
   * Expected behaviour: neither the insight card nor the section page says heart
   * rate fell. The figure is named as modelled.
   */

  describe.each([
    ['en-AU', enAU],
    ['en-GB', enGB],
    ['en-US', enUS],
  ])('%s copy', (lng, resource) => {
    beforeAll(async () => {
      const instance = createInstance();
      await instance.init({
        lng,
        resources: { [lng]: { translation: resource } },
        interpolation: { escapeValue: false },
      });
      const translate = instance.t as unknown as (key: string, params?: object) => string;
      mockT = (key, params) => translate(key, params);
    });

    it('does not say on the insight card that heart rate fell', () => {
      const [insight] = generateEfficiencyTrendInsights(
        [mockConstantHeartRateTrend()],
        1_700_000_000_000,
        (key, params) => mockT(key, params)
      );

      expect(insight.title).not.toMatch(CLAIMS_HEART_RATE_FELL);
      expect(insight.subtitle).not.toMatch(CLAIMS_HEART_RATE_FELL);
      expect(insight.body).not.toMatch(CLAIMS_HEART_RATE_FELL);
      expect(insight.body).toMatch(/modelled|modeled/i);
      const row = insight.supportingData?.dataPoints?.find((p) => p.key === 'hrChange');
      expect(row?.label).toMatch(/modelled|modeled/i);
    });

    it('does not say on the section page that heart rate fell', async () => {
      const { getByTestId } = await render(
        <SectionEfficiencyCard trend={mockConstantHeartRateTrend()} isDark={false} />
      );
      const detail = String(getByTestId('section-efficiency-detail').props.children);

      expect(detail).not.toMatch(/heart rate -?\d+ bpm at the same pace/i);
      expect(detail).toMatch(/modelled|modeled/i);
    });
  });

  describe('efficiencyLabelsNameOneQuantity', () => {
    // Scenario: the engine's efficiency series is average heart rate multiplied by
    // pace in seconds per km. The chart label and the section caption called it
    // heart rate per unit of pace, the inverse, while the formula said times.
    //
    // Expected behaviour: in every locale the series label, the section caption and
    // the formula name the one quantity, and the chart prints its scale in a unit.

    describe.each(SUPPORTED_LOCALES)('%s', (lng) => {
      beforeAll(async () => {
        const instance = createInstance();
        await instance.init({
          lng,
          resources: { [lng]: { translation: resolvedLocale(lng) } },
          interpolation: { escapeValue: false },
        });
        const translate = instance.t as unknown as (key: string, params?: object) => string;
        mockT = (key, params) => translate(key, params);
      });

      function quantity() {
        const name = mockT('insights.efficiencyTrend.quantity');
        expect(name).not.toBe('insights.efficiencyTrend.quantity');
        return name;
      }

      it('names the same quantity in the series label and the formula', () => {
        const [insight] = generateEfficiencyTrendInsights([improvingTrend()], 0, (key, params) =>
          mockT(key, params)
        );
        const label = seriesHistory(insight).series[0]?.label;

        expect(label).toContain(quantity());
        expect(insight?.methodology?.formula).toContain(quantity());
      });

      it('prints the series values in the quantity unit', () => {
        const [insight] = generateEfficiencyTrendInsights([improvingTrend()], 0, (key, params) =>
          mockT(key, params)
        );
        const unit = mockT('units.bpmSecondsPerKm');
        const format = seriesHistory(insight).series[0]?.format;

        expect([150 * 300, 150 * 280].map((value) => format?.(value))).toEqual([
          `${150 * 300} ${unit}`,
          `${150 * 280} ${unit}`,
        ]);
      });

      it('names the same quantity in the section caption', async () => {
        const { getByTestId } = await render(
          <SectionEfficiencyCard trend={improvingTrend()} isDark={false} />
        );

        expect(String(getByTestId('section-efficiency-caption').props.children)).toContain(
          quantity()
        );
      });
    });

    it('does not call heart rate times pace a rate per unit of pace', async () => {
      const instance = createInstance();
      await instance.init({
        lng: 'en-GB',
        resources: { 'en-GB': { translation: resolvedLocale('en-GB') } },
        interpolation: { escapeValue: false },
      });
      const t = instance.t as unknown as (key: string, params?: Record<string, unknown>) => string;
      const [insight] = generateEfficiencyTrendInsights([improvingTrend()], 0, t);

      expect(seriesHistory(insight).series[0]?.label).not.toMatch(/per unit of pace/i);
      expect(insight?.methodology?.formula).not.toMatch(/per unit of pace/i);
    });
  });
});
