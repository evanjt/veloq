/**
 * Report whether the library's sources are reaching their services, and when
 * one last did.
 *
 * `isOnline` only says the radio is up. A captive portal, a DNS black hole or a
 * sustained 5xx all leave the device connected while every sync fails, and a
 * rejected Garmin key leaves intervals.icu healthy, so the library looked
 * empty rather than broken. The engine sums the connected sources: which of
 * them failed and why, and when the earliest paused one resumes. Every surface
 * that reports a failure or a pause reads that sum here, so none of them reads
 * one source's own state.
 *
 * The same sum says which kinds of data a connected source supplies, which is
 * what a feature asks before it offers itself.
 *
 * The sum is re-read when a sync starts or settles, when the database is
 * replaced under it, and when a source or its credential changes. The Garmin
 * pull announces its settle on the same channel.
 */
import { useSyncExternalStore } from 'react';
import {
  FfiAvailability,
  settings,
  type FfiDataKind,
  type FfiLibraryState,
  type FfiSourceFailure,
  type FfiSourceKind,
} from 'veloqrs';

import { getEngine } from './engine';

interface SyncHealth {
  /** Whether any connected source is running. */
  running: boolean;
  /** The connected sources whose last run failed, each with its reason and its own last success. Empty while the library is healthy. */
  failed: readonly FfiSourceFailure[];
  /**
   * When the earliest paused source resumes on its own, as epoch milliseconds,
   * or null while none is paused. A pause is not a failure.
   */
  pausedUntilMs: number | null;
  /** The source that resumes at `pausedUntilMs`. */
  pausedSource: FfiSourceKind | null;
  /** ISO time the newest connected source last answered in full, or null if none has. */
  lastSuccessAt: string | null;
  /** Whether the library has had its first answer, as the engine's sum of its sources judges it. */
  settled: boolean;
}

const CHANNELS = ['sync', 'syncSettled', 'syncReset', 'settings'] as const;

const HEALTHY: SyncHealth = {
  running: false,
  failed: [],
  pausedUntilMs: null,
  pausedSource: null,
  lastSuccessAt: null,
  settled: false,
};

let snapshot: FfiLibraryState | null = null;
let unsubscribes: (() => void)[] = [];
const listeners = new Set<() => void>();

function sameState(a: FfiLibraryState | null, b: FfiLibraryState | null): boolean {
  if (!a || !b) return a === b;
  return (
    a.running === b.running &&
    a.resumesAtMs === b.resumesAtMs &&
    a.resumesKind === b.resumesKind &&
    a.lastSuccessAt === b.lastSuccessAt &&
    a.settled === b.settled &&
    a.failed.length === b.failed.length &&
    a.failed.every(
      (f, i) =>
        f.kind === b.failed[i]?.kind &&
        f.reason === b.failed[i]?.reason &&
        f.lastSuccessAt === b.failed[i]?.lastSuccessAt
    ) &&
    a.capabilities.length === b.capabilities.length &&
    a.capabilities.every(
      (c, i) =>
        c.kind === b.capabilities[i]?.kind && c.availability === b.capabilities[i]?.availability
    )
  );
}

/** The engine's sum read now, or null when it gives none. */
function readState(): FfiLibraryState | null {
  try {
    return settings.getLibraryState() ?? null;
  } catch {
    // empty-on-error: an unreadable sum is unknown, and every caller has a fallback for it.
    return null;
  }
}

function read() {
  if (!getEngine()) return;
  const next = readState();
  if (sameState(snapshot, next)) return;
  snapshot = next;
  listeners.forEach((notify) => notify());
}

/** Attach on the first subscriber, and on a later one while the engine was still closed. */
function attach() {
  if (unsubscribes.length > 0) return;
  const engine = getEngine();
  if (!engine) return;
  unsubscribes = CHANNELS.map((channel) => engine.subscribe(channel, read));
  read();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  attach();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      unsubscribes.forEach((off) => off());
      unsubscribes = [];
      snapshot = null;
    }
  };
}

function getSnapshot(): FfiLibraryState | null {
  return snapshot;
}

/** Whether a connected source supplies `kind`, or undefined when the sum does not say. */
function supplied(state: FfiLibraryState | null, kind: FfiDataKind): boolean | undefined {
  const answer = state?.capabilities.find((c) => c.kind === kind);
  return answer && answer.availability === FfiAvailability.Supplied;
}

/** Whether a connected source supplies `kind`, or undefined while the engine is closed. */
export function useLibraryCan(kind: FfiDataKind): boolean | undefined {
  const answer = () => supplied(snapshot, kind);
  return useSyncExternalStore(subscribe, answer, answer);
}

/**
 * The same answer outside React. It is read now, since a write made in the same
 * tick has not been announced to the snapshot yet.
 */
export function libraryCan(kind: FfiDataKind): boolean | undefined {
  return supplied(readState(), kind);
}

export function useSyncHealth(): SyncHealth {
  const state = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  if (!state) return HEALTHY;
  return {
    running: state.running,
    failed: state.failed,
    pausedUntilMs: state.resumesAtMs ?? null,
    pausedSource: state.resumesKind ?? null,
    lastSuccessAt:
      state.lastSuccessAt == null ? null : new Date(state.lastSuccessAt * 1000).toISOString(), // true-instant: when a source last answered
    settled: state.settled,
  };
}
