/**
 * Scenario: a strength session on the feed card shows its duration, its exercise and
 * set counts and the weight lifted as value and label pairs.
 *
 * Expected behaviour: each pair is one `StatTile`, so the figure takes the stat role
 * in proportional digits and the label the stats label role.
 */

import React from 'react';
import { Platform, StyleSheet } from 'react-native';
import { render, screen } from '@testing-library/react-native';

import { StrengthActivityCard } from '@/features/strength/components/StrengthActivityCard';
import { initialiseI18n } from '@/i18n';
import type { FeedCard } from '@/types';

jest.mock('@/shared/app/useMetricSystem', () => ({ useMetricSystem: () => true }));
jest.mock('react-native-iap', () => ({ useIAP: () => ({}), ErrorCode: {} }));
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

const platformOS = Platform.OS;
beforeAll(async () => {
  Platform.OS = 'android';
  await initialiseI18n('en-GB');
});
afterAll(() => {
  Platform.OS = platformOS;
});

const lift = {
  id: 'lift1',
  name: 'Pull day',
  sportType: 'WeightTraining',
  startDateLocal: '2026-08-12T07:30:00',
  distance: 0,
  movingTime: 3600,
  hasGps: false,
} as FeedCard;

const hidden = { includeHiddenElements: true };

describe('the strength feed card stats', () => {
  it('draws duration, counts and weight as stat tiles', () => {
    render(
      <StrengthActivityCard
        activity={lift}
        strengthData={{ muscles: [], exerciseCount: 4, setCount: 12, totalWeight: 5000 }}
      />
    );

    for (const stat of ['duration', 'volume', 'weight']) {
      const value = screen.getByTestId(`activity-card-lift1-stat-${stat}-value`, hidden);
      const figures = StyleSheet.flatten(value.props.style as never) as {
        fontVariant?: string[];
      };
      expect(figures.fontVariant ?? []).toEqual([]);
    }
    expect(screen.getByText('4 / 12', hidden)).toBeTruthy();
    expect(screen.getByText('Exercises / Sets', hidden)).toBeTruthy();
  });

  it('leaves the weight tile out when nothing was lifted', () => {
    render(
      <StrengthActivityCard
        activity={lift}
        strengthData={{ muscles: [], exerciseCount: 0, setCount: 0, totalWeight: 0 }}
      />
    );
    expect(screen.queryByTestId('activity-card-lift1-stat-weight-value', hidden)).toBeNull();
    expect(screen.getByTestId('activity-card-lift1-stat-duration-value', hidden)).toBeTruthy();
  });
});
