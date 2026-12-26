import React from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import { render, within, fireEvent } from '@testing-library/react-native';
import { colors, spacing } from '@/theme';
import SettingsScreen from '@/app/(tabs)/settings';
import BackupDestinationsRoute from '@/app/backup-destinations';
import BackupExportRoute from '@/app/backup-export';
import BackupRestoreRoute from '@/app/backup-restore';
import BackupHistoryRoute from '@/app/backup-history';
import {
  backupRowDate,
  isAutoBackupEnabled,
  isBackupPausedForRecoveryKey,
} from '@/features/settings/lib/autobackup';
import type { BackupRowDate } from '@/features/settings/lib/autobackup/backupLedger';
import { useAuthStore, type AuthMethod } from '@/shared/app/AuthStore';
import { useUploadPermissionStore } from '@/features/recording/stores/UploadPermissionStore';
import { DisplaySettings } from '@/features/settings/components/DisplaySettings';
import * as sheetRequest from '@/shared/app/sheetRequest';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';
import { FfiSourceKind } from 'veloqrs';
import { holdSources } from '../__shared__/librarySources';

let mockHasFitnessSource = true;
jest.mock('@/features/fitness/hooks/useHasFitnessSource', () => ({
  useHasFitnessSource: () => mockHasFitnessSource,
}));

jest.mock('@/shared/app/NetworkContext', () => ({
  ...jest.requireActual('@/shared/app/NetworkContext'),
  useNetwork: () => ({ isOnline: true, offlineIndicator: 'none' }),
}));
jest.mock('veloqrs', () => require('../__shared__/veloqrsStub'));

jest.mock('react-i18next', () => require('../__shared__/i18nMock').fallbackOrKeyWithValues());

const mockExpoConfig: { version: string; extra: Record<string, unknown> } = {
  version: '0.9.3',
  extra: {},
};

jest.mock('expo-constants', () => ({
  ...jest.requireActual('expo-constants'),
  __esModule: true,
  default: {
    get expoConfig() {
      return mockExpoConfig;
    },
  },
}));

jest.mock('@/shared/app/TopSafeAreaContext', () => ({
  ...jest.requireActual('@/shared/app/TopSafeAreaContext'),
  useTopSafeArea: () => ({ hasTopBanner: false, topInset: 0, screenEdges: [] }),
  useScreenSafeAreaEdges: () => [],
}));

jest.mock('@/i18n', () =>
  require('../__shared__/moduleVariants').variants('@/i18n', [
    () => ({
      ...jest.requireActual('@/i18n'),
      getCurrentLanguage: () => 'ja',
    }),
    () => jest.requireActual('@/i18n'),
  ])
);

jest.mock('@/features/settings/stores/MapPreferencesContext', () => ({
  useMapPreferences: () => ({
    preferences: { defaultStyle: 'outdoors', terrain3DMode: 'off' },
  }),
}));

jest.mock('@/shared/app/useAthlete', () => ({
  useAthlete: () => ({ athlete: null }),
}));

jest.mock('@/shared/storage/librarySize', () => ({
  getAppStorageSize: jest.fn().mockResolvedValue(0),
}));

jest.mock('@/features/settings/lib/autobackup', () =>
  require('../__shared__/moduleVariants').variants('@/features/settings/lib/autobackup', [
    () => ({
      backupRowDate: jest.fn(),
      isAutoBackupEnabled: jest.fn(),
      isBackupPausedForRecoveryKey: jest.fn(),
    }),
    () => ({
      backupRowDate: jest.fn().mockResolvedValue(null),
    }),
  ])
);

jest.mock('@/features/settings/components/EditScreensRow', () => ({
  EditScreensRow: () => null,
}));

jest.mock('@/features/settings', () =>
  require('../__shared__/moduleVariants').variants('@/features/settings', [
    () => ({
      mapsHubSubtitle: () => '',
      AccountInitials: jest.requireActual('@/features/settings/components/AccountInitials')
        .AccountInitials,
      accountSubtitle: jest.requireActual('@/features/settings/lib/accountSubtitle')
        .accountSubtitle,
      SettingsScreen: jest.requireActual('@/features/settings/components/SettingsScreen')
        .SettingsScreen,
      BackupDestinations: () => null,
      BackupExport: () => null,
      BackupRestore: () => null,
      BackupHistoryScreen: () => null,
      OfflineRow: () => null,
      useMapPreferences: (...args: unknown[]) =>
        jest
          .requireMock('@/features/settings/stores/MapPreferencesContext')
          .useMapPreferences(...args),
      useDashboardPreferences: jest.requireActual(
        '@/features/settings/stores/summaryCardPreferences'
      ).useDashboardPreferences,
      useNotificationPreferences: jest.requireActual(
        '@/features/settings/stores/NotificationPreferencesStore'
      ).useNotificationPreferences,
      // The hook reads on focus; here the read itself is what the subtitle is
      // being tested against, so it stands in as the read.
      useAccountScreen: () => ({ data: undefined, reload: () => undefined }),
      useExperimental: () => false,
      useBackupRowDate: () =>
        jest.requireMock('@/features/settings/lib/autobackup').backupRowDate(),
      useAutoBackupEnabled: () =>
        jest.requireMock('@/features/settings/lib/autobackup').isAutoBackupEnabled(),
      useBackupPausedForKey: () =>
        jest.requireMock('@/features/settings/lib/autobackup').isBackupPausedForRecoveryKey(),
      ActivityHistoryRow: () =>
        jest.requireActual('react').createElement('View', { testID: 'history-row-stub' }),
      EditScreensRow: () => null,
      RecordingPermissionSection: jest.requireActual(
        '@/features/settings/components/RecordingPermissionSection'
      ).RecordingPermissionSection,
      useAppStorageBytes: jest.requireActual('@/features/settings/hooks/useAppStorageBytes')
        .useAppStorageBytes,
      settingsStyles: jest.requireActual('@/features/settings/components/settingsStyles')
        .settingsStyles,
      SettingsCard: jest.requireActual('@/features/settings/components/SettingsCard').SettingsCard,
      SupportSection: () => null,
      FooterSection: jest.requireActual('@/features/settings/components/FooterSection')
        .FooterSection,
      DeveloperSection: jest.requireActual('@/features/settings/components/DeveloperSection')
        .DeveloperSection,
    }),
    () => ({
      mapsHubSubtitle: () => '',
      AccountInitials: jest.requireActual('@/features/settings/components/AccountInitials')
        .AccountInitials,
      accountSubtitle: jest.requireActual('@/features/settings/lib/accountSubtitle')
        .accountSubtitle,
      SettingsScreen: jest.requireActual('@/features/settings/components/SettingsScreen')
        .SettingsScreen,
      BackupDestinations: () => null,
      BackupExport: () => null,
      BackupRestore: () => null,
      BackupHistoryScreen: () => null,
      OfflineRow: () => null,
      useMapPreferences: (...args: unknown[]) =>
        jest
          .requireMock('@/features/settings/stores/MapPreferencesContext')
          .useMapPreferences(...args),
      useDashboardPreferences: jest.requireActual(
        '@/features/settings/stores/summaryCardPreferences'
      ).useDashboardPreferences,
      useNotificationPreferences: jest.requireActual(
        '@/features/settings/stores/NotificationPreferencesStore'
      ).useNotificationPreferences,
      useBackupRowDate: () => ({ kind: 'never' }),
      useAccountScreen: () => ({ data: undefined, reload: () => undefined }),
      useExperimental: () => false,
      useAutoBackupEnabled: () => true,
      useBackupPausedForKey: () => false,
      ActivityHistoryRow: () =>
        jest.requireActual('react').createElement('View', { testID: 'history-row-stub' }),
      EditScreensRow: () => null,
      RecordingPermissionSection: jest.requireActual(
        '@/features/settings/components/RecordingPermissionSection'
      ).RecordingPermissionSection,
      useAppStorageBytes: jest.requireActual('@/features/settings/hooks/useAppStorageBytes')
        .useAppStorageBytes,
      settingsStyles: jest.requireActual('@/features/settings/components/settingsStyles')
        .settingsStyles,
      SettingsCard: jest.requireActual('@/features/settings/components/SettingsCard').SettingsCard,
      SupportSection: () => null,
      FooterSection: jest.requireActual('@/features/settings/components/FooterSection')
        .FooterSection,
      DeveloperSection: jest.requireActual('@/features/settings/components/DeveloperSection')
        .DeveloperSection,
    }),
    () => ({
      mapsHubSubtitle: () => '',
      AccountInitials: jest.requireActual('@/features/settings/components/AccountInitials')
        .AccountInitials,
      accountSubtitle: jest.requireActual('@/features/settings/lib/accountSubtitle')
        .accountSubtitle,
      SettingsScreen: jest.requireActual('@/features/settings/components/SettingsScreen')
        .SettingsScreen,
      BackupDestinations: () => null,
      BackupExport: () => null,
      BackupRestore: () => null,
      BackupHistoryScreen: () => null,
      OfflineRow: () => null,
      useMapPreferences: (...args: unknown[]) =>
        jest
          .requireMock('@/features/settings/stores/MapPreferencesContext')
          .useMapPreferences(...args),
      useDashboardPreferences: jest.requireActual(
        '@/features/settings/stores/summaryCardPreferences'
      ).useDashboardPreferences,
      useNotificationPreferences: jest.requireActual(
        '@/features/settings/stores/NotificationPreferencesStore'
      ).useNotificationPreferences,
      useBackupRowDate: () => ({ kind: 'never' }),
      useBackupPausedForKey: () => false,
      useAccountScreen: () => ({ data: undefined, reload: () => undefined }),
      useExperimental: () => false,
      useAutoBackupEnabled: () => true,
      ActivityHistoryRow: () =>
        jest.requireActual('react').createElement('View', { testID: 'history-row-stub' }),
      EditScreensRow: () => null,
      RecordingPermissionSection: jest.requireActual(
        '@/features/settings/components/RecordingPermissionSection'
      ).RecordingPermissionSection,
      useAppStorageBytes: jest.requireActual('@/features/settings/hooks/useAppStorageBytes')
        .useAppStorageBytes,
      settingsStyles: jest.requireActual('@/features/settings/components/settingsStyles')
        .settingsStyles,
      SettingsCard: jest.requireActual('@/features/settings/components/SettingsCard').SettingsCard,
      SupportSection: () => null,
      FooterSection: jest.requireActual('@/features/settings/components/FooterSection')
        .FooterSection,
      DeveloperSection: jest.requireActual('@/features/settings/components/DeveloperSection')
        .DeveloperSection,
    }),
  ])
);

jest.mock('@/shared/app/navigation', () =>
  require('../__shared__/moduleVariants').variants(
    '@/shared/app/navigation',
    [
      () => jest.requireActual('@/shared/app/navigation'),
      () => ({
        ...jest.requireActual('@/shared/app/navigation'),
        navigateTo: (...a: unknown[]) => mockNavigateTo(...a),
      }),
    ],
    1
  )
);

const readRow = backupRowDate as jest.MockedFunction<() => BackupRowDate>;

const readEnabled = isAutoBackupEnabled as jest.MockedFunction<() => boolean>;

const readPaused = isBackupPausedForRecoveryKey as jest.MockedFunction<() => boolean>;

function japaneseDay(ms: number): string {
  return new Intl.DateTimeFormat('ja', { month: 'short', day: 'numeric', year: 'numeric' }).format(
    new Date(ms)
  );
}

function backupSubtitleNode(screen: Awaited<ReturnType<typeof render>>) {
  const row = screen.getByTestId('settings-nav-backup');
  const lines = within(row).getAllByText(/.+/);
  return lines[lines.length - 1];
}

function backupSubtitle(screen: Awaited<ReturnType<typeof render>>): string {
  return String(backupSubtitleNode(screen).props.children);
}

const mockNavigateTo = jest.fn();

function signIn(authMethod: 'oauth' | 'apiKey' | 'demo') {
  useAuthStore.setState({ authMethod });
}

afterAll(settleVariants);

describe('settingsBackupSubtitle', () => {
  beforeAll(() => {
    useVariant('@/i18n', 0);
    useVariant('@/features/settings/lib/autobackup', 0);
    useVariant('@/features/settings', 0);
    useVariant('@/shared/app/navigation', 0);
  });

  /**
   * Scenario: the athlete runs a backup, comes back to Settings and the screen
   * re-renders for some other reason.
   *
   * Expected behaviour: the auto-backup row's subtitle shows the new backup date.
   * It was memoised on the translation function alone, so the date it read at
   * mount stood for the life of the screen.
   */

  // i18next hands back the same `t` on every render unless the language changes,
  // so the stub must too: a fresh function per render invalidates any memo keyed
  // on it and hides exactly the staleness this file is about.

  beforeEach(() => {
    readEnabled.mockReturnValue(true);
    readPaused.mockReturnValue(false);
  });

  /** The nav row renders its title then its subtitle, so the subtitle is the last line. */
  /** A backup date as the Japanese app language writes a day: "2026年1月15日". */

  describe('Settings auto-backup subtitle', () => {
    it('picks up a backup taken since the screen mounted', async () => {
      const first = Date.UTC(2026, 0, 15, 12);
      const second = Date.UTC(2026, 5, 20, 12);
      readRow.mockReturnValue({ kind: 'date', at: first });
      const screen = await render(<SettingsScreen />);
      expect(backupSubtitle(screen)).toBe(japaneseDay(first));

      readRow.mockReturnValue({ kind: 'date', at: second });
      await screen.rerender(<SettingsScreen />);
      expect(backupSubtitle(screen)).toBe(japaneseDay(second));
    });

    it('says never when a place set up has not yet taken a copy', async () => {
      readRow.mockReturnValue({ kind: 'never' });
      const screen = await render(<SettingsScreen />);
      expect(backupSubtitle(screen)).toBe('backup.lastBackupNever');
    });

    it('says the backup is on this phone only when no place off the phone is set up', async () => {
      readRow.mockReturnValue({ kind: 'phoneOnly' });
      const screen = await render(<SettingsScreen />);
      expect(backupSubtitle(screen)).toBe('backup.onPhoneOnly');
    });

    it('says off when auto backup is off, even after a manual backup', async () => {
      readEnabled.mockReturnValue(false);
      readRow.mockReturnValue({ kind: 'date', at: Date.UTC(2026, 0, 15, 12) });
      const screen = await render(<SettingsScreen />);
      expect(backupSubtitle(screen)).toBe('common.off');
    });

    it('says the backup is paused for the recovery key in place of the date', async () => {
      readPaused.mockReturnValue(true);
      readRow.mockReturnValue({ kind: 'date', at: Date.UTC(2026, 0, 15, 12) });
      const screen = await render(<SettingsScreen />);
      expect(backupSubtitle(screen)).toBe('backup.pausedForKey');
    });

    it('draws the backup row in the danger tone while the recovery key holds backups', async () => {
      readPaused.mockReturnValue(true);
      readRow.mockReturnValue({ kind: 'date', at: Date.UTC(2026, 0, 15, 12) });
      const screen = await render(<SettingsScreen />);
      const row = screen.getByTestId('settings-nav-backup');
      expect(backupSubtitleNode(screen)).toHaveStyle({ color: colors.errorText });
      expect(within(row).UNSAFE_getByProps({ name: 'cloud-sync-outline' }).props.color).toBe(
        colors.errorText
      );
    });

    it('draws the backup row in its ordinary tone when the pause is not in force', async () => {
      readRow.mockReturnValue({ kind: 'date', at: Date.UTC(2026, 0, 15, 12) });
      const screen = await render(<SettingsScreen />);
      const row = screen.getByTestId('settings-nav-backup');
      expect(backupSubtitleNode(screen)).not.toHaveStyle({ color: colors.errorText });
      expect(within(row).UNSAFE_getByProps({ name: 'cloud-sync-outline' }).props.color).not.toBe(
        colors.errorText
      );

      readEnabled.mockReturnValue(false);
      await screen.rerender(<SettingsScreen />);
      expect(backupSubtitleNode(screen)).not.toHaveStyle({ color: colors.errorText });
    });
  });
});

describe('settingsRecordingPermission', () => {
  beforeAll(() => {
    useVariant('@/i18n', 1);
    useVariant('@/features/settings/lib/autobackup', 1);
    useVariant('@/features/settings', 1);
    useVariant('@/shared/app/navigation', 1);
  });

  /**
   * Scenario: an OAuth athlete whose token predates the write scope cannot upload
   * a recording. The only prompt was a dismissible banner on the recordings
   * screen, so once dismissed there was nowhere to grant access from.
   *
   * Expected behaviour: Settings carries a Recording group linking to recording
   * settings, where the grant control sits beside Auto-upload, whenever an OAuth
   * athlete has no confirmed write permission, and carries nothing when the
   * permission is confirmed or the athlete signed in with an API key.
   */

  // The binding registers a TurboModule at import time. A hook on this screen's
  // import path compares against one of its generated enums, so the stub is the
  // module here.

  describe('Settings recording permission', () => {
    beforeEach(() => {
      mockNavigateTo.mockClear();
      useUploadPermissionStore.setState({ hasWritePermission: null, isLoaded: true });
      signIn('oauth');
    });

    it('links to recording settings when an OAuth token has no confirmed write permission', async () => {
      const { getByTestId, queryByTestId } = await render(<SettingsScreen />);
      expect(queryByTestId('settings-grant-access')).toBeNull();
      fireEvent.press(getByTestId('settings-recording-permission-link'));
      expect(mockNavigateTo).toHaveBeenCalledWith('/recording-settings');
    });
  });
});

describe('sourceHubBadge', () => {
  beforeAll(() => {
    useVariant('@/i18n', 1);
    useVariant('@/features/settings/lib/autobackup', 1);
    useVariant('@/features/settings', 2);
    useVariant('@/shared/app/navigation', 1);
  });

  /**
   * Scenario: the settings hub's account row on a session with no provider.
   *
   * Expected behaviour: a demo session, or one with no method, has no subtitle, because
   * the banner already says Demo mode.
   */

  // The binding registers a TurboModule at import time. A hook on this screen's
  // import path compares against one of its generated enums, so the stub is the
  // module here.

  it.each<AuthMethod>(['demo', null])(
    'does not name demo mode on the account row for a %s session',
    async (authMethod) => {
      useAuthStore.setState({ authMethod });
      const tree = await render(<SettingsScreen />);
      expect(tree.queryByText('settings.authDemo')).toBeNull();
    }
  );
});

describe('the activity history row', () => {
  beforeAll(() => {
    useVariant('@/i18n', 1);
    useVariant('@/features/settings/lib/autobackup', 1);
    useVariant('@/features/settings', 1);
    useVariant('@/shared/app/navigation', 1);
  });

  it.each([
    ['intervals.icu', [FfiSourceKind.Intervals], true],
    ['intervals.icu beside Garmin', [FfiSourceKind.Intervals, FfiSourceKind.Garmin], true],
    ['Garmin alone', [FfiSourceKind.Garmin], false],
    ['files alone', [FfiSourceKind.Files], false],
  ])('is drawn for %s only where history is fetched over a range', async (_n, kinds, drawn) => {
    holdSources(...kinds);

    const tree = await render(<SettingsScreen />);

    expect(tree.queryByTestId('history-row-stub') !== null).toBe(drawn);
  });
});

describe('the crash log row', () => {
  it('is one row, and it opens the crash log sheet', async () => {
    const openSheet = jest.spyOn(sheetRequest, 'openSheet');
    const tree = await render(<SettingsScreen />);
    expect(tree.queryByTestId('support-crash-log')).toBeNull();
    fireEvent.press(tree.getByTestId('support-view-crash-log'));
    expect(openSheet).toHaveBeenCalledWith('sheets/crash-log', null);
    openSheet.mockRestore();
  });
});

describe('the form display row', () => {
  it('is not drawn when no connected source brings fitness', async () => {
    mockHasFitnessSource = false;
    const tree = await render(
      <DisplaySettings
        themePreference="system"
        onThemeChange={jest.fn()}
        unitPreference="auto"
        onUnitChange={jest.fn()}
        formDisplay="auto"
        onFormDisplayChange={jest.fn()}
        profileFormAsPercent={null}
        resolvedUnitSystem={null}
        primarySport="Cycling"
        onSportChange={jest.fn()}
        language="en-GB"
      />
    );
    expect(tree.queryByTestId('settings-form-display-toggle')).toBeNull();
    expect(tree.queryByTestId('settings-unit-toggle')).not.toBeNull();
    mockHasFitnessSource = true;
  });
});

describe('settings sub-screens', () => {
  it.each([
    ['backup-destinations', BackupDestinationsRoute],
    ['backup-export', BackupExportRoute],
    ['backup-restore', BackupRestoreRoute],
    ['backup-history', BackupHistoryRoute],
  ] as [string, React.ComponentType][])(
    '%s sits in the settings scaffold',
    async (_name, Route) => {
      const view = await render(<Route />);
      const content = StyleSheet.flatten(
        view.UNSAFE_getByType(ScrollView).props.contentContainerStyle
      );
      expect(content.paddingTop).toBe(spacing.md);
      expect(content.paddingBottom).toBeGreaterThanOrEqual(spacing.xl);
    }
  );
});
