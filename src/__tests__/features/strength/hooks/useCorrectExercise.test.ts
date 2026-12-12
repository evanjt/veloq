/**
 * Scenario: the athlete changes the exercise of some sets of a watch session,
 * or puts them back.
 *
 * Expected behaviour: the session the engine returns is written into the
 * exercise-sets query, and the strength reads and the activity detail are
 * invalidated so every screen shows the correction after one write.
 */

import { act, renderHook } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';

import { useCorrectExercise } from '@/features/strength/hooks/useCorrectExercise';
import { getEngine } from '@/shared/native/engine';
import { queryKeys } from '@/shared/query/queryKeys';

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
};

let client: QueryClient;
let invalidate: jest.SpyInstance;

function wrapper({ children }: { children: React.ReactNode }) {
  return React.createElement(QueryClientProvider, { client }, children);
}

beforeEach(() => {
  jest.clearAllMocks();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  invalidate = jest.spyOn(client, 'invalidateQueries');
  (getEngine as jest.Mock).mockReturnValue(engine);
  engine.correctExerciseSets.mockReturnValue(corrected);
  engine.revertExerciseCorrections.mockReturnValue(corrected);
});

afterEach(() => client.clear());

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
