import type { FfiLiveStrengthOutcome } from 'veloqrs';

type Listener = (outcome: FfiLiveStrengthOutcome) => void;

const listeners = new Set<Listener>();

/**
 * A lift screen already open does not read the engine when a stop comes from outside it, such as
 * the notification's Finish. It listens here, so the stop moves it to its review by itself.
 */
export function onLiveStrengthStopped(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function announceLiveStrengthStopped(outcome: FfiLiveStrengthOutcome): void {
  for (const listener of [...listeners]) listener(outcome);
}
