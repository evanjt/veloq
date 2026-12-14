import { AccessibilityInfo, Platform, type AccessibilityActionEvent } from 'react-native';
import { act, renderHook } from '@testing-library/react-native';
import * as Haptics from 'expo-haptics';
import { useChartGestures, type ChartGestureOptions } from '@/shared/charts/useChartGestures';
import { isSharedValue } from 'react-native-reanimated';
import {
  capturePans,
  dragPan,
  scrubPan,
  touchAndMove,
  touchAt,
} from '@/__tests__/__shared__/chartScrub';
import { SCRUB_SLOP } from '@/shared/charts/scrubPanDecision';
import { BACK_SWIPE_EDGE_WIDTH } from '@/shared/ui/backSwipeEdge';
import { pagerPanDecision } from '@/shared/ui/pagerPanDecision';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { INSIGHTS_CONFIG, maxAgeDaysFor } from '@/features/insights/lib/config';
import { confidenceScore, scoreInsight, rankingScore } from '@/features/insights/lib/rules';
import { generateEfficiencyTrendInsights } from '@/features/insights/generators/efficiencyTrend';
import { generateHrvTrendInsight } from '@/features/insights/generators/hrvTrend';
import { generatePeriodComparisonInsights } from '@/features/insights/generators/periodComparison';
import { generateSectionChangedInsights } from '@/features/insights/generators/sectionChanged';
import { generateFitnessMilestoneInsights } from '@/features/insights/generators/fitnessMilestone';
import { generateSectionPRInsights } from '@/features/insights/generators/sectionPR';
import { generateSectionTrendInsights } from '@/features/insights/generators/sectionTrend';
import type { HrvTrend } from 'veloqrs';
import type { Insight, SectionRankingScores } from '@/features/insights/types';
import { datedSeries } from '@/__tests__/__shared__/datedSeries';
import { buildInsightsParams } from '@/features/insights/lib/insightsParams';

jest.mock('expo-haptics', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-haptics', [
    () => ({
      ...jest.requireActual('expo-haptics'),
      impactAsync: jest.fn(() => Promise.resolve()),
      selectionAsync: jest.fn(() => Promise.resolve()),
    }),
    () => ({
      ...jest.requireActual('expo-haptics'),
      impactAsync: jest.fn(() => Promise.resolve()),
    }),
    () => jest.requireActual('expo-haptics'),
  ])
);

jest.mock('react-native-reanimated', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-native-reanimated', [
    () => jest.requireActual('react-native-reanimated'),
    () => {
      const actual = jest.requireActual('react-native-reanimated');
      const recorded =
        (name: string) =>
        (...args: unknown[]) => {
          handedToUi.push([name, args[0]]);
          if (name === 'useAnimatedReaction') handedToUi.push([`${name} react`, args[1]]);
          return actual[name](...args);
        };
      return {
        ...actual,
        useDerivedValue: recorded('useDerivedValue'),
        useAnimatedReaction: recorded('useAnimatedReaction'),
        useAnimatedStyle: recorded('useAnimatedStyle'),
      };
    },
  ])
);

jest.mock('@/features/routes/stores/RouteSettingsStore', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/routes/stores/RouteSettingsStore',
    [
      () => jest.requireActual('@/features/routes/stores/RouteSettingsStore'),
      () => ({
        isRouteMatchingEnabled: jest.fn(() => false),
      }),
    ],
    1
  )
);

interface Day {
  x: number;
  day: string;
}

const days = (n: number): Day[] =>
  Array.from({ length: n }, (_, i) => ({ x: i, day: `day ${i + 1}` }));

function renderChart(options: Partial<ChartGestureOptions<Day>> & { data: Day[] }) {
  return renderHook(() =>
    useChartGestures<Day>({
      accessibilityLabel: 'Kiln heat',
      describePoint: (point) => point.day,
      ...options,
    })
  );
}

type Result = ReturnType<typeof renderChart>['result'];

async function act_(result: Result, actionName: string, times = 1) {
  for (let i = 0; i < times; i++) {
    await act(async () => {
      result.current.accessibilityProps.onAccessibilityAction?.({
        nativeEvent: { actionName },
      } as AccessibilityActionEvent);
    });
  }
}

const handedToUi: [string, unknown][] = [];

interface DatedPoint {
  date: Date;
  value: number;
}

const POINTS: DatedPoint[] = Array.from({ length: 6 }, (_, i) => ({
  date: new Date(Date.UTC(2031, 2, i + 1)),
  value: 40 + i,
}));

const COPYABLE_BUILT_INS = [Map, Set, RegExp, Error, ArrayBuffer];

function uncopyable(value: unknown, path: string, seen = new Set<unknown>()): string[] {
  if (value === null || typeof value !== 'object') {
    if (typeof value !== 'function') return [];
    const closure = (value as { __closure?: unknown }).__closure;
    return closure === undefined ? [] : uncopyable(closure, `${path}.__closure`, seen);
  }
  if (seen.has(value)) return [];
  seen.add(value);
  if (isSharedValue(value)) return [];
  if (ArrayBuffer.isView(value) || COPYABLE_BUILT_INS.some((type) => value instanceof type)) {
    return [];
  }
  const proto = Object.getPrototypeOf(value);
  if (!Array.isArray(value) && proto !== Object.prototype && proto !== null) {
    return [`${path} is a ${proto?.constructor?.name ?? 'class instance'}`];
  }
  return Object.entries(value).flatMap(([key, child]) => uncopyable(child, `${path}.${key}`, seen));
}

const DAYS = Array.from({ length: 10 }, (_, i) => ({ x: i, day: `day ${i + 1}` }));

const travel = SCRUB_SLOP + 2;

async function renderChartChartScrubActivation() {
  const built = capturePans();
  const onSelect = jest.fn();
  const onInteractionChange = jest.fn();
  const { result } = await renderHook(() =>
    useChartGestures({ data: DAYS, accessibilityLabel: 'Kiln heat', onSelect, onInteractionChange })
  );
  await act(async () => {
    result.current.syncXCoords(DAYS, (d) => d.x * 10);
  });
  return { pan: scrubPan(built), onSelect, onInteractionChange };
}

function start(pan: ReturnType<typeof scrubPan>, x: number) {
  return act(async () => {
    (pan as unknown as { handlers: { onStart: (e: { x: number }) => void } }).handlers.onStart({
      x,
    });
  });
}

async function renderDragChart(haptics?: boolean) {
  const built = capturePans();
  await renderHook(() =>
    useChartGestures({
      data: DAYS,
      accessibilityLabel: 'Kiln heat',
      scrubActivation: 'drag',
      haptics,
    })
  );
  return dragPan(built);
}

const NOW = 1_700_000_000_000;

const t = (key: string) => key;

const THIN_HRV = {
  label: 'trendingUp',
  avg: 62,
  latest: 62,
  dataPoints: 2,
  sparkline: datedSeries([60, 62]),
} as HrvTrend;

function everyInsight(): Insight[] {
  return [
    ...generateEfficiencyTrendInsights(
      [
        {
          sectionId: 's1',
          sectionName: 'Climb',
          direction: 0,
          effortCount: 4,
          hrChangeBpm: -6,
          hrChangeIntervalBpm: 2,
          effortsNeeded: 0,
          points: [],
        } as never,
      ],
      NOW,
      t
    ),
    ...generateHrvTrendInsight(THIN_HRV, NOW, t),
    ...generatePeriodComparisonInsights(
      { count: 6, totalDuration: 21_600, totalDistance: 120_000, totalTss: 400 },
      { count: 3, totalDuration: 9_000, totalDistance: 50_000, totalTss: 160 },
      null,
      undefined,
      {
        metric: 'tss',
        current: 400,
        previous: 160,
        ratio: 400 / 160 - 1,
        comparedStart: 0,
        direction: 'up',
        verdict: 'moved',
      },
      null,
      NOW,
      t
    ),
    ...generateSectionChangedInsights(
      [{ sectionId: 's2', sectionName: 'Bridge', kind: 'recut', at: NOW - 1000 }],
      NOW,
      t
    ),
    ...generateSectionPRInsights(
      [{ sectionId: 's3', sectionName: 'Sprint', bestTime: 90, daysAgo: 2, traversalCount: 4 }],
      NOW,
      t
    ),
    ...generateSectionTrendInsights(
      [
        {
          sectionId: 's4',
          sectionName: 'Loop',
          trend: 1,
          medianRecentSecs: 120,
          bestTimeSecs: 110,
          traversalCount: 5,
          daysSinceLast: 3,
        },
      ],
      new Set<string>(),
      NOW,
      t
    ),
  ];
}

function periodComparison(count: number) {
  const insight = generatePeriodComparisonInsights(
    { count, totalDuration: 3600 * count, totalDistance: 20_000 * count, totalTss: 60 * count },
    { count, totalDuration: 1800 * count, totalDistance: 10_000 * count, totalTss: 30 * count },
    null,
    undefined,
    {
      metric: 'tss',
      current: 60 * count,
      previous: 30 * count,
      ratio: 1,
      comparedStart: 0,
      direction: 'up',
      verdict: 'moved',
    },
    null,
    NOW,
    t
  )[0];
  expect(insight).toBeDefined();
  return insight;
}

function sectionPr(traversalCount: number) {
  const insight = generateSectionPRInsights(
    [{ sectionId: 's9', sectionName: 'Sprint', bestTime: 90, daysAgo: 2, traversalCount }],
    NOW,
    t
  )[0];
  expect(insight).toBeDefined();
  return insight;
}

const { rankingWeight } = INSIGHTS_CONFIG.scoring;

function ranked(ranking?: SectionRankingScores): Insight {
  return {
    id: 'i',
    category: 'section_trend',
    priority: 2,
    title: 'Sunday Climb getting faster',
    icon: 'x',
    iconTone: 'neutral',
    timestamp: 0,
    isNew: false,
    confidence: 1,
    meta: { sectionId: 's1', ranking },
  } as Insight;
}

const flat = (v: number): SectionRankingScores => ({
  relevance: v,
  recency: v,
  improvement: v,
  anomaly: v,
  engagement: v,
});

afterAll(settleVariants);

describe('useChartGestures', () => {
  beforeAll(() => {
    useVariant('expo-haptics', 0);
    useVariant('react-native-reanimated', 0);
    useVariant('@/features/routes/stores/RouteSettingsStore', 0);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  describe('chartGestureStepping', () => {
    beforeAll(() => {
      useVariant('expo-haptics', 0);
      useVariant('react-native-reanimated', 0);
    });

    afterAll(() => {
      jest.restoreAllMocks();
    });

    /**
     * Scenario: a screen reader, switch or keyboard user meets a chart whose only
     * way to a day's values is a hold and a drag, which none of them can make.
     *
     * Expected behaviour: the scrub hook exposes one adjustable element that steps
     * the selection by one sample, or by a tenth of the series, clamped at both
     * ends, through the same selection a touch makes, with no haptic per step and
     * no scrub left open behind it.
     */

    beforeEach(() => jest.clearAllMocks());

    describe('stepping a chart from a screen reader or keyboard', () => {
      vaultIt('declares one adjustable element with the step and page actions', async () => {
        const { result } = await renderChart({ data: days(10) });
        const props = result.current.accessibilityProps;

        expect(props.accessible).toBe(true);
        expect(props.accessibilityRole).toBe('adjustable');
        expect(props.accessibilityActions?.map((a) => a.name)).toEqual(
          expect.arrayContaining(['increment', 'decrement', 'pageForward', 'pageBack'])
        );
        for (const action of props.accessibilityActions ?? []) {
          if (action.name.startsWith('page')) expect(action.label).toBeTruthy();
        }
      });

      it('steps forward by one sample from the selected index and clamps at the last', async () => {
        const onSelect = jest.fn();
        const { result } = await renderChart({ data: days(8), onSelect });

        await act_(result, 'increment');
        expect(onSelect).toHaveBeenLastCalledWith(expect.objectContaining({ day: 'day 1' }), 0);
        onSelect.mockClear();

        await act_(result, 'increment', 5);
        expect(onSelect).toHaveBeenCalledTimes(5);
        expect(onSelect.mock.calls.map(([, i]) => i)).toEqual([1, 2, 3, 4, 5]);
        expect(result.current.selectedPoint).toEqual({ x: 5, day: 'day 6' });
        expect(result.current.accessibilityProps.accessibilityValue).toEqual({ text: 'day 6' });

        onSelect.mockClear();
        await act_(result, 'increment', 5);
        expect(onSelect.mock.calls.map(([, i]) => i)).toEqual([6, 7]);
        expect(result.current.selectedPoint).toEqual({ x: 7, day: 'day 8' });
      });

      it('steps back by one sample and clamps at the first', async () => {
        const onSelect = jest.fn();
        const { result } = await renderChart({ data: days(5), onSelect });

        await act_(result, 'increment', 3);
        onSelect.mockClear();
        await act_(result, 'decrement', 4);

        expect(onSelect.mock.calls.map(([, i]) => i)).toEqual([1, 0]);
        expect(result.current.accessibilityProps.accessibilityValue).toEqual({ text: 'day 1' });
      });

      it('starts from the newest sample when stepping back from nothing selected', async () => {
        const onSelect = jest.fn();
        const { result } = await renderChart({ data: days(5), onSelect });

        await act_(result, 'decrement');

        expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ day: 'day 5' }), 4);
      });

      it('pages by a tenth of a long series and clamps at both ends', async () => {
        const onSelect = jest.fn();
        const { result } = await renderChart({ data: days(365), onSelect });

        await act_(result, 'increment');
        await act_(result, 'pageForward', 2);
        expect(onSelect.mock.calls.map(([, i]) => i)).toEqual([0, 37, 74]);

        await act_(result, 'pageForward', 20);
        expect(result.current.selectedPoint?.x).toBe(364);

        await act_(result, 'pageBack', 20);
        expect(result.current.selectedPoint?.x).toBe(0);
      });

      it('pages by one sample on a series shorter than ten', async () => {
        const onSelect = jest.fn();
        const { result } = await renderChart({ data: days(4), onSelect });

        await act_(result, 'increment');
        await act_(result, 'pageForward');

        expect(onSelect.mock.calls.map(([, i]) => i)).toEqual([0, 1]);
      });

      it('continues from a day pinned from outside the chart', async () => {
        const onSelect = jest.fn();
        const pinnedDay = { value: 6 };
        const { result } = await renderChart({
          data: days(10),
          onSelect,
          externalSelectedIdx: pinnedDay as never,
        });

        await act_(result, 'increment');

        expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ day: 'day 8' }), 7);
      });

      it('continues from where a sibling chart moved the selection since its own step', async () => {
        const onSelect = jest.fn();
        const shared = { value: -1 };
        const { result } = await renderChart({
          data: days(10),
          onSelect,
          sharedSelectedIdx: shared as never,
        });

        await act_(result, 'increment', 2);
        shared.value = 6;
        onSelect.mockClear();
        await act_(result, 'decrement');

        expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ day: 'day 6' }), 5);
      });

      vaultIt('fires no haptic on any step', async () => {
        const { result } = await renderChart({ data: days(8) });

        await act_(result, 'increment', 5);
        await act_(result, 'decrement', 2);
        await act_(result, 'pageForward');

        expect(Haptics.impactAsync).not.toHaveBeenCalled();
        expect(Haptics.selectionAsync).not.toHaveBeenCalled();
      });

      it('opens no scrub, so a scrolling screen stays scrollable', async () => {
        const onInteractionChange = jest.fn();
        const { result } = await renderChart({ data: days(8), onInteractionChange });

        await act_(result, 'increment', 3);

        expect(onInteractionChange).not.toHaveBeenCalled();
        expect(result.current.isActive).toBe(false);
      });

      it('writes the sibling charts’ shared index so their crosshairs follow', async () => {
        const shared = { value: -1 };
        const { result } = await renderChart({ data: days(8), sharedSelectedIdx: shared as never });

        await act_(result, 'increment', 3);

        expect(shared.value).toBe(2);
      });

      vaultIt(
        'carries the position as a range on Android and only the reading on iOS',
        async () => {
          const originalOS = Platform.OS;
          try {
            Platform.OS = 'android';
            const android = await renderChart({ data: days(8) });
            expect(android.result.current.accessibilityProps.accessibilityValue).toBeUndefined();
            await act_(android.result, 'increment', 3);
            expect(android.result.current.accessibilityProps.accessibilityValue).toEqual({
              min: 0,
              max: 7,
              now: 2,
              text: 'day 3',
            });

            Platform.OS = 'ios';
            const ios = await renderChart({ data: days(8) });
            await act_(ios.result, 'increment', 3);
            expect(ios.result.current.accessibilityProps.accessibilityValue).toEqual({
              text: 'day 3',
            });
          } finally {
            Platform.OS = originalOS;
          }
        }
      );

      vaultIt(
        'speaks the stepped reading on Android, where the delegate sends no event for a value with text',
        async () => {
          const originalOS = Platform.OS;
          const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
          try {
            Platform.OS = 'android';
            const android = await renderChart({ data: days(8) });
            await act_(android.result, 'increment', 2);
            await act_(android.result, 'decrement');
            expect(announce.mock.calls.map(([text]) => text)).toEqual(['day 1', 'day 2', 'day 1']);

            announce.mockClear();
            await act_(android.result, 'decrement', 3);
            // Already at the first sample, so the clamp changes nothing to speak.
            expect(announce).not.toHaveBeenCalled();

            Platform.OS = 'ios';
            const ios = await renderChart({ data: days(8) });
            announce.mockClear();
            await act_(ios.result, 'increment');
            expect(announce).not.toHaveBeenCalled();
          } finally {
            Platform.OS = originalOS;
            announce.mockRestore();
          }
        }
      );

      vaultIt('declares nothing for an empty chart or one whose scrub is off', async () => {
        const empty = await renderChart({ data: [] });
        const compact = await renderChart({ data: days(5), scrubEnabled: false });

        expect(empty.result.current.accessibilityProps).toEqual({});
        expect(compact.result.current.accessibilityProps).toEqual({});
      });
    });
  });

  describe('chartGestureWorkletCapture', () => {
    beforeAll(() => {
      useVariant('expo-haptics', 1);
      useVariant('react-native-reanimated', 1);
    });

    /**
     * Scenario: a worklet is copied to the UI runtime with everything it captured.
     * The worklets runtime copies primitives, arrays, plain objects, functions and
     * a few built-ins, and throws on anything else, such as a `Date`. The throw
     * happens on the JS thread as the chart mounts and kills a release build, so a
     * chart whose points carry a date crashes the screen it is on.
     *
     * Expected behaviour: every worklet the shared chart gestures hand to the UI
     * runtime captures only values it can copy, whatever the chart's points hold.
     */

    /** Paths under `value` the worklets runtime cannot copy, as it would walk them. */

    beforeEach(() => {
      handedToUi.length = 0;
    });

    afterEach(() => jest.restoreAllMocks());

    describe('chart gesture worklets', () => {
      it('capture nothing the UI runtime cannot copy when the points carry dates', async () => {
        const pans = capturePans();
        await renderHook(() =>
          useChartGestures({ data: POINTS, accessibilityLabel: 'Kiln heat', onSelect: jest.fn() })
        );

        const worklets: [string, unknown][] = [
          ...handedToUi,
          ...pans.flatMap((pan, i) =>
            Object.entries((pan as unknown as { handlers: Record<string, unknown> }).handlers)
              .filter(([, handler]) => typeof handler === 'function')
              .map(([name, handler]): [string, unknown] => [`pan ${i} ${name}`, handler])
          ),
        ];
        expect(worklets.some(([name]) => name === 'useDerivedValue')).toBe(true);

        const offenders = worklets.flatMap(([name, worklet]) => uncopyable(worklet, name));
        expect(offenders).toEqual([]);
      });
    });
  });

  describe('chartScrubActivation', () => {
    beforeAll(() => {
      useVariant('expo-haptics', 1);
      useVariant('react-native-reanimated', 0);
    });

    /**
     * Scenario: a chart scrub waited for a still hold before it moved, where a
     * scrubber should start on the first move.
     *
     * Expected behaviour: a horizontal move past the slop starts the scrub with no
     * wait and selects the point under the finger, before the tab pager around the
     * chart claims the same move. A vertical move fails the scrub so the page
     * scrolls, and a touch in the back-swipe strip is left to the system.
     */

    beforeEach(() => jest.clearAllMocks());

    afterEach(() => jest.restoreAllMocks());

    describe('chart scrub activation', () => {
      it('starts on the first horizontal move, with no hold, and selects the point under the finger', async () => {
        const { pan, onSelect, onInteractionChange } = await renderChartChartScrubActivation();

        const mgr = await touchAndMove(pan, touchAt(30), [touchAt(30, travel)]);
        expect(mgr.activate).toHaveBeenCalledTimes(1);
        expect(mgr.fail).not.toHaveBeenCalled();

        await start(pan, 30 + travel);
        expect(onSelect).toHaveBeenLastCalledWith(DAYS[4], 4);
        expect(onInteractionChange).toHaveBeenLastCalledWith(true);
        expect(Haptics.impactAsync).toHaveBeenCalledTimes(1);
      });

      vaultIt('starts a leftward scrub the same way', async () => {
        const { pan } = await renderChartChartScrubActivation();

        const mgr = await touchAndMove(pan, touchAt(60), [touchAt(60, -travel)]);
        expect(mgr.activate).toHaveBeenCalledTimes(1);
      });

      it('snaps to the latest layout when only an interior point moved', async () => {
        const built = capturePans();
        const onSelect = jest.fn();
        const three = [{ x: 0 }, { x: 10 }, { x: 100 }];
        const { result } = await renderHook(() =>
          useChartGestures({ data: three, accessibilityLabel: 'Kiln heat', onSelect })
        );
        await act(async () => {
          result.current.syncXCoords(three, (p) => p.x);
        });
        await act(async () => {
          result.current.syncXCoords([{ x: 0 }, { x: 60 }, { x: 100 }], (p) => p.x);
        });

        const pan = scrubPan(built);
        await touchAndMove(pan, touchAt(0), [touchAt(0, 60)]);
        await start(pan, 60);
        expect(onSelect).toHaveBeenLastCalledWith(three[1], 1);
      });

      vaultIt('waits while the finger is still inside the slop', async () => {
        const { pan, onSelect } = await renderChartChartScrubActivation();

        const mgr = await touchAndMove(pan, touchAt(30), [touchAt(30, SCRUB_SLOP, SCRUB_SLOP)]);
        expect(mgr.activate).not.toHaveBeenCalled();
        expect(mgr.fail).not.toHaveBeenCalled();
        expect(onSelect).not.toHaveBeenCalled();
        expect(Haptics.impactAsync).not.toHaveBeenCalled();
      });

      it('fails on a vertical move so the page scrolls, and selects nothing', async () => {
        const { pan, onSelect, onInteractionChange } = await renderChartChartScrubActivation();

        const mgr = await touchAndMove(pan, touchAt(30), [touchAt(30, 3, travel)]);
        expect(mgr.fail).toHaveBeenCalledTimes(1);
        expect(mgr.activate).not.toHaveBeenCalled();
        expect(onSelect).not.toHaveBeenCalled();
        expect(onInteractionChange).not.toHaveBeenCalled();
      });

      vaultIt('fails on a diagonal move that is more vertical than horizontal', async () => {
        const { pan } = await renderChartChartScrubActivation();

        const mgr = await touchAndMove(pan, touchAt(30), [touchAt(30, travel, travel + 1)]);
        expect(mgr.fail).toHaveBeenCalledTimes(1);
        expect(mgr.activate).not.toHaveBeenCalled();
      });

      it('decides once, so a later move neither activates again nor fails the scrub', async () => {
        const { pan } = await renderChartChartScrubActivation();

        const mgr = await touchAndMove(pan, touchAt(30), [
          touchAt(30, travel),
          touchAt(30, travel, 80),
          touchAt(30, travel + 20),
        ]);
        expect(mgr.activate).toHaveBeenCalledTimes(1);
        expect(mgr.fail).not.toHaveBeenCalled();
      });

      it('leaves a touch in the back-swipe strip to the system', async () => {
        const { pan } = await renderChartChartScrubActivation();
        const edge = (dx: number) => ({
          allTouches: [{ absoluteX: BACK_SWIPE_EDGE_WIDTH - 1 + dx, absoluteY: 100, x: 5 + dx }],
        });

        const mgr = await touchAndMove(pan, edge(0), [edge(travel)]);
        expect(mgr.fail).toHaveBeenCalledTimes(1);
        expect(mgr.activate).not.toHaveBeenCalled();
      });

      it('claims the move before the tab pager around the chart does', () => {
        const pager = {
          index: 1,
          tabCount: 3,
          startX: 200,
          translationY: 0,
          screenWidth: 400,
          isRTL: false,
        };
        expect(pagerPanDecision({ ...pager, translationX: SCRUB_SLOP + 1 })).toBe('wait');
        expect(pagerPanDecision({ ...pager, translationX: -(SCRUB_SLOP + 1) })).toBe('wait');
      });
    });

    describe('drag-activated chart scrub haptic', () => {
      vaultIt('fires one light impact when a drag scrub activates', async () => {
        const pan = await renderDragChart();

        await start(pan, 30);
        expect(Haptics.impactAsync).toHaveBeenCalledTimes(1);
        expect(Haptics.impactAsync).toHaveBeenCalledWith(Haptics.ImpactFeedbackStyle.Light);
      });

      vaultIt('fires no further impact for later moves in the same drag', async () => {
        const pan = await renderDragChart();

        await start(pan, 30);
        await act(async () => {
          const { handlers } = pan as unknown as {
            handlers: { onUpdate: (e: { x: number }) => void };
          };
          handlers.onUpdate({ x: 40 });
          handlers.onUpdate({ x: 50 });
        });
        expect(Haptics.impactAsync).toHaveBeenCalledTimes(1);
      });

      vaultIt('fires no impact for a press that never travels past the slop', async () => {
        const pan = await renderDragChart();

        await act(async () => {
          (pan as unknown as { handlers: { onFinalize: () => void } }).handlers.onFinalize();
        });
        expect(Haptics.impactAsync).not.toHaveBeenCalled();
      });

      vaultIt('fires no impact when haptics are off', async () => {
        const pan = await renderDragChart(false);

        await start(pan, 30);
        expect(Haptics.impactAsync).not.toHaveBeenCalled();
      });
    });
  });
});

describe('useChartConfig', () => {
  beforeAll(() => {
    useVariant('expo-haptics', 2);
    useVariant('react-native-reanimated', 0);
    useVariant('@/features/routes/stores/RouteSettingsStore', 1);
  });

  describe('insightConfidence', () => {
    /**
     * Scenario: `confidence` was computed by two emit sites out of fifteen, and the
     * ranker gave the other thirteen a flat 0.5. A generator that measured nothing
     * therefore outscored one that measured its own thinness, which is live on the
     * tab since the score became the sort key.
     *
     * Expected behaviour: every generator either computes a confidence from the
     * population it has, or says it has none. The two are not the same to the
     * ranker, and neither is a default.
     */

    // Two days of seven: the thin-but-honest reading Q77 measured the inversion on.

    /** Every insight this suite reaches, from the generators that take fixtures. */

    it('leaves no generator with an uncomputed confidence', () => {
      const insights = everyInsight();
      expect(insights.length).toBeGreaterThan(0);

      for (const insight of insights) {
        expect(insight).toHaveProperty('confidence');
        const { confidence } = insight;
        if (confidence !== null) {
          expect(typeof confidence).toBe('number');
          expect(confidence).toBeGreaterThanOrEqual(0);
          expect(confidence).toBeLessThanOrEqual(1);
        }
      }
    });

    it('scores a declared absence differently from a computed confidence', () => {
      const declared = { confidence: null } as Insight;
      const computed = { confidence: 0.5 } as Insight;

      expect(confidenceScore(declared)).toBe(0);
      expect(confidenceScore(computed)).toBeGreaterThan(0);
      expect(confidenceScore(computed)).not.toBe(confidenceScore(declared));
    });

    vaultIt('does not substitute a default for a confidence nobody computed', () => {
      const uncomputed = {} as Insight;
      expect(confidenceScore(uncomputed)).toBe(0);
    });

    /** A week against a week, from `count` activities in each. */

    it('ranks a thin comparison below a thinner-but-honest trend, and a solid one above it', () => {
      // Q77's acceptance evidence: an HRV trend on two of seven days computed 8.6
      // points and lost to a period comparison that computed nothing and took the
      // flat 15. Now both count, so the one standing on more wins and the one
      // standing on less loses. Same priority throughout, so confidence and the
      // category base are what separate them.
      const hrv = generateHrvTrendInsight(THIN_HRV, NOW, t)[0];
      const thin = periodComparison(1);
      const solid = periodComparison(6);

      expect(hrv).toBeDefined();
      expect(hrv.priority).toBe(thin.priority);
      expect(scoreInsight(hrv).score).toBeGreaterThan(scoreInsight(thin).score);
      expect(scoreInsight(solid).score).toBeGreaterThan(scoreInsight(hrv).score);
    });

    it('never lets a generator that counted nothing outrank one that counted something', () => {
      const counted = { priority: 2, category: 'period_comparison', confidence: 0.1 } as Insight;
      const silent = { priority: 2, category: 'period_comparison', confidence: null } as Insight;

      expect(scoreInsight(counted).score).toBeGreaterThan(scoreInsight(silent).score);
    });

    vaultIt('reports confidence as its own term, not folded into the priority base', () => {
      const scored = scoreInsight({ priority: 2, category: 'hrv_trend', confidence: 1 } as Insight);

      expect(scored.breakdown.confidence).toBe(INSIGHTS_CONFIG.scoring.confidenceWeight);
      expect(scored.breakdown.base).toBe((6 - 2) * 25);
    });

    /** One PR, set over `traversalCount` outings. */

    it('weighs a record by the outings it was set over', () => {
      // A record over three outings and one over fifty used to be the same claim:
      // the row carried no count, so the generator declared it had no population.
      expect(sectionPr(2).confidence).toBeLessThan(sectionPr(8).confidence as number);
      expect(sectionPr(50).confidence).toBe(1);
      expect(scoreInsight(sectionPr(8)).score).toBeGreaterThan(scoreInsight(sectionPr(2)).score);
    });

    it('weighs an FTP step by the days of estimate behind it', () => {
      const step = (sampleCount: number) =>
        generateFitnessMilestoneInsights(
          {
            latestFtp: 260,
            latestDate: NOW,
            previousFtp: 240,
            previousDate: NOW,
            deltaWatts: 20,
            sampleCount,
          },
          null,
          null,
          NOW,
          t
        )[0];

      expect(step(3)).toBeDefined();
      expect(step(3).confidence).toBeLessThan(step(20).confidence as number);
      expect(step(20).confidence).toBe(1);
    });

    it('weighs a pace step by the snapshots behind it', () => {
      const step = (sampleCount: number) =>
        generateFitnessMilestoneInsights(
          {},
          {
            latestPace: 3.5,
            latestPaceMetricText: '4:46',
            previousPaceMetricText: '5:33',
            latestPaceImperialText: '7:40',
            previousPaceImperialText: '8:56',
            latestDate: NOW,
            previousPace: 3.2,
            previousDate: NOW,
            gainPercent: 9.375,
            deltaSeconds: 1000 / 3.2 - 1000 / 3.5,
            sampleCount,
          },
          null,
          NOW,
          t
        )[0];

      expect(step(2)).toBeDefined();
      expect(step(2).confidence).toBeLessThan(step(10).confidence as number);
    });

    it('reads a trend with no count as standing on nothing, not on a default', () => {
      const noCount = generateFitnessMilestoneInsights(
        { latestFtp: 260, latestDate: NOW, previousFtp: 240, previousDate: NOW, deltaWatts: 20 },
        null,
        null,
        NOW,
        t
      )[0];

      expect(noCount.confidence).toBe(0);
    });
  });

  describe('insightRanking', () => {
    /**
     * Scenario: the engine computes four section scores per section and blends them into
     * a relevance composite. They reach TypeScript, the sections tab ranks on them,
     * and the insights tab shows them as data points while no ranking term reads
     * one.
     *
     * Expected behaviour: a section insight is ranked by what the engine says the
     * section is worth. An insight with no section has no such score and says so,
     * rather than taking a middle the way `confidence` used to.
     */

    vaultIt('scores a section the engine rates highly above one it rates poorly', () => {
      expect(rankingScore(ranked(flat(0.9)))).toBeGreaterThan(rankingScore(ranked(flat(0.2))));
    });

    vaultIt('gives a section the engine rates at its ceiling the whole term', () => {
      expect(rankingScore(ranked(flat(1)))).toBeCloseTo(rankingWeight);
      expect(rankingScore(ranked(flat(0)))).toBe(0);
    });

    vaultIt('scores an insight with no section at zero, not at a middle', () => {
      expect(rankingScore(ranked(undefined))).toBe(0);
    });

    it('follows the engine relevance and ignores a component changed on its own', () => {
      const base = {
        relevance: 0.5,
        recency: 0.5,
        improvement: 0.5,
        anomaly: 0.5,
        engagement: 0.5,
      };
      const reference = rankingScore(ranked(base));

      expect(reference).toBeCloseTo(rankingWeight * 0.5);
      expect(rankingScore(ranked({ ...base, improvement: 1, recency: 0 }))).toBe(reference);
      expect(rankingScore(ranked({ ...base, relevance: 0.8 }))).toBeCloseTo(rankingWeight * 0.8);
    });

    vaultIt('clamps a relevance outside the unit range and ignores a non-finite one', () => {
      expect(rankingScore(ranked({ ...flat(0), relevance: 2 }))).toBeCloseTo(rankingWeight);
      expect(rankingScore(ranked({ ...flat(0), relevance: -1 }))).toBe(0);
      expect(rankingScore(ranked({ ...flat(0), relevance: Number.NaN }))).toBe(0);
    });

    vaultIt('lets the engine score separate two insights the other terms tie', () => {
      const strong = scoreInsight(ranked(flat(1)));
      const weak = scoreInsight(ranked(flat(0)));

      expect(strong.insight.priority).toBe(weak.insight.priority);
      expect(strong.score).toBeGreaterThan(weak.score);
      expect(strong.breakdown.ranking).toBeCloseTo(rankingWeight);
      expect(weak.breakdown.ranking).toBe(0);
    });

    describe('insightsParamsOwnedByConfig', () => {
      // Scenario: the windows and caps the engine is asked for were constants beside
      // the builder while the rules read their own copies from the configuration.
      //
      // Expected behaviour: every number in the engine's parameters comes from
      // `INSIGHTS_CONFIG`, so changing it there changes what the engine is asked.

      describe('insights engine parameters', () => {
        afterEach(() => {
          jest.restoreAllMocks();
        });

        it('asks for the section change window the rules gate on', () => {
          const original = INSIGHTS_CONFIG.recency.section_changed ?? { max: 14 };
          INSIGHTS_CONFIG.recency.section_changed = { max: 30 };
          try {
            expect(maxAgeDaysFor('section_changed')).toBe(30);
            expect(buildInsightsParams().sectionChangeWindowDays).toBe(30);
          } finally {
            INSIGHTS_CONFIG.recency.section_changed = original;
          }
        });

        vaultIt('reads the curation numbers from the configuration', () => {
          const params = buildInsightsParams();
          expect(params.rankedLimit).toBe(INSIGHTS_CONFIG.limits.rankedPerSport);
          expect(params.efficiencyPerSport).toBe(INSIGHTS_CONFIG.limits.efficiencyPerSport);
          expect(params.hrvWindowDays).toBe(INSIGHTS_CONFIG.windows.hrvDays);
          expect(params.efficiencyMinHrChangeBpm).toBe(
            INSIGHTS_CONFIG.thresholds.efficiencyMinHrChangeBpm
          );
        });
      });
    });
  });
});
