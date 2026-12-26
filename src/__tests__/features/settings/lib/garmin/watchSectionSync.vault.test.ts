/**
 * Scenario: the Veloq screen on a Garmin watch, open in a run, says hello and is sent its sections
 * in batches.
 * Expected behaviour: one batch is out at a time. With no answer from the watch no second batch
 * goes and the sections read sent and not confirmed. The watch's answer, and only it, lets the next
 * batch go, and a sync with nothing left owed reads confirmed. Nothing goes while a lift is live.
 * The phone's position held as the sync began goes with every batch and the counts, so the area the
 * athlete is in is sent first.
 */

import { sections, strength } from 'veloqrs';

import { readHeldPosition } from '@/shared/app/useUserLocation';

import {
  getWatchSectionSync,
  listenForWatchSections,
  syncSectionsToWatch,
  WATCH_ANSWER_WAIT_MS,
} from '@/features/settings/lib/garmin/watchSectionSync';
import {
  addWatchMessageListener,
  askBackgroundWatchSync,
  holdWatchSync,
  releaseWatchSync,
  sendSyncToWatch,
  type WatchMessage,
} from '@/shared/native/garminWatch';

jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub').withOverrides({}));
jest.mock('@/shared/app/useUserLocation', () => ({
  readHeldPosition: jest.fn(async () => null),
}));
jest.mock('@/shared/native/garminWatch', () => ({
  addWatchMessageListener: jest.fn(() => () => {}),
  askBackgroundWatchSync: jest.fn(),
  holdWatchSync: jest.fn(() => 'connected'),
  releaseWatchSync: jest.fn(),
  sendSyncToWatch: jest.fn(async () => 'sent'),
}));

const mockEngineListeners = new Map<string, () => void>();
jest.mock('@/shared/native/engine', () => ({
  getEngine: () => ({
    subscribe: (event: string, listener: () => void) => {
      mockEngineListeners.set(event, listener);
      return () => {};
    },
  }),
}));

const mockBatch = sections.watchSectionBatch as jest.Mock;
const mockHeld = sections.watchSectionHeld as jest.Mock;
const mockCounts = sections.watchSectionCounts as jest.Mock;
const mockHere = readHeldPosition as jest.Mock;
const mockLive = strength.getLiveStrengthSession as jest.Mock;
const mockSend = sendSyncToWatch as jest.Mock;
const mockRelease = releaseWatchSync as jest.Mock;

const WATCH = '3021';

/**
 * The engine as it stands to this test: each batch is owed until the watch's last answer names
 * every section in it, so with no answer the first is owed again and never the second.
 */
function owe(batches: string[][]): void {
  let held = new Set<string>();
  mockHeld.mockImplementation((text: string) => {
    const named = (JSON.parse(text) as { s: { i: string }[] }).s.map((entry) => entry.i);
    held = new Set(named);
    return named.length;
  });
  mockBatch.mockImplementation(async (_watch: string, sync: number, place: number) => {
    const next = batches.find((ids) => ids.some((id) => !held.has(id)));
    return next
      ? JSON.stringify({ k: 'sec', v: 1, n: sync, i: place, w: [], s: next.map((id) => ({ id })) })
      : undefined;
  });
}

let watchSays: (message: WatchMessage) => void = () => {};

function sentBatches(): WatchMessage[] {
  return mockSend.mock.calls
    .map(([message]) => message as WatchMessage)
    .filter((m) => m.k === 'sec');
}

beforeAll(() => {
  (addWatchMessageListener as jest.Mock).mockImplementation((listener) => {
    watchSays = listener;
    return () => {};
  });
  listenForWatchSections();
});

beforeEach(() => {
  jest.useFakeTimers();
  mockSend.mockClear();
  mockRelease.mockClear();
  mockBatch.mockReset();
  mockHeld.mockReset();
  mockCounts.mockClear();
  mockHere.mockReset().mockResolvedValue(null);
  (holdWatchSync as jest.Mock).mockClear();
  mockLive.mockReturnValue(null);
});

afterEach(async () => {
  await jest.advanceTimersByTimeAsync(WATCH_ANSWER_WAIT_MS);
  jest.useRealTimers();
});

async function hello(): Promise<void> {
  watchSays({ k: 'hello', v: 1, role: 'sections', w: WATCH });
  await jest.advanceTimersByTimeAsync(0);
}

describe('the section sync to the watch', () => {
  it('sends no second batch while the first is unanswered and reads sent and not confirmed', async () => {
    owe([['run-a', 'run-b'], ['run-c']]);

    await hello();
    expect(sentBatches().map((m) => m.i)).toEqual([0]);
    expect(getWatchSectionSync().phase).toBe('sending');

    await jest.advanceTimersByTimeAsync(WATCH_ANSWER_WAIT_MS);

    expect(sentBatches()).toHaveLength(1);
    expect(getWatchSectionSync().phase).toBe('sentNotConfirmed');
    expect(mockRelease).toHaveBeenCalledTimes(1);
  });

  it('sends the next batch only on the watch answering this sync, and ends confirmed', async () => {
    owe([['run-a'], ['run-b']]);
    await hello();
    const sync = sentBatches()[0].n as number;

    watchSays({ k: 'held', v: 1, n: sync + 1, w: WATCH, s: [{ i: 'run-a', r: 1 }] });
    await jest.advanceTimersByTimeAsync(0);
    expect(sentBatches()).toHaveLength(1);

    watchSays({ k: 'held', v: 1, n: sync, w: WATCH, s: [{ i: 'run-a', r: 1 }] });
    await jest.advanceTimersByTimeAsync(0);
    expect(sentBatches().map((m) => [m.n, m.i])).toEqual([
      [sync, 0],
      [sync, 1],
    ]);
    expect(getWatchSectionSync().phase).toBe('sending');

    watchSays({
      k: 'held',
      v: 1,
      n: sync,
      w: WATCH,
      s: [
        { i: 'run-a', r: 1 },
        { i: 'run-b', r: 2 },
      ],
    });
    await jest.advanceTimersByTimeAsync(0);

    expect(sentBatches()).toHaveLength(2);
    expect(getWatchSectionSync().phase).toBe('confirmed');
    expect(mockRelease).toHaveBeenCalledTimes(1);
  });

  it('passes the position held as the sync began to every batch and to the counts', async () => {
    owe([['syd-a'], ['syd-b']]);
    mockHere.mockResolvedValueOnce({ lat: -33.86, lng: 151.21 }).mockResolvedValue(null);
    await hello();
    const sync = sentBatches()[0].n as number;

    watchSays({ k: 'held', v: 1, n: sync, w: WATCH, s: [{ i: 'syd-a', r: 1 }] });
    await jest.advanceTimersByTimeAsync(0);
    watchSays({
      k: 'held',
      v: 1,
      n: sync,
      w: WATCH,
      s: [
        { i: 'syd-a', r: 1 },
        { i: 'syd-b', r: 2 },
      ],
    });
    await jest.advanceTimersByTimeAsync(0);

    expect(getWatchSectionSync().phase).toBe('confirmed');
    const positions = mockBatch.mock.calls.map((call) => call.slice(4, 6));
    expect(positions.length).toBeGreaterThan(1);
    for (const position of positions) expect(position).toEqual([-33.86, 151.21]);
    expect(mockCounts).toHaveBeenLastCalledWith(WATCH, expect.any(Number), -33.86, 151.21);
  });

  it('sends nothing while a lift is live', async () => {
    owe([['run-a']]);
    mockLive.mockReturnValue({ endedAt: null });

    await hello();
    const asked = await syncSectionsToWatch();

    expect(asked).toBe(false);
    expect(mockSend).not.toHaveBeenCalled();
  });

  it('asks the sync that runs with Veloq closed after a detection run and a section edit', () => {
    const ask = askBackgroundWatchSync as jest.Mock;
    for (const event of ['detectionApplied', 'sections']) {
      ask.mockClear();
      mockEngineListeners.get(event)?.();
      expect(ask).toHaveBeenCalled();
    }
  });
});
