import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { getEngine } from '@/shared/native/engine';
import { attemptEngineRead } from '@/shared/native/engineError';
import { BODY_STORED_CHANNEL, payloadKind } from '@/shared/native/engineChannels';
import { useEngineRead } from '@/shared/native/useEngineSubscription';
import {
  activities,
  decodeCoords,
  FfiActivityChangeState,
  FfiPoolSwimState,
  type FitSource,
  type ReplacedClimb,
  type ActivityHighlightsBundle,
  type ActivityLedgerChange,
  type ActivityRouteChange,
  type FfiActivityBest,
  type ActivityFitnessImpact,
  type ActivityFitnessStep,
  type NotificationClaim,
  type ActivitySummary,
  type FfiExerciseGroup,
  type RouteGroup,
  type HrZoneBand,
  type PowerZoneBand,
  type FfiLayoutBlock,
  type FfiMaxHrSource,
  type FfiPoolSwim,
  type FfiActivitySyncFailure,
  type FfiActivityPreview as ActivityPagePreview,
  type FfiActivityHeldBack,
  type FfiActivityWeather,
  type FfiSourceKind,
  type FfiPlacesSummary,
  type FfiStepRow,
  type FfiActivityPlanEntry,
  type FfiPlanStay,
  type FfiStubVerdict,
  type FfiActivityEdits,
  type FfiLiftPairing,
  type FfiWatchQuestion,
  type FfiTerrainPose,
  type Section as NativeSection,
  type SectionEncounter,
  type SectionWithPolyline,
} from 'veloqrs';
import { requestFitFile } from '@/shared/native/requestFitFile';
import type { LatLng } from '@/shared/geo/polyline';

/** The engine's answer on whether detection has changed a section of the activity. */
function changeStateOf(state: FfiActivityChangeState): 'pending' | 'unchanged' | 'changed' {
  if (state === FfiActivityChangeState.Changed) return 'changed';
  return state === FfiActivityChangeState.Unchanged ? 'unchanged' : 'pending';
}

/**
 * Everything the activity detail screen paints with, from one engine call.
 *
 * The screen used to make nine reads plus one trace extraction per matched
 * section. The individual hooks still exist for their other callers and take
 * these fields as pre-computed input instead of querying again.
 */
export interface ActivityDetailBundle {
  exerciseGroups: FfiExerciseGroup[];
  /** The volume record a strength session set, in the words of its push; null when it set none */
  strengthRecord: string | null;
  /** Whether this lift the phone recorded is paired with a recording from elsewhere; null for any other activity */
  liftPairing: FfiLiftPairing | null;
  /** The sets a watch's file holds past the phone's, until the athlete answers; null when none */
  watchQuestion: FfiWatchQuestion | null;
  /** Activities held by the engine, for the cached-days calculation */
  activityCount: number;
  /** Whether the engine holds this activity's track, which the map then draws by URL */
  hasGpsTrack: boolean;
  /** Whether a regional orthophoto covers the activity's ground; undefined when the engine has no verdict */
  imagerySharp?: boolean | undefined;
  /** The 3D angle the engine stored for the activity, which its feed card is drawn at; null when none is */
  terrainPose: FfiTerrainPose | null;
  /** The angle chosen for a tall window with the side panel, null until it is chosen. */
  terrainPosePanel: FfiTerrainPose | null;
  hasSamples: boolean;
  /** The track has no stored times, so the FIT export waits for them to download. */
  trackWithoutTimes: boolean;
  /** Where the FIT file comes from, null when the export hands out none. */
  fitSource: FitSource | null;
  /** The source the kept original came from, null unless the FIT file is the kept original. */
  fitKeptFrom: FfiSourceKind | null;
  /** Sections held by the engine */
  sectionCount: number;
  /** Route groups above the requested minimum, most attempts first */
  routeGroups: RouteGroup[];
  /** The route's representative signature, encoded; empty for an activity in no route */
  representativeSignature: ArrayBuffer;
  /** Route group total before the minimum-activity filter */
  /** Visible sections this activity traverses, in the light record */
  matchedSections: SectionWithPolyline[];
  /** Every visible custom section, matched or not */
  customSections: NativeSection[];
  /** One entry per (section, direction) this activity encountered */
  encounters: SectionEncounter[];
  /** Section indicators and route highlights for this activity */
  highlights: ActivityHighlightsBundle;
  /** Cards on the Sections tab, one per section in `encounters`. */
  sectionCardCount: number;
  /** This activity's portion of each section, keyed by section ID */
  sectionTraces: Record<string, LatLng[]>;
  /** Sections where this activity holds the record */
  prSectionIds: Set<string>;
  /** What a map sheet previews of this page: its record sections and times, from the engine */
  preview: ActivityPagePreview;
  /** The max HR the stat card and the zones chart divide by, resolved by the engine */
  maxHR: number;
  /** Where `maxHR` came from, so the engine's default is never shown as the athlete's own */
  maxHrSource: FfiMaxHrSource;
  /** The zone bands and the time in each, from the engine; empty with no heart rate time */
  hrZones: HrZoneBand[];
  /** The power zone bands in watts and the time in each, from the engine; empty with no power zone time */
  powerZones: PowerZoneBand[];
  /** Seconds across `hrZones` and across `powerZones`, totalled by the engine */
  hrZoneSeconds: number;
  powerZoneSeconds: number;
  /** This activity's contribution against a rest day, when it has training load. */
  fitnessImpact?: ActivityFitnessImpact | undefined;
  /** The eFTP step this ride caused, the figures the push states. */
  fitnessStep?: ActivityFitnessStep | undefined;
  /** What the notification this activity produced claimed; absent when none reached the tray. */
  notificationClaim?: NotificationClaim | undefined;
  /** The speed, times and cadence stored with the activity, read without its streams */
  summary: ActivitySummary;
  /** Section changes whose ledger rows name this activity, newest first */
  ledgerChanges: ActivityLedgerChange[];
  /** Route changes whose history rows name this activity, newest first */
  routeChanges: ActivityRouteChange[];
  /** The one year and all time bests this activity holds or held, all time first */
  bestEfforts: FfiActivityBest[];
  /** Whether detection has changed a section of this activity; pending until it has looked */
  changeState: 'pending' | 'unchanged' | 'changed';
  /** The sections a change names, each once */
  changedSectionCount: number;
  /** The intervals.icu id a web link may name; null when intervals.icu holds no page for it */
  intervalsId: string | null;
  /** A pool swim's lengths, rests, SWOLF and per-stroke totals; null for every sport but a pool swim */
  poolSwim: FfiPoolSwim | null;
  /** The fault the last sync met readying this activity; null when its last readying was clean */
  syncFailure: FfiActivitySyncFailure | null;
  /** Set when intervals.icu holds this activity but does not serve it to apps; null for a served one */
  heldBack: FfiActivityHeldBack | null;
  /** The engine's verdict on the stub, with the Garmin key judged; NotStub for a served one */
  stub: FfiStubVerdict;
  /** Whether the stored track failed its check and nothing holds it again */
  lostTrack: boolean;
  /** The kinds of the stored series that failed their check and nothing holds again */
  lostSeries: string[];
  /** Whether the kept original failed its check; the rows are intact and the FIT export builds from them */
  originalUnreadable: boolean;
  /** Where the ride's data was filled from; null only before the read answers */
  provenance: FfiSourceKind | null;
  /** The "Where it is" row's line: the places that hold the ride, or the one needing attention */
  placesSummary: FfiPlacesSummary;
  /** Whether intervals.icu has served a body for the ride */
  serverFigures: boolean;
  /** The bounds of the stored weather series; null when the store holds none */
  weather: FfiActivityWeather | null;
  /** Whether the athlete hid this activity from the heatmap; it stays everywhere else */
  heatmapHidden: boolean;
  /** Set when the climb shown is the one the device recorded in place of the figure sent */
  replacedClimb: ReplacedClimb | null;
  /** The name, sport, description and effort the athlete set, and the source's for each */
  edits: FfiActivityEdits;
  /** The labels the athlete put on the activity, as the library spells them, in the order added */
  labels: string[];
  /** Each step of the plan the recording followed, planned beside done; empty with no step log */
  planSteps: FfiStepRow[];
  /** The held plan entry the activity answers; null when it answers none */
  planEntry: FfiActivityPlanEntry | null;
  /** Why the activity's pairing stays in Veloq; null while the exchange is off or nothing stays */
  planStay: FfiPlanStay | null;
  /** The screen's cards and chart lanes in the athlete's order, hidden ones included */
  blocks: FfiLayoutBlock[];
}

/** Route groups on the detail screen need at least this many attempts. */
const MIN_ROUTE_ACTIVITIES = 1;

function buildTraces(
  traces: readonly { sectionId: string; encodedCoords: ArrayBuffer }[]
): Record<string, LatLng[]> {
  const byId: Record<string, LatLng[]> = {};
  for (const trace of traces) {
    const coords = decodeCoords(trace.encodedCoords).filter(
      (p) => !isNaN(p.latitude) && !isNaN(p.longitude)
    );
    if (coords.length > 0) {
      byId[trace.sectionId] = coords;
    }
  }
  return byId;
}

/** A bundle read: the bundle, or the error the engine threw instead of one. */
interface DetailRead {
  data: ActivityDetailBundle | null;
  error: unknown;
}

const NOTHING_READ: DetailRead = { data: null, error: undefined };

/**
 * Fetch the bundle for one activity. Shared by the synchronous first paint
 * and the manual refresh so both run the same pipeline.
 */
function fetchActivityDetailData(activityId: string): DetailRead {
  if (!activityId) return NOTHING_READ;

  const attempt = attemptEngineRead(() =>
    activities.getActivityDetailData(activityId, MIN_ROUTE_ACTIVITIES)
  );
  if (!attempt.ok) return { data: null, error: attempt.error };
  const result = attempt.value;
  if (!result) return NOTHING_READ;

  return {
    data: {
      exerciseGroups: result.exerciseGroups,
      strengthRecord: result.strengthRecord ?? null,
      liftPairing: result.liftPairing ?? null,
      watchQuestion: result.watchQuestion ?? null,
      activityCount: result.activityCount,
      hasGpsTrack: result.hasGpsTrack,
      imagerySharp: result.imagerySharp,
      terrainPose: result.terrainPose ?? null,
      terrainPosePanel: result.terrainPosePanel ?? null,
      hasSamples: result.hasSamples,
      trackWithoutTimes: result.trackWithoutTimes,
      fitSource: result.fitSource ?? null,
      fitKeptFrom: result.fitKeptFrom ?? null,
      sectionCount: result.sectionCount,
      routeGroups: result.routeGroups,
      representativeSignature: result.representativeSignature,
      matchedSections: result.matchedSections,
      customSections: result.customSections,
      encounters: result.encounters,
      highlights: {
        indicators: result.highlights.indicators,
        routeHighlights: result.highlights.routeHighlights,
        newGround: result.highlights.newGround,
        strengthCards: result.highlights.strengthCards,
        sectionCounts: result.highlights.sectionCounts,
      },
      sectionCardCount: result.sectionCardCount,
      sectionTraces: buildTraces(result.sectionTraces),
      prSectionIds: new Set(result.prSectionIds),
      preview: result.preview,
      maxHR: result.maxHr,
      maxHrSource: result.maxHrSource,
      hrZones: result.hrZones,
      powerZones: result.powerZones,
      hrZoneSeconds: result.hrZoneSeconds,
      powerZoneSeconds: result.powerZoneSeconds,
      fitnessImpact: result.fitnessImpact,
      fitnessStep: result.fitnessStep,
      notificationClaim: result.notificationClaim,
      summary: result.summary,
      ledgerChanges: result.ledgerChanges,
      routeChanges: result.routeChanges,
      bestEfforts: result.bestEfforts,
      changeState: changeStateOf(result.changeState),
      changedSectionCount: result.changedSectionCount,
      intervalsId: result.intervalsId ?? null,
      poolSwim: result.poolSwim ?? null,
      syncFailure: result.syncFailure ?? null,
      heldBack: result.heldBack ?? null,
      stub: result.stub,
      lostTrack: result.lostTrack,
      lostSeries: result.lostSeries,
      originalUnreadable: result.originalUnreadable,
      provenance: result.provenance ?? null,
      placesSummary: result.placesSummary,
      serverFigures: result.serverFigures,
      weather: result.weather ?? null,
      heatmapHidden: result.heatmapHidden,
      replacedClimb: result.replacedClimb ?? null,
      edits: result.edits,
      labels: result.labels,
      planSteps: result.planSteps,
      planEntry: result.planEntry ?? null,
      planStay: result.planStay ?? null,
      blocks: result.blocks,
    },
    error: undefined,
  };
}

/** Channels that make a bundle read before navigation out of date. */
const PREFETCH_EVENTS = ['activities', 'groups', 'sections'] as const;

let prefetched: { activityId: string; bundle: ActivityDetailBundle } | null = null;
let releasePrefetch: (() => void) | null = null;

function dropPrefetch(): void {
  prefetched = null;
  releasePrefetch?.();
  releasePrefetch = null;
}

/**
 * Read the bundle when the athlete opens an activity, before the push
 * animation starts, so the detail screen has it on its first render. The
 * transition then covers the read instead of following it.
 *
 * The bundle is held until the screen takes it or the engine reports a change
 * on one of the channels it was built from, so a press that never lands
 * cannot paint a stale screen later.
 */
export function prefetchActivityDetailData(activityId: string): void {
  dropPrefetch();
  const { data: bundle } = fetchActivityDetailData(activityId);
  if (!bundle) return;

  prefetched = { activityId, bundle };
  const engine = getEngine();
  if (!engine) return;
  const unsubscribes = PREFETCH_EVENTS.map((event) => engine.subscribe(event, dropPrefetch));
  unsubscribes.push(
    engine.subscribe(BODY_STORED_CHANNEL, (payload) => {
      if (isDetailBodyFor(payload, activityId)) dropPrefetch();
    }),
    engine.subscribe('timeStreamsStored', (payload) => {
      if (isTimeStreamFor(payload, activityId)) dropPrefetch();
    }),
    engine.subscribe('fitParsed', (payload) => {
      if (isFitParsedFor(payload, activityId)) dropPrefetch();
    })
  );
  releasePrefetch = () => unsubscribes.forEach((unsubscribe) => unsubscribe());
}

/**
 * Whether an announcement is a body landing that the bundle is built from for
 * this activity. The detail body carries fields the lighter list body lacks,
 * the activity's own heart rate zones among them, and the stream body carries
 * the heart rate and time series the saved zone times are computed from. Both
 * announce on `bodyStored` rather than `activities`.
 */
function isDetailBodyFor(payload: unknown, activityId: string): boolean {
  const kind = payloadKind(payload);
  if (kind !== 'activity_detail' && kind !== 'streams') return false;
  return (payload as { activityId?: unknown }).activityId === activityId;
}

/** Whether a `timeStreamsStored` announcement names this activity. */
function isTimeStreamFor(payload: unknown, activityId: string): boolean {
  if (!payload || typeof payload !== 'object') return false;
  const { activityIds } = payload as { activityIds?: unknown };
  return Array.isArray(activityIds) && activityIds.includes(activityId);
}

/** Whether a `fitParsed` announcement names this activity. */
function isFitParsedFor(payload: unknown, activityId: string): boolean {
  if (!payload || typeof payload !== 'object') return false;
  return (payload as { activityId?: unknown }).activityId === activityId;
}

const pendingLandings = new Map<string, Set<(read: DetailRead) => void>>();

/**
 * Read the bundle once for every landing announced in this turn, and hand the one answer
 * to each mounted copy that asked. A body, a clock and a file landing together cost one
 * read, and the last landing is always inside it because the read runs after them all.
 */
function readAfterLandings(activityId: string, deliver: (read: DetailRead) => void): void {
  const waiting = pendingLandings.get(activityId);
  if (waiting) {
    waiting.add(deliver);
    return;
  }
  const copies = new Set([deliver]);
  pendingLandings.set(activityId, copies);
  queueMicrotask(() => {
    pendingLandings.delete(activityId);
    const result = fetchActivityDetailData(activityId);
    copies.forEach((copy) => copy(result));
  });
}

function takePrefetched(activityId: string): ActivityDetailBundle | null {
  if (prefetched?.activityId !== activityId) return null;
  const { bundle } = prefetched;
  dropPrefetch();
  return bundle;
}

/**
 * Single engine call covering the activity detail screen's route match,
 * section matches, encounters, highlights, overlays and engine counts.
 *
 * The first render takes what `prefetchActivityDetailData` left, and reads for
 * itself when there is none. Pass `enabled: false` to skip the call entirely.
 */
export function useActivityDetailData(
  activityId: string | undefined,
  enabled = true
): { data: ActivityDetailBundle | null; error: unknown; refresh: () => void } {
  // The reader is the re-read key: its identity moves when one of these
  // channels fires, and the memo below reads it rather than listing a counter
  // it never touches.
  const readEngine = useEngineRead(['activities', 'groups', 'sections']);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const initial = useMemo((): DetailRead => {
    if (!enabled || !activityId) return NOTHING_READ;
    const prefetchedBundle = takePrefetched(activityId);
    if (prefetchedBundle) return { data: prefetchedBundle, error: undefined };
    return readEngine(() => fetchActivityDetailData(activityId)) ?? NOTHING_READ;
  }, [activityId, enabled, readEngine]);

  // `refresh()` re-reads the bundle out of band, so the state holds its result
  // until the memo above reads a newer one. Retiring it while rendering rather
  // than in an effect drops a render pass and, with it, the frame that showed
  // the superseded bundle. A failed read keeps the bundle already held and
  // carries the error beside it.
  const [read, setRead] = useState<DetailRead>(initial);
  const [readFor, setReadFor] = useState(initial);
  if (initial !== readFor) {
    setReadFor(initial);
    if (initial.data || initial.error !== undefined) {
      setRead((held) => ({ data: initial.data ?? held.data, error: initial.error }));
    }
  }

  const apply = useCallback((result: DetailRead) => {
    if (!isMountedRef.current) return;
    if (result.data) {
      setRead(result);
    } else if (result.error !== undefined) {
      setRead((held) => ({ data: held.data, error: result.error }));
    }
  }, []);

  const refresh = useCallback(() => {
    if (!isMountedRef.current || !activityId) return;
    apply(fetchActivityDetailData(activityId));
  }, [activityId, apply]);

  const refreshOnLanding = useCallback(() => {
    if (!isMountedRef.current || !activityId) return;
    readAfterLandings(activityId, apply);
  }, [activityId, apply]);

  // The detail body, the streams and a pool swim's lengths can land after the
  // screen opens.
  useEffect(() => {
    const engine = enabled && activityId ? getEngine() : null;
    if (!engine || !activityId) return undefined;
    const offBody = engine.subscribe(BODY_STORED_CHANNEL, (payload) => {
      if (isDetailBodyFor(payload, activityId)) refreshOnLanding();
    });
    const offTime = engine.subscribe('timeStreamsStored', (payload) => {
      if (isTimeStreamFor(payload, activityId)) refreshOnLanding();
    });
    const offFit = engine.subscribe('fitParsed', (payload) => {
      if (isFitParsedFor(payload, activityId)) refreshOnLanding();
    });
    return () => {
      offBody();
      offTime();
      offFit();
    };
  }, [activityId, enabled, refreshOnLanding]);

  const data = read.data ?? initial.data;

  // A pool swim opened before the background download reached it asks for its
  // file once; the parse announces `fitParsed`, which re-reads above.
  const askedFitFor = useRef<string | null>(null);
  const fitOwed = data?.poolSwim?.state === FfiPoolSwimState.Owed;
  useEffect(() => {
    if (!fitOwed || !activityId || askedFitFor.current === activityId) return;
    askedFitFor.current = activityId;
    requestFitFile(activityId);
  }, [activityId, fitOwed]);

  return { data, error: read.error, refresh };
}
