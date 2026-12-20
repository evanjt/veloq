/**
 * The reads a detail screen's mounted readers share, and the refresh counter
 * each subject's readers take.
 *
 * The engine read is synchronous on the JS thread. The card, its map and every
 * card pushed above them ask the same question of the same engine on each
 * announcement, so a read is kept under the engine handle that answered it, the
 * announcement count it was made in and the caller's own key, and each other
 * reader of that triple takes it instead of asking again.
 */
import { useEffect, useSyncExternalStore } from 'react';
import { getEngine } from '@/shared/native/engine';
import { useEngineStatus } from '@/shared/native/engineStatus';
import type { EngineEvent } from '@/shared/native/useEngineSubscription';

export interface SharedEngineRead<T> {
  /**
   * Counts the announcements on the channels, for as long as a reader is
   * mounted. It is declared ahead of the reader's own subscription, so the
   * count has moved before any reader renders for the same announcement.
   */
  useAnnouncementCount: () => number;
  /**
   * The read held under the engine, the key and the announcement count, or a
   * new one from `fetch`. Only the newest announcement's reads are kept.
   */
  share: (key: string, count: number, fetch: () => T) => T;
}

/**
 * One shared read over the channels a reader set subscribes to. Each caller
 * gets its own counter and its own cache, so two readers that mean different
 * channels never answer each other.
 */
export function createSharedEngineRead<T>(channels: readonly EngineEvent[]): SharedEngineRead<T> {
  const held = new WeakMap<object, Map<string, T>>();
  let announcements = 0;
  let readers = 0;
  let unsubscribe: (() => void) | null = null;

  function useAnnouncementCount(): number {
    const opened = useEngineStatus((s) => s.readyNonce);
    useEffect(() => {
      const engine = getEngine();
      if (!engine) return undefined;
      readers += 1;
      if (readers === 1) {
        const bump = () => {
          announcements += 1;
        };
        const offs = channels.map((channel) => engine.subscribe(channel, bump));
        unsubscribe = () => offs.forEach((off) => off());
      }
      return () => {
        readers -= 1;
        if (readers === 0) {
          unsubscribe?.();
          unsubscribe = null;
          // A read is held for the readers that share it. Once none is mounted,
          // a later mount asks the engine again, rather than taking an answer
          // from before a change the engine did not announce.
          held.delete(engine);
        }
      };
    }, [opened]);
    return announcements;
  }

  function share(key: string, count: number, fetch: () => T): T {
    const engine = getEngine();
    if (!engine) return fetch();
    let reads = held.get(engine);
    if (!reads) {
      reads = new Map();
      held.set(engine, reads);
    }
    const id = `${key}|${count}`;
    const existing = reads.get(id);
    if (existing !== undefined) return existing;
    const read = fetch();
    for (const stale of reads.keys()) if (!stale.endsWith(`|${count}`)) reads.delete(stale);
    reads.set(id, read);
    return read;
  }

  return { useAnnouncementCount, share };
}

const refreshCounts = new Map<string, number>();
const refreshListeners = new Set<() => void>();

function subscribeRefresh(listener: () => void): () => void {
  refreshListeners.add(listener);
  return () => {
    refreshListeners.delete(listener);
  };
}

/**
 * Moves the refresh counter of one subject, so every reader of it reads again:
 * the card, its map and its calendar. The screen that made an edit calls this,
 * since an edit is a reason to look again that no engine event announces.
 */
export function bumpDetailRefresh(subject: string): void {
  refreshCounts.set(subject, (refreshCounts.get(subject) ?? 0) + 1);
  for (const listener of refreshListeners) listener();
}

/** The refresh counter of one subject, shared by every reader that mounts it. */
export function useDetailRefreshKey(subject: string | undefined): number {
  return useSyncExternalStore(subscribeRefresh, () =>
    subject === undefined ? 0 : (refreshCounts.get(subject) ?? 0)
  );
}
