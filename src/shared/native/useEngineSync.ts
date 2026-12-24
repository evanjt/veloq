/**
 * Drive the library's source pulls and wake the readers when a sync settles.
 *
 * The engine-backed hooks read SQLite, so something has to fill it and
 * something has to tell them it changed. `pullSources` is the first half. The
 * second is the transition out of `syncing`: the job finishes on a Rust
 * thread, which cannot reach the TypeScript listener map, so the terminal
 * state observed here is what fans the change out over the engine channel.
 *
 * This hook asks for the launch pull, a foreground pull on each return from
 * the background, a wipe pull when the library is emptied and a connected pull
 * when the session starts signing in another way. Which sources each reaches is
 * the engine's to say. A sync that failed for the connection, and a start the
 * exclusive slot refused, are not asked again from here: the engine keeps those
 * runs owed and decides what each of them starts.
 *
 * The same transition asks for a fresh snapshot on the home-screen widget once
 * the thread idles.
 *
 * The settle is not the only wake, though. Rust announces each activity step
 * as its rows land, and that is what the first launch's feed and preview fetch
 * key on: the head window is seconds in, the settle is minutes.
 *
 * Demo mode holds no credential, so it pulls nothing and reads the rows
 * `seedDemoEngine` wrote.
 */
import { useEffect, useRef, useState } from 'react';
import { FfiPullTrigger, SyncState } from 'veloqrs';

import { useEngineStatus } from './engineStatus';
import { useAuthStore } from '@/shared/app/AuthStore';
import { useNetwork } from '@/shared/app/NetworkContext';
import { useForeground } from '@/shared/app/useRetryTriggers';

import { cancelSyncRefresh } from './syncRefresh';

import { getEngine } from './engine';
import { subscribeToFallbackTick } from './eventFallback';
import { pullSources } from './pullSources';
import { useSyncState } from './useSyncStatus';

/** What the sync hook calls into the features for, handed in by the composition root. */
export interface EngineSyncHooks {
  restoreGarminKey: () => Promise<unknown>;
  garminSourceEnabled: () => boolean;
  scheduleWidgetSnapshot: () => void;
}

/**
 * The longest the launch pull waits for the Garmin key. A key that lands later
 * asks one Connected pull, so the limit only decides whether Garmin joins the
 * launch run or follows it.
 */
const GARMIN_KEY_WAIT_MS = 500;

/** Resolves once `promise` settles or `ms` has passed, whichever comes first. */
function settleWithin(promise: Promise<unknown>, ms: number): Promise<unknown> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, ms);
  });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

export function useEngineSync({
  restoreGarminKey,
  garminSourceEnabled,
  scheduleWidgetSnapshot,
}: EngineSyncHooks): void {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const isDemoMode = useAuthStore((s) => s.isDemoMode);
  const authMethod = useAuthStore((s) => s.authMethod);
  const state = useSyncState();
  const { hasReading } = useNetwork();
  const engineReadyNonce = useEngineStatus((s) => s.readyNonce);
  // How the session signed in when its pull was asked, or null before it was.
  const pulledForRef = useRef<string | null>(null);
  // Which ask is current, so one overtaken while the key was read is dropped.
  const askRef = useRef(0);
  const wipedRef = useRef(false);
  const wasSyncingRef = useRef(false);
  // Bumped by a wipe, the one thing after launch that empties the library the
  // latch says is being filled.
  const [resetNonce, setResetNonce] = useState(0);

  useEffect(() => {
    // The engine holds no network reading until the provider's first one has
    // been pushed, and a pull started before it would run believing it is
    // online. The reading's arrival brings the effect back.
    // The nonce is bumped once the launch identity gate has settled, and until
    // then the library may still belong to another athlete, so a pull started
    // here, or by a wipe's reset, could write into it.
    if (!isAuthenticated || isDemoMode || !hasReading || engineReadyNonce === 0) return;
    const session = authMethod ?? '';
    const before = pulledForRef.current;
    if (before === session) return;
    // This hook mounts before the root layout has opened the engine, so the
    // first run can find no handle. The ready nonce brings the effect back.
    if (!getEngine()) return;
    const trigger = wipedRef.current
      ? FfiPullTrigger.Wipe
      : before === null
        ? FfiPullTrigger.Launch
        : FfiPullTrigger.Connected;
    pulledForRef.current = session;
    const ask = ++askRef.current;
    // The Garmin pull needs its key, which the keychain holds and the engine
    // keeps in memory only. A launch with no Garmin source does not wait for
    // that read, and a key that lands after the pull asks one Connected pull.
    let pulledBeforeKey = false;
    let keyRead = false;
    const pull = () => {
      if (ask !== askRef.current) return;
      if (pullSources(trigger)) {
        wipedRef.current = false;
        pulledBeforeKey = !keyRead;
      } else {
        pulledForRef.current = before;
      }
    };
    const key = restoreGarminKey().catch(() => undefined);
    void key.then(() => {
      keyRead = true;
      if (pulledBeforeKey && ask === askRef.current && garminSourceEnabled()) {
        pullSources(FfiPullTrigger.Connected);
      }
    });
    if (garminSourceEnabled()) void settleWithin(key, GARMIN_KEY_WAIT_MS).then(pull);
    else pull();
  }, [
    isAuthenticated,
    isDemoMode,
    authMethod,
    hasReading,
    engineReadyNonce,
    resetNonce,
    restoreGarminKey,
    garminSourceEnabled,
  ]);

  useForeground(() => {
    // Before the launch pull there is nothing to bring up to date.
    if (!isAuthenticated || isDemoMode || pulledForRef.current === null) return;
    pullSources(FfiPullTrigger.Foreground);
  });

  // Re-arm on logout so the next session syncs again. A pull-to-refresh held
  // for the settle that never came goes with it: the next athlete did not ask
  // for it.
  useEffect(() => {
    if (!isAuthenticated) {
      pulledForRef.current = null;
      wipedRef.current = false;
      askRef.current += 1;
      cancelSyncRefresh();
    }
  }, [isAuthenticated]);

  // A sync's activity steps land their rows long before the job settles: the
  // head window is seconds into a first launch and the settle is the profile
  // slice, the rest of the library, the curves and every owed interval body
  // away. Without this the feed held its standby and the preview fetch had not
  // started for all of it.
  useEffect(() => {
    const unsubscribe = getEngine()?.subscribe('activitiesStored', () => {
      getEngine()?.triggerRefresh('activities');
    });
    return () => unsubscribe?.();
  }, [engineReadyNonce]);

  // And the same refresh on the fallback timer, for an engine whose observer
  // was withheld and so announces no step at all. Only while a sync is
  // actually running: the settle below refreshes once on its own, and a
  // refresh per second over an idle library is a SQLite read per second for
  // rows nothing is writing. `useSyncStatus` polls the state itself, which is
  // what makes this condition observable at all when nothing can announce.
  useEffect(() => {
    if (state !== SyncState.Syncing) return undefined;
    return subscribeToFallbackTick(() => getEngine()?.triggerRefresh('activities'));
  }, [state, engineReadyNonce]);

  // Re-arm when the library is wiped. "Clear & Sync" empties SQLite and
  // announces `syncReset`, but the latch is still set from this same process,
  // so nothing would ask Rust to refill it until the next cold launch. The bump
  // is what brings the pull effect back, since clearing the ref alone changes
  // nothing the effect depends on.
  useEffect(() => {
    const unsubscribe = getEngine()?.subscribe('syncReset', () => {
      // Before any pull was asked, the launch pull is still the one to make.
      wipedRef.current = pulledForRef.current !== null;
      pulledForRef.current = null;
      // The wipe's pull is about to be asked, so a refresh held from before it
      // has nothing left to do.
      cancelSyncRefresh();
      setResetNonce((nonce) => nonce + 1);
    });
    return () => unsubscribe?.();
  }, [engineReadyNonce]);

  useEffect(() => {
    if (state === SyncState.Syncing) {
      wasSyncingRef.current = true;
      return;
    }
    if (!wasSyncingRef.current) return;
    wasSyncingRef.current = false;
    // Everything the sync writes hangs off this channel, so one refresh wakes
    // the profile, sport-settings and wellness readers together.
    getEngine()?.triggerRefresh('activities');
    // The widget's other writers are backgrounding and the silent-push task, so
    // without this a foreground sync leaves the home screen on yesterday's
    // numbers. A sync that failed part-way still wrote what it did fetch, so the
    // error path refreshes too. It waits for the thread to idle: this effect
    // has just woken every reader, and the write is the insights read, the
    // ranking and the composition in one task.
    scheduleWidgetSnapshot();
  }, [state, scheduleWidgetSnapshot]);
}
