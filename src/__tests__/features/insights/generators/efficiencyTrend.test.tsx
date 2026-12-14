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
import { SUPPORTED_LOCALES } from '@/i18n/types';
import { useUnitPreference } from '@/shared/app/UnitPreferenceStore';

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
    hrChangeIntervalBpm: 2,
    effortsNeeded: 0,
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
    hrAtReferencePace: ratio,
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
    hrChangeIntervalBpm: 2,
    effortsNeeded: 0,
    direction: 0,
    hrChangeBpm: -6.2,
    effortCount: 4,
    ...overrides,
  } as EfficiencyTrendEfficiencyTrendInsight;
}

const EFFORT_HEART_RATES = [180, 172, 165, 160, 155, 150];

function matchedTrend(overrides: Partial<EfficiencyTrend> = {}): EfficiencyTrend {
  return {
    sectionId: 'quarry-loop',
    sectionName: 'Quarry Loop',
    sportType: 'Run',
    points: EFFORT_HEART_RATES.map((hr, i) => ({
      date: 1_690_000_000 + i * 7 * 86_400,
      paceSecsPerKm: 368,
      avgHr: hr,
      hrAtReferencePace: hr,
    })),
    hrChangeIntervalBpm: 2.3,
    effortsNeeded: 0,
    direction: EfficiencyDirection.Improving,
    hrChangeBpm: -5.1,
    referencePaceSecsPerKm: 368,
    effortCount: 8,
    ...overrides,
  } as EfficiencyTrend;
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
  return { date: BigInt(1), paceSecsPerKm: 240, avgHr: 150, hrAtReferencePace: ratio };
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
    hrChangeIntervalBpm: 2,
    effortsNeeded: 0,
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

let mockT: (key: string, params?: Record<string, unknown>) => string = (key) => key;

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
      hrAtReferencePace: 150 + (300 - pace) / 10,
    })),
    hrChangeIntervalBpm: 2,
    effortsNeeded: 0,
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

    it('states a rising heart rate as a change and ignores a flat trend', () => {
      const [rise] = generateEfficiencyTrendInsights([efficiency('worsening')], NOW, t);

      expect(rise.title).toBe('insights.efficiencyTrend.title');
      expect(rise.supportingData?.trend).toEqual({ direction: 'up', verdict: 'moved' });
      expect(generateEfficiencyTrendInsights([efficiency('flat')], NOW, t)).toHaveLength(0);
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

    describe('a supporting series value', () => {
      vaultIt('carries the series unit when it has one', () => {
        expect(formatSeriesValue(152, 0, 'bpm')).toBe('152 bpm');
      });

      vaultIt('prints bare when the series has none', () => {
        expect(formatSeriesValue(3.5, 1, undefined)).toBe('3.5');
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

      const point = { date: 1, paceSecsPerKm: 240, avgHr: 150, hrAtReferencePace: 0.6 };

      function efficiency(direction: number): EfficiencyTrend {
        return {
          sectionId: 'sec-1',
          sectionName: 'Church Hill',
          sportType: 'Run',
          points: [point, point, point, point],
          hrChangeIntervalBpm: 2,
          effortsNeeded: 0,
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
        ])('%s', (_name, build) => {
          const [insight] = build();
          const verdict = insight.supportingData?.trend?.verdict;

          expect(verdict).toBeDefined();
          if (verdict === 'declined') expect(insight.iconTone).toBe(verdictRung(verdict));
          else expect(insight.iconTone).not.toBe('neutral');
        });

        it.each([0, 2])('an efficiency trend of direction %s carries no verdict', (direction) => {
          const [insight] = generateEfficiencyTrendInsights([efficiency(direction)], NOW, t);

          expect(insight.supportingData?.trend?.verdict).toBe('moved');
          expect(insight.iconTone).toBe('neutral');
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

  describe('efficiencyLabelsNameOneQuantity', () => {
    // Scenario: the series label, the section caption and the formula each name
    // the plotted quantity.
    //
    // Expected behaviour: in every locale they name the one quantity, and the
    // chart prints its scale in bpm.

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
        const format = seriesHistory(insight).series[0]?.format;

        expect([150, 172].map((value) => format?.(value))).toEqual(['150 bpm', '172 bpm']);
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

describe('heartRateAtMatchedPace', () => {
  // Scenario: a trend at a reference pace of 368 s/km whose heart rate at that
  // pace fell 5.1 bpm, with the per-effort heart rates between 150 and 180.
  //
  // Expected behaviour: the insight and the section card plot those bpm values,
  // state the change in bpm at the pace the athlete reads (watts for a ride
  // matched on power), and carry none of the old product's unit and no verdict
  // word. A trend short of eight efforts says how many more it needs.

  const VERDICT_WORDS = /improv|worsen|declin|fitter|more efficient/i;

  beforeAll(async () => {
    useVariant('veloqrs', 0);
    useVariant('react-native-iap', 1);
    useVariant('react-i18next', 1);
    useUnitPreference.setState({ unitPreference: 'metric' });
    const instance = createInstance();
    await instance.init({
      lng: 'en-GB',
      resources: { 'en-GB': { translation: resolvedLocale('en-GB') } },
      interpolation: { escapeValue: false },
    });
    const translate = instance.t as unknown as (key: string, params?: object) => string;
    mockT = (key, params) => translate(key, params);
  });

  function card(trend: EfficiencyTrend) {
    const [insight] = generateEfficiencyTrendInsights([trend], NOW, (key, params) =>
      mockT(key, params)
    );
    if (!insight) throw new Error('no efficiency card');
    return insight;
  }

  it('plots the per-effort heart rate in bpm', () => {
    const history = seriesHistory(card(matchedTrend()));
    const series = history.series[0];

    expect(series?.points.map((point) => point.value)).toEqual(EFFORT_HEART_RATES);
    expect(series?.unit).toBe('bpm');
    expect(series?.format?.(172)).toBe('172 bpm');
  });

  it('titles the change with the reference pace and the bpm change', () => {
    const insight = card(matchedTrend());

    expect(insight.title).toContain('6:08');
    expect(insight.title).toContain('-5');
    expect(insight.title).toContain('bpm');
  });

  it('carries neither the old unit nor a verdict word on any string it prints', () => {
    const insight = card(matchedTrend());
    const printed = JSON.stringify({
      ...insight,
      supportingData: { ...insight.supportingData, history: undefined },
    });

    expect(printed).not.toContain('bpm·s/km');
    expect(printed).not.toMatch(VERDICT_WORDS);
    expect(resolvedLocale('en-GB')).not.toHaveProperty('units.bpmSecondsPerKm');
  });

  it('states watts for a ride matched on power', () => {
    const ride = matchedTrend({ sportType: 'Ride', referencePowerWatts: 224.4 });
    delete ride.referencePaceSecsPerKm;
    const insight = card(ride);

    expect(insight.title).toContain('224 W');
    expect(insight.title).not.toContain('/km');
  });

  it('draws the section card from the same series and states the change as a chip', async () => {
    const { getByTestId, getByText } = await render(
      <SectionEfficiencyCard trend={matchedTrend()} isDark={false} />
    );
    const detail = String(getByTestId('section-efficiency-detail').props.children);

    expect(detail).toContain('6:08/km');
    expect(detail).toContain('-5 bpm');
    expect(detail).toContain('±2.3');
    expect(getByText('-5 bpm')).toBeTruthy();
    expect(detail).not.toMatch(VERDICT_WORDS);
  });

  it('reads "no clear change" with its interval for a flat trend', async () => {
    const { getByTestId } = await render(
      <SectionEfficiencyCard
        trend={matchedTrend({ direction: EfficiencyDirection.Flat, hrChangeBpm: -1.2 })}
        isDark={false}
      />
    );

    expect(String(getByTestId('section-efficiency-detail').props.children)).toMatch(
      /no clear change.*±2\.3/
    );
  });

  it('says how many more efforts a trend needs and prints no change', async () => {
    const { getByTestId, queryByTestId } = await render(
      <SectionEfficiencyCard
        trend={matchedTrend({
          direction: EfficiencyDirection.Flat,
          effortsNeeded: 2,
          effortCount: 6,
        })}
        isDark={false}
      />
    );
    const detail = String(getByTestId('section-efficiency-detail').props.children);

    expect(detail).toContain('2 more efforts');
    expect(detail).not.toContain('bpm');
    expect(queryByTestId('section-efficiency-verdict')).toBeNull();
  });
});
