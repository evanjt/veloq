/**
 * Scenario: a route's detail on the desktop page draws its attempts as a table with a gap to the
 * fastest and a rank, and as charts, and the athlete excludes several attempts at once.
 *
 * Expected behaviour: selecting two rows and pressing the bulk exclude sends one
 * `route.excludeActivity` per row and shows a single toast with an undo; the undo sends one
 * `route.includeActivity` per row and takes the toast away; a refused write shows the engine's
 * text and no toast; a dot picked on the over-time chart selects its row in the table; the
 * context menu on the attempts table sets the reference to the attempt it was opened on, or hands
 * the reference back, and with no row under the pointer offers no attempt to set.
 */

import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import { Chart } from '../../../web/connect/charts/Chart';
import { Histogram } from '../../../web/connect/charts/Histogram';
import { RoutesMap } from '../../../web/connect/map/RoutesMap';
import { RoutesPage } from '../../../web/connect/pages/RoutesPage';
import type { Route } from '../../../web/connect/router';
import { saveBytes, saveText } from '../../../web/connect/download';
import { DataTable, ToastProvider } from '../../../web/connect/ui';
import { textContent } from '../__shared__/connectKit';
import { demoScript } from '../__shared__/connectDemoLibrary';
import { answerAsk } from '../__shared__/connectPhoneShim';
import { fakePhone } from '../__shared__/connectPhone';

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({
    t: (key: string, values?: { count?: number }) =>
      values?.count === undefined ? key : `${key}:${values.count}`,
    i18n: { language: 'en' },
  }),
}));

jest.mock('@mantine/core', () => require('../__shared__/connectKitModal').withInlineModal());

jest.mock('@mantine/notifications', () => ({
  ...jest.requireActual('@mantine/notifications'),
  ...require('../__shared__/connectNotificationsStandIn'),
}));

jest.mock('../../../web/connect/download', () => ({
  saveText: jest.fn(),
  saveBytes: jest.fn(),
}));

const DAY = 86_400;

const SCRIPT = demoScript({
  browserFingerprint: 'a',
  phoneProof: 'b',
  phoneFingerprint: 'c',
});

const ATTEMPTS = {
  best: { activityId: 'p2' },
  performances: [
    {
      activityId: 'p1',
      name: 'Mon',
      date: 1_700_000_000,
      speed: 4,
      movingTime: 700,
    },
    {
      activityId: 'p2',
      name: 'Tue',
      date: 1_700_000_000 + DAY,
      speed: 5,
      movingTime: 600,
    },
    {
      activityId: 'p3',
      name: 'Wed',
      date: 1_700_000_000 + 2 * DAY,
      speed: 4.5,
      movingTime: 650,
    },
    {
      activityId: 'p4',
      name: 'Thu',
      date: 1_700_000_000 + 3 * DAY,
      speed: 4.2,
      movingTime: 680,
    },
  ],
  histograms: {
    forward: { startSecs: 600, binWidthSecs: 30, counts: [1, 1, 2] },
    reverse: null,
  },
};

const PERFORMANCE = {
  chartData: {
    points: ATTEMPTS.performances.map((p) => ({
      activityId: p.activityId,
      activityName: p.name,
      activityDate: p.date,
      speed: p.speed,
      sectionTime: p.movingTime,
      isBest: p.activityId === 'p2',
    })),
  },
  histograms: ATTEMPTS.histograms,
  trendCurves: { forwardTime: null },
  recordProgression: { forward: [], reverse: [] },
  curves: null,
};

const WRITES = new Set([
  'route.excludeActivity',
  'route.includeActivity',
  'route.rename',
  'route.setReference',
  'route.resetReference',
]);

function fakeSession(
  refuse?: string,
  performance: unknown = PERFORMANCE,
  methods?: readonly string[]
) {
  const writes: [string, { activityId: string; id?: string }][] = [];
  const phone = fakePhone((method, params) => {
    if (WRITES.has(method)) {
      if (refuse) throw new Error(refuse);
      writes.push([method, params as { activityId: string; id?: string }]);
      return { ok: true };
    }
    switch (method) {
      case 'routes.screen':
        return {
          groups: [],
          filteredGroupCount: 0,
          hasMoreGroups: false,
          sections: [],
          filteredSectionCount: 0,
          hasMoreSections: false,
        };
      case 'route.detail':
        return {
          group: { customName: 'Loop', activityIds: ['p1', 'p2', 'p3', 'p4'] },
          distanceMeters: 1000,
          elevationGainMeters: 10,
          excludedAttempts: [
            {
              activityId: 'x9',
              name: 'Sunday spin',
              date: 1_700_000_000 - DAY,
              movingTime: 1234,
            },
          ],
        };
      case 'route.attempts':
        return ATTEMPTS;
      case 'route.performance':
        return performance;
      case 'export.routeGpx':
      case 'export.routeFit': {
        const answer = answerAsk(SCRIPT, method, params as Record<string, unknown>);
        if (answer.error !== undefined) throw new Error(answer.error);
        return answer.result;
      }
      default:
        throw new Error(`unexpected read ${method}`);
    }
  }, methods);
  return { phone, writes };
}

async function settle() {
  for (let at = 0; at < 6; at += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

async function mount(node: React.ReactElement) {
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(node);
  });
  await settle();
  return root;
}

const route: Route = { screen: 'route', id: 'r1', query: [] };

beforeAll(() => {
  // The page writes the address when the selection changes.
  Object.defineProperty(globalThis, 'location', {
    value: { hash: '' },
    configurable: true,
  });
});

const page = (session: ReturnType<typeof fakeSession>) =>
  session.phone.wrap(
    <ToastProvider dismissLabel="dismiss">
      <RoutesPage route={route} />
    </ToastProvider>
  );

const rowOf = (root: ReactTestRenderer, id: string): ReactTestInstance =>
  root.root.findAll((node) => node.type === 'tr' && node.props['data-row'] === id)[0] as never;

const click = (row: ReactTestInstance, modifier: 'ctrl' | 'none') =>
  act(async () => {
    row.props.onClick({
      shiftKey: false,
      ctrlKey: modifier === 'ctrl',
      metaKey: false,
      stopPropagation: () => undefined,
    });
  });

const buttonLabelled = (root: ReactTestRenderer, key: string) =>
  root.root.findAll(
    (node) => node.type === 'button' && node.findAll((n) => n.children.includes(key)).length > 0
  )[0] as ReactTestInstance;

const headerTrigger = (root: ReactTestRenderer, label: string) =>
  root.root
    .findAllByProps({ id: 'route-header' })[0]!
    .findAll(
      (node) =>
        node.type === 'button' &&
        node.props['aria-haspopup'] === 'menu' &&
        textContent(node) === label
    )[0]!;
const routeMenuTrigger = (root: ReactTestRenderer) =>
  headerTrigger(root, 'connectPage.activity.more');
const exportMenuTrigger = (root: ReactTestRenderer) =>
  headerTrigger(root, 'connectPage.exportMenu.label');

/** Chooses the item labelled `label` from the header's menu. */
async function chooseFromMenu(
  root: ReactTestRenderer,
  label: string,
  trigger: (root: ReactTestRenderer) => ReactTestInstance = routeMenuTrigger
) {
  await act(async () => trigger(root).props.onClick());
  const item = root.root.findAll(
    (node) =>
      node.type === 'button' && node.props.role === 'menuitem' && textContent(node) === label
  )[0];
  if (!item) throw new Error(`no menu item ${label}`);
  await act(async () => item.props.onClick());
  await settle();
}

const toasts = (root: ReactTestRenderer) =>
  root.root.findAll((node) => node.type === 'div' && node.props['data-kit'] === 'toast');

async function selectTwoAndExclude(root: ReactTestRenderer) {
  await click(rowOf(root, 'p3'), 'none');
  await click(rowOf(root, 'p4'), 'ctrl');
  await act(async () => {
    buttonLabelled(root, 'connectPage.routes.excludeSelected').props.onClick();
  });
  await settle();
}

describe('naming the attempts', () => {
  const headersOf = (root: ReactTestRenderer) =>
    root.root.findAll((node) => node.type === 'th').map((node) => textContent(node));

  it("heads the attempts table with the activity's name and links each row to its activity", async () => {
    const root = await mount(page(fakeSession()));
    expect(headersOf(root)).toContain('connectPage.routes.name');
    const row = rowOf(root, 'p3');
    expect(textContent(row)).toContain('Wed');
    const links = row.findAll((node) => node.type === 'a').map((node) => node.props.href);
    expect(links).toContain('#/activity/p3');
    root.unmount();
  });

  vaultIt(
    'shows an excluded attempt by its name, date and time, linked to its activity, with no bare id',
    async () => {
      const root = await mount(page(fakeSession()));
      const excluded = root.root.findAll((node) => node.props['data-row'] === 'x9')[0]!;
      const cells = excluded.findAll((node) => node.type === 'td').map((node) => textContent(node));
      expect(cells.some((text) => text.includes('Sunday spin'))).toBe(true);
      expect(cells.some((text) => text.includes('1234') || text.includes(':'))).toBe(true);
      expect(cells).not.toContain('x9');
      const links = excluded.findAll((node) => node.type === 'a').map((node) => node.props.href);
      expect(links).toContain('#/activity/x9');
      root.unmount();
    }
  );
});

describe('excluding attempts from a route', () => {
  it('sends one exclude per selected row and shows one toast, and its undo includes them again', async () => {
    const session = fakeSession();
    const root = await mount(page(session));
    await selectTwoAndExclude(root);

    expect(session.writes.map(([method, params]) => [method, params.activityId]).sort()).toEqual([
      ['route.excludeActivity', 'p3'],
      ['route.excludeActivity', 'p4'],
    ]);
    expect(toasts(root)).toHaveLength(1);

    session.writes.length = 0;
    await act(async () => {
      buttonLabelled(root, 'connectPage.routes.undo').props.onClick();
    });
    await settle();
    expect(session.writes.map(([method, params]) => [method, params.activityId]).sort()).toEqual([
      ['route.includeActivity', 'p3'],
      ['route.includeActivity', 'p4'],
    ]);
    expect(toasts(root)).toHaveLength(0);
    root.unmount();
  });

  it('shows the engine refusal and no toast when the phone refuses', async () => {
    const session = fakeSession('that attempt is the reference');
    const root = await mount(page(session));
    await selectTwoAndExclude(root);
    const alerts = root.root.findAll((node) => node.props.role === 'alert');
    expect(alerts.map((node) => node.children.slice(-1))).toContainEqual([
      'that attempt is the reference',
    ]);
    expect(toasts(root)).toHaveLength(0);
    root.unmount();
  });
});

describe('the over-time chart', () => {
  it("draws the engine's forward trend band through the answered points, with no regression of its own", async () => {
    const trend = [0, 1, 2, 3].map((day) => ({
      time: 1_700_000_000 + day * DAY,
      value: 650 - day * 12,
      lower: 640 - day * 12,
      upper: 660 - day * 12,
    }));
    const session = fakeSession(undefined, {
      ...PERFORMANCE,
      trendCurves: { forwardTime: trend },
    });
    const root = await mount(page(session));
    const curves = root.root.findAll(
      (node) => node.type === 'path' && node.props.className === 'curve-line'
    );
    expect(curves).toHaveLength(1);
    expect(String(curves[0]!.props.d).match(/[ML]/g)).toHaveLength(trend.length);
    expect(
      root.root.findAll((node) => node.type === 'path' && node.props.className === 'curve-band')
    ).toHaveLength(1);
    expect(
      root.root.findAll((node) => node.type === 'line' && node.props.className === 'trend-line')
    ).toHaveLength(0);
    root.unmount();
  });
});

describe('the over-time chart and the map', () => {
  it('marks the attempts inside a brushed range on the map, and clears them when the zoom resets', async () => {
    const root = await mount(page(fakeSession()));
    const chart = () => root.root.findAllByType(Chart)[0]!;
    expect(root.root.findByType(RoutesMap).props.brushed).toEqual([]);
    await act(async () => chart().props.onRange({ from: 1, to: 2 }));
    expect(root.root.findByType(RoutesMap).props.brushed).toEqual(['p2', 'p3']);
    await act(async () => chart().props.onRange(null));
    expect(root.root.findByType(RoutesMap).props.brushed).toEqual([]);
    root.unmount();
  });

  it('draws each selected attempt as its own series, at its own date only', async () => {
    const root = await mount(page(fakeSession()));
    const series = () =>
      root.root.findAllByType(Chart)[0]!.props.series as {
        values: (number | null)[];
      }[];
    expect(series()).toHaveLength(1);
    await click(rowOf(root, 'p2'), 'none');
    await click(rowOf(root, 'p4'), 'ctrl');
    const drawn = series();
    expect(drawn).toHaveLength(3);
    expect(drawn[1]!.values.map((v) => v !== null)).toEqual([false, true, false, false]);
    expect(drawn[2]!.values.map((v) => v !== null)).toEqual([false, false, false, true]);
    root.unmount();
  });
});

describe('the attempts table', () => {
  it('gives each row its gap to the fastest and its rank', async () => {
    const session = fakeSession();
    const root = await mount(page(session));
    const cells = (id: string) =>
      rowOf(root, id)
        .findAll((node) => node.type === 'td')
        .map((td) =>
          td.findAll((n) => typeof n.children[0] === 'string').map((n) => n.children[0])
        );
    const flat = (id: string) => cells(id).flat();
    expect(flat('p2')).toContain('1');
    expect(flat('p1')).toContain('4');
    root.unmount();
  });

  it('draws the spread view through Histogram from the bins the engine gave', async () => {
    const session = fakeSession();
    const root = await mount(
      session.phone.wrap(
        <ToastProvider dismissLabel="dismiss">
          <RoutesPage route={{ ...route, query: [['view', 'spread']] }} />
        </ToastProvider>
      )
    );
    const drawn = root.root.findAllByType(Histogram);
    expect(drawn).toHaveLength(1);
    expect(drawn[0]?.props.binned).toEqual([
      { low: 600, high: 630, count: 1 },
      { low: 630, high: 660, count: 1 },
      { low: 660, high: 690, count: 2 },
    ]);
    root.unmount();
  });

  vaultIt(
    'writes the chosen chart view into the address and keeps the attempts table in view',
    async () => {
      const session = fakeSession();
      const root = await mount(page(session));
      await act(async () => {
        buttonLabelled(root, 'connectPage.routes.viewDelta').props.onClick();
      });
      expect(globalThis.location.hash).toBe('#/route/r1?view=delta');
      expect(rowOf(root, 'p3')).toBeDefined();
      root.unmount();
    }
  );

  it('selects the row of a dot picked on the over-time chart', async () => {
    const session = fakeSession();
    const root = await mount(page(session));
    const dots = root.root.findAll(
      (node) => node.type === 'circle' && String(node.props.className).startsWith('mark-dot')
    );
    expect(dots.length).toBeGreaterThanOrEqual(4);
    await act(async () => {
      dots[2]?.props.onClick();
    });
    await settle();
    expect(rowOf(root, 'p3').props['aria-selected']).toBe(true);
    expect(rowOf(root, 'p2').props['aria-selected']).toBe(false);
    root.unmount();
  });
});

describe('the attempts bulk bar', () => {
  it("leads with a Compare link whose address carries each attempt's elapsed time", async () => {
    const session = fakeSession();
    const root = await mount(page(session));
    const table = root.root.findByProps({ tableId: 'route-attempts' });
    const actions = table.props.bulkActions as {
      key: string;
      min?: number;
      href?: (rows: unknown[]) => string | null;
    }[];
    expect(actions[0]?.key).toBe('compare');
    expect(actions[0]?.min).toBe(2);
    const rows = (table.props.rows as { activityId: string }[]).filter((row) =>
      ['p1', 'p3'].includes(row.activityId)
    );
    expect(actions[0]?.href?.(rows)).toBe('#/compare?ids=p3,p1&elapsed=650,700&from=route%3Ar1');
    root.unmount();
  });
});

describe('the attempts table row menu', () => {
  const attempts = (root: ReactTestRenderer) =>
    root.root.findAll(
      (node) => node.type === DataTable && node.props.tableId === 'route-attempts'
    )[0].props as {
      rowActions: (row: { activityId: string; date: number }) => {
        id: string;
        disabled?: boolean;
        href?: string;
        onSelect: () => void;
      }[];
      rows: { activityId: string; date: number }[];
    };
  const itemsFor = (root: ReactTestRenderer, activityId: string) => {
    const table = attempts(root);
    return table.rowActions(table.rows.find((row) => row.activityId === activityId) as never);
  };

  it('sets the reference to the attempt of the row', async () => {
    const session = fakeSession();
    const root = await mount(page(session));
    await act(async () => {
      itemsFor(root, 'p3')
        .find((item) => item.id === 'setReference')
        ?.onSelect();
    });
    await settle();
    expect(session.writes).toEqual([['route.setReference', { id: 'r1', activityId: 'p3' }]]);
    root.unmount();
  });

  it('compares the attempt with the three before it, and leaves later ones out', async () => {
    const session = fakeSession();
    const root = await mount(page(session));
    const item = itemsFor(root, 'p3').find((entry) => entry.id === 'compareLast');
    expect(item?.disabled).toBeFalsy();
    expect(item?.href).toBe('#/compare?ids=p3,p2,p1&elapsed=650,600,700&from=route%3Ar1');
    root.unmount();
  });

  vaultIt('opens the newest attempt first with the three before it', async () => {
    const session = fakeSession();
    const root = await mount(page(session));
    expect(itemsFor(root, 'p4').find((entry) => entry.id === 'compareLast')?.href).toBe(
      '#/compare?ids=p4,p3,p2,p1&elapsed=680,650,600,700&from=route%3Ar1'
    );
    root.unmount();
  });

  vaultIt('offers no comparison for the oldest attempt, and hands the reference back', async () => {
    const session = fakeSession();
    const root = await mount(page(session));
    expect(itemsFor(root, 'p1').find((entry) => entry.id === 'compareLast')?.disabled).toBe(true);
    await act(async () => {
      itemsFor(root, 'p1')
        .find((item) => item.id === 'resetReference')
        ?.onSelect();
    });
    await settle();
    expect(session.writes).toEqual([['route.resetReference', { id: 'r1' }]]);
    root.unmount();
  });
});

/** A phone listing every method but the route course exports, as one that has not yet had them. */
const WITHOUT_ROUTE_COURSES = {
  includes: (method: string) => !method.startsWith('export.route'),
} as unknown as readonly string[];

/** A route of the demo library, whose course exports the demo answers by its id. */
const DEMO_ROUTE: Route = { screen: 'route', id: 'route-0', query: [] };

describe('the Manage panel without a reference attempt', () => {
  vaultIt('keeps Set as reference focusable and gives the reason it cannot act', async () => {
    const root = await mount(page(fakeSession()));
    const header = root.root.find(
      (node) => (node.props as { menu?: { items: unknown[] } }).menu !== undefined
    );
    const items = (
      header.props as {
        menu: { groups: { manage: { id: string; onSelect: () => void }[] } };
      }
    ).menu.groups.manage;
    await act(async () => items.find((item) => item.id === 'manage')?.onSelect());
    await settle();
    const reasons = root.root
      .findAll((node) => typeof node.props.disabledReason === 'string')
      .map((node) => node.props.disabledReason);
    expect(reasons).toEqual(['connectPage.routes.setReferenceNeedsAttempt']);
    root.unmount();
  });
});

describe('the route header course exports', () => {
  beforeEach(() => {
    jest.mocked(saveText).mockClear();
    jest.mocked(saveBytes).mockClear();
  });

  const demoPage = (session: ReturnType<typeof fakeSession>) =>
    session.phone.wrap(
      <ToastProvider dismissLabel="dismiss">
        <RoutesPage route={DEMO_ROUTE} />
      </ToastProvider>
    );

  it('saves the GPX the phone answers as text, and the FIT as the bytes it is written in', async () => {
    const session = fakeSession();
    const root = await mount(demoPage(session));
    await chooseFromMenu(root, 'connectPage.export.gpxTrack', exportMenuTrigger);
    expect(saveText).toHaveBeenCalledWith('route-0.gpx', 'application/gpx+xml', '<gpx/>');

    await chooseFromMenu(root, 'connectPage.export.fitCourse', exportMenuTrigger);
    expect(saveBytes).toHaveBeenCalledWith(
      'route-0.fit',
      'application/vnd.ant.fit',
      Uint8Array.from([0x46, 0x49, 0x54])
    );
    root.unmount();
  });

  vaultIt('leaves the route name to the top bar, off the header line', async () => {
    const root = await mount(demoPage(fakeSession()));
    const header = root.root.findAllByProps({ id: 'route-header' })[0]!;
    const line = textContent(header.findAll((node) => node.type === 'p')[0]!);
    expect(line).not.toContain('Loop');
    expect(line).toContain('maps.activitiesCount');
    root.unmount();
  });

  vaultIt('keeps no export item in the More menu', async () => {
    const root = await mount(demoPage(fakeSession()));
    await act(async () => routeMenuTrigger(root).props.onClick());
    const items = root.root
      .findAll((node) => node.type === 'button' && node.props.role === 'menuitem')
      .map((node) => textContent(node));
    expect(items).toContain('connectPage.activity.manage');
    expect(items.filter((label) => label.includes('export'))).toEqual([]);
    root.unmount();
  });

  vaultIt(
    'leaves both exports out, with a hint to update the phone, where the phone does not list them',
    async () => {
      const session = fakeSession(undefined, PERFORMANCE, WITHOUT_ROUTE_COURSES);
      const root = await mount(demoPage(session));
      expect(exportMenuTrigger(root)).toBeUndefined();
      await act(async () => routeMenuTrigger(root).props.onClick());
      const labels = root.root
        .findAll((node) => node.type === 'button')
        .map((node) => textContent(node));
      expect(labels).not.toContain('connectPage.export.gpxTrack');
      expect(labels).not.toContain('connectPage.export.fitCourse');
      expect(
        root.root.findAll((node) => node.children.includes('connectPage.routes.exportNeedsUpdate'))
      ).not.toHaveLength(0);
      expect(session.phone.callsOf('export.routeGpx')).toHaveLength(0);
      expect(rowOf(root, 'p2')).toBeDefined();
      root.unmount();
    }
  );
});

describe('the words on the route header', () => {
  const session = () => fakeSession();
  const demoPage = (s: ReturnType<typeof fakeSession>) =>
    s.phone.wrap(
      <ToastProvider dismissLabel="dismiss">
        <RoutesPage route={DEMO_ROUTE} />
      </ToastProvider>
    );
  const headerOf = (root: ReactTestRenderer) =>
    root.root.findAllByProps({ id: 'route-header' })[0]!;

  vaultIt('counts the route in activities and names the menu for a route', async () => {
    const root = await mount(demoPage(session()));
    const header = headerOf(root);
    expect(textContent(header)).toContain('maps.activitiesCount:4');
    expect(textContent(header)).not.toContain('connectPage.routes.sortActivities');
    const labels = header
      .findAll((node) => node.props['aria-label'] !== undefined)
      .map((node) => node.props['aria-label']);
    expect(labels).toContain('connectPage.routes.actions');
    expect(labels).not.toContain('connectPage.activity.actions');
    root.unmount();
  });
});
