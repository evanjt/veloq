/**
 * Scenario: a strength card with heart rate and load shows its secondary stats row.
 *
 * Expected behaviour: the row stands at its text's height and reaches the tap floor by
 * hit slop, as the ordinary feed card's row does, from the one slop in `cardLayout`.
 */

import React from 'react';
import { Platform, StyleSheet } from 'react-native';
import { render, screen } from '@testing-library/react-native';

import { StrengthActivityCard } from '@/features/strength/components/StrengthActivityCard';
import { SECONDARY_ROW_SLOP } from '@/features/activity/lib/cardLayout';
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
  avgHr: 120,
  trainingLoad: 40,
  hasGps: false,
} as FeedCard;

describe('the strength feed card secondary row', () => {
  it('is drawn at its content height and lifted to the tap floor by hit slop', () => {
    render(
      <StrengthActivityCard
        activity={lift}
        strengthData={{ muscles: [], exerciseCount: 4, setCount: 12, totalWeight: 5000 }}
      />
    );
    const row = screen.getByTestId('activity-card-lift1-secondary-stats', {
      includeHiddenElements: true,
    });
    const press = row.children[0] as unknown as { props: { style: unknown; hitSlop: unknown } };
    const style = StyleSheet.flatten(press.props.style as never) ?? {};
    expect(style.minHeight).toBeUndefined();
    expect(press.props.hitSlop).toEqual(SECONDARY_ROW_SLOP);
  });
});
