/**
 * Scenario: the athlete finishes or discards a lift on the phone while a Garmin watch follows it.
 * Expected behaviour: the watch is sent the engine's `over` message before the link stops, the
 * link still stops when the watch never answers, and a lift with nothing owed stops at once.
 */

import { PermissionsAndroid, Platform } from 'react-native';
import { strength } from 'veloqrs';

import {
  endStrengthWatch,
  followStrengthWatch,
  getStrengthWatchView,
  holdWatchLink,
  restartWatchLink,
  stopStrengthWatch,
} from '@/features/recording/lib/strengthWatch';
import { sendToWatch, stopWatchLink } from '@/shared/native/garminWatch';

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
