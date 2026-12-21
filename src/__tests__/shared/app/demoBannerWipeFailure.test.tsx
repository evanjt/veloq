import { Alert } from 'react-native';
import { stubIdleScheduler } from '@/__tests__/__shared__/idleScheduler';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { DemoBanner } from '@/shared/app/DemoBanner';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app', [
    () => ({ useTheme: () => ({ isDark: false }) }),
    () => ({ useTheme: () => ({ isDark: mockIsDark }) }),
  ])
);

jest.mock('@/shared/app/AuthStore', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/AuthStore', [
    () => ({
      useAuthStore: (selector: (s: Record<string, unknown>) => unknown) =>
        selector({ isDemoMode: true, hideDemoBanner: false, exitDemoMode: mockExitDemoMode }),
      selectDemoBannerShown: (s: Record<string, unknown>) => s.isDemoMode && !s.hideDemoBanner,
    }),
    () => ({
      useAuthStore: (selector: (s: Record<string, unknown>) => unknown) =>
        selector({
          isDemoMode: true,
          hideDemoBanner: false,
          exitDemoMode: () => {},
        }),
      selectDemoBannerShown: (s: Record<string, unknown>) => s.isDemoMode && !s.hideDemoBanner,
    }),
  ])
);

jest.mock('@/shared/app/SyncDateRangeStore', () => ({
  useSyncDateRange: (selector: (s: Record<string, unknown>) => unknown) =>
    selector({ reset: () => {} }),
}));

jest.mock('@tanstack/react-query', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@tanstack/react-query', [
    () => ({
      ...jest.requireActual('@tanstack/react-query'),
      useQueryClient: () => ({ clear: () => {} }),
    }),
    () => ({
      ...jest.requireActual('@tanstack/react-query'),
      useQueryClient: () => ({}),
    }),
  ])
);

jest.mock('@/shared/storage', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/storage', [
    () => ({
      clearDemoData: (...args: unknown[]) => mockClearDemoData(...args),
    }),
    () => ({ clearDemoData: () => {} }),
  ])
);

jest.mock('@/shared/app/NetworkContext', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/app/NetworkContext',
    [
      () => jest.requireActual('@/shared/app/NetworkContext'),
      () => ({
        useNetwork: () => ({ isOnline: false, offlineIndicator: 'pill' }),
      }),
    ],
    1
  )
);

const mockClearDemoData = jest.fn();

const mockExitDemoMode = jest.fn();

async function tapAndSettle(): Promise<void> {
  const idle = stubIdleScheduler('immediate');
  try {
    const { getByTestId } = await render(<DemoBanner />);
    await fireEvent.press(getByTestId('demo-mode-sign-in'));
    await waitFor(() => expect(mockClearDemoData).toHaveBeenCalled());
    await act(async () => {});
  } finally {
    idle.restore();
  }
}

let mockIsDark = false;

afterAll(settleVariants);

describe('demoBannerWipeFailure', () => {
  beforeAll(() => {
    useVariant('@/shared/app', 0);
    useVariant('@/shared/app/AuthStore', 0);
    useVariant('@tanstack/react-query', 0);
    useVariant('@/shared/storage', 0);
    useVariant('@/shared/app/NetworkContext', 0);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  /**
   * Scenario: the athlete taps sign in on the demo banner, which signs them out
   * of demo mode at once and discards the fixtures after the navigation settles.
   * Expected behaviour: a discard that fails says so. The banner has already
   * gone, so a silent failure leaves the fixtures on disk with nothing on screen.
   */

  /** Tap the banner and let the deferred discard run to its end. */

  describe('leaving demo mode from the banner', () => {
    beforeEach(() => {
      jest.restoreAllMocks();
      jest.spyOn(Alert, 'alert').mockImplementation(() => {});
      mockClearDemoData.mockReset();
      mockExitDemoMode.mockReset();
    });

    it('says the fixtures could not be cleared when the wipe fails', async () => {
      mockClearDemoData.mockRejectedValue(
        new Error('Engine wipe stopped without finishing (idle)')
      );

      await tapAndSettle();

      expect(mockExitDemoMode).toHaveBeenCalledTimes(1);
      expect(mockClearDemoData).toHaveBeenCalledTimes(1);
      // No locale is loaded here, so the translator answers with the key.
      expect(Alert.alert).toHaveBeenCalledWith(
        'alerts.clearFailedTitle',
        'alerts.failedToClear',
        undefined,
        expect.objectContaining({ cancelable: true })
      );
    });
  });
});
