/**
 * Scenario: connected but degraded. `isOnline` only says the radio is up, so a
 * captive portal or a sustained 5xx showed no banner and no error, which reads
 * as "I have no activities" rather than "the sync is failing".
 *
 * Expected behaviour: the banner appears whenever the engine holds a sync error
 * and the offline banner is not up, naming the error and when the last sync
 * actually landed. It stays out of the way once the offline banner has the case.
 */

import { fireEvent, render } from '@testing-library/react-native';
import { router } from 'expo-router';

import { useAuthStore } from '@/shared/app/AuthStore';
import { formatDateTime } from '@/shared/format';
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
  failed: { kind: FfiSourceKind; reason: FfiSyncErrorReason; lastSuccessAt?: number }[];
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

/** The line the i18n mock gives a last sync, for a time in epoch milliseconds. */
function LAST_SYNCED(ms: number) {
  return `emptyState.syncError.lastSynced:${JSON.stringify({ when: formatDateTime(ms) })}`;
}

/** Garmin's last clean answer, in epoch seconds as the engine reports it: 9 Dec 2026. */
const GARMIN_LAST_SUCCESS_S = Date.UTC(2026, 11, 9, 8, 0) / 1000;
/** intervals.icu's newest answer, as the hook reports the library's sum. */
const INTERVALS_LAST_SUCCESS_ISO = '2026-12-23T09:00:00.000Z';
/** The next clean intervals.icu answer, an hour on from the one above. */
const INTERVALS_NEXT_SUCCESS_ISO = '2026-12-23T10:00:00.000Z';

describe('SyncErrorBanner', () => {
  beforeEach(() => {
    mockOfflineBannerShown = false;
    mockRequestSyncRefresh.mockClear();
    mockHealth = HEALTHY;
    useAuthStore.setState({ isAuthenticated: true, isDemoMode: false, authMethod: null });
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

    it('opens the intervals.icu source screen for a rejected login in an open library', async () => {
      useAuthStore.setState({ authMethod: 'files' });
      mockHealth = failing(FfiSyncErrorReason.Unauthorized);
      const { getByTestId } = await render(<SyncErrorBanner />);

      await fireEvent.press(getByTestId('sync-error-sign-in'));

      expect(router.push).toHaveBeenLastCalledWith({
        pathname: '/source/[kind]',
        params: { kind: 'intervals' },
      });
    });

    it('keeps Free up space as the one action for a full device', async () => {
      mockHealth = failing(FfiSyncErrorReason.StorageFull);
      const { getByTestId, queryByTestId } = await render(<SyncErrorBanner />);

      expect(getByTestId('sync-error-free-space')).toBeTruthy();
      expect(queryByTestId('sync-error-banner-retry')).toBeNull();
      expect(queryByTestId('sync-error-sign-in')).toBeNull();
    });
  });

  describe('closing the banner', () => {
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

  describe('each failed source names its own last sync', () => {
    it("prints a failed source's own last success beside its line, not the library's newest", async () => {
      mockHealth = {
        ...HEALTHY,
        failed: [
          {
            kind: FfiSourceKind.Garmin,
            reason: FfiSyncErrorReason.Unauthorized,
            lastSuccessAt: GARMIN_LAST_SUCCESS_S,
          },
        ],
        lastSuccessAt: INTERVALS_LAST_SUCCESS_ISO,
      };
      const { getByText, queryByText } = await render(<SyncErrorBanner />);

      expect(getByText(REASON('unauthorized', 'garmin'))).toBeTruthy();
      expect(getByText(LAST_SYNCED(GARMIN_LAST_SUCCESS_S * 1000))).toBeTruthy();
      expect(queryByText(LAST_SYNCED(Date.parse(INTERVALS_LAST_SUCCESS_ISO)))).toBeNull();
    });

    it('prints No sync has finished beside a failed source that never answered', async () => {
      mockHealth = {
        ...HEALTHY,
        failed: [{ kind: FfiSourceKind.Garmin, reason: FfiSyncErrorReason.Unauthorized }],
        lastSuccessAt: INTERVALS_LAST_SUCCESS_ISO,
      };
      const { getByText } = await render(<SyncErrorBanner />);

      expect(getByText('emptyState.syncError.neverSynced')).toBeTruthy();
    });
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

    it('stays closed when only a source that did not fail syncs again', async () => {
      mockHealth = {
        ...HEALTHY,
        failed: [
          {
            kind: FfiSourceKind.Garmin,
            reason: FfiSyncErrorReason.Unauthorized,
            lastSuccessAt: GARMIN_LAST_SUCCESS_S,
          },
        ],
        lastSuccessAt: INTERVALS_LAST_SUCCESS_ISO,
      };
      const { getByTestId, queryByTestId, rerender } = await render(<SyncErrorBanner />);
      await fireEvent.press(getByTestId('sync-error-banner-dismiss'));

      mockHealth = {
        ...mockHealth,
        failed: mockHealth.failed.map((f) => ({ ...f })),
        lastSuccessAt: INTERVALS_NEXT_SUCCESS_ISO,
      };
      await rerender(<SyncErrorBanner />);

      expect(queryByTestId('sync-error-banner')).toBeNull();
    });

    it('shows again when the failed source itself syncs and fails again', async () => {
      mockHealth = {
        ...HEALTHY,
        failed: [
          {
            kind: FfiSourceKind.Garmin,
            reason: FfiSyncErrorReason.Unauthorized,
            lastSuccessAt: GARMIN_LAST_SUCCESS_S,
          },
        ],
      };
      const { getByTestId, queryByTestId, rerender } = await render(<SyncErrorBanner />);
      await fireEvent.press(getByTestId('sync-error-banner-dismiss'));

      mockHealth = {
        ...HEALTHY,
        failed: [
          {
            kind: FfiSourceKind.Garmin,
            reason: FfiSyncErrorReason.Unauthorized,
            lastSuccessAt: GARMIN_LAST_SUCCESS_S + 86_400,
          },
        ],
      };
      await rerender(<SyncErrorBanner />);

      expect(queryByTestId('sync-error-banner')).toBeTruthy();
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

    it('draws a refused Garmin key beside the paused intervals.icu pill', async () => {
      mockHealth = failing(
        FfiSyncErrorReason.Unauthorized,
        {
          pausedUntilMs: new Date(2026, 2, 4, 14, 30).getTime(),
          pausedSource: FfiSourceKind.Intervals,
        },
        FfiSourceKind.Garmin
      );
      const { getByTestId, getByText } = await render(
        <>
          <SyncErrorBanner />
          <PausedSyncPill />
        </>
      );

      expect(getByTestId('sync-error-banner')).toBeTruthy();
      expect(getByText(REASON('unauthorized', 'garmin'))).toBeTruthy();
      expect(getByTestId('paused-sync-pill')).toBeTruthy();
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
