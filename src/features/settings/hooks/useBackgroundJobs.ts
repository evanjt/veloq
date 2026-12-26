/**
 * The app's standing answer to what it is doing right now: every job the
 * engine runs as one row, read from the engine's jobs list. The header mark,
 * its bar and the jobs page all read the rows from here, and none derives a
 * job's state in TypeScript.
 */

import { FfiJobState, settings, type FfiJobDetail, type FfiJobsListData } from 'veloqrs';
import { useIsFocused } from 'expo-router';
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';

import { getEngine } from '@/shared/native/engine';
import { useEngineStatus } from '@/shared/native/engineStatus';
import { useEngineRead } from '@/shared/native/useEngineSubscription';
import { useEngineReady } from '@/shared/native/useEngineReady';
import { useSyncState } from '@/shared/native/useSyncStatus';

import type { DailyLimit } from '../lib/dailyLimitLines';

/**
 * The library at a staged cut: tracks with a decided elevation out of all the
 * tracks the download can ask about, and the whole days the rest take on the
 * daily share (absent when they fit in one day).
 */
interface StagedHistory {
  done: number;
  total: number;
  daysToFinish?: number;
}

/**
 * What the backfill has drawn of today's allowance and when the count resets,
 * from the governor. Null while the engine cannot answer or reports no cap.
 */
export function useDailyLimit(): DailyLimit | null {
  return useJobsList().dailyLimit ?? null;
}

/** Structural equality over a plain FFI record: objects, arrays and primitives, bigints included. */
function sameRecord(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = Object.keys(left);
  if (keys.length !== Object.keys(right).length) return false;
  return keys.every((key) => key in right && sameRecord(left[key], right[key]));
}

/** The jobs list, with a flag for a read the engine could not answer. */
export type JobsList = FfiJobsListData & { unreadable?: true };

const UNREADABLE: JobsList = {
  rows: [],
  headline: { needsYou: 0, running: 0, waiting: 0 },
  recent: [],
  unreadable: true,
};

const LIST_CHANNELS = [
  'activities',
  'detectionApplied',
  'backfillPhase',
  'streamBackfillPhase',
  'cutoverSettled',
  'requestBudgetChanged',
  // Every job's end announces this once its running flag reads false.
  'jobsChanged',
  // The heatmap pass and the regroup announce only these when they end.
  'tilesGenerated',
  'groupsChanged',
] as const;

/**
 * The one list every mounted reader shares. The header of each tab mounts a
 * reader, and a read counts the whole library's owed work, so a copy per
 * reader would repeat it. The store takes the read once per announcement and
 * hands the same rows to every reader.
 */
const listStore = {
  data: null as JobsList | null,
  readers: 0,
  focused: 0,
  lastKey: null as string | null,
  listeners: new Set<() => void>(),
  unsubscribes: [] as (() => void)[],
  timer: null as ReturnType<typeof setInterval> | null,

  read(): JobsList {
    try {
      return settings.getJobsListData() ?? UNREADABLE;
    } catch {
      // empty-on-error: UNREADABLE is flagged unreadable, so the list says it could not read
      // rather than drawing a wrong state.
      return UNREADABLE;
    }
  },

  snapshot(): JobsList {
    if (listStore.data === null) listStore.data = listStore.read();
    return listStore.data;
  },

  /** Read again; readers are told only when the read differs from the one held. */
  refresh() {
    const next = listStore.read();
    const changed =
      listStore.data === null ||
      listStore.data.unreadable !== next.unreadable ||
      !sameRecord(listStore.data, next);
    if (changed) listStore.data = next;
    listStore.syncTimer();
    if (changed) listStore.listeners.forEach((listener) => listener());
  },

  /** Read again for a reason the engine does not announce, once however many readers share it. */
  refreshFor(key: string) {
    if (listStore.lastKey === key) return;
    const first = listStore.lastKey === null;
    listStore.lastKey = key;
    // The first key is the state the mount already read.
    if (!first) listStore.refresh();
  },

  subscribe(listener: () => void) {
    listStore.listeners.add(listener);
    return () => {
      listStore.listeners.delete(listener);
    };
  },

  /** A reader is mounted and the engine is open: listen to the channels while any reader is. */
  attach(): () => void {
    listStore.readers += 1;
    if (listStore.readers === 1) {
      const engine = getEngine();
      listStore.unsubscribes = engine
        ? LIST_CHANNELS.map((channel) => engine.subscribe(channel, listStore.refresh))
        : [];
    }
    listStore.syncTimer();
    return () => {
      listStore.readers -= 1;
      if (listStore.readers === 0) {
        listStore.unsubscribes.forEach((unsubscribe) => unsubscribe());
        listStore.unsubscribes = [];
        // Nothing listens from here, so what is held goes stale unseen.
        listStore.data = null;
        listStore.lastKey = null;
        listStore.syncTimer();
      }
    };
  },

  /** A live reader in front of the athlete, which is the only reader a tick is for. */
  focus(): () => void {
    listStore.focused += 1;
    listStore.syncTimer();
    return () => {
      listStore.focused -= 1;
      listStore.syncTimer();
    };
  },

  /** The tick reads live progress, so it runs only while a job runs and a reader is in front. */
  syncTimer() {
    const wanted =
      listStore.readers > 0 &&
      listStore.focused > 0 &&
      (listStore.data?.rows.some((row) => row.state === FfiJobState.Running) ?? false);
    if (wanted && listStore.timer === null) {
      listStore.timer = setInterval(listStore.refresh, 1000);
    } else if (!wanted && listStore.timer !== null) {
      clearInterval(listStore.timer);
      listStore.timer = null;
    }
  },
};

/**
 * Every job the engine runs as one row, the day's request share and the newest
 * past runs, from the one screen read. One read serves every mounted reader:
 * it is taken on the channels that move a job's state, and on a one-second
 * tick only while a live reader is in front and a job is running, so a count
 * and a wait's time stay current without the read running on every frame. A
 * reader that is not live, such as a header mark, follows the channels alone.
 * A read equal to the held one notifies nobody.
 */
export function useJobsList(options: { live?: boolean } = {}): JobsList {
  const live = options.live ?? false;
  const syncState = useSyncState();
  const focused = useIsFocused();
  const ready = useEngineReady();
  const opened = useEngineStatus((s) => s.readyNonce);
  useEffect(() => (ready ? listStore.attach() : undefined), [ready]);
  useEffect(() => (live && focused ? listStore.focus() : undefined), [live, focused]);
  useEffect(() => {
    listStore.refreshFor(`${syncState}:${opened}`);
  }, [syncState, opened]);
  return useSyncExternalStore(listStore.subscribe, listStore.snapshot, listStore.snapshot);
}

/**
 * One job's page from the one screen read, on the channels the list reads and
 * on a one-second tick only while the page is in front and the job runs.
 * Undefined while the engine cannot answer or does not know the job. `reread`
 * takes the read again at once, as a command does after it has acted.
 */
export function useJobDetail(job: string): {
  detail: FfiJobDetail | undefined;
  reread: () => void;
} {
  const syncState = useSyncState();
  const focused = useIsFocused();
  const [tick, setTick] = useState(0);
  const readEngine = useEngineRead(
    [...LIST_CHANNELS],
    [syncState, tick, job]
  );
  const data = useMemo(
    () =>
      readEngine(() => {
        try {
          return settings.getJobDetailData(job) ?? undefined;
        } catch {
          // empty-on-error: an unknown token or an unanswered read draws the generic page.
          return undefined;
        }
      }),
    [readEngine, job]
  );
  // An identical read keeps the object already held, so the page does not repaint for it.
  const [held, setHeld] = useState(data);
  let detail = held;
  if (!sameRecord(held, data)) {
    setHeld(data);
    detail = data;
  }
  const running = data?.row.state === FfiJobState.Running;
  useEffect(() => {
    if (!focused || !running) return undefined;
    const timer = setInterval(() => setTick((value) => value + 1), 1000);
    return () => clearInterval(timer);
  }, [focused, running]);
  const reread = useCallback(() => setTick((value) => value + 1), []);
  return { detail, reread };
}

/** The staged cut's history still joining, or null once the counts are written. */
export function useStagedHistory(): StagedHistory | null {
  return useJobsList().stagedHistory ?? null;
}
