import React from 'react';
import { fireEvent, render, within } from '@testing-library/react-native';
import { initialiseI18n } from '@/i18n';
import { SectionContentArea } from '@/features/routes/components/section/SectionContentArea';
import { DirectionLines } from '@/features/routes/components/section/DirectionLines';
import { SelectedAttemptCard } from '@/features/routes/components/section/SelectedAttemptCard';
import type { CalendarSummary } from '@/features/routes/components/section/SectionStatsCards';
import { CalendarBody } from '@/features/routes/screens/DetailCalendarCard';
import { useDebugStore } from '@/features/settings/light';
import type { PerformanceDataPoint } from '@/types';
import { StyleSheet, Text } from 'react-native';
import { spacing } from '@/theme';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('react-native-iap', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-native-iap', [
    () => ({ useIAP: () => ({}), ErrorCode: {} }),
    () => ({
      useIAP: () => ({}),
      ErrorCode: {},
    }),
  ])
);

jest.mock('@/features/routes/components/section/SectionPerformanceSection', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/routes/components/section/SectionPerformanceSection',
    [
      () => jest.requireActual('@/features/routes/components/section/SectionPerformanceSection'),
      () => ({
        SectionPerformanceSection: () => null,
      }),
    ],
    1
  )
);

jest.mock('@/features/routes/components/section/SectionEfficiencyCard', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/routes/components/section/SectionEfficiencyCard',
    [
      () => jest.requireActual('@/features/routes/components/section/SectionEfficiencyCard'),
      () => ({
        SectionEfficiencyCard: () => null,
      }),
    ],
    1
  )
);

jest.mock('@/features/routes/components/section/SectionCorrelationCard', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/routes/components/section/SectionCorrelationCard',
    [
      () => jest.requireActual('@/features/routes/components/section/SectionCorrelationCard'),
      () => ({
        SectionCorrelationCard: () => null,
      }),
    ],
    1
  )
);

const DISTANCE = 5000;

const CHART_DATA = [1500, 1600, 1700].map((time, i) => ({
  id: `attempt-${i}`,
  activityId: `run-${i}`,
  activityName: `Run ${i}`,
  date: new Date(2026, 3, i + 1),
  speed: DISTANCE / time,
  sectionTime: time,
  sectionDistance: DISTANCE,
  direction: 'same',
  x: i / 2,
})) as unknown as (PerformanceDataPoint & { x: number })[];

const PACE_1500 = { metricText: '5:02', imperialText: '8:04' };

const PACE_1600 = { metricText: '5:22', imperialText: '8:36' };

const yearBest = {
  count: 3,
  bestTime: 1500,
  bestPace: DISTANCE / 1500,
  bestPaceText: PACE_1500,
  bestActivityId: 'run-0',
  bestActivityName: 'Run 0',
};

const CALENDAR: CalendarSummary = {
  years: [
    {
      year: 2026,
      traversalCount: 3,
      activityCount: 2,
      forward: yearBest,
      months: [{ month: 4, traversalCount: 3, activityCount: 2, forward: yearBest }],
    },
  ],
  forwardPr: yearBest,
  sectionDistance: DISTANCE,
};

function area(subject: 'route' | 'section') {
  return render(
    <SectionContentArea
      performance={{
        isDark: false,
        subject,
        chartData: CHART_DATA,
        trendCurves: {},
        forwardStats: {
          avgTime: 1600,
          avgSpeed: DISTANCE / 1600,
          avgPaceText: PACE_1600,
          count: 3,
          lastActivity: null,
          outsideBandCount: 0,
        },
        reverseStats: null,
        bestForwardRecord: {
          bestTime: 1500,
          bestPace: DISTANCE / 1500,
          bestPaceText: PACE_1500,
          activityDate: new Date(2026, 3, 1),
        } as never,
        bestReverseRecord: null,
        bestForwardIsRecord: true,
        bestReverseIsRecord: false,
        sportType: 'Run',
        showExcluded: false,
        excludedCount: 0,
        sectionTimeRange: 'all',
        onActivitySelect: jest.fn(),
        onExcludeActivity: jest.fn(),
        onIncludeActivity: jest.fn(),
        onSetAsReference: jest.fn(),
        onToggleShowExcluded: jest.fn(),
        onTimeRangeChange: jest.fn(),
      }}
    />
  );
}

function calendar(subject: 'route' | 'section') {
  return render(
    <CalendarBody
      subject={subject}
      performance={
        { calendarSummary: CALENDAR, sportCounts: [], sportType: 'Run', correlations: [] } as never
      }
      range="all"
      sport="Run"
      recordsSettled
      days={90}
      Scroll={({ children }) => <>{children}</>}
    />
  );
}

const props = {
  mergeCandidates: [],
  isSectionDisabled: false,
  performance: { isDark: true, chartData: [], trendCurves: {} },
} as unknown as React.ComponentProps<typeof SectionContentArea>;

afterAll(settleVariants);

describe('routeTimeBasis', () => {
  beforeAll(() => {
    useVariant('react-native-iap', 0);
    useVariant('@/features/routes/components/section/SectionPerformanceSection', 0);
    useVariant('@/features/routes/components/section/SectionEfficiencyCard', 0);
    useVariant('@/features/routes/components/section/SectionCorrelationCard', 0);
  });

  /**
   * Scenario: a 5 km running route, best 25:00 and average 26:40 on moving time,
   * whose chart plots each attempt's moving time.
   *
   * Expected behaviour: every figure beside that chart reads moving time, the
   * stats row, the hero averages, the year and month bests and the tooltip
   * headline, and never a pace the axis does not show. A section of the same
   * sport keeps reading pace.
   */

  /** Text the engine wrote: not what the speeds format to, so the figures are read from it. */

  /** The calendar card's body for the subject, over the one summary. */

  describe('the figures beside a route chart', () => {
    beforeAll(async () => {
      await initialiseI18n('en-AU');
    });

    it('leaves the best to the card Peek, not the row under the chart', () => {
      const { queryByTestId } = area('route');

      expect(queryByTestId('stats-row-best-forward')).toBeNull();
    });

    it('reads the yearly and monthly bests of the calendar card as moving time', () => {
      const { getByTestId, getByLabelText } = calendar('route');
      fireEvent.press(getByLabelText('Year 2026'));

      const rows = within(getByTestId('section-calendar'));
      expect(rows.getByText('25:00')).toBeTruthy();
      expect(rows.queryAllByText(/\/(mi|km)/)).toHaveLength(0);
    });

    it('keeps a section of the same sport on pace', () => {
      const { getByTestId, getByLabelText } = calendar('section');
      fireEvent.press(getByLabelText('Year 2026'));
      expect(within(getByTestId('section-calendar')).getByText('8:04 /mi')).toBeTruthy();
    });

    it('counts a route calendar in activities, not traversals, in the year and month rows', () => {
      const { getByTestId, getByLabelText } = calendar('route');
      fireEvent.press(getByLabelText('Year 2026'));

      const rows = within(getByTestId('section-calendar'));
      expect(rows.getByText('2 activities · best 25:00')).toBeTruthy();
      expect(rows.getByText('2 activities')).toBeTruthy();
      expect(rows.queryByText(/traversal/)).toBeNull();
    });

    it('counts a section calendar in traversals', () => {
      const { getByTestId, getByLabelText } = calendar('section');
      fireEvent.press(getByLabelText('Year 2026'));

      const rows = within(getByTestId('section-calendar'));
      expect(rows.getByText(/^3 traversals · best 8:04/)).toBeTruthy();
      expect(rows.queryByText(/activit/)).toBeNull();
    });
  });

  describe('the calendar card', () => {
    beforeAll(async () => {
      await initialiseI18n('en-AU');
    });
    afterEach(() => useDebugStore.setState({ experimentalFeatures: {} }));

    it('draws the efficiency card on a route calendar only while its switch is on', () => {
      const base = {
        subject: 'route' as const,
        performance: {
          calendarSummary: CALENDAR,
          sportCounts: [],
          sportType: 'Run',
          correlations: [],
          efficiencyTrend: { sportType: 'Run', points: [], effortCount: 3 },
        } as never,
        range: 'all' as const,
        sport: 'Run',
        recordsSettled: true,
        days: 90,
        Scroll: ({ children }: { children: React.ReactNode }) => <>{children}</>,
      };
      const off = render(<CalendarBody {...base} />);
      expect(off.queryByTestId('section-efficiency-card')).toBeNull();
      off.unmount();

      useDebugStore.setState({ experimentalFeatures: { efficiencyTrends: true } });
      const on = render(<CalendarBody {...base} />);
      expect(on.getByTestId('section-efficiency-card')).toBeTruthy();
    });

    it('leaves the efficiency card to the section card, even while its switch is on', () => {
      useDebugStore.setState({ experimentalFeatures: { efficiencyTrends: true } });
      const section = render(
        <CalendarBody
          subject="section"
          performance={
            {
              calendarSummary: CALENDAR,
              sportCounts: [],
              sportType: 'Run',
              correlations: [],
              efficiencyTrend: { sportType: 'Run', points: [], effortCount: 3 },
            } as never
          }
          range="all"
          sport="Run"
          recordsSettled
          days={90}
          Scroll={({ children }) => <>{children}</>}
        />
      );

      expect(section.queryByTestId('section-efficiency-card')).toBeNull();
    });

    it('closes on the history span the app holds', () => {
      const { getByTestId } = calendar('route');
      expect(getByTestId('data-range-footer')).toBeTruthy();
    });
  });

  describe('the route attempt card', () => {
    beforeAll(async () => {
      await initialiseI18n('en-AU');
    });

    const point = (time: number) => ({
      ...CHART_DATA[0]!,
      speed: DISTANCE / time,
      sectionTime: time,
      recordGapSecs: time - 1500,
      isBest: false,
    });

    it('heads the selected attempt with its moving time and its gap to the record', async () => {
      const { getByTestId, queryByText } = await render(
        <SelectedAttemptCard
          attempt={point(1600)}
          isDark={false}
          activityType="Ride"
          basis="time"
          progression={[]}
          recordsSettled
        />
      );

      expect(getByTestId('selected-attempt-value')).toHaveTextContent('26:40');
      expect(getByTestId('selected-attempt-standing')).toHaveTextContent(/1:40/);
      expect(queryByText(/\/(mi|km)/)).toBeNull();
    });
  });

  describe('the hero direction line', () => {
    const forward = {
      bestTimeSecs: 1600,
      bestEstimated: false,
      bestIsRecord: true,
      bestPaceText: PACE_1600,
      avgTimeSecs: 1600,
      avgPaceText: PACE_1600,
    };

    it('reads a route in moving time and a section of the same sport in pace', async () => {
      const route = await render(
        <DirectionLines forwardLine={forward} reverseLine={null} basis="time" />
      );
      expect(route.getByTestId('section-direction-line-forward')).toHaveTextContent(/26:40/);
      expect(route.queryByText(/\/mi/)).toBeNull();
      await route.unmount();

      const section = await render(
        <DirectionLines forwardLine={forward} reverseLine={null} basis="pace" />
      );
      expect(section.getByTestId('section-direction-line-forward')).toHaveTextContent(/8:36 \/mi/);
    });
  });
});

vaultDescribe('sectionContentAreaGap', () => {
  beforeAll(() => {
    useVariant('react-native-iap', 1);
    useVariant('@/features/routes/components/section/SectionPerformanceSection', 1);
    useVariant('@/features/routes/components/section/SectionEfficiencyCard', 1);
    useVariant('@/features/routes/components/section/SectionCorrelationCard', 1);
  });

  /**
   * Scenario: the lap list and history panel rendered after the content area as
   * siblings, each carrying its own top margin.
   *
   * Expected behaviour: the content area takes them as children and stacks them
   * under the one gap that spaces everything below the chart.
   */

  describe('the section content area stack', () => {
    it('holds its children in the stack that carries the one gap', async () => {
      const tree = (await (
        await render(
          <SectionContentArea {...props}>
            <Text testID="tail">tail</Text>
          </SectionContentArea>
        )
      ).toJSON()) as { props: { style?: unknown }; children: { props: { testID?: string } }[] };
      expect(tree.children.at(-1)?.props.testID).toBe('tail');
      const stack = StyleSheet.flatten(tree.props.style as never) as Record<string, unknown>;
      expect(stack.gap).toBe(spacing.md);
    });
  });
});
