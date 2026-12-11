/**
 * Scenario: the activities table shows a foot row that totals what is listed, and when rows are
 * selected, totals what is selected.
 *
 * Expected behaviour: the foot reads the phone's totals for the filter in force, each figure
 * under its column, and a figure only some rows carry says how many of the rows it adds up. While
 * rows are selected the foot reads those rows; with every match selected it reads the match. A
 * changed selection asks the selection, and clearing it reads the filter again without a new ask.
 */

import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import { km } from '../../../web/connect/format';
import { FeedPage } from '../../../web/connect/pages/Feed';
import { parse } from '../../../web/connect/router';
import type { Session, Snapshot } from '../../../web/connect/session';
import { card, newestFirst } from '../__shared__/connectDemoBase';
import { demoResults } from '../__shared__/connectDemoLibrary';
import { fakePhone } from '../__shared__/connectPhone';

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options ? `${key}:${Object.values(options).join('/')}` : key,
    i18n: { language: 'en-GB' },
  }),
}));

const results = demoResults() as unknown as Record<string, unknown>;
const ROWS = newestFirst.slice(0, 12);
const MATCHED = 40;

const FILTER_TOTALS = {
  count: MATCHED,
  distance: { sum: 52_000, rows: MATCHED },
  movingTime: { sum: 90_000, rows: MATCHED },
  elapsedTime: { sum: 95_000, rows: MATCHED },
  climb: { sum: 1_800, rows: 36 },
  load: { sum: 610, rows: MATCHED },
  calories: { sum: 0, rows: 0 },
};

const SELECTED_TOTALS = {
  count: 2,
  distance: { sum: 7_500, rows: 2 },
  movingTime: { sum: 2_400, rows: 2 },
  elapsedTime: { sum: 2_500, rows: 2 },
  climb: { sum: 0, rows: 0 },
  load: { sum: 80, rows: 1 },
  calories: { sum: 0, rows: 0 },
};

const handler = (method: string, params: object) => {
  if (method === 'feed.page') {
    return {
      cards: ROWS.map(card),
      previews: [],
      hasMore: true,
      matchedCount: MATCHED,
      familyCounts: [{ family: 'ride', count: 9 }],
    };
  }
  if (method === 'feed.totals') {
    const { ids } = params as { ids: string[] | null };
    return ids === null ? FILTER_TOTALS : SELECTED_TOTALS;
  }
  if (method in results) return results[method];
  throw new Error(`unexpected read ${method}`);
};

beforeEach(() => {
  const location = { hash: '#/activities', assign: () => undefined };
  (globalThis as { location?: unknown }).location = location;
  (globalThis as { window?: unknown }).window = {
    innerWidth: 1440,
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

async function mount() {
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

/** The foot cell that sits under the header cell whose label is `label`. */
function totalUnder(root: ReactTestInstance, label: string): string {
  const head = hosts(root, (node) => node.type === 'tr' && node.parent?.type === 'thead')[0];
  const foot = hosts(root, (node) => node.type === 'tr' && node.parent?.type === 'tfoot')[0];
  expect(head === undefined || foot === undefined).toBe(false);
  const at = head!.children.findIndex((node) => textOf(node as ReactTestInstance).includes(label));
  expect(at).toBeGreaterThanOrEqual(0);
  return textOf(foot!.children[at] as ReactTestInstance);
}

function rowBoxes(root: ReactTestInstance) {
  return hosts(
    root,
    (node) =>
      node.type === 'input' &&
      node.props.type === 'checkbox' &&
      node.props['data-row-box'] !== undefined
  );
}

describe('the activities table foot', () => {
  it('reads the filter totals once, figure by figure under the columns', async () => {
    const { root, stand } = await mount();
    const asks = stand.callsOf('feed.totals');
    expect(asks.length).toBe(1);
    expect(asks[0]!.params).toMatchObject({ ids: null, needle: '' });
    expect(kit(root.root, 'table-foot').map(textOf)).toEqual([
      `connectPage.library.count:${MATCHED}`,
    ]);
    expect(totalUnder(root.root, 'connectPage.columns.distance')).toBe(km(52_000));
    expect(totalUnder(root.root, 'connectPage.columns.climb')).toContain('1800 m');
    expect(totalUnder(root.root, 'connectPage.columns.climb')).toContain(
      'connectPage.table.carried:36/40'
    );
    expect(
      kit(root.root, 'table-total')
        .map(textOf)
        .filter((text) => text !== '').length
    ).toBe(4);
    root.unmount();
  });

  it('reads the selection while rows are selected, and the filter again when cleared', async () => {
    const { root, stand } = await mount();
    const [first, second] = rowBoxes(root.root);
    await act(async () => {
      first!.props.onChange({ target: first, nativeEvent: {} });
    });
    await act(async () => {
      second!.props.onChange({ target: second, nativeEvent: {} });
    });
    await settle();
    expect(kit(root.root, 'table-foot').map(textOf)).toEqual(['connectPage.table.selected:2']);
    expect(totalUnder(root.root, 'connectPage.columns.distance')).toBe(km(7_500));
    const selectedAsks = stand.callsOf('feed.totals').filter((call) => {
      const { ids } = call.params as { ids: string[] | null };
      return ids !== null;
    });
    expect(selectedAsks.at(-1)!.params).toMatchObject({ ids: [ROWS[0]!.id, ROWS[1]!.id] });

    const clear = hosts(root.root, (node) => node.type === 'button').find(
      (node) => textOf(node) === 'connectPage.table.clearSelection'
    );
    expect(clear === undefined).toBe(false);
    await act(async () => {
      clear!.props.onClick();
    });
    await settle();
    expect(kit(root.root, 'table-foot').map(textOf)).toEqual([
      `connectPage.library.count:${MATCHED}`,
    ]);
    expect(totalUnder(root.root, 'connectPage.columns.distance')).toBe(km(52_000));
    const filterAsks = stand.callsOf('feed.totals').filter((call) => {
      const { ids } = call.params as { ids: string[] | null };
      return ids === null;
    });
    expect(filterAsks.length).toBe(1);
    root.unmount();
  });

  it('reads the match, not the rows, once every match is selected', async () => {
    const { root, stand } = await mount();
    const [headerBox] = hosts(
      root.root,
      (node) =>
        node.type === 'input' &&
        node.props.type === 'checkbox' &&
        node.props['aria-label'] === 'connectPage.table.selectAll'
    );
    expect(headerBox === undefined).toBe(false);
    await act(async () => {
      headerBox!.props.onChange({ target: headerBox, nativeEvent: {} });
    });
    await settle();
    const widen = hosts(root.root, (node) => node.type === 'button').find(
      (node) => textOf(node) === `connectPage.table.selectMatching:${MATCHED}`
    );
    expect(widen === undefined).toBe(false);
    await act(async () => {
      widen!.props.onClick();
    });
    await settle();
    expect(kit(root.root, 'table-foot').map(textOf)).toEqual([
      `connectPage.library.count:${MATCHED}`,
    ]);
    expect(totalUnder(root.root, 'connectPage.columns.distance')).toBe(km(52_000));
    expect(
      stand.callsOf('feed.totals').some((call) => (call.params as { ids: unknown }).ids !== null)
    ).toBe(true);
    root.unmount();
  });
});
