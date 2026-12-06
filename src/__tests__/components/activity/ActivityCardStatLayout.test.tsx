/**
 * Scenario: the athlete arranged the feed card's stats: time first, then climb,
 * with distance hidden. The feed's engine read returns that arrangement.
 * Expected behaviour: every card, over a map or without one, draws exactly the
 * shown stats in the order the read returns them.
 */

import React from 'react';
import { configure, render, screen } from '@testing-library/react-native';
import type { FfiLayoutBlock } from 'veloqrs';

import { ActivityCard } from '@/features/activity/components/ActivityCard';
import { initialiseI18n } from '@/i18n';
import type { FeedCard } from '@/types';

configure({ defaultIncludeHiddenElements: true });

jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  ...jest.requireActual('react-native/Libraries/Utilities/useWindowDimensions'),
  __esModule: true,
  default: () => ({ width: 320, height: 800, scale: 3, fontScale: 1 }),
}));

jest.mock('veloqrs', () => require('../../__shared__/veloqrsStub'));
jest.mock('react-native-iap', () => ({ useIAP: () => ({}), ErrorCode: {} }));
jest.mock('expo-haptics', () => ({
  ...jest.requireActual('expo-haptics'),
  impactAsync: jest.fn(),
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium' },
}));
jest.mock('@/features/settings/stores/MapPreferencesContext', () => ({
  useMapPreferences: () => ({
    preferences: { smartFallback: 'theme' },
    getStyleForActivity: () => 'satellite',
    getTerrain3DMode: () => 'smart',
    getActivityCamera: () => undefined,
    setActivityOverride: jest.fn(),
    clearActivityOverride: jest.fn(),
    hasActivityOverride: () => false,
  }),
}));
jest.mock('@/features/strength', () => ({
  StrengthActivityCard: () => null,
}));
// The card's menu reads the track for its 3D item, which no test here draws.
jest.mock('@/features/activity/hooks/useMapPreviewCoordinates', () => ({
  ...jest.requireActual('@/features/activity/hooks/useMapPreviewCoordinates'),
  useMapPreviewCoordinates: () => ({ coordinates: [], altitude: undefined, isLoading: false }),
}));
jest.mock('@/features/activity/components/ActivityMapPreview', () => {
  const { View } = require('react-native');
  return { ActivityMapPreview: () => <View testID="preview-stub" /> };
});

const base = {
  id: 'a1',
  name: 'Harbour circuit',
  sportType: 'Ride',
  startDateLocal: '2026-08-12T07:30:00',
  distance: 21097,
  movingTime: 3600,
  elevationGain: 340,
  hasGps: true,
} as FeedCard;

const block = (id: string, shown: boolean, anchor = false): FfiLayoutBlock => ({
  id,
  shown,
  anchor,
});

const STAT = /^activity-card-a1-(distance|duration|elevation)$/;

function drawnStats(): string[] {
  return screen
    .UNSAFE_queryAllByProps({})
    .map((node) => node.props.testID)
    .filter((id): id is string => typeof id === 'string' && STAT.test(id))
    .filter((id, i, all) => all.indexOf(id) === i)
    .map((id) => id.replace('activity-card-a1-', ''));
}

beforeAll(async () => {
  await initialiseI18n('en-GB');
});

describe.each([
  ['over a map', true],
  ['without a map', false],
])('a feed card %s', (_label, hasGps) => {
  const activity = { ...base, hasGps } as FeedCard;

  it('draws the shown stats in the order the read returns', () => {
    render(
      <ActivityCard
        activity={activity}
        statLayout={[
          block('duration', true, true),
          block('elevation', true),
          block('distance', false),
        ]}
      />
    );
    expect(drawnStats()).toEqual(['duration', 'elevation']);
  });

  it('draws distance, time and climb when the read has not answered', () => {
    render(<ActivityCard activity={activity} />);
    expect(drawnStats()).toEqual(['distance', 'duration', 'elevation']);
  });
});
