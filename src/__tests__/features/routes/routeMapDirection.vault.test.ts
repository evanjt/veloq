/**
 * Scenario: the chart of a route is on one direction of it.
 *
 * Expected behaviour: the route map draws chevrons along the line, turned round for the reverse
 * direction and hidden when none is shown; a tap on an effort trace is hit-tested only when the
 * map reads efforts.
 */
import { mapPalette } from '@/theme';
import { buildRouteLayers, routeMapSpecs } from '@/features/routes/components/routeMapLayerSpecs';
import { EFFORT_HIT_LAYER_ID } from '@/features/routes/lib/effortAtTap';

const palette = mapPalette('light');
const empty = { type: 'FeatureCollection', features: [] } as GeoJSON.FeatureCollection;
const layersFor = (shownDirection: 'forward' | 'reverse' | null) =>
  buildRouteLayers({
    palette,
    routeContext: false,
    fadedFilter: undefined,
    includeRoute: true,
    shownDirection,
  });
const direction = (shown: 'forward' | 'reverse' | null) =>
  layersFor(shown).find((layer) => layer.id === 'route-direction');

describe('route map direction and effort hits', () => {
  it('draws chevrons for the shown direction, turned for reverse, none when absent', () => {
    expect(direction('forward')?.layout?.['icon-rotate']).toBe(0);
    expect(direction('forward')?.paint?.['icon-opacity']).toBe(1);
    expect(direction('reverse')?.layout?.['icon-rotate']).toBe(180);
    expect(direction(null)?.paint?.['icon-opacity']).toBe(0);
  });

  it('hit-tests effort traces only when the map reads them', () => {
    const base = {
      routeCoords: [],
      routeLine: empty,
      fadedTraces: empty,
      highlightedTrace: empty,
      endpoints: empty,
      deltaGaps: empty,
      palette,
      fadedFilter: undefined,
      routeContext: false,
      deltaBands: null,
    };
    expect(routeMapSpecs({ ...base, effortsTappable: true }).interactiveLayers).toEqual([
      EFFORT_HIT_LAYER_ID,
    ]);
    expect(routeMapSpecs(base).interactiveLayers).toBeUndefined();
  });
});
