import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react-native';

import ExerciseDetailScreen from '@/features/strength/components/ExerciseDetailScreen';
import { StrengthExerciseList } from '@/features/strength/components/StrengthExerciseList';
import { useClosedScreenInvalidation } from '@/shared/query/useClosedScreenInvalidation';
import { useEngineStatus } from '@/shared/native/engineStatus';

const mockRouterPush = jest.fn();
const mockUseLocalSearchParams = jest.fn();
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  router: { push: (...args: unknown[]) => mockRouterPush(...args) },
  useLocalSearchParams: (...args: unknown[]) => mockUseLocalSearchParams(...args),
  Stack: { Screen: () => null },
}));

const mockSpinnerDraws: unknown[] = [];
jest.mock('@/shared/ui', () => {
  const actual = jest.requireActual('@/shared/ui');
  const { createElement } = require('react');
  return {
    ...actual,
    // Every draw of the spinner, so a render that blanks the page is seen even when it is short.
    Spinner: (props: object) => {
      mockSpinnerDraws.push(props);
      return createElement(actual.Spinner, props);
    },
  };
});

let mockEngineOpen = true;
let mockSessions: unknown[] = [];
const mockListeners = new Map<string, Set<() => void>>();
const mockEngine = {
  subscribe: (event: string, cb: () => void) => {
    const set = mockListeners.get(event) ?? new Set<() => void>();
    mockListeners.set(event, set);
    set.add(cb);
    return () => {
      set.delete(cb);
    };
  },
  // The closed handle answers null, as the open one answers the sessions it stores.
  getExerciseDetailData: () =>
    mockEngineOpen
      ? {
          exerciseCategory: 28,
          exerciseName: 'Back Squat',
          exerciseNameId: 6,
          sessions: mockSessions,
          records: {},
        }
      : null,
};
jest.mock('@/shared/native/engine', () => ({
  getEngine: () => mockEngine,
  isEngineReady: () => mockEngineOpen,
}));
jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/veloqrsStub').withOverrides(
    require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
      require('@/shared/native/engine').getEngine()
    )
  )
);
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

const aSession = (activityId: string, activityName: string, date: number) => ({
  activityId,
  activityName,
  date,
  bestSet: { weightKg: 100, repetitions: 5 },
  estimatedOneRepMaxKg: 117,
  sets: [],
  volumeKg: 500,
});

// The app mounts this once, beside the sync, and it marks the exercise reads on each announcement.
function InvalidationMount() {
  useClosedScreenInvalidation();
  return null;
}

function renderExercisePage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <InvalidationMount />
      <ExerciseDetailScreen />
    </QueryClientProvider>
  );
}

describe('the exercise history page', () => {
  beforeEach(() => {
    mockEngineOpen = true;
    mockSessions = [aSession('act-1', 'Squat day', 20000)];
    mockSpinnerDraws.length = 0;
    mockUseLocalSearchParams.mockReturnValue({ category: '28', name: '6' });
  });

  it('keeps its rows on screen when an activity lands, and then shows the new one', async () => {
    renderExercisePage();
    await screen.findByTestId('exercise-session-act-1');
    mockSpinnerDraws.length = 0;

    mockSessions = [aSession('act-2', 'Squat day', 20001), ...mockSessions];
    await act(async () => {
      mockListeners.get('activities')?.forEach((cb) => cb());
    });

    await screen.findByTestId('exercise-session-act-2');
    expect(mockSpinnerDraws).toHaveLength(0);
    expect(screen.getByTestId('exercise-session-act-1')).toBeTruthy();
  });

  it('fills the page once an engine that was still opening mounts', async () => {
    mockEngineOpen = false;
    renderExercisePage();
    await act(async () => {});
    expect(screen.queryByTestId('exercise-session-act-1')).toBeNull();

    mockEngineOpen = true;
    act(() => {
      useEngineStatus.getState().markEngineOpened();
    });

    await screen.findByTestId('exercise-session-act-1');
  });
});
