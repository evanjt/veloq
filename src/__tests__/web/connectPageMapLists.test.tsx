/**
 * Scenario: the Map page's list panel is open on routes or on sections.
 *
 * Expected behaviour: each row carries the distance, the attempt count and the last-attempt date
 * the engine wrote on its line, under headers for each; a line with no attempt shows an empty date.
 */

import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import { dayText } from '../../../web/connect/format';
import { MapScreen } from '../../../web/connect/map/MapScreen';
import { parse } from '../../../web/connect/router';
import { fakePhone } from '../__shared__/connectPhone';

const METHODS = ['map.screen', 'geo.routeLines', 'geo.sections'];

jest.mock('../../../web/connect/map/MapPane', () => ({ MapPane: () => null }));

const feature = (id: string, properties: Record<string, unknown>) => ({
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

const collection = (...features: ReturnType<typeof feature>[]) =>
  JSON.stringify({ type: 'FeatureCollection', features });

const ROUTES = collection(
  feature('r1', {
    number: 1,
    distanceMeters: 12_340,
    visitCount: 9,
    lastDate: Date.UTC(2026, 10, 3) / 1000,
    palette: 1,
  }),
  feature('r2', { number: 2, distanceMeters: 5_000, visitCount: 0, lastDate: null, palette: 2 })
);

const SECTIONS = collection(
  feature('s1', {
    name: 'Col',
    distanceMeters: 800,
    visitCount: 4,
    lastDate: Date.UTC(2026, 9, 20) / 1000,
    palette: 1,
    colorIndex: 1,
  })
);

const SCREEN = {
  screen: {
    activityCount: 0,
    availableSportTypes: [],
    categoryCounts: [],
    activities: [],
    routeCount: 2,
    routeLines: null,
    sectionCount: 1,
    sections: null,
    emptyReason: null,
    unmapped: { withoutGps: 0, downloading: 0 },
  },
  routeGeneration: 1,
  sectionStamp: 1,
};

const settle = async () => {
  for (let at = 0; at < 3; at += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
};

async function open(hash: string) {
  const stand = fakePhone((method) => {
    if (method === 'map.screen') return SCREEN;
    if (method === 'geo.routeLines') return { text: ROUTES };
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
  await settle();
  return root as unknown as ReactTestRenderer;
}

const text = (node: ReactTestInstance): string =>
  node.children.map((child) => (typeof child === 'string' ? child : text(child))).join('');

const heads = (root: ReactTestRenderer) =>
  root.root.findAll((node) => node.type === 'th').map(text);

const rows = (root: ReactTestRenderer) =>
  root.root
    .findAll((node) => node.type === 'tr')
    .map((row) => row.findAll((cell) => cell.type === 'td').map(text))
    .filter((cells) => cells.length > 0);

describe('the Map list panel columns', () => {
  vaultIt('lists each route with its distance, attempts and last attempt', async () => {
    const root = await open('#/map?list=routes');
    expect(heads(root)).toEqual(
      expect.arrayContaining([
        'connectPage.columns.distance',
        'connectPage.routes.traversals',
        'connectPage.workouts.colLastDone',
      ])
    );
    const body = rows(root);
    expect(body).toHaveLength(2);
    expect(body[0]).toEqual(
      expect.arrayContaining(['12.3 km', '9', dayText(Date.UTC(2026, 10, 3) / 1000)])
    );
    expect(body[1]).toEqual(expect.arrayContaining(['5.0 km', '0', '']));
  });

  vaultIt('lists each section with its distance, attempts and last attempt', async () => {
    const root = await open('#/map?list=sections');
    expect(heads(root)).toEqual(
      expect.arrayContaining([
        'connectPage.columns.distance',
        'connectPage.routes.traversals',
        'connectPage.workouts.colLastDone',
      ])
    );
    expect(rows(root)[0]).toEqual(
      expect.arrayContaining(['0.8 km', '4', dayText(Date.UTC(2026, 9, 20) / 1000)])
    );
  });
});
