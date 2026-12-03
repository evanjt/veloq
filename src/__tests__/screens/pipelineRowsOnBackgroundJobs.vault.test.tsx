/**
 * Scenario: the pipeline status rows sat on the detection and cache screens,
 * so the athlete met one job's progress in three places, and the background
 * jobs screen showed only the jobs' own bar.
 *
 * Expected behaviour: every pipeline status row renders on the background jobs
 * screen, and the cache panel renders none of them.
 */

import React from 'react';
import { render } from '@testing-library/react-native';

import BackgroundJobsScreen from '@/app/background-jobs';
import { useRouteSettings } from '@/features/routes/stores/RouteSettingsStore';
import { StorageStatsPanel } from '@/features/settings/components/StorageStatsPanel';

const PIPELINE_ROWS = [
  'cutover-status-probe',
  'elevation-backfill-probe',
  'stream-history-probe',
  'stream-backfill-probe',
  'garmin-pull-probe',
];

jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));
jest.mock('@/shared/app/TopSafeAreaContext', () => ({
  ...jest.requireActual('@/shared/app/TopSafeAreaContext'),
  useTopSafeArea: () => ({ hasTopBanner: false, topInset: 0, screenEdges: [] }),
  useScreenSafeAreaEdges: () => [],
}));
jest.mock('react-native-safe-area-context', () => ({
  ...jest.requireActual('react-native-safe-area-context'),
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('@/features/settings/components/BackgroundJobsActivityBar', () => {
  const { createElement } = require('react');
  const { View } = require('react-native');
  return {
    BackgroundJobsActivityBar: () => createElement(View, { testID: 'background-jobs-activity' }),
  };
});
jest.mock('@/features/settings/components/CutoverStatus', () => {
  const { createElement } = require('react');
  const { View } = require('react-native');
  return {
    CutoverStatus: () => createElement(View, { testID: 'cutover-status-probe' }),
  };
});
jest.mock('@/features/settings/components/ElevationBackfillStatus', () => {
  const { createElement } = require('react');
  const { View } = require('react-native');
  return {
    ElevationBackfillStatus: () => createElement(View, { testID: 'elevation-backfill-probe' }),
  };
});
jest.mock('@/features/settings/components/StreamHistoryRow', () => {
  const { createElement } = require('react');
  const { View } = require('react-native');
  return {
    StreamHistoryRow: () => createElement(View, { testID: 'stream-history-probe' }),
  };
});
jest.mock('@/features/settings/components/StreamBackfillRow', () => {
  const { createElement } = require('react');
  const { View } = require('react-native');
  return {
    StreamBackfillRow: () => createElement(View, { testID: 'stream-backfill-probe' }),
  };
});
jest.mock('@/features/settings/components/GarminPullRow', () => {
  const { createElement } = require('react');
  const { View } = require('react-native');
  return {
    GarminPullRow: () => createElement(View, { testID: 'garmin-pull-probe' }),
  };
});

const panelProps: React.ComponentProps<typeof StorageStatsPanel> = {
  isDark: false,
  totalActivities: 0,
  routeGroupCount: 0,
  totalSections: 0,
  routeMatchingEnabled: true,
  dateRangeText: '',
  lastSync: null,
  onClearMapCache: jest.fn(),
  routesSize: 0,
  basemapTiles: null,
  terrainCacheSize: 0,
  heatmapCacheSize: null,
  athleteFilesSize: 0,
  freeStorage: null,
};

describe('pipeline status rows', () => {
  it('all render on the background jobs screen', async () => {
    const screen = await render(<BackgroundJobsScreen />);

    for (const testID of PIPELINE_ROWS) {
      expect(screen.getByTestId(testID)).toBeTruthy();
    }
  });

  it('keeps the elevation row enabled while route matching is off', async () => {
    useRouteSettings.setState((state) => ({ settings: { ...state.settings, enabled: false } }));
    try {
      const screen = await render(<BackgroundJobsScreen />);
      let node = screen.getByTestId('elevation-backfill-probe').parent;
      while (node) {
        expect(node.props.pointerEvents).not.toBe('none');
        node = node.parent;
      }
    } finally {
      useRouteSettings.setState((state) => ({ settings: { ...state.settings, enabled: true } }));
    }
  });

  it('none render on the cache panel', async () => {
    const screen = await render(<StorageStatsPanel {...panelProps} />);

    for (const testID of PIPELINE_ROWS) {
      expect(screen.queryByTestId(testID)).toBeNull();
    }
  });
});
