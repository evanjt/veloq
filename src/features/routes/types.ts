/**
 * Route matching types for identifying activities on similar routes.
 */

import type { ActivityType } from '@/features/activity';
import type { LatLngShort } from '@/shared/geo/distance';
import type { FfiPaceGap, FfiPaceText } from 'veloqrs';
import { ACTIVITY_TYPES } from '@/shared/native/sportTaxonomy.generated';

/** The activity types the engine's sport taxonomy names. */
const VALID_ACTIVITY_TYPES = new Set<string>(ACTIVITY_TYPES);

/**
 * Type guard to check if a string is a valid ActivityType.
 */
export function isActivityType(value: string): value is ActivityType {
  return VALID_ACTIVITY_TYPES.has(value);
}

/**
 * Safely convert a string to ActivityType with fallback to 'Other'.
 * Use this instead of `as ActivityType` casts.
 */
export function toActivityType(value: string | undefined | null): ActivityType {
  if (value && isActivityType(value)) {
    return value;
  }
  return 'Other';
}

/** GPS point for route representation. The one short shape, under its own name. */
export type RoutePoint = LatLngShort;

/** The representative's line and length the route detail draws its trace and distance from. */
interface RouteSignature {
  /** The representative's points, as the route detail draws them */
  points: RoutePoint[];
  /** The route's distance in meters */
  distance: number;
}

/** Route group - a collection of activities on the same/similar route */
export interface RouteGroup {
  /** Unique route group ID */
  id: string;
  /** Display name (auto-generated or user-set) */
  name: string;
  /** Representative line and distance from the route detail read, null when that read has none */
  signature?: RouteSignature | null | undefined;
  /** Stored representative activity's route points */
  representativePoints?: RoutePoint[] | undefined;
  /** Activity IDs in this group */
  activityIds: string[];
  /** Total count of activities */
  activityCount: number;
  /** Date of first activity on this route - optional for engine groups */
  firstDate?: string | undefined;
  /** Date of most recent activity - optional for engine groups */
  lastDate?: string | undefined;
  /** Activity type (Ride, Run, etc.) */
  type: ActivityType;
  /** All sport types present in this group's activities */
  sportTypes?: string[] | undefined;
  /** Distance in meters (from representative activity) */
  distance?: number | undefined;
  /** Distance from the athlete to the route's centre, as the engine measured it */
  nearbyDistance?: number | undefined;
  /** The median moving time of the route's counted attempts, in seconds */
  usualTimeS?: number | undefined;
  /** Average match quality for grouped activities (0-100) - optional for engine groups */
  averageMatchQuality?: number | undefined;
  /** Best moving time in seconds (fastest completion) */
  bestTime?: number | undefined;
  /** Average moving time in seconds */
  avgTime?: number | undefined;
  /** Best pace/speed in m/s (from fastest activity) */
  bestPace?: number | undefined;
  /** Activity ID with the best performance */
  bestActivityId?: string | undefined;
}

/** Direction of route match */
export type MatchDirection = 'same' | 'reverse' | 'partial';

// =============================================================================
// Sections (Unified auto-detected + custom sections)
// =============================================================================

/** Section type discriminator */
export type SectionType = 'auto' | 'custom';

/**
 * A unified section (auto-detected or custom).
 */
export interface Section {
  /** Unique section ID */
  id: string;
  /** Section type: 'auto' for detected sections, 'custom' for user-created */
  sectionType: SectionType;
  /** Section name */
  name?: string | undefined;
  /**
   * Every sport whose included outings have taken the section, sorted. Ground
   * has no sport of its own, so nothing reads one sport as the section's.
   */
  sportTypes: string[];
  /** GPS points defining the section */
  polyline: RoutePoint[];
  /** Section length in meters */
  distanceMeters: number;
  /** Activity that provides the representative polyline */
  representativeActivityId?: string | undefined;
  /** Activity IDs that traverse this section */
  activityIds: string[];
  /** Number of times traversed */
  visitCount: number;
  /**
   * Start of the newest included, complete traversal, in epoch seconds of the
   * athlete's own day. Null when the section has none.
   */
  lastDate?: number | null | undefined;

  // Auto-specific metadata (null for custom sections)
  /** Confidence score (0.0-1.0) based on observation density */
  confidence?: number | undefined;
  /** Number of tracks used to compute consensus */
  observationCount?: number | undefined;
  /** Average spread from consensus line (meters) */
  averageSpread?: number | undefined;
  /** Per-point observation density */
  pointDensity?: number[] | undefined;
  /** Detection scale: "short", "medium", "long" */
  scale?: string | undefined;

  /** Whether reference is user-defined */
  isUserDefined?: boolean | undefined;

  /** How well the reference trace aligns with the consensus (0.0-1.0) */
  stability?: number | undefined;
  /** Elevation gain in metres over the representative slice, absent when unknown */
  elevationGainM?: number | undefined;
  /** Elevation loss in metres over the representative slice, absent when unknown */
  elevationLossM?: number | undefined;
  /** Net grade percent over the representative slice, absent when unknown */
  avgGradePercent?: number | undefined;
  /** Steepest grade percent held over 300 m of the slice, absent when unknown */
  maxGradePercent?: number | undefined;
  /** climb, descent, rolling, flat or loop, absent when nothing says */
  klass?: string | undefined;
  /** The vertical the list row prints, chosen by the engine; absent under 10 m or when unknown */
  elevationM?: number | undefined;
  /** Whether `elevationM` is the loss rather than the gain */
  elevationIsLoss?: boolean | undefined;
  /** The detector read most of this ground as a lift rather than a ride */
  isLift?: boolean | undefined;
  /** Interestingness percentile across the catalogue, 0 to 1 */
  rankScore?: number | undefined;
  /** Interestingness percentile within the section's sport, 0 to 1 */
  sportRankScore?: number | undefined;
  /** Number of times this section has been recalibrated */
  version?: number | undefined;
  /** ISO timestamp of last recalibration */
  updatedAt?: string | undefined;

  /** ISO timestamp when section was created */
  createdAt: string;

  // Associations
  /** Route group IDs that include this section */
  routeIds?: string[] | undefined;

  // Custom-specific fields (null for auto sections)
  /** Activity ID this custom section was created from */
  sourceActivityId?: string | undefined;
  /** Start index in source activity's GPS track */
  startIndex?: number | undefined;
  /** End index in source activity's GPS track */
  endIndex?: number | undefined;

  // On-demand data (loaded separately, not part of persisted section)
  /** Portion data for each activity (loaded from junction table) */
  activityPortions?: ActivitySectionRecord[] | undefined;
  /** Activity traces (loaded on-demand for section detail) */
  activityTraces?: Record<string, RoutePoint[]> | undefined;
  /** Distance from the athlete to the section's centre, as the engine measured it */
  nearbyDistanceMeters?: number | undefined;
  /** Whether the user has disabled (hidden) this section */
  disabled?: boolean | undefined;
  /** If superseded by a custom section, stores its ID */
  supersededBy?: string | null | undefined;
  /**
   * The section's record was set on its most recent outing, as the routes
   * screen read says. Absent on any record that read did not build, which is
   * every conversion that does not come from the sections page.
   */
  latestIsRecord?: boolean | undefined;
  /**
   * `latestIsRecord`, and that latest outing started no more than the recent
   * record window before now, as the routes screen read says.
   */
  latestIsRecentRecord?: boolean | undefined;
  /**
   * What the section's wellness card can say, when the list asked for it:
   * `found` for a link that clears the correction, `enough` for attempts
   * enough to tell there is none.
   */
  wellnessLink?: string | null | undefined;
  /** Start of the newest timed, complete pass, in epoch seconds, as the sections page reads it. */
  lastAttempt?: number | undefined;
  /** Eligible recent section trend: positive is faster, negative is slower. */
  trend?: number | null | undefined;
}

/** Backward compatibility aliases */
export type FrequentSection = Section;

/**
 * Each activity's portion of a section (for pace comparison).
 */
interface ActivitySectionRecord {
  /** Activity ID */
  activityId: string;
  /** Start index into the activity's GPS track */
  startIndex: number;
  /** End index into the activity's GPS track */
  endIndex: number;
  /** Distance of this portion in meters */
  distanceMeters: number;
  /** Direction relative to representative: "same" or "reverse" */
  direction: 'same' | 'reverse';
}

/**
 * Unified data point for performance charts.
 */
export interface PerformanceDataPoint {
  id: string;
  activityId: string;
  speed: number;
  /** `speed` as the engine's pace text, absent off a pace sport. */
  speedPace?: FfiPaceText | undefined;
  date: Date;
  activityName: string;
  direction: 'same' | 'reverse';
  lapPoints?: RoutePoint[] | undefined;
  matchPercentage?: number | undefined;
  lapNumber?: number | undefined;
  totalLaps?: number | undefined;
  sectionTime?: number | undefined;
  sectionDistance?: number | undefined;
  lapCount?: number | undefined;
  isExcluded?: boolean | undefined;
  /** Recorded distance lies outside the route's distance band: plotted, never a record. */
  outsideDistanceBand?: boolean | undefined;
  bestTime?: number | undefined;
  bestSpeed?: number | undefined;
  isBest?: boolean | undefined;
  /** `isBest`, and the best's outing started no more than the recent record window before now. */
  isRecentBest?: boolean | undefined;
  /** The lap's stored mean watts; absent when the lap has no power stream. */
  avgPower?: number | undefined;
  /** The side of its direction's focus range the engine found the point past, absent when inside. */
  offScale?: 'slow' | 'fast' | undefined;
  /** The time was projected to a gate over ground the recording did not cover: charted, never the record while a gate-timed pass stands. */
  estimated?: boolean | undefined;
  /** Seconds behind the direction's record, from the engine: zero for the record, positive slower. */
  recordGapSecs?: number | undefined;
  /** Metres per second behind the direction's record, from the engine, signed as the seconds are. */
  recordGapSpeed?: number | undefined;
  /** The speed gap as the engine's pace seconds in both unit systems; absent off a pace sport. */
  recordGapPace?: FfiPaceGap | undefined;
  /** Place among the direction's counted efforts over the range, 1 for the quickest; absent when not counted. */
  rank?: number | undefined;
}

/**
 * Per-direction summary statistics from Rust engine.
 * Used by both section and route performance hooks.
 */
export interface DirectionStats {
  avgTime: number | null;
  lastActivity: Date | null;
  count: number;
  /** Average speed across traversals (m/s). Total lap distance over total lap time; null when there is no time. */
  avgSpeed: number | null;
  /** `avgSpeed` as the engine's pace text, null off a pace sport. */
  avgPaceText: FfiPaceText | null;
  outsideBandCount: number;
}
