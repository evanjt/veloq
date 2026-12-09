/**
 * Drive the Rust sync service and wake the readers when it settles.
 *
 * The engine-backed hooks read SQLite, so something has to fill it and
 * something has to tell them it changed. `syncNow` is the first half. The
 * second is the transition out of `syncing`: the job finishes on a Rust
 * thread, which cannot reach the TypeScript listener map, so the terminal
 * state observed here is what fans the change out over the engine channel.
 *
 * This hook starts the session's first sync and nothing after it. A return
 * from the background, a sync that failed for the connection, and a start the
 * exclusive slot refused are not asked again from here: the network provider
 * pushes the return and the online edge, the engine keeps the refused and
 * failed runs owed, and Rust decides what each of them starts.
 *
 * The same transition asks for a fresh snapshot on the home-screen widget once
 * the thread idles.
 *
 * The settle is not the only wake, though. Rust announces each activity step
 * as its rows land, and that is what the first launch's feed and preview fetch
 * key on: the head window is seconds in, the settle is minutes.
 *
 * Demo mode holds no credential, so it skips the sync entirely and reads the
 * rows `seedDemoEngine` wrote. A Garmin-only session holds no intervals.icu
 * credential either, so it asks for no sync: the root layout starts its Garmin
 * pull once the key is back in the engine, and a wipe starts it again here.
 */
import { useEffect, useRef, useState } from 'react';
import { hasStarted, sync, SyncState } from 'veloqrs';

import { readAppleHealthIfEnabled } from '@/features/health/lib/appleHealthSource';
import { useEngineStatus } from '@/features/routes/stores/EngineStatusStore';
import { useAuthStore } from '@/shared/app/AuthStore';
import { useNetwork } from '@/shared/app/NetworkContext';
import { sourceFor } from '@/shared/app/source';

import { scheduleWidgetSnapshot } from '@/features/home/lib/widgetBridge';

import { cancelSyncRefresh } from './syncRefresh';

import { getEngine } from './engine';
import { subscribeToFallbackTick } from './eventFallback';
import { pullGarminNow } from './garminPull';
import { useSyncState } from './useSyncStatus';

export function useEngineSync(): void {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const isDemoMode = useAuthStore((s) => s.isDemoMode);
  const authMethod = useAuthStore((s) => s.authMethod);
  const garminOnly = sourceFor({ authMethod })?.id === 'garmin';
  // A library filled from files has no connector to sync from.
  const filesOnly = sourceFor({ authMethod })?.id === 'files';
  const state = useSyncState();
  const { hasReading } = useNetwork();
  const engineReadyNonce = useEngineStatus((s) => s.readyNonce);
  const startedRef = useRef(false);
  const wasSyncingRef = useRef(false);
  // Bumped by a wipe, the one thing after launch that asks this hook to start
  // a sync, since it empties the library the latch says is being filled.
  const [resetNonce, setResetNonce] = useState(0);

  useEffect(() => {
    // The engine holds no network reading until the provider's first one has
    // been pushed, and a sync started before it would run believing it is
    // online. The reading's arrival brings the effect back.
    if (
      !isAuthenticated ||
      isDemoMode ||
      garminOnly ||
      filesOnly ||
      startedRef.current ||
      !hasReading ||
      engineReadyNonce === 0
    ) {
      return;
    }
    const engine = getEngine();
    if (!engine) return;
    // The nonce is bumped once the launch identity gate has settled, and until
    // then the library may still belong to another athlete, so a sync started
    // here, or by a wipe's reset, could write into it.
    // This hook mounts before the root layout has opened the engine, so the
    // first call reaches a null handle and refuses without touching Rust.
    // Latching on the verdict keeps the retry alive until the ready nonce
    // brings the effect back with a real engine.
    // The profile is left to the engine's age gate, and a pull to refresh is
    // what forces it.
    startedRef.current = hasStarted(sync.syncNow(false));
  }, [
    isAuthenticated,
    isDemoMode,
    garminOnly,
    filesOnly,
    hasReading,
    engineReadyNonce,
    resetNonce,
  ]);

  // The library has opened: read the phone's health store when it is a source.
  // It is independent of the sign-in, since a files library can hold it too.
  useEffect(() => {
    if (engineReadyNonce === 0) return;
    void readAppleHealthIfEnabled();
  }, [engineReadyNonce]);

  // Re-arm on logout so the next session syncs again. A pull-to-refresh held
  // for the settle that never came goes with it: the next athlete did not ask
  // for it.
  useEffect(() => {
    if (!isAuthenticated) {
      startedRef.current = false;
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
  // so nothing asked Rust to refill it and the library stayed empty until the
  // next cold launch. The bump is what brings the start effect back, since
  // clearing the ref alone changes nothing the effect depends on.
  useEffect(() => {
    const unsubscribe = getEngine()?.subscribe('syncReset', () => {
      startedRef.current = false;
      // The wipe is the sync this hook is about to start, so a pull held from
      // before it has nothing left to refresh.
      cancelSyncRefresh();
      setResetNonce((nonce) => nonce + 1);
      if (garminOnly) pullGarminNow();
    });
    return () => unsubscribe?.();
  }, [engineReadyNonce, garminOnly]);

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
  }, [state]);
}
