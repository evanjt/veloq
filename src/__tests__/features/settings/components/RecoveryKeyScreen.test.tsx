import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import * as Clipboard from 'expo-clipboard';
import { RecoveryKeyScreen } from '@/features/settings/components/RecoveryKeyScreen';
import { backupKey } from '@/features/settings/lib/backup/backupKey';
import { goBack } from '@/shared/app/navigation';
import { shareFile } from '@/shared/native/shareFile';
import { confirmAction } from '@/shared/ui/dialog';

/**
 * The key owner is the real one over a fake vault and engine. Each key it makes
 * is the next of `mockRecoveryKeys`, so a change shows a key the screen has not
 * shown before.
 */
const mockVault = new Map<string, string>();
const mockRecoveryKeys = ['ABCDEFGHJKLMNPQR', 'STUVWXYZ23456789'];
const mockMade = { count: 0 };

jest.mock('@/features/settings/lib/backup/backupKey', () => {
  const { createBackupKeyOwner } = jest.requireActual('@/features/settings/lib/backup/backupKey');
  const sealFor = (n: number) => ({
    dek: new Uint8Array(32).fill(n + 1).buffer as ArrayBuffer,
    keyId: new Uint8Array(8).fill(n + 2).buffer as ArrayBuffer,
    kdfMKib: 1,
    kdfT: 1,
    kdfP: 1,
    kdfSalt: new Uint8Array(16).fill(3).buffer as ArrayBuffer,
    wraps: [],
  });
  return {
    pickConfirmGroups: () => [0, 1],
    backupKey: createBackupKeyOwner({
      engine: {
        makeBackupKey: () => {
          const n = mockMade.count;
          mockMade.count += 1;
          return { seal: sealFor(n), recoveryKey: mockRecoveryKeys[n] };
        },
        wrapBackupKey: (seal: unknown) => seal,
      },
      vault: {
        read: async () => mockVault.get('entry') ?? null,
        write: async (value: string) => {
          mockVault.set('entry', value);
        },
        remove: async () => {
          mockVault.delete('entry');
        },
      },
      platform: { ensurePlatformKey: async () => ({ status: 'recovery-required' as const }) },
      authenticate: async () => true,
      now: () => new Date('2026-12-21T09:00:00'),
    }),
  };
});

jest.mock('@/shared/app/navigation', () => ({ navigateTo: jest.fn(), goBack: jest.fn() }));

jest.mock('@/features/settings/lib/autobackup', () => ({
  isAutoBackupEnabled: () => false,
  performBackup: jest.fn(async () => undefined),
}));

jest.mock('@/shared/ui/dialog', () => ({
  confirmAction: jest.fn(),
  inform: jest.fn(),
}));

jest.mock('@/shared/native/shareFile', () => ({
  shareFile: jest.fn(async () => undefined),
  shareText: jest.fn(async () => undefined),
}));

jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true) }));

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysWithValues());

const SHOWN_FIRST = 'ABCD, EFGH, JKLM, NPQR';
const SHOWN_AFTER_CHANGE = 'STUV, WXYZ, 2345, 6789';

function shownGroups(): unknown {
  return screen.getByTestId('recovery-key-groups').props.accessibilityLabel;
}

describe('RecoveryKeyScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockVault.clear();
    mockMade.count = 0;
    jest.mocked(confirmAction).mockImplementation((args) => {
      void args.onConfirm();
    });
  });

  /**
   * Scenario: the athlete has saved the recovery key and is asked to type two
   * groups back, but would rather not.
   *
   * Expected behaviour: Skip marks the key saved on the athlete's word, with no
   * group typed, and returns to the key read as saved.
   */
  it('marks the key saved on Skip and returns to the key, with no groups typed', async () => {
    render(<RecoveryKeyScreen />);

    expect(await screen.findByTestId('recovery-key-consequence')).toHaveTextContent(
      'backup.recoveryKeyConsequence'
    );
    fireEvent.press(screen.getByTestId('recovery-key-saved'));
    expect(screen.getByTestId('recovery-key-confirm-0')).toBeTruthy();
    expect(screen.getByTestId('recovery-key-skip-note')).toHaveTextContent(
      'backup.recoveryKeySkipNote'
    );

    fireEvent.press(screen.getByTestId('recovery-key-skip'));

    await waitFor(() => expect(screen.queryByTestId('recovery-key-consequence')).toBeNull());
    expect(await backupKey.recoveryStatus()).toMatchObject({ saved: true });
    expect(screen.getByTestId('recovery-key-groups')).toBeTruthy();
    expect(screen.queryByTestId('recovery-key-confirm-0')).toBeNull();
    expect(goBack).not.toHaveBeenCalled();
  });

  /**
   * Scenario: the athlete taps Change and confirms it. The key the phone now holds
   * is new, and the screen has to show that key, not the one it showed before.
   *
   * Expected behaviour: the key drawn, the key Copy puts on the clipboard and the
   * key Save as file writes are all the new key, and it is unsaved until the
   * athlete marks it.
   */
  it('shows the new key after Change, and Copy and Save as file hand out that key', async () => {
    render(<RecoveryKeyScreen />);
    await waitFor(() => expect(shownGroups()).toBe(SHOWN_FIRST));

    fireEvent.press(screen.getByTestId('recovery-key-change'));

    await waitFor(() => expect(shownGroups()).toBe(SHOWN_AFTER_CHANGE));
    expect(await backupKey.recoveryStatus()).toEqual({ saved: false });
    expect(screen.getByTestId('recovery-key-consequence')).toBeTruthy();

    fireEvent.press(screen.getByTestId('recovery-key-copy'));
    await waitFor(() =>
      expect(Clipboard.setStringAsync).toHaveBeenLastCalledWith('STUV WXYZ 2345 6789')
    );

    fireEvent.press(screen.getByTestId('recovery-key-file'));
    await waitFor(() => expect(shareFile).toHaveBeenCalled());
    const file = jest.mocked(shareFile).mock.calls[0]?.[0];
    expect(file?.content).toContain('STUV WXYZ 2345 6789');
    expect(file?.content).not.toContain('ABCD');
  });

  /**
   * Scenario: the screen is still open on the old key while another surface
   * changes it. The athlete then says they saved the key and taps Skip.
   *
   * Expected behaviour: Skip marks nothing, since the key on screen is not the
   * one held. The screen reads the held key again, and the new key stays unsaved.
   */
  it('marks nothing on Skip when the key on screen is no longer the one held', async () => {
    render(<RecoveryKeyScreen />);
    await waitFor(() => expect(shownGroups()).toBe(SHOWN_FIRST));

    await act(async () => {
      await backupKey.changeRecoveryKey();
    });
    fireEvent.press(screen.getByTestId('recovery-key-saved'));
    fireEvent.press(screen.getByTestId('recovery-key-skip'));

    await waitFor(() => expect(shownGroups()).toBe(SHOWN_AFTER_CHANGE));
    expect(await backupKey.recoveryStatus()).toEqual({ saved: false });
    expect(screen.getByTestId('recovery-key-consequence')).toBeTruthy();
    expect(goBack).not.toHaveBeenCalled();
  });
});
