/**
 * Scenario: the first demo sync holds back each busy route's newest tracks
 * and lands them late, reshaped so the detector re-cuts a section.
 *
 * Expected behaviour: over the real demo library no reshaped track jumps more
 * than a kilometre between neighbouring points, and no stable `demo-test-*`
 * fixture is reshaped, so the feed maps and section flows keep their tracks.
 * The held loop tracks all stop at one place, the terminus the detector ends a
 * section at, and the late arrival waits for the first one's detect.
 */
import {
  RECUT_ROUTE_ID,
  splitDemoArrivals,
  untilDetected,
} from '@/features/routes/lib/demoLateArrivals';
import { fixtures, getActivity, getActivityMap } from '@/shared/demo/activity';
import { getRouteCoordinates } from '@/shared/demo/routes/routes';
import { activityStartEpoch } from '@/shared/activity/streamWindow';
import type { ActivitySportMapping } from 'veloqrs';

const routeOf = (id: string) =>
  (getActivity(id) as { _routeId?: string | null } | undefined)?._routeId ?? null;

function jumpM(coords: [number, number][]): number {
  let worst = 0;
  for (let i = 1; i < coords.length; i++) {
    const a = coords[i - 1]!;
    const b = coords[i]!;
    const dLat = (b[0] - a[0]) * 111_320;
    const dLng = (b[1] - a[1]) * 111_320 * Math.cos((a[0] * Math.PI) / 180);
    worst = Math.max(worst, Math.hypot(dLat, dLng));
  }
  return worst;
}

describe('splitDemoArrivals over the demo library', () => {
  const candidates = fixtures.activities
    .filter((a) => routeOf(a.id))
    .map(
      (a) =>
        ({
          activityId: a.id,
          sportType: a.type ?? 'Ride',
          startDate: activityStartEpoch(a.start_date_local),
        }) as unknown as ActivitySportMapping
    );
  const split = splitDemoArrivals(candidates, routeOf, getRouteCoordinates);

  it('reshapes no stable fixture', () => {
    expect(split.late.filter((c) => c.activityId.startsWith('demo-test-'))).toEqual([]);
  });

  it('draws no late track across a gap between routes', () => {
    for (const c of split.late) {
      const route = routeOf(c.activityId)!;
      const coords = split.reshape(c.activityId, getRouteCoordinates(route));
      expect(jumpM(coords)).toBeLessThan(1000);
    }
  });

  it('stops every held loop track at one place', () => {
    const ends = split.late
      .filter((c) => routeOf(c.activityId) === RECUT_ROUTE_ID)
      .map((c) => split.reshape(c.activityId, getActivityMap(c.activityId)?.latlngs ?? []).at(-1)!);
    expect(ends.length).toBeGreaterThan(4);
    for (const end of ends) expect(jumpM([ends[0]!, end])).toBeLessThan(25);
  });
});

describe('untilDetected', () => {
  const noWait = () => Promise.resolve();

  it.each([
    // [awaiting per read, running per read, settles, starts asked]
    [[0], [false], true, 0],
    [[3, 3, 0], [true, true, false], true, 0],
    [[2, 2, 2, 0], [false, true, true, false], true, 1],
    [[null, null, 0], [false, false, false], true, 0],
    [[5, 5, 5, 5, 5, 5], [false, false, false, false, false, false], false, 1],
  ] as const)(
    'stores the late arrival only after the first is detected (%j, %j)',
    async (awaiting, running, settles, starts) => {
      let read = 0;
      let asked = 0;
      const at = <T>(xs: readonly T[]) => xs[Math.min(read, xs.length - 1)]!;
      const gate = {
        awaiting: () => at(awaiting),
        running: () => at(running),
        start: () => void asked++,
      };
      const sleep = () => {
        read++;
        return noWait();
      };
      await expect(untilDetected(gate, () => true, 1000, sleep)).resolves.toBe(settles);
      expect(asked).toBe(starts);
    }
  );

  it('stops waiting once the sync no longer owns the run', async () => {
    const gate = { awaiting: () => 4, running: () => true, start: () => {} };
    await expect(untilDetected(gate, () => false, 60_000, noWait)).resolves.toBe(false);
  });
});
