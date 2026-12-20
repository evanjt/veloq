/** The shapes the Apple Health native module returns. */

/** One page of an anchored read: what changed since the anchor asked for. */
export interface AppleNativePage {
  /** Each session as JSON text, in the engine's session shape. */
  sessions: string[];
  /** The UUIDs of workouts deleted since the anchor. */
  deleted: string[];
  /** The anchor that follows this page. */
  anchor: string;
  /** More changes wait behind `anchor`. */
  more: boolean;
}

/** One reading, with the offset of the zone it was taken in. */
export interface AppleReading {
  unix: number;
  value: number;
  utcOffsetSecs: number;
}

/** One interval of the asleep stages (core, deep, REM or unspecified). */
export interface AppleSleepInterval {
  startUnix: number;
  endUnix: number;
  utcOffsetSecs: number;
}

export interface AppleWellnessRead {
  /** Beats per minute. */
  restingHr: AppleReading[];
  /** Milliseconds. */
  sdnn: AppleReading[];
  /** Kilograms. */
  bodyMass: AppleReading[];
  sleep: AppleSleepInterval[];
  /** Step counts, one reading per local day. */
  steps?: AppleReading[];
}
