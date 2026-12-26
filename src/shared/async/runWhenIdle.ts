/**
 * Run work once the JS thread has nothing queued, and let the caller take it back.
 *
 * Costly engine reads block the thread for their whole duration, so a screen
 * that arrives with one waits for the frame it is arriving on to finish rather
 * than stalling it. The deadline keeps a thread that never idles from holding
 * the work back for ever.
 */

/** Undoes a scheduled run. Safe to call after it has run or been cancelled. */
export type Cancel = () => void;

/** Longest the work waits for an idle period, in milliseconds. */
export const IDLE_DEADLINE_MS = 1000;

export function runWhenIdle(task: () => void, deadlineMs: number = IDLE_DEADLINE_MS): Cancel {
  // The platform's idle timeout can be far longer than asked, so a timer holds the deadline.
  let settled = false;
  let idleId: number | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cancel = () => {
    settled = true;
    clearTimeout(timer);
    if (idleId !== undefined) cancelIdleCallback(idleId);
  };
  const run = () => {
    if (settled) return;
    cancel();
    task();
  };
  timer = setTimeout(run, deadlineMs);
  idleId = requestIdleCallback(run, { timeout: deadlineMs });
  return cancel;
}
