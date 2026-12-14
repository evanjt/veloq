import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  classifyDetailRead,
  type DetailRead,
  type DetailReadStatus,
} from '../lib/detailReadResult';
import { attemptEngineRead } from '@/shared/native/engineError';
import { getEngine } from '@/shared/native/engine';
import { useEngineStatus } from '@/shared/native/engineStatus';
import { useEngineRead } from '@/shared/native/useEngineSubscription';
import { decodeCoords, routes, sections } from 'veloqrs';
import type {
  FfiLayoutBlock,
  FfiMergeCandidate,
  Section as NativeSection,
  SectionDetailData,
  SectionPerformanceData,
} from 'veloqrs';
import type { RoutePoint } from '@/types';
import { shortCoordsFromNative } from '@/shared/ffi/shortPoints';

/**
 * The section detail reads that do not depend on time streams.
 *
 * The screen used to make nine reads here. The individual hooks still exist
 * for their other callers and take these fields as pre-computed input. The
 * ledger and the excluded laps joined them once the count crept back to
 * seven: both are keyed on the section id alone, so there was never a reason
 * for them to be their own lock acquisitions.
 */
export interface SectionDetailBundle {
  activityCount: number;
  section: NativeSection | undefined;
  mergeCandidates: FfiMergeCandidate[];
  excludedActivityIds: string[];
  hasOriginalBounds: boolean;
  activityRows: SectionDetailData['activityRows'];
  mapSignatures: SectionDetailData['mapSignatures'];
  missingTimeStreamIds: string[];
  history: SectionDetailData['history'];
  geometryVersions: SectionDetailData['geometryVersions'];
  pinnedVersion: SectionDetailData['pinnedVersion'];
  /** The card's blocks in the order the athlete's layout draws them, hidden ones included. */
  blocks: FfiLayoutBlock[];
  /** Whether a regional orthophoto covers the section's ground; undefined while unknown. */
  imagerySharp: boolean | undefined;
}

/** How a section that no longer has a row left the catalogue. */
export type SectionDeparture = NonNullable<SectionDetailData['retirement']>;

type SectionDetailRead = DetailRead<SectionDetailBundle> & { retirement: SectionDeparture | null };

function fetchSectionDetailData(sectionId: string): SectionDetailRead {
  if (!sectionId) return { status: { kind: 'missing' }, data: null, retirement: null };

  let retirement: SectionDeparture | null = null;
  const read = classifyDetailRead(
    () => {
      const result = sections.getSectionDetailData(sectionId);
      retirement = result?.section ? null : (result?.retirement ?? null);
      return result;
    },
    (result): SectionDetailBundle => ({
      activityCount: result.activityCount,
      section: result.section,
      mergeCandidates: result.mergeCandidates,
      excludedActivityIds: result.excludedActivityIds,
      hasOriginalBounds: result.hasOriginalBounds,
      activityRows: result.activityRows,
      mapSignatures: result.mapSignatures,
      missingTimeStreamIds: result.missingTimeStreamIds,
      history: result.history,
      geometryVersions: result.geometryVersions,
      pinnedVersion: result.pinnedVersion,
      blocks: result.blocks,
      imagerySharp: result.imagerySharp,
    }),
    (result) => !result.section
  );
  return { ...read, retirement };
}

/**
 * The reads the mounted readers share. The read is synchronous on the JS
 * thread, and the section card, its map and every card pushed above it ask the
 * same question of the same engine on every announcement, so a read is kept
 * under the engine handle that answered it, the announcement count it was made
 * in and the caller's own refresh key, and each other reader of that triple
 * takes it instead of asking again.
 */
const sharedReads = new WeakMap<object, Map<string, SectionDetailRead>>();
let announcements = 0;
let readers = 0;
let unsubscribeAnnouncements: (() => void) | null = null;

/**
 * Counts the announcements the bundle is re-read on, for as long as a reader is
 * mounted. It is declared ahead of the reader's own subscription, so the count
 * has moved before any reader renders for the same announcement.
 */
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
      const offs = [engine.subscribe('sections', bump), engine.subscribe('detectionApplied', bump)];
      unsubscribeAnnouncements = () => offs.forEach((off) => off());
    }
    return () => {
      readers -= 1;
      if (readers === 0) {
        unsubscribeAnnouncements?.();
        unsubscribeAnnouncements = null;
      }
    };
  }, [opened]);
  return announcements;
}

function sharedRead(sectionId: string, refreshKey: number, count: number): SectionDetailRead {
  const engine = getEngine();
  if (!engine) return fetchSectionDetailData(sectionId);
  let reads = sharedReads.get(engine);
  if (!reads) {
    reads = new Map();
    sharedReads.set(engine, reads);
  }
  const key = `${sectionId}|${refreshKey}|${count}`;
  const held = reads.get(key);
  if (held) return held;
  const read = fetchSectionDetailData(sectionId);
  // Only the newest announcement's reads can still be asked for.
  for (const stale of reads.keys()) if (!stale.endsWith(`|${count}`)) reads.delete(stale);
  reads.set(key, read);
  return read;
}

/**
 * Single engine call for the stream-independent half of section detail.
 *
 * `refreshKey` re-runs the call after a trim, rename or exclusion change, the
 * way the individual hooks used to re-run on the same signal.
 */
export function useSectionDetailData(
  sectionId: string | undefined,
  refreshKey = 0
): {
  data: SectionDetailBundle | null;
  /** The bundle's ledger slice, the one value `useSectionLedger` takes. */
  ledger: Pick<SectionDetailBundle, 'history' | 'geometryVersions' | 'pinnedVersion'> | undefined;
  status: DetailReadStatus;
  /** Set only while the status is missing and the ledger knows how the section left. */
  retirement: SectionDeparture | null;
  refresh: () => void;
  allActivityTraces: Record<string, RoutePoint[]> | undefined;
} {
  const count = useAnnouncementCount();
  const readSection = useEngineRead(['sections', 'detectionApplied'], [refreshKey]);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const initial = useMemo<SectionDetailRead>(
    () =>
      (sectionId ? readSection(() => sharedRead(sectionId, refreshKey, count)) : undefined) ?? {
        status: { kind: 'closed' },
        data: null,
        retirement: null,
      },
    [sectionId, refreshKey, count, readSection]
  );

  // `refresh()` re-reads the bundle out of band. The result is keyed on the
  // read it refreshed, so a newer read of any status, a missing or failed one
  // included, supersedes it and the card falls back to that read's own answer.
  const [refreshed, setRefreshed] = useState<{
    for: SectionDetailRead;
    data: SectionDetailBundle;
  } | null>(null);
  const data = refreshed?.for === initial ? refreshed.data : initial.data;

  const refresh = useCallback(() => {
    if (!isMountedRef.current || !sectionId) return;
    const result = fetchSectionDetailData(sectionId);
    if (result.data && isMountedRef.current) {
      setRefreshed({ for: initial, data: result.data });
    }
  }, [sectionId, initial]);

  const bundledSignatures = data?.mapSignatures;
  const allActivityTraces = useMemo(() => {
    if (!bundledSignatures?.length) return undefined;
    try {
      const traces: Record<string, RoutePoint[]> = {};
      for (const signature of bundledSignatures) {
        const points = shortCoordsFromNative(decodeCoords(signature.encodedCoords));
        if (points.length >= 2) traces[signature.activityId] = points;
      }
      return Object.keys(traces).length ? traces : undefined;
    } catch {
      // empty-on-error: malformed display traces do not affect the section's figures.
      return undefined;
    }
  }, [bundledSignatures]);

  const ledger = useMemo(
    () =>
      data
        ? {
            history: data.history,
            geometryVersions: data.geometryVersions,
            pinnedVersion: data.pinnedVersion,
          }
        : undefined,
    [data]
  );

  return {
    data,
    ledger,
    status: initial.status,
    retirement: initial.retirement,
    refresh,
    allActivityTraces,
  };
}

/**
 * Single engine call for the lap-time half of section detail: performance
 * records, chart payload and calendar summary.
 *
 * `enabled` stays false until the missing time streams have been fetched, so
 * the records are not read against a half-populated cache. The delta curves
 * can take longer to compute than a tap may block, so the call serves them
 * only once the engine holds them: while it says they are owed, the same read
 * with the curves is loaded off the JS thread and stands in for this one.
 * `highlightActivityId` is the attempt the scatter's focus range always holds.
 */
export function useSectionDetailPerformance(
  sectionId: string | undefined,
  timeRangeDays: number,
  sportFilter: string | undefined,
  enabled: boolean,
  refreshKey = 0,
  highlightActivityId?: string
): { data: SectionPerformanceData | null; error: unknown } {
  const readPerformance = useEngineRead(['sections', 'detectionApplied'], [refreshKey]);

  const read = useMemo(() => {
    if (!enabled || !sectionId) return { data: null, error: undefined };
    const result = readPerformance(() =>
      attemptEngineRead(
        () =>
          sections.getSectionDetailPerformance(
            sectionId,
            timeRangeDays,
            sportFilter,
            highlightActivityId
          ) ?? null
      )
    );
    if (!result) return { data: null, error: undefined };
    return result.ok
      ? { data: result.value, error: undefined }
      : { data: null, error: result.error };
  }, [sectionId, timeRangeDays, sportFilter, highlightActivityId, enabled, readPerformance]);

  return useLoadedCurves(
    read,
    'section',
    sectionId,
    timeRangeDays,
    sportFilter,
    highlightActivityId,
    enabled
  );
}

/**
 * A detail screen's performance read, or the same read with the delta curves
 * loaded off the JS thread while the screen's own read says they are owed and
 * `ready` says the streams they are drawn from have landed. The loaded read is
 * kept beside the read it stands in for, so a newer read is never covered by
 * an older load.
 */
function useLoadedCurves(
  read: { data: SectionPerformanceData | null; error: unknown },
  subject: 'section' | 'route',
  id: string | undefined,
  timeRangeDays: number,
  sportFilter: string | undefined,
  highlightActivityId: string | undefined,
  ready: boolean
): { data: SectionPerformanceData | null; error: unknown } {
  const [loaded, setLoaded] = useState<{
    for: SectionPerformanceData;
    data: SectionPerformanceData;
  } | null>(null);
  const owed = read.data?.curvesPending ? read.data : null;
  useEffect(() => {
    if (!owed || !ready || !id) return undefined;
    let live = true;
    const load =
      subject === 'section'
        ? sections.loadSectionDetailPerformance(id, timeRangeDays, sportFilter, highlightActivityId)
        : routes.loadRouteDetailPerformance(id, timeRangeDays, sportFilter, highlightActivityId);
    load
      .then((data) => {
        if (live && data) setLoaded({ for: owed, data });
      })
      .catch(() => {
        // empty-on-error: the curves stay owed and the plot is not offered; every
        // figure the read already drew stands.
      });
    return () => {
      live = false;
    };
  }, [owed, ready, subject, id, timeRangeDays, sportFilter, highlightActivityId]);

  if (loaded && read.data && loaded.for === read.data) {
    return { data: loaded.data, error: undefined };
  }
  return read;
}

/**
 * Single engine call for a route's attempt times in the section performance
 * read's shape: chart, calendar, ranged bests, trend, histogram, delta curves,
 * sport counts and excluded attempts, for one sport and one range.
 *
 * `refreshKey` re-runs the call after an exclusion or a reference change. The
 * attempt times are moving times and need no stream, so the call does not
 * wait for them. The delta curves can take longer to compute than a tap may
 * block, so the call serves them only once the engine holds them: while it
 * says they are owed and `streamsReady` says the streams they are drawn from
 * have landed, the same read with the curves is loaded off the JS thread and
 * stands in for this one. `highlightActivityId` is the attempt the scatter's
 * focus range always holds.
 */
export function useRouteDetailPerformance(
  groupId: string | undefined,
  timeRangeDays: number,
  sportFilter: string | undefined,
  refreshKey = 0,
  streamsReady = true,
  highlightActivityId?: string
): { data: SectionPerformanceData | null; error: unknown } {
  const readPerformance = useEngineRead(['groups', 'detectionApplied'], [refreshKey, streamsReady]);

  const read = useMemo(() => {
    if (!groupId) return { data: null, error: undefined };
    const result = readPerformance(() =>
      attemptEngineRead(
        () =>
          routes.getRouteDetailPerformance(
            groupId,
            timeRangeDays,
            sportFilter,
            highlightActivityId
          ) ?? null
      )
    );
    if (!result) return { data: null, error: undefined };
    return result.ok
      ? { data: result.value, error: undefined }
      : { data: null, error: result.error };
  }, [groupId, timeRangeDays, sportFilter, highlightActivityId, readPerformance]);

  return useLoadedCurves(
    read,
    'route',
    groupId,
    timeRangeDays,
    sportFilter,
    highlightActivityId,
    streamsReady
  );
}
