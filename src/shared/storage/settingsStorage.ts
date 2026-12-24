/**
 * Unified settings read/write that prefers SQLite (via Rust FFI), with
 * AsyncStorage behind it. Writes go to both.
 *
 * **The AsyncStorage half is load-bearing, not transitional.** An
 * authenticated launch opens the engine before the store initialisers run
 * (`initialiseApp` in `launch.ts`), so SQLite answers there. The fallback
 * serves a signed-out launch, a failed open, and a native module that did not
 * load. An unopened handle is not null: `getEngine` returns the singleton
 * early, its `getSetting` answers `undefined` and its `setSettings` drops the
 * batch at the ready check, not at `commitPending`. Removing the fallback
 * empties those launches' preferences with nothing failing loudly to say so.
 * `settingsColdStartFallback.test.ts` is what holds it in place.
 *
 * **A signed-out launch has no engine at all**, so the sign-in screen's
 * language and theme can only come from AsyncStorage however the initialisers
 * are ordered. SQLite is where a preference written once the engine is open lands.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { settings } from 'veloqrs';
import { getEngine } from '@/shared/native/engine';
import { SETTINGS_MIGRATED_KEY } from './migrateSettingsToSqlite';
import { libraryOpenCount } from './routeDbLocation';

/**
 * Writes issued before the current tick ends, in the order their keys were
 * first written, each holding the last value given for that key.
 */
const pending = new Map<string, string>();
let flushing: Promise<boolean> | null = null;

/** How often each key has been removed, so a write in flight cannot bring one back. */
const removals = new Map<string, number>();

const refusalListeners = new Set<() => void>();

/**
 * Hear of every write the engine refused, so one place can say so on screen
 * whichever writer asked. Returns the unsubscribe.
 */
export function onSettingRefused(listener: () => void): () => void {
  refusalListeners.add(listener);
  return () => refusalListeners.delete(listener);
}

function reportRefusal(): void {
  for (const listener of refusalListeners) listener();
}

/**
 * One transaction per tick, so a launch pays one commit instead of one per store.
 * False when the engine refused the batch.
 */
function commitPending(): boolean {
  if (pending.size === 0) return true;
  const pairs = [...pending].map(([key, value]) => ({ key, value }));
  pending.clear();
  if (!getEngine()) return true;
  try {
    settings.setSettings(pairs);
    return true;
  } catch {
    reportRefusal();
    return false;
  }
}

/**
 * Write one setting the engine alone holds, on the calling tick. False when
 * the engine refused it and still holds the earlier value.
 */
export function writeSettingNow(key: string, value: string): boolean {
  try {
    settings.setSetting(key, value);
    return true;
  } catch {
    reportRefusal();
    return false;
  }
}

/** `writeSettingNow` for settings that must land together or not at all. */
export function writeSettingsNow(values: Record<string, string>): boolean {
  try {
    settings.setSettings(Object.entries(values).map(([key, value]) => ({ key, value })));
    return true;
  } catch {
    reportRefusal();
    return false;
  }
}

/**
 * Run an engine write that throws when the engine refuses it. A refusal raises the same
 * not-saved notice as every other writer and answers false, so the caller leaves its control
 * on the stored value instead of throwing out of a press handler.
 */
export function runSettingCommand(write: () => void): boolean {
  try {
    write();
    return true;
  } catch {
    reportRefusal();
    return false;
  }
}

/**
 * Read a setting. Tries SQLite first, falls back to AsyncStorage.
 */
export async function getSetting(key: string): Promise<string | null> {
  // A value written this tick has not reached SQLite yet, and a read that
  // missed it would answer with the value the write was replacing.
  const queued = pending.get(key);
  if (queued !== undefined) return queued;
  if (getEngine()) {
    try {
      const value = settings.getSetting(key);
      if (value !== undefined) return value;
      if (sqliteHoldsEverything()) return null;
    } catch {
      // A failed engine read falls through to the mirror, as an unready engine does
    }
  }
  // Fallback to AsyncStorage (pre-migration or engine not ready)
  return AsyncStorage.getItem(key);
}

/**
 * The library open count at which the migration sentinel was last seen. True
 * once the one-time migration has copied every preference into SQLite. After
 * that an absent key is absent, and asking AsyncStorage is an async bridge
 * round trip that can never find anything. A launch restores seventeen stores
 * and most of their keys have never been written, so that is most of them, on
 * every launch, forever.
 *
 * Only the true answer is remembered, and only for the library it was read
 * from. A wipe or a rollback reopens the engine onto a new file with no
 * sentinel, so the count moving on means the answer is asked again. A false
 * one is this session's migration not having finished yet, which it can do at
 * any moment.
 */
let migrationSeenInOpening: number | null = null;

function sqliteHoldsEverything(): boolean {
  const opening = libraryOpenCount();
  if (migrationSeenInOpening === opening) return true;
  if (settings.getSetting(SETTINGS_MIGRATED_KEY) === undefined) return false;
  migrationSeenInOpening = opening;
  return true;
}

/**
 * Write a setting to both SQLite and AsyncStorage (transition period).
 *
 * The SQLite half is batched: every write issued in the same tick commits
 * in one transaction, because each engine call blocks the thread that asked
 * and a launch restores a dozen stores at once.
 *
 * Resolves false when the engine refused the batch. The AsyncStorage copy is
 * then left as it was, so both sides still hold the earlier value, and a
 * caller that shows the value shows that one again.
 */
export async function setSetting(key: string, value: string): Promise<boolean> {
  const removedBefore = removals.get(key) ?? 0;
  pending.set(key, value);
  if (!(await flushSettingWrites())) return false;
  if ((removals.get(key) ?? 0) === removedBefore) await AsyncStorage.setItem(key, value);
  return true;
}

/**
 * Write a setting through an engine command that settles the value and stores
 * it, then mirror what was stored to AsyncStorage, as `setSetting` does, for a
 * start with no engine. `store` answers the stored value as the row holds it,
 * or null when no engine is open yet, and then the value as given is mirrored.
 *
 * Resolves false when the engine refused the write. The AsyncStorage copy is
 * then left as it was, so both sides still hold the earlier value.
 */
export async function setSettingThroughEngine(
  key: string,
  value: string,
  store: () => string | null
): Promise<boolean> {
  const removedBefore = removals.get(key) ?? 0;
  // A plain write queued for this tick would otherwise land over this one.
  pending.delete(key);
  let stored: string | null;
  try {
    stored = store();
  } catch {
    reportRefusal();
    return false;
  }
  if ((removals.get(key) ?? 0) === removedBefore) await AsyncStorage.setItem(key, stored ?? value);
  return true;
}

/**
 * Commit whatever this tick has queued. Resolves false when the engine refused the batch and still holds the
 * earlier values.
 */
export function flushSettingWrites(): Promise<boolean> {
  flushing ??= Promise.resolve().then(() => {
    flushing = null;
    return commitPending();
  });
  return flushing;
}

/**
 * Remove a setting from both SQLite and AsyncStorage.
 */
export async function removeSetting(key: string): Promise<void> {
  // A key queued for this tick and then removed must not be written after it.
  pending.delete(key);
  removals.set(key, (removals.get(key) ?? 0) + 1);
  if (getEngine()) {
    settings.deleteSetting(key);
  }
  await AsyncStorage.removeItem(key);
}
