/**
 * The demo library's late arrivals.
 *
 * One batch of demo tracks gives the detector a library to cut from scratch, so
 * its history holds `formed` rows only. A re-cut, a merge and a join need
 * tracks that arrive after the sections exist. The newest tracks of the two
 * busiest demo routes are held back and land as a second batch, reshaped so the
 * detector, not a written row, makes each change.
 */

import type { ActivitySportMapping } from 'veloqrs';

/**
 * One more than the arrivals a re-cut waits for, so the held end is
 * overtaken. Mirrors the detector's confirmation count.
 */
const DEMO_LATE_ARRIVALS = 4;

/** Past the detector's 50 m end-move bar with room to spare. */
const END_CUT_M = 150;
const METRES_PER_DEGREE_LAT = 111_320;

/** Stable fixtures keep their tracks, sections and record marks. */
const STABLE_ID_PREFIX = 'demo-test-';

/** The most ground a join may cross between one track's end and the next's start. */
const BRIDGE_MAX_GAP_M = 300;

/** How a late track differs from its route. */
type LateShape = 'shortEnd' | 'bridged';

interface DemoArrivals {
  first: ActivitySportMapping[];
  late: ActivitySportMapping[];
  /** A late track's coordinates as they arrive; any other id is returned as given. */
  reshape: (activityId: string, coords: [number, number][]) => [number, number][];
}

type Point = [number, number];

function metres(a: Point, b: Point): number {
  const dLat = (b[0] - a[0]) * METRES_PER_DEGREE_LAT;
  const dLng = (b[1] - a[1]) * METRES_PER_DEGREE_LAT * Math.cos((a[0] * Math.PI) / 180);
  return Math.hypot(dLat, dLng);
}

/** The track with its last `END_CUT_M` metres dropped, as a prefix. */
function cutEnd(coords: readonly Point[]): Point[] {
  let cut = 0;
  let keep = coords.length;
  while (keep > 4 && cut < END_CUT_M) {
    const [a, b] = [coords[keep - 2], coords[keep - 1]];
    if (!a || !b) break;
    cut += metres(a, b);
    keep--;
  }
  return coords.slice(0, keep);
}

/** One track over two routes' ground: the first, then the second. */
function bridge(first: readonly Point[], second: readonly Point[]): Point[] {
  return [...first, ...second];
}

/**
 * Split a first-sync batch into what lands first and what arrives late.
 * `routeOf` names a candidate's demo route. Fewer than two routes with enough
 * tracks leaves the batch whole.
 */
export function splitDemoArrivals(
  candidates: readonly ActivitySportMapping[],
  routeOf: (activityId: string) => string | null,
  coordsOf: (routeId: string) => [number, number][]
): DemoArrivals {
  const byRoute = new Map<string, ActivitySportMapping[]>();
  for (const c of candidates) {
    if (c.activityId.startsWith(STABLE_ID_PREFIX)) continue;
    const route = routeOf(c.activityId);
    if (route) byRoute.set(route, [...(byRoute.get(route) ?? []), c]);
  }
  const busiest = [...byRoute.entries()]
    .filter(([, list]) => list.length > DEMO_LATE_ARRIVALS)
    .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
    .slice(0, 2);
  const shapes = new Map<string, LateShape>();
  const home = busiest[0]?.[0];
  const homeCoords = home ? coordsOf(home) : [];
  busiest.forEach(([routeId, list], i) => {
    const newest = [...list].sort((a, b) => (b.startDate ?? 0) - (a.startDate ?? 0));
    for (const c of newest.slice(0, DEMO_LATE_ARRIVALS)) {
      if (i === 0) {
        shapes.set(c.activityId, 'shortEnd');
        continue;
      }
      // A join across a gap would draw a line over the map between routes.
      const own = coordsOf(routeId);
      const end = own[own.length - 1];
      const start = homeCoords[0];
      if (end && start && metres(end, start) <= BRIDGE_MAX_GAP_M) {
        shapes.set(c.activityId, 'bridged');
      }
    }
  });
  return {
    first: candidates.filter((c) => !shapes.has(c.activityId)),
    late: candidates.filter((c) => shapes.has(c.activityId)),
    reshape: (id, coords) => {
      const shape = shapes.get(id);
      if (shape === 'shortEnd') return cutEnd(coords);
      if (shape === 'bridged') return bridge(coords, homeCoords);
      return coords;
    },
  };
}
