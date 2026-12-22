import { useCallback, useState } from 'react';

import {
  strength,
  type FfiFocusState,
  type LiveStrengthEdit,
  type FfiLiveStrengthOutcome,
  type FfiLiveStrengthSession,
  type StrengthStart,
} from 'veloqrs';

import {
  discardStrengthSession,
  endStrengthSurfaces,
} from '@/features/recording/lib/strengthSurfaces';
import { strengthWatchChanged } from '@/features/recording/lib/strengthWatch';

const nowSeconds = () => Date.now() / 1000;

export interface LiveStrengthSessionHandle {
  /** The session as the engine last answered it; null when none is live. */
  session: FfiLiveStrengthSession | null;
  /** The engine's focus read taken with that answer, so a focus view and the lock screen agree with it. */
  focus: FfiFocusState | null;
  /** For the exercise just added with sets from an earlier session, the whole days since. */
  prefilledDaysAgo: number | null;
  /** The engine refused the last change and kept the session as it was. */
  refused: boolean;
  /** Start the session from a source. False when the engine refused. */
  start: (from: StrengthStart) => FfiLiveStrengthSession | null | false;
  /** Start the session from the lines of a planned workout. False when the engine refused. */
  startFromPlan: (lines: string[]) => FfiLiveStrengthSession | null | false;
  /** Make one change. Answers the session after it, or false when the engine refused. */
  edit: (change: LiveStrengthEdit) => FfiLiveStrengthSession | null | false;
  /** Draw a change the engine made from elsewhere, such as a press on the watch. */
  take: (outcome: FfiLiveStrengthOutcome) => void;
  discard: () => void;
  /** Read the session from the engine again, after another screen changed it. */
  refresh: () => void;
}

/**
 * The live strength session. It keeps the engine's last answer to draw and nothing else: every
 * change is one engine call, and what the engine answers replaces what was drawn, so a rule the
 * engine applies to the sets below the one changed is never worked out here. A change the engine
 * refuses throws, and the session stays as it was.
 */
export function useLiveStrengthSession(): LiveStrengthSessionHandle {
  const [session, setSession] = useState<FfiLiveStrengthSession | null>(() =>
    strength.getLiveStrengthSession()
  );
  const [focus, setFocus] = useState<FfiFocusState | null>(() =>
    session ? strength.getLiveFocusState() : null
  );
  const [prefilledDaysAgo, setPrefilledDaysAgo] = useState<number | null>(null);
  const [refused, setRefused] = useState(false);

  const answer = useCallback((next: FfiLiveStrengthSession | null, nextFocus?: FfiFocusState) => {
    setSession(next);
    setFocus(next ? (nextFocus ?? strength.getLiveFocusState()) : null);
  }, []);

  const begin = useCallback(
    (run: () => FfiLiveStrengthSession | null) => {
      try {
        const started = run();
        setRefused(false);
        setPrefilledDaysAgo(null);
        answer(started);
        return started;
      } catch {
        setRefused(true);
        return false;
      }
    },
    [answer]
  );

  const start = useCallback(
    (from: StrengthStart) => begin(() => strength.startLiveStrengthSession(from, nowSeconds())),
    [begin]
  );

  const startFromPlan = useCallback(
    (lines: string[]) =>
      begin(() => strength.startLiveStrengthSessionFromPlan(lines, nowSeconds())),
    [begin]
  );

  const take = useCallback(
    (outcome: FfiLiveStrengthOutcome) => {
      setRefused(false);
      setPrefilledDaysAgo(outcome.prefilledDaysAgo ?? null);
      answer(outcome.session, outcome.focus);
      // A stopped workout neither counts nor alerts. Carrying on draws the surfaces again.
      if (outcome.session.endedAt != null) endStrengthSurfaces();
    },
    [answer]
  );

  const edit = useCallback(
    (change: LiveStrengthEdit) => {
      try {
        const outcome = strength.editLiveStrengthSession(change, nowSeconds());
        if (!outcome) return null;
        take(outcome);
        strengthWatchChanged();
        return outcome.session;
      } catch {
        setRefused(true);
        return false;
      }
    },
    [take]
  );

  const discard = useCallback(() => {
    discardStrengthSession();
    answer(null);
    setPrefilledDaysAgo(null);
    setRefused(false);
  }, [answer]);

  const refresh = useCallback(() => answer(strength.getLiveStrengthSession()), [answer]);

  return {
    session,
    focus,
    prefilledDaysAgo,
    refused,
    start,
    startFromPlan,
    edit,
    take,
    discard,
    refresh,
  };
}
