import type { ActivityType } from '@/features/activity';
import type { FfiManualEntry, FfiRideUpload as RideUpload } from 'veloqrs';
import type { WorkoutFollow } from '@/features/recording/lib/planFollow';
import type { PlanAnswer } from '@/features/recording/lib/planAnswer';

/** Recording mode determines the UI and data collection approach */
export type RecordingMode = 'gps' | 'indoor' | 'manual';

/** Overall recording lifecycle state */
export type RecordingStatus = 'idle' | 'recording' | 'paused' | 'stopped';

/** GPS point collected during recording */
export interface RecordingGpsPoint {
  latitude: number;
  longitude: number;
  altitude: number | null;
  accuracy: number | null;
  speed: number | null;
  heading: number | null;
  timestamp: number; // Date.now()
}

/** Time-series streams accumulated during recording */
export interface RecordingStreams {
  time: number[]; // seconds since start
  latlng: [number, number][]; // [lat, lng]
  altitude: number[]; // metres; NaN when the fix has no altitude
  heartrate: number[]; // bpm
  power: (number | null)[]; // watts; null when the sensor was absent or stale, 0 is a real reading
  cadence: number[]; // rpm
  speed: number[]; // m/s
  distance: number[]; // cumulative meters
}

/** A lap marker during recording */
/**
 * A lap's bounds on both clocks. The engine's FIT writer summarises each lap
 * from the samples it spans.
 */
export interface RecordingLap {
  index: number;
  startTime: number; // wall-clock seconds since activity start, same base as streams.time
  endTime: number; // wall-clock seconds since activity start, same base as streams.time
  startIndex: number; // first stream sample in the lap
  endIndex: number; // last stream sample in the lap, -1 when the lap has no samples
  movingEndTime: number; // cumulative moving seconds at the lap press
}

/** What the athlete typed for a manual entry, as the engine stores it. */
export type ManualActivityData = FfiManualEntry;

export type RecordingUploadStatus =
  'localOnly' | 'pending' | 'uploading' | 'uploaded' | 'failed' | 'permissionBlocked';

/** What a recording holds: a FIT this device wrote, or a body the athlete typed. */
export type RecordingKind = 'fit' | 'manual';

/** A recording saved permanently on device: its FIT file and its metadata. */
export interface RecordingLibraryEntry {
  id: string;
  /**
   * `fit` for a recorded ride, `manual` for an indoor entry typed into the app.
   * A manual entry has no file: `fitPath` is empty and the request body sits
   * at `streamsPath`.
   */
  kind: RecordingKind;
  fitPath: string;
  streamsPath?: string;
  activityType: ActivityType;
  name: string;
  /**
   * Whether the athlete changed the name on the review screen. False is the
   * suggestion left alone, and absent is an entry saved before the answer was
   * kept, which reads as typed unless its name is the suggestion.
   */
  nameTyped?: boolean | null;
  startTime: number; // ms epoch
  durationSeconds: number;
  distanceMeters: number;
  elevationGain?: number;
  avgHeartrate?: number | null;
  pairedEventId?: number;
  createdAt: number; // Date.now()
  uploadStatus: RecordingUploadStatus;
  retryCount: number;
  lastAttemptAt?: number;
  lastError?: string;
  /** The engine key the recording was written under at save time. */
  engineActivityId?: string;
  /**
   * The athlete signed in when the recording was saved. Absent on an entry
   * saved before the stamp existed, or with nobody signed in, and an absent
   * stamp is never treated as a match: the entry is held rather than uploaded.
   */
  athleteId?: string;
  /** What the athlete wrote on the review screen. */
  notes?: string;
  /** The effort from 1 to 10 the athlete set, absent when it was never moved. */
  rpe?: number;
  /**
   * Every upload of the ride, one per target and account, as the engine read
   * them. `uploadStatus` is the engine's one summary of them. Absent on an
   * entry not yet written.
   */
  uploads?: RideUpload[];
}

/**
 * What the athlete has changed on the review screen of a stopped ride and not
 * saved yet. Each field is absent until the athlete touches it, so review
 * derives the rest from the ride. The trim is a pair of indices into the
 * ride's GPS stream.
 */
export interface ReviewDraft {
  name?: string;
  notes?: string;
  reviewedType?: ActivityType;
  trimStart?: number;
  trimEnd?: number;
  /** The plan entry the athlete chose for the recording, apart from the one it started from. */
  planAnswer?: PlanAnswer;
}

/** Crash recovery backup */
export interface RecordingBackup {
  athleteId?: string;
  activityType: ActivityType;
  mode: RecordingMode;
  /** Session state at save time. A 'stopped' backup restores to the review screen. */
  status: 'recording' | 'paused' | 'stopped';
  /**
   * Names the ride. Taken from the phone clock as the ride starts and never moved after, while
   * `startTime` follows the phone clock being set, so two backups are the same ride exactly when
   * their ids match. A backup written before the id is named by its start time.
   */
  sessionId: number;
  startTime: number;
  /** The receiver's clock minus the phone's, in ms. Older backups and correct clocks carry none. */
  fixClockOffset?: number;
  stopTime: number | null;
  /** Includes any in-progress pause up to savedAt, so restore only credits savedAt→now. */
  pausedDuration: number;
  /** Pauses as elapsed seconds since startTime. Older backups carry none. */
  pauseIntervals?: { start: number; end: number }[];
  /** True when a paused ride was paused by auto-pause, so a restore can resume it on movement. */
  autoPaused?: boolean;
  streams: RecordingStreams;
  laps: RecordingLap[];
  pairedEventId: number | null;
  /** The week plan line the ride started from. Older backups carry none. */
  lineId?: string;
  /** The plan the ride follows and the progress through it. Older backups carry none. */
  workout?: WorkoutFollow;
  /** The route the rider chose to follow. Older backups and rides with no choice carry none. */
  routeChoice?: { activityType: string; routeId: string | null };
  /** The review edits of a stopped ride. Older backups and live rides carry none. */
  review?: ReviewDraft;
  savedAt: number; // Date.now()
}

/** Data field display configuration */
export type DataFieldType =
  | 'speed'
  | 'avgSpeed'
  | 'distance'
  | 'heartrate'
  | 'power'
  | 'cadence'
  | 'elevation'
  | 'elevationGain'
  | 'pace'
  | 'avgPace'
  | 'timer'
  | 'movingTime'
  | 'lapTime'
  | 'lapDistance'
  | 'calories';
