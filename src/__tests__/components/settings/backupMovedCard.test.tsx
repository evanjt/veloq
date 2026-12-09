/**
 * Scenario: an iPhone athlete whose automatic backups went to iCloud Drive opens
 * the feed after the update that stopped that.
 *
 * Expected behaviour: the feed draws one card that says so, its button opens the
 * backup destinations and ends the notice, its dismiss ends it too, and neither
 * brings it back in the next session.
 */

import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { FeedOffers } from '@/features/home/components/FeedOffers';
import { forgetBackupCarrier } from '@/features/settings/lib/autobackup';
import { useWhatsNewStore } from '@/features/settings/stores/WhatsNewStore';
import { navigateTo } from '@/shared/app/navigation';
import { openLaunchSession } from '../../__shared__/launchSession';

const mockSettings = new Map<string, string>();
let mockFolderName: string | null = null;

jest.mock('react-i18next', () => require('../../__shared__/i18nMock').keysWithValues());
jest.mock('react-native/Libraries/Utilities/Platform', () => ({
  ...jest.requireActual('react-native/Libraries/Utilities/Platform'),
  OS: 'ios',
  select: (spec: Record<string, unknown>) => spec.ios ?? spec.default,
}));
jest.mock('veloqrs', () =>
  require('../../__shared__/veloqrsStub').withOverrides(
    require('../../__shared__/veloqrsStub').namespacesOver(() =>
      require('@/shared/native/engine').getEngine()
    )
  )
);
jest.mock('@/shared/native/engine', () => ({
  isEngineReady: () => true,
  getEngine: () => ({
    getSetting: (key: string) => mockSettings.get(key),
    deleteSetting: (key: string) => mockSettings.delete(key),
    setSetting: (key: string, value: string) => mockSettings.set(key, value),
    subscribe: () => () => {},
    getSyncStatus: () => ({ state: 0 }),
  }),
}));
jest.mock('@/features/settings/lib/autobackup/backends/folderBackend', () => ({
  ...jest.requireActual('@/features/settings/lib/autobackup/backends/folderBackend'),
  getBackupFolderName: () => mockFolderName,
}));
jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));
jest.mock('@/shared/app/navigation', () => ({ navigateTo: jest.fn() }));
jest.mock('@/shared/app/AuthStore', () => ({
  useAuthStore: (select: (s: unknown) => unknown) =>
    select({ authMethod: 'oauth', isDemoMode: false, isAuthenticated: true }),
}));
jest.mock('@/shared/app/useAthlete', () => ({ useAthlete: () => ({ data: undefined }) }));
jest.mock('@/shared/storage', () => ({
  getSetting: jest.fn().mockResolvedValue(null),
  setSetting: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('@/features/settings/hooks/useBackgroundJobs', () => ({ useStagedHistory: () => null }));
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
  useStreamBackfill: () => ({ awaitingConsent: false, start: jest.fn(), stop: jest.fn() }),
}));
jest.mock('@/shared/app/SupportStore', () => ({
  useSupportStore: (select: (s: unknown) => unknown) =>
    select({ isLoaded: true, shouldShow: () => false }),
}));
jest.mock('@/features/home/components/SupportCard', () => ({ SupportCard: () => null }));
jest.mock('@/features/recording', () => ({ PendingUploadsCard: () => null }));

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

  expect(screen.getByText(/^feed\.backupMovedBodySet:.*backup\.carrierFolder/)).toBeTruthy();
  expect(screen.getByText('feed.backupMovedReview')).toBeTruthy();
  expect(screen.queryByText('feed.backupMovedChoose')).toBeNull();
});

it('draws nothing for a new athlete on the same phone after a wipe', async () => {
  forgetBackupCarrier();
  openLaunchSession();
  await render(<FeedOffers />);

  expect(screen.queryByTestId('backup-moved-card')).toBeNull();
});
