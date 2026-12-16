import React from 'react';
import { StyleSheet } from 'react-native';
import { FfiAvailability, settings } from 'veloqrs';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import { PendingUploadsCard } from '@/features/recording/components/PendingUploadsCard';
import { StreamConsentCard } from '@/features/settings/components/StreamConsentCard';
import { getUnuploadedCount } from '@/features/recording/lib/storage/recordingLibrary';
import { useAuthStore } from '@/shared/app/AuthStore';
import { InlineNotice } from '@/shared/ui/InlineNotice';
import { openLaunchSession } from '../__shared__/launchSession';
import { libraryState } from '../__shared__/libraryState';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';

jest.mock('react-i18next', () =>
  require('../__shared__/moduleVariants').variants('react-i18next', [
    () => require('../__shared__/i18nMock').keysWithValues(),
    () => ({
      ...jest.requireActual('react-i18next'),
      useTranslation: () => ({
        t: (_key: string, options?: { count: number }) => `${options?.count} not uploaded`,
      }),
    }),
  ])
);

jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useFocusEffect: (effect: () => void | (() => void)) => {
    require('react').useEffect(effect, [effect]);
  },
}));

jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));

jest.mock('@/shared/app/navigation', () => ({ navigateTo: jest.fn() }));

jest.mock('@/shared/app/AuthStore', () =>
  require('../__shared__/moduleVariants').variants('@/shared/app/AuthStore', [
    () => ({
      useAuthStore: (select: (s: unknown) => unknown) =>
        select({ authMethod: 'oauth', isDemoMode: false }),
    }),
    () => jest.requireActual('@/shared/app/AuthStore'),
  ])
);

jest.mock('@/shared/storage', () =>
  require('../__shared__/moduleVariants').variants('@/shared/storage', [
    () => ({
      getSetting: jest.fn().mockResolvedValue(null),
      setSetting: jest.fn().mockResolvedValue(undefined),
    }),
    () => jest.requireActual('@/shared/storage'),
  ])
);

jest.mock('@/features/recording/lib/storage/recordingLibrary', () => ({
  getUnuploadedCount: jest.fn(),
}));

jest.mock('@/features/settings/hooks/useStreamBackfill', () =>
  require('../__shared__/moduleVariants').variants('@/features/settings/hooks/useStreamBackfill', [
    () => ({
      useStreamBackfill: () => ({
        awaitingConsent: true,
        estimateRequests: 1200,
        estimateMegabytes: 141,
        start: jest.fn(),
        stop: jest.fn(),
      }),
    }),
    () => jest.requireActual('@/features/settings/hooks/useStreamBackfill'),
  ])
);

function sideMargins(): number[] {
  const root = screen.toJSON();
  if (!root || Array.isArray(root)) throw new Error('expected one root element');
  const style = StyleSheet.flatten(root.props.style) ?? {};
  return [
    style.margin,
    style.marginHorizontal,
    style.marginLeft,
    style.marginRight,
    style.marginStart,
    style.marginEnd,
  ].map((value) => value ?? 0);
}

const mockCount = getUnuploadedCount as jest.Mock;

afterAll(settleVariants);

describe('pinnedCardInset', () => {
  beforeAll(() => {
    useVariant('react-i18next', 0);
    useVariant('@/shared/app/AuthStore', 0);
    useVariant('@/shared/storage', 0);
    useVariant('@/features/settings/hooks/useStreamBackfill', 0);
  });

  /**
   * Scenario: the cards pinned above the feed sit in one container that insets
   * the column to the activity card's edge.
   * Expected behaviour: no pinned card adds a side margin of its own, so each one
   * lines up with the activity cards below, and each is drawn as a shared
   * surface, the flat card or the inline notice, with a name a screen reader can
   * read.
   */

  beforeEach(() => {
    openLaunchSession();
  });

  describe('pinned feed cards', () => {
    it('draws the pending uploads banner as an info notice named for a screen reader', async () => {
      (getUnuploadedCount as jest.Mock).mockResolvedValue(3);
      await render(<PendingUploadsCard />);
      const card = await screen.findByTestId('pending-uploads-card');
      expect(screen.UNSAFE_getByType(InlineNotice).props.tone).toBe('info');
      expect(card.props.accessibilityRole).toBe('button');
      expect(card.props.accessibilityLabel).toContain('recording.library.pendingUploads');
      expect(sideMargins()).toEqual([0, 0, 0, 0, 0, 0]);
    });

    it('adds no side margin to the stream download card', async () => {
      await render(<StreamConsentCard />);
      expect(screen.getByTestId('stream-consent-card')).toBeTruthy();
      expect(sideMargins()).toEqual([0, 0, 0, 0, 0, 0]);
    });
  });
});

describe('pendingUploadsCard', () => {
  beforeAll(() => {
    useVariant('react-i18next', 1);
    useVariant('@/shared/app/AuthStore', 1);
    useVariant('@/shared/storage', 1);
    useVariant('@/features/settings/hooks/useStreamBackfill', 1);
  });

  beforeEach(() => {
    useAuthStore.setState({ authMethod: 'oauth' });
  });

  /**
   * Scenario: the only unuploaded ride on the phone is another athlete's held
   * ride, and the signed-in athlete opens the home screen.
   * Expected behaviour: the card reads the visible count and hides when it is
   * zero, so it never points at rides the athlete cannot open.
   */

  it("hides when the only unuploaded ride is another athlete's", async () => {
    mockCount.mockResolvedValue(0);
    await render(<PendingUploadsCard />);
    await waitFor(() => expect(mockCount).toHaveBeenCalled());
    expect(screen.queryByTestId('pending-uploads-card')).toBeNull();
  });

  it("shows the signed-in athlete's own count", async () => {
    mockCount.mockResolvedValue(2);
    await render(<PendingUploadsCard />);
    expect(await screen.findByText('2 not uploaded')).toBeTruthy();
  });

  /**
   * Scenario: a files library holds rides saved on the device, and no source
   * can take an upload, so every recording stays local-only and the count
   * never clears.
   * Expected behaviour: the card hides, since the athlete has nowhere to send
   * them. An intervals.icu session with the same count still shows it.
   */

  it('hides in a files session, where no recording can upload', async () => {
    useAuthStore.setState({ authMethod: 'files' });
    mockCount.mockResolvedValue(2);
    await render(<PendingUploadsCard />);
    await waitFor(() => expect(mockCount).toHaveBeenCalled());
    await act(async () => {});
    expect(screen.queryByTestId('pending-uploads-card')).toBeNull();
  });

  it('shows in a files session whose library writes back', async () => {
    useAuthStore.setState({ authMethod: 'files' });
    const read = settings.getLibraryState as jest.Mock;
    read.mockReturnValue(libraryState(FfiAvailability.Supplied));
    try {
      mockCount.mockResolvedValue(2);
      await render(<PendingUploadsCard />);
      expect(await screen.findByText('2 not uploaded')).toBeTruthy();
    } finally {
      read.mockReturnValue(undefined);
    }
  });

  it('shows the same count in an intervals.icu session', async () => {
    mockCount.mockResolvedValue(2);
    await render(<PendingUploadsCard />);
    expect(await screen.findByText('2 not uploaded')).toBeTruthy();
  });
});
