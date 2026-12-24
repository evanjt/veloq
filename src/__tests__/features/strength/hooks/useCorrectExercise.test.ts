/**
 * Scenario: the athlete changes the exercise of some sets of a watch session,
 * or puts them back.
 *
 * Expected behaviour: the session the engine returns is written into the
 * exercise-sets query, and the strength reads and the activity detail are
 * invalidated so every screen shows the correction after one write.
 */

import { act, renderHook, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query';
import React from 'react';

import { DOCUMENTS_ROOT } from '@/features/recording/light';
import { useCorrectExercise } from '@/features/strength/hooks/useCorrectExercise';
import { getEngine } from '@/shared/native/engine';
import { queryKeys } from '@/shared/query/queryKeys';
import { appMutationOptions, appQueryOptions } from '@/shared/query/QueryProvider';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/veloqrsStub').withOverrides(
    require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
      require('@/shared/native/engine').getEngine()
    )
  )
);

jest.mock('@/shared/native/engine', () => ({
  isEngineReady: () => true,
  getEngine: jest.fn(),
}));

const corrected = {
  sets: [],
  groups: [],
  activeSetCount: 0,
  exerciseCount: 0,
  totalVolumeKg: 0,
  totalDurationSecs: 0,
};

const engine = {
  correctExerciseSets: jest.fn(),
  revertExerciseCorrections: jest.fn(),
  editRecordedStrengthSet: jest.fn(),
};

let client: QueryClient;
let invalidate: jest.SpyInstance;

function wrapper({ children }: { children: React.ReactNode }) {
  return React.createElement(QueryClientProvider, { client }, children);
}

beforeEach(() => {
  jest.clearAllMocks();
  // The app's own defaults, so the client behaves as the screen's does.
  client = new QueryClient({
    defaultOptions: {
      queries: { ...appQueryOptions, retry: false },
      mutations: appMutationOptions,
    },
  });
  invalidate = jest.spyOn(client, 'invalidateQueries');
  (getEngine as jest.Mock).mockReturnValue(engine);
  engine.correctExerciseSets.mockReturnValue(corrected);
  engine.revertExerciseCorrections.mockReturnValue(corrected);
  engine.editRecordedStrengthSet.mockReturnValue(corrected);
});

afterEach(() => {
  onlineManager.setOnline(true);
  client.clear();
});

const keysInvalidated = () => invalidate.mock.calls.map(([filters]) => filters.queryKey);

it('puts the corrected session in the exercise-sets query and invalidates what reads it', async () => {
  const { result } = await renderHook(() => useCorrectExercise('act1'), { wrapper });

  await act(async () => {
    await result.current.correct.mutateAsync({ setOrders: [3, 4], category: 28, name: 3 });
  });

  expect(engine.correctExerciseSets).toHaveBeenCalledWith('act1', [3, 4], 28, 3);
  expect(client.getQueryData(queryKeys.strength.exerciseSets('act1'))).toEqual({
    session: corrected,
    settled: true,
  });
  expect(keysInvalidated()).toEqual(
    expect.arrayContaining([queryKeys.strength.all, queryKeys.activities.detail('act1')])
  );
});

it('reverts through the engine and writes the session it returns', async () => {
  const { result } = await renderHook(() => useCorrectExercise('act1'), { wrapper });

  await act(async () => {
    await result.current.revert.mutateAsync({ setOrders: [3] });
  });

  expect(engine.revertExerciseCorrections).toHaveBeenCalledWith('act1', [3]);
  expect(client.getQueryData(queryKeys.strength.exerciseSets('act1'))).toEqual({
    session: corrected,
    settled: true,
  });
  expect(keysInvalidated()).toEqual(
    expect.arrayContaining([queryKeys.strength.all, queryKeys.activities.detail('act1')])
  );
});

it('leaves the query alone when the engine refuses', async () => {
  engine.correctExerciseSets.mockImplementation(() => {
    throw new Error('this session was recorded on the phone');
  });
  const { result } = await renderHook(() => useCorrectExercise('act1'), { wrapper });

  await act(async () => {
    await expect(
      result.current.correct.mutateAsync({ setOrders: [3], category: 28, name: 3 })
    ).rejects.toThrow('recorded on the phone');
  });

  expect(client.getQueryData(queryKeys.strength.exerciseSets('act1'))).toBeUndefined();
  expect(invalidate).not.toHaveBeenCalled();
});

describe('while the device is offline', () => {
  /**
   * Scenario: the athlete has no signal in the gym and edits a recorded set, or
   * removes one, from the lift's Exercises page.
   * Expected behaviour: the write runs at once, because it is a local engine
   * write. A failure the engine raises is reported to the screen rather than
   * left paused behind the online flag.
   */

  beforeEach(() => {
    onlineManager.setOnline(false);
  });

  it('writes a recorded set through the engine and reports success', async () => {
    const { result } = await renderHook(() => useCorrectExercise('act1'), { wrapper });

    act(() => {
      result.current.edit.mutate({ kind: 'Remove', setOrder: 1 });
    });

    await waitFor(() => expect(result.current.edit.isSuccess).toBe(true));
    expect(engine.editRecordedStrengthSet).toHaveBeenCalledTimes(1);
    expect(engine.editRecordedStrengthSet).toHaveBeenCalledWith(
      'act1',
      { kind: 'Remove', setOrder: 1 },
      DOCUMENTS_ROOT
    );
  });

  it('shows an engine refusal and does not replay the write', async () => {
    engine.editRecordedStrengthSet.mockImplementation(() => {
      throw new Error('a set must remain');
    });
    const { result } = await renderHook(() => useCorrectExercise('act1'), { wrapper });

    act(() => {
      result.current.edit.mutate({ kind: 'Remove', setOrder: 2 });
    });

    await waitFor(() => expect(result.current.edit.isError).toBe(true));
    expect(engine.editRecordedStrengthSet).toHaveBeenCalledTimes(1);
  });
});
