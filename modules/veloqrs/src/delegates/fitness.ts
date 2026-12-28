/**
 * Fitness delegates.
 *
 * Wraps training load, period stats, FTP/pace trends, zone distributions,
 * activity heatmaps, and pattern detection. Covers aggregate queries used
 * across the Summary card, Insights tab, and Fitness screen.
 */

import type {
  FfiActivityBody,
  FfiActivityIntervals,
  FfiBestEffortsData,
  FfiDayLoad,
  FfiFitnessScreenData,
  FfiFitnessScreenWindows,
  FfiFtpTrend,
  FfiGarminFigures,
  FfiHealthPlatformReadings,
  FfiHealthPlatformStored,
  FfiInsightsData,
  FfiInsightsParams,
  FfiOpenPastEntries,
  FfiPaceText,
  FfiPaceTrend,
  FfiPeriodStats,
  FfiPlanLibraryChange,
  FfiPlanLibraryEntry,
  FfiWorkoutFileRead,
  FfiPlanAnchor,
  FfiPlanTemplate,
  FfiPlanTemplateSummary,
  FfiPlanTemplateView,
  FfiPlanUse,
  FfiPlannedEvent,
  FfiPlanWorkout,
  FfiPairCandidates,
  FfiPlanOwner,
  FfiPlanRace,
  FfiPlanReminderDay,
  FfiPlanShareFormat,
  FfiPlanShareResult,
  FfiStartableEntry,
  FfiPlanWeek,
  FfiPlanWeeks,
  FfiPlotScale,
  FfiSourceKind,
  FfiStepsFitFile,
  FfiStartupData,
  FfiSummaryCardData,
  FfiSummaryComparison,
  FfiEntryExchangeAnswer,
  FfiExchangeOffer,
  FfiExchangeTurnOn,
  FfiPlanExchange,
  FfiUnlinkedReceived,
  FfiWeekPlanChange,
  FfiWeekPlanCommand,
  FfiWeekPlanFill,
  FfiWeekPlanFillWeek,
  FfiWeekPlanLine,
  FfiWeekPlanRelocation,
  FfiWeekPlanRepeatPreview,
  FfiWeekPlanScreen,
  FfiWeekPlanSource,
  FfiWeekPlanStep,
  FfiWellnessRow,
  FfiWellnessSummary,
  FfiWidgetContext,
  FfiZoneDistribution,
} from '../generated/veloqrs';
import { RangeCoverage } from '../generated/veloqrs';
import type { DelegateHost } from './host';
import { present } from './optional';

// Pre-initialisation defaults (typed to match UniFFI-generated types)
const EMPTY_PERIOD_STATS: FfiPeriodStats = {
  count: 0,
  totalDuration: 0,
  totalDistance: 0,
  totalTss: 0,
  loadlessCount: 0,
};

const EMPTY_FTP_TREND: FfiFtpTrend = {
  lookbackDays: 0,
  sampleCount: 0,
  history: [],
  historyDays: [],
  changes: [],
  latestComputed: false,
  previousComputed: false,
};

const EMPTY_PACE_TREND: FfiPaceTrend = { sampleCount: 0, history: [] };

/** No library yet: every number zero or absent, and no arrow to draw. */
const EMPTY_WELLNESS_SUMMARY: FfiWellnessSummary = { fitness: 0, form: 0 };

export function getSummaryCardData(host: DelegateHost, nowWallSeconds: number): FfiSummaryCardData {
  if (!host.ready) {
    return {
      wellness: EMPTY_WELLNESS_SUMMARY,
      currentWeek: EMPTY_PERIOD_STATS,
      prevWeek: EMPTY_PERIOD_STATS,
      ftpTrend: EMPTY_FTP_TREND,
      runPaceTrend: EMPTY_PACE_TREND,
      swimPaceTrend: EMPTY_PACE_TREND,
    };
  }
  return host.timed('getSummaryCardData', () =>
    host.engine.fitness().getSummaryCardData(nowWallSeconds)
  );
}

export function getInsightsData(
  host: DelegateHost,
  params: FfiInsightsParams
): FfiInsightsData | undefined {
  if (!host.ready) return undefined;
  return host.timed('getInsightsData', () => host.engine.fitness().getInsightsData(params));
}

export async function getStartupData(
  host: DelegateHost,
  params: FfiInsightsParams,
  previewActivityIds: string[]
): Promise<FfiStartupData | undefined> {
  if (!host.ready) return undefined;
  return host.timedAsync('getStartupData', () =>
    host.engine.fitness().getStartupData(params, previewActivityIds)
  );
}

/** Store what the insights list decides now for the full log; true when it changed. */
export async function recordInsightOutcomes(
  host: DelegateHost,
  params: FfiInsightsParams
): Promise<boolean> {
  if (!host.ready) return false;
  return host.timedAsync('recordInsightOutcomes', () =>
    host.engine.fitness().recordInsightOutcomes(params)
  );
}

/** Zone time over the chosen sport families, none meaning every sport, and per `day` or `week` when `bucket` names one. */
export function getZoneDistribution(
  host: DelegateHost,
  families: string[],
  zoneType: string,
  startTs: number,
  endTs: number,
  bucket: string
): FfiZoneDistribution {
  if (!host.ready) return { seconds: [], shares: [], names: [], series: [] };
  return host.timed('getZoneDistribution', () =>
    host.engine.fitness().getZoneDistribution(families, zoneType, startTs, endTs, bucket)
  );
}

/**
 * Everything the fitness tab paints with that stays fixed while it is
 * mounted: the eFTP trend over the chart's three months with the activities
 * that moved it, the last stored running and swimming critical speeds, and
 * the sport the latest activities are mostly in, with the decoupling ride of
 * each of `spanDays` and the activities of the longest; and over `windows`
 * the heatmap days, the monthly rows, the year and month to date against the
 * same spans of last year, and the weekly card's every range against the
 * same elapsed span before it. Stale when `activities` fires.
 */
export function getFitnessScreenData(
  host: DelegateHost,
  spanDays: number[],
  windows: FfiFitnessScreenWindows
): FfiFitnessScreenData {
  if (!host.ready) {
    const now = { startTs: windows.nowWallSeconds, endTs: windows.nowWallSeconds };
    const empty: FfiSummaryComparison = {
      current: now,
      previous: now,
      currentStats: EMPTY_PERIOD_STATS,
      previousStats: EMPTY_PERIOD_STATS,
      currentCoverage: RangeCoverage.NotFetched,
      previousCoverage: RangeCoverage.NotFetched,
    };
    return {
      servedRides: 0,
      blocks: [],
      ftpTrend: EMPTY_FTP_TREND,
      ftpTrendCoverage: RangeCoverage.NotFetched,
      thresholdPaces: [],
      sportMix: { rides: 0, runs: 0, swims: 0 },
      sportFamilies: [],
      sportHeld: [],
      // The engine never answers zero days, so zero says there is no read.
      fitnessDays: 0,
      fatigueDays: 0,
      decouplingSources: [],
      loadDots: [],
      volume: [],
      heatmap: [],
      calendarFirstDay: windows.heatmapFirstDay,
      calendarOlderOwed: 0,
      months: [],
      seasonYear: empty,
      seasonMonths: [],
      comparisons: {
        week: empty,
        month: empty,
        threeMonths: empty,
        sixMonths: empty,
      },
    };
  }
  return host.timed('getFitnessScreenData', () =>
    host.engine.fitness().getFitnessScreenData(spanDays, windows)
  );
}

/**
 * Recorded activity load per local day over a window, oldest first.
 *
 * A day with activities and no recorded load is `Unavailable` and one with only
 * some is `Partial`. Days with no activities are absent.
 */
export function getDailyActivityLoads(
  host: DelegateHost,
  startTs: number,
  endTs: number
): FfiDayLoad[] {
  if (!host.ready) return [];
  return host.timed('getDailyActivityLoads', () =>
    host.engine.fitness().getDailyActivityLoads(startTs, endTs)
  );
}

export interface WellnessRowInput {
  date: string;
  ctl?: number;
  atl?: number;
  rampRate?: number;
  hrv?: number;
  restingHr?: number;
  weight?: number;
  sleepSecs?: number;
  sleepScore?: number;
  soreness?: number;
  fatigue?: number;
  stress?: number;
  mood?: number;
  motivation?: number;
  /** The untyped intervals.icu body for this day, when the caller has it. */
  raw?: string;
}

/** One sport's contribution to a day's load, from the API's `sportInfo`. */
export interface SportLoad {
  sportGroup?: string;
  load?: number;
}

/** One stored wellness day: every field the screens render, and nothing else. */
export interface WellnessDay {
  date: string;
  ctl?: number;
  atl?: number;
  rampRate?: number;
  hrv?: number;
  restingHr?: number;
  weight?: number;
  sleepSecs?: number;
  sleepScore?: number;
  soreness?: number;
  fatigue?: number;
  stress?: number;
  mood?: number;
  motivation?: number;
  sportLoad: SportLoad[];
  /** The source each group of the day's figures came from. */
  loadSource?: FfiSourceKind;
  hrvSource?: FfiSourceKind;
  restingHrSource?: FfiSourceKind;
  weightSource?: FfiSourceKind;
  sleepSource?: FfiSourceKind;
  bodySource?: FfiSourceKind;
  /** What the day's HRV was measured by, absent when its source names none. */
  hrvMethod?: string;
  /** Whether the day's load is Veloq's own. */
  loadComputed?: boolean;
  steps?: number;
  stepsSource?: FfiSourceKind;
  vo2max?: number;
  vo2maxSource?: FfiSourceKind;
  bodyFat?: number;
  /** What Garmin measured of the day, apart from the how-you-felt `stress`. */
  garmin?: FfiGarminFigures;
  /**
   * `veloq` for a day Veloq folded from its own loads, `intervals+veloq` for a
   * served day that also holds Veloq's share of unserved rides, absent for a
   * served day.
   */
  source?: string;
}

/** The stored days of a window and whether the window was pulled at all. */
export interface WellnessDays {
  /** Oldest first. */
  days: WellnessDay[];
  coverage: RangeCoverage;
  /**
   * Beside `days`, one per day, absent where the day cannot be read in the
   * athlete's unit: form in that unit, the zone it falls in, and its printed
   * text, plus the absolute TSB as printed whatever the unit.
   */
  form: (number | undefined)[];
  formZone: (string | undefined)[];
  formText: (string | undefined)[];
  tsbText: (string | undefined)[];
  /** Beside `days`, each day's fitness and fatigue as printed, absent with the load. */
  fitnessText: (string | undefined)[];
  fatigueText: (string | undefined)[];
  /** Whether `form` is a share of fitness rather than absolute TSB. */
  formAsPercent: boolean;
  /** Where the form zones change in either unit, lowest first. */
  formZoneEdges: number[];
}

/** A window nothing is known about: the engine is not open, or answered nothing. */
const noWellnessDays = (): WellnessDays => ({
  days: [],
  coverage: RangeCoverage.NotFetched,
  form: [],
  formZone: [],
  formText: [],
  tsbText: [],
  fitnessText: [],
  fatigueText: [],
  formAsPercent: false,
  formZoneEdges: [],
});

export interface WellnessSparklines {
  fitness: number[];
  fatigue: number[];
  form: number[];
  /**
   * Beside `form`, one per day, each day against its own fitness: the zone it
   * falls in and its printed text in the athlete's unit, absent on a day with
   * no fitness under the percentage setting.
   */
  formZone: (string | undefined)[];
  formText: (string | undefined)[];
  hrv: number[];
  rhr: number[];
  /** Beside `hrv` and `rhr`: whether each day had a reading of its own. */
  hrvRead: boolean[];
  rhrRead: boolean[];
  /** Last plotted value minus the first; absent under two values. */
  fitnessDelta?: number | undefined;
  fatigueDelta?: number | undefined;
  formDelta?: number | undefined;
  hrvDelta?: number | undefined;
  rhrDelta?: number | undefined;
  /** Indices into `fitness` of the days fitness rose by more than one point. */
  fitnessRiseDays?: number[];
  /** Beside `fitness` and `fatigue`, to one decimal, for drawing the line. */
  fitnessLine?: number[];
  fatigueLine?: number[];
  /** The limits each measure's own plot draws between; absent with no series. */
  fitnessScale?: FfiPlotScale | undefined;
  fatigueScale?: FfiPlotScale | undefined;
  hrvScale?: FfiPlotScale | undefined;
}

export interface HrvTrendResult {
  label: string;
  avg: number;
  latest: number;
  dataPoints: number;
  sparkline: number[];
}

/**
 * Upsert wellness rows (from the intervals.icu /wellness API) into SQLite.
 * Idempotent on `date`. Call once per wellness fetch so sparkline + HRV
 * atomics stay fresh.
 */
export function upsertWellness(host: DelegateHost, rows: WellnessRowInput[]): void {
  if (rows.length === 0) return;
  host.write('upsertWellness', () =>
    host.engine.fitness().upsertWellness(rows.map(wellnessRowToFfi))
  );
}

/**
 * Compose one read of the health platform `source`'s vitals into days and store
 * them, on a worker thread. Rejects while the engine is not open or when the
 * write fails, so the reader moves neither its watermark nor its zones. The
 * types the read covered clear the platform's stored figure a covered day no
 * longer holds.
 * Resolves to the watermark and the zones to hold next, each absent where the
 * held one stays.
 */
export async function storeHealthPlatformReadings(
  host: DelegateHost,
  source: FfiSourceKind,
  readings: FfiHealthPlatformReadings
): Promise<FfiHealthPlatformStored> {
  if (!host.ready) throw new Error('engine not ready');
  return host.timedAsync('storeHealthPlatformReadings', () =>
    host.engine.fitness().storeHealthPlatformReadings(source, readings)
  );
}

function wellnessRowToFfi(r: WellnessRowInput): FfiWellnessRow {
  return present({
    date: r.date,
    ctl: r.ctl ?? undefined,
    atl: r.atl ?? undefined,
    rampRate: r.rampRate ?? undefined,
    hrv: r.hrv ?? undefined,
    restingHr: r.restingHr ?? undefined,
    weight: r.weight ?? undefined,
    sleepSecs: r.sleepSecs,
    sleepScore: r.sleepScore ?? undefined,
    soreness: r.soreness ?? undefined,
    fatigue: r.fatigue ?? undefined,
    stress: r.stress ?? undefined,
    mood: r.mood ?? undefined,
    motivation: r.motivation ?? undefined,
    raw: r.raw ?? undefined,
  });
}

/**
 * Stored wellness days over an inclusive date window, oldest first, with
 * whether the window was pulled at all.
 *
 * Typed, so nothing parses a body to draw a chart. A day synced before the
 * body column existed carries its columns and no per-sport breakdown. An
 * engine that is not open yet answers `NotFetched`: nothing is known about the
 * window, and `Empty` would be a claim.
 */
export function getWellnessDays(host: DelegateHost, oldest: string, newest: string): WellnessDays {
  if (!host.ready) return noWellnessDays();
  const window = host.timed('getWellnessDays', () =>
    host.engine.fitness().getWellnessDays(oldest, newest)
  );
  if (!window) return noWellnessDays();
  return { ...window, days: window.days.map((d) => present(d)) };
}

export function getWellnessSparklines(host: DelegateHost, days: number): WellnessSparklines | null {
  if (!host.ready) return null;
  return (
    host.timed('getWellnessSparklines', () => host.engine.fitness().getWellnessSparklines(days)) ??
    null
  );
}

/** An activity a curve point came from, as the body names it. */
export interface CurveActivityRow {
  id: string;
  name: string;
  distance: number;
  movingTime: number;
  trainingLoad: number;
  weight: number;
  startDateLocal: string;
  race: boolean;
}

/** A model the server finished fitting. */
export interface PowerModelRow {
  kind: string;
  criticalPower: number;
  wPrime: number;
  ftp: number;
  pMax?: number;
}

/** Fields every curve carries, whatever it measures. */
interface CurveRow {
  sport: string;
  activityIds?: string[];
  activities: Record<string, CurveActivityRow>;
  startDate?: string;
  endDate?: string;
  days?: number;
  /** Epoch milliseconds, so callers compare it against `Date.now()`. */
  fetchedAt: number;
  /** `intervals` for a body the server sent, `veloq` for one worked out on the phone. */
  source: string;
  /** How many points of a server body were worked out on the phone from rides the server does not serve. */
  localPoints: number;
}

/** A stored power curve, parsed by the engine. */
export interface PowerCurveRow extends CurveRow {
  secs: number[];
  watts: number[];
  wattsPerKg?: number[];
  wkgActivityIds?: string[];
  weight?: number;
  models: PowerModelRow[];
}

/** A stored pace curve, parsed by the engine. */
export interface PaceCurveRow extends CurveRow {
  distances: number[];
  times: number[];
  pace: number[];
  /** `pace` as the engine's text in both unit systems, one per point. */
  paceTexts: (FfiPaceText | undefined)[];
  criticalSpeed?: number;
  /** `criticalSpeed` as the engine's text in both unit systems. */
  criticalPace?: FfiPaceText;
  dPrime?: number;
  r2?: number;
}

/** The engine hands the activities over as a `Map`; the app reads an object. */
function activitiesOf(activities: Map<string, CurveActivityRow>): Record<string, CurveActivityRow> {
  return Object.fromEntries(activities);
}

/** The column is epoch seconds, which is what every other body table stores. */
const fetchedMs = (seconds: number): number => seconds * 1000;

/** A stored power curve, or null when it has never been fetched. */
export function getPowerCurve(
  host: DelegateHost,
  sport: string,
  days: number
): PowerCurveRow | null {
  if (!host.ready) return null;
  const row = host.timed('getPowerCurve', () => host.engine.fitness().getPowerCurve(sport, days));
  if (!row) return null;
  return {
    ...row,
    activities: activitiesOf(row.activities),
    fetchedAt: fetchedMs(row.fetchedAt),
  };
}

/** A stored pace curve, keyed by sport, window and the gap flag. */
export function getPaceCurve(
  host: DelegateHost,
  sport: string,
  days: number,
  gap: boolean
): PaceCurveRow | null {
  if (!host.ready) return null;
  const row = host.timed('getPaceCurve', () =>
    host.engine.fitness().getPaceCurve(sport, days, gap)
  );
  if (!row) return null;
  return {
    ...row,
    activities: activitiesOf(row.activities),
    fetchedAt: fetchedMs(row.fetchedAt),
  };
}

/**
 * Everything the Best Efforts screen paints with over the last `days` days, or
 * all time when `days` is 0. Null before the engine is ready.
 */
export function getBestEffortsData(host: DelegateHost, days: number): FfiBestEffortsData | null {
  if (!host.ready) return null;
  return host.timed('getBestEffortsData', () => host.engine.fitness().getBestEffortsData(days));
}

/**
 * Begin a visit to the Best Efforts page. The bests that are new since the last
 * visit are marked in the reads that follow, and the next visit finds none.
 */
export function beginBestEffortsVisit(host: DelegateHost): void {
  host.write('beginBestEffortsVisit', () => host.engine.fitness().beginBestEffortsVisit());
}

/**
 * Give the demo library a prior Best Efforts visit and judge it, so a demo
 * visit shows new bests. Call once the demo curves are stored.
 */
export function seedDemoBestEffortsSeen(host: DelegateHost): void {
  host.write('seedDemoBestEffortsSeen', () => host.engine.fitness().seedDemoBestEffortsSeen());
}

/** An activity's laps, or null if its body was never fetched or will not parse. */
export function getActivityIntervals(
  host: DelegateHost,
  activityId: string
): FfiActivityIntervals | null {
  if (!host.ready) return null;
  return (
    host.timed('getActivityIntervals', () =>
      host.engine.fitness().getActivityIntervals(activityId)
    ) ?? null
  );
}

/**
 * The calendar events over an inclusive window, oldest first, each workout's
 * steps already walked into plan lines and zoned step bar blocks.
 */
export function getPlannedEvents(
  host: DelegateHost,
  oldestTs: number,
  newestTs: number
): FfiPlannedEvent[] {
  if (!host.ready) return [];
  return (
    host.timed('getPlannedEvents', () =>
      host.engine.fitness().getPlannedEvents(oldestTs, newestTs)
    ) ?? []
  );
}

/**
 * The received sessions over an inclusive window that the athlete has not said are one of their
 * own entries, for the list to choose from.
 */
export function getUnlinkedReceived(
  host: DelegateHost,
  oldestTs: number,
  newestTs: number
): FfiUnlinkedReceived[] {
  if (!host.ready) return [];
  return (
    host.timed('getUnlinkedReceived', () =>
      host.engine.fitness().getUnlinkedReceived(oldestTs, newestTs)
    ) ?? []
  );
}

/**
 * The plan exchange as the Training plan page draws it. An engine that is not open answers an
 * exchange with no account, so the page draws no group.
 */
export function getPlanExchange(host: DelegateHost): FfiPlanExchange {
  const none: FfiPlanExchange = {
    hasAccount: false,
    on: false,
    leaving: false,
    toSend: 0,
    toRemove: 0,
    couldNotRemove: 0,
    alreadyThere: 0,
  };
  if (!host.ready) return none;
  return host.timed('getPlanExchange', () => host.engine.fitness().getPlanExchange()) ?? none;
}

/** What turning the plan exchange on would send, read against the athlete's `today`. */
export function getPlanExchangeOffer(host: DelegateHost, today: string): FfiExchangeOffer {
  const none: FfiExchangeOffer = {
    coming: [],
    past: [],
    changed: [],
    pairings: 0,
    alreadyThere: 0,
  };
  if (!host.ready) return none;
  return (
    host.timed('getPlanExchangeOffer', () => host.engine.fitness().getPlanExchangeOffer(today)) ??
    none
  );
}

/**
 * Turns the plan exchange on with what the athlete ticked, in one transaction. A refusal throws in
 * the engine's words and leaves it off.
 */
export function turnOnPlanExchange(host: DelegateHost, chosen: FfiExchangeTurnOn): void {
  if (!host.ready) throw new Error('engine not ready');
  host.timed('turnOnPlanExchange', () => host.engine.fitness().turnOnPlanExchange(chosen));
  host.notifyAll('settings', 'calendar');
}

/** Turns the plan exchange off, leaving what was sent there. */
export function turnOffPlanExchange(host: DelegateHost): void {
  if (!host.ready) throw new Error('engine not ready');
  host.timed('turnOffPlanExchange', () => host.engine.fitness().turnOffPlanExchange());
  host.notifyAll('settings', 'calendar');
}

/** Answers an own entry's line on its day sheet. A refusal throws in the engine's words. */
export function answerPlanEntry(
  host: DelegateHost,
  lineId: string,
  answer: FfiEntryExchangeAnswer
): void {
  if (!host.ready) throw new Error('engine not ready');
  host.timed('answerPlanEntry', () => host.engine.fitness().answerPlanEntry(lineId, answer));
  host.notify('calendar');
}

/**
 * Answers a received event's line on its day sheet: send the change made in Veloq, keep it over a
 * change made there, or use theirs. A refusal throws in the engine's words.
 */
export function answerPlanEvent(
  host: DelegateHost,
  eventId: string,
  answer: FfiEntryExchangeAnswer
): void {
  if (!host.ready) throw new Error('engine not ready');
  host.timed('answerPlanEvent', () => host.engine.fitness().answerPlanEvent(eventId, answer));
  host.notify('calendar');
}

/**
 * The athlete's own lines for the week holding `week`, any day of it, the lines on no day first.
 */
export function getWeekPlan(host: DelegateHost, week: string): FfiWeekPlanLine[] {
  if (!host.ready) return [];
  return host.timed('getWeekPlan', () => host.engine.fitness().getWeekPlan(week)) ?? [];
}

/**
 * The entries copied from the saved lift `savedId` that a change to it may still reach: coming from
 * `today` and unanswered, soonest first. An engine that is not open answers none.
 */
export function getPlanEntriesFromSaved(
  host: DelegateHost,
  savedId: string,
  today: string
): FfiWeekPlanLine[] {
  if (!host.ready) return [];
  return (
    host.timed('getPlanEntriesFromSaved', () =>
      host.engine.fitness().getPlanEntriesFromSaved(savedId, today)
    ) ?? []
  );
}

/**
 * One week as the Plan card draws it: Any day, then Monday to Sunday, each slot with its workouts
 * and races and the activity that answered each. An engine that is not open answers nothing.
 */
export function getWeekPlanScreen(host: DelegateHost, week: string): FfiWeekPlanScreen | null {
  if (!host.ready) return null;
  return (
    host.timed('getWeekPlanScreen', () => host.engine.fitness().getWeekPlanScreen(week)) ?? null
  );
}

/**
 * `count` weeks from the one holding `from` as rows, read against the athlete's `today`, with the
 * next race, the first week held and the last one planned. An engine that is not open answers
 * nothing.
 */
export function getPlanWeeks(
  host: DelegateHost,
  from: string,
  count: number,
  today: string
): FfiPlanWeeks | null {
  if (!host.ready) return null;
  return (
    host.timed('getPlanWeeks', () => host.engine.fitness().getPlanWeeks(from, count, today)) ?? null
  );
}

/**
 * One week of the plan as the Plan screen draws it, `week` any day of it, read against the
 * athlete's `today`: planned beside done in its head, then Any day and Monday to Sunday with the
 * entries of each and the activities that answered them. An engine that is not open answers
 * nothing.
 */
export function getPlanWeek(host: DelegateHost, week: string, today: string): FfiPlanWeek | null {
  if (!host.ready) return null;
  return host.timed('getPlanWeek', () => host.engine.fitness().getPlanWeek(week, today)) ?? null;
}

/**
 * The activities an entry of the plan can take, from the week holding `week` or the entry's own
 * week when none is given: its day's first, then the nearest days. An engine that is not open, or
 * an entry that is gone, answers nothing.
 */
export function getPairCandidates(
  host: DelegateHost,
  owner: FfiPlanOwner,
  entry: string,
  week: string | undefined,
  today: string
): FfiPairCandidates | null {
  if (!host.ready) return null;
  return (
    host.timed('getPairCandidates', () =>
      host.engine.fitness().pairCandidates(owner, entry, week, today)
    ) ?? null
  );
}

/**
 * The past sessions and races no activity answers, from the `weeks` weeks that end before `before`,
 * newest first. Each carries the one activity the assign page may suggest, or how many it can
 * choose from. An engine that is not open answers nothing.
 */
export function getOpenPastEntries(
  host: DelegateHost,
  before: string,
  weeks: number,
  today: string
): FfiOpenPastEntries | null {
  if (!host.ready) return null;
  return (
    host.timed('getOpenPastEntries', () =>
      host.engine.fitness().openPastEntries(before, weeks, today)
    ) ?? null
  );
}

/**
 * One write to the athlete's own week plan. It answers the lines and pairs it touched as they were
 * and as they are, so an Undo restores the former, and a write the engine refuses throws and
 * changes nothing. An engine that is not open changes nothing and answers no lines.
 */
export function changeWeekPlan(host: DelegateHost, command: FfiWeekPlanCommand): FfiWeekPlanChange {
  if (!host.ready)
    return {
      before: [],
      after: [],
      pairsBefore: [],
      pairsAfter: [],
      standInsBefore: [],
      standInsAfter: [],
      sameBefore: [],
      sameAfter: [],
      placesBefore: [],
      placesAfter: [],
      resent: false,
    };
  const change = host.timed('changeWeekPlan', () => host.engine.fitness().changeWeekPlan(command));
  if (!change)
    return {
      before: [],
      after: [],
      pairsBefore: [],
      pairsAfter: [],
      standInsBefore: [],
      standInsAfter: [],
      sameBefore: [],
      sameAfter: [],
      placesBefore: [],
      placesAfter: [],
      resent: false,
    };
  // The plan is read by screens that are closed or open elsewhere, so a write names itself.
  host.notify('calendar');
  return change;
}

/**
 * A list of writes to the week plan as one change in one transaction: one refusal throws and
 * writes none. Answers every line and pair they touched as before and after, for one Undo.
 */
export function changeWeekPlanAll(
  host: DelegateHost,
  commands: FfiWeekPlanCommand[]
): FfiWeekPlanChange {
  if (!host.ready)
    return {
      before: [],
      after: [],
      pairsBefore: [],
      pairsAfter: [],
      standInsBefore: [],
      standInsAfter: [],
      sameBefore: [],
      sameAfter: [],
      placesBefore: [],
      placesAfter: [],
      resent: false,
    };
  const change = host.timed('changeWeekPlanAll', () =>
    host.engine.fitness().changeWeekPlanAll(commands)
  );
  if (!change)
    return {
      before: [],
      after: [],
      pairsBefore: [],
      pairsAfter: [],
      standInsBefore: [],
      standInsAfter: [],
      sameBefore: [],
      sameAfter: [],
      placesBefore: [],
      placesAfter: [],
      resent: false,
    };
  host.notify('calendar');
  return change;
}

/**
 * Undoes a week plan change in one transaction. If an entry is no longer as the change left it,
 * the engine throws naming it and writes nothing.
 */
export function undoWeekPlan(host: DelegateHost, change: FfiWeekPlanChange): FfiWeekPlanChange {
  if (!host.ready)
    return {
      before: [],
      after: [],
      pairsBefore: [],
      pairsAfter: [],
      standInsBefore: [],
      standInsAfter: [],
      sameBefore: [],
      sameAfter: [],
      placesBefore: [],
      placesAfter: [],
      resent: false,
    };
  const undone = host.timed('undoWeekPlan', () => host.engine.fitness().undoWeekPlan(change));
  if (!undone)
    return {
      before: [],
      after: [],
      pairsBefore: [],
      pairsAfter: [],
      standInsBefore: [],
      standInsAfter: [],
      sameBefore: [],
      sameAfter: [],
      placesBefore: [],
      placesAfter: [],
      resent: false,
    };
  host.notify('calendar');
  return undone;
}

/**
 * What filling the week holding `week` from the week holding `fromWeek` would add, from its
 * planned lines or its done activities. Unset takes the lines when it held any. Writes nothing.
 */
export function weekPlanFill(
  host: DelegateHost,
  week: string,
  fromWeek: string,
  source?: FfiWeekPlanSource
): FfiWeekPlanFill | undefined {
  if (!host.ready) return undefined;
  return host.timed('weekPlanFill', () =>
    host.engine.fitness().weekPlanFill(week, fromWeek, source)
  );
}

/**
 * What a move or copy command would change, counted before it is made. A refusal throws in the
 * engine's words. Writes nothing.
 */
export function weekPlanRelocation(
  host: DelegateHost,
  command: FfiWeekPlanCommand
): FfiWeekPlanRelocation {
  if (!host.ready) return { moved: 0, copied: 0, skipped: 0, landsOn: [] };
  return (
    host.timed('weekPlanRelocation', () => host.engine.fitness().weekPlanRelocation(command)) ?? {
      moved: 0,
      copied: 0,
      skipped: 0,
      landsOn: [],
    }
  );
}

/**
 * What a Repeat command would write: the entries it adds and the day and week of the last. A
 * refusal, such as a full week, throws in the engine's words. Writes nothing.
 */
export function weekPlanRepeat(
  host: DelegateHost,
  command: FfiWeekPlanCommand
): FfiWeekPlanRepeatPreview {
  if (!host.ready) return { entries: 0 };
  return (
    host.timed('weekPlanRepeat', () => host.engine.fitness().weekPlanRepeat(command)) ?? {
      entries: 0,
    }
  );
}

/**
 * How many entries "this and later ones" reaches for the entry `id`, itself included. `today` is
 * the athlete's local day. Writes nothing.
 */
export function weekPlanSeriesReach(host: DelegateHost, id: string, today: string): number {
  if (!host.ready) return 0;
  return (
    host.timed('weekPlanSeriesReach', () => host.engine.fitness().weekPlanSeriesReach(id, today)) ??
    0
  );
}

/** The weeks before `week` a fill can copy from, newest first, with the lines and activities each holds. */
export function weekPlanFillWeeks(host: DelegateHost, week: string): FfiWeekPlanFillWeek[] {
  if (!host.ready) return [];
  return host.timed('weekPlanFillWeeks', () => host.engine.fitness().weekPlanFillWeeks(week)) ?? [];
}

/** The steps `text` reads as for `sport`, empty when the line stays text. Writes nothing. */
export function readWeekPlanSteps(
  host: DelegateHost,
  sport: string,
  text: string
): FfiWeekPlanStep[] {
  if (!host.ready) return [];
  return (
    host.timed('readWeekPlanSteps', () => host.engine.fitness().readWeekPlanSteps(sport, text)) ??
    []
  );
}

/** The saved workouts, endurance and strength together, the one used last first. */
export function getPlanLibrary(host: DelegateHost): FfiPlanLibraryEntry[] {
  if (!host.ready) return [];
  return host.timed('getPlanLibrary', () => host.engine.fitness().getPlanLibrary()) ?? [];
}

/** One saved endurance workout with its steps, or null for an id that is not one. */
export function getPlanLibraryWorkout(host: DelegateHost, id: string): FfiPlanWorkout | null {
  if (!host.ready) return null;
  return (
    host.timed('getPlanLibraryWorkout', () => host.engine.fitness().getPlanLibraryWorkout(id)) ??
    null
  );
}

/**
 * Keeps an entry's workout of steps as a saved one under `name`. A plan past its byte budget
 * throws in plain words, and nothing is written.
 */
export function savePlanWorkoutForReuse(
  host: DelegateHost,
  workoutId: string,
  name: string
): FfiPlanWorkout | null {
  if (!host.ready) return null;
  const saved = host.timed('savePlanWorkoutForReuse', () =>
    host.engine.fitness().savePlanWorkoutForReuse(workoutId, name)
  );
  if (saved) host.notify('calendar');
  return saved ?? null;
}

/** A workout file read for a preview, or null while the engine is closed. Writes nothing. */
export function readWorkoutFile(
  host: DelegateHost,
  filename: string,
  bytes: ArrayBuffer
): FfiWorkoutFileRead | null {
  if (!host.ready) return null;
  return host.timed('readWorkoutFile', () =>
    host.engine.fitness().readWorkoutFile(filename, bytes)
  );
}

/**
 * Keeps the steps of a workout file as a saved workout, with no entry on any day. A plan past its
 * byte budget throws in plain words, and nothing is written.
 */
export function saveStepsForReuse(
  host: DelegateHost,
  sport: string,
  name: string,
  body: string
): FfiPlanWorkout | null {
  if (!host.ready) return null;
  const saved = host.timed('saveStepsForReuse', () =>
    host.engine.fitness().saveStepsForReuse(sport, name, body)
  );
  if (saved) host.notify('calendar');
  return saved ?? null;
}

/**
 * Changes a saved workout's name or steps, its own row alone. Answers the coming entries copied
 * from it that may take the change through a `refresh` command. `today` is the athlete's local day.
 */
export function changePlanLibraryWorkout(
  host: DelegateHost,
  id: string,
  change: { name?: string; body?: string },
  today: string
): FfiPlanLibraryChange | null {
  if (!host.ready) return null;
  const changed = host.timed('changePlanLibraryWorkout', () =>
    host.engine.fitness().changePlanLibraryWorkout(id, change.name, change.body, today)
  );
  if (changed) host.notify('calendar');
  return changed ?? null;
}

/** The saved plans, the one changed last first. */
export function getPlanTemplates(host: DelegateHost): FfiPlanTemplateSummary[] {
  if (!host.ready) return [];
  return host.timed('getPlanTemplates', () => host.engine.fitness().getPlanTemplates()) ?? [];
}

/**
 * One saved plan as its page draws it: every week, each entry a line of a week with no date, as the
 * entry sheet reads one. Null while the engine is closed.
 */
export function getPlanTemplate(host: DelegateHost, id: string): FfiPlanTemplateView | null {
  if (!host.ready) return null;
  return host.timed('getPlanTemplate', () => host.engine.fitness().getPlanTemplate(id)) ?? null;
}

/** Makes an empty saved plan. A refusal throws in the engine's words. */
export function createPlanTemplate(
  host: DelegateHost,
  name: string,
  weeks: number
): FfiPlanTemplate | null {
  if (!host.ready) return null;
  const made = host.timed('createPlanTemplate', () =>
    host.engine.fitness().createPlanTemplate(name, weeks)
  );
  if (made) host.notify('calendar');
  return made ?? null;
}

/**
 * Saves the ticked weeks as a new plan: their sessions and notes on a day, each with a full copy of
 * its workout. A refusal throws in the engine's words.
 */
export function saveWeeksAsPlan(
  host: DelegateHost,
  weeks: string[],
  name: string
): FfiPlanTemplate | null {
  if (!host.ready) return null;
  const saved = host.timed('saveWeeksAsPlan', () =>
    host.engine.fitness().saveWeeksAsPlan(weeks, name)
  );
  if (saved) host.notify('calendar');
  return saved ?? null;
}

/** Gives a saved plan a new name. A refusal throws in the engine's words. */
export function renamePlanTemplate(
  host: DelegateHost,
  id: string,
  name: string
): FfiPlanTemplate | null {
  if (!host.ready) return null;
  const renamed = host.timed('renamePlanTemplate', () =>
    host.engine.fitness().renamePlanTemplate(id, name)
  );
  if (renamed) host.notify('calendar');
  return renamed ?? null;
}

/** Copies a saved plan as a new one named `name`. A refusal throws in the engine's words. */
export function duplicatePlanTemplate(
  host: DelegateHost,
  id: string,
  name: string
): FfiPlanTemplate | null {
  if (!host.ready) return null;
  const copy = host.timed('duplicatePlanTemplate', () =>
    host.engine.fitness().duplicatePlanTemplate(id, name)
  );
  if (copy) host.notify('calendar');
  return copy ?? null;
}

/** Deletes a saved plan alone: the entries laid from it stay. */
export function deletePlanTemplate(host: DelegateHost, id: string): void {
  if (!host.ready) return;
  host.timed('deletePlanTemplate', () => host.engine.fitness().deletePlanTemplate(id));
  host.notify('calendar');
}

/** Changes how many weeks a saved plan holds. Weeks taken off take their entries with them. */
export function setPlanTemplateWeeks(
  host: DelegateHost,
  id: string,
  weeks: number
): FfiPlanTemplate | null {
  if (!host.ready) return null;
  const changed = host.timed('setPlanTemplateWeeks', () =>
    host.engine.fitness().setPlanTemplateWeeks(id, weeks)
  );
  if (changed) host.notify('calendar');
  return changed ?? null;
}

/**
 * Changes week `number` of a saved plan by the commands the entry sheet answered for it. No dated
 * entry changes. A refusal throws in the engine's words, and nothing is written.
 */
export function changePlanTemplateWeek(
  host: DelegateHost,
  id: string,
  number: number,
  commands: FfiWeekPlanCommand[]
): FfiPlanTemplate | null {
  if (!host.ready) return null;
  const changed = host.timed('changePlanTemplateWeek', () =>
    host.engine.fitness().changePlanTemplateWeek(id, number, commands)
  );
  if (changed) host.notify('calendar');
  return changed ?? null;
}

/**
 * What laying a saved plan at `anchor` would add to each week it fills, with what is there and the
 * first week it would take past full. A refusal throws in the engine's words. Writes nothing.
 */
export function planUsePreview(
  host: DelegateHost,
  id: string,
  anchor: FfiPlanAnchor
): FfiPlanUse | null {
  if (!host.ready) return null;
  return (
    host.timed('planUsePreview', () => host.engine.fitness().planUsePreview(id, anchor)) ?? null
  );
}

/** The races from `today` on, soonest first, that a saved plan can be laid to end on. */
export function getPlanUseRaces(host: DelegateHost, today: string): FfiWeekPlanLine[] {
  if (!host.ready) return [];
  return host.timed('getPlanUseRaces', () => host.engine.fitness().getPlanUseRaces(today)) ?? [];
}

/**
 * Deletes a saved workout, endurance or strength, its own row alone: every copy keeps its steps or
 * sets. A refusal throws in the engine's words.
 */
export function deletePlanLibraryWorkout(host: DelegateHost, id: string): void {
  if (!host.ready) return;
  host.timed('deletePlanLibraryWorkout', () => host.engine.fitness().deletePlanLibraryWorkout(id));
  host.notify('calendar');
}

/** Renames a saved workout, endurance or strength. A refusal throws in the engine's words. */
export function renamePlanLibraryWorkout(host: DelegateHost, id: string, name: string): void {
  if (!host.ready) return;
  host.timed('renamePlanLibraryWorkout', () =>
    host.engine.fitness().renamePlanLibraryWorkout(id, name)
  );
  host.notify('calendar');
}

/**
 * Copies a saved workout, endurance or strength, as a new saved one and answers its id. A refusal
 * throws in the engine's words.
 */
export function duplicatePlanLibraryWorkout(
  host: DelegateHost,
  id: string,
  name: string
): string | null {
  if (!host.ready) return null;
  const copy = host.timed('duplicatePlanLibraryWorkout', () =>
    host.engine.fitness().duplicatePlanLibraryWorkout(id, name)
  );
  host.notify('calendar');
  return copy ?? null;
}

/**
 * A week plan line's steps as a FIT workout file to share, with what the file could not hold, or
 * null while the engine is closed. A line with no steps is refused, and the refusal throws.
 */
export function weekPlanStepsFit(host: DelegateHost, lineId: string): FfiStepsFitFile | null {
  if (!host.ready) return null;
  return host.timed('weekPlanStepsFit', () => host.engine.fitness().weekPlanStepsFit(lineId));
}

/** A sample library for the widgets: the rows a scratch database is filled with. */
export interface SampleWidgetLibrary {
  athleteJson: string;
  sportSettingsJson: string;
  wellness: WellnessRowInput[];
  activities: FfiActivityBody[];
}

/**
 * The home-screen widget snapshot as the JSON the widgets read, composed by the
 * engine from its rows and `ctx`, the words and settings only the app
 * knows. Undefined when the engine is not open; a failed read throws, which the
 * caller reads as "unknown" and keeps the last file.
 *
 * With a `sample` the snapshot is composed from that library in a scratch
 * database the engine drops with the call, so the athlete's own database is
 * neither read nor written.
 */
export function composeWidgetSnapshot(
  host: DelegateHost,
  ctx: FfiWidgetContext,
  nowSeconds: number,
  nowWallSeconds: number,
  sample?: SampleWidgetLibrary
): string | undefined {
  if (!host.ready) return undefined;
  return host.timed('composeWidgetSnapshot', () =>
    host.engine.fitness().composeWidgetSnapshot(
      ctx,
      nowSeconds,
      nowWallSeconds,
      sample &&
        present({
          athleteJson: sample.athleteJson,
          sportSettingsJson: sample.sportSettingsJson,
          wellness: sample.wellness.map(wellnessRowToFfi),
          activities: sample.activities,
        })
    )
  );
}

/**
 * Store the widget context, so the Android push worker composes the snapshot in
 * the app's words with no JavaScript running. Answers whether anything was
 * written; a refused write answers false, and the worker keeps the last context.
 */
export function setWidgetContext(host: DelegateHost, ctx: FfiWidgetContext): boolean {
  if (!host.ready) return false;
  try {
    return host.timed('setWidgetContext', () => host.engine.fitness().setWidgetContext(ctx));
  } catch {
    return false;
  }
}

/** What Start can begin today and this week. Empty while the engine is closed. */
export function startableEntries(host: DelegateHost, today: string): FfiStartableEntry[] {
  if (!host.ready) return [];
  return host.timed('startableEntries', () => host.engine.fitness().startableEntries(today));
}

/** The race of a plan week as its sheet reads it. Nothing while the engine is closed or the week
 *  holds no such race. */
export function getPlanRace(
  host: DelegateHost,
  owner: FfiPlanOwner,
  key: string,
  week: string,
  today: string
): FfiPlanRace | null {
  if (!host.ready) return null;
  return (
    host.timed('getPlanRace', () => host.engine.fitness().getPlanRace(owner, key, week, today)) ??
    null
  );
}

/** The days over the next `days` that hold an unanswered session or race. Empty while the engine
 *  is closed. */
export function getPlanReminderDays(
  host: DelegateHost,
  today: string,
  days: number
): FfiPlanReminderDay[] {
  if (!host.ready) return [];
  return host.timed('getPlanReminderDays', () =>
    host.engine.fitness().getPlanReminderDays(today, days)
  );
}

const EMPTY_PLAN_SHARE: FfiPlanShareResult = { content: '', entries: 0, notInCalendar: 0 };

/** The plan from `first` to `last` as a calendar file or spreadsheet text. An empty file while the
 *  engine is closed. */
export function sharePlanFile(
  host: DelegateHost,
  first: string,
  last: string,
  format: FfiPlanShareFormat,
  notes: boolean,
  received: boolean,
  today: string
): FfiPlanShareResult {
  if (!host.ready) return EMPTY_PLAN_SHARE;
  return host.timed('sharePlanFile', () =>
    host.engine.fitness().sharePlanFile(first, last, format, notes, received, today)
  );
}
