/**
 * Scenario: the Explore Map opens with the smart style, and its viewport centre becomes known
 * when the activities load.
 *
 * Expected behaviour: coverage is asked of the engine once, for the first centre, and a later
 * pan to ground with other coverage does not change the answer.
 */

import { renderHook } from '@testing-library/react-native';
import { useOpenImagerySharp } from '@/features/maps/hooks/useOpenImagerySharp';

jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub'));

const mockCovers = jest.requireMock('veloqrs').basemap.regionalImageryCoversPoint as jest.Mock;

describe('useOpenImagerySharp', () => {
  beforeEach(() => mockCovers.mockReset());

  it('has no verdict until a centre is known', async () => {
    const { result } = await renderHook(() => useOpenImagerySharp(null));

    expect(result.current).toBeUndefined();
    expect(mockCovers).not.toHaveBeenCalled();
  });

  it('asks the engine for the centre, longitude first', async () => {
    mockCovers.mockReturnValue(true);
    const { result } = await renderHook(() => useOpenImagerySharp([8.5, 47.4]));

    expect(mockCovers).toHaveBeenCalledWith(8.5, 47.4);
    expect(result.current).toBe(true);
  });

  it('keeps the first answer when the centre moves', async () => {
    mockCovers.mockReturnValue(true);
    const { result, rerender } = await renderHook(
      ({ centre }: { centre: [number, number] | null }) => useOpenImagerySharp(centre),
      { initialProps: { centre: null as [number, number] | null } }
    );
    await rerender({ centre: [8.5, 47.4] });
    mockCovers.mockReturnValue(false);
    await rerender({ centre: [-40, 10] });

    expect(result.current).toBe(true);
    expect(mockCovers).toHaveBeenCalledTimes(1);
  });

  it('has no verdict when the engine has none', async () => {
    mockCovers.mockReturnValue(undefined);
    const { result } = await renderHook(() => useOpenImagerySharp([8.5, 47.4]));

    expect(result.current).toBeUndefined();
  });
});
