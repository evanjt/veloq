/**
 * Scenario: the feed card drew its sparklines from a second engine call beside
 * the startup bundle it had already read, and that call re-ran on every
 * wellness invalidation, which every `activities` event causes.
 *
 * Expected behaviour: the sparklines come with the bundle. A caller with no
 * bundle, the settings preview, keeps its own read.
 */

import { act, renderHook } from '@testing-library/react-native';

import { useSummaryCardData } from '@/features/home/hooks/useSummaryCardData';
import { getEngine } from '@/shared/native/engine';
import { summaryCardBundle } from '../__shared__/summaryCardBundle';

jest.mock('veloqrs', () =>
  require('../__shared__/veloqrsStub').withOverrides(
    require('../__shared__/veloqrsStub').namespacesOver(() =>
      require('@/shared/native/engine').getEngine()
    )
  )
);

jest.mock('@/shared/native/engine', () => {
  const getEngine = jest.fn();
  return { getEngine, isEngineReady: () => getEngine() != null };
});
jest.mock('@/shared/app/useAthlete', () => ({ useAthlete: () => ({ data: undefined }) }));
let mockWellnessGeneration = 0;
jest.mock('@/features/wellness', () => ({
  ...jest.requireActual('@/features/wellness/lib/wellnessSourceCopy'),
  useHasWellnessSource: () => true,
  useWellnessSource: () => undefined,
  useWellness: () => ({ data: undefined }),
  useWellnessGeneration: () => mockWellnessGeneration,
}));
jest.mock('@/features/stats', () => ({ usePaceCurve: () => ({ data: undefined }) }));
jest.mock('@/shared/app/useMetricSystem', () => ({ useMetricSystem: () => true }));

const mockGetEngine = getEngine as jest.MockedFunction<typeof getEngine>;

const CARD = summaryCardBundle({
  currentWeek: { count: 4, totalDuration: 7200 },
  prevWeek: { count: 2, totalDuration: 3600 },
  ftpTrend: { latestFtp: 250, previousFtp: 240 },
  runPaceTrend: { latestPace: 3.5, previousPace: 3.4 },
  swimPaceTrend: { latestPace: 1.2, previousPace: 1.2 },
});

const SPARKLINES = {
  fitness: [70, 71, 72],
  fatigue: [60, 61, 62],
  form: [10, 10, 10],
  formZone: Array(3).fill('greyZone'),
  formText: Array(3).fill('0'),
  hrv: [55, 56, 57],
  rhr: [48, 48, 47],
  hrvRead: [true, false, true],
  rhrRead: [true, true, true],
};

const engine = {
  getSummaryCardData: jest.fn(() => CARD),
  getWellnessSparklines: jest.fn(() => SPARKLINES),
  subscribe: jest.fn(() => () => {}),
};

beforeEach(() => {
  jest.clearAllMocks();
  mockWellnessGeneration = 0;
  mockGetEngine.mockReturnValue(engine as unknown as ReturnType<typeof getEngine>);
});

describe('the feed card sparklines', () => {
  it('come from the bundle, with no second engine call', async () => {
    const { result } = await renderHook(() =>
      useSummaryCardData(CARD, { awaitPrecomputed: true, precomputedSparklines: SPARKLINES })
    );

    expect(engine.getWellnessSparklines).not.toHaveBeenCalled();
    expect(result.current.fitnessData).toEqual(SPARKLINES.fitness);
    expect(result.current.hrvData).toEqual(SPARKLINES.hrv);
    expect(result.current.hrvRead).toEqual(SPARKLINES.hrvRead);
    expect(result.current.rhrRead).toEqual(SPARKLINES.rhrRead);
  });

  vaultIt('are absent rather than re-read when the bundle carries none', async () => {
    const { result } = await renderHook(() =>
      useSummaryCardData(CARD, { awaitPrecomputed: true, precomputedSparklines: null })
    );

    expect(engine.getWellnessSparklines).not.toHaveBeenCalled();
    expect(result.current.fitnessData).toBeUndefined();
  });

  vaultIt('are not read while the feed waits for the bundle', async () => {
    const { result } = await renderHook(() =>
      useSummaryCardData(undefined, { awaitPrecomputed: true })
    );

    expect(engine.getWellnessSparklines).not.toHaveBeenCalled();
    expect(result.current.fitnessData).toBeUndefined();
  });

  it('are read for a caller with no bundle to wait for', async () => {
    const { result } = await renderHook(() => useSummaryCardData());

    expect(engine.getWellnessSparklines).toHaveBeenCalledWith(30);
    expect(result.current.fitnessData).toEqual(SPARKLINES.fitness);
  });

  vaultIt(
    'are read again after a wellness sync and a pull-to-refresh, and not on a bare render',
    async () => {
      const { result, rerender } = await renderHook(() => useSummaryCardData());
      expect(engine.getWellnessSparklines).toHaveBeenCalledTimes(1);

      await rerender({});
      expect(engine.getWellnessSparklines).toHaveBeenCalledTimes(1);

      mockWellnessGeneration = 1;
      await rerender({});
      expect(engine.getWellnessSparklines).toHaveBeenCalledTimes(2);

      await act(async () => {
        await result.current.refetch();
      });
      expect(engine.getWellnessSparklines).toHaveBeenCalledTimes(3);
    }
  );
});
