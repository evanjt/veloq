import type { TFunction } from 'i18next';
import type { FfiLiveStrengthSession } from 'veloqrs';

import type { ManualPrefill } from '@/features/recording/components/ManualEntryForm';
import { chooseAction } from '@/shared/ui/dialog';

/** The most unticked sets the finish alert names before it counts the rest. */
const NAMED_UNTICKED = 3;

/** The sets not ticked, by lift and working set number, and the exercise the first is in. */
export function untickedSets(
  session: FfiLiveStrengthSession,
  t: TFunction
): { text: string; firstExercise: number | null } {
  const lines: string[] = [];
  let firstExercise: number | null = null;
  session.exercises.forEach((exercise, index) => {
    for (const set of exercise.sets) {
      if (set.done) continue;
      firstExercise ??= index;
      lines.push(
        set.warmUp
          ? t('strength.recorder.untickedWarmUp', { exercise: exercise.displayName })
          : t('strength.recorder.untickedSet', {
              exercise: exercise.displayName,
              n: set.workingNo,
            })
      );
    }
  });
  const rest = lines.length - NAMED_UNTICKED;
  const named = lines.slice(0, NAMED_UNTICKED);
  if (rest > 0) named.push(t('strength.recorder.untickedMore', { count: rest }));
  return { text: named.join('\n'), firstExercise };
}

/** What a manual entry of this workout opens with: its length and the sets done per lift. */
export function manualPrefill(
  session: FfiLiveStrengthSession,
  finishedAt: number,
  name: string
): ManualPrefill {
  const startedAt = session.startedAt ?? finishedAt;
  return {
    name,
    durationMinutes: String(Math.max(1, Math.round((finishedAt - startedAt) / 60))),
    // The session's own start, in ms: the length above is only rounded to the minute.
    ...(session.startedAt != null && { startedAt: Math.round(session.startedAt * 1000) }),
    notes: session.exercises
      .map((exercise) => {
        const done = exercise.sets.filter((set) => set.done).length;
        return done > 0 ? `${exercise.displayName} × ${done}` : null;
      })
      .filter((line) => line != null)
      .join('\n'),
  };
}

/** A workout with no working set ticked has no file to write: log it by hand or drop it. */
export function askNothingTicked(
  t: TFunction,
  actions: { onLogManual: () => void; onDiscard: () => void }
): void {
  chooseAction({
    title: t('strength.recorder.noneTickedTitle'),
    message: t('strength.recorder.noneTickedMessage'),
    actions: [
      {
        label: t('strength.recorder.discardWorkout'),
        destructive: true,
        onPress: actions.onDiscard,
      },
      { label: t('strength.recorder.logManually'), onPress: actions.onLogManual },
    ],
    cancelLabel: t('strength.recorder.keepGoing'),
  });
}
