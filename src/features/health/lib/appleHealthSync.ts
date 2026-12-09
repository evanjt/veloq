/**
 * Reads workouts from Apple Health and hands each to the engine, which
 * decides whether the library already holds the ride.
 *
 * The platform is a port, so the read logic holds no native import. A read
 * asks for one page of changes after the stored anchor (none on a first read),
 * stores every workout of the page, applies the page's deletions, and only
 * then keeps the page's anchor. A page that fails to store leaves the anchor
 * where the last good page put it, so the next read starts at the failure.
 * An added workout the engine already holds is a repeat the engine absorbs.
 */
import {
  joinSamples,
  type JoinedSample,
  type PlatformLap,
  type RoutePoint,
  type TimedValue,
  type HealthEngine,
} from './healthConnectSync';

/** The source name the engine files these workouts under. */
export const APPLE_HEALTH_SOURCE = 'apple-health';

/** A workout with each series as the store holds it, apart from the others. */
export interface AppleWorkout {
  /** The workout's UUID, which the engine row is keyed from. */
  uuid: string;
  /** The `HKWorkoutActivityType` case name, such as `cycling`. */
  activityType: string;
  startUnix: number;
  endUnix?: number;
  utcOffsetSecs?: number;
  /** Empty when the workout has no route or its read was not granted. */
  route: RoutePoint[];
  heartRate: TimedValue[];
  power: TimedValue[];
  speed: TimedValue[];
  cadence: TimedValue[];
  distance: TimedValue[];
  /** Metres, as a series of its own beside the route's altitudes. */
  elevation: TimedValue[];
  /** From the workout's events and, for a multisport workout, its activities. */
  laps: PlatformLap[];
}

/** One page of an anchored read: what changed since `anchor`. */
export interface AppleWorkoutPage {
  added: AppleWorkout[];
  deletedUuids: string[];
  /** The anchor that follows this page. */
  nextAnchor: string;
  /** More changes wait behind `nextAnchor`. */
  hasMore: boolean;
}

export interface AppleHealthPlatform {
  routeGranted(): Promise<boolean>;
  readPage(query: { anchor: string | null; includeRoute: boolean }): Promise<AppleWorkoutPage>;
}

export interface AppleAnchorStore {
  load(): Promise<string | null>;
  save(anchor: string): Promise<void>;
}

const KINDS: Record<string, string> = {
  cycling: 'Biking',
  handCycling: 'Biking',
  running: 'Running',
  walking: 'Walking',
  hiking: 'Hiking',
  swimming: 'Swimming',
  rowing: 'Rowing',
  elliptical: 'Elliptical',
  stairClimbing: 'StairClimbing',
  stairs: 'StairClimbing',
  traditionalStrengthTraining: 'StrengthTraining',
  functionalStrengthTraining: 'StrengthTraining',
  yoga: 'Yoga',
  pilates: 'Pilates',
  highIntensityIntervalTraining: 'HighIntensityIntervalTraining',
  crossCountrySkiing: 'CrossCountrySkiing',
  downhillSkiing: 'DownhillSkiing',
  snowboarding: 'Snowboarding',
  skatingSports: 'IceSkating',
  paddleSports: 'Paddling',
  surfingSports: 'Surfing',
  sailing: 'Sailing',
  tennis: 'Tennis',
  golf: 'Golf',
  climbing: 'Climbing',
};

/** The engine's exercise name for an Apple type. An unmapped type is `Other`, never dropped. */
export function appleSportKind(activityType: string): string {
  return KINDS[activityType] ?? 'Other';
}

function samplesOf(workout: AppleWorkout): JoinedSample[] {
  const samples = joinSamples({ ...workout, id: workout.uuid, kind: workout.activityType });
  const bySecond = new Map(samples.map((s) => [s.unix, s]));
  for (const point of workout.elevation) {
    const unix = Math.round(point.unix);
    const sample = bySecond.get(unix) ?? { unix };
    bySecond.set(unix, sample);
    sample.altitude ??= point.value;
  }
  return [...bySecond.values()].sort((a, b) => a.unix - b.unix);
}

function payload(workout: AppleWorkout): string {
  return JSON.stringify({
    recordId: workout.uuid,
    kind: appleSportKind(workout.activityType),
    startUnix: workout.startUnix,
    endUnix: workout.endUnix,
    utcOffsetSecs: workout.utcOffsetSecs,
    samples: samplesOf(workout),
    laps: workout.laps,
  });
}

/**
 * Run one read to its end. Rejects, with the anchor at the last stored page,
 * when a workout could not be stored.
 */
export async function syncAppleHealth(
  platform: AppleHealthPlatform,
  engine: HealthEngine,
  store: AppleAnchorStore
): Promise<void> {
  let anchor = await store.load();
  const includeRoute = await platform.routeGranted();
  for (;;) {
    const page = await platform.readPage({ anchor, includeRoute });
    for (const workout of page.added) {
      await engine.storeHealthSession(APPLE_HEALTH_SOURCE, payload(workout));
    }
    for (const uuid of page.deletedUuids) {
      await engine.removeHealthSession(APPLE_HEALTH_SOURCE, uuid);
    }
    await store.save(page.nextAnchor);
    anchor = page.nextAnchor;
    if (!page.hasMore) return;
  }
}
