/**
 * Scenario: the feed's startup bundle was fetched inside a `useMemo`, so the
 * engine answered on the JavaScript thread during render, once on mount and
 * again on every activities and sections event. The bundle also carried the
 * whole insights record and the cached metric id list, neither of which the
 * feed draws.
 *
 * Expected behaviour: no engine call happens during render, several events
 * arriving before the deferred read runs cost one call rather than one each,
 * the last bundle stays on screen while the next read is pending, and the
 * record carries the summary card, preview tracks, sparklines and the search
 * offer, which is each thing the feed draws from it.
 */

import { act, renderHook } from '@testing-library/react-native';
import { stubIdleScheduler, type IdleScheduler } from '../__shared__/idleScheduler';

import { useStartupData } from '@/features/home/hooks/useStartupData';
import { getEngine } from '@/shared/native/engine';

jest.mock('@/shared/native/engine', () => ({
  isEngineReady: () => true,
  getEngine: jest.fn(),
}));

jest.mock('veloqrs', () =>
  require('../__shared__/veloqrsStub').withOverrides({
    ...require('../__shared__/veloqrsStub').namespacesOver(() =>
      require('@/shared/native/engine').getEngine()
    ),
    decodeCoords: jest.fn(() => [{ latitude: 1, longitude: 2 }]),
  })
);

const mockGetEngine = getEngine as jest.MockedFunction<typeof getEngine>;

const SUMMARY_CARD = { currentWeek: { count: 3 } };

let idle: IdleScheduler;

async function flushInteractions(): Promise<void> {
  await act(() => idle.flush());
}

let subscribers: (() => void)[] = [];

function bundle(previewIds: string[]) {
  return {
    summaryCard: SUMMARY_CARD,
    previewTracks: previewIds.map((id) => ({ activityId: id, encodedCoords: new Uint8Array([1]) })),
    remoteSearch: false,
  };
}

const engine = {
  getStartupData: jest.fn((_params: unknown, ids: string[]) => bundle(ids)),
  subscribe: jest.fn((_event: string, cb: () => void) => {
    subscribers.push(cb);
    return () => {};
  }),
};

beforeEach(() => {
  jest.clearAllMocks();
  subscribers = [];
  engine.getStartupData.mockImplementation((_params: unknown, ids: string[]) => bundle(ids));
  mockGetEngine.mockReturnValue(engine as unknown as ReturnType<typeof getEngine>);
  idle = stubIdleScheduler('queued');
});

afterEach(() => {
  idle.restore();
  jest.restoreAllMocks();
});

describe('useStartupData', () => {
  it('makes no engine call while the feed renders', async () => {
    const { result } = await renderHook(() => useStartupData(['a', 'b']));

    expect(engine.getStartupData).not.toHaveBeenCalled();
    expect(result.current.data).toBeNull();

    await flushInteractions();

    expect(engine.getStartupData).toHaveBeenCalledTimes(1);
    expect(result.current.data?.previewTracks.size).toBe(2);
  });

  it('costs one call when several engine events arrive before the read runs', async () => {
    await renderHook(() => useStartupData(['a']));
    await flushInteractions();
    expect(engine.getStartupData).toHaveBeenCalledTimes(1);

    await act(() => {
      for (const notify of subscribers) notify();
      for (const notify of subscribers) notify();
    });
    await flushInteractions();

    expect(engine.getStartupData).toHaveBeenCalledTimes(2);
  });

  it('keeps the last bundle on screen while the next read is pending', async () => {
    const { result, rerender } = await renderHook(
      ({ ids }: { ids: string[] }) => useStartupData(ids),
      {
        initialProps: { ids: ['a'] },
      }
    );
    await flushInteractions();
    const first = result.current.data;
    expect(first?.previewTracks.size).toBe(1);

    await rerender({ ids: ['a', 'b'] });

    expect(result.current.data).toBe(first);

    await flushInteractions();

    expect(result.current.data?.previewTracks.size).toBe(2);
  });

  it('keeps the last bundle when the engine read fails', async () => {
    const { result } = await renderHook(() => useStartupData(['a']));
    await flushInteractions();
    const first = result.current.data;
    expect(first).not.toBeNull();

    engine.getStartupData.mockImplementation(() => {
      throw new Error('engine busy');
    });
    await act(() => {
      for (const notify of subscribers) notify();
    });
    await flushInteractions();

    expect(result.current.data).toBe(first);
  });

  vaultIt(
    'carries the summary card, feed card blocks, preview tracks, sparklines and the search offer, and nothing else',
    async () => {
      const { result } = await renderHook(() => useStartupData([]));
      await flushInteractions();

      expect(engine.getStartupData).toHaveBeenCalledTimes(1);
      expect(result.current.data?.previewTracks.size).toBe(0);
      expect(Object.keys(result.current.data ?? {}).sort()).toEqual([
        'feedCardBlocks',
        'previewTracks',
        'remoteSearch',
        'sparklines',
        'summaryCardData',
      ]);
    }
  );

  vaultIt('makes no engine call once the feed has unmounted', async () => {
    const { unmount } = await renderHook(() => useStartupData(['a']));
    await unmount();
    await flushInteractions();

    expect(engine.getStartupData).not.toHaveBeenCalled();
  });
});
