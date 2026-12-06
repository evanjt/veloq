/**
 * Scenario: a tap in the fullscreen map lands on a section line or the matched route.
 *
 * Expected behaviour: both layers are hit-tested, exist in the fullscreen layer lists, and a hit
 * on either resolves to the section or route it draws.
 */
import {
  FULLSCREEN_INTERACTIVE_LAYER_IDS,
  buildFullscreenMatchedRouteLayers,
  buildFullscreenSectionLayers,
} from '@/features/maps/components/activityMapLayerSpecs';
import { mapTapTarget } from '@/features/maps/lib/mapTapTarget';
import { mapPalette } from '@/theme';

const palette = mapPalette('light');
const hit = (layerId: string, properties: Record<string, unknown>) => ({
  layerId,
  id: null,
  properties,
  geometry: null,
});

describe('fullscreen tap targets', () => {
  it('hit-tests only layers the fullscreen map draws, lines included', () => {
    const drawn = [
      ...buildFullscreenSectionLayers(true, palette),
      ...buildFullscreenMatchedRouteLayers(true, palette),
    ].map((layer) => layer.id);

    expect(FULLSCREEN_INTERACTIVE_LAYER_IDS).toEqual(
      expect.arrayContaining([
        'fullscreen-pr-icon',
        'fullscreen-portion-line',
        'fullscreen-overlay-line',
      ])
    );
    for (const id of FULLSCREEN_INTERACTIVE_LAYER_IDS) expect(drawn).toContain(id);
  });

  it('maps a fullscreen section line to its section', () => {
    expect(mapTapTarget([hit('fullscreen-portion-line', { id: 's2' })])).toEqual({
      kind: 'section',
      id: 's2',
    });
  });

  it('maps the fullscreen route overlay to its route', () => {
    expect(mapTapTarget([hit('fullscreen-overlay-line', { routeId: 'r7' })])).toEqual({
      kind: 'route',
      id: 'r7',
    });
  });
});
