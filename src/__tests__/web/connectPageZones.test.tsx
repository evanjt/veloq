/**
 * Scenario: the Zones over time page over a phone that answers `fitness.zoneSeries`.
 *
 * Expected behaviour: each bar's bands are the answer's seconds, the share view draws the
 * answer's shares, the legend uses the answer's zone names and numbered zones stand in when it
 * names none, a click on a bar asks the feed for that bucket and lists its activities with the
 * link to Activities, and a sport with no zones says so with one link to the thresholds.
 */

import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import { Chart } from '../../../web/connect/charts/Chart';
import { ZonesPage } from '../../../web/connect/pages/Zones';
import { parse } from '../../../web/connect/router';
import type { Session, Snapshot } from '../../../web/connect/session';
import { demoResults } from '../__shared__/connectDemoLibrary';
import { fakePhone } from '../__shared__/connectPhone';

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options ? `${key}:${JSON.stringify(options)}` : key,
    i18n: { language: 'en-GB' },
  }),
}));

const MONDAY = Date.UTC(2026, 10, 2) / 1000;
const NEXT_MONDAY = Date.UTC(2026, 10, 9) / 1000;

const results = demoResults() as unknown as Record<string, unknown>;
let series: unknown;
let feed: unknown;

const handler = (method: string) => {
  if (method === 'fitness.zoneSeries') return series;
  if (method === 'feed.page') return feed;
  if (method in results) return results[method];
  throw new Error(`unexpected read ${method}`);
};

const names = ['Easy', 'Steady', 'Hard'];
const withNames = {
  names,
  buckets: [
    { startTs: MONDAY, seconds: [3600, 1800, 1800], shares: [50, 25, 25] },
    { startTs: NEXT_MONDAY, seconds: [0, 7200, 0], shares: [0, 100, 0] },
  ],
};

beforeEach(() => {
  jest.spyOn(Date, 'now').mockReturnValue(new Date(2026, 11, 10, 12).getTime());
  series = withNames;
  feed = { cards: [], matchedCount: 0, hasMore: false, previews: [], familyCounts: [], rows: [] };
  const location = { assign: () => undefined, hash: '#/zones' };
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
  jest.restoreAllMocks();
  delete (globalThis as { location?: unknown }).location;
  delete (globalThis as { window?: unknown }).window;
  delete (globalThis as { document?: unknown }).document;
});

async function settle() {
  for (let at = 0; at < 8; at += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

async function mount(hash = '#/zones?sport=Run') {
  const stand = fakePhone(handler);
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(
      stand.wrap(
        <ZonesPage
          route={parse(hash)}
          session={{} as Session}
          snapshot={{ libraryChanges: 0 } as Snapshot}
        />
      ),
      { createNodeMock: () => ({}) }
    );
  });
  await settle();
  return { root, stand };
}

/** The over-time chart, which is the one whose categories are the buckets. */
const overTime = (root: ReactTestRenderer) =>
  root.root
    .findAllByType(Chart)
    .find((chart) => chart.props.kind === 'stacked' && chart.props.categories.length === 2)!;
const textOf = (node: ReactTestInstance | string): string =>
  typeof node === 'string' ? node : node.children.map(textOf).join('');

describe('Zones over time page', () => {
  it('asks once for the series and draws each bar’s bands from the answer’s seconds', async () => {
    const { root, stand } = await mount('#/zones?sport=Run&range=last6Months');
    expect(stand.callsOf('fitness.zoneSeries')).toHaveLength(1);
    expect(stand.callsOf('fitness.zoneSeries')[0]?.params).toMatchObject({
      sportType: 'Run',
      zoneType: 'hr',
      bucket: 'week',
    });
    const chart = overTime(root);
    expect(chart.props.series.map((s: { name: string }) => s.name)).toEqual(names);
    expect(chart.props.series.map((s: { values: number[] }) => s.values)).toEqual([
      [1, 0],
      [0.5, 2],
      [0.5, 0],
    ]);
  });

  it('draws the answer’s whole percentages in the share view', async () => {
    const { root } = await mount('#/zones?sport=Run&view=share');
    const chart = overTime(root);
    expect(chart.props.series.map((s: { values: number[] }) => s.values)).toEqual([
      [50, 0],
      [25, 100],
      [25, 0],
    ]);
    expect(chart.props.format(25)).toBe('25%');
  });

  it('numbers the zones when the answer names none', async () => {
    series = { ...withNames, names: [] };
    const { root } = await mount();
    expect(overTime(root).props.series.map((s: { name: string }) => s.name)).toEqual([
      'connectPage.fitness.zone:{"n":1}',
      'connectPage.fitness.zone:{"n":2}',
      'connectPage.fitness.zone:{"n":3}',
    ]);
  });

  it('opens a bucket’s activities on a click, with the link to Activities', async () => {
    feed = {
      cards: [],
      matchedCount: 1,
      hasMore: false,
      previews: [],
      familyCounts: [],
      rows: [
        {
          id: 'run-1',
          startDateLocal: '2026-11-03T07:00:00',
          sportType: 'Run',
          name: 'Tempo run',
          distance: 10_000,
          movingTime: 3600,
        },
      ],
    };
    const { root, stand } = await mount('#/zones?sport=Run&range=last6Months');
    await act(async () => {
      overTime(root).props.onPick(0);
    });
    await settle();
    expect(stand.callsOf('feed.page').at(-1)?.params).toMatchObject({
      sportFamilies: ['run'],
      oldestTs: MONDAY,
      newestTs: MONDAY + 7 * 86_400 - 1,
    });
    const panel = root.root.findByProps({ id: 'zones-bucket' });
    expect(textOf(panel)).toContain('Tempo run');
    const links = panel.findAllByType('a').map((a) => a.props.href as string);
    expect(links).toContain('#/activity/run-1');
    expect(links).toContain('#/activities?from=2026-11-02&to=2026-11-08&sport=run');
  });

  it('says a sport has no zones set, with one link to the thresholds', async () => {
    series = { names: [], buckets: [] };
    const { root } = await mount();
    expect(root.root.findAllByType(Chart)).toHaveLength(0);
    const links = root.root
      .findAll((n) => n.props['data-note'] === 'no-zones')[0]!
      .findAllByType('a')
      .map((a) => a.props.href as string);
    expect(links).toEqual(['#/settings/thresholds-settings']);
  });
});
