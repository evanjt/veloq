import { sync } from 'veloqrs';

/**
 * Lifts or restores the request-budget cap on the history backfill. The engine refuses a write it
 * cannot keep by throwing, which the caller catches.
 */
export function setBackfillCapLifted(lifted: boolean): void {
  sync.setBackfillCapLifted(lifted);
}

/** Draws an upgrade's catch-up at the install's own daily share, or puts the slower pace back. */
export function setCatchUpFaster(faster: boolean): void {
  sync.setCatchUpFaster(faster);
}
