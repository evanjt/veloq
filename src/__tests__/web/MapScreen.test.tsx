import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import {
  MapScreen,
  mapSpec,
  sportColour,
  startPoints,
  TRACKS_CAP,
} from '../../../web/connect/map/MapScreen';
import { RoutesPage } from '../../../web/connect/pages/RoutesPage';
import { SectionsPage } from '../../../web/connect/pages/SectionsPage';
import { parse, queryValue } from '../../../web/connect/router';
import { fakePhone } from '../__shared__/connectPhone';
import { installHashWindow } from '../__shared__/connectHashWindow';
import { createWithKit as createConnectPageMapChosen } from '../__shared__/connectKit';
import { closeLabelDialog, currentLabelTarget } from '../../../web/connect/labelTarget';
import { RoutesMap } from '../../../web/connect/map/RoutesMap';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';

jest.mock('../../../web/connect/map/MapPane', () =>
  require('../__shared__/moduleVariants').variants('../../../web/connect/map/MapPane', [
    () => ({ MapPane: () => null }),
    () => ({
      MapPane: (props: unknown) => {
        mockPane(props);
        return null;
      },
    }),
    () => jest.requireActual('../../../web/connect/map/MapPane'),
  ])
);

jest.mock('@mantine/core', () =>
  require('../__shared__/moduleVariants').variants('@mantine/core', [
    () => require('../__shared__/connectKitModal').withInlineModal(),
    () => jest.requireActual('@mantine/core'),
  ])
);

jest.mock('@mantine/notifications', () =>
  require('../__shared__/moduleVariants').variants('@mantine/notifications', [
    () => ({
      ...jest.requireActual('@mantine/notifications'),
      ...require('../__shared__/connectNotificationsStandIn'),
    }),
    () => jest.requireActual('@mantine/notifications'),
  ])
);

jest.mock('react-i18next', () =>
  require('../__shared__/moduleVariants').variants(
    'react-i18next',
    [
      () => jest.requireActual('react-i18next'),
      () => ({
        ...jest.requireActual('react-i18next'),
        useTranslation: () => ({
          t: (key: string, options?: Record<string, unknown>) =>
            options && ('count' in options || 'max' in options)
              ? `${key}:${String(options.count ?? options.max)}`
              : key,
          i18n: { language: 'en-GB' },
        }),
      }),
    ],
    1
  )
);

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

const METHODS = ['map.screen', 'geo.track', 'geo.tracks'];

const ride = (id: string, west: number, date: number) => ({
  activityId: id,
  sportType: 'Ride',
  isVirtual: false,
  bounds: { minLat: 46.18, maxLat: 46.22, minLng: west, maxLng: west + 0.04 },
  startLat: 46.2,
  startLng: west + 0.02,
  date,
  name: id,
  distance: 10_000,
  duration: 1_800,
});

const SCREEN = {
  screen: {
    activityCount: 3,
    availableSportTypes: ['Ride'],
    categoryCounts: [{ family: 'ride', count: 3 }],
    activities: [ride('old', 7.33, 1_000), ride('new', 7.34, 3_000), ride('far', 9.0, 2_000)],
    routeCount: 0,
    routeLines: null,
    sectionCount: 0,
    sections: null,
    emptyReason: null,
    unmapped: { withoutGps: 0, downloading: 0 },
  },
  routeGeneration: 1,
  sectionStamp: 1,
};

const mockPane = jest.fn();

type Pane = {
  spec: { sources: Record<string, { data: unknown }>; layers: { id: string; visible?: boolean }[] };
  onView: (box: [number, number, number, number]) => void;
  onCamera: (view: { center: [number, number]; zoom: number }) => void;
};

const pane = () => mockPane.mock.calls.at(-1)?.[0] as Pane;

const fullIds = () =>
  Object.keys(pane().spec.sources).filter((id) => id.startsWith('tracks-full-'));

const coarseShown = () => pane().spec.layers.find((layer) => layer.id === 'tracks')?.visible;

const settleConnectPageFullTracks = async () => {
  for (let at = 0; at < 3; at += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
};

const move = async (box: [number, number, number, number], zoom: number) => {
  await act(async () => {
    pane().onView(box);
    pane().onCamera({ center: [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2], zoom });
  });
};

const phone = fakePhone(() => {
  throw new Error('no reads');
}, []);

async function mount(hash: string) {
  Object.defineProperty(globalThis, 'location', { value: { hash }, configurable: true });
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(
      phone.wrap(<MapScreen queries={phone.queries} methods={[]} route={parse(hash)} />)
    );
  });
  await act(async () => {
    root.root
      .findAll(
        (node) =>
          node.type === 'button' &&
          node.props['aria-expanded'] === false &&
          node.findAll((n) => n.children.includes('maps.layersPanel')).length > 0
      )[0]
      ?.props.onClick();
  });
  return root;
}

const lastPane = () => mockPane.mock.calls.at(-1)?.[0] as { base: string; terrain: boolean };

const press = (root: ReactTestRenderer, label: string) =>
  act(async () => {
    const button = root.root.findAll(
      (node) => node.type === 'button' && node.findAll((n) => n.children.includes(label)).length > 0
    )[0] as ReactTestInstance;
    button.props.onClick();
  });

const pressed = (root: ReactTestRenderer, label: string) =>
  root.root.findAll(
    (node) => node.type === 'button' && node.findAll((n) => n.children.includes(label)).length > 0
  )[0]?.props['aria-checked'] ??
  root.root.findAll(
    (node) => node.type === 'button' && node.findAll((n) => n.children.includes(label)).length > 0
  )[0]?.props['aria-pressed'];

const METHODSConnectPageMapChosen = [
  'map.screen',
  'geo.routeLines',
  'geo.sections',
  'heatmap.setHiddenMany',
];

const ids = Array.from({ length: 12 }, (_, at) => `a${at}`);

const activity = (id: string, at: number) => ({
  activityId: id,
  sportType: 'Ride',
  isVirtual: false,
  bounds: { minLat: 46, maxLat: 46.1, minLng: 7, maxLng: 7.1 },
  startLat: 46.05,
  startLng: 7.05,
  date: 1_700_000_000 + at * 86_400,
  name: `Ride ${id}`,
  distance: 10_000 + at,
  duration: 1800,
});

const SCREENConnectPageMapChosen = {
  screen: {
    activityCount: ids.length,
    availableSportTypes: ['Ride'],
    categoryCounts: [{ family: 'ride', count: ids.length }],
    activities: ids.map(activity),
    routeCount: 0,
    routeLines: null,
    sectionCount: 0,
    sections: null,
    emptyReason: null,
    unmapped: { withoutGps: 0, downloading: 0 },
  },
  routeGeneration: 1,
  sectionStamp: 1,
};

async function open(hash: string) {
  const writes: [string, unknown][] = [];
  const stand = fakePhone((method, params) => {
    if (method === 'map.screen') return SCREENConnectPageMapChosen;
    if (method === 'geo.routeLines' || method === 'geo.sections')
      return { text: JSON.stringify({ type: 'FeatureCollection', features: [] }) };
    if (method === 'heatmap.setHiddenMany') {
      writes.push([method, params]);
      return { ok: true };
    }
    throw new Error(`no read of ${method}`);
  }, METHODSConnectPageMapChosen);
  Object.defineProperty(globalThis, 'location', { value: { hash }, configurable: true });
  let root: ReactTestRenderer | null = null;
  await act(async () => {
    root = createConnectPageMapChosen(
      stand.wrap(
        <MapScreen
          queries={stand.queries}
          methods={METHODSConnectPageMapChosen}
          route={parse(hash)}
        />
      )
    );
  });
  for (let at = 0; at < 3; at += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
  return { root: root as unknown as ReactTestRenderer, writes };
}

const button = (root: ReactTestRenderer, label: string): ReactTestInstance | undefined =>
  root.root.findAll((node) => node.type === 'button' && text(node) === label)[0];

const METHODSConnectPageMapPanel = ['map.screen', 'geo.routeLines', 'geo.sections'];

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

async function openConnectPageMapPanel(hash: string, emptyReason: unknown = null) {
  const stand = fakePhone((method) => {
    if (method === 'map.screen') return screenWith(emptyReason);
    if (method === 'geo.routeLines')
      return { text: JSON.stringify({ type: 'FeatureCollection', features: [] }) };
    if (method === 'geo.sections') return { text: SECTIONS };
    throw new Error(`no read of ${method}`);
  }, METHODSConnectPageMapPanel);
  Object.defineProperty(globalThis, 'location', { value: { hash }, configurable: true });
  Object.defineProperty(globalThis, 'window', {
    value: { addEventListener: () => {}, removeEventListener: () => {} },
    configurable: true,
  });
  let root: ReactTestRenderer | null = null;
  await act(async () => {
    root = create(
      stand.wrap(
        <MapScreen
          queries={stand.queries}
          methods={METHODSConnectPageMapPanel}
          route={parse(hash)}
        />
      )
    );
  });
  for (let at = 0; at < 3; at += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
  return root as unknown as ReactTestRenderer;
}

const METHODSConnectPageMapSpec = [
  'heatmap.tile',
  'geo.sections',
  'geo.routeLines',
  'geo.track',
  'geo.tracks',
];

const input = {
  methods: METHODSConnectPageMapSpec,
  layers: ['starts'] as const,
  heatmapVersion: 0,
};

const base = { ...input, routesVersion: 1, sectionsVersion: 1, starts: { features: [] } };

const layer = (spec: ReturnType<typeof mapSpec>, id: string) =>
  spec.layers.find((each) => each.id === id);

const activityConnectPageMapSpec = (id: string, sportType: string, date: number) =>
  ({
    activityId: id,
    sportType,
    isVirtual: false,
    bounds: { minLat: 0, maxLat: 1, minLng: 0, maxLng: 1 },
    startLat: 0.5,
    startLng: 0.5,
    date,
    name: id,
    distance: 1000,
    duration: 60,
  }) as Parameters<typeof startPoints>[0][number];

const METHODSConnectPageSelectionCard = [
  'map.screen',
  'heatmap.underPoint',
  'geo.sections',
  'geo.section',
];

type PaneConnectPageSelectionCard = {
  camera: { bounds?: number[] };
  onPoint: (at: [number, number]) => void;
};

const lastPaneConnectPageSelectionCard = () =>
  mockPane.mock.calls.at(-1)?.[0] as PaneConnectPageSelectionCard;

const settleConnectPageSelectionCard = async () => {
  for (let at = 0; at < 3; at += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
};

const lineConnectPageSelectionCard = (box: [number, number, number, number]) =>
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

const MAP_SCREENConnectPageSelectionCard = {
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
    if (method === 'map.screen') return MAP_SCREENConnectPageSelectionCard;
    if (method === 'heatmap.underPoint') {
      return { total: 0, truncated: false, traceCap: 100, groups: [], activities: [] };
    }
    throw new Error(`no read of ${method}`);
  }, METHODSConnectPageSelectionCard);
  Object.defineProperty(globalThis, 'location', { value: { hash }, configurable: true });
  const element = (
    <MapScreen
      queries={stand.queries}
      methods={METHODSConnectPageSelectionCard}
      route={parse(globalThis.location.hash)}
    />
  );
  let root: ReactTestRenderer | null = null;
  await act(async () => {
    root = create(stand.wrap(element));
  });
  await settleConnectPageSelectionCard();
  return { stand, root: root as unknown as ReactTestRenderer };
}

const card = (root: ReactTestRenderer) =>
  root.root.findAll((node) => node.type === 'aside' && node.props.id === 'map-selection')[0] as
    ReactTestInstance | undefined;

const METHODSConnectPageTimelineScrub = ['map.screen'];

const SCREENConnectPageTimelineScrub = {
  screen: {
    activityCount: 1,
    availableSportTypes: ['Ride'],
    categoryCounts: [{ family: 'ride', count: 1 }],
    activities: [
      {
        activityId: 'ride',
        sportType: 'Ride',
        isVirtual: false,
        bounds: { minLat: 46.18, maxLat: 46.22, minLng: 7.33, maxLng: 7.37 },
        startLat: 46.2,
        startLng: 7.35,
        date: Date.UTC(2026, 9, 1) / 1000,
        name: 'ride',
        distance: 10_000,
        duration: 1_800,
      },
    ],
    routeCount: 0,
    routeLines: null,
    sectionCount: 0,
    sections: null,
    emptyReason: null,
    unmapped: { withoutGps: 0, downloading: 0 },
  },
  routeGeneration: 1,
  sectionStamp: 1,
};

const settleConnectPageTimelineScrub = async () => {
  for (let at = 0; at < 3; at += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
};

async function openConnectPageTimelineScrub(hash: string) {
  const stand = fakePhone(() => SCREENConnectPageTimelineScrub, METHODSConnectPageTimelineScrub);
  Object.defineProperty(globalThis, 'location', { value: { hash }, configurable: true });
  const page = { stand, root: null as ReactTestRenderer | null };
  await draw(page, hash);
  return page;
}

async function draw(page: Page, hash: string) {
  Object.defineProperty(globalThis, 'location', { value: { hash }, configurable: true });
  const element = (
    <MapScreen
      queries={page.stand.queries}
      methods={METHODSConnectPageTimelineScrub}
      route={parse(hash)}
    />
  );
  await act(async () => {
    if (page.root) page.root.update(page.stand.wrap(element));
    else page.root = create(page.stand.wrap(element));
  });
  await settleConnectPageTimelineScrub();
}

type Page = Awaited<ReturnType<typeof openConnectPageTimelineScrub>>;

const askedParams = (page: Page) =>
  page.stand.callsOf('map.screen').map((call) => JSON.stringify(call.params));

afterAll(settleVariants);

describe('connectListHeader', () => {
  beforeAll(() => {
    useVariant('../../../web/connect/map/MapPane', 0);
    useVariant('@mantine/core', 0);
    useVariant('@mantine/notifications', 0);
    useVariant('react-i18next', 0);
  });

  /**
   * Scenario: the Map, Routes and Sections pages each draw a list pane beside their map.
   *
   * Expected behaviour: all three draw the one list header component, which holds the list's count
   * line and its Columns control. On the Map the header also holds the shared filter row, with the
   * period, the sport chips and More filters, and the distance band sits under More filters rather
   * than as a control of its own.
   */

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
              node.props.label === 'connectPage.columns.distance' &&
              node.props.options !== undefined
          )
        ).toHaveLength(0);
        expect(text(kit(header!, 'list-count-line')[0]!)).toContain('mapScreen.activitySummary');
        root.unmount();
      }
    );
  });
});

describe('connectPageFullTracks', () => {
  beforeAll(() => {
    useVariant('../../../web/connect/map/MapPane', 1);
    useVariant('@mantine/core', 1);
    useVariant('@mantine/notifications', 1);
    useVariant('react-i18next', 0);
  });

  /**
   * Scenario: the map page has the tracks layer on over a library of rides, and the athlete zooms
   * in past street level and back out.
   *
   * Expected behaviour: from zoom 15 the pane's spec mounts one full-track source per filtered ride
   * in view and hides the coarse tracks layer; at zoom 14, after zooming back out, it mounts none
   * and shows the coarse layer again; a view that meets no ride mounts none.
   */

  installHashWindow('#/map');

  beforeEach(async () => {
    mockPane.mockClear();
    const hash = '#/map?layers=tracks';
    Object.defineProperty(globalThis, 'location', { value: { hash }, configurable: true });
    Object.defineProperty(globalThis, 'history', {
      value: { replaceState: () => undefined },
      configurable: true,
    });
    const stand = fakePhone(() => SCREEN, METHODS);
    await act(async () => {
      create(
        stand.wrap(<MapScreen queries={stand.queries} methods={METHODS} route={parse(hash)} />)
      );
    });
    await settleConnectPageFullTracks();
  });

  describe('the tracks layer past street zoom', () => {
    const near: [number, number, number, number] = [7.3, 46.1, 7.4, 46.3];

    it('mounts a full track per ride in view, newest first in the source order, from zoom 15', async () => {
      await move(near, 15);
      expect(fullIds()).toEqual(['tracks-full-new', 'tracks-full-old']);
      expect(pane().spec.sources['tracks-full-new']?.data).toBe('veloq://geo/track/new');
      expect(coarseShown()).toBe(false);
    });

    vaultIt(
      'mounts none at zoom 14 and shows the coarse layer again after zooming out',
      async () => {
        await move(near, 16);
        expect(fullIds()).toHaveLength(2);
        await move(near, 14);
        expect(fullIds()).toEqual([]);
        expect(coarseShown()).toBe(true);
      }
    );

    vaultIt('mounts none where no ride is in view', async () => {
      await move([20, 40, 20.1, 40.1], 16);
      expect(fullIds()).toEqual([]);
      expect(coarseShown()).toBe(true);
    });
  });
});

describe('connectPageMapBase', () => {
  beforeAll(() => {
    useVariant('../../../web/connect/map/MapPane', 1);
    useVariant('@mantine/core', 1);
    useVariant('@mantine/notifications', 1);
    useVariant('react-i18next', 0);
  });

  /**
   * Scenario: the athlete picks the satellite base and the 3D terrain on the global map's layer
   * control, then reloads the page from the address.
   *
   * Expected behaviour: choosing satellite writes `base=satellite` to the address and the pane is
   * given that base; the 3D chip writes `terrain=1` and the pane is given terrain; an address
   * carrying both opens with both on and the controls showing them pressed; choosing a colour scheme
   * base again drops satellite from the address.
   */

  installHashWindow('#/map');

  beforeEach(() => mockPane.mockClear());

  describe('the global map base and terrain controls', () => {
    it('writes base=satellite to the address and hands the pane that base', async () => {
      const root = await mount('#/map');
      await press(root, 'maps.baseSatellite');
      expect(globalThis.location.hash).toContain('base=satellite');
      await act(async () => {
        root.update(
          phone.wrap(
            <MapScreen
              queries={phone.queries}
              methods={[]}
              route={parse(globalThis.location.hash)}
            />
          )
        );
      });
      expect(lastPane().base).toBe('satellite');
      expect(pressed(root, 'maps.baseSatellite')).toBe(true);
    });

    it('writes terrain=1 for the 3D chip, and nothing while it is off', async () => {
      const root = await mount('#/map');
      expect(lastPane().terrain).toBe(false);
      await press(root, 'maps.terrain3D');
      expect(globalThis.location.hash).toContain('terrain=1');
    });

    it('opens an address carrying both with both on', async () => {
      const root = await mount('#/map?base=satellite&terrain=1');
      expect(lastPane()).toMatchObject({ base: 'satellite', terrain: true });
      expect(pressed(root, 'maps.baseSatellite')).toBe(true);
      expect(pressed(root, 'maps.terrain3D')).toBe(true);
    });

    vaultIt('drops satellite from the address when a scheme base is chosen again', async () => {
      const root = await mount('#/map?base=satellite');
      await press(root, 'connectPage.settings.options.dark');
      expect(globalThis.location.hash).toContain('base=dark');
      expect(globalThis.location.hash).not.toContain('satellite');
    });
  });
});

describe('connectPageMapChosen', () => {
  beforeAll(() => {
    useVariant('../../../web/connect/map/MapPane', 0);
    useVariant('@mantine/core', 1);
    useVariant('@mantine/notifications', 1);
    useVariant('react-i18next', 1);
  });

  /**
   * Scenario: the Map page's activity list holds twelve activities with their start marks.
   *
   * Expected behaviour: an address that names two chosen activities opens with them chosen, and the bulk bar's Hide from heatmap sends one
   * `heatmap.setHiddenMany` carrying every chosen id. An address that already names eleven chosen
   * leaves Compare off with its reason. A set in the address is dropped to the rows the list holds.
   * Open in activities carries the map's sports and search to the activities address.
   */

  installHashWindow('#/map');

  describe('the Map list chooses activities', () => {
    it('sends one heatmap write carrying every chosen id', async () => {
      const { root, writes } = await open('#/map?chosen=a1,a3');
      const hide = button(root, 'connectPage.activity.hideFromHeatmap');
      expect(hide).toBeDefined();
      await act(async () => {
        hide?.props.onClick();
      });
      expect(writes).toHaveLength(1);
      const [method, params] = writes[0] as [string, { activityIds: string[]; hidden: boolean }];
      expect(method).toBe('heatmap.setHiddenMany');
      expect([...params.activityIds].sort()).toEqual(['a1', 'a3']);
      expect(params.hidden).toBe(true);
      root.unmount();
    });

    it('opens the Label dialog on exactly the chosen activities, which the list does not know the labels of', async () => {
      const { root, writes } = await open('#/map?chosen=a1,a3');
      const label = button(root, 'connectPage.labels.action');
      expect(label).toBeDefined();
      await act(async () => {
        label?.props.onClick();
      });
      const target = currentLabelTarget();
      expect([...(target?.ids ?? [])].sort()).toEqual(['a1', 'a3']);
      expect(target?.carried).toBeNull();
      expect(writes).toHaveLength(0);
      closeLabelDialog();
      root.unmount();
    });

    vaultIt('leaves Compare off with its reason past ten chosen', async () => {
      const { root } = await open(`#/map?chosen=${ids.slice(0, 11).join(',')}`);
      const text = JSON.stringify(root.toJSON());
      expect(text).toContain('connectPage.explore.compareLimit:10');
      root.unmount();
    });

    vaultIt('offers Compare with ten chosen', async () => {
      const { root } = await open(`#/map?chosen=${ids.slice(0, 10).join(',')}`);
      expect(JSON.stringify(root.toJSON())).not.toContain('compareLimit');
      root.unmount();
    });

    it('drops a chosen id the list does not hold', async () => {
      const { root } = await open('#/map?chosen=a1,gone');
      expect(JSON.stringify(root.toJSON())).toContain('connectPage.table.selected');
      root.unmount();
    });
  });
});

describe('connectPageMapPanel', () => {
  beforeAll(() => {
    useVariant('../../../web/connect/map/MapPane', 0);
    useVariant('@mantine/core', 1);
    useVariant('@mantine/notifications', 1);
    useVariant('react-i18next', 0);
  });

  /**
   * Scenario: the Map page's list panel is open on the sections list, and a filter empties the map.
   *
   * Expected behaviour: the panel is named for the list it holds and offers only the controls that
   * apply to it, with no heading repeating the list's tab, each region has its own accessible name,
   * one fold control is drawn, and an empty filtered map offers a Clear filters action that drops
   * range, sports and band from the address.
   */

  describe('the Map list panel on the sections list', () => {
    vaultIt(
      'is named by the list, repeats no heading and offers none of the activity filters',
      async () => {
        const root = await openConnectPageMapPanel('#/map?list=sections&range=30d&sport=Ride');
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
      const root = await openConnectPageMapPanel('#/map?list=sections');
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
      const root = await openConnectPageMapPanel('#/map?list=sections&selected=section:s1');
      const list = root.root.findByProps({ id: 'map-list' }).props['aria-label'];
      const card = root.root.findByProps({ id: 'map-selection' }).props.label;
      expect(card).toBe('Col');
      expect(card).not.toBe(list);
    });

    vaultIt('draws one fold control', async () => {
      const root = await openConnectPageMapPanel('#/map?list=sections');
      expect(
        root.root.findAll(
          (node) => node.props.id === 'map-panel-fold' && typeof node.type === 'string'
        )
      ).toHaveLength(1);
    });
  });

  describe('the Map empty state under filters', () => {
    it('clears range, sports and band and keeps the rest of the address', async () => {
      const root = await openConnectPageMapPanel(
        '#/map?range=30d&sport=Ride&band=short&list=sections',
        {
          filtered: { mapped: 3 },
        }
      );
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
});

describe('connectPageMapSpec', () => {
  beforeAll(() => {
    useVariant('../../../web/connect/map/MapPane', 2);
    useVariant('@mantine/core', 1);
    useVariant('@mantine/notifications', 1);
    useVariant('react-i18next', 0);
  });

  /**
   * Scenario: the map page paints its markers by sport or by age, dims every mark but the lit one
   * while a row or a line is under the pointer, and draws the focused activity's track from a
   * source that stays mounted when nothing is focused.
   *
   * Expected behaviour: a start point carries its sport's colour and its age; hovering turns the
   * unlit marks and lines faint and leaves the lit one at full strength; the track source is always
   * in the spec, empty with no focus and the activity's own address with one.
   */

  describe('the start points', () => {
    const NOW = 1_800_000_000;
    const YEAR = 365 * 86_400;

    it('carry the sport colour of their family and an age from now to a year back', () => {
      const points = startPoints(
        [
          activityConnectPageMapSpec('ride', 'Ride', NOW),
          activityConnectPageMapSpec('run', 'Run', NOW - YEAR / 2),
        ],
        'light',
        NOW
      );
      const [ride, run] = points.features;
      expect(ride?.properties).toMatchObject({
        id: 'ride',
        colour: sportColour('Ride', 'light'),
        age: 0,
      });
      expect(run?.properties.age).toBeCloseTo(0.5);
      expect(sportColour('Ride', 'light')).not.toBe(sportColour('Run', 'light'));
    });

    vaultIt('leave out an activity that has no start', () => {
      const bare = {
        ...activityConnectPageMapSpec('x', 'Ride', NOW),
        startLat: null,
        startLng: null,
      };
      expect(startPoints([bare], 'dark', NOW).features).toEqual([]);
    });

    vaultIt('take another colour on the dark base', () => {
      expect(sportColour('Run', 'dark')).not.toBe(sportColour('Run', 'light'));
    });
  });

  describe('the spec while a mark is under the pointer', () => {
    const opacity = (dim: boolean) =>
      layer(mapSpec('light', { ...base, dim }), 'starts')?.paint?.['circle-opacity'] as unknown[];

    vaultIt('draws the unlit marks faint and the lit one at full strength', () => {
      expect(opacity(true)?.slice(-2)).toEqual([1, 0.25]);
    });

    vaultIt('draws every mark at full strength with nothing under the pointer', () => {
      expect(opacity(false)?.slice(-2)).toEqual([1, 1]);
      const routes = layer(mapSpec('light', { ...base, dim: true }), 'routes')?.paint?.[
        'line-opacity'
      ] as unknown[];
      expect(routes.slice(-2)).toEqual([1, 0.25]);
    });
  });

  describe('the colouring', () => {
    const colour = (colouring: 'sport' | 'recency') =>
      layer(mapSpec('light', { ...base, colouring }), 'starts')?.paint?.['circle-color'];

    it('reads the sport colour from the point, or interpolates its age', () => {
      expect(colour('sport')).toEqual(['get', 'colour']);
      expect((colour('recency') as unknown[])[0]).toBe('interpolate');
    });
  });

  describe('the focused track', () => {
    vaultIt('is mounted empty with no focus, so the source is never taken down', () => {
      const spec = mapSpec('light', { ...base, track: null });
      expect(spec.sources.track).toMatchObject({
        kind: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
      expect(layer(spec, 'track')).toBeDefined();
    });

    it('reads the activity own line once one is focused, and escapes its id', () => {
      const spec = mapSpec('light', { ...base, track: 'a/1' });
      expect(spec.sources.track).toMatchObject({ data: 'veloq://geo/track/a%2F1' });
    });

    vaultIt('is absent when the phone lists no track read', () => {
      const spec = mapSpec('light', { ...base, methods: ['heatmap.tile'], track: 'a1' });
      expect(spec.sources.track).toBeUndefined();
    });
  });

  describe('the tracks layer', () => {
    const ask = {
      startDate: 100,
      endDate: 200,
      sportTypes: ['Run'],
      distanceBand: 'all',
      isMetric: true,
      nameNeedle: '',
    };
    const tracks = (count: number) => ({ ask, stamp: 7, count });
    const source = (spec: ReturnType<typeof mapSpec>) =>
      spec.sources.tracks as { kind: string; data: unknown };
    const key = (data: unknown) => {
      const found = /^veloq:\/\/geo\/tracks\/([^?]*)\?v=(.*)$/.exec(String(data));
      return { ask: JSON.parse(decodeURIComponent(found?.[1] ?? 'null')), stamp: found?.[2] };
    };

    it('reads the filtered lines at the ask and the stamp while the layer is on and under the cap', () => {
      const spec = mapSpec('light', { ...base, layers: ['tracks'], tracks: tracks(TRACKS_CAP) });
      expect(key(source(spec).data)).toEqual({
        ask: { ...ask, limit: TRACKS_CAP },
        stamp: '7',
      });
      expect(layer(spec, 'tracks')?.visible).toBe(true);
      expect(spec.interactiveLayers).toContain('tracks');
    });

    vaultIt('holds the empty collection over the cap and keeps the layer mounted', () => {
      const spec = mapSpec('light', {
        ...base,
        layers: ['tracks'],
        tracks: tracks(TRACKS_CAP + 1),
      });
      expect(source(spec).data).toEqual({ type: 'FeatureCollection', features: [] });
      expect(layer(spec, 'tracks')).toBeDefined();
    });

    vaultIt('keeps the source mounted and the layer hidden while off, and asks for nothing', () => {
      const spec = mapSpec('light', { ...base, layers: ['starts'], tracks: tracks(10) });
      expect(source(spec).data).toEqual({ type: 'FeatureCollection', features: [] });
      expect(layer(spec, 'tracks')?.visible).toBe(false);
    });

    vaultIt('is drawn under routes and sections and above the heatmap', () => {
      const ids = mapSpec('light', { ...base, layers: ['tracks'], tracks: tracks(1) }).layers.map(
        (each) => each.id
      );
      expect(ids.indexOf('tracks')).toBeGreaterThan(ids.indexOf('heatmap'));
      expect(ids.indexOf('tracks')).toBeLessThan(ids.indexOf('sections'));
      expect(ids.indexOf('tracks')).toBeLessThan(ids.indexOf('routes'));
    });

    vaultIt('is absent from a phone that does not offer geo.tracks', () => {
      const spec = mapSpec('light', {
        ...base,
        methods: METHODSConnectPageMapSpec.filter((m) => m !== 'geo.tracks'),
        layers: ['tracks'],
        tracks: tracks(1),
      });
      expect(spec.sources.tracks).toBeUndefined();
    });
    it('mounts one full track per listed activity and hides the coarse layer while they show', () => {
      const spec = mapSpec('light', {
        ...base,
        layers: ['tracks'],
        tracks: tracks(2),
        fullTracks: ['b', 'a'],
      });
      expect(spec.sources['tracks-full-b']).toEqual({
        kind: 'geojson',
        data: 'veloq://geo/track/b',
      });
      expect(spec.sources['tracks-full-a']).toMatchObject({ data: 'veloq://geo/track/a' });
      const full = layer(spec, 'tracks-full-b') as {
        paint: Record<string, unknown>;
        visible: boolean;
      };
      const coarse = layer(spec, 'tracks') as { paint: Record<string, unknown> };
      expect(full.visible).toBe(true);
      expect(full.paint['line-color']).toEqual(coarse.paint['line-color']);
      expect(full.paint['line-width']).toEqual(coarse.paint['line-width']);
      expect(layer(spec, 'tracks')?.visible).toBe(false);
    });

    vaultIt('shows the coarse layer again with no full tracks listed', () => {
      const spec = mapSpec('light', {
        ...base,
        layers: ['tracks'],
        tracks: tracks(2),
        fullTracks: [],
      });
      expect(layer(spec, 'tracks')?.visible).toBe(true);
      expect(Object.keys(spec.sources).filter((id) => id.startsWith('tracks-full'))).toEqual([]);
    });

    vaultIt('draws no full track while the layer is off or the phone lacks geo.track', () => {
      const off = mapSpec('light', {
        ...base,
        layers: ['starts'],
        tracks: tracks(2),
        fullTracks: ['a'],
      });
      expect(off.sources['tracks-full-a']).toBeUndefined();
      const without = mapSpec('light', {
        ...base,
        methods: METHODSConnectPageMapSpec.filter((m) => m !== 'geo.track'),
        layers: ['tracks'],
        tracks: tracks(2),
        fullTracks: ['a'],
      });
      expect(without.sources['tracks-full-a']).toBeUndefined();
      expect(layer(without, 'tracks')?.visible).toBe(true);
    });
  });
});

describe('connectPageSelectionCard', () => {
  beforeAll(() => {
    useVariant('../../../web/connect/map/MapPane', 1);
    useVariant('@mantine/core', 1);
    useVariant('@mantine/notifications', 1);
    useVariant('react-i18next', 0);
  });

  /**
   * Scenario: a route or section is selected on the Map, Routes or Sections page.
   *
   * Expected behaviour: the selection card shows whether or not the list is folded, with one
   * Open link to the page, named for the kind it opens. The list pages frame the picked line's own bounds, not the list's. A
   * click on empty map clears a held selection, and asks the engine nothing.
   */

  installHashWindow('#/map');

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
        lastPaneConnectPageSelectionCard().onPoint([7.35, 46.2]);
      });
      await settleConnectPageSelectionCard();
      expect(queryValue(parse(globalThis.location.hash), 'selected')).toBeNull();
      expect(stand.callsOf('heatmap.underPoint')).toHaveLength(0);
    });
  });

  describe('the framing of a list page map', () => {
    beforeEach(() => mockPane.mockClear());

    it('fits the picked section, not the whole list', async () => {
      const stand = fakePhone((method) => {
        if (method === 'geo.sections')
          return { text: lineConnectPageSelectionCard([0, 0, 10, 10]) };
        if (method === 'geo.section') return { text: lineConnectPageSelectionCard([1, 2, 3, 4]) };
        throw new Error(`no read of ${method}`);
      }, METHODSConnectPageSelectionCard);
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
      await settleConnectPageSelectionCard();
      expect(lastPaneConnectPageSelectionCard().camera.bounds).toEqual([0, 0, 10, 10]);
      await act(async () => {
        (root as unknown as ReactTestRenderer).update(draw('s1'));
      });
      await settleConnectPageSelectionCard();
      expect(lastPaneConnectPageSelectionCard().camera.bounds).toEqual([1, 2, 3, 4]);
    });
  });
});

describe('connectPageTimelineScrub', () => {
  beforeAll(() => {
    useVariant('../../../web/connect/map/MapPane', 1);
    useVariant('@mantine/core', 1);
    useVariant('@mantine/notifications', 1);
    useVariant('react-i18next', 0);
  });

  /**
   * Scenario: the athlete drags a handle of the global map's timeline. The handles follow the
   * pointer, and the page does not ask the phone for the screen again while they move, because a
   * screen read that is loading leaves the handles empty until it answers.
   *
   * Expected behaviour: moving since or until asks for the screen with the same arguments as before,
   * whatever the clock reads at the move; choosing another range asks for the window of that range.
   */

  installHashWindow('#/map');

  /** A page open on `hash`, reading from a phone that answers every screen read alike. */

  /** The page drawn from the address `hash` names, updating the renderer when one is mounted. */

  beforeEach(() => {
    jest.useFakeTimers({
      now: new Date(2026, 10, 30, 9, 0, 0),
      doNotFake: [
        'setTimeout',
        'clearTimeout',
        'setInterval',
        'clearInterval',
        'setImmediate',
        'clearImmediate',
        'nextTick',
        'queueMicrotask',
      ],
    });
    mockPane.mockClear();
  });

  afterEach(() => jest.useRealTimers());

  describe('the screen read while the timeline is scrubbed', () => {
    it('asks for the same screen while the handles move, whatever the clock reads', async () => {
      const page = await openConnectPageTimelineScrub('#/map?since=2026-01-01&until=2026-11-30');
      const first = askedParams(page);
      expect(first.length).toBeGreaterThan(0);

      jest.setSystemTime(new Date(2026, 10, 30, 9, 0, 7));
      await draw(page, '#/map?since=2026-02-01&until=2026-11-30');
      await draw(page, '#/map?since=2026-02-01&until=2026-11-29');

      expect(new Set(askedParams(page)).size).toBe(1);
    });

    it('asks for the window of a range once it is chosen', async () => {
      const page = await openConnectPageTimelineScrub('#/map');
      const initial = page.stand.callsOf('map.screen').at(-1)?.params as { startDate: number };

      await draw(page, '#/map?range=lastYear');

      const chosen = page.stand.callsOf('map.screen').at(-1)?.params as { startDate: number };
      expect(chosen.startDate).not.toBe(initial.startDate);
      expect(chosen.startDate).toBe(Date.UTC(2025, 0, 1) / 1000);
    });
  });
});
