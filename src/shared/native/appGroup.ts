import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';

import { debug } from '@/shared/debug/debug';

const log = debug.create('AppGroup');

interface VeloqAppGroupModule {
  containerPath(): string | null;
  beginBackgroundTask?(name: string): number | null;
  endBackgroundTask?(id: number): void;
  prepareEngineForSuspension?(deadlineMs: number): Promise<boolean>;
  resumeEngineForWake?(): boolean;
  releaseEngineWake?(deadlineMs: number, stopNow: boolean): Promise<boolean>;
  addListener?(
    event: 'onBackgroundTaskExpired',
    listener: (event: { id: number }) => void
  ): { remove(): void };
}

/** What to do when the system ends a task's time, by the task's id. */
const onExpiry = new Map<number, () => void>();
let expiryHeard = false;

/** Listen once for the system ending a task's time, which the native side reports. */
function hearExpiry(mod: VeloqAppGroupModule): void {
  if (expiryHeard || !mod.addListener) return;
  expiryHeard = true;
  mod.addListener('onBackgroundTaskExpired', ({ id }) => {
    const expired = onExpiry.get(id);
    onExpiry.delete(id);
    expired?.();
  });
}

function appGroupModule(): VeloqAppGroupModule | null {
  if (Platform.OS !== 'ios') return null;
  return requireOptionalNativeModule<VeloqAppGroupModule>('VeloqAppGroup');
}

/**
 * The shared App Group container, as a plain path with a trailing slash.
 *
 * Null on Android, which has no such thing, and null on iOS when the
 * entitlement did not take. A caller treats null as "keep using Documents"
 * rather than as an error: the container is where an extension can reach the
 * database, not where the database has to be for the app itself to work.
 */
export function appGroupPath(): string | null {
  const mod = appGroupModule();
  if (!mod) return null;
  try {
    return mod.containerPath() ?? null;
  } catch (e) {
    log.warn('could not read the App Group container:', e);
    return null;
  }
}

/**
 * Ask iOS to keep the process running while `name` finishes, and answer the
 * task's id for `endBackgroundTask`. Null where there is no such thing: on
 * Android, without the native module, or when the system grants no time. If
 * the system's time runs out first, the native side stops the engine and ends
 * the task itself, and `expired` is called.
 */
export function beginBackgroundTask(name: string, expired?: () => void): number | null {
  const mod = appGroupModule();
  if (!mod?.beginBackgroundTask) return null;
  try {
    if (expired) hearExpiry(mod);
    const id = mod.beginBackgroundTask(name) ?? null;
    if (id !== null && expired) onExpiry.set(id, expired);
    return id;
  } catch (e) {
    log.warn('could not begin a background task:', e);
    return null;
  }
}

/** End a task `beginBackgroundTask` began. Null and an id already ended are no-ops. */
export function endBackgroundTask(id: number | null): void {
  if (id === null) return;
  onExpiry.delete(id);
  const mod = appGroupModule();
  try {
    mod?.endBackgroundTask?.(id);
  } catch (e) {
    log.warn('could not end a background task:', e);
  }
}

/**
 * Stop the engine writing, unless a wake holds it open and stops it when it
 * ends, and wait up to `deadlineMs` for the writes in flight to end, resolving
 * with whether none is left open. The native side calls the
 * engine's own suspension entry off the main thread. Null where there is no
 * shared container to protect: on Android, or without the native module.
 */
export async function prepareEngineForSuspension(deadlineMs: number): Promise<boolean | null> {
  const mod = appGroupModule();
  if (!mod?.prepareEngineForSuspension) return null;
  return mod.prepareEngineForSuspension(deadlineMs);
}

/**
 * Open a suspended engine for a wake out of front, leaving the app marked as
 * in the background so the end of the last wake stops it again. Each call takes
 * a hold that `releaseEngineWake` gives back.
 * Answers whether the engine is open; false where there is no native module,
 * which on iOS means the wake cannot read the library.
 */
export function resumeEngineForWake(): boolean {
  const mod = appGroupModule();
  if (!mod?.resumeEngineForWake) return false;
  try {
    return mod.resumeEngineForWake();
  } catch (e) {
    log.warn('could not open the engine for a wake:', e);
    return false;
  }
}

/**
 * End a wake: give back its hold and stop the engine unless another wake still
 * holds it, waiting up to `deadlineMs` for the writes in flight. `stopNow`
 * stops it whatever else holds it, for a wake the system cut short. Null where
 * there is no native module.
 */
export async function releaseEngineWake(
  deadlineMs: number,
  stopNow: boolean
): Promise<boolean | null> {
  const mod = appGroupModule();
  if (!mod?.releaseEngineWake) return null;
  return mod.releaseEngineWake(deadlineMs, stopNow);
}
