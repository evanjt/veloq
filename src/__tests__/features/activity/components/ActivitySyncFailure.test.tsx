/**
 * Scenario: the sync could not ready one activity, and the engine reports the
 * fault on that activity's feed card and on its detail read.
 *
 * Expected behaviour: the card of the failed activity carries a mark with a
 * Retry, a card without a fault carries none, and Retry asks the engine to
 * ready that one activity and re-reads the feed once the engine answers,
 * whether it succeeded or not. A second press while the first is running asks
 * nothing more.
 */

import React from 'react';
import { act, configure, fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { ActivityCard } from '@/features/activity/components/ActivityCard';
import { queryClient } from '@/shared/query/QueryProvider';
import { queryKeys } from '@/shared/query/queryKeys';
import type { FeedCard } from '@/types';

configure({ defaultIncludeHiddenElements: true });

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/veloqrsStub').withOverrides({
    sync: { readyActivityBodies: (id: string) => mockReadyActivityBodies(id) },
  })
);
jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysOnly());

const mockReadyActivityBodies = jest.fn();

jest.mock('@/features/activity/components/ActivityCardContextMenu', () => {
  const { View } = require('react-native');
  return {
    ActivityCardContextMenu: ({ children }: { children: React.ReactNode }) => (
      <View>{children}</View>
    ),
  };
});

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

jest.mock('@/features/strength', () => ({ StrengthActivityCard: () => null }));

jest.mock('@/features/activity/components/ActivityMapPreview', () => {
  const { View } = require('react-native');
  return { ActivityMapPreview: () => <View /> };
});

const failure = { message: 'streams: local read failed: did not decode', failedAt: 1_000 };

const activity = (overrides: Partial<FeedCard> = {}): FeedCard =>
  ({
    id: 'a1',
    name: 'Lausanne half marathon',
    sportType: 'Run',
    startDateLocal: '2026-08-12T07:30:00',
    distance: 21097,
    movingTime: 17209,
    hasGps: true,
    ...overrides,
  }) as FeedCard;

let invalidate: jest.SpyInstance;

beforeEach(() => {
  mockReadyActivityBodies.mockReset().mockResolvedValue(true);
  invalidate = jest.spyOn(queryClient, 'invalidateQueries').mockResolvedValue();
});

afterEach(() => invalidate.mockRestore());

describe.each([
  ['a map card', {}],
  ['a compact card', { hasGps: false }],
])('the mark on %s', (_name, shape) => {
  it('asks the engine to retry that one activity and re-reads the feed after', async () => {
    await render(<ActivityCard activity={activity({ ...shape, syncFailure: failure })} />);

    await fireEvent.press(screen.getByTestId('activity-card-a1-sync-failed'));

    expect(mockReadyActivityBodies).toHaveBeenCalledTimes(1);
    expect(mockReadyActivityBodies).toHaveBeenCalledWith('a1');
    await waitFor(() =>
      expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.activities.infinite.all })
    );
  });

  it('re-reads the feed when the retry throws, so a kept mark is drawn again', async () => {
    mockReadyActivityBodies.mockRejectedValue(new Error('engine closed'));
    await render(<ActivityCard activity={activity({ ...shape, syncFailure: failure })} />);

    await fireEvent.press(screen.getByTestId('activity-card-a1-sync-failed'));

    await waitFor(() =>
      expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.activities.infinite.all })
    );
  });

  it('asks nothing more while the first retry is running', async () => {
    let finish: (ready: boolean) => void = () => {};
    mockReadyActivityBodies.mockReturnValue(new Promise<boolean>((resolve) => (finish = resolve)));
    await render(<ActivityCard activity={activity({ ...shape, syncFailure: failure })} />);

    await fireEvent.press(screen.getByTestId('activity-card-a1-sync-failed'));
    await fireEvent.press(screen.getByTestId('activity-card-a1-sync-failed'));
    expect(mockReadyActivityBodies).toHaveBeenCalledTimes(1);
    expect(screen.getByText('activity.syncFailed.retrying')).toBeTruthy();

    await act(async () => finish(true));
    expect(screen.getByText('activity.syncFailed.chip')).toBeTruthy();
  });
});
