/**
 * Scenario: the live lift asks the Garmin watch link to start, reads its state, sends and listens,
 * on Android where the module is built, on iOS where it is not, and where Garmin's library fails.
 *
 * Expected behaviour: with no module, as on iOS, every call answers unavailable and nothing throws.
 * A start or a send that throws, or a state the module does not name, reads as unavailable. Messages
 * cross in both directions as the maps they are.
 */

import {
  addWatchMessageListener,
  addWatchRetryListener,
  askWatchRetry,
  cancelWatchRetry,
  addWatchStateListener,
  openWatchStore,
  readWatchInfo,
  sendToWatch,
  startWatchLink,
  stopWatchLink,
  watchState,
} from '@/shared/native/garminWatch';

type Listener = (event: Record<string, unknown>) => void;

const listeners = new Map<string, Listener>();
const mockModule = {
  state: jest.fn(),
  status: jest.fn(),
  start: jest.fn(),
  stop: jest.fn(),
  info: jest.fn(),
  openStore: jest.fn(),
  send: jest.fn(),
  askRetry: jest.fn(),
  cancelRetry: jest.fn(),
  addListener: jest.fn((name: string, listener: Listener) => {
    listeners.set(name, listener);
    return { remove: () => listeners.delete(name) };
  }),
};
let mockPresent = true;

jest.mock('expo-modules-core', () => ({
  ...jest.requireActual('expo-modules-core'),
  requireOptionalNativeModule: (name: string) =>
    mockPresent && name === 'VeloqWatch' ? mockModule : null,
}));
jest.mock('@/i18n', () => ({ i18n: { t: (key: string) => key } }));

const APP_ID = '00000000-0000-4000-8000-000000000000';

beforeEach(() => {
  mockPresent = true;
  listeners.clear();
  for (const fn of [
    mockModule.state,
    mockModule.status,
    mockModule.start,
    mockModule.stop,
    mockModule.info,
    mockModule.openStore,
    mockModule.send,
    mockModule.askRetry,
    mockModule.cancelRetry,
  ]) {
    fn.mockReset();
  }
});

describe('with no module, as on iOS', () => {
  beforeEach(() => {
    mockPresent = false;
  });

  it('answers unavailable to every call and holds nothing', async () => {
    expect(watchState()).toBe('unavailable');
    expect(startWatchLink(APP_ID)).toEqual({ state: 'unavailable', heldLocked: false });
    await expect(sendToWatch({ k: 'plan' })).resolves.toBe('unavailable');
    expect(() => stopWatchLink()).not.toThrow();
    const message = jest.fn();
    const state = jest.fn();
    addWatchMessageListener(message)();
    addWatchStateListener(state)();
    addWatchRetryListener(jest.fn())();
    expect(() => askWatchRetry(5_000)).not.toThrow();
    expect(() => cancelWatchRetry()).not.toThrow();
    expect(message).not.toHaveBeenCalled();
    expect(state).not.toHaveBeenCalled();
  });
});

describe('when Garmin’s library fails to start', () => {
  it('reads a start that throws as unavailable', () => {
    mockModule.start.mockImplementation(() => {
      throw new Error('service unavailable');
    });
    expect(startWatchLink(APP_ID)).toEqual({ state: 'unavailable', heldLocked: false });
  });

  it('reports the unavailable state the module emits after a failed initialise', () => {
    const seen = jest.fn();
    addWatchStateListener(seen);
    listeners.get('onState')?.({ state: 'unavailable' });
    expect(seen).toHaveBeenCalledWith('unavailable', { reason: null, knownWatches: [] });
  });

  it('passes the reason Garmin Connect is not answering and the watches it knows', () => {
    const seen = jest.fn();
    addWatchStateListener(seen);
    listeners.get('onState')?.({ state: 'unavailable', reason: 'needsUpdate', knownWatches: [] });
    expect(seen).toHaveBeenLastCalledWith('unavailable', {
      reason: 'needsUpdate',
      knownWatches: [],
    });
    listeners.get('onState')?.({ state: 'noWatch', reason: null, knownWatches: ['Fenix 7', 4] });
    expect(seen).toHaveBeenLastCalledWith('noWatch', { reason: null, knownWatches: ['Fenix 7'] });
    listeners.get('onState')?.({ state: 'unavailable', reason: 'somethingNew' });
    expect(seen).toHaveBeenLastCalledWith('unavailable', { reason: null, knownWatches: [] });
  });

  it('reads a state the module does not name, or a read that throws, as unavailable', () => {
    mockModule.state.mockReturnValue('somethingNew');
    expect(watchState()).toBe('unavailable');
    mockModule.state.mockImplementation(() => {
      throw new Error('gone');
    });
    expect(watchState()).toBe('unavailable');
  });

  it('reads a send that rejects as failed', async () => {
    mockModule.send.mockRejectedValue(new Error('transfer'));
    await expect(sendToWatch({ k: 'plan' })).resolves.toBe('failed');
  });
});

describe('with the module and a watch', () => {
  it('starts the link for the data field with the recording notification title', () => {
    mockModule.start.mockReturnValue({ state: 'starting', heldLocked: true });
    expect(startWatchLink(APP_ID)).toEqual({ state: 'starting', heldLocked: true });
    expect(mockModule.start).toHaveBeenCalledWith(APP_ID, 'recording.backgroundNotificationTitle');
  });

  it('names the lift and the label of its Finish button, so the service notification can end it', () => {
    mockModule.start.mockReturnValue({ state: 'starting', heldLocked: true });
    startWatchLink(APP_ID, { session: 1_800_000_000 });
    expect(mockModule.start).toHaveBeenCalledWith(
      APP_ID,
      'recording.backgroundNotificationTitle',
      1_800_000_000,
      'recording.controls.finish'
    );
  });

  it('reads the connected state', () => {
    mockModule.state.mockReturnValue('connected');
    expect(watchState()).toBe('connected');
  });

  it('sends the map as given and answers the module’s result', async () => {
    const message = { k: 'plan', sets: [['Row', 8, 31.5]], rest: { s: 90 } };
    mockModule.send.mockResolvedValue('sent');
    await expect(sendToWatch(message)).resolves.toBe('sent');
    expect(mockModule.send).toHaveBeenCalledWith(message);
  });

  it('hands each arriving map to the listener untouched, until it is removed', () => {
    const seen = jest.fn();
    const remove = addWatchMessageListener(seen);
    const arrived = { k: 'lap', q: 7, hr: 132 };
    listeners.get('onMessage')?.({ message: arrived });
    expect(seen).toHaveBeenCalledWith(arrived);
    remove();
    expect(listeners.has('onMessage')).toBe(false);
  });

  it('asks the link for a retry, hears it once due and cancels the wait', () => {
    askWatchRetry(5_000);
    expect(mockModule.askRetry).toHaveBeenCalledWith(5_000);
    const due = jest.fn();
    const stop = addWatchRetryListener(due);
    listeners.get('onRetry')!({});
    expect(due).toHaveBeenCalledTimes(1);
    stop();
    expect(listeners.has('onRetry')).toBe(false);
    cancelWatchRetry();
    expect(mockModule.cancelRetry).toHaveBeenCalledTimes(1);
  });

  it('stops the link', () => {
    stopWatchLink();
    expect(mockModule.stop).toHaveBeenCalledTimes(1);
  });
});

describe('opening the store', () => {
  it('answers false in a build without the module', () => {
    mockPresent = false;
    expect(openWatchStore('lift')).toBe(false);
  });

  it('opens a field’s store page', () => {
    mockModule.openStore.mockReturnValue(true);
    expect(openWatchStore('lift')).toBe(true);
    expect(mockModule.openStore).toHaveBeenCalledWith('lift');
  });
});

describe('reading the watch’s fields', () => {
  const OTHER_ID = '00000000-0000-4000-8000-000000000001';

  it('passes on the ids the watch never answered, apart from the ones it did', async () => {
    mockModule.info.mockResolvedValue({
      watchName: 'Fenix 7',
      installed: { [APP_ID]: false, [OTHER_ID]: true },
      versions: { [OTHER_ID]: 3 },
      unknown: [APP_ID],
    });
    await expect(readWatchInfo([APP_ID, OTHER_ID])).resolves.toEqual({
      watchName: 'Fenix 7',
      installed: { [APP_ID]: false, [OTHER_ID]: true },
      versions: { [OTHER_ID]: 3 },
      unknown: [APP_ID],
    });
  });

  it('names no unknown id when the module names none', async () => {
    mockModule.info.mockResolvedValue({
      watchName: null,
      installed: { [APP_ID]: true },
      versions: {},
    });
    await expect(readWatchInfo([APP_ID])).resolves.toEqual({
      watchName: null,
      installed: { [APP_ID]: true },
      versions: {},
      unknown: [],
    });
  });
});
