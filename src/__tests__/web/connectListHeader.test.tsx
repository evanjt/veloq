/**
 * Scenario: the Map, Routes and Sections pages each draw a list pane beside their map.
 *
 * Expected behaviour: all three draw the one list header component, which holds the list's count
 * line and its Columns control. On the Map the header also holds the shared filter row, with the
 * period, the sport chips and More filters, and the distance band sits under More filters rather
 * than as a control of its own.
 */

import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import { MapScreen } from '../../../web/connect/map/MapScreen';
import { RoutesPage } from '../../../web/connect/pages/RoutesPage';
import { SectionsPage } from '../../../web/connect/pages/SectionsPage';
import { parse } from '../../../web/connect/router';
import { fakePhone } from '../__shared__/connectPhone';

jest.mock('../../../web/connect/map/MapPane', () => ({ MapPane: () => null }));

jest.mock('@mantine/core', () => require('../__shared__/connectKitModal').withInlineModal());

jest.mock('@mantine/notifications', () => ({
  ...jest.requireActual('@mantine/notifications'),
  ...require('../__shared__/connectNotificationsStandIn'),
}));

const MAP_METHODS = ['map.screen', 'geo.routeLines', 'geo.sections'];

const EMPTY_LINES = { text: JSON.stringify({ type: 'FeatureCollection', features: [] }) };

const MAP_SCREEN = {
  screen: {
    activityCount: 4,
    availableSportTypes: ['Ride', 'Run'],
    categoryCounts: [
      { family: 'ride', count: 3 },
      { family: 'run', count: 1 },
    ],
    activities: [],
    routeCount: 0,
    routeLines: null,
    sectionCount: 0,
    sections: null,
    emptyReason: null,
    unmapped: { withoutGps: 1, downloading: 0 },
  },
  routeGeneration: 1,
  sectionStamp: 1,
};

const LIST = {
  groups: [
    {
      groupId: 'g1',
      customName: 'Harbour loop',
      distanceMeters: 5000,
      activityCount: 4,
      bestTime: 600,
      sportTypes: ['Ride'],
      encodedPolyline: '',
    },
  ],
  groupCount: 1,
  filteredGroupCount: 1,
  hasMoreGroups: false,
  sections: [
    {
      id: 's1',
      name: 'Quarry climb',
      distanceMeters: 1000,
      visitCount: 3,
      sportTypes: ['Ride'],
      avgGradePercent: null,
      trend: null,
      bestTimeSecs: null,
      lastAttempt: null,
      encodedPolyline: '',
    },
  ],
  sectionCount: 1,
  filteredSectionCount: 1,
  hasMoreSections: false,
  unacceptedAutoCount: 0,
};

async function settle() {
  for (let at = 0; at < 4; at += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function render(hash: string): Promise<ReactTestRenderer> {
  Object.defineProperty(globalThis, 'location', { value: { hash }, configurable: true });
  const stand = fakePhone(
    (method) => {
      if (method === 'map.screen') return MAP_SCREEN;
      if (method === 'geo.routeLines' || method === 'geo.sections') return EMPTY_LINES;
      if (method === 'routes.screen') return LIST;
      if (method === 'sections.retired') return { sections: [] };
      throw new Error(`no read of ${method}`);
    },
    [...MAP_METHODS, 'routes.screen', 'sections.retired']
  );
  const route = parse(hash);
  const page =
    route.screen === 'map' ? (
      <MapScreen queries={stand.queries} methods={MAP_METHODS} route={route} />
    ) : route.screen === 'routes' ? (
      <RoutesPage route={route} />
    ) : (
      <SectionsPage route={route} />
    );
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(stand.wrap(page));
  });
  await settle();
  return root;
}

const listHeaders = (root: ReactTestRenderer) =>
  root.root.findAll(
    (node) => typeof node.type === 'string' && node.props['data-testid'] === 'list-header'
  );

const text = (node: ReactTestInstance): string =>
  node.children.map((child) => (typeof child === 'string' ? child : text(child))).join('');

const kit = (node: ReactTestInstance, name: string) =>
  node.findAll((n) => typeof n.type === 'string' && n.props['data-kit'] === name);

describe('the list header of the map pages', () => {
  vaultIt.each(['#/map', '#/routes', '#/sections'])(
    'is drawn once on %s, with the count line and its Columns control',
    async (hash) => {
      const root = await render(hash);
      const headers = listHeaders(root);
      expect(headers).toHaveLength(1);
      const [header] = headers;
      expect(kit(header!, 'list-count-line')).toHaveLength(1);
      expect(kit(header!, 'table-chooser')).toHaveLength(1);
      root.unmount();
    }
  );

  vaultIt(
    'holds the Map pane filters as the shared filter row, distance under More filters',
    async () => {
      const root = await render('#/map');
      const [header] = listHeaders(root);
      const [row] = kit(header!, 'filter-row');
      expect(row).toBeDefined();
      const labels = row!
        .findAll((node) => typeof node.props.label === 'string')
        .map((node) => node.props.label as string);
      expect(labels).toContain('connectPage.library.sportLabel');
      expect(labels).toContain('connectPage.library.bounds');
      expect(
        root.root.findAll(
          (node) =>
            node.props.label === 'connectPage.columns.distance' && node.props.options !== undefined
        )
      ).toHaveLength(0);
      expect(text(kit(header!, 'list-count-line')[0]!)).toContain('mapScreen.activitySummary');
      root.unmount();
    }
  );
});
