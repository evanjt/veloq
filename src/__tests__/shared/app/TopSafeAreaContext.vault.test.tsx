import React from 'react';
import { act, renderHook, fireEvent, render, screen } from '@testing-library/react-native';
import { useAuthStore } from '@/shared/app/AuthStore';
import { useEngineStatus } from '@/shared/native/engineStatus';
import { useTrackFetchNotice } from '@/features/routes/lib/trackFetchNotice';
import {
  TopSafeAreaProvider,
  useTopSafeArea,
  floatingPillTop,
} from '@/shared/app/TopSafeAreaContext';
import { StyleSheet } from 'react-native';
import { SyncState, FfiSyncStep } from 'veloqrs';
import { getEngine } from '@/shared/native/engine';
import { SyncErrorBanner } from '@/shared/ui/SyncErrorBanner';
import { FloatingPillStack } from '@/shared/ui/FloatingPillStack';
import { EngineInitBanner } from '@/shared/app/EngineInitBanner';
import { spacing } from '@/theme';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('react-native-safe-area-context', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-native-safe-area-context', [
    () => ({
      ...jest.requireActual('react-native-safe-area-context'),
      useSafeAreaInsets: () => ({ top: 40, bottom: 0, left: 0, right: 0 }),
    }),
    () => ({
      ...jest.requireActual('react-native-safe-area-context'),
      useSafeAreaInsets: () => ({ top: 47, bottom: 0, left: 0, right: 0 }),
    }),
    () => jest.requireActual('react-native-safe-area-context'),
  ])
);

jest.mock('@/shared/app/NetworkContext', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/NetworkContext', [
    () => ({
      useNetwork: () => ({
        isOnline: mockIsOnline,
        offlineIndicator: !mockIsOnline ? 'pill' : 'none',
      }),
      useIsOnline: () => mockIsOnline,
    }),
    () => ({
      useNetwork: () => ({
        isOnline: !mockOffline,
        offlineIndicator: mockOffline ? 'pill' : 'none',
      }),
      useIsOnline: () => !mockOffline,
    }),
    () => jest.requireActual('@/shared/app/NetworkContext'),
  ])
);

jest.mock('@/shared/native/useSyncHealth', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/useSyncHealth', [
    () => ({
      useSyncHealth: () => mockHealth,
    }),
    () => ({ useSyncHealth: () => mockHealthSyncPillClearsTopBanner }),
    () => jest.requireActual('@/shared/native/useSyncHealth'),
  ])
);

jest.mock('@/shared/native/engine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/native/engine',
    [
      () => jest.requireActual('@/shared/native/engine'),
      () => {
        const getEngine = jest.fn();
        return { getEngine, isEngineReady: () => getEngine() != null };
      },
    ],
    1
  )
);

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
  ])
);

jest.mock('react-i18next', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'react-i18next',
    [
      () => jest.requireActual('react-i18next'),
      () => require('@/__tests__/__shared__/i18nMock').keysOnly(),
    ],
    1
  )
);

jest.mock('@/shared/app/useTheme', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/app/useTheme',
    [
      () => jest.requireActual('@/shared/app/useTheme'),
      () => ({ useTheme: () => ({ isDark: false }) }),
    ],
    1
  )
);

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/app',
    [
      () => jest.requireActual('@/shared/app'),
      () => ({
        ...jest.requireActual('@/shared/app'),
        useTheme: () => ({ isDark: false }),
      }),
    ],
    1
  )
);

let mockIsOnline = true;

const FAILED = [{ kind: 1, reason: 3 }];

let mockHealth: {
  failed: typeof FAILED;
  pausedUntilMs: null;
  pausedSource: null;
  lastSuccessAt: string | null;
} = {
  failed: [],
  pausedUntilMs: null,
  pausedSource: null,
  lastSuccessAt: null,
};

function wrapper({ children }: { children: React.ReactNode }) {
  return <TopSafeAreaProvider>{children}</TopSafeAreaProvider>;
}

const TOP_INSET = 47;

let mockOffline = false;

let mockHealthSyncPillClearsTopBanner = {
  failed: FAILED,
  pausedUntilMs: null,
  pausedSource: null,
  lastSuccessAt: null as string | null,
};

const engine = {
  getSyncStatus: jest.fn(() => ({
    state: SyncState.Syncing,
    completed: 2,
    total: 10,
    step: FfiSyncStep.Activities,
    stepItemsDone: 2,
    stepItemsTotal: 10,
  })),
  subscribe: jest.fn(() => () => {}),
};

async function laidOut(testID: string, height: number): Promise<void> {
  await fireEvent(screen.getByTestId(testID), 'layout', {
    nativeEvent: { layout: { x: 0, y: 0, width: 400, height } },
  });
}

function top(testID: string): number {
  return StyleSheet.flatten(screen.getByTestId(testID).props.style).top;
}

afterAll(settleVariants);

describe('TopSafeAreaContext', () => {
  beforeAll(() => {
    useVariant('react-native-safe-area-context', 0);
    useVariant('@/shared/app/NetworkContext', 0);
    useVariant('@/shared/native/useSyncHealth', 0);
    useVariant('@/shared/native/engine', 1);
    useVariant('veloqrs', 0);
    useVariant('react-i18next', 1);
    useVariant('@/shared/app/useTheme', 1);
    useVariant('@/shared/app', 1);
  });

  describe('topSafeAreaBanner', () => {
    beforeAll(() => {
      useVariant('react-native-safe-area-context', 0);
      useVariant('@/shared/app/NetworkContext', 0);
      useVariant('@/shared/native/useSyncHealth', 0);
      useVariant('@/shared/native/engine', 0);
      useVariant('veloqrs', 0);
      useVariant('react-i18next', 0);
      useVariant('@/shared/app/useTheme', 0);
      useVariant('@/shared/app', 0);
    });

    /**
     * Screens drop their own top edge whenever a banner owns the top inset. The
     * sync-error banner sits in that same slot, so it has to be part of the
     * provider's answer or the banner and the screen both pad the notch.
     */

    describe('TopSafeAreaProvider with a failing sync', () => {
      beforeEach(() => {
        mockIsOnline = true;
        mockHealth = { failed: [], pausedUntilMs: null, pausedSource: null, lastSuccessAt: null };
        useAuthStore.setState({
          isAuthenticated: true,
          isDemoMode: false,
          hideDemoBanner: false,
        });
      });

      it('reserves the top edge for the sync-error banner', async () => {
        mockHealth = {
          failed: FAILED,
          pausedUntilMs: null,
          pausedSource: null,
          lastSuccessAt: null,
        };
        const { result } = await renderHook(() => useTopSafeArea(), { wrapper });

        expect(result.current.activeBanner).toBe('syncError');
        expect(result.current.hasTopBanner).toBe(true);
        expect(result.current.screenEdges).not.toContain('top');
      });

      it.each([false, true])(
        'ignores demo sync errors with hideDemoBanner=%s',
        async (hideDemoBanner) => {
          useAuthStore.setState({ isDemoMode: true, hideDemoBanner });
          mockHealth = {
            failed: FAILED,
            pausedUntilMs: null,
            pausedSource: null,
            lastSuccessAt: null,
          };
          const { result } = await renderHook(() => useTopSafeArea(), { wrapper });

          expect(result.current.activeBanner).toBe(hideDemoBanner ? null : 'demo');
          expect(result.current.screenEdges.includes('top')).toBe(hideDemoBanner);
        }
      );

      it('gives the edge back to the screen when the floating offline pill replaces the error', async () => {
        mockIsOnline = false;
        mockHealth = {
          failed: FAILED,
          pausedUntilMs: null,
          pausedSource: null,
          lastSuccessAt: null,
        };
        const { result } = await renderHook(() => useTopSafeArea(), { wrapper });

        expect(result.current.activeBanner).toBeNull();
        expect(result.current.screenEdges).toContain('top');
      });

      it('leaves the top edge to the screen when the sync is healthy', async () => {
        const { result } = await renderHook(() => useTopSafeArea(), { wrapper });

        expect(result.current.activeBanner).toBeNull();
        expect(result.current.screenEdges).toContain('top');
      });

      it('shows nothing to a signed-out user', async () => {
        useAuthStore.setState({ isAuthenticated: false });
        mockHealth = {
          failed: FAILED,
          pausedUntilMs: null,
          pausedSource: null,
          lastSuccessAt: null,
        };
        const { result } = await renderHook(() => useTopSafeArea(), { wrapper });

        expect(result.current.activeBanner).toBeNull();
      });
    });

    describe('TopSafeAreaProvider with the notices outside the sync', () => {
      beforeEach(async () => {
        mockIsOnline = true;
        mockHealth = { failed: [], pausedUntilMs: null, pausedSource: null, lastSuccessAt: null };
        useAuthStore.setState({ isAuthenticated: true, isDemoMode: false, hideDemoBanner: false });
        await act(() => {
          useEngineStatus.setState({ initFailed: false });
          useTrackFetchNotice.setState({ failedIds: [], failedCount: 0, dismissed: false });
        });
      });

      it('leaves screens their top edge while the track notice floats over the map', async () => {
        useTrackFetchNotice.setState({
          failedIds: ['a', 'b', 'c'],
          failedCount: 3,
          dismissed: false,
        });
        const { result } = await renderHook(() => useTopSafeArea(), { wrapper });

        expect(result.current.activeBanner).toBeNull();
        expect(result.current.screenEdges).toContain('top');
      });

      it('reserves the top edge for a failed engine open', async () => {
        useEngineStatus.setState({ initFailed: true });
        const { result } = await renderHook(() => useTopSafeArea(), { wrapper });

        expect(result.current.activeBanner).toBe('engineInit');
        expect(result.current.screenEdges).not.toContain('top');
      });
    });
  });

  describe('syncPillClearsTopBanner', () => {
    beforeAll(() => {
      useVariant('react-native-safe-area-context', 1);
      useVariant('@/shared/app/NetworkContext', 1);
      useVariant('@/shared/native/useSyncHealth', 1);
      useVariant('@/shared/native/engine', 1);
      useVariant('veloqrs', 0);
      useVariant('react-i18next', 1);
      useVariant('@/shared/app/useTheme', 1);
      useVariant('@/shared/app', 1);
    });

    /**
     * Scenario: a sync runs while the sync-error banner from the last one is still
     * up. The pill floats under the status bar and the banner's headline is drawn
     * at the same height, so the pill covered it.
     *
     * Expected behaviour: a floating pill sits below every banner in the top slot,
     * and goes back under the status bar once the banners are gone.
     */

    beforeEach(() => {
      (getEngine as jest.Mock).mockReturnValue(engine);
      mockOffline = false;
      mockHealthSyncPillClearsTopBanner = {
        failed: FAILED,
        pausedUntilMs: null,
        pausedSource: null,
        lastSuccessAt: null,
      };
      useAuthStore.setState({ isAuthenticated: true, isDemoMode: false });
      useEngineStatus.setState({ initFailed: false, initFailureReason: null });
    });

    describe('a floating pill and the top banners', () => {
      it('draws the sync pill below the sync-error banner', async () => {
        await render(
          <>
            <SyncErrorBanner />
            <FloatingPillStack />
          </>
        );
        await laidOut('sync-error-banner', 96);

        expect(top('floating-pill-sync')).toBeGreaterThanOrEqual(96);
      });

      it('draws the sync pill below two stacked banners', async () => {
        useEngineStatus.setState({ initFailed: true, initFailureReason: null });
        await render(
          <>
            <SyncErrorBanner />
            <EngineInitBanner />
            <FloatingPillStack />
          </>
        );
        await laidOut('sync-error-banner', 96);
        await laidOut('engine-init-banner', 80);

        expect(top('floating-pill-sync')).toBeGreaterThanOrEqual(96 + 80);
      });

      it('puts the sync pill back under the status bar once the banner goes', async () => {
        const tree = () => (
          <>
            <SyncErrorBanner />
            <FloatingPillStack />
          </>
        );
        const { rerender } = await render(tree());
        await laidOut('sync-error-banner', 96);

        mockHealthSyncPillClearsTopBanner = {
          failed: [],
          pausedUntilMs: null,
          pausedSource: null,
          lastSuccessAt: null,
        };
        await rerender(tree());

        expect(top('floating-pill-sync')).toBe(TOP_INSET + spacing.xs);
      });

      it('sits under the status bar when no banner is up', async () => {
        mockHealthSyncPillClearsTopBanner = {
          failed: [],
          pausedUntilMs: null,
          pausedSource: null,
          lastSuccessAt: null,
        };
        await render(<FloatingPillStack />);

        expect(top('floating-pill-sync')).toBe(TOP_INSET + spacing.xs);
      });

      it('draws the offline pill below a notice in the slot', async () => {
        useEngineStatus.setState({ initFailed: true, initFailureReason: null });
        mockOffline = true;
        await render(
          <>
            <EngineInitBanner />
            <FloatingPillStack />
          </>
        );
        await laidOut('engine-init-banner', 80);

        expect(top('floating-pill-offline')).toBeGreaterThanOrEqual(80);
      });
    });
  });
});

describe('floatingPillTop', () => {
  beforeAll(() => {
    useVariant('react-native-safe-area-context', 2);
    useVariant('@/shared/app/NetworkContext', 2);
    useVariant('@/shared/native/useSyncHealth', 2);
    useVariant('@/shared/native/engine', 0);
    useVariant('veloqrs', 0);
    useVariant('react-i18next', 0);
    useVariant('@/shared/app/useTheme', 0);
    useVariant('@/shared/app', 0);
  });

  /**
   * Expected behaviour: a floating pill starts `spacing.xs` below the status bar, or
   * below the banners in the top slot when they reach further down, and the header a
   * screen draws does not move it, since the pill floats over that header.
   */

  describe('floatingPillTop', () => {
    it('starts below the status bar when the slot is empty', () => {
      expect(floatingPillTop(47, 0)).toBe(47 + spacing.xs);
    });

    it('starts below the banner slot when it reaches past the status bar', () => {
      expect(floatingPillTop(47, 56)).toBe(56 + spacing.xs);
    });

    it('starts below the status bar when the slot is shorter than the inset', () => {
      expect(floatingPillTop(47, 20)).toBe(47 + spacing.xs);
    });

    it('starts below the slot on a device with no inset', () => {
      expect(floatingPillTop(0, 0)).toBe(spacing.xs);
      expect(floatingPillTop(0, 80)).toBe(80 + spacing.xs);
    });
  });
});
