/**
 * Scenario: a route or section is selected on the Map, Routes or Sections page.
 *
 * Expected behaviour: the selection card shows whether or not the list is folded, with one
 * Open link to the page, named for the kind it opens. The list pages frame the picked line's own bounds, not the list's. A
 * click on empty map clears a held selection, and asks the engine nothing.
 */

import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import { MapScreen } from '../../../web/connect/map/MapScreen';
import { RoutesMap } from '../../../web/connect/map/RoutesMap';
import { queryValue, parse } from '../../../web/connect/router';
import { fakePhone } from '../__shared__/connectPhone';
import { installHashWindow } from '../__shared__/connectHashWindow';

const METHODS = ['map.screen', 'heatmap.underPoint', 'geo.sections', 'geo.section'];

const mockPane = jest.fn();
installHashWindow('#/map');

jest.mock('../../../web/connect/map/MapPane', () => ({
  MapPane: (props: unknown) => {
    mockPane(props);
    return null;
  },
}));

type Pane = {
  camera: { bounds?: number[] };
  onPoint: (at: [number, number]) => void;
};
const lastPane = () => mockPane.mock.calls.at(-1)?.[0] as Pane;

const settle = async () => {
  for (let at = 0; at < 3; at += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
};

const line = (box: [number, number, number, number]) =>
  JSON.stringify({
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        geometry: {
          type: 'LineString',
          coordinates: [
            [box[0], box[1]],
            [box[2], box[3]],
          ],
        },
      },
    ],
  });

const MAP_SCREEN = {
  screen: {
    activityCount: 0,
    availableSportTypes: [],
    categoryCounts: [],
    activities: [],
    routeCount: 1,
    routeLines: null,
    sectionCount: 0,
    sections: null,
    emptyReason: null,
    unmapped: { withoutGps: 0, downloading: 0 },
  },
  routeGeneration: 1,
  sectionStamp: 1,
};

async function openMap(hash: string) {
  const stand = fakePhone((method) => {
    if (method === 'map.screen') return MAP_SCREEN;
    if (method === 'heatmap.underPoint') {
      return { total: 0, truncated: false, traceCap: 100, groups: [], activities: [] };
    }
    throw new Error(`no read of ${method}`);
  }, METHODS);
  Object.defineProperty(globalThis, 'location', { value: { hash }, configurable: true });
  const element = (
    <MapScreen queries={stand.queries} methods={METHODS} route={parse(globalThis.location.hash)} />
  );
  let root: ReactTestRenderer | null = null;
  await act(async () => {
    root = create(stand.wrap(element));
  });
  await settle();
  return { stand, root: root as unknown as ReactTestRenderer };
}

const card = (root: ReactTestRenderer) =>
  root.root.findAll((node) => node.type === 'aside' && node.props.id === 'map-selection')[0] as
    ReactTestInstance | undefined;

describe('the selection card on the Map page', () => {
  beforeEach(() => mockPane.mockClear());

  it('shows with the list folded, with a link that opens the route', async () => {
    const { root } = await openMap('#/map?selected=route:r1&panel=closed');
    const shown = card(root);
    expect(shown).toBeDefined();
    const open = (shown as ReactTestInstance).findAll(
      (node) => node.type === 'a' && node.props.href === '#/route/r1'
    );
    expect(open.length).toBeGreaterThan(0);
    const named = (node: ReactTestInstance): string =>
      node.children.map((child) => (typeof child === 'string' ? child : named(child))).join('');
    expect(
      (shown as ReactTestInstance)
        .findAll((node) => node.type === 'a' && node.props.className === 'selection-card-open')
        .map(named)
    ).toEqual(['connectPage.preview.openRoute Enter']);
  });

  it('clears the selection on a click on empty map, without asking what is there', async () => {
    const { stand } = await openMap('#/map?selected=route:r1');
    await act(async () => {
      lastPane().onPoint([7.35, 46.2]);
    });
    await settle();
    expect(queryValue(parse(globalThis.location.hash), 'selected')).toBeNull();
    expect(stand.callsOf('heatmap.underPoint')).toHaveLength(0);
  });
});

describe('the framing of a list page map', () => {
  beforeEach(() => mockPane.mockClear());

  it('fits the picked section, not the whole list', async () => {
    const stand = fakePhone((method) => {
      if (method === 'geo.sections') return { text: line([0, 0, 10, 10]) };
      if (method === 'geo.section') return { text: line([1, 2, 3, 4]) };
      throw new Error(`no read of ${method}`);
    }, METHODS);
    const draw = (focused: string | null) =>
      stand.wrap(
        <RoutesMap
          queries={stand.queries}
          target={{ kind: 'sections' }}
          hoveredRow={null}
          onHoverRow={() => undefined}
          askedTracks={[]}
          selected={[]}
          focused={focused}
          onOpen={() => undefined}
          onPickPass={() => undefined}
        />
      );
    let root: ReactTestRenderer | null = null;
    await act(async () => {
      root = create(draw(null));
    });
    await settle();
    expect(lastPane().camera.bounds).toEqual([0, 0, 10, 10]);
    await act(async () => {
      (root as unknown as ReactTestRenderer).update(draw('s1'));
    });
    await settle();
    expect(lastPane().camera.bounds).toEqual([1, 2, 3, 4]);
  });
});
