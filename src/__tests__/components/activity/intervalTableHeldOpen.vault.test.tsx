/**
 * Scenario: a row of the intervals table holds its interval on the map and the sheet lowers to
 * Peek, which mounts the card again when it is raised.
 *
 * Expected behaviour: the table opens on its own so the marked row is in view, and stays closed
 * when nothing is held.
 */

import React from 'react';
import { render, screen } from '@testing-library/react-native';

import { ActivityChartsSection } from '@/features/activity/components/ActivityChartsSection';
import type { ActivityInterval, ActivityStreams } from '@/types';
import { FfiIntervalKind, type ActivityRecord } from 'veloqrs';
import { activityRecord } from '../../__shared__/activityRecord';
import { MapSheetCardContext } from '@/shared/app/MapSheetHost';
import { focusOnMap } from '@/shared/app/mapSelection';
import { openHost, useMapSheetHosts } from '@/shared/app/mapSheetHost';

jest.mock('veloqrs', () => require('../../__shared__/veloqrsStub').withOverrides());
jest.mock('react-i18next', () => require('../../__shared__/i18nMock').keysOnly());

jest.mock('@/features/activity/components/ActivityStreams', () => {
  const { View } = require('react-native');
  return { ActivityStreams: () => <View testID="activity-plot" /> };
});
jest.mock('@/features/activity/components/HRZonesChart', () => {
  const { View } = require('react-native');
  return { HRZonesChart: () => <View testID="hr-zones-chart" /> };
});
jest.mock('@/features/activity/components/IntervalsTable', () => {
  const { View } = require('react-native');
  return { IntervalsTable: () => <View testID="intervals-table" /> };
});
jest.mock('@/features/activity/components/stats', () => ({ InsightfulStats: () => null }));
jest.mock('@/features/routes', () => ({
  DebugInfoPanel: () => null,
  DebugWarningBanner: () => null,
}));
jest.mock('@/shared/debug/useFFITimer', () => ({
  useFFITimer: () => ({ getPageMetrics: () => [] }),
}));

const intervals: ActivityInterval[] = [
  {
    id: 1,
    kind: FfiIntervalKind.Work,
    zone: 3,
    movingTime: 300,
    startTime: 0,
    endTime: 300,
    startIndex: 0,
    endIndex: 2,
  },
];

const streams: ActivityStreams = {
  time: Float64Array.from([0, 60, 120]),
  distance: Float64Array.from([0, 400, 800]),
  watts: Float64Array.from([180, 200, 220]),
  heartrate: Float64Array.from([130, 140, 150]),
};

function activity(): ActivityRecord {
  return activityRecord({
    id: 'glaze-1',
    sportType: 'Ride',
    name: 'Kiln loop',
    startDateLocal: '2026-03-02T07:00:00',
  });
}

function renderInSheet(hostKey: string) {
  return render(
    <MapSheetCardContext.Provider
      value={{ hostKey, index: 0, onTop: true, opens: () => true } as never}
    >
      <ActivityChartsSection
        activity={activity()}
        activityId="glaze-1"
        streams={streams}
        streamsDownloaded
        intervalsData={intervals}
        intervalsOutcome="loaded"
        activityWellness={null}
        coordinates={[]}
        isDark={false}
        isMetric
        debugEnabled={false}
        gpxExporting={false}
        chartInteracting={false}
        engineSectionCount={0}
        customSectionCount={0}
        transitionSettled={false}
        onPointSelect={() => {}}
        onInteractionChange={() => {}}
        onExportGpx={() => {}}
        onExportFit={() => {}}
        heatmapHidden={false}
        onToggleHeatmapHidden={() => {}}
      />
    </MapSheetCardContext.Provider>
  );
}

describe('the intervals table on a card mounted again', () => {
  beforeEach(() => useMapSheetHosts.setState({ hosts: {} }));

  it('opens on its own while a row holds an interval on the map', async () => {
    const key = openHost('activity', 'glaze-1');
    focusOnMap(key, 0, { kind: 'interval', id: '1', range: { start: 0, end: 2 } });
    await renderInSheet(key);
    expect(screen.queryByTestId('intervals-table')).not.toBeNull();
  });

  it('stays closed when nothing is held', async () => {
    const key = openHost('activity', 'glaze-1');
    await renderInSheet(key);
    expect(screen.queryByTestId('intervals-table')).toBeNull();
  });
});
