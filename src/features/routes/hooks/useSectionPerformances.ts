import { useState, useEffect, useCallback, useRef } from 'react';
import { activities, sync, type FfiPaceText, type SectionPerformanceResult } from 'veloqrs';
import type { DirectionStats } from '@/types';
import {
  toDirectionStats,
  castDirection,
  castLapDirection,
  fromWallClockSeconds,
} from '@/shared/ffi/ffiConversions';
import { awaitTimeStreams, willAnnounce } from '@/features/routes/lib/awaitTimeStreams';
import { useReconnect } from '@/shared/app/useRetryTriggers';

/** How long to wait for Rust to finish a time-stream batch before rendering
 *  whatever landed. What is still missing then is reported, not hidden. */
const TIME_STREAM_TIMEOUT_MS = 30_000;

/**
 * Individual lap/traversal of a section
 */
export interface SectionLap {
  id: string;
  activityId: string;
  /** Actual time to traverse section (seconds) */
  time: number;
  /** Actual pace (m/s) = distance / time */
  pace: number;
  /** Section distance for this lap */
  distance: number;
  /** Direction relative to representative polyline; partial for a pass with no time. */
  direction: 'same' | 'reverse' | 'partial';
  /** Start index into activity GPS track */
  startIndex: number;
  /** End index into activity GPS track */
  endIndex: number;
  /** Mean heart rate over the lap, when the activity carried a stream. */
  avgHr: number | null;
  /** Mean watts over the lap, when the activity carried a power stream. */
  avgPower: number | null;
  /** The athlete excluded this lap. Only the lap list's records carry one. */
  excluded: boolean;
  /** The engine names this lap as the section's record in its direction. */
  isRecord: boolean;
  /** `isRecord`, and the record's outing started no more than the recent record window before now. */
  isRecentRecord?: boolean | undefined;
  /** The time was projected to a gate over ground the recording did not cover. */
  estimated: boolean;
  /** Climb rate in metres per hour from the recorded elevation; null where the engine gives none. */
  vamMPerH: number | null;
  /** Vertical power per kilogram at that climb rate. */
  verticalWPerKg: number | null;
}

/**
 * Performance record for an activity on a section.
 * Groups multiple laps together with best/average stats.
 */
export interface SectionPerformanceRecord {
  activityId: string;
  activityName: string;
  activityDate: Date;
  /** All laps/traversals of this section */
  laps: SectionLap[];
  /** Number of times this activity crossed the section */
  lapCount: number;
  /** Best (fastest) time across all laps */
  bestTime: number;
  /** Best (highest) pace across all laps (m/s) */
  bestPace: number;
  /** `bestPace` as the engine's pace text, null off a pace sport. */
  bestPaceText: FfiPaceText | null;
  bestForwardTime: number | null;
  bestReverseTime: number | null;
  /** The engine timed `bestTime` by projection to a gate. */
  bestEstimated: boolean;
  /** Average time across all laps */
  avgTime: number;
  /** Average pace across all laps (m/s) */
  avgPace: number;
  /** `avgPace` as the engine's pace text, null off a pace sport. */
  avgPaceText: FfiPaceText | null;
  /** Direction of the first/primary lap */
  direction: 'same' | 'reverse';
  /** Section distance */
  sectionDistance: number;
}

/** Performance records in the shape the section screens render. */
export interface SectionPerformanceView {
  records: SectionPerformanceRecord[];
  bestForwardRecord: SectionPerformanceRecord | null;
  bestReverseRecord: SectionPerformanceRecord | null;
  bestForwardIsPr: boolean;
  bestReverseIsPr: boolean;
  forwardStats: DirectionStats | null;
  reverseStats: DirectionStats | null;
}

export const EMPTY_PERFORMANCE_VIEW: SectionPerformanceView = {
  records: [],
  bestForwardRecord: null,
  bestReverseRecord: null,
  bestForwardIsPr: false,
  bestReverseIsPr: false,
  forwardStats: null,
  reverseStats: null,
};

/** One FFI record in the render shape (Date conversion, direction cast). */
export function toPerformanceRecord(
  r: SectionPerformanceResult['records'][0]
): SectionPerformanceRecord {
  return {
    activityId: r.activityId,
    activityName: r.activityName,
    activityDate: fromWallClockSeconds(r.activityDate) ?? new Date(),
    laps: (r.laps || []).map((l) => ({
      id: l.id,
      activityId: l.activityId,
      time: l.time,
      pace: l.pace,
      distance: l.distance,
      direction: castLapDirection(l.direction),
      startIndex: l.startIndex,
      endIndex: l.endIndex,
      avgHr: l.avgHr ?? null,
      avgPower: l.avgPower ?? null,
      excluded: l.excluded,
      isRecord: l.isRecord,
      isRecentRecord: l.isRecentRecord,
      estimated: l.estimated,
      vamMPerH: l.vamMPerH ?? null,
      verticalWPerKg: l.verticalWPerKg ?? null,
    })),
    lapCount: r.lapCount,
    bestTime: r.bestTime,
    bestPace: r.bestPace,
    bestPaceText: r.bestPaceText ?? null,
    bestForwardTime: r.bestForwardTime ?? null,
    bestReverseTime: r.bestReverseTime ?? null,
    bestEstimated: r.bestEstimated,
    avgTime: r.avgTime,
    avgPace: r.avgPace,
    avgPaceText: r.avgPaceText ?? null,
    direction: castDirection(r.direction),
    sectionDistance: r.sectionDistance,
  };
}

/**
 * The records with every lap's record mark cleared, for a set read while some
 * time streams are missing: a missing activity could hold the faster lap.
 */
export function withoutRecordMarks(
  records: SectionPerformanceRecord[]
): SectionPerformanceRecord[] {
  return records.map((record) => ({
    ...record,
    laps: record.laps.map((lap) =>
      lap.isRecord ? { ...lap, isRecord: false, isRecentRecord: false } : lap
    ),
  }));
}

/** Convert FFI records to the render shape (Date conversion, direction cast). */
export function toPerformanceView(result: SectionPerformanceResult): SectionPerformanceView {
  return {
    records: result.records.map(toPerformanceRecord),
    bestForwardRecord: result.bestForwardRecord
      ? toPerformanceRecord(result.bestForwardRecord)
      : null,
    bestReverseRecord: result.bestReverseRecord
      ? toPerformanceRecord(result.bestReverseRecord)
      : null,
    bestForwardIsPr: result.bestForwardIsPr,
    bestReverseIsPr: result.bestReverseIsPr,
    forwardStats: toDirectionStats(result.forwardStats),
    reverseStats: toDirectionStats(result.reverseStats),
  };
}

export interface UseSectionTimeStreamSyncResult {
  /** Whether every stream the records need has landed (or timed out) */
  ready: boolean;
  /** Whether streams are currently being fetched */
  isFetching: boolean;
  /** Error message when the fetch failed */
  error: string | null;
  /**
   * How many activities' time streams were still missing when the wait ended.
   * Above zero, records read now leave those activities out, so a best or a
   * record among them is not settled.
   */
  outstanding: number;
  /** Re-run the sync */
  refetch: () => void;
}

/**
 * Wait for the time streams a section's records depend on.
 *
 * `knownMissingIds` lets a caller that already read the gap skip the first
 * `getActivitiesMissingTimeStreams` round-trip. Completion is announced by
 * Rust as each stream lands, so nothing is read between the request and the
 * answer.
 */
export function useSectionTimeStreamSync(
  allActivityIds: string[],
  knownMissingIds?: string[]
): UseSectionTimeStreamSyncResult {
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fetchKey, setFetchKey] = useState(0); // For refetch
  const [fetchComplete, setFetchComplete] = useState(false);
  const [outstanding, setOutstanding] = useState(0);

  // Fetch ONLY missing streams from API (ones not in Rust cache/SQLite).
  //
  // The signal is what makes a wait belong to one run of the effect. Switching
  // sections quickly used to leave the previous `awaitTimeStreams` running, so
  // it settled against the new section's half-populated cache and flipped
  // `ready` true early, and it held a subscription and a thirty-second timer
  // for the full timeout past unmount.
  const fetchMissingStreams = useCallback(
    async (signal: AbortSignal, isRetry: boolean) => {
      if (allActivityIds.length === 0) {
        setFetchComplete(true);
        return;
      }

      // A throw from either engine call settles the hook as failed rather than
      // leaving it waiting, so a caller shows a retry and not a spinner.
      let requested = allActivityIds.length;
      try {
        // The caller's list was read when its screen loaded and is not re-read
        // as streams land, so a retry reads the gap afresh. Rust never announces
        // a stream that was already stored, so waiting on one would count it
        // missing at the deadline.
        const missingIds =
          (isRetry ? undefined : knownMissingIds) ??
          activities.getActivitiesMissingTimeStreams(allActivityIds);
        requested = missingIds.length;

        // If all time streams are cached, we're done immediately
        if (missingIds.length === 0) {
          setError(null);
          setFetchComplete(true);
          return;
        }

        // Only show loading for API fetches
        setIsLoading(true);
        setError(null);

        // Rust fetches the missing streams behind the shared governor and
        // persists them, announcing each one as it lands.
        const start = sync.syncTimeStreams(missingIds);

        const remaining = willAnnounce(start)
          ? await awaitTimeStreams(missingIds, { timeoutMs: TIME_STREAM_TIMEOUT_MS, signal })
          : missingIds.length;

        if (signal.aborted) return;
        setOutstanding(remaining);
        setFetchComplete(true);
      } catch {
        if (signal.aborted) return;
        setError('Failed to load activity streams');
        setOutstanding(requested);
        setFetchComplete(true);
      } finally {
        if (!signal.aborted) setIsLoading(false);
      }
    },
    [allActivityIds, knownMissingIds]
  );

  // The effect is keyed by what the lists hold, not by their identity. A section
  // re-read builds new arrays with the same activities, and an identity key
  // restarted the wait on each one, so a settled section went back to a
  // shimmer for the full timeout. `null` and `[]` differ: the first asks the
  // engine for the gap, the second says there is none.
  const idsKey = JSON.stringify(allActivityIds);
  const knownKey = JSON.stringify(knownMissingIds ?? null);

  // The activity set and fetch key of the run before, so a run on the same
  // set under a new key is known to be a retry.
  const lastRun = useRef<{ idsKey: string; key: number } | null>(null);

  // Fetch missing streams when the set or its gap changes, or a refetch is asked for
  useEffect(() => {
    setFetchComplete(false);
    setOutstanding(0);
    const isRetry = lastRun.current?.idsKey === idsKey && lastRun.current.key !== fetchKey;
    lastRun.current = { idsKey, key: fetchKey };
    const run = new AbortController();
    // An empty list settles inside, so there is one exit and one cleanup.
    fetchMissingStreams(run.signal, isRetry).catch(() => {
      if (run.signal.aborted) return;
      setError('Failed to load activity streams');
      setFetchComplete(true);
    });
    return () => run.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- The keys stand for the arrays.
  }, [idsKey, knownKey, fetchKey]);

  const refetch = useCallback(() => {
    setFetchKey((k) => k + 1);
  }, []);

  // A stream missing at the deadline was most likely asked for into a dead
  // network, and nothing in Rust re-asks an on-demand fetch.
  useReconnect(() => {
    if (fetchComplete && outstanding > 0) refetch();
  });

  return { ready: fetchComplete, isFetching: isLoading, error, outstanding, refetch };
}
