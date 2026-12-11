/**
 * Scenario: two of the listed activities failed their last download. The athlete selects both
 * and fetches them again; the phone fetches one and the other still fails.
 *
 * Expected behaviour: the failed rows are marked with the engine's message, Fetch again is
 * offered only with a failed row selected, the bar shows the progress and a stop, and the row
 * that still fails stays selected.
 */

import { useEffect, useState } from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import { FeedPage } from '../../../web/connect/pages/Feed';
import { listPageActions } from '../../../web/connect/paletteActions';
import { parse } from '../../../web/connect/router';
import type { Session, Snapshot } from '../../../web/connect/session';
import { listShortcuts } from '../../../web/connect/shortcuts';
import { card, newestFirst } from '../__shared__/connectDemoBase';
import { demoResults } from '../__shared__/connectDemoLibrary';
import { fakePhone } from '../__shared__/connectPhone';

jest.mock('react-i18next', () => ({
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
}));

const results = demoResults() as unknown as Record<string, unknown>;
const FAULT = 'The source refused the file';
const ROWS = Array.from({ length: 4 }, (_, at) => ({
  ...newestFirst[at % newestFirst.length]!,
  id: `ride-${at}`,
}));

let failing = new Set<string>();
let progress = { running: true, done: 0, failed: 0, left: 2 };

const handler = (method: string, params: object) => {
  if (method === 'feed.page') {
    return {
      cards: ROWS.map((row) => ({
        ...card(row),
        syncFailure: failing.has(row.id) ? { message: FAULT, failedAt: 1 } : null,
      })),
      previews: [],
      hasMore: false,
      matchedCount: ROWS.length,
      familyCounts: [],
    };
  }
  if (method === 'activity.readyMany') return { ok: true };
  if (method === 'activity.stopReadyMany') return { ok: true };
  if (method === 'status.backgroundJobs') return { runs: [], readyMany: progress };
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

beforeEach(() => {
  jest.useFakeTimers();
  failing = new Set(['ride-0', 'ride-1']);
  progress = { running: true, done: 0, failed: 0, left: 2 };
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
  jest.useRealTimers();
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
  root.root.findAll((node) => node.type === 'button' && textOf(node) === label)[0];

const boxOf = (root: ReactTestRenderer, id: string) =>
  root.root.findAll((node) => node.type === 'input' && node.props['data-row-box'] !== undefined)[
    ROWS.findIndex((row) => row.id === id)
  ]!;

const marks = (root: ReactTestRenderer) =>
  root.root.findAll((node) => node.type === 'span' && node.props['data-attention'] !== undefined);

async function mount() {
  const stand = fakePhone(handler);
  let root!: ReactTestRenderer;
  await act(async () => {
    root = create(stand.wrap(<Shell />), { createNodeMock: () => ({}) });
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

describe('rows that need attention on Activities', () => {
  it('marks the failed rows with the engine message', async () => {
    const { root } = await mount();
    const found = marks(root);
    expect(found).toHaveLength(2);
    expect(found.map((node) => node.props.title)).toEqual([FAULT, FAULT]);
    root.unmount();
  });

  it('offers Fetch again only while a failed row is selected', async () => {
    const { root } = await mount();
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
    const { root, stand } = await mount();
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
