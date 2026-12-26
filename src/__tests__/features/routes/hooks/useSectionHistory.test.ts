import { renderHook } from '@testing-library/react-native';
import { useSectionHistory } from '@/features/routes/hooks/useSectionHistory';
import { getEngine } from '@/shared/native/engine';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/veloqrsStub').withOverrides({
    sections: require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
      require('@/shared/native/engine').getEngine()
    ).sections,
  })
);
jest.mock('@/shared/native/engine', () => {
  const getEngine = jest.fn();
  return { getEngine, isEngineReady: () => getEngine() != null };
});

const rows = [
  { id: 1n, at: '2026-08-01 00:00:00', kind: 'formed', details: null, geometryVersion: 1n },
  { id: 2n, at: '2026-08-20 00:00:00', kind: 'recut', details: null, geometryVersion: null },
];

describe('useSectionHistory', () => {
  it('reads the ledger from its own call, newest first, with numbers', async () => {
    const getHistory = jest.fn(() => rows);
    (getEngine as jest.Mock).mockReturnValue({
      getSectionHistory: getHistory,
      subscribe: () => () => {},
    });

    const { result } = await renderHook(() => useSectionHistory('sec1'));

    expect(getHistory).toHaveBeenCalledWith('sec1');
    expect(result.current.map((e) => e.kind)).toEqual(['recut', 'formed']);
    expect(result.current[0].id).toBe(2);
    expect(result.current[0].geometryVersion).toBeNull();
    expect(result.current[1].geometryVersion).toBe(1);
  });

  it('reads again when the refresh key moves, as after a revert', async () => {
    const getHistory = jest.fn(() => rows);
    (getEngine as jest.Mock).mockReturnValue({
      getSectionHistory: getHistory,
      subscribe: () => () => {},
    });

    const { rerender } = await renderHook(
      ({ key }: { key: number }) => useSectionHistory('sec1', key),
      { initialProps: { key: 0 } }
    );
    await rerender({ key: 1 });

    expect(getHistory).toHaveBeenCalledTimes(2);
  });

  it('reads nothing without a section and answers empty when the read fails', async () => {
    const getHistory = jest.fn(() => {
      throw new Error('Database');
    });
    (getEngine as jest.Mock).mockReturnValue({
      getSectionHistory: getHistory,
      subscribe: () => () => {},
    });

    const none = await renderHook(() => useSectionHistory(undefined));
    expect(none.result.current).toEqual([]);
    expect(getHistory).not.toHaveBeenCalled();

    const failed = await renderHook(() => useSectionHistory('sec1'));
    expect(failed.result.current).toEqual([]);
  });
});
