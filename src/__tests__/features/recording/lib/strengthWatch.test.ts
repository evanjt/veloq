/**
 * Scenario: the athlete finishes or discards a lift on the phone while a Garmin watch follows it.
 * Expected behaviour: the watch is sent the engine's `over` message before the link stops, the
 * link still stops when the watch never answers, and a lift with nothing owed stops at once.
 */

import { PermissionsAndroid, Platform } from 'react-native';
import { strength } from 'veloqrs';

import {
  dismissLiftOffer,
  endStrengthWatch,
  followStrengthWatch,
  getLiftOffer,
  holdLiftOffer,
  getStrengthWatchView,
  holdWatchLink,
  onStrengthWatchOutcome,
  restartWatchLink,
  stopStrengthWatch,
} from '@/features/recording/lib/strengthWatch';
import { LIFT_FIELD_APP_ID } from '@/shared/native/garminLiftField';
import {
  addWatchMessageListener,
  holdWatchPage,
  readWatchInfo,
  sendToWatch,
  startWatchLink,
  stopWatchLink,
  watchStateDetail,
} from '@/shared/native/garminWatch';

jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub').withOverrides({}));
jest.mock('@/shared/native/engine', () => ({ getEngine: () => null }));
jest.mock('@/features/recording/lib/recordingNotification', () => ({
  repostStrengthNotification: jest.fn(),
}));
jest.mock('@/shared/native/garminWatch', () => ({
  addWatchMessageListener: jest.fn(() => () => {}),
  addWatchRetryListener: jest.fn(() => () => {}),
  addWatchStateListener: jest.fn(() => () => {}),
  askWatchRetry: jest.fn(),
  cancelWatchRetry: jest.fn(),
  holdWatchPage: jest.fn(() => ({ state: 'noWatch', heldLocked: false })),
  readWatchInfo: jest.fn(async () => null),
  sendToWatch: jest.fn(),
  startWatchLink: jest.fn(() => ({ state: 'noWatch', heldLocked: false })),
  stopWatchLink: jest.fn(),
  watchStateDetail: jest.fn(() => ({ reason: null, knownWatches: [] })),
}));

const OVER = JSON.stringify({ k: 'over', v: 1, id: 'lift-1', at: 1_800_000_300 });
const mockOver = strength.watchOver as jest.Mock;
const mockSend = sendToWatch as jest.Mock;
const mockStop = stopWatchLink as jest.Mock;

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  mockOver.mockReturnValue([]);
  mockSend.mockResolvedValue('sent');
});

afterEach(() => {
  stopStrengthWatch();
  jest.useRealTimers();
});

describe('endStrengthWatch', () => {
  it('sends over before it stops the link', async () => {
    mockOver.mockReturnValue([OVER]);
    followStrengthWatch();
    mockStop.mockClear();

    endStrengthWatch();
    await jest.advanceTimersByTimeAsync(0);

    expect(mockSend).toHaveBeenCalledWith(JSON.parse(OVER));
    expect(mockStop).toHaveBeenCalledTimes(1);
    expect(mockSend.mock.invocationCallOrder[0]).toBeLessThan(mockStop.mock.invocationCallOrder[0]);
  });

  it('sends the acknowledgement of a stop from the watch before the link stops', async () => {
    const ACK = { k: 'ack', v: 1, id: 'lift-1', seq: 4 };
    (strength.watchMessage as jest.Mock).mockReturnValue({
      reply: JSON.stringify(ACK),
      changed: true,
      owed: false,
      outcome: { session: { id: 'lift-1' } },
    });
    followStrengthWatch();
    // A stop settles the lift, which ends the watch link from the outcome listener.
    const unlisten = onStrengthWatchOutcome(() => endStrengthWatch());
    mockSend.mockClear();
    mockStop.mockClear();
    const onMessage = (addWatchMessageListener as jest.Mock).mock.calls[0][0];

    onMessage({ k: 'ev', v: 1, id: 'lift-1', seq: 4 });
    await jest.advanceTimersByTimeAsync(0);

    expect(mockSend).toHaveBeenCalledWith(ACK);
    expect(mockStop).toHaveBeenCalledTimes(1);
    expect(mockSend.mock.invocationCallOrder[0]).toBeLessThan(mockStop.mock.invocationCallOrder[0]);
    unlisten();
  });

  it('holds the link while the watch has not answered and stops it after the limit', async () => {
    mockOver.mockReturnValue([OVER]);
    mockSend.mockReturnValue(new Promise(() => {}));
    followStrengthWatch();
    mockStop.mockClear();

    endStrengthWatch();
    await jest.advanceTimersByTimeAsync(2_000);
    expect(mockStop).not.toHaveBeenCalled();

    await jest.advanceTimersByTimeAsync(2_000);
    expect(mockStop).toHaveBeenCalledTimes(1);
  });

  it('stops the link at once when nothing is owed', () => {
    followStrengthWatch();
    mockStop.mockClear();

    endStrengthWatch();

    expect(mockSend).not.toHaveBeenCalled();
    expect(mockStop).toHaveBeenCalledTimes(1);
  });

  it('leaves a link that followed a newer lift alone', async () => {
    mockOver.mockReturnValue([OVER]);
    mockSend.mockReturnValue(new Promise(() => {}));
    followStrengthWatch();
    endStrengthWatch();
    stopStrengthWatch();
    followStrengthWatch();
    mockStop.mockClear();

    await jest.advanceTimersByTimeAsync(4_000);

    expect(mockStop).not.toHaveBeenCalled();
  });

  it('keeps the link when a follow is asked while the over is still in flight', async () => {
    mockOver.mockReturnValue([OVER]);
    mockSend.mockReturnValue(new Promise(() => {}));
    followStrengthWatch();
    endStrengthWatch();
    followStrengthWatch();
    mockStop.mockClear();

    await jest.advanceTimersByTimeAsync(4_000);

    expect(mockStop).not.toHaveBeenCalled();
  });

  it('does nothing when no lift follows the watch', () => {
    endStrengthWatch();

    expect(mockOver).not.toHaveBeenCalled();
    expect(mockStop).not.toHaveBeenCalled();
  });
});

describe('the Garmin watch page hold', () => {
  it('opens the link with no service, and a restart keeps it so', () => {
    const held = holdWatchLink();
    expect(restartWatchLink()).toBe(true);

    expect(holdWatchPage).toHaveBeenCalledTimes(2);
    expect(startWatchLink).not.toHaveBeenCalled();
    held.release();
  });

  it('gives way to the lift hold when a lift is followed on the page', () => {
    const held = holdWatchLink();

    followStrengthWatch();
    held.release();

    expect(startWatchLink).toHaveBeenCalledTimes(1);
    expect(stopWatchLink).not.toHaveBeenCalled();
  });

  it('still closes the link on release after a restart, with no lift', () => {
    const held = holdWatchLink();
    mockStop.mockClear();

    expect(restartWatchLink()).toBe(true);
    held.release();

    expect(mockStop).toHaveBeenCalledTimes(2);
    expect(getStrengthWatchView().status).toBeNull();
  });
});

describe('the nearby devices grant', () => {
  it('is read again when the lift asks to follow while already following', async () => {
    const original = Platform.OS;
    const version = Platform.Version;
    Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
    Object.defineProperty(Platform, 'Version', { value: 34, configurable: true });
    const check = jest.spyOn(PermissionsAndroid, 'check').mockResolvedValue(false);
    try {
      followStrengthWatch();
      await jest.advanceTimersByTimeAsync(0);
      const last = () => (strength.watchStatus as jest.Mock).mock.calls.at(-1)?.[0];
      expect(last().nearbyGranted).toBe(false);

      check.mockResolvedValue(true);
      followStrengthWatch();
      await jest.advanceTimersByTimeAsync(0);

      expect(last().nearbyGranted).toBe(true);
    } finally {
      check.mockRestore();
      Object.defineProperty(Platform, 'OS', { value: original, configurable: true });
      Object.defineProperty(Platform, 'Version', { value: version, configurable: true });
    }
  });
});

describe('a connect', () => {
  it('says hello to the field before the join, as a link that opened after the page closed one', async () => {
    (startWatchLink as jest.Mock).mockReturnValue({ state: 'connected', heldLocked: false });
    (holdWatchPage as jest.Mock).mockReturnValue({ state: 'connected', heldLocked: false });
    (strength.watchJoin as jest.Mock).mockReturnValue([
      JSON.stringify({ k: 'plan', v: 1, id: 'lift-1' }),
    ]);
    const held = holdWatchLink();
    held.release();
    mockSend.mockClear();

    followStrengthWatch();
    await jest.advanceTimersByTimeAsync(0);

    const kinds = mockSend.mock.calls.map(([message]) => message.k);
    expect(kinds).toEqual(['hello', 'plan']);
    (startWatchLink as jest.Mock)
      .mockReset()
      .mockReturnValue({ state: 'noWatch', heldLocked: false });
    (holdWatchPage as jest.Mock)
      .mockReset()
      .mockReturnValue({ state: 'noWatch', heldLocked: false });
    (strength.watchJoin as jest.Mock).mockReset();
  });

  it('gives the engine the clock, and reads the status again once the wait is over', async () => {
    (startWatchLink as jest.Mock).mockReturnValueOnce({ state: 'connected', heldLocked: false });
    followStrengthWatch();
    await jest.advanceTimersByTimeAsync(0);
    const status = strength.watchStatus as jest.Mock;
    expect(status.mock.calls.at(-1)?.[0].now).toEqual(expect.any(Number));
    const before = status.mock.calls.length;

    await jest.advanceTimersByTimeAsync(10_000);

    expect(status.mock.calls.length).toBeGreaterThan(before);
  });
});

describe('the lift screen install', () => {
  it('is read again when the field says hello, not kept from the connect', async () => {
    (startWatchLink as jest.Mock).mockReturnValueOnce({ state: 'connected', heldLocked: false });
    followStrengthWatch();
    await jest.advanceTimersByTimeAsync(0);
    const reads = readWatchInfo as jest.Mock;
    expect(reads).toHaveBeenCalledTimes(1);

    const calls = (addWatchMessageListener as jest.Mock).mock.calls;
    const onWatchMessage: (message: Record<string, unknown>) => void = calls.at(-1)?.[0];
    onWatchMessage({ k: 'hello', v: 1, app: '0.5.0', id: 'lift-1', rev: 1 });
    expect(reads).toHaveBeenCalledTimes(2);

    onWatchMessage({ k: 'hello', v: 1, field: 'sets', app: '0.5.0' });
    onWatchMessage({ k: 'lap', v: 1 });
    expect(reads).toHaveBeenCalledTimes(2);
  });

  it('does not tell the engine a lift screen the watch never answered is missing', async () => {
    (startWatchLink as jest.Mock).mockReturnValueOnce({ state: 'connected', heldLocked: false });
    (readWatchInfo as jest.Mock).mockResolvedValueOnce({
      watchName: 'Fenix 7',
      installed: { [LIFT_FIELD_APP_ID]: false },
      versions: {},
      unknown: [LIFT_FIELD_APP_ID],
    });
    followStrengthWatch();
    await jest.advanceTimersByTimeAsync(0);

    const last = () => (strength.watchStatus as jest.Mock).mock.calls.at(-1)?.[0];
    expect(last()).not.toHaveProperty('liftFieldInstalled');
    expect(getStrengthWatchView().fields).toEqual({
      installed: { [LIFT_FIELD_APP_ID]: false },
      versions: {},
      unknown: [LIFT_FIELD_APP_ID],
    });
  });

  it('still tells the engine a lift screen the watch answered as missing is missing', async () => {
    (startWatchLink as jest.Mock).mockReturnValueOnce({ state: 'connected', heldLocked: false });
    (readWatchInfo as jest.Mock).mockResolvedValueOnce({
      watchName: 'Fenix 7',
      installed: { [LIFT_FIELD_APP_ID]: false },
      versions: {},
      unknown: [],
    });
    followStrengthWatch();
    await jest.advanceTimersByTimeAsync(0);

    const last = () => (strength.watchStatus as jest.Mock).mock.calls.at(-1)?.[0];
    expect(last().liftFieldInstalled).toBe(false);
  });

  it('keeps the answer it had when a later read misses the lift screen', async () => {
    (startWatchLink as jest.Mock).mockReturnValueOnce({ state: 'connected', heldLocked: false });
    (readWatchInfo as jest.Mock).mockResolvedValueOnce({
      watchName: 'Fenix 7',
      installed: { [LIFT_FIELD_APP_ID]: true },
      versions: {},
      unknown: [],
    });
    followStrengthWatch();
    await jest.advanceTimersByTimeAsync(0);
    const onWatchMessage: (message: Record<string, unknown>) => void = (
      addWatchMessageListener as jest.Mock
    ).mock.calls.at(-1)?.[0];

    (readWatchInfo as jest.Mock).mockResolvedValueOnce({
      watchName: 'Fenix 7',
      installed: { [LIFT_FIELD_APP_ID]: false },
      versions: {},
      unknown: [LIFT_FIELD_APP_ID],
    });
    onWatchMessage({ k: 'hello', v: 1, id: 'lift-1', rev: 2 });
    await jest.advanceTimersByTimeAsync(0);

    const last = () => (strength.watchStatus as jest.Mock).mock.calls.at(-1)?.[0];
    expect(last().liftFieldInstalled).toBe(true);
    expect(getStrengthWatchView().fields?.unknown).toEqual([LIFT_FIELD_APP_ID]);
  });
});

describe('the lift screen opening on the watch with no lift live', () => {
  const connect = () => {
    (strength.getLiveStrengthSession as jest.Mock).mockReset();
    (strength.watchMessage as jest.Mock).mockReset();
    (watchStateDetail as jest.Mock).mockReturnValue({ reason: null, knownWatches: ['Fenix 7'] });
    (holdWatchPage as jest.Mock).mockReturnValueOnce({ state: 'connected', heldLocked: false });
    const release = holdLiftOffer();
    const hear: (message: Record<string, unknown>) => void = (
      addWatchMessageListener as jest.Mock
    ).mock.calls.at(-1)?.[0];
    return { release, hear };
  };

  afterEach(() => {
    (watchStateDetail as jest.Mock).mockReturnValue({ reason: null, knownWatches: [] });
    (strength.getLiveStrengthSession as jest.Mock).mockReturnValue(null);
  });

  it('offers once for a lift hello, not for a run hello, and can be put away', () => {
    const { release, hear } = connect();
    hear({ k: 'hello', v: 1, field: 'run' });
    expect(getLiftOffer()).toBe(false);

    hear({ k: 'hello', v: 1, app: '1.1.1' });
    expect(getLiftOffer()).toBe(true);
    dismissLiftOffer();
    expect(getLiftOffer()).toBe(false);
    hear({ k: 'hello', v: 1, app: '1.1.1' });
    expect(getLiftOffer()).toBe(false);
    release();
  });

  it('does not offer while a lift is live', () => {
    const { release, hear } = connect();
    (strength.getLiveStrengthSession as jest.Mock).mockReturnValue({ id: 'lift-1' });
    hear({ k: 'hello', v: 1, app: '1.1.1' });
    expect(getLiftOffer()).toBe(false);
    release();
  });

  it('holds the link only for a watch that is set up, and releasing lets it go', () => {
    (holdWatchPage as jest.Mock).mockReturnValueOnce({ state: 'noWatch', heldLocked: false });
    holdLiftOffer()();
    expect(stopWatchLink).toHaveBeenCalledTimes(1);

    const { release } = connect();
    (stopWatchLink as jest.Mock).mockClear();
    release();
    expect(stopWatchLink).toHaveBeenCalledTimes(1);
    expect(getLiftOffer()).toBe(false);
  });
});
