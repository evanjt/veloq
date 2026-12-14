/**
 * Scenario: the radio is up but nothing reaches intervals.icu. A captive portal,
 * a DNS black hole or a sustained 5xx leaves every sync failing while the app
 * looks merely empty, because the engine's `lastError` had no renderer.
 *
 * Expected behaviour: the hook reports the sources that failed, from the
 * engine's sum of the library's sources, and the engine's own time of the last
 * clean sync, and writes nothing itself.
 */

import { renderHook } from '@testing-library/react-native';

import { getEngine } from '@/shared/native/engine';
import { useSyncHealth } from '@/shared/native/useSyncHealth';
import {
  FfiSourceKind,
  FfiSyncErrorReason,
  SyncState,
  settings,
  type FfiLibraryState,
  type SyncStatus,
} from 'veloqrs';

jest.mock('@/shared/native/engine', () => ({
  isEngineReady: () => true,
  getEngine: jest.fn(),
}));

let mockStatus: SyncStatus | null = null;
let mockState: FfiLibraryState | undefined;
jest.mock('@/shared/native/useSyncStatus', () => ({
  useSyncLastError: () => mockStatus?.lastError,
  useSyncLastErrorReason: () => mockStatus?.lastErrorReason ?? null,
  useLastSyncSuccessAt: () => mockStatus?.lastSuccessAt ?? null,
  useSyncRetryAtMs: () => mockStatus?.retryAtMs ?? null,
}));

const mockGetEngine = getEngine as jest.MockedFunction<typeof getEngine>;

function status(
  state: SyncStatus['state'],
  extra: { lastError?: string; lastSuccessAt?: string } = {}
): SyncStatus {
  return {
    state,
    inFlight: 0,
    completed: 0,
    total: 0,
    stepItemsDone: 0,
    stepItemsTotal: 0,
    heldBackInLastDownload: 0,
    ...extra,
  };
}

describe('useSyncHealth', () => {
  const setSetting = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    mockStatus = null;
    mockState = undefined;
    jest.mocked(settings.getLibraryState).mockImplementation(() => mockState);
    mockGetEngine.mockReturnValue({
      setSetting,
      subscribe: () => () => {},
    } as unknown as ReturnType<typeof getEngine>);
  });

  vaultIt('reports nothing for a null status', async () => {
    const { result } = await renderHook(() => useSyncHealth());

    expect(result.current.failed).toEqual([]);
    expect(result.current.pausedUntilMs).toBeNull();
    expect(result.current.lastSuccessAt).toBeNull();
  });

  vaultIt('reports nothing for a status with no success time', async () => {
    mockStatus = status(SyncState.Idle);

    const { result } = await renderHook(() => useSyncHealth());

    expect(result.current.lastSuccessAt).toBeNull();
  });

  it('returns the engine time for a status first seen idle and never seen syncing', async () => {
    mockStatus = status(SyncState.Idle, { lastSuccessAt: '2026-08-01T10:00:00.000Z' });

    const { result } = await renderHook(() => useSyncHealth());

    expect(result.current.lastSuccessAt).toBe('2026-08-01T10:00:00.000Z');
  });

  vaultIt('replaces the time when the next snapshot carries a newer one', async () => {
    mockStatus = status(SyncState.Idle, { lastSuccessAt: '2026-08-01T10:00:00.000Z' });
    const { result, rerender } = await renderHook(() => useSyncHealth());

    mockStatus = status(SyncState.Idle, { lastSuccessAt: '2026-08-02T10:00:00.000Z' });
    await rerender(undefined);

    expect(result.current.lastSuccessAt).toBe('2026-08-02T10:00:00.000Z');
  });

  it('writes nothing when a sync settles clean, with two instances mounted', async () => {
    const a = await renderHook(() => useSyncHealth());
    const b = await renderHook(() => useSyncHealth());

    mockStatus = status(SyncState.Syncing);
    await a.rerender(undefined);
    await b.rerender(undefined);
    mockStatus = status(SyncState.Idle, { lastSuccessAt: '2026-08-03T10:00:00.000Z' });
    await a.rerender(undefined);
    await b.rerender(undefined);

    expect(setSetting).not.toHaveBeenCalled();
    expect(a.result.current.lastSuccessAt).toBe('2026-08-03T10:00:00.000Z');
    expect(b.result.current.lastSuccessAt).toBe('2026-08-03T10:00:00.000Z');
  });

  it('keeps the earlier success time while a failing sync reports its error', async () => {
    mockStatus = status(SyncState.Idle, {
      lastError: 'HTTP 503',
      lastSuccessAt: '2026-08-01T10:00:00.000Z',
    });
    mockState = {
      running: false,
      failed: [{ kind: FfiSourceKind.Garmin, reason: FfiSyncErrorReason.Unauthorized }],
      rides: { returning: 0, forGood: 0, imported: 0 },
    };

    const { result } = await renderHook(() => useSyncHealth());

    expect(result.current.failed).toEqual([
      { kind: FfiSourceKind.Garmin, reason: FfiSyncErrorReason.Unauthorized },
    ]);
    expect(result.current.lastSuccessAt).toBe('2026-08-01T10:00:00.000Z');
  });
});
