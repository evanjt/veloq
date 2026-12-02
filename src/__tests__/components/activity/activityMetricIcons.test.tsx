/**
 * Scenario: a ride with training load 96, average heart rate 142, average power
 * 250 W and 820 kcal, shown on the feed card and in the detail tiles.
 *
 * Expected behaviour: the feed card and the detail tile for a metric draw the
 * same glyph, so one number carries one symbol wherever it appears.
 */

import React from 'react';
import { Platform } from 'react-native';
import { render, renderHook, screen } from '@testing-library/react-native';
import type { ReactTestInstance } from 'react-test-renderer';

import { ActivityCard } from '@/features/activity/components/ActivityCard';
import { useActivityStats } from '@/features/activity/components/stats/useActivityStats';
import { initialiseI18n, i18n } from '@/i18n';
import type { FeedCard, WellnessData } from '@/types';
import { activityRecord } from '../../__shared__/activityRecord';

jest.mock('veloqrs', () => require('../../__shared__/veloqrsStub'));

jest.mock('react-native-iap', () => ({
  useIAP: () => ({}),
  ErrorCode: {},
}));

jest.mock('@expo/vector-icons', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return {
    MaterialCommunityIcons: ({ name }: { name: string }) =>
      React.createElement(Text, { testID: `glyph:${name}` }),
  };
});

jest.mock('@/features/activity/components/ActivityCardContextMenu', () => ({
  ActivityCardContextMenu: ({ children }: { children: React.ReactNode }) => children,
}));

jest.mock('@/features/settings/stores/MapPreferencesContext', () => ({
  useMapPreferences: () => ({
    getStyleForActivity: () => 'satellite',
    getTerrain3DMode: () => 'smart',
    getActivityCamera: () => undefined,
    setActivityOverride: jest.fn(),
    clearActivityOverride: jest.fn(),
    hasActivityOverride: () => false,
  }),
}));

jest.mock('@/shared/app/useAthlete', () => ({ useAthlete: () => ({ data: undefined }) }));

jest.mock('@/features/activity/components/ActivityMapPreview', () => ({
  ActivityMapPreview: () => null,
}));

const platformOS = Platform.OS;
beforeAll(async () => {
  Platform.OS = 'android';
  await initialiseI18n('en-GB');
});
afterAll(() => {
  Platform.OS = platformOS;
});

const feedRide = {
  id: 'r1',
  name: 'Harbour loop',
  sportType: 'Ride',
  startDateLocal: '2026-08-12T07:30:00',
  distance: 42000,
  movingTime: 5400,
  trainingLoad: 96,
  avgHr: 142,
  avgPower: 250,
  calories: 820,
  hasGps: false,
} as FeedCard;

const detailRide = activityRecord({
  id: 'r1',
  sportType: 'Ride',
  name: 'Harbour loop',
  startDateLocal: '2026-08-12T07:30:00',
  movingTime: 5400,
  avgHr: 142,
  avgPower: 250,
  trainingLoad: 96,
  calories: 820,
});

const wellness = { id: '2026-08-12' } as WellnessData;

/** The glyph drawn beside a secondary stat on the feed card: the nearest ancestor holding one. */
function feedGlyph(testId: string): string | undefined {
  let node: ReactTestInstance | null = screen.getByTestId(testId, { includeHiddenElements: true });
  while (node) {
    const glyphs = node.findAll(
      (candidate) =>
        typeof candidate.props.testID === 'string' && candidate.props.testID.startsWith('glyph:')
    );
    if (glyphs.length > 0) return String(glyphs[0]?.props.testID).slice('glyph:'.length);
    node = node.parent;
  }
  return undefined;
}

function detailIcon(title: string): string | undefined {
  const { result } = renderHook(() =>
    useActivityStats({ activity: detailRide, wellness, isMetric: true, maxHR: 190 })
  );
  return result.current.stats.find((stat) => stat.title === title)?.icon;
}

describe('the feed card and the detail tiles', () => {
  it.each([
    ['training load', 'activity-card-r1-load', () => i18n.t('metrics.trainingLoad')],
    ['heart rate', 'activity-card-r1-heart-rate', () => i18n.t('activity.heartRate')],
    ['power', 'activity-card-r1-power', () => i18n.t('activity.power')],
    ['energy', 'activity-card-r1-calories', () => i18n.t('activity.stats.energy')],
  ])('draw %s with the same glyph', (_name, testId, title) => {
    render(<ActivityCard activity={feedRide} />);
    expect(feedGlyph(testId)).toBeDefined();
    expect(feedGlyph(testId)).toBe(detailIcon(title()));
  });
});
