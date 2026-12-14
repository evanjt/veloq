import { subjectLineLayers } from '@/features/maps/lib/subjectLineLayers';
import { composeBaseMapLayers } from '@/features/maps/lib/baseMapLayers';
import { buildRouteLayers } from '@/features/routes/components/routeMapLayerSpecs';
import { MAP_3D_SCALE } from '@/features/maps/lib/mapLineWidths';
import { mapPalette } from '@/theme';

jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub'));

const palette = mapPalette('light');
const byId = (layers: { id: string }[], ids: string[]) =>
  layers.filter((layer) => ids.includes(layer.id));

describe('subjectLineLayers', () => {
  it('draws a casing under a round-capped line at the subject widths', () => {
    const [casing, line] = subjectLineLayers({ idPrefix: 'route', source: 'route', palette });
    expect(casing).toMatchObject({
      id: 'route-casing',
      source: 'route',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': palette.casing, 'line-width': 5, 'line-opacity': 1 },
    });
    expect(line).toMatchObject({
      id: 'route-line',
      paint: { 'line-color': palette.route, 'line-width': 4 },
    });
  });

  it('drops the casing and mutes the line for context', () => {
    const [casing, line] = subjectLineLayers({
      idPrefix: 'route',
      source: 'route',
      palette,
      context: true,
    });
    expect(casing!.paint).toMatchObject({ 'line-opacity': 0 });
    expect(line!.paint).toMatchObject({ 'line-color': palette.muted });
  });

  it('swaps the colour for a gradient and scales both widths', () => {
    const gradient = ['interpolate', ['linear'], ['line-progress'], 0, 'red', 1, 'blue'];
    const [casing, line] = subjectLineLayers({
      idPrefix: 'route',
      source: 'route',
      palette,
      scale: MAP_3D_SCALE,
      gradient,
    });
    expect(line!.paint).toEqual({ 'line-gradient': gradient, 'line-width': 4 * MAP_3D_SCALE });
    expect(casing!.paint).toMatchObject({ 'line-width': 5 * MAP_3D_SCALE });
  });

  it('is what the base map and the route map draw their subject with', () => {
    const expected = subjectLineLayers({ idPrefix: 'route', source: 'route', palette });
    const base = composeBaseMapLayers({
      palette,
      underRouteLayers: [],
      overlayLayers: [],
      userLocationLayers: [],
    });
    expect(byId(base, ['route-casing', 'route-line'])).toEqual(expected);
    const route = buildRouteLayers({
      palette,
      routeContext: false,
      fadedFilter: undefined,
      includeRoute: true,
    });
    expect(byId(route, ['route-casing', 'route-line'])).toEqual(expected);
  });
});
