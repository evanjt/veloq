/**
 * Scenario: the section page and the sections list are drawn from the demo
 * library's own answers, and the athlete edits through them.
 *
 * Expected behaviour: the laps table lists each lap of the section; selecting
 * three laps with a shift-click and pressing Exclude sends one
 * `section.excludeLap` write per lap, reads the section again once, and shows
 * one undo that sends the three `section.includeLap` writes back. Accept all
 * on the list asks for confirmation with the count and sends one
 * `section.acceptAll`, whose toast undo sends `section.unaccept` for the ids the
 * engine answered with; accepting one section undoes the same way. The list
 * opens a section from its name. Three selected sections export as one zip: the sections the
 * phone has a GPX for are saved in it and the one without is named in the toast.
 *
 * Editing the ends: Edit bounds opens an editor whose end grip, dragged to a position beside
 * the line, snaps to a vertex; Save sends one `section.editBounds` with that index, and the
 * toast's undo reverts to the version live before. Beyond the ends the grips run along the
 * reference ride's track and Save sends an expand over that track's indices. Escape closes the
 * editor and sends nothing. The laps table's context menu sets the reference, and a merge
 * names the rides it leaves out before it is sent. The header saves the section's GPX and FIT
 * course as the phone answers them, and offers neither where the phone does not list its method,
 * with a hint to update the phone.
 */

import { act, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import { Histogram } from '../../../web/connect/charts/Histogram';
import { saveBytes, saveText } from '../../../web/connect/download';
import { SectionMap, type BoundsEditor } from '../../../web/connect/map/SectionMap';
import { km } from '../../../web/connect/format';
import { pointsOf } from '../../../web/connect/preview';
import { lngLatOf } from '../../../web/connect/sectionBounds';
import { DataTable, ToastProvider } from '../../../web/connect/ui';
import { SectionDetailPage } from '../../../web/connect/pages/SectionDetailPage';
import { SectionsPage } from '../../../web/connect/pages/SectionsPage';
import { parse, type Route } from '../../../web/connect/router';
import { singles } from '../__shared__/connectDemoBase';
import { demoScript } from '../__shared__/connectDemoLibrary';
import { answerAsk } from '../__shared__/connectPhoneShim';
import { fakePhone } from '../__shared__/connectPhone';
import { createWithKit as create, textContent, withKit } from '../__shared__/connectKit';

jest.mock('@mantine/core', () => require('../__shared__/connectKitModal').withInlineModal());

jest.mock('@mantine/notifications', () => ({
  ...jest.requireActual('@mantine/notifications'),
  ...require('../__shared__/connectNotificationsStandIn'),
}));

// A toast leaves the screen when its lifetime ends, so a run starved of CPU for that long would
// find none; these tests read the toast, and its lifetime is covered in behaviour.test.tsx.
jest.mock('../../../web/connect/ui/behaviour', () => ({
  ...jest.requireActual('../../../web/connect/ui/behaviour'),
  toastLifetime: () => 2 ** 31 - 1,
}));

jest.mock('../../../web/connect/download', () => ({ saveText: jest.fn(), saveBytes: jest.fn() }));

const SCRIPT = demoScript({ browserFingerprint: 'a', phoneProof: 'b', phoneFingerprint: 'c' });

const WRITES = new Set([
  'section.excludeLap',
  'section.includeLap',
  'section.excludeActivity',
  'section.includeActivity',
  'section.acceptAll',
  'section.accept',
  'section.unaccept',
  'section.editBounds',
  'section.merge',
  'section.restore',
  'section.disable',
  'section.enable',
  'section.delete',
  'section.setLift',
  'section.rename',
  'section.resetReference',
  'section.setReference',
]);

const ACCEPTED_BY_ALL = ['section-3', 'section-5'];

/** A phone listing every method but the section course exports, as one that has not yet had them. */
const WITHOUT_SECTION_COURSES = {
  includes: (method: string) => !method.startsWith('export.section'),
} as unknown as readonly string[];

function demoPhone(
  over: Record<string, unknown> = {},
  refuse = false,
  methods?: readonly string[]
) {
  const writes: [string, unknown][] = [];
  const phone = fakePhone((method, params) => {
    if (WRITES.has(method)) {
      writes.push([method, params]);
      if (method === 'section.merge') return { sectionId: 'section-0', departed: [] };
      if (method === 'section.editBounds') return { ok: !refuse, departed: [] };
      return method === 'section.acceptAll'
        ? { ok: !refuse, ids: ACCEPTED_BY_ALL }
        : { ok: !refuse };
    }
    if (method in over) {
      const answer = over[method];
      return typeof answer === 'function' ? answer(params) : answer;
    }
    const answer = answerAsk(SCRIPT, method, params as Record<string, unknown>);
    if (answer.error !== undefined) throw new Error(answer.error);
    return answer.result;
  }, methods);
  return { phone, writes };
}

async function settle() {
  for (let at = 0; at < 8; at += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

async function mount(element: React.ReactElement) {
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(<ToastProvider dismissLabel="dismiss">{element}</ToastProvider>);
  });
  await settle();
  return root;
}

/** The address the page reads its tab from, which the tab strip reads off `window`. */
function addressIs(hash: string) {
  const address = { hash, assign: () => undefined };
  (globalThis as { window?: unknown }).window = {
    location: address,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  };
  (globalThis as { location?: unknown }).location = address;
  (globalThis as { document?: unknown }).document = { activeElement: null };
}

/** Unmounted inside `act`, so the tab strip's cleanup runs while the address stub still stands. */
async function unmount(root: ReactTestRenderer) {
  await act(async () => {
    root.unmount();
  });
}

afterEach(() => {
  delete (globalThis as { location?: unknown }).location;
  delete (globalThis as { window?: unknown }).window;
  delete (globalThis as { document?: unknown }).document;
});

const lapsRoute: Route = { screen: 'section', id: 'section-0', query: [] };

const rows = (root: ReactTestRenderer) =>
  root.root.findAll((node) => node.type === 'tr' && node.props['data-row'] !== undefined);

const click = async (node: ReactTestInstance, keys = {}) => {
  await act(async () => {
    node.props.onClick({ shiftKey: false, ctrlKey: false, metaKey: false, ...keys });
  });
};

const button = (root: ReactTestRenderer, label: string) => {
  const found = root.root.findAll(
    (node) => node.type === 'button' && node.findAll((n) => n.children.includes(label)).length > 0
  );
  if (found.length === 0) throw new Error(`no button ${label}`);
  return found[0];
};

const buttons = (root: ReactTestRenderer, label: string) =>
  root.root.findAll(
    (node) => node.type === 'button' && node.findAll((n) => n.children.includes(label)).length > 0
  );

const toasts = (root: ReactTestRenderer) =>
  root.root.findAll((node) => node.props['data-kit'] === 'toast');

const nodeText = (node: ReactTestInstance): string =>
  node.children.map((child) => (typeof child === 'string' ? child : nodeText(child))).join('');
const hosts = (root: ReactTestRenderer, type: string) =>
  root.root.findAll((node) => node.type === type);
const headerOf = (root: ReactTestRenderer) =>
  root.root.findAllByProps({ id: 'section-header' })[0]!;
const triggerLabelled = (root: ReactTestRenderer, label: string) =>
  headerOf(root).findAll(
    (node) =>
      node.type === 'button' && node.props['aria-haspopup'] === 'menu' && nodeText(node) === label
  )[0]!;
const menuTrigger = (root: ReactTestRenderer) => triggerLabelled(root, 'connectPage.activity.more');
const exportTrigger = (root: ReactTestRenderer) =>
  triggerLabelled(root, 'connectPage.exportMenu.label');

/** Chooses `id` from the header's menu. */
async function chooseFromMenu(
  root: ReactTestRenderer,
  id: string,
  trigger: (root: ReactTestRenderer) => ReactTestInstance = menuTrigger
) {
  await act(async () => trigger(root).props.onClick());
  const item = hosts(root, 'button').find(
    (node) => node.props.role === 'menuitem' && nodeText(node) === id
  );
  if (!item) throw new Error(`no menu item ${id}`);
  await act(async () => item.props.onClick());
  await settle();
}

const openManage = (root: ReactTestRenderer) => chooseFromMenu(root, 'connectPage.activity.manage');

/** The switch labelled `name` inside the Manage panel. */
function switchOf(root: ReactTestRenderer, name: string) {
  const panel = root.root.findAllByProps({ id: 'section-manage' })[0];
  if (!panel) throw new Error('the Manage panel is closed');
  const label = panel.findAll((n) => n.type === 'label' && nodeText(n).includes(name))[0];
  if (!label) throw new Error(`no switch ${name}`);
  return label.findAll((n) => n.type === 'input')[0]!;
}

const flip = async (root: ReactTestRenderer, name: string, checked: boolean) => {
  await act(async () => switchOf(root, name).props.onChange({ currentTarget: { checked } }));
  await settle();
};

describe('the section page laps', () => {
  beforeEach(() => addressIs('#/section/section-0'));

  it('lists a row for each lap the engine holds', async () => {
    const { phone } = demoPhone();
    const performance = SCRIPT.results['section.performance'] as never as {
      lapRecords: { laps: unknown[] }[];
    };
    const root = await mount(phone.wrap(<SectionDetailPage route={lapsRoute} />));
    const laps = (
      (SCRIPT.byActivity?.['section.performance']?.['section-0'] as typeof performance) ??
      performance
    ).lapRecords.flatMap((record) => record.laps);
    expect(laps.length).toBeGreaterThan(3);
    expect(rows(root)).toHaveLength(laps.length);
    await unmount(root);
  });

  it('hands the map the activities of the selected laps and marks each row with its colour, with no overlay', async () => {
    const { phone } = demoPhone();
    const root = await mount(phone.wrap(<SectionDetailPage route={lapsRoute} />));
    expect(root.root.findByType(SectionMap).props.selected).toEqual([]);
    await click(rows(root)[0]!);
    await click(rows(root)[1]!, { ctrlKey: true });
    const chosen = root.root.findByType(SectionMap).props.selected as string[];
    expect(chosen).toHaveLength(2);
    expect(new Set(chosen).size).toBe(2);
    const swatches = root.root.findAll(
      (node) => node.type === 'span' && String(node.props.className).startsWith('swatch ')
    );
    expect(swatches.map((node) => String(node.props.className))).toEqual(
      expect.arrayContaining(['swatch line-0', 'swatch line-1'])
    );
    expect(root.root.findAll((node) => node.props.id === 'compare-overlay')).toHaveLength(0);
    await unmount(root);
  });

  it('sends one write per selected lap, reads once, and undoes them with one toast', async () => {
    const { phone, writes } = demoPhone();
    const root = await mount(phone.wrap(<SectionDetailPage route={lapsRoute} />));
    const before = phone.callsOf('section.performance').length;

    await click(rows(root)[0]);
    await click(rows(root)[2], { shiftKey: true });
    await act(async () => {
      button(root, 'connectPage.sections.excludeLaps').props.onClick({});
    });
    await settle();

    const laps = writes.filter(([method]) => method === 'section.excludeLap');
    expect(laps).toHaveLength(3);
    expect(
      new Set(laps.map(([, params]) => (params as { activityId: string }).activityId)).size
    ).toBe(3);
    expect(laps.every(([, params]) => (params as { id: string }).id === 'section-0')).toBe(true);
    expect(phone.callsOf('section.performance').length).toBe(before + 1);
    expect(toasts(root)).toHaveLength(1);

    await act(async () => {
      button(root, 'connectPage.sections.undo').props.onClick({});
    });
    await settle();
    const back = writes.filter(([method]) => method === 'section.includeLap');
    expect(back.map(([, params]) => params)).toEqual(laps.map(([, params]) => params).reverse());
    await unmount(root);
  });

  it('offers Include and no Exclude when every selected lap is already excluded', async () => {
    const performance = SCRIPT.byActivity?.['section.performance']?.['section-0'] as {
      lapRecords: { laps: { excluded: boolean }[] }[];
    };
    const excluded = {
      ...performance,
      lapRecords: performance.lapRecords.map((record) => ({
        ...record,
        laps: record.laps.map((lap) => ({ ...lap, excluded: true })),
      })),
    };
    const { phone, writes } = demoPhone({ 'section.performance': excluded });
    const root = await mount(phone.wrap(<SectionDetailPage route={lapsRoute} />));
    await click(rows(root)[0]);
    expect(() => button(root, 'connectPage.sections.excludeLaps')).toThrow('no button');
    await act(async () => {
      button(root, 'connectPage.sections.includeLaps').props.onClick({});
    });
    await settle();
    expect(writes.map(([method]) => method)).toEqual(['section.includeLap']);
    await unmount(root);
  });
});

describe('the section page tabs', () => {
  const tabLabels = (root: ReactTestRenderer) =>
    root.root
      .findAll((node) => node.type === 'button' && node.props.role === 'tab')
      .map((node) => textContent(node));

  it('leads with the traversals table, then the history and the merge candidates', async () => {
    addressIs('#/section/section-0');
    const { phone } = demoPhone();
    const root = await mount(phone.wrap(<SectionDetailPage route={lapsRoute} />));
    const labels = tabLabels(root);
    expect(labels[0]).toBe('connectPage.sections.laps');
    expect(labels.slice(1, 2)).toEqual(['connectPage.sections.history']);
    const [first] = root.root.findAll(
      (node) => typeof node.type === 'string' && node.props.role === 'tabpanel'
    );
    expect(
      first!.findAll((node) => node.type === 'table' && node.props.id === 'section-laps')
    ).toHaveLength(1);
    await unmount(root);
  });

  vaultIt('leaves the traversals table out while another tab is open', async () => {
    addressIs('#/section/section-0?tab=history');
    const { phone } = demoPhone();
    const root = await mount(
      phone.wrap(<SectionDetailPage route={{ ...lapsRoute, query: [['tab', 'history']] }} />)
    );
    expect(root.root.findAll((node) => node.props.id === 'section-laps')).toHaveLength(0);
    await unmount(root);
  });
});

describe('the section page spread', () => {
  beforeEach(() => addressIs('#/section/section-0?view=spread'));

  it('draws the engine bins through Histogram', async () => {
    const { phone } = demoPhone();
    const root = await mount(
      phone.wrap(
        <SectionDetailPage
          route={{ screen: 'section', id: 'section-0', query: [['view', 'spread']] }}
        />
      )
    );
    const drawn = root.root.findAllByType(Histogram);
    expect(drawn).toHaveLength(1);
    const bins = drawn[0]?.props.binned as { low: number; high: number; count: number }[];
    expect(bins.length).toBeGreaterThan(0);
    expect(bins.every((bin) => bin.high > bin.low)).toBe(true);
    await unmount(root);
  });
});

describe('the section page panels', () => {
  beforeEach(() => addressIs('#/section/section-0'));

  const panelIds = (root: ReactTestRenderer) =>
    root.root
      .findAll((node) => typeof node.props['data-testid'] === 'string')
      .map((node) => node.props['data-testid'] as string)
      .filter((id) => id.startsWith('detail-'));

  it('draws the years, splits and efficiency always, and the movers panel only when the phone turns it on', async () => {
    const off = demoPhone({
      'settings.get': { values: [], refused: [] },
    });
    const closed = await mount(off.phone.wrap(<SectionDetailPage route={lapsRoute} />));
    expect(panelIds(closed)).toEqual(expect.arrayContaining(['detail-years', 'detail-splits']));
    expect(panelIds(closed)).toContain('detail-efficiency');
    expect(panelIds(closed)).not.toContain('detail-moves-with');
    expect(off.phone.callsOf('section.performance')).toHaveLength(1);
    await unmount(closed);

    const on = demoPhone();
    const open = await mount(on.phone.wrap(<SectionDetailPage route={lapsRoute} />));
    expect(panelIds(open)).toEqual(
      expect.arrayContaining(['detail-moves-with', 'detail-efficiency'])
    );
    await unmount(open);
  });

  vaultIt('states the efficiency trend at its reference pace and its signed change', async () => {
    const performance = (SCRIPT.byActivity?.['section.performance']?.['section-0'] ??
      SCRIPT.results['section.performance']) as never as {
      efficiencyTrend: Record<string, unknown>;
    };
    const { phone } = demoPhone({
      'section.performance': {
        ...performance,
        efficiencyTrend: {
          ...performance.efficiencyTrend,
          referencePaceSecsPerKm: 368,
          hrChangeBpm: -5.1,
          hrChangeIntervalBpm: 6.7,
          effortsNeeded: 0,
        },
      },
    });
    const root = await mount(phone.wrap(<SectionDetailPage route={lapsRoute} />));
    const [panel] = root.root.findAll((node) => node.props['data-testid'] === 'detail-efficiency');
    const text = textContent(panel as ReactTestInstance);
    expect(text).toContain('6:08/km');
    expect(text).toMatch(/[-−]5 bpm/);
    await unmount(root);
  });
});

describe('the section header and its Manage panel', () => {
  const detailRoute: Route = { screen: 'section', id: 'section-0', query: [] };

  beforeEach(() => addressIs('#/section/section-0'));

  const withSection = (change: Record<string, unknown>) => {
    const detail = SCRIPT.results['section.detail'] as { section: object };
    return demoPhone({
      'section.detail': { ...detail, section: { ...detail.section, ...change } },
    });
  };

  vaultIt('holds at most two buttons and one menu, and no setting', async () => {
    const { phone } = withSection({ isUserDefined: false });
    const root = await mount(phone.wrap(<SectionDetailPage route={detailRoute} />));
    const buttons = headerOf(root).findAll((node) => node.type === 'button');
    const menus = buttons.filter((node) => node.props['aria-haspopup'] === 'menu');
    expect(menus.map(nodeText)).toEqual([
      'connectPage.exportMenu.label',
      'connectPage.activity.more',
    ]);
    expect(buttons.length - menus.length).toBeLessThanOrEqual(2);
    expect(buttons.map(nodeText)).toEqual(
      expect.arrayContaining(['connectPage.routes.actionAccept', 'connectPage.sections.editBounds'])
    );
    expect(buttons.map(nodeText)).not.toContain('connectPage.sections.remove');
    expect(buttons.map(nodeText)).not.toContain('connectPage.sections.liftGround');
    await unmount(root);
  });

  it('keeps Merge in the header menu, which opens the merge tab', async () => {
    const { phone } = withSection({ isUserDefined: false });
    const root = await mount(phone.wrap(<SectionDetailPage route={detailRoute} />));
    await act(async () => menuTrigger(root).props.onClick());
    const labels = hosts(root, 'button')
      .filter((node) => node.props.role === 'menuitem')
      .map(nodeText);
    expect(labels).toEqual(
      expect.arrayContaining(['connectPage.sections.merge', 'connectPage.activity.manage'])
    );
    await unmount(root);
  });

  it('sends section.setLift from the Lift switch in the panel, and undoes it', async () => {
    const { phone, writes } = withSection({ isLift: false });
    const root = await mount(phone.wrap(<SectionDetailPage route={detailRoute} />));
    await openManage(root);
    await flip(root, 'connectPage.sections.liftGround', true);
    expect(writes).toEqual([['section.setLift', { id: 'section-0', isLift: true }]]);
    await act(async () => {
      button(root, 'connectPage.sections.undo').props.onClick({});
    });
    await settle();
    expect(writes[1]).toEqual(['section.setLift', { id: 'section-0', isLift: false }]);
    await unmount(root);
  });

  it('asks before unflagging a lift and sends nothing when cancelled', async () => {
    const { phone, writes } = withSection({ isLift: true });
    const root = await mount(phone.wrap(<SectionDetailPage route={detailRoute} />));
    await openManage(root);
    await flip(root, 'connectPage.sections.liftGround', false);
    expect(writes).toEqual([]);
    expect(root.root.findAll((node) => node.props.role === 'dialog')).not.toHaveLength(0);
    await act(async () => {
      button(root, 'connectPage.sections.cancel').props.onClick({});
    });
    await settle();
    expect(writes).toEqual([]);

    await flip(root, 'connectPage.sections.liftGround', false);
    await act(async () => {
      button(root, 'connectPage.sections.unflag').props.onClick({});
    });
    await settle();
    expect(writes).toEqual([['section.setLift', { id: 'section-0', isLift: false }]]);
    await unmount(root);
  });

  it('renames the section from the name field in the panel', async () => {
    const { phone, writes } = withSection({ name: 'Old' });
    const root = await mount(phone.wrap(<SectionDetailPage route={detailRoute} />));
    await openManage(root);
    const panel = root.root.findAllByProps({ id: 'section-manage' })[0]!;
    await act(async () => {
      panel
        .findAll((n) => n.type === 'input' && n.props.type !== 'checkbox')[0]!
        .props.onChange({
          currentTarget: { value: 'New' },
        });
    });
    await act(async () => {
      panel
        .findAllByProps({ className: 'rename' })[0]!
        .props.onSubmit({ preventDefault: () => {} });
    });
    await settle();
    expect(writes).toEqual([['section.rename', { id: 'section-0', name: 'New' }]]);
    await unmount(root);
  });

  it('hands the reference back to detection at once, with no dialog', async () => {
    const { phone, writes } = demoPhone();
    const root = await mount(phone.wrap(<SectionDetailPage route={detailRoute} />));
    await openManage(root);
    await act(async () => {
      button(root, 'connectPage.sections.resetReference').props.onClick({});
    });
    await settle();
    expect(root.root.findAll((node) => node.props.role === 'dialog')).toHaveLength(0);
    expect(writes.map(([method, params]) => [method, (params as { edit: string }).edit])).toEqual([
      ['section.editBounds', 'resetReference'],
    ]);
    await unmount(root);
  });
});

describe('accepting one section', () => {
  const detailRoute: Route = { screen: 'section', id: 'section-0', query: [] };

  beforeEach(() => addressIs('#/section/section-0'));

  it('sends section.accept and its toast undo sends section.unaccept for that section', async () => {
    const detail = SCRIPT.results['section.detail'] as { section: object };
    const { phone, writes } = demoPhone({
      'section.detail': { ...detail, section: { ...detail.section, isUserDefined: false } },
    });
    const root = await mount(phone.wrap(<SectionDetailPage route={detailRoute} />));
    await act(async () => {
      button(root, 'connectPage.routes.actionAccept').props.onClick({});
    });
    await settle();
    expect(writes).toEqual([['section.accept', { id: 'section-0' }]]);
    expect(toasts(root)).toHaveLength(1);

    await act(async () => {
      button(root, 'connectPage.sections.undo').props.onClick({});
    });
    await settle();
    expect(writes[1]).toEqual(['section.unaccept', { ids: ['section-0'] }]);
    await unmount(root);
  });
});

describe('the words on the section header', () => {
  const detailRoute: Route = { screen: 'section', id: 'section-0', query: [] };

  beforeEach(() => addressIs('#/section/section-0'));

  const withOrigin = (isUserDefined: boolean) => {
    const detail = SCRIPT.results['section.detail'] as { section: object };
    return demoPhone({
      'section.detail': { ...detail, section: { ...detail.section, isUserDefined } },
    });
  };

  vaultIt('counts the section in traversals', async () => {
    const { phone } = withOrigin(false);
    const root = await mount(phone.wrap(<SectionDetailPage route={detailRoute} />));
    const text = nodeText(headerOf(root));
    expect(text).toContain('sections.traversalsCount');
    expect(text).not.toContain('connectPage.routes.passes');
    await unmount(root);
  });

  vaultIt('names the header menu for a section, not an activity', async () => {
    const { phone } = withOrigin(false);
    const root = await mount(phone.wrap(<SectionDetailPage route={detailRoute} />));
    const labels = headerOf(root)
      .findAll((node) => node.props['aria-label'] !== undefined)
      .map((node) => node.props['aria-label']);
    expect(labels).toContain('connectPage.sections.actions');
    expect(labels).not.toContain('connectPage.activity.actions');
    await unmount(root);
  });

  it('toasts a hide and a retire from different keys', async () => {
    const hide = withOrigin(false);
    const hideRoot = await mount(hide.phone.wrap(<SectionDetailPage route={detailRoute} />));
    await openManage(hideRoot);
    await flip(hideRoot, 'connectPage.sections.counted', false);
    const hidden = toasts(hideRoot).map(nodeText).join('');
    await unmount(hideRoot);

    const gone = withOrigin(true);
    const goneRoot = await mount(gone.phone.wrap(<SectionDetailPage route={detailRoute} />));
    await openManage(goneRoot);
    await act(async () => {
      button(goneRoot, 'connectPage.sections.retire').props.onClick({});
    });
    await settle();
    const retired = toasts(goneRoot).map(nodeText).join('');
    await unmount(goneRoot);

    expect(hidden).toContain('connectPage.sections.hidden');
    expect(retired).toContain('connectPage.sections.retiredToast');
    expect(hidden).not.toEqual(retired);
  });
});

describe('removing one section', () => {
  const detailRoute: Route = { screen: 'section', id: 'section-0', query: [] };

  beforeEach(() => {
    addressIs('#/section/section-0');
    (globalThis as { location?: unknown }).location = { hash: '#/section/section-0' };
  });
  afterEach(() => delete (globalThis as { location?: unknown }).location);

  const withOrigin = (isUserDefined: boolean) => {
    const detail = SCRIPT.results['section.detail'] as { section: object };
    return demoPhone({
      'section.detail': { ...detail, section: { ...detail.section, isUserDefined } },
    });
  };
  const labels = (root: ReactTestRenderer) =>
    root.root
      .findAll((node) => node.type === 'button')
      .flatMap((node) => node.findAll((n) => typeof n.children[0] === 'string'))
      .map((node) => node.children[0]);

  it('offers a detected section a switch, which disables it', async () => {
    const { phone, writes } = withOrigin(false);
    const root = await mount(phone.wrap(<SectionDetailPage route={detailRoute} />));
    await openManage(root);
    expect(labels(root)).not.toContain('sections.deleteSection');
    await flip(root, 'connectPage.sections.counted', false);
    expect(writes).toEqual([['section.disable', { id: 'section-0' }]]);
    await unmount(root);
  });

  it('retires a section the athlete made with no dialog, and its Undo restores it', async () => {
    const { phone, writes } = withOrigin(true);
    const root = await mount(phone.wrap(<SectionDetailPage route={detailRoute} />));
    await openManage(root);
    expect(hosts(root, 'label').map(nodeText)).not.toContain('connectPage.sections.counted');

    await act(async () => {
      button(root, 'connectPage.sections.retire').props.onClick({});
    });
    await settle();
    expect(root.root.findAll((node) => node.props.role === 'dialog')).toHaveLength(0);
    expect(writes).toEqual([['section.delete', { id: 'section-0' }]]);
    expect(location.hash).toBe('#/sections');

    await act(async () => {
      button(root, 'connectPage.sections.undo').props.onClick({});
    });
    await settle();
    expect(writes).toEqual([
      ['section.delete', { id: 'section-0' }],
      ['section.restore', { id: 'section-0' }],
    ]);
    await unmount(root);
  });
});

describe('the sections list', () => {
  const ids: string[] = [];
  const listRoute: Route = { screen: 'sections', id: null, query: [] };

  beforeEach(() => addressIs('#/sections'));

  it('saves the selected sections as one zip of GPX and names the one with no file', async () => {
    jest.mocked(saveBytes).mockClear();
    const { phone } = demoPhone({
      'export.sectionGpx': ({ id }: { id: string }) =>
        id === ids[1]
          ? { file: null }
          : { file: { filename: `${id}.gpx`, content: `<gpx id="${id}"/>` } },
    });
    const root = await mount(phone.wrap(<SectionsPage route={listRoute} />));
    ids.length = 0;
    ids.push(
      ...rows(root)
        .slice(0, 3)
        .map((row) => String(row.props['data-row']))
    );
    for (const at of [0, 1, 2]) {
      const box = rows(root)[at].find((node) => node.props['data-row-box'] !== undefined);
      await act(async () => {
        box.props.onChange({});
      });
    }
    await act(async () => {
      button(root, 'connectPage.export.bulkGpxCount').props.onClick({});
    });
    await settle();

    expect(saveBytes).toHaveBeenCalledTimes(1);
    const [name, mime, zip] = jest.mocked(saveBytes).mock.calls[0]!;
    expect(name).toMatch(/^veloq-sections-gpx-\d{4}-\d{2}-\d{2}\.zip$/);
    expect(mime).toBe('application/zip');
    const text = new TextDecoder().decode(zip);
    expect(text).toContain(`${ids[0]}.gpx`);
    expect(text).toContain(`${ids[2]}.gpx`);
    expect(text).not.toContain(`${ids[1]}.gpx`);
    expect(toasts(root)).toHaveLength(1);
    await unmount(root);
  });

  it('accepts every detected section from the review notice with one write and no dialog, and offers Undo', async () => {
    const screen = { ...(SCRIPT.results['routes.screen'] as object), unacceptedAutoCount: 3 };
    const { phone, writes } = demoPhone({ 'routes.screen': screen });
    const root = await mount(phone.wrap(<SectionsPage route={listRoute} />));
    expect(rows(root).length).toBeGreaterThan(0);

    await act(async () => {
      button(root, 'connectPage.sections.acceptAll').props.onClick({});
    });
    await settle();
    expect(root.root.findAll((node) => node.props.role === 'dialog')).toHaveLength(0);
    expect(writes).toEqual([['section.acceptAll', {}]]);

    await act(async () => {
      button(root, 'connectPage.sections.undo').props.onClick({});
    });
    await settle();
    expect(writes).toEqual([
      ['section.acceptAll', {}],
      ['section.unaccept', { ids: ACCEPTED_BY_ALL }],
    ]);
    await unmount(root);
  });

  it('says so, and offers no undo, when the phone does not accept the write', async () => {
    const screen = { ...(SCRIPT.results['routes.screen'] as object), unacceptedAutoCount: 3 };
    const { phone, writes } = demoPhone({ 'routes.screen': screen }, true);
    const root = await mount(phone.wrap(<SectionsPage route={listRoute} />));
    await act(async () => {
      button(root, 'connectPage.sections.acceptAll').props.onClick({});
    });
    await settle();
    expect(writes).toHaveLength(1);
    expect(root.root.findAll((node) => node.props.role === 'alert')).not.toHaveLength(0);
    expect(toasts(root)).toHaveLength(0);
    await unmount(root);
  });

  vaultIt(
    'offers no review notice and no accept all when nothing is waiting for review',
    async () => {
      const screen = { ...(SCRIPT.results['routes.screen'] as object), unacceptedAutoCount: 0 };
      const { phone } = demoPhone({ 'routes.screen': screen });
      const root = await mount(phone.wrap(<SectionsPage route={listRoute} />));
      expect(root.root.findAll((node) => node.props['data-kit'] === 'review-notice')).toHaveLength(
        0
      );
      expect(buttons(root, 'connectPage.sections.acceptAll')).toHaveLength(0);
      await unmount(root);
    }
  );

  vaultIt(
    'holds no button in the filter bar but those of the review notice it carries',
    async () => {
      const screen = { ...(SCRIPT.results['routes.screen'] as object), unacceptedAutoCount: 3 };
      const { phone } = demoPhone({ 'routes.screen': screen });
      const root = await mount(phone.wrap(<SectionsPage route={listRoute} />));
      const bar = root.root.findAll((node) => node.props.className === 'filter-bar')[0]!;
      const notice = bar.findAll(
        (node) => typeof node.type === 'string' && node.props['data-kit'] === 'review-notice'
      );
      expect(notice).toHaveLength(1);
      const inNotice = new Set(notice[0]!.findAll((node) => node.type === 'button'));
      const found = bar.findAll(
        (node) =>
          node.type === 'button' &&
          !inNotice.has(node) &&
          node.props['aria-haspopup'] !== 'menu' &&
          node.props.role !== 'radio'
      );
      expect(found.map((node) => [node.props.role, nodeText(node)])).toEqual([]);
      await unmount(root);
    }
  );

  it('turns the To review chip on from the notice, and the read then asks for only those', async () => {
    const screen = { ...(SCRIPT.results['routes.screen'] as object), unacceptedAutoCount: 3 };
    const asked: unknown[] = [];
    const { phone } = demoPhone({
      'routes.screen': (params: unknown) => {
        asked.push(params);
        return screen;
      },
    });
    const root = await mount(
      phone.wrap(
        <SectionsPage route={{ screen: 'sections', id: null, query: [['chips', 'review']] }} />
      )
    );
    expect(asked.length).toBeGreaterThan(0);
    expect(asked[asked.length - 1]).toMatchObject({
      sectionFilters: { onlyUnaccepted: true, hideUnaccepted: false },
    });
    expect(buttons(root, 'connectPage.sections.showThem')).toHaveLength(0);
    await unmount(root);
  });

  it('opens a picker of activities from the New section button', async () => {
    const { phone } = demoPhone();
    const root = await mount(phone.wrap(<SectionsPage route={listRoute} />));
    expect(root.root.findAll((node) => node.props.id === 'compare-add')).toHaveLength(0);
    await act(async () => {
      button(root, 'connectPage.sections.newSection').props.onClick({});
    });
    await settle();
    expect(root.root.findAll((node) => node.props.id === 'compare-add').length).toBeGreaterThan(0);
    await unmount(root);
  });

  vaultIt(
    'shows the best time of each section, and offers the last traversal under Columns',
    async () => {
      const { phone } = demoPhone();
      const root = await mount(phone.wrap(<SectionsPage route={listRoute} />));
      expect(textContent(root.root)).toContain('5:00');
      expect(textContent(root.root)).not.toContain('connectPage.sections.lastTraversal');
      const chooser = root.root.find(
        (node) => typeof node.type === 'string' && node.props['data-kit'] === 'table-chooser'
      );
      await act(async () => {
        chooser
          .find((node) => node.type === 'button' && node.props['aria-expanded'] !== undefined)
          .props.onClick({});
      });
      expect(textContent(chooser)).toContain('connectPage.sections.lastTraversal');
      await unmount(root);
    }
  );
});

describe('the history tab showing a stored version on the map', () => {
  const historyRoute: Route = { screen: 'section', id: 'section-0', query: [['tab', 'history']] };

  beforeEach(() => addressIs('#/section/section-0?tab=history'));

  const shown = (root: ReactTestRenderer) =>
    (root.root.findByType(SectionMap).props as { versions: number[] }).versions;

  vaultIt('draws version 1 when asked and takes it off when asked again', async () => {
    const { phone } = demoPhone();
    const root = await mount(phone.wrap(<SectionDetailPage route={historyRoute} />));
    expect(shown(root)).toEqual([]);

    await act(async () => {
      button(root, 'connectPage.sections.showOnMap').props.onClick({});
    });
    await settle();
    expect(shown(root)).toEqual([1]);

    await act(async () => {
      button(root, 'connectPage.sections.hideFromMap').props.onClick({});
    });
    await settle();
    expect(shown(root)).toEqual([]);
    await unmount(root);
  });
});

describe("editing a section's ends", () => {
  const route: Route = { screen: 'section', id: 'section-0', query: [] };
  const detail = SCRIPT.results['section.detail'] as { section: { encodedPolyline: string } };
  const line = lngLatOf(pointsOf(detail.section.encodedPolyline));
  const extension = SCRIPT.byActivity?.['section.extensionTrack']?.['section-0'] as {
    activityId: string;
    encodedTrack: string;
  };
  const track = lngLatOf(pointsOf(extension.encodedTrack));

  beforeEach(() => addressIs('#/section/section-0'));

  const editorOf = (root: ReactTestRenderer) =>
    (root.root.findByType(SectionMap).props as { editor: BoundsEditor | null }).editor;

  const open = async (root: ReactTestRenderer) => {
    await act(async () => {
      button(root, 'connectPage.sections.editBounds').props.onClick();
    });
    await settle();
  };

  /** A position a few metres from a vertex, as a pointer lands beside the line it is dragging. */
  const near = (at: [number, number]): [number, number] => [at[0] + 1e-6, at[1] + 1e-6];

  const drag = async (root: ReactTestRenderer, handle: 'start' | 'end', at: [number, number]) => {
    await act(async () => {
      editorOf(root)?.onMove(handle, at as never);
    });
  };

  const save = async (root: ReactTestRenderer) => {
    await act(async () => {
      button(root, 'connectPage.sections.boundsSave').props.onClick();
    });
    await settle();
  };

  vaultIt(
    'stands the editor where the chart stood, with Edit bounds held without a reason',
    async () => {
      const { phone } = demoPhone();
      const root = await mount(phone.wrap(<SectionDetailPage route={route} />));
      await open(root);
      const chart = root.root.find((node) => node.props['data-kit'] === 'detail-chart');
      expect(chart.findAll((node) => node.props.id === 'section-editor').length).toBeGreaterThan(0);
      expect(chart.findAll((node) => node.props.id === 'section-views')).toEqual([]);
      const header = root.root.find((node) => node.props.id === 'detail-header');
      expect(header.findAll((node) => node.props.id === 'section-editor')).toEqual([]);
      const edit = button(root, 'connectPage.sections.editBounds');
      expect(edit.props.disabledReason).toBeUndefined();
      expect(edit.props.disabled).toBe(true);
      await unmount(root);
    }
  );

  vaultIt(
    'has the line and its two grips in the map only once Edit bounds is pressed',
    async () => {
      const { phone } = demoPhone();
      const root = await mount(phone.wrap(<SectionDetailPage route={route} />));
      expect(editorOf(root)).toBeNull();
      await open(root);
      const editor = editorOf(root);
      expect(editor?.view.span).toEqual({ start: 0, end: line.length - 1 });
      expect(editor?.view.path).toEqual(line);
      await unmount(root);
    }
  );

  const textOf = (root: ReactTestRenderer, id: string) =>
    root.root
      .findAll((node) => node.props.id === id)[0]
      ?.findAll((node) => typeof node.children[0] === 'string')
      .flatMap((node) => node.children)
      .join('');

  it("shows the engine's measure of the ends being dragged, with no approximation sign", async () => {
    const preview = { distanceMeters: 1234, avgGradePercent: 3.2, lapsRemeasured: 4 };
    const { phone } = demoPhone({ 'section.boundsPreview': preview });
    const root = await mount(phone.wrap(<SectionDetailPage route={route} />));
    await open(root);
    expect(phone.callsOf('section.boundsPreview')).toEqual([]);
    expect(textOf(root, 'bounds-laps')).toBeUndefined();

    await drag(root, 'end', near(line[20] as [number, number]));
    await settle();

    expect(phone.callsOf('section.boundsPreview').map((call) => call.params)).toEqual([
      {
        id: 'section-0',
        edit: 'trim',
        activityId: null,
        startIndex: 0,
        endIndex: 20,
        version: null,
      },
    ]);
    expect(textOf(root, 'bounds-length')).toBe(km(1234));
    expect(textOf(root, 'bounds-grade')).toBe('3.2 %');
    expect(textOf(root, 'bounds-laps')).toContain('connectPage.sections.boundsLaps');
    await unmount(root);
  });

  vaultIt(
    'says saving re-times the laps as soon as the editor opens, before any preview',
    async () => {
      const { phone } = demoPhone();
      const root = await mount(phone.wrap(<SectionDetailPage route={route} />));
      await open(root);
      expect(phone.callsOf('section.boundsPreview')).toEqual([]);
      expect(textOf(root, 'bounds-retime')).toBe('connectPage.sections.boundsRetimeNote');
      await unmount(root);
    }
  );

  it('shows no figure for ends the engine has not measured yet rather than an estimate', async () => {
    const { phone } = demoPhone({ 'section.boundsPreview': new Promise(() => undefined) });
    const root = await mount(phone.wrap(<SectionDetailPage route={route} />));
    await open(root);
    await drag(root, 'end', near(line[20] as [number, number]));
    expect(textOf(root, 'bounds-length')).toBe('–');
    expect(textOf(root, 'bounds-grade')).toBe('–');
    await unmount(root);
  });

  it('asks for no preview of ends too close together to save', async () => {
    const { phone } = demoPhone();
    const root = await mount(phone.wrap(<SectionDetailPage route={route} />));
    await open(root);
    await drag(root, 'end', line[0] as [number, number]);
    await settle();
    expect(phone.callsOf('section.boundsPreview')[0]?.params).toMatchObject({ endIndex: 4 });
    await unmount(root);
  });

  it('sends one trim with the snapped index when the end grip is dragged and saved, and undoes it', async () => {
    const { phone, writes } = demoPhone();
    const root = await mount(phone.wrap(<SectionDetailPage route={route} />));
    await open(root);

    await drag(root, 'end', near(line[20] as [number, number]));
    expect(editorOf(root)?.view.span).toEqual({ start: 0, end: 20 });
    expect(writes).toEqual([]);

    await save(root);
    expect(writes).toEqual([
      [
        'section.editBounds',
        {
          id: 'section-0',
          edit: 'trim',
          activityId: null,
          startIndex: 0,
          endIndex: 20,
          version: null,
        },
      ],
    ]);
    expect(editorOf(root)).toBeNull();
    expect(toasts(root)).toHaveLength(1);

    await act(async () => {
      button(root, 'connectPage.sections.undo').props.onClick({});
    });
    await settle();
    expect(writes[1]).toEqual([
      'section.editBounds',
      {
        id: 'section-0',
        edit: 'revert',
        activityId: null,
        startIndex: null,
        endIndex: null,
        version: 2,
      },
    ]);
    await unmount(root);
  });

  vaultIt('keeps the grips five points apart however far one is dragged', async () => {
    const { phone } = demoPhone();
    const root = await mount(phone.wrap(<SectionDetailPage route={route} />));
    await open(root);
    await drag(root, 'end', line[0] as [number, number]);
    expect(editorOf(root)?.view.span).toEqual({ start: 0, end: 4 });
    await drag(root, 'start', line[line.length - 1] as [number, number]);
    expect(editorOf(root)?.view.span).toEqual({ start: 0, end: 4 });
    await unmount(root);
  });

  vaultIt('steps a grip one vertex with the arrow keys', async () => {
    const { phone } = demoPhone();
    const root = await mount(phone.wrap(<SectionDetailPage route={route} />));
    await open(root);
    await act(async () => {
      editorOf(root)?.onStep('end', -1);
    });
    await act(async () => {
      editorOf(root)?.onStep('start', 1);
    });
    expect(editorOf(root)?.view.span).toEqual({ start: 1, end: line.length - 2 });
    await unmount(root);
  });

  vaultIt('offers no save while the ends are where the line has them', async () => {
    const { phone } = demoPhone();
    const root = await mount(phone.wrap(<SectionDetailPage route={route} />));
    await open(root);
    expect(button(root, 'connectPage.sections.boundsSave').props.disabled).toBe(true);
    await drag(root, 'end', near(line[10] as [number, number]));
    expect(button(root, 'connectPage.sections.boundsSave').props.disabled).toBe(false);
    await unmount(root);
  });

  vaultIt('closes on Escape and on Cancel and sends nothing', async () => {
    const keys: ((event: { key: string; preventDefault: () => void }) => void)[] = [];
    const { phone, writes } = demoPhone();
    const root = await mount(phone.wrap(<SectionDetailPage route={route} />));
    (globalThis as { window: { addEventListener: unknown } }).window.addEventListener = (
      type: string,
      listener: (event: { key: string; preventDefault: () => void }) => void
    ) => {
      if (type === 'keydown') keys.push(listener);
    };
    await open(root);
    expect(keys.length).toBeGreaterThan(0);
    await act(async () => {
      for (const listener of keys) listener({ key: 'Escape', preventDefault: () => undefined });
    });
    expect(editorOf(root)).toBeNull();

    await open(root);
    await act(async () => {
      button(root, 'connectPage.sections.cancel').props.onClick();
    });
    expect(editorOf(root)).toBeNull();
    expect(writes).toEqual([]);
    await unmount(root);
  });

  it("runs the grips along the reference ride's track beyond the ends and saves an expand over its indices", async () => {
    const { phone, writes } = demoPhone();
    const root = await mount(phone.wrap(<SectionDetailPage route={route} />));
    await open(root);
    await act(async () => {
      button(root, 'connectPage.sections.boundsBeyond').props.onClick();
    });
    const editor = editorOf(root);
    expect(editor?.view.path).toEqual(track);
    expect(editor?.view.span).toEqual({ start: 10, end: 39 });
    expect(editor?.view.window.start).toBeLessThan(10);

    await drag(root, 'start', near(track[3] as [number, number]));
    expect(editorOf(root)?.view.span).toEqual({ start: 3, end: 39 });
    await save(root);
    expect(writes).toEqual([
      [
        'section.editBounds',
        {
          id: 'section-0',
          edit: 'expand',
          activityId: extension.activityId,
          startIndex: 3,
          endIndex: 39,
          version: null,
        },
      ],
    ]);
    await unmount(root);
  });

  vaultIt('says the ends can only move along the line when the ride is not stored', async () => {
    const { phone } = demoPhone();
    const failing = fakePhone((method, params) => {
      if (method === 'section.extensionTrack')
        throw new Error('Section has no representative activity');
      const answer = answerAsk(SCRIPT, method, params as Record<string, unknown>);
      if (answer.error !== undefined) throw new Error(answer.error);
      return answer.result;
    });
    void phone;
    const root = await mount(failing.wrap(<SectionDetailPage route={route} />));
    await open(root);
    const notes = root.root.findAll(
      (node) => node.type === 'p' && node.children.includes('connectPage.sections.boundsNoTrack')
    );
    expect(notes).toHaveLength(1);
    await unmount(root);
  });

  it('puts the original line back with Reset bounds and offers an undo', async () => {
    const { phone, writes } = demoPhone();
    const root = await mount(phone.wrap(<SectionDetailPage route={route} />));
    await open(root);
    await act(async () => {
      button(root, 'connectPage.sections.boundsReset').props.onClick();
    });
    await settle();
    expect(writes).toEqual([
      [
        'section.editBounds',
        {
          id: 'section-0',
          edit: 'reset',
          activityId: null,
          startIndex: null,
          endIndex: null,
          version: null,
        },
      ],
    ]);
    expect(editorOf(root)).toBeNull();
    expect(toasts(root)).toHaveLength(1);
    await unmount(root);
  });
});

describe("setting a section's reference from the laps table", () => {
  const lapsAt: Route = { screen: 'section', id: 'section-0', query: [] };

  beforeEach(() => addressIs('#/section/section-0'));

  const lapsTable = (root: ReactTestRenderer) =>
    root.root.findAll((node) => node.type === DataTable && node.props.tableId === 'section-laps')[0]
      .props as {
      bulkActions: {
        key: string;
        when?: (rows: unknown[]) => boolean;
        run: (rows: unknown[]) => void;
      }[];
      rows: { id: string; activityId: string }[];
    };

  it('sets the reference to the ride of the one lap chosen, and undoes it', async () => {
    const { phone, writes } = demoPhone();
    const root = await mount(phone.wrap(<SectionDetailPage route={lapsAt} />));
    const table = lapsTable(root);
    const lap = table.rows[1];
    const action = table.bulkActions.find((entry) => entry.key === 'setReference');
    expect(action?.when?.([lap])).toBe(true);
    expect(action?.when?.([lap, table.rows[0]])).toBe(false);
    await act(async () => {
      action?.run([lap]);
    });
    await settle();
    expect(writes[0]).toEqual([
      'section.editBounds',
      {
        id: 'section-0',
        edit: 'setReference',
        activityId: lap?.activityId,
        startIndex: null,
        endIndex: null,
        version: null,
      },
    ]);
    expect(toasts(root)).toHaveLength(1);
    await act(async () => {
      button(root, 'connectPage.sections.undo').props.onClick({});
    });
    await settle();
    expect(writes[1]?.[1]).toMatchObject({ edit: 'revert', version: 2 });
    await unmount(root);
  });

  it('hands the reference back to detection from the same actions', async () => {
    const { phone, writes } = demoPhone();
    const root = await mount(phone.wrap(<SectionDetailPage route={lapsAt} />));
    await act(async () => {
      lapsTable(root)
        .bulkActions.find((entry) => entry.key === 'resetReference')
        ?.run([]);
    });
    await settle();
    expect(writes[0]?.[1]).toMatchObject({ edit: 'resetReference', id: 'section-0' });
    await unmount(root);
  });
});

describe('merging a section with a neighbour', () => {
  const mergeRoute: Route = {
    screen: 'section',
    id: 'section-0',
    query: [
      ['tab', 'merge'],
      ['candidate', 'section-1'],
    ],
  };

  beforeEach(() => {
    addressIs('#/section/section-0?tab=merge&candidate=section-1');
    (globalThis as { location?: unknown }).location = { hash: '' };
  });
  afterEach(() => delete (globalThis as { location?: unknown }).location);

  it('names the rides the merge leaves out before it is sent, then offers an undo that restores the merged section', async () => {
    const dropped = [{ activityId: 'a-7', name: 'Dawn loop', startDate: 1_700_000_000 }];
    const { phone, writes } = demoPhone({
      'section.mergePreview': { dropped, lapsRemeasured: 5 },
    });
    const root = await mount(phone.wrap(<SectionDetailPage route={mergeRoute} />));
    await act(async () => {
      button(root, 'connectPage.sections.merge').props.onClick({
        stopPropagation: () => undefined,
      });
    });
    await settle();
    expect(writes).toEqual([]);
    const dialog = root.root.findAll((node) => node.props.role === 'dialog')[0];
    const text = JSON.stringify(
      dialog.findAll((node) => typeof node.children[0] === 'string').map((n) => n.children)
    );
    expect(text).toContain('Dawn loop');
    expect(text).toContain('connectPage.sections.mergeKept');
    expect(text).toContain('connectPage.sections.mergeLaps');

    await act(async () => {
      const confirm = dialog.findAll(
        (node) => node.type === 'button' && textContent(node) === 'connectPage.sections.merge'
      )[0];
      confirm?.props.onClick();
    });
    await settle();
    expect(writes).toEqual([
      ['section.merge', { primaryId: 'section-0', secondaryId: 'section-1' }],
    ]);
    expect(toasts(root)).toHaveLength(1);

    await act(async () => {
      button(root, 'connectPage.sections.undo').props.onClick({});
    });
    await settle();
    expect(writes[1]).toEqual(['section.restore', { id: 'section-1' }]);
    await unmount(root);
  });
});

describe('the over-time chart', () => {
  const DAY_SECONDS = 86_400;
  beforeEach(() => addressIs('#/section/section-0'));

  it("draws the engine's time trend band for the direction shown, with no fit of its own", async () => {
    const base = SCRIPT.results['section.performance'] as never as {
      chartData: { points: { activityDate: number }[] };
    };
    const first = Math.min(...base.chartData.points.map((point) => point.activityDate));
    const timeBand = [0, 1, 2, 3, 4].map((day) => ({
      time: first + day * DAY_SECONDS,
      value: 500 + day * 5,
      lower: 480 + day * 5,
      upper: 520 + day * 5,
    }));
    const { phone } = demoPhone({
      'section.performance': {
        ...base,
        trendCurves: {
          forwardSpeed: null,
          forwardTime: timeBand,
          reverseSpeed: null,
          reverseTime: null,
        },
      },
    });
    const root = await mount(
      phone.wrap(<SectionDetailPage route={{ screen: 'section', id: 'section-0', query: [] }} />)
    );

    const curves = root.root.findAll(
      (node) => node.type === 'path' && node.props.className === 'curve-line'
    );
    expect(curves).toHaveLength(1);
    expect(String(curves[0]!.props.d).match(/[ML]/g)).toHaveLength(timeBand.length);
    expect(
      root.root.findAll((node) => node.type === 'line' && node.props.className === 'trend-line')
    ).toHaveLength(0);
    root.unmount();
  });
});

describe('the ahead or behind chart', () => {
  const deltaRoute: Route = { screen: 'section', id: 'section-0', query: [['view', 'delta']] };
  beforeEach(() => {
    addressIs('#/section/section-0?view=delta');
    (globalThis as { location?: unknown }).location = { hash: '' };
  });
  afterEach(() => delete (globalThis as { location?: unknown }).location);

  const plotted = (root: ReactTestRenderer) =>
    root.root
      .findAll((node) => node.type === 'path' && node.props['data-series'] !== undefined)
      .map((node) => String(node.props['data-series']));

  it('plots one line for each selected lap, named by its activity, and links the reference', async () => {
    const { phone } = demoPhone();
    const root = await mount(phone.wrap(<SectionDetailPage route={deltaRoute} />));
    await click(rows(root)[0]!);
    await click(rows(root)[1]!, { ctrlKey: true });
    const chosen = root.root.findByType(SectionMap).props.selected as string[];
    expect(chosen).toHaveLength(2);
    expect(plotted(root)).toEqual(chosen);

    const reference = root.root.findAllByProps({ 'data-testid': 'delta-reference' })[0]!;
    const link = reference.findAll((node) => node.type === 'a')[0]!;
    expect(String(link.props.href)).toMatch(/^#\/activity\/.+/);
    await unmount(root);
  });

  it('plots the latest lap alone with nothing selected, and opens Manage from the reference line', async () => {
    const { phone } = demoPhone();
    const root = await mount(phone.wrap(<SectionDetailPage route={deltaRoute} />));
    expect(plotted(root)).toHaveLength(1);
    await act(async () => {
      button(root, 'connectPage.sections.referenceConfirm').props.onClick({});
    });
    await settle();
    expect(root.root.findAllByProps({ id: 'section-manage' }).length).toBeGreaterThan(0);
    await unmount(root);
  });
});

describe('the section header course exports', () => {
  const sectionRoute: Route = { screen: 'section', id: 'section-0', query: [] };

  beforeEach(() => {
    addressIs('#/section/section-0');
    jest.mocked(saveText).mockClear();
    jest.mocked(saveBytes).mockClear();
  });

  it('saves the GPX the phone answers as text, and the FIT as the bytes it is written in', async () => {
    const { phone } = demoPhone();
    const root = await mount(phone.wrap(<SectionDetailPage route={sectionRoute} />));
    await chooseFromMenu(root, 'connectPage.export.gpxTrack', exportTrigger);
    expect(saveText).toHaveBeenCalledWith('section-0.gpx', 'application/gpx+xml', '<gpx/>');

    await chooseFromMenu(root, 'connectPage.export.fitCourse', exportTrigger);
    expect(saveBytes).toHaveBeenCalledWith(
      'section-0.fit',
      'application/vnd.ant.fit',
      Uint8Array.from([0x46, 0x49, 0x54])
    );
    await unmount(root);
  });

  vaultIt(
    'leaves the section name to the top bar, off the header line, and orders the menu',
    async () => {
      const detail = SCRIPT.results['section.detail'] as { section: object };
      const { phone } = demoPhone({
        'section.detail': {
          ...detail,
          section: { ...detail.section, name: 'Ridge climb', isUserDefined: false },
        },
      });
      const root = await mount(phone.wrap(<SectionDetailPage route={sectionRoute} />));
      const line = nodeText(headerOf(root).findAll((node) => node.type === 'p')[0]!);
      expect(line).not.toContain('Ridge climb');
      await act(async () => menuTrigger(root).props.onClick());
      const ids = hosts(root, 'button')
        .filter((node) => node.props.role === 'menuitem')
        .map((node) => nodeText(node));
      expect(ids).toEqual(['connectPage.activity.manage', 'connectPage.sections.merge']);
      await unmount(root);
    }
  );

  vaultIt('keeps no export item in the More menu', async () => {
    const { phone } = demoPhone();
    const root = await mount(phone.wrap(<SectionDetailPage route={sectionRoute} />));
    await act(async () => menuTrigger(root).props.onClick());
    const items = hosts(root, 'button')
      .filter((node) => node.props.role === 'menuitem')
      .map((node) => nodeText(node));
    expect(items).toContain('connectPage.activity.manage');
    expect(items.filter((label) => label.includes('export'))).toEqual([]);
    await unmount(root);
  });

  vaultIt(
    'leaves both exports out, with a hint to update the phone, where the phone does not list them',
    async () => {
      const { phone } = demoPhone({}, false, WITHOUT_SECTION_COURSES);
      const root = await mount(phone.wrap(<SectionDetailPage route={sectionRoute} />));
      expect(
        headerOf(root)
          .findAll((n) => n.props['aria-haspopup'] === 'menu' && n.type === 'button')
          .map(nodeText)
      ).not.toContain('connectPage.exportMenu.label');
      await act(async () => menuTrigger(root).props.onClick());
      const labels = root.root
        .findAll((node) => node.type === 'button')
        .map((node) => textContent(node as ReactTestInstance));
      expect(labels).not.toContain('connectPage.export.gpxTrack');
      expect(labels).not.toContain('connectPage.export.fitCourse');
      expect(
        root.root.findAll((node) => node.children.includes('connectPage.routes.exportNeedsUpdate'))
      ).not.toHaveLength(0);
      expect(phone.callsOf('export.sectionGpx')).toHaveLength(0);
      await unmount(root);
    }
  );
});

describe('the section effort overlay', () => {
  type Press = {
    key: string;
    ctrlKey: boolean;
    metaKey: boolean;
    altKey: boolean;
    defaultPrevented: boolean;
    target: null;
    preventDefault: () => void;
  };
  let heard: ((event: Press) => void)[] = [];
  beforeEach(() => {
    addressIs('#/section/section-0');
    heard = [];
    (globalThis as { document?: unknown }).document = {
      activeElement: null,
      addEventListener: (type: string, listener: (event: Press) => void) => {
        if (type === 'keydown') heard.push(listener);
      },
      removeEventListener: (_type: string, listener: (event: Press) => void) => {
        heard = heard.filter((held) => held !== listener);
      },
    };
  });

  const press = async (key: string) => {
    await act(async () => {
      for (const listener of [...heard]) {
        listener({
          key,
          ctrlKey: false,
          metaKey: false,
          altKey: false,
          defaultPrevented: false,
          target: null,
          preventDefault: () => undefined,
        });
      }
    });
    await settle();
  };

  /** The page again at the address the last key or click moved to, as the router would draw it. */
  const follow = async (root: ReactTestRenderer, phone: ReturnType<typeof demoPhone>['phone']) => {
    const hash = String((globalThis as { location?: { hash?: string } }).location?.hash ?? '');
    await act(async () => {
      root.update(
        withKit(
          <ToastProvider dismissLabel="dismiss">
            {phone.wrap(<SectionDetailPage route={parse(hash)} />)}
          </ToastProvider>
        )
      );
    });
    await settle();
  };

  const lapsOf = (row: ReactTestInstance) => String(row.props['data-row']);

  const performance = () =>
    (SCRIPT.byActivity?.['section.performance']?.['section-0'] ??
      SCRIPT.results['section.performance']) as never as {
      lapRecords: { activityId: string; laps: { id: string; startIndex: number }[] }[];
    };

  const lapAsk = (lapId: string) => {
    for (const record of performance().lapRecords) {
      const lap = record.laps.find((entry) => entry.id === lapId);
      if (lap) return { activityId: record.activityId, startIndex: lap.startIndex };
    }
    throw new Error(`no lap ${lapId}`);
  };

  it('asks section.series once, with the three chosen laps, when the overlay key is pressed', async () => {
    const { phone } = demoPhone();
    const root = await mount(phone.wrap(<SectionDetailPage route={lapsRoute} />));
    await click(rows(root)[0]!);
    await click(rows(root)[2]!, { shiftKey: true });
    const chosen = rows(root).slice(0, 3).map(lapsOf);
    expect(phone.callsOf('section.series')).toHaveLength(0);

    await press('o');
    await follow(root, phone);

    const asks = phone.callsOf('section.series');
    expect(asks).toHaveLength(1);
    const params = asks[0]!.params as { id: string; laps: unknown[]; series: string[] };
    expect(params.id).toBe('section-0');
    expect(params.laps).toEqual(chosen.map(lapAsk));
    expect(params.series).toEqual(['speed', 'heartRate', 'power', 'cadence', 'timeGap']);

    await press('2');
    await follow(root, phone);
    expect(phone.callsOf('section.series')).toHaveLength(1);
    const lines = root.root.findAll(
      (node) => node.type === 'path' && node.props['data-series'] !== undefined
    );
    expect(lines).toHaveLength(3);

    await press('5');
    await follow(root, phone);
    expect(phone.callsOf('section.series')).toHaveLength(1);
    expect(
      root.root.findAll((node) => node.type === 'path' && node.props['data-series'] !== undefined)
    ).toHaveLength(3);
    await unmount(root);
  });

  it('asks for the first ten laps when eleven are chosen, never for eleven', async () => {
    const { phone } = demoPhone();
    const root = await mount(phone.wrap(<SectionDetailPage route={lapsRoute} />));
    await click(rows(root)[0]!);
    await click(rows(root)[10]!, { shiftKey: true });
    await press('o');
    await follow(root, phone);

    const asks = phone.callsOf('section.series');
    expect(asks.length).toBeGreaterThan(0);
    for (const ask of asks) expect((ask.params as { laps: unknown[] }).laps).toHaveLength(10);
    await unmount(root);
  });

  vaultIt('names a lap the read could not project under the chart, with its reason', async () => {
    const { phone } = demoPhone({
      'section.series': (params: { laps: { activityId: string; startIndex: number }[] }) => {
        const [first, ...rest] = params.laps;
        return {
          gridStepM: 10,
          lengthM: 30,
          profile: null,
          laps: rest.map((lap) => ({
            ...lap,
            direction: 'same',
            speed: singles([5, 6, 7]),
            heartRate: null,
            power: null,
            cadence: null,
            timeGap: null,
          })),
          missing: first ? [{ ...first, reason: 'noTimeStream' }] : [],
        };
      },
    });
    const root = await mount(phone.wrap(<SectionDetailPage route={lapsRoute} />));
    await click(rows(root)[0]!);
    await click(rows(root)[1]!, { shiftKey: true });
    await press('o');
    await follow(root, phone);

    const missing = root.root.findAll((node) => node.props['data-testid'] === 'overlay-missing');
    expect(missing).toHaveLength(1);
    expect(textContent(missing[0]!)).toContain('connectPage.overlay.reason.noTimeStream');
    expect(
      root.root.findAll((node) => node.type === 'path' && node.props['data-series'] !== undefined)
    ).toHaveLength(1);
    await unmount(root);
  });

  vaultIt(
    'keeps the three views and no overlay key where the phone does not list the read',
    async () => {
      const { phone } = demoPhone({}, false, {
        includes: (method: string) => method !== 'section.series',
      } as unknown as readonly string[]);
      const root = await mount(phone.wrap(<SectionDetailPage route={lapsRoute} />));
      const views = root.root.findAll(
        (node) => node.props.id === 'section-views' && Array.isArray(node.props.options)
      )[0]!;
      expect((views.props.options as { value: string }[]).map((option) => option.value)).toEqual([
        'time',
        'spread',
        'delta',
      ]);
      await click(rows(root)[0]!);
      await press('o');
      await follow(root, phone);
      expect(phone.callsOf('section.series')).toHaveLength(0);
      await unmount(root);
    }
  );

  vaultIt('keeps Compare activities in the bulk bar beside the overlay', async () => {
    const { phone } = demoPhone();
    const root = await mount(phone.wrap(<SectionDetailPage route={lapsRoute} />));
    await click(rows(root)[0]!);
    await click(rows(root)[1]!, { shiftKey: true });
    expect(buttons(root, 'connectPage.overlay.show').length).toBe(1);
    expect(
      root.root.findAll(
        (node) =>
          (node.type === 'a' || node.type === 'button') &&
          nodeText(node) === 'connectPage.overlay.compareActivities'
      ).length
    ).toBe(1);
    await unmount(root);
  });
});

describe('merging and retiring sections chosen in the list', () => {
  const listRoute: Route = { screen: 'sections', id: null, query: [] };

  beforeEach(() => addressIs('#/sections'));

  async function choose(root: ReactTestRenderer, count: number) {
    const ids = rows(root)
      .slice(0, count)
      .map((row) => String(row.props['data-row']));
    for (let at = 0; at < count; at += 1) {
      const box = rows(root)[at].find((node) => node.props['data-row-box'] !== undefined);
      await act(async () => {
        box.props.onChange({});
      });
    }
    return ids;
  }

  const asked = (calls: [string, unknown][], method: string) =>
    calls.filter(([name]) => name === method);

  it('asks for the preview of the pair once and merges into the first chosen', async () => {
    const calls: [string, unknown][] = [];
    const { phone, writes } = demoPhone({
      'section.mergePreview': (params: unknown) => {
        calls.push(['section.mergePreview', params]);
        return { dropped: [], lapsRemeasured: 2 };
      },
    });
    const root = await mount(phone.wrap(<SectionsPage route={listRoute} />));
    const [first, second] = await choose(root, 2);
    await act(async () => {
      button(root, 'connectPage.sections.merge').props.onClick({});
    });
    await settle();
    expect(calls).toEqual([['section.mergePreview', { primaryId: first, secondaryId: second }]]);
    expect(writes).toEqual([]);

    await act(async () => {
      const dialog = root.root.findAll((node) => node.props.role === 'dialog')[0];
      dialog
        .findAll(
          (node) => node.type === 'button' && textContent(node) === 'connectPage.sections.merge'
        )[0]
        ?.props.onClick();
    });
    await settle();
    expect(asked(writes, 'section.merge')).toEqual([
      ['section.merge', { primaryId: first, secondaryId: second }],
    ]);
  });

  it('keeps the other section when asked, and previews that pair', async () => {
    const calls: unknown[] = [];
    const { phone, writes } = demoPhone({
      'section.mergePreview': (params: unknown) => {
        calls.push(params);
        return { dropped: [], lapsRemeasured: 0 };
      },
    });
    const root = await mount(phone.wrap(<SectionsPage route={listRoute} />));
    const [first, second] = await choose(root, 2);
    await act(async () => {
      button(root, 'connectPage.sections.merge').props.onClick({});
    });
    await settle();
    await act(async () => {
      button(root, 'connectPage.sections.mergeKeepOther').props.onClick({});
    });
    await settle();
    expect(calls[1]).toEqual({ primaryId: second, secondaryId: first });
    await act(async () => {
      const dialog = root.root.findAll((node) => node.props.role === 'dialog')[0];
      dialog
        .findAll(
          (node) => node.type === 'button' && textContent(node) === 'connectPage.sections.merge'
        )[0]
        ?.props.onClick();
    });
    await settle();
    expect(asked(writes, 'section.merge')).toEqual([
      ['section.merge', { primaryId: second, secondaryId: first }],
    ]);
  });

  it('shows the refusal of a pair that cannot merge and sends no merge', async () => {
    const { phone, writes } = demoPhone({
      'section.mergePreview': () => {
        throw new Error('These sections share no ground');
      },
    });
    const root = await mount(phone.wrap(<SectionsPage route={listRoute} />));
    await choose(root, 2);
    await act(async () => {
      button(root, 'connectPage.sections.merge').props.onClick({});
    });
    await settle();
    const dialog = root.root.findAll((node) => node.props.role === 'dialog')[0];
    expect(textContent(dialog)).toContain('These sections share no ground');
    expect(
      dialog.findAll(
        (node) => node.type === 'button' && textContent(node) === 'connectPage.sections.merge'
      )
    ).toHaveLength(0);
    expect(asked(writes, 'section.merge')).toEqual([]);
  });

  it('retires three chosen sections in one batch and the toast undo restores all three', async () => {
    const { phone, writes } = demoPhone();
    const root = await mount(phone.wrap(<SectionsPage route={listRoute} />));
    const ids = await choose(root, 3);
    await act(async () => {
      button(root, 'connectPage.sections.retireSelected').props.onClick({});
    });
    await settle();
    expect(writes).toEqual(ids.map((id) => ['section.delete', { id }]));
    expect(toasts(root)).toHaveLength(1);

    writes.length = 0;
    await act(async () => {
      button(root, 'connectPage.sections.undo').props.onClick({});
    });
    await settle();
    expect(writes).toEqual(ids.map((id) => ['section.restore', { id }]));
  });
  it('names the sections left when a retire stops part way, and its undo restores only the retired', async () => {
    const writes: [string, unknown][] = [];
    let deletes = 0;
    const phone = fakePhone((method, params) => {
      if (method === 'section.delete') {
        deletes += 1;
        if (deletes === 2) throw new Error('This section is in use');
        writes.push([method, params]);
        return { ok: true };
      }
      if (method === 'section.restore') {
        writes.push([method, params]);
        return { ok: true };
      }
      const answer = answerAsk(SCRIPT, method, params as Record<string, unknown>);
      if (answer.error !== undefined) throw new Error(answer.error);
      return answer.result;
    });
    const root = await mount(phone.wrap(<SectionsPage route={listRoute} />));
    const ids = await choose(root, 3);
    await act(async () => {
      button(root, 'connectPage.sections.retireSelected').props.onClick({});
    });
    await settle();
    expect(textContent(toasts(root)[0]!)).toContain('connectPage.sections.retireLeft');
    writes.length = 0;
    await act(async () => {
      button(root, 'connectPage.sections.undo').props.onClick({});
    });
    await settle();
    expect(writes).toEqual([['section.restore', { id: ids[0] }]]);
  });
});

describe('the names view of the sections page', () => {
  const namesRoute: Route = { screen: 'sections', id: null, query: [['view', 'names']] };
  const sectionsRoute: Route = { screen: 'sections', id: null, query: [] };
  beforeEach(() => addressIs('#/sections'));

  const nameRow = (root: ReactTestRenderer, id: string) =>
    root.root.findAll((node) => node.type === 'tr' && node.props['data-row'] === id)[0]!;
  const rowButton = (row: ReactTestInstance, label: string) =>
    row.findAll((node) => node.type === 'button' && nodeText(node) === label)[0]!;
  const dialogButton = (root: ReactTestRenderer, label: string) => {
    const dialog = root.root.findAll((node) => node.props.role === 'dialog')[0];
    if (!dialog) throw new Error('no dialog is open');
    const found = dialog.findAll((node) => node.type === 'button' && nodeText(node) === label)[0];
    if (!found) throw new Error(`no dialog button ${label}`);
    return found;
  };

  it('lists each name with the section now showing it as a link, and says so for a dormant name', async () => {
    const { phone } = demoPhone();
    const root = await mount(phone.wrap(<SectionsPage route={namesRoute} />));
    const shown = nameRow(root, 'ni-demo-1');
    const dormant = nameRow(root, 'ni-demo-2');
    expect(
      root.root.findAll((node) => node.type === 'tr' && node.props['data-row'] !== undefined)
    ).toHaveLength(2);
    expect(
      shown.findAll((node) => node.type === 'a' && node.props.href === '#/section/section-0')
    ).toHaveLength(1);
    expect(dormant.findAll((node) => node.type === 'a')).toHaveLength(0);
    expect(nodeText(dormant)).toContain('connectPage.sections.nameDormant');
    await unmount(root);
  });

  it('asks before removing a name and sends one removeName with its id, then drops the row once the names read returns', async () => {
    const writes: [string, unknown][] = [];
    let removed = false;
    const phone = fakePhone((method, params) => {
      if (method === 'section.removeName') {
        writes.push([method, params]);
        removed = true;
        return { ok: true };
      }
      if (method === 'sections.names' && removed) {
        const answer = SCRIPT.results['sections.names'] as { names: unknown[] };
        return { names: answer.names.slice(1) };
      }
      const answer = answerAsk(SCRIPT, method, params as Record<string, unknown>);
      if (answer.error !== undefined) throw new Error(answer.error);
      return answer.result;
    });
    const root = await mount(phone.wrap(<SectionsPage route={namesRoute} />));
    await act(async () => {
      rowButton(nameRow(root, 'ni-demo-1'), 'connectPage.sections.removeName').props.onClick({});
    });
    await settle();
    expect(writes).toEqual([]);
    expect(root.root.findAll((node) => node.props.role === 'dialog')).not.toHaveLength(0);

    await act(async () => {
      dialogButton(root, 'connectPage.sections.removeName').props.onClick({});
    });
    await settle();
    expect(writes).toEqual([['section.removeName', { intentId: 'ni-demo-1' }]]);
    expect(
      root.root.findAll((node) => node.type === 'tr' && node.props['data-row'] === 'ni-demo-1')
    ).toHaveLength(0);
    expect(nameRow(root, 'ni-demo-2')).toBeDefined();
    await unmount(root);
  });

  it('sends nothing when the removal is cancelled', async () => {
    const { phone, writes } = demoPhone();
    const root = await mount(phone.wrap(<SectionsPage route={namesRoute} />));
    await act(async () => {
      rowButton(nameRow(root, 'ni-demo-1'), 'connectPage.sections.removeName').props.onClick({});
    });
    await settle();
    await act(async () => {
      button(root, 'connectPage.sections.cancel').props.onClick({});
    });
    await settle();
    expect(writes).toEqual([]);
    expect(nameRow(root, 'ni-demo-1')).toBeDefined();
    await unmount(root);
  });

  it('offers no Names view on a phone that does not list sections.names', async () => {
    const withoutNames = {
      includes: (method: string) => method !== 'sections.names',
    } as unknown as readonly string[];
    const phone = fakePhone((method, params) => {
      const answer = answerAsk(SCRIPT, method, params as Record<string, unknown>);
      if (answer.error !== undefined) throw new Error(answer.error);
      return answer.result;
    }, withoutNames);
    const root = await mount(phone.wrap(<SectionsPage route={sectionsRoute} />));
    const options = root.root.findAll(
      (node) => node.props.role === 'radio' && nodeText(node) === 'connectPage.sections.names'
    );
    expect(options).toHaveLength(0);
    expect(phone.callsOf('sections.names')).toHaveLength(0);
    await unmount(root);
  });

  it('keeps only the view switch in its header: no filter, sort, show menu or New section, which act on the sections list', async () => {
    const { phone } = demoPhone();
    const root = await mount(phone.wrap(<SectionsPage route={namesRoute} />));
    const radios = root.root.findAll(
      (node) => node.props.role === 'radio' && nodeText(node) === 'connectPage.sections.names'
    );
    expect(radios).toHaveLength(1);
    const labelled = (label: string) =>
      root.root.findAll((node) => node.props.label === label).length;
    expect(labelled('connectPage.filter.sections')).toBe(0);
    expect(labelled('connectPage.routes.sort')).toBe(0);
    expect(labelled('connectPage.routes.show')).toBe(0);
    expect(buttons(root, 'connectPage.sections.newSection')).toHaveLength(0);
    await unmount(root);
  });
});
