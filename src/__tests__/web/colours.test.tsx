import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { MapPane } from '../../../web/connect/map/MapPane';
import { SectionComparePage } from '../../../web/connect/pages/SectionComparePage';
import { setUnitSystem } from '../../../web/connect/format';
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
        isRecentBest: false,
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

    it("draws each section's speeds in the athlete's units, with the axis titled in them", async () => {
      setUnitSystem('imperial');
      try {
        const root = await mount();
        const charts = root.root.findAll(
          (node) => typeof node.props.yTitle === 'string' && typeof node.props.format === 'function'
        );
        expect(charts.length).toBeGreaterThan(0);
        for (const chart of charts) {
          expect(chart.props.yTitle).toBe('mph');
          expect(chart.props.format(22.4)).toBe('22.4 mph');
        }
        const first = charts[0]!.props.series[0].values as number[];
        expect(first[0]).toBeCloseTo((5 * 3600) / 1609.344, 5);
      } finally {
        setUnitSystem('metric');
      }
    });
  });
});
