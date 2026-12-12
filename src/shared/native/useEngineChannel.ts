/**
 * Subscribe to one engine change channel and invalidate a query key when it
 * fires. `useEngineSubscription` takes a list of channels and returns a counter
 * that re-renders its caller instead. This hook reads the engine through
 * `getEngine`, the lazy loader in `./engine`.
 */
import { useEffect } from 'react';
import { useQueryClient, type QueryKey } from '@tanstack/react-query';

import { getEngine } from './engine';
import { payloadKind } from './engineChannels';

/**
 * `bodyStored` carries the kind of body that landed, so a reader that wants one
 * kind names it here rather than refetching on every body the engine stores.
 * Omit it to wake on every announcement of `event`, which is what a channel
 * with no payload means.
 */
export function useEngineChannel(event: string, queryKey: QueryKey, kind?: string): void {
  const queryClient = useQueryClient();

  useEffect(() => {
    const engine = getEngine();
    if (!engine) return undefined;
    return engine.subscribe(event, (payload) => {
      if (kind !== undefined && payloadKind(payload) !== kind) return;
      queryClient.invalidateQueries({ queryKey });
    });
    // The key is a literal tuple from queryKeys, stable across renders by value.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- The serialised key tracks a stable query tuple by value.
  }, [event, kind, queryClient, JSON.stringify(queryKey)]);
}
