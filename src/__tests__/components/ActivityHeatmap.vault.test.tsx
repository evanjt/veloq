import React from 'react';
import { StyleSheet } from 'react-native';
import { render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RangeCoverage, type FitnessScreenWindows } from 'veloqrs';
import { ActivityHeatmap } from '@/features/stats/components/ActivityHeatmap';
import { HEATMAP_PITCH, HEATMAP_WEEKS } from '@/features/stats/lib/heatmapGrid';
import { initialiseI18n } from '@/i18n';
import { getEngine } from '@/shared/native/engine';
import {
  NO_FITNESS_PARTS,
  noComparisons,
  summaryComparison,
} from '../__shared__/fitnessScreenRead';
import { WithScreenRead } from '../__shared__/withScreenRead';
import { Gesture } from 'react-native-gesture-handler';
import { SwipeableTabs } from '@/shared/ui';

jest.mock('veloqrs', () =>
  require('../__shared__/veloqrsStub').withOverrides(
    require('../__shared__/veloqrsStub').namespacesOver(() =>
      require('@/shared/native/engine').getEngine()
    )
  )
);

jest.mock('@/shared/native/engine', () => {
  const getEngine = jest.fn();
  return { getEngine, isEngineReady: () => getEngine() != null };
});

jest.mock('react-native-iap', () => ({ useIAP: () => ({}), ErrorCode: {} }));

jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  router: { push: jest.fn() },
}));

jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'MaterialCommunityIcons');

const totals = { count: 2, totalDuration: 7200, totalDistance: 20_000, totalTss: 100 };

const engine = {
  subscribe: () => () => {},
  rangeCoverage: () => RangeCoverage.Loaded,
  getFitnessScreenData: (_spanDays: number[], windows: FitnessScreenWindows) => ({
    ...NO_FITNESS_PARTS,
    heatmap: [{ date: windows.heatmapLastDay, intensity: 3, maxDuration: 6000, activityCount: 2 }],
    months: [],
    seasonYear: summaryComparison(windows.nowWallSeconds, {
      currentStats: totals,
      previousStats: totals,
    }),
    seasonMonths: [
      summaryComparison(windows.nowWallSeconds, { currentStats: totals, previousStats: totals }),
    ],
    comparisons: noComparisons(windows.nowWallSeconds),
  }),
};

type Pan = ReturnType<typeof Gesture.Pan>;

type Native = ReturnType<typeof Gesture.Native>;

const TABS = [
  { key: 'calendar', label: 'Calendar', icon: 'calendar' as const },
  { key: 'other', label: 'Other', icon: 'note-text-outline' as const },
];

describe('activityHeatmapFirstFrame', () => {
  /**
   * Scenario: the fitness tab's calendar card mounts with its read already
   * cached, so it has its data on the first commit.
   *
   * Expected behaviour: until the screen's stage for its canvas, the card paints
   * its count and a placeholder the size of the grid with no Skia canvas in it,
   * so the canvas landing moves nothing; on that stage the grid is drawn.
   */

  beforeAll(async () => {
    await initialiseI18n();
  });

  beforeEach(() => {
    (getEngine as jest.MockedFunction<typeof getEngine>).mockReturnValue(
      engine as unknown as ReturnType<typeof getEngine>
    );
  });

  it('paints the count and a grid-sized placeholder before its canvas, then draws the grid', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const card = (drawn: boolean) => (
      <QueryClientProvider client={client}>
        <WithScreenRead>
          {(training) => <ActivityHeatmap training={training} drawn={drawn} />}
        </WithScreenRead>
      </QueryClientProvider>
    );

    // Warm the screen read, as an earlier mount or another card would have.
    const warm = await render(card(true));
    await waitFor(() => expect(screen.getByTestId('activity-heatmap-count')).toBeTruthy());
    await warm.unmount();

    const view = await render(card(false));
    expect(screen.getByTestId('activity-heatmap-count')).toBeTruthy();
    const placeholder = StyleSheet.flatten(
      screen.getByTestId('activity-heatmap-placeholder').props.style
    );
    expect(placeholder.width).toBe(HEATMAP_WEEKS * HEATMAP_PITCH);
    expect(placeholder.height).toBe(7 * HEATMAP_PITCH);
    expect(screen.queryAllByTestId('skia-canvas')).toHaveLength(0);

    await view.rerender(card(true));
    expect(screen.queryAllByTestId('skia-canvas')).toHaveLength(1);
    expect(screen.queryByTestId('activity-heatmap-placeholder')).toBeNull();
  });
});

describe('swipeableTabsCalendarGrid', () => {
  /**
   * Scenario: the calendar grid sits on a tab pager's page and scrolls sideways,
   * and a sideways pan on it paged the tabs instead of scrolling the grid.
   *
   * Expected behaviour: the pager's pan waits for the grid's own gesture to fail,
   * so a pan that starts on the grid scrolls it, and only while the grid is mounted.
   */

  beforeAll(async () => {
    await initialiseI18n();
  });

  beforeEach(() => {
    (getEngine as jest.MockedFunction<typeof getEngine>).mockReturnValue(
      engine as unknown as ReturnType<typeof getEngine>
    );
  });

  afterEach(() => jest.restoreAllMocks());

  it('makes the pager wait for the calendar grid before it pages', async () => {
    const pans: Pan[] = [];
    const natives: Native[] = [];
    const realPan = Gesture.Pan.bind(Gesture);
    const realNative = Gesture.Native.bind(Gesture);
    jest.spyOn(Gesture, 'Pan').mockImplementation(() => {
      const gesture = realPan();
      pans.push(gesture);
      return gesture;
    });
    jest.spyOn(Gesture, 'Native').mockImplementation(() => {
      const gesture = realNative();
      natives.push(gesture);
      return gesture;
    });

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await render(
      <QueryClientProvider client={client}>
        <WithScreenRead>
          {(training) => (
            <SwipeableTabs tabs={TABS} activeTab="calendar" onTabChange={jest.fn()} isDark={false}>
              <ActivityHeatmap training={training} drawn />
              <React.Fragment />
            </SwipeableTabs>
          )}
        </WithScreenRead>
      </QueryClientProvider>
    );
    await waitFor(() => expect(screen.getByTestId('activity-heatmap-scroll')).toBeTruthy());

    const grid = natives[natives.length - 1];
    expect(grid).toBeDefined();
    expect(pans[pans.length - 1]!.config.requireToFail ?? []).toContain(grid);
  });
});
