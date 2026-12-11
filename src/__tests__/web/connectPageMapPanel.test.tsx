/**
 * Scenario: the Map page's list panel is open on the sections list, and a filter empties the map.
 *
 * Expected behaviour: the panel is named for the list it holds and offers only the controls that
 * apply to it, with no heading repeating the list's tab, each region has its own accessible name,
 * one fold control is drawn, and an empty filtered map offers a Clear filters action that drops
 * range, sports and band from the address.
 */

import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import { MapScreen } from '../../../web/connect/map/MapScreen';
import { parse } from '../../../web/connect/router';
import { fakePhone } from '../__shared__/connectPhone';

const METHODS = ['map.screen', 'geo.routeLines', 'geo.sections'];

jest.mock('../../../web/connect/map/MapPane', () => ({ MapPane: () => null }));

const line = (id: string, properties: Record<string, unknown>) => ({
  type: 'Feature',
  id,
  properties: { id, ...properties },
  geometry: {
    type: 'LineString',
    coordinates: [
      [7.3, 46.2],
      [7.4, 46.3],
    ],
  },
});

const SECTIONS = JSON.stringify({
  type: 'FeatureCollection',
  features: [
    line('s1', { name: 'Col', distanceMeters: 800, visitCount: 4, lastDate: null, palette: 1 }),
  ],
});

const screenWith = (emptyReason: unknown) => ({
  screen: {
    activityCount: 3,
    availableSportTypes: ['Ride'],
    categoryCounts: [{ family: 'ride', count: 3 }],
    activities: [],
    routeCount: 0,
    routeLines: null,
    sectionCount: 1,
    sections: null,
    emptyReason,
    unmapped: { withoutGps: 0, downloading: 0 },
  },
  routeGeneration: 1,
  sectionStamp: 1,
});

async function open(hash: string, emptyReason: unknown = null) {
  const stand = fakePhone((method) => {
    if (method === 'map.screen') return screenWith(emptyReason);
    if (method === 'geo.routeLines')
      return { text: JSON.stringify({ type: 'FeatureCollection', features: [] }) };
    if (method === 'geo.sections') return { text: SECTIONS };
    throw new Error(`no read of ${method}`);
  }, METHODS);
  Object.defineProperty(globalThis, 'location', { value: { hash }, configurable: true });
  Object.defineProperty(globalThis, 'window', {
    value: { addEventListener: () => {}, removeEventListener: () => {} },
    configurable: true,
  });
  let root: ReactTestRenderer | null = null;
  await act(async () => {
    root = create(
      stand.wrap(<MapScreen queries={stand.queries} methods={METHODS} route={parse(hash)} />)
    );
  });
  for (let at = 0; at < 3; at += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
  return root as unknown as ReactTestRenderer;
}

const text = (node: ReactTestInstance): string =>
  node.children.map((child) => (typeof child === 'string' ? child : text(child))).join('');

describe('the Map list panel on the sections list', () => {
  vaultIt(
    'is named by the list, repeats no heading and offers none of the activity filters',
    async () => {
      const root = await open('#/map?list=sections&range=30d&sport=Ride');
      const aside = root.root.findByProps({ id: 'map-list' });
      expect(aside.props['aria-label']).toBe('maps.layerSections');
      expect(aside.findAllByType('h2')).toHaveLength(0);
      expect(
        aside.findAll(
          (node) => typeof node.type === 'string' && node.props['data-kit'] === 'filter-row'
        )
      ).toHaveLength(0);
      const labels = aside.findAll((node) => typeof node.props['aria-label'] === 'string');
      const names = labels.map((node) => node.props['aria-label']);
      expect(names).not.toContain('connectPage.columns.distance');
      expect(
        aside.findAll((node) => node.props.label === 'connectPage.library.sportLabel')
      ).toHaveLength(0);
      expect(aside.findAll((node) => node.type === 'th').length).toBeGreaterThan(1);
    }
  );

  vaultIt('names the list switcher apart from the layer chips', async () => {
    const root = await open('#/map?list=sections');
    const labels = root.root
      .findAll((node) => typeof node.props.label === 'string')
      .map((node) => node.props.label as string);
    expect(labels).toContain('mapScreen.listSwitch');
    // The layers are one panel, named on its group element rather than through a `label` prop.
    const layerGroups = root.root.findAll(
      (node) => typeof node.type === 'string' && node.props['aria-label'] === 'maps.layers'
    );
    expect(labels).not.toContain('maps.layers');
    expect(layerGroups).toHaveLength(1);
  });

  vaultIt('names the selection card for the item and apart from the list', async () => {
    const root = await open('#/map?list=sections&selected=section:s1');
    const list = root.root.findByProps({ id: 'map-list' }).props['aria-label'];
    const card = root.root.findByProps({ id: 'map-selection' }).props.label;
    expect(card).toBe('Col');
    expect(card).not.toBe(list);
  });

  vaultIt('draws one fold control', async () => {
    const root = await open('#/map?list=sections');
    expect(
      root.root.findAll(
        (node) => node.props.id === 'map-panel-fold' && typeof node.type === 'string'
      )
    ).toHaveLength(1);
  });
});

describe('the Map empty state under filters', () => {
  it('clears range, sports and band and keeps the rest of the address', async () => {
    const root = await open('#/map?range=30d&sport=Ride&band=short&list=sections', {
      filtered: { mapped: 3 },
    });
    const clear = root.root
      .findAllByType('button')
      .find((b) => text(b) === 'mapScreen.emptyClearFilters');
    expect(clear).toBeDefined();
    await act(async () => {
      clear?.props.onClick({});
    });
    const hash = globalThis.location.hash;
    expect(hash).not.toMatch(/range=|sport=|band=/);
    expect(hash).toContain('list=sections');
  });
});
