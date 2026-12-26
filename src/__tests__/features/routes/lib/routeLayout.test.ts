/**
 * Scenario: the engine returns the route detail's blocks in the athlete's order.
 *
 * Expected behaviour: a hidden hero part is not drawn, the link rows split around the chart in
 * layout order, an id the app has no row for is ignored, and with no read every block draws in the
 * default order.
 */
import type { FfiLayoutBlock } from 'veloqrs';

import { routeHeroShown, routeHiddenCount, routeLinkRows } from '@/features/routes/lib/routeLayout';

const block = (id: string, shown = true, anchor = false): FfiLayoutBlock => ({
  id,
  shown,
  anchor,
  sportFamilies: [],
});

describe('route layout', () => {
  it('draws every block, rows after the chart, when there is no read', () => {
    expect(routeHeroShown([], 'stats')).toBe(true);
    expect(routeHeroShown([], 'directions')).toBe(true);
    expect(routeLinkRows([])).toEqual({ above: [], below: ['calendar', 'history', 'export'] });
    expect(routeHiddenCount([])).toBe(0);
  });

  it('honours a hidden hero part and counts what is hidden', () => {
    const blocks = [
      block('stats'),
      block('directions', false),
      block('performance', true, true),
      block('calendar', false),
      block('export'),
    ];

    expect(routeHeroShown(blocks, 'stats')).toBe(true);
    expect(routeHeroShown(blocks, 'directions')).toBe(false);
    expect(routeHiddenCount(blocks)).toBe(2);
  });

  it('splits the link rows at the chart and drops a hidden or unknown row', () => {
    const blocks = [
      block('export'),
      block('performance', true, true),
      block('calendar'),
      block('laps'),
    ];

    expect(routeLinkRows(blocks)).toEqual({ above: ['export'], below: ['calendar'] });
    expect(
      routeLinkRows([block('performance', true, true), block('history', false), block('export')])
    ).toEqual({ above: [], below: ['export'] });
  });

  vaultIt('gives a history row from a layout stored before the row existed', () => {
    // The engine reads such a layout back with the row added in its default place.
    const blocks = [
      block('stats'),
      block('performance', true, true),
      block('directions', false),
      block('calendar'),
      block('history'),
      block('export'),
    ];

    expect(routeLinkRows(blocks)).toEqual({
      above: [],
      below: ['calendar', 'history', 'export'],
    });
    expect(routeLinkRows([block('performance', true, true), block('export', false)])).toEqual({
      above: [],
      below: [],
    });
  });
});
