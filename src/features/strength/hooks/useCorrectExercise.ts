import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { FfiExerciseSession } from 'veloqrs';
import { strength } from 'veloqrs';

import { queryKeys } from '@/shared/query/queryKeys';

interface CorrectInput {
  setOrders: number[];
  category: number;
  name?: number;
}

interface RevertInput {
  setOrders: number[];
}

/**
 * Change the exercise of some sets of a watch session, or put them back to the
 * one the watch wrote. The engine returns the session as the sets read gives
 * it, which replaces the cached read, and every other read of the sets is
 * invalidated so the detail card, the strength tab, the exercise history and
 * the picker's last-done follow after one write.
 */
export function useCorrectExercise(activityId: string) {
  const queryClient = useQueryClient();

  const settle = (session: FfiExerciseSession | null) => {
    if (session) {
      queryClient.setQueryData(queryKeys.strength.exerciseSets(activityId), {
        session,
        settled: true,
      });
    }
    queryClient.invalidateQueries({ queryKey: queryKeys.strength.all });
    queryClient.invalidateQueries({ queryKey: queryKeys.activities.detail(activityId) });
  };

  const correct = useMutation({
    mutationFn: async ({ setOrders, category, name }: CorrectInput) =>
      strength.correctExerciseSets(activityId, setOrders, category, name),
    onSuccess: settle,
  });

  const revert = useMutation({
    mutationFn: async ({ setOrders }: RevertInput) =>
      strength.revertExerciseCorrections(activityId, setOrders),
    onSuccess: settle,
  });

  return { correct, revert };
}
