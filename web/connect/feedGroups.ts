// The groups of the Activities table when it is grouped by label: which heads the engine's label
// totals give, and the rows each open head lists, read through `feed.page` with the group's label
// in the filter.

import { useMemo, useState } from 'react';

import type { Card } from './feedReads';
import { FEED_PAGE_SIZE, feedPageAsk, feedRows, groupFilter, type FeedFilter } from './link';
import type { FfiFeedLabelTotals, FfiFeedTotals, Methods } from './schema';
import { useReads } from './useRead';

/** One head of the grouped table: a label, or the activities with none. */
export type LabelGroup = {
  key: string;
  /** The label as the library spells it; null for the unlabelled group. */
  label: string | null;
  totals: FfiFeedTotals;
};

/** The key of the group of the activities that carry no label. */
const UNLABELLED_GROUP = 'none';

/**
 * The heads in the order the engine answered them, the unlabelled group last. A group with no
 * activity under the current filter has no head.
 */
export function labelGroups(answer: FfiFeedLabelTotals | undefined): LabelGroup[] {
  if (answer === undefined) return [];
  const named = answer.labels.map((group) => ({
    key: `label:${group.label}`,
    label: group.label,
    totals: group.totals,
  }));
  const none = { key: UNLABELLED_GROUP, label: null, totals: answer.unlabelled };
  return [...named, none].filter((group) => group.totals.count > 0);
}

type Page = Methods['feed.page']['result'];

/**
 * The rows of every open group, a page at a time. A group's pages are asked under the page's own
 * filter, sort included, so a change to either asks every open group again.
 */
export function useGroupRows(
  filter: FeedFilter,
  open: readonly LabelGroup[]
): {
  rows: Readonly<Record<string, Card[]>>;
  more: boolean;
  loadMore: () => void;
} {
  const filterKey = JSON.stringify(filter);
  const [grown, setGrown] = useState<{ key: string; pages: Record<string, number> }>({
    key: filterKey,
    pages: {},
  });
  const pagesOf = (group: LabelGroup) =>
    grown.key === filterKey ? (grown.pages[group.key] ?? 1) : 1;
  const asks = open.flatMap((group) =>
    Array.from({ length: pagesOf(group) }, (_, at) => ({
      method: 'feed.page',
      args: feedPageAsk(groupFilter(filter, group.label), at * FEED_PAGE_SIZE),
    }))
  );
  const states = useReads(asks) as readonly { data?: Page }[];
  const held = useMemo(() => {
    const rows: Record<string, Card[]> = {};
    const more: string[] = [];
    let at = 0;
    for (const group of open) {
      let cards: Card[] = [];
      let last: Page | undefined;
      for (let page = 0; page < pagesOf(group); page += 1) {
        const data = states[at]?.data;
        at += 1;
        if (!data) continue;
        cards = feedRows(cards, data.cards as Card[], page * FEED_PAGE_SIZE);
        last = data;
      }
      rows[group.key] = cards;
      if (last?.hasMore) more.push(group.key);
    }
    return { rows, more };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [states, open, grown, filterKey]);
  const loadMore = () => {
    setGrown((previous) => {
      const pages = previous.key === filterKey ? { ...previous.pages } : {};
      for (const key of held.more) pages[key] = (pages[key] ?? 1) + 1;
      return { key: filterKey, pages };
    });
  };
  return { rows: held.rows, more: held.more.length > 0, loadMore };
}
