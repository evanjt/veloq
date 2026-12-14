/**
 * Scenario: a filter matches more activities than one page of the feed holds.
 *
 * Expected behaviour: the collector asks the phone page by page with the filter's own fields
 * until a page says there is no more, and returns every card in the order the phone gave them.
 */

import { collectMatching } from '../../../web/connect/feedReads';
import { FEED_PAGE_SIZE, feedPageAsk, type FeedFilter } from '../../../web/connect/feedReads';

const filter: FeedFilter = { families: ['ride'], needle: 'loop', oldestTs: 5, minDistance: 1000 };

const pageOf = (offset: number, count: number, hasMore: boolean) => ({
  cards: Array.from({ length: count }, (_, at) => ({
    id: `a${offset + at}`,
    name: `Ride ${offset + at}`,
  })),
  hasMore,
});

describe('collecting every matching activity', () => {
  it('pages until hasMore is false and keeps phone order', async () => {
    const asked: object[] = [];
    const queries = {
      fetch: async (_method: string, args: { offset: number }) => {
        asked.push(args);
        if (args.offset === 0) return pageOf(0, FEED_PAGE_SIZE, true);
        if (args.offset === FEED_PAGE_SIZE) return pageOf(FEED_PAGE_SIZE, FEED_PAGE_SIZE, true);
        return pageOf(2 * FEED_PAGE_SIZE, 9, false);
      },
    };
    const cards = await collectMatching(queries as never, filter);
    expect(cards).toHaveLength(2 * FEED_PAGE_SIZE + 9);
    expect(cards.map((card) => card.id)).toEqual(
      Array.from({ length: 2 * FEED_PAGE_SIZE + 9 }, (_, at) => `a${at}`)
    );
    expect(asked).toEqual([0, 1, 2].map((page) => feedPageAsk(filter, page * FEED_PAGE_SIZE)));
  });

  vaultIt('stops after a page that holds nothing more', async () => {
    const queries = { fetch: async () => pageOf(0, 0, false) };
    expect(await collectMatching(queries as never, filter)).toEqual([]);
  });
});
