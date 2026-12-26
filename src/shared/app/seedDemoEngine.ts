/**
 * Seed the Rust engine from the bundled demo fixtures.
 *
 * Demo mode was a pure-TypeScript fork: a mock client answered every read
 * while live mode read SQLite, leaving two data paths to keep in step. The
 * fixtures now go into the same tables a live sync fills, so every downstream
 * read is identical in both modes and a hook can stop caring which it is.
 *
 * Every writer is an upsert, so seeding twice rewrites the same rows. GPS
 * tracks are not seeded here - `fetchDemoGps` already loads them through the
 * engine, and it owns the section-detection run that follows.
 */

import { getEngine } from '@/shared/native/engine';
import { activities, fitness, settings } from 'veloqrs';
import { present } from 'veloqrs/src/delegates/optional';
import type { Activity, WellnessData } from '@/types';
import { PACE_SNAPSHOT_WINDOW_DAYS, TIME_RANGES } from '@/shared/app/constants';
import { PERIOD_DAYS } from '@/shared/app/period';
import { addLocalDays, formatLocalDate } from '@/shared/time/localDay';
import { startDateLocalToEpochSeconds } from '@/shared/time/startDate';
import { markDemoLibrary } from '@/shared/storage/libraryMirror';

/**
 * The curve windows the Fitness tab can request, one per period its picker
 * offers, plus the sync's pace window. Read from the picker's own list so a
 * period added there is seeded too.
 */
const CURVE_WINDOWS = [
  ...new Set([...TIME_RANGES.map((range) => PERIOD_DAYS[range.id]), PACE_SNAPSHOT_WINDOW_DAYS]),
];

/** How far back the earlier run critical-speed snapshot sits, and how much slower it is. */
const DEMO_PREVIOUS_PACE_DAYS_BACK = 21;
const DEMO_PACE_GAIN_MS = 0.15;
/** How far before the newest activity a holder must start to read as old. */
const DEMO_OLD_HOLDER_DAYS = 40;

type DemoCurves = typeof import('@/shared/demo/fitness/curves');

/**
 * The fixture library as the rows the engine stores. Seeding the engine and the
 * sample the widgets draw while signed out both read it, so the two cannot show
 * different demo libraries.
 */
interface DemoLibrary {
  /** Raw JSON, matching what the live write-through stores. */
  athleteJson: string;
  sportSettingsJson: string;
  wellness: Parameters<typeof fitness.upsertWellness>[0];
  activities: Parameters<typeof activities.upsertActivityBodies>[0];
  /** The start of the oldest activity, absent with none. */
  oldestActivity: string | undefined;
}

export function demoLibrary(): DemoLibrary {
  // Deferred require, matching fetchDemoGps: the fixtures are ~400KB and a
  // live-mode session must never pay for them.
  const { fixtures, getWellness } =
    require('@/shared/demo/activity') as typeof import('@/shared/demo/activity');
  const curves =
    require('@/shared/demo/fitness/curves') as typeof import('@/shared/demo/fitness/curves');

  const wellness = getWellness() as unknown as WellnessData[];
  const fixtureActivities = fixtures.activities as unknown as Activity[];
  return {
    // The records model fewer fields than the hooks read, so the body is the
    // source of truth.
    athleteJson: JSON.stringify(fixtures.athlete),
    sportSettingsJson: JSON.stringify(curves.demoSportSettings),
    wellness: wellness.map((w) =>
      present({
        date: w.id,
        ctl: w.ctl,
        atl: w.atl,
        rampRate: w.rampRate,
        hrv: w.hrv,
        restingHr: w.restingHR,
        weight: w.weight,
        sleepSecs: w.sleepSecs,
        sleepScore: w.sleepScore,
        soreness: w.soreness,
        fatigue: w.fatigue,
        stress: w.stress,
        mood: w.mood,
        motivation: w.motivation,
        // The wellness screens read the body, not the typed columns, so a
        // demo day without one would render as a gap.
        raw: JSON.stringify(w),
      })
    ),
    activities: fixtureActivities.map((a) => ({
      activityId: a.id,
      date: startDateLocalToEpochSeconds(a.start_date_local) ?? 0,
      raw: JSON.stringify(a),
    })),
    oldestActivity:
      fixtureActivities.length > 0
        ? fixtureActivities.reduce(
            (min, a) => (a.start_date_local < min ? a.start_date_local : min),
            fixtureActivities[0].start_date_local
          )
        : undefined,
  };
}

export function seedDemoEngine(): void {
  const engine = getEngine();
  if (!engine) return;

  try {
    const curves =
      require('@/shared/demo/fitness/curves') as typeof import('@/shared/demo/fitness/curves');
    const library = demoLibrary();

    // The marker goes first, so a library interrupted mid-seed still reads as
    // demo and a real sign-in clears it without asking.
    markDemoLibrary();
    settings.setAthleteProfile(library.athleteJson);
    settings.setSportSettings(library.sportSettingsJson);

    if (library.wellness.length > 0) {
      fitness.upsertWellness(library.wellness);
      // Rust announces a wellness write by kind; a seeded one has to say so
      // too, or the wellness screens never hear the fixtures landed.
      engine.announceBodyStored?.('wellness');
    }

    if (library.activities.length > 0) {
      // The engine derives metrics from the bodies it stores for the feed.
      activities.upsertActivityBodies(library.activities);
      if (library.oldestActivity)
        settings.setSetting('oldest_activity_date', library.oldestActivity);
    }

    const { fixtures } =
      require('@/shared/demo/activity') as typeof import('@/shared/demo/activity');
    seedActivityBodies(fixtures.activities as unknown as Activity[]);
    seedCurves(curves, fixtures.activities as unknown as Activity[]);
    // The judgement reads the curves' holders, so it comes after them.
    fitness.seedDemoBestEffortsSeen();
    seedCalendarEvents();

    engine.triggerRefresh('activities');
  } catch (err) {
    if (__DEV__) console.warn('[seedDemoEngine] Failed to seed demo fixtures:', err);
  }
}

/** Streams and intervals for every fixture activity, in the tables the charts
 *  read. Without these the detail screen would be blank in demo only. */
function seedActivityBodies(fixtureActivities: Activity[]): void {
  const { getActivityIntervals } =
    require('@/shared/demo/activity') as typeof import('@/shared/demo/activity');

  // Streams are deliberately not seeded. The engine's stream store is a
  // bounded LRU far smaller than the fixture set, so seeding every activity
  // evicts all but the tail of the pass. `readStreams` answers demo misses
  // from the generator instead.
  for (const activity of fixtureActivities) {
    const intervals = getActivityIntervals(activity.id);
    if (intervals) {
      activities.setIntervalBody(activity.id, JSON.stringify(intervals));
    }
  }
}

/** A recent and an old activity of each sport, which hold the demo bests. */
interface DemoHolders {
  recent?: string;
  old?: string | undefined;
}

/** The newest fixture activity of each sport, and the oldest one at least 40
 *  days before it, so the engine can judge a recent holder new and an old one
 *  not. */
function demoHolders(fixtureActivities: Activity[]): Record<string, DemoHolders> {
  const bySport: Record<string, string[]> = {
    Ride: ['Ride'],
    VirtualRide: ['VirtualRide', 'Ride'],
    Run: ['Run'],
    Swim: ['Swim'],
  };
  const holders: Record<string, DemoHolders> = {};
  for (const [sport, types] of Object.entries(bySport)) {
    const own = fixtureActivities
      .filter((a) => types.includes(a.type))
      .sort((a, b) => b.start_date_local.localeCompare(a.start_date_local));
    const newest = own[0];
    if (!newest) continue;
    const cutoff = formatLocalDate(
      addLocalDays(
        new Date(`${newest.start_date_local.slice(0, 10)}T00:00:00`),
        -DEMO_OLD_HOLDER_DAYS
      )
    );
    const old = own.find((a) => a.start_date_local.slice(0, 10) <= cutoff);
    holders[sport] = { recent: newest.id, old: old?.id };
  }
  return holders;
}

/** The holder of each checkpoint. The month and quarter give every third one
 *  to the recent activity, so a few rows are new, and the longer periods give
 *  all to the old one. */
function holdersFor(days: number, count: number, holder?: DemoHolders): string[] | undefined {
  const old = holder?.old;
  if (!holder || !old) return undefined;
  const recentPeriod = days === 30 || days === 90;
  const recent = holder.recent;
  return Array.from({ length: count }, (_, i) =>
    recentPeriod && recent && i % 3 === 0 ? recent : old
  );
}

/** The power and pace curves the Fitness tab requests, under the windows it
 *  asks for. */
function seedCurves(curves: DemoCurves, fixtureActivities: Activity[]): void {
  const holders = demoHolders(fixtureActivities);
  const power = (days: number, sport: string) =>
    JSON.stringify({
      list: [
        {
          secs: curves.demoPowerCurve.secs,
          values: curves.demoPowerCurve.watts,
          activity_id: holdersFor(days, curves.demoPowerCurve.secs.length, holders[sport]),
        },
      ],
    });
  const paceBody = (
    endDate: string | undefined,
    criticalSpeed: number | undefined,
    activityId?: string[]
  ) =>
    JSON.stringify({
      list: [
        {
          end_date_local: endDate,
          activity_id: activityId,
          distance: curves.demoPaceCurve.distances,
          values: curves.demoPaceCurve.times,
          paceModels: [
            {
              type: 'CS',
              criticalSpeed,
              dPrime: curves.demoPaceCurve.dPrime,
              r2: curves.demoPaceCurve.r2,
            },
          ],
        },
      ],
    });
  const pace = (days: number, sport: string) =>
    paceBody(
      curves.demoPaceCurve.endDate,
      curves.demoPaceCurve.criticalSpeed,
      holdersFor(days, curves.demoPaceCurve.distances.length, holders[sport])
    );

  // The engine keeps one critical-speed snapshot per stored 42-day run curve,
  // keyed by its end date, and the pace trend compares the latest with an
  // earlier one. The earlier curve goes in first so the current one is what the
  // window then holds.
  const { getDemoReferenceDate } =
    require('@/shared/demo/random') as typeof import('@/shared/demo/random');
  activities.setCurveBody(
    'pace',
    'Run',
    PACE_SNAPSHOT_WINDOW_DAYS,
    false,
    paceBody(
      formatLocalDate(addLocalDays(getDemoReferenceDate(), -DEMO_PREVIOUS_PACE_DAYS_BACK)),
      (curves.demoPaceCurve.criticalSpeed ?? 0) - DEMO_PACE_GAIN_MS
    )
  );

  for (const days of CURVE_WINDOWS) {
    for (const sport of ['Ride', 'VirtualRide']) {
      activities.setCurveBody('power', sport, days, false, power(days, sport));
    }
  }
  for (const days of CURVE_WINDOWS) {
    for (const sport of ['Run', 'Swim']) {
      activities.setCurveBody('pace', sport, days, false, pace(days, sport));
      if (sport === 'Run') activities.setCurveBody('pace', sport, days, true, pace(days, sport));
    }
  }
}

/** Planned workouts, over a window wide enough to cover the screens that
 *  read them (today, tomorrow, and the record screen's single day). */
function seedCalendarEvents(): void {
  const { getDemoCalendarEvents } =
    require('@/shared/demo/calendarEvents') as typeof import('@/shared/demo/calendarEvents');

  const events = getDemoCalendarEvents();
  if (events.length === 0) return;

  const dates = events.map((e) => startDateLocalToEpochSeconds(e.start_date_local) ?? 0);
  activities.replaceCalendarEvents(
    Math.min(...dates) - 86400,
    Math.max(...dates) + 86400,
    events.map((e, i) => ({
      eventId: String(e.id),
      date: dates[i],
      raw: JSON.stringify(e),
    }))
  );
}
