import { testRoutePath } from '../../../../__shared__/testRoute';
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import type { EfficiencyTrend, StalePrOpportunity } from 'veloqrs';
import { changeLanguage, i18n, initialiseI18n } from '@/i18n';
import type {
  TFunc,
  InsightCategory,
  SectionRankingScores,
  Insight as InsightMilestoneSheetFiguresOnce,
} from '@/features/insights/types';
import { generateStrengthInsights } from '@/features/insights/generators/strength';
import { generateHrvTrendInsight } from '@/features/insights/generators/hrvTrend';
import { generateEfficiencyTrendInsights } from '@/features/insights/generators/efficiencyTrend';
import {
  InsightDetailContent,
  CONTENT_BY_CATEGORY,
} from '@/features/insights/components/content/InsightDetailContent';
import { InsightDetailSheet } from '@/features/insights/components/InsightDetailSheet';
import type { StrengthSummary } from '@/features/strength/types';
import { datedSeries } from '@/__tests__/__shared__/datedSeries';
import type { TextStyle, ViewStyle } from 'react-native';
import { generateSectionPRInsights } from '@/features/insights/generators/sectionPR';
import { generatePeriodComparisonInsights } from '@/features/insights/generators/periodComparison';
import { generateFitnessMilestoneInsights } from '@/features/insights/generators/fitnessMilestone';
import { generateStalePRInsights } from '@/features/insights/generators/stalePr';
import { navigateTo } from '@/shared/app/navigation';
import { typography } from '@/theme';
import type { Insight } from '@/types';
import { SectionPRContent } from '@/features/insights/components/content/SectionPRContent';
import { SectionTrendContent } from '@/features/insights/components/content/SectionTrendContent';
import { RouteInsightContent } from '@/features/insights/components/content/RouteInsightContent';
import { StalePRContent } from '@/features/insights/components/content/StalePRContent';
import { HrvTrendContent } from '@/features/insights/components/content/HrvTrendContent';
import { PeriodComparisonContent } from '@/features/insights/components/content/PeriodComparisonContent';
import { FitnessMilestoneContent } from '@/features/insights/components/content/FitnessMilestoneContent';
import { EfficiencyTrendContent } from '@/features/insights/components/content/EfficiencyTrendContent';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub'));

jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));

jest.mock('@/shared/app/navigation', () => ({ navigateTo: jest.fn() }));

jest.mock('@/shared/native/useSectionDetail', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/useSectionDetail', [
    () => jest.requireActual('@/shared/native/useSectionDetail'),
    () => ({
      useSectionDetail: () => ({ section: null }),
    }),
    () => ({
      useSectionDetail: (id: string | null) => ({
        section: id ? { id, sportTypes: ['Run'], activityPortions: [] } : null,
      }),
    }),
  ])
);

jest.mock('@/features/routes', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/routes', [
    () => jest.requireActual('@/features/routes'),
    () => ({
      useSectionSheetReads: () => ({
        records: [],
        bests: { forward: null, reverse: null, forwardIsPr: false, reverseIsPr: false },
        isLoading: false,
      }),
    }),
  ])
);

jest.mock('@/features/insights/components/content/InsightDetailContent', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/insights/components/content/InsightDetailContent',
    [
      () => jest.requireActual('@/features/insights/components/content/InsightDetailContent'),
      () => ({
        InsightDetailContent: () => null,
      }),
    ],
    1
  )
);

jest.mock('@/features/insights/components/content/SectionPRContent', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/insights/components/content/SectionPRContent',
    [
      () => jest.requireActual('@/features/insights/components/content/SectionPRContent'),
      () => ({
        SectionPRContent: () => null,
      }),
    ],
    1
  )
);

jest.mock('@/features/routes/hooks/useSectionSheetReads', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/routes/hooks/useSectionSheetReads',
    [
      () => jest.requireActual('@/features/routes/hooks/useSectionSheetReads'),
      () => ({
        useSectionSheetReads: () => ({
          records: [],
          bests: { forward: null, reverse: null, forwardIsPr: false, reverseIsPr: false },
          isLoading: false,
        }),
      }),
    ],
    1
  )
);

const NOW = Date.UTC(2026, 8, 20);

const t = i18n.t.bind(i18n) as unknown as TFunc;

function strengthSummary(): StrengthSummary {
  const muscle = (slug: string, weightedSets: number) => ({
    slug,
    primarySets: weightedSets,
    secondarySets: 0,
    weightedSets,
    totalReps: 0,
    volumeKg: 0,
    exerciseNames: [],
    shade: 1,
  });
  return {
    muscleVolumes: [muscle('quadriceps', 12), muscle('hamstring', 5)],
    activityCount: 4,
    totalSets: 17,
    maxWeightedSets: 12,
    shadeCeilings: [0, 0, 0, 0, 0],
    minBalanceWeightedSets: 4,
    balance: [
      {
        id: 'quads_hamstrings',
        leftSlug: 'quadriceps',
        rightSlug: 'hamstring',
        leftWeightedSets: 12,
        rightWeightedSets: 5,
        dominantSlug: 'quadriceps',
        ratio: 2.4,
        status: 'watch',
      },
    ],
  };
}

const EFFICIENCY = {
  sectionId: 'river',
  sectionName: 'River Loop',
  direction: 0,
  effortCount: 9,
  hrChangeBpm: -4,
  hrChangeIntervalBpm: 2,
  effortsNeeded: 0,
  signalDelta: 1.2,
  points: [820, 805, 790, 781].map((hrAtReferencePace, i) => ({ hrAtReferencePace, date: i })),
} as unknown as EfficiencyTrend;

const tInsightSheetsShareOneHierarchy = (key: string, params?: Record<string, string | number>) =>
  params ? `${key} ${JSON.stringify(params)}` : key;

const NOWInsightSheetsShareOneHierarchy = 1_700_000_000_000;

const DAY = 86_400;

const efforts = [
  { value: 260, date: DAY, activityId: 'ride-1' },
  { value: 240, date: DAY * 2, activityId: 'ride-2' },
  { value: 250, date: DAY * 3, activityId: 'ride-3' },
];

const sectionPr = generateSectionPRInsights(
  [
    {
      sectionId: 'quarry',
      sectionName: 'Quarry Lane',
      bestTime: 240,
      daysAgo: 1,
      traversalCount: 4,
      bestActivityId: 'ride-2',
      recentEfforts: efforts,
    },
  ],
  NOWInsightSheetsShareOneHierarchy,
  tInsightSheetsShareOneHierarchy
)[0];

const stalePr = generateStalePRInsights(
  [
    {
      sectionId: 'quarry',
      sectionName: 'Quarry Lane',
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
      recentEfforts: efforts,
    } as StalePrOpportunity,
  ],
  tInsightSheetsShareOneHierarchy,
  NOWInsightSheetsShareOneHierarchy
)[0];

const hrvTrend = generateHrvTrendInsight(
  {
    label: 'trendingUp',
    avg: 52,
    latest: 55,
    dataPoints: 3,
    sparkline: [
      { value: 50, date: DAY },
      { value: 52, date: DAY * 2 },
      { value: 55, date: DAY * 3 },
    ],
  },
  NOWInsightSheetsShareOneHierarchy,
  tInsightSheetsShareOneHierarchy
)[0];

const efficiencyTrend = generateEfficiencyTrendInsights(
  [
    {
      sectionId: 'quarry',
      sectionName: 'Quarry Lane',
      sportType: 'Ride',
      points: [1, 2, 3, 4].map((day, index) => ({
        date: day * DAY,
        paceSecsPerKm: 240,
        avgHr: 150,
        hrAtReferencePace: 36000 - index * 100,
      })),
      hrChangeIntervalBpm: 2,
      effortsNeeded: 0,
      direction: 0,
      hrChangeBpm: -5,
      effortCount: 4,
    } as EfficiencyTrend,
  ],
  NOWInsightSheetsShareOneHierarchy,
  tInsightSheetsShareOneHierarchy
)[0];

const fitnessMilestone = generateFitnessMilestoneInsights(
  {
    previousFtp: 220,
    latestFtp: 250,
    deltaWatts: 30,
    previousDate: 1_700_000_000,
    latestDate: 1_700_000_000 + DAY * 2,
    sampleCount: 3,
    history: [1, 2, 3].map((day) => ({ value: 220 + day * 10, date: 1_700_000_000 + day * DAY })),
  },
  null,
  null,
  NOWInsightSheetsShareOneHierarchy,
  tInsightSheetsShareOneHierarchy
)[0];

const week = (totalTss: number) => ({ count: 2, totalDuration: 3600, totalDistance: 1, totalTss });

const periodComparison = generatePeriodComparisonInsights(
  week(400),
  week(300),
  week(200),
  [
    { start: DAY, stats: week(100), partial: false },
    { start: DAY * 8, stats: week(200), partial: false },
    { start: DAY * 15, stats: week(300), partial: false },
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
  NOWInsightSheetsShareOneHierarchy,
  tInsightSheetsShareOneHierarchy
)[0];

const sectionTrend = {
  id: 'section_trend-summary',
  category: 'section_trend',
  priority: 1,
  title: 'One faster',
  icon: 'trending-up',
  iconTone: 'info',
  timestamp: 0,
  isNew: false,
  supportingData: {
    sections: [
      {
        sectionId: 'quarry',
        sectionName: 'Quarry Lane',
        bestTime: 300,
        sportType: 'Run',
        trend: 1,
      },
    ],
  },
} as Insight;

const routeInsight = {
  id: 'route-summary',
  category: 'route',
  priority: 1,
  title: 'Loop',
  line: 'Loop',
  icon: 'map-marker-path',
  iconTone: 'info',
  timestamp: 0,
  isNew: false,
  supportingData: {
    routes: [
      {
        rowKey: 'loop-Ride',
        routeId: 'loop',
        routeName: 'Mill Loop',
        sportType: 'Ride',
        isRecentRecord: false,
        trend: 1,
        bestTime: 900,
        daysSinceLast: 2,
        attemptCount: 5,
        navigationTarget: '/route/loop',
      },
    ],
  },
} as Insight;

type Node = { props: { style?: unknown } };

function flat<T extends object>(node: Node): T {
  return Object.assign({}, ...([node.props.style].flat(Infinity).filter(Boolean) as T[]));
}

function texts(root: ReturnType<typeof render>['UNSAFE_root']) {
  return (root.findAll((n) => (n.type as unknown) === 'Text') as unknown as Node[])
    .filter((n) => n.props.style != null)
    .map((n) => ({ node: n, style: flat<TextStyle>(n) }));
}

const CATEGORIES: InsightCategory[] = [
  'section_pr',
  'section_trend',
  'route',
  'stale_pr',
  'fitness_milestone',
  'period_comparison',
  'strength_progression',
  'strength_balance',
  'hrv_trend',
  'efficiency_trend',
  'section_changed',
];

const ranking = (extra: Partial<SectionRankingScores> = {}): SectionRankingScores => ({
  relevance: 0.91,
  recency: 0.8,
  improvement: 0.57,
  anomaly: 0.25,
  engagement: 0.3,
  improvementChange: 0.14,
  improvementBasis: 0,
  ...extra,
});

function insight(overrides: Partial<Insight> = {}, scores?: SectionRankingScores): Insight {
  return {
    id: 'i1',
    category: 'section_changed',
    priority: 1,
    title: 'Climb',
    icon: 'history',
    iconTone: 'info',
    timestamp: 0,
    isNew: false,
    meta: { sectionId: 's1', ...(scores ? { ranking: scores } : {}) },
    ...overrides,
  } as Insight;
}

async function sheet(i: Insight) {
  const view = await render(<InsightDetailSheet insight={i} onClose={() => undefined} />);
  const toggle = view.queryByTestId('methodology-toggle');
  if (toggle) await fireEvent.press(toggle);
  return view;
}

const prInsight = {
  id: 'section_pr-hill_run',
  category: 'section_pr',
  priority: 1,
  title: 'New PR on Quarry Hill',
  line: 'New PR on Quarry Hill',
  icon: 'trophy-outline',
  iconTone: 'record',
  timestamp: 0,
  isNew: false,
  navigationTarget: '/section/hill',
} as Insight;

const trendInsight = {
  id: 'section_trend-summary',
  category: 'section_trend',
  priority: 1,
  title: '1 faster, 1 slower',
  icon: 'trending-up',
  iconTone: 'info',
  timestamp: 0,
  isNew: false,
  supportingData: {
    sections: [
      { sectionId: 'hill', sectionName: 'Quarry Hill', bestTime: 300, sportType: 'Run', trend: 1 },
      { sectionId: 'flat', sectionName: 'River Flat', bestTime: 500, sportType: 'Run', trend: -1 },
    ],
  },
} as Insight;

const NOWInsightDetailSheet = 1_700_400_000_000;

const PREVIOUS_DAY = 1_700_006_400;

const tInsightDetailSheet: TFunc = (key, params) =>
  (params ? i18n.t(key as never, params) : i18n.t(key as never)) as string;

function textOf(node: unknown): string[] {
  if (node == null) return [];
  if (typeof node === 'string') return [node];
  if (Array.isArray(node)) return node.flatMap(textOf);
  const { children } = node as { children?: unknown[] };
  return (children ?? []).flatMap(textOf);
}

async function sheetText(insight: InsightMilestoneSheetFiguresOnce): Promise<string> {
  const view = await render(<InsightDetailSheet insight={insight} onClose={() => undefined} />);
  return textOf(view.toJSON()).join(' ');
}

function count(text: string, figure: RegExp): number {
  return text.match(new RegExp(figure.source, 'g'))?.length ?? 0;
}

function eftpMilestone(withHistory: boolean): InsightMilestoneSheetFiguresOnce {
  const [insight] = generateFitnessMilestoneInsights(
    {
      previousFtp: 233,
      latestFtp: 261,
      deltaWatts: 28,
      previousDate: PREVIOUS_DAY,
      latestDate: PREVIOUS_DAY + DAY * 2,
      sampleCount: 3,
      history: withHistory
        ? [0, 1, 2].map((day) => ({ value: 233 + day * 14, date: PREVIOUS_DAY + day * DAY }))
        : [],
    },
    null,
    null,
    NOWInsightDetailSheet,
    tInsightDetailSheet
  );
  if (!insight) throw new Error('no milestone');
  return insight;
}

function runMilestone(): InsightMilestoneSheetFiguresOnce {
  const [insight] = generateFitnessMilestoneInsights(
    null,
    {
      latestPace: 3.9,
      previousPace: 3.7,
      gainPercent: 5.4,
      deltaSeconds: 13.9,
      latestPaceMetricText: '4:16',
      latestPaceImperialText: '6:53',
      previousPaceMetricText: '4:30',
      previousPaceImperialText: '7:15',
      latestDate: PREVIOUS_DAY + DAY * 2,
      previousDate: PREVIOUS_DAY,
      sampleCount: 3,
      glyph: '↑',
      history: [],
    },
    null,
    NOWInsightDetailSheet,
    tInsightDetailSheet
  );
  if (!insight) throw new Error('no milestone');
  return insight;
}

afterAll(settleVariants);

describe('InsightDetailContent', () => {
  beforeAll(() => {
    useVariant('@/shared/native/useSectionDetail', 0);
    useVariant('@/features/routes', 0);
    useVariant('@/features/insights/components/content/InsightDetailContent', 0);
    useVariant('@/features/insights/components/content/SectionPRContent', 0);
    useVariant('@/features/routes/hooks/useSectionSheetReads', 0);
  });

  describe('insightDetailContent', () => {
    beforeAll(() => {
      useVariant('@/shared/native/useSectionDetail', 0);
      useVariant('@/features/routes', 0);
    });

    /**
     * Scenario: app language de-DE. The strength balance card found its ratio by
     * matching the label 'Ratio', the HRV sheet found its average and latest by
     * looking for 'avg' and 'latest' in the labels, and the efficiency sheet found
     * its effort count by 'effort'. In German the labels are 'Verhältnis',
     * '7-Tage-Durchschnitt', 'Neueste HRV' and 'Versuche', so all four vanished.
     *
     * Expected behaviour: each value is found by what it is, whatever the label
     * reads in the athlete's language.
     */

    /** The app's own `t`, in whatever language the test switched to. */

    describe.each(['de-DE', 'it', 'ja', 'en-AU'] as const)('insight values in %s', (locale) => {
      beforeAll(async () => {
        await initialiseI18n('en-AU');
      });

      beforeEach(async () => {
        await changeLanguage(locale);
      });

      afterAll(async () => {
        await changeLanguage('en-AU');
      });

      it('shows the strength balance ratio in the card caption', () => {
        const balance = generateStrengthInsights(
          strengthSummary(),
          [strengthSummary()],
          [],
          NOW,
          t
        ).find((i) => i.category === 'strength_balance');
        if (!balance) throw new Error('no balance card');

        // The decimal is the language's own: a comma in German and Italian.
        const decimal = locale === 'de-DE' || locale === 'it' ? ',' : '.';
        expect(balance.subtitle?.endsWith(` 2${decimal}4x`)).toBe(true);
      });

      it('shows the latest HRV and the average on the HRV sheet', async () => {
        const [hrv] = generateHrvTrendInsight(
          {
            label: 'trendingDown',
            avg: 62,
            latest: 58,
            dataPoints: 7,
            sparkline: datedSeries([64, 63, 63, 62, 61, 60, 58]),
          },
          NOW,
          t
        );
        const { getByTestId, toJSON } = await render(<InsightDetailContent insight={hrv} />);

        expect(getByTestId('insight-hero-value')).toHaveTextContent(/^58/);
        expect(JSON.stringify(toJSON())).toContain('62');
      });

      it('shows the effort count on the efficiency sheet', async () => {
        const [efficiency] = generateEfficiencyTrendInsights([EFFICIENCY], NOW, t);
        const { getAllByText, getByTestId } = await render(
          <InsightDetailSheet insight={efficiency} onClose={() => undefined} />
        );

        // The efforts row sits under the sheet's "How was this calculated?".
        await fireEvent.press(getByTestId('methodology-toggle'));
        expect(getAllByText('9')).toHaveLength(1);
      });
    });
  });

  describe('insightSheetsShareOneHierarchy', () => {
    beforeAll(() => {
      useVariant('@/shared/native/useSectionDetail', 1);
      useVariant('@/features/routes', 1);
    });

    /**
     * Scenario: every insight sheet assembled itself. The context block was drawn
     * four ways, raised like a control on one kind and a bare caption on another;
     * the leading figure sat at a different size on each kind or was missing; and
     * the efficiency sheet reached its one section through four separate controls.
     *
     * Expected behaviour: every context block is the one flat card, every kind
     * whose payload carries a leading figure draws it once in the headline number
     * role and draws no other figure at that rank, and a sheet offers one control
     * per destination.
     */

    /** Every text a render drew, with its flattened style. */

    beforeAll(() => initialiseI18n('en-GB'));

    beforeEach(() => jest.mocked(navigateTo).mockClear());

    describe('an insight sheet', () => {
      vaultIt.each([
        ['section_trend', sectionTrend],
        ['stale_pr', stalePr],
        ['fitness_milestone', fitnessMilestone],
        ['efficiency_trend', efficiencyTrend],
        ['route', routeInsight],
      ] as const)('draws the %s context on the sheet ground, in no card', (_kind, insight) => {
        render(<InsightDetailContent insight={insight} />);

        const blocks = screen.getAllByTestId('sheet-context');
        expect(blocks).toHaveLength(1);
        const ground = flat<ViewStyle>(blocks[0] as unknown as Node);
        expect(ground.backgroundColor).toBeUndefined();
        expect(ground.borderRadius).toBeUndefined();
        expect(ground.elevation).toBeUndefined();
        expect(ground.shadowOpacity).toBeUndefined();
        expect(ground.borderWidth).toBeUndefined();
      });

      it.each([
        ['section_pr', sectionPr, '4:00'],
        ['stale_pr', stalePr, '260'],
        ['hrv_trend', hrvTrend, '55'],
        ['efficiency_trend', efficiencyTrend, '-5'],
        ['fitness_milestone', fitnessMilestone, '250'],
        ['period_comparison', periodComparison, '400'],
      ] as const)(
        'leads the %s sheet with one figure in the headline role',
        (_kind, insight, value) => {
          render(<InsightDetailContent insight={insight} />);

          const heroes = screen.getAllByTestId('insight-hero-value');
          expect(heroes).toHaveLength(1);
          const hero = heroes[0];
          expect(hero).toHaveTextContent(new RegExp(`^${value}`));
          const style = flat<TextStyle>(hero as unknown as Node);
          expect(style.fontSize).toBe(typography.headlineNumber.fontSize);
          expect(style.fontVariant).toContain('tabular-nums');
        }
      );

      vaultIt(
        'prints the section record delta once, in the hero support line, left aligned',
        () => {
          const withDelta = {
            ...sectionPr,
            supportingData: {
              ...sectionPr?.supportingData,
              sections: [
                {
                  ...sectionPr?.supportingData?.sections?.[0],
                  deltaSeconds: 13,
                  previousBestTime: 34,
                  previousBestDate: PREVIOUS_DAY / 86_400,
                },
              ],
            },
          } as Insight;
          const view = render(<InsightDetailContent insight={withDelta} />);

          const support = screen.getAllByTestId('insight-hero-support');
          expect(support).toHaveLength(1);
          expect(support[0]).toHaveTextContent(/−0:13 vs 0:34/);
          expect(textOf(view.toJSON()).join(' ').match(/0:13/g)).toHaveLength(1);
          const hero = flat<ViewStyle>(screen.getByTestId('insight-hero') as unknown as Node);
          expect(hero.alignItems).not.toBe('center');
        }
      );

      vaultIt('draws no other figure above the card title size beside the hero', () => {
        for (const insight of [sectionPr, hrvTrend, efficiencyTrend, fitnessMilestone]) {
          const view = render(<InsightDetailContent insight={insight} />);
          const hero = screen.queryByTestId('insight-hero-value') as unknown as Node | null;
          const sizes = texts(view.UNSAFE_root)
            .filter(({ node }) => node !== hero)
            .map(({ style }) => style.fontSize ?? 0)
            .filter((size) => size > typography.cardTitle.fontSize);
          expect({ category: insight.category, sizes }).toEqual({
            category: insight.category,
            sizes: [],
          });
          view.unmount();
        }
      });

      vaultIt('reaches the efficiency section through one control', async () => {
        render(<InsightDetailSheet insight={efficiencyTrend} onClose={() => undefined} />);
        await fireEvent.press(screen.getByTestId('methodology-toggle'));

        const reaching: string[] = [];
        for (const button of screen.getAllByRole('button')) {
          jest.mocked(navigateTo).mockClear();
          await fireEvent.press(button);
          const target = jest.mocked(navigateTo).mock.calls[0]?.[0];
          if (typeof target === 'string' && target.startsWith('/section/quarry')) {
            reaching.push(String(button.props.accessibilityLabel ?? button.props.testID));
          }
        }

        expect(reaching).toHaveLength(1);
      });

      it('keeps View in detail when it opens a screen the data link does not', async () => {
        const insight = { ...hrvTrend, navigationTarget: testRoutePath('/wellness') } as Insight;
        render(<InsightDetailSheet insight={insight} onClose={() => undefined} />);

        await fireEvent.press(screen.getByRole('button', { name: 'View in detail' }));

        expect(navigateTo).toHaveBeenCalledWith('/wellness');
      });
    });

    /** Every category the union declares, so a new one without a mapping fails here. */

    vaultDescribe('insightDetailDispatch', () => {
      // Scenario: the detail sheet dispatched on category `section_pr` and then split
      // inside that case on whether the id began `section_pr-`. The trend generator
      // emits category `section_trend`, which had no case, so every "getting faster"
      // card fell through to the flat supporting-data list and `SectionTrendContent`
      // was unreachable.
      //
      // Expected behaviour: the dispatch is keyed on category alone, and every
      // category the generators emit names the component built for it.

      describe('insight detail dispatch', () => {
        it('sends a section trend to the component built for it', () => {
          expect(CONTENT_BY_CATEGORY.section_trend).toBe(SectionTrendContent);
        });

        it('sends a section PR to the PR component', () => {
          expect(CONTENT_BY_CATEGORY.section_pr).toBe(SectionPRContent);
        });

        it('names a component for the other dedicated categories', () => {
          expect(CONTENT_BY_CATEGORY.stale_pr).toBe(StalePRContent);
          expect(CONTENT_BY_CATEGORY.hrv_trend).toBe(HrvTrendContent);
          expect(CONTENT_BY_CATEGORY.period_comparison).toBe(PeriodComparisonContent);
          expect(CONTENT_BY_CATEGORY.fitness_milestone).toBe(FitnessMilestoneContent);
          expect(CONTENT_BY_CATEGORY.efficiency_trend).toBe(EfficiencyTrendContent);
          expect(CONTENT_BY_CATEGORY.route).toBe(RouteInsightContent);
        });

        it('covers every category, so a new one cannot fall through unnoticed', () => {
          for (const category of CATEGORIES) {
            expect(CONTENT_BY_CATEGORY[category]).toBeDefined();
          }
          expect(Object.keys(CONTENT_BY_CATEGORY).sort()).toEqual([...CATEGORIES].sort());
        });
      });
    });
  });
});

describe('InsightDetailSheet', () => {
  beforeAll(() => {
    useVariant('@/shared/native/useSectionDetail', 2);
    useVariant('@/features/routes', 0);
    useVariant('@/features/insights/components/content/InsightDetailContent', 1);
    useVariant('@/features/insights/components/content/SectionPRContent', 1);
    useVariant('@/features/routes/hooks/useSectionSheetReads', 1);
  });

  describe('InsightDetailSheet', () => {
    beforeAll(() => {
      useVariant('@/features/insights/components/content/InsightDetailContent', 1);
      useVariant('@/features/insights/components/content/SectionPRContent', 1);
      useVariant('@/shared/native/useSectionDetail', 2);
      useVariant('@/features/routes/hooks/useSectionSheetReads', 1);
    });

    /**
     * Scenario: an insight card was chosen by the engine's ranking. A section trend
     * card listed five percentages among the athlete's own measurements, and a card
     * that carries a ranking but no methodology text, such as a section change, had
     * no explanation at all because the sheet's content gates skipped it.
     *
     * Expected behaviour: the sheet shows one "why this card was chosen" group
     * whenever the insight carries a ranking, whatever its category and whether or
     * not it has other methodology text. The group never shows the composite
     * relevance, shows the change as a signed percentage and the other factors as
     * scores on a 0 to 1 scale, and an insight without a ranking shows no group.
     */

    /** The sheet with "How was this calculated?" open, where the group sits. */

    describe('the ranking factors group on an insight sheet', () => {
      beforeAll(() => initialiseI18n('en-GB'));
      beforeEach(() => changeLanguage('en-GB'));

      vaultIt('shows on a ranking-only insight with no methodology text', async () => {
        await sheet(insight({}, ranking()));
        expect(screen.getAllByTestId('ranking-factors')).toHaveLength(1);
        expect(screen.getByText('Card ranking')).toBeTruthy();
      });

      vaultIt('shows once on a trend insight that has methodology text', async () => {
        await sheet(
          insight(
            {
              category: 'section_trend',
              methodology: { description: 'Tracks median performance.' },
            },
            ranking()
          )
        );
        expect(screen.getAllByTestId('ranking-factors')).toHaveLength(1);
        expect(screen.getByText('Tracks median performance.')).toBeTruthy();
      });

      vaultIt('shows on a non-trend insight with methodology text', async () => {
        await sheet(
          insight(
            { category: 'section_pr', methodology: { description: 'Compares times.' } },
            ranking()
          )
        );
        expect(screen.getAllByTestId('ranking-factors')).toHaveLength(1);
      });

      vaultIt('shows no group without a ranking', async () => {
        await sheet(insight({ category: 'section_pr', methodology: { description: 'Compares.' } }));
        expect(screen.queryByTestId('ranking-factors')).toBeNull();
      });

      vaultIt('shows nothing at all for a ranking-free insight with no methodology', async () => {
        await sheet(insight());
        expect(screen.queryByTestId('methodology-section')).toBeNull();
      });

      vaultIt('never shows the composite relevance', async () => {
        await sheet(insight({}, ranking()));
        expect(screen.queryByText(/relevance/i)).toBeNull();
        expect(screen.queryByText(/0\.91/)).toBeNull();
      });

      vaultIt('labels the three bounded factors as scores on a 0 to 1 scale', async () => {
        await sheet(insight({}, ranking()));
        expect(screen.getByTestId('ranking-factor-recency')).toHaveTextContent(/0\.80/);
        expect(screen.getByTestId('ranking-factor-anomaly')).toHaveTextContent(/0\.25/);
        expect(screen.getByTestId('ranking-factor-engagement')).toHaveTextContent(/0\.30/);
        expect(screen.getByTestId('ranking-factor-recency')).toHaveTextContent(/0 to 1/);
      });

      it.each([
        [0.14, '+14%'],
        [0, '0%'],
        [-0.14, '-14%'],
        [-1.5, '-150%'],
      ])('shows a change of %p as %s', async (change, text) => {
        await sheet(insight({}, ranking({ improvementChange: change })));
        expect(screen.getByTestId('ranking-factor-value-improvement')).toHaveTextContent(text, {
          exact: true,
        });
        expect(screen.getByTestId('ranking-factor-improvement')).not.toHaveTextContent(/0 to 1/);
      });

      vaultIt('states the comparison basis for each kind of change', async () => {
        await sheet(insight({}, ranking({ improvementBasis: 0 })));
        expect(screen.getByTestId('ranking-factor-improvement')).toHaveTextContent(
          /previous three/
        );
      });

      vaultIt('states the first-to-last basis', async () => {
        await sheet(insight({}, ranking({ improvementBasis: 1 })));
        expect(screen.getByTestId('ranking-factor-improvement')).toHaveTextContent(/first/);
      });

      it('says unavailable when the engine compared nothing', async () => {
        const { improvementChange: _c, improvementBasis: _b, ...bare } = ranking();
        await sheet(insight({}, bare));
        const row = screen.getByTestId('ranking-factor-improvement');
        expect(row).toHaveTextContent(/Not enough valid comparison data/);
        expect(row).not.toHaveTextContent('%');
      });

      vaultIt('draws in the athlete language under de-DE', async () => {
        await changeLanguage('de-DE');
        await sheet(insight({}, ranking()));
        const group = screen.getByTestId('ranking-factors');
        expect(group).not.toHaveTextContent(/Why this card/);
        expect(group).not.toHaveTextContent(/Higher scores/);
        expect(screen.getByTestId('ranking-factor-recency')).toHaveTextContent(/0,80/);
      });
    });

    /**
     * Scenario: a section PR sheet and a section trend sheet hid View in detail on
     * the claim that their content carried its own link to the section. Neither
     * did: the PR content has no link at all, and the trend rows' name became the
     * accordion toggle, so from either sheet the section screen was unreachable.
     *
     * Expected behaviour: the PR sheet's one control to its section, the data link
     * under How was this calculated, opens the section the record was set on, and
     * an expanded trend row opens its own section.
     */

    describe('a section insight sheet', () => {
      beforeAll(() => initialiseI18n('en-GB'));
      beforeEach(() => {
        changeLanguage('en-GB');
        jest.mocked(navigateTo).mockClear();
      });

      it('opens the PR section from the data link', async () => {
        await render(<InsightDetailSheet insight={prInsight} onClose={() => undefined} />);

        await fireEvent.press(screen.getByTestId('methodology-toggle'));
        await fireEvent.press(screen.getByTestId('insight-data-link'));

        expect(navigateTo).toHaveBeenCalledWith('/section/hill?origin=insights');
      });

      it('opens the section of the trend row that was expanded', async () => {
        await render(<SectionTrendContent insight={trendInsight} />);
        expect(screen.queryByTestId('section-trend-open-flat')).toBeNull();

        await fireEvent.press(screen.getByTestId('section-trend-toggle-flat'));
        await fireEvent.press(screen.getByTestId('section-trend-open-flat'));

        expect(navigateTo).toHaveBeenCalledTimes(1);
        expect(navigateTo).toHaveBeenCalledWith('/section/flat?origin=insights');
      });

      vaultIt('expands a trend row without leaving the sheet', async () => {
        await render(<SectionTrendContent insight={trendInsight} />);

        await fireEvent.press(screen.getByTestId('section-trend-toggle-hill'));

        expect(navigateTo).not.toHaveBeenCalled();
        expect(screen.getByTestId('section-trend-open-hill')).toBeTruthy();
      });

      vaultIt('exposes one button per trend row, named with what the row draws', () => {
        const insight = {
          ...trendInsight,
          supportingData: {
            sections: [
              {
                sectionId: 'hill',
                sectionName: 'Quarry Hill',
                bestTime: 300,
                sportType: 'Run',
                trend: 1,
                traversalCount: 7,
              },
              { sectionId: 'flat', sectionName: 'River Flat', bestTime: 500, trend: -1 },
              { sectionId: 'weir', sectionName: 'Weir Path', traversalCount: 3, trend: 0 },
            ],
          },
        } as Insight;
        render(<SectionTrendContent insight={insight} />);

        const rows = screen.getAllByRole('button');

        expect(rows.map((row) => row.props.accessibilityLabel)).toEqual([
          'Quarry Hill (Run), 5:00, 7 traversals, improved',
          'River Flat, 8:20, declined',
          'Weir Path, 3 traversals, no change',
        ]);
        expect(rows.map((row) => row.props.testID)).toEqual([
          'section-trend-toggle-hill',
          'section-trend-toggle-flat',
          'section-trend-toggle-weir',
        ]);
        expect(rows.every((row) => row.props.accessibilityState?.expanded === false)).toBe(true);
      });

      vaultIt('draws no trophy chip or record legend on the trend list', () => {
        const insight = {
          ...trendInsight,
          supportingData: {
            sections: [
              {
                sectionId: 'hill',
                sectionName: 'Quarry Hill',
                bestTime: 300,
                sportType: 'Run',
                trend: 1,
                traversalCount: 7,
              },
            ],
          },
        } as Insight;
        render(<SectionTrendContent insight={insight} />);

        expect(screen.UNSAFE_queryAllByProps({ name: 'trophy' })).toHaveLength(0);
        expect(screen.queryByText('Recent record')).toBeNull();
      });

      vaultIt('marks the toggled row as expanded', () => {
        render(<SectionTrendContent insight={trendInsight} />);

        fireEvent.press(screen.getByTestId('section-trend-toggle-hill'));

        expect(screen.getByTestId('section-trend-toggle-hill').props.accessibilityState).toEqual({
          expanded: true,
        });
      });
    });
  });

  describe('milestoneSheetFiguresOnce', () => {
    beforeAll(() => {
      useVariant('@/features/insights/components/content/InsightDetailContent', 0);
      useVariant('@/features/insights/components/content/SectionPRContent', 0);
      useVariant('@/shared/native/useSectionDetail', 0);
      useVariant('@/features/routes/hooks/useSectionSheetReads', 0);
    });

    /**
     * Scenario: a fitness milestone sheet printed its figures five times over: the
     * change in the title, the earlier and current values in the subtitle, the
     * current value in the hero, the change in a chip, both values on the timeline
     * and both again in the summary sentence.
     *
     * Expected behaviour: the sheet prints the current value once, in the hero, and
     * the change once, in the chip. The title, the subtitle and the summary carry
     * words. The earlier value, which nothing else on the sheet carries, is printed
     * once on the timeline beside its date.
     */

    beforeAll(() => initialiseI18n('en-GB'));

    describe('a fitness milestone sheet', () => {
      it.each([
        ['with its history', true],
        ['with only the two values', false],
      ])('prints the current eFTP once and its change once, %s', async (_, withHistory) => {
        const insight = eftpMilestone(withHistory);
        const text = await sheetText(insight);

        expect(count(text, /\b261\b/)).toBe(1);
        expect(count(text, /\+28\b/)).toBe(1);
        expect(count(text, /\b28\b/)).toBe(1);
        expect(count(text, /\b233\b/)).toBeLessThanOrEqual(1);
      });

      it('carries words and no figure in its title and subtitle', () => {
        for (const insight of [eftpMilestone(true), runMilestone()]) {
          expect(insight.title).not.toMatch(/\d/);
          expect(insight.subtitle ?? '').not.toMatch(/\d/);
          expect(insight.title.trim()).not.toBe('');
        }
      });

      it('prints the current pace once and its change once, as the chip percentage', async () => {
        const insight = runMilestone();
        const text = await sheetText(insight);

        expect(count(text, /4:16/)).toBe(1);
        expect(count(text, /\+5\s?%/)).toBe(1);
        expect(count(text, /\b14\s?s\b/)).toBe(0);
        expect(count(text, /4:30/)).toBe(1);
      });

      it('keeps the figures on the row sentence the list draws', () => {
        expect(eftpMilestone(true).line).toMatch(/261/);
        expect(eftpMilestone(true).line).toMatch(/28/);
        expect(runMilestone().line).toMatch(/4:16/);
      });
    });
  });
});
