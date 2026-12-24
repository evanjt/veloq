// Mock split: @/shared/app/navigation, @/features/settings and @/i18n differ at load from the variants settingsScreen.test.tsx already switches between
import { render, fireEvent } from '@testing-library/react-native';
import SettingsScreen from '@/app/(tabs)/settings';
import { navigateTo } from '@/shared/app/navigation';
import { useSensorStore } from '@/features/sensors/store';
import { useRecordingPreferences } from '@/features/recording/stores/RecordingPreferencesStore';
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
      useBackupRowDate: () => ({ kind: 'never' }),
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
      useBackupRowDate: () => ({ kind: 'never' }),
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
  });
});
