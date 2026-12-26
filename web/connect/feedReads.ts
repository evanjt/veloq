// What the activities page reads: the pages of the list under one filter, the
// chips under each card and the figures of the card pointed at. Each is a read
// of the query layer, so two views of the same filter share its answers and a
// changed filter reads only what it has not.

import { useEffect, useMemo, useState } from 'react';

import type { QueryClient, ReadState } from './query';
import type { FfiActivitySyncFailure, FfiCadenceUnit, FfiStubVerdict, Methods } from './schema';
import { useQueries, useRead, useReads } from './useRead';

/** What the phone serves for one activity in the list. */
export type Card = {
  id: string;
  name: string;
  startDateLocal?: string;
  sportType?: string | null;
  /** Whether the activity recorded a track. */
  hasGps?: boolean;
  distance?: number | null;
  movingTime?: number | null;
  elevationGain?: number | null;
  avgHr?: number | null;
  avgPower?: number | null;
  trainingLoad?: number | null;
  /** The further stored figures a column of the table shows. */
  averageSpeed?: number | null;
  averagePaceMetricText?: string | null;
  averagePaceImperialText?: string | null;
  maxHr?: number | null;
  normalisedPower?: number | null;
  intensity?: number | null;
  cadence?: number | null;
  cadenceUnit?: string | null;
  calories?: number | null;
  averageWeatherTemp?: number | null;
  elapsedTime?: number | null;
  effort?: number | null;
  feel?: number | null;
  /** The labels the athlete put on the activity, as the library spells them. */
  labels?: string[];
  /** The fault the last download met, in the engine's words. */
  syncFailure?: FfiActivitySyncFailure | null;
  /** Whether the source serves the activity as a stub, and what is offered for it. */
  stub?: FfiStubVerdict;
};

/** What the phone serves for one activity's summary. */
export type Detail = {
  id: string;
  movingTime?: number | null;
  elapsedTime?: number | null;
  averageSpeed?: number | null;
  /** The average the activity screen shows: distance over moving time when there is one. */
  shownAverageSpeed?: number | null;
  maxSpeed?: number | null;
  /** The shown average as a pace, for a sport the phone writes as pace. */
  shownAveragePaceMetricText?: string | null;
  shownAveragePaceImperialText?: string | null;
  /** The top speed as a pace, for a sport the phone writes as pace. */
  maxPaceMetricText?: string | null;
  maxPaceImperialText?: string | null;
  cadenceUnit?: FfiCadenceUnit;
};

export type FeedReads = {
  cards: Card[];
  /** Whether the phone holds more cards past those listed. */
  more: boolean;
  loadMore: () => void;
  /** The first page: loading, or the error that left the list empty. */
  first: ReadState<unknown> & { retry: () => void };
  /** Stored activities per sport family under the search and window; a family with none is absent. */
  familyCounts: Readonly<Partial<Record<string, number>>>;
  /** The activities the filter's text leaves under the chips and window; undefined until the phone answers. */
  matched: number | undefined;
  /** The activities the same chips and window leave without the text; undefined until the phone answers. */
  total: number | undefined;
  /** The chips under each card, by card id. */
  highlights: Readonly<Record<string, string[]>>;
  /** Each card's preview line, base64, by card id. */
  previews: Readonly<Record<string, string>>;
};

/**
 * Every activity the filter matches, read page by page until the phone says there are no more.
 * It asks the query layer, so the pages the list already holds are not read twice, and it
 * returns the whole match in the phone's order rather than the rows on screen.
 */
export async function collectMatching(client: QueryClient, filter: FeedFilter): Promise<Card[]> {
  let cards: Card[] = [];
  for (let offset = 0; ; offset += FEED_PAGE_SIZE) {
    const page = await client.fetch('feed.page', feedPageAsk(filter, offset));
    cards = feedRows(cards, page.cards as Card[], offset);
    if (!page.hasMore || page.cards.length === 0) return cards;
  }
}

/** The pages the feed must hold for the row at `index` to be among them; one with no place. */
export function pagesHolding(index: number | null): number {
  return index === null ? 1 : Math.max(1, Math.ceil((index + 1) / FEED_PAGE_SIZE));
}

// Where each row the page pointed at sat in the list under each filter, so a remount (Back from
// a detail page) asks for the pages that hold it at once.
const places = new Map<string, number>();
const placeKey = (filterKey: string, id: string) => `${filterKey}\n${id}`;

/**
 * The feed under `filter`, growing a page at a time. With `focusId` it starts at the pages that
 * held that row when it was last seen, and keeps growing until the row is loaded or the phone
 * has no more.
 */
export function useFeed(filter: FeedFilter, focusId: string | null = null): FeedReads {
  const client = useQueries();
  const filterKey = JSON.stringify(filter);
  const [grown, setGrown] = useState(() => ({
    key: filterKey,
    pages: pagesHolding(
      focusId === null ? null : (places.get(placeKey(filterKey, focusId)) ?? null)
    ),
  }));
  const pages = grown.key === filterKey ? grown.pages : 1;

  const asks = Array.from({ length: pages }, (_, at) => ({
    method: 'feed.page',
    args: feedPageAsk(filter, at * FEED_PAGE_SIZE),
  }));
  const states = useReads(asks) as readonly ReadState<Methods['feed.page']['result']>[];

  const { cards, previews, ids } = useMemo(() => {
    let rows: Card[] = [];
    const lines: Record<string, string> = {};
    states.forEach((state, at) => {
      if (!state.data) return;
      rows = feedRows(rows, state.data.cards as Card[], at * FEED_PAGE_SIZE);
      for (const preview of state.data.previews) lines[preview.activityId] = preview.encodedCoords;
    });
    return { cards: rows, previews: lines, ids: rows.map((row) => row.id) };
  }, [states]);

  const chipStates = useReads(
    states.map((state) =>
      state.data && state.data.cards.length > 0
        ? { method: 'feed.highlights', args: { ids: state.data.cards.map((card) => card.id) } }
        : null
    )
  ) as readonly ReadState<Methods['feed.highlights']['result']>[];
  const highlights = useMemo(() => {
    let held: Record<string, string[]> = {};
    chipStates.forEach((state, at) => {
      const page = states[at]?.data;
      if (state.data && page) {
        held = feedChips(
          held,
          page.cards.map((card) => card.id),
          state.data
        );
      }
    });
    return held;
  }, [chipStates, states]);

  const idsKey = ids.join('\n');
  useEffect(() => {
    // An activity's stored series is kept only while the list carries it.
    client.keepOnly(idsKey === '' ? [] : idsKey.split('\n'));
  }, [client, idsKey]);

  const firstPage = states[0]?.data;
  const familyCounts = useMemo(
    () =>
      Object.fromEntries(
        (firstPage?.familyCounts ?? []).map(({ family, count }) => [family, count])
      ),
    [firstPage]
  );

  // With no text the first page already answers the total; with text the same ask without it
  // is read for one row, since only its count is wanted.
  const unfiltered = useRead(
    'feed.page',
    filter.needle === '' ? null : { ...feedPageAsk({ ...filter, needle: '' }, 0), limit: 1 }
  );
  const matched = firstPage?.matchedCount;
  const total = filter.needle === '' ? matched : unfiltered.data?.matchedCount;

  const last = states[states.length - 1];
  const more = last?.data?.hasMore === true;
  const loadMore = () => {
    if (!more || last?.loading || last?.refreshing) return;
    setGrown({ key: filterKey, pages: pages + 1 });
  };
  const focusAt = focusId === null ? -1 : cards.findIndex((card) => card.id === focusId);
  useEffect(() => {
    if (focusAt >= 0 && focusId !== null) places.set(placeKey(filterKey, focusId), focusAt);
  }, [filterKey, focusId, focusAt]);
  const growForFocus =
    focusId !== null && focusAt < 0 && more && !last?.loading && !last?.refreshing;
  if (growForFocus) setGrown({ key: filterKey, pages: pages + 1 });
  return {
    cards,
    more,
    loadMore,
    first: {
      ...(states[0] ?? { data: undefined, loading: false, refreshing: false, error: null }),
      retry: () => client.retry('feed.page', feedPageAsk(filter, 0)),
    },
    familyCounts,
    matched,
    total,
    highlights,
    previews,
  };
}

/** What the phone serves for each activity of `ids`, for the figures beside the list. */
export function useDetails(ids: readonly string[]): Readonly<Record<string, Detail>> {
  const unique = [...new Set(ids)];
  const states = useReads(unique.map((id) => ({ method: 'activity.summary', args: { id } })));
  return useMemo(() => {
    const details: Record<string, Detail> = {};
    unique.forEach((id, at) => {
      const answer = states[at]?.data as Omit<Detail, 'id'> | undefined;
      if (answer) details[id] = { id, ...answer };
    });
    return details;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [states]);
}

/** Cards in one page of the feed table, the most the phone answers at once. */
export const FEED_PAGE_SIZE = 100;

/**
 * What narrows the feed: the sport family chips, the search text and the span
 * of start times in epoch seconds (unbounded when absent).
 */
export type FeedFilter = {
  families: SportFamily[];
  needle: string;
  oldestTs?: number | null;
  newestTs?: number | null;
  /** Inclusive distance bounds in metres, unbounded when absent. */
  minDistance?: number | null;
  maxDistance?: number | null;
  /** Inclusive moving time bounds in seconds, unbounded when absent. */
  minMovingTime?: number | null;
  maxMovingTime?: number | null;
  /** The stored-figure, sport, device and flag filters; none when absent. */
  filters?: FeedFilters;
  /** The column the engine orders by; the engine's default (newest first) when absent. */
  sort?: FeedSortChoice | null;
};

export type FeedFilters = Methods['feed.page']['params']['filters'];
export type FeedFigure = FeedFilters['figures'][number]['figure'];
export type FeedFlag = FeedFilters['flags'][number]['flag'];

/** The filters that narrow nothing: one value, so every ask with no filter carries the same one. */
const NO_FILTERS: FeedFilters = {
  figures: [],
  sports: [],
  devices: [],
  flags: [],
  labels: [],
  importRun: null,
};

/** A feed column, and the direction the engine orders it. */
export type FeedSortChoice = {
  column: FeedSortColumn;
  dir: 'asc' | 'desc';
};

/** The feed columns the engine orders by, each mapped to its key in `FEED_SORT_KEYS`. */
export type FeedSortColumn =
  | 'date'
  | 'name'
  | 'distance'
  | 'time'
  | 'climb'
  | 'load'
  | 'hr'
  | 'power'
  | 'speed'
  | 'maxHr'
  | 'np'
  | 'intensity'
  | 'cadence'
  | 'calories'
  | 'temperature'
  | 'elapsed'
  | 'effort'
  | 'feel';

export const FEED_SORT_KEYS: Record<
  FeedSortColumn,
  NonNullable<Methods['feed.page']['params']['sort']>['key']
> = {
  date: 'date',
  name: 'name',
  distance: 'distance',
  time: 'movingTime',
  climb: 'elevationGain',
  load: 'trainingLoad',
  hr: 'averageHeartRate',
  power: 'averagePower',
  speed: 'averageSpeed',
  maxHr: 'maxHeartRate',
  np: 'normalisedPower',
  intensity: 'intensity',
  cadence: 'cadence',
  calories: 'calories',
  temperature: 'temperature',
  elapsed: 'elapsedTime',
  effort: 'effort',
  feel: 'feel',
};

export type SportFamily = Methods['feed.page']['params']['sportFamilies'][number];

/** The ask for the page of the feed that starts at `offset` under `filter`. */
export function feedPageAsk(
  filter: FeedFilter,
  offset: number,
  sort: FeedSortChoice | null = filter.sort ?? null
): Methods['feed.page']['params'] {
  return {
    offset,
    limit: FEED_PAGE_SIZE,
    needle: filter.needle,
    sportFamilies: filter.families,
    oldestTs: filter.oldestTs ?? null,
    newestTs: filter.newestTs ?? null,
    minDistance: filter.minDistance ?? null,
    maxDistance: filter.maxDistance ?? null,
    minMovingTime: filter.minMovingTime ?? null,
    maxMovingTime: filter.maxMovingTime ?? null,
    sort: sort ? { key: FEED_SORT_KEYS[sort.column], descending: sort.dir === 'desc' } : null,
    filters: filter.filters ?? NO_FILTERS,
    lean: false,
  };
}

/**
 * The ask for the totals of the activities `filter` matches, or of the rows named by `ids`. A
 * named set is not narrowed by the filter, so its ask carries none of the filter's fields and
 * reads the same whatever the filter is.
 */
export function feedTotalsAsk(
  filter: FeedFilter,
  ids: readonly string[] | null
): Methods['feed.totals']['params'] {
  if (ids !== null) {
    return {
      ids: [...ids],
      needle: '',
      sportFamilies: [],
      oldestTs: null,
      newestTs: null,
      minDistance: null,
      maxDistance: null,
      minMovingTime: null,
      maxMovingTime: null,
      filters: NO_FILTERS,
    };
  }
  return {
    ids: null,
    needle: filter.needle,
    sportFamilies: filter.families,
    oldestTs: filter.oldestTs ?? null,
    newestTs: filter.newestTs ?? null,
    minDistance: filter.minDistance ?? null,
    maxDistance: filter.maxDistance ?? null,
    minMovingTime: filter.minMovingTime ?? null,
    maxMovingTime: filter.maxMovingTime ?? null,
    filters: filter.filters ?? NO_FILTERS,
  };
}

/** The ask for the totals of the matches of `filter` per label. */
export function feedLabelTotalsAsk(filter: FeedFilter): Methods['feed.labelTotals']['params'] {
  return {
    needle: filter.needle,
    sportFamilies: filter.families,
    oldestTs: filter.oldestTs ?? null,
    newestTs: filter.newestTs ?? null,
    minDistance: filter.minDistance ?? null,
    maxDistance: filter.maxDistance ?? null,
    minMovingTime: filter.minMovingTime ?? null,
    maxMovingTime: filter.maxMovingTime ?? null,
    filters: filter.filters ?? NO_FILTERS,
  };
}

/**
 * The filter of one label group: the page's own with that label added, or for the unlabelled group
 * the `labelled` flag turned off. The engine's label filter matches any listed label, so a label
 * the filter already names is replaced by this one, not added beside it.
 */
export function groupFilter(filter: FeedFilter, label: string | null): FeedFilter {
  const held = filter.filters ?? NO_FILTERS;
  return {
    ...filter,
    filters:
      label === null
        ? {
            ...held,
            flags: [
              ...held.flags.filter((f) => f.flag !== 'labelled'),
              { flag: 'labelled', wanted: false },
            ],
          }
        : { ...held, labels: [label] },
  };
}

/**
 * The rows shown once a page answers: the first page replaces every row, so a
 * changed filter never leaves old rows behind, and a later page is appended
 * without repeating a row already held.
 */
export function feedRows<Row extends { id: string }>(
  held: readonly Row[],
  page: readonly Row[],
  offset: number
): Row[] {
  if (offset === 0) return [...page];
  const known = new Set(held.map((row) => row.id));
  return [...held, ...page.filter((row) => !known.has(row.id))];
}

/**
 * The chips under the cards of a page, as the engine worded them: every id of
 * the page gets a row, empty when it holds none, and the rows held for other
 * pages stay as they were. A label the bundle names for an id outside `ids` is
 * not added to a row another page holds.
 */
export function feedChips(
  held: Readonly<Record<string, string[]>>,
  ids: readonly string[],
  bundle: {
    routeHighlights: readonly { activityId: string; label: string }[];
    indicators: readonly { activityId: string; label: string }[];
  }
): Record<string, string[]> {
  const page = new Map<string, string[]>(ids.map((id) => [id, []]));
  for (const route of bundle.routeHighlights) page.get(route.activityId)?.push(route.label);
  for (const indicator of bundle.indicators) page.get(indicator.activityId)?.push(indicator.label);
  return { ...held, ...Object.fromEntries(page) };
}
