import { AppState, Platform } from 'react-native';

import { debug } from '@/shared/debug/debug';
import {
  beginBackgroundTask,
  endBackgroundTask,
  prepareEngineForSuspension,
  releaseEngineWake,
  resumeEngineForWake,
} from '@/shared/native/appGroup';

const log = debug.create('EngineSuspension');

/**
 * How long work the background started is given before the engine stops
 * writing. iOS grants a background task about thirty seconds, and this and the
 * deadline below have to fit inside it together.
 */
const BACKGROUND_WORK_ALLOWANCE_MS = 12_000;

/**
 * How long the engine gives the writes already in flight to commit or roll
 * back. One that outlasts it is left to the system.
 */
const SUSPENSION_DEADLINE_MS = 8_000;

/**
 * How long a wake out of front may serve, from the start of its own
 * background task. It is the allowance any background work is given, so the
 * stop after it fits the same thirty seconds.
 */
export const WAKE_SERVE_MS = BACKGROUND_WORK_ALLOWANCE_MS;

/**
 * Stop the engine, unless a wake out of front holds it. The engine counts the
 * holders and the last wake to end stops it.
 */
async function stopEngine(): Promise<void> {
  const quiet = await prepareEngineForSuspension(SUSPENSION_DEADLINE_MS);
  if (quiet === false) log.warn('the engine was not quiet when the app was suspended');
}

/**
 * Stop the engine writing before iOS suspends the app.
 *
 * The library sits in the App Group container, and the system terminates a
 * suspended app that still holds a lock on a file there. So the engine is
 * asked to stop, inside a background task that keeps the process alive while
 * the writes in flight end. `pending` is background work that still needs the
 * engine, given its allowance first, since its writes would be refused once
 * the engine has stopped. The app delegate resumes the engine on the way back
 * to the foreground. Nothing happens on Android, where the database is not in
 * a shared container.
 */
export async function quietEngineForSuspension(pending?: Promise<void>): Promise<void> {
  if (Platform.OS !== 'ios') return;
  const task = beginBackgroundTask('veloq-engine-suspension');
  let allowance: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      pending,
      new Promise<void>((resolve) => {
        allowance = setTimeout(resolve, BACKGROUND_WORK_ALLOWANCE_MS);
      }),
    ]);
    await stopEngine();
  } catch (e) {
    log.warn('could not stop the engine writing for the suspension:', e);
  } finally {
    clearTimeout(allowance);
    endBackgroundTask(task);
  }
}

/**
 * Serve a wake out of front on iOS, inside a background task of its own.
 *
 * A suspended app's engine is stopped, so the task begins, the engine is
 * opened for the wake, `serve` runs with a deadline `WAKE_SERVE_MS` on, and the
 * engine is stopped again before the task ends, exactly as on the way to the
 * background. A task the system refuses, or an engine that cannot be opened,
 * drops the wake: `serve` never runs and the answer is null. When the system
 * ends the time early, `closeWindow` ends what `serve` started at once, then
 * the engine is stopped. A wake that ends after the app came to the front
 * leaves the engine to the foreground.
 */
export async function withEngineForWake<T>(
  serve: (deadline: number) => Promise<T>,
  closeWindow: () => void
): Promise<T | null> {
  let expire: () => void = () => undefined;
  const expired = new Promise<null>((resolve) => {
    expire = () => resolve(null);
  });
  const task = beginBackgroundTask('veloq-engine-wake', () => expire());
  if (task === null) return null;
  if (!resumeEngineForWake()) {
    endBackgroundTask(task);
    return null;
  }
  let answer: T | null = null;
  let cutShort = false;
  try {
    const served = await Promise.race([
      serve(Date.now() + WAKE_SERVE_MS).then((value) => ({ value })),
      expired,
    ]);
    if (served === null) {
      cutShort = true;
      closeWindow();
    } else {
      answer = served.value;
    }
  } catch (e) {
    log.warn('a wake out of front failed:', e);
  } finally {
    try {
      // The engine refuses a stop once the app has come back anyway; this
      // only saves the call. It stops only if no other wake holds it, unless
      // the system cut this one short.
      if (AppState.currentState !== 'active') {
        const quiet = await releaseEngineWake(SUSPENSION_DEADLINE_MS, cutShort);
        if (quiet === false) log.warn('the engine was not quiet when the wake ended');
      }
    } catch (e) {
      log.warn('could not stop the engine after a wake:', e);
    }
    endBackgroundTask(task);
  }
  return answer;
}
