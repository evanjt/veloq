/**
 * Scenario: the activities page, the map's selection panel and the section list show one preview
 * for an activity, a route or a section, read from the phone in one call.
 *
 * Expected behaviour: the preview shows the figures, the elevation profile and the matched sections
 * (an activity), the best time and trend (a route or a section) without a second click; Enter on
 * it opens the page; the feed shows its newest activity's preview before any row is picked.
 */

import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import { FeedPage } from '../../../web/connect/pages/Feed';
import { Preview, type PreviewKind } from '../../../web/connect/ObjectPreview';
import { WriteToasts } from '../../../web/connect/shell/WriteToasts';
import { parse } from '../../../web/connect/router';
import type { Session, Snapshot } from '../../../web/connect/session';
import { fakePhone } from '../__shared__/connectPhone';
import { clearToasts } from '../__shared__/connectNotificationsStandIn';

jest.mock('@mantine/notifications', () => ({
  ...jest.requireActual('@mantine/notifications'),
  ...require('../__shared__/connectNotificationsStandIn'),
}));
jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({
    t: (key: string, options?: { name?: string }) =>
      options?.name === undefined ? key : `${key}|${options.name}`,
    i18n: { language: 'en-GB' },
  }),
}));

const ACTIVITY = {
  id: 'act-1',
  name: 'Lake loop',
  sportType: 'Ride',
  date: 1_700_000_000,
  distanceMeters: 42_100,
  movingTimeSecs: 5_400,
  elevationGainM: 640,
  avgHr: 141,
  avgPower: 188,
  trainingLoad: 72,
  track: '',
  profile: [400, 410, 450, 520, 480, 430],
  sections: [
    {
      id: 'sec-1',
      name: 'Mill climb',
      direction: 'same',
      distanceMeters: 1800,
      lapTimeSecs: 412,
      isRecord: true,
    },
  ],
  route: { id: 'rte-1', name: 'Lake circuit', rank: 2, attempts: 9, excluded: false },
};

const BEST = { activityId: 'act-1', activityName: 'Lake loop', date: 1_690_000_000, timeSecs: 395 };
const DIRECTION = { count: 7, avgTimeSecs: 430, trendStartSecs: 440, trendEndSecs: 421 };
const TREND = { windowDays: 36_500, forward: DIRECTION, reverse: null };

const SECTION = {
  id: 'sec-1',
  name: 'Mill climb',
  sportType: 'Ride',
  distanceMeters: 1800,
  elevationGainM: 120,
  traversalCount: 7,
  best: { forward: { ...BEST, isRecord: true }, reverse: null },
  recent: [],
  trend: TREND,
};

const ROUTE = {
  id: 'rte-1',
  name: 'Lake circuit',
  sportType: 'Ride',
  distanceMeters: 42_000,
  attempts: 9,
  best: { forward: { ...BEST, isRecord: false }, reverse: null },
  recent: [],
  trend: TREND,
};

const FEED = {
  cards: [
    { id: 'act-1', name: 'Lake loop', sportType: 'Ride', startDateLocal: '2026-11-01T08:00:00' },
    { id: 'act-0', name: 'Older loop', sportType: 'Ride', startDateLocal: '2026-10-01T08:00:00' },
  ],
  previews: [],
  hasMore: false,
  familyCounts: [],
};

function answer(method: string) {
  switch (method) {
    case 'activity.preview':
      return ACTIVITY;
    case 'section.standing':
      return SECTION;
    case 'route.standing':
      return ROUTE;
    case 'feed.page':
      return FEED;
    default:
      return undefined;
  }
}

const hashes: string[] = [];

beforeEach(() => {
  hashes.length = 0;
  clearToasts();
  const location = {
    set hash(value: string) {
      hashes.push(value);
    },
    get hash() {
      return '#/activities';
    },
    assign: () => undefined,
  };
  (globalThis as { location?: unknown }).location = location;
  (globalThis as { window?: unknown }).window = {
    innerWidth: 1280,
    location,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  };
  (globalThis as { document?: unknown }).document = {
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  };
});
afterEach(() => {
  delete (globalThis as { window?: unknown }).window;
  delete (globalThis as { document?: unknown }).document;
  delete (globalThis as { location?: unknown }).location;
});

async function settle() {
  for (let at = 0; at < 4; at += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

async function mountPreview(kind: PreviewKind, id: string) {
  const stand = fakePhone(answer);
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(stand.wrap(<Preview kind={kind} id={id} />));
  });
  await settle();
  return { root, stand };
}

const textOf = (node: ReactTestInstance | string): string =>
  typeof node === 'string' ? node : node.children.map(textOf).join('');

const hostsWhere = (root: ReactTestInstance, test: (node: ReactTestInstance) => boolean) =>
  root.findAll((node) => typeof node.type === 'string' && test(node));

describe('the preview of an activity', () => {
  it('shows figures, profile, sections and route from one read', async () => {
    const { root, stand } = await mountPreview('activity', 'act-1');
    expect(stand.callsOf('activity.preview')).toEqual([
      { method: 'activity.preview', params: { id: 'act-1' } },
    ]);
    const text = textOf(root.root);
    expect(text).toContain('Lake loop');
    expect(text).toContain('42.1');
    expect(text).toContain('Mill climb');
    expect(text).toContain('Lake circuit');
    expect(
      hostsWhere(root.root, (node) => node.props['aria-label'] === 'connectPage.preview.profile')
        .length
    ).toBe(1);
    expect(
      hostsWhere(root.root, (node) => node.props.href === '#/activity/act-1').length
    ).toBeGreaterThan(0);
    root.unmount();
  });

  it('opens the activity page on Enter', async () => {
    const { root } = await mountPreview('activity', 'act-1');
    const [pane] = hostsWhere(root.root, (node) => typeof node.props.onKeyDown === 'function');
    act(() => pane!.props.onKeyDown({ key: 'Enter', preventDefault: () => undefined }));
    expect(hashes).toEqual(['#/activity/act-1']);
    root.unmount();
  });

  vaultIt('draws no profile for an activity that has none', async () => {
    const stand = fakePhone((method) =>
      method === 'activity.preview'
        ? { ...ACTIVITY, profile: [], sections: [], route: null }
        : undefined
    );
    let root!: ReactTestRenderer;
    await act(async () => {
      root = create(stand.wrap(<Preview kind="activity" id="act-1" />));
    });
    await settle();
    expect(
      hostsWhere(root.root, (node) => node.props['aria-label'] === 'connectPage.preview.profile')
    ).toEqual([]);
    root.unmount();
  });

  it('shows a failed read with a retry when the read fails', async () => {
    const stand = fakePhone(() => {
      throw new Error('the phone could not read this');
    });
    let root!: ReactTestRenderer;
    await act(async () => {
      root = create(stand.wrap(<Preview kind="activity" id="act-1" />));
    });
    await settle();
    expect(
      hostsWhere(root.root, (node) => node.props['data-read-error'] === 'failed').length
    ).toBeGreaterThan(0);
    root.unmount();
  });
});

const ATTEMPTS = [
  {
    activityId: 'act-3',
    activityName: 'Third',
    date: 1_700_300_000,
    timeSecs: 421,
    speed: 4.3,
    direction: 'same',
  },
  {
    activityId: 'act-2',
    activityName: 'Second',
    date: 1_700_200_000,
    timeSecs: 430,
    speed: 4.2,
    direction: 'same',
  },
  {
    activityId: 'act-1',
    activityName: 'First',
    date: 1_700_100_000,
    timeSecs: 440,
    speed: 4.1,
    direction: 'same',
  },
];
const ATTEMPTS_CHART = 'connectPage.preview.attemptsChart';

describe('the attempts chart of a section and a route', () => {
  const chartsOf = (root: ReactTestRenderer) =>
    hostsWhere(root.root, (node) => node.props['aria-label'] === ATTEMPTS_CHART);

  async function mountWith(kind: PreviewKind, id: string, standing: object, compact = false) {
    const stand = fakePhone((method) =>
      method === 'section.standing' || method === 'route.standing' ? standing : undefined
    );
    let root!: ReactTestRenderer;
    await act(async () => {
      root = create(stand.wrap(<Preview kind={kind} id={id} compact={compact} />));
    });
    await settle();
    return root;
  }

  it('draws the recent attempts of a section as one line, oldest first', async () => {
    const root = await mountWith('section', 'sec-1', { ...SECTION, recent: ATTEMPTS });
    expect(chartsOf(root)).toHaveLength(1);
    const [line] = hostsWhere(root.root, (node) => node.type === 'polyline');
    const ys = String(line!.props.points)
      .split(' ')
      .map((point) => Number(point.split(',')[1]));
    expect(ys).toHaveLength(3);
    expect(ys[0]).toBeLessThan(ys[2]!);
    root.unmount();
  });

  vaultIt('draws the same chart for a route', async () => {
    const root = await mountWith('route', 'rte-1', { ...ROUTE, recent: ATTEMPTS });
    expect(chartsOf(root)).toHaveLength(1);
    root.unmount();
  });

  vaultIt.each([[[]], [ATTEMPTS.slice(0, 1)]])('draws none for %j attempts', async (recent) => {
    const root = await mountWith('section', 'sec-1', { ...SECTION, recent });
    expect(chartsOf(root)).toEqual([]);
    root.unmount();
  });

  vaultIt('draws none on the compact hover card', async () => {
    const root = await mountWith('section', 'sec-1', { ...SECTION, recent: ATTEMPTS }, true);
    expect(chartsOf(root)).toEqual([]);
    root.unmount();
  });
});

describe('the preview of a section and a route', () => {
  vaultIt('shows a section standing without a list row', async () => {
    const { root, stand } = await mountPreview('section', 'sec-1');
    expect(stand.callsOf('section.standing')).toHaveLength(1);
    expect(stand.callsOf('section.standing')[0]!.params).toMatchObject({ id: 'sec-1' });
    const text = textOf(root.root);
    expect(text).toContain('Mill climb');
    expect(text).toContain('6:35');
    expect(text).toContain('connectPage.preview.trend');
    expect(
      hostsWhere(root.root, (node) => node.props.href === '#/section/sec-1').length
    ).toBeGreaterThan(0);
    root.unmount();
  });

  it('shows a route standing and opens the route page on Enter', async () => {
    const { root, stand } = await mountPreview('route', 'rte-1');
    expect(stand.callsOf('route.standing')).toHaveLength(1);
    expect(textOf(root.root)).toContain('Lake circuit');
    const [pane] = hostsWhere(root.root, (node) => typeof node.props.onKeyDown === 'function');
    act(() => pane!.props.onKeyDown({ key: 'Enter', preventDefault: () => undefined }));
    expect(hashes).toEqual(['#/route/rte-1']);
    root.unmount();
  });
});

describe('the activities page', () => {
  it('previews the newest activity before any row is picked', async () => {
    const stand = fakePhone(answer);
    let root!: ReactTestRenderer;
    await act(async () => {
      root = create(
        stand.wrap(
          <FeedPage
            route={parse('#/activities')}
            session={{} as Session}
            snapshot={{ libraryChanges: 0 } as Snapshot}
          />
        )
      );
    });
    await settle();
    expect(stand.callsOf('activity.preview').map((call) => call.params)).toEqual([{ id: 'act-1' }]);
    const pane = hostsWhere(root.root, (node) => node.props.id === 'detail-pane')[0]!;
    expect(textOf(pane)).toContain('Mill climb');
    expect(textOf(pane)).not.toContain('connectPage.library.pick');
    root.unmount();
  });
});

const OPEN_MENU_ITEM = (root: ReactTestRenderer, label: string) =>
  hostsWhere(
    root.root,
    (node) => node.props.role === 'menuitem' && textOf(node).startsWith(label)
  )[0];

async function openMore(root: ReactTestRenderer) {
  const trigger = hostsWhere(
    root.root,
    (node) => node.type === 'button' && textOf(node) === 'connectPage.preview.moreActions'
  )[0]!;
  await act(async () => {
    trigger.props.onClick();
  });
}

async function mountWithToasts(
  handler: (method: string, params: object) => unknown,
  kind: PreviewKind,
  id: string
) {
  const stand = fakePhone(handler);
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(
      stand.wrap(
        <WriteToasts>
          <Preview kind={kind} id={id} />
        </WriteToasts>
      )
    );
  });
  await settle();
  return { root, stand };
}

const toastText = (root: ReactTestRenderer) =>
  hostsWhere(root.root, (node) => node.props['data-kit'] === 'toast')
    .map((node) => textOf(node))
    .join('|');

describe('the actions of a preview', () => {
  vaultIt(
    'leads with Open as the primary link and keeps Exclude inside the More menu',
    async () => {
      const { root } = await mountWithToasts(answer, 'activity', 'act-1');
      const open = hostsWhere(root.root, (node) => node.props.href === '#/activity/act-1')[0]!;
      expect(open.type).toBe('a');
      expect(open.props['data-variant']).toBe('primary');
      const topLevel = hostsWhere(
        root.root,
        (node) => node.type === 'button' && textOf(node).includes('connectPage.preview.excludeFrom')
      );
      expect(topLevel).toEqual([]);
      await openMore(root);
      expect(OPEN_MENU_ITEM(root, 'connectPage.preview.excludeFrom|Lake circuit')).toBeDefined();
      root.unmount();
    }
  );

  it('offers Include once the preview read reports the activity left out', async () => {
    let excluded = false;
    const { root, stand } = await mountWithToasts(
      (method) => {
        if (method === 'activity.preview') {
          return { ...ACTIVITY, route: { ...ACTIVITY.route, excluded } };
        }
        if (method === 'route.excludeActivity') {
          excluded = true;
          return { ok: true };
        }
        return undefined;
      },
      'activity',
      'act-1'
    );
    await openMore(root);
    await act(async () => {
      OPEN_MENU_ITEM(root, 'connectPage.preview.excludeFrom')!.props.onClick();
    });
    await settle();
    expect(stand.callsOf('route.excludeActivity')).toEqual([
      { method: 'route.excludeActivity', params: { id: 'rte-1', activityId: 'act-1' } },
    ]);
    expect(toastText(root)).toContain('connectPage.undo.excluded');
    await openMore(root);
    expect(OPEN_MENU_ITEM(root, 'connectPage.preview.includeIn|Lake circuit')).toBeDefined();
    expect(OPEN_MENU_ITEM(root, 'connectPage.preview.excludeFrom')).toBeUndefined();
    root.unmount();
  });

  it('renames a section with the notice and undo the section page gives', async () => {
    const { root, stand } = await mountWithToasts(
      (method) =>
        method === 'section.standing'
          ? SECTION
          : method === 'section.rename'
            ? { ok: true }
            : undefined,
      'section',
      'sec-1'
    );
    await openMore(root);
    await act(async () => {
      OPEN_MENU_ITEM(root, 'connectPage.preview.rename')!.props.onClick();
    });
    const form = hostsWhere(root.root, (node) => node.props.className === 'preview-rename')[0]!;
    const input = hostsWhere(root.root, (node) => node.type === 'input')[0]!;
    await act(async () => {
      input.props.onChange({
        currentTarget: { value: 'Mill rise' },
        target: { value: 'Mill rise' },
      });
    });
    await act(async () => {
      form.props.onSubmit({ preventDefault: () => undefined });
    });
    await settle();
    expect(stand.callsOf('section.rename')).toEqual([
      { method: 'section.rename', params: { id: 'sec-1', name: 'Mill rise' } },
    ]);
    const shown = toastText(root);
    expect(shown).toContain('connectPage.undo.renamed');
    expect(shown).not.toContain('connectPage.settings.toast.saved');
    root.unmount();
  });
});
