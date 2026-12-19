import { getActivities, getActivityMap, getActivityStreams } from '@/shared/demo/activity';
import { getRouteCoordinates } from '@/shared/demo/routes/routes';
import { haversineDistance } from '@/shared/geo/distance';
import { DEFAULT_PERIOD, PERIOD_DAYS } from '@/shared/app/period';

const LAPPED_ID = 'demo-test-8';

const LAPS = 3;

const NEAR_METRES = 30;

type Routed = { id: string; type: string; _routeId?: string | null };

const activities = getActivities() as unknown as Routed[];

const lapped = activities.find((a) => a.id === LAPPED_ID);

function metres(a: [number, number], b: [number, number]): number {
  return haversineDistance(a[0], a[1], b[0], b[1]);
}

function visitOrder(track: [number, number][], marks: [number, number][]): string {
  let order = '';
  let last = -1;
  for (const point of track) {
    const at = marks.findIndex((m) => metres(point, m) < NEAR_METRES);
    if (at >= 0 && at !== last) order += 'ABC'[at];
    if (at >= 0) last = at;
  }
  return order;
}

const OLD_RECORD_ID = 'demo-test-10';

const MARGIN = 0.9;

const DAY_MS = 86_400_000;

type RoutedDemoOldRecordActivity = {
  id: string;
  start_date_local: string;
  moving_time: number;
  _routeId?: string;
};

const activitiesDemoOldRecordActivity = getActivities() as unknown as RoutedDemoOldRecordActivity[];

const record = activitiesDemoOldRecordActivity.find((a) => a.id === OLD_RECORD_ID);

const rivals = activitiesDemoOldRecordActivity.filter(
  (a) => a.id !== OLD_RECORD_ID && a._routeId === record?._routeId
);

/**
 * Scenario: the section screen lists laps only for an activity that crossed
 * the section more than once, and a flow that excludes a lap needs one in the
 * demo library to act on.
 *
 * Expected behaviour: one stable run repeats the closed loop that most demo
 * runs ride, in the same order each time, so the engine matches it to every
 * section on the loop once per lap and per direction.
 */

/** The order the track passes near each mark, one letter per visit. */

describe('the demo lapped activity', () => {
  it('laps the loop that most demo runs ride, so a section covers all of it', () => {
    expect(lapped?.type).toBe('Run');
    const loop = lapped!._routeId!.replace(/-laps$/, '');
    expect(loop).not.toBe(lapped!._routeId);
    const runsByRoute = new Map<string, number>();
    for (const a of activities) {
      if (a.type !== 'Run' || !a._routeId) continue;
      runsByRoute.set(a._routeId, (runsByRoute.get(a._routeId) ?? 0) + 1);
    }
    const busiest = [...runsByRoute.entries()].sort((x, y) => y[1] - x[1])[0][0];
    expect(loop).toBe(busiest);
  });

  it('runs the loop the same way round on every lap', () => {
    const base = getRouteCoordinates(lapped!._routeId!.replace(/-laps$/, ''));
    const track = getActivityMap(LAPPED_ID)!.latlngs as [number, number][];
    const marks = [0.25, 0.5, 0.75].map((f) => base[Math.floor(base.length * f)]);

    // Laps join where the loop closes, so a mark at both ends is one visit.
    const oneLap = visitOrder(base, marks);
    expect(oneLap.length).toBeGreaterThanOrEqual(marks.length);
    expect(visitOrder(track, marks)).toBe(oneLap.repeat(LAPS).replace(/(.)\1+/g, '$1'));
  });

  vaultIt('carries a time stream as long as its track, so each lap is timed', () => {
    const track = getActivityMap(LAPPED_ID)!.latlngs!;
    expect(getActivityStreams(LAPPED_ID)!.time).toHaveLength(track.length);
  });
});

/**
 * Scenario: a section's record is older than the default six-month range, so the
 * section header carries a best of the range beside the record. The demo library
 * needs one section in that state.
 *
 * Expected behaviour: one hike older than the range is faster than every other
 * hike on its route by a margin the demo time stream cannot close, and the route
 * has hikes inside the range, so the range best differs from the record.
 */

describe('the demo record activity older than the default range', () => {
  it('is a tracked hike with rivals on its route', () => {
    expect(record).toBeDefined();
    expect(record?._routeId).toBe('route-lauterbrunnen-hike-3');
    expect(rivals.length).toBeGreaterThan(5);
  });

  it('starts before the default range, with rivals inside it', () => {
    const rangeStart = Date.now() - PERIOD_DAYS[DEFAULT_PERIOD] * DAY_MS;
    expect(new Date(record!.start_date_local).getTime()).toBeLessThan(rangeStart);
    expect(
      rivals.filter((a) => new Date(a.start_date_local).getTime() >= rangeStart).length
    ).toBeGreaterThan(0);
  });

  it('is faster than every rival by a margin jitter cannot close', () => {
    const fastestRival = Math.min(...rivals.map((a) => a.moving_time));
    expect(record!.moving_time).toBeLessThanOrEqual(fastestRival * MARGIN);
  });
});

type TimedActivity = { id: string; start_date_local: string; elapsed_time: number };

function libraryOpenedAt(opened: Date): TimedActivity[] {
  jest.useFakeTimers({ now: opened, doNotFake: ['setTimeout', 'setInterval', 'setImmediate'] });
  let loaded: TimedActivity[] = [];
  try {
    jest.isolateModules(() => {
      const demo: typeof import('@/shared/demo/activity') = require('@/shared/demo/activity');
      loaded = demo.getActivities() as unknown as TimedActivity[];
    });
  } finally {
    jest.useRealTimers();
  }
  return loaded;
}

function endMs(a: TimedActivity): number {
  return new Date(a.start_date_local).getTime() + a.elapsed_time * 1000;
}

/**
 * Scenario: the This week card totals the rides dated in the week the calendar
 * is in. Demo opened on a Monday evening has no ride to total unless the
 * library reaches the day it was opened.
 *
 * Expected behaviour: the library holds the rides of the day demo is opened
 * that have ended by that moment, and none still under way.
 */
describe('the demo library on the day it is opened', () => {
  const MONDAY = '2027-01-04';

  it('holds a ride from that day when it is opened in the evening', () => {
    const opened = new Date(2027, 0, 4, 20, 0);
    const today = libraryOpenedAt(opened).filter((a) => a.start_date_local.startsWith(MONDAY));
    expect(today.length).toBeGreaterThan(0);
    expect(today.filter((a) => endMs(a) > opened.getTime())).toEqual([]);
  });

  it('holds no ride from that day when it is opened before the first ride starts', () => {
    const opened = new Date(2027, 0, 4, 6, 59);
    const today = libraryOpenedAt(opened).filter((a) => a.start_date_local.startsWith(MONDAY));
    expect(today.map((a) => `${a.id} ${a.start_date_local}`)).toEqual([]);
  });
});
