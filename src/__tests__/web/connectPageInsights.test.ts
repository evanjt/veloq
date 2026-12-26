/**
 * Scenario: the insights tab runs the app's own generators over the phone's
 * reply, which crosses the link as JSON: an enum is a word, a polyline is
 * base64 and an absent field is `null`.
 *
 * Expected behaviour: the reply is put into the form the engine hands the app
 * before the generators read it, so the cards from the reply are the cards from
 * the engine's own record; the settings the cards depend on come from the
 * phone's stored values, the unit system is the one the engine resolved on the profile,
 * and the ask for the bundle follows the route switch.
 */

import type { InsightsData } from 'veloqrs';

import { computeInsightsWithEnv } from '@/features/insights/lib/insightsPipeline';
import {
  EFFICIENCY_DIRECTION,
  IMPROVEMENT_BASIS,
  LOAD_METRIC,
} from '@/features/insights/lib/engineEnums';
import { SOURCE_KIND, trendSourceKind } from '@/shared/format/sourceKind';
import { ledgerDate } from '@/features/routes/lib/sectionLedger';
import {
  normaliseStrengthProgression,
  normaliseStrengthSummary,
} from '@/features/strength/lib/analysis';

import {
  engineForm,
  insightsAsk,
  insightsOf,
  insightsSettings,
  type InsightsReply,
  type InsightsSettings,
  type SettingValues,
} from '../../../web/connect/insights';

const t = (key: string) => key;

const on: InsightsSettings = { routeMatchingOn: true, isMetric: true };

const stats = (count: number, hours: number, tss: number) => ({
  count,
  totalDuration: hours * 3600,
  totalDistance: hours * 25_000,
  totalTss: tss,
});

const trend = (history: boolean) => ({
  changes: [],
  deltaWatts: null,
  glyph: null,
  history: history ? [] : [],
  latestDate: null,
  latestFtp: null,
  lookbackDays: 30,
  previousDate: null,
  previousFtp: null,
  sampleCount: 0,
});

const pace = {
  deltaSeconds: null,
  gainPercent: null,
  glyph: null,
  history: [],
  latestDate: null,
  latestPace: null,
  previousDate: null,
  previousPace: null,
  sampleCount: 0,
};

/** One polyline of two points, as the engine encodes them: count, mode, then deltas. */
const POLYLINE_BASE64 = Buffer.from([
  2, 0, 0x80, 0xe8, 0xa6, 0x0f, 0x80, 0xc2, 0x8f, 0x04, 0, 0,
]).toString('base64');

/** A reply as the link writes it. */
function reply(): InsightsReply {
  return {
    blocks: [],
    currentWeek: stats(2, 4, 120),
    previousWeek: stats(5, 9, 360),
    chronicPeriod: stats(18, 36, 1400),
    chronicWeekAverage: stats(4, 9, 350),
    weeklyTotals: [],
    ftpTrend: trend(false),
    runPaceTrend: pace,
    swimPaceTrend: pace,
    recentPrs: [],
    sectionCount: 2,
    sportTypes: ['Ride'],
    rankedSections: [
      {
        sportType: 'Ride',
        sections: [
          {
            sectionId: 's1',
            sectionName: 'Lantern climb',
            relevanceScore: 0.8,
            recencyScore: 0.7,
            improvementScore: 0.6,
            improvementChange: 0.14,
            improvementBasis: 'firstToLast',
            anomalyScore: 0.1,
            engagementScore: 0.5,
            traversalCount: 6,
            bestTimeSecs: 300,
            medianRecentSecs: 310,
            daysSinceLast: 3,
            trend: 1,
            recentEfforts: [],
            bestActivityId: null,
          },
        ],
      },
    ],
    trendSections: [],
    routeInsights: [],
    efficiencyTrends: [
      {
        sectionId: 's1',
        sportType: 'Ride',
        sectionName: 'Lantern climb',
        points: [
          { date: 1_700_000_000, paceSecsPerKm: 300, avgHr: 150, hrAtReferencePace: 0.5 },
          { date: 1_700_900_000, paceSecsPerKm: 298, avgHr: 156, hrAtReferencePace: 0.52 },
        ],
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
        direction: 'worsening',
        hrChangeBpm: 6,
        effortCount: 5,
        signalDelta: null,
      },
    ],
    hasStrengthData: false,
    strengthSeries: null,
    weekOverWeek: {
      metric: 'tss',
      current: 120,
      previous: 360,
      ratio: 0.33,
      comparedStart: 1_700_000_000,
      direction: 'down',
      verdict: 'moved',
    },
    weekAgainstChronic: null,
    hrvTrend: null,
    hrvWithheldSince: null,
    recentSectionChanges: [
      {
        sectionId: 's1',
        sectionName: 'Lantern climb',
        kind: 'recut',
        at: '2026-01-09 07:30:00',
        encodedPolyline: POLYLINE_BASE64,
      },
    ],
    stalePrOpportunities: [],
    candidates: [
      {
        category: 'period_comparison',
        key: 'period_comparison.week',
        args: [
          { name: 'ratio', number: 0.33 },
          { name: 'current', number: 120 },
          { name: 'previous', number: 360 },
          { name: 'metric', text: 'tss' },
        ],
        sourceDate: 1_700_000_000,
        priority: 2,
        confidence: 0.7,
        direction: 'down',
        verdict: 'moved',
        rows: [],
        history: [],
        changes: [],
      },
      {
        category: 'efficiency_trend',
        key: 'efficiency_trend.moved',
        args: [{ name: 'hr_change', number: 6 }],
        sourceDate: 1_700_000_000,
        sectionId: 's1',
        sportType: 'Ride',
        priority: 1,
        confidence: 0.5,
        repetitionCount: 5,
        direction: 'up',
        verdict: 'moved',
        rows: [{ id: 's1', sportType: 'Ride' }],
        history: [],
        changes: [],
      },
    ],
  } as unknown as InsightsReply;
}

describe('the source of an HRV trend in the reply', () => {
  it('reaches the generators as the engine numbers, so a one-source window is named', () => {
    const base = reply() as unknown as Record<string, unknown>;
    const form = engineForm({
      ...base,
      hrvTrend: { label: 'stable', sources: ['garmin'], sparkline: [] },
    } as unknown as InsightsReply);

    expect(form.hrvTrend?.sources).toEqual([SOURCE_KIND.garmin]);
    expect(trendSourceKind(form.hrvTrend?.sources, null)).toBe('garmin');
  });
});

describe('the cards from the reply', () => {
  /** The engine's own record for the same reply: numbers, buffers and absent fields. */
  function engineRecord(): InsightsData {
    const bytes = Uint8Array.from(Buffer.from(POLYLINE_BASE64, 'base64'));
    const record = {
      ...reply(),
      weekOverWeek: { ...reply().weekOverWeek, metric: LOAD_METRIC.tss },
      weekAgainstChronic: undefined,
      hrvTrend: undefined,
      hrvWithheldSince: undefined,
      strengthSeries: undefined,
      efficiencyTrends: reply().efficiencyTrends.map((each) => ({
        ...each,
        signalDelta: undefined,
        direction: EFFICIENCY_DIRECTION.worsening,
      })),
      rankedSections: reply().rankedSections.map((bySport) => ({
        ...bySport,
        sections: bySport.sections.map((section) => ({
          ...section,
          bestActivityId: undefined,
          improvementBasis: IMPROVEMENT_BASIS.firstToLast,
        })),
      })),
      recentSectionChanges: [
        {
          ...reply().recentSectionChanges[0],
          encodedPolyline: bytes.buffer.slice(0, bytes.byteLength),
        },
      ],
    };
    return record as unknown as InsightsData;
  }

  const env = (settings: InsightsSettings) => ({
    routeMatchingOn: settings.routeMatchingOn,
    ledgerDate,
    strength: {
      summary: normaliseStrengthSummary,
      progression: normaliseStrengthProgression,
    },
  });

  it('are the cards the engine record makes', () => {
    const fromReply = insightsOf(reply(), on, t);
    const fromRecord = computeInsightsWithEnv(engineRecord(), t, true, env(on));
    expect(fromReply.failed).toBe(false);
    expect(fromReply.insights.length).toBeGreaterThan(0);
    const strip = (cards: typeof fromReply.insights) =>
      cards.map(({ timestamp: _timestamp, ...card }) => card);
    expect(strip(fromReply.insights)).toEqual(strip(fromRecord.insights));
  });

  it('carry a card for the week against the one before and for the efficiency trend', () => {
    const categories = insightsOf(reply(), on, t).insights.map((card) => card.category);
    expect(categories).toContain('period_comparison');
    expect(categories).toContain('efficiency_trend');
  });

  it('are a failure, not an empty list, when a reply cannot be read', () => {
    const broken = { ...reply(), currentWeek: undefined } as unknown as InsightsReply;
    expect(insightsOf(broken, on, t).failed).toBe(true);
  });
});

describe('the settings the cards read', () => {
  const stored = (entries: Record<string, string>) =>
    ({
      values: Object.entries(entries).map(([key, value]) => ({ key, value })),
    }) as unknown as SettingValues;

  it('take the unit system the engine resolved, not the stored choice of auto', () => {
    const values = stored({ 'veloq-unit-preference': 'auto' });
    expect(insightsSettings(values, 'imperial').isMetric).toBe(false);
    expect(insightsSettings(values, 'metric').isMetric).toBe(true);
  });

  it('are metric until the engine has answered the profile', () => {
    const auto = stored({ 'veloq-unit-preference': 'auto' });
    expect(insightsSettings(auto, undefined).isMetric).toBe(true);
    expect(insightsSettings(undefined, null).isMetric).toBe(true);
  });

  it('keep route matching on unless the phone turned it off', () => {
    expect(insightsSettings(undefined, 'metric').routeMatchingOn).toBe(true);
    const off = stored({ 'veloq-route-settings': '{"enabled":false}' });
    expect(insightsSettings(off, 'metric').routeMatchingOn).toBe(false);
  });
});

describe('the ask for the bundle', () => {
  it('carries the windows the phone asks for, with sections only while routes are on', () => {
    expect(insightsAsk(on).includeSections).toBe(true);
    expect(insightsAsk({ ...on, routeMatchingOn: false }).includeSections).toBe(false);
    const ask = insightsAsk(on);
    expect(ask.rankedLimit).toBeGreaterThan(0);
    expect(ask.currentEnd).toBeGreaterThan(1_700_000_000);
    expect(ask.wellnessNewest).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
