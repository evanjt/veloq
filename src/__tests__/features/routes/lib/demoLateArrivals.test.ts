/**
 * Scenario: the first demo sync holds back each busy route's newest tracks
 * and lands them late, reshaped so the detector re-cuts a section.
 *
 * Expected behaviour: over the real demo library no reshaped track jumps more
 * than a kilometre between neighbouring points, and no stable `demo-test-*`
 * fixture is reshaped, so the feed maps and section flows keep their tracks.
 */
import { splitDemoArrivals } from '@/features/routes/lib/demoLateArrivals';
import { fixtures, getActivity } from '@/shared/demo/activity';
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
});
