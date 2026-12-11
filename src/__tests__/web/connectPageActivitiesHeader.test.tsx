/**
 * Scenario: the activities page opens on a library of a dozen activities.
 *
 * Expected behaviour: the page is the list. Its one header row holds the filter row at the left
 * (the text filter, the period, the sport chips and Add filter) and Views, Import and More at the
 * right. No figure the Fitness page owns sits above the list, so the page never asks for the week or
 * wellness summary. The table carries no bar of its own while nothing is selected, a selection
 * brings the selection bar, and the foot under the rows counts the activities the filter matches.
 */

import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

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
      options && 'count' in options ? `${key}:${String(options.count)}` : key,
    i18n: { language: 'en-GB' },
  }),
}));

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

describe('the activities page header and table', () => {
  vaultIt('asks for no summary and draws no figure above the list', async () => {
    const { root, stand } = await mount();
    expect(stand.callsOf('feed.summary')).toEqual([]);
    expect(stand.callsOf('feed.sparklines')).toEqual([]);
    expect(hosts(root.root, (node) => node.props.id === 'summary').length).toBe(0);
    expect(kit(root.root, 'stat-tile').length).toBe(0);
    root.unmount();
  });

  vaultIt(
    'puts the filter row at the start of the header and Views, Import and More at its end',
    async () => {
      const { root } = await mount();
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
      const { root } = await mount();
      expect(kit(root.root, 'table-bar').length).toBe(0);
      const feet = kit(root.root, 'table-foot');
      expect(feet.length).toBe(1);
      expect(textOf(feet[0]!)).toBe(`connectPage.library.count:${MATCHED}`);
      root.unmount();
    }
  );

  vaultIt('brings the selection bar while a row is selected', async () => {
    const { root } = await mount();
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
