/**
 * Scenario: the corridor listing behind the names a user typed.
 * Expected behaviour: every intent the engine holds is listed, dormant ones
 * included, and a delete removes exactly the intent that was asked for.
 */

import { renderHook, act } from '@testing-library/react-native';
import { useNamedCorridors } from '@/features/routes/hooks/useNamedCorridors';
import { getEngine } from '@/shared/native/engine';
import { encodeTrack } from '@/__tests__/__shared__/trackBytes';

// An engine handed back here is an open one, and no handle is a closed one.
jest.mock('@/shared/native/engine', () => {
  const getEngine = jest.fn();
  return { getEngine, isEngineReady: () => Boolean(getEngine()) };
});

// Real decoder, native binding stubbed out: the footprint bytes are the point.
jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/veloqrsStub').withOverrides({
    sections: {
      ...require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
        require('@/shared/native/engine').getEngine()
      ).sections,
      // The bound namespace answers a closed handle with its typed default.
      getNamedCorridors: () =>
        require('@/shared/native/engine').getEngine()?.getNamedCorridors() ?? [],
      removeNamedCorridor: (intentId: string) =>
        require('@/shared/native/engine').getEngine()?.removeNamedCorridor(intentId) ?? false,
    },
    decodeCoords: jest.requireActual('../../../../../modules/veloqrs/src/coords').decodeCoords,
  })
);

const FOOTPRINT = encodeTrack([
  { latitude: 46.5, longitude: 7.1 },
  { latitude: 46.6, longitude: 7.2 },
]);

function corridor(over: Record<string, unknown> = {}) {
  return {
    intentId: 'intent-1',
    name: 'The river climb',
    encodedFootprint: FOOTPRINT,
    sportType: 'Ride',
    createdAt: '2026-08-01 09:00:00',
    sectionId: 'sec-1',
    coverage: 0.82,
    primary: true,
    ...over,
  };
}

function engineWith(rows: ReturnType<typeof corridor>[]) {
  const state = { rows };
  const listeners = new Map<string, Set<() => void>>();
  return {
    state,
    listeners,
    getNamedCorridors: jest.fn(() => state.rows),
    // The stub announces the way the client does. `removeNamedCorridor` in
    // `delegates/sections/mutations.ts` calls `host.notify('sections')` after a
    // successful removal, so a stub that stays silent would let a hook pass
    // that only ever re-read through a bump of its own.
    removeNamedCorridor: jest.fn((intentId: string) => {
      state.rows = state.rows.filter((r) => r.intentId !== intentId);
      listeners.get('sections')?.forEach((cb) => cb());
      return true;
    }),
    subscribe: jest.fn((event: string, cb: () => void) => {
      const set = listeners.get(event) ?? new Set<() => void>();
      set.add(cb);
      listeners.set(event, set);
      return () => set.delete(cb);
    }),
  };
}

describe('useNamedCorridors', () => {
  it('is empty when the user has named nothing', async () => {
    const engine = engineWith([]);
    (getEngine as jest.Mock).mockReturnValue(engine);
    const { result } = await renderHook(() => useNamedCorridors());
    expect(result.current.corridors).toEqual([]);
    expect(result.current.state).toBe('ready');
  });

  it('is empty and refuses a delete without an engine', async () => {
    (getEngine as jest.Mock).mockReturnValue(null);
    const { result } = await renderHook(() => useNamedCorridors());
    expect(result.current.corridors).toEqual([]);
    // Empty because nothing could be read, which the screen must not call
    // "you have named nothing".
    expect(result.current.state).toBe('closed');
    expect(result.current.remove('intent-1')).toBe(false);
  });

  it('decodes one corridor footprint and carries its resolution through', async () => {
    (getEngine as jest.Mock).mockReturnValue(engineWith([corridor()]));
    const { result } = await renderHook(() => useNamedCorridors());

    expect(result.current.corridors).toHaveLength(1);
    const only = result.current.corridors[0];
    expect(only.name).toBe('The river climb');
    expect(only.sectionId).toBe('sec-1');
    expect(only.dormant).toBe(false);
    expect(only.footprint).toHaveLength(2);
    expect(only.footprint[0].latitude).toBeCloseTo(46.5, 6);
    expect(only.footprint[1].longitude).toBeCloseTo(7.2, 6);
  });

  it('marks a corridor dormant when no visible section carries its name', async () => {
    (getEngine as jest.Mock).mockReturnValue(
      engineWith([corridor({ sectionId: undefined, coverage: 0, primary: false })])
    );
    const { result } = await renderHook(() => useNamedCorridors());
    expect(result.current.corridors[0].dormant).toBe(true);
  });

  it('keeps both intents when a second name lands on the same ground', async () => {
    (getEngine as jest.Mock).mockReturnValue(
      engineWith([
        corridor(),
        corridor({ intentId: 'intent-2', name: 'The river climb', primary: false }),
      ])
    );
    const { result } = await renderHook(() => useNamedCorridors());

    expect(result.current.corridors.map((c) => c.intentId)).toEqual(['intent-1', 'intent-2']);
    expect(result.current.corridors.map((c) => c.primary)).toEqual([true, false]);
  });

  it('deletes only the named intent and re-reads, and a second delete is a no-op', async () => {
    const engine = engineWith([corridor(), corridor({ intentId: 'intent-2', name: 'Back lane' })]);
    (getEngine as jest.Mock).mockReturnValue(engine);
    const { result } = await renderHook(() => useNamedCorridors());

    await act(() => {
      expect(result.current.remove('intent-1')).toBe(true);
    });
    expect(engine.removeNamedCorridor).toHaveBeenCalledWith('intent-1');
    expect(result.current.corridors.map((c) => c.intentId)).toEqual(['intent-2']);

    await act(() => {
      result.current.remove('intent-1');
    });
    expect(result.current.corridors.map((c) => c.intentId)).toEqual(['intent-2']);
  });

  it('shows a name given again after a delete', async () => {
    const engine = engineWith([corridor()]);
    (getEngine as jest.Mock).mockReturnValue(engine);
    const { result } = await renderHook(() => useNamedCorridors());

    await act(() => {
      result.current.remove('intent-1');
    });
    expect(result.current.corridors).toEqual([]);

    engine.state.rows = [corridor({ intentId: 'intent-9' })];
    await act(() => {
      engine.listeners.get('sections')?.forEach((cb) => cb());
    });
    expect(result.current.corridors.map((c) => c.intentId)).toEqual(['intent-9']);
  });

  vaultIt('re-reads once on the announcement a removal makes', async () => {
    const engine = engineWith([corridor()]);
    (getEngine as jest.Mock).mockReturnValue(engine);
    const { result } = await renderHook(() => useNamedCorridors());
    const afterMount = engine.getNamedCorridors.mock.calls.length;

    await act(() => {
      result.current.remove('intent-1');
    });

    // The announcement is what brings the read back. One read for the one
    // change, so nothing beside it is re-reading the same rows.
    expect(engine.getNamedCorridors.mock.calls.length).toBe(afterMount + 1);
    expect(result.current.corridors).toEqual([]);
  });

  it('reports a failed delete instead of dropping the row', async () => {
    const engine = engineWith([corridor()]);
    engine.removeNamedCorridor.mockReturnValue(false);
    (getEngine as jest.Mock).mockReturnValue(engine);
    const { result } = await renderHook(() => useNamedCorridors());

    await act(() => {
      expect(result.current.remove('intent-1')).toBe(false);
    });
    expect(result.current.corridors).toHaveLength(1);
  });
});
