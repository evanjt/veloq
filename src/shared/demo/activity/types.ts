// Demo fixture shapes that mirror the intervals.icu API response format exactly.
// Matching the real API shape keeps the app's demo path identical to live data.

export interface ApiActivity {
  id: string;
  start_date_local: string;
  type: string;
  name: string;
  description: string | null;
  distance: number;
  moving_time: number;
  elapsed_time: number;
  total_elevation_gain: number;
  total_elevation_loss: number;
  average_speed: number;
  max_speed: number;
  average_heartrate: number | null;
  max_heartrate: number | null;
  average_cadence: number | null;
  average_temp: number | null;
  calories: number;
  device_name: string;
  trainer: boolean;
  commute: boolean;
  icu_training_load: number | null;
  icu_intensity: number | null;
  icu_ftp: number | null;
  icu_average_watts: number | null;
  icu_weighted_avg_watts: number | null;
  icu_hr_zones: number[];
  /** Seconds in each heart rate zone, when the activity states them. */
  icu_hr_zone_times?: number[] | undefined;
  /** The upper edge of each power zone as a percent of `icu_ftp`, 999 for the open top */
  icu_power_zones: number[];
  icu_zone_times: { id: string; secs: number }[] | null;
  stream_types: string[];
  skyline_chart_bytes?: string | undefined;
}

export interface ApiWellness {
  id: string; // date string YYYY-MM-DD
  ctl?: number | undefined;
  atl?: number | undefined;
  rampRate?: number | undefined;
  ctlLoad: number;
  atlLoad: number;
  sportInfo: {
    type: string;
    eftp: number;
    wPrime: number;
    pMax: number;
  }[];
  weight: number | null;
  restingHR: number | null;
  hrv: number | null;
  hrvSDNN: number | null;
  sleepSecs: number | null;
  sleepScore: number | null;
  sleepQuality: number | null;
  steps: number | null;
  vo2max: number | null;
}

export interface ApiActivityMap {
  bounds: [[number, number], [number, number]];
  latlngs: [number, number][] | null;
  route: null;
  weather: null;
  /** Metres at each of `latlngs`, for a track whose ground demo knows. */
  heights?: number[] | null;
}

export interface ApiActivityStreams {
  time: number[];
  latlng?: [number, number][];
  heartrate?: number[];
  watts?: number[];
  altitude?: number[];
  fixed_altitude?: number[];
  cadence?: number[];
  distance?: number[];
  velocity_smooth?: number[];
  grade_smooth?: number[];
  temp?: number[];
}

export interface ApiAthlete {
  id: string;
  name: string;
  profile_medium: string | null;
  locale: string;
  timezone: string;
  icu_weight: number;
  icu_ftp: number;
  icu_lthr: number;
  icu_max_hr: number;
  icu_resting_hr: number;
}
