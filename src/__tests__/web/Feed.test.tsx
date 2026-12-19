import { act, create, type ReactTestRenderer, type ReactTestInstance } from 'react-test-renderer';
import { FEED_PAGE_SIZE } from '../../../web/connect/feedReads';
import { FeedPage } from '../../../web/connect/pages/Feed';
import { parse } from '../../../web/connect/router';
import type { Session, Snapshot } from '../../../web/connect/session';
import { fakePhone } from '../__shared__/connectPhone';
import { card, encodeTrack, newestFirst } from '../__shared__/connectDemoBase';
import { pageGround, pagePalette } from '../../../web/connect/map/style';
import { contrastRatio } from '../__shared__/contrast';
import { demoResults } from '../__shared__/connectDemoLibrary';
import { Preview, type PreviewKind } from '../../../web/connect/ObjectPreview';
import { WriteToasts } from '../../../web/connect/shell/WriteToasts';
import { clearToasts } from '../__shared__/connectNotificationsStandIn';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';
import { useEffect, useState } from 'react';
import { listPageActions } from '../../../web/connect/paletteActions';
import { listShortcuts } from '../../../web/connect/shortcuts';
import { inertNode } from '../__shared__/connectKit';

jest.mock('react-i18next', () =>
  require('../__shared__/moduleVariants').variants('react-i18next', [
    () => ({
      ...jest.requireActual('react-i18next'),
      useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en-GB' } }),
    }),
    () => ({
      ...jest.requireActual('react-i18next'),
      useTranslation: () => ({
        t: (key: string, options?: Record<string, unknown>) =>
          options && 'count' in options ? `${key}:${String(options.count)}` : key,
        i18n: { language: 'en-GB' },
      }),
    }),
    () => ({
      ...jest.requireActual('react-i18next'),
      useTranslation: () => ({
        t: (key: string, options?: { name?: string }) =>
          options?.name === undefined ? key : `${key}|${options.name}`,
        i18n: { language: 'en-GB' },
      }),
    }),
    () => ({
      ...jest.requireActual('react-i18next'),
      useTranslation: () => ({
        t: (key: string, options?: Record<string, unknown>) =>
          options && 'done' in options && 'total' in options
            ? `${key}:${String(options.done)}/${String(options.total)}`
            : options && 'action' in options
              ? `${key}:${String(options.action)}:${String(options.count)}`
              : key,
        i18n: { language: 'en-GB' },
      }),
    }),
  ])
);

jest.mock('@mantine/notifications', () =>
  require('../__shared__/moduleVariants').variants(
    '@mantine/notifications',
    [
      () => jest.requireActual('@mantine/notifications'),
      () => ({
        ...jest.requireActual('@mantine/notifications'),
        ...require('../__shared__/connectNotificationsStandIn'),
      }),
    ],
    1
  )
);

const LIBRARY = 250;

const pageOf = (params: object) => {
  const { offset, limit } = params as { offset: number; limit: number };
  const end = Math.min(offset + limit, LIBRARY);
  return {
    cards: Array.from({ length: Math.max(0, end - offset) }, (_, at) => ({
      id: `c${offset + at}`,
      name: `Ride ${offset + at}`,
    })),
    previews: [],
    hasMore: end < LIBRARY,
    familyCounts: [],
    matchedCount: LIBRARY,
  };
};

async function mount(hash: string) {
  const stand = fakePhone((method, params) =>
    method === 'feed.page' ? pageOf(params) : undefined
  );
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(
      stand.wrap(
        <FeedPage
          route={parse(hash)}
          session={{} as Session}
          snapshot={{ libraryChanges: 0 } as Snapshot}
        />
      )
    );
  });
  for (let at = 0; at < 12; at += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
  return { root, stand };
}

const offsets = (stand: Awaited<ReturnType<typeof mount>>['stand']) =>
  [
    ...new Set(
      stand.callsOf('feed.page').map((call) => (call.params as { offset?: number }).offset)
    ),
  ]
    .filter((offset) => offset !== undefined)
    .sort((a, b) => (a as number) - (b as number));

const results = demoResults() as unknown as Record<string, unknown>;

const ROWS = newestFirst.slice(0, 12);

const MATCHED = 40;

const handler = (method: string) => {
  if (method === 'feed.page') {
    return {
      cards: ROWS.map(card),
      previews: [],
      hasMore: true,
      matchedCount: MATCHED,
      familyCounts: [{ family: 'ride', count: 9 }],
    };
  }
  if (method in results) return results[method];
  throw new Error(`unexpected read ${method}`);
};

async function settle() {
  for (let at = 0; at < 8; at += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

async function mountConnectPageActivitiesHeader() {
  const stand = fakePhone(handler);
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
  return { root, stand };
}

const textOf = (node: ReactTestInstance | string): string =>
  typeof node === 'string' ? node : node.children.map(textOf).join('');

const hosts = (root: ReactTestInstance, test: (node: ReactTestInstance) => boolean) =>
  root.findAll((node) => typeof node.type === 'string' && test(node));

const kit = (root: ReactTestInstance, name: string) =>
  hosts(root, (node) => node.props['data-kit'] === name);

const FAILED = () => {
  throw new Error('the phone could not read this');
};

const NEVER = () => new Promise<never>(() => undefined);

const EMPTY_LIBRARY = { cards: [], previews: [], hasMore: false, familyCounts: [] };

async function settleConnectPageActivitiesRead() {
  for (let at = 0; at < 4; at += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

async function mountConnectPageActivitiesRead(
  handler: (method: string, params: object) => unknown,
  hash = '#/activities'
) {
  const stand = fakePhone(handler);
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(
      stand.wrap(
        <FeedPage
          route={parse(hash)}
          session={{} as Session}
          snapshot={{ libraryChanges: 0 } as Snapshot}
        />
      )
    );
  });
  await settleConnectPageActivitiesRead();
  return { root, stand };
}

const hostsWhere = (root: ReactTestInstance, test: (node: ReactTestInstance) => boolean) =>
  root.findAll((node) => typeof node.type === 'string' && test(node));

const counts = (root: ReactTestRenderer) =>
  hostsWhere(
    root.root,
    (node) => node.props['data-kit'] === 'chip-count' || node.props['data-kit'] === 'table-count'
  ).map(textOf);

const alerts = (root: ReactTestRenderer) =>
  hostsWhere(root.root, (node) => node.props['data-read-error'] === 'failed');

const retryOf = (alert: ReactTestInstance) =>
  hostsWhere(alert, (node) => node.type === 'button' && textOf(node) === 'connectPage.read.retry');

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

async function settleConnectPreview() {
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
  await settleConnectPreview();
  return { root, stand };
}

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
  await settleConnectPreview();
  return { root, stand };
}

const toastText = (root: ReactTestRenderer) =>
  hostsWhere(root.root, (node) => node.props['data-kit'] === 'toast')
    .map((node) => textOf(node))
    .join('|');

const drainTransitionFrames = () => new Promise<void>((resolve) => setTimeout(resolve, 50));

const FAULT = 'The source refused the file';

const ROWSConnectFeedAttention = Array.from({ length: 4 }, (_, at) => ({
  ...newestFirst[at % newestFirst.length]!,
  id: `ride-${at}`,
}));

let failing = new Set<string>();

let progress = { running: true, done: 0, failed: 0, left: 2 };

const refetchRow = () => {
  const handled = progress.done + progress.failed;
  const base = { job: 'activityRefetch', owed: 0, waitsOn: { tag: 'None' }, controls: [] };
  if (progress.running) {
    return { ...base, state: 'running', done: handled, total: handled + progress.left };
  }
  return {
    ...base,
    state: 'done',
    done: 0,
    total: 0,
    lastRun: {
      job: 'activityRefetch',
      finishedAt: 1,
      outcome: progress.left > 0 ? 'stopped' : progress.failed > 0 ? 'partial' : 'complete',
      handled,
      added: 0,
      changed: progress.done,
      retired: 0,
      failed: progress.failed,
    },
  };
};

const handlerConnectFeedAttention = (method: string, params: object) => {
  if (method === 'feed.page') {
    return {
      cards: ROWSConnectFeedAttention.map((row) => ({
        ...card(row),
        syncFailure: failing.has(row.id) ? { message: FAULT, failedAt: 1 } : null,
      })),
      previews: [],
      hasMore: false,
      matchedCount: ROWSConnectFeedAttention.length,
      familyCounts: [],
    };
  }
  if (method === 'activity.readyMany') return { ok: true };
  if (method === 'activity.stopReadyMany') return { ok: true };
  if (method === 'status.jobsList') return { ...(results[method] as object), rows: [refetchRow()] };
  if (method in results) return results[method];
  void params;
  throw new Error(`unexpected read ${method}`);
};

let hash = '#/activities';

let follow: ((next: string) => void) | undefined;

function Shell() {
  const [route, setRoute] = useState(() => parse(hash));
  useEffect(() => {
    follow = (next) => setRoute(parse(next));
    return () => {
      follow = undefined;
    };
  }, []);
  return (
    <FeedPage route={route} session={{} as Session} snapshot={{ libraryChanges: 0 } as Snapshot} />
  );
}

const buttonNamed = (root: ReactTestRenderer, label: string) =>
  root.root.findAll((node) => node.type === 'button' && textOf(node) === label)[0];

const boxOf = (root: ReactTestRenderer, id: string) =>
  root.root.findAll((node) => node.type === 'input' && node.props['data-row-box'] !== undefined)[
    ROWSConnectFeedAttention.findIndex((row) => row.id === id)
  ]!;

const marks = (root: ReactTestRenderer) =>
  root.root.findAll((node) => node.type === 'span' && node.props['data-attention'] !== undefined);

async function mountConnectFeedAttention() {
  const stand = fakePhone(handlerConnectFeedAttention);
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(stand.wrap(<Shell />), { createNodeMock: inertNode });
  });
  await settle();
  return { root, stand };
}

const tick = async (ms: number) => {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
  await settle();
};

const select = async (root: ReactTestRenderer, id: string, checked = true) => {
  await act(async () => {
    boxOf(root, id).props.onChange({ target: { checked }, stopPropagation: () => undefined });
  });
  await settle();
};

const FIRST_PAGE = newestFirst.slice(0, 2);

const SECOND_PAGE = newestFirst.slice(2, 4);

const LABELS = Object.fromEntries(
  [...FIRST_PAGE, ...SECOND_PAGE].map((activity) => [activity.id, `${activity.name} PR`])
);

const everyLabel = () => ({
  indicators: [],
  routeHighlights: Object.entries(LABELS).map(([activityId, label]) => ({ activityId, label })),
  newGround: [],
  strengthCards: [],
});

const handlerConnectPageActivitiesBadges = (method: string, params: object) => {
  if (method === 'feed.page') {
    const { offset } = params as { offset: number };
    const page = offset === 0 ? FIRST_PAGE : SECOND_PAGE;
    return {
      cards: page.map(card),
      previews: [],
      hasMore: offset === 0,
      matchedCount: 4,
      familyCounts: [],
    };
  }
  if (method === 'feed.highlights') return everyLabel();
  if (method in results) return results[method];
  throw new Error(`unexpected read ${method}`);
};

let resizeListeners: (() => void)[] = [];

const badges = (root: ReactTestRenderer) =>
  root.root
    .findAll((node) => typeof node.type === 'string' && node.props['data-kit'] === 'badge')
    .map(textOf);

afterAll(settleVariants);

describe('Feed', () => {
  beforeAll(() => {
    useVariant('react-i18next', 0);
    useVariant('@mantine/notifications', 1);
  });

  /**
   * A transition schedules animation frames that fire after the test body, and each one reads
   * `window`, so the stub stays until they have run.
   */

  describe('connectListReturnFeed', () => {
    beforeAll(() => {
      useVariant('react-i18next', 0);
      useVariant('@mantine/notifications', 0);
    });

    /**
     * Scenario: the address of the activities page names a row that sits on the third page of the
     * list, as it does after Back from that row's page.
     *
     * Expected behaviour: the page asks the phone for pages until that row is loaded, and stops
     * there.
     */

    beforeEach(() => {
      (globalThis as { window?: unknown }).window = {
        innerWidth: 1280,
        setTimeout: globalThis.setTimeout,
        clearTimeout: globalThis.clearTimeout,
        location: { hash: '#/activities', assign: () => undefined },
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      };
      (globalThis as { document?: unknown }).document = {
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      };
    });

    afterEach(async () => {
      await drainTransitionFrames();
      delete (globalThis as { window?: unknown }).window;
      delete (globalThis as { document?: unknown }).document;
    });

    describe('the activities page opened on a row past the first page', () => {
      it('loads pages until the row is held, and no further', async () => {
        const { root, stand } = await mount('#/activities?id=c150');
        expect(offsets(stand)).toEqual([0, FEED_PAGE_SIZE]);
        root.unmount();
      });

      it('loads one page when the row is on it', async () => {
        const { root, stand } = await mount('#/activities?id=c5');
        expect(offsets(stand)).toEqual([0]);
        root.unmount();
      });
    });
  });

  describe('connectPageActivitiesHeader', () => {
    beforeAll(() => {
      useVariant('react-i18next', 1);
      useVariant('@mantine/notifications', 0);
    });

    /**
     * Scenario: the activities page opens on a library of a dozen activities.
     *
     * Expected behaviour: the page is the list. Its one header row holds the filter row at the left
     * (the text filter, the period, the sport chips and Add filter) and Views, Import and More at the
     * right. No figure the Fitness page owns sits above the list, so the page never asks for the week or
     * wellness summary. The table carries no bar of its own while nothing is selected, a selection
     * brings the selection bar, and the foot under the rows counts the activities the filter matches.
     */

    beforeEach(() => {
      const location = { hash: '#/activities', assign: () => undefined };
      (globalThis as { location?: unknown }).location = location;
      (globalThis as { window?: unknown }).window = {
        innerWidth: 1440,
        setTimeout: globalThis.setTimeout,
        clearTimeout: globalThis.clearTimeout,
        location,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      };
      (globalThis as { document?: unknown }).document = {
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      };
    });

    afterEach(async () => {
      await drainTransitionFrames();
      delete (globalThis as { location?: unknown }).location;
      delete (globalThis as { window?: unknown }).window;
      delete (globalThis as { document?: unknown }).document;
    });

    describe('the activities page header and table', () => {
      vaultIt('asks for no summary and draws no figure above the list', async () => {
        const { root, stand } = await mountConnectPageActivitiesHeader();
        expect(stand.callsOf('feed.summary')).toEqual([]);
        expect(stand.callsOf('feed.sparklines')).toEqual([]);
        expect(hosts(root.root, (node) => node.props.id === 'summary').length).toBe(0);
        expect(kit(root.root, 'stat-tile').length).toBe(0);
        root.unmount();
      });

      vaultIt(
        'puts the filter row at the start of the header and Views, Import and More at its end',
        async () => {
          const { root } = await mountConnectPageActivitiesHeader();
          const [header] = kit(root.root, 'page-header');
          expect(header === undefined).toBe(false);
          const [start] = kit(header!, 'page-header-start');
          const [end] = kit(header!, 'page-header-end');
          expect(
            hosts(start!, (node) => node.type === 'input' && node.props.type === 'search').length
          ).toBe(1);
          expect(kit(start!, 'chip-count').map(textOf)).toContain('9');
          expect(textOf(start!)).toContain('connectPage.library.addFilter');
          const buttons = hosts(end!, (node) => node.type === 'button').map(textOf);
          expect(buttons[0]).toContain('connectPage.views.title');
          expect(buttons[1]).toBe('connectPage.library.import');
          expect(buttons.at(-1)).toContain('connectPage.table.more');
          root.unmount();
        }
      );

      vaultIt(
        'keeps no table bar at rest and counts the match in the foot under the rows',
        async () => {
          const { root } = await mountConnectPageActivitiesHeader();
          expect(kit(root.root, 'table-bar').length).toBe(0);
          const feet = kit(root.root, 'table-foot');
          expect(feet.length).toBe(1);
          expect(textOf(feet[0]!)).toBe(`connectPage.library.count:${MATCHED}`);
          root.unmount();
        }
      );

      vaultIt('brings the selection bar while a row is selected', async () => {
        const { root } = await mountConnectPageActivitiesHeader();
        const [box] = hosts(
          root.root,
          (node) =>
            node.type === 'input' &&
            node.props.type === 'checkbox' &&
            node.props['data-row-box'] !== undefined
        );
        expect(box === undefined).toBe(false);
        await act(async () => {
          box!.props.onChange({ target: box, nativeEvent: {} });
        });
        await settle();
        expect(kit(root.root, 'table-bulk').length).toBe(1);
        root.unmount();
      });
    });
  });

  describe('connectPageActivitiesRead', () => {
    beforeAll(() => {
      useVariant('react-i18next', 0);
      useVariant('@mantine/notifications', 0);
    });

    /**
     * Scenario: the phone cannot answer the activities page. Every read fails, the
     * first page is still on its way, or the phone answers with an empty library.
     *
     * Expected behaviour: a failed read shows its subject and a retry in place of the
     * list, and no sport count or row count reads as zero. A first page still on its
     * way shows a loading state in that place. Only an answered empty library shows
     * its zero counts.
     */

    beforeEach(() => {
      (globalThis as { window?: unknown }).window = {
        innerWidth: 1280,
        setTimeout: globalThis.setTimeout,
        clearTimeout: globalThis.clearTimeout,
        location: { hash: '#/activities', assign: () => undefined },
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      };
      (globalThis as { document?: unknown }).document = {
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      };
    });

    afterEach(async () => {
      await drainTransitionFrames();
      delete (globalThis as { window?: unknown }).window;
      delete (globalThis as { document?: unknown }).document;
    });

    /** The text of every sport chip count and table row count on the page. */

    describe('the activities page when the phone cannot answer', () => {
      it('shows a failed read with a retry and no zero count when every read fails', async () => {
        const { root } = await mountConnectPageActivitiesRead(FAILED);
        expect(counts(root)).toEqual([]);
        expect(alerts(root).length).toBeGreaterThan(0);
        expect(alerts(root).flatMap(retryOf).length).toBeGreaterThan(0);
        root.unmount();
      });

      it('asks the phone for the first page again when the retry is pressed', async () => {
        const { root, stand } = await mountConnectPageActivitiesRead(FAILED);
        const before = stand.callsOf('feed.page').length;
        const [retry] = alerts(root).flatMap(retryOf);
        await act(async () => {
          retry!.props.onClick();
        });
        await settleConnectPageActivitiesRead();
        expect(stand.callsOf('feed.page').length).toBeGreaterThan(before);
        root.unmount();
      });

      vaultIt(
        'shows a loading state and no zero count while the first page is on its way',
        async () => {
          const { root } = await mountConnectPageActivitiesRead((method) =>
            method === 'feed.page' ? NEVER() : undefined
          );
          expect(counts(root)).toEqual([]);
          expect(
            hostsWhere(root.root, (node) => node.props['aria-busy'] === 'true').length
          ).toBeGreaterThan(0);
          root.unmount();
        }
      );

      vaultIt(
        'offers no sport chip for a family an answered empty library has none of',
        async () => {
          const { root } = await mountConnectPageActivitiesRead((method) =>
            method === 'feed.page' ? EMPTY_LIBRARY : undefined
          );
          expect(alerts(root)).toEqual([]);
          expect(hostsWhere(root.root, (node) => node.props['data-kit'] === 'chip')).toEqual([]);
          root.unmount();
        }
      );
    });

    describe('the activities page with a custom range in the hash', () => {
      it('asks the phone for the whole local days of the range', async () => {
        const { root, stand } = await mountConnectPageActivitiesRead(
          (method) => (method === 'feed.page' ? EMPTY_LIBRARY : undefined),
          '#/activities?from=2026-03-01&to=2026-03-31'
        );
        expect(stand.callsOf('feed.page')[0]?.params).toMatchObject({
          oldestTs: Date.UTC(2026, 2, 1) / 1000,
          newestTs: Date.UTC(2026, 2, 31, 23, 59, 59) / 1000,
        });
        root.unmount();
      });
    });
  });

  describe('connectPreview', () => {
    beforeAll(() => {
      useVariant('react-i18next', 2);
      useVariant('@mantine/notifications', 1);
    });

    /**
     * Scenario: the activities page, the map's selection panel and the section list show one preview
     * for an activity, a route or a section, read from the phone in one call.
     *
     * Expected behaviour: the preview shows the figures, the elevation profile and the matched sections
     * (an activity), the best time and trend (a route or a section) without a second click; Enter on
     * it opens the page; the feed shows its newest activity's preview before any row is picked.
     */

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
        setTimeout: globalThis.setTimeout,
        clearTimeout: globalThis.clearTimeout,
        location,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      };
      (globalThis as { document?: unknown }).document = {
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      };
    });

    afterEach(async () => {
      await drainTransitionFrames();
      delete (globalThis as { window?: unknown }).window;
      delete (globalThis as { document?: unknown }).document;
      delete (globalThis as { location?: unknown }).location;
    });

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
          hostsWhere(
            root.root,
            (node) => node.props['aria-label'] === 'connectPage.preview.profile'
          ).length
        ).toBe(1);
        expect(
          hostsWhere(root.root, (node) => node.props.href === '#/activity/act-1').length
        ).toBeGreaterThan(0);
        root.unmount();
      });

      it.each(['light', 'dark'] as const)(
        'draws the track on the %s base the page uses, and no map for one with no track',
        async (base) => {
          const LINE: [number, number][] = [
            [46.52, 6.56],
            [46.53, 6.58],
            [46.51, 6.6],
          ];
          const tracked = fakePhone((method) => {
            if (method === 'activity.preview') return { ...ACTIVITY, track: encodeTrack(LINE) };
            if (method === 'settings.preferences') {
              return { maps: { defaultStyle: base, terrainMode: 'never' } };
            }
            return undefined;
          });
          const mapsOf = (root: ReactTestRenderer) =>
            hostsWhere(root.root, (node) => node.props.className === 'trace-map');
          let root!: ReactTestRenderer;
          await act(async () => {
            root = create(tracked.wrap(<Preview kind="activity" id="act-1" />));
          });
          await settleConnectPreview();
          expect(mapsOf(root)).toHaveLength(1);
          const [map] = mapsOf(root);
          const ground = pageGround(base);
          const palette = pagePalette(base);
          expect(map!.props['data-base']).toBe(base);
          expect(map!.props.style).toEqual({ backgroundColor: ground });
          expect(map!.props['aria-label']).toBe('connectPage.preview.track');
          const paint = (className: string, attribute: 'stroke' | 'fill') =>
            hostsWhere(map!, (node) => node.props.className === className).map(
              (node) => node.props[attribute] as string
            );
          expect(paint('trace-line', 'stroke')).toEqual([palette.route]);
          expect(paint('trace-start', 'fill')).toEqual([palette.start]);
          expect(paint('trace-end', 'fill')).toEqual([palette.ink]);
          for (const colour of [palette.route, palette.start, palette.ink]) {
            expect(contrastRatio(colour, ground)).toBeGreaterThanOrEqual(3);
          }
          root.unmount();

          const { root: bare } = await mountPreview('activity', 'act-1');
          expect(mapsOf(bare)).toEqual([]);
          expect(
            hostsWhere(
              bare.root,
              (node) => node.props['aria-label'] === 'connectPage.preview.track'
            )
          ).toEqual([]);
          bare.unmount();
        }
      );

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
        await settleConnectPreview();
        expect(
          hostsWhere(
            root.root,
            (node) => node.props['aria-label'] === 'connectPage.preview.profile'
          )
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
        await settleConnectPreview();
        expect(
          hostsWhere(root.root, (node) => node.props['data-read-error'] === 'failed').length
        ).toBeGreaterThan(0);
        root.unmount();
      });
    });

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
        await settleConnectPreview();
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
        await settleConnectPreview();
        expect(stand.callsOf('activity.preview').map((call) => call.params)).toEqual([
          { id: 'act-1' },
        ]);
        const pane = hostsWhere(root.root, (node) => node.props.id === 'detail-pane')[0]!;
        expect(textOf(pane)).toContain('Mill climb');
        expect(textOf(pane)).not.toContain('connectPage.library.pick');
        root.unmount();
      });
    });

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
            (node) =>
              node.type === 'button' && textOf(node).includes('connectPage.preview.excludeFrom')
          );
          expect(topLevel).toEqual([]);
          await openMore(root);
          expect(
            OPEN_MENU_ITEM(root, 'connectPage.preview.excludeFrom|Lake circuit')
          ).toBeDefined();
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
        await settleConnectPreview();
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
        await settleConnectPreview();
        expect(stand.callsOf('section.rename')).toEqual([
          { method: 'section.rename', params: { id: 'sec-1', name: 'Mill rise' } },
        ]);
        const shown = toastText(root);
        expect(shown).toContain('connectPage.undo.renamed');
        expect(shown).not.toContain('connectPage.settings.toast.saved');
        root.unmount();
      });
    });
  });
});

let assigned: string[] = [];

describe('connectFeedAttention', () => {
  beforeAll(() => {
    useVariant('react-i18next', 3);
    useVariant('@mantine/notifications', 0);
  });

  /**
   * Scenario: two of the listed activities failed their last download. The athlete selects both
   * and fetches them again; the phone fetches one and the other still fails.
   *
   * Expected behaviour: the failed rows are marked with the engine's message, Fetch again is
   * offered only with a failed row selected, the bar shows the progress and a stop, and the row
   * that still fails stays selected.
   */

  beforeEach(() => {
    jest.useFakeTimers();
    failing = new Set(['ride-0', 'ride-1']);
    progress = { running: true, done: 0, failed: 0, left: 2 };
    assigned = [];
    const location = {
      assign: (address: string) => void assigned.push(address),
      get hash() {
        return hash;
      },
      set hash(value: string) {
        hash = value.startsWith('#') ? value : `#${value}`;
        follow?.(hash);
      },
    };
    hash = '#/activities';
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
    jest.useRealTimers();
    delete (globalThis as { location?: unknown }).location;
    delete (globalThis as { window?: unknown }).window;
    delete (globalThis as { document?: unknown }).document;
  });

  describe('rows that need attention on Activities', () => {
    it('marks the failed rows with the engine message', async () => {
      const { root } = await mountConnectFeedAttention();
      const found = marks(root);
      expect(found).toHaveLength(2);
      expect(found.map((node) => node.props.title)).toEqual([FAULT, FAULT]);
      root.unmount();
    });

    it('selects a card on a click in its body and opens only from the name, Enter or a double click', async () => {
      const { root } = await mountConnectFeedAttention();
      const row = () =>
        root.root.findAll((node) => node.type === 'tr' && node.props['data-row'] === 'ride-2')[0]!;
      const target = { closest: () => null };
      (globalThis as { history?: unknown }).history = { replaceState: () => undefined };
      (globalThis as { HashChangeEvent?: unknown }).HashChangeEvent = class {};
      (window as { dispatchEvent?: unknown }).dispatchEvent = () => true;
      await act(async () => {
        row().props.onClick({
          button: 0,
          shiftKey: false,
          ctrlKey: false,
          metaKey: false,
          target,
        });
      });
      await settle();
      expect(assigned).toEqual([]);
      expect(boxOf(root, 'ride-2').props.checked).toBe(true);

      await act(async () => {
        row().props.onDoubleClick({ target });
      });
      expect(assigned).toEqual(['#/activity/ride-2']);

      const name = root.root.findAll(
        (node) => node.type === 'a' && node.props.href === '#/activity/ride-2'
      )[0]!;
      expect(name.parent!.props['data-primary']).toBe(true);
      delete (globalThis as { history?: unknown }).history;
      delete (globalThis as { HashChangeEvent?: unknown }).HashChangeEvent;
      root.unmount();
    });

    it('offers Fetch again only while a failed row is selected', async () => {
      const { root } = await mountConnectFeedAttention();
      await select(root, 'ride-2');
      expect(buttonNamed(root, 'connectPage.fetchAgain.label')).toBeUndefined();
      await select(root, 'ride-0');
      expect(buttonNamed(root, 'connectPage.fetchAgain.label')).toBeDefined();
      expect(listPageActions().map((action) => action.label)).toContain(
        'connectPage.selection.paletteEntry:connectPage.fetchAgain.label:2'
      );
      expect(listShortcuts().some((shortcut) => shortcut.keys[0] === 'r')).toBe(true);
      await act(async () => root.unmount());
      expect(listPageActions().filter((action) => action.id.startsWith('selection-'))).toEqual([]);
    });

    it('shows progress with a stop, and keeps the row that still fails selected', async () => {
      const { root, stand } = await mountConnectFeedAttention();
      await select(root, 'ride-0');
      await select(root, 'ride-1');
      await act(async () => {
        buttonNamed(root, 'connectPage.fetchAgain.label')!.props.onClick();
      });
      await settle();
      expect(stand.callsOf('activity.readyMany').map((call) => call.params)).toEqual([
        { activityIds: ['ride-0', 'ride-1'] },
      ]);

      progress = { running: true, done: 1, failed: 0, left: 1 };
      await tick(1000);
      expect(textOf(root.root)).toContain('connectPage.fetchAgain.progress:1/2');
      await act(async () => {
        buttonNamed(root, 'connectPage.fetchAgain.stop')!.props.onClick();
      });
      await settle();
      expect(stand.callsOf('activity.stopReadyMany')).toHaveLength(1);

      failing = new Set(['ride-1']);
      progress = { running: false, done: 1, failed: 1, left: 0 };
      await tick(1000);
      await settle();
      expect(textOf(root.root)).not.toContain('connectPage.fetchAgain.progress');
      expect(marks(root)).toHaveLength(1);
      expect(boxOf(root, 'ride-1').props.checked).toBe(true);
      expect(boxOf(root, 'ride-0').props.checked).toBe(false);
      root.unmount();
    });
  });
});

vaultDescribe('connectPageActivitiesBadges', () => {
  beforeAll(() => {
    useVariant('react-i18next', 0);
    useVariant('@mantine/notifications', 0);
  });

  /**
   * Scenario: the activities list is longer than one page, the window is resized and the list
   * scrolls its next page into view, while the phone answers a highlights read with the labels of
   * every activity it knows rather than only the ids it was asked for.
   *
   * Expected behaviour: each activity's route badge shows once, however many pages are read and
   * however many resize events arrive.
   */

  beforeEach(() => {
    resizeListeners = [];
    (globalThis as { window?: unknown }).window = {
      innerWidth: 1280,
      location: { hash: '#/activities', assign: () => undefined },
      addEventListener: (type: string, listener: () => void) => {
        if (type === 'resize') resizeListeners.push(listener);
      },
      removeEventListener: (type: string, listener: () => void) => {
        if (type === 'resize')
          resizeListeners = resizeListeners.filter((held) => held !== listener);
      },
    };
    (globalThis as { document?: unknown }).document = {
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    };
    (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver = class {
      constructor(private readonly seen: (entries: { isIntersecting: boolean }[]) => void) {}
      observe() {
        void Promise.resolve().then(() => this.seen([{ isIntersecting: true }]));
      }
      disconnect() {}
    };
  });

  afterEach(() => {
    delete (globalThis as { window?: unknown }).window;
    delete (globalThis as { document?: unknown }).document;
    delete (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver;
  });

  describe('the route badges on the activities list', () => {
    it('shows each badge once after the next page is read and the window is resized', async () => {
      const stand = fakePhone(handlerConnectPageActivitiesBadges);
      let root!: ReactTestRenderer;
      await act(async () => {
        root = create(
          stand.wrap(
            <FeedPage
              route={parse('#/activities')}
              session={{} as Session}
              snapshot={{ libraryChanges: 0 } as Snapshot}
            />
          ),
          { createNodeMock: inertNode }
        );
      });
      await settle();
      for (let resize = 0; resize < 3; resize += 1) {
        await act(async () => {
          for (const listener of resizeListeners) listener();
        });
      }
      await settle();

      expect(stand.callsOf('feed.page').length).toBe(2);
      const shown = badges(root);
      expect(shown.sort()).toEqual(Object.values(LABELS).sort());
      root.unmount();
    });
  });
});
