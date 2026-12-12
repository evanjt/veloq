import React from 'react';
import { fireEvent, render, renderHook, screen, waitFor, act } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useExerciseSets, useStrengthCardData } from '@/features/strength/hooks/useExerciseSets';
import { ExerciseTable } from '@/features/strength/components/ExerciseTable';
import { getEngine } from '@/shared/native/engine';
import { useAuthStore } from '@/shared/app/AuthStore';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('@/shared/native/engine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/engine', [
    () => ({
      isEngineReady: () => true,
      getEngine: jest.fn(),
    }),
    () => ({
      isEngineReady: () => true,
      getEngine: () => mockEngine,
    }),
  ])
);

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/veloqrsStub').withOverrides(
    require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
      require('@/shared/native/engine').getEngine()
    )
  )
);

jest.mock('expo-router', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-router', [
    () => ({
      ...jest.requireActual('expo-router'),
      router: { push: (...args: unknown[]) => mockRouterPush(...args) },
    }),
    () => jest.requireActual('expo-router'),
  ])
);

jest.mock('@/shared/app/NetworkContext', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/NetworkContext', [
    () => jest.requireActual('@/shared/app/NetworkContext'),
    () => ({
      useNetwork: () => ({ isOnline: mockIsOnline }),
      useIsOnline: () => mockIsOnline,
    }),
  ])
);

const mockRouterPush = jest.fn();

const engine = {
  getExerciseSets: jest.fn(),
  isFitProcessed: jest.fn(),
  fetchAndParseExerciseSets: jest.fn(),
  subscribe: jest.fn(() => () => {}),
};

const mockGetEngine = getEngine as jest.MockedFunction<typeof getEngine>;

let client: QueryClient;

function wrapper({ children }: { children: React.ReactNode }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

const aSet = {
  activityId: 'act1',
  setOrder: 0,
  exerciseCategory: 0,
  exerciseName: 1,
  displayName: 'Engine Squat',
  setType: 0,
  repetitions: 10,
  weightKg: 60,
};

const sessionOf = (sets: unknown[]) => ({
  sets,
  groups: [],
  activeSetCount: sets.length,
  exerciseCount: 0,
  totalVolumeKg: 0,
  totalDurationSecs: 0,
});

let mockIsOnline = true;

const mockFetch = jest.fn();

const mockEngine = {
  fetchAndParseExerciseSets: (...args: unknown[]) => mockFetch(...args),
  subscribe: () => () => {},
};

type Rows = Parameters<typeof useStrengthCardData>[0];

function row(activityId: string, over: Record<string, unknown> = {}) {
  return {
    activityId,
    settled: true,
    activeSetCount: 4,
    exerciseCount: 2,
    totalVolumeKg: 1200,
    muscles: [{ slug: 'chest', intensity: 2 }],
    ...over,
  };
}

const owed = (activityId: string) =>
  row(activityId, { settled: false, activeSetCount: 0, muscles: [] });

const renderStrengthCardData = (rows: unknown[]) =>
  renderHook(({ current }: { current: Rows }) => useStrengthCardData(current), {
    initialProps: { current: rows as Rows },
  });

const listeners = new Map<string, Set<(payload?: { activityId: string }) => void>>();

const engineUseExerciseSets = {
  getExerciseSets: jest.fn(),
  isFitProcessed: jest.fn(),
  fetchAndParseExerciseSets: jest.fn(),
  subscribe: jest.fn((event: string, cb: (payload?: { activityId: string }) => void) => {
    const subscribers = listeners.get(event) ?? new Set<typeof cb>();
    listeners.set(event, subscribers);
    subscribers.add(cb);
    return () => {
      subscribers.delete(cb);
    };
  }),
};

function announce(activityId: string) {
  listeners.get('fitParsed')?.forEach((cb) => cb({ activityId }));
}

function wrapperUseExerciseSets({ children }: { children: React.ReactNode }) {
  return React.createElement(QueryClientProvider, { client }, children);
}

const aSetUseExerciseSets = {
  activityId: 'act1',
  setOrder: 0,
  exerciseCategory: 0,
  exerciseName: 1,
  setType: 0,
  repetitions: 10,
  weightKg: 60,
  durationSecs: null,
  startTime: null,
};

afterAll(settleVariants);

describe('exerciseSetsNotDownloaded', () => {
  beforeAll(() => {
    useVariant('@/shared/native/engine', 0);
    useVariant('expo-router', 0);
    useVariant('@/shared/app/NetworkContext', 0);
  });

  /**
   * Scenario: a WeightTraining session whose FIT download failed. A retryable
   * failure records no status row, so the query caches an empty list under
   * `staleTime: Infinity` and the table renders nothing at all, which is exactly
   * what a session logged without sets renders.
   *
   * Expected behaviour: the hook says which of the two it is, and the table says
   * the sets have not been downloaded rather than drawing nothing.
   */

  beforeEach(() => {
    jest.clearAllMocks();
    client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    mockGetEngine.mockReturnValue(engine as unknown as ReturnType<typeof getEngine>);
    engine.getExerciseSets.mockReturnValue(sessionOf([]));
    engine.isFitProcessed.mockReturnValue(false);
    engine.fetchAndParseExerciseSets.mockReturnValue(true);
  });

  afterEach(() => {
    client.clear();
  });

  describe('the exercise sets hook', () => {
    it('says the sets are not downloaded when nothing has settled the activity', async () => {
      const { result } = await renderHook(() => useExerciseSets('act1', 'WeightTraining'), {
        wrapper,
      });

      await waitFor(() => expect(result.current.outcome).toBe('pending'));
    });

    /** A status row is the engine's settled verdict: the session has no sets. */
    it('says the session is genuinely empty once the engine has settled it', async () => {
      engine.isFitProcessed.mockReturnValue(true);

      const { result } = await renderHook(() => useExerciseSets('act1', 'WeightTraining'), {
        wrapper,
      });

      await waitFor(() => expect(result.current.outcome).toBe('empty'));
    });

    it('says loaded when there are sets, whatever the status row says', async () => {
      engine.getExerciseSets.mockReturnValue(sessionOf([aSet]));

      const { result } = await renderHook(() => useExerciseSets('act1', 'WeightTraining'), {
        wrapper,
      });

      await waitFor(() => expect(result.current.outcome).toBe('loaded'));
    });

    /** A throw out of the engine is a failed read, not ignorance about a download. */
    it('reports an error when the engine read threw', async () => {
      engine.getExerciseSets.mockImplementation(() => {
        throw new Error('ffi');
      });

      const { result } = await renderHook(() => useExerciseSets('act1', 'WeightTraining'), {
        wrapper,
      });

      await waitFor(() => expect(result.current.isError).toBe(true));
      expect(engine.fetchAndParseExerciseSets).not.toHaveBeenCalled();
    });

    /** Not a strength activity at all: the hook is disabled and claims nothing. */
    vaultIt('says nothing for an activity that carries no FIT file', async () => {
      const { result } = await renderHook(() => useExerciseSets('act1', 'Ride'), { wrapper });

      await waitFor(() => expect(result.current.outcome).toBe('pending'));
      expect(engine.getExerciseSets).not.toHaveBeenCalled();
    });
  });

  describe('the exercise table with no sets', () => {
    it('says they have not been downloaded when the activity has not settled', async () => {
      await render(
        <ExerciseTable activityId="act1" activityType="WeightTraining" isDark={false} />,
        {
          wrapper,
        }
      );

      await waitFor(() => expect(screen.getByText('strength.setsNotDownloaded')).toBeTruthy());
    });

    it('draws nothing for a session the engine settled as set-free', async () => {
      engine.isFitProcessed.mockReturnValue(true);

      const tree = await render(
        <ExerciseTable activityId="act1" activityType="WeightTraining" isDark={false} />,
        { wrapper }
      );

      await waitFor(() => expect(tree.toJSON()).toBeNull());
    });
  });

  describe('the exercise table when the read throws', () => {
    it('shows the failure with a retry that reads again', async () => {
      engine.getExerciseSets.mockImplementationOnce(() => {
        throw new Error('ffi');
      });

      await render(
        <ExerciseTable activityId="act1" activityType="WeightTraining" isDark={false} />,
        {
          wrapper,
        }
      );

      await waitFor(() => expect(screen.getByTestId('exercise-table-error')).toBeTruthy());
      expect(screen.queryByText('strength.setsNotDownloaded')).toBeNull();

      await fireEvent.press(screen.getByTestId('exercise-table-error-retry'));

      await waitFor(() => expect(screen.getByText('strength.setsNotDownloaded')).toBeTruthy());
      expect(screen.queryByTestId('exercise-table-error')).toBeNull();
    });
  });

  describe('the exercise table with sets', () => {
    /**
     * Expected behaviour: the totals row and the exercise count show the
     * engine's session figures, whatever the raw sets would sum to here.
     */
    it('shows the engine session totals and groups', async () => {
      engine.getExerciseSets.mockReturnValue({
        sets: [aSet],
        groups: [
          {
            name: 'Engine Squat',
            exerciseCategory: 0,
            sets: [aSet],
            restSeconds: [60],
            hasReps: true,
            hasWeight: true,
            hasTime: true,
            bestSetStandsOut: true,
            bestSet: aSet,
          },
        ],
        activeSetCount: 7,
        exerciseCount: 1,
        totalVolumeKg: 4321,
        totalDurationSecs: 0,
      });

      await render(
        <ExerciseTable
          activityId="act1"
          activityType="WeightTraining"
          isDark={false}
          exerciseGroups={[
            {
              name: 'Engine Squat',
              exerciseCategory: 0,
              sets: [{ ...aSet, weightKg: 70 }],
              bestSet: { ...aSet, weightKg: 70 },
              restSeconds: [180],
              hasReps: true,
              hasWeight: true,
              hasTime: true,
              bestSetStandsOut: false,
            },
          ]}
        />,
        { wrapper }
      );

      await waitFor(() => expect(screen.getByText('Engine Squat')).toBeTruthy());
      expect(screen.getByText(/9,526 lbs/)).toBeTruthy();
      expect(screen.getByText(/strength.bestSet/)).toBeTruthy();
      expect(screen.getByText(/strength.restBetweenSets: 1:00/)).toBeTruthy();
      expect(screen.queryByText(/strength.restBetweenSets: 3:00/)).toBeNull();
      await fireEvent.press(screen.getByRole('button', { name: 'strength.openExerciseHistory' }));
      expect(mockRouterPush).toHaveBeenCalledWith('/exercise/0');
    });
  });

  describe('the exercise table with a body-weight exercise', () => {
    /**
     * Expected behaviour: a set logged with repetitions and no load reads as its
     * repetitions alone. The engine sends no weight, so no weight is printed, and
     * a missing cell in the set rows is the absent mark rather than a zero.
     */
    it('prints the best set as its repetitions, with no invented zero load', async () => {
      const pushUp = {
        ...aSet,
        displayName: 'Engine Push-up',
        weightKg: undefined,
        repetitions: 12,
      };
      engine.getExerciseSets.mockReturnValue({
        sets: [pushUp, aSet],
        groups: [
          {
            name: 'Engine Push-up',
            exerciseCategory: 0,
            sets: [pushUp, aSet],
            restSeconds: [],
            bestSet: pushUp,
            hasReps: true,
            hasWeight: true,
            hasTime: true,
            bestSetStandsOut: true,
          },
        ],
        activeSetCount: 1,
        exerciseCount: 1,
        totalVolumeKg: 0,
        totalDurationSecs: 0,
      });

      await render(
        <ExerciseTable activityId="act1" activityType="WeightTraining" isDark={false} />,
        {
          wrapper,
        }
      );

      await waitFor(() => expect(screen.getByText('Engine Push-up')).toBeTruthy());
      const bestSet = screen.getByText(/strength.bestSet/);
      expect(bestSet).toHaveTextContent('strength.bestSet: strength.repsCount');
      expect(screen.queryByText(/0 kg/)).toBeNull();
      expect(screen.queryByText(/0 lbs/)).toBeNull();
      const absent = screen.getAllByLabelText('common.noData');
      expect(absent.length).toBeGreaterThanOrEqual(2);
      absent.forEach((cell) => expect(cell).toHaveTextContent('--'));
    });
  });
});

describe('strengthCardData', () => {
  beforeAll(() => {
    useVariant('@/shared/native/engine', 1);
    useVariant('expo-router', 1);
    useVariant('@/shared/app/NetworkContext', 1);
  });

  /**
   * Scenario: the feed's highlights read hands over one row per strength
   * activity it holds.
   *
   * Expected behaviour: the rows with active sets become cards, a download still
   * owed is asked for once per activity, a reconnect asks again, and a re-read
   * that changes one activity leaves the other cards as the same objects.
   */

  beforeEach(() => {
    jest.clearAllMocks();
    mockIsOnline = true;
    useAuthStore.setState({ isDemoMode: false });
  });

  describe('useStrengthCardData', () => {
    it('turns a row with active sets into what the card paints', async () => {
      const { result } = await renderStrengthCardData([row('s1')]);

      expect(result.current.get('s1')).toEqual({
        muscles: [{ slug: 'chest', intensity: 2 }],
        exerciseCount: 2,
        setCount: 4,
        totalWeight: 1200,
      });
    });

    it('gives no entry to an activity without active sets, and asks for nothing settled', async () => {
      const { result } = await renderStrengthCardData([
        row('s1', { activeSetCount: 0, muscles: [] }),
      ]);

      expect(result.current.size).toBe(0);
      expect(mockFetch).not.toHaveBeenCalled();
    });

    vaultIt('holds nothing for a feed with no strength activity', async () => {
      const { result } = await renderStrengthCardData([]);

      expect(result.current.size).toBe(0);
      expect(mockFetch).not.toHaveBeenCalled();
    });

    it('asks once for a download that is still owed, however often the rows arrive', async () => {
      const { rerender } = await renderStrengthCardData([row('s1'), owed('s2')]);
      await rerender({ current: [row('s1'), owed('s2')] as Rows });
      await rerender({ current: [row('s1'), owed('s2')] as Rows });

      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(mockFetch).toHaveBeenCalledWith('s2');
    });

    it('draws the card once the parse lands in the next rows', async () => {
      const { result, rerender } = await renderStrengthCardData([owed('s1')]);
      expect(result.current.size).toBe(0);

      await rerender({ current: [row('s1')] as Rows });

      expect(result.current.get('s1')?.setCount).toBe(4);
    });

    it('asks again for a download a dead connection lost, once the radio is back', async () => {
      mockIsOnline = false;
      const rows = [owed('s1')] as Rows;
      const { rerender } = await renderStrengthCardData(rows);
      expect(mockFetch).toHaveBeenCalledTimes(1);

      mockIsOnline = true;
      await act(() => rerender({ current: rows }));

      expect(mockFetch).toHaveBeenCalledTimes(2);
    });

    vaultIt('keeps a settled card as the same object when another activity parses', async () => {
      const { result, rerender } = await renderStrengthCardData([row('s1'), owed('s2')]);
      const before = result.current.get('s1');

      await rerender({ current: [row('s1'), row('s2')] as Rows });

      expect(result.current.get('s1')).toBe(before);
      expect(result.current.has('s2')).toBe(true);
    });

    it('replaces the card whose content moved', async () => {
      const { result, rerender } = await renderStrengthCardData([row('s1')]);
      const before = result.current.get('s1');

      await rerender({ current: [row('s1', { activeSetCount: 5 })] as Rows });

      expect(result.current.get('s1')).not.toBe(before);
      expect(result.current.get('s1')?.setCount).toBe(5);
    });

    it('asks the engine for a demo activity, which settles it from the demo corpus', async () => {
      useAuthStore.setState({ isDemoMode: true });
      await renderStrengthCardData([owed('demo-test-6')]);

      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(mockFetch.mock.calls[0][0]).toBe('demo-test-6');
    });
  });
});

describe('useExerciseSets', () => {
  beforeAll(() => {
    useVariant('@/shared/native/engine', 0);
    useVariant('expo-router', 1);
    useVariant('@/shared/app/NetworkContext', 0);
  });

  /**
   * Scenario: a WeightTraining card reads its sets from SQLite while Rust
   * downloads the FIT file in the background.
   *
   * Expected behaviour: a settled activity is never re-requested, an unsettled one
   * asks Rust once and then waits for the engine to announce the parse, and no
   * engine call is made on a timer while it waits.
   */

  beforeEach(() => {
    jest.clearAllMocks();
    listeners.clear();
    client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    mockGetEngine.mockReturnValue(engineUseExerciseSets as unknown as ReturnType<typeof getEngine>);
    engineUseExerciseSets.getExerciseSets.mockReturnValue(sessionOf([]));
    engineUseExerciseSets.isFitProcessed.mockReturnValue(false);
    engineUseExerciseSets.fetchAndParseExerciseSets.mockReturnValue(true);
    useAuthStore.setState({ isAuthenticated: true, isDemoMode: false });
  });

  afterEach(() => {
    client.clear();
  });

  it('returns cached sets without asking Rust to download', async () => {
    engineUseExerciseSets.getExerciseSets.mockReturnValue(sessionOf([aSetUseExerciseSets]));

    const { result } = await renderHook(() => useExerciseSets('act1', 'WeightTraining'), {
      wrapper: wrapperUseExerciseSets,
    });

    await waitFor(() => expect(result.current.data).toHaveLength(1));
    expect(engineUseExerciseSets.fetchAndParseExerciseSets).not.toHaveBeenCalled();
  });

  it('does not re-download an activity that has already settled', async () => {
    engineUseExerciseSets.isFitProcessed.mockReturnValue(true);

    const { result } = await renderHook(() => useExerciseSets('act1', 'WeightTraining'), {
      wrapper: wrapperUseExerciseSets,
    });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual([]);
    expect(engineUseExerciseSets.fetchAndParseExerciseSets).not.toHaveBeenCalled();
  });

  it('asks Rust for an unsettled activity and reads back what the parse announces', async () => {
    const { result } = await renderHook(() => useExerciseSets('act1', 'WeightTraining'), {
      wrapper: wrapperUseExerciseSets,
    });

    await waitFor(() =>
      expect(engineUseExerciseSets.fetchAndParseExerciseSets).toHaveBeenCalledWith('act1')
    );
    await waitFor(() => expect(result.current.data).toEqual([]));

    engineUseExerciseSets.getExerciseSets.mockReturnValue(sessionOf([aSetUseExerciseSets]));
    await act(() => announce('act1'));
    await waitFor(() => expect(result.current.data).toHaveLength(1));
  });

  it('ignores a parse announced for another activity', async () => {
    const { result } = await renderHook(() => useExerciseSets('act1', 'WeightTraining'), {
      wrapper: wrapperUseExerciseSets,
    });

    await waitFor(() =>
      expect(engineUseExerciseSets.fetchAndParseExerciseSets).toHaveBeenCalledWith('act1')
    );
    const reads = engineUseExerciseSets.getExerciseSets.mock.calls.length;

    await act(() => announce('act2'));
    await waitFor(() => expect(result.current.isFetching).toBe(false));
    expect(engineUseExerciseSets.getExerciseSets).toHaveBeenCalledTimes(reads);
  });

  vaultIt('makes no engine call between the request and the announcement', async () => {
    jest.useFakeTimers();
    try {
      const { result } = await renderHook(() => useExerciseSets('act1', 'WeightTraining'), {
        wrapper: wrapperUseExerciseSets,
      });

      await waitFor(() =>
        expect(engineUseExerciseSets.fetchAndParseExerciseSets).toHaveBeenCalledWith('act1')
      );
      const reads = engineUseExerciseSets.getExerciseSets.mock.calls.length;

      await act(() => {
        jest.advanceTimersByTime(60_000);
      });

      expect(engineUseExerciseSets.getExerciseSets).toHaveBeenCalledTimes(reads);
      expect(engineUseExerciseSets.fetchAndParseExerciseSets).toHaveBeenCalledTimes(1);
      expect(result.current.data).toEqual([]);
    } finally {
      jest.useRealTimers();
    }
  });

  vaultIt('stops listening once the card unmounts', async () => {
    const { unmount } = await renderHook(() => useExerciseSets('act1', 'WeightTraining'), {
      wrapper: wrapperUseExerciseSets,
    });

    await waitFor(() =>
      expect(engineUseExerciseSets.subscribe).toHaveBeenCalledWith(
        'fitParsed',
        expect.any(Function)
      )
    );
    await unmount();

    expect(listeners.get('fitParsed')?.size ?? 0).toBe(0);
  });

  it('skips the download entirely for a non-strength activity', async () => {
    const { result } = await renderHook(() => useExerciseSets('act1', 'Ride'), {
      wrapper: wrapperUseExerciseSets,
    });

    await waitFor(() => expect(result.current.fetchStatus).toBe('idle'));
    expect(engineUseExerciseSets.getExerciseSets).not.toHaveBeenCalled();
    expect(engineUseExerciseSets.fetchAndParseExerciseSets).not.toHaveBeenCalled();
  });
});
