import React from 'react';
import { render, screen } from '@testing-library/react-native';
import type { EfficiencyTrend, StalePrOpportunity } from 'veloqrs';
import { SupportingDataSection } from '@/features/insights/components/SupportingDataSection';
import { generateEfficiencyTrendInsights } from '@/features/insights/generators/efficiencyTrend';
import type { InsightSupportingData, DataPoint, Insight, SupportingTrend } from '@/types';
import { colourTokens, verdictColor, verdictFill } from '@/theme';
import { CurveChart } from '@/shared/charts';
import { initialiseI18n, changeLanguage, i18n } from '@/i18n';
import { DataPointRow } from '@/features/insights/components/DataPointRow';
import { FitnessMilestoneContent } from '@/features/insights/components/content/FitnessMilestoneContent';
import { generateFitnessMilestoneInsights } from '@/features/insights/generators/fitnessMilestone';
import { generateStrengthInsights } from '@/features/insights/generators/strength';
import type { StrengthProgressionRecord, StrengthSummary } from '@/features/strength/types';
import { verdictIcon, verdictRung } from '@/shared/format/trend';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { StalePRContent } from '@/features/insights/components/content/StalePRContent';
import type { TFunc } from '@/features/insights/types';
import { generateStalePRInsights } from '@/features/insights/generators/stalePr';
import { StyleSheet } from 'react-native';

jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub'));

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-i18next', [
    () => require('@/__tests__/__shared__/i18nMock').keysOnly(),
    () => jest.requireActual('react-i18next'),
    () => ({
      ...jest.requireActual('react-i18next'),
      useTranslation: () => ({ t: (key: string) => `t(${key})` }),
    }),
  ])
);

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app', [
    () => ({ useTheme: () => ({ isDark: false }) }),
    () => ({ useTheme: () => mockTheme }),
    () => jest.requireActual('@/shared/app'),
  ])
);

jest.mock('@/shared/app/navigation', () => ({ navigateTo: jest.fn() }));

jest.mock('@/shared/native/useSectionDetail', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/native/useSectionDetail',
    [
      () => jest.requireActual('@/shared/native/useSectionDetail'),
      () => ({
        useSectionDetail: () => ({ section: null }),
      }),
    ],
    1
  )
);

const t = (key: string) => key;

const history = (values: number[]) => ({
  kind: 'sparkline' as const,
  series: [{ label: 'Series', points: values.map((value, date) => ({ value, date })) }],
  target: '/fitness' as const,
});

const EFFICIENCY = {
  sectionId: 'river',
  sectionName: 'River Loop',
  direction: 0,
  effortCount: 9,
  hrChangeBpm: -4,
  hrChangeIntervalBpm: 2,
  effortsNeeded: 0,
  signalDelta: 1.2,
  points: [830, 820, 805, 790, 785, 781].map((hrAtReferencePace, i) => ({
    hrAtReferencePace,
    date: i,
  })),
} as unknown as EfficiencyTrend;

const SERIES = colourTokens.light['chart-series'];

const TRENDING = new Set(['trending-up', 'trending-down']);

type Node = { type: { displayName?: string }; props: Record<string, unknown> };

async function drawn(data: InsightSupportingData) {
  const { UNSAFE_root } = await render(
    <SupportingDataSection data={data} category="efficiency_trend" />
  );
  const all = UNSAFE_root.findAll(() => true) as unknown as Node[];
  const glyphs = all.filter(
    (n) => n.type.displayName === 'MaterialCommunityIcons' && TRENDING.has(n.props.name as string)
  );
  const line = all.find((n) => (n.type as unknown) === CurveChart);
  return {
    glyph: glyphs[0]?.props as
      { name: string; color: string; accessibilityLabel?: string } | undefined,
    glyphCount: glyphs.length,
    line: line?.props.color as string,
  };
}

const mockTheme = { isDark: false };

const NOW = 1_700_000_000_000;

const COMPARISON_GLYPHS = new Set([
  'arrow-up',
  'arrow-down',
  'trending-up',
  'trending-down',
  'minus',
]);

function icons(root: ReturnType<typeof render>['UNSAFE_root']) {
  return (root.findAll(() => true) as unknown as Node[])
    .filter((n) => n.type.displayName === 'MaterialCommunityIcons')
    .map((n) => ({ name: n.props.name as string, color: n.props.color as string }));
}

function fills(root: ReturnType<typeof render>['UNSAFE_root']): string[] {
  return (root.findAll(() => true) as unknown as Node[])
    .flatMap((n) => [n.props.style].flat(Infinity))
    .map((style) => (style as { backgroundColor?: unknown } | null)?.backgroundColor)
    .filter((colour): colour is string => typeof colour === 'string');
}

function muscle(slug: string, weightedSets: number) {
  return {
    slug,
    primarySets: Math.floor(weightedSets),
    secondarySets: 0,
    weightedSets,
    totalReps: 0,
    volumeKg: 0,
    exerciseNames: [],
    shade: 1,
  };
}

function summary(weightedSets: number, startTs?: number): StrengthSummary {
  return {
    ...(startTs != null ? { startTs } : {}),
    muscleVolumes: [muscle('chest', weightedSets)],
    activityCount: 4,
    totalSets: Math.round(weightedSets),
    maxWeightedSets: weightedSets,
    shadeCeilings: [0, 0, 0, 0, 0],
    minBalanceWeightedSets: 4,
    balance: [],
  };
}

function strengthProgression(): Insight {
  const progression: StrengthProgressionRecord = {
    muscleSlug: 'chest',
    weeklyWeightedSets: [4, 4, 5, 5],
    recentAverage: 5,
    baselineAverage: 4,
    peakWeightedSets: 5,
    changePct: 25,
    trend: 'up',
    signalDelta: null,
  };
  const weekly = [0, 1, 2, 3].map((week) => summary(5, 1_699_000_000 + week * 604_800));
  const insight = generateStrengthInsights(summary(18), weekly, [progression], NOW, t).find(
    (candidate) => candidate.id === 'strength_progression-chest'
  );
  if (!insight) throw new Error('the fixture produced no progression insight');
  return insight;
}

async function comparisonOf(data: InsightSupportingData) {
  const { UNSAFE_root } = await render(
    <SupportingDataSection data={data} category="efficiency_trend" />
  );
  const glyph = icons(UNSAFE_root)
    .filter((icon) => COMPARISON_GLYPHS.has(icon.name))
    .at(-1);
  return { glyph, fills: fills(UNSAFE_root) };
}

const COMPARISON = {
  current: { label: 'Now', value: 5 },
  previous: { label: 'Then', value: 4 },
  change: { label: 'Change', value: '+25%' },
};

async function milestoneGlyph(insight: Insight) {
  const { UNSAFE_root } = await render(<FitnessMilestoneContent insight={insight} />);
  return icons(UNSAFE_root).find((icon) => COMPARISON_GLYPHS.has(icon.name));
}

function ftp(deltaWatts: number) {
  return { latestFtp: 240, previousFtp: 240 - deltaWatts, deltaWatts, sampleCount: 20 };
}

const ROW_GLYPHS = new Set(['check-circle', 'alert', 'alert-octagon', 'minus']);

async function row(context: DataPoint['context']) {
  const { UNSAFE_root } = await render(
    <DataPointRow dataPoint={{ label: 'Ramp', value: 7, unit: 'pts', context }} />
  );
  return icons(UNSAFE_root).filter((icon) => ROW_GLYPHS.has(icon.name));
}

const LINE = [
  { lat: 46.2, lng: 7.35 },
  { lat: 46.21, lng: 7.36 },
  { lat: 46.22, lng: 7.38 },
];

function sectionData(previewPoints?: { lat: number; lng: number }[]): InsightSupportingData {
  return {
    sections: [
      {
        sectionId: 'auto1',
        sectionName: 'Section 6',
        bestTime: 190,
        previewPoints,
      },
    ],
  };
}

type NodeSupportingDataSection = {
  type: { displayName?: string };
  props: { style?: unknown; children?: unknown; color?: unknown };
};

async function drawnSupportingDataSection(element: React.ReactElement): Promise<string[]> {
  const { UNSAFE_root } = await render(element);
  return (UNSAFE_root.findAll(() => true) as unknown as NodeSupportingDataSection[])
    .map((n) => StyleSheet.flatten(n.props.style as never) as { backgroundColor?: string } | null)
    .map((style) => style?.backgroundColor)
    .filter((colour): colour is string => typeof colour === 'string');
}

async function rowSupportingDataSection(context: DataPoint['context']): Promise<unknown[]> {
  const { UNSAFE_root } = await render(
    <DataPointRow dataPoint={{ label: 'Value', value: 1, context }} />
  );
  return (UNSAFE_root.findAll(() => true) as unknown as NodeSupportingDataSection[])
    .filter((n) => n.type.displayName === 'MaterialCommunityIcons')
    .map((n) => n.props.color);
}

function comparison(trend: SupportingTrend): Promise<string[]> {
  const data: InsightSupportingData = {
    comparisonData: {
      current: { label: 'Now', value: 2 },
      previous: { label: 'Then', value: 1 },
      change: { label: 'Change', value: '+100%' },
    },
    trend,
  };
  return drawnSupportingDataSection(
    <SupportingDataSection data={data} category="efficiency_trend" />
  );
}

afterAll(settleVariants);

describe('SupportingDataSection', () => {
  beforeAll(() => {
    useVariant('react-i18next', 0);
    useVariant('@/shared/app', 0);
    useVariant('@/shared/native/useSectionDetail', 0);
  });

  describe('ladderSparklineArrow', () => {
    beforeAll(() => {
      useVariant('@/shared/app', 0);
    });

    /**
     * Scenario: an efficiency trend whose heart rate times pace runs 820, 805,
     * 790, 781. The card is green and says the heart rate fell, and the sheet
     * under it drew a red falling arrow, a red percentage and a red line, because
     * the sheet compared the first and last points and called any fall bad. A
     * series that moved a tenth of a per cent drew an arrow too.
     *
     * Expected behaviour: the sheet draws the verdict the generator carried on its
     * glyph. A falling efficiency ratio is the positive rung, a move the generator
     * judged flat is neutral, and a series that carries no verdict is neutral. The
     * line draws what it measures, in the chart series colour, whatever the verdict.
     */

    beforeAll(async () => {
      await initialiseI18n('en-GB');
    });

    /**
     * The sparkline's glyph, if it drew one, and the colour of its line. The native
     * mocks forward no style props to the host view, so these are read off the
     * icon and the chart as the component handed them over.
     */

    describe('the sheet sparkline', () => {
      it('draws a falling heart rate at the matched pace as a fall on the neutral rung', async () => {
        const [efficiency] = generateEfficiencyTrendInsights([EFFICIENCY], 0, t);
        const { glyph, line } = await drawn(efficiency.supportingData!);

        expect(line).toBe(SERIES);
        expect(glyph?.color).toBe(verdictColor('neutral', false));
        expect(glyph?.name).toBe('trending-down');
      });

      it('carries the move, with no verdict, on the efficiency card', () => {
        const [efficiency] = generateEfficiencyTrendInsights([EFFICIENCY], 0, t);

        expect(efficiency.supportingData?.trend).toEqual({
          direction: 'down',
          verdict: 'moved',
        });
      });

      vaultIt(
        'draws a move the generator judged flat on the neutral rung, with no arrow',
        async () => {
          const { glyphCount, line } = await drawn({
            history: history([100, 100.05, 100.1]),
            trend: { direction: 'flat', verdict: 'flat' },
          });

          expect(line).toBe(SERIES);
          expect(glyphCount).toBe(0);
        }
      );

      vaultIt(
        'draws a series that carries no verdict on the neutral rung, with no arrow',
        async () => {
          const { glyphCount, line } = await drawn({ history: history([10, 12, 15]) });

          expect(line).toBe(SERIES);
          expect(glyphCount).toBe(0);
        }
      );

      it('draws a move with a direction and no judgement as its bare arrow on the neutral rung', async () => {
        const { glyph, line } = await drawn({
          history: history([10, 12, 15]),
          trend: { direction: 'up', verdict: 'moved' },
        });

        expect(line).toBe(SERIES);
        expect(glyph).toEqual(
          expect.objectContaining({ name: 'trending-up', color: verdictColor('neutral', false) })
        );
      });

      vaultIt('names the arrow for a screen reader without a verdict word', async () => {
        const [efficiency] = generateEfficiencyTrendInsights([EFFICIENCY], 0, t);
        const { glyph } = await drawn(efficiency.supportingData!);

        expect(glyph?.accessibilityLabel).not.toMatch(/improved|declined/);
      });
    });
  });

  describe('ladderVerdictMarks', () => {
    beforeAll(() => {
      useVariant('@/shared/app', 1);
    });

    /**
     * Scenario: the insight sheet's comparison, the milestone sheet and the data
     * rows each judged a verdict of their own, outside the ladder. A strength
     * progression up 25% drew a flat dash beside '+25%' because its change row
     * carried no 'good' context, the milestone sheet drew any change not marked
     * 'good' as a red fall, and a data row's verdict was an 8 px dot in colour
     * alone, with nothing for a reader who cannot tell the hues apart.
     *
     * Expected behaviour: every mark takes its rung and glyph from the move the
     * generator carried, through `verdictRung` and `verdictIcon`, and a data
     * row's verdict is a glyph of its own with the verdict named in its label.
     */

    /** Every icon a render drew, as the component handed it over. */

    /** Every background a render drew. */

    /** A chest progression from four sets a week to five: up 25%, a move with no polarity. */

    /** The comparison's change glyph, which is drawn after the sparkline's own arrow. */

    describe.each([false, true])('the sheet comparison, dark %s', (isDark) => {
      beforeEach(() => {
        mockTheme.isDark = isDark;
      });

      vaultIt('draws a strength rise of 25% as a bare up arrow on the neutral rung', async () => {
        const insight = strengthProgression();
        expect(insight.supportingData?.trend).toEqual({ direction: 'up', verdict: 'moved' });

        const { glyph } = await comparisonOf(insight.supportingData!);

        expect(glyph).toEqual({ name: 'trending-up', color: verdictColor('neutral', isDark) });
      });

      vaultIt.each([
        [{ direction: 'down', verdict: 'improved' }, 'trending-up', 'positive'],
        [{ direction: 'up', verdict: 'declined' }, 'trending-down', 'negative'],
        [{ direction: 'down', verdict: 'moved' }, 'trending-down', 'neutral'],
        [{ direction: 'flat', verdict: 'flat' }, 'minus', 'neutral'],
      ] as const)('draws the move %j as %s on the %s rung', async (trend, name, rung) => {
        const { glyph, fills: drawn } = await comparisonOf({ comparisonData: COMPARISON, trend });

        expect(glyph).toEqual({ name, color: verdictColor(rung, isDark) });
        if (rung !== 'neutral') expect(drawn).toContain(verdictFill(rung, isDark));
      });

      vaultIt(
        'draws a comparison with no judged move on the neutral rung whatever its context says',
        async () => {
          const { glyph, fills: drawn } = await comparisonOf({
            comparisonData: { ...COMPARISON, change: { ...COMPARISON.change, context: 'concern' } },
          });

          expect(glyph).toEqual({ name: 'minus', color: verdictColor('neutral', isDark) });
          expect(drawn).not.toContain(verdictFill('negative', isDark));
        }
      );
    });

    /** The change badge's glyph on the milestone sheet. */

    describe.each([false, true])('the milestone sheet, dark %s', (isDark) => {
      beforeEach(() => {
        mockTheme.isDark = isDark;
      });

      vaultIt.each([
        ['a rising', 10],
        ['a falling', -10],
      ])('draws %s eFTP with the glyph and rung of the move the card carries', async (_, delta) => {
        const [insight] = generateFitnessMilestoneInsights(ftp(delta), null, null, NOW, t);
        const trend = insight.supportingData!.trend!;

        expect(await milestoneGlyph(insight)).toEqual({
          name: verdictIcon(trend.verdict, trend.direction),
          color: verdictColor(verdictRung(trend.verdict), isDark),
        });
      });

      it('reads the judged move rather than the change row, so an improvement with no context is not a fall', async () => {
        const [rising] = generateFitnessMilestoneInsights(ftp(10), null, null, NOW, t);
        const dataPoints = rising.supportingData!.dataPoints!.map(
          ({ context: _, ...point }) => point
        );
        const insight = { ...rising, supportingData: { ...rising.supportingData, dataPoints } };

        expect(await milestoneGlyph(insight)).toEqual({
          name: 'trending-up',
          color: verdictColor('positive', isDark),
        });
      });

      vaultIt('draws a milestone with no judged move as a dash on the neutral rung', async () => {
        const [rising] = generateFitnessMilestoneInsights(ftp(10), null, null, NOW, t);
        const insight = {
          ...rising,
          supportingData: { ...rising.supportingData, trend: undefined },
        };

        expect(await milestoneGlyph(insight)).toEqual({
          name: 'minus',
          color: verdictColor('neutral', isDark),
        });
      });
    });

    describe.each([false, true])('a data row verdict, dark %s', (isDark) => {
      beforeEach(() => {
        mockTheme.isDark = isDark;
      });

      vaultIt.each([
        ['good', 'check-circle', 'positive'],
        ['warning', 'alert', 'caution'],
        ['concern', 'alert-octagon', 'negative'],
        ['neutral', 'minus', 'neutral'],
      ] as const)('draws %s as %s on the %s rung', async (context, name, rung) => {
        expect(await row(context)).toEqual([{ name, color: verdictColor(rung, isDark) }]);
      });

      vaultIt('gives good, warning and concern three different glyphs', async () => {
        const names: (string | undefined)[] = [];
        for (const context of ['good', 'warning', 'concern'] as const) {
          names.push((await row(context))[0]?.name);
        }

        expect(new Set(names).size).toBe(3);
      });

      vaultIt.each(['good', 'warning', 'concern', 'neutral'] as const)(
        'names the %s verdict in the row label',
        async (context) => {
          await render(
            <DataPointRow dataPoint={{ label: 'Ramp', value: 7, unit: 'pts', context }} />
          );

          expect(screen.getByLabelText(`Ramp, 7 pts, insights.verdict.${context}`)).toBeTruthy();
        }
      );

      vaultIt('draws no verdict glyph and names none for a value with no verdict', async () => {
        expect(await row(undefined)).toEqual([]);
        await render(<DataPointRow dataPoint={{ label: 'Ramp', value: 7 }} />);

        expect(screen.getByLabelText('Ramp, 7')).toBeTruthy();
      });
    });
  });
});

vaultDescribe('SupportingDataSection', () => {
  beforeAll(() => {
    useVariant('react-i18next', 1);
    useVariant('@/shared/app', 0);
    useVariant('@/shared/native/useSectionDetail', 1);
  });

  describe('sectionRowLabels', () => {
    beforeAll(() => {
      useVariant('@/shared/app', 0);
      useVariant('@/shared/native/useSectionDetail', 1);
      useVariant('react-i18next', 1);
    });

    /**
     * Scenario: an insight sheet lists sections as pressable rows, each one
     * accessibility element, so a screen reader hears its label in place of the
     * time, the count and the trend drawn inside it.
     *
     * Expected behaviour: each row's name for a screen reader carries the section
     * with its sport and every value the row draws, and nothing it does not draw.
     */

    beforeAll(() => initialiseI18n('en-GB'));

    beforeEach(() => changeLanguage('en-GB'));

    describe('the supporting data section rows', () => {
      function rows(sections: NonNullable<InsightSupportingData['sections']>) {
        render(<SupportingDataSection data={{ sections }} category="route" />);
        return screen.getAllByRole('button').map((row) => row.props.accessibilityLabel);
      }

      it('reads the section, its best time, its traversals and its trend word', () => {
        expect(
          rows([
            {
              sectionId: 'weir',
              sectionName: 'Weir Path',
              sportType: 'Run',
              bestTime: 300,
              traversalCount: 6,
              trend: 1,
            },
            { sectionId: 'kiln', sectionName: 'Kiln Rise', bestTime: 125, trend: -1 },
            { sectionId: 'moor', sectionName: 'Moor Gate', traversalCount: 2, trend: 0 },
          ])
        ).toEqual([
          'Weir Path (Run), 5:00, 6 traversals, improved',
          'Kiln Rise, 2:05, declined',
          'Moor Gate, 2 traversals, no change',
        ]);
      });

      it('speaks no trend word for a section with no trend', () => {
        expect(rows([{ sectionId: 'ford', sectionName: 'Ford Lane', bestTime: 61 }])).toEqual([
          'Ford Lane, 1:01',
        ]);
      });
    });

    describe('the stale PR sheet rows', () => {
      it('reads each chip with its sport and visits, and each link with what it opens', () => {
        const row = (sectionId: string, sectionName: string, traversalCount: number) =>
          ({
            sectionId,
            sectionName,
            bestTimeSecs: 372,
            traversalCount,
            daysSinceLast: 40,
            fitnessMetric: 'power',
            currentValue: 252,
            previousValue: 238,
            gainPercent: 5.9,
            unit: 'W',
            sportType: 'Ride',
            recentEfforts: [],
            bestActivityId: `${sectionId}-pr`,
            prDate: 1_700_000_000,
            fitnessHistory: [],
          }) as StalePrOpportunity;
        const [insight] = generateStalePRInsights(
          [row('weir', 'Weir Path', 9), row('kiln', 'Kiln Rise', 4)],
          i18n.t.bind(i18n) as unknown as TFunc,
          Date.UTC(2026, 9, 1)
        );

        render(<StalePRContent insight={insight} />);

        expect(screen.getAllByRole('button').map((b) => b.props.accessibilityLabel)).toEqual([
          'Weir Path (Ride), Ridden 9 times',
          'Kiln Rise (Ride), Ridden 4 times',
          'Open the section, Weir Path (Ride)',
          'Open the PR activity',
        ]);
      });
    });
  });

  describe('sectionPrPreview', () => {
    beforeAll(() => {
      useVariant('@/shared/app', 2);
      useVariant('@/shared/native/useSectionDetail', 0);
      useVariant('react-i18next', 2);
    });

    /**
     * Scenario: the PR card names a section and draws nothing of it, so an athlete
     * reading a record on "section 6" cannot tell which stretch of road that is
     * without leaving the card.
     *
     * Expected behaviour: the row draws the section's line beside the name when
     * the engine handed one over, and leaves the row as it was when it did not.
     */

    /** A short line, enough for a start and a finish marker. */

    describe('the PR card section row', () => {
      it('draws the section the record was set on', async () => {
        const { getByTestId } = await render(
          <SupportingDataSection data={sectionData(LINE)} category="route" />
        );
        expect(getByTestId('section-preview-auto1')).toBeTruthy();
      });

      it('draws nothing when the engine handed over no line', async () => {
        const { queryByTestId } = await render(
          <SupportingDataSection data={sectionData()} category="route" />
        );
        expect(queryByTestId('section-preview-auto1')).toBeNull();
      });

      it('draws nothing for a line too short to have two ends', async () => {
        const { queryByTestId } = await render(
          <SupportingDataSection data={sectionData([{ lat: 46.2, lng: 7.35 }])} category="route" />
        );
        expect(queryByTestId('section-preview-auto1')).toBeNull();
      });
    });
  });

  describe('supportingDataSection', () => {
    beforeAll(() => {
      useVariant('@/shared/app', 1);
      useVariant('@/shared/native/useSectionDetail', 0);
      useVariant('react-i18next', 0);
    });

    /**
     * Scenario: the sheet's data rows coloured a good, caution or concern value
     * from the raw success, warning and error tokens, and its comparison card
     * tinted a concern amber, so a sheet drew the same verdict in a different
     * colour from the card that opened it, in either theme.
     *
     * Expected behaviour: each verdict on the sheet is the ladder's rung for it, in
     * the theme the athlete is in, and the comparison is tinted from the move the
     * generator judged.
     */

    /** Every background an element drew, flattened. */

    /** The colours of every icon a data row drew. */

    describe.each([false, true])('the insight sheet verdicts, dark %s', (isDark) => {
      beforeEach(() => {
        mockTheme.isDark = isDark;
      });

      it.each([
        ['good', 'positive'],
        ['warning', 'caution'],
        ['concern', 'negative'],
      ] as const)('marks a %s value on the %s rung', async (context, rung) => {
        expect(await rowSupportingDataSection(context)).toContain(verdictColor(rung, isDark));
      });

      it.each([
        ['improved', 'positive'],
        ['declined', 'negative'],
      ] as const)('tints a comparison that %s on the %s rung', async (verdict, rung) => {
        expect(await comparison({ direction: 'up', verdict })).toContain(verdictFill(rung, isDark));
      });
    });
  });
});
