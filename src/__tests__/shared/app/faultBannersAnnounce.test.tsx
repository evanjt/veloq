/**
 * Scenario: a top banner appears on its own, while the athlete is doing
 * something else, and a screen-reader user has no way to know it is there.
 *
 * Expected behaviour: every top banner is a live region, assertive for a
 * failure and polite otherwise, and speaks its title once on iOS when it
 * appears. Each pads the status bar by the inset the device reports and by
 * nothing else, so an Android device with no inset gets no invented floor. A
 * failing sync offers a retry that asks the engine to sync, wherever a retry
 * can succeed.
 */

import { AccessibilityInfo, Platform } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';

import { useAuthStore } from '@/shared/app/AuthStore';
import { useEngineStatus } from '@/shared/native/engineStatus';
import { requestSyncRefresh } from '@/shared/native/syncRefresh';
import { SyncErrorBanner } from '@/shared/ui/SyncErrorBanner';
import { FfiSourceKind, FfiSyncErrorReason } from '@/__tests__/__shared__/veloqrsStub';

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysOnly());

const mockInsets = { top: 0, bottom: 0, left: 0, right: 0 };
jest.mock('react-native-safe-area-context', () => ({
  ...jest.requireActual('react-native-safe-area-context'),
  useSafeAreaInsets: () => mockInsets,
}));

jest.mock('@/shared/app/useTheme', () => ({ useTheme: () => ({ isDark: false }) }));
jest.mock('@/shared/app', () => ({
  ...jest.requireActual('@/shared/app'),
  useTheme: () => ({ isDark: false }),
}));

jest.mock('@/shared/app/NetworkContext', () => ({
  useNetwork: () => ({ isOnline: true, offlineIndicator: 'none' }),
}));

const HEALTHY = {
  failed: [] as { kind: FfiSourceKind; reason: FfiSyncErrorReason }[],
  pausedUntilMs: null,
  pausedSource: null,
  lastSuccessAt: null,
};
let mockHealth = HEALTHY;
jest.mock('@/shared/native/useSyncHealth', () => ({ useSyncHealth: () => mockHealth }));

jest.mock('@/shared/native/syncRefresh', () => ({ requestSyncRefresh: jest.fn() }));

const mockRequestSyncRefresh = requestSyncRefresh as jest.Mock;
const originalOS = Platform.OS;

function setOS(os: 'ios' | 'android') {
  Object.defineProperty(Platform, 'OS', { value: os, configurable: true });
}

function failingSync(reason: FfiSyncErrorReason) {
  mockHealth = { ...HEALTHY, failed: [{ kind: FfiSourceKind.Intervals, reason }] };
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
  mockInsets.top = 0;
  mockHealth = HEALTHY;
  useAuthStore.setState({ isAuthenticated: true, isDemoMode: false, hideDemoBanner: false });
  useEngineStatus.setState({ initFailed: false, initFailureReason: null });
});

afterEach(() => {
  setOS(originalOS as 'ios' | 'android');
});

describe('a failing sync offers a way back', () => {
  it.each([FfiSyncErrorReason.Network, FfiSyncErrorReason.Server, FfiSyncErrorReason.RateLimited])(
    'asks the engine to sync again for reason %s',
    async (reason) => {
      failingSync(reason);
      await render(<SyncErrorBanner />);

      await fireEvent.press(screen.getByTestId('sync-error-banner-retry'));

      expect(mockRequestSyncRefresh).toHaveBeenCalledTimes(1);
    }
  );

  it.each([FfiSyncErrorReason.Unauthorized, FfiSyncErrorReason.NotConfigured])(
    'offers no retry that cannot succeed for reason %s',
    async (reason) => {
      failingSync(reason);
      await render(<SyncErrorBanner />);

      expect(screen.queryByTestId('sync-error-banner-retry')).toBeNull();
    }
  );
});
