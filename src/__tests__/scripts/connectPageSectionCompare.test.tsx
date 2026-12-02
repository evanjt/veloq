/**
 * Scenario: two sections are named in the compare address, each with three timed laps.
 *
 * Expected behaviour: each tile draws its laps through the shared chart, a figure with value
 * ticks on both axes, and the tile's chart is drawn in that section's compare colour.
 */

import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { compareLineColour } from '../../../web/connect/charts/colours';
import { SectionComparePage } from '../../../web/connect/pages/SectionComparePage';
import { parse } from '../../../web/connect/router';
import { fakePhone } from '../__shared__/connectPhone';

jest.mock('../../../web/connect/map/SectionMap', () => ({ SectionMap: () => null }));

const DAY = 86_400;
const phone = fakePhone((method, params) => {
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

describe('the section compare page', () => {
  it('draws each tile through the shared chart with axes, in the section colour', async () => {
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
  });
});
