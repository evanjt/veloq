/**
 * Scenario: the settings screen watches eight preference stores, so toggling
 * any of them re-renders it.
 *
 * Expected behaviour: the date the backup row shows is read when the screen
 * appears, not when it paints, and the read is the ledger's, never the whole
 * backup screen. A re-render is not new information.
 */

import { renderHook, act } from '@testing-library/react-native';
import { useEffect } from 'react';
import { useFocusEffect } from 'expo-router';

import {
  useAutoBackupEnabled,
  useBackupPausedForKey,
  useBackupRowDate,
} from '@/features/settings/hooks/useLastBackupTimestamp';
import {
  backupRowDate,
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
  backupRowDate: jest.fn(),
  isAutoBackupEnabled: jest.fn(() => true),
  isBackupPausedForRecoveryKey: jest.fn(() => false),
  subscribeBackupPausedForKey: jest.fn(() => () => {}),
}));

const mockScreen = settings.getBackupScreenData as jest.Mock;
const mockRow = backupRowDate as jest.MockedFunction<typeof backupRowDate>;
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
  mockRow.mockReturnValue({ kind: 'date', at: 1_700_000_000_000 });
  mockPaused.mockReturnValue(false);
  // Stand in for the navigator. The real one runs the callback in an effect
  // after the focus, so running it during render would be a different hook.
  (useFocusEffect as jest.Mock).mockImplementation((cb: () => void) => {
    focusCallback = cb;
    useEffect(() => cb(), [cb]);
  });
});

describe('the settings backup row is read on focus', () => {
  it('reads the ledger once and never the whole backup screen', async () => {
    await renderHook(() => useBackupRowDate());

    expect(mockRow).toHaveBeenCalledTimes(1);
    expect(mockScreen).not.toHaveBeenCalled();
  });

  it('reads again when the screen is focused after a backup elsewhere', async () => {
    const { result } = await renderHook(() => useBackupRowDate());
    mockRow.mockReturnValue({ kind: 'date', at: 1_700_000_999_000 });

    await act(() => focusCallback?.());

    expect(result.current).toEqual({ kind: 'date', at: 1_700_000_999_000 });
  });

  it('reports a place set up with no copy as never, not as a date at the epoch', async () => {
    mockRow.mockReturnValue({ kind: 'never' });
    const { result } = await renderHook(() => useBackupRowDate());

    expect(result.current).toEqual({ kind: 'never' });
  });

  it('reports the backup row as unknown before the first focus, not never', async () => {
    (useFocusEffect as jest.Mock).mockImplementation(() => {});
    const { result } = await renderHook(() => useBackupRowDate());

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
