// What the Zones over time page lays out: the choices in the address, the one ask for the
// series, and the ask and link for a bucket's activities. The seconds and shares are the engine's;
// this file chooses which ask to make and works out no figure. No browser API, so a test drives it.

import { wallSeconds, dayOfWall } from './fitness';
import { feedPageAsk, type SportFamily } from './link';
import { boundsOf } from './period';
import type { Period } from './period';
import type { Route } from './router';
import { queryValue } from './router';
import { readScope, writeScope, type ScopeSport } from './scope';
import type { Methods } from './schema';

type Ask = Methods['fitness.zoneSeries']['params'];

export type ZoneKind = 'power' | 'hr';
export type ZoneBucket = 'week' | 'month';
export type ZoneMode = 'time' | 'share';

export type ZonesChoices = {
  period: Period;
  sport: ScopeSport;
  kind: ZoneKind;
  bucket: ZoneBucket;
  mode: ZoneMode;
};

const KEYS = ['zones', 'bucket', 'view'];
const DAY_SECONDS = 86_400;

/** Whether the sport has power zones; the others are read by heart rate. */
export const hasPowerZones = (sport: ScopeSport): boolean => sport === 'Ride';

/** The sport family the feed filters a scope sport by. */
const FAMILY_OF: Record<ScopeSport, SportFamily> = {
  Ride: 'ride',
  Run: 'run',
  Swim: 'water',
};

/** The choices an address holds; anything missing or unknown is the default. */
export function zonesChoices(route: Route): ZonesChoices {
  const { period, sport } = readScope(route);
  const asked = queryValue(route, 'zones');
  const kind: ZoneKind = hasPowerZones(sport) && asked !== 'hr' ? 'power' : 'hr';
  return {
    period,
    sport,
    kind,
    bucket: queryValue(route, 'bucket') === 'month' ? 'month' : 'week',
    mode: queryValue(route, 'view') === 'share' ? 'share' : 'time',
  };
}

/** The route with the choices written into its query; a default is left out and other keys stay. */
export function zonesQuery(route: Route, choices: ZonesChoices): Route {
  const scoped = writeScope(route, {
    ...readScope(route),
    period: choices.period,
    sport: choices.sport,
  });
  const query: [string, string][] = scoped.query.filter(([key]) => !KEYS.includes(key));
  const defaultKind: ZoneKind = hasPowerZones(choices.sport) ? 'power' : 'hr';
  if (choices.kind !== defaultKind) query.push(['zones', choices.kind]);
  if (choices.bucket !== 'week') query.push(['bucket', choices.bucket]);
  if (choices.mode !== 'time') query.push(['view', choices.mode]);
  return { ...scoped, query };
}

/** The one ask for the series: the sport, the zone kind, the bucket and the period's window. */
export function zonesAsk(choices: ZonesChoices, now: Date): Ask {
  const { oldestTs, newestTs } = boundsOf(choices.period, now);
  return {
    sportType: choices.sport,
    zoneType: choices.kind,
    startTs: oldestTs ?? 0,
    endTs:
      newestTs ??
      wallSeconds(new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59)),
    bucket: choices.bucket,
  };
}

/** The last second of the bucket that starts at `startTs`, held inside the series' window. */
function bucketEnd(choices: ZonesChoices, window: Ask, startTs: number): number {
  const start = new Date(startTs * 1000); // true-instant: wall-clock digits stored as UTC, read through getUTC fields
  const next =
    choices.bucket === 'week'
      ? startTs + 7 * DAY_SECONDS
      : Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1) / 1000;
  return Math.min(next - 1, window.endTs);
}

/** The first and last day a bucket covers within the window, as `YYYY-MM-DD`. */
export function bucketLabelDays(
  choices: ZonesChoices,
  window: Ask,
  startTs: number
): { from: string; to: string } {
  return {
    from: dayOfWall(Math.max(startTs, window.startTs)),
    to: dayOfWall(bucketEnd(choices, window, startTs)),
  };
}

/** The ask for the activities of one bucket, in the scope's sport family. */
export function bucketActivitiesAsk(
  choices: ZonesChoices,
  window: Ask,
  startTs: number
): Methods['feed.page']['params'] {
  return {
    ...feedPageAsk(
      {
        families: [FAMILY_OF[choices.sport]],
        needle: '',
        oldestTs: Math.max(startTs, window.startTs),
        newestTs: bucketEnd(choices, window, startTs),
      },
      0,
      null
    ),
    lean: true,
  };
}

/** The Activities address over the bucket's days and the scope's sport family. */
export function bucketActivitiesHref(choices: ZonesChoices, window: Ask, startTs: number): string {
  const { from, to } = bucketLabelDays(choices, window, startTs);
  return `#/activities?from=${from}&to=${to}&sport=${FAMILY_OF[choices.sport]}`;
}
