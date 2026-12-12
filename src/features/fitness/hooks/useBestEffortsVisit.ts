import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { fitness } from 'veloqrs';

/** Moves each time a visit begins, so a read of the Fitness screen asks the engine again. */
export const useBestEffortsVisits = create<{ count: number }>(() => ({ count: 0 }));

/**
 * Begin a visit to the Best Efforts page, once for as long as the page stays
 * mounted. The engine marks the bests that are new in the reads after this, so
 * it runs ahead of the page's first read, and the Fitness screen is told to
 * read again because it no longer has a best the athlete has not seen.
 */
export function useBestEffortsVisit(): void {
  useState(() => {
    fitness.beginBestEffortsVisit();
    return true;
  });
  useEffect(() => {
    useBestEffortsVisits.setState((s) => ({ count: s.count + 1 }));
  }, []);
}
