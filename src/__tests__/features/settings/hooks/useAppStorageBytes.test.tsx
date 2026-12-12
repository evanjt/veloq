/**
 * Scenario: the settings hub stays mounted while the athlete opens the Storage
 * screen, which reads the app total fresh, and then comes back.
 *
 * Expected behaviour: the hub reads the app total again when it is focused, so
 * its row prints the figure the Storage headline printed.
 */

import { renderHook, act } from '@testing-library/react-native';
import { useEffect } from 'react';
import { useFocusEffect } from 'expo-router';

import { useAppStorageBytes } from '@/features/settings/hooks/useAppStorageBytes';
import { getAppStorageSize } from '@/shared/storage/librarySize';
import { useAppStorageStore } from '@/features/settings/stores/AppStorageStore';

jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useFocusEffect: jest.fn(),
}));

jest.mock('@/shared/storage/librarySize', () => ({
  getAppStorageSize: jest.fn(),
}));

const mockSize = getAppStorageSize as jest.MockedFunction<typeof getAppStorageSize>;
let focusCallback: (() => void) | null = null;

beforeEach(() => {
  jest.clearAllMocks();
  useAppStorageStore.setState({ bytes: 0 });
  focusCallback = null;
  mockSize.mockResolvedValue(95_500_000);
  (useFocusEffect as jest.Mock).mockImplementation((cb: () => void) => {
    focusCallback = cb;
    useEffect(() => cb(), [cb]);
  });
});

describe('the settings hub app total', () => {
  it('reads the total again on focus, so it follows the Storage screen', async () => {
    const { result } = await renderHook(() => useAppStorageBytes());
    await act(async () => {});
    expect(result.current).toBe(95_500_000);

    mockSize.mockResolvedValue(74_500_000);
    await act(async () => {
      focusCallback?.();
    });

    expect(result.current).toBe(74_500_000);
  });

  it('gives two readers of the total the same figure, the one the latest read answered with', async () => {
    mockSize.mockResolvedValueOnce(70_600_000).mockResolvedValueOnce(70_100_000);
    const { result } = renderHook(() => ({
      hub: useAppStorageBytes(),
      storage: useAppStorageBytes(),
    }));
    await act(async () => {});
    expect(result.current.storage).toBe(70_100_000);
    expect(result.current.hub).toBe(result.current.storage);
  });

  it('does not step back to an earlier read that answers after a later one', async () => {
    let answerFirst: (size: number) => void = () => {};
    mockSize
      .mockReturnValueOnce(
        new Promise<number>((resolve) => {
          answerFirst = resolve;
        })
      )
      .mockResolvedValueOnce(74_500_000);
    const { result } = renderHook(() => useAppStorageBytes());
    await act(async () => {
      focusCallback?.();
    });
    expect(result.current).toBe(74_500_000);

    await act(async () => {
      answerFirst(95_500_000);
    });
    expect(result.current).toBe(74_500_000);
  });

  it('reads zero until the first answer arrives', async () => {
    mockSize.mockReturnValue(new Promise(() => {}));
    const { result } = await renderHook(() => useAppStorageBytes());
    expect(result.current).toBe(0);
  });
});
