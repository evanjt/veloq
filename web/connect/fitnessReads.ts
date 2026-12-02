// The fitness page's panels, each a read of the query layer under its own
// arguments. A panel whose arguments do not change with the range or the sport
// keeps its answer when they do, and a panel the phone cannot answer says so in
// its own place.

import { useMemo } from 'react';

import { bestEffortsAsk, periodAsks, screenAsk, settledNow } from './fitness';
import type { Period } from './period';
import type { ReadState } from './query';
import { useQueries, useReads } from './useRead';

/** The panels by slot: `wellness`, `loads`, `zones`, `powerCurve`, `paceCurve`, `screen`, `bestEfforts`. */
export type Panels = Readonly<Record<string, ReadState<unknown> & { retry: () => void }>>;

export function useFitness(period: Period, sport: string): Panels {
  const now = useMemo(() => settledNow(), []);
  // The page builds a fresh period each render, so the asks follow its value.
  const key = JSON.stringify(period);
  const asks = useMemo(
    () => [...periodAsks(period, now, sport), screenAsk(now), bestEffortsAsk(period, now)],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key, sport, now]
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
