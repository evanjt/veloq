import { createSeededRandom } from '@/shared/demo/random';
import { haversineDistance } from '@/shared/geo/distance';

import type { ApiActivityStreams } from './types';
import { getActivity } from './activities';
import { getActivityMap } from './maps';
import { HEART_RATE_CEILING, HEART_RATE_FLOOR, heartRateLevel } from './heartRate';

/**
 * Seconds at each point of `track`, covered at the activity's average speed.
 * An activity with no distance or no moving time spreads its moving time, or
 * one second a point, over the track's own length.
 *
 * A lap time is the stream's gap between two points of the track, so the time
 * follows the ground covered rather than the count of points. A fixed step per
 * point makes a sparse stretch of track, a gap of a kilometre between two
 * samples, read as hundreds of kilometres an hour, and every section on it a
 * record for whichever ride holds the sparsest track.
 */
function timeAlongTrack(track: [number, number][], distance: number, movingTime: number): number[] {
  const along: number[] = [];
  let length = 0;
  let previous: [number, number] | undefined;
  for (const point of track) {
    if (previous) length += haversineDistance(...previous, ...point);
    along.push(length);
    previous = point;
  }
  const seconds = movingTime > 0 ? movingTime : track.length - 1;
  const metres = distance > 0 && movingTime > 0 ? distance : length;
  const speed = metres > 0 && seconds > 0 ? metres / seconds : 1;
  // A recorded stream gains at least a second a sample, so points closer than a
  // second's ride apart take the next second and the stream rejoins the ground
  // covered at the next gap wide enough.
  const times: number[] = [];
  let last = -1;
  for (const metresAlong of along) {
    last = Math.max(last + 1, Math.round(metresAlong / speed));
    times.push(last);
  }
  return times;
}

export function getActivityStreams(id: string): ApiActivityStreams | null {
  const activity = getActivity(id);
  if (!activity) return null;

  // Create activity-seeded random for reproducible stream data
  const streamRandom = createSeededRandom(id + '-streams');

  const duration = activity.moving_time;
  // The track is what the engine stores, and it refuses to compute a lap time
  // when the time stream is not the same length (persistence/sections/mod.rs).
  // So a tracked activity takes its resolution from the track, not from a rate.
  const map = getActivityMap(id, false);
  const track = map?.latlngs ?? null;
  const heights = map?.heights ?? null;
  const points = track ? track.length : Math.min(Math.max(Math.round(duration / 5), 100), 1000); // ~5 sec intervals
  const interval = Math.ceil(duration / points);

  const streams: ApiActivityStreams = {
    time: track
      ? timeAlongTrack(track, activity.distance, duration)
      : Array.from({ length: points }, (_, i) => i * interval),
  };

  // Heart rate stream - always include for activities with HR data
  const baseHr = activity.average_heartrate || 140; // Default to 140 if not set
  // The profile is shifted so the stream's mean is the activity's stated average.
  const level = streams.time.map(
    (t) => heartRateLevel(t / duration, baseHr) + (streamRandom() - 0.5) * 10
  );
  const shift = baseHr - level.reduce((sum, v) => sum + v, 0) / level.length;
  streams.heartrate = level.map((v) =>
    Math.round(Math.max(HEART_RATE_FLOOR, Math.min(HEART_RATE_CEILING, v + shift)))
  );

  // Power stream (for rides)
  if (activity.type === 'Ride' || activity.type === 'VirtualRide') {
    const ftp = activity.icu_ftp || 250;
    streams.watts = streams.time.map((t) => {
      const progress = t / duration;
      // Create some intervals/variability
      const intervalPhase = Math.sin(progress * Math.PI * 8) * 0.2;
      const base = ftp * (0.65 + intervalPhase);
      return Math.round(Math.max(50, base + (streamRandom() - 0.5) * ftp * 0.3));
    });
  }

  // GPS stream - only for outdoor activities with routes
  if (activity.stream_types?.includes('latlng') && track && track.length > 0) {
    streams.latlng = streams.time.map((_, i) => track[Math.min(i, track.length - 1)]);
  }

  // Altitude stream - generate realistic elevation profile
  if (activity.stream_types?.includes('altitude')) {
    const maxElev = activity.total_elevation_gain || 100;
    const baseAltitude = 50; // Starting altitude in meters

    // Create a more realistic elevation profile with multiple hills
    // A track with known ground reads its heights, the ones the engine stores.
    streams.altitude = streams.time.map((t, i) => {
      if (heights) return heights[Math.min(i, heights.length - 1)] ?? 0;
      const progress = t / duration;
      // Multiple hills with different frequencies
      const hill1 = Math.sin(progress * Math.PI * 2) * (maxElev / 3);
      const hill2 = Math.sin(progress * Math.PI * 4 + 1) * (maxElev / 4);
      const hill3 = Math.sin(progress * Math.PI * 6 + 2) * (maxElev / 6);
      const noise = (streamRandom() - 0.5) * 5;
      return Math.round(Math.max(0, baseAltitude + hill1 + hill2 + hill3 + noise));
    });

    // Also create fixed_altitude (same as altitude for demo)
    streams.fixed_altitude = [...streams.altitude];

    // Grade stream - derivative of altitude over horizontal distance
    if (activity.stream_types?.includes('grade_smooth') && streams.altitude.length > 1) {
      const dist = activity.distance || 10000;
      const stepDist = dist / streams.altitude.length;
      const altitude = streams.altitude;
      streams.grade_smooth = altitude.map((alt, i) => {
        if (i === 0) return 0;
        const dAlt = alt - altitude[i - 1];
        const grade = (dAlt / stepDist) * 100;
        return Math.round(Math.max(-25, Math.min(25, grade)) * 10) / 10;
      });
    }
  }

  // Cadence stream - always include for cycling and running
  if (activity.type === 'Ride' || activity.type === 'VirtualRide') {
    const baseCadence = activity.average_cadence || 85;
    streams.cadence = streams.time.map((t) => {
      const progress = t / duration;
      // Simulate cadence variation (lower on climbs, higher on descents)
      const hillEffect = Math.sin(progress * Math.PI * 2) * 5;
      const variation = (streamRandom() - 0.5) * 8;
      return Math.round(Math.max(60, Math.min(120, baseCadence + hillEffect + variation)));
    });
  } else if (activity.type === 'Run') {
    // The generator stands in for the engine's stream read, which gives a
    // run's cadence in steps a minute, twice the strides the activity stores.
    const baseCadence = (activity.average_cadence || 85) * 2;
    streams.cadence = streams.time.map(() => {
      const variation = (streamRandom() - 0.5) * 6;
      return Math.round(Math.max(150, Math.min(190, baseCadence + variation)));
    });
  }

  // Velocity/speed stream
  if (activity.average_speed) {
    streams.velocity_smooth = streams.time.map((t) => {
      const progress = t / duration;
      // Slower on uphills, faster on downhills
      const hillEffect = -Math.sin(progress * Math.PI * 2) * (activity.average_speed * 0.15);
      const variation = (streamRandom() - 0.5) * 2;
      return Math.max(1, activity.average_speed + hillEffect + variation);
    });
  }

  // Distance stream - cumulative distance over time (required for charts)
  // This is the X-axis for most activity charts
  // Derived from velocity to ensure monotonically increasing values
  if (activity.distance && streams.velocity_smooth && streams.time.length > 1) {
    const totalDistance = activity.distance;
    // Calculate cumulative distance from velocity
    const rawDistance: number[] = [0];
    for (let i = 1; i < streams.time.length; i++) {
      const dt = streams.time[i] - streams.time[i - 1];
      const avgVelocity = (streams.velocity_smooth[i] + streams.velocity_smooth[i - 1]) / 2;
      rawDistance.push(rawDistance[i - 1] + avgVelocity * dt);
    }
    // Scale to match actual total distance
    const calculatedTotal = rawDistance[rawDistance.length - 1];
    const scale = calculatedTotal > 0 ? totalDistance / calculatedTotal : 1;
    streams.distance = rawDistance.map((d) => Math.round(d * scale));
  } else if (activity.distance) {
    // Fallback: linear distance progression
    const totalDistance = activity.distance;
    streams.distance = streams.time.map((t) => {
      const progress = t / duration;
      return Math.round(totalDistance * progress);
    });
  }

  return streams;
}

/**
 * The time streams worth storing for a batch of demo activities.
 *
 * The engine computes a lap time only when the stream is the stored track's
 * length, so one that is not is dropped here rather than written to be ignored.
 */
export function storableTimeStreams(
  ids: readonly string[],
  timesFor: (id: string) => number[] | undefined,
  storedTrackLength: ReadonlyMap<string, number>
): { activityId: string; times: number[] }[] {
  const storable: { activityId: string; times: number[] }[] = [];
  for (const activityId of ids) {
    const times = timesFor(activityId) ?? [];
    if (times.length === 0) continue;
    if (times.length !== storedTrackLength.get(activityId)) continue;
    storable.push({ activityId, times });
  }
  return storable;
}
