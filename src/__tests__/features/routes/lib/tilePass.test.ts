/**
 * Scenario: a sync has started the heatmap tile pass and waits for it before
 * calling itself finished.
 *
 * Expected behaviour: nothing is read between the pass starting and Rust
 * announcing it, and the wait gives up on the foreground budget so a big pass
 * never holds the banner.
 */

import { awaitTilePass } from '@/features/routes/lib/tilePass';
import { heatmap } from 'veloqrs';

type MockListener = (payload?: unknown) => void;

const mockListeners = new Map<string, Set<MockListener>>();

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/veloqrsStub').withOverrides({
    heatmap: {
      pollTileGeneration: jest.fn(() => 'idle'),
      getHeatmapTileProgress: jest.fn(() => [0, 0]),
    },
    engine: {
      subscribe: jest.fn((event: string, callback: MockListener) => {
        const forEvent = mockListeners.get(event) ?? new Set<MockListener>();
        forEvent.add(callback);
        mockListeners.set(event, forEvent);
        return () => forEvent.delete(callback);
      }),
    },
  })
);

const poll = heatmap.pollTileGeneration as unknown as jest.Mock;
const progress = heatmap.getHeatmapTileProgress as unknown as jest.Mock;

/** Stands in for the announcement the tile worker makes when it finishes. */
function announce() {
  mockListeners.get('tilesGenerated')?.forEach((listener) => listener());
}

describe('awaitTilePass', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    mockListeners.clear();
    poll.mockReturnValue('idle');
    progress.mockReturnValue([0, 0]);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('reports the pass it is waiting on, once', async () => {
    poll.mockReturnValue('running');
    progress.mockReturnValue([3, 120]);
    const started = jest.fn();

    const wait = awaitTilePass(started);
    announce();
    await wait;

    expect(started).toHaveBeenCalledTimes(1);
    expect(started).toHaveBeenCalledWith(3, 120);
  });

  it('treats an unreadable progress read as an unknown total', async () => {
    poll.mockReturnValue('running');
    progress.mockReturnValue(null);
    const started = jest.fn();

    const settled = jest.fn();
    const wait = awaitTilePass(started).then(settled);
    expect(started).toHaveBeenCalledWith(0, 0);

    jest.advanceTimersByTime(3_000);
    await wait;

    expect(settled).toHaveBeenCalled();
  });
});
