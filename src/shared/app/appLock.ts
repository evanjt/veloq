/**
 * The one place that knows whether Veloq is locked.
 *
 * Whether the lock is on and how long to stay away before it asks live in a phone-local store a
 * native module owns (app preferences on Android, the app's defaults on iPhone), not in the
 * settings the library holds. This is the one exception to "settings live in the library", for
 * three reasons: it is read synchronously before the library opens, and the library can fail to
 * open on the very screen that has to ask; native code reads it when the activity starts, before
 * JavaScript runs; and it describes this phone, so it does not travel in a Veloq backup. Sign-out
 * and Delete library keep it, because it holds no athlete data. Removing the app clears it.
 *
 * The decision is `reduceLock`, a pure function over the events below. The store runs it and
 * mirrors the result to the native module, which can answer "locked" without JavaScript.
 * Time away is read from a monotonic clock that counts sleep, because a wall clock set back by
 * less than the time away would pass for a short absence.
 *
 * The same module owns the cover over the app's picture. It goes up natively as the app leaves,
 * before the system takes the task switcher's picture and before JavaScript hears of it, and on
 * return it stays until this store gives its verdict. So every return with the lock on reports the
 * verdict, changed or not, and the native side is told beforehand whether the recorder is in front,
 * since a cover over Pause would stand between the athlete and their recording.
 *
 * Whether the lock screen stands over the app is `lockCovers`, over the verdict, whether anyone is
 * signed in and whether the recorder is in front. The root layout reports the last two, and
 * `isLockCovered` answers from them at once, so a dialog raised in the same tick as a return is
 * held as well. The native cover yields to the lock screen once it is drawn.
 */
import { requireOptionalNativeModule } from 'expo';
import { AppState } from 'react-native';
import { create } from 'zustand';

import type { DeviceUnlockResult } from '@/shared/app/deviceAuthentication';

interface AppLockSettings {
  on: boolean;
  /** How long Veloq may stay in the background before it asks again; 0 asks every time. */
  askAfterMs: number;
}

export interface LockState extends AppLockSettings {
  locked: boolean;
  /** When the app went to the background, on the monotonic clock; null while it is in front. */
  awayAt: number | null;
  /** Prompts and system screens Veloq started that are still open; their pauses are not absences. */
  holds: number;
  /** Set when the lock turned itself off because the phone has no screen lock, until it is told. */
  turnedOffNotice: boolean;
}

export type LockEvent =
  | { type: 'background'; at: number }
  | { type: 'active'; at: number }
  | { type: 'promptOpened' }
  | { type: 'promptClosed'; result: DeviceUnlockResult }
  /** A permission dialog, file picker or other screen Veloq opens, which pauses the activity. */
  | { type: 'externalOpened' }
  | { type: 'externalClosed' }
  | { type: 'screenLockRemoved' }
  | { type: 'settings'; settings: AppLockSettings };

/** A cold start with the lock on is locked. */
export function initialLockState(settings: AppLockSettings): LockState {
  return { ...settings, locked: settings.on, awayAt: null, holds: 0, turnedOffNotice: false };
}

function turnedOff(state: LockState): LockState {
  return { ...state, on: false, locked: false, awayAt: null, turnedOffNotice: true };
}

export function reduceLock(state: LockState, event: LockEvent): LockState {
  switch (event.type) {
    case 'background':
      // `inactive` is never an event: a call, the shade and the Face ID sheet all cause it.
      return state.holds > 0 ? state : { ...state, awayAt: event.at };
    case 'active': {
      if (state.holds > 0 || state.awayAt === null) return state;
      const away = event.at - state.awayAt;
      const locks = state.on && (away < 0 || away >= state.askAfterMs);
      return { ...state, awayAt: null, locked: state.locked || locks };
    }
    case 'promptOpened':
    case 'externalOpened':
      return { ...state, holds: state.holds + 1, awayAt: null };
    case 'externalClosed':
      return { ...state, holds: Math.max(0, state.holds - 1), awayAt: null };
    case 'promptClosed': {
      const next = { ...state, holds: Math.max(0, state.holds - 1), awayAt: null };
      if (event.result === 'unlocked') return { ...next, locked: false };
      if (event.result === 'noScreenLock') return turnedOff(next);
      return next;
    }
    case 'screenLockRemoved':
      return state.on ? turnedOff(state) : state;
    case 'settings':
    default:
      // Turning it on in settings does not lock the screen the athlete is using.
      return {
        ...state,
        ...event.settings,
        locked: event.settings.on ? state.locked : false,
        awayAt: null,
      };
  }
}

interface VeloqAppLockModule {
  getSettings(): { on: boolean; askAfterMs: number };
  setSettings(on: boolean, askAfterMs: number): void;
  /** Milliseconds on a clock that keeps counting while the phone sleeps. */
  monotonicMs(): number;
  /** The verdict the native cover waits for on return, and keeps until it changes. */
  setLocked(locked: boolean): void;
  /** Whether the recorder is in front, which the cover never stands over. */
  setRecorderInFront(inFront: boolean): void;
  /** Hide the app's picture in the task switcher while a reason is held, lock on or off. */
  hidePicture(reason: string, on: boolean): void;
  /** Android only: block screenshots and recording while a reason is held, on every API level. */
  holdSecure?(reason: string, on: boolean): void;
  /** Whether the lock screen is drawn, so the native cover can give way to it in front. */
  setLockScreenShown(shown: boolean): void;
  /** Send the app to the background, as system back does from the lock screen. Android only. */
  moveToBack?(): void;
  /** Whether the lock being on blocks the athlete's own screenshots: Android 12 and older. */
  screenshotsBlockedWhileOn?(): boolean;
}

const native = requireOptionalNativeModule<VeloqAppLockModule>('VeloqAppLock');

const OFF: AppLockSettings = { on: false, askAfterMs: 0 };

function readSettings(): AppLockSettings {
  try {
    return native?.getSettings() ?? OFF;
  } catch {
    return OFF;
  }
}

/** The monotonic clock, counting sleep; the wall clock only where there is no native module. */
function monotonicNow(): number {
  try {
    return native?.monotonicMs() ?? Date.now();
  } catch {
    return Date.now();
  }
}

export const useAppLock = create<LockState>(() => initialLockState(readSettings()));

interface NativeMirror {
  settings: AppLockSettings | null;
  locked: boolean | null;
}

/**
 * What the native module is told after an event: the settings when they changed, and the locked
 * verdict when it changed or when the app has just come back with the lock on. The native cover
 * holds on return until that verdict arrives, so it is sent even when nothing changed.
 */
export function nativeMirror(
  before: LockState,
  after: LockState,
  event: LockEvent,
  signedIn = true
): NativeMirror {
  const settingsChanged = after.on !== before.on || after.askAfterMs !== before.askAfterMs;
  const returned = event.type === 'active' && after.on;
  return {
    settings: settingsChanged ? { on: after.on, askAfterMs: after.askAfterMs } : null,
    // With nobody signed in no lock screen is drawn, so native is never told to wait for one.
    locked: after.locked !== before.locked || returned ? after.locked && signedIn : null,
  };
}

function dispatch(event: LockEvent): void {
  const before = useAppLock.getState();
  const after = reduceLock(before, event);
  if (after !== before) useAppLock.setState(after, true);
  const mirror = nativeMirror(before, after, event, useCoverInputs.getState().signedIn);
  try {
    if (mirror.settings) native?.setSettings(mirror.settings.on, mirror.settings.askAfterMs);
    if (mirror.locked !== null) native?.setLocked(mirror.locked);
  } catch {
    // The decision above stands; the native copy catches up on the next change.
  }
}

/** The recorder's routes, and the sheets the recorder opens over itself. */
const RECORDER_PATH = /^\/(record|recording\/[^/]+)$/;
const RECORDER_SHEETS = new Set([
  '/sheets/activity-type',
  '/sheets/field-picker',
  '/sheets/route-overlay',
  '/sheets/strength-set',
  '/sheets/exercise-picker',
]);

/**
 * Whether the recorder is in front: its own screen, or one of its own sheets over it. `pathname`
 * is the route on display and `screenPath` the screen under any sheet (`useScreenPathname`).
 */
export function isRecorderInFront(pathname: string, screenPath: string): boolean {
  if (!RECORDER_PATH.test(screenPath)) return false;
  return pathname === screenPath || RECORDER_SHEETS.has(pathname);
}

/** What the lock screen's cover depends on besides the verdict. */
interface CoverInputs {
  /** Anyone signed in, demo included. The login screen of an empty phone is never covered. */
  signedIn: boolean;
  /** Null until the root layout has said where the athlete is, which counts as not in front. */
  recorderInFront: boolean | null;
}

/** Whether the lock screen stands over the app. */
export function lockCovers({
  locked,
  signedIn,
  recorderInFront,
}: CoverInputs & { locked: boolean }): boolean {
  return locked && signedIn && recorderInFront !== true;
}

/** Until the root layout reports, the inputs read as covering, which is the safe side. */
const useCoverInputs = create<CoverInputs>(() => ({ signedIn: true, recorderInFront: null }));

/** Whether the lock screen covers the app now, read without waiting for a render. */
export function isLockCovered(): boolean {
  return lockCovers({ locked: useAppLock.getState().locked, ...useCoverInputs.getState() });
}

/** Whether the lock screen covers the app, for a component to follow. */
export function useLockCovered(): boolean {
  const locked = useAppLock((s) => s.locked);
  const signedIn = useCoverInputs((s) => s.signedIn);
  const recorderInFront = useCoverInputs((s) => s.recorderInFront);
  return lockCovers({ locked, signedIn, recorderInFront });
}

/** Resolves at once when the lock screen does not cover the app, and once it goes otherwise. */
export function whenUncovered(): Promise<void> {
  if (!isLockCovered()) return Promise.resolve();
  return new Promise((resolve) => {
    const check = () => {
      if (isLockCovered()) return;
      stopLock();
      stopInputs();
      resolve();
    };
    const stopLock = useAppLock.subscribe(check);
    const stopInputs = useCoverInputs.subscribe(check);
  });
}

/** Tell the native cover whether the recorder is in front, before the app can leave. */
export function reportRecorderInFront(inFront: boolean): void {
  useCoverInputs.setState({ recorderInFront: inFront });
  try {
    native?.setRecorderInFront(inFront);
  } catch {
    // Without it the native side covers, which is the safe side.
  }
}

export function reportSignedIn(signedIn: boolean): void {
  const changed = useCoverInputs.getState().signedIn !== signedIn;
  useCoverInputs.setState({ signedIn });
  if (!changed) return;
  try {
    native?.setLocked(useAppLock.getState().locked && signedIn);
  } catch {
    // The native copy catches up on the next change.
  }
}

/** The lock screen is drawn, or gone: the native cover in front holds for it until it is drawn. */
export function reportLockScreenShown(shown: boolean): void {
  try {
    native?.setLockScreenShown(shown);
  } catch {
    // The native cover then holds while locked, which is the safe side.
  }
}

/** System back on the lock screen sends the app to the background rather than past the lock. */
export function moveAppToBack(): void {
  try {
    native?.moveToBack?.();
  } catch {
    // Nothing to do: the lock screen stays.
  }
}

/**
 * Hide the app's picture in the task switcher while `reason` is held, whether or not the lock is
 * on. A screen showing a secret holds one for as long as it is mounted.
 */
export function hideAppPicture(reason: string, on: boolean): void {
  try {
    native?.hidePicture(reason, on);
  } catch {
    // No native module, as in tests and on the web: nothing to hide.
  }
}

/**
 * Block screenshots and screen recording of the app while `reason` is held, on every Android
 * version. A screen drawing a secret holds one only while the secret is on it. iOS has no such
 * switch and does nothing.
 */
export function holdAppSecure(reason: string, on: boolean): void {
  try {
    native?.holdSecure?.(reason, on);
  } catch {
    // No native module, as in tests and on the web: nothing to block.
  }
}

/**
 * Whether turning the lock on blocks screenshots of Veloq. The native module owns the rule, so
 * the words on the settings screen and the behaviour come from one place.
 */
export function screenshotsBlockedWhileOn(): boolean {
  try {
    return native?.screenshotsBlockedWhileOn?.() ?? false;
  } catch {
    return false;
  }
}

/** Feed the app's foreground and background changes to the decision. Returns the unsubscribe. */
export function startAppLock(): () => void {
  const sub = AppState.addEventListener('change', (next) => {
    if (next === 'background') dispatch({ type: 'background', at: monotonicNow() });
    else if (next === 'active') dispatch({ type: 'active', at: monotonicNow() });
  });
  return () => sub.remove();
}

/**
 * Calls `listener` each time Veloq goes to the background as an absence. A prompt or a system
 * screen Veloq opened is held and never reaches it. Returns the unsubscribe.
 */
export function onAbsence(listener: () => void): () => void {
  return useAppLock.subscribe((state, before) => {
    if (state.awayAt !== null && before.awayAt === null) listener();
  });
}

export function setAppLockSettings(settings: AppLockSettings): void {
  dispatch({ type: 'settings', settings });
}

/** The athlete has been told the lock turned itself off. */
export function acknowledgeTurnedOff(): void {
  useAppLock.setState({ turnedOffNotice: false });
}

/** Run a system screen Veloq starts (a permission ask, a file picker) without it reading as an absence. */
export async function withoutLocking<T>(run: () => Promise<T>): Promise<T> {
  dispatch({ type: 'externalOpened' });
  try {
    return await run();
  } finally {
    dispatch({ type: 'externalClosed' });
  }
}

/** Ask the phone's lock, holding the background events the prompt itself causes. */
export async function requestUnlock(
  unlock: () => Promise<DeviceUnlockResult>
): Promise<DeviceUnlockResult> {
  dispatch({ type: 'promptOpened' });
  let result: DeviceUnlockResult = 'failed';
  try {
    result = await unlock();
  } finally {
    dispatch({ type: 'promptClosed', result });
  }
  return result;
}

/**
 * Whether Veloq is in front and unlocked. The one rule for when a linked computer may write: a
 * locked app that is active is still out of front for the link, so its reads are served and its
 * writes refused until the athlete unlocks it.
 */
export function isFrontUnlocked(): boolean {
  return AppState.currentState === 'active' && !useAppLock.getState().locked;
}

/**
 * Calls `run` once Veloq is in front and unlocked: at once when it is, otherwise when an unlock
 * comes while it is still in front. Returns the cancel, which a background event calls so a call
 * still waiting for the unlock never runs.
 */
export function whenFrontUnlocked(run: () => void): () => void {
  let done = false;
  let stop: () => void = () => undefined;
  const attempt = (): void => {
    if (done || !isFrontUnlocked()) return;
    done = true;
    stop();
    run();
  };
  attempt();
  if (!done) stop = useAppLock.subscribe(attempt);
  return () => {
    done = true;
    stop();
  };
}

/**
 * Resolves at once when Veloq is not locked or nobody is signed in, and once either holds
 * otherwise. With nobody signed in no unlock screen is drawn, so the lock can never clear there.
 * It does not read the recorder, so a restore question never passes a locked, signed-in app.
 */
export function whenUnlocked(): Promise<void> {
  const open = () => !useAppLock.getState().locked || !useCoverInputs.getState().signedIn;
  if (open()) return Promise.resolve();
  return new Promise((resolve) => {
    const check = () => {
      if (!open()) return;
      stopLock();
      stopInputs();
      resolve();
    };
    const stopLock = useAppLock.subscribe(check);
    const stopInputs = useCoverInputs.subscribe(check);
  });
}
