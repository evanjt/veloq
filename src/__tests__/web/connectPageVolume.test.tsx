/**
 * Scenario: the Volume page over a phone that answers `fitness.totals`.
 *
 * Expected behaviour: the bars stack each family's figure from the answer's cells, the table row
 * of a bucket carries the answer's bucket total, a bucket the answer marks partial is named
 * unfinished in both, and Enter on a bucket asks `feed.page` for that bucket's days and
 * families.
 */

import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import { Chart } from '../../../web/connect/charts/Chart';
import { VolumePage } from '../../../web/connect/pages/Volume';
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

const figures = (over: Record<string, number> = {}) => ({
  count: 0,
  movingSeconds: 0,
  metres: 0,
  climbMetres: 0,
  load: 0,
  loadlessCount: 0,
  ...over,
});

const totals = {
  coverage: 'loaded',
  cumulative: [],
  buckets: [
    {
      startDay: '2026-10-01',
      partial: false,
      cells: [
        { family: 'ride', figures: figures({ count: 3, movingSeconds: 10_800, metres: 90_000 }) },
        { family: 'run', figures: figures({ count: 2, movingSeconds: 3_600, metres: 10_000 }) },
      ],
      total: figures({
        count: 5,
        movingSeconds: 14_400,
        metres: 100_000,
        climbMetres: 800,
        load: 300,
      }),
    },
    {
      startDay: '2026-11-01',
      partial: true,
      cells: [{ family: 'run', figures: figures({ count: 1, movingSeconds: 1_800 }) }],
      total: figures({ count: 1, movingSeconds: 1_800 }),
    },
  ],
};

/** The totals the phone answers with; a test replaces it to read another range. */
let served: unknown = totals;

const results = demoResults() as unknown as Record<string, unknown>;
const handler = (method: string) => {
  if (method === 'fitness.totals') return served;
  if (method === 'feed.page') {
    return {
      ...(results['feed.page'] as object),
      cards: [{ id: 'act-1', name: 'Morning ride', startDateLocal: '2026-10-04T07:00:00' }],
      hasMore: false,
    };
  }
  if (method in results) return results[method];
  throw new Error(`unexpected read ${method}`);
};

beforeEach(() => {
  const location = { assign: () => undefined, hash: '#/volume' };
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

async function mount(hash = '#/volume') {
  const stand = fakePhone(handler);
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(
      stand.wrap(
        <VolumePage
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

const textOf = (node: ReactTestInstance | string): string =>
  typeof node === 'string' ? node : node.children.map(textOf).join('');

describe('Volume page', () => {
  it('asks for the last twelve months by month and stacks the answer’s cells', async () => {
    const { root, stand } = await mount();
    expect(stand.callsOf('fitness.totals')[0]?.params).toMatchObject({
      bucket: 'month',
      sportFamilies: [],
    });
    const chart = root.root.findByType(Chart).props;
    expect(chart.kind).toBe('stacked');
    expect(chart.series.map((s: { name: string; values: number[] }) => [s.name, s.values])).toEqual(
      [
        ['connectPage.families.ride', [3, 0]],
        ['connectPage.families.run', [1, 0.5]],
      ]
    );
    expect(chart.categories[1]).toContain('connectPage.volume.soFar');
  });

  it('draws the table row of each bucket from the answer’s total and marks the partial one', async () => {
    const { root } = await mount();
    const rows = root.root.findAll((n) => n.type === 'tr' && n.props['data-partial'] !== undefined);
    expect(rows).toHaveLength(1);
    expect(textOf(rows[0]!)).toContain('connectPage.volume.soFar');
    const table = textOf(root.root.findByProps({ id: 'volume' }));
    expect(table).toContain('4 h 00 min');
    expect(table).toContain('100.0 km');
    expect(table).toContain('800 m');
  });

  it('asks the feed for a bucket’s days and families when Enter opens it', async () => {
    const { root, stand } = await mount('#/volume?families=ride,run');
    const press = async (key: string) => {
      const handle = root.root
        .findByType(Chart)
        .findAll((n) => typeof n.type === 'string' && typeof n.props.onKeyDown === 'function')[0]!;
      await act(async () => {
        handle.props.onKeyDown({ key, preventDefault: () => undefined });
      });
    };
    await press('ArrowRight');
    await press('Enter');
    await settle();
    const ask = stand.callsOf('feed.page').at(-1)?.params as Record<string, unknown>;
    expect(ask).toMatchObject({
      sportFamilies: ['ride', 'run'],
      oldestTs: expect.any(Number),
      newestTs: expect.any(Number),
    });
    expect(textOf(root.root.findByProps({ id: 'volume-bucket-panel' }))).toContain('Morning ride');
  });
});

describe('the Volume page over a range part of which is not on the phone', () => {
  /**
   * Scenario: a first sync holds 90 days, and the athlete opens Volume on the last twelve months.
   * The read says the range is not fully downloaded. Months with activities draw, and the months
   * not on the phone read as empty or short with nothing to say so.
   *
   * Expected behaviour: a note above the chart and the table says part of the range is not on the
   * phone, and a range with nothing held keeps its empty state and no note.
   */

  afterEach(() => {
    served = totals;
  });

  it('notes above the chart that part of the range is not on the phone', async () => {
    served = { ...totals, coverage: 'notFetched' };
    const { root } = await mount();
    const notes = root.root.findAll(
      (node) => node.type === 'p' && node.props.id === 'volume-not-fetched-part'
    );
    expect(notes).toHaveLength(1);
    expect(textOf(notes[0]!)).toContain('connectPage.volume.notFetchedPart');
    const main = root.root.findByProps({ className: 'volume-main' });
    expect((main.children[0] as ReactTestInstance).props.id).toBe('volume-not-fetched-part');
    expect(root.root.findAllByType(Chart)).toHaveLength(1);
  });

  it('keeps the empty state and no note when nothing in the range is held', async () => {
    served = {
      ...totals,
      coverage: 'notFetched',
      buckets: totals.buckets.map((bucket) => ({
        ...bucket,
        cells: [],
        total: figures(),
      })),
    };
    const { root } = await mount();
    expect(
      root.root.findAll((node) => node.props.id === 'volume-not-fetched-part')
    ).toHaveLength(0);
    expect(
      root.root.findAll((node) => node.props.title === 'connectPage.volume.notFetched').length
    ).toBeGreaterThan(0);
  });

  it('notes nothing for a range the phone has in full', async () => {
    const { root } = await mount();
    expect(
      root.root.findAll((node) => node.props.id === 'volume-not-fetched-part')
    ).toHaveLength(0);
  });
});
