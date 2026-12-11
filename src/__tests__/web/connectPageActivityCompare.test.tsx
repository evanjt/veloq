/**
 * Scenario: an activity is on a route with four attempts, and a fifth attempt
 * on that route came after it.
 *
 * Expected behaviour: the activity's menu offers the comparison only while it
 * is on a route; choosing it puts the activity first and the three most recent
 * attempts before it after, in the map overlay, the chart and the figures
 * table, and leaves the later attempt out.
 */

import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import { lastAttemptIds } from '../../../web/connect/compare';
import { ActivityPage } from '../../../web/connect/pages/ActivityPage';
import type { DetailData } from '../../../web/connect/activity';
import type { ChartData } from '../../../web/connect/chart';
import type { FfiActivityRecord } from '../../../web/connect/schema';
import { singles } from '../__shared__/connectDemoBase';
import { fakePhone } from '../__shared__/connectPhone';
import { installHashWindow } from '../__shared__/connectHashWindow';

installHashWindow();

jest.mock('@mantine/core', () => require('../__shared__/connectKitModal').withInlineModal());

type MapProps = { compare: readonly { id: string; colour: string }[] };
let mapProps: MapProps | null = null;

jest.mock('../../../web/connect/map/ActivityMap', () => ({
  ActivityMap: (props: MapProps) => {
    mapProps = props;
    return null;
  },
}));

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

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

/** Opens the header's menu and returns the item labelled `label`, or undefined when it is not offered. */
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

  vaultIt('returns the attempts there are when fewer than three come before it', () => {
    expect(lastAttemptIds([at('a', 100), at('me', 200)], 'me')).toEqual(['me', 'a']);
  });

  vaultIt('returns nothing when no attempt comes before it', () => {
    expect(lastAttemptIds([at('me', 100), at('later', 200)], 'me')).toEqual([]);
  });

  vaultIt('returns nothing when the activity has no attempt on the route', () => {
    expect(lastAttemptIds([at('a', 100), at('b', 200)], 'me')).toEqual([]);
  });
});

describe('the activity page comparison with the last attempts on its route', () => {
  beforeEach(() => {
    phone.calls.length = 0;
  });

  it('offers the comparison in the header menu of an activity on a route', async () => {
    const root = await mount(detailWith(['ride-3', 'old-1', 'old-2', 'old-3', 'later-1']));
    await settle();
    expect(await menuItem(root, 'connectPage.activity.compareLast')).toBeDefined();
  });

  vaultIt('does not offer the comparison for an activity on no route', async () => {
    const root = await mount(detailWith(null));
    await settle();
    expect(await menuItem(root, 'connectPage.activity.compareLast')).toBeUndefined();
  });

  it('puts the activity and its three most recent earlier attempts on the map, the chart and the table', async () => {
    const root = await mount(detailWith(['ride-3', 'old-1', 'old-2', 'old-3', 'later-1']));
    await settle();
    const item = await menuItem(root, 'connectPage.activity.compareLast');
    await act(async () => item!.props.onClick());
    await settle();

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
