import React, { useMemo, useState } from 'react';
import { StyleSheet } from 'react-native';
import { act, fireEvent, render, within } from '@testing-library/react-native';
import { SelectButton } from '@/shared/ui';
import {
  SectionPerformanceSection,
  sectionStreamsState,
} from '@/features/routes/components/section/SectionPerformanceSection';
import { RANGE_DAYS, type SectionTimeRange } from '@/features/routes/constants';
import type { PerformanceDataPoint } from '@/types';
import enGB from '@/i18n/locales/en-GB.json';
import { PERFORMANCE_PLACEHOLDER_HEIGHT } from '@/theme';
import {
  chooseView,
  shownDirection,
  swapDirection,
  viewOffered,
} from '@/__tests__/__shared__/performanceViewMenu';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () => require('@/__tests__/__shared__/veloqrsStub'),
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
  ])
);

jest.mock('@/shared/app/explainer', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/explainer', [
    () => ({
      openExplainer: (...a: unknown[]) => mockOpenExplainer(...a),
    }),
    () => jest.requireActual('@/shared/app/explainer'),
  ])
);

jest.mock('react-native-iap', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-native-iap', [
    () => ({
      useIAP: () => ({}),
      ErrorCode: {},
    }),
    () => ({ useIAP: () => ({}), ErrorCode: {} }),
  ])
);

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-i18next', [
    () => ({
      ...jest.requireActual('react-i18next'),
      useTranslation: () => ({
        t: (key: string, params?: Record<string, unknown>) =>
          params ? `${key}:${Object.values(params).join(',')}` : key,
      }),
    }),
    () => require('@/__tests__/__shared__/i18nMock').keysWithValues(),
  ])
);

const mockOpenExplainer = jest.fn();

async function pressedMethod(tree: { getByTestId: (id: string) => unknown }, testID: string) {
  mockOpenExplainer.mockClear();
  await fireEvent.press(tree.getByTestId(testID) as never);
  expect(mockOpenExplainer).toHaveBeenCalledTimes(1);
  return mockOpenExplainer.mock.calls[0][0].body as string;
}

const NOW = new Date('2026-08-30T00:00:00Z').getTime();

const DAY_MS = 86400000;

function effort(daysAgo: number): PerformanceDataPoint & { x: number } {
  return {
    x: 0,
    id: `lap-${daysAgo}`,
    activityId: `act-${daysAgo}`,
    speed: 5,
    date: new Date(NOW - daysAgo * DAY_MS),
    activityName: `Ride ${daysAgo}`,
    direction: 'same',
    sectionTime: 120,
    sectionDistance: 600,
    lapCount: 1,
  } as PerformanceDataPoint & { x: number };
}

function Harness({ efforts }: { efforts: (PerformanceDataPoint & { x: number })[] }) {
  const [range, setRange] = useState<SectionTimeRange>('all');
  const chartData = useMemo(() => {
    const days = RANGE_DAYS[range];
    const inRange =
      days === 0 ? efforts : efforts.filter((e) => e.date.getTime() >= NOW - days * DAY_MS);
    return inRange.map((e, i) => ({ ...e, x: i }));
  }, [efforts, range]);

  return (
    <SectionPerformanceSection
      isDark={false}
      sportType="Ride"
      chartData={chartData}
      trendCurves={{}}
      forwardStats={null}
      reverseStats={null}
      bestForwardRecord={null}
      bestReverseRecord={null}
      bestForwardIsRecord={false}
      bestReverseIsRecord={false}
      onActivitySelect={jest.fn()}
      sectionTimeRange={range}
      onTimeRangeChange={setRange}
    />
  );
}

type Tree = Awaited<ReturnType<typeof render>>;

const rangeMenu = (tree: Tree) =>
  tree.UNSAFE_getAllByType(SelectButton).find((b) => b.props.testID === 'section-time-range')!;

async function chooseRange(tree: Tree, id: SectionTimeRange) {
  await act(async () => {
    rangeMenu(tree).props.onChange(id);
  });
}

const ATTEMPTS = Array.from({ length: 6 }, (_, i) => ({
  id: `lap-${i}`,
  activityId: `ride-${i}`,
  date: new Date(2026, 5, i + 1),
  speed: 5 + i * 0.1,
  sectionTime: 305 + i * 10,
  sectionDistance: 3000,
  direction: i % 2 === 0 ? 'same' : 'reverse',
  x: i / 5,
})) as unknown as (PerformanceDataPoint & { x: number })[];

const HISTOGRAM = {
  startSecs: 290,
  binWidthSecs: 10,
  counts: [2, 1],
  binned: 3,
  unbinnedOutsideBand: 0,
};

function section(extra: Partial<React.ComponentProps<typeof SectionPerformanceSection>> = {}) {
  return (
    <SectionPerformanceSection
      isDark={false}
      sportType="Ride"
      chartData={ATTEMPTS}
      trendCurves={{}}
      histograms={{ forward: HISTOGRAM, reverse: HISTOGRAM }}
      forwardStats={{ avgTime: 300, lastActivity: null, count: 3 }}
      reverseStats={{ avgTime: 300, lastActivity: null, count: 3 }}
      bestForwardRecord={null}
      bestReverseRecord={null}
      bestForwardIsRecord={false}
      bestReverseIsRecord={false}
      onActivitySelect={jest.fn()}
      sectionTimeRange="all"
      onTimeRangeChange={jest.fn()}
      sportOptions={[
        { type: 'Ride', count: 4 },
        { type: 'Run', count: 2 },
      ]}
      onSelectSport={jest.fn()}
      {...extra}
    />
  );
}

afterAll(settleVariants);

describe('SectionPerformanceSection', () => {
  beforeAll(() => {
    useVariant('veloqrs', 0);
    useVariant('@/shared/app/explainer', 0);
    useVariant('react-native-iap', 0);
    useVariant('react-i18next', 0);
  });

  /**
   * Scenario: the section detail screen narrows the performance chart to a time
   * range and an empty range leaves nothing to plot.
   * Expected behaviour: the range control stays on screen so the user can widen
   * the range again without leaving the screen.
   */

  /** What the chart's info control explains once it is pressed, as the explainer sheet gets it. */

  /** Mirrors the screen: the range picks which efforts reach the chart. */

  /** The range menu, the one control the header offers for it. */

  /** Chooses a range from the menu, as a pick from its list does. */

  describe('SectionPerformanceSection time range', () => {
    vaultIt('explains that section times include stops beside the performance chart', async () => {
      const { getByTestId, queryByText } = await render(<Harness efforts={[effort(1)]} />);

      expect(queryByText('sections.timeMethod', { exact: false })).toBeNull();
      expect(await pressedMethod({ getByTestId }, 'section-time-method')).toBe(
        'sections.timeMethod'
      );
      expect(enGB.sections.timeMethod).toMatch(/elapsed/i);
      expect(enGB.sections.timeMethod).toMatch(/stops/i);
    });
    const sectionProps = {
      isDark: false,
      sportType: 'Ride',
      trendCurves: {},
      forwardStats: null,
      reverseStats: null,
      bestForwardRecord: null,
      bestReverseRecord: null,
      bestForwardIsRecord: false,
      bestReverseIsRecord: false,
      onActivitySelect: jest.fn(),
      sectionTimeRange: 'all' as SectionTimeRange,
      onTimeRangeChange: jest.fn(),
    };

    vaultIt(
      'adds the projection rule to a section method line when a pass is estimated',
      async () => {
        const { getByTestId } = await render(
          <SectionPerformanceSection
            {...sectionProps}
            chartData={[{ ...effort(1), estimated: true }, effort(2)]}
          />
        );

        expect(await pressedMethod({ getByTestId }, 'section-time-method')).toBe(
          'sections.methodEstimated:sections.timeMethod'
        );
        expect(enGB.sections.methodEstimated).toMatch(/\{\{method\}\}/);
      }
    );

    vaultIt('leaves the method line as it was when every pass is gate-timed', async () => {
      const { getByTestId } = await render(
        <SectionPerformanceSection {...sectionProps} chartData={[effort(1), effort(2)]} />
      );

      expect(await pressedMethod({ getByTestId }, 'section-time-method')).toBe(
        'sections.timeMethod'
      );
    });

    vaultIt('says faster is up for a pace sport, whose axis reads lower as faster', async () => {
      const { getByTestId } = await render(
        <SectionPerformanceSection
          isDark={false}
          sportType="Run"
          chartData={[effort(1)]}
          trendCurves={{}}
          forwardStats={null}
          reverseStats={null}
          bestForwardRecord={null}
          bestReverseRecord={null}
          bestForwardIsRecord={false}
          bestReverseIsRecord={false}
          onActivitySelect={jest.fn()}
          sectionTimeRange="all"
          onTimeRangeChange={jest.fn()}
        />
      );

      expect(await pressedMethod({ getByTestId }, 'section-time-method')).toBe(
        'sections.methodFasterAtTop:sections.timeMethod'
      );
    });

    it('keeps the range control on screen when the chosen range is empty', async () => {
      const tree = await render(<Harness efforts={[effort(200)]} />);

      await chooseRange(tree, '1m');

      expect(rangeMenu(tree).props.value).toBe('1m');
      expect(tree.queryByTestId('section-performance-empty')).toBeTruthy();

      await chooseRange(tree, 'all');

      expect(tree.queryByTestId('section-performance-empty')).toBeNull();
    });

    vaultIt('survives a second pass through the same empty range', async () => {
      const tree = await render(<Harness efforts={[effort(200)]} />);

      for (const _pass of [0, 1]) {
        await chooseRange(tree, '1m');
        expect(tree.queryByTestId('section-performance-empty')).toBeTruthy();
        await chooseRange(tree, '1y');
        expect(tree.queryByTestId('section-performance-empty')).toBeNull();
      }
    });

    vaultIt('offers the control when the section has no efforts in any range', async () => {
      const tree = await render(<Harness efforts={[]} />);

      expect(tree.queryByTestId('section-performance-empty')).toBeTruthy();
      expect(rangeMenu(tree).props.options.map((o: { value: string }) => o.value)).toEqual([
        '1m',
        '3m',
        '6m',
        '1y',
        'all',
      ]);
    });

    vaultIt('plots a single effort rather than treating one point as empty', async () => {
      const tree = await render(<Harness efforts={[effort(1)]} />);

      expect(tree.queryByTestId('section-performance-empty')).toBeNull();
      expect(tree.getByTestId('section-time-range')).toBeTruthy();
    });
  });

  describe('SectionPerformanceSection while time streams download', () => {
    const base = {
      isDark: false,
      sportType: 'Ride',
      chartData: [],
      trendCurves: {},
      forwardStats: null,
      reverseStats: null,
      bestForwardRecord: null,
      bestReverseRecord: null,
      bestForwardIsRecord: false,
      bestReverseIsRecord: false,
      onActivitySelect: jest.fn(),
      sectionTimeRange: 'all' as SectionTimeRange,
      onTimeRangeChange: jest.fn(),
    };

    it('draws a placeholder and never the empty state while streams are outstanding', async () => {
      const { queryByTestId } = await render(
        <SectionPerformanceSection {...base} streams={{ status: 'loading', onRetry: jest.fn() }} />
      );

      expect(queryByTestId('section-performance-pending')).toBeTruthy();
      expect(queryByTestId('section-performance-empty')).toBeNull();
      expect(queryByTestId('section-time-range')).toBeTruthy();
      // The over-time view is what the panel opens on: its plot and its one-row legend.
      expect(
        StyleSheet.flatten(queryByTestId('section-performance-pending-shimmer')?.props.style).height
      ).toBe(PERFORMANCE_PLACEHOLDER_HEIGHT);
    });

    it('offers a retry when the stream sync failed and calls it on press', async () => {
      const onRetry = jest.fn();
      const { getByText, queryByTestId } = await render(
        <SectionPerformanceSection
          {...base}
          streams={{ status: 'failed', error: new Error('boom'), onRetry }}
        />
      );

      expect(queryByTestId('section-performance-stream-failure')).toBeTruthy();
      expect(queryByTestId('section-performance-empty')).toBeNull();
      await fireEvent.press(getByText('common.retry'));
      expect(onRetry).toHaveBeenCalledTimes(1);
    });

    it('keeps the empty state for a settled empty result', async () => {
      const { queryByTestId } = await render(
        <SectionPerformanceSection {...base} streams={{ status: 'ready', onRetry: jest.fn() }} />
      );

      expect(queryByTestId('section-performance-empty')).toBeTruthy();
      expect(queryByTestId('section-performance-pending')).toBeNull();
    });

    it('plots efforts that landed even while the rest download', async () => {
      const { queryByTestId } = await render(
        <SectionPerformanceSection
          {...base}
          chartData={[{ ...effort(1), x: 0 }]}
          streams={{ status: 'loading', onRetry: jest.fn() }}
        />
      );

      expect(queryByTestId('section-performance-pending')).toBeNull();
    });
  });

  /// Scenario: offline, the wait for the section's time streams ended with two
  /// activities still missing, and the chart drew the rest as the whole history.
  ///
  /// Expected behaviour: the screen plots what it has, says how many are not
  /// downloaded, and offers a retry, and an empty chart is never "no activities".

  describe('SectionPerformanceSection with time streams still missing', () => {
    const base = {
      isDark: false,
      sportType: 'Ride',
      trendCurves: {},
      forwardStats: null,
      reverseStats: null,
      bestForwardRecord: null,
      bestReverseRecord: null,
      bestForwardIsRecord: false,
      bestReverseIsRecord: false,
      onActivitySelect: jest.fn(),
      sectionTimeRange: 'all' as SectionTimeRange,
      onTimeRangeChange: jest.fn(),
    };

    it('plots what landed, names the count missing and retries on press', async () => {
      const onRetry = jest.fn();
      const { getByTestId, getByText, queryByTestId } = await render(
        <SectionPerformanceSection
          {...base}
          chartData={[{ ...effort(1), x: 0 }]}
          streams={{ status: 'partial', outstanding: 2, onRetry }}
        />
      );

      expect(getByText('sections.effortsNotDownloaded:2')).toBeTruthy();
      expect(getByTestId('section-streams-partial')).toBeTruthy();
      expect(queryByTestId('section-performance-empty')).toBeNull();
      await fireEvent.press(getByText('common.retry'));
      expect(onRetry).toHaveBeenCalledTimes(1);
    });

    it('does not call an empty chart no activities while streams are missing', async () => {
      const { getByTestId, queryByTestId } = await render(
        <SectionPerformanceSection
          {...base}
          chartData={[]}
          streams={{ status: 'partial', outstanding: 1, onRetry: jest.fn() }}
        />
      );

      expect(getByTestId('section-streams-partial')).toBeTruthy();
      expect(queryByTestId('section-performance-empty')).toBeNull();
    });

    vaultIt('says nothing about missing streams once every one is stored', async () => {
      const { queryByTestId } = await render(
        <SectionPerformanceSection
          {...base}
          chartData={[{ ...effort(1), x: 0 }]}
          streams={{ status: 'ready', onRetry: jest.fn() }}
        />
      );

      expect(queryByTestId('section-streams-partial')).toBeNull();
    });
  });

  describe('sectionStreamsState', () => {
    const refetch = jest.fn();
    const sync = { ready: true, error: null, outstanding: 0, refetch };

    it('is partial when the wait ended with streams missing', () => {
      expect(sectionStreamsState({ ...sync, outstanding: 3 })).toEqual({
        status: 'partial',
        outstanding: 3,
        onRetry: refetch,
      });
    });

    vaultIt('is ready when nothing is missing', () => {
      expect(sectionStreamsState(sync)).toEqual({ status: 'ready', onRetry: refetch });
    });

    vaultIt('is loading until the wait ends', () => {
      expect(sectionStreamsState({ ...sync, ready: false }).status).toBe('loading');
    });

    it('is failed when the sync threw, whatever is missing', () => {
      expect(sectionStreamsState({ ...sync, error: 'boom', outstanding: 2 })).toEqual({
        status: 'failed',
        error: 'boom',
        onRetry: refetch,
      });
    });
  });

  describe('SectionPerformanceSection for a route', () => {
    const base = {
      subject: 'route' as const,
      isDark: false,
      sportType: 'Ride',
      trendCurves: {},
      forwardStats: null,
      reverseStats: null,
      bestForwardRecord: null,
      bestReverseRecord: null,
      bestForwardIsRecord: false,
      bestReverseIsRecord: false,
      onActivitySelect: jest.fn(),
      sectionTimeRange: 'all' as const,
      onTimeRangeChange: jest.fn(),
    };

    vaultIt('explains that route times use moving time beside the performance chart', async () => {
      const { getByTestId, queryByTestId, queryByText } = await render(
        <SectionPerformanceSection {...base} chartData={[effort(1)]} />
      );

      // A route plots time, which reads lower as faster, so the line says faster is up.
      expect(await pressedMethod({ getByTestId }, 'route-time-method')).toBe(
        'sections.methodFasterAtTop:routes.timeMethod'
      );
      expect(queryByTestId('section-time-method')).toBeNull();
      expect(queryByText('routes.timeMethod', { exact: false })).toBeNull();
      expect(enGB.routes.timeMethod).toMatch(/moving time/i);
    });

    it('keeps the excluded attempts link on screen when every attempt is excluded', async () => {
      const onToggleShowExcluded = jest.fn();
      const { getByTestId } = await render(
        <SectionPerformanceSection
          {...base}
          chartData={[]}
          excludedCount={3}
          showExcluded={false}
          onToggleShowExcluded={onToggleShowExcluded}
        />
      );

      expect(getByTestId('section-performance-empty')).toBeTruthy();
      await fireEvent.press(getByTestId('performance-excluded-link'));
      expect(onToggleShowExcluded).toHaveBeenCalledTimes(1);
    });

    vaultIt(
      'offers no excluded attempts link in an empty range with nothing excluded',
      async () => {
        const { queryByTestId } = await render(
          <SectionPerformanceSection
            {...base}
            chartData={[]}
            excludedCount={0}
            onToggleShowExcluded={jest.fn()}
          />
        );

        expect(queryByTestId('performance-excluded-link')).toBeNull();
      }
    );
  });
});

vaultDescribe('performanceControlsRow', () => {
  beforeAll(() => {
    useVariant('veloqrs', 1);
    useVariant('@/shared/app/explainer', 1);
    useVariant('react-native-iap', 1);
    useVariant('react-i18next', 1);
  });

  /**
   * Scenario: a section or route ridden both ways, with the sport, the view and
   * the range to choose from above the plot.
   * Expected behaviour: sport, view, direction and range share the one controls
   * row, and nothing else draws a row of controls above the plot.
   */

  describe('the performance controls row', () => {
    it('holds the sport, view, direction and range controls and no second row above the plot', async () => {
      const tree = await render(section());

      const controls = within(tree.getByTestId('performance-controls'));
      expect(controls.getByTestId('chart-view')).toBeTruthy();
      expect(controls.getByTestId('section-time-range')).toBeTruthy();
      expect(tree.queryByTestId('chart-plot-row')).toBeNull();
      expect(tree.queryByTestId('performance-direction-row')).toBeNull();
      expect(controls.getByTestId('section-chart-direction')).toBeTruthy();
      expect(tree.getAllByTestId('section-chart-direction')).toHaveLength(1);
    });

    it('draws every view, all but the first disabled, when the range holds no attempts', async () => {
      const tree = await render(section({ chartData: [] }));

      const controls = within(tree.getByTestId('performance-controls'));
      expect(controls.getByTestId('chart-view-scatter')).toBeEnabled();
      expect(controls.getByTestId('chart-view-histogram')).toBeDisabled();
      expect(controls.getByTestId('chart-view-delta')).toBeDisabled();
      expect(controls.getByTestId('section-time-range')).toBeTruthy();
    });

    it('swaps the direction from a chip, and shows the reverse attempts', async () => {
      const onShownDirectionChange = jest.fn();
      const tree = await render(section({ onShownDirectionChange }));
      expect(onShownDirectionChange).toHaveBeenLastCalledWith('forward');

      await swapDirection(tree);

      expect(onShownDirectionChange).toHaveBeenLastCalledWith('reverse');
      expect(shownDirection(tree)).toBe('reverse');
    });

    it('keeps the chip while the view changes', async () => {
      const tree = await render(section());
      expect(viewOffered(tree, 'histogram')).toBe(true);

      await chooseView(tree, 'histogram');

      expect(tree.getByTestId('attempt-histogram')).toBeTruthy();
      expect(tree.getByTestId('section-chart-direction')).toBeTruthy();
    });

    it('draws no chip for a section ridden one way', async () => {
      const forwardOnly = ATTEMPTS.filter((p) => p.direction !== 'reverse');
      const tree = await render(section({ chartData: forwardOnly }));

      expect(tree.queryByTestId('section-chart-direction')).toBeNull();
    });
  });
});
