import { useState, useEffect, useRef, useCallback } from 'react';
import { useForeground } from '@/shared/app/useRetryTriggers';
import { BODY_STORED_CHANNEL, payloadKind } from '@/shared/native/engineChannels';
import { timeAppWork } from '@/shared/debug/renderTimer';
import { getEngine } from '@/shared/native/engine';
import { useEngineOpenCount, useEngineReady } from '@/shared/native/useEngineReady';
import { useEngineSubscription } from '@/shared/native/useEngineSubscription';
import { decodeCoords, fitness, sync, SyncState } from 'veloqrs';
import type {
  FfiLayoutBlock,
  PreviewTrack as PreviewTrackRecord,
  SummaryCardData,
  WellnessSparklines,
} from 'veloqrs';
import { buildInsightsParams } from '@/features/insights';
import { useBestEffortsVisits } from '@/features/fitness';
import type { LatLng } from '@/shared/geo/polyline';

/**
 * GPS track for an activity, pre-fetched during startup.
 */
export interface PreviewTrack {
  activityId: string;
  /** The decoded line with each point's elevation, as the engine stores it. */
  points: LatLng[];
}

/**
 * Result from the single getStartupData() FFI call.
 */
interface StartupResult {
  /** Summary card data from Rust (same record as getSummaryCardData) */
  summaryCardData: SummaryCardData;
  /** Pre-fetched GPS tracks keyed by activity ID */
  previewTracks: Map<string, PreviewTrack>;
  /** The card's sparklines, or null when the athlete has no wellness */
  sparklines: WellnessSparklines | null;
  /** Whether the held source answers the account search, so the feed offers it */
  remoteSearch: boolean;
  /** The stats each activity card draws, in order, hidden ones included for the editor */
  feedCardBlocks: FfiLayoutBlock[];
  /** The period in days Best efforts opens on while a best is new, as the Fitness read says it */
  newBestEffortsDays: number | undefined;
}

/** The metrics row for decoding the feed's preview tracks. */
const DECODE_PREVIEW_TRACKS = 'decode.previewTracks';

export function buildPreviewTracks(
  rawTracks: readonly PreviewTrackRecord[]
): Map<string, PreviewTrack> {
  return timeAppWork(DECODE_PREVIEW_TRACKS, () => {
    const tracks = new Map<string, PreviewTrack>();
    for (const track of rawTracks) {
      const points = decodeCoords(track.encodedCoords);
      if (points.length > 0) {
        tracks.set(track.activityId, { activityId: track.activityId, points });
      }
    }
    return tracks;
  });
}

function retainUnchangedPreviewTracks(
  previous: Map<string, PreviewTrack> | undefined,
  next: Map<string, PreviewTrack>
): Map<string, PreviewTrack> {
  if (!previous) return next;
  for (const [id, track] of next) {
    const prior = previous.get(id);
    if (!prior || prior.points.length !== track.points.length) continue;
    const unchanged = track.points.every(
      (point, index) =>
        point.latitude === prior.points[index]?.latitude &&
        point.longitude === prior.points[index]?.longitude &&
        point.elevation === prior.points[index]?.elevation
    );
    if (unchanged) next.set(id, prior);
  }
  return next;
}

/**
 * Fetch startup data from the engine using current timestamps, on an engine
 * thread. Returns null when the engine is absent or the read fails, which the
 * caller reads as "keep what is already on screen".
 */
async function fetchStartupData(previewActivityIds: string[]): Promise<StartupResult | null> {
  try {
    const params = buildInsightsParams();
    const result = await fitness.getStartupData(params, previewActivityIds);
    if (!result) return null;

    return {
      summaryCardData: result.summaryCard,
      previewTracks: buildPreviewTracks(result.previewTracks ?? []),
      // `null` rather than undefined when the athlete has no wellness: the
      // card reads the difference as "the bundle answered" against "there is
      // no bundle, read it yourself".
      sparklines: result.sparklines ?? null,
      remoteSearch: result.remoteSearch,
      feedCardBlocks: result.feedCardBlocks,
      newBestEffortsDays: result.newBestEffortsDays,
    };
  } catch {
    // empty-on-error: null is "keep what is already on screen", so a failed refresh leaves
    // the last bundle drawn rather than replacing it with an empty one.
    return null;
  }
}

/** Whether the bundle was read with at least one activity stored. */
function bundleHoldsActivities(result: StartupResult): boolean {
  return (result.summaryCardData?.currentWeek?.count ?? 0) > 0 || result.previewTracks.size > 0;
}

/** Whether the engine says a sync is running right now. */
function syncInFlight(): boolean {
  try {
    return sync.getSyncStatus()?.state === SyncState.Syncing;
  } catch {
    return false;
  }
}

/**
 * Counters that advance when the engine says a sync reached a terminal state,
 * and when it says it stored wellness. Neither channel's value means anything,
 * only that it moved.
 *
 * Subscribing does not need an open database, since the subscription is a
 * listener map, but it does need a handle. A handle that arrives after this
 * screen mounts, or one a clear replaces, subscribes again, or the card never
 * hears the sync it is waiting on.
 */
function useEngineSignals(): { settled: number; wellnessStored: number; bestsJudged: number } {
  const [settled, setSettled] = useState(0);
  const [wellnessStored, setWellnessStored] = useState(0);
  const [bestsJudged, setBestsJudged] = useState(0);
  const ready = useEngineReady();

  useEffect(() => {
    const engine = getEngine();
    if (!ready || !engine) return undefined;
    const offSettled = engine.subscribe('syncSettled', () => setSettled((n) => n + 1));
    const offBody = engine.subscribe(BODY_STORED_CHANNEL, (payload) => {
      const kind = payloadKind(payload);
      if (kind === 'wellness') setWellnessStored((n) => n + 1);
      // The sync judges the best efforts once it has stored the curves, which can come after
      // the one read the sync spends, so the trophy's state is read again when it is judged.
      else if (kind === 'best_efforts_seen') setBestsJudged((n) => n + 1);
    });
    return () => {
      offSettled?.();
      offBody?.();
    };
  }, [ready]);

  return { settled, wellnessStored, bestsJudged };
}

/**
 * One FFI call for the two things the feed paints: the summary card and the
 * GPS preview tracks for the first visible cards.
 *
 * The read runs on an engine thread from an effect, never during render, so the
 * feed paints while the engine answers and the JS thread stays free.
 *
 * A sync announces `activities` once per page it lands, and each announcement
 * used to cost a whole bundle: 70 to 85 ms on the JS thread under the engine
 * write lock, five times in the first four and a half seconds of a launch. So
 * while a sync is in flight the bundle is read once, the rest are held, and the
 * sync settling spends the one read that covers all of them. Outside a sync
 * every announcement reads, because then there is nothing else to wait for.
 */
export function useStartupData(previewActivityIds: string[]): {
  data: StartupResult | null;
  /** Whether a read failed and none has answered yet. */
  failed: boolean;
  refresh: () => void;
} {
  const trigger = useEngineSubscription(['activities', 'sections']);
  // Wellness is written once per sync rather than once per page, so it is not
  // the herd the hold below exists to stop, and it is the number the card's
  // hero reads. Held until the settle, a first sync left the card on the zeros
  // of the read that ran before wellness landed.
  const { settled, wellnessStored, bestsJudged } = useEngineSignals();
  // A visit to Best efforts clears the new state the card's trophy shows.
  const bestEffortsVisits = useBestEffortsVisits((s) => s.count);
  const opened = useEngineOpenCount();
  const idsKey = previewActivityIds.join(',');

  // Read inside the deferred task so a changed list does not re-key the effect
  // twice for the same value.
  const idsRef = useRef(previewActivityIds);
  idsRef.current = previewActivityIds;

  // Whether this sync has already been read for, and whether anything was held
  // back while it ran. Refs, because neither may re-render on its own.
  const readThisSync = useRef(false);
  const held = useRef(false);
  // The settle effect runs once on mount before any sync has settled, and its
  // reset would spend a second read on the announcement that follows.
  const settleSeen = useRef(false);

  // Whether any read has answered. Until one has, the card is blank, and a
  // settle with nothing held back still has something to report.
  const answered = useRef(false);

  const [data, setData] = useState<StartupResult | null>(null);
  const [failed, setFailed] = useState(false);
  const publish = useCallback((next: StartupResult) => {
    answered.current = true;
    setFailed(false);
    setData((previous) => ({
      ...next,
      previewTracks: retainUnchangedPreviewTracks(previous?.previewTracks, next.previewTracks),
    }));
  }, []);

  // The one read of the bundle in flight. Every cause below asks for it. The read runs on an
  // engine thread, so it starts at once rather than waiting for an idle frame. A cause that
  // arrives while it runs asks for one more after it, since the answer in flight may predate
  // the cause. A sync's one read is spent by whichever ask came from inside the sync.
  const queued = useRef(false);
  const reading = useRef(false);
  const readAgain = useRef(false);
  const spendsSyncRead = useRef(false);
  const alive = useRef(true);
  const readSoon = useCallback(
    (inSync = false) => {
      if (inSync) spendsSyncRead.current = true;
      if (queued.current) return;
      if (reading.current) {
        readAgain.current = true;
        return;
      }
      queued.current = true;
      // One microtask lets the asks of the same tick ride on this read, which takes the latest
      // ids and engine state when it starts.
      void Promise.resolve().then(async () => {
        queued.current = false;
        reading.current = true;
        do {
          readAgain.current = false;
          const spends = spendsSyncRead.current;
          spendsSyncRead.current = false;
          const next = await fetchStartupData(idsRef.current);
          if (!alive.current) break;
          if (!next) {
            if (!answered.current) setFailed(true);
            continue;
          }
          publish(next);
          // The sync's one read is spent on a bundle that saw the library. The
          // profile and wellness land before any activity, so a read ahead of the
          // first stored rows saw nothing, and holding the rows behind it left the
          // card's week and the previews on that until the settle.
          if (spends && bundleHoldsActivities(next)) readThisSync.current = true;
        } while (readAgain.current);
        reading.current = false;
      });
    },
    [publish]
  );

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useForeground(() => {
    readSoon();
  });

  useEffect(() => {
    const inFlight = syncInFlight();
    if (inFlight) {
      if (readThisSync.current) {
        held.current = true;
        return;
      }
    } else {
      readThisSync.current = false;
    }
    readSoon(inFlight);
  }, [trigger, idsKey, readSoon]);

  useEffect(() => {
    if (!settleSeen.current) {
      settleSeen.current = true;
      return;
    }
    readThisSync.current = false;
    // A settle with nothing held back has nothing new to report when the last
    // read already saw whatever the sync landed. When no read has answered,
    // because the engine was not open or a read failed, the card is blank.
    if (!held.current && answered.current) return;
    held.current = false;
    readSoon();
  }, [settled, readSoon]);

  // The first run is the mount, where the read above has already been scheduled.
  const wellnessSeen = useRef(false);
  useEffect(() => {
    if (!wellnessSeen.current) {
      wellnessSeen.current = true;
      return;
    }
    readSoon();
  }, [wellnessStored, readSoon]);

  const openSeen = useRef(false);
  useEffect(() => {
    if (!openSeen.current) {
      openSeen.current = true;
      return;
    }
    readSoon();
  }, [opened, readSoon]);

  const bestsSeen = useRef(false);
  useEffect(() => {
    if (!bestsSeen.current) {
      bestsSeen.current = true;
      return;
    }
    readSoon();
  }, [bestsJudged, bestEffortsVisits, readSoon]);

  // A pull to refresh reads queries the card is not painted from, so without
  // this the card and the Fitness screen can disagree for as long as the feed
  // is open.
  const refresh = useCallback(() => {
    readSoon();
  }, [readSoon]);

  return { data, failed, refresh };
}
