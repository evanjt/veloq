/**
 * Scenario: the section and route panes and the activity's Manage panel
 * offer the engine's edits against a fake link.
 *
 * Expected behaviour: each affordance sends its write method with the params
 * the engine asks, the pane asks its reads again after an `ok`, and a refusal
 * shows the engine's text with no further read.
 */

import { act, type ReactTestRenderer } from 'react-test-renderer';

import { ManageActivity } from '../../../web/connect/pages/ActivityPage';
import { RoutesPage } from '../../../web/connect/pages/RoutesPage';
import { SectionsPage } from '../../../web/connect/pages/SectionsPage';
import type { Route } from '../../../web/connect/router';
import { WriteToasts } from '../../../web/connect/shell/WriteToasts';
import { fakePhone } from '../__shared__/connectPhone';
import { createWithKit as create } from '../__shared__/connectKit';
import { installHashWindow } from '../__shared__/connectHashWindow';

installHashWindow('#/map');

jest.mock('@mantine/core', () => require('../__shared__/connectKitModal').withInlineModal());

jest.mock('@mantine/notifications', () => ({
  ...jest.requireActual('@mantine/notifications'),
  ...require('../__shared__/connectNotificationsStandIn'),
}));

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

/**
 * A held write stays out until `release` answers it: `null` for an ok, a text
 * for the engine's refusal.
 */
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

/** The Manage panel given the phone the way the activity page gives it. */
function Switch() {
  return <ManageActivity id="a1" onClose={() => undefined} />;
}

/** Turns the heatmap switch of the Manage panel off. */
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

async function mount(element: React.ReactElement) {
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(element);
  });
  await settle();
  return root;
}

const routeRoute: Route = { screen: 'route', id: 'r1', query: [] };

/** The button whose label is the translation key, as no catalogue is loaded here. */
const button = (root: ReactTestRenderer, key: string) => {
  const found = root.root.findAll(
    (node) => node.type === 'button' && node.findAll((n) => n.children.includes(key)).length > 0
  );
  if (found.length === 0) throw new Error(`no button ${key}`);
  return found[0];
};

async function press(root: ReactTestRenderer, key: string) {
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

/** Selects the row with a plain click, as the table's own handler reads it. */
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

describe('the route pane edits', () => {
  beforeAll(() => {
    // The page writes the address when the selection changes.
    Object.defineProperty(globalThis, 'location', { value: { hash: '' }, configurable: true });
  });

  it('renames and excludes through the route methods, reading again after each', async () => {
    const { phone, reads, writes } = fakeSession();
    const root = await mount(phone.wrap(<RoutesPage route={routeRoute} />));
    await rename(root, 'Lap');
    await selectRow(root, 'p1');
    await press(root, 'connectPage.routes.excludeSelected');
    await selectRow(root, 'gone1');
    await press(root, 'connectPage.routes.includeSelected');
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
    const root = await mount(phone.wrap(<Switch />));
    await hideFromHeatmap(root);
    expect(writes).toEqual([['heatmap.setHidden', { activityId: 'a1', hidden: true }]]);
    expect(count(reads, 'activity.detail')).toBe(2);
    root.unmount();

    const refused = fakeSession('not now');
    const again = await mount(refused.phone.wrap(<Switch />));
    await hideFromHeatmap(again);
    expect(
      again.root.findAll((n) => n.props.role === 'alert').map((n) => n.children.slice(-1))
    ).toContainEqual(['not now']);
    expect(count(refused.reads, 'activity.detail')).toBe(1);
    again.unmount();
  });

  it('shows an undo toast for a hide, and undo sends the inverse and reads the state again', async () => {
    const { phone, reads, writes } = fakeSession();
    const root = await mount(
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

    await press(root, 'common.undo');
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
    const root = await mount(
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
    await press(root, 'connectPage.sections.acceptSelected');
    expect(writes).toEqual([['section.acceptMany', { ids: ['s1', 's2'] }]]);

    await press(root, 'common.undo');
    expect(writes[1]).toEqual(['section.unaccept', { ids: ['s1', 's2'] }]);
    root.unmount();
  });
});
