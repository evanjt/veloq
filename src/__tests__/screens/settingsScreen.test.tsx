import React from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import { render, within, act, fireEvent, waitFor } from '@testing-library/react-native';
import { spacing } from '@/theme';
import SettingsScreen from '@/app/(tabs)/settings';
import BackupDestinationsRoute from '@/app/backup-destinations';
import BackupExportRoute from '@/app/backup-export';
import BackupRestoreRoute from '@/app/backup-restore';
import BackupHistoryRoute from '@/app/backup-history';
import {
  getLastBackupTimestamp,
  isAutoBackupEnabled,
  isBackupPausedForRecoveryKey,
} from '@/features/settings/lib/autobackup';
import { useAuthStore, type AuthMethod } from '@/shared/app/AuthStore';
import { useUploadPermissionStore } from '@/features/recording/stores/UploadPermissionStore';
import { useDebugStore } from '@/features/settings/stores/DebugStore';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';
import { FfiSourceKind } from 'veloqrs';
import { holdSources } from '../__shared__/librarySources';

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
      getLastBackupTimestamp: jest.fn(),
      isAutoBackupEnabled: jest.fn(),
      isBackupPausedForRecoveryKey: jest.fn(),
    }),
    () => ({
      getLastBackupTimestamp: jest.fn().mockResolvedValue(null),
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
      useLastBackupTimestamp: () =>
        jest.requireMock('@/features/settings/lib/autobackup').getLastBackupTimestamp(),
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
      useLastBackupTimestamp: () => null,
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
      useLastBackupTimestamp: () => null,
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

const readTimestamp = getLastBackupTimestamp as jest.MockedFunction<() => number | null>;

const readEnabled = isAutoBackupEnabled as jest.MockedFunction<() => boolean>;

const readPaused = isBackupPausedForRecoveryKey as jest.MockedFunction<() => boolean>;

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

    vaultIt('waits for permission hydration before pointing at the grant', async () => {
      useUploadPermissionStore.getState().reset();
      const { queryByTestId, getByTestId } = await render(<SettingsScreen />);
      expect(queryByTestId('settings-recording-permission-link')).toBeNull();

      await act(() => useUploadPermissionStore.getState().setFromOAuthScope(''));
      expect(getByTestId('settings-recording-permission-link')).toBeTruthy();
    });

    it('links to recording settings when an OAuth token has no confirmed write permission', async () => {
      const { getByTestId, queryByTestId } = await render(<SettingsScreen />);
      expect(queryByTestId('settings-grant-access')).toBeNull();
      fireEvent.press(getByTestId('settings-recording-permission-link'));
      expect(mockNavigateTo).toHaveBeenCalledWith('/recording-settings');
    });

    vaultIt('puts the notice above every group, under the account card', async () => {
      const { toJSON } = await render(<SettingsScreen />);
      const order: string[] = [];
      const walk = (node: unknown): void => {
        if (Array.isArray(node)) {
          node.forEach(walk);
          return;
        }
        if (!node || typeof node !== 'object') {
          return;
        }
        const el = node as { props?: Record<string, unknown>; children?: unknown };
        const id = el.props?.testID;
        if (
          typeof id === 'string' &&
          /^settings-(account-row|group-|recording-permission)/.test(id)
        ) {
          order.push(id);
        }
        walk(el.children);
      };
      walk(toJSON());
      expect(order.slice(0, 3)).toEqual([
        'settings-account-row',
        'settings-recording-permission-link',
        'settings-group-shows',
      ]);
    });

    vaultIt('links there when the write scope was explicitly refused', async () => {
      useUploadPermissionStore.setState({ hasWritePermission: false });
      const { getByTestId } = await render(<SettingsScreen />);
      expect(getByTestId('settings-recording-permission-link')).toBeTruthy();
    });

    vaultIt('says nothing once the write permission is confirmed', async () => {
      useUploadPermissionStore.setState({ hasWritePermission: true });
      const { queryByTestId } = await render(<SettingsScreen />);
      expect(queryByTestId('settings-recording-permission-link')).toBeNull();
    });

    vaultIt.each(['apiKey', 'demo'] as const)(
      'says nothing for a %s sign-in',
      async (authMethod) => {
        signIn(authMethod);
        const { queryByTestId } = await render(<SettingsScreen />);
        expect(queryByTestId('settings-recording-permission-link')).toBeNull();
      }
    );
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

describe('settings spacing', () => {
  beforeAll(() => {
    useVariant('@/i18n', 1);
    useVariant('@/features/settings/lib/autobackup', 1);
    useVariant('@/features/settings', 1);
    useVariant('@/shared/app/navigation', 1);
  });

  /**
   * Scenario: the hub and its sub-screens set their own gaps, so the first card sat flush under
   * the header on the hub and each group label added 24 dp above and 8 dp below itself, which put
   * 64 dp between two sections.
   *
   * Expected behaviour: the hub's first card sits 16 dp under the header, and every group label
   * sits flush under the card above it, with 16 dp between the label and the card below it.
   */
  vaultIt('starts the hub 16 dp under the header', async () => {
    const { getByTestId } = await render(<SettingsScreen />);

    const content = StyleSheet.flatten(
      getByTestId('settings-scrollview').props.contentContainerStyle
    );
    expect(content.paddingTop).toBe(spacing.md);
  });

  vaultIt(
    'sets each group label flush under the card above and 16 dp above the card below',
    async () => {
      const { getByTestId } = await render(<SettingsScreen />);

      const label = StyleSheet.flatten(getByTestId('settings-group-shows').props.style);
      expect(label.marginTop).toBe(0);
      expect(label.marginBottom).toBe(spacing.md);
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

/** Every test id the tree draws, in render order. */
function testIdsInOrder(node: unknown): string[] {
  if (Array.isArray(node)) return node.flatMap(testIdsInOrder);
  if (!node || typeof node !== 'object') return [];
  const el = node as { props?: Record<string, unknown>; children?: unknown };
  const own = typeof el.props?.testID === 'string' ? [el.props.testID] : [];
  return [...own, ...testIdsInOrder(el.children)];
}

/** The experimental row's subtitle: its title comes first, so the subtitle is the last line. */
function experimentalSubtitle(screen: Awaited<ReturnType<typeof render>>): string {
  const row = screen.getByTestId('settings-nav-experimental');
  const lines = within(row).getAllByText(/.+/);
  return String(lines[lines.length - 1].props.children);
}

describe('the settings hub developer group', () => {
  beforeAll(() => {
    useVariant('@/i18n', 1);
    useVariant('@/features/settings/lib/autobackup', 1);
    useVariant('@/features/settings', 1);
    useVariant('@/shared/app/navigation', 1);
  });

  /**
   * Scenario: the developer rows sat on About, three levels from the settings hub, and the
   * version line that unlocks the debug switch was there with them.
   *
   * Expected behaviour: the hub ends with a developer group, Experimental features first and the
   * crash log after it, then the debug switch and the dashboard once unlocked. The version line is
   * the last thing on the hub, and five taps on it unlock the debug switch.
   */

  beforeEach(() => {
    mockNavigateTo.mockClear();
    mockExpoConfig.extra = {};
    useDebugStore.setState({ unlocked: false, enabled: false, experimentalFeatures: {} });
  });

  vaultIt('opens the experimental page from its row on the hub', async () => {
    const screen = await render(<SettingsScreen />);
    fireEvent.press(screen.getByTestId('settings-nav-experimental'));
    expect(mockNavigateTo).toHaveBeenCalledWith('/experimental');
  });

  vaultIt.each([
    ['locked', { unlocked: false, enabled: false }],
    ['unlocked', { unlocked: true, enabled: false }],
  ])('shows the experimental row with debug %s and no feature on', async (_state, debug) => {
    useDebugStore.setState(debug);
    const screen = await render(<SettingsScreen />);
    expect(screen.getByTestId('settings-nav-experimental')).toBeTruthy();
  });

  vaultIt('draws the experimental row after the About row and before the crash log', async () => {
    const screen = await render(<SettingsScreen />);
    const ids = testIdsInOrder(screen.toJSON());
    expect(ids.indexOf('settings-about')).toBeLessThan(ids.indexOf('settings-nav-experimental'));
    expect(ids.indexOf('settings-nav-experimental')).toBeLessThan(ids.indexOf('support-crash-log'));
  });

  vaultIt('ends the hub with the version line', async () => {
    const screen = await render(<SettingsScreen />);
    expect(testIdsInOrder(screen.toJSON()).at(-1)).toBe('settings-version-text');
  });

  vaultIt('says off on the experimental row while no feature is on', async () => {
    const screen = await render(<SettingsScreen />);
    expect(experimentalSubtitle(screen)).toBe('common.off');
  });

  vaultIt('counts the features on, and follows a change without a remount', async () => {
    const screen = await render(<SettingsScreen />);

    act(() => {
      useDebugStore.setState({
        experimentalFeatures: { sectionCorrelations: true, climbingBests: true },
      });
    });
    expect(experimentalSubtitle(screen)).toBe('experimental.onCount:{"count":2}');

    act(() => {
      useDebugStore.setState({ experimentalFeatures: {} });
    });
    expect(experimentalSubtitle(screen)).toBe('common.off');
  });

  vaultIt('names the commit the build was made from on the version line', async () => {
    mockExpoConfig.extra = { buildCommit: 'c0ffee123' };
    const screen = await render(<SettingsScreen />);
    expect(screen.getByText(/0\.9\.3 \(c0ffee123\)/)).toBeTruthy();
  });

  vaultIt('names the whole version line to a screen reader', async () => {
    mockExpoConfig.extra = { buildCommit: 'a8f276dff' };
    const screen = await render(<SettingsScreen />);
    expect(screen.getByRole('button', { name: /0\.9\.3/ }).props.accessibilityLabel).toBe(
      'about.version 0.9.3 (a8f276dff)'
    );
  });

  vaultIt('is the version alone when the build carries no stamp', async () => {
    const screen = await render(<SettingsScreen />);
    expect(screen.getByText(/0\.9\.3/)).toBeTruthy();
    expect(screen.queryByText(/0\.9\.3 \(/)).toBeNull();
  });

  vaultIt('unlocks the debug switch after five taps on the version line and not four', async () => {
    const screen = await render(<SettingsScreen />);

    for (let i = 0; i < 4; i++) fireEvent.press(screen.getByTestId('settings-version-text'));
    expect(screen.queryByTestId('settings-debug-switch')).toBeNull();

    fireEvent.press(screen.getByTestId('settings-version-text'));
    expect(screen.queryByTestId('settings-debug-switch')).toBeTruthy();
  });

  vaultIt('unlocks when each tap follows the last by a UI-driver gap of 4.4 seconds', async () => {
    jest.useFakeTimers();
    try {
      const screen = await render(<SettingsScreen />);
      for (let i = 0; i < 5; i++) {
        fireEvent.press(screen.getByTestId('settings-version-text'));
        await act(async () => {
          jest.advanceTimersByTime(4400);
        });
      }
      expect(screen.queryByTestId('settings-debug-switch')).toBeTruthy();
    } finally {
      jest.useRealTimers();
    }
  });

  vaultIt('reveals the developer dashboard once the debug switch is on', async () => {
    useDebugStore.setState({ unlocked: true, enabled: false });
    const screen = await render(<SettingsScreen />);
    expect(screen.queryByTestId('settings-developer-dashboard-link')).toBeNull();

    fireEvent.press(screen.getByTestId('settings-debug-switch'));
    await waitFor(() =>
      expect(screen.getByTestId('settings-developer-dashboard-link')).toBeTruthy()
    );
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
