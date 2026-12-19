/**
 * How many background jobs ended early, read by the status notice stack.
 *
 * The settings feature knows which jobs stopped; the notice stack sits in the
 * shared layer and cannot import it. The jobs mark publishes the count here, so
 * a stopped job has one owner and the stack reads it without a feature import.
 */

import { create } from 'zustand';

interface StoppedJobsState {
  count: number;
  publish(count: number): void;
}

export const useStoppedJobs = create<StoppedJobsState>((set) => ({
  count: 0,
  publish: (count) => set((state) => (state.count === count ? state : { count })),
}));
