// The routes screen read for a whole collection: page after page at the engine's
// cap, offsets advancing, until the list in view has no more, held as one answer.
// The sort and the search stay the engine's, asked for the collection from its
// first page.

import { useMemo, useState } from 'react';

import type { ReadState } from './query';
import { joined, moreAfter, type Kind, type Query, type Screen } from './routesList';
import { useQueries, useReads, type Read } from './useRead';

/**
 * The whole collection of one list. `ask` gives the query of a page; with `null` nothing
 * is asked. The answer is the pages held so far, so rows show while later pages arrive.
 */
export function useWholeScreen(kind: Kind, ask: ((at: number) => Query) | null): Read<Screen> {
  const client = useQueries();
  const key = ask ? JSON.stringify(ask(0)) : '';
  const [grown, setGrown] = useState({ key, count: 1 });
  const count = grown.key === key ? grown.count : 1;
  const asks = ask
    ? Array.from({ length: count }, (_, at) => ({ method: 'routes.screen', args: ask(at) }))
    : [];
  const states = useReads(asks) as readonly ReadState<Screen>[];

  // The next page is asked as soon as the last one asked has answered with more behind it.
  const last = states[count - 1]?.data;
  if (last && moreAfter(last, kind)) setGrown({ key, count: count + 1 });

  const held = useMemo(() => {
    const pages: Screen[] = [];
    for (const state of states) {
      if (!state.data) break;
      pages.push(state.data);
    }
    return pages.length > 0 ? joined(pages) : undefined;
  }, [states]);

  const failed = states.find((state) => state.error !== null);
  return {
    data: held,
    loading: states.some((state) => state.loading),
    refreshing: states.some((state) => state.refreshing),
    error: failed?.error ?? null,
    retry: () => {
      asks.forEach((one, at) => {
        if (states[at]?.error) client.retry(one.method as 'routes.screen', one.args as never);
      });
    },
  };
}
