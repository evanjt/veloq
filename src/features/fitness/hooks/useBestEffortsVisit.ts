import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { create } from 'zustand';
import { fitness } from 'veloqrs';
import { queryKeys } from '@/shared/query/queryKeys';

/** Moves each time a visit begins, so a read of the Fitness screen asks the engine again. */
export const useBestEffortsVisits = create<{ count: number }>(() => ({ count: 0 }));

/**
 * Begin a visit to the Best Efforts page, once for as long as the page stays
 * mounted. The engine marks the bests that are new in the reads after this, so
 * it runs ahead of the page's first read, and the Fitness screen is told to
 * read again because it no longer has a best the athlete has not seen.
 *
 * The visit moves the marks, so a read held from an earlier visit carries the
 * marks that visit drew. Those reads are removed rather than invalidated: an
 * invalidated read paints its old marks before the refetch replaces them.
 */
export function useBestEffortsVisit(): void {
  const queryClient = useQueryClient();
  useState(() => {
    fitness.beginBestEffortsVisit();
    queryClient.removeQueries({ queryKey: queryKeys.charts.bestEfforts.all });
    return true;
  });
  useEffect(() => {
    useBestEffortsVisits.setState((s) => ({ count: s.count + 1 }));
  }, []);
}
