// The fitness page's panels, each a read of the query layer under its own
// arguments. A panel whose arguments do not change with the range or the sport
// keeps its answer when they do, and a panel the phone cannot answer says so in
// its own place.

import { useMemo } from 'react';

import { settledNow } from './fitness';
import { fitnessAsks } from './fitnessOverlay';
import type { Period } from './period';
import type { ReadState } from './query';
import { useQueries, useReads } from './useRead';

/** The panels by slot: `wellness`, `thresholds`, `screen`, `marks`, and `lastYear` when asked. */
export type Panels = Readonly<Record<string, ReadState<unknown> & { retry: () => void }>>;

export function useFitness(period: Period, lastYear = false): Panels {
  const now = useMemo(() => settledNow(), []);
  // The page builds a fresh period each render, so the asks follow its value.
  const key = JSON.stringify(period);
  const asks = useMemo(
    () => fitnessAsks(period, now, lastYear),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key, now, lastYear]
  );
  const client = useQueries();
  const states = useReads(asks.map((ask) => ({ method: ask.method, args: ask.params })));
  return useMemo(
    () =>
      Object.fromEntries(
        asks.map((ask, at) => [
          ask.slot,
          {
            ...(states[at] as ReadState<unknown>),
            retry: () => client.retry(ask.method, ask.params),
          },
        ])
      ),
    [asks, states, client]
  );
}
