/**
 * Scenario: each background job is drawn once, as its row on the jobs list, and
 * the job's page carries its controls.
 *
 * Expected behaviour: no status row is drawn beside the list, and the cache
 * panel draws none of them.
 */

import React from 'react';
import { render } from '@testing-library/react-native';

import BackgroundJobsScreen from '@/app/background-jobs';
import { StorageStatsPanel } from '@/features/settings/components/StorageStatsPanel';

const PIPELINE_ROWS = [
  'cutover-status',
  'elevation-backfill-status',
  'settings-stream-backfill',
  'settings-garmin-pull',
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

const panelProps: React.ComponentProps<typeof StorageStatsPanel> = {
  isDark: false,
  totalActivities: 0,
  routeGroupCount: 0,
  totalSections: 0,
  routeMatchingEnabled: true,
  dateRangeText: '',
  lastSync: null,
  onClearMapCache: jest.fn(),
  originalFilesBytes: 0,
  workingDataBytes: 0,
  basemapTiles: null,
  terrainCacheSize: 0,
  heatmapCacheSize: null,
  athleteFilesSize: 0,
  freeStorage: null,
};

describe('background jobs screen', () => {
  it('draws no status row beside the jobs list', async () => {
    const screen = await render(<BackgroundJobsScreen />);

    for (const testID of PIPELINE_ROWS) {
      expect(screen.queryByTestId(testID)).toBeNull();
    }
  });

  it('none render on the cache panel', async () => {
    const screen = await render(<StorageStatsPanel {...panelProps} />);

    for (const testID of PIPELINE_ROWS) {
      expect(screen.queryByTestId(testID)).toBeNull();
    }
  });
});
