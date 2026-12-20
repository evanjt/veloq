/**
 * Scenario: the section or route detail read throws, the engine is closed, or the record
 * does not exist.
 *
 * Expected behaviour: each hook reports which of the three happened, so the screen shows
 * a failure state for a throw and the not-found text only for a missing record.
 */

import { act, renderHook } from '@testing-library/react-native';

import { useSectionDetailData } from '@/features/routes/hooks/useSectionDetailData';
import { useRouteDetailData } from '@/features/routes/hooks/useRouteDetailData';
import { bumpDetailRefresh } from '@/features/routes/lib/sharedDetailRead';
import type { SectionDetailData } from 'veloqrs';

// The routes namespace answers through the engine handle unless a test sets
// its own answer here, so the handle and the namespace can be told apart.
const mockRouteAnswer: { detail?: unknown } = {};

jest.mock('veloqrs', () => {
  const stub = require('@/__tests__/__shared__/veloqrsStub');
  const over = stub.namespacesOver(() => require('@/shared/native/engine').getEngine());
  return stub.withOverrides({
    ...over,
    routes: {
      ...over.routes,
      getRouteDetailData: (...args: unknown[]) =>
        mockRouteAnswer.detail ??
        (over.routes.getRouteDetailData as (...a: unknown[]) => unknown)(...args),
    },
  });
});

const mockGetEngine = jest.fn();
jest.mock('@/shared/native/engine', () => ({
  isEngineReady: () => true,
  getEngine: () => mockGetEngine(),
}));

const failure = Object.assign(new Error('reader pool'), { tag: 'Database' });

describe('section detail read status', () => {
  afterEach(() => mockGetEngine.mockReset());

  it('reports a thrown read as failed and keeps the error', async () => {
    mockGetEngine.mockReturnValue({
      subscribe: () => () => {},
      getSectionDetailData: () => {
        throw failure;
      },
    });
    const { result } = await renderHook(() => useSectionDetailData('s1', 0));
    expect(result.current.data).toBeNull();
    expect(result.current.status).toEqual({ kind: 'failed', error: failure });
  });

  it('reports a closed engine as closed', async () => {
    mockGetEngine.mockReturnValue({
      subscribe: () => () => {},
      getSectionDetailData: () => undefined,
    });
    const { result } = await renderHook(() => useSectionDetailData('s1', 0));
    expect(result.current.status).toEqual({ kind: 'closed' });
  });

  it('reports a delegate answering undefined as closed', async () => {
    mockGetEngine.mockReturnValue({
      subscribe: () => () => {},
      getSectionDetailData: () => undefined,
    });
    const { result } = await renderHook(() => useSectionDetailData('s1', 0));
    expect(result.current.status).toEqual({ kind: 'closed' });
  });

  it('reports a bundle with no section as missing', async () => {
    mockGetEngine.mockReturnValue({
      subscribe: () => () => {},
      getSectionDetailData: () => ({ activityCount: 0, section: undefined }),
    });
    const { result } = await renderHook(() => useSectionDetailData('s1', 0));
    expect(result.current.status).toEqual({ kind: 'missing' });
  });

  it('carries the ledger departure of a missing section', async () => {
    const retirement = { kind: 'merged', at: '2026-08-01', into: 's2', intoName: 'Hill' };
    mockGetEngine.mockReturnValue({
      subscribe: () => () => {},
      getSectionDetailData: () => ({ activityCount: 0, section: undefined, retirement }),
    });
    const { result } = await renderHook(() => useSectionDetailData('s1', 0));
    expect(result.current.status).toEqual({ kind: 'missing' });
    expect(result.current.retirement).toEqual(retirement);
  });

  it('carries no departure for a missing section the ledger never saw', async () => {
    mockGetEngine.mockReturnValue({
      subscribe: () => () => {},
      getSectionDetailData: () => ({ activityCount: 0, section: undefined }),
    });
    const { result } = await renderHook(() => useSectionDetailData('s1', 0));
    expect(result.current.retirement).toBeNull();
  });

  it('drops the old bundle when a re-read finds the open section retired', async () => {
    const listeners = new Map<string, Set<() => void>>();
    const retirement = { kind: 'merged', at: '2026-08-01', into: 's2', intoName: 'Hill' };
    const read = jest.fn(() => ({ activityCount: 3, section: { id: 's1' } }) as unknown);
    mockGetEngine.mockReturnValue({
      subscribe: (channel: string, listener: () => void) => {
        if (!listeners.has(channel)) listeners.set(channel, new Set());
        listeners.get(channel)!.add(listener);
        return () => listeners.get(channel)!.delete(listener);
      },
      getSectionDetailData: read,
    });
    const { result } = await renderHook(() => useSectionDetailData('s1', 0));
    expect(result.current.data?.section).toEqual({ id: 's1' });

    read.mockReturnValue({ activityCount: 0, section: undefined, retirement });
    await act(() => {
      for (const listener of listeners.get('detectionApplied') ?? []) listener();
    });

    expect(result.current.data).toBeNull();
    expect(result.current.status).toEqual({ kind: 'missing' });
    expect(result.current.retirement).toEqual(retirement);
  });

  it('reports a found section as ok', async () => {
    mockGetEngine.mockReturnValue({
      subscribe: () => () => {},
      getSectionDetailData: () => ({ activityCount: 3, section: { id: 's1' } }),
    });
    const { result } = await renderHook(() => useSectionDetailData('s1', 0));
    expect(result.current.status).toEqual({ kind: 'ok' });
    expect(result.current.data?.activityCount).toBe(3);
  });

  vaultIt(
    'passes activity rows through with the engine speed and start time unchanged',
    async () => {
      const row = {
        activityId: 'ride-1',
        name: 'Morning ride',
        sportType: 'Ride',
        startTime: 1_700_000_000,
        distance: 1000,
        movingTime: 300,
        averageSpeed: 1000 / 300,
      };
      mockGetEngine.mockReturnValue({
        subscribe: () => () => {},
        getSectionDetailData: () => ({
          activityCount: 1,
          section: { id: 's1' },
          activityRows: [row],
          mapSignatures: [],
        }),
      });

      const { result } = await renderHook(() => useSectionDetailData('s1', 0));
      expect(result.current.data?.activityRows?.[0]).toBe(row);
    }
  );

  vaultIt('does not read an unused nearby bundle', async () => {
    const shapeHasNoNearby: 'nearby' extends keyof SectionDetailData ? false : true = true;
    const nearby = jest.fn(() => {
      throw new Error('nearby geometry was decoded');
    });
    mockGetEngine.mockReturnValue({
      subscribe: () => () => {},
      getSectionDetailData: () => ({
        activityCount: 3,
        section: { id: 's1' },
        get nearby() {
          return nearby();
        },
      }),
    });
    const { result } = await renderHook(() => useSectionDetailData('s1', 0));
    expect(result.current.status).toEqual({ kind: 'ok' });
    expect(nearby).not.toHaveBeenCalled();
    expect(shapeHasNoNearby).toBe(true);
  });
});

describe('route detail read status', () => {
  afterEach(() => mockGetEngine.mockReset());

  it('reports a thrown read as failed and keeps the error', async () => {
    mockGetEngine.mockReturnValue({
      subscribe: () => () => {},
      getRouteDetailData: () => {
        throw failure;
      },
    });
    const { result } = await renderHook(() => useRouteDetailData('g1'));
    expect(result.current.data).toBeNull();
    expect(result.current.status).toEqual({ kind: 'failed', error: failure });
  });

  it('reports a closed engine as closed', async () => {
    mockGetEngine.mockReturnValue({
      subscribe: () => () => {},
      getRouteDetailData: () => undefined,
    });
    const { result } = await renderHook(() => useRouteDetailData('g1'));
    expect(result.current.status).toEqual({ kind: 'closed' });
  });

  it('reports a bundle with no group as missing', async () => {
    mockGetEngine.mockReturnValue({
      subscribe: () => () => {},
      getRouteDetailData: () => ({ activityCount: 0, group: undefined }),
    });
    const { result } = await renderHook(() => useRouteDetailData('g1'));
    expect(result.current.status).toEqual({ kind: 'missing' });
  });

  it('reads the detail through the routes namespace, not the handle', async () => {
    const detail = { activityCount: 2, group: { groupId: 'g1' } };
    mockGetEngine.mockReturnValue({ subscribe: () => () => {} });
    mockRouteAnswer.detail = detail;
    try {
      const { result } = await renderHook(() => useRouteDetailData('g1'));
      expect(result.current.status).toEqual({ kind: 'ok' });
      expect(result.current.data).toEqual(detail);
    } finally {
      delete mockRouteAnswer.detail;
    }
  });
});

/**
 * Scenario: the route's card, its map and its calendar mount as readers of one route, and the
 * engine announces `groups` while they are mounted.
 * Expected behaviour: one engine read answers every reader of a route at a given announcement,
 * and a different route is read on its own.
 */
describe('route detail read shared across mounted readers', () => {
  function emitterEngine(read: jest.Mock) {
    const listeners = new Map<string, Set<() => void>>();
    return {
      emit: (event: string) => listeners.get(event)?.forEach((cb) => cb()),
      engine: {
        getRouteDetailData: read,
        subscribe: (event: string, cb: () => void) => {
          if (!listeners.has(event)) listeners.set(event, new Set());
          listeners.get(event)?.add(cb);
          return () => listeners.get(event)?.delete(cb);
        },
      },
    };
  }

  const detail = (groupId: string, n: number) => ({
    activityCount: n,
    group: { groupId },
  });

  afterEach(() => mockGetEngine.mockReset());

  it('reads the engine once for the card and the map of one route', async () => {
    const read = jest.fn((groupId: string) => detail(groupId, 1));
    const { engine } = emitterEngine(read);
    mockGetEngine.mockReturnValue(engine);

    await renderHook(() => useRouteDetailData('shared-card-map'));
    await renderHook(() => useRouteDetailData('shared-card-map'));
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('reads the engine once per groups announcement however many readers are mounted', async () => {
    let n = 0;
    const read = jest.fn((groupId: string) => detail(groupId, ++n));
    const { emit, engine } = emitterEngine(read);
    mockGetEngine.mockReturnValue(engine);

    const first = await renderHook(() => useRouteDetailData('shared-announce'));
    await renderHook(() => useRouteDetailData('shared-announce'));
    expect(read).toHaveBeenCalledTimes(1);

    await act(async () => emit('groups'));
    expect(read).toHaveBeenCalledTimes(2);
    expect(first.result.current.data?.activityCount).toBe(2);
  });

  it('does not answer another route from the first route read', async () => {
    const read = jest.fn((groupId: string) => detail(groupId, 1));
    const { engine } = emitterEngine(read);
    mockGetEngine.mockReturnValue(engine);

    await renderHook(() => useRouteDetailData('shared-first'));
    const other = await renderHook(() => useRouteDetailData('shared-second'));
    expect(read).toHaveBeenCalledTimes(2);
    expect(other.result.current.data?.group).toEqual({ groupId: 'shared-second' });
  });

  it('reads the route again for every reader once a refresh of it is made', async () => {
    let n = 0;
    const read = jest.fn((groupId: string) => detail(groupId, ++n));
    const { engine } = emitterEngine(read);
    mockGetEngine.mockReturnValue(engine);

    const card = await renderHook(() => useRouteDetailData('shared-refresh'));
    const map = await renderHook(() => useRouteDetailData('shared-refresh'));
    expect(read).toHaveBeenCalledTimes(1);

    await act(async () => {
      bumpDetailRefresh('shared-refresh');
    });
    expect(read).toHaveBeenCalledTimes(2);
    expect(card.result.current.data?.activityCount).toBe(2);
    expect(map.result.current.data?.activityCount).toBe(2);
  });

  it('reads again when a later mount follows every reader unmounting', async () => {
    let n = 0;
    const read = jest.fn((groupId: string) => detail(groupId, ++n));
    const { engine } = emitterEngine(read);
    mockGetEngine.mockReturnValue(engine);

    const first = await renderHook(() => useRouteDetailData('shared-remount'));
    expect(first.result.current.data?.activityCount).toBe(1);
    first.unmount();

    const second = await renderHook(() => useRouteDetailData('shared-remount'));
    expect(read).toHaveBeenCalledTimes(2);
    expect(second.result.current.data?.activityCount).toBe(2);
  });
});
