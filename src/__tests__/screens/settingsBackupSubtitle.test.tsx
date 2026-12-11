/**
 * Scenario: the athlete runs a backup, comes back to Settings and the screen
 * re-renders for some other reason.
 *
 * Expected behaviour: the auto-backup row's subtitle shows the new backup date.
 * It was memoised on the translation function alone, so the date it read at
 * mount stood for the life of the screen.
 */

import React from 'react';
import { render, within } from '@testing-library/react-native';

import SettingsScreen from '@/app/(tabs)/settings';
import {
  getLastBackupTimestamp,
  isAutoBackupEnabled,
  isBackupPausedForRecoveryKey,
} from '@/features/settings/lib/autobackup';

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub').withOverrides());

// i18next hands back the same `t` on every render unless the language changes,
// so the stub must too: a fresh function per render invalidates any memo keyed
// on it and hides exactly the staleness this file is about.
jest.mock('react-i18next', () => require('../__shared__/i18nMock').fallbackOrKey());

jest.mock('@/shared/app/TopSafeAreaContext', () => ({
  ...jest.requireActual('@/shared/app/TopSafeAreaContext'),
  useTopSafeArea: () => ({ hasTopBanner: false, topInset: 0, screenEdges: [] }),
  useScreenSafeAreaEdges: () => [],
}));

jest.mock('@/i18n', () => ({
  ...jest.requireActual('@/i18n'),
  getCurrentLanguage: () => 'ja',
}));

jest.mock('react-native-iap', () => ({
  useIAP: () => ({}),
  ErrorCode: {},
}));

jest.mock('@/features/settings/stores/MapPreferencesContext', () => ({
  useMapPreferences: () => ({
    preferences: { defaultStyle: 'outdoors', terrain3DMode: 'off' },
  }),
}));

jest.mock('@/shared/app/useAthlete', () => ({
  useAthlete: () => ({ athlete: null }),
}));

jest.mock('@/shared/storage/gpsStorage', () => ({
  getAppStorageSize: jest.fn().mockResolvedValue(0),
}));

jest.mock('@/features/settings/lib/autobackup', () => ({
  getLastBackupTimestamp: jest.fn(),
  isAutoBackupEnabled: jest.fn(),
  isBackupPausedForRecoveryKey: jest.fn(),
}));

jest.mock('@/features/settings/components/EditScreensRow', () => ({
  EditScreensRow: () => null,
}));
jest.mock('@/features/settings', () => ({
  mapsHubSubtitle: () => '',
  OfflineRow: () => null,
  useMapPreferences: (...args: unknown[]) =>
    jest.requireMock('@/features/settings/stores/MapPreferencesContext').useMapPreferences(...args),
  useDashboardPreferences: jest.requireActual('@/features/settings/stores/summaryCardPreferences')
    .useDashboardPreferences,
  useNotificationPreferences: jest.requireActual(
    '@/features/settings/stores/NotificationPreferencesStore'
  ).useNotificationPreferences,
  // The hook reads on focus; here the read itself is what the subtitle is
  // being tested against, so it stands in as the read.
  useGarminConnectorState: () => null,
  useExperimental: () => false,
  useLastBackupTimestamp: () =>
    jest.requireMock('@/features/settings/lib/autobackup').getLastBackupTimestamp(),
  useAutoBackupEnabled: () =>
    jest.requireMock('@/features/settings/lib/autobackup').isAutoBackupEnabled(),
  useBackupPausedForKey: () =>
    jest.requireMock('@/features/settings/lib/autobackup').isBackupPausedForRecoveryKey(),
  ActivityHistoryRow: () => null,
  EditScreensRow: () => null,
  RecordingPermissionSection: jest.requireActual(
    '@/features/settings/components/RecordingPermissionSection'
  ).RecordingPermissionSection,
  settingsStyles: jest.requireActual('@/features/settings/components/settingsStyles')
    .settingsStyles,
  SettingsCard: jest.requireActual('@/features/settings/components/SettingsCard').SettingsCard,
  SupportSection: () => null,
  FooterSection: () => null,
}));

const readTimestamp = getLastBackupTimestamp as jest.MockedFunction<() => number | null>;

const readEnabled = isAutoBackupEnabled as jest.MockedFunction<() => boolean>;

const readPaused = isBackupPausedForRecoveryKey as jest.MockedFunction<() => boolean>;

beforeEach(() => {
  readEnabled.mockReturnValue(true);
  readPaused.mockReturnValue(false);
});

/** The nav row renders its title then its subtitle, so the subtitle is the last line. */
/** A backup date as the Japanese app language writes a day: "2026年1月15日". */
function japaneseDay(ms: number): string {
  return new Intl.DateTimeFormat('ja', { month: 'short', day: 'numeric', year: 'numeric' }).format(
    new Date(ms)
  );
}

function backupSubtitle(screen: Awaited<ReturnType<typeof render>>): string {
  const row = screen.getByTestId('settings-nav-backup');
  const lines = within(row).getAllByText(/.+/);
  return String(lines[lines.length - 1].props.children);
}

describe('Settings auto-backup subtitle', () => {
  vaultIt('says never when no backup has been taken', async () => {
    readTimestamp.mockReturnValue(null);
    const screen = await render(<SettingsScreen />);
    expect(backupSubtitle(screen)).toBe('backup.lastBackupNever');
  });

  vaultIt('shows the date a backup was last taken', async () => {
    const taken = Date.UTC(2026, 0, 15, 12);
    readTimestamp.mockReturnValue(taken);
    const screen = await render(<SettingsScreen />);
    expect(backupSubtitle(screen)).toBe(japaneseDay(taken));
  });

  it('picks up a backup taken since the screen mounted', async () => {
    const first = Date.UTC(2026, 0, 15, 12);
    const second = Date.UTC(2026, 5, 20, 12);
    readTimestamp.mockReturnValue(first);
    const screen = await render(<SettingsScreen />);
    expect(backupSubtitle(screen)).toBe(japaneseDay(first));

    readTimestamp.mockReturnValue(second);
    await screen.rerender(<SettingsScreen />);
    expect(backupSubtitle(screen)).toBe(japaneseDay(second));
  });

  vaultIt('goes back to never if the backup record is cleared', async () => {
    readTimestamp.mockReturnValue(Date.UTC(2026, 0, 15, 12));
    const screen = await render(<SettingsScreen />);

    readTimestamp.mockReturnValue(null);
    await screen.rerender(<SettingsScreen />);
    expect(backupSubtitle(screen)).toBe('backup.lastBackupNever');
  });

  it('says off when auto backup is off, even after a manual backup', async () => {
    readEnabled.mockReturnValue(false);
    readTimestamp.mockReturnValue(Date.UTC(2026, 0, 15, 12));
    const screen = await render(<SettingsScreen />);
    expect(backupSubtitle(screen)).toBe('common.off');
  });

  vaultIt('says off when auto backup is off and nothing was ever backed up', async () => {
    readEnabled.mockReturnValue(false);
    readTimestamp.mockReturnValue(null);
    const screen = await render(<SettingsScreen />);
    expect(backupSubtitle(screen)).toBe('common.off');
  });

  it('says the backup is paused for the recovery key in place of the date', async () => {
    readPaused.mockReturnValue(true);
    readTimestamp.mockReturnValue(Date.UTC(2026, 0, 15, 12));
    const screen = await render(<SettingsScreen />);
    expect(backupSubtitle(screen)).toBe('backup.pausedForKey');
  });
});
