/**
 * Chart configuration types for activity detail screen
 */

import type { TFunction } from 'i18next';
import type { ActivityStreams, ActivityType } from '@/types';
import type { MaterialCommunityIcons } from '@expo/vector-icons';
import type { ComponentProps } from 'react';
import type { FfiCadenceUnit } from 'veloqrs';
import {
  celsiusToFahrenheit,
  formatDecimal,
  formatMinSec,
  KM_TO_MI,
  M_TO_FT,
  MPS_TO_KPH,
  paceUnitLabel,
  swimPaceUnitLabel,
  YARDS_100_IN_METRES,
} from '@/shared/format';
import { isSwimmingActivity, readsAsPace } from '@/shared/activity/activityUtils';
import { paceMinutesFromSample } from '@/shared/math/kinematics';
import type { ChartStream } from '@/theme';
import { DEFAULT_AUTO_PAUSE_KMH, stoppedSpeedMs } from '@/features/recording/light';
import { cadenceUnitLabel } from './cadenceUnit';

// Used when no activity is loaded: the lowest stop speed, walking's.
const FLOOR_STOPPED_MS = DEFAULT_AUTO_PAUSE_KMH.walking / 3.6;

/** Icon name type from MaterialCommunityIcons */
type IconName = ComponentProps<typeof MaterialCommunityIcons>['name'];

/** Available chart type IDs */
export type ChartTypeId =
  | 'power'
  | 'heartrate'
  | 'cadence'
  | 'speed'
  | 'pace'
  | 'gap'
  | 'elevation'
  | 'grade'
  | 'wbal'
  | 'distance'
  | 'temp'
  | 'weather_temp'
  | 'feels_like'
  | 'wind'
  | 'gust'
  | 'moving_time'
  | 'elapsed_time';

/** Chart type configuration */
export interface ChartConfig {
  /** Unique identifier */
  id: ChartTypeId;
  /** Display label */
  label: string;
  /** Icon name (MaterialCommunityIcons) */
  icon: IconName;
  /** The stream colour it is drawn and keyed in, resolved per theme by `chartStreamColour` */
  stream: ChartStream;
  /** Stream key in activity data */
  streamKey?: string;
  /** Unit (metric/imperial) */
  unit?: string;
  /** Imperial unit */
  unitImperial?: string;
  /** Metric unit */
  unitMetric?: string;
  /** Get stream from activity data */
  getStream?: (streams: ActivityStreams) => Float64Array | undefined;
  /** Convert value to imperial units */
  convertToImperial?: (value: number) => number;
  /** Format value for display */
  formatValue?: (value: number, metric: boolean) => string;
  /** How to compute the default chip value. Default: 'avg' */
  defaultMetric?: 'avg' | 'gain';
  /** A quantity measured from zero, whose lane starts at zero rather than at its lowest sample. */
  zeroBased?: boolean;
  /**
   * How its lane draws it: `context` is a grey area under its edge, for the
   * ground and the air the effort happened in; `signed` fills either side of
   * zero. Absent, it is a line in its stream colour.
   */
  lane?: 'context' | 'signed';
  /**
   * A bearing series, in degrees, read alongside this stream: a scrub names the
   * compass point of the sample it reads. The bearing is never drawn, since it
   * wraps at 360 and a line of it would jump.
   */
  bearing?: (streams: ActivityStreams) => Float64Array | undefined;
  /**
   * A speed series in km/h, or a pace series in minutes per `perMetres`. Its
   * average is taken over moving samples as the mean speed, and a pace series
   * also leaves stops out of its y extent, since a stop reads as pace 0.
   */
  motion?: ({ kind: 'speed' } | { kind: 'pace'; perMetres: number }) & {
    /** Speed (m/s) under which a sample is a stop. */
    stoppedBelowMs: number;
  };
}

type ChartTypeKey =
  | 'chartTypes.power'
  | 'chartTypes.hr'
  | 'chartTypes.cad'
  | 'chartTypes.speed'
  | 'chartTypes.pace'
  | 'chartTypes.gap'
  | 'chartTypes.elev'
  | 'chartTypes.grade'
  | 'chartTypes.wbal'
  | 'chartTypes.temp'
  | 'chartTypes.airTemp'
  | 'chartTypes.feels'
  | 'chartTypes.wind'
  | 'chartTypes.gust';

/** The translation of each stream's short name, where one exists. */
const CHART_LABEL_KEYS: Partial<Record<ChartTypeId, ChartTypeKey>> = {
  power: 'chartTypes.power',
  heartrate: 'chartTypes.hr',
  cadence: 'chartTypes.cad',
  speed: 'chartTypes.speed',
  pace: 'chartTypes.pace',
  gap: 'chartTypes.gap',
  elevation: 'chartTypes.elev',
  grade: 'chartTypes.grade',
  wbal: 'chartTypes.wbal',
  temp: 'chartTypes.temp',
  weather_temp: 'chartTypes.airTemp',
  feels_like: 'chartTypes.feels',
  wind: 'chartTypes.wind',
  gust: 'chartTypes.gust',
};

/** A stream's short name in the app language, the untranslated label where it has none. */
export function chartTypeLabel(config: ChartConfig, t: TFunction): string {
  const key = CHART_LABEL_KEYS[config.id];
  return key ? t(key) : config.label;
}

type LaneNameKey =
  | 'activity.power'
  | 'activity.heartRate'
  | 'activity.stats.cadence'
  | 'activity.stats.speed'
  | 'activity.stats.pace'
  | 'chartTypes.gap'
  | 'recording.fields.elevation'
  | 'chartTypes.grade'
  | 'chartTypes.wbal'
  | 'activity.stats.temperature'
  | 'chartTypes.airTemperature'
  | 'activity.stats.feelsLikeLabel'
  | 'activity.stats.wind'
  | 'chartTypes.windGust';

/** The translation of each stream's full name, which titles its lane. */
const LANE_NAME_KEYS: Partial<Record<ChartTypeId, LaneNameKey>> = {
  power: 'activity.power',
  heartrate: 'activity.heartRate',
  cadence: 'activity.stats.cadence',
  speed: 'activity.stats.speed',
  pace: 'activity.stats.pace',
  gap: 'chartTypes.gap',
  elevation: 'recording.fields.elevation',
  grade: 'chartTypes.grade',
  wbal: 'chartTypes.wbal',
  temp: 'activity.stats.temperature',
  weather_temp: 'chartTypes.airTemperature',
  feels_like: 'activity.stats.feelsLikeLabel',
  wind: 'activity.stats.wind',
  gust: 'chartTypes.windGust',
};

/** Where a lane's data comes from, for the streams that name it: the device's sensor or intervals.icu's weather. */
const LANE_SOURCE_KEYS: Partial<
  Record<ChartTypeId, 'activity.stats.deviceSensor' | 'activity.stats.intervalsIcu'>
> = {
  temp: 'activity.stats.deviceSensor',
  weather_temp: 'activity.stats.intervalsIcu',
  feels_like: 'activity.stats.intervalsIcu',
  wind: 'activity.stats.intervalsIcu',
  gust: 'activity.stats.intervalsIcu',
};

/**
 * A stream's full name in the app language, the short name where it has none.
 * A temperature or wind lane ends with its source, so the device's temperature
 * and the weather's cannot be mistaken.
 */
export function chartLaneName(config: ChartConfig, t: TFunction): string {
  const key = LANE_NAME_KEYS[config.id];
  const name = key ? t(key) : chartTypeLabel(config, t);
  const source = LANE_SOURCE_KEYS[config.id];
  return source ? t('chartTypes.withSource', { name, source: t(source) }) : name;
}

/** Chart configuration registry - labels kept short for compact chip display */
export const CHART_CONFIGS: Record<ChartTypeId, ChartConfig> = {
  power: {
    id: 'power',
    label: 'Power',
    icon: 'lightning-bolt',
    stream: 'power',
    streamKey: 'watts',
    unit: 'W',
    zeroBased: true,
    getStream: (streams) => streams.watts,
    formatValue: (v) => formatDecimal(v, 0),
  },
  heartrate: {
    id: 'heartrate',
    label: 'HR',
    icon: 'heart-pulse',
    stream: 'heartrate',
    streamKey: 'heartrate',
    unit: 'bpm',
    getStream: (streams) => streams.heartrate,
    formatValue: (v) => formatDecimal(v, 0),
  },
  cadence: {
    id: 'cadence',
    label: 'Cad',
    icon: 'rotate-3d',
    stream: 'cadence',
    streamKey: 'cadence',
    // The unit is the sport's, which the engine names: see `chartConfigsFor`.
    zeroBased: true,
    getStream: (streams) => streams.cadence,
    formatValue: (v) => formatDecimal(v, 0),
  },
  speed: {
    id: 'speed',
    label: 'Speed',
    icon: 'speedometer',
    stream: 'speed',
    streamKey: 'velocity_smooth',
    unit: 'km/h',
    unitImperial: 'mph',
    zeroBased: true,
    // velocity_smooth is in m/s
    getStream: (streams) => streams.velocity_smooth?.map((v) => v * MPS_TO_KPH),
    convertToImperial: (v) => v * KM_TO_MI, // km/h to mph
    formatValue: (v) => formatDecimal(v, 1),
    motion: { kind: 'speed', stoppedBelowMs: FLOOR_STOPPED_MS },
  },
  pace: {
    id: 'pace',
    label: 'Pace',
    icon: 'clock-outline',
    stream: 'pace',
    unit: paceUnitLabel(true),
    unitImperial: paceUnitLabel(false),
    // Pace is derived from velocity_smooth (m/s -> min/km or min/mi)
    getStream: (streams) => {
      if (!streams.velocity_smooth) return undefined;
      return streams.velocity_smooth.map((v) => paceMinutesFromSample(v));
    },
    convertToImperial: (v) => v / KM_TO_MI, // min/km to min/mi
    formatValue: (v) => formatMinSec(v * 60),
    motion: { kind: 'pace', perMetres: 1000, stoppedBelowMs: FLOOR_STOPPED_MS },
  },
  elevation: {
    id: 'elevation',
    label: 'Elev',
    icon: 'terrain',
    stream: 'elevation',
    streamKey: 'altitude',
    unit: 'm',
    unitImperial: 'ft',
    getStream: (streams) => streams.altitude,
    convertToImperial: (v) => v * M_TO_FT,
    formatValue: (v) => formatDecimal(v, 0),
    defaultMetric: 'gain',
    lane: 'context',
  },
  grade: {
    id: 'grade',
    label: 'Grade',
    icon: 'slope-uphill',
    stream: 'grade',
    streamKey: 'grade_smooth',
    unit: '%',
    lane: 'signed',
    getStream: (streams) => streams.grade_smooth,
    formatValue: (v) => formatDecimal(v, 1),
  },
  wbal: {
    id: 'wbal',
    label: "W'bal",
    icon: 'flash-outline',
    stream: 'wbal',
    unit: 'kJ',
    zeroBased: true,
    // Sourced from intervals.icu's `w_bal` stream (joules). Displayed in kJ.
    getStream: (streams) => streams.wbal?.map((j) => j / 1000),
    formatValue: (v) => formatDecimal(v, 0),
  },
  gap: {
    id: 'gap',
    label: 'GAP',
    icon: 'trending-up',
    stream: 'gap',
    unit: paceUnitLabel(true),
    unitImperial: paceUnitLabel(false),
    // Sourced from intervals.icu's `ga_velocity` stream (m/s), converted to
    // min/km at parse time.
    getStream: (streams) => streams.gap,
    convertToImperial: (v) => v / KM_TO_MI,
    formatValue: (v) => formatMinSec(v * 60),
    motion: { kind: 'pace', perMetres: 1000, stoppedBelowMs: FLOOR_STOPPED_MS },
  },
  distance: {
    id: 'distance',
    label: 'Dist',
    icon: 'map-marker-distance',
    stream: 'distance',
    unit: 'km',
    unitImperial: 'mi',
    getStream: (streams) => streams.distance?.map((d) => d / 1000),
    convertToImperial: (v) => v * KM_TO_MI,
    formatValue: (v) => formatDecimal(v, 2),
  },
  temp: {
    id: 'temp',
    label: 'Temp',
    icon: 'thermometer',
    stream: 'temp',
    streamKey: 'temp',
    unit: '°C',
    unitImperial: '°F',
    getStream: (streams) => streams.temp,
    convertToImperial: celsiusToFahrenheit,
    formatValue: (v) => formatDecimal(v, 0),
    lane: 'context',
  },
  weather_temp: {
    id: 'weather_temp',
    label: 'Air',
    icon: 'thermometer',
    stream: 'temp',
    streamKey: 'weather_temp',
    unit: '°C',
    unitImperial: '°F',
    getStream: (streams) => streams.weather_temp,
    convertToImperial: celsiusToFahrenheit,
    formatValue: (v) => formatDecimal(v, 0),
    lane: 'context',
  },
  feels_like: {
    id: 'feels_like',
    label: 'Feels',
    icon: 'thermometer-lines',
    stream: 'temp',
    streamKey: 'feels_like',
    unit: '°C',
    unitImperial: '°F',
    getStream: (streams) => streams.feels_like,
    convertToImperial: celsiusToFahrenheit,
    formatValue: (v) => formatDecimal(v, 0),
    lane: 'context',
  },
  wind: {
    id: 'wind',
    label: 'Wind',
    icon: 'weather-windy',
    stream: 'temp',
    streamKey: 'wind_speed',
    unit: 'km/h',
    unitImperial: 'mph',
    zeroBased: true,
    // wind_speed is in m/s, as the Conditions card reads it
    getStream: (streams) => streams.wind_speed?.map((v) => v * MPS_TO_KPH),
    bearing: (streams) => streams.wind_deg,
    convertToImperial: (v) => v * KM_TO_MI, // km/h to mph
    formatValue: (v) => formatDecimal(v, 1),
    lane: 'context',
  },
  gust: {
    id: 'gust',
    label: 'Gust',
    icon: 'weather-windy-variant',
    stream: 'temp',
    streamKey: 'wind_gust',
    unit: 'km/h',
    unitImperial: 'mph',
    zeroBased: true,
    getStream: (streams) => streams.wind_gust?.map((v) => v * MPS_TO_KPH),
    convertToImperial: (v) => v * KM_TO_MI,
    formatValue: (v) => formatDecimal(v, 1),
    lane: 'context',
  },
  moving_time: {
    id: 'moving_time',
    label: 'Moving time',
    icon: 'clock-outline',
    stream: 'time',
  },
  elapsed_time: {
    id: 'elapsed_time',
    label: 'Elapsed time',
    icon: 'clock',
    stream: 'time',
  },
};

// Primary chart types to show in selector. The lanes the layout editor offers are these.
export const PRIMARY_CHART_IDS: ChartTypeId[] = [
  'power',
  'heartrate',
  'cadence',
  'speed',
  'pace',
  'gap',
  'elevation',
  'grade',
  'wbal',
  'temp',
  'weather_temp',
  'feels_like',
  'wind',
  'gust',
];

/**
 * Which of speed and pace a sport reads, the other never offered beside it: a
 * run, a walk and a swim read pace, every other sport speed. They are the one
 * measurement inverted, so both at once is the same line twice.
 */
function motionChartFor(type: ActivityType): 'speed' | 'pace' {
  return readsAsPace(type) ? 'pace' : 'speed';
}

/**
 * The streams an activity offers: each primary chart with data, and speed or
 * pace as the sport reads it. `configs` are the sport's, `chartConfigsFor`
 * by default, so a swim offers its pace per 100.
 */
export function getAvailableCharts(
  streams: ActivityStreams,
  type: ActivityType,
  configs: Record<ChartTypeId, ChartConfig> = chartConfigsFor(type)
): ChartConfig[] {
  const available: ChartConfig[] = [];
  const skipped = motionChartFor(type) === 'pace' ? 'speed' : 'pace';

  // Only check primary chart types (excludes duplicates like watts, altitude)
  for (const chartId of PRIMARY_CHART_IDS) {
    if (chartId === skipped) continue;
    const config = configs[chartId];
    if (!config) continue;

    // Use getStream to check if data exists
    if (config.getStream) {
      const data = config.getStream(streams);
      if (data && data.length > 0) {
        available.push(config);
      }
    } else if (config.streamKey) {
      // Fallback to streamKey check
      const data =
        streams[
          config.streamKey as Exclude<keyof ActivityStreams, 'noElevation' | 'elevationOwed'>
        ];
      if (data && data.length > 0) {
        available.push(config);
      }
    }
  }

  return available;
}

/** Swim pace per 100 m, per 100 yd for an imperial athlete. */
const SWIM_PACE_CONFIG: ChartConfig = {
  ...CHART_CONFIGS.pace,
  unit: swimPaceUnitLabel(true),
  unitImperial: swimPaceUnitLabel(false),
  getStream: (streams) => streams.velocity_smooth?.map((v) => paceMinutesFromSample(v, 100)),
  convertToImperial: (v) => (v * YARDS_100_IN_METRES) / 100,
  motion: { kind: 'pace', perMetres: 100, stoppedBelowMs: FLOOR_STOPPED_MS },
};

const SWIM_CHART_CONFIGS: Record<ChartTypeId, ChartConfig> = {
  ...CHART_CONFIGS,
  pace: SWIM_PACE_CONFIG,
};

function withStopSpeed(
  configs: Record<ChartTypeId, ChartConfig>,
  stoppedBelowMs: number
): Record<ChartTypeId, ChartConfig> {
  const out = { ...configs };
  for (const id of Object.keys(out) as ChartTypeId[]) {
    const motion = out[id].motion;
    if (motion) out[id] = { ...out[id], motion: { ...motion, stoppedBelowMs } };
  }
  return out;
}

const configsByKey = new Map<string, Record<ChartTypeId, ChartConfig>>();

/**
 * The chart configs for a sport: a swim reads pace per 100 rather than per km,
 * the speed and pace series treat a sample under the sport's auto-pause
 * default as a stop, and cadence is labelled in the unit the engine gave the
 * series in, unlabelled until the engine has named it. Memoised so the
 * identity is stable across renders.
 */
export function chartConfigsFor(
  type: ActivityType,
  cadenceUnit?: FfiCadenceUnit
): Record<ChartTypeId, ChartConfig> {
  const swim = isSwimmingActivity(type);
  const stoppedBelowMs = stoppedSpeedMs(type);
  const key = `${swim ? 'swim' : 'base'}:${stoppedBelowMs}:${cadenceUnit ?? ''}`;
  let configs = configsByKey.get(key);
  if (!configs) {
    configs = withStopSpeed(swim ? SWIM_CHART_CONFIGS : CHART_CONFIGS, stoppedBelowMs);
    if (cadenceUnit != null) {
      configs.cadence = { ...configs.cadence, unit: cadenceUnitLabel(cadenceUnit) };
    }
    configsByKey.set(key, configs);
  }
  return configs;
}
