/**
 * Scenario: connected but degraded. `isOnline` only says the radio is up, so a
 * captive portal or a sustained 5xx showed no banner and no error, which reads
 * as "I have no activities" rather than "the sync is failing".
 *
 * Expected behaviour: the banner appears whenever the engine holds a sync error
 * and the offline banner is not up, naming the error and when the last sync
 * actually landed. It stays out of the way once the offline banner has the case.
 */

import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { router } from 'expo-router';

import { useAuthStore } from '@/shared/app/AuthStore';
import { SyncErrorBanner } from '@/shared/ui/SyncErrorBanner';
import { PausedSyncPill } from '@/shared/ui/StatusPills';
import { FfiSourceKind, FfiSyncErrorReason } from '@/__tests__/__shared__/veloqrsStub';

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysWithValues());

jest.mock('react-native-safe-area-context', () => ({
  ...jest.requireActual('react-native-safe-area-context'),
  useSafeAreaInsets: () => ({ top: 40, bottom: 0, left: 0, right: 0 }),
}));

jest.mock('@/shared/app/useTheme', () => ({
  useTheme: () => ({ isDark: false }),
}));

const mockRequestSyncRefresh = jest.fn();
jest.mock('@/shared/native/syncRefresh', () => ({
  requestSyncRefresh: () => mockRequestSyncRefresh(),
}));

let mockOfflineBannerShown = false;
jest.mock('@/shared/app/NetworkContext', () => ({
  useIsOnline: () => !mockOfflineBannerShown,
  useNetwork: () => ({
    isOnline: !mockOfflineBannerShown,
    offlineIndicator: mockOfflineBannerShown ? 'pill' : 'none',
  }),
}));

interface MockHealth {
  failed: { kind: FfiSourceKind; reason: FfiSyncErrorReason }[];
  pausedUntilMs: number | null;
  pausedSource: FfiSourceKind | null;
  lastSuccessAt: string | null;
}

const HEALTHY: MockHealth = {
  failed: [],
  pausedUntilMs: null,
  pausedSource: null,
  lastSuccessAt: null,
};

let mockHealth: MockHealth = HEALTHY;
jest.mock('@/shared/native/useSyncHealth', () => ({
  useSyncHealth: () => mockHealth,
}));

/** One failed source, or none when the reason is null. */
function failing(
  reason: FfiSyncErrorReason | null,
  extra: Partial<MockHealth> = {},
  kind: FfiSourceKind = FfiSourceKind.Intervals
): MockHealth {
  return { ...HEALTHY, failed: reason === null ? [] : [{ kind, reason }], ...extra };
}

/** The line the i18n mock gives a reason that names a source. */
function REASON(key: string, source: string) {
  return `emptyState.syncError.reason.${key}:{"source":"sources.kind.${source}"}`;
}

describe('SyncErrorBanner', () => {
  beforeEach(() => {
    mockOfflineBannerShown = false;
    mockRequestSyncRefresh.mockClear();
    mockHealth = HEALTHY;
    useAuthStore.setState({ isAuthenticated: true, isDemoMode: false });
  });

  vaultIt('stays hidden while the sync is healthy', async () => {
    const { queryByTestId } = await render(<SyncErrorBanner />);
    expect(queryByTestId('sync-error-banner')).toBeNull();
  });

  it('hides missing-credentials errors in demo mode', async () => {
    useAuthStore.setState({ isDemoMode: true });
    mockHealth = failing(FfiSyncErrorReason.NotConfigured);
    const { queryByTestId } = await render(<SyncErrorBanner />);

    expect(queryByTestId('sync-error-banner')).toBeNull();
  });

  it('names the source and the reason when the device reads as online', async () => {
    mockHealth = failing(FfiSyncErrorReason.Network);
    const { getByTestId, getByText } = await render(<SyncErrorBanner />);

    expect(getByTestId('sync-error-banner')).toBeTruthy();
    expect(getByText(REASON('network', 'intervals'))).toBeTruthy();
  });

  vaultIt('says no sync has ever landed when there is no success time', async () => {
    mockHealth = failing(FfiSyncErrorReason.Internal);
    const { getByText } = await render(<SyncErrorBanner />);

    expect(getByText('emptyState.syncError.neverSynced')).toBeTruthy();
  });

  vaultIt('dates the last successful sync when there is one', async () => {
    mockHealth = failing(FfiSyncErrorReason.Internal, {
      lastSuccessAt: '2026-08-01T10:00:00.000Z',
    });
    const { getByText } = await render(<SyncErrorBanner />);

    expect(getByText(/emptyState\.syncError\.lastSynced:/)).toBeTruthy();
  });

  it('defers to the offline banner once it shows', async () => {
    mockOfflineBannerShown = true;
    mockHealth = failing(FfiSyncErrorReason.Internal);
    const { queryByTestId } = await render(<SyncErrorBanner />);

    expect(queryByTestId('sync-error-banner')).toBeNull();
  });

  it('says nothing to a signed-out user', async () => {
    useAuthStore.setState({ isAuthenticated: false });
    mockHealth = failing(FfiSyncErrorReason.Internal);
    const { queryByTestId } = await render(<SyncErrorBanner />);

    expect(queryByTestId('sync-error-banner')).toBeNull();
  });

  vaultIt.each([
    [FfiSyncErrorReason.Unauthorized, 'unauthorized'],
    [FfiSyncErrorReason.RateLimited, 'rateLimited'],
    [FfiSyncErrorReason.Server, 'server'],
    [FfiSyncErrorReason.Network, 'network'],
    [FfiSyncErrorReason.Storage, 'storage'],
    [FfiSyncErrorReason.NotConfigured, 'notConfigured'],
    [FfiSyncErrorReason.Internal, 'internal'],
    [FfiSyncErrorReason.StorageFull, 'storageFull'],
  ])('translates reason %s by name, never the engine string', async (reason, key) => {
    mockHealth = failing(reason);
    const { getByText } = await render(<SyncErrorBanner />);

    expect(getByText(REASON(key, 'intervals'))).toBeTruthy();
  });

  it('offers to free space when the device is full, and goes where space is freed', async () => {
    mockHealth = failing(FfiSyncErrorReason.StorageFull);
    const { getByTestId } = await render(<SyncErrorBanner />);

    await fireEvent.press(getByTestId('sync-error-free-space'));

    expect(router.push).toHaveBeenCalledWith('/cache-settings');
  });

  it.each([FfiSyncErrorReason.Storage, FfiSyncErrorReason.Network, null])(
    'offers no space action for reason %s',
    async (reason) => {
      mockHealth = failing(reason);
      const { queryByTestId } = await render(<SyncErrorBanner />);

      expect(queryByTestId('sync-error-free-space')).toBeNull();
    }
  );

  describe('every fault has a next step', () => {
    it.each([
      FfiSyncErrorReason.Network,
      FfiSyncErrorReason.Server,
      FfiSyncErrorReason.RateLimited,
      FfiSyncErrorReason.Internal,
      FfiSyncErrorReason.Storage,
      FfiSyncErrorReason.EngineClosed,
      99 as FfiSyncErrorReason,
    ])('offers Retry for reason %s, which asks the engine for a sync', async (reason) => {
      mockHealth = failing(reason);
      const { getByTestId, queryByTestId } = await render(<SyncErrorBanner />);

      expect(queryByTestId('sync-error-sign-in')).toBeNull();
      await fireEvent.press(getByTestId('sync-error-banner-retry'));

      expect(mockRequestSyncRefresh).toHaveBeenCalledTimes(1);
    });

    it.each([FfiSyncErrorReason.Unauthorized, FfiSyncErrorReason.NotConfigured])(
      'offers Sign in again for reason %s, and goes to the login screen',
      async (reason) => {
        mockHealth = failing(reason);
        const { getByTestId, queryByTestId } = await render(<SyncErrorBanner />);

        expect(queryByTestId('sync-error-banner-retry')).toBeNull();
        await fireEvent.press(getByTestId('sync-error-sign-in'));

        expect(router.push).toHaveBeenCalledWith('/login');
      }
    );

    it('keeps Free up space as the one action for a full device', async () => {
      mockHealth = failing(FfiSyncErrorReason.StorageFull);
      const { getByTestId, queryByTestId } = await render(<SyncErrorBanner />);

      expect(getByTestId('sync-error-free-space')).toBeTruthy();
      expect(queryByTestId('sync-error-banner-retry')).toBeNull();
      expect(queryByTestId('sync-error-sign-in')).toBeNull();
    });
  });

  describe('closing the banner', () => {
    vaultIt.each([
      FfiSyncErrorReason.Network,
      FfiSyncErrorReason.Storage,
      FfiSyncErrorReason.EngineClosed,
      FfiSyncErrorReason.Unauthorized,
      FfiSyncErrorReason.NotConfigured,
      FfiSyncErrorReason.StorageFull,
    ])('can be closed for reason %s', async (reason) => {
      mockHealth = failing(reason);
      const { getByTestId, queryByTestId } = await render(<SyncErrorBanner />);

      await fireEvent.press(getByTestId('sync-error-banner-dismiss'));

      expect(queryByTestId('sync-error-banner')).toBeNull();
    });

    it('stays closed while the same reason is reported again', async () => {
      mockHealth = failing(FfiSyncErrorReason.Storage);
      const { getByTestId, queryByTestId, rerender } = await render(<SyncErrorBanner />);
      await fireEvent.press(getByTestId('sync-error-banner-dismiss'));

      mockHealth = { ...mockHealth };
      await rerender(<SyncErrorBanner />);

      expect(queryByTestId('sync-error-banner')).toBeNull();
    });

    it('shows again when the reason changes', async () => {
      mockHealth = failing(FfiSyncErrorReason.Storage);
      const { getByTestId, queryByTestId, rerender } = await render(<SyncErrorBanner />);
      await fireEvent.press(getByTestId('sync-error-banner-dismiss'));

      mockHealth = failing(FfiSyncErrorReason.Unauthorized);
      await rerender(<SyncErrorBanner />);

      expect(queryByTestId('sync-error-banner')).toBeTruthy();
    });

    vaultIt('shows again when a sync succeeds and then fails with the same reason', async () => {
      mockHealth = failing(FfiSyncErrorReason.Storage);
      const { getByTestId, queryByTestId, rerender } = await render(<SyncErrorBanner />);
      await fireEvent.press(getByTestId('sync-error-banner-dismiss'));

      mockHealth = failing(null, { lastSuccessAt: '2026-08-01T10:00:00.000Z' });
      await rerender(<SyncErrorBanner />);
      mockHealth = failing(FfiSyncErrorReason.Storage, {
        lastSuccessAt: '2026-08-01T10:00:00.000Z',
      });
      await rerender(<SyncErrorBanner />);

      expect(queryByTestId('sync-error-banner')).toBeTruthy();
    });

    vaultIt(
      'shows again when a later sync succeeds between two failures of one reason',
      async () => {
        mockHealth = failing(FfiSyncErrorReason.Storage, {
          lastSuccessAt: '2026-08-01T10:00:00.000Z',
        });
        const { getByTestId, queryByTestId, rerender } = await render(<SyncErrorBanner />);
        await fireEvent.press(getByTestId('sync-error-banner-dismiss'));

        // The success and the next failure land inside one render, so the
        // healthy reading is never drawn; the new success time still marks it.
        mockHealth = { ...mockHealth, lastSuccessAt: '2026-08-02T10:00:00.000Z' };
        await rerender(<SyncErrorBanner />);

        expect(queryByTestId('sync-error-banner')).toBeTruthy();
      }
    );
  });

  /// A refusal from intervals.icu is not a fault on the device, and the
  /// engine resumes on its own at the time it names.
  it('leaves a pause until a time to the paused-sync pill, not a failure banner', async () => {
    const retryAtMs = new Date(2026, 2, 4, 14, 30).getTime();
    mockHealth = failing(null, {
      pausedUntilMs: retryAtMs,
      pausedSource: FfiSourceKind.Intervals,
    });
    const { getByTestId, getByText, queryByTestId, queryByText } = await render(
      <>
        <SyncErrorBanner />
        <PausedSyncPill />
      </>
    );

    expect(queryByTestId('sync-error-banner')).toBeNull();
    expect(queryByText('emptyState.syncError.title')).toBeNull();
    expect(queryByTestId('sync-error-banner-retry')).toBeNull();
    expect(getByText('notice.paused')).toBeTruthy();
    expect(
      getByText(
        /^emptyState\.syncError\.paused:\{"source":"sources\.kind\.intervals","time":"[^"]+"\}\. emptyState\.syncError\.pausedDetail$/
      )
    ).toBeTruthy();
    expect(getByTestId('paused-sync-pill').props.accessibilityLiveRegion).toBe('polite');
  });

  vaultIt('hides again once a later sync clears the error', async () => {
    mockHealth = failing(FfiSyncErrorReason.Internal);
    const { queryByTestId, rerender } = await render(<SyncErrorBanner />);
    expect(queryByTestId('sync-error-banner')).toBeTruthy();

    mockHealth = failing(null, { lastSuccessAt: '2026-08-01T10:00:00.000Z' });
    await rerender(<SyncErrorBanner />);
    expect(queryByTestId('sync-error-banner')).toBeNull();
  });

  describe('a library of several sources', () => {
    it('names Garmin and opens the Garmin connector when its key is refused and intervals.icu is clean', async () => {
      mockHealth = failing(FfiSyncErrorReason.Unauthorized, {}, FfiSourceKind.Garmin);
      const { getByTestId, getByText, queryByTestId } = await render(<SyncErrorBanner />);

      expect(getByText(REASON('unauthorized', 'garmin'))).toBeTruthy();
      expect(queryByTestId('sync-error-sign-in')).toBeNull();
      await fireEvent.press(getByTestId('sync-error-garmin-connector'));

      expect(router.push).toHaveBeenCalledWith('/garmin-connector');
    });

    it('keeps naming intervals.icu when it fails with Network beside a Garmin source', async () => {
      mockHealth = failing(FfiSyncErrorReason.Network);
      const { getByText } = await render(<SyncErrorBanner />);

      expect(getByText(REASON('network', 'intervals'))).toBeTruthy();
    });

    it('draws one banner naming both sources when both failed', async () => {
      mockHealth = {
        ...HEALTHY,
        failed: [
          { kind: FfiSourceKind.Intervals, reason: FfiSyncErrorReason.Network },
          { kind: FfiSourceKind.Garmin, reason: FfiSyncErrorReason.Unauthorized },
        ],
      };
      const { getAllByTestId, getByText } = await render(<SyncErrorBanner />);

      expect(getAllByTestId('sync-error-banner')).toHaveLength(1);
      expect(getByText(REASON('network', 'intervals'))).toBeTruthy();
      expect(getByText(REASON('unauthorized', 'garmin'))).toBeTruthy();
    });

    it('opens Sources for a withdrawn platform permission', async () => {
      mockHealth = failing(FfiSyncErrorReason.PermissionWithdrawn, {}, FfiSourceKind.HealthConnect);
      const { getByTestId } = await render(<SyncErrorBanner />);

      await fireEvent.press(getByTestId('sync-error-sources'));

      expect(router.push).toHaveBeenCalledWith('/sources');
    });

    it('stays closed for one set of failures and shows again when another source fails', async () => {
      mockHealth = failing(FfiSyncErrorReason.Unauthorized, {}, FfiSourceKind.Garmin);
      const { getByTestId, queryByTestId, rerender } = await render(<SyncErrorBanner />);
      await fireEvent.press(getByTestId('sync-error-banner-dismiss'));
      await rerender(<SyncErrorBanner />);
      expect(queryByTestId('sync-error-banner')).toBeNull();

      mockHealth = {
        ...HEALTHY,
        failed: [
          { kind: FfiSourceKind.Garmin, reason: FfiSyncErrorReason.Unauthorized },
          { kind: FfiSourceKind.Intervals, reason: FfiSyncErrorReason.Network },
        ],
      };
      await rerender(<SyncErrorBanner />);

      expect(queryByTestId('sync-error-banner')).toBeTruthy();
    });

    it('names the paused source in its pill and draws no banner', async () => {
      mockHealth = failing(null, {
        pausedUntilMs: new Date(2026, 2, 4, 14, 30).getTime(),
        pausedSource: FfiSourceKind.Garmin,
      });
      const { getByText, queryByTestId } = await render(
        <>
          <SyncErrorBanner />
          <PausedSyncPill />
        </>
      );

      expect(queryByTestId('sync-error-banner')).toBeNull();
      expect(getByText(/"source":"sources\.kind\.garmin"/)).toBeTruthy();
    });

    it('draws nothing for a Garmin-only library with no failure', async () => {
      mockHealth = HEALTHY;
      const { queryByTestId } = await render(
        <>
          <SyncErrorBanner />
          <PausedSyncPill />
        </>
      );

      expect(queryByTestId('sync-error-banner')).toBeNull();
      expect(queryByTestId('paused-sync-pill')).toBeNull();
    });
  });
});
