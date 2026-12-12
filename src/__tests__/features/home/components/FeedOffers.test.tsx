import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { FeedOffers } from '@/features/home/components/FeedOffers';
import { useWhatsNewStore } from '@/features/settings/stores/WhatsNewStore';
import { OfferCard } from '@/shared/ui/OfferCard';
import { openLaunchSession } from '@/__tests__/__shared__/launchSession';
import { forgetBackupCarrier } from '@/features/settings/lib/autobackup';
import { navigateTo } from '@/shared/app/navigation';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysWithValues());

jest.mock('@/features/settings/components/TourOfferCard', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/components/TourOfferCard',
    [
      () => ({
        TourOfferCard: () => {
          mockTourCardMounts();
          return null;
        },
      }),
      () => jest.requireActual('@/features/settings/components/TourOfferCard'),
    ]
  )
);

jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));

jest.mock('@/shared/app/navigation', () => ({ navigateTo: jest.fn() }));

jest.mock('@/shared/app/historyRange', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/historyRange', [
    () => ({ openHistoryRange: jest.fn() }),
    () => jest.requireActual('@/shared/app/historyRange'),
  ])
);

jest.mock('@/shared/app/AuthStore', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/AuthStore', [
    () => ({
      useAuthStore: (select: (s: unknown) => unknown) =>
        select({ authMethod: 'oauth', isDemoMode: true, isAuthenticated: true }),
    }),
    () => ({
      useAuthStore: (select: (s: unknown) => unknown) =>
        select({ authMethod: 'oauth', isDemoMode: false, isAuthenticated: true }),
    }),
  ])
);

jest.mock('@/shared/app/useAthlete', () => ({ useAthlete: () => ({ data: undefined }) }));

jest.mock('@/shared/storage', () => ({
  getSetting: jest.fn().mockResolvedValue(null),
  setSetting: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('@/features/settings/hooks/useBackgroundJobs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/hooks/useBackgroundJobs',
    [
      () => ({
        useStagedHistory: () => null,
      }),
      () => ({ useStagedHistory: () => null }),
    ]
  )
);

jest.mock('@/shared/native/engineStatus', () => ({
  useEngineStatus: (select: (state: { quarantineReport: null }) => unknown) =>
    select({ quarantineReport: null }),
}));

jest.mock('@/features/routes', () => ({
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

jest.mock('@/features/settings/hooks/useStreamBackfill', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/hooks/useStreamBackfill',
    [
      () => ({
        useStreamBackfill: () => ({
          awaitingConsent: true,
          estimateRequests: 1200,
          estimateMegabytes: 141,
          start: jest.fn(),
          stop: jest.fn(),
        }),
      }),
      () => ({
        useStreamBackfill: () => ({ awaitingConsent: false, start: jest.fn(), stop: jest.fn() }),
      }),
    ]
  )
);

jest.mock('@/shared/app/SupportStore', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/SupportStore', [
    () => ({
      useSupportStore: (select: (s: unknown) => unknown) =>
        select({ isLoaded: true, shouldShow: () => true }),
    }),
    () => ({
      useSupportStore: (select: (s: unknown) => unknown) =>
        select({ isLoaded: true, shouldShow: () => false }),
    }),
  ])
);

jest.mock('@/features/home/components/SupportCard', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/home/components/SupportCard',
    [
      () => {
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
      },
      () => ({ SupportCard: () => null }),
    ]
  )
);

jest.mock('@/features/recording', () => ({ PendingUploadsCard: () => null }));

jest.mock('react-native/Libraries/Utilities/Platform', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'react-native/Libraries/Utilities/Platform',
    [
      () => jest.requireActual('react-native/Libraries/Utilities/Platform'),
      () => ({
        ...jest.requireActual('react-native/Libraries/Utilities/Platform'),
        OS: 'ios',
        select: (spec: Record<string, unknown>) => spec.ios ?? spec.default,
      }),
    ],
    1
  )
);

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'veloqrs',
    [
      () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
      () =>
        require('@/__tests__/__shared__/veloqrsStub').withOverrides(
          require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
            require('@/shared/native/engine').getEngine()
          )
        ),
    ],
    1
  )
);

jest.mock('@/shared/native/engine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/native/engine',
    [
      () => jest.requireActual('@/shared/native/engine'),
      () => ({
        isEngineReady: () => true,
        getEngine: () => ({
          getSetting: (key: string) => mockSettings.get(key),
          deleteSetting: (key: string) => mockSettings.delete(key),
          setSetting: (key: string, value: string) => mockSettings.set(key, value),
          subscribe: () => () => {},
          getSyncStatus: () => ({ state: 0 }),
        }),
      }),
    ],
    1
  )
);

jest.mock('@/features/settings/lib/autobackup/backends/folderBackend', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/lib/autobackup/backends/folderBackend',
    [
      () => jest.requireActual('@/features/settings/lib/autobackup/backends/folderBackend'),
      () => ({
        ...jest.requireActual('@/features/settings/lib/autobackup/backends/folderBackend'),
        getBackupFolderName: () => mockFolderName,
      }),
    ],
    1
  )
);

const mockTourCardMounts = jest.fn();

function offersDrawn() {
  return screen.UNSAFE_queryAllByType(OfferCard);
}

const mockSettings = new Map<string, string>();

let mockFolderName: string | null = null;

afterAll(settleVariants);

vaultDescribe('feedOffers', () => {
  beforeAll(() => {
    useVariant('@/features/settings/components/TourOfferCard', 0);
    useVariant('@/shared/app/historyRange', 0);
    useVariant('@/shared/app/AuthStore', 0);
    useVariant('@/features/settings/hooks/useBackgroundJobs', 0);
    useVariant('@/features/settings/hooks/useStreamBackfill', 0);
    useVariant('@/shared/app/SupportStore', 0);
    useVariant('@/features/home/components/SupportCard', 0);
    useVariant('react-native/Libraries/Utilities/Platform', 0);
    useVariant('veloqrs', 0);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/features/settings/lib/autobackup/backends/folderBackend', 0);
  });

  /**
   * Scenario: three offers on the feed each have something to ask in one session:
   * the sections re-cut notice, the series download and the support card.
   *
   * Expected behaviour: the feed draws exactly one offer, the first in the ask
   * order, chosen from the offers' own eligibility with no card choosing for
   * itself, and once that one is answered it draws none until the next session.
   */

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
});

describe('backupMovedCard', () => {
  beforeAll(() => {
    useVariant('@/features/settings/components/TourOfferCard', 1);
    useVariant('@/shared/app/historyRange', 1);
    useVariant('@/shared/app/AuthStore', 1);
    useVariant('@/features/settings/hooks/useBackgroundJobs', 1);
    useVariant('@/features/settings/hooks/useStreamBackfill', 1);
    useVariant('@/shared/app/SupportStore', 1);
    useVariant('@/features/home/components/SupportCard', 1);
    useVariant('react-native/Libraries/Utilities/Platform', 1);
    useVariant('veloqrs', 1);
    useVariant('@/shared/native/engine', 1);
    useVariant('@/features/settings/lib/autobackup/backends/folderBackend', 1);
  });

  /**
   * Scenario: an iPhone athlete whose automatic backups went to iCloud Drive opens
   * the feed after the update that stopped that.
   *
   * Expected behaviour: the feed draws one card that says so, its button opens the
   * backup destinations and ends the notice, its dismiss ends it too, and neither
   * brings it back in the next session.
   */

  beforeEach(() => {
    jest.clearAllMocks();
    mockFolderName = null;
    mockSettings.clear();
    mockSettings.set('__auto_backup_enabled', '1');
    mockSettings.set(
      '__last_backup_by_destination',
      JSON.stringify({ icloud: { at: 1, to: 'iCloud.com.veloq.app' } })
    );
    useWhatsNewStore.setState({
      tourState: null,
      launchModal: null,
      restoreOffer: null,
      lastSeenVersion: '1.0.0',
      isLoaded: true,
      sectionsChangedDismissed: ['final'],
    });
  });

  it('opens the backup destinations from its button and never asks again', async () => {
    openLaunchSession();
    await render(<FeedOffers />);

    expect(screen.getByTestId('backup-moved-card')).toBeTruthy();
    expect(screen.getByText('feed.backupMovedBody')).toBeTruthy();

    await act(async () => {
      fireEvent.press(screen.getByTestId('backup-moved-choose'));
    });

    expect(navigateTo).toHaveBeenCalledWith('/backup-destinations');
    expect(screen.queryByTestId('backup-moved-card')).toBeNull();
    expect(mockSettings.get('__backup_icloud_notice_answered')).toBe('1');

    await screen.unmount();
    openLaunchSession();
    await render(<FeedOffers />);
    expect(screen.queryByTestId('backup-moved-card')).toBeNull();
  });

  it('is set aside by its dismiss, which also ends it', async () => {
    openLaunchSession();
    await render(<FeedOffers />);

    await act(async () => {
      fireEvent.press(screen.getByTestId('backup-moved-dismiss'));
    });

    expect(navigateTo).not.toHaveBeenCalled();
    expect(screen.queryByTestId('backup-moved-card')).toBeNull();
    expect(mockSettings.get('__backup_icloud_notice_answered')).toBe('1');
  });

  it('names the destination already set instead of asking for one', async () => {
    mockFolderName = 'Logbook';
    openLaunchSession();
    await render(<FeedOffers />);

    expect(screen.getByText(/^feed\.backupMovedBodySet:.*backupDestinations\.folder/)).toBeTruthy();
    expect(screen.getByText('feed.backupMovedReview')).toBeTruthy();
    expect(screen.queryByText('feed.backupMovedChoose')).toBeNull();
  });

  it('draws nothing for a new athlete on the same phone after a wipe', async () => {
    forgetBackupCarrier();
    openLaunchSession();
    await render(<FeedOffers />);

    expect(screen.queryByTestId('backup-moved-card')).toBeNull();
  });
});
