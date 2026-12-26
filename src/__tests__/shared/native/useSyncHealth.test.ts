/**
 * Scenario: the radio is up but nothing reaches intervals.icu. A captive portal,
 * a DNS black hole or a sustained 5xx leaves every sync failing while the app
 * looks merely empty, because the engine's `lastError` had no renderer.
 *
 * Expected behaviour: the hook reports the sources that failed, the time the
 * newest source last answered and whether the library has settled, all from the
 * engine's sum of the library's sources, and writes nothing itself.
 */

import { act, renderHook } from '@testing-library/react-native';

import { getEngine } from '@/shared/native/engine';
import { libraryCan, useLibraryCan, useSyncHealth } from '@/shared/native/useSyncHealth';
import {
  FfiAvailability,
  FfiDataKind,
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
  useSyncState: () => mockStatus?.state ?? null,
  useSyncLastError: () => mockStatus?.lastError,
  useSyncLastErrorReason: () => mockStatus?.lastErrorReason ?? null,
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

  function library(extra: Partial<FfiLibraryState> = {}): FfiLibraryState {
    return {
      running: false,
      failed: [],
      settled: false,
      capabilities: [],
      rides: {
        returning: 0,
        fromGarmin: 0,
        fromHealthStore: 0,
        recorded: 0,
        forGood: 0,
        imported: 0,
      },
      ...extra,
    };
  }

  it("reports the sum's last success for a library with no intervals.icu stamp", async () => {
    mockStatus = status(SyncState.Idle);
    mockState = library({ lastSuccessAt: 1_785_578_400, settled: true });

    const { result } = await renderHook(() => useSyncHealth());

    expect(result.current.lastSuccessAt).toBe('2026-08-01T10:00:00.000Z');
    expect(result.current.settled).toBe(true);
  });

  it('reports no success and not settled while no source has answered', async () => {
    mockState = library();

    const { result } = await renderHook(() => useSyncHealth());

    expect(result.current.lastSuccessAt).toBeNull();
    expect(result.current.settled).toBe(false);
  });

  it('keeps the earlier success time while a failing sync reports its error', async () => {
    mockStatus = status(SyncState.Idle, { lastError: 'HTTP 503' });
    mockState = library({
      failed: [{ kind: FfiSourceKind.Garmin, reason: FfiSyncErrorReason.Unauthorized }],
      lastSuccessAt: 1_785_578_400,
      settled: true,
    });

    const { result } = await renderHook(() => useSyncHealth());

    expect(result.current.failed).toEqual([
      { kind: FfiSourceKind.Garmin, reason: FfiSyncErrorReason.Unauthorized },
    ]);
    expect(result.current.lastSuccessAt).toBe('2026-08-01T10:00:00.000Z');
  });

  it("answers again when a failed source's own last success moves and its failure does not", async () => {
    const channels = new Map<string, () => void>();
    mockGetEngine.mockReturnValue({
      setSetting,
      subscribe: (event: string, listener: () => void) => {
        channels.set(event, listener);
        return () => {};
      },
    } as unknown as ReturnType<typeof getEngine>);
    mockStatus = status(SyncState.Idle);
    const refused = { kind: FfiSourceKind.Garmin, reason: FfiSyncErrorReason.Unauthorized };
    mockState = library({ failed: [{ ...refused, lastSuccessAt: 1_785_578_400 }] });

    const { result } = await renderHook(() => useSyncHealth());
    expect(result.current.failed[0]?.lastSuccessAt).toBe(1_785_578_400);

    mockState = library({ failed: [{ ...refused, lastSuccessAt: 1_785_665_000 }] });
    await act(async () => channels.get('sync')?.());

    expect(result.current.failed[0]?.lastSuccessAt).toBe(1_785_665_000);
  });

  const notifies = (availability: FfiAvailability) =>
    library({ capabilities: [{ kind: FfiDataKind.LocalNotify, availability }] });

  it('answers again once a source write is announced, at one read for two readers', async () => {
    const channels = new Map<string, () => void>();
    mockGetEngine.mockReturnValue({
      setSetting,
      subscribe: (event: string, listener: () => void) => {
        channels.set(event, listener);
        return () => {};
      },
    } as unknown as ReturnType<typeof getEngine>);
    mockState = notifies(FfiAvailability.Absent);

    const health = await renderHook(() => useSyncHealth());
    const can = await renderHook(() => useLibraryCan(FfiDataKind.LocalNotify));
    expect(can.result.current).toBe(false);
    expect(settings.getLibraryState).toHaveBeenCalledTimes(1);

    mockState = notifies(FfiAvailability.Supplied);
    await act(async () => channels.get('settings')?.());

    expect(can.result.current).toBe(true);
    await health.unmount();
    await can.unmount();
  });

  it('answers unknown while the engine gives no library state', async () => {
    mockState = undefined;

    const { result } = await renderHook(() => useLibraryCan(FfiDataKind.LocalNotify));

    expect(result.current).toBeUndefined();
    expect(libraryCan(FfiDataKind.LocalNotify)).toBeUndefined();
  });
});
