import { initialLockState, reduceLock, type LockEvent, type LockState } from '@/shared/app/appLock';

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
