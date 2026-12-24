import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';

import { StrengthExerciseList } from '@/features/strength/components/StrengthExerciseList';

const mockRouterPush = jest.fn();
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  router: { push: (...args: unknown[]) => mockRouterPush(...args) },
}));
jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({
    t: (key: string, values?: { count?: number }) =>
      values?.count === undefined ? key : `${key} ${values.count}`,
  }),
}));

it('pushes the exercise history route when an exercise row is pressed', async () => {
  await render(
    <StrengthExerciseList
      selectedVolume={{
        slug: 'hamstring',
        primarySets: 12,
        secondarySets: 0,
        weightedSets: 12,
        totalReps: 96,
        volumeKg: 0,
        exerciseNames: ['Leg Curl'],
        shade: 5,
      }}
      exerciseSummary={{
        exercises: [
          {
            exerciseName: 'Leg Curl',
            exerciseCategory: 15,
            exerciseNameId: undefined,
            totalSets: 12,
            totalReps: 96,
            volumeKg: 0,
            activityCount: 2,
            isPrimary: true,
          },
        ],
      }}
    />
  );

  await fireEvent.press(screen.getByTestId('exercise-history-15'));
  expect(mockRouterPush).toHaveBeenCalledWith('/exercise/15');
});

it('names the sets, workouts and reps of an exercise row for a screen reader', async () => {
  await render(
    <StrengthExerciseList
      selectedVolume={{
        slug: 'hamstring',
        primarySets: 12,
        secondarySets: 0,
        weightedSets: 12,
        totalReps: 96,
        volumeKg: 0,
        exerciseNames: ['Leg Curl'],
        shade: 5,
      }}
      exerciseSummary={{
        exercises: [
          {
            exerciseName: 'Leg Curl',
            exerciseCategory: 15,
            exerciseNameId: undefined,
            totalSets: 12,
            totalReps: 96,
            volumeKg: 0,
            activityCount: 2,
            isPrimary: true,
          },
        ],
      }}
    />
  );

  const label = screen.getByTestId('exercise-history-15').props.accessibilityLabel as string;
  expect(label).toContain('strength.setsCount 12');
  expect(label).toContain('strength.exerciseWorkoutCount 2');
  expect(label).toContain('strength.repsCount 96');
});

it('opens the history of the named exercise, not of its whole category', async () => {
  mockRouterPush.mockClear();
  const volume = {
    slug: 'quads',
    primarySets: 12,
    secondarySets: 0,
    weightedSets: 12,
    totalReps: 96,
    volumeKg: 0,
    exerciseNames: ['Leg Press', 'Back Squat'],
    shade: 5,
  };
  const summary = (exerciseName: string, exerciseNameId: number) => ({
    exerciseName,
    exerciseCategory: 28,
    exerciseNameId,
    totalSets: 12,
    totalReps: 96,
    volumeKg: 0,
    activityCount: 2,
    isPrimary: true,
  });
  await render(
    <StrengthExerciseList
      selectedVolume={volume}
      exerciseSummary={{ exercises: [summary('Leg Press', 0), summary('Back Squat', 6)] }}
    />
  );

  await fireEvent.press(screen.getByTestId('exercise-history-28-6'));
  expect(mockRouterPush).toHaveBeenCalledWith('/exercise/28?name=6');
  await fireEvent.press(screen.getByTestId('exercise-history-28-0'));
  expect(mockRouterPush).toHaveBeenCalledWith('/exercise/28?name=0');
});
