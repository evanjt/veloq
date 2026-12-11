/**
 * Scenario: the activities table lists more rows than the compare view can hold, and the
 * athlete chooses every row with Select all.
 *
 * Expected behaviour: the selection is every row, so a bulk export names every selected
 * activity: to the export builder on a phone that estimates an export, row by row on one that
 * does not. The compare pane holds the rows its cap allows and names the others as left out.
 */

import { useEffect, useState } from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import { MAX_COMPARED } from '../../../web/connect/compare';
import { exportRequestOf } from '../../../web/connect/exportBuilder';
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
      options && 'names' in options ? `${key}:${String(options.names)}` : key,
    i18n: { language: 'en-GB' },
  }),
}));

jest.mock('../../../web/connect/download', () => ({
  ...jest.requireActual('../../../web/connect/download'),
  saveBytes: jest.fn(),
}));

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

/** Every method, or every method but the export builder's estimate. */
const ALL = { includes: () => true } as unknown as readonly string[];
const BEFORE_BUILDER = {
  includes: (method: string) => method !== 'export.estimate',
} as unknown as readonly string[];

async function mountSelectedAll(methods: readonly string[] = ALL) {
  const stand = fakePhone(handler, methods);
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(stand.wrap(<Shell />), { createNodeMock: () => ({}) });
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
