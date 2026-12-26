/**
 * The demo library's late arrivals.
 *
 * One batch of demo tracks gives the detector a library to cut from scratch, so
 * its history holds `formed` rows only. A re-cut, a merge and a join need
 * tracks that arrive after the sections exist. Most of the Rio loop's newest
 * tracks are held back and land as a second batch, reshaped so the detector,
 * not a written row, makes each change.
 *
 * The held loop tracks all turn at one point short of the end of the first
 * section the loop rides, and finish there after a second trip out, so every
 * pass they make out ends at that point. Passes that stop together are a
 * terminus the detector ends a section at, so that one pass over them re-cuts
 * it. The repeated trips make the re-cut section the most visited, the one the
 * sections list opens on, whatever a day's draw gives the other grounds.
 */

import type { ActivitySportMapping } from 'veloqrs';

/**
 * The route the re-cut is staged on. The out-and-back and three-lap fixtures
 * ride its ground as well, so its first section holds the most visits.
 */
export const RECUT_ROUTE_ID = 'route-rio-run-1';

/**
 * One more than the confirmations a re-cut waits for, and the fewest tracks a
 * route needs before any are held back. Mirrors the detector's confirmation
 * count.
 */
const DEMO_LATE_ARRIVALS = 4;

/**
 * How far short of the loop's far point, where its first section ends, the held
 * tracks stop. Past the detector's end-move bar and its agreement tolerance.
 * Measured over 24 reference days of the demo library: 150 m and 250 m each
 * left some days with no re-cut.
 */
const END_CUT_M = 200;

/**
 * The share of the loop's tracks held back to stop short. Most of them, so the
 * stops far outnumber the rides running on and every day's draw of the library
 * ends the section there.
 */
const STOPPING_SHARE = 0.8;

const METRES_PER_DEGREE_LAT = 111_320;

/** Stable fixtures keep their tracks, sections and record marks. */
const STABLE_ID_PREFIX = 'demo-test-';

/** The most ground a join may cross between one track's end and the next's start. */
const BRIDGE_MAX_GAP_M = 300;

/** How a late track differs from its route. */
type LateShape = 'stopsShort' | 'bridged';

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

/**
 * Where the held loop tracks stop: `END_CUT_M` short of the route's point
 * farthest from its start, where the detector ends the loop's first section.
 * Taken from the route, not a track, so every held track stops at one place.
 */
function stopPoint(route: readonly Point[]): Point | undefined {
  const start = route[0];
  if (!start) return undefined;
  const along: number[] = [];
  let walked = 0;
  let farIndex = 0;
  let farM = -1;
  route.forEach((point, i) => {
    const prev = route[i - 1];
    walked += prev ? metres(prev, point) : 0;
    along.push(walked);
    const fromStart = metres(start, point);
    if (fromStart > farM) [farIndex, farM] = [i, fromStart];
  });
  const stop = Math.max((along[farIndex] ?? 0) - END_CUT_M, 0);
  return route[along.findIndex((d) => d >= stop)];
}

/** The track up to its point nearest `stop`. */
function stopAt(coords: readonly Point[], stop: Point | undefined): Point[] {
  if (!stop || coords.length === 0) return [...coords];
  let nearest = 0;
  let nearestM = Infinity;
  coords.forEach((point, i) => {
    const m = metres(point, stop);
    if (m < nearestM) [nearest, nearestM] = [i, m];
  });
  return coords.slice(0, Math.max(nearest + 1, 2));
}

/**
 * Out to the track's end, back to its start and out again. Each held track then
 * crosses the re-cut section three times, two of them ending at the stop, which
 * lifts the section clear of a busy day on another ground.
 */
function shuttle(coords: readonly Point[]): Point[] {
  if (coords.length < 2) return [...coords];
  return [...coords, ...coords.slice(0, -1).reverse(), ...coords.slice(1)];
}

/** One track over two routes' ground: the first, then the second. */
function bridge(first: readonly Point[], second: readonly Point[]): Point[] {
  return [...first, ...second];
}

/**
 * Split the demo tracks of a sync window into what lands first and what
 * arrives late. Pass every demo track of the window, stored or not, so a
 * relaunch that stored only the first arrival holds back the same tracks.
 * `routeOf` names a candidate's demo route. A loop with too few tracks leaves
 * the batch whole.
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
  const enough = [...byRoute.entries()].filter(([, list]) => list.length > DEMO_LATE_ARRIVALS);
  const home = enough.find(([id]) => id === RECUT_ROUTE_ID);
  const shapes = new Map<string, LateShape>();
  if (!home) return { first: [...candidates], late: [], reshape: (_, coords) => coords };
  const newest = (list: ActivitySportMapping[]) =>
    [...list].sort((a, b) => (b.startDate ?? 0) - (a.startDate ?? 0));

  const homeCoords = coordsOf(RECUT_ROUTE_ID);
  const homeStop = stopPoint(homeCoords);
  const [, homeList] = home;
  for (const c of newest(homeList).slice(0, Math.ceil(homeList.length * STOPPING_SHARE))) {
    shapes.set(c.activityId, 'stopsShort');
  }

  const [other] = enough
    .filter(([id]) => id !== RECUT_ROUTE_ID)
    .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
  if (other) {
    // A join across a gap would draw a line over the map between routes.
    const own = coordsOf(other[0]);
    const end = own[own.length - 1];
    const start = homeCoords[0];
    if (end && start && metres(end, start) <= BRIDGE_MAX_GAP_M) {
      for (const c of newest(other[1]).slice(0, DEMO_LATE_ARRIVALS)) {
        shapes.set(c.activityId, 'bridged');
      }
    }
  }
  return {
    first: candidates.filter((c) => !shapes.has(c.activityId)),
    late: candidates.filter((c) => shapes.has(c.activityId)),
    reshape: (id, coords) => {
      const shape = shapes.get(id);
      if (shape === 'stopsShort') return shuttle(stopAt(coords, homeStop));
      if (shape === 'bridged') return bridge(coords, homeCoords);
      return coords;
    },
  };
}

/** The engine reads a demo start waits on before its late arrival. */
export interface DetectionGate {
  /** Stored tracks never through a detect, or null when the engine cannot say. */
  awaiting: () => number | null;
  /** Whether a detection run holds the slot now. */
  running: () => boolean;
  /** Ask for a run over what is owed. */
  start: () => void;
}

/**
 * Wait until every stored track has been through a detect, so the late
 * arrival meets sections cut without it. A run the first arrival owes but that
 * has not started, as after a relaunch, is asked for once. Ends early once
 * `isActive` reads false or `budgetMs` runs out, and says whether it settled.
 */
export async function untilDetected(
  gate: DetectionGate,
  isActive: () => boolean,
  budgetMs: number,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))
): Promise<boolean> {
  const stepMs = 250;
  let asked = false;
  for (let waited = 0; waited <= budgetMs && isActive(); waited += stepMs) {
    const owed = gate.awaiting();
    const running = gate.running();
    if (owed === 0 && !running) return true;
    if (!asked && owed !== null && owed > 0 && !running) {
      asked = true;
      gate.start();
    }
    await sleep(stepMs);
  }
  return false;
}
