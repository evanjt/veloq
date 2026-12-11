/**
 * Scenario: three offers on the feed each have something to ask in one session:
 * the sections re-cut notice, the series download and the support card.
 *
 * Expected behaviour: the feed draws exactly one offer, the first in the ask
 * order, chosen from the offers' own eligibility with no card choosing for
 * itself, and once that one is answered it draws none until the next session.
 */

import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { FeedOffers } from '@/features/home/components/FeedOffers';
import { useWhatsNewStore } from '@/features/settings/stores/WhatsNewStore';
import { OfferCard } from '@/shared/ui/OfferCard';
import { openLaunchSession } from '../../__shared__/launchSession';

jest.mock('react-i18next', () => require('../../__shared__/i18nMock').keysWithValues());
const mockTourCardMounts = jest.fn();
jest.mock('@/features/settings/components/TourOfferCard', () => ({
  TourOfferCard: () => {
    mockTourCardMounts();
    return null;
  },
}));
jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));
jest.mock('@/shared/app/navigation', () => ({ navigateTo: jest.fn() }));
jest.mock('@/shared/app/historyRange', () => ({ openHistoryRange: jest.fn() }));
jest.mock('@/shared/app/AuthStore', () => ({
  useAuthStore: (select: (s: unknown) => unknown) =>
    select({ authMethod: 'oauth', isDemoMode: true, isAuthenticated: true }),
}));
jest.mock('@/shared/app/useAthlete', () => ({ useAthlete: () => ({ data: undefined }) }));
jest.mock('@/shared/storage', () => ({
  getSetting: jest.fn().mockResolvedValue(null),
  setSetting: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('@/features/settings/hooks/useBackgroundJobs', () => ({
  useStagedHistory: () => null,
}));
jest.mock('@/features/routes', () => ({
  useEngineStatus: (select: (state: { quarantineReport: null }) => unknown) =>
    select({ quarantineReport: null }),
  useArchivedRetiredCount: () => 4,
  useCutoverSummary: () => ({
    isRunning: false,
    phase: 'complete',
    counts: null,
    countsOwed: false,
    settingsReset: null,
  }),
  CUTOVER_FAILURE_KEYS: { failed: { card: 'cutover.failed' } },
}));
jest.mock('@/features/settings/hooks/useStreamBackfill', () => ({
  useStreamBackfill: () => ({
    awaitingConsent: true,
    estimateRequests: 1200,
    estimateMegabytes: 141,
    start: jest.fn(),
    stop: jest.fn(),
  }),
}));
jest.mock('@/shared/app/SupportStore', () => ({
  useSupportStore: (select: (s: unknown) => unknown) =>
    select({ isLoaded: true, shouldShow: () => true }),
}));
jest.mock('@/features/home/components/SupportCard', () => {
  const { OfferCard: Offer } = jest.requireActual('@/shared/ui/OfferCard');
  return {
    SupportCard: ({ holdsAsk }: { holdsAsk: boolean }) =>
      holdsAsk ? (
        <Offer
          testID="stand-in-support-card"
          icon="heart-outline"
          title="support"
          dismiss={{ label: 'later', onPress: () => {} }}
        />
      ) : null,
  };
});
jest.mock('@/features/recording', () => ({ PendingUploadsCard: () => null }));

beforeEach(() => {
  useWhatsNewStore.setState({
    tourState: null,
    launchModal: null,
    restoreOffer: null,
    lastSeenVersion: '1.0.0',
    isLoaded: true,
    sectionsChangedDismissed: [],
  });
});

function offersDrawn() {
  return screen.UNSAFE_queryAllByType(OfferCard);
}

it('draws one offer, the first eligible in the ask order, where three are eligible', async () => {
  openLaunchSession();
  await render(<FeedOffers />);

  expect(offersDrawn()).toHaveLength(1);
  expect(screen.getByTestId('sections-changed-card')).toBeTruthy();
  expect(screen.queryByTestId('stream-consent-card')).toBeNull();
  expect(screen.queryByTestId('stand-in-support-card')).toBeNull();
  expect(useWhatsNewStore.getState().sessionAsk).toBe('sectionsChanged');
});

it('draws none once the offer it chose is answered, until the next session', async () => {
  openLaunchSession();
  await render(<FeedOffers />);

  await act(async () => {
    fireEvent.press(screen.getByTestId('sections-changed-dismiss'));
  });

  expect(offersDrawn()).toHaveLength(0);

  await screen.unmount();
  openLaunchSession();
  await render(<FeedOffers />);

  expect(offersDrawn()).toHaveLength(1);
  expect(screen.getByTestId('stream-consent-card')).toBeTruthy();
});

it('keeps the slot with the ask that took it when an earlier one turns eligible', async () => {
  useWhatsNewStore.setState({ sectionsChangedDismissed: ['final'] });
  openLaunchSession();
  await render(<FeedOffers />);
  expect(screen.getByTestId('stream-consent-card')).toBeTruthy();

  await act(async () => {
    useWhatsNewStore.setState({ sectionsChangedDismissed: [] });
  });

  expect(offersDrawn()).toHaveLength(1);
  expect(screen.getByTestId('stream-consent-card')).toBeTruthy();
});

it('mounts only the card the session names, not every card to let it decide', async () => {
  openLaunchSession();
  mockTourCardMounts.mockClear();
  await render(<FeedOffers />);

  expect(screen.getByTestId('sections-changed-card')).toBeTruthy();
  expect(mockTourCardMounts).not.toHaveBeenCalled();
});

it('draws no offer in the quiet period where only later asks are eligible', async () => {
  useWhatsNewStore.setState({ sectionsChangedDismissed: ['final'] });
  openLaunchSession(true);
  await render(<FeedOffers />);

  expect(offersDrawn()).toHaveLength(0);
  expect(useWhatsNewStore.getState().sessionAsk).toBeNull();
});
