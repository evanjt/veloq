/**
 * Scenario: the address of the activities page names a row that sits on the third page of the
 * list, as it does after Back from that row's page.
 *
 * Expected behaviour: the page asks the phone for pages until that row is loaded, and stops
 * there.
 */

import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { FEED_PAGE_SIZE } from '../../../web/connect/link';
import { FeedPage } from '../../../web/connect/pages/Feed';
import { parse } from '../../../web/connect/router';
import type { Session, Snapshot } from '../../../web/connect/session';
import { fakePhone } from '../__shared__/connectPhone';

jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en-GB' } }),
}));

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

beforeEach(() => {
  (globalThis as { window?: unknown }).window = {
    innerWidth: 1280,
    location: { hash: '#/activities', assign: () => undefined },
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  };
  (globalThis as { document?: unknown }).document = {
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  };
});
afterEach(() => {
  delete (globalThis as { window?: unknown }).window;
  delete (globalThis as { document?: unknown }).document;
});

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
