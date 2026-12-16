import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { useTranslation } from 'react-i18next';
import { strength, type FfiLiveStrengthSession } from 'veloqrs';

import type { LiveStrengthSessionHandle } from '@/features/recording/hooks/useLiveStrengthSession';
import { askNothingTicked } from '@/features/recording/lib/strengthFinishAsk';
import { formatClockAt, getIntlLocale } from '@/shared/format/format';
import { chooseAction } from '@/shared/ui/dialog';

/**
 * Asks about a workout left running. When the screen opens, and when the app comes back to the
 * front, a running workout past the engine's forgotten time is offered to finish at its last tick.
 * One forgotten time is asked about once.
 */
export function useForgottenWorkout(
  live: LiveStrengthSessionHandle,
  onLogManual: (session: FfiLiveStrengthSession, finishedAt: number) => void
): void {
  const { t } = useTranslation();
  const asked = useRef<number | null>(null);

  const check = (session: FfiLiveStrengthSession | null) => {
    const { edit, discard } = live;
    if (!session || session.endedAt != null || session.staleAfter == null) return;
    if (Date.now() / 1000 <= session.staleAfter || asked.current === session.staleAfter) return;
    asked.current = session.staleAfter;
    const { lastTickAt } = session;
    if (session.workingSetsDone === 0 || lastTickAt == null) {
      const finishedAt = lastTickAt ?? session.startedAt ?? Date.now() / 1000;
      askNothingTicked(t, {
        onLogManual: () => onLogManual(session, finishedAt),
        onDiscard: discard,
      });
      return;
    }
    chooseAction({
      title: t('strength.recorder.forgottenTitle', {
        time: formatClockAt(new Date(lastTickAt * 1000), getIntlLocale()), // true-instant: when the last set was ticked
      }),
      actions: [
        { label: t('strength.recorder.discardWorkout'), destructive: true, onPress: discard },
        {
          label: t('strength.recorder.finish'),
          onPress: () => edit({ kind: 'Stop', flag: true }),
        },
      ],
      cancelLabel: t('strength.recorder.keepGoing'),
    });
  };

  const latest = useRef(check);
  const held = useRef(live.session);
  useEffect(() => {
    latest.current = check;
  });
  const { refresh } = live;
  useEffect(() => {
    latest.current(held.current);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      // A linked device may have changed the workout while the app was away. With no session
      // left there is nothing to ask, and a form opened in place of one stays.
      const fresh = strength.getLiveStrengthSession();
      if (!fresh) return;
      refresh();
      latest.current(fresh);
    });
    return () => subscription.remove();
  }, [refresh]);
}
