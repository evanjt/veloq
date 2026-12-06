/**
 * Scenario: the athlete corrects the exercise on the sets of a watch session from the activity card.
 *
 * Expected behaviour: a group's action and a long-press selection both send the picked pair and
 * the chosen set orders to the engine, a corrected set shows the watch's label and its group can be
 * reverted, and a session recorded on the phone offers none of it.
 */

import React from 'react';
import { Platform } from 'react-native';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

import { ExerciseTable } from '@/features/strength/components/ExerciseTable';
import { initialiseI18n } from '@/i18n';
import { getEngine } from '@/shared/native/engine';

jest.mock('@/shared/native/engine', () => ({
  isEngineReady: () => true,
  getEngine: jest.fn(),
}));

jest.mock('veloqrs', () =>
  require('../__shared__/veloqrsStub').withOverrides(
    require('../__shared__/veloqrsStub').namespacesOver(() =>
      require('@/shared/native/engine').getEngine()
    )
  )
);

jest.mock('@/shared/app/useMetricSystem', () => ({ useMetricSystem: () => true }));
jest.mock('@/shared/app/navigation', () => ({ navigateTo: jest.fn() }));

const mockOpenSheet = jest.fn();
jest.mock('@/shared/app/sheetRequest', () => ({
  useSheetOpener: () => mockOpenSheet,
}));

const PICKED_ROW = { category: 28, name: 3, displayName: 'Lat Pulldown' };

const platformOS = Platform.OS;
beforeAll(async () => {
  Platform.OS = 'android';
  await initialiseI18n('en-GB');
});
afterAll(() => {
  Platform.OS = platformOS;
});

function set(order: number, category: number, name: number, label: string, recorded?: string) {
  return {
    activityId: 'lift1',
    setOrder: order,
    exerciseCategory: category,
    exerciseName: name,
    displayName: label,
    setType: 0,
    repetitions: 8,
    weightKg: 40,
    ...(recorded ? { recordedDisplayName: recorded } : {}),
  };
}

function sessionOf(sets: ReturnType<typeof set>[], phoneRecorded = false) {
  const groups: {
    name: string;
    exerciseCategory: number;
    sets: typeof sets;
    restSeconds: number[];
  }[] = [];
  for (const s of sets) {
    const last = groups[groups.length - 1];
    if (last && last.name === s.displayName) last.sets.push(s);
    else
      groups.push({
        name: s.displayName,
        exerciseCategory: s.exerciseCategory,
        sets: [s],
        restSeconds: [],
      });
  }
  return {
    sets,
    groups,
    activeSetCount: sets.length,
    exerciseCount: groups.length,
    totalVolumeKg: 0,
    totalDurationSecs: 0,
    phoneRecorded,
  };
}

const watchSets = [
  set(0, 1, 1, 'Unknown'),
  set(1, 1, 1, 'Unknown'),
  set(2, 2, 2, 'Row'),
  set(3, 2, 2, 'Row'),
];

const engine = {
  getExerciseSets: jest.fn(),
  isFitProcessed: jest.fn(() => true),
  fetchAndParseExerciseSets: jest.fn(() => true),
  subscribe: jest.fn(() => () => {}),
  correctExerciseSets: jest.fn(),
  revertExerciseCorrections: jest.fn(),
};

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(
    <QueryClientProvider client={client}>
      <ExerciseTable activityId="lift1" activityType="WeightTraining" isDark={false} />
    </QueryClientProvider>
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  mockOpenSheet.mockResolvedValue({ kind: 'selected', value: PICKED_ROW });
  (getEngine as jest.Mock).mockReturnValue(engine);
  engine.getExerciseSets.mockReturnValue(sessionOf(watchSets));
  engine.correctExerciseSets.mockReturnValue(sessionOf(watchSets));
  engine.revertExerciseCorrections.mockReturnValue(sessionOf(watchSets));
});

describe('changing the exercise of watch sets', () => {
  it('corrects every set of a group with one pick', async () => {
    await mount();
    await fireEvent.press(await screen.findByTestId('exercise-change-0'));
    await waitFor(() => expect(mockOpenSheet).toHaveBeenCalled());

    await waitFor(() =>
      expect(engine.correctExerciseSets).toHaveBeenCalledWith('lift1', [0, 1], 28, 3)
    );
  });

  it('ranks the picker after the exercise before the group', async () => {
    await mount();
    await fireEvent.press(await screen.findByTestId('exercise-change-1'));

    await waitFor(() => expect(mockOpenSheet).toHaveBeenCalled());
    expect(mockOpenSheet).toHaveBeenLastCalledWith(
      'sheets/exercise-picker',
      expect.objectContaining({ after: { category: 1, name: 1 } })
    );
  });

  it('corrects only the sets chosen by long-press and tap, across groups', async () => {
    await mount();
    await fireEvent(await screen.findByTestId('exercise-set-0'), 'longPress');
    await fireEvent.press(screen.getByTestId('exercise-set-3'));
    expect(screen.getByTestId('exercise-change-1')).toHaveTextContent('Change exercise (2)');

    await fireEvent.press(screen.getByTestId('exercise-change-1'));
    await waitFor(() => expect(mockOpenSheet).toHaveBeenCalled());

    await waitFor(() =>
      expect(engine.correctExerciseSets).toHaveBeenCalledWith('lift1', [0, 3], 28, 3)
    );
  });

  it('sends nothing when the picker sheet is cancelled', async () => {
    mockOpenSheet.mockResolvedValue({ kind: 'cancelled' });
    await mount();
    await fireEvent.press(await screen.findByTestId('exercise-change-0'));
    await waitFor(() => expect(mockOpenSheet).toHaveBeenCalled());

    expect(engine.correctExerciseSets).not.toHaveBeenCalled();
  });

  it('leaves selection on cancel, with nothing sent', async () => {
    await mount();
    await fireEvent(await screen.findByTestId('exercise-set-0'), 'longPress');
    await fireEvent.press(screen.getByTestId('exercise-selection-cancel'));

    expect(screen.queryByTestId('exercise-selection-cancel')).toBeNull();
    expect(screen.getByTestId('exercise-change-0')).toHaveTextContent('Change exercise');
    expect(engine.correctExerciseSets).not.toHaveBeenCalled();
  });

  it('shows what the watch wrote under a corrected set and reverts the group', async () => {
    const corrected = [
      set(0, 28, 3, 'Lat Pulldown', 'Unknown'),
      set(1, 28, 3, 'Lat Pulldown'),
      set(2, 2, 2, 'Row'),
    ];
    engine.getExerciseSets.mockReturnValue(sessionOf(corrected));
    await mount();

    expect(await screen.findByText('Watch: Unknown')).toBeTruthy();
    expect(screen.queryByTestId('exercise-revert-1')).toBeNull();
    await fireEvent.press(screen.getByTestId('exercise-revert-0'));

    expect(engine.revertExerciseCorrections).toHaveBeenCalledWith('lift1', [0]);
  });

  it('offers nothing on a session recorded on the phone', async () => {
    engine.getExerciseSets.mockReturnValue(sessionOf(watchSets, true));
    await mount();
    await screen.findByText('Row');

    expect(screen.queryByTestId('exercise-change-0')).toBeNull();
    await fireEvent(screen.getByTestId('exercise-set-0'), 'longPress');
    expect(screen.queryByTestId('exercise-selection-cancel')).toBeNull();
  });
});
