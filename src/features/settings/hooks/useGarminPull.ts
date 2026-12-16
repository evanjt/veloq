import { useCallback, useEffect, useMemo, useState } from 'react';
import { FfiGarminPullPhase, FfiPullTrigger, type FfiGarminPull } from 'veloqrs';

import { useEngineRead } from '@/shared/native/useEngineSubscription';
import { readGarminPull, retryGarminGivenUp } from '@/shared/native/garminPull';
import { pullSources } from '@/shared/native/pullSources';

/** How often a running or paused pass is read again, in milliseconds. */
const FOLLOW_MS = 5000;

/**
 * The Garmin pull's count, month and state from the engine's background jobs
 * read. No engine event announces the pass, so a running or paused one is read
 * again on a short timer, and a pull now reads once straight away. Undefined
 * while no key is held or the engine could not answer.
 */
export function useGarminPull(): {
  pull: FfiGarminPull | undefined;
  pullNow: () => void;
  retryGivenUp: () => void;
} {
  const [tick, setTick] = useState(0);
  const readEngine = useEngineRead([], [tick]);
  const pull = useMemo(() => readEngine(readGarminPull), [readEngine]);

  const live =
    pull?.phase === FfiGarminPullPhase.Running || pull?.phase === FfiGarminPullPhase.Paused;
  useEffect(() => {
    if (!live) return undefined;
    const timer = setInterval(() => setTick((n) => n + 1), FOLLOW_MS);
    return () => clearInterval(timer);
  }, [live]);

  const pullNow = useCallback(() => {
    pullSources(FfiPullTrigger.Refresh, { askForRoutes: true });
    setTick((n) => n + 1);
  }, []);

  const retryGivenUp = useCallback(() => {
    retryGarminGivenUp();
    setTick((n) => n + 1);
  }, []);

  return { pull, pullNow, retryGivenUp };
}
