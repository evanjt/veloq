import { AppState } from 'react-native';
import {
  initialLockState,
  isFrontUnlocked,
  isRecorderInFront,
  lockCovers,
  nativeMirror,
  reduceLock,
  reportRecorderInFront,
  reportSignedIn,
  useAppLock,
  whenUnlocked,
  whenFrontUnlocked,
  type LockEvent,
  type LockState,
} from '@/shared/app/appLock';

const MINUTE = 60_000;

function run(start: LockState, events: LockEvent[]): LockState {
  return events.reduce(reduceLock, start);
}

const oneMinute = { on: true, askAfterMs: MINUTE };
const unlocked = (): LockState => ({ ...initialLockState(oneMinute), locked: false });

/**
 * Scenario: the athlete leaves Veloq and comes back, takes a call, or unlocks the phone.
 * Expected behaviour: only a stay away at least as long as the setting, or a clock that ran
 * backwards, locks; nothing locks while the app stays in front or the lock is off.
 */
describe('app lock decision', () => {
  it('is locked on a cold start with the lock on, and open with it off', () => {
    expect(initialLockState(oneMinute).locked).toBe(true);
    expect(initialLockState({ on: false, askAfterMs: MINUTE }).locked).toBe(false);
  });

  it.each([
    [59_000, false],
    [60_000, true],
    [3_600_000, true],
    [-1, true],
  ])('after %d ms away with a one minute setting, locked is %s', (away, locked) => {
    const state = run(unlocked(), [
      { type: 'background', at: 10_000 },
      { type: 'active', at: 10_000 + away },
    ]);
    expect(state.locked).toBe(locked);
  });

  it('asks every time when the setting is zero', () => {
    const state = run({ ...unlocked(), askAfterMs: 0 }, [
      { type: 'background', at: 5 },
      { type: 'active', at: 5 },
    ]);
    expect(state.locked).toBe(true);
  });

  it('never locks on active without a background before it', () => {
    expect(run(unlocked(), [{ type: 'active', at: 10 * MINUTE }]).locked).toBe(false);
  });

  it('ignores the background event the prompt itself causes, and a success leaves it open', () => {
    const state = run(initialLockState(oneMinute), [
      { type: 'promptOpened' },
      { type: 'background', at: 0 },
      { type: 'active', at: 10 * MINUTE },
      { type: 'promptClosed', result: 'unlocked' },
    ]);
    expect(state.locked).toBe(false);
    expect(state.awayAt).toBeNull();
  });

  it('stays locked after a cancelled or failed prompt', () => {
    for (const result of ['cancelled', 'failed'] as const) {
      const state = run(initialLockState(oneMinute), [
        { type: 'promptOpened' },
        { type: 'promptClosed', result },
      ]);
      expect(state.locked).toBe(true);
      expect(state.on).toBe(true);
    }
  });

  it('turns the lock off, opens and notes it once when the phone has no screen lock', () => {
    const state = run(initialLockState(oneMinute), [
      { type: 'promptOpened' },
      { type: 'promptClosed', result: 'noScreenLock' },
    ]);
    expect(state).toMatchObject({ on: false, locked: false, turnedOffNotice: true });
  });

  it('turns the lock off when the phone screen lock is removed', () => {
    const state = run(initialLockState(oneMinute), [{ type: 'screenLockRemoved' }]);
    expect(state).toMatchObject({ on: false, locked: false, turnedOffNotice: true });
  });

  it('never locks with the lock off', () => {
    const off = initialLockState({ on: false, askAfterMs: 0 });
    const state = run(off, [
      { type: 'background', at: 0 },
      { type: 'active', at: 9 * MINUTE },
    ]);
    expect(state.locked).toBe(false);
  });

  it('turning the lock on in settings does not lock the screen in use', () => {
    const state = run(initialLockState({ on: false, askAfterMs: MINUTE }), [
      { type: 'settings', settings: oneMinute },
    ]);
    expect(state).toMatchObject({ on: true, locked: false });
  });

  it('does not lock over a permission dialog or file picker Veloq opened', () => {
    const state = run(unlocked(), [
      { type: 'externalOpened' },
      { type: 'background', at: 0 },
      { type: 'active', at: 10 * MINUTE },
      { type: 'externalClosed' },
    ]);
    expect(state.locked).toBe(false);
    const after = run(state, [
      { type: 'background', at: 20 * MINUTE },
      { type: 'active', at: 30 * MINUTE },
    ]);
    expect(after.locked).toBe(true);
  });
});

/**
 * Scenario: the native cover goes up as Veloq leaves with the lock on, and on return it waits for
 * the decision before it comes down.
 * Expected behaviour: every return with the lock on hands the native side the verdict, changed or
 * not, so an open app is uncovered and a locked one stays covered; with the lock off nothing is
 * sent.
 */
describe('what the native side is told', () => {
  const away = (state: LockState, at: number): LockState =>
    reduceLock(state, { type: 'background', at });

  function told(before: LockState, event: LockEvent) {
    return nativeMirror(before, reduceLock(before, event), event);
  }

  it('reports an unchanged open verdict on return', () => {
    const left = away(unlocked(), 0);
    expect(told(left, { type: 'active', at: 1_000 }).locked).toBe(false);
  });

  it('reports a locked verdict on return', () => {
    const left = away(unlocked(), 0);
    expect(told(left, { type: 'active', at: MINUTE }).locked).toBe(true);
  });

  it('reports the verdict on a return the reducer ignores, over a screen Veloq opened', () => {
    const held = reduceLock(unlocked(), { type: 'externalOpened' });
    expect(told(away(held, 0), { type: 'active', at: 10 * MINUTE }).locked).toBe(false);
  });

  it('tells native not to hold on return with nobody signed in', () => {
    const left = away(initialLockState(oneMinute), 0);
    const event: LockEvent = { type: 'active', at: MINUTE };
    expect(nativeMirror(left, reduceLock(left, event), event, false).locked).toBe(false);
    expect(nativeMirror(left, reduceLock(left, event), event, true).locked).toBe(true);
  });

  it('reports nothing on return with the lock off', () => {
    const off: LockState = { ...initialLockState({ on: false, askAfterMs: 0 }) };
    expect(told(away(off, 0), { type: 'active', at: MINUTE })).toEqual({
      settings: null,
      locked: null,
    });
  });

  it('reports a change of settings, and the unlock that turning it off gives', () => {
    const locked = initialLockState(oneMinute);
    expect(told(locked, { type: 'settings', settings: { on: false, askAfterMs: MINUTE } })).toEqual(
      { settings: { on: false, askAfterMs: MINUTE }, locked: false }
    );
  });

  it('reports nothing when going to the background', () => {
    expect(told(unlocked(), { type: 'background', at: 0 })).toEqual({
      settings: null,
      locked: null,
    });
  });
});

/**
 * Scenario: the athlete stops at a junction mid-activity with the lock on.
 * Expected behaviour: the recorder and its own sheets count as the recorder in front, so the
 * cover never stands over Pause; any other screen, and any other sheet over the recorder, does
 * not.
 */
describe('the recorder in front', () => {
  it.each([
    ['/record', '/record', true],
    ['/recording/ride', '/recording/ride', true],
    ['/recording/review', '/recording/review', true],
    ['/sheets/field-picker', '/recording/ride', true],
    ['/sheets/activity-type', '/record', true],
    ['/sheets/route-overlay', '/recording/ride', true],
    ['/sheets/strength-set', '/recording/strength', true],
    ['/sheets/exercise-picker', '/recording/strength', true],
    ['/sheets/language', '/recording/ride', false],
    ['/sheets/field-picker', '/map', false],
    ['/recordings', '/recordings', false],
    ['/recordings/abc', '/recordings/abc', false],
    ['/sensor-settings', '/sensor-settings', false],
    ['/', '/', false],
  ])('%s over %s is %s', (pathname, screen, inFront) => {
    expect(isRecorderInFront(pathname, screen)).toBe(inFront);
  });
});

/**
 * Scenario: the app is locked while the athlete is somewhere in it, with or without a sheet open,
 * signed in or not.
 * Expected behaviour: the lock screen covers every screen but the recorder and the recorder's own
 * sheets, covers nothing once unlocked, and never covers the login screen of a phone nobody is
 * signed in on.
 */
describe('when the lock screen covers', () => {
  it.each([
    ['/', '/', true],
    ['/activity/a1', '/activity/a1', true],
    ['/recordings', '/recordings', true],
    ['/recordings/abc', '/recordings/abc', true],
    ['/sensor-settings', '/sensor-settings', true],
    ['/sheets/language', '/recording/ride', true],
    ['/sheets/field-picker', '/map', true],
    ['/record', '/record', false],
    ['/recording/ride', '/recording/ride', false],
    ['/recording/review', '/recording/review', false],
    ['/sheets/field-picker', '/recording/ride', false],
    ['/sheets/exercise-picker', '/recording/strength', false],
  ])('locked at %s over %s covers: %s', (pathname, screen, covers) => {
    const recorderInFront = isRecorderInFront(pathname, screen);
    expect(lockCovers({ locked: true, signedIn: true, recorderInFront })).toBe(covers);
    expect(lockCovers({ locked: false, signedIn: true, recorderInFront })).toBe(false);
  });

  it('covers when nothing has said where the athlete is', () => {
    expect(lockCovers({ locked: true, signedIn: true, recorderInFront: null })).toBe(true);
  });

  it('never covers with nobody signed in', () => {
    expect(lockCovers({ locked: true, signedIn: false, recorderInFront: false })).toBe(false);
  });
});

/**
 * Scenario: the app lock is on, and a linked computer's session asks the phone to join its rooms as
 * Veloq comes to the front.
 * Expected behaviour: Veloq counts as in front only when it is active and unlocked, so a locked
 * app that is active serves a linked computer's reads and no writes. A join asked while locked
 * waits for the unlock, runs once, and a background event before the unlock cancels it.
 */
describe('in front for a linked computer', () => {
  const originalState = AppState.currentState;

  function setAppState(state: string): void {
    Object.defineProperty(AppState, 'currentState', { value: state, configurable: true });
  }
  const locked = () =>
    useAppLock.setState({ ...initialLockState({ on: true, askAfterMs: 0 }), locked: true }, true);
  const unlocked = () => useAppLock.setState(initialLockState({ on: false, askAfterMs: 0 }), true);

  afterEach(() => {
    setAppState(originalState ?? 'active');
    unlocked();
  });

  it('is in front only when active and unlocked', () => {
    setAppState('active');
    unlocked();
    expect(isFrontUnlocked()).toBe(true);

    locked();
    expect(isFrontUnlocked()).toBe(false);

    unlocked();
    setAppState('background');
    expect(isFrontUnlocked()).toBe(false);
  });

  it('joins at once when Veloq is in front and unlocked', () => {
    setAppState('active');
    unlocked();
    const join = jest.fn();
    whenFrontUnlocked(join);
    expect(join).toHaveBeenCalledTimes(1);
  });

  it('waits out a lock and joins once, when the unlock comes', () => {
    setAppState('active');
    locked();
    const join = jest.fn();
    whenFrontUnlocked(join);
    expect(join).not.toHaveBeenCalled();

    unlocked();
    expect(join).toHaveBeenCalledTimes(1);

    locked();
    unlocked();
    expect(join).toHaveBeenCalledTimes(1);
  });

  it('does not join when cancelled before the unlock', () => {
    setAppState('active');
    locked();
    const join = jest.fn();
    const cancel = whenFrontUnlocked(join);
    cancel();

    unlocked();
    expect(join).not.toHaveBeenCalled();
  });

  it('does not join on an unlock that comes while Veloq is in the background', () => {
    setAppState('background');
    locked();
    const join = jest.fn();
    whenFrontUnlocked(join);

    unlocked();
    expect(join).not.toHaveBeenCalled();

    setAppState('active');
    const next = jest.fn();
    whenFrontUnlocked(next);
    expect(next).toHaveBeenCalledTimes(1);
  });
});

/**
 * Scenario: an opened backup waits for the lock before it is imported, and nobody is signed in so
 * no unlock screen is ever drawn.
 * Expected behaviour: the wait ends when nobody is signed in, and stays while a signed-in app is
 * locked, even with the recorder in front.
 */
describe('waiting for the unlock', () => {
  const flush = async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };

  afterEach(() => {
    reportSignedIn(true);
    reportRecorderInFront(false);
    useAppLock.setState({ locked: false });
  });

  it('resolves with the lock on and nobody signed in', async () => {
    useAppLock.setState({ locked: true });
    reportSignedIn(false);
    let done = false;
    void whenUnlocked().then(() => {
      done = true;
    });
    await flush();
    expect(done).toBe(true);
  });

  it('resolves when the athlete signs out while it waits', async () => {
    useAppLock.setState({ locked: true });
    reportSignedIn(true);
    let done = false;
    void whenUnlocked().then(() => {
      done = true;
    });
    await flush();
    expect(done).toBe(false);
    reportSignedIn(false);
    await flush();
    expect(done).toBe(true);
  });

  it('stays pending when locked and signed in with the recorder in front', async () => {
    useAppLock.setState({ locked: true });
    reportSignedIn(true);
    reportRecorderInFront(true);
    let done = false;
    void whenUnlocked().then(() => {
      done = true;
    });
    await flush();
    expect(done).toBe(false);
  });
});
