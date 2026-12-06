/**
 * Scenario: the feed card and the strength card speak each secondary stat in
 * the card's own label, from the formatter that prints it, and the formatter
 * already writes the unit.
 *
 * Expected behaviour: each stat a card draws is spoken with its unit once, and
 * calories carry the kcal every other energy figure in the app uses. The feed
 * card draws no calories, so it speaks none; the strength card still draws them.
 */

import React from 'react';
import { Platform } from 'react-native';
import { render, screen } from '@testing-library/react-native';

import { ActivityCard } from '@/features/activity/components/ActivityCard';
import { StrengthActivityCard } from '@/features/strength/components/StrengthActivityCard';
import { initialiseI18n } from '@/i18n';
import type { FeedCard } from '@/types';

jest.mock('veloqrs', () => require('../../__shared__/veloqrsStub'));

jest.mock('react-native-iap', () => ({
  useIAP: () => ({}),
  ErrorCode: {},
}));

jest.mock('@/features/activity/components/ActivityCardContextMenu', () => ({
  ActivityCardContextMenu: ({ children }: { children: React.ReactNode }) => children,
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

jest.mock('@/shared/app/useAthlete', () => ({ useAthlete: () => ({ data: undefined }) }));

jest.mock('@/features/activity/components/ActivityMapPreview', () => ({
  ActivityMapPreview: () => null,
}));

// The card's press target carries its id and label where the system menu is
// not in front of it; on iOS a separate inert view carries the id.
const platformOS = Platform.OS;
beforeAll(() => {
  Platform.OS = 'android';
});
afterAll(() => {
  Platform.OS = platformOS;
});

beforeAll(async () => {
  await initialiseI18n('en-GB');
});

const ride = {
  id: 'r1',
  name: 'Harbour loop',
  sportType: 'Ride',
  startDateLocal: '2026-08-12T07:30:00',
  distance: 42000,
  movingTime: 5400,
  avgHr: 142,
  avgPower: 250,
  calories: 820,
  hasGps: false,
} as FeedCard;

const lift = {
  ...ride,
  id: 's1',
  name: 'Pull day',
  sportType: 'WeightTraining',
  distance: 0,
} as FeedCard;

const strengthData = { muscles: [], exerciseCount: 3, setCount: 9, totalWeight: 2400 };

const occurrences = (text: string, part: string) => text.split(part).length - 1;

describe.each([
  ['the feed card', 'activity-card-r1', () => render(<ActivityCard activity={ride} />)],
  [
    'the strength card',
    'activity-card-s1',
    () => render(<StrengthActivityCard activity={lift} strengthData={strengthData} />),
  ],
])('%s', (_name, cardId, renderCard) => {
  const cardLabel = () => String(screen.getByTestId(cardId).props.accessibilityLabel);

  it('speaks the heart rate with one unit', async () => {
    await renderCard();
    expect(cardLabel()).toContain('Heart rate: 142 bpm');
    expect(occurrences(cardLabel(), 'bpm')).toBe(1);
  });

  it('speaks the power with one unit', async () => {
    await renderCard();
    expect(cardLabel()).toContain('Power: 250 W');
    expect(cardLabel().match(/\bW\b/g)).toHaveLength(1);
  });
});

describe('the strength card energy', () => {
  it('speaks the calories with one unit, in kcal', async () => {
    render(<StrengthActivityCard activity={lift} strengthData={strengthData} />);
    const label = String(screen.getByTestId('activity-card-s1').props.accessibilityLabel);
    expect(label).toContain('Calories: 820 kcal');
    expect(occurrences(label, 'kcal')).toBe(1);
    expect(screen.getByText('820 kcal', { includeHiddenElements: true })).toBeTruthy();
  });
});

describe('the feed card energy', () => {
  it('neither speaks nor draws the calories', async () => {
    render(<ActivityCard activity={ride} />);
    const label = String(screen.getByTestId('activity-card-r1').props.accessibilityLabel);
    expect(label).not.toContain('kcal');
    expect(screen.queryByText('820 kcal', { includeHiddenElements: true })).toBeNull();
  });
});
