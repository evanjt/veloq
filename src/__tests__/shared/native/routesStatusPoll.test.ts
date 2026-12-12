import { routesStatus } from 'veloqrs';
import { getEngine } from '@/shared/native/engine';
import {
  ROUTES_STATUS_POLL_MS,
  followRoutesStatus,
  readRoutesStatus,
  routesStatusIsFollowed,
} from '@/shared/native/routesStatusPoll';
import { act, renderHook } from '@testing-library/react-native';
import { useRetiredMapData } from '@/features/routes/hooks/useRoutesScreenData';
import { routesStatus as routesStatusUseRetiredMapData } from '@/__tests__/__shared__/routesStatusStub';

jest.mock('@/shared/native/engine', () => {
  const getEngine = jest.fn();
  return { getEngine, isEngineReady: () => getEngine() != null };
});

jest.mock('veloqrs', () => {
  const stub = require('@/__tests__/__shared__/veloqrsStub');
  const engine = () => require('@/shared/native/engine').getEngine();
  return stub.withOverrides({
    ...stub.namespacesOver(engine),
    routesStatus: { getRoutesStatusData: jest.fn(() => engine().getRoutesStatusData()) },
    sections: { getRetiredMapData: () => engine().getRetiredMapData() },
  });
});

const mockGetEngine = getEngine as jest.MockedFunction<typeof getEngine>;

const getRoutesStatusData = routesStatus.getRoutesStatusData as jest.Mock;

const openStatus = () => ({
  detection: null,
  elevation: { phase: 'fetching', completed: 3, total: 9, failed: 0, percent: 33 },
  elevationRemaining: null,
  elevationPaused: false,
  cutover: { phase: 'detecting', running: true },
});

interface Library {
  pending: boolean;
  running: boolean;
}

function engine(library: Library) {
  return {
    getRetiredMapData: jest.fn(() => ({
      retired: [],
      current: [],
      pairs: library.pending
        ? []
        : [{ retiredId: 'old-climb', currentId: 'new-climb', link: 'ground', overlap: 0.8 }],
      pairsPending: library.pending,
    })),
    getRoutesStatusData: jest.fn(() =>
      routesStatusUseRetiredMapData({ retiredPairsRunning: library.running })
    ),
    subscribe: jest.fn(() => () => {}),
  };
}

const POLL_INTERVAL_MS = 500;

async function tick(n = 1) {
  await act(() => {
    jest.advanceTimersByTime(n * POLL_INTERVAL_MS);
  });
}

describe('routesStatusPoll', () => {
  /**
   * Scenario: two routes screens follow two background jobs, and each used to
   * carry its own interval over its own export. Two followers meant four engine
   * calls a tick, and the figures could disagree because they were taken at
   * different moments.
   *
   * Expected behaviour: one tick is one read whoever is following, every
   * follower sees the same snapshot, and the timer exists only while something
   * is being followed.
   */

  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    mockGetEngine.mockReturnValue({} as unknown as ReturnType<typeof getEngine>);
    getRoutesStatusData.mockImplementation(openStatus);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('the routes status poller', () => {
    vaultIt('reads once a tick however many are following', () => {
      const first = jest.fn();
      const second = jest.fn();
      const offFirst = followRoutesStatus(first);
      const offSecond = followRoutesStatus(second);

      jest.advanceTimersByTime(ROUTES_STATUS_POLL_MS);

      expect(getRoutesStatusData).toHaveBeenCalledTimes(1);
      expect(first).toHaveBeenCalledTimes(1);
      expect(second).toHaveBeenCalledTimes(1);
      // The same object, so two screens cannot disagree about one instant.
      expect(first.mock.calls[0][0]).toBe(second.mock.calls[0][0]);

      offFirst();
      offSecond();
    });

    vaultIt('arms with the first follower and disarms with the last', () => {
      expect(routesStatusIsFollowed()).toBe(false);

      const offFirst = followRoutesStatus(jest.fn());
      const offSecond = followRoutesStatus(jest.fn());
      expect(routesStatusIsFollowed()).toBe(true);

      offFirst();
      expect(routesStatusIsFollowed()).toBe(true);

      offSecond();
      expect(routesStatusIsFollowed()).toBe(false);

      jest.advanceTimersByTime(ROUTES_STATUS_POLL_MS * 4);
      expect(getRoutesStatusData).not.toHaveBeenCalled();
    });

    it('lets a follower stop from inside its own callback', () => {
      const seen: unknown[] = [];
      let off: (() => void) | undefined;
      off = followRoutesStatus((status) => {
        seen.push(status);
        off?.();
      });
      const other = jest.fn();
      const offOther = followRoutesStatus(other);

      jest.advanceTimersByTime(ROUTES_STATUS_POLL_MS);

      expect(seen).toHaveLength(1);
      expect(other).toHaveBeenCalledTimes(1);

      offOther();
    });

    it('answers null rather than throwing when the engine cannot be read', () => {
      mockGetEngine.mockReturnValue(undefined as unknown as ReturnType<typeof getEngine>);
      expect(readRoutesStatus()).toBeNull();

      mockGetEngine.mockReturnValue({} as unknown as ReturnType<typeof getEngine>);
      getRoutesStatusData.mockImplementation(() => {
        throw new Error('engine is closed');
      });
      expect(readRoutesStatus()).toBeNull();
    });
  });
});

describe('useRetiredMapData', () => {
  /**
   * Scenario: the retired map opens while the engine still owes the ground pairs, which a worker
   * works out on a thread of its own and announces on no engine channel.
   *
   * Expected behaviour: the map is read again once the status says the worker stopped, shows the
   * pairs it stored, and stops following. A worker that never runs is not asked for again on every
   * tick.
   */

  describe('useRetiredMapData', () => {
    beforeEach(() => {
      jest.clearAllMocks();
      jest.useFakeTimers();
      getRoutesStatusData.mockImplementation(() =>
        (getEngine() as unknown as { getRoutesStatusData: () => unknown }).getRoutesStatusData()
      );
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('reads the map again once the worker owing its ground pairs stops', async () => {
      const library = { pending: true, running: true };
      const fake = engine(library);
      mockGetEngine.mockReturnValue(fake as unknown as ReturnType<typeof getEngine>);

      const { result } = await renderHook(() => useRetiredMapData());
      expect(result.current.data?.pairsPending).toBe(true);
      expect(result.current.data?.pairs).toEqual([]);

      await tick(3);
      expect(fake.getRetiredMapData).toHaveBeenCalledTimes(1);

      library.running = false;
      library.pending = false;
      await tick();

      expect(fake.getRetiredMapData).toHaveBeenCalledTimes(2);
      expect(result.current.data?.pairsPending).toBe(false);
      expect(result.current.data?.pairs.map((p) => p.currentId)).toEqual(['new-climb']);
      expect(routesStatusIsFollowed()).toBe(false);
    });

    vaultIt(
      'reads once more for a worker that stopped before the follow began, then waits',
      async () => {
        const library = { pending: true, running: false };
        const fake = engine(library);
        mockGetEngine.mockReturnValue(fake as unknown as ReturnType<typeof getEngine>);

        await renderHook(() => useRetiredMapData());
        await tick();
        expect(fake.getRetiredMapData).toHaveBeenCalledTimes(2);

        await tick(20);
        expect(fake.getRetiredMapData).toHaveBeenCalledTimes(2);
      }
    );

    vaultIt('follows nothing when no ground pair is owed', async () => {
      const fake = engine({ pending: false, running: false });
      mockGetEngine.mockReturnValue(fake as unknown as ReturnType<typeof getEngine>);

      await renderHook(() => useRetiredMapData());
      await tick(5);

      expect(fake.getRoutesStatusData).not.toHaveBeenCalled();
      expect(routesStatusIsFollowed()).toBe(false);
    });
  });
});
