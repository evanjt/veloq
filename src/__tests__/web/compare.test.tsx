import {
  compareLanes,
  compareSeriesAsk,
  compareSet,
  compareViewQuery,
  readCompareView,
  steppedLit,
  writeSelection,
  readIds,
  compareHref,
  MAX_COMPARED,
  lastAttemptIds,
  compareRows,
} from '../../../web/connect/compare';
import { dayText } from '../../../web/connect/format';
import { sectionFigureRows } from '../../../web/connect/sectionCompare';
import { parse, queryValue } from '../../../web/connect/router';
import { singles, card, newestFirst } from '../__shared__/connectDemoBase';
import { pagesHolding, FEED_PAGE_SIZE } from '../../../web/connect/feedReads';
import { forgetLists, rememberList } from '../../../web/connect/listMemory';
import { backLink, pageFor } from '../../../web/connect/pages';
import { useEffect, useState } from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { exportRequestOf } from '../../../web/connect/exportBuilder';
import { FeedPage } from '../../../web/connect/pages/Feed';
import type { Session, Snapshot } from '../../../web/connect/session';
import { demoResults } from '../__shared__/connectDemoLibrary';
import { inertNode } from '../__shared__/connectKit';
import { fakePhone } from '../__shared__/connectPhone';
import { ActivityPage } from '../../../web/connect/pages/ActivityPage';
import type { DetailData } from '../../../web/connect/activity';
import type { ChartData } from '../../../web/connect/chart';
import type { FfiActivityRecord } from '../../../web/connect/schema';
import { drainTransitionTimers, installHashWindow } from '../__shared__/connectHashWindow';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';

jest.mock('react-i18next', () =>
  require('../__shared__/moduleVariants').variants(
    'react-i18next',
    [
      () => jest.requireActual('react-i18next'),
      () => ({
        ...jest.requireActual('react-i18next'),
        useTranslation: () => ({
          t: (key: string, options?: Record<string, unknown>) =>
            options && 'names' in options ? `${key}:${String(options.names)}` : key,
          i18n: { language: 'en-GB' },
        }),
      }),
    ],
    1
  )
);

jest.mock('../../../web/connect/download', () =>
  require('../__shared__/moduleVariants').variants(
    '../../../web/connect/download',
    [
      () => jest.requireActual('../../../web/connect/download'),
      () => ({
        ...jest.requireActual('../../../web/connect/download'),
        saveBytes: jest.fn(),
      }),
    ],
    1
  )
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

jest.mock('../../../web/connect/map/ActivityMap', () =>
  require('../__shared__/moduleVariants').variants(
    '../../../web/connect/map/ActivityMap',
    [
      () => jest.requireActual('../../../web/connect/map/ActivityMap'),
      () => ({
        ActivityMap: (props: MapProps) => {
          mapProps = props;
          return null;
        },
      }),
    ],
    1
  )
);

const results = demoResults() as unknown as Record<string, unknown>;

const ROWS = newestFirst.slice(0, 25);

const handler = (method: string, params: object) => {
  if (method === 'feed.page') {
    return {
      cards: ROWS.map(card),
      previews: [],
      hasMore: false,
      matchedCount: ROWS.length,
      familyCounts: [],
    };
  }
  if (method === 'export.activityGpx') {
    const { id } = params as { id: string };
    return { outcome: 'ready', file: { filename: `${id}.gpx`, content: '<gpx/>' } };
  }
  if (method in results) return results[method];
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

async function settle() {
  for (let at = 0; at < 8; at += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

const textOf = (node: ReactTestInstance | string): string =>
  typeof node === 'string' ? node : node.children.map(textOf).join('');

const buttonNamed = (root: ReactTestRenderer, label: string) =>
  root.root.findAll((node) => node.type === 'button' && textOf(node) === label)[0]!;

const ALL = { includes: () => true } as unknown as readonly string[];

const BEFORE_BUILDER = {
  includes: (method: string) => method !== 'export.estimate',
} as unknown as readonly string[];

async function mountSelectedAll(methods: readonly string[] = ALL) {
  const stand = fakePhone(handler, methods);
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(stand.wrap(<Shell />), { createNodeMock: inertNode });
  });
  await settle();
  await act(async () => {
    root.root
      .findByProps({ 'aria-label': 'connectPage.table.selectAll' })
      .props.onChange({ nativeEvent: {} });
  });
  await settle();
  return { root, stand };
}

type MapProps = { compare: readonly { id: string; colour: string }[] };

let mapProps: MapProps | null = null;

const doubles = (values: number[]) => {
  const view = new DataView(new ArrayBuffer(values.length * 8));
  values.forEach((value, at) => view.setFloat64(at * 8, value, true));
  return btoa(String.fromCharCode(...new Uint8Array(view.buffer)));
};

const SAMPLES = 20;

const streams = (offset: number) => ({
  latlng: '',
  time: doubles(Array.from({ length: SAMPLES }, (_, i) => i * 10)),
  distance: doubles(Array.from({ length: SAMPLES }, (_, i) => i * 30)),
  altitude: '',
  heartrate: doubles(Array.from({ length: SAMPLES }, (_, i) => 120 + offset + i)),
  watts: '',
  cadence: '',
  velocitySmooth: '',
  gradeSmooth: '',
  temp: '',
  weatherTemp: '',
  feelsLike: '',
  windSpeed: '',
  windGust: '',
  windDeg: '',
  wbal: '',
  gap: '',
});

const ATTEMPTS = [
  {
    activityId: 'old-1',
    name: 'Old one',
    date: 1000,
    speed: 4.9,
    movingTime: 1900,
    isCurrent: false,
  },
  {
    activityId: 'old-2',
    name: 'Old two',
    date: 1500,
    speed: 5.1,
    movingTime: 1850,
    isCurrent: false,
  },
  {
    activityId: 'old-3',
    name: 'Old three',
    date: 1800,
    speed: 5.4,
    movingTime: 1820,
    isCurrent: false,
  },
  {
    activityId: 'ride-3',
    name: 'Lake loop',
    date: 2000,
    speed: 5.2,
    movingTime: 1800,
    isCurrent: true,
  },
  {
    activityId: 'later-1',
    name: 'Later',
    date: 3000,
    speed: 5.9,
    movingTime: 1700,
    isCurrent: false,
  },
];

const phone = fakePhone((method, params) => {
  const id = (params as { id?: string }).id ?? '';
  switch (method) {
    case 'route.attempts':
      return {
        performances: ATTEMPTS,
        activityMetrics: [],
        best: null,
        bestForward: null,
        bestReverse: null,
        currentDirectionBest: null,
        forwardStats: null,
        reverseStats: null,
        currentRank: 4,
        timedCount: ATTEMPTS.length,
        histograms: {},
      };
    case 'activity.streams':
      return streams(id.length * 3);
    case 'compare.series': {
      const ask = params as { ids: string[]; types: string[] };
      const grid = Array.from({ length: SAMPLES }, (_, i) => i * 30);
      return {
        xs: singles(grid),
        activities: ask.ids.map((who) => ({
          id: who,
          lines: ask.types.map((type) => ({
            series: type,
            values: singles(grid.map((_, i) => 120 + who.length * 3 + i)),
          })),
        })),
      };
    }
    case 'activity.record':
      return {
        record: {
          id,
          name: id,
          sportType: 'Ride',
          distance: 24_900,
          movingTime: 1800,
          elevationGain: 100,
          avgHr: 140,
          avgPower: null,
          trainingLoad: null,
        },
      };
    case 'activity.summary':
      return { movingTime: 1800, elapsedTime: 1900, averageSpeed: 5, maxSpeed: 9 };
    default:
      return { text: '', heatmapHidden: false, ok: true };
  }
});

const SAMPLE_COUNT = 600;

const wave = (base: number, amplitude: number) =>
  Array.from({ length: SAMPLE_COUNT }, (_, i) => base + amplitude * Math.sin(i / 25));

const DATA: ChartData = {
  time: Array.from({ length: SAMPLE_COUNT }, (_, i) => i * 6),
  distance: Array.from({ length: SAMPLE_COUNT }, (_, i) => i * 41.5),
  series: { altitude: wave(420, 60), heartrate: wave(140, 20) },
};

const RECORD = {
  id: 'ride-3',
  name: 'Lake loop',
  sportType: 'Ride',
  startDateLocal: '2026-05-02T08:15:00',
  movingTime: 1_800,
  distance: 24_900,
  elevationGain: 420,
  avgHr: 141,
  avgPower: 212,
} as unknown as FfiActivityRecord;

const detailWith = (groupIds: string[] | null): DetailData =>
  ({
    hasGpsTrack: true,
    intervalsId: 'i4242',
    provenance: 'intervals',
    heatmapHidden: false,
    routeGroups:
      groupIds === null
        ? []
        : [
            {
              groupId: 'route-7',
              representativeId: 'old-1',
              activityIds: groupIds,
              bounds: null,
              customName: 'Lake loop route',
              bestTime: 1820,
              avgTime: 1870,
              bestPace: null,
            },
          ],
  }) as unknown as DetailData;

class FakeResizeObserver {
  observe() {}
  disconnect() {}
}

async function mount(detailData: DetailData) {
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = FakeResizeObserver;
  mapProps = null;
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(
      phone.wrap(
        <ActivityPage
          id="ride-3"
          record={RECORD}
          detail={undefined}
          detailData={detailData}
          data={DATA}
          queries={phone.queries}
        />
      ),
      {
        // A menu's trigger and dropdown get no node, so the kit skips positioning, which needs a
        // document the test renderer has not got.
        createNodeMock: (element) =>
          element.type === 'button' || (element.props as { role?: string }).role === 'menu'
            ? null
            : {
                focus: () => undefined,
                querySelector: () => null,
                getBoundingClientRect: () => ({ width: 640, left: 0 }),
              },
      }
    );
  });
  return root;
}

const all = (root: ReactTestRenderer, test: (node: ReactTestInstance) => boolean) =>
  root.root.findAll(test);

async function settleConnectPageActivityCompare() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

const labelOf = (node: ReactTestInstance): string =>
  node.children.map((child) => (typeof child === 'string' ? child : labelOf(child))).join('');

async function menuItem(root: ReactTestRenderer, label: string) {
  const trigger = all(
    root,
    (node) =>
      node.type === 'button' &&
      node.props['aria-haspopup'] === 'menu' &&
      labelOf(node) === 'connectPage.activity.more'
  )[0]!;
  await act(async () => trigger.props.onClick());
  return all(root, (node) => node.type === 'button' && node.props.role === 'menuitem').find(
    (node) => labelOf(node) === label
  );
}

afterAll(settleVariants);

describe('compare', () => {
  beforeAll(() => {
    useVariant('react-i18next', 0);
    useVariant('../../../web/connect/download', 0);
    useVariant('@mantine/core', 0);
    useVariant('../../../web/connect/map/ActivityMap', 0);
  });

  describe('the average speed row', () => {
    it('reads a run as a pace and a ride as a speed', () => {
      const run = { id: 'a', name: 'Run', sportType: 'Run' } as never;
      const ride = { id: 'b', name: 'Ride', sportType: 'Ride' } as never;
      const rows = compareRows([run, ride], {
        a: { averageSpeed: 3, shownAveragePaceMetricText: '5:33' } as never,
        b: { averageSpeed: 8 } as never,
      });
      const row = rows.find((r) => r.label === 'connectPage.facts.averageSpeed');
      expect(row?.cells.map((c) => c.text)).toEqual(['5:33 /km', '28.8 km/h']);
    });
  });

  describe('the section compare record date', () => {
    it('is the wall-clock day the engine stored, with no time and no shift by the browser zone', () => {
      // 17:30 on 16 August 2026 as wall-clock digits stamped as UTC.
      const stamped = Date.UTC(2026, 7, 16, 17, 30) / 1000;
      const facts = {
        id: 's1',
        name: null,
        distance: 1000,
        visits: 2,
        bestForward: null,
        bestReverse: null,
        recordDate: stamped,
      };
      const row = sectionFigureRows([facts]).find((figure) => figure.key === 'recordDate');
      expect(row?.cells[0]?.text).toBe(dayText(stamped));
      expect(row?.cells[0]?.text).toContain('16');
      expect(row?.cells[0]?.text).not.toMatch(/\d:\d\d/);
    });
  });

  describe('connectCompareLanes', () => {
    /**
     * Scenario: a compare address names ids, an axis and several streams; the engine answers one grid.
     *
     * Expected behaviour: the address round-trips the chosen streams and the axis, the ask names each
     * stream once, and the answer is placed lane by lane with gaps kept as gaps.
     */

    describe('the compare view in the address', () => {
      it('round-trips three lanes and the distance axis, and asks for each stream once', () => {
        const route = parse('#/compare?ids=a,b,c&series=cadence,heartrate,watts,watts,bogus');
        const view = readCompareView(queryValue(route, 'axis'), queryValue(route, 'series'));
        expect(view.axis).toBe('distance');
        expect(view.series).toEqual(['heartrate', 'watts', 'cadence']);
        expect(compareViewQuery(view)).toMatchObject({
          axis: null,
          series: 'heartrate,watts,cadence',
        });
        const ask = compareSeriesAsk(['a', 'b', 'c'], view, 700);
        expect(ask).toEqual({
          ids: ['a', 'b', 'c'],
          axis: 'distance',
          types: ['heartrate', 'watts', 'cadence'],
          points: 700,
        });
      });
    });

    describe('compareLanes', () => {
      const set = compareSet(['a', 'b']);
      const answer = {
        xs: singles([0, 1, 2, 3]),
        activities: [
          {
            id: 'a',
            lines: [
              { series: 'heartrate', values: singles([100, NaN, 120, 130]) },
              { series: 'watts', values: singles([NaN, NaN, NaN, NaN]) },
            ],
          },
          {
            id: 'b',
            lines: [
              { series: 'heartrate', values: singles([NaN, NaN, NaN, NaN]) },
              { series: 'watts', values: singles([NaN, NaN, NaN, NaN]) },
            ],
          },
        ],
      } as never;

      it('keeps a gap as NaN, drops a lane nobody has and names who lacks a drawn lane', () => {
        const placed = compareLanes(answer, set, ['heartrate', 'watts']);
        expect(placed.xs).toEqual([0, 1, 2, 3]);
        expect(placed.lanes.map((lane) => lane.series)).toEqual(['heartrate']);
        const [first, second] = placed.lanes[0]!.activities;
        expect(first?.values.map((v) => (Number.isNaN(v) ? null : v))).toEqual([
          100,
          null,
          120,
          130,
        ]);
        expect(first?.colour).toBe(set[0]?.colour);
        expect(second?.colour).toBe(set[1]?.colour);
        expect(placed.missing).toEqual({ b: ['heartrate'] });
      });
    });

    describe('steppedLit', () => {
      it('steps through the ids, wrapping, and starts at an end', () => {
        const ids = ['a', 'b', 'c'];
        expect(steppedLit(ids, null, 1)).toBe('a');
        expect(steppedLit(ids, null, -1)).toBe('c');
        expect(steppedLit(ids, 'a', 1)).toBe('b');
        expect(steppedLit(ids, 'c', 1)).toBe('a');
        expect(steppedLit(ids, 'a', -1)).toBe('c');
        expect(steppedLit([], null, 1)).toBeNull();
      });
    });
  });

  describe('connectListReturn', () => {
    /**
     * Scenario: the athlete opens a row on a list, then goes back or follows the breadcrumb.
     *
     * Expected behaviour: the list comes back as it was left. The crumb above a detail page is the
     * last address the list showed, filter and sort included. A feed asks for as many pages as the
     * remembered row needs. A selection of one item is written to the address like a selection of
     * several.
     */

    describe('pagesHolding', () => {
      it('needs one page for the first page and for no place at all', () => {
        expect(pagesHolding(null)).toBe(1);
        expect(pagesHolding(0)).toBe(1);
        expect(pagesHolding(FEED_PAGE_SIZE - 1)).toBe(1);
      });

      it('needs the page the row sits on and every page before it', () => {
        expect(pagesHolding(FEED_PAGE_SIZE)).toBe(2);
        expect(pagesHolding(150)).toBe(Math.ceil(151 / FEED_PAGE_SIZE));
        expect(pagesHolding(3 * FEED_PAGE_SIZE - 1)).toBe(3);
      });
    });

    describe('the crumb above a detail page', () => {
      beforeEach(forgetLists);

      const crumb = (hash: string) => pageFor(parse(hash)).parents[0]?.href;

      it('is the last feed address shown, filter, sort and row included', () => {
        rememberList('#/activities?q=hill&sort=distance%3Adesc&id=a9');
        expect(crumb('#/activity/a9')).toBe('#/activities?q=hill&sort=distance%3Adesc&id=a9');
        expect(crumb('#/compare?ids=a1,a2')).toBe('#/activities?q=hill&sort=distance%3Adesc&id=a9');
      });

      it('is named by the back link, which returns to the list as it was left', () => {
        const say = (key: string) =>
          key === 'connectPage.library.activities' ? 'Activities' : key;
        rememberList('#/activities?q=hill&id=a30');
        expect(backLink(pageFor(parse('#/activity/a30')), say as never)).toEqual({
          list: 'Activities',
          href: '#/activities?q=hill&id=a30',
        });
      });

      it('is the list start for a detail page opened from a pasted address', () => {
        const link = backLink(pageFor(parse('#/section/s1')), ((key: string) => key) as never);
        expect(link?.href).toBe('#/sections');
        expect(
          backLink(pageFor(parse('#/activities')), ((key: string) => key) as never)
        ).toBeNull();
      });
    });

    describe('writeSelection', () => {
      it('writes a single selected id, which writeIds leaves out', () => {
        expect(writeSelection(['a1'])).toBe('a1');
        expect(readIds(writeSelection(['a1']))).toEqual(['a1']);
      });
    });
  });

  /**
   * Scenario: a compare address names what is compared and, for activities, the route it came from.
   *
   * Expected behaviour: the page sits under the list of what is compared, and the activity compare
   * reached from a route sits under that route; the address builders carry the origin.
   */

  describe('where a compare page sits', () => {
    beforeEach(forgetLists);

    it('puts a sections compare under Sections', () => {
      const page = pageFor(parse('#/compare?kind=sections&ids=a,b'));
      expect(page.nav).toBe('sections');
      expect(page.parents.map((crumb) => crumb.href)).toEqual(['#/sections']);
    });

    it('puts an exercises compare under Strength', () => {
      const page = pageFor(parse('#/compare?kind=exercises&ids=a,b'));
      expect(page.nav).toBe('strength');
      expect(page.parents.map((crumb) => crumb.href)).toEqual(['#/strength']);
    });

    it('puts an activities compare under Activities', () => {
      const page = pageFor(parse('#/compare?ids=a,b'));
      expect(page.nav).toBe('feed');
      expect(page.parents.map((crumb) => crumb.href)).toEqual(['#/activities']);
    });

    it('puts an activities compare reached from a route under that route', () => {
      const page = pageFor(parse('#/compare?ids=a,b&from=route%3Ar1'));
      expect(page.nav).toBe('routes');
      expect(page.parents.map((crumb) => crumb.href)).toEqual(['#/routes', '#/route/r1']);
    });

    it('writes the route an attempt compare came from', () => {
      expect(compareHref(['a', 'b'], undefined, { route: 'r 1' })).toBe(
        '#/compare?ids=a,b&from=route%3Ar%201'
      );
      expect(compareHref(['a', 'b'])).toBe('#/compare?ids=a,b');
    });
  });

  /**
   * Scenario: the compare view is read from the address and written back.
   *
   * Expected behaviour: a named axis, tab, curve and set of streams read back as that view; a
   * missing or unknown value falls back to distance, the series tab, power and every stream; the
   * defaults are left out of the address and what is written reads back as the same view.
   */

  describe('the compare view in the address', () => {
    it('reads a named axis, tab, curve and streams', () => {
      expect(readCompareView('time', 'heartrate,altitude', 'curves', 'hr')).toEqual({
        axis: 'time',
        series: ['heartrate', 'altitude'],
        tab: 'curves',
        curve: 'hr',
      });
    });
  });
});

describe('connectPageActivitiesSelection', () => {
  beforeAll(() => {
    useVariant('react-i18next', 1);
    useVariant('../../../web/connect/download', 1);
    useVariant('@mantine/core', 0);
    useVariant('../../../web/connect/map/ActivityMap', 0);
  });

  /**
   * Scenario: the activities table lists more rows than the compare view can hold, and the
   * athlete chooses every row with Select all.
   *
   * Expected behaviour: the selection is every row, so a bulk export names every selected
   * activity: to the export builder on a phone that estimates an export, row by row on one that
   * does not. The compare pane holds the rows its cap allows and names the others as left out.
   */

  /** The page as the shell draws it: the route follows the address. */

  beforeEach(() => {
    const location = {
      assign: () => undefined,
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

  afterEach(async () => {
    await drainTransitionTimers();
    delete (globalThis as { location?: unknown }).location;
    delete (globalThis as { window?: unknown }).window;
    delete (globalThis as { document?: unknown }).document;
  });

  /** Every method, or every method but the export builder's estimate. */

  describe('the activities table selection', () => {
    it('opens the export builder with every activity that Select all chose, past the compare cap', async () => {
      const { root, stand } = await mountSelectedAll();
      await act(async () => {
        buttonNamed(root, 'connectPage.export.bulkGpxCount').props.onClick();
      });
      await settle();
      const request = exportRequestOf(parse(hash));
      expect(parse(hash).id).toBe('export');
      expect(request.form).toBe('gpx');
      expect([...(request.keys ?? [])].sort()).toEqual(ROWS.map((row) => row.id).sort());
      expect(stand.callsOf('export.activityGpx')).toHaveLength(0);
      root.unmount();
    });

    it('exports every activity that Select all chose row by row on a phone before the builder', async () => {
      const { root, stand } = await mountSelectedAll(BEFORE_BUILDER);
      const checked = root.root.findAll(
        (node) => node.type === 'input' && node.props['data-row-box'] && node.props.checked
      );
      expect(checked.length).toBeGreaterThan(MAX_COMPARED);
      await act(async () => {
        buttonNamed(root, 'connectPage.export.bulkGpxCount').props.onClick();
      });
      await settle();
      expect(
        stand
          .callsOf('export.activityGpx')
          .map((call) => (call.params as { id: string }).id)
          .sort()
      ).toEqual(ROWS.map((row) => row.id).sort());
      root.unmount();
    });

    it('compares the first ten and names the rest as left out', async () => {
      const { root } = await mountSelectedAll();
      const dropped = root.root.findAll(
        (node) => node.type === 'p' && textOf(node).startsWith('connectPage.compare.dropped')
      );
      expect(dropped).toHaveLength(1);
      const names = textOf(dropped[0]!).split(':')[1]!.split(', ');
      expect(names).toHaveLength(ROWS.length - MAX_COMPARED);
      root.unmount();
    });
  });
});

describe('connectPageActivityCompare', () => {
  beforeAll(() => {
    useVariant('react-i18next', 0);
    useVariant('../../../web/connect/download', 0);
    useVariant('@mantine/core', 1);
    useVariant('../../../web/connect/map/ActivityMap', 1);
  });

  /**
   * Scenario: an activity is on a route with four attempts, and a fifth attempt
   * on that route came after it.
   *
   * Expected behaviour: the activity's menu offers the comparison only while it
   * is on a route; choosing it puts the activity first and the three most recent
   * attempts before it after, in the map overlay, the chart and the figures
   * table, and leaves the later attempt out.
   */

  installHashWindow();

  /** Opens the header's menu and returns the item labelled `label`, or undefined when it is not offered. */

  describe('lastAttemptIds', () => {
    const at = (activityId: string, date: number) => ({ activityId, date });

    it('returns the activity first, then the three most recent attempts before it, newest first', () => {
      const attempts = [at('a', 100), at('b', 200), at('c', 300), at('d', 400), at('e', 500)];
      expect(lastAttemptIds(attempts, 'e')).toEqual(['e', 'd', 'c', 'b']);
    });

    it('leaves out attempts after the activity', () => {
      const attempts = [at('a', 100), at('b', 200), at('me', 300), at('later', 400)];
      expect(lastAttemptIds(attempts, 'me')).toEqual(['me', 'b', 'a']);
    });

    it('orders by date whatever order the answer lists them in', () => {
      const attempts = [at('c', 300), at('a', 100), at('me', 400), at('b', 200), at('d', 350)];
      expect(lastAttemptIds(attempts, 'me')).toEqual(['me', 'd', 'c', 'b']);
    });
  });

  describe('the activity page comparison with the last attempts on its route', () => {
    beforeEach(() => {
      phone.calls.length = 0;
    });

    it('offers the comparison in the header menu of an activity on a route', async () => {
      const root = await mount(detailWith(['ride-3', 'old-1', 'old-2', 'old-3', 'later-1']));
      await settleConnectPageActivityCompare();
      expect(await menuItem(root, 'connectPage.activity.compareLast')).toBeDefined();
    });

    it('puts the activity and its three most recent earlier attempts on the map, the chart and the table', async () => {
      const root = await mount(detailWith(['ride-3', 'old-1', 'old-2', 'old-3', 'later-1']));
      await settleConnectPageActivityCompare();
      const item = await menuItem(root, 'connectPage.activity.compareLast');
      await act(async () => item!.props.onClick());
      await settleConnectPageActivityCompare();

      expect(phone.callsOf('route.attempts')[0]?.params).toEqual({
        id: 'route-7',
        currentActivityId: 'ride-3',
        sportTypeFilter: null,
      });
      expect(mapProps?.compare.map((entry) => entry.id)).toEqual([
        'ride-3',
        'old-3',
        'old-2',
        'old-1',
      ]);
      expect(mapProps?.compare.map((entry) => entry.colour)).toEqual([
        'line-0',
        'line-1',
        'line-2',
        'line-3',
      ]);

      const tableRows = all(
        root,
        (node) => node.type === 'td' && String(node.props.className ?? '').includes('compare-line-')
      );
      expect(tableRows).toHaveLength(4);
      const chart = all(root, (node) => node.props.id === 'compare-chart')[0];
      expect(
        chart?.findAll((node) => node.type === 'figure' && node.props.className === 'chart lanes')
      ).toHaveLength(1);
      expect(phone.callsOf('compare.series')).toHaveLength(1);
    });
  });
});
