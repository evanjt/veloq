import { colourTokens } from '@/theme/colourTokens.generated';
import { mapPalette } from '@/theme/palette';
import {
  COMPARE_TOKENS,
  compareColours,
  compareLineColour,
} from '../../../web/connect/charts/colours';
import { brushColour, compareColoursOn } from '../../../web/connect/map/activityLayers';
import { pageStyle } from '../../../web/connect/map/style';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { MapPane } from '../../../web/connect/map/MapPane';
import { SectionComparePage } from '../../../web/connect/pages/SectionComparePage';
import { parse } from '../../../web/connect/router';
import { fakePhone } from '../__shared__/connectPhone';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';

jest.mock('../../../web/connect/map/MapPane', () =>
  require('../__shared__/moduleVariants').variants(
    '../../../web/connect/map/MapPane',
    [() => jest.requireActual('../../../web/connect/map/MapPane'), () => ({ MapPane: () => null })],
    1
  )
);

const DAY = 86_400;

const phone = fakePhone((method, params) => {
  if (method === 'geo.section')
    return { text: JSON.stringify({ type: 'FeatureCollection', features: [] }) };
  const id = (params as { id: string }).id;
  if (method === 'section.detail') {
    return { section: { name: `Section ${id}`, distanceMeters: 1500, visitCount: 3 } };
  }
  return {
    performances: {},
    chartData: {
      hasReverseRuns: false,
      points: [0, 1, 2].map((at) => ({
        lapId: `${id}-${at}`,
        activityId: `${id}-${at}`,
        activityName: 'Ride',
        activityDate: 1_700_000_000 + at * 30 * DAY,
        speed: 5 + at + (id === 'b' ? 2 : 0),
        sectionTime: 300,
        isBest: false,
        recordGapSecs: null,
        direction: 'same',
      })),
    },
  };
});

class FakeResizeObserver {
  observe() {}
  disconnect() {}
}

async function mount(): Promise<ReactTestRenderer> {
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = FakeResizeObserver;
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(
      phone.wrap(
        <SectionComparePage
          session={null as never}
          snapshot={null as never}
          route={parse('#/compare?kind=sections&ids=a,b')}
        />
      )
    );
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return root;
}

afterAll(settleVariants);

vaultDescribe('connectMapColours', () => {
  beforeAll(() => {
    useVariant('../../../web/connect/map/MapPane', 0);
  });

  /**
   * Scenario: the map's paint colours are resolved values, so a hex written beside the
   * token file drifts from the table swatch and the app.
   *
   * Expected behaviour: compare, brush and ground colours equal the token file's values for
   * the base's scheme.
   */

  describe('map colours read the token file', () => {
    it.each(['light', 'dark'] as const)('compare colours equal the %s tokens', (tone) => {
      const table = colourTokens[tone] as Record<string, string>;
      for (const [line, token] of Object.entries(COMPARE_TOKENS))
        expect(compareColours(tone)[line]).toBe(table[token]);
    });

    it('the satellite base draws the dark scheme', () => {
      expect(compareColoursOn('satellite')).toEqual(compareColours('dark'));
      expect(compareColoursOn('light')).toEqual(compareColours('light'));
    });

    it('the brush is a token of the base scheme', () => {
      expect(brushColour('light')).toBe(colourTokens.light['data-div-warm-2']);
      expect(brushColour('dark')).toBe(colourTokens.dark['data-div-warm-2']);
    });

    it('the satellite ground is the dark base land', () => {
      const layers = (pageStyle('satellite') as { layers: { paint?: Record<string, string> }[] })
        .layers;
      expect(layers[0]?.paint?.['background-color']).toBe(mapPalette('dark').land);
    });
  });
});

describe('connectPageSectionCompare', () => {
  beforeAll(() => {
    useVariant('../../../web/connect/map/MapPane', 1);
  });

  /**
   * Scenario: two sections are named in the compare address, each with three timed laps.
   *
   * Expected behaviour: each tile draws its laps through the shared chart, a figure with value
   * ticks on both axes, and the tile's chart is drawn in that section's compare colour. One map
   * draws both sections' lines, each read from its section and drawn in its compare colour.
   */

  describe('the section compare page', () => {
    vaultIt(
      'draws each tile through the shared chart with axes, in the section colour',
      async () => {
        const root = await mount();
        const tiles = root.root.findAll(
          (node) => node.type === 'div' && node.props.className === 'section-compare-chart'
        );
        expect(tiles).toHaveLength(2);
        tiles.forEach((tile, at) => {
          expect(tile.findAll((node) => node.type === 'figure')).toHaveLength(1);
          expect(
            tile.findAll((node) => node.type === 'g' && node.props.className === 'axis y-axis')
          ).toHaveLength(1);
          const colours = tile
            .findAll((node) => node.type === 'path')
            .map((node) => String(node.props.stroke ?? ''));
          expect(colours).toContain(compareLineColour(`line-${at}`));
        });
      }
    );

    it('draws every section on one map, each line read from its section in its colour', async () => {
      const root = await mount();
      const maps = root.root.findAllByType(MapPane);
      expect(maps).toHaveLength(1);
      const spec = maps[0]!.props.spec as {
        sources: Record<string, { data: string }>;
        layers: { id: string }[];
      };
      expect(spec.layers.map((layer) => layer.id)).toEqual(['compare-a', 'compare-b']);
      expect(spec.sources['compare-a']?.data).toBe('veloq://geo/section/a');
      expect(spec.sources['compare-b']?.data).toBe('veloq://geo/section/b');
    });
  });
});
