/**
 * Scenario: a ride filter matches 109 activities and the feed holds the first page of 100. The
 * athlete presses Select all, then Select all matching, then Export GPX.
 *
 * Expected behaviour: the bar offers the wider scope, and the export builder opens with every
 * matching activity, not only the rows on screen. Unticking a row drops the scope.
 */

import { useEffect, useState } from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import { saveText } from '../../../web/connect/download';
import { exportRequestOf } from '../../../web/connect/exportBuilder';
import { FeedPage } from '../../../web/connect/pages/Feed';
import { parse } from '../../../web/connect/router';
import type { Session, Snapshot } from '../../../web/connect/session';
import { card, newestFirst } from '../__shared__/connectDemoBase';
import { demoResults } from '../__shared__/connectDemoLibrary';
import { inertNode } from '../__shared__/connectKit';
import { fakePhone } from '../__shared__/connectPhone';

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options && 'names' in options
        ? `${key}:${String(options.names)}`
        : options && 'action' in options
          ? `${key}:${String(options.action)}`
          : key,
    i18n: { language: 'en-GB' },
  }),
}));

jest.mock('../../../web/connect/download', () => ({
  ...jest.requireActual('../../../web/connect/download'),
  saveBytes: jest.fn(),
  saveText: jest.fn(),
}));

const results = demoResults() as unknown as Record<string, unknown>;
const MATCHES = 109;
const PAGE = 100;
const ROWS = Array.from({ length: MATCHES }, (_, at) => ({
  ...newestFirst[at % newestFirst.length]!,
  id: `ride-${at}`,
}));

let editCard: ((row: ReturnType<typeof card>) => ReturnType<typeof card>) | null = null;

const handler = (method: string, params: object) => {
  if (method === 'feed.page') {
    const { offset, limit } = params as { offset: number; limit: number };
    const slice = ROWS.slice(offset, offset + Math.min(limit, PAGE));
    return {
      cards: slice.map(card).map((row) => (editCard ? editCard(row) : row)),
      previews: [],
      hasMore: offset + slice.length < MATCHES,
      matchedCount: MATCHES,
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

/** The page as the shell draws it: the route follows the address. */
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

const textOf = (node: ReactTestInstance | string): string =>
  typeof node === 'string' ? node : node.children.map(textOf).join('');

const buttonNamed = (root: ReactTestRenderer, label: string) =>
  root.root.findAll((node) => node.type === 'button' && textOf(node) === label)[0]!;

async function mountSelectedAll() {
  const stand = fakePhone(handler);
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

/** The activities the export builder was opened with; the phone is asked for none row by row. */
const exportedIds = (stand: ReturnType<typeof fakePhone>) => {
  expect(stand.callsOf('export.activityGpx')).toHaveLength(0);
  return [...(exportRequestOf(parse(hash)).keys ?? [])];
};

describe('select all on a paged feed', () => {
  it('exports only the held rows until the matching scope is chosen', async () => {
    const { root, stand } = await mountSelectedAll();
    await act(async () => {
      buttonNamed(root, 'connectPage.export.bulkGpxCount').props.onClick();
    });
    await settle();
    expect(exportedIds(stand)).toHaveLength(PAGE);
    root.unmount();
  });

  it('exports every matching activity after Select all matching', async () => {
    const { root, stand } = await mountSelectedAll();
    await act(async () => {
      buttonNamed(root, 'connectPage.table.selectMatching').props.onClick();
    });
    await settle();
    await act(async () => {
      buttonNamed(
        root,
        'connectPage.table.actionOnMatching:connectPage.export.bulkGpx'
      ).props.onClick();
    });
    await settle();
    expect(exportedIds(stand).sort()).toEqual(ROWS.map((row) => row.id).sort());
    root.unmount();
  });

  it('drops the scope when a row is unticked', async () => {
    const { root, stand } = await mountSelectedAll();
    await act(async () => {
      buttonNamed(root, 'connectPage.table.selectMatching').props.onClick();
    });
    await settle();
    const box = root.root.findAll(
      (node) => node.type === 'input' && node.props['data-row-box'] && node.props.checked
    )[0]!;
    await act(async () => {
      box.props.onChange({ target: { checked: false }, stopPropagation: () => undefined });
    });
    await settle();
    await act(async () => {
      buttonNamed(root, 'connectPage.export.bulkGpxCount').props.onClick();
    });
    await settle();
    expect(exportedIds(stand)).toHaveLength(PAGE - 1);
    root.unmount();
  });
});

describe('the table saved as CSV', () => {
  afterEach(() => {
    editCard = null;
  });

  it('writes the name, the sport and the labels of each row, with a label guarded as text', async () => {
    editCard = (row) => ({
      ...row,
      name: 'Morning loop',
      sportType: 'Run',
      labels: ['=1+1', 'Race'],
    });
    hash = '#/activities?columns=name,sport,labels';
    const stand = fakePhone(handler);
    let root!: ReactTestRenderer;
    await act(async () => {
      root = create(stand.wrap(<Shell />), { createNodeMock: inertNode });
    });
    await settle();
    await act(async () => {
      buttonNamed(root, 'connectPage.table.saveCsv').props.onClick();
    });
    await settle();
    const text = jest.mocked(saveText).mock.calls.at(-1)![2];
    const [head, first] = text.split('\r\n');
    expect(head).toBe(
      'connectPage.columns.name,connectPage.columns.sport,connectPage.columns.labels'
    );
    expect(first).toBe('Morning loop,activityTypes.Run,"\'=1+1, Race"');
    root.unmount();
  });
});
