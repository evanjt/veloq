import { useMemo, useState } from 'react';
import { StyleSheet } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import { SelectButton } from '@/shared/ui';
import {
  SectionPerformanceSection,
  sectionStreamsState,
} from '@/features/routes/components/section/SectionPerformanceSection';
import { RANGE_DAYS, type SectionTimeRange } from '@/features/routes/constants';
import type { PerformanceDataPoint } from '@/types';
import { PERFORMANCE_PLACEHOLDER_HEIGHT } from '@/theme';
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
    it('keeps the range control on screen when the chosen range is empty', async () => {
      const tree = await render(<Harness efforts={[effort(200)]} />);

      await chooseRange(tree, '1m');

      expect(rangeMenu(tree).props.value).toBe('1m');
      expect(tree.queryByTestId('section-performance-empty')).toBeTruthy();

      await chooseRange(tree, 'all');

      expect(tree.queryByTestId('section-performance-empty')).toBeNull();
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
  });
});
