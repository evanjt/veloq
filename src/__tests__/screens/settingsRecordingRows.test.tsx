// Mock split: @/shared/app/navigation, @/features/settings and @/i18n differ at load from the variants settingsScreen.test.tsx already switches between
import React from 'react';
import { render, within, fireEvent } from '@testing-library/react-native';
import SettingsScreen from '@/app/(tabs)/settings';
import { navigateTo } from '@/shared/app/navigation';
import { useSensorStore } from '@/features/sensors/store';
import { useRecordingPreferences } from '@/features/recording/stores/RecordingPreferencesStore';
import { useAuthStore } from '@/shared/app/AuthStore';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';

jest.mock('react-i18next', () => require('../__shared__/i18nMock').fallbackOrKey());

jest.mock('@/shared/app/TopSafeAreaContext', () => ({
  ...jest.requireActual('@/shared/app/TopSafeAreaContext'),
  useTopSafeArea: () => ({ hasTopBanner: false, topInset: 0, screenEdges: [] }),
  useScreenSafeAreaEdges: () => [],
}));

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
      getLastBackupTimestamp: jest.fn().mockReturnValue(null),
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
      ActivityHistoryRow: () => null,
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
      FooterSection: () => null,
      DeveloperSection: () => null,
    }),
    () => ({
      mapsHubSubtitle: () => '',
      AccountInitials: jest.requireActual('@/features/settings/components/AccountInitials')
        .AccountInitials,
      accountSubtitle: jest.requireActual('@/features/settings/lib/accountSubtitle')
        .accountSubtitle,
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
      ActivityHistoryRow: () => null,
      EditScreensRow: () => null,
      OfflineRow: jest.requireActual('@/features/settings/components/OfflineRow').OfflineRow,
      RecordingPermissionSection: () => null,
      useAppStorageBytes: jest.requireActual('@/features/settings/hooks/useAppStorageBytes')
        .useAppStorageBytes,
      settingsStyles: jest.requireActual('@/features/settings/components/settingsStyles')
        .settingsStyles,
      SettingsCard: jest.requireActual('@/features/settings/components/SettingsCard').SettingsCard,
      SupportSection: () => null,
      FooterSection: () => null,
      DeveloperSection: () => null,
    }),
  ])
);

jest.mock('@/shared/app/navigation', () =>
  require('../__shared__/moduleVariants').variants('@/shared/app/navigation', [
    () => ({
      navigateTo: jest.fn(),
    }),
    () => ({
      ...jest.requireActual('@/shared/app/navigation'),
      navigateTo: jest.fn(),
    }),
  ])
);

jest.mock('@/shared/app/NetworkContext', () =>
  require('../__shared__/moduleVariants').variants(
    '@/shared/app/NetworkContext',
    [
      () => jest.requireActual('@/shared/app/NetworkContext'),
      () => ({
        ...jest.requireActual('@/shared/app/NetworkContext'),
        useIsOnline: () => mockOnline,
      }),
    ],
    1
  )
);

const go = navigateTo as jest.MockedFunction<typeof navigateTo>;

function subtitleOf(screen: Awaited<ReturnType<typeof render>>, testID: string): string {
  const row = screen.getByTestId(testID);
  const lines = within(row).getAllByText(/.+/);
  return String(lines[lines.length - 1].props.children);
}

function pair(count: number) {
  useSensorStore.setState({
    knownSensors: Array.from({ length: count }, (_, i) => ({
      id: `s${i}`,
      name: `Sensor ${i}`,
      kinds: ['heartRate' as const],
    })),
  });
}

let mockOnline = true;

const OFFLINE_ROW = 'settings-offline-row';

const ACCOUNT_ROW = 'settings-account-row';

function leadingRowOrder(tree: unknown): string[] {
  const order: string[] = [];
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (!node || typeof node !== 'object') return;
    const el = node as { props?: Record<string, unknown>; children?: unknown };
    const id = el.props?.testID;
    if (typeof id === 'string' && (id === OFFLINE_ROW || id === ACCOUNT_ROW)) {
      order.push(id);
    }
    walk(el.children);
  };
  walk(tree);
  return order;
}

afterAll(settleVariants);

describe('settingsRecordingRows', () => {
  beforeAll(() => {
    useVariant('@/features/settings/lib/autobackup', 0);
    useVariant('@/features/settings', 0);
    useVariant('@/shared/app/navigation', 0);
    useVariant('@/shared/app/NetworkContext', 0);
  });

  /**
   * Scenario: an athlete who has never opened the recorder wants to change a
   * recording preference, or pair a heart-rate strap before a ride.
   *
   * Expected behaviour: the settings hub lists both screens. They were reachable
   * only from the record screen and from inside recording settings, so neither
   * was discoverable from Settings at all.
   */

  /** The nav row renders its title then its subtitle, so the subtitle is the last line. */

  describe('Settings hub, recording and sensors', () => {
    beforeEach(() => {
      go.mockClear();
      pair(0);
      useRecordingPreferences.setState({ gpsAccuracyMode: 'balanced' });
    });

    it('lists recording settings and opens it', async () => {
      const screen = await render(<SettingsScreen />);
      await fireEvent.press(screen.getByTestId('settings-nav-recording'));
      expect(go).toHaveBeenCalledWith('/recording-settings');
    });

    it('lists sensors and opens the pairing screen', async () => {
      const screen = await render(<SettingsScreen />);
      await fireEvent.press(screen.getByTestId('settings-nav-sensors'));
      expect(go).toHaveBeenCalledWith('/sensor-settings');
    });

    vaultIt('previews the GPS accuracy the recorder is set to', async () => {
      const screen = await render(<SettingsScreen />);
      expect(subtitleOf(screen, 'settings-nav-recording')).toBe('recording.gpsModes.balanced');

      useRecordingPreferences.setState({ gpsAccuracyMode: 'batterySaver' });
      await screen.rerender(<SettingsScreen />);
      expect(subtitleOf(screen, 'settings-nav-recording')).toBe('recording.gpsModes.batterySaver');
    });

    vaultIt('says how many sensors are paired, and says so when none are', async () => {
      const screen = await render(<SettingsScreen />);
      expect(subtitleOf(screen, 'settings-nav-sensors')).toBe('sensors.nonePairedShort');

      pair(2);
      await screen.rerender(<SettingsScreen />);
      expect(subtitleOf(screen, 'settings-nav-sensors')).toBe('sensors.pairedCount');
    });
  });
});

vaultDescribe('settingsOfflineRow', () => {
  beforeAll(() => {
    useVariant('@/features/settings/lib/autobackup', 1);
    useVariant('@/features/settings', 1);
    useVariant('@/shared/app/navigation', 1);
    useVariant('@/shared/app/NetworkContext', 1);
  });

  /**
   * Scenario: the device loses its connection while the athlete is in Settings.
   *
   * Expected behaviour: while the device is offline, Settings opens on a row
   * saying so, above the account card, and the row says what still works. Online,
   * the row is absent and the screen starts on the account card as it always did.
   */

  /** The test IDs of the screen's leading rows, in the order they are drawn. */

  describe('Settings offline row', () => {
    beforeEach(() => {
      mockOnline = true;
      useAuthStore.setState({ authMethod: 'oauth' });
    });

    it('opens on the offline row, above the account card, while the device is offline', async () => {
      mockOnline = false;

      const { getByTestId, toJSON } = await render(<SettingsScreen />);

      expect(getByTestId(OFFLINE_ROW)).toBeTruthy();
      expect(leadingRowOrder(toJSON())).toEqual([OFFLINE_ROW, ACCOUNT_ROW]);
    });

    it('says what still works in the row, under the offline title', async () => {
      mockOnline = false;

      const { getByTestId, getByText } = await render(<SettingsScreen />);

      expect(within(getByTestId(OFFLINE_ROW)).getByText('emptyState.offline.title')).toBeTruthy();
      expect(getByText('settings.offlineRow.detail')).toBeTruthy();
    });

    it('draws no offline row while the device is online', async () => {
      const { queryByTestId, toJSON } = await render(<SettingsScreen />);

      expect(queryByTestId(OFFLINE_ROW)).toBeNull();
      expect(leadingRowOrder(toJSON())).toEqual([ACCOUNT_ROW]);
    });
  });
});
