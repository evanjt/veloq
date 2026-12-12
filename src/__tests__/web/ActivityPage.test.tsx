import {
  act,
  type ReactTestInstance,
  type ReactTestRenderer,
  create as createConnectPageActivityPage,
} from 'react-test-renderer';
import {
  ActivityPage,
  ManageActivity,
  type Position,
} from '../../../web/connect/pages/ActivityPage';
import type { DetailData } from '../../../web/connect/activity';
import type { ChartData } from '../../../web/connect/chart';
import type { FfiActivityRecord } from '../../../web/connect/schema';
import { ConfirmDialog, ToastProvider } from '../../../web/connect/ui';
import { fakePhone } from '../__shared__/connectPhone';
import { createWithKit as create } from '../__shared__/connectKit';
import { RoutesPage } from '../../../web/connect/pages/RoutesPage';
import { SectionsPage } from '../../../web/connect/pages/SectionsPage';
import { WriteToasts } from '../../../web/connect/shell/WriteToasts';
import { installHashWindow } from '../__shared__/connectHashWindow';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';
import type { Detail } from '../../../web/connect/feedReads';
import { PageNameContext } from '../../../web/connect/shell/pageName';
import { driveNeighbourKey } from '../../../web/connect/listHandle';
import { keyAction, type Route } from '../../../web/connect/router';
import { listShortcuts } from '../../../web/connect/shortcuts';
import { km, paceText } from '../../../web/connect/format';

jest.mock('@mantine/notifications', () =>
  require('../__shared__/moduleVariants').variants('@mantine/notifications', [
    () => ({
      ...jest.requireActual('@mantine/notifications'),
      ...require('../__shared__/connectNotificationsStandIn'),
    }),
    () => jest.requireActual('@mantine/notifications'),
  ])
);

jest.mock('../../../web/connect/ui/Dialog', () =>
  require('../__shared__/moduleVariants').variants('../../../web/connect/ui/Dialog', [
    () => ({
      ...jest.requireActual('../../../web/connect/ui/Dialog'),
      ConfirmDialog: () => null,
    }),
    () => jest.requireActual('../../../web/connect/ui/Dialog'),
  ])
);

jest.mock('../../../web/connect/map/ActivityMap', () =>
  require('../__shared__/moduleVariants').variants('../../../web/connect/map/ActivityMap', [
    () => ({
      ActivityMap: (props: MapProps) => {
        mapProps = props;
        return null;
      },
    }),
    () => jest.requireActual('../../../web/connect/map/ActivityMap'),
    () => ({ ActivityMap: () => null }),
    () => ({
      ActivityMap: (props: MapPropsConnectPageActivityPage) => {
        mapPropsConnectPageActivityPage = props;
        return props.colourControl ?? null;
      },
    }),
  ])
);

jest.mock('@mantine/core', () =>
  require('../__shared__/moduleVariants').variants(
    '@mantine/core',
    [
      () => jest.requireActual('@mantine/core'),
      () => require('../__shared__/connectKitModal').withInlineModal(),
    ],
    1
  )
);

type MapProps = {
  range?: { from: number; to: number } | null;
  create?: {
    labels: { start: string; end: string };
    onRange: (range: { from: number; to: number }) => void;
  } | null;
};

let mapProps: MapProps | null = null;

const RECORD = {
  id: 'ride-3',
  name: 'Lake loop',
  sportType: 'Ride',
  startDateLocal: '2026-05-02T08:15:00',
} as unknown as FfiActivityRecord;

const DETAIL = { hasGpsTrack: true, intervalsId: null, provenance: null } as unknown as DetailData;

const SAMPLES = 600;

const DATA: ChartData = {
  time: Array.from({ length: SAMPLES }, (_, i) => i * 6),
  distance: Array.from({ length: SAMPLES }, (_, i) => i * 40),
  series: { altitude: Array.from({ length: SAMPLES }, (_, i) => 400 + i * 0.1) },
};

class FakeResizeObserver {
  observe() {}
  disconnect() {}
}

const writes: [string, unknown][] = [];

const phone = fakePhone((method, params) => {
  if (method === 'section.create') {
    writes.push([method, params]);
    return { sectionId: 'section-new' };
  }
  if (method === 'section.disable') {
    writes.push([method, params]);
    return { ok: true };
  }
  return { text: '', heatmapHidden: false, ok: true };
});

async function mount(route?: Route) {
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = FakeResizeObserver;
  mapProps = null;
  writes.length = 0;
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(
      phone.wrap(
        <ToastProvider dismissLabel="dismiss">
          <ActivityPage
            id="ride-3"
            record={RECORD}
            detail={undefined}
            detailData={DETAIL}
            data={DATA}
            queries={phone.queries}
            {...(route ? { route } : {})}
          />
        </ToastProvider>
      ),
      { createNodeMock: () => ({ getBoundingClientRect: () => ({ width: 640, left: 0 }) }) }
    );
  });
  return root;
}

const hosts = (root: ReactTestRenderer | ReactTestInstance, type: string) =>
  ('root' in root ? root.root : root).findAll((node) => node.type === type);

const textOf = (node: ReactTestInstance): string =>
  node.children.map((child) => (typeof child === 'string' ? child : textOf(child))).join('');

const byId = (root: ReactTestRenderer, id: string) => root.root.findAllByProps({ id });

const buttonOf = (root: ReactTestRenderer, label: string) =>
  hosts(root, 'button').find((b) => textOf(b).includes(label))!;

const press = async (root: ReactTestRenderer, label: string) => {
  await act(async () => buttonOf(root, label).props.onClick());
  for (let at = 0; at < 6; at += 1) await act(async () => Promise.resolve());
};

const chartSvg = (root: ReactTestRenderer) =>
  hosts(root, 'svg').find((svg) => svg.props.role === 'group' && svg.props['aria-label'])!;

const pixelAt = (root: ReactTestRenderer, fraction: number) => {
  const rect = hosts(chartSvg(root), 'rect')[0]!;
  return Number(rect.props.x) + fraction * Number(rect.props.width);
};

const pointer = (clientX: number) => ({
  clientX,
  button: 0,
  pointerId: 1,
  currentTarget: {
    getBoundingClientRect: () => ({ left: 0 }),
    setPointerCapture: () => undefined,
  },
});

const field = (root: ReactTestRenderer, label: string) => {
  const caption = hosts(root, 'label').find((node) => textOf(node).includes(label));
  return hosts(root, 'input').find((input) => input.props.id === caption?.props.htmlFor)!;
};

const formOf = (node: ReactTestInstance) => {
  let at: ReactTestInstance | null = node;
  while (at && at.type !== 'form') at = at.parent;
  if (!at) throw new Error('the field sits in no form');
  return at;
};

const typeInto = async (root: ReactTestRenderer, label: string, text: string) => {
  const input = field(root, label);
  await act(async () => input.props.onChange({ currentTarget: { value: text } }));
  await act(async () =>
    formOf(field(root, label)).props.onSubmit({ preventDefault: () => undefined })
  );
};

const keys: ((event: { key: string; preventDefault: () => void }) => void)[] = [];

const SECTION = {
  id: 's1',
  name: 'Col',
  distanceMeters: 1000,
  sectionType: 'auto',
  isLift: false,
  disabled: false,
  isUserDefined: false,
};

const SECTION_DETAIL = {
  activityCount: 1,
  section: SECTION,
  activityRows: [
    {
      activityId: 'p1',
      name: 'p1',
      sportType: 'Ride',
      startTime: 1_700_000_000,
      distance: 1000,
      movingTime: 300,
      averageSpeed: 3,
    },
  ],
  history: [],
  geometryVersions: [],
  mergeCandidates: [],
  excludedActivityIds: ['gone1'],
};

const ROUTE_DETAIL = {
  group: { customName: 'Loop', activityIds: ['r1'] },
  distanceMeters: 1000,
  elevationGainMeters: 10,
  excludedAttempts: [
    { activityId: 'gone1', name: 'Old ride', date: 1_700_000_000, movingTime: 900 },
  ],
};

const LISTED = {
  visitCount: 4,
  distanceMeters: 1200,
  avgGradePercent: 5.4,
  trend: 0.3,
  bestTimeSecs: null,
  lastAttempt: null,
  latestIsRecord: false,
  sectionType: 'auto',
  isUserDefined: false,
  disabled: false,
  isLift: false,
};

const ATTEMPTS = {
  best: { activityId: 'p1' },
  performances: [{ activityId: 'p1', name: 'p1', date: 1_700_000_000, speed: 3, movingTime: 300 }],
};

const WRITES = new Set([
  'section.rename',
  'section.setLift',
  'section.disable',
  'section.accept',
  'section.acceptMany',
  'section.unaccept',
  'section.excludeActivity',
  'section.includeActivity',
  'route.rename',
  'route.excludeActivity',
  'route.includeActivity',
  'heatmap.setHidden',
  'section.merge',
  'section.restore',
  'section.editBounds',
]);

function fakeSession(refuse?: string, hold = false, candidates: unknown[] = []) {
  const reads: string[] = [];
  const writes: [string, unknown][] = [];
  const named = { name: SECTION.name };
  const held: { release: (refusal: string | null) => void } = { release: () => undefined };
  const phone = fakePhone(async (method, params) => {
    if (WRITES.has(method)) {
      if (hold) {
        await new Promise<void>((resolve, reject) => {
          held.release = (refusal) => (refusal === null ? resolve() : reject(new Error(refusal)));
        });
      }
      if (refuse) throw new Error(refuse);
      writes.push([method, params]);
      if (method === 'section.rename') named.name = (params as { name: string }).name;
      if (method === 'section.acceptMany')
        return { ok: true, ids: (params as { ids: string[] }).ids };
      if (method === 'section.merge') return { sectionId: 's1', departed: [] };
      return { ok: true };
    }
    reads.push(method);
    switch (method) {
      case 'routes.screen':
        return {
          groups: [],
          filteredGroupCount: 0,
          hasMoreGroups: false,
          sections: [
            { ...LISTED, id: 's1', name: 'Col' },
            { ...LISTED, id: 's2', name: 'Pass' },
          ],
          filteredSectionCount: 2,
          hasMoreSections: false,
        };
      case 'section.detail':
        return {
          ...SECTION_DETAIL,
          section: { ...SECTION, name: named.name },
          mergeCandidates: candidates,
        };
      case 'section.mergePreview':
        return { dropped: [], lapsRemeasured: 0 };
      case 'route.detail':
        return ROUTE_DETAIL;
      case 'route.attempts':
        return ATTEMPTS;
      case 'activity.detail':
        return { heatmapHidden: false };
      case 'section.performance':
      case 'route.performance':
        return {
          chartData: { points: [] },
          histograms: { forward: null, reverse: null },
          recordProgression: { forward: [], reverse: [] },
          trendCurves: { forwardTime: null },
          curves: null,
          curvesPending: false,
        };
      case 'section.history':
        return { history: [], geometryVersions: [], pinnedVersion: null, names: [] };
      default:
        throw new Error(`unexpected read ${method}`);
    }
  });
  return { phone, reads, writes, held };
}

function Switch() {
  return <ManageActivity id="a1" onClose={() => undefined} />;
}

async function hideFromHeatmap(root: ReactTestRenderer) {
  await act(async () => {
    root.root.findByType('input').props.onChange({ currentTarget: { checked: false } });
  });
  await settle();
}

async function settle() {
  for (let at = 0; at < 6; at += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

async function mountConnectPageRoutesEditsPage(element: React.ReactElement) {
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(element);
  });
  await settle();
  return root;
}

const routeRoute: Route = { screen: 'route', id: 'r1', query: [] };

const button = (root: ReactTestRenderer, key: string) => {
  const found = root.root.findAll(
    (node) => node.type === 'button' && node.findAll((n) => n.children.includes(key)).length > 0
  );
  if (found.length === 0) throw new Error(`no button ${key}`);
  return found[0];
};

async function pressConnectPageRoutesEditsPage(root: ReactTestRenderer, key: string) {
  await act(async () => {
    button(root, key).props.onClick({ stopPropagation: () => undefined });
  });
  await settle();
}

async function openManage(root: ReactTestRenderer) {
  const trigger = root.root
    .findByProps({ id: 'route-header' })
    .findAll(
      (node) =>
        node.type === 'button' &&
        node.props['aria-haspopup'] === 'menu' &&
        node.findAll((n) => n.children.includes('connectPage.activity.more')).length > 0
    )[0]!;
  await act(async () => trigger.props.onClick());
  const manage = root.root.findAll(
    (node) =>
      node.type === 'button' &&
      node.props.role === 'menuitem' &&
      node.findAll((n) => n.children.includes('connectPage.activity.manage')).length > 0
  )[0]!;
  await act(async () => manage.props.onClick());
  await settle();
}

async function rename(root: ReactTestRenderer, name: string) {
  await openManage(root);
  const input = root.root.findByProps({ className: 'rename' }).findByType('input');
  await act(async () => {
    input.props.onChange({ currentTarget: { value: name } });
  });
  await act(async () => {
    root.root.findByProps({ className: 'rename' }).props.onSubmit({ preventDefault: () => {} });
  });
  await settle();
}

async function selectRow(root: ReactTestRenderer, id: string) {
  const row = root.root.findAll((node) => node.type === 'tr' && node.props['data-row'] === id)[0];
  await act(async () => {
    row?.props.onClick({
      shiftKey: false,
      ctrlKey: false,
      metaKey: false,
      stopPropagation: () => undefined,
    });
  });
}

const count = (reads: string[], method: string) => reads.filter((r) => r === method).length;

const RECORDConnectPageActivityHeader = {
  id: 'run-9',
  isDetail: false,
  name: 'Harbour sprint',
  sportType: 'Run',
  startDateLocal: '2026-03-04T18:05:00',
  description: null,
  deviceName: null,
  movingTime: 1_320,
  distance: 5_000,
  elevationGain: 12,
  avgHr: null,
  maxHr: null,
  avgPower: null,
  trainingLoad: null,
} as unknown as FfiActivityRecord;

const DETAILConnectPageActivityHeader: Detail = {
  id: 'run-9',
  movingTime: 1_320,
  elapsedTime: 1_400,
  averageSpeed: 3.79,
  maxSpeed: 5.1,
};

function textOfConnectPageActivityHeader(node: ReactTestInstance | string): string {
  return typeof node === 'string'
    ? node
    : node.children.map(textOfConnectPageActivityHeader).join('');
}

async function mountConnectPageActivityHeader(
  element: React.ReactElement,
  names: (name: string | null) => void
) {
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(<PageNameContext.Provider value={names}>{element}</PageNameContext.Provider>);
  });
  return root;
}

const byIdConnectPageActivityHeader = (root: ReactTestRenderer, id: string) =>
  textOfConnectPageActivityHeader(root.root.findByProps({ id }));

const statValues = (root: ReactTestRenderer) =>
  root.root.findAll((node) => node.type === 'dd').map(textOfConnectPageActivityHeader);

let hash = '';

const RECORDConnectPageActivityNeighbours = {
  id: 'ride-3',
  name: 'Lake loop',
  sportType: 'Ride',
  startDateLocal: '2026-05-02T08:15:00',
  movingTime: 3_600,
  distance: 24_900,
  elevationGain: 420,
} as unknown as FfiActivityRecord;

type Neighbours = { newer: string | null; older: string | null };

const mounted: ReactTestRenderer[] = [];

async function mountConnectPageActivityNeighbours(neighbours: Neighbours | undefined) {
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(
      <ActivityPage
        id="ride-3"
        record={RECORDConnectPageActivityNeighbours}
        detail={undefined}
        data={null}
        neighbours={neighbours}
      />
    );
  });
  mounted.push(root);
  return root;
}

const textOfConnectPageActivityNeighbours = (node: ReactTestInstance | string): string =>
  typeof node === 'string' ? node : node.children.map(textOfConnectPageActivityNeighbours).join('');

const steps = (root: ReactTestRenderer) =>
  root.root.findAll((node) => node.type === 'nav' && node.props['data-kit'] === 'detail-steps');

const link = (root: ReactTestRenderer, name: RegExp) =>
  root.root.findAll(
    (node) => node.type === 'a' && name.test(textOfConnectPageActivityNeighbours(node))
  )[0]?.props;

function pressConnectPageActivityNeighbours(
  key: string,
  target: { tagName?: string } = { tagName: 'BODY' }
) {
  const action = keyAction({ key, target });
  return action ? driveNeighbourKey(key, action, target) : false;
}

type MapPropsConnectPageActivityPage = {
  colourControl?: React.ReactNode;
  position: Position | null;
  onPosition: (position: Position | null) => void;
  range?: { from: number; to: number } | null;
  colour?: {
    stream: string;
    values: readonly number[];
    distance: readonly number[];
    zones?: readonly { zone: number; upper: number | null }[];
  } | null;
};

let mapPropsConnectPageActivityPage: MapPropsConnectPageActivityPage | null = null;

const RECORDConnectPageActivityPage = {
  id: 'ride-3',
  name: 'Lake loop',
  sportType: 'Ride',
  startDateLocal: '2026-05-02T08:15:00',
  movingTime: 3_600,
  distance: 24_900,
  elevationGain: 420,
  avgHr: 141,
  avgPower: 212,
} as unknown as FfiActivityRecord;

const DETAILConnectPageActivityPage = {
  hasGpsTrack: true,
  intervalsId: 'i4242',
  provenance: 'intervals',
  heatmapHidden: false,
} as unknown as DetailData;

const wave = (base: number, amplitude: number) =>
  Array.from({ length: SAMPLES }, (_, i) => base + amplitude * Math.sin(i / 25));

const DATAConnectPageActivityPage: ChartData = {
  time: Array.from({ length: SAMPLES }, (_, i) => i * 6),
  distance: Array.from({ length: SAMPLES }, (_, i) => i * 41.5),
  series: {
    altitude: wave(420, 60),
    heartrate: wave(140, 20),
    watts: wave(210, 90),
    grade: wave(0, 5),
  },
};

const RANGE_ANSWER = {
  range: {
    samples: 101,
    elapsedSeconds: 600,
    movingSeconds: 590,
    distance: 4150,
    climb: 61,
    descent: 12,
    averageGrade: 1.5,
    averageHeartRate: 150,
    maxHeartRate: 171,
    averageWatts: 230,
    maxWatts: 777,
    normalisedPower: 251,
    averageSpeed: 7,
    pace: null,
    averageCadence: null,
  },
};

const phoneConnectPageActivityPage = fakePhone((method) =>
  method === 'activity.range' ? RANGE_ANSWER : { text: '', heatmapHidden: false, ok: true }
);

async function mountConnectPageActivityPage(
  props: Partial<React.ComponentProps<typeof ActivityPage>> = {}
) {
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = FakeResizeObserver;
  mapPropsConnectPageActivityPage = null;
  let root!: ReactTestRenderer;
  await act(async () => {
    root = createConnectPageActivityPage(
      phoneConnectPageActivityPage.wrap(
        <ActivityPage
          id="ride-3"
          record={RECORDConnectPageActivityPage}
          detail={undefined}
          detailData={DETAILConnectPageActivityPage}
          data={DATAConnectPageActivityPage}
          queries={phoneConnectPageActivityPage.queries}
          {...props}
        />
      ),
      {
        createNodeMock: () => ({
          getBoundingClientRect: () => ({ width: 640, left: 0 }),
        }),
      }
    );
  });
  return root;
}

const lanesOf = (root: ReactTestRenderer) =>
  hosts(root, 'g')
    .filter((g) => g.props['data-lane'])
    .map((g) => g.props['data-lane']);

function pixelAtConnectPageActivityPage(root: ReactTestRenderer, fraction: number) {
  const rect = hosts(chartSvg(root), 'rect')[0]!;
  const left = Number(rect.props.x);
  return left + fraction * Number(rect.props.width);
}

afterAll(settleVariants);

describe('ActivityPage', () => {
  beforeAll(() => {
    useVariant('@mantine/notifications', 0);
    useVariant('../../../web/connect/ui/Dialog', 0);
    useVariant('../../../web/connect/map/ActivityMap', 0);
    useVariant('@mantine/core', 1);
  });

  describe('connectPageCreateSection', () => {
    beforeAll(() => {
      useVariant('../../../web/connect/ui/Dialog', 0);
      useVariant('../../../web/connect/map/ActivityMap', 0);
      useVariant('@mantine/core', 0);
    });

    /**
     * Scenario: the activity page cuts a section from the ride on screen.
     *
     * Expected behaviour: Create section opens a panel with no range, and Create stays disabled until
     * the charts are brushed; a brush on the charts, the two grips on the map and the distances typed
     * into the fields all set the same range; Create sends one `section.create` with that index
     * range, the ride's sport and the name, and the toast's undo takes the new section out with
     * `section.disable`. Five points are the least a section keeps, so a range tighter than that
     * cannot be created. Escape closes an unchanged panel; once a name or range is set it asks
     * first, and Escape inside a text field leaves the panel as it is.
     */

    // The dialog's own modal needs a browser window, which this suite replaces with a stub; the test
    // reads the props the panel gives it.

    // Enter in a field submits its form in a browser; the test renderer has no such default, so the
    // test submits the field's own form.

    beforeEach(() => {
      keys.length = 0;
      (globalThis as { window?: unknown }).window = {
        addEventListener: (
          type: string,
          listener: (event: { key: string; preventDefault: () => void }) => void
        ) => {
          if (type === 'keydown') keys.push(listener);
        },
        removeEventListener: (type: string, listener: (event: never) => void) => {
          const at = keys.indexOf(listener as never);
          if (type === 'keydown' && at >= 0) keys.splice(at, 1);
        },
      };
    });

    afterEach(() => delete (globalThis as { window?: unknown }).window);

    describe('cutting a section from the activity page', () => {
      vaultIt(
        'opens with no range chosen and Create disabled, and hands the map the two grips',
        async () => {
          const root = await mount();
          expect(byId(root, 'create-section')).toHaveLength(0);
          expect(mapProps?.create ?? null).toBeNull();
          await press(root, 'connectPage.activity.createSection');
          expect(byId(root, 'create-section').length).toBeGreaterThan(0);
          expect(mapProps?.range ?? null).toBeNull();
          expect(buttonOf(root, 'connectPage.activity.createSave').props.disabled).toBe(true);
          await press(root, 'connectPage.activity.createSave');
          expect(writes).toEqual([]);
          expect(mapProps?.create?.labels.start).toBe('connectPage.activity.createStartHandle');
        }
      );

      it('sends the brushed index range, the sport and the name, and undoes the section it made', async () => {
        const root = await mount();
        await press(root, 'connectPage.activity.createSection');
        await act(async () => chartSvg(root).props.onPointerDown(pointer(pixelAt(root, 0.25))));
        await act(async () => chartSvg(root).props.onPointerMove(pointer(pixelAt(root, 0.5))));
        await act(async () => chartSvg(root).props.onPointerUp(pointer(pixelAt(root, 0.5))));
        const brushed = mapProps!.range!;
        expect(brushed.to).toBeGreaterThan(brushed.from);

        await act(async () =>
          field(root, 'connectPage.routes.name').props.onChange({
            currentTarget: { value: ' Climb ' },
          })
        );
        await press(root, 'connectPage.activity.createSave');
        expect(writes).toEqual([
          [
            'section.create',
            {
              activityId: 'ride-3',
              startIndex: brushed.from,
              endIndex: brushed.to,
              sport: 'Ride',
              name: 'Climb',
            },
          ],
        ]);
        expect(byId(root, 'create-section')).toHaveLength(0);

        const open = hosts(root, 'a').find((link) =>
          textOf(link).includes('connectPage.sections.open')
        );
        expect(open?.props.href).toBe('#/section/section-new');

        await press(root, 'connectPage.sections.undo');
        expect(writes[1]).toEqual(['section.disable', { id: 'section-new' }]);
      });

      vaultIt('opens the panel at once when the address asks for it', async () => {
        const root = await mount({ screen: 'activity', id: 'ride-3', query: [['create', '1']] });
        expect(byId(root, 'create-section').length).toBeGreaterThan(0);
      });

      it('sends the range the grips were dragged to, with no name when none was typed', async () => {
        const root = await mount();
        await press(root, 'connectPage.activity.createSection');
        await act(async () => mapProps!.create!.onRange({ from: 120, to: 340 }));
        expect(mapProps?.range).toEqual({ from: 120, to: 340 });
        await press(root, 'connectPage.activity.createSave');
        expect(writes[0]).toEqual([
          'section.create',
          { activityId: 'ride-3', startIndex: 120, endIndex: 340, sport: 'Ride', name: null },
        ]);
      });

      it('moves an end to the sample nearest the distance typed in, and keeps the five points between them', async () => {
        const root = await mount();
        await press(root, 'connectPage.activity.createSection');
        await typeInto(root, 'connectPage.activity.createStart', '2.0');
        expect(mapProps?.range?.from).toBe(50);
        await typeInto(root, 'connectPage.activity.createEnd', '2.04');
        expect(mapProps?.range).toEqual({ from: 50, to: 54 });
        await press(root, 'connectPage.activity.createSave');
        expect(writes[0]?.[1]).toMatchObject({ startIndex: 50, endIndex: 54 });
      });

      it('refuses a range under five points', async () => {
        const root = await mount();
        await press(root, 'connectPage.activity.createSection');
        await act(async () => mapProps!.create!.onRange({ from: 100, to: 102 }));
        expect(buttonOf(root, 'connectPage.activity.createSave').props.disabled).toBe(true);
        expect(root.root.findAll((node) => node.props.role === 'alert')).not.toHaveLength(0);
        await press(root, 'connectPage.activity.createSave');
        expect(writes).toEqual([]);
      });

      const escape = async (target?: { tagName: string }) =>
        act(async () => {
          for (const listener of keys) {
            (listener as (event: unknown) => void)({
              key: 'Escape',
              target,
              preventDefault: () => undefined,
            });
          }
        });
      const asking = (root: ReactTestRenderer) =>
        root.root.findAllByType(ConfirmDialog).some((dialog) => dialog.props.open);

      vaultIt('closes an unchanged panel on Escape and on Cancel and sends nothing', async () => {
        const root = await mount();
        await press(root, 'connectPage.activity.createSection');
        expect(keys.length).toBeGreaterThan(0);
        await escape();
        expect(byId(root, 'create-section')).toHaveLength(0);
        await press(root, 'connectPage.activity.createSection');
        await press(root, 'connectPage.sections.cancel');
        expect(byId(root, 'create-section')).toHaveLength(0);
        expect(writes).toEqual([]);
      });

      vaultIt('keeps the panel when Escape is pressed in the Name field', async () => {
        const root = await mount();
        await press(root, 'connectPage.activity.createSection');
        await act(async () =>
          field(root, 'connectPage.routes.name').props.onChange({
            currentTarget: { value: 'Climb' },
          })
        );
        await escape({ tagName: 'INPUT' });
        expect(byId(root, 'create-section').length).toBeGreaterThan(0);
        expect(asking(root)).toBe(false);
      });

      it('asks before Escape or Cancel drops a name or a range, and keeps the panel until confirmed', async () => {
        const root = await mount();
        await press(root, 'connectPage.activity.createSection');
        await act(async () => mapProps!.create!.onRange({ from: 120, to: 340 }));
        await escape({ tagName: 'DIV' });
        expect(byId(root, 'create-section').length).toBeGreaterThan(0);
        expect(asking(root)).toBe(true);
        await act(async () => root.root.findAllByType(ConfirmDialog)[0]!.props.onClose());
        expect(asking(root)).toBe(false);
        await press(root, 'connectPage.sections.cancel');
        expect(asking(root)).toBe(true);
        await act(async () => root.root.findAllByType(ConfirmDialog)[0]!.props.onConfirm());
        expect(byId(root, 'create-section')).toHaveLength(0);
        expect(writes).toEqual([]);
      });

      vaultIt('offers no way to cut a ride that has no track', async () => {
        (globalThis as { ResizeObserver?: unknown }).ResizeObserver = FakeResizeObserver;
        let root!: ReactTestRenderer;
        await act(async () => {
          root = create(
            phone.wrap(
              <ToastProvider dismissLabel="dismiss">
                <ActivityPage
                  id="ride-3"
                  record={RECORD}
                  detail={undefined}
                  detailData={{ ...DETAIL, hasGpsTrack: false } as DetailData}
                  data={DATA}
                  queries={phone.queries}
                />
              </ToastProvider>
            ),
            { createNodeMock: () => ({ getBoundingClientRect: () => ({ width: 640, left: 0 }) }) }
          );
        });
        expect(hosts(root, 'button').map(textOf)).not.toContain(
          'connectPage.activity.createSection'
        );
      });
    });
  });

  describe('connectPageRoutesEditsPage', () => {
    beforeAll(() => {
      useVariant('../../../web/connect/ui/Dialog', 1);
      useVariant('../../../web/connect/map/ActivityMap', 1);
      useVariant('@mantine/core', 1);
    });

    /**
     * Scenario: the section and route panes and the activity's Manage panel
     * offer the engine's edits against a fake link.
     *
     * Expected behaviour: each affordance sends its write method with the params
     * the engine asks, the pane asks its reads again after an `ok`, and a refusal
     * shows the engine's text with no further read.
     */

    installHashWindow('#/map');

    /**
     * A held write stays out until `release` answers it: `null` for an ok, a text
     * for the engine's refusal.
     */

    /** The Manage panel given the phone the way the activity page gives it. */

    /** Turns the heatmap switch of the Manage panel off. */

    /** The button whose label is the translation key, as no catalogue is loaded here. */

    /** Selects the row with a plain click, as the table's own handler reads it. */

    describe('the route pane edits', () => {
      beforeAll(() => {
        // The page writes the address when the selection changes.
        Object.defineProperty(globalThis, 'location', { value: { hash: '' }, configurable: true });
      });

      it('renames and excludes through the route methods, reading again after each', async () => {
        const { phone, reads, writes } = fakeSession();
        const root = await mountConnectPageRoutesEditsPage(
          phone.wrap(<RoutesPage route={routeRoute} />)
        );
        await rename(root, 'Lap');
        await selectRow(root, 'p1');
        await pressConnectPageRoutesEditsPage(root, 'connectPage.routes.excludeSelected');
        await selectRow(root, 'gone1');
        await pressConnectPageRoutesEditsPage(root, 'connectPage.routes.includeSelected');
        expect(writes).toEqual([
          ['route.rename', { id: 'r1', name: 'Lap' }],
          ['route.excludeActivity', { id: 'r1', activityId: 'p1' }],
          ['route.includeActivity', { id: 'r1', activityId: 'gone1' }],
        ]);
        expect(count(reads, 'route.detail')).toBe(1 + writes.length);
        root.unmount();
      });
    });

    describe('the activity Manage panel heatmap switch', () => {
      it('hides the activity then reads its state again, and shows a refusal', async () => {
        const { phone, reads, writes } = fakeSession();
        const root = await mountConnectPageRoutesEditsPage(phone.wrap(<Switch />));
        await hideFromHeatmap(root);
        expect(writes).toEqual([['heatmap.setHidden', { activityId: 'a1', hidden: true }]]);
        expect(count(reads, 'activity.detail')).toBe(2);
        root.unmount();

        const refused = fakeSession('not now');
        const again = await mountConnectPageRoutesEditsPage(refused.phone.wrap(<Switch />));
        await hideFromHeatmap(again);
        expect(
          again.root.findAll((n) => n.props.role === 'alert').map((n) => n.children.slice(-1))
        ).toContainEqual(['not now']);
        expect(count(refused.reads, 'activity.detail')).toBe(1);
        again.unmount();
      });

      it('shows an undo toast for a hide, and undo sends the inverse and reads the state again', async () => {
        const { phone, reads, writes } = fakeSession();
        const root = await mountConnectPageRoutesEditsPage(
          phone.wrap(
            <WriteToasts>
              <Switch />
            </WriteToasts>
          )
        );
        await hideFromHeatmap(root);
        const toasts = () =>
          root.root.findAll(
            (node) => node.type === 'span' && node.children.includes('connectPage.undo.hidden')
          );
        expect(toasts()).toHaveLength(1);

        await pressConnectPageRoutesEditsPage(root, 'common.undo');
        expect(writes).toEqual([
          ['heatmap.setHidden', { activityId: 'a1', hidden: true }],
          ['heatmap.setHidden', { activityId: 'a1', hidden: false }],
        ]);
        expect(count(reads, 'activity.detail')).toBe(3);
        expect(toasts()).toHaveLength(0);
        root.unmount();
      });
    });

    describe('the sections bulk bar', () => {
      it('accepts the selected sections in one write and undoes it for the sections accepted', async () => {
        const { phone, writes } = fakeSession();
        const root = await mountConnectPageRoutesEditsPage(
          phone.wrap(
            <WriteToasts>
              <SectionsPage route={{ screen: 'sections', id: null, query: [] }} />
            </WriteToasts>
          )
        );
        for (const id of ['s1', 's2']) {
          await act(async () => {
            root.root
              .findAll((node) => node.type === 'tr' && node.props['data-row'] === id)[0]
              ?.findByType('input')
              .props.onChange();
          });
        }
        await pressConnectPageRoutesEditsPage(root, 'connectPage.sections.acceptSelected');
        expect(writes).toEqual([['section.acceptMany', { ids: ['s1', 's2'] }]]);

        await pressConnectPageRoutesEditsPage(root, 'common.undo');
        expect(writes[1]).toEqual(['section.unaccept', { ids: ['s1', 's2'] }]);
        root.unmount();
      });
    });
  });
});

describe('connectPageActivityHeader', () => {
  beforeAll(() => {
    useVariant('@mantine/notifications', 1);
    useVariant('../../../web/connect/ui/Dialog', 1);
    useVariant('../../../web/connect/map/ActivityMap', 1);
    useVariant('@mantine/core', 0);
  });

  /**
   * Scenario: the activity page is opened from a link for a ride the feed has not
   * loaded, so no feed row for it is held.
   *
   * Expected behaviour: the name, date, sport and figures come from the engine's
   * record for the activity; the header reads its untitled label and shows no
   * figures until that record has answered.
   */

  installHashWindow();

  /** Mounts the page under the shell's name setter, so what the page reports to the top bar can be read. */

  describe('the activity page header', () => {
    it('hands the record name to the top bar and draws the date and sport from the record', async () => {
      const names = jest.fn();
      const root = await mountConnectPageActivityHeader(
        <ActivityPage
          id="run-9"
          record={RECORDConnectPageActivityHeader}
          detail={DETAILConnectPageActivityHeader}
          data={null}
        />,
        names
      );
      expect(names).toHaveBeenLastCalledWith('Harbour sprint');
      expect(byIdConnectPageActivityHeader(root, 'activity-when')).toBe('2026-03-04 18:05 · Run');
    });

    it('draws the distance and climbing from the record in the stat cards', async () => {
      const root = await mountConnectPageActivityHeader(
        <ActivityPage
          id="run-9"
          record={RECORDConnectPageActivityHeader}
          detail={DETAILConnectPageActivityHeader}
          data={null}
        />,
        jest.fn()
      );
      expect(statValues(root)).toContain('5.0 km');
      expect(statValues(root)).toContain('12 m');
    });

    vaultIt(
      'hands the top bar no name and shows no figures before the record answers',
      async () => {
        const names = jest.fn();
        const root = await mountConnectPageActivityHeader(
          <ActivityPage
            id="run-9"
            record={undefined}
            detail={DETAILConnectPageActivityHeader}
            data={null}
          />,
          names
        );
        expect(names).toHaveBeenLastCalledWith(null);
        expect(statValues(root)).toEqual([]);
      }
    );
  });
});

describe('connectPageActivityNeighbours', () => {
  beforeAll(() => {
    useVariant('@mantine/notifications', 1);
    useVariant('../../../web/connect/ui/Dialog', 1);
    useVariant('../../../web/connect/map/ActivityMap', 2);
    useVariant('@mantine/core', 0);
  });

  /**
   * Scenario: the activity page is open for a ride that has a newer and an older activity in the
   * feed, then for the newest and the oldest, and before the engine has answered.
   *
   * Expected behaviour: the header carries an Older and a Newer link to those activities; at an end
   * of the feed the link there is drawn without an address; before the answer neither is drawn. `j`
   * opens the older activity and `k` the newer one only while the page is mounted and nothing has
   * focus, arrows are left to scroll the page, and the keys sheet lists both.
   */

  /** The address the page steps through; `go` writes it to the global `location`. */

  beforeEach(() => {
    hash = '#/activity/ride-3';
    (globalThis as { location?: unknown }).location = {
      get hash() {
        return hash;
      },
      set hash(next: string) {
        hash = next;
      },
    };
  });

  afterEach(() => {
    delete (globalThis as { location?: unknown }).location;
  });

  // Registered before the stand-in window, so the pages unmount while it still stands.

  afterEach(async () => {
    for (const root of mounted.splice(0)) await act(async () => root.unmount());
  });

  installHashWindow();

  /** What the shell does with a key pressed while the page has no focus. */

  describe('the activity page steps through the feed', () => {
    it('links to the older and newer activities', async () => {
      const root = await mountConnectPageActivityNeighbours({ newer: 'ride-4', older: 'ride-2' });
      expect(link(root, /activity\.older/)?.href).toBe('#/activity/ride-2');
      expect(link(root, /activity\.newer/)?.href).toBe('#/activity/ride-4');
    });

    vaultIt('draws the link at an end of the feed without an address', async () => {
      const root = await mountConnectPageActivityNeighbours({ newer: null, older: 'ride-2' });
      expect(link(root, /activity\.newer/)?.href).toBeUndefined();
      expect(link(root, /activity\.newer/)?.['aria-disabled']).toBe(true);
      expect(link(root, /activity\.older/)?.href).toBe('#/activity/ride-2');
    });

    vaultIt('draws neither before the engine has answered', async () => {
      const root = await mountConnectPageActivityNeighbours(undefined);
      expect(steps(root)).toHaveLength(0);
    });

    it('opens the older activity on j and the newer one on k', async () => {
      await mountConnectPageActivityNeighbours({ newer: 'ride-4', older: 'ride-2' });
      expect(pressConnectPageActivityNeighbours('j')).toBe(true);
      expect(hash).toBe('#/activity/ride-2');
      hash = '#/activity/ride-3';
      expect(pressConnectPageActivityNeighbours('k')).toBe(true);
      expect(hash).toBe('#/activity/ride-4');
    });

    vaultIt(
      'does nothing at an end, for an arrow, with a control focused or once the page is gone',
      async () => {
        const root = await mountConnectPageActivityNeighbours({ newer: null, older: 'ride-2' });
        expect(pressConnectPageActivityNeighbours('k')).toBe(false);
        expect(pressConnectPageActivityNeighbours('ArrowDown')).toBe(false);
        expect(pressConnectPageActivityNeighbours('j', { tagName: 'BUTTON' })).toBe(false);
        expect(hash).toBe('#/activity/ride-3');
        await act(async () => root.unmount());
        expect(pressConnectPageActivityNeighbours('j')).toBe(false);
        expect(hash).toBe('#/activity/ride-3');
      }
    );

    vaultIt('lists both keys on the keys sheet while the page is mounted', async () => {
      const registeredBefore = listShortcuts().length;
      const root = await mountConnectPageActivityNeighbours({ newer: 'ride-4', older: 'ride-2' });
      const keys = listShortcuts().map(
        (shortcut) => `${shortcut.keys.join(' ')}|${shortcut.label}`
      );
      expect(keys).toEqual(
        expect.arrayContaining(['j|connectPage.keys.older', 'k|connectPage.keys.newer'])
      );
      await act(async () => root.unmount());
      expect(listShortcuts()).toHaveLength(registeredBefore);
    });
  });
});

describe('connectPageActivityPage', () => {
  beforeAll(() => {
    useVariant('@mantine/notifications', 1);
    useVariant('../../../web/connect/ui/Dialog', 1);
    useVariant('../../../web/connect/map/ActivityMap', 3);
    useVariant('@mantine/core', 1);
  });

  /**
   * Scenario: the activity page opens a ride with a track, a recorded set of
   * streams and the engine's detail, and an activity with no GPS.
   *
   * Expected behaviour: the shared detail header names the date and time, the
   * sport and where the data came from, and carries the section cutter and the
   * link to intervals.icu, with the export and Manage in a menu; hovering a chart places the map's marker
   * at the same sample and hovering the track moves the chart's crosshair; a brush
   * on the charts is passed to the map and read out as averages; the stream chips
   * choose the lanes; the track is coloured by grade when asked; an activity with
   * no GPS shows an empty state in the map's place.
   */

  installHashWindow();

  beforeEach(() => {
    (globalThis as { location?: unknown }).location = (
      globalThis as { window: { location: unknown } }
    ).window.location;
  });

  /** The pixel at `fraction` of the way across the plot the lanes draw in. */

  describe('the shared detail header', () => {
    vaultIt('names the date and time, the sport and where the data came from', async () => {
      const root = await mountConnectPageActivityPage();
      const header = byId(root, 'activity-header')[0]!;
      expect(textOf(byId(root, 'activity-when')[0]!)).toBe('2026-05-02 08:15 · Ride');
      expect(textOf(header)).toContain('connectPage.activity.provenance.intervals');
      expect(hosts(header, 'svg').some((svg) => svg.props['data-sport'] === 'ride')).toBe(true);
    });

    it('carries the section cutter as its action, the link to intervals.icu beside the provenance, and the export in its menu', async () => {
      const root = await mountConnectPageActivityPage();
      const header = byId(root, 'activity-header')[0]!;
      const labels = hosts(header, 'button').map(textOf);
      expect(labels).toContain('connectPage.activity.createSection');
      expect(labels).not.toContain('connectPage.export.gpxTrack');
      expect(labels).not.toContain('connectPage.export.gpxTrack');
      const link = hosts(header, 'a').find((a) =>
        textOf(a).startsWith('connectPage.activity.openOnIntervals')
      );
      expect(hosts(link!, 'span').map(textOf)).toContain(' connectPage.newTab');
      expect(link?.props.href).toBe('https://intervals.icu/activities/i4242');
      expect(link?.props.target).toBe('_blank');
      expect(link?.props.rel).toContain('noopener');
      expect(
        hosts(header, 'button').filter((b) => b.props['aria-haspopup'] === 'menu')
      ).toHaveLength(2);
    });

    vaultIt('draws no Export menu for an activity with neither a track nor samples', async () => {
      const root = await mountConnectPageActivityPage({
        detailData: {
          ...DETAILConnectPageActivityPage,
          hasGpsTrack: false,
          hasSamples: false,
        } as DetailData,
      });
      const labels = hosts(byId(root, 'activity-header')[0]!, 'button').map(textOf);
      expect(labels).not.toContain('connectPage.exportMenu.label');
    });

    vaultIt(
      'offers no link to intervals.icu for an activity it holds no id there for, and no section cutter without a track',
      async () => {
        const root = await mountConnectPageActivityPage({
          detailData: {
            ...DETAILConnectPageActivityPage,
            intervalsId: null,
            hasGpsTrack: false,
          } as DetailData,
        });
        const header = byId(root, 'activity-header')[0]!;
        expect(hosts(header, 'a').map(textOf)).not.toContain(
          'connectPage.activity.openOnIntervals'
        );
        expect(hosts(header, 'button').map(textOf)).not.toContain(
          'connectPage.activity.createSection'
        );
      }
    );
  });

  describe('the map and the charts', () => {
    it('places the marker at the sample under the chart pointer, and clears it when the pointer leaves', async () => {
      const root = await mountConnectPageActivityPage();
      expect(mapPropsConnectPageActivityPage?.position).toBeNull();
      await act(async () =>
        chartSvg(root).props.onPointerMove(pointer(pixelAtConnectPageActivityPage(root, 0.5)))
      );
      const index = mapPropsConnectPageActivityPage?.position?.index ?? -1;
      expect(index).toBeGreaterThanOrEqual(298);
      expect(index).toBeLessThanOrEqual(301);
      expect(mapPropsConnectPageActivityPage?.position?.distance).toBe(
        DATAConnectPageActivityPage.distance[index]
      );
      expect(mapPropsConnectPageActivityPage?.position?.time).toBe(
        DATAConnectPageActivityPage.time[index]
      );
      await act(async () => chartSvg(root).props.onPointerLeave());
      expect(mapPropsConnectPageActivityPage?.position).toBeNull();
    });

    it('moves the crosshair to the sample under the track pointer and reads its distance and time', async () => {
      const root = await mountConnectPageActivityPage();
      await act(async () =>
        mapPropsConnectPageActivityPage?.onPosition({ index: 100, time: 0, distance: 0 })
      );
      const reading = textOf(byId(root, 'crosshair-reading')[0]!);
      expect(reading).toContain(km(DATAConnectPageActivityPage.distance[100]) as string);
      expect(hosts(root, 'line').some((line) => line.props.className === 'crosshair')).toBe(true);
      expect(mapPropsConnectPageActivityPage?.position?.time).toBe(
        DATAConnectPageActivityPage.time[100]
      );
    });

    it("passes a brush to the map and shows the engine's figures for it, until the zoom is reset", async () => {
      const root = await mountConnectPageActivityPage();
      expect(byId(root, 'range-readout')).toHaveLength(0);
      await act(async () =>
        chartSvg(root).props.onPointerDown(pointer(pixelAtConnectPageActivityPage(root, 0.25)))
      );
      await act(async () =>
        chartSvg(root).props.onPointerMove(pointer(pixelAtConnectPageActivityPage(root, 0.5)))
      );
      await act(async () =>
        chartSvg(root).props.onPointerUp(pointer(pixelAtConnectPageActivityPage(root, 0.5)))
      );
      const range = mapPropsConnectPageActivityPage?.range;
      expect(range).toBeTruthy();
      expect(range!.to).toBeGreaterThan(range!.from);
      expect(phoneConnectPageActivityPage.callsOf('activity.range').pop()?.params).toEqual({
        id: 'ride-3',
        from: range!.from,
        to: range!.to,
      });
      const readout = textOf(byId(root, 'range-readout')[0]!);
      expect(readout).toContain('777 W');
      expect(readout).toContain('251 W');
      expect(readout).toContain('61 m');
      const reset = hosts(root, 'button').find((b) => textOf(b) === 'connectPage.chart.reset');
      await act(async () => reset!.props.onClick());
      expect(mapPropsConnectPageActivityPage?.range).toBeNull();
      expect(byId(root, 'range-readout')).toHaveLength(0);
    });
  });

  describe('the stream chips', () => {
    const chip = (root: ReactTestRenderer, label: string) =>
      hosts(root, 'button').find(
        (b) => b.props['aria-pressed'] !== undefined && textOf(b).includes(label)
      )!;

    it('start with every recorded stream on, and drop a lane when its chip is turned off', async () => {
      const root = await mountConnectPageActivityPage();
      expect(lanesOf(root)).toEqual(['altitude', 'heartrate', 'watts', 'grade']);
      expect(chip(root, 'connectPage.chart.power').props['aria-pressed']).toBe(true);
      await act(async () => chip(root, 'connectPage.chart.power').props.onClick());
      expect(lanesOf(root)).toEqual(['altitude', 'heartrate', 'grade']);
      expect(chip(root, 'connectPage.chart.power').props['aria-pressed']).toBe(false);
      await act(async () => chip(root, 'connectPage.chart.power').props.onClick());
      expect(lanesOf(root)).toEqual(['altitude', 'heartrate', 'watts', 'grade']);
    });

    vaultIt('draw no chip for a stream the ride did not record', async () => {
      const root = await mountConnectPageActivityPage();
      const labels = hosts(root, 'button')
        .filter((b) => b.props['aria-pressed'] !== undefined)
        .map(textOf)
        .join('|');
      expect(labels).not.toContain('connectPage.chart.cadence');
    });
  });

  describe('colouring the track', () => {
    it('leaves the line plain until grade is chosen, then hands the map the grade and distance streams, and takes them back on None', async () => {
      const root = await mountConnectPageActivityPage();
      expect(mapPropsConnectPageActivityPage?.colour ?? null).toBeNull();
      const choice = hosts(byId(root, 'activity-colour')[0]!, 'button').find((b) =>
        textOf(b).includes('connectPage.chart.grade')
      )!;
      await act(async () => choice.props.onClick());
      expect(mapPropsConnectPageActivityPage?.colour?.stream).toBe('grade');
      expect(mapPropsConnectPageActivityPage?.colour?.values).toHaveLength(SAMPLES);
      expect(mapPropsConnectPageActivityPage?.colour?.distance).toBe(
        DATAConnectPageActivityPage.distance
      );
      await act(async () => hosts(byId(root, 'activity-colour')[0]!, 'button')[0]!.props.onClick());
      expect(mapPropsConnectPageActivityPage?.colour ?? null).toBeNull();
    });

    const choose = async (root: ReactTestRenderer, label: string) => {
      const choice = hosts(byId(root, 'activity-colour')[0]!, 'button').find((b) =>
        textOf(b).includes(label)
      )!;
      await act(async () => choice.props.onClick());
    };

    it('colours by power and heart rate with the activity’s own zone bounds, and by speed', async () => {
      const root = await mountConnectPageActivityPage({
        data: {
          ...DATAConnectPageActivityPage,
          series: { ...DATAConnectPageActivityPage.series, velocity: wave(8, 2) },
        },
        detailData: {
          ...DETAILConnectPageActivityPage,
          powerZones: [
            { zone: 1, minWatts: 0, maxWatts: 150 },
            { zone: 2, minWatts: 150, maxWatts: null },
          ],
          hrZones: [
            { zone: 1, minBpm: 0, maxBpm: 130 },
            { zone: 2, minBpm: 130, maxBpm: 190 },
          ],
        } as unknown as DetailData,
      });
      await choose(root, 'connectPage.chart.power');
      expect(mapPropsConnectPageActivityPage?.colour?.stream).toBe('power');
      expect(mapPropsConnectPageActivityPage?.colour?.values).toBe(
        DATAConnectPageActivityPage.series['watts']
      );
      expect(mapPropsConnectPageActivityPage?.colour?.zones).toEqual([
        { zone: 1, upper: 150 },
        { zone: 2, upper: null },
      ]);
      await choose(root, 'connectPage.chart.heartRate');
      expect(mapPropsConnectPageActivityPage?.colour?.stream).toBe('heartrate');
      expect(mapPropsConnectPageActivityPage?.colour?.zones).toEqual([
        { zone: 1, upper: 130 },
        { zone: 2, upper: 190 },
      ]);
      await choose(root, 'connectPage.chart.speed');
      expect(mapPropsConnectPageActivityPage?.colour?.stream).toBe('speed');
      expect(mapPropsConnectPageActivityPage?.colour?.zones).toBeUndefined();
    });

    vaultIt('offers power only when the activity has power zones', async () => {
      const root = await mountConnectPageActivityPage();
      const labels = hosts(byId(root, 'activity-colour')[0]!, 'button').map(textOf);
      expect(labels.join('|')).not.toContain('connectPage.chart.power');
    });

    vaultIt('offers no colouring for a ride with no stream to colour by', async () => {
      const {
        grade: _grade,
        watts: _watts,
        heartrate: _heartrate,
        ...series
      } = DATAConnectPageActivityPage.series;
      const root = await mountConnectPageActivityPage({
        data: { ...DATAConnectPageActivityPage, series },
      });
      expect(byId(root, 'activity-colour')).toHaveLength(0);
    });
  });

  describe('the pace lane', () => {
    const RUN = {
      ...RECORDConnectPageActivityPage,
      sportType: 'Run',
    } as unknown as FfiActivityRecord;
    const withSpeed = {
      ...DATAConnectPageActivityPage,
      series: { ...DATAConnectPageActivityPage.series, velocity: wave(3, 0.5) },
    };

    vaultIt('is listed for a run beside speed, and for a ride not at all', async () => {
      const run = lanesOf(await mountConnectPageActivityPage({ record: RUN, data: withSpeed }));
      expect(run).toContain('pace');
      expect(run).not.toContain('velocity');
      const speedChip = hosts(
        await mountConnectPageActivityPage({ record: RUN, data: withSpeed }),
        'button'
      ).find(
        (b) =>
          b.props['aria-pressed'] !== undefined && textOf(b).includes('connectPage.chart.speed')
      );
      expect(speedChip?.props['aria-pressed']).toBe(false);
      expect(lanesOf(await mountConnectPageActivityPage({ data: withSpeed }))).not.toContain(
        'pace'
      );
    });

    it('writes a pace as minutes and seconds per kilometre', () => {
      expect(paceText(5.4)).toBe('5:24');
      expect(paceText(4)).toBe('4:00');
      expect(paceText(4.999)).toBe('5:00');
    });
  });

  describe('an activity with no GPS', () => {
    vaultIt(
      'says so in one line of the header and draws no map and no placeholder box',
      async () => {
        const root = await mountConnectPageActivityPage({
          detailData: { ...DETAILConnectPageActivityPage, hasGpsTrack: false } as DetailData,
        });
        expect(mapPropsConnectPageActivityPage).toBeNull();
        expect(byId(root, 'map-empty')).toHaveLength(0);
        const note = byId(root, 'activity-no-track');
        expect(note).toHaveLength(1);
        expect(textOf(note[0]!)).toBe('connectPage.activity.noTrack');
        expect(hosts(byId(root, 'activity-header')[0]!, 'p').map((p) => p.props.id)).toContain(
          'activity-no-track'
        );
        expect(byId(root, 'activity-columns')[0]!.props['data-map']).toBe('none');
        expect(lanesOf(root).length).toBeGreaterThan(0);
      }
    );

    vaultIt('draws the map while the detail read is still on its way', async () => {
      const root = await mountConnectPageActivityPage({ detailData: undefined });
      expect(mapPropsConnectPageActivityPage).not.toBeNull();
      expect(byId(root, 'map-empty')).toHaveLength(0);
      expect(byId(root, 'activity-no-track')).toHaveLength(0);
    });
  });

  describe('the figures', () => {
    vaultIt(
      'stand in the All figures tab, not the left column, each figure a term and its value',
      async () => {
        const root = await mountConnectPageActivityPage({
          detail: {
            id: 'ride-3',
            movingTime: 3_600,
            elapsedTime: 3_700,
            averageSpeed: 6.9,
            maxSpeed: 12,
          },
        });
        expect(hosts(byId(root, 'activity-side')[0]!, 'section')).toHaveLength(0);
        expect(byId(root, 'activity-tiles').length).toBeGreaterThan(0);
        const groups = byId(root, 'activity-summary')[0]!;
        const sections = hosts(groups, 'section').filter((s) => s.props['data-group']);
        expect(sections.map((s) => s.props['data-group'])).toEqual([
          'time',
          'speed',
          'heartRate',
          'power',
        ]);
        const terms = hosts(sections[0]!, 'dt').map(textOf);
        expect(terms).toEqual([
          'connectPage.facts.distance',
          'connectPage.facts.movingTime',
          'connectPage.facts.elapsedTime',
          'connectPage.facts.climbing',
        ]);
      }
    );
  });

  describe('the tabs under the charts', () => {
    const CLICK = { button: 0, shiftKey: false, ctrlKey: false, metaKey: false };
    const ROUTE = { screen: 'activity', id: 'ride-3', query: [] as [string, string][] };
    const FOUR = [
      { name: 'One', time: '1:00', distance: '1 km', power: '200', portion: { from: 0, to: 49 } },
      { name: 'Two', time: '2:00', distance: '2 km', power: '300', portion: { from: 50, to: 120 } },
      {
        name: 'Three',
        time: '2:00',
        distance: '2 km',
        power: '250',
        portion: { from: 121, to: 200 },
      },
      {
        name: 'Four',
        time: '3:00',
        distance: '3 km',
        power: '280',
        portion: { from: 201, to: 300 },
      },
    ];
    const INTERVALS = [
      { name: 'Climb', time: '5 min', distance: '2.0 km', portion: { from: 40, to: 120 } },
      { name: 'Rest', time: '2 min', distance: '0.5 km', portion: { from: 121, to: 160 } },
    ];
    const PASSES = [
      {
        id: 'col',
        name: 'Col',
        lapTime: '4:10',
        rank: 1,
        pr: true,
        history: [260, 250, 240],
        current: 2,
      },
      {
        id: 'ford',
        name: 'Ford',
        lapTime: '0:50',
        rank: null,
        pr: false,
        history: [50],
        current: 0,
      },
    ];

    const tabsOf = (root: ReactTestRenderer) =>
      hosts(root, 'button')
        .filter((button) => button.props.role === 'tab')
        .map((button) => String(button.props.id).replace(/^.*(?=tab-)/, ''));
    const openTab = async (root: ReactTestRenderer, id: string) => {
      const tab = hosts(root, 'button').find((button) =>
        String(button.props.id).endsWith(`tab-${id}`)
      )!;
      await act(async () => {
        tab.props.onClick();
      });
    };
    const rowsOf = (root: ReactTestRenderer) =>
      root.root.findAll((node) => node.type === 'tr' && node.props['data-row'] !== undefined);

    vaultIt('offers only the tabs whose data the activity has', async () => {
      expect(tabsOf(await mountConnectPageActivityPage())).toEqual(['tab-figures']);
      const root = await mountConnectPageActivityPage({
        facts: { intervals: INTERVALS, passes: PASSES },
      });
      expect(tabsOf(root)).toEqual(['tab-intervals', 'tab-sections', 'tab-figures']);
    });

    it('lists one row per pass in track order under Sections', async () => {
      const root = await mountConnectPageActivityPage({
        facts: { intervals: INTERVALS, passes: PASSES },
      });
      await openTab(root, 'sections');
      expect(rowsOf(root).map((row) => row.props['data-row'])).toEqual(['col', 'ford']);
      expect(textOf(rowsOf(root)[0]!)).toContain('4:10');
    });

    it('marks a section the activity is excluded from as left out, after the passes, and offers the tab for it alone', async () => {
      const memberships = [
        { kind: 'route' as const, id: 'loop', name: 'Lake loop', excluded: true },
        { kind: 'section' as const, id: 'hill', name: 'Hill', excluded: true },
        { kind: 'section' as const, id: 'col', name: 'Col', excluded: false },
      ];
      const root = await mountConnectPageActivityPage({ facts: { passes: PASSES, memberships } });
      await openTab(root, 'sections');
      expect(rowsOf(root).map((row) => row.props['data-row'])).toEqual(['col', 'ford', 'hill']);
      expect(rowsOf(root).map((row) => row.props['data-excluded'])).toEqual([
        undefined,
        undefined,
        'true',
      ]);

      const alone = await mountConnectPageActivityPage({ facts: { memberships } });
      expect(tabsOf(alone)).toEqual(['tab-sections', 'tab-figures']);
      expect(
        tabsOf(await mountConnectPageActivityPage({ facts: { memberships: [memberships[2]!] } }))
      ).toEqual(['tab-figures']);
    });

    vaultIt(
      'colours each interval row by the zone band it carries, and leaves a row with none uncoloured',
      async () => {
        const root = await mountConnectPageActivityPage({
          facts: { intervals: [{ ...INTERVALS[0]!, band: 3 }, INTERVALS[1]!] },
        });
        expect(rowsOf(root).map((row) => row.props['data-zone'])).toEqual(['3', undefined]);
      }
    );

    it('brushes the chart and the map to an interval when its row is chosen, and lifts it when the selection is cleared', async () => {
      const root = await mountConnectPageActivityPage({
        facts: { intervals: INTERVALS, passes: PASSES },
      });
      await act(async () => {
        rowsOf(root)[0]!.props.onClick(CLICK);
      });
      expect(mapPropsConnectPageActivityPage!.range).toEqual({ from: 40, to: 120 });
      expect(byId(root, 'range-readout')).toHaveLength(1);
      await act(async () => {
        byId(root, 'activity-tables')[0]!
          .findAll((n) => n.type === 'tbody')[0]!
          .parent!.props.onKeyDown?.({
            key: 'Escape',
            target: { tagName: 'TR' },
            preventDefault: () => undefined,
          });
      });
      expect(mapPropsConnectPageActivityPage!.range).toBeNull();
    });

    it('asks for the range from the first sample of lap two to the last of lap four when they are shift-clicked, and holds the choice in the address', async () => {
      const root = await mountConnectPageActivityPage({ facts: { intervals: FOUR }, route: ROUTE });
      await act(async () => rowsOf(root)[1]!.props.onClick(CLICK));
      await act(async () => rowsOf(root)[3]!.props.onClick({ ...CLICK, shiftKey: true }));
      expect(mapPropsConnectPageActivityPage!.range).toEqual({ from: 50, to: 300 });
      expect(phoneConnectPageActivityPage.callsOf('activity.range').pop()?.params).toEqual({
        id: 'ride-3',
        from: 50,
        to: 300,
      });
      expect(location.hash).toContain('laps=1.2.3');
      expect(location.hash).toContain('range=50-300');
    });

    it('gives no combined range for laps one and three and keeps each lap on its own row', async () => {
      const root = await mountConnectPageActivityPage({ facts: { intervals: FOUR }, route: ROUTE });
      const before = phoneConnectPageActivityPage.callsOf('activity.range').length;
      await act(async () => rowsOf(root)[0]!.props.onClick(CLICK));
      await act(async () => rowsOf(root)[2]!.props.onClick({ ...CLICK, ctrlKey: true }));
      expect(mapPropsConnectPageActivityPage!.range).toBeNull();
      expect(byId(root, 'range-readout')).toHaveLength(0);
      expect(rowsOf(root).map((row) => row.props['aria-selected'])).toEqual([
        true,
        false,
        true,
        false,
      ]);
      expect(phoneConnectPageActivityPage.callsOf('activity.range').length).toBe(before + 1);
    });

    it('opens the same view from an address that holds the laps', async () => {
      const root = await mountConnectPageActivityPage({
        facts: { intervals: FOUR },
        route: {
          ...ROUTE,
          query: [
            ['laps', '1.2.3'],
            ['range', '50-300'],
          ],
        },
      });
      expect(mapPropsConnectPageActivityPage!.range).toEqual({ from: 50, to: 300 });
      expect(byId(root, 'range-readout')).toHaveLength(1);
    });

    it('orders the laps by a column head and keeps the order in the address', async () => {
      const root = await mountConnectPageActivityPage({ facts: { intervals: FOUR }, route: ROUTE });
      const head = hosts(root, 'button').find(
        (b) => b.props['data-kit'] === 'sort' && textOf(b).includes('connectPage.chart.power')
      )!;
      await act(async () => head.props.onClick());
      expect(location.hash).toContain('sort-laps=power');
    });
  });

  describe('the map and charts divider', () => {
    const held: Record<string, string> = { 'activity-split': '400' };
    beforeEach(() => {
      (globalThis as { localStorage?: unknown }).localStorage = {
        getItem: (key: string) => held[key] ?? null,
        setItem: (key: string, value: string) => {
          held[key] = value;
        },
        removeItem: (key: string) => {
          delete held[key];
        },
      };
    });
    afterEach(() => {
      delete (globalThis as { localStorage?: unknown }).localStorage;
    });

    it('puts the map and the charts in the kit split pane and restores the kept width', async () => {
      const root = await mountConnectPageActivityPage();
      const split = root.root.findAll(
        (n) => n.props['data-kit'] === 'split' && typeof n.type === 'string'
      );
      expect(split).toHaveLength(1);
      const panes = root.root.findAll(
        (n) => n.props['data-kit'] === 'split-pane' && typeof n.type === 'string'
      );
      expect(panes).toHaveLength(2);
      expect(hosts(panes[0]!, 'div').some((d) => d.props.id === 'activity-map')).toBe(true);
      expect(hosts(panes[1]!, 'div').some((d) => d.props.id === 'activity-main')).toBe(true);
      const divider = root.root.findByProps({ role: 'separator' });
      expect(divider.props['aria-valuenow']).toBe(400);
    });

    it('collapses the split to the charts when the activity has no map', async () => {
      const root = await mountConnectPageActivityPage({
        detailData: { ...DETAILConnectPageActivityPage, hasGpsTrack: false } as DetailData,
      });
      const split = root.root.findAll(
        (n) => n.props['data-kit'] === 'split' && typeof n.type === 'string'
      );
      expect(split[0]!.props['data-collapsed']).toBe(true);
    });
  });
});
