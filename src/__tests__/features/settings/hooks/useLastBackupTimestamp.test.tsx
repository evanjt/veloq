/**
 * Scenario: the settings screen watches eight preference stores, so toggling
 * any of them re-renders it.
 *
 * Expected behaviour: the last backup time is read when the screen appears,
 * not when it paints. The read is an engine call holding the write lock on the
 * JavaScript thread, and a re-render is not new information.
 */

import { renderHook, act } from '@testing-library/react-native';
import { useEffect } from 'react';
import { useFocusEffect } from 'expo-router';

import {
  useAutoBackupEnabled,
  useBackupPausedForKey,
  useLastBackupTimestamp,
} from '@/features/settings/hooks/useLastBackupTimestamp';
import {
  isAutoBackupEnabled,
  isBackupPausedForRecoveryKey,
  subscribeBackupPausedForKey,
} from '@/features/settings/lib/autobackup';
import { settings } from '@/__tests__/__shared__/veloqrsStub';

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/veloqrsStub').withOverrides({
    settings: require('@/__tests__/__shared__/veloqrsStub').settings,
  })
);

let focusCallback: (() => void) | null = null;
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useFocusEffect: jest.fn(),
}));

jest.mock('@/features/settings/lib/autobackup', () => ({
  isAutoBackupEnabled: jest.fn(() => true),
  isBackupPausedForRecoveryKey: jest.fn(() => false),
  subscribeBackupPausedForKey: jest.fn(() => () => {}),
}));

const mockScreen = settings.getBackupScreenData as jest.Mock;
const mockLastBackup = settings.getLastBackupAt as jest.Mock;
const mockRead = {
  mockReturnValue: (at: number | null) => mockLastBackup.mockReturnValue(at ?? undefined),
};
const mockEnabled = isAutoBackupEnabled as jest.MockedFunction<typeof isAutoBackupEnabled>;
const mockPaused = isBackupPausedForRecoveryKey as jest.MockedFunction<
  typeof isBackupPausedForRecoveryKey
>;
const mockSubscribe = subscribeBackupPausedForKey as jest.MockedFunction<
  typeof subscribeBackupPausedForKey
>;

beforeEach(() => {
  jest.clearAllMocks();
  focusCallback = null;
  mockRead.mockReturnValue(1_700_000_000_000);
  mockPaused.mockReturnValue(false);
  // Stand in for the navigator. The real one runs the callback in an effect
  // after the focus, so running it during render would be a different hook.
  (useFocusEffect as jest.Mock).mockImplementation((cb: () => void) => {
    focusCallback = cb;
    useEffect(() => cb(), [cb]);
  });
});

describe('the settings backup time is read on focus', () => {
  vaultIt('reads once however many times the screen re-renders', async () => {
    const { result, rerender } = await renderHook(() => useLastBackupTimestamp());
    expect(result.current).toBe(1_700_000_000_000);

    for (let render = 0; render < 20; render++) await rerender(undefined);

    expect(mockLastBackup).toHaveBeenCalledTimes(1);
  });

  it('reads the one stamp and never the whole backup screen', async () => {
    await renderHook(() => useLastBackupTimestamp());

    expect(mockLastBackup).toHaveBeenCalledTimes(1);
    expect(mockScreen).not.toHaveBeenCalled();
  });

  it('reads again when the screen is focused after a backup elsewhere', async () => {
    const { result } = await renderHook(() => useLastBackupTimestamp());
    mockRead.mockReturnValue(1_700_000_999_000);

    await act(() => focusCallback?.());

    expect(result.current).toBe(1_700_000_999_000);
  });

  it('reports never backed up as null rather than a date at the epoch', async () => {
    mockRead.mockReturnValue(null);
    const { result } = await renderHook(() => useLastBackupTimestamp());

    expect(result.current).toBeNull();
  });

  it('reports the backup time as unknown before the first focus, not never', async () => {
    (useFocusEffect as jest.Mock).mockImplementation(() => {});
    const { result } = await renderHook(() => useLastBackupTimestamp());

    expect(result.current).toBeUndefined();
  });

  it('reports auto-backup as unknown before the first focus, not off', async () => {
    (useFocusEffect as jest.Mock).mockImplementation(() => {});
    mockEnabled.mockReturnValue(true);
    const { result } = await renderHook(() => useAutoBackupEnabled());

    expect(result.current).toBeUndefined();
  });

  it('reads auto-backup on focus', async () => {
    mockEnabled.mockReturnValue(true);
    const { result } = await renderHook(() => useAutoBackupEnabled());

    expect(result.current).toBe(true);
  });

  it('reads the recovery key pause on mount, and follows it as it lifts', async () => {
    mockPaused.mockReturnValue(true);
    let notify: () => void = () => {};
    mockSubscribe.mockImplementationOnce((listener: () => void) => {
      notify = listener;
      return () => {};
    });
    const { result } = await renderHook(() => useBackupPausedForKey());
    expect(result.current).toBe(true);

    mockPaused.mockReturnValue(false);
    await act(() => notify());

    expect(result.current).toBe(false);
  });
});
