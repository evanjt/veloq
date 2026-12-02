/**
 * Scenario: the athlete taps one thing on the regional map, then another.
 *
 * Expected behaviour: the map holds one selection. A tap on a new activity, section
 * or route replaces the current one, and a tap on bare ground clears it, so two
 * popups never stack and one back press closes the one on screen.
 */

import { nextMapSelection, withoutKind } from '@/features/maps/lib/mapSelection';
import type { ActivityBoundsItem } from '@/features/activity/types';

const activity = (id: string) =>
  ({
    id,
    name: id,
    bounds: [
      [0, 0],
      [1, 1],
    ],
  }) as unknown as ActivityBoundsItem;

const activityTap = (id: string) => ({ kind: 'activity' as const, activity: activity(id) });
const sectionTap = (sectionId: string) => ({ kind: 'section' as const, sectionId });
const routeTap = (routeId: string) => ({ kind: 'route' as const, routeId });

describe('nextMapSelection', () => {
  it('a section tap after an activity leaves only the section', () => {
    const after = nextMapSelection(nextMapSelection(null, activityTap('a1')), sectionTap('ridge'));

    expect(after).toEqual({ kind: 'section', sectionId: 'ridge' });
  });

  it('an activity tap after a section, a marker or a spider point, leaves only the activity', () => {
    const after = nextMapSelection(nextMapSelection(null, sectionTap('ridge')), activityTap('a1'));

    expect(after?.kind).toBe('activity');
    expect(after?.kind === 'activity' && after.selected.activity.id).toBe('a1');
  });

  it('a route tap replaces an activity or a section, and a tap on either replaces a route', () => {
    const onRoute = nextMapSelection(null, routeTap('r1'));

    expect(nextMapSelection(onRoute, activityTap('a1'))?.kind).toBe('activity');
    expect(nextMapSelection(onRoute, sectionTap('ridge'))).toEqual({
      kind: 'section',
      sectionId: 'ridge',
    });
    expect(nextMapSelection(onRoute, routeTap('r2'))).toEqual({ kind: 'route', routeId: 'r2' });
    expect(nextMapSelection(nextMapSelection(null, activityTap('a1')), routeTap('r1'))).toEqual({
      kind: 'route',
      routeId: 'r1',
    });
  });

  it('an empty tap clears whichever selection was held', () => {
    expect(nextMapSelection(null, { kind: 'empty' })).toBeNull();
    expect(
      nextMapSelection(nextMapSelection(null, activityTap('a1')), { kind: 'empty' })
    ).toBeNull();
    expect(
      nextMapSelection(nextMapSelection(null, sectionTap('ridge')), { kind: 'empty' })
    ).toBeNull();
    expect(nextMapSelection(nextMapSelection(null, routeTap('r1')), { kind: 'empty' })).toBeNull();
  });

  it('an activity selection opens with its bounds and no track fetched yet', () => {
    const after = nextMapSelection(null, activityTap('a1'));

    expect(after).toEqual({
      kind: 'activity',
      selected: {
        activity: activity('a1'),
        mapData: { bounds: activity('a1').bounds, latlngs: null, route: null, weather: null },
        isLoading: false,
      },
    });
  });
});

describe('withoutKind', () => {
  it('hiding sections clears a section and keeps an activity', () => {
    const activityHeld = nextMapSelection(null, activityTap('a1'));

    expect(withoutKind(nextMapSelection(null, sectionTap('ridge')), 'section')).toBeNull();
    expect(withoutKind(activityHeld, 'section')).toBe(activityHeld);
  });

  it('hiding activities clears an activity and keeps a route', () => {
    const routeHeld = nextMapSelection(null, routeTap('r1'));

    expect(withoutKind(nextMapSelection(null, activityTap('a1')), 'activity')).toBeNull();
    expect(withoutKind(routeHeld, 'activity')).toBe(routeHeld);
  });
});
