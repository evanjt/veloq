import { useMemo } from 'react';

import { freshValue, useRecordingStore } from '@/features/recording/stores/RecordingStore';
import { useClock } from '@/features/recording/hooks/useTimer';
import { heartRateKcalPerMinute } from '@/features/recording/lib/heartRateCalories';
import { liveFigures } from '@/features/recording/lib/recordingClock';
import { useCaloriesWeight } from '@/features/recording/hooks/useCaloriesWeight';

// MET values for calorie estimation
const MET_VALUES: Record<string, number> = {
  cycling: 8,
  running: 10,
  walking: 4,
  swimming: 7,
  default: 6,
};

function getMet(activityType: string): number {
  const lower = activityType.toLowerCase();
  if (lower.includes('ride') || lower.includes('cycling') || lower.includes('bike')) {
    return MET_VALUES.cycling;
  }
  if (lower.includes('run') || lower.includes('treadmill')) {
    return MET_VALUES.running;
  }
  if (lower.includes('walk') || lower.includes('hike')) {
    return MET_VALUES.walking;
  }
  if (lower.includes('swim')) {
    return MET_VALUES.swimming;
  }
  return MET_VALUES.default;
}

export function useRecordingMetrics(): {
  speed: number;
  avgSpeed: number;
  distance: number;
  heartrate: number;
  power: number;
  cadence: number;
  /** The last valid altitude reading, null before any fix has carried one. */
  elevation: number | null;
  elevationGain: number;
  calories: number;
  lapDistance: number;
  lapTime: number;
} {
  const streams = useRecordingStore((s) => s.streams);
  const latestSensor = useRecordingStore((s) => s.latestSensor);

  // A sensor going quiet is the absence of an update, so nothing in the store
  // marks it. The clock is what turns a held sample stale, and it has to be a
  // value the memo reads rather than a `Date.now()` in the render body.
  const nowMs = useClock();
  const totals = useRecordingStore((s) => s.totals);
  const laps = useRecordingStore((s) => s.laps);
  const activityType = useRecordingStore((s) => s.activityType);
  const status = useRecordingStore((s) => s.status);
  const startTime = useRecordingStore((s) => s.startTime);
  const stopTime = useRecordingStore((s) => s.stopTime);
  const pausedDuration = useRecordingStore((s) => s.pausedDuration);
  const pauseStart = useRecordingStore((s) => s._pauseStart);
  const { weightKg, ageYears, sex } = useCaloriesWeight();

  return useMemo(() => {
    const clock = {
      status,
      startTime,
      stopTime,
      pausedDuration,
      _pauseStart: pauseStart,
      streams,
      laps,
    };
    // The tiles read the sensors, not the recorded streams. A stream starts at
    // the first point, which outdoors waits for a GPS fix, so a connected
    // sensor would otherwise read 0 through the wait.
    const liveHeartrate = freshValue(latestSensor.heartrate, nowMs);
    const livePower = freshValue(latestSensor.power, nowMs);
    const liveCadence = freshValue(latestSensor.cadence, nowMs);

    const len = streams.time.length;
    if (len === 0) {
      return {
        speed: 0,
        avgSpeed: 0,
        distance: 0,
        heartrate: liveHeartrate,
        power: livePower,
        cadence: liveCadence,
        elevation: null,
        elevationGain: 0,
        calories: 0,
        lapDistance: 0,
        lapTime: 0,
      };
    }

    // Current values (last element in each stream)
    const lastIdx = len - 1;
    const speed = streams.speed[lastIdx] ?? 0;
    const distance = streams.distance[lastIdx] ?? 0;
    const heartrate = liveHeartrate;
    const power = livePower;
    const cadence = liveCadence;
    const elevation = totals.elevation.count > 0 ? totals.elevation.last : null;

    // Moving time is the clock the timer, notification and Live Activity show,
    // so a stretch with no fix still counts.
    const { movingSeconds, avgSpeed, lapTime } = liveFigures(clock, nowMs);

    // Accumulated per appended sample by the store. Rescanning the whole
    // altitude array here made the work over a ride quadratic.
    const elevationGain = totals.elevationGain;

    // Calories estimation. With a heart-rate sensor, use the HR-based energy
    // expenditure regression at the profile's age, or the assumed age when the
    // profile has no birth date. Without HR, fall back to
    // duration_hours * weight_kg * MET.
    const durationHours = movingSeconds / 3600;
    let calories: number;
    if (totals.heartrateCount >= 30) {
      const avgHr = totals.heartrateSum / totals.heartrateCount;
      const kcalPerMin = heartRateKcalPerMinute({
        avgHeartrate: avgHr,
        weightKg,
        ageYears,
        sex,
      });
      calories = Math.round(kcalPerMin * (movingSeconds / 60));
    } else {
      const met = getMet(activityType ?? 'Other');
      calories = Math.round(durationHours * weightKg * met);
    }

    // Lap metrics
    const lastLap = laps.length > 0 ? laps[laps.length - 1] : null;
    // The lap stores the stream index it was pressed at, so the in-progress lap
    // starts at the sample after it.
    const lapStartDistance =
      lastLap && lastLap.endIndex >= 0 ? (streams.distance[lastLap.endIndex] ?? 0) : 0;
    const lapDistance = distance - lapStartDistance;

    return {
      speed,
      avgSpeed,
      distance,
      heartrate,
      power,
      cadence,
      elevation,
      elevationGain,
      calories,
      lapDistance,
      lapTime,
    };
  }, [
    streams,
    latestSensor,
    nowMs,
    totals,
    laps,
    activityType,
    status,
    startTime,
    stopTime,
    pausedDuration,
    pauseStart,
    weightKg,
    ageYears,
    sex,
  ]);
}
