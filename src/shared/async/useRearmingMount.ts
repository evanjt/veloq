import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * A mount deferred by `delayMs` that comes back after a failure. `onError` takes
 * the mount down and arms it again after the same delay, at most `maxRetries`
 * times, so one render error does not remove it for the life of the screen.
 * While `hold.held` the first mount waits, and happens at `hold.boundMs` at the latest.
 */
export function useRearmingMount(
  delayMs: number,
  maxRetries: number,
  hold?: { held: boolean; boundMs: number }
) {
  const [mounted, setMounted] = useState(false);
  const retries = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const everMounted = useRef(false);
  const held = hold?.held ?? false;
  const boundMs = hold?.boundMs ?? delayMs;

  const arm = useCallback(
    (ms: number = delayMs) => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        timer.current = null;
        everMounted.current = true;
        setMounted(true);
      }, ms);
    },
    [delayMs]
  );

  useEffect(() => {
    if (!everMounted.current) arm(held ? boundMs : delayMs);
    return () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
    };
  }, [arm, held, boundMs, delayMs]);

  const onError = useCallback(() => {
    setMounted(false);
    if (retries.current >= maxRetries) return;
    retries.current += 1;
    arm();
  }, [arm, maxRetries]);

  return { mounted, onError };
}
