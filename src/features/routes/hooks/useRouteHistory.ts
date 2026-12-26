/**
 * A route's history for its history card, newest first, read a page at a time. The detail read
 * carries only how many changes there are, so the card that lists them reads them itself.
 */

import { useCallback, useMemo, useState } from 'react';
import { routes } from 'veloqrs';
import { attemptEngineRead } from '@/shared/native/engineError';
import { useEngineRead } from '@/shared/native/useEngineSubscription';
import type { RouteHistoryEvent } from '@/shared/ledger/routeChangeCopy';

/** Lines per page. */
const ROUTE_HISTORY_PAGE = 20;

/** A focused change further back than this many pages is not chased. */
const MAX_PAGES = 50;

interface RouteHistory {
  events: RouteHistoryEvent[];
  /** Older changes are left to read. */
  more: boolean;
  /** Reads the next page of older changes. */
  showOlder: () => void;
}

const EMPTY: RouteHistoryEvent[] = [];

/**
 * The route's history, as many pages as the athlete asked for, and as many more as it takes to
 * reach `focusEventId` when the card was opened on that change.
 */
export function useRouteHistory(
  routeId: string | undefined,
  focusEventId?: number | undefined
): RouteHistory {
  const [pagesWanted, setPagesWanted] = useState(1);
  const read = useEngineRead(['groups'], [routeId, pagesWanted, focusEventId]);
  const { events, more, pages } = useMemo(() => {
    if (!routeId) return { events: EMPTY, more: false, pages: 0 };
    const result = read(() =>
      attemptEngineRead(() => {
        const listed: RouteHistoryEvent[] = [];
        let before: number | undefined;
        let pages = 0;
        do {
          const page = routes.getRouteHistory(routeId, before, ROUTE_HISTORY_PAGE);
          if (!page) break;
          listed.push(...page.events);
          before = page.nextBefore ?? undefined;
          pages += 1;
        } while (
          before !== undefined &&
          pages < MAX_PAGES &&
          (pages < pagesWanted ||
            (focusEventId !== undefined && !listed.some((e) => e.id === focusEventId)))
        );
        return { events: listed, more: before !== undefined, pages };
      })
    );
    // empty-on-error: the card still draws the route's departure, which the detail read reports.
    return result.ok ? result.value : { events: EMPTY, more: false, pages: 0 };
  }, [routeId, read, pagesWanted, focusEventId]);
  // A focused change may have read past the pages asked for, so the next page follows those.
  const showOlder = useCallback(
    () => setPagesWanted(Math.max(pagesWanted, pages) + 1),
    [pagesWanted, pages]
  );
  return { events, more, showOlder };
}
