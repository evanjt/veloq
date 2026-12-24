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
  readWatchSetup,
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
  probe: jest.fn(),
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
    mockModule.probe,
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

  it('names a companion field to the module only when one is given', () => {
    mockModule.start.mockReturnValue({ state: 'starting', heldLocked: true });
    startWatchLink(APP_ID, 'companion');
    expect(mockModule.start).toHaveBeenCalledWith(
      APP_ID,
      'recording.backgroundNotificationTitle',
      'companion'
    );
  });

  it('names the lift and the label of its Finish button, so the service notification can end it', () => {
    mockModule.start.mockReturnValue({ state: 'starting', heldLocked: true });
    startWatchLink(APP_ID, undefined, { session: 1_800_000_000 });
    expect(mockModule.start).toHaveBeenCalledWith(
      APP_ID,
      'recording.backgroundNotificationTitle',
      null,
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

describe('reading the watch for Settings', () => {
  it('reads the watch name and which fields it holds', async () => {
    mockModule.probe.mockReturnValue('connected');
    mockModule.status.mockReturnValue({
      state: 'connected',
      reason: null,
      knownWatches: ['Fenix 7'],
    });
    mockModule.info.mockResolvedValue({
      watchName: 'Fenix 7',
      installed: { lift: true },
      versions: { lift: 3 },
    });
    await expect(readWatchSetup(APP_ID, 'companion', ['lift', 'sets'])).resolves.toEqual({
      built: true,
      garminConnect: true,
      unavailableReason: null,
      knownWatches: ['Fenix 7'],
      state: 'connected',
      watchName: 'Fenix 7',
      installed: { lift: true, sets: false },
      versions: { lift: 3, sets: null },
    });
    expect(mockModule.probe).toHaveBeenCalledWith(APP_ID, 'companion');
  });

  it('reports no field installed and no name while no watch is linked', async () => {
    mockModule.probe.mockReturnValue('noWatch');
    const setup = await readWatchSetup(APP_ID, 'companion', ['lift']);
    expect(setup).toMatchObject({ garminConnect: true, state: 'noWatch', watchName: null });
    expect(setup.installed).toEqual({ lift: false });
    expect(mockModule.info).not.toHaveBeenCalled();
  });

  it('names the watch Garmin Connect knows while none is in reach', async () => {
    mockModule.probe.mockReturnValue('noWatch');
    mockModule.status.mockReturnValue({
      state: 'noWatch',
      reason: null,
      knownWatches: ['Fenix 7'],
    });
    const setup = await readWatchSetup(APP_ID, 'companion', ['lift']);
    expect(setup).toMatchObject({ state: 'noWatch', watchName: null, knownWatches: ['Fenix 7'] });
  });

  it('reports Garmin Connect there but needing an update, not missing', async () => {
    mockModule.probe.mockReturnValue('unavailable');
    mockModule.status.mockReturnValue({
      state: 'unavailable',
      reason: 'needsUpdate',
      knownWatches: [],
    });
    await expect(readWatchSetup(APP_ID, 'companion', ['lift'])).resolves.toMatchObject({
      garminConnect: true,
      unavailableReason: 'needsUpdate',
    });
  });

  it('reports Garmin Connect missing, and a build without the module', async () => {
    mockModule.probe.mockReturnValue('unavailable');
    mockModule.status.mockReturnValue({
      state: 'unavailable',
      reason: 'notInstalled',
      knownWatches: [],
    });
    await expect(readWatchSetup(APP_ID, 'companion', ['lift'])).resolves.toMatchObject({
      built: true,
      garminConnect: false,
      unavailableReason: 'notInstalled',
    });
    mockPresent = false;
    await expect(readWatchSetup(APP_ID, 'companion', ['lift'])).resolves.toMatchObject({
      built: false,
      garminConnect: false,
    });
    expect(openWatchStore('lift')).toBe(false);
  });

  it('opens a field’s store page', () => {
    mockModule.openStore.mockReturnValue(true);
    expect(openWatchStore('lift')).toBe(true);
    expect(mockModule.openStore).toHaveBeenCalledWith('lift');
  });
});
