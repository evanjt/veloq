import {
  EfficiencyDirection,
  type EfficiencyTrend,
  EfficiencyTrend as EfficiencyTrendEfficiencyTrendInsight,
  EfficiencyTrend as EfficiencyTrendInsightSignalDelta,
  HrvTrend,
} from 'veloqrs';
import { generateEfficiencyTrendInsights } from '@/features/insights/generators/efficiencyTrend';
import { generateFitnessMilestoneInsights } from '@/features/insights/generators/fitnessMilestone';
import { makeInsight } from '@/features/insights/lib/insightBuilder';
import { applyMixAndCap, scoreInsight } from '@/features/insights/lib/rules';
import type { FtpTrend, PaceTrend, Insight } from '@/features/insights/types';
import { verdictRung } from '@/shared/format/trend';
import { generateHrvTrendInsight } from '@/features/insights/generators/hrvTrend';
import { datedSeries } from '@/__tests__/__shared__/datedSeries';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { resolvedLocale } from '@/__tests__/i18n/resolvedLocale';
import { render } from '@testing-library/react-native';
import { createInstance } from 'i18next';
import { SectionEfficiencyCard } from '@/features/routes/components/section/SectionEfficiencyCard';
import { parseComparedBlocks } from '@/shared/format/efficiencyBlocks';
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

/** 2025-12-01 and 2026-12-01 at midnight. */
const BASELINE_FROM = 1_764_547_200;
const RECENT_FROM = 1_796_083_200;

const COMPARISON = {
  recentCount: 5,
  baselineCount: 10,
  recentFrom: RECENT_FROM,
  baselineFrom: BASELINE_FROM,
  recentHrBpm: 150,
  baselineHrBpm: 156,
  isNew: false,
};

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
    comparison: COMPARISON,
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
    comparison: COMPARISON,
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
    comparison: COMPARISON,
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
    comparison: COMPARISON,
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
  });

  describe('efficiencyTrendUnits', () => {
    beforeAll(() => {
      useVariant('veloqrs', 1);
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
          comparison: COMPARISON,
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

  describe('the HRV trend module', () => {
    it('loads without the wellness barrel, which reaches the app icon fonts', () => {
      jest.isolateModules(() => {
        jest.doMock('@/features/wellness', () => {
          throw new Error('the wellness barrel was loaded');
        });
        try {
          expect(() => require('@/features/insights/generators/hrvTrend')).not.toThrow();
        } finally {
          jest.dontMock('@/features/wellness');
        }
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
    });

    describe('the efficiency trend insight', () => {
      it('declares no delta when the engine sent no per-effort series', () => {
        const [insight] = generateEfficiencyTrendInsights(
          [withoutSignalDelta(efficiencyInsightSignalDelta({ points: [] }))],
          NOW,
          t
        );

        expect(insight.meta?.signalDelta).toBeUndefined();
      });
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

  it('names cycling, not activities, wherever power is the matched measure', () => {
    // The engine matches on power only for cycling, so the words that say
    // power name the sport they hold for.
    const insight = card(matchedTrend({ sportType: 'Ride' }));
    const sheetBody = mockT('insights.efficiencyTrend.sheetBody');

    expect(insight.body).toContain('power for cycling');
    expect(insight.body).not.toContain('power on activities');
    expect(insight.methodology?.description).toContain('on power for cycling');
    expect(insight.methodology?.description).not.toContain('power for activities');
    expect(sheetBody).toContain('the same power for cycling');
    expect(sheetBody).not.toContain('power on activities');
  });

  it('says which activities it compared and how far back the earlier ones reach', () => {
    const insight = card(matchedTrend());

    expect(insight.subtitle).toContain('Your last 5 activities here against the 10 before');
    expect(insight.subtitle).toContain('2025');
    expect(insight.subtitle).toContain('±2.3');
  });

  it('opens the section carrying the two compared blocks, and reads them back', () => {
    const target = card(matchedTrend()).navigationTarget;

    expect(target).toBe(
      `/section/${matchedTrend().sectionId}?baselineFrom=${BASELINE_FROM}&recentFrom=${RECENT_FROM}`
    );
    const query = new URLSearchParams((target ?? '').split('?')[1]);
    expect(
      parseComparedBlocks(
        query.get('baselineFrom') ?? undefined,
        query.get('recentFrom') ?? undefined
      )
    ).toEqual({
      baselineFrom: BASELINE_FROM,
      recentFrom: RECENT_FROM,
    });
  });

  it('marks nothing when a page is opened without both bounds, or with bad ones', () => {
    expect(parseComparedBlocks(undefined, undefined)).toBeUndefined();
    expect(parseComparedBlocks('100', undefined)).toBeUndefined();
    expect(parseComparedBlocks('', '200')).toBeUndefined();
    expect(parseComparedBlocks('abc', '200')).toBeUndefined();
    expect(parseComparedBlocks('300', '200')).toBeUndefined();
  });

  it('is new only when the engine says the claim is new', () => {
    expect(card(matchedTrend()).isNew).toBe(false);
    expect(card(matchedTrend({ comparison: { ...COMPARISON, isNew: true } })).isNew).toBe(true);
  });

  it('marks the recent block on the strip, from its first activity to the last', () => {
    const history = seriesHistory(card(matchedTrend()));
    const last = matchedTrend().points.at(-1)?.date;

    expect(history.mark).toEqual({ from: RECENT_FROM, to: last });
  });

  it('draws the strip lower-is-up, as the section card does', () => {
    expect(seriesHistory(card(matchedTrend()))).toMatchObject({ inverted: true });
  });

  it("carries each block's level on the sheet's history, over the block it was read from", () => {
    const history = seriesHistory(card(matchedTrend()));

    expect(history.levels).toEqual([
      { from: BASELINE_FROM, to: RECENT_FROM, value: 156 },
      { from: RECENT_FROM, to: Infinity, value: 150 },
    ]);
  });

  it("keeps the engine's order of evidence rather than putting improvements first", () => {
    const insights = generateEfficiencyTrendInsights(
      [efficiency('worsening'), efficiency('improving')],
      NOW,
      t
    );

    expect(insights.map((insight) => insight.id)).toEqual([
      'efficiency_trend-worsening-Ride',
      'efficiency_trend-improving-Ride',
    ]);
  });

  it('makes no card from a trend that carries no comparison', () => {
    const whole = matchedTrend();
    delete whole.comparison;

    expect(generateEfficiencyTrendInsights([whole], NOW, t)).toHaveLength(0);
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

  it('states the dates of the efforts in the range on view', async () => {
    const { getByTestId } = await render(
      <SectionEfficiencyCard trend={matchedTrend()} isDark={false} />
    );
    const caption = String(getByTestId('section-efficiency-caption').props.children);

    expect(caption).toContain('Jul');
    expect(caption).toContain('Aug 2023');
    expect(caption).not.toContain('oldest');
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
