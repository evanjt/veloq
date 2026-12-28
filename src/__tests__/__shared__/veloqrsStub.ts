/**
 * Stand-in for the Rust engine binding. The real module registers a TurboModule
 * at import time, which throws outside a native runtime, so any component that
 * transitively imports it cannot be rendered without this.
 *
 * Only the value exports need a body. Types are erased before Jest sees them.
 *
 * A test that needs one method to behave differently overrides it rather than
 * writing its own module:
 *
 *     jest.mock('veloqrs', () =>
 *       require('../../__shared__/veloqrsStub').withOverrides({
 *         decodeCoords: () => [{ latitude: 1, longitude: 2 }],
 *       })
 *     );
 */

// The real check, not a copy: the delegate holds no native import.
import { isRouteNameTakenError } from '../../../modules/veloqrs/src/delegates/routes';

export { isRouteNameTakenError };

/**
 * `FfiCallKind` as the generated binding declares it. The generated module
 * cannot be imported here, so this is a copy, and `ffiEnumStub.vault.test.ts` reads
 * the generated source to hold it to the real one.
 */
export enum FfiCallKind {
  Ok = 1,
  Unauthorized = 2,
  RateLimited = 3,
  Http = 4,
  Network = 5,
  Internal = 6,
  OtherAthlete = 7,
}

/** `FfiUploadOutcome` as generated, held to the source by the same test. */
export enum FfiUploadOutcome {
  Uploaded = 1,
  PermissionBlocked = 2,
  AuthExpired = 3,
  Rejected = 4,
  Retriable = 5,
  Network = 6,
  Missing = 7,
  OtherAthlete = 8,
  NotStarted = 9,
}

/** `PrSource` as generated, held to the source by the same test. */
export enum PrSource {
  Both = 1,
  Sections = 2,
  Routes = 3,
}

/** `FitSource` as generated: where an activity's FIT file comes from. */
export enum FitSource {
  Kept,
  Rebuilt,
}

/** `Preset` as generated: the engine's named sets of notification switches. */
export enum Preset {
  Everything,
  BigNewsOnly,
  Custom,
}

/** `FfiSwapState` as generated, held to the source by the same test. */
export enum FfiSwapState {
  Hidden = 1,
  Available = 2,
  Undoable = 3,
  Checkable = 4,
  Unchanged = 5,
  Fillable = 6,
}

/** `FfiSourceAdd` as generated: the variants a test builds, each with its tag. */
const sourceAdd = (tag: string) => ({
  new: (inner?: object) => ({ tag, inner }),
  instanceOf: (value: { tag?: string } | null | undefined) => value?.tag === tag,
});
/** The detail series the engine lists, as the fake engines of the suites answer. */
export const ENGINE_DETAIL_STREAM_TYPES = [
  'latlng',
  'altitude',
  'fixed_altitude',
  'heartrate',
  'watts',
  'cadence',
  'distance',
  'time',
  'velocity_smooth',
  'grade_smooth',
  'temp',
  'weather_temp',
  'feels_like',
  'wind_speed',
  'wind_gust',
  'wind_deg',
  'w_bal',
  'ga_velocity',
] as const;

export const FfiSourceAdd = {
  Unchanged: sourceAdd('Unchanged'),
  Added: sourceAdd('Added'),
  Reconnected: sourceAdd('Reconnected'),
  Updated: sourceAdd('Updated'),
  Replaced: sourceAdd('Replaced'),
};

/** `FfiHealthSessionOutcome_Tags` as generated. */
export enum FfiHealthSessionOutcome_Tags {
  Stored = 'Stored',
  AlreadyHeld = 'AlreadyHeld',
  Linked = 'Linked',
  Refused = 'Refused',
}

/** `FfiActivityEditField` as generated. */
export enum FfiActivityEditField {
  Name,
  Sport,
  Description,
  Rpe,
}

/** `FfiPlanStay` as generated, why a pairing stays in Veloq. */
export enum FfiPlanStay {
  EntryStays,
  NotThere,
  Unpaired,
  TheirsStands,
}

/** `FfiSourceKind` as generated. */
export enum FfiSourceKind {
  Intervals = 1,
  Garmin = 2,
  Files = 3,
  Phone = 4,
  HealthConnect = 5,
  AppleHealth = 6,
}

/** `FfiPlaceStatus` as generated, what a place can claim about an activity. */
export enum FfiPlaceStatus {
  NotUploaded,
  Waiting,
  WaitingForWatch,
  Uploading,
  SentNotConfirmed,
  NeedsPermission,
  UploadFailed,
  Uploaded,
  Listed,
  Gone,
  OtherAccount,
  NotConnected,
  CameFromGarmin,
  Read,
}

/** `FfiRecordAccount` as generated. */
export enum FfiRecordAccount {
  Unnamed = 1,
  Matched = 2,
  Unmatched = 3,
}

/** `FfiSourceRun_Tags` as generated. */
export enum FfiSourceRun_Tags {
  Idle = 'Idle',
  Running = 'Running',
  Paused = 'Paused',
}

/** `FfiSourceRun` as generated: the variants a test builds, each with its tag. */
export const FfiSourceRun = {
  Idle: { new: () => ({ tag: 'Idle' }) },
  Running: { new: () => ({ tag: 'Running' }) },
  Paused: { new: (inner: { resumesAtMs: number }) => ({ tag: 'Paused', inner }) },
};

/** `FfiDisconnectApp_Tags` as generated. */
export enum FfiDisconnectApp_Tags {
  Ended = 'Ended',
  NoOAuthToken = 'NoOAuthToken',
  Failed = 'Failed',
}

/** `FfiProviderState_Tags` as generated. */
export enum FfiProviderState_Tags {
  Connected = 'Connected',
  KeyNeeded = 'KeyNeeded',
  AccessNeeded = 'AccessNeeded',
  Paused = 'Paused',
  Reading = 'Reading',
  Unavailable = 'Unavailable',
}

/** `FfiProviderState` as generated: the variants a test builds, each with its tag. */
export const FfiProviderState = {
  Connected: { new: () => ({ tag: 'Connected' }) },
  KeyNeeded: { new: () => ({ tag: 'KeyNeeded' }) },
  AccessNeeded: { new: () => ({ tag: 'AccessNeeded' }) },
  Paused: { new: (inner: { resumesAtMs: number }) => ({ tag: 'Paused', inner }) },
  Reading: { new: () => ({ tag: 'Reading' }) },
  Unavailable: { new: () => ({ tag: 'Unavailable' }) },
};

/** `FfiProviderAction` as generated. */
export enum FfiProviderAction {
  PullNow = 1,
  Reconnect = 2,
  UseOauth = 3,
  UseApiKey = 4,
  Remove = 5,
}

/** `FfiGradeAdjustedWithheld` as generated. */
export enum FfiGradeAdjustedWithheld {
  Sport,
  TooFewAttempts,
  OneDirection,
  NoElevation,
  LowCoverage,
  TooSteep,
}

/** `FfiProfileField` as generated. */
export enum FfiProfileField {
  Name,
  Sex,
  BirthDate,
}

/** `FfiSourceState` as generated. */
export enum FfiSourceState {
  Connected,
  SignInNeeded,
  Removed,
}

/** `FfiSourceScheme` as generated. */
export enum FfiSourceScheme {
  Oauth = 1,
  ApiKey = 2,
  PersonalKey = 3,
}

/** `FfiDataKind` as generated. */
export enum FfiDataKind {
  Activities = 0,
  Census = 1,
  DetailBodies = 2,
  Intervals = 3,
  Streams = 4,
  Originals = 5,
  Wellness = 6,
  Fitness = 7,
  Profile = 8,
  SportSettings = 9,
  Calendar = 10,
  Curves = 11,
  Search = 12,
  RideScoring = 13,
  HrCurve = 14,
  WriteBack = 15,
  RemotePush = 16,
  LocalNotify = 17,
  SelfReport = 18,
  ActivityExtras = 19,
}

/** `FfiNotifyTiming` as generated. */
export enum FfiNotifyTiming {
  Push = 0,
  OnOpen = 1,
  None = 2,
}

/** `FfiUpdateTiming` as generated. */
export enum FfiUpdateTiming {
  Push = 0,
  Open = 1,
  Pull = 2,
  None = 3,
}

/** `FfiAvailability` as generated. */
export enum FfiAvailability {
  Supplied = 0,
  Computed = 1,
  Absent = 2,
}

/** `FfiStart` as generated. */
export enum FfiStart {
  Intervals = 0,
  Garmin = 1,
  Both = 2,
  Files = 3,
  PlatformStore = 4,
  Record = 5,
}

/** `FfiSkylineBasis` as generated, held to the source by the same test. */
export enum FfiSkylineBasis {
  Power,
  HeartRate,
}

/** `FfiStubVerdict` as generated, held to the source by the same test. */
export enum FfiStubVerdict {
  NotStub = 1,
  GarminUpdatable = 2,
  NoKey = 3,
  OtherSource = 4,
}

/** `FfiSwapOutcome` as generated, held to the source by the same test. */
export enum FfiSwapOutcome {
  Replaced = 1,
  Unchanged = 2,
  Refused = 3,
  PermissionBlocked = 4,
  AuthExpired = 5,
  Failed = 6,
  NotEligible = 7,
  Mismatch = 8,
  GarminUnavailable = 9,
  Restored = 10,
  InDoubt = 11,
}

/** `FfiSyncErrorReason` as generated, held to the source by the same test. */
export enum FfiSyncErrorReason {
  Unauthorized = 1,
  RateLimited = 2,
  Server = 3,
  Network = 4,
  Storage = 5,
  NotConfigured = 6,
  Internal = 7,
  EngineClosed = 8,
  StorageFull = 9,
  PermissionWithdrawn = 10,
}

/** `FfiSyncStep` as generated, held to the source by the same test. */
export enum FfiSyncStep {
  Athlete = 1,
  SportSettings = 2,
  Wellness = 3,
  Census = 4,
  Activities = 5,
  Curves = 6,
  IntervalBodies = 7,
  RemainingActivities = 8,
  FirstActivities = 9,
  RecordActivities = 10,
  Calendar = 11,
  CalendarHistory = 12,
}

/** `FfiBackupScope` as generated, held to the source by the same test. */
export enum FfiBackupScope {
  Metadata = 1,
  Activity = 2,
  Wellness = 3,
}

/** `FfiExportTrimAround` as generated, held to the source by the same test. */
export enum FfiExportTrimAround {
  Nothing,
  Home,
  Ends,
}

/** `FfiTrackStep` as generated, held to the source by the same test. */
export enum FfiTrackStep {
  Downloading = 1,
  Analysing = 2,
  DrawingHeatmap = 3,
  Held = 4,
}

/** `FfiGroupSort` as generated, held to the source by the same test. */
export enum FfiGroupSort {
  Nearby = 0,
  Activities = 1,
  Distance = 2,
  Name = 3,
}

/** `FfiSportFamily` as generated, the families as the engine names them. */
export enum FfiSportFamily {
  Ride = 0,
  Winter = 1,
  Run = 2,
  Water = 3,
  Foot = 4,
  Strength = 5,
  Other = 6,
}

/** `FfiFeedFigure` as generated, the stored figures a feed filter bounds. */
export enum FfiFeedFigure {
  Climb = 0,
  Load = 1,
  AverageHeartRate = 2,
  MaxHeartRate = 3,
  AveragePower = 4,
  NormalisedPower = 5,
  Intensity = 6,
  AverageSpeed = 7,
  Cadence = 8,
  Calories = 9,
  Temperature = 10,
  ElapsedTime = 11,
  Effort = 12,
  Feel = 13,
  ClimbPerKm = 14,
}

/** `FfiIntervalKind` as generated, what intervals.icu calls a lap. */
export enum FfiIntervalKind {
  Work = 0,
  Recovery = 1,
  Rest = 2,
  Warmup = 3,
  Cooldown = 4,
  ActiveRecovery = 5,
  Lap = 6,
  Other = 7,
}

export enum MapDistanceBand {
  All,
  XShort,
  Short,
  Medium,
  Long,
}

export enum EfficiencyDirection {
  Improving,
  Flat,
  Worsening,
}

/** `FfiHoldCause` as generated, who asked for a hold on the downloads. */
export enum FfiHoldCause {
  Upstream,
  Pool,
  Budget,
}

/** `FfiJobGroup` as generated, the heading a job is listed under. */
export enum FfiJobGroup {
  SyncAndDownloads,
  SectionsAndRoutes,
  LibraryUpkeep,
  Maps,
  BackupsAndExports,
}

/** `FfiRunUnit` as generated, what a run's count counts. */
export enum FfiRunUnit {
  Activities,
  Sections,
  Routes,
  Tiles,
  Days,
  Files,
  Parts,
  Recordings,
}

/** `FfiRunRole` as generated, what a run did with a group of things. */
export enum FfiRunRole {
  Trigger,
  Added,
  Changed,
  Removed,
  Failed,
  Skipped,
}

/** `FfiRunThing` as generated, what kind of thing a run's group holds. */
export enum FfiRunThing {
  Activity,
  Section,
  Route,
  File,
  Recording,
  Month,
  Import,
  Index,
}

/** `FfiLogFilter` as generated, which entries the full log lists. */
export enum FfiLogFilter {
  All,
  Sections,
  Routes,
  Activities,
  Downloads,
  Backups,
  Problems,
}

/** `FfiLogSource` as generated, what one entry of the full log is. */
export enum FfiLogSource {
  Run,
  Section,
  Route,
  Activity,
  RemoteWrite,
  Push,
  GarminCheck,
  Rebuild,
  Library,
  Insight,
}

/** `FfiJobState` as generated, where a job stands now. */
export enum FfiJobState {
  Running,
  Waiting,
  Paused,
  Done,
  Failed,
  Held,
  Idle,
}

/** `FfiJobPlace` as generated, the block of the jobs page a job is drawn in. */
export enum FfiJobPlace {
  NeedsYou,
  Running,
  Waiting,
  Resting,
}

/** `FfiJobSource` as generated, the service a job gets its data from. */
export enum FfiJobSource {
  IntervalsIcu,
  Garmin,
  MapTiles,
  BackupPlaces,
  ThisDevice,
}

/** `FfiHealthReadRequest` as generated, what the jobs page asks of the health read. */
export enum FfiHealthReadRequest {
  Run,
  Cancel,
}

/** `FfiJobNeeds` as generated, what a job asks of the athlete. */
export enum FfiJobNeeds {
  Failed,
  NewGarminKey,
  GrantPermission,
  SwapStopped,
}

/** `FfiBackupFailureKind` as generated, why a backup destination did not take a copy. */
export enum FfiBackupFailureKind {
  Auth,
  Signin,
  Quota,
  Path,
  Server,
  Transport,
  FolderUnavailable,
  IcloudUnavailable,
  IcloudScope,
  Unverified,
  Address,
  Device,
  PacksHeld,
}

/** The kinds the engine reads as passing on their own, as its `permanent` says. */
const NON_PERMANENT_KINDS = new Set([
  FfiBackupFailureKind.Server,
  FfiBackupFailureKind.Transport,
  FfiBackupFailureKind.Unverified,
  FfiBackupFailureKind.Device,
]);

/** `FfiDestinationStep_Tags` as generated, one step of an upload to a destination. */
export enum FfiDestinationStep_Tags {
  Started = 'Started',
  Sent = 'Sent',
  Failed = 'Failed',
  Skipped = 'Skipped',
  Cleared = 'Cleared',
}

/** `FfiDestinationStep` as generated: one class a tag, a failure's kind in `inner`. */
export const FfiDestinationStep = {
  Started: class {
    readonly tag = FfiDestinationStep_Tags.Started;
  },
  Sent: class {
    readonly tag = FfiDestinationStep_Tags.Sent;
    constructor(readonly inner: { target?: string; objects: number; bytes: number }) {}
  },
  Failed: class {
    readonly tag = FfiDestinationStep_Tags.Failed;
    constructor(readonly inner: { kind?: FfiBackupFailureKind; status?: number; asked: boolean }) {}
  },
  Skipped: class {
    readonly tag = FfiDestinationStep_Tags.Skipped;
    constructor(readonly inner: { owed?: boolean; asked: boolean }) {}
  },
  Cleared: class {
    readonly tag = FfiDestinationStep_Tags.Cleared;
  },
};

/** `FfiJobWait_Tags` as generated, what a resting job waits on. */
export enum FfiJobWait_Tags {
  None = 'None',
  Network = 'Network',
  DailyShare = 'DailyShare',
  Upstream = 'Upstream',
  SharedPool = 'SharedPool',
  AnotherJob = 'AnotherJob',
  Athlete = 'Athlete',
  NextLaunch = 'NextLaunch',
  NextTrigger = 'NextTrigger',
}

/** `FfiJobWait` as generated: one class a tag, the job a wait names in `inner`. */
export const FfiJobWait = {
  None: class {
    readonly tag = FfiJobWait_Tags.None;
  },
  Network: class {
    readonly tag = FfiJobWait_Tags.Network;
  },
  DailyShare: class {
    readonly tag = FfiJobWait_Tags.DailyShare;
  },
  Upstream: class {
    readonly tag = FfiJobWait_Tags.Upstream;
  },
  SharedPool: class {
    readonly tag = FfiJobWait_Tags.SharedPool;
  },
  AnotherJob: class {
    readonly tag = FfiJobWait_Tags.AnotherJob;
    constructor(readonly inner: { job: string }) {}
  },
  Athlete: class {
    readonly tag = FfiJobWait_Tags.Athlete;
  },
  NextLaunch: class {
    readonly tag = FfiJobWait_Tags.NextLaunch;
  },
  NextTrigger: class {
    readonly tag = FfiJobWait_Tags.NextTrigger;
  },
};

/** `FfiRunEnd_Tags` as generated, why a job's run ended. */
export enum FfiRunEnd_Tags {
  Finished = 'Finished',
  DayShareSpent = 'DayShareSpent',
  ServerWait = 'ServerWait',
  Offline = 'Offline',
  Stopped = 'Stopped',
  AppClosed = 'AppClosed',
  OutOfReach = 'OutOfReach',
  StorageFull = 'StorageFull',
  Error = 'Error',
}

/** `FfiRunEnd` as generated: one class a tag, the failure reason in `inner`. */
export const FfiRunEnd = {
  Finished: class {
    readonly tag = FfiRunEnd_Tags.Finished;
  },
  DayShareSpent: class {
    readonly tag = FfiRunEnd_Tags.DayShareSpent;
  },
  ServerWait: class {
    readonly tag = FfiRunEnd_Tags.ServerWait;
  },
  Offline: class {
    readonly tag = FfiRunEnd_Tags.Offline;
  },
  Stopped: class {
    readonly tag = FfiRunEnd_Tags.Stopped;
  },
  AppClosed: class {
    readonly tag = FfiRunEnd_Tags.AppClosed;
  },
  OutOfReach: class {
    readonly tag = FfiRunEnd_Tags.OutOfReach;
  },
  StorageFull: class {
    readonly tag = FfiRunEnd_Tags.StorageFull;
  },
  Error: class {
    readonly tag = FfiRunEnd_Tags.Error;
    constructor(readonly inner: { reason: FfiJobFailureReason }) {}
  },
};

/** `FfiJobControl` as generated, one thing the athlete can ask of a job. */
export enum FfiJobControl {
  Pause,
  Resume,
  RunNow,
  CancelRun,
  CatchUpFaster,
  SlowerPace,
  DownloadMoreToday,
  RetryFailed,
  OpenSource,
}

/** `FfiFailedKind` as generated, what a failed row is about and so what a press opens. */
export enum FfiFailedKind {
  Activity,
  File,
  GarminRide,
}

/** `FfiJobFailureReason` as generated, why a job failed on an activity. */
export enum FfiJobFailureReason {
  Offline,
  ServerRefused,
  SignInExpired,
  NotFound,
  NoTrack,
  TooShort,
  UnreadableFile,
  NotActivity,
  Route,
  ChangedSinceScan,
  LeftOut,
  DidNotDecode,
  Encrypted,
  TooLarge,
  UnsupportedFormat,
  StorageFull,
  PermissionWithdrawn,
  Other,
}

/** `FfiControlReason_Tags` as generated, why a control cannot be taken. */
export enum FfiControlReason_Tags {
  HeldUntil = 'HeldUntil',
  NothingOwed = 'NothingOwed',
  AlreadyRunning = 'AlreadyRunning',
  Offline = 'Offline',
  NotStoppable = 'NotStoppable',
  NotOffered = 'NotOffered',
  WaitsBehind = 'WaitsBehind',
  RouteMatchingOff = 'RouteMatchingOff',
  SignedOut = 'SignedOut',
}

/** `FfiControlReason` as generated: one class a tag, a hold's end in `inner`. */
export const FfiControlReason = {
  HeldUntil: class {
    readonly tag = FfiControlReason_Tags.HeldUntil;
    constructor(readonly inner: { untilMs: number }) {}
  },
  NothingOwed: class {
    readonly tag = FfiControlReason_Tags.NothingOwed;
  },
  AlreadyRunning: class {
    readonly tag = FfiControlReason_Tags.AlreadyRunning;
  },
  Offline: class {
    readonly tag = FfiControlReason_Tags.Offline;
  },
  NotStoppable: class {
    readonly tag = FfiControlReason_Tags.NotStoppable;
  },
  NotOffered: class {
    readonly tag = FfiControlReason_Tags.NotOffered;
  },
  WaitsBehind: class {
    readonly tag = FfiControlReason_Tags.WaitsBehind;
  },
  RouteMatchingOff: class {
    readonly tag = FfiControlReason_Tags.RouteMatchingOff;
  },
  SignedOut: class {
    readonly tag = FfiControlReason_Tags.SignedOut;
  },
};

/** `FfiJobCommandOutcome_Tags` as generated, what a command did. */
export enum FfiJobCommandOutcome_Tags {
  Done = 'Done',
  Refused = 'Refused',
}

/** `FfiJobCommandOutcome` as generated: done, or refused with the control's reason. */
export const FfiJobCommandOutcome = {
  Done: class {
    readonly tag = FfiJobCommandOutcome_Tags.Done;
  },
  Refused: class {
    readonly tag = FfiJobCommandOutcome_Tags.Refused;
    constructor(
      readonly inner: {
        reason: InstanceType<(typeof FfiControlReason)[keyof typeof FfiControlReason]>;
      }
    ) {}
  },
};

/** `FfiOffScale` as generated, where a scatter point lies against its focus range. */
export enum FfiOffScale {
  None,
  Slow,
  Fast,
}

/** `FfiUnderPointKind` as generated, what an under-point group collects. */
export enum FfiUnderPointKind {
  Route,
  Section,
  NoRoute,
}

/** `FfiPutBackRefusal` as generated, why a linked device's change was not put back. */
export enum FfiPutBackRefusal {
  Gone,
  NotKept,
  AlreadyPutBack,
  ChangedSince,
}

/** `FfiRemoteSearchStatus` as generated, how a search of the athlete's account ended. */
export enum FfiRemoteSearchStatus {
  Found,
  NoQuery,
  Unavailable,
  Failed,
}

/** `FfiFollowStatus` as generated, where a fix lies against the followed route. */
export enum FfiFollowStatus {
  NotJoined,
  OnRoute,
  OffRoute,
}

/** `FfiFitAnchor` as generated, where the fitting places were looked for. */
export enum FfiFitAnchor {
  Fix,
  UsualStart,
  None,
}

/** The tags of `FfiPlaceFit` as generated. */
export enum FfiPlaceFit_Tags {
  Nearest = 'Nearest',
  Distance = 'Distance',
  Time = 'Time',
  WorkDistance = 'WorkDistance',
  WorkTime = 'WorkTime',
}

/** `FfiNearbyKind` as generated, whether a nearby place is a route or a section. */
export enum FfiNearbyKind {
  Route,
  Section,
}

/** `FfiFollowDirection` as generated, which way the ride goes along the followed route. */
export enum FfiFollowDirection {
  Undecided,
  Forward,
  Reverse,
}

/** `FfiRunPart` as generated, the part of a job a run took. */
export enum FfiRunPart {
  Record,
  Activities,
  Wellness,
  Ground,
  Terrain,
}

/** `FfiLibraryCheckVerdict` as generated, what the last library check found. */
export enum FfiLibraryCheckVerdict {
  Sound,
  IndexRebuilt,
  RulesBroken,
  Damaged,
  CouldNotRun,
}

/** `FfiLoadMetric` as generated, the metric a period comparison was taken on. */
export enum FfiLoadMetric {
  Tss = 0,
  Duration = 1,
}

/** `FfiDayLoadStatus` as generated, whether a day's recorded load can be totalled. */
export enum FfiDayLoadStatus {
  Complete = 0,
  Partial = 1,
  Unavailable = 2,
  Rest = 3,
}

/** `FfiBestEffortKind` as generated, what a best effort's checkpoint measures. */
export enum FfiBestEffortKind {
  Duration,
  Distance,
  Mile,
  HalfMarathon,
  Marathon,
}

/** `FfiMaxHrSource` as generated, where an activity's max HR came from. */
export enum FfiMaxHrSource {
  ActivityZones,
  SportSettings,
  File,
  Default,
  Connector,
}

/** `FfiThresholdField` as generated, a figure the thresholds screen sets. */
export enum ThresholdField {
  Ftp = 0,
  ThresholdHr = 1,
  MaxHr = 2,
  RestingHr = 3,
  WeightKg = 4,
  ThresholdPace = 5,
  FitnessDays = 6,
  FatigueDays = 7,
}

/** `FfiThresholdSource` as generated, where a threshold figure came from. */
export enum ThresholdSource {
  SportSettings,
  Profile,
  File,
  IntervalsIcu,
  Default,
  Garmin,
  Phone,
  HealthConnect,
  AppleHealth,
  Wellness,
}

/** `FfiZoneSource` as generated, where a sport's zone edges came from. */
export enum ZoneSource {
  SportSettings = 0,
  Default = 1,
}

/** `FfiActivityChangeState` as generated, whether detection changed a section of an activity. */
export enum FfiActivityChangeState {
  Pending,
  Unchanged,
  Changed,
}

/** `FfiPoolSwimState` as generated, where a pool swim's lengths stand. */
export enum FfiPoolSwimState {
  Owed = 1,
  Read = 2,
  NoLengths = 3,
}

/** `FfiPoolUnit` as generated, the unit a pool is measured in. */
export enum FfiPoolUnit {
  Metres = 1,
  Yards = 2,
}

/** `FfiCadenceUnit` as generated, the unit an activity's cadence crosses in. */
export enum FfiCadenceUnit {
  Rpm = 0,
  StepsPerMinute = 1,
  StrokesPerMinute = 2,
}

/** `FfiWeightUnit` as generated, the unit an athlete reads and enters strength weight in. */
/** `FfiFocusPhase` as generated: where a live strength session is, as the athlete would say it. */
export enum FfiFocusPhase {
  Set = 0,
  Rest = 1,
  Empty = 2,
  Finished = 3,
}

/** `FfiBarKind` as generated, the bar an athlete loads plates on. */
export enum FfiBarKind {
  DumbbellHandle = 0,
  Barbell = 1,
  EzBar = 2,
}

/** `FfiFixedKind` as generated, a fixed-weight piece. */
export enum FfiFixedKind {
  Dumbbell = 0,
  Kettlebell = 1,
}

/** `FfiFocusLoadingKind` as generated, what the set in hand's weight is made of. */
export enum FfiFocusLoadingKind {
  Plates = 0,
  Fixed = 1,
  Unreachable = 2,
}

export enum FfiWeightUnit {
  Kilogram = 0,
  Pound = 1,
}

/** `FfiWatchLinkPhase` as generated, the watch link's own state. */
export enum FfiWatchLinkPhase {
  Unavailable = 0,
  Stopped = 1,
  Starting = 2,
  NoWatch = 3,
  Connected = 4,
}

/** `FfiWatchStage` as generated, where the watch link stands. */
export enum FfiWatchStage {
  GarminConnectMissing = 0,
  GarminConnectNotAnswering = 1,
  Starting = 2,
  NoWatch = 3,
  FieldNotInstalled = 4,
  FieldNotOpen = 5,
  OpenNoLift = 6,
  PlanOnItsWay = 7,
  PlanOnWatch = 8,
  WatchGone = 9,
  FieldNeedsUpdate = 10,
}

/** `FfiWatchEntryState` as generated, where one plan entry stands on a watch. */
export enum FfiWatchEntryState {
  Confirmed = 0,
  NewerWaits = 1,
  SentNotConfirmed = 2,
  NotSent = 3,
}

/** `FfiWatchAction` as generated, the one thing the athlete can do about the link. */
export enum FfiWatchAction {
  Nothing = 0,
  SendPlanAgain = 1,
  TryAgain = 2,
  AllowNearby = 3,
  HowToAddScreens = 4,
}

/** `FfiSectionSort` as generated, held to the source by the same test. */
export enum FfiSectionSort {
  Nearby = 0,
  Signature = 1,
  Visits = 2,
  Distance = 3,
  Name = 4,
  Best = 5,
  Last = 6,
  Gain = 7,
  Grade = 8,
}

/** `FfiSectionKind` as generated, held to the source by the same test. */
export enum FfiSectionKind {
  Climb = 0,
  Descent = 1,
}

/** `RecordScope` as generated, held to the source by the same test. */
export enum RecordScope {
  Whole = 1,
  Automatic = 2,
}

/** `SyncState` as generated, held to the source by the same test. */
export enum SyncState {
  Idle = 1,
  Syncing = 2,
  Paused = 3,
  AuthExpired = 4,
}

/** `FfiInitOutcome` as generated, held to the source by the same test. */
export enum FfiInitOutcome {
  Opened = 1,
  Busy = 2,
  ForwardSchema = 3,
  StorageUnavailable = 4,
  NotAttempted = 5,
  Failed = 6,
  VersionMismatch = 7,
}

/** `FfiStartOutcome` as generated, held to the source by the same test. */
export enum FfiStartOutcome {
  Started = 1,
  Busy = 2,
  Held = 3,
  NotReady = 4,
  NotConfigured = 5,
  NotOwed = 6,
  Failed = 7,
  Offline = 8,
}

/** `FfiPullTrigger` as generated. */
export enum FfiPullTrigger {
  Launch = 1,
  Foreground = 2,
  Refresh = 3,
  Wipe = 4,
  Connected = 5,
  Background = 6,
}

/** `FfiRetiredPairLink` as generated, held to the source by the same test. */
export enum FfiRetiredPairLink {
  Ledger,
  Supersedes,
  Ground,
}

/** `DisconnectReason` as generated, held to the source by the same test. */
export enum DisconnectReason {
  Background,
  SwitchedOff,
  Removed,
  Disconnected,
  Declined,
  WindowClosed,
}

/** `LinkWakePlatform` as generated, held to the source by the same test. */
export enum LinkWakePlatform {
  Ios,
  Android,
}

/** `RangeCoverage` as generated, held to the source by the same test. */
export enum RangeCoverage {
  Empty = 1,
  NotFetched = 2,
  Loaded = 3,
}

/** `FfiThresholdPaceSource` as generated, held to the source by the same test. */
export enum FfiThresholdPaceSource {
  Set,
  Curve,
  Stored,
}

/** `GarminKeyStatus` as generated, held to the source by the same test. */
export enum GarminKeyStatus {
  Connected,
  Rejected,
  Malformed,
  Unreachable,
  NoActivityAccess,
}

/** `FfiGarminPullPhase` as generated, held to the source by the same test. */
export enum FfiGarminPullPhase {
  Idle,
  Running,
  Paused,
  Done,
  Stopped,
}

/** `FfiImportPhase` as generated, held to the source by the same test. */
export enum FfiImportPhase {
  Idle,
  Running,
  Done,
  Cancelled,
  Stopped,
  Scanning,
}

/** `FfiImportClass` as generated, held to the source by the same test. */
export enum FfiImportClass {
  New,
  Enhances,
  Held,
  NotActivity,
  Unsupported,
  Unreadable,
}

/** `FfiImportReason` as generated, held to the source by the same test. */
export enum FfiImportReason {
  NotActivity,
  Route,
  ChangedSinceScan,
  LeftOut,
  Unreadable,
  DidNotDecode,
  NotStored,
  Encrypted,
  TooLarge,
  UnsupportedFormat,
}

/** `FfiImportAddition` as generated, held to the source by the same test. */
export enum FfiImportAddition {
  Original,
  Track,
  Series,
}

/** `FfiImportFilterKind` as generated, held to the source by the same test. */
export enum FfiImportFilterKind {
  New,
  Enhances,
  Held,
  NotActivity,
  Unsupported,
  Unreadable,
  PossibleDuplicates,
}

/** `FfiImportOrigin` as generated, held to the source by the same test. */
export enum FfiImportOrigin {
  Picker,
  Folder,
  Opened,
  Share,
  Link,
  Computer,
  Watch,
}

/** `FfiWatchStanding` as generated, held to the source by the same test. */
export enum FfiWatchStanding {
  Held,
  ProbablyHeld,
  New,
  Damaged,
}

/** `FfiImportRunState` as generated, held to the source by the same test. */
export enum FfiImportRunState {
  Scanning,
  Previewed,
  Running,
  Done,
  Stopped,
  Failed,
}

/** `FfiWriterHolder` as generated, held to the source by the same test. */
export enum FfiWriterHolder {
  Import = 1,
  GarminPull,
  RecordRestore,
}

/** `FfiImportHalt_Tags` as generated, held to the source by the same test. */
export enum FfiImportHalt_Tags {
  Cancelled = 'Cancelled',
  Unreadable = 'Unreadable',
  Changed = 'Changed',
  EndedTwice = 'EndedTwice',
  EndedUnexpectedly = 'EndedUnexpectedly',
  NoScan = 'NoScan',
  Unstorable = 'Unstorable',
  Storage = 'Storage',
}

/** `FfiGarminHalt` as generated, held to the source by the same test. */
export enum FfiGarminHalt {
  KeyRejected,
  Unreachable,
  Unstorable,
  NoActivityAccess,
}

/** `FfiPlannedCategory` as generated, held to the source by the same test. */
export enum FfiPlannedCategory {
  Workout,
  Race,
  Note,
  Holiday,
  Ill,
  Injured,
  Target,
  Season,
  Plan,
  FitnessSetting,
  Other,
}

/** `FfiMayChange` as generated, held to the source by the same test. */
export enum FfiMayChange {
  Yes,
  AskFirst,
  No,
}

/** `FfiPlanShareFormat` as generated. */
export enum FfiPlanShareFormat {
  Calendar,
  Spreadsheet,
}

/** `FfiPlanOwner` as generated, held to the source by the same test. */
export enum FfiPlanOwner {
  Source,
  Athlete,
}

/** `FfiFitTerrain` as generated. */
export enum FfiFitTerrain {
  All,
  Flat,
  Climbs,
}

/** The tags of `FfiPlanAnswer` as generated. */
export enum FfiPlanAnswer_Tags {
  Entry = 'Entry',
  None = 'None',
}

/** `FfiPlanAnswer` as generated: an entry of one plan in `inner`, or none. */
export const FfiPlanAnswer = {
  Entry: {
    new: (inner: { owner: FfiPlanOwner; key: string }) => ({
      tag: FfiPlanAnswer_Tags.Entry,
      inner,
    }),
  },
  None: { new: () => ({ tag: FfiPlanAnswer_Tags.None }) },
};

/** `FfiPlanEntryKind` as generated, held to the source by the same test. */
export enum FfiPlanEntryKind {
  Race,
  Session,
  Away,
  Ill,
  Injured,
  Availability,
  Note,
  Target,
  Marker,
  Setting,
  Other,
}

/** `FfiPairOrigin` as generated, held to the source by the same test. */
export enum FfiPairOrigin {
  Recording,
  Athlete,
}

/** `FfiEntryExchangeState` as generated. */
export enum FfiEntryExchangeState {
  OnIntervals,
  Waiting,
  ChangedOnBoth,
  RemovedThere,
  Refused,
  ChangedHere,
  StaysPast,
  StaysAnyDay,
  StaysTarget,
  StaysAway,
  StaysOnlyHere,
  StaysNotChosen,
  Received,
  Locked,
  WordsStay,
}

/** `FfiEntryExchangeAnswer` as generated. */
export enum FfiEntryExchangeAnswer {
  UseTheirs,
  KeepMine,
  SendAgain,
  SendChange,
  LeaveItThere,
  RemoveItThere,
}

/** `FfiWeekPlanKind` as generated, held to the source by the same test. */
export enum FfiWeekPlanKind {
  Session,
  Race,
  Note,
  Away,
  Target,
}

/** `FfiWeekPlanPriority` as generated, held to the source by the same test. */
export enum FfiWeekPlanPriority {
  A,
  B,
  C,
}

/** `FfiWeekPlanField` as generated, held to the source by the same test. */
export enum FfiWeekPlanField {
  EndDay,
  StartsAt,
  PlannedSeconds,
  PlannedMetres,
  TargetLoad,
  Note,
  WorkoutId,
  Priority,
  GoalSeconds,
  SeriesId,
}

/** `FfiStandInField` as generated, held to the source by the same test. */
export enum FfiStandInField {
  Day,
  StartsAt,
  Name,
  Sport,
  Priority,
  PlannedSeconds,
  PlannedMetres,
  Words,
  Steps,
}

/** The tags of `FfiWeekPlanCommand` as generated, held to the source by the same test. */
export enum FfiWeekPlanCommand_Tags {
  Add = 'Add',
  Edit = 'Edit',
  Remove = 'Remove',
  Restore = 'Restore',
  Move = 'Move',
  MoveTo = 'MoveTo',
  CopyTo = 'CopyTo',
  MoveWeeks = 'MoveWeeks',
  CopyWeeks = 'CopyWeeks',
  Fill = 'Fill',
  Record = 'Record',
  Assign = 'Assign',
  AddFor = 'AddFor',
  Clear = 'Clear',
  Part = 'Part',
  AssignMany = 'AssignMany',
  AssignOpen = 'AssignOpen',
  Refresh = 'Refresh',
  TimeOff = 'TimeOff',
  Steps = 'Steps',
  AddSteps = 'AddSteps',
  Repeat = 'Repeat',
  EditSeries = 'EditSeries',
  MoveSeries = 'MoveSeries',
  RemoveSeries = 'RemoveSeries',
  StepsSeries = 'StepsSeries',
  StandIn = 'StandIn',
  Hide = 'Hide',
  DeleteEvent = 'DeleteEvent',
  UseOriginal = 'UseOriginal',
  Same = 'Same',
  NotSame = 'NotSame',
  UsePlan = 'UsePlan',
  Place = 'Place',
}

/** The tags of `FfiPlanAnchor` as generated. */
export enum FfiPlanAnchor_Tags {
  StartOn = 'StartOn',
  EndOnRace = 'EndOnRace',
}

/** `FfiPlanAnchor` as generated: each member builds a tagged value from its fields. */
export const FfiPlanAnchor = Object.fromEntries(
  Object.values(FfiPlanAnchor_Tags).map((tag) => [
    tag,
    { new: (inner: Record<string, unknown>) => ({ tag, inner }) },
  ])
) as Record<keyof typeof FfiPlanAnchor_Tags, { new: (inner: object) => object }>;

/** `FfiWeekPlanCommand` as generated: each member builds a tagged value from its fields. */
export const FfiWeekPlanCommand = Object.fromEntries(
  Object.values(FfiWeekPlanCommand_Tags).map((tag) => [
    tag,
    { new: (inner: Record<string, unknown>) => ({ tag, inner }) },
  ])
) as Record<keyof typeof FfiWeekPlanCommand_Tags, { new: (inner: object) => object }>;

/** `FfiPlanTarget` as generated, held to the source by the same test. */
export enum FfiPlanTarget {
  Power,
  HeartRate,
  Pace,
}

/** `FfiPlanLineKind` as generated, held to the source by the same test. */
export enum FfiPlanLineKind {
  Work,
  Rest,
  WarmUp,
  CoolDown,
  Open,
}

/** `FfiTargetMetric` as generated, held to the source by the same test. */
export enum FfiTargetMetric {
  Power,
  HeartRate,
  Pace,
}

/** `FfiAbsoluteUnits` as generated, held to the source by the same test. */
export enum FfiAbsoluteUnits {
  Watts,
  Bpm,
}

/** `FfiReferenceSource` as generated, held to the source by the same test. */
export enum FfiReferenceSource {
  Record,
  AthleteSet,
  PreviousRecord,
  Typical,
}

/** The tags of `FfiCatalogueEmptyReason` as generated, held to the source by the same test. */
export enum FfiCatalogueEmptyReason_Tags {
  LibraryEmpty = 'LibraryEmpty',
  NoGpsActivities = 'NoGpsActivities',
  NotYetRun = 'NotYetRun',
  Running = 'Running',
  Held = 'Held',
  NoneFound = 'NoneFound',
}

/** The tags of `FfiMapEmptyReason` as generated, held to the source by the same test. */
export enum FfiMapEmptyReason_Tags {
  LibraryEmpty = 'LibraryEmpty',
  NoActivities = 'NoActivities',
  Filtered = 'Filtered',
  TracksPending = 'TracksPending',
  NoGps = 'NoGps',
}

/** The tags of `FfiDetectionHold` as generated, held to the source by the same test. */
export enum FfiDetectionHold_Tags {
  ElevationPaused = 'ElevationPaused',
  ElevationRunning = 'ElevationRunning',
  ElevationWaiting = 'ElevationWaiting',
  Cutover = 'Cutover',
}

/** `FfiBesideKind` as generated. */
export enum FfiBesideKind {
  Time,
  Distance,
  Load,
  Exercise,
}

/** `FfiBesideFigureKind` as generated. */
export enum FfiBesideFigureKind {
  Blank,
  Absent,
  Seconds,
  Metres,
  Load,
  Sets,
}

/** `FfiCorrelation_Tags` as generated. */
export enum FfiCorrelation_Tags {
  TooFew = 'TooFew',
  Undefined = 'Undefined',
  Inconclusive = 'Inconclusive',
  Mover = 'Mover',
}

/** `FfiGarminUpdateState` as generated. */
export enum FfiGarminUpdateState {
  Hidden = 1,
  Current = 2,
  Owed = 3,
  Undoable = 4,
}

/** `FfiPlanTargetMeasure` as generated. */
export enum FfiPlanTargetMeasure {
  Time,
  Distance,
  Load,
}

/** `FfiStartableGroup` as generated. */
export enum FfiStartableGroup {
  Today,
  AnyDay,
}

/** `FfiTotalsBucket` as generated. */
export enum FfiTotalsBucket {
  Day,
  Week,
  Month,
  Year,
}

/** `FfiWatchChoice` as generated. */
export enum FfiWatchChoice {
  Always,
  Never,
}

/** `FfiWeekPlanSource` as generated. */
export enum FfiWeekPlanSource {
  Planned,
  Done,
  Received,
}

/**
 * A generated tagged enum: each member a class whose `new` or constructor builds the tagged
 * value, with `instanceOf` reading the tag.
 */
function taggedEnum<T extends string>(tags: Record<string, T>) {
  type Member = new (inner?: object) => { tag: T; inner?: Readonly<object> };
  const members = {} as Record<T, Member>;
  for (const tag of Object.values(tags)) {
    members[tag] = class {
      readonly tag: T = tag;
      readonly inner?: Readonly<object>;
      constructor(inner?: object) {
        if (inner !== undefined) this.inner = Object.freeze(inner);
      }
      static new(inner?: object) {
        return new members[tag](inner);
      }
      static instanceOf(value: { tag?: string } | null | undefined) {
        return value?.tag === tag;
      }
    };
  }
  return members;
}

/** `FfiImportHalt` as generated: each member a class over its tag. */
export const FfiImportHalt = taggedEnum(FfiImportHalt_Tags);

/** The generated names of the threshold enums, which suites also read by their short names. */
export const FfiThresholdField = ThresholdField;
export const FfiThresholdSource = ThresholdSource;
export const FfiZoneSource = ZoneSource;

export const startOutcome = (
  result: FfiStartOutcome | { outcome: FfiStartOutcome }
): FfiStartOutcome => (typeof result === 'object' ? result.outcome : result);

export const isRetryableStart = (
  result: FfiStartOutcome | { outcome: FfiStartOutcome }
): boolean => {
  const outcome = startOutcome(result);
  return (
    outcome === FfiStartOutcome.Busy ||
    outcome === FfiStartOutcome.Held ||
    outcome === FfiStartOutcome.NotReady ||
    outcome === FfiStartOutcome.Offline
  );
};

export const hasStarted = (result: FfiStartOutcome | { outcome: FfiStartOutcome }): boolean =>
  startOutcome(result) === FfiStartOutcome.Started;

export const isRetryableInit = (outcome: FfiInitOutcome): boolean =>
  outcome === FfiInitOutcome.Busy;

export const hasOpened = (outcome: FfiInitOutcome): boolean => outcome === FfiInitOutcome.Opened;

export const decodeCoords = jest.fn(
  () => [] as { latitude: number; longitude: number; elevation?: number }[]
);

export const decodeCoordsFlat = jest.fn(() => new Float64Array(0));

/** Fresh jest.fn PreviewClient, one per test, defaulting to an idle engine. */
export const createPreviewClientStub = () => ({
  subscribe: jest.fn(() => () => {}),
  getPreviewCentres: jest.fn(() => []),
  getPreviewCurrentSections: jest.fn(() => []),
  startPreviewDetect: jest.fn(() => FfiStartOutcome.NotReady),
  pollPreviewDetect: jest.fn(() => 'idle'),
  getPreviewProgress: jest.fn(() => null),
  takePreviewResult: jest.fn(() => null),
  cancelPreviewDetect: jest.fn(),
  getSectionConfig: jest.fn(() => null),
  setSectionConfig: jest.fn(),
  forceRedetectSections: jest.fn(() => FfiStartOutcome.Held),
});
export const takeFetchAndStoreResult = jest.fn(() => undefined);
export const cancelFetchAndStore = jest.fn(() => true);
export const getFetchRunProgress = jest.fn(() => ({ active: false, completed: 0, total: 0 }));
/** A GPS pass the engine started, as run 0 over the ids it was handed. */
export const startGpsPass = jest.fn((_oldest?: string, _newest?: string, head: string[] = []) => ({
  outcome: FfiStartOutcome.Started,
  run: 0,
  total: head.length,
}));
/** The fetch-and-store calls as the engine client carries them, for a test that overrides `engine`. */
/**
 * The push reader as the engine answers before any sealed push has opened: a
 * plain push is taken, and no key opens a sealed one. A suite that replaces
 * `engine` spreads this beside `fetchCalls` so the push task still reads.
 */
export const pushCalls = {
  openPush: (_keyHex: string | undefined, dataJson: string): string | undefined =>
    dataJson?.includes('"sealed"') ? undefined : dataJson,
  pushRegistered: (): void => {},
};

export const fetchCalls = {
  startGpsPass,
  takeFetchAndStoreResult,
  cancelFetchAndStore,
  getFetchRunProgress,
};

/**
 * A closed engine, which is what a Jest run has: `ready` is false and every
 * read answers undefined, so a caller falls through to its own fallback the
 * way it does before `initWithPath`. An engine object that exists but answers
 * nothing throws instead, and reads as a wrong value rather than as absent.
 */
/** The engine's pounds per kilogram, for the three weight conversions of the client. */
const POUNDS_PER_KILOGRAM = 2.204622621848776;

/** One start's answer: the kinds it supplies, and when it alerts. */
function startSet(supplied: FfiDataKind[], notify: FfiNotifyTiming) {
  return {
    rows: Object.values(FfiDataKind)
      .filter((kind): kind is FfiDataKind => typeof kind === 'number')
      .map((kind) => ({
        kind,
        availability: supplied.includes(kind) ? FfiAvailability.Supplied : FfiAvailability.Absent,
      })),
    notify,
  };
}

const INTERVALS_KINDS = [
  FfiDataKind.Activities,
  FfiDataKind.Wellness,
  FfiDataKind.Calendar,
  FfiDataKind.WriteBack,
  FfiDataKind.SelfReport,
  FfiDataKind.ActivityExtras,
  FfiDataKind.Fitness,
];

/** What the engine's start comparison answers, in the order it answers it. */
export function compareStartsAnswer(platformStore: FfiSourceKind | undefined) {
  const starts = [
    {
      start: FfiStart.Record,
      set: startSet(
        [FfiDataKind.Activities, FfiDataKind.Streams, FfiDataKind.Originals],
        FfiNotifyTiming.None
      ),
    },
    { start: FfiStart.Intervals, set: startSet(INTERVALS_KINDS, FfiNotifyTiming.Push) },
    {
      start: FfiStart.Garmin,
      set: startSet([FfiDataKind.Activities, FfiDataKind.Wellness], FfiNotifyTiming.OnOpen),
    },
    { start: FfiStart.Both, set: startSet(INTERVALS_KINDS, FfiNotifyTiming.Push) },
    { start: FfiStart.Files, set: startSet([FfiDataKind.Activities], FfiNotifyTiming.None) },
  ];
  if (platformStore !== undefined) {
    starts.push({
      start: FfiStart.PlatformStore,
      set: startSet([FfiDataKind.Activities, FfiDataKind.Wellness], FfiNotifyTiming.None),
    });
  }
  return starts;
}

export const engine = {
  ready: false,
  compareStarts: (platformStore: FfiSourceKind | undefined) => compareStartsAnswer(platformStore),
  weightInDisplayUnit: (kg: number, isMetric: boolean): number =>
    isMetric ? kg : kg * POUNDS_PER_KILOGRAM,
  weightToKilograms: (entered: number, isMetric: boolean): number =>
    isMetric ? entered : entered / POUNDS_PER_KILOGRAM,
  weightUnitSymbol: (isMetric: boolean): string => (isMetric ? 'kg' : 'lb'),
  // A boot clock that keeps pace with the phone clock: no step is ever seen unless a test moves it.
  bootElapsedMs: (): number => Date.now(),
  ...pushCalls,
  importStagedName: (_path: string, _name: string): string | null => null,
  // The sync status reader subscribes on the first mount that wants it, so a
  // closed engine still has to hand back an unsubscribe rather than throw.
  ...fetchCalls,
  subscribe: jest.fn(() => () => {}),
  getStats: jest.fn(() => undefined),
};

/** `EngineClient` as the barrel exports it: its statics, and the one instance. */
export const EngineClient = {
  getInstance: () => engine,
  setDebugEnabled: jest.fn(),
  setMetricRecorder: jest.fn(),
};

/** The credential checks the sign-in forms call before the engine opens. */
export const validateCredentials = jest.fn();
export const checkGarminKey = jest.fn();

/**
 * The delegate namespaces the barrel binds to the engine, closed like it. Each
 * function answers undefined, and a test that needs one to answer overrides
 * the whole namespace by name.
 */
export const elevation = {
  pauseElevationBackfill: jest.fn(),
  resumeElevationBackfill: jest.fn(),
  retryDownloadsNow: jest.fn(),
};

export const streamBackfill = {
  consentStreamBackfill: jest.fn(),
  stopStreamBackfill: jest.fn(),
};

export const settings = {
  disregardExportHome: jest.fn(),
  getHistoryRangeEstimate: jest.fn(() => undefined),
  setBackupScope: jest.fn(),
  getEquipmentSetup: jest.fn(() => ({ bars: [], plates: [], fixed: [] })),
  replaceEquipmentSetup: jest.fn(),
  equipmentSetupJson: jest.fn(),
  parseEquipmentSetupJson: jest.fn(),
  setNameTranslations: jest.fn(),
  setAthleteProfile: jest.fn(),
  getAthleteProfile: jest.fn(),
  profileFields: jest.fn(() => []),
  healthBackupNoticeOwed: jest.fn(() => []),
  acceptHealthBackupNotice: jest.fn(),
  setSportSettings: jest.fn(),
  hrZoneFor: jest.fn(),
  getBackupScreenData: jest.fn(),
  getLastBackupAt: jest.fn(),
  getBackupScopes: jest.fn(() => []),
  getRunningBackupRun: jest.fn(),
  backupDestinationStep: jest.fn(() => true),
  backupFailurePermanent: jest.fn((kind: FfiBackupFailureKind) => !NON_PERMANENT_KINDS.has(kind)),
  getBackupDestinationFailures: jest.fn(() => []),
  getExportHomeSuggestion: jest.fn(),
  getExportTrim: jest.fn(),
  getCacheScreenData: jest.fn(),
  getJobsListData: jest.fn(),
  jobCommand: jest.fn(),
  jobRetryRow: jest.fn(),
  getJobDetailData: jest.fn(),
  getJobRunData: jest.fn(),
  getJobRunRows: jest.fn(() => []),
  getJobRunsBefore: jest.fn(() => []),
  getLibraryLog: jest.fn(),
  getJobFailureActivities: jest.fn(() => []),
  getJobLeftAloneActivities: jest.fn(() => []),
  leaveJobFailureAlone: jest.fn(() => true),
  askJobFailureAgain: jest.fn(() => true),
  exportPrivacyPreview: jest.fn(),
  getExportTrimState: jest.fn(),
  engineInstall: jest.fn(),
  getSetting: jest.fn(() => undefined),
  setSetting: jest.fn(),
  setSettings: jest.fn(),
  setScreenLayout: jest.fn(),
  setInsightsSportFamilies: jest.fn(),
  resetScreenLayout: jest.fn(),
  layoutScreens: jest.fn(() => []),
  screenLayout: jest.fn(() => []),
  getPurposeState: jest.fn(() => ({ purpose: 'lean', inferred: true, custom: false })),
  setPurpose: jest.fn(),
  getSummaryCardChoice: jest.fn(() => null),
  getSummaryCardSupportingMax: jest.fn(() => 4),
  setSummaryCardChoice: jest.fn(),
  getNotificationPreferences: jest.fn(() => null),
  setNotificationPreferences: jest.fn(() => null),
  applyNotificationPreset: jest.fn(() => null),
  notificationTypes: jest.fn(() => [
    {
      id: 'sectionPr',
      labelKey: 'notifications.settings.sectionPr',
      descriptionKey: 'notifications.settings.sectionPrDescription',
      defaultOn: true,
    },
    {
      id: 'fasterThanUsual',
      labelKey: 'notifications.settings.fasterThanUsual',
      descriptionKey: 'notifications.settings.fasterThanUsualDescription',
      defaultOn: true,
    },
    {
      id: 'fitnessMilestone',
      labelKey: 'notifications.settings.fitnessMilestone',
      descriptionKey: 'notifications.settings.fitnessMilestoneDescription',
      defaultOn: true,
    },
    {
      id: 'slowerThanUsual',
      labelKey: 'notifications.settings.slowerThanUsual',
      descriptionKey: 'notifications.settings.slowerThanUsualDescription',
      defaultOn: true,
    },
    {
      id: 'newSection',
      labelKey: 'notifications.settings.newSection',
      descriptionKey: 'notifications.settings.newSectionDescription',
      defaultOn: true,
    },
    {
      id: 'strengthSession',
      labelKey: 'notifications.settings.strengthSession',
      descriptionKey: 'notifications.settings.strengthSessionDescription',
      defaultOn: true,
    },
  ]),
  notificationSportFamilies: jest.fn(() => ({ prSports: [], fasterSports: [] })),
  setNotificationTemplates: jest.fn(),
  deleteSetting: jest.fn(),
  getRecordScreenData: jest.fn(() => undefined),
  getThresholdsScreenData: jest.fn(() => undefined),
  getThresholdHistory: jest.fn(async () => undefined),
  getAccountScreenData: jest.fn(() => undefined),
  getLibrarySources: jest.fn(() => undefined),
  getLibraryState: jest.fn(() => undefined),
  beginSourceRead: jest.fn(),
  getWellnessSource: jest.fn(() => undefined),
  wellnessConnectors: jest.fn(() => ({ order: [], intervalsPullsGarmin: false })),
  setWellnessConnectors: jest.fn(async () => undefined),
  addLibrarySource: jest.fn(() => FfiSourceAdd.Unchanged.new()),
  stampSource: jest.fn(),
  takeHealthReadRequests: jest.fn(() => []),
  disconnectIntervalsApp: jest.fn(async () => ({ tag: FfiDisconnectApp_Tags.Ended })),
  removeLibrarySource: jest.fn(async () => ({
    removed: false,
    ridesLeftUnheld: 0,
    stillConnected: [],
  })),
  getExperimentalExamples: jest.fn(() => undefined),
  buildActivityGpxFile: jest.fn(),
  buildActivityFitFile: jest.fn(),
  buildRecordingFitFile: jest.fn(),
  buildRouteGpxFile: jest.fn(),
  buildSectionGpxFile: jest.fn(),
  buildRouteFitCourse: jest.fn(),
  buildSectionFitCourse: jest.fn(),
};

export const connectivity = {
  setNetworkOnline: jest.fn(),
  setInteracting: jest.fn(),
};

export const maps = {
  getMapScreenData: jest.fn(),
  getMapContextLayers: jest.fn(),
  getMapActivity: jest.fn(),
  getAllMapSignatures: jest.fn(),
  getActivitiesUnderPoint: jest.fn(),
};

export const launch = {
  launchData: jest.fn(),
};

export const routesStatus = {
  getRoutesStatusData: jest.fn(),
};

export const cutover = {
  isCutoverHeld: jest.fn(),
  getCutoverDiff: jest.fn(),
};

export const heatmap = {
  enableHeatmapTiles: jest.fn(),
  disableHeatmapTiles: jest.fn(),
  setHeatmapPriorityView: jest.fn(),
  clearHeatmapPriorityView: jest.fn(),
  cancelHeatmapWork: jest.fn(),
  startHeatmapCacheSize: jest.fn(),
  readHeatmapCacheSizeRun: jest.fn(),
  takeHeatmapCacheSize: jest.fn(),
  cancelHeatmapCacheSize: jest.fn(),
  clearHeatmapTiles: jest.fn(),
  getHeatmapTileProgress: jest.fn(),
  pollTileGeneration: jest.fn(),
  setActivityHeatmapHidden: jest.fn(),
  heatmapHiddenActivities: jest.fn(() => []),
};

export const recordings = {
  addRecording: jest.fn(),
  addManualRecording: jest.fn(),
  listRecordings: jest.fn(),
  getRecording: jest.fn(),
  unuploadedRecordingCount: jest.fn(),
  attachRecordingEngineActivity: jest.fn(),
  holdRecordingsOfOtherAthletes: jest.fn(),
  clearRecordingPermissionBlocked: jest.fn(),
  wakeUploadSchedule: jest.fn(),
  uploadRecording: jest.fn(),
  saveReviewedLift: jest.fn(),
  importStrengthRecording: jest.fn(),
  recordingDestination: jest.fn(() => null),
  writeRecordingFit: jest.fn(),
  recordingWindow: jest.fn(() => undefined),
  recordingWindowSummary: jest.fn(() => ({ elevationGain: 0 })),
  livePace: jest.fn(() => ({ text: '--:--' })),
  deleteRecording: jest.fn(),
};

export const strength = {
  answerWatchQuestion: jest.fn(() => false),
  getExerciseSets: jest.fn(),
  sessionJson: jest.fn(),
  sessionCsv: jest.fn(),
  correctExerciseSets: jest.fn(),
  editRecordedStrengthSet: jest.fn(),
  revertExerciseCorrections: jest.fn(),
  getExerciseDetailData: jest.fn(),
  getExercisePickerData: jest.fn(),
  getStrengthStartData: jest.fn(),
  readPlanStrengthBuild: jest.fn(),
  writePlanStrengthWorkout: jest.fn(),
  discardUnusedPlanWorkout: jest.fn(),
  saveStrengthWorkoutDraft: jest.fn(),
  strengthWorkoutFit: jest.fn(),
  strengthWorkoutJson: jest.fn(),
  recoverStrengthWorkout: jest.fn(),
  getLiveStrengthSession: jest.fn(),
  getLiveFocusState: jest.fn(),
  startLiveStrengthSession: jest.fn(),
  startLiveStrengthSessionFromPlan: jest.fn(),
  editLiveStrengthSession: jest.fn(),
  discardLiveStrengthSession: jest.fn(),
  discardUntickedStrengthLift: jest.fn(),
  setLiftReviewOpen: jest.fn(),
  keepLiftDraftName: jest.fn(() => true),
  keepLiftPlanAnswer: jest.fn(() => true),
  recordLiveHeartRate: jest.fn(),
  watchJoin: jest.fn(),
  watchOwed: jest.fn(),
  watchOver: jest.fn(() => []),
  watchMessage: jest.fn(),
  watchStatus: jest.fn(() => null),
  watchCanUndo: jest.fn(() => false),
  watchUndo: jest.fn(),
  setExerciseLabels: jest.fn(),
  isFitProcessed: jest.fn(),
  fetchAndParseExerciseSets: jest.fn(),
  getMuscleGroups: jest.fn(),
  getUnprocessedStrengthIds: jest.fn(),
  batchFetchOwedFitFiles: jest.fn(),
  getStrengthScreenData: jest.fn(),
  getMuscleDetail: jest.fn(),
  hasStrengthData: jest.fn(),
  readStrengthDocument: jest.fn(),
  importStrengthWorkout: jest.fn(),
};

export const sync = {
  cancelImport: jest.fn(),
  confirmImport: jest.fn(() => ({ started: false })),
  connectGarmin: jest.fn(async () => GarminKeyStatus.Unreachable),
  downloadEveryOriginalNow: jest.fn(),
  garminAccount: jest.fn(async () => undefined),
  garminSwapCheck: jest.fn(async () => FfiSwapState.Hidden),
  garminSwapMatch: jest.fn(async () => undefined),
  garminSwapReplace: jest.fn(async () => ({ outcome: FfiSwapOutcome.Failed })),
  garminSwapState: jest.fn(async () => FfiSwapState.Hidden),
  garminSwapUndo: jest.fn(async () => ({ outcome: FfiSwapOutcome.Failed })),
  garminUpdateSend: jest.fn(async () => ({ outcome: FfiSwapOutcome.Failed })),
  garminUpdateState: jest.fn(async () => FfiGarminUpdateState.Hidden),
  holdGarminKey: jest.fn(),
  importReadsName: jest.fn(() => false),
  pullGarminForActivity: jest.fn(() => false),
  scanWatchImport: jest.fn(),
  searchRemoteActivities: jest.fn(async () => ({
    status: FfiRemoteSearchStatus.Unavailable,
    rows: [],
    fetched: 0,
    capped: false,
  })),
  setBackfillCapLifted: jest.fn(),
  takeGarminReplacement: jest.fn(() => undefined),
  /** The development seed, answering the key of the ride it stored. */
  debugSeedSources: jest.fn((_kinds: FfiSourceKind[], _athleteId: string) => 'i90000001'),
  debugRejectSession: jest.fn(),
  setCatchUpFaster: jest.fn(),
  scanImport: jest.fn(),
  watchFiles: jest.fn(async () => []),
  setSyncCredentials: jest.fn(),
  clearSyncCredentials: jest.fn(),
  /** Forgets the Garmin key the engine holds. */
  clearGarminKey: jest.fn(),
  syncNow: jest.fn(),
  /** The closed engine pulls nothing. */
  pullAll: jest.fn(() => null),
  syncActivitiesWindow: jest.fn(),
  rangeCoverage: jest.fn(),
  libraryCoverage: jest.fn(),
  syncPowerCurve: jest.fn(),
  syncPaceCurve: jest.fn(),
  syncActivityIntervals: jest.fn(),
  syncCalendarEvents: jest.fn(),
  refreshCalendar: jest.fn(),
  syncActivityStreams: jest.fn(),
  syncActivityDetail: jest.fn(),
  syncTimeStreams: jest.fn(),
  /** Readying one activity's owed bodies, answering that it still owes them. */
  readyActivityBodies: jest.fn(async (_activityId: string) => false),
  cancelSync: jest.fn(),
  getSyncStatus: jest.fn(() => null),
  getBodiesStored: jest.fn(),
  /** No import was left running. */
  resumeImport: jest.fn(() => null),
  /** No import is running. */
  importProgress: jest.fn(() => ({
    phase: FfiImportPhase.Idle,
    seen: 0,
    stored: 0,
    alreadyStored: 0,
    linked: 0,
    ambiguous: 0,
    failed: 0,
    notActivity: 0,
    otherFormat: 0,
    skipped: 0,
    failures: [],
  })),
  importHistory: jest.fn(() => []),
  importSummary: jest.fn(() => undefined),
  importResult: jest.fn(() => undefined),
  importResultPage: jest.fn(() => []),
  importEntriesPage: jest.fn(() => undefined),
  dropImportScan: jest.fn(() => false),
};

/** Closed like the delegates: a read of a list answers an empty list, and the wellness window answers that nothing is known. */
export const fitness = {
  getPlanRace: jest.fn(() => undefined),
  getPlanReminderDays: jest.fn(() => []),
  startableEntries: jest.fn(() => []),
  getSummaryCardData: jest.fn(),
  getInsightsData: jest.fn(),
  getStartupData: jest.fn(),
  recordInsightOutcomes: jest.fn(),
  composeWidgetSnapshot: jest.fn(),
  setWidgetContext: jest.fn(),
  getZoneDistribution: jest.fn(),
  getFitnessScreenData: jest.fn(),
  getDailyActivityLoads: jest.fn(() => []),
  upsertWellness: jest.fn(),
  storeHealthPlatformReadings: jest.fn(async () => ({ changed: [] })),
  getWellnessDays: jest.fn(() => ({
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
  })),
  getPowerCurve: jest.fn(),
  getPaceCurve: jest.fn(),
  getBestEffortsData: jest.fn(),
  beginBestEffortsVisit: jest.fn(),
  seedDemoBestEffortsSeen: jest.fn(),
  getActivityIntervals: jest.fn(),
  getPlannedEvents: jest.fn(() => []),
  getUnlinkedReceived: jest.fn(() => []),
  getWeekPlan: jest.fn(() => []),
  weekPlanStepsFit: jest.fn(() => null),
  getWeekPlanScreen: jest.fn(() => null),
  getPlanExchange: jest.fn(() => ({
    hasAccount: false,
    on: false,
    leaving: false,
    toSend: 0,
    toRemove: 0,
    couldNotRemove: 0,
    alreadyThere: 0,
  })),
  getPlanExchangeOffer: jest.fn(() => ({
    coming: [],
    past: [],
    changed: [],
    pairings: 0,
    alreadyThere: 0,
  })),
  turnOnPlanExchange: jest.fn(),
  turnOffPlanExchange: jest.fn(),
  turnOffPlanExchangeAndRemove: jest.fn(),
  answerPlanEntry: jest.fn(),
  answerPlanEvent: jest.fn(),
  getPlanEntriesFromSaved: jest.fn(() => []),
  getPlanWeek: jest.fn(() => null),
  getPlanWeeks: jest.fn(() => null),
  sharePlanFile: jest.fn(() => ({ content: '', entries: 0, notInCalendar: 0 })),
  getPairCandidates: jest.fn(() => null),
  getOpenPastEntries: jest.fn(() => null),
  readWeekPlanSteps: jest.fn(() => []),
  getPlanLibrary: jest.fn(() => []),
  getPlanLibraryWorkout: jest.fn(() => null),
  savePlanWorkoutForReuse: jest.fn(() => null),
  saveStepsForReuse: jest.fn(() => null),
  readWorkoutFile: jest.fn(() => null),
  changePlanLibraryWorkout: jest.fn(() => null),
  deletePlanLibraryWorkout: jest.fn(),
  renamePlanLibraryWorkout: jest.fn(),
  duplicatePlanLibraryWorkout: jest.fn(() => null),
  getPlanTemplates: jest.fn(() => []),
  getPlanTemplate: jest.fn(() => null),
  createPlanTemplate: jest.fn(() => null),
  saveWeeksAsPlan: jest.fn(() => null),
  renamePlanTemplate: jest.fn(() => null),
  duplicatePlanTemplate: jest.fn(() => null),
  deletePlanTemplate: jest.fn(),
  setPlanTemplateWeeks: jest.fn(() => null),
  changePlanTemplateWeek: jest.fn(() => null),
  planUsePreview: jest.fn(() => null),
  getPlanUseRaces: jest.fn(() => []),
  changeWeekPlan: jest.fn(() => ({ before: [], after: [] })),
  changeWeekPlanAll: jest.fn(() => ({ before: [], after: [] })),
  undoWeekPlan: jest.fn(() => ({ before: [], after: [] })),
  weekPlanFill: jest.fn(),
  weekPlanFillWeeks: jest.fn(),
  weekPlanRelocation: jest.fn(),
  weekPlanRepeat: jest.fn(),
  weekPlanSeriesReach: jest.fn(),
  getWellnessSparklines: jest.fn(),
};

export const routes = {
  advanceRouteFollower: jest.fn(),
  followRoute: jest.fn(() => undefined),
  getRouteHistory: jest.fn(() => undefined),
  getFilteredGroupSummaries: jest.fn(),
  setRouteName: jest.fn(),
  liveRouteOverlaps: jest.fn(),
  getNearbyPlaces: jest.fn(() => []),
  getFittingPlaces: jest.fn(),
  getRoutePerformances: jest.fn(),
  excludeActivityFromRoute: jest.fn(),
  includeActivityInRoute: jest.fn(),
  getRoutesScreenData: jest.fn(),
  getRetiredCounts: jest.fn(),
  setRouteRepresentative: jest.fn(),
  resetRouteRepresentative: jest.fn(),
  getRouteDetailData: jest.fn(),
  getRouteDetailPerformance: jest.fn(),
  loadRouteDetailPerformance: jest.fn(),
};

export const detection = {
  startSectionDetection: jest.fn(),
  cancelSectionDetection: jest.fn(),
  pollSectionDetection: jest.fn(),
  pollSectionDetectionRun: jest.fn(),
  sectionDetectionAwaiting: jest.fn(),
  getSectionDetectionProgress: jest.fn(),
  setSectionConfig: jest.fn(),
  getSectionConfig: jest.fn(),
  setMatchStrictness: jest.fn(),
  getMatchStrictness: jest.fn(),
  forceRedetectSections: jest.fn(),
};

/** The remote link delegates: nothing linked, nothing connected. */
export const remote = {
  listLinkedDevices: jest.fn(() => []),
  removeLinkedDevice: jest.fn(() => false),
  disconnectLinkedDevice: jest.fn(() => false),
  disconnectLinkedConnection: jest.fn(() => false),
  renameLinkedDevice: jest.fn(() => false),
  setLinkedDeviceScope: jest.fn(() => false),
  recentWrites: jest.fn(() => []),
  putBackRemoteWrite: jest.fn(() => ({ refused: FfiPutBackRefusal.Gone, moved: '' })),
  linkedDevicesScreen: jest.fn(() => ({
    browsers: [],
    refusedToday: 0,
    relay: undefined,
    stun: undefined,
    helperServer: true,
    removed: [],
    needsRelink: false,
  })),
  clearRemovedLinks: jest.fn(),
  linkedRooms: jest.fn(() => []),
  relayForRoom: jest.fn(() => 'wss://auth.veloq.fit/link/'),
  setLinkEndpoints: jest.fn((relay?: string, stun?: string) => ({ relay, stun })),
  setLinkOnlyDirect: jest.fn(() => true),
  setLinkHelperServer: jest.fn(),
  probeRelay: jest.fn(async () => true),
  wakeRoom: jest.fn(() => undefined),
  wakeName: jest.fn(() => undefined),
  setWakeToken: jest.fn(),
  acceptOffer: jest.fn(),
  disconnectAll: jest.fn(),
  setInFront: jest.fn(),
  setDeviceName: jest.fn(),
  setDeviceSecret: jest.fn(() => true),
  replaceDeviceSecret: jest.fn(() => true),
  connectedClients: jest.fn(() => []),
  roomsConnectedDirectly: jest.fn(() => []),
  transferUnderWay: jest.fn(() => false),
  directListen: jest.fn(async () => undefined),
  directAddresses: jest.fn(() => []),
  directAnnouncement: jest.fn(() => undefined),
  beginPairing: jest.fn(async () => undefined),
  pairingAsk: jest.fn(() => null),
  phoneRequest: jest.fn(() => null),
  phoneSecret: jest.fn(() => null),
  phoneAnswer: jest.fn(() => true),
  phoneOpen: jest.fn(() => true),
  confirmPairingGranting: jest.fn(() => false),
  confirmPairingOnce: jest.fn(() => false),
  confirmPairingAsNew: jest.fn(() => false),
  cancelPairing: jest.fn(),
};

/** The activity delegates a screen test feeds its own answer through `withOverrides`. */
export const activities = {
  activityPlaces: jest.fn(async () => undefined),
  getGivenUpTracks: jest.fn(() => ({ tracks: [] })),
  getLibraryLabels: jest.fn(() => []),
  pairLift: jest.fn(async () => ({ ok: false, reason: 'notReady', detail: 'engine not ready' })),
  partLift: jest.fn(async () => ({ ok: false, reason: 'notReady', detail: 'engine not ready' })),
  recentHealthSessions: jest.fn(),
  removeHealthSession: jest.fn(),
  setActivityEdit: jest.fn(async () => false),
  setActivityLabels: jest.fn(),
  settleUnseenHealthSessions: jest.fn(),
  storeHealthSession: jest.fn(),
  storeHealthSessions: jest.fn(),
  getFeedFilterBounds: jest.fn(),
  getFeedDateSpan: jest.fn(),
  addActivities: jest.fn(),
  saveProvisionalActivity: jest.fn(),
  provisionalActivityId: jest.fn(),
  storePlanStepLog: jest.fn(() => false),
  activityNotification: jest.fn(),
  pulledRideEntry: jest.fn(),
  confirmPulledRidePosted: jest.fn(),
  getActivityIds: jest.fn(),
  getGpsFetchCandidates: jest.fn(),
  hasActivity: jest.fn(),
  getActivityCount: jest.fn(),
  getGpsTrack: jest.fn(),
  getPreviewTrack: jest.fn(),
  setTimeStreams: jest.fn(),
  getActivitiesMissingTimeStreams: jest.fn(),
  getActivityRecord: jest.fn(),
  getActivityAbsence: jest.fn(),
  getFeedCards: jest.fn(),
  searchFeedCards: jest.fn(),
  upsertActivityBodies: jest.fn(),
  getActivityNames: jest.fn(),
  setIntervalBody: jest.fn(),
  setCurveBody: jest.fn(),
  replaceCalendarEvents: jest.fn(),
  getActivityStreams: jest.fn(),
  detailStreamTypes: jest.fn(() => [...ENGINE_DETAIL_STREAM_TYPES]),
  removeActivity: jest.fn(),
  debugCloneActivity: jest.fn(),
  getActivityHighlightsBundle: jest.fn(),
  getActivityDetailData: jest.fn(),
  // The engine answers no pose until a test gives one, as it does for an activity it cannot pose.
  resolveTerrainPose: jest.fn(async () => undefined),
};

/** The section delegates, answering what the closed handle does: empty lists and `false` for a write. */
export const sections = {
  getSectionAreas: jest.fn(() => []),
  watchSectionBatch: jest.fn(async () => undefined),
  watchSectionHeld: jest.fn(() => null),
  watchSectionCounts: jest.fn(async () => undefined),
  watchSectionSetChoice: jest.fn(),
  watchSectionChoices: jest.fn(() => []),
  watchSectionList: jest.fn(async () => []),
  watchPlan: jest.fn(async () => undefined),
  watchSettings: jest.fn(() => undefined),
  setWatchSetting: jest.fn(() => false),
  getRetiredMapData: jest.fn(),
  getSectionCount: jest.fn(),
  getSectionSummaries: jest.fn(() => ({ totalCount: 0, summaries: [] })),
  getFilteredSectionSummaries: jest.fn(),
  getSectionById: jest.fn(),
  setSectionName: jest.fn(),
  setSectionIsLift: jest.fn(),
  getNamedCorridors: jest.fn(),
  removeNamedCorridor: jest.fn(),
  getWorkoutSections: jest.fn(() => []),
  excludeActivityFromSection: jest.fn(),
  includeActivityInSection: jest.fn(),
  getExcludedActivityIds: jest.fn(),
  excludeSectionLap: jest.fn(() => false),
  includeSectionLap: jest.fn(() => false),
  getSectionGeometryVersionPolyline: jest.fn(),
  unpinSection: jest.fn(() => false),
  getSectionDetailData: jest.fn(),
  getSectionHistory: jest.fn(() => []),
  getSectionDetailPerformance: jest.fn(),
  loadSectionDetailPerformance: jest.fn(),
  createSectionFromIndices: jest.fn(),
  deleteSection: jest.fn(),
  disableSection: jest.fn(() => false),
  enableSection: jest.fn(() => false),
  runSectionBoundsEdit: jest.fn(),
  getSectionExtensionTrack: jest.fn(),
  getLineVersion: jest.fn(),
  indexNewActivity: jest.fn(),
  runSectionMerge: jest.fn(),
  mergePreview: jest.fn(),
  acceptSection: jest.fn(),
  acceptAllSections: jest.fn(),
};

export const preview = {
  getPreviewCentres: jest.fn(),
  getPreviewCurrentSections: jest.fn(),
  startPreviewDetect: jest.fn(),
  pollPreviewDetect: jest.fn(),
  getPreviewProgress: jest.fn(),
  takePreviewResult: jest.fn(),
  cancelPreviewDetect: jest.fn(),
};

export const routeGroupingPreview = {
  runRouteGroupingPreview: jest.fn(),
  cancelRouteGroupingPreview: jest.fn(),
};

/** The preview screens' client, closed like the namespaces it is made of. */
export const previewClient = createPreviewClientStub();

/**
 * The namespaces above, each function answering through the same-named method
 * of the object `source` returns at the call. A suite that builds one fake
 * engine and hands it out through `getEngine` keeps that fake, and the code
 * under test still reaches it through the namespace it calls. A method the
 * fake lacks throws, as calling it on the fake itself would.
 */
export function namespacesOver(source: () => unknown): Record<string, Record<string, unknown>> {
  const over = (closed: Record<string, unknown>) =>
    Object.fromEntries(
      Object.entries(closed).map(([name, closedCall]) => [
        name,
        jest.fn((...args: unknown[]) => {
          const fake = source() as Record<string, unknown> | null | undefined;
          // No engine at all is the closed handle, which answers as the closed
          // namespace does; an engine that lacks the method is the fake's gap.
          if (fake == null) return (closedCall as (...a: unknown[]) => unknown)(...args);
          const method = fake[name];
          if (typeof method !== 'function') throw new TypeError(`${name} is not a function`);
          return method.apply(fake, args);
        }),
      ])
    );
  return {
    maps: over(maps),
    launch: over(launch),
    routesStatus: over(routesStatus),
    cutover: over(cutover),
    heatmap: over(heatmap),
    recordings: over(recordings),
    strength: over(strength),
    routes: over(routes),
    sync: over(sync),
    activities: over(activities),
    sections: over(sections),
    fitness: over(fitness),
    settings: over(settings),
    detection: over(detection),
    preview: over(preview),
    routeGroupingPreview: over(routeGroupingPreview),
    previewClient: over(previewClient),
  };
}

/**
 * The basemap tile store, closed. `setPath` is what launch hands it, and the
 * reads answer nothing so a caller falls through the way it does before the
 * path is set.
 */
export const basemap = {
  setPath: jest.fn(),
  setSourceTemplate: jest.fn(),
  setCompositeSource: jest.fn(),
  tileListener: jest.fn(() => undefined),
  regionalImageryCoversPoint: jest.fn(() => undefined),
  getCacheSize: jest.fn(() => Promise.resolve(0)),
  getSourceSize: jest.fn(() => Promise.resolve(0)),
  setBudget: jest.fn(() => Promise.resolve(0)),
  clearTiles: jest.fn(() => Promise.resolve(0)),
  clearUnpinnedTiles: jest.fn(() => Promise.resolve(0)),
  resetTileCounts: jest.fn(),
  tileCounts: jest.fn(() => []),
  flush: jest.fn(),
};

export const basemapStore = jest.fn(() => basemap);

/**
 * The stub with `overrides` applied. An override replaces the export it names
 * rather than merging into it, so a test that lists the engine methods it
 * expects to be touched still sees only its own.
 */
export function withOverrides(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    FfiCallKind,
    FfiUploadOutcome,
    FfiSwapState,
    PrSource,
    FitSource,
    Preset,
    FfiSourceAdd,
    FfiSourceKind,
    FfiPlanStay,
    FfiPlaceStatus,
    FfiActivityEditField,
    FfiRecordAccount,
    FfiHealthSessionOutcome_Tags,
    FfiProfileField,
    FfiSourceScheme,
    FfiSourceState,
    FfiDataKind,
    FfiAvailability,
    FfiNotifyTiming,
    FfiUpdateTiming,
    FfiStart,
    FfiSourceRun,
    FfiDisconnectApp_Tags,
    FfiProviderState,
    FfiProviderState_Tags,
    FfiProviderAction,
    FfiSkylineBasis,
    FfiStubVerdict,
    FfiSwapOutcome,
    SyncState,
    FfiSyncErrorReason,
    FfiHealthReadRequest,
    FfiSyncStep,
    FfiBackupScope,
    FfiExportTrimAround,
    FfiTrackStep,
    FfiGradeAdjustedWithheld,
    RecordScope,
    FfiGroupSort,
    FfiSportFamily,
    FfiFeedFigure,
    FfiIntervalKind,
    MapDistanceBand,
    EfficiencyDirection,
    FfiOffScale,
    FfiFollowStatus,
    FfiRemoteSearchStatus,
    FfiPutBackRefusal,
    FfiUnderPointKind,
    FfiHoldCause,
    FfiJobGroup,
    FfiRunUnit,
    FfiRunRole,
    FfiRunThing,
    FfiLogFilter,
    FfiLogSource,
    FfiJobState,
    FfiJobPlace,
    FfiJobSource,
    FfiJobNeeds,
    FfiJobWait,
    FfiJobControl,
    FfiJobFailureReason,
    FfiFailedKind,
    FfiControlReason,
    FfiJobCommandOutcome,
    FfiJobWait_Tags,
    FfiBackupFailureKind,
    FfiDestinationStep,
    FfiDestinationStep_Tags,
    FfiRunEnd,
    FfiRunEnd_Tags,
    FfiRunPart,
    FfiLibraryCheckVerdict,
    FfiControlReason_Tags,
    FfiJobCommandOutcome_Tags,
    FfiFollowDirection,
    FfiNearbyKind,
    FfiFitAnchor,
    FfiPlaceFit_Tags,
    FfiSectionSort,
    FfiSectionKind,
    FfiLoadMetric,
    FfiDayLoadStatus,
    FfiMaxHrSource,
    FfiThresholdField: ThresholdField,
    FfiThresholdSource: ThresholdSource,
    FfiZoneSource: ZoneSource,
    FfiPoolSwimState,
    FfiActivityChangeState,
    FfiPoolUnit,
    FfiCadenceUnit,
    FfiWeightUnit,
    FfiBarKind,
    FfiFixedKind,
    FfiFocusPhase,
    FfiFocusLoadingKind,
    FfiWatchLinkPhase,
    FfiWatchStage,
    FfiWatchAction,
    FfiWatchEntryState,
    FfiBestEffortKind,
    FfiStartOutcome,
    FfiInitOutcome,
    RangeCoverage,
    FfiThresholdPaceSource,
    GarminKeyStatus,
    FfiGarminPullPhase,
    FfiGarminHalt,
    FfiImportPhase,
    FfiImportClass,
    FfiImportReason,
    FfiImportAddition,
    FfiImportFilterKind,
    FfiImportOrigin,
    FfiImportRunState,
    FfiImportHalt_Tags,
    FfiWriterHolder,
    FfiPullTrigger,
    FfiRetiredPairLink,
    DisconnectReason,
    LinkWakePlatform,
    FfiReferenceSource,
    FfiPlannedCategory,
    FfiMayChange,
    FfiPlanOwner,
    FfiFitTerrain,
    FfiPlanEntryKind,
    FfiPairOrigin,
    FfiWeekPlanCommand,
    FfiWeekPlanCommand_Tags,
    FfiPlanAnchor,
    FfiPlanAnchor_Tags,
    FfiWeekPlanKind,
    FfiWeekPlanPriority,
    FfiWeekPlanField,
    FfiStandInField,
    FfiPlanTarget,
    FfiPlanLineKind,
    FfiTargetMetric,
    FfiAbsoluteUnits,
    FfiCatalogueEmptyReason_Tags,
    FfiDetectionHold_Tags,
    FfiMapEmptyReason_Tags,
    FfiPlanShareFormat,
    FfiPlanAnswer,
    FfiPlanAnswer_Tags,
    FfiEntryExchangeState,
    FfiEntryExchangeAnswer,
    FfiWatchStanding,
    FfiImportHalt,
    FfiBesideKind,
    FfiBesideFigureKind,
    FfiCorrelation_Tags,
    FfiGarminUpdateState,
    FfiPlanTargetMeasure,
    FfiStartableGroup,
    FfiTotalsBucket,
    FfiWatchChoice,
    FfiWeekPlanSource,
    EngineClient,
    validateCredentials,
    checkGarminKey,
    isRetryableInit,
    hasOpened,
    isRetryableStart,
    hasStarted,
    startOutcome,
    isRouteNameTakenError,
    decodeCoords,
    decodeCoordsFlat,
    createPreviewClientStub,
    takeFetchAndStoreResult,
    engine,
    elevation,
    streamBackfill,
    settings,
    connectivity,
    maps,
    launch,
    routesStatus,
    cutover,
    heatmap,
    recordings,
    strength,
    routes,
    sync,
    fitness,
    detection,
    activities,
    sections,
    remote,
    preview,
    routeGroupingPreview,
    previewClient,
    basemapStore,
    ...overrides,
  };
}
