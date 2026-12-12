import type { ApiActivity } from './types';
import { getDemoReferenceDate, formatLocalISOString } from '@/shared/demo/random';
import { addLocalDays } from '@/shared/time/localDay';
import { hrZoneTimes } from './heartRate';
import { demoRoutes } from '@/shared/demo/routes/routes';

/** Past the default six-month range, which is 180 days. */
const OLD_RECORD_DAYS_AGO = 200;
const OLD_RECORD_MOVING_TIME = 9000;

/** The share a recomputed speed may differ from the stated one before the time moves instead. */
const SPEED_TOLERANCE = 0.25;

/**
 * An activity states the length of the track it draws. Its moving time stays
 * when that gives a speed near the stated one, so a fixture that depends on its
 * time keeps it; otherwise the speed stays and the time follows the distance.
 */
function fitToRoute<T extends ApiActivity & { _routeId: string | null }>(activity: T): T {
  const route = demoRoutes.find((r) => r.id === activity._routeId);
  if (!route || route.distance <= 0 || activity.moving_time <= 0) return activity;
  const stated = activity.average_speed;
  const speed = route.distance / activity.moving_time;
  if (!stated || Math.abs(speed / stated - 1) <= SPEED_TOLERANCE) {
    return { ...activity, distance: route.distance, average_speed: speed };
  }
  const movingTime = Math.round(route.distance / stated);
  return {
    ...activity,
    distance: route.distance,
    moving_time: movingTime,
    elapsed_time: Math.round((activity.elapsed_time * movingTime) / activity.moving_time),
    average_speed: route.distance / movingTime,
  };
}

/**
 * The engine reads an activity's zone times from its body, and the demo stores
 * no heart rate stream for it, so an activity with heart rate carries the times
 * its stream implies.
 */
function withHrZoneTimes<T extends ApiActivity>(activity: T): T {
  if (!activity.average_heartrate || !activity.stream_types?.includes('heartrate')) return activity;
  if (!activity.icu_hr_zones?.length) return activity;
  return {
    ...activity,
    icu_hr_zone_times: hrZoneTimes(
      activity.icu_hr_zones,
      activity.average_heartrate,
      activity.moving_time
    ),
  };
}

// Permanent demo-test-N ids so e2e flows can target activities regardless of reference date.
export function generateStableTestActivities(): (ApiActivity & { _routeId: string | null })[] {
  const referenceDate = getDemoReferenceDate();

  // Create activities for recent days with stable IDs
  const stableActivities: (ApiActivity & { _routeId: string | null })[] = [
    // demo-test-0: Yesterday's ride
    {
      id: 'demo-test-0',
      start_date_local: (() => {
        const d = addLocalDays(referenceDate, -1);
        d.setHours(8, 30, 0, 0);
        return formatLocalISOString(d);
      })(),
      type: 'Ride',
      name: 'Morning Alpine Ride',
      description:
        "Great conditions today! Rode up through the valley with fresh legs after yesterday's rest day. Hit some good power numbers on the main climb and the descent was fast. Roads were dry and mostly empty.",
      distance: 45000,
      moving_time: 5400,
      elapsed_time: 5700,
      total_elevation_gain: 850,
      total_elevation_loss: 820,
      average_speed: 8.3,
      max_speed: 14.2,
      average_heartrate: 142,
      max_heartrate: 168,
      average_cadence: 88,
      average_temp: 18,
      calories: 1200,
      device_name: 'Demo Device',
      trainer: false,
      commute: false,
      icu_average_watts: 195,
      icu_weighted_avg_watts: 208,
      icu_training_load: 85,
      icu_intensity: 78,
      icu_ftp: 250,
      icu_atl: 45,
      icu_ctl: 42,
      icu_hr_zones: [130, 145, 160, 170, 180, 190],
      icu_power_zones: [55, 75, 90, 105, 120, 150, 999],
      icu_zone_times: [
        { id: 'Z1', secs: 540 },
        { id: 'Z2', secs: 1890 },
        { id: 'Z3', secs: 1350 },
        { id: 'Z4', secs: 810 },
        { id: 'Z5', secs: 540 },
        { id: 'Z6', secs: 216 },
        { id: 'Z7', secs: 54 },
      ],
      stream_types: [
        'time',
        'latlng',
        'heartrate',
        'altitude',
        'cadence',
        'watts',
        'velocity_smooth',
        'grade_smooth',
      ],
      _routeId: 'route-valais-ride-2',
    },
    // demo-test-1: 2 days ago run
    {
      id: 'demo-test-1',
      start_date_local: (() => {
        const d = addLocalDays(referenceDate, -2);
        d.setHours(7, 0, 0, 0);
        return formatLocalISOString(d);
      })(),
      type: 'Run',
      name: 'Easy Morning Run',
      description:
        'Recovery run along the beachfront. Kept the pace easy and HR in zone 2. Legs felt a bit heavy from the ride but loosened up after the first km.',
      distance: 8500,
      moving_time: 2700,
      elapsed_time: 2850,
      total_elevation_gain: 45,
      total_elevation_loss: 42,
      average_speed: 3.15,
      max_speed: 4.2,
      average_heartrate: 138,
      max_heartrate: 155,
      average_cadence: 86,
      average_temp: 16,
      calories: 520,
      device_name: 'Demo Device',
      trainer: false,
      commute: false,
      icu_average_watts: null,
      icu_weighted_avg_watts: null,
      icu_training_load: 42,
      icu_intensity: 65,
      icu_ftp: 250,
      icu_atl: 48,
      icu_ctl: 41,
      icu_hr_zones: [130, 145, 160, 170, 180, 190],
      icu_power_zones: [55, 75, 90, 105, 120, 150, 999],
      icu_zone_times: null,
      stream_types: [
        'time',
        'latlng',
        'heartrate',
        'altitude',
        'cadence',
        'velocity_smooth',
        'grade_smooth',
      ],
      _routeId: 'route-rio-run-1',
    },
    // demo-test-2: 3 days ago virtual ride
    {
      id: 'demo-test-2',
      start_date_local: (() => {
        const d = addLocalDays(referenceDate, -3);
        d.setHours(18, 30, 0, 0);
        return formatLocalISOString(d);
      })(),
      type: 'VirtualRide',
      name: 'Evening Virtual Ride - Swiss Alps',
      description:
        'Virtual ride through Grindelwald. Focused on threshold intervals on the climb sections. The scenery helps with motivation on the harder efforts.',
      distance: 25000,
      moving_time: 3600,
      elapsed_time: 3650,
      total_elevation_gain: 650,
      total_elevation_loss: 620,
      average_speed: 6.9,
      max_speed: 11.5,
      average_heartrate: 155,
      max_heartrate: 175,
      average_cadence: 82,
      average_temp: 20,
      calories: 780,
      device_name: 'Demo Device',
      trainer: true,
      commute: false,
      icu_average_watts: 205,
      icu_weighted_avg_watts: 218,
      icu_training_load: 72,
      icu_intensity: 82,
      icu_ftp: 250,
      icu_atl: 52,
      icu_ctl: 40,
      icu_hr_zones: [130, 145, 160, 170, 180, 190],
      icu_power_zones: [55, 75, 90, 105, 120, 150, 999],
      icu_zone_times: [
        { id: 'Z1', secs: 360 },
        { id: 'Z2', secs: 1260 },
        { id: 'Z3', secs: 900 },
        { id: 'Z4', secs: 540 },
        { id: 'Z5', secs: 360 },
        { id: 'Z6', secs: 144 },
        { id: 'Z7', secs: 36 },
      ],
      stream_types: [
        'time',
        'latlng',
        'heartrate',
        'altitude',
        'cadence',
        'watts',
        'velocity_smooth',
        'grade_smooth',
      ],
      _routeId: 'route-rouvy-grindelwald',
    },
    // demo-test-3: 4 days ago hike
    {
      id: 'demo-test-3',
      start_date_local: (() => {
        const d = addLocalDays(referenceDate, -4);
        d.setHours(9, 0, 0, 0);
        return formatLocalISOString(d);
      })(),
      type: 'Hike',
      name: 'Mountain Valley Hike',
      description: null,
      distance: 6500,
      moving_time: 7200,
      elapsed_time: 8100,
      total_elevation_gain: 380,
      total_elevation_loss: 350,
      average_speed: 0.9,
      max_speed: 1.4,
      average_heartrate: 115,
      max_heartrate: 142,
      average_cadence: null,
      average_temp: 14,
      calories: 450,
      device_name: 'Demo Device',
      trainer: false,
      commute: false,
      icu_average_watts: null,
      icu_weighted_avg_watts: null,
      icu_training_load: 35,
      icu_intensity: 55,
      icu_ftp: 250,
      icu_atl: 42,
      icu_ctl: 39,
      icu_hr_zones: [130, 145, 160, 170, 180, 190],
      icu_power_zones: [55, 75, 90, 105, 120, 150, 999],
      icu_zone_times: null,
      stream_types: ['time', 'latlng', 'heartrate', 'altitude', 'grade_smooth'],
      _routeId: 'route-lauterbrunnen-hike-2',
    },
    // demo-test-4: 5 days ago swim
    {
      id: 'demo-test-4',
      start_date_local: (() => {
        const d = addLocalDays(referenceDate, -5);
        d.setHours(7, 30, 0, 0);
        return formatLocalISOString(d);
      })(),
      type: 'Swim',
      name: 'Open Water Swim',
      description: null,
      distance: 2000,
      moving_time: 2400,
      elapsed_time: 2700,
      total_elevation_gain: 0,
      total_elevation_loss: 0,
      average_speed: 0.83,
      max_speed: 1.1,
      average_heartrate: 135,
      max_heartrate: 158,
      average_cadence: null,
      average_temp: 22,
      calories: 380,
      device_name: 'Demo Device',
      trainer: false,
      commute: false,
      icu_average_watts: null,
      icu_weighted_avg_watts: null,
      icu_training_load: 45,
      icu_intensity: 70,
      icu_ftp: 250,
      icu_atl: 38,
      icu_ctl: 38,
      icu_hr_zones: [130, 145, 160, 170, 180, 190],
      icu_power_zones: [55, 75, 90, 105, 120, 150, 999],
      icu_zone_times: null,
      stream_types: ['time', 'latlng', 'heartrate', 'distance'],
      _routeId: 'route-la-orotava-swim-1',
    },
    // demo-test-5: 6 days ago out-and-back run on the rio route.
    // Section detection sees the shared polyline traversed forward then
    // reverse, producing the two (section, direction) pairs US-S1 asserts.
    {
      id: 'demo-test-5',
      start_date_local: (() => {
        const d = addLocalDays(referenceDate, -6);
        d.setHours(6, 45, 0, 0);
        return formatLocalISOString(d);
      })(),
      type: 'Run',
      name: 'Out and Back Beach Run',
      description: null,
      distance: 6000,
      moving_time: 1920,
      elapsed_time: 2040,
      total_elevation_gain: 85,
      total_elevation_loss: 85,
      average_speed: 3.13,
      max_speed: 4.2,
      average_heartrate: 140,
      max_heartrate: 158,
      average_cadence: 87,
      average_temp: 22,
      calories: 380,
      device_name: 'Demo Device',
      trainer: false,
      commute: false,
      icu_average_watts: null,
      icu_weighted_avg_watts: null,
      icu_training_load: 48,
      icu_intensity: 68,
      icu_ftp: 250,
      icu_atl: 42,
      icu_ctl: 38,
      icu_hr_zones: [130, 145, 160, 170, 180, 190],
      icu_power_zones: [55, 75, 90, 105, 120, 150, 999],
      icu_zone_times: null,
      stream_types: [
        'time',
        'latlng',
        'heartrate',
        'altitude',
        'cadence',
        'velocity_smooth',
        'grade_smooth',
      ],
      _routeId: 'route-rio-run-1-outback',
    },
    // demo-test-6: 7 days ago strength session. No GPS - WeightTraining
    // activities don't have a track. The engine settles its exercise sets from
    // the demo corpus (src/strength/demo.rs) the first time the Strength tab is viewed.
    {
      id: 'demo-test-6',
      start_date_local: (() => {
        const d = addLocalDays(referenceDate, -7);
        d.setHours(18, 0, 0, 0);
        return formatLocalISOString(d);
      })(),
      type: 'WeightTraining',
      name: 'Strength Session',
      description: 'Bench / squat / deadlift.',
      distance: 0,
      moving_time: 3600,
      elapsed_time: 4200,
      total_elevation_gain: 0,
      total_elevation_loss: 0,
      average_speed: 0,
      max_speed: 0,
      average_heartrate: 118,
      max_heartrate: 148,
      average_cadence: null,
      average_temp: 20,
      calories: 320,
      device_name: 'Demo Device',
      trainer: false,
      commute: false,
      icu_average_watts: null,
      icu_weighted_avg_watts: null,
      icu_training_load: 55,
      icu_intensity: null,
      icu_ftp: 250,
      icu_atl: 40,
      icu_ctl: 38,
      icu_hr_zones: [130, 145, 160, 170, 180, 190],
      icu_power_zones: [55, 75, 90, 105, 120, 150, 999],
      icu_zone_times: null,
      stream_types: ['time', 'heartrate'],
      _routeId: null,
    },
    // demo-test-7: yesterday evening's fast ride on demo-test-0's route. Its
    // moving time is below every other ride there, so it holds each section's
    // record, and it starts after the latest generated evening ride, so it is
    // the newest traversal. The feed PR pill and the sections list record mark
    // depend on it.
    {
      id: 'demo-test-7',
      start_date_local: (() => {
        const d = addLocalDays(referenceDate, -1);
        d.setHours(19, 30, 0, 0);
        return formatLocalISOString(d);
      })(),
      type: 'Ride',
      name: 'Evening Valley Sprint',
      description: 'Fast loop of the valley road.',
      distance: 30000,
      moving_time: 2200,
      elapsed_time: 2280,
      total_elevation_gain: 150,
      total_elevation_loss: 145,
      average_speed: 13.6,
      max_speed: 17.5,
      average_heartrate: 158,
      max_heartrate: 176,
      average_cadence: 92,
      average_temp: 20,
      calories: 780,
      device_name: 'Demo Device',
      trainer: false,
      commute: false,
      icu_average_watts: 245,
      icu_weighted_avg_watts: 258,
      icu_training_load: 70,
      icu_intensity: 98,
      icu_ftp: 250,
      icu_atl: 45,
      icu_ctl: 42,
      icu_hr_zones: [130, 145, 160, 170, 180, 190],
      icu_power_zones: [55, 75, 90, 105, 120, 150, 999],
      icu_zone_times: null,
      stream_types: [
        'time',
        'latlng',
        'heartrate',
        'altitude',
        'cadence',
        'watts',
        'velocity_smooth',
        'grade_smooth',
      ],
      _routeId: 'route-valais-ride-2',
    },
    // demo-test-8: 9 days ago, three laps of the rio loop most runs ride.
    // Its sections are crossed once per lap, so the section screen lists its
    // laps and one can be excluded.
    {
      id: 'demo-test-8',
      start_date_local: (() => {
        const d = addLocalDays(referenceDate, -9);
        d.setHours(7, 0, 0, 0);
        return formatLocalISOString(d);
      })(),
      type: 'Run',
      name: 'Rio Loop Laps',
      description: 'Three laps of the beach loop.',
      distance: 8800,
      moving_time: 3300,
      elapsed_time: 3420,
      total_elevation_gain: 45,
      total_elevation_loss: 45,
      average_speed: 2.61,
      max_speed: 3.6,
      average_heartrate: 150,
      max_heartrate: 172,
      average_cadence: 84,
      average_temp: 24,
      calories: 610,
      device_name: 'Demo Device',
      trainer: false,
      commute: false,
      icu_average_watts: null,
      icu_weighted_avg_watts: null,
      icu_training_load: 60,
      icu_intensity: 78,
      icu_ftp: 250,
      icu_atl: 41,
      icu_ctl: 38,
      icu_hr_zones: [130, 145, 160, 170, 180, 190],
      icu_power_zones: [55, 75, 90, 105, 120, 150, 999],
      icu_zone_times: null,
      stream_types: [
        'time',
        'latlng',
        'heartrate',
        'altitude',
        'cadence',
        'velocity_smooth',
        'grade_smooth',
      ],
      _routeId: 'route-rio-run-1-laps',
    },
    // demo-test-9: 10 days ago, a pool swim with no track. The engine settles
    // its lengths from the demo corpus when its detail screen asks for its FIT
    // file, so the Lengths tab has rows. Distance and times match them.
    {
      id: 'demo-test-9',
      start_date_local: (() => {
        const d = addLocalDays(referenceDate, -10);
        d.setHours(6, 30, 0, 0);
        return formatLocalISOString(d);
      })(),
      type: 'Swim',
      name: 'Pool Swim',
      description: null,
      distance: 300,
      moving_time: 356,
      elapsed_time: 406,
      total_elevation_gain: 0,
      total_elevation_loss: 0,
      average_speed: 0.84,
      max_speed: 1.04,
      average_heartrate: 132,
      max_heartrate: 151,
      average_cadence: null,
      average_temp: 27,
      calories: 90,
      device_name: 'Demo Device',
      trainer: false,
      commute: false,
      icu_average_watts: null,
      icu_weighted_avg_watts: null,
      icu_training_load: 12,
      icu_intensity: 62,
      icu_ftp: 250,
      icu_atl: 40,
      icu_ctl: 38,
      icu_hr_zones: [130, 145, 160, 170, 180, 190],
      icu_power_zones: [55, 75, 90, 105, 120, 150, 999],
      icu_zone_times: null,
      stream_types: ['time', 'heartrate', 'distance'],
      _routeId: null,
    },
    // demo-test-10: a hike two hundred days ago, past the default six-month
    // range, on a route no other hike shares ground with. Its moving time is
    // below every other hike there, so it holds the record of each section on
    // that route while the range's best belongs to a later hike. The section
    // header's separate best line depends on it.
    {
      id: 'demo-test-10',
      start_date_local: (() => {
        const d = addLocalDays(referenceDate, -OLD_RECORD_DAYS_AGO);
        d.setHours(8, 0, 0, 0);
        return formatLocalISOString(d);
      })(),
      type: 'Hike',
      name: 'Autumn Ridge Hike',
      description: 'Fast day on the long valley hike.',
      distance: 13165,
      moving_time: OLD_RECORD_MOVING_TIME,
      elapsed_time: OLD_RECORD_MOVING_TIME + 600,
      total_elevation_gain: 1000,
      total_elevation_loss: 990,
      average_speed: 13165 / OLD_RECORD_MOVING_TIME,
      max_speed: 2.1,
      average_heartrate: 128,
      max_heartrate: 156,
      average_cadence: null,
      average_temp: 12,
      calories: 900,
      device_name: 'Demo Device',
      trainer: false,
      commute: false,
      icu_average_watts: null,
      icu_weighted_avg_watts: null,
      icu_training_load: 70,
      icu_intensity: 62,
      icu_ftp: 250,
      icu_atl: 42,
      icu_ctl: 39,
      icu_hr_zones: [130, 145, 160, 170, 180, 190],
      icu_power_zones: [55, 75, 90, 105, 120, 150, 999],
      icu_zone_times: null,
      stream_types: ['time', 'latlng', 'heartrate', 'altitude', 'grade_smooth'],
      _routeId: 'route-lauterbrunnen-hike-3',
    },
  ];

  return [
    ...stableActivities.map(fitToRoute).map(withHrZoneTimes),
    ...weeklyStrengthSessions(referenceDate),
  ];
}

/**
 * Three strength templates, each done once a week for the last eight weeks. The
 * engine holds their sets under the same ids (`src/strength/demo.rs`), which is
 * `demo-strength-<template>-<weeks ago>`, so the two lists have to name the same
 * sessions. A session carries heart rate here and its sets there.
 */
const STRENGTH_TEMPLATES = [
  {
    name: 'push',
    title: 'Push Session',
    description: 'Bench / shoulder press / plank.',
    dayOfWeek: 2,
    averageHeartrate: 118,
  },
  {
    name: 'pull',
    title: 'Pull Session',
    description: 'Row / pulldown / Romanian deadlift.',
    dayOfWeek: 4,
    averageHeartrate: 112,
  },
  {
    name: 'legs',
    title: 'Leg Session',
    description: 'Overhead squat / step-up.',
    dayOfWeek: 6,
    averageHeartrate: 124,
  },
] as const;
const STRENGTH_WEEKS = 8;

function weeklyStrengthSessions(
  referenceDate: Date
): (ApiActivity & { _routeId: string | null })[] {
  const sessions: (ApiActivity & { _routeId: string | null })[] = [];
  for (let weeksAgo = 0; weeksAgo < STRENGTH_WEEKS; weeksAgo++) {
    for (const template of STRENGTH_TEMPLATES) {
      const d = addLocalDays(referenceDate, -(weeksAgo * 7 + template.dayOfWeek));
      d.setHours(18, 0, 0, 0);
      // Heart rate drifts over the weeks rather than repeating one value.
      const drift = (weeksAgo % 3) * 2 - 2;
      sessions.push({
        id: `demo-strength-${template.name}-${weeksAgo}`,
        start_date_local: formatLocalISOString(d),
        type: 'WeightTraining',
        name: template.title,
        description: template.description,
        distance: 0,
        moving_time: 3600,
        elapsed_time: 4200,
        total_elevation_gain: 0,
        total_elevation_loss: 0,
        average_speed: 0,
        max_speed: 0,
        average_heartrate: template.averageHeartrate + drift,
        max_heartrate: template.averageHeartrate + drift + 30,
        average_cadence: null,
        average_temp: 20,
        calories: 320,
        device_name: 'Demo Device',
        trainer: false,
        commute: false,
        icu_average_watts: null,
        icu_weighted_avg_watts: null,
        icu_training_load: 55,
        icu_intensity: null,
        icu_ftp: 250,
        icu_atl: 40,
        icu_ctl: 38,
        icu_hr_zones: [130, 145, 160, 170, 180, 190],
        icu_power_zones: [55, 75, 90, 105, 120, 150, 999],
        icu_zone_times: null,
        stream_types: ['time', 'heartrate'],
        _routeId: null,
      });
    }
  }
  return sessions;
}
