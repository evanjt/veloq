import React from 'react';
import { act, renderHook } from '@testing-library/react-native';
import { useAuthStore } from '@/shared/app/AuthStore';
import { useEngineStatus } from '@/shared/native/engineStatus';
import { useTrackFetchNotice } from '@/features/routes/lib/trackFetchNotice';
import { TopSafeAreaProvider, useTopSafeArea } from '@/shared/app/TopSafeAreaContext';

jest.mock('react-native-safe-area-context', () => ({
  ...jest.requireActual('react-native-safe-area-context'),
  useSafeAreaInsets: () => ({ top: 40, bottom: 0, left: 0, right: 0 }),
}));

jest.mock('@/shared/app/NetworkContext', () => ({
  useNetwork: () => ({
    isOnline: mockIsOnline,
    offlineIndicator: !mockIsOnline ? 'pill' : 'none',
  }),
  useIsOnline: () => mockIsOnline,
}));

jest.mock('@/shared/native/useSyncHealth', () => ({ useSyncHealth: () => mockHealth }));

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

describe('TopSafeAreaContext', () => {
  describe('topSafeAreaBanner', () => {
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
});
