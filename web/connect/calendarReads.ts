// The calendar page's reads: the month's grid from `calendar.screen`, and the one fetch of plan a
// month owes when the stored planned window does not cover it. The fetches made this visit are
// kept here, so a month whose fetch stored no event is not fetched again on every return.

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';

import {
  gridSpan,
  owedFetch,
  screenAsk,
  sourcePlan,
  weekAsk,
  weekSpan,
  yearScreenAsk,
  yearSpan,
  type CalendarScreen,
  type DaySpan,
  type Month,
} from './calendarPage';
import { settledNow, wallSeconds } from './fitness';
import type { ReadError } from './query';
import { useRead, useWrite } from './useRead';

/**
 * Each fetch this visit, by its span, and the listeners of the page drawn over them. A span done
 * is covered, so `owedFetch` does not ask it again; a span failed waits for the retry.
 */
type FetchState = 'fetching' | 'failed' | 'done';
const fetches = new Map<string, FetchState>();
const listeners = new Set<() => void>();

function setFetch(key: string, state: FetchState) {
  fetches.set(key, state);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The spans fetched this visit. */
function fetchedSpans(): DaySpan[] {
  return [...fetches]
    .filter(([, state]) => state === 'done')
    .map(([key]) => spanOf(key) as DaySpan);
}

/** The weekday the last read started its weeks on, so the next month is asked on the same cut. */
let heldFirstWeekday = 1;

const spanKey = (span: DaySpan) => `${span.oldest}/${span.newest}`;
const spanOf = (key: string | null): DaySpan | null => {
  if (key === null) return null;
  const [oldest = '', newest = ''] = key.split('/');
  return { oldest, newest };
};

export type PlanFetch = 'none' | 'fetching' | 'failed';

export type CalendarRead = {
  /** The grid read, once it has answered. */
  screen: CalendarScreen | undefined;
  error: ReadError | null;
  loading: boolean;
  retry: () => void;
  /** Whether the month's plan is being fetched from the source, or that fetch failed. */
  plan: PlanFetch;
  retryPlan: () => void;
};

export function useCalendar(month: Month): CalendarRead {
  const [firstWeekday, setFirstWeekday] = useState(heldFirstWeekday);
  const grid = gridSpan(month, firstWeekday);
  const nowWallSeconds = useMemo(() => wallSeconds(settledNow()), []);
  const read = useRead('calendar.screen', screenAsk(grid, nowWallSeconds));
  const screen = read.data;
  // The read names the weekday its weeks start on; a grid cut on another is asked again on that one.
  if (screen && screen.firstWeekday !== firstWeekday) setFirstWeekday(screen.firstWeekday);
  useEffect(() => {
    heldFirstWeekday = firstWeekday;
  }, [firstWeekday]);

  const settled = screen !== undefined && screen.firstWeekday === firstWeekday;
  return usePlanFetch(read, grid, settled ? screen : undefined);
}

/** A year's weeks, from `calendar.screen` at the weeks grain, and the plan the year owes. */
export function useCalendarYear(year: number): CalendarRead {
  const nowWallSeconds = useMemo(() => wallSeconds(settledNow()), []);
  const read = useRead('calendar.screen', yearScreenAsk(year, nowWallSeconds));
  return usePlanFetch(read, yearSpan(year), read.data);
}

/** A week's seven days, from `calendar.screen` at the days grain, and the plan the week owes. */
export function useCalendarWeek(monday: string): CalendarRead {
  const nowWallSeconds = useMemo(() => wallSeconds(settledNow()), []);
  const read = useRead('calendar.screen', weekAsk(monday, nowWallSeconds));
  return usePlanFetch(read, weekSpan(monday), read.data);
}

/**
 * The read with the one fetch of plan its span owes: asked once when neither the stored planned
 * window nor a fetch this visit covers the span, and kept from being asked again.
 */
function usePlanFetch(
  read: ReturnType<typeof useRead<'calendar.screen'>>,
  span: DaySpan,
  settled: { plannedWindow: CalendarScreen['plannedWindow']; planSource: boolean } | undefined
): CalendarRead {
  const { run } = useWrite();
  const screen = useMemo(() => read.data && sourcePlan(read.data), [read.data]);
  const owed = settled
    ? owedFetch(span, settled.plannedWindow, fetchedSpans(), settled.planSource)
    : null;
  const owedKey = owed ? spanKey(owed) : null;
  const state = useSyncExternalStore(subscribe, () =>
    owedKey === null ? undefined : fetches.get(owedKey)
  );

  const start = useCallback(
    (key: string) => {
      const window = spanOf(key);
      if (!window || fetches.get(key) === 'fetching') return;
      setFetch(key, 'fetching');
      run('calendar.fetchWindow', window, { invalidates: ['calendar.screen'] }).then(
        () => setFetch(key, 'done'),
        () => setFetch(key, 'failed')
      );
    },
    [run]
  );

  // A span not yet asked is fetched once; one fetching or failed is left to finish or to the retry.
  useEffect(() => {
    if (owedKey !== null && state === undefined) start(owedKey);
  }, [owedKey, state, start]);

  const retryPlan = useCallback(() => {
    if (owedKey !== null) start(owedKey);
  }, [owedKey, start]);

  return {
    screen,
    error: screen === undefined ? read.error : null,
    loading: read.loading,
    retry: read.retry,
    plan: state === 'fetching' || state === 'failed' ? state : 'none',
    retryPlan,
  };
}
