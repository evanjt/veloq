import React from 'react';
import { AppState, Platform, type AppStateStatus } from 'react-native';
import { act, render, screen } from '@testing-library/react-native';
import { BatteryOptimisationNudge } from '@/features/recording/components/BatteryOptimisationNudge';
import { batteryOptimisationExempt } from '@/features/recording/lib/recordingNotification';
import { PermissionUpgradeBanner } from '@/features/recording/components/PermissionUpgradeBanner';
import { noticePalette } from '@/shared/ui/NoticeBanner';
import { textCount, themed, underBar } from '../__shared__/drawnContrast';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';

jest.mock('react-i18next', () => require('../__shared__/i18nMock').fallbackOrKey());

jest.mock('@/shared/app', () =>
  require('../__shared__/moduleVariants').variants('@/shared/app', [
    () => ({ useTheme: () => ({ isDark: false }) }),
    () => ({ useTheme: () => ({ isDark: true }) }),
  ])
);

jest.mock('@/shared/ui/Button', () => {
  const { View } = require('react-native');
  return { ...jest.requireActual('@/shared/ui/Button'), Button: () => <View /> };
});

jest.mock('@/features/recording/lib/recordingNotification', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/recording/lib/recordingNotification',
    [
      () => ({
        batteryOptimisationExempt: jest.fn(),
      }),
      () => jest.requireActual('@/features/recording/lib/recordingNotification'),
    ]
  )
);

jest.mock('@/features/recording/stores/RecordingPreferencesStore', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/recording/stores/RecordingPreferencesStore',
    [
      () => ({
        useRecordingPreferences: (selector: (s: Record<string, unknown>) => unknown) =>
          selector(preferences),
      }),
      () => ({
        useRecordingPreferences: (selector: (s: Record<string, unknown>) => unknown) =>
          selector({
            batteryOptDismissed: false,
            isLoaded: true,
            dismissBatteryOptNudge: () => {},
          }),
      }),
    ]
  )
);

jest.mock('@tanstack/react-query', () =>
  require('../__shared__/moduleVariants').variants('@tanstack/react-query', [
    () => jest.requireActual('@tanstack/react-query'),
    () => {
      const actual = jest.requireActual('@tanstack/react-query');
      const queryClient = new actual.QueryClient();
      return { ...actual, useQueryClient: () => queryClient };
    },
  ])
);

jest.mock('@/shared/app/AuthStore', () =>
  require('../__shared__/moduleVariants').variants('@/shared/app/AuthStore', [
    () => jest.requireActual('@/shared/app/AuthStore'),
    () => ({
      useAuthStore: (selector: (s: Record<string, unknown>) => unknown) =>
        selector({ authMethod: 'oauth' }),
    }),
  ])
);

jest.mock('@/features/recording/stores/UploadPermissionStore', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/recording/stores/UploadPermissionStore',
    [
      () => jest.requireActual('@/features/recording/stores/UploadPermissionStore'),
      () => ({
        useUploadPermissionStore: (selector: (s: Record<string, unknown>) => unknown) =>
          selector({ hasWritePermission: false, bannerDismissed: false, dismissBanner: () => {} }),
      }),
    ]
  )
);

jest.mock('@/features/recording/hooks/usePermissionUpgrade', () =>
  require('../__shared__/moduleVariants').variants(
    '@/features/recording/hooks/usePermissionUpgrade',
    [
      () => jest.requireActual('@/features/recording/hooks/usePermissionUpgrade'),
      () => ({
        usePermissionUpgrade: () => ({
          upgradePermissions: () => {},
          isUpgrading: false,
          error: 'The permission request was refused.',
        }),
      }),
    ]
  )
);

const preferences = {
  batteryOptDismissed: false,
  isLoaded: true,
  dismissBatteryOptNudge: () => {},
};

const exempt = batteryOptimisationExempt as jest.MockedFunction<typeof batteryOptimisationExempt>;

const appStateListeners: ((state: AppStateStatus) => void)[] = [];

const originalOS = Platform.OS;

function emitAppState(state: AppStateStatus) {
  act(() => {
    for (const listener of [...appStateListeners]) listener(state);
  });
}

const AMBER_GROUND = noticePalette('warning', true).bg;

afterAll(settleVariants);

describe('batteryOptimisationExempt', () => {
  beforeAll(() => {
    useVariant('@/shared/app', 0);
    useVariant('@/features/recording/lib/recordingNotification', 0);
    useVariant('@/features/recording/stores/RecordingPreferencesStore', 0);
    useVariant('@tanstack/react-query', 0);
    useVariant('@/shared/app/AuthStore', 0);
    useVariant('@/features/recording/stores/UploadPermissionStore', 0);
    useVariant('@/features/recording/hooks/usePermissionUpgrade', 0);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  /**
   * Scenario: the record screen nudges the athlete to take the app off battery
   * optimisation, and the athlete has already done so, or does it from the nudge
   * and comes back.
   *
   * Expected behaviour: the nudge asks Android whether the app is exempt and
   * renders nothing when it is, and asks again on every return to the app. Where
   * there is no answer to read, it still shows until dismissed.
   */

  beforeEach(() => {
    jest.clearAllMocks();
    Platform.OS = 'android';
    preferences.batteryOptDismissed = false;
    appStateListeners.length = 0;
    jest.spyOn(AppState, 'addEventListener').mockImplementation(((
      _event: string,
      listener: (state: AppStateStatus) => void
    ) => {
      appStateListeners.push(listener);
      return {
        remove: () => {
          appStateListeners.splice(appStateListeners.indexOf(listener), 1);
        },
      };
    }) as never);
  });

  afterEach(() => {
    Platform.OS = originalOS;
  });

  describe('the battery optimisation nudge', () => {
    it('renders nothing when the app is already exempt', async () => {
      exempt.mockReturnValue(true);
      await render(<BatteryOptimisationNudge />);

      expect(screen.queryByTestId('battery-opt-nudge')).toBeNull();
    });

    it('shows while the app is still optimised', async () => {
      exempt.mockReturnValue(false);
      await render(<BatteryOptimisationNudge />);

      expect(screen.getByTestId('battery-opt-nudge')).toBeTruthy();
    });

    it('shows when there is no answer to read', async () => {
      exempt.mockReturnValue(null);
      await render(<BatteryOptimisationNudge />);

      expect(screen.getByTestId('battery-opt-nudge')).toBeTruthy();
    });

    it('clears on the return from settings where the exemption was granted', async () => {
      exempt.mockReturnValue(false);
      await render(<BatteryOptimisationNudge />);
      expect(screen.getByTestId('battery-opt-nudge')).toBeTruthy();

      exempt.mockReturnValue(true);
      emitAppState('background');
      expect(screen.getByTestId('battery-opt-nudge')).toBeTruthy();
      emitAppState('active');

      expect(screen.queryByTestId('battery-opt-nudge')).toBeNull();
    });

    it('comes back when the exemption is taken away while the app was away', async () => {
      exempt.mockReturnValue(true);
      await render(<BatteryOptimisationNudge />);
      expect(screen.queryByTestId('battery-opt-nudge')).toBeNull();

      exempt.mockReturnValue(false);
      emitAppState('active');

      expect(screen.getByTestId('battery-opt-nudge')).toBeTruthy();
    });

    it('stays dismissed whatever the exemption reads', async () => {
      preferences.batteryOptDismissed = true;
      exempt.mockReturnValue(false);
      await render(<BatteryOptimisationNudge />);

      expect(screen.queryByTestId('battery-opt-nudge')).toBeNull();
    });

    it('reads nothing off Android', async () => {
      Platform.OS = 'ios';
      await render(<BatteryOptimisationNudge />);

      expect(screen.queryByTestId('battery-opt-nudge')).toBeNull();
      expect(exempt).not.toHaveBeenCalled();
      expect(appStateListeners).toHaveLength(0);
    });
  });
});

describe('recordingBannerDarkInk', () => {
  beforeAll(() => {
    useVariant('@/shared/app', 1);
    useVariant('@/features/recording/lib/recordingNotification', 1);
    useVariant('@/features/recording/stores/RecordingPreferencesStore', 1);
    useVariant('@tanstack/react-query', 1);
    useVariant('@/shared/app/AuthStore', 1);
    useVariant('@/features/recording/stores/UploadPermissionStore', 1);
    useVariant('@/features/recording/hooks/usePermissionUpgrade', 1);
  });

  /**
   * Scenario: the battery nudge and the upload permission banner sit on an amber
   * ground in the dark theme, and drew their words and close mark in the light
   * theme's deep amber, about 2:1 on that ground.
   *
   * Expected behaviour: with the dark theme active, every text colour each banner
   * resolves clears 4.5:1 on the warning ground, and every icon 3:1. The buttons
   * draw on their own fill and are measured with the button.
   */

  /** The warning ground both banners sit on in the dark theme. */

  describe('the recording banners in the dark theme', () => {
    const originalOS = Platform.OS;

    beforeEach(() => {
      Platform.OS = 'android';
    });

    afterEach(() => {
      Platform.OS = originalOS;
    });

    it('draws the battery nudge words and close mark clear of their bars', async () => {
      await render(themed(<BatteryOptimisationNudge />, true));

      expect(screen.getByTestId('battery-opt-nudge')).toBeTruthy();
      expect(textCount()).toBeGreaterThan(0);
      expect(underBar(AMBER_GROUND)).toEqual([]);
    });

    it('draws the permission banner words, error and close mark clear of their bars', async () => {
      await render(themed(<PermissionUpgradeBanner />, true));

      expect(screen.getByTestId('permission-upgrade-banner')).toBeTruthy();
      expect(textCount()).toBeGreaterThan(1);
      expect(underBar(AMBER_GROUND)).toEqual([]);
    });
  });
});
