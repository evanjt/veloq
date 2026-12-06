/**
 * Scenario: the feed card draws its stats over the map, and the map is meant to keep the card's
 * height. The stat rows and the zone strip take only their own height.
 * Expected behaviour: the secondary stats row is no taller than its content, its touch area
 * reaching the platform minimum by hit slop, and the zone strip stands one spacing step under
 * its former height.
 */

import React from 'react';
import { StyleSheet } from 'react-native';
import { configure, render, screen } from '@testing-library/react-native';

import { ActivityCard } from '@/features/activity/components/ActivityCard';
import type { FeedCard } from '@/types';
import { spacing } from '@/theme';
import { ZONE_STRIP_HEIGHT } from '@/features/activity/lib/cardLayout';

// The card's figures are drawn for the eye and hidden from a screen reader,
// which hears them in the card's label, so queries reach hidden elements.
configure({ defaultIncludeHiddenElements: true });

jest.mock('veloqrs', () => require('../../__shared__/veloqrsStub'));

jest.mock('react-native-iap', () => ({
  useIAP: () => ({}),
  ErrorCode: {},
}));

jest.mock('expo-haptics', () => ({
  ...jest.requireActual('expo-haptics'),
  impactAsync: jest.fn(() => Promise.resolve()),
  performAndroidHapticsAsync: jest.fn(() => Promise.resolve()),
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium' },
}));

jest.mock('@/features/activity/components/ActivityCardContextMenu', () => ({
  ActivityCardContextMenu: ({ children }: { children: React.ReactNode }) => children,
}));

jest.mock('@/features/settings/stores/MapPreferencesContext', () => ({
  useMapPreferences: () => ({
    preferences: { smartFallback: 'theme' },
    getStyleForActivity: () => 'satellite',
    getTerrain3DMode: () => 'smart',
    setActivityOverride: jest.fn(),
    clearActivityOverride: jest.fn(),
    hasActivityOverride: () => false,
  }),
}));

jest.mock('@/features/strength', () => ({
  StrengthActivityCard: () => null,
}));

jest.mock('@/features/activity/components/ActivityMapPreview', () => {
  const { View } = require('react-native');
  return {
    ActivityMapPreview: () => <View testID="preview-stub" />,
  };
});

const activity = (overrides: Partial<FeedCard> = {}): FeedCard =>
  ({
    id: 'a1',
    name: 'Lausanne half marathon',
    sportType: 'Run',
    startDateLocal: '2026-08-12T07:30:00',
    distance: 21097,
    movingTime: 17209,
    elevationGain: 1047,
    trainingLoad: 50,
    avgHr: 157,
    avgPower: 342,
    calories: 382,
    hasGps: true,
    ...overrides,
  }) as FeedCard;

const renderCard = (detail: FeedCard = activity()) => render(<ActivityCard activity={detail} />);

describe('the feed card leaves the map its height', () => {
  it('draws the secondary stats row at its content height, lifted by hit slop', async () => {
    await renderCard();

    const row = screen.getByTestId('activity-card-a1-secondary-stats');
    const press = row.children[0] as unknown as { props: { style: unknown; hitSlop: unknown } };
    const style = StyleSheet.flatten(press.props.style as never) ?? {};
    expect(style.minHeight).toBeUndefined();
    expect(style.height).toBeUndefined();
    expect(press.props.hitSlop).toBeTruthy();
  });

  it('draws the zone strip one spacing step under the former height', () => {
    expect(ZONE_STRIP_HEIGHT).toBe(spacing.smPlus);
  });
});
