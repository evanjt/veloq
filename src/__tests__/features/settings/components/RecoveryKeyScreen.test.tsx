import { Platform } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import * as Clipboard from 'expo-clipboard';
import { getEnrolledLevelAsync } from 'expo-local-authentication';
import { RecoveryKeyScreen } from '@/features/settings/components/RecoveryKeyScreen';
import { backupKey } from '@/features/settings/lib/backup/backupKey';
import { goBack } from '@/shared/app/navigation';
import { savePasswordCredential } from '@/shared/native/passwordManager';
import { shareSecretText } from '@/shared/native/shareFile';
import { chooseAction, confirmAction, inform } from '@/shared/ui/dialog';
import { useBackIntercept } from '@/shared/app/useBackIntercept';
import {
  hideAppPicture,
  holdAppSecure,
  initialLockState,
  reduceLock,
  useAppLock,
} from '@/shared/app/appLock';

/**
 * The key owner is the real one over a fake vault and engine. Each key it makes
 * is the next of `mockRecoveryKeys`, so a change shows a key the screen has not
 * shown before.
 */
const mockVault = new Map<string, string>();
const mockRecoveryKeys = ['ABCDEFGHJKLMNPQR', 'STUVWXYZ23456789'];
const mockMade = { count: 0 };
const mockVaultReads = { fails: false };
const mockVaultWrites = { fails: false };
const mockMarker: { keyId: string | null } = { keyId: null };
const mockNow = { current: new Date('2026-12-21T09:00:00') };

jest.mock('@/features/settings/lib/backup/backupKey', () => {
  const { createBackupKeyOwner, isBackupKeyLost } = jest.requireActual(
    '@/features/settings/lib/backup/backupKey'
  );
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
    isBackupKeyLost,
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
        read: async () => {
          if (mockVaultReads.fails) throw new Error('keystore cannot decrypt');
          return mockVault.get('entry') ?? null;
        },
        write: async (value: string) => {
          if (mockVaultWrites.fails) throw new Error('keychain refused the write');
          mockVault.set('entry', value);
        },
        remove: async () => {
          mockVault.delete('entry');
        },
      },
      platform: { ensurePlatformKey: async () => ({ status: 'recovery-required' as const }) },
      authenticate: async () => {
        const local = jest.requireMock('expo-local-authentication');
        return (await local.getEnrolledLevelAsync()) !== local.SecurityLevel.NONE;
      },
      now: () => mockNow.current,
      marker: {
        read: () => mockMarker.keyId,
        write: (keyId: string) => {
          mockMarker.keyId = keyId;
        },
        clear: () => {
          mockMarker.keyId = null;
        },
      },
    }),
  };
});

jest.mock('@/shared/app/navigation', () => ({ navigateTo: jest.fn(), goBack: jest.fn() }));

jest.mock('@/features/settings/lib/autobackup', () => ({
  isAutoBackupEnabled: () => false,
  performBackup: jest.fn(async () => undefined),
  readRetiredKeys: () => ({}),
}));

jest.mock('@/shared/app/useBackIntercept', () => ({ useBackIntercept: jest.fn() }));

jest.mock('@/shared/ui/dialog', () => ({
  chooseAction: jest.fn(),
  confirmAction: jest.fn(),
  inform: jest.fn(),
}));

jest.mock('@/shared/native/passwordManager', () => ({
  ...jest.requireActual('@/shared/native/passwordManager'),
  savePasswordCredential: jest.fn(async () => 'saved'),
}));

jest.mock('@/shared/native/shareFile', () => ({
  shareSecretText: jest.fn(async () => undefined),
  shareText: jest.fn(async () => undefined),
}));

jest.mock('@/shared/app/appLock', () => ({
  ...jest.requireActual('@/shared/app/appLock'),
  hideAppPicture: jest.fn(),
  holdAppSecure: jest.fn(),
}));

jest.mock('expo-clipboard', () => ({
  ...jest.requireActual('expo-clipboard'),
  setStringAsync: jest.fn(async () => true),
}));

jest.mock('expo-local-authentication', () => ({
  ...jest.requireActual('expo-local-authentication'),
  getEnrolledLevelAsync: jest.fn(),
}));

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysWithValues());

const SHOWN_FIRST = 'ABCD, EFGH, JKLM, NPQR';
const SHOWN_AFTER_CHANGE = 'STUV, WXYZ, 2345, 6789';

function shownGroups(): unknown {
  return screen.getByTestId('recovery-key-groups').props.accessibilityLabel;
}

/** Veloq goes to the background and comes back, as the app-state listener reports it. */
function leaveAndReturn(): void {
  act(() => {
    useAppLock.setState(reduceLock(useAppLock.getState(), { type: 'background', at: 1_000 }), true);
  });
  act(() => {
    useAppLock.setState(reduceLock(useAppLock.getState(), { type: 'active', at: 2_000 }), true);
  });
}

describe('RecoveryKeyScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest
      .mocked(getEnrolledLevelAsync)
      .mockResolvedValue(jest.requireActual('expo-local-authentication').SecurityLevel.SECRET);
    mockVault.clear();
    mockMade.count = 0;
    mockVaultReads.fails = false;
    mockVaultWrites.fails = false;
    mockMarker.keyId = null;
    mockNow.current = new Date('2026-12-21T09:00:00');
    useAppLock.setState(initialLockState({ on: false, askAfterMs: 0 }), true);
    jest.mocked(confirmAction).mockImplementation((args) => {
      void args.onConfirm();
    });
  });

  /**
   * Scenario: the keychain entry cannot be read, so showing the key throws.
   *
   * Expected behaviour: the screen offers Try again and Make a new key, not only Unlock, and
   * a new key replaces the entry once the athlete taps it.
   */
  it('offers a new key when the held key cannot be read', async () => {
    mockVaultReads.fails = true;
    render(<RecoveryKeyScreen />);

    await waitFor(() => expect(screen.getByTestId('recovery-key-unreadable')).toBeTruthy());
    expect(screen.getByTestId('recovery-key-try-again')).toBeTruthy();

    fireEvent.press(screen.getByTestId('recovery-key-make-new'));

    await waitFor(() => expect(shownGroups()).toBe(SHOWN_FIRST));
    expect(mockVault.get('entry')).toContain('ABCDEFGHJKLMNPQR');
  });

  /**
   * Scenario: the athlete saved their key, then the phone's keystore lost it, so the keychain
   * answers no entry while the marker still names the key it held.
   *
   * Expected behaviour: the screen says the old key is gone and shows no key until the athlete
   * taps Make a new key, which shows a key that is not yet saved.
   */
  it('says the saved key is lost, and makes a new one only on the tap', async () => {
    mockMarker.keyId = 'abababababababab';
    render(<RecoveryKeyScreen />);

    await waitFor(() => expect(screen.getByTestId('recovery-key-lost')).toBeTruthy());
    expect(screen.getByText('backup.recoveryKeyLostMessage')).toBeTruthy();
    expect(screen.queryByTestId('recovery-key-groups')).toBeNull();
    expect(mockMade.count).toBe(0);

    fireEvent.press(screen.getByTestId('recovery-key-make-new'));

    await waitFor(() => expect(shownGroups()).toBe(SHOWN_FIRST));
    expect(mockMade.count).toBe(1);
    expect(screen.getByTestId('recovery-key-saved')).toBeTruthy();
    expect(mockMarker.keyId).not.toBe('abababababababab');
  });

  /**
   * Scenario: the phone has no screen lock, so anyone holding it could read the key.
   *
   * Expected behaviour: the key is not shown. The screen says to set a screen lock first and
   * offers the phone's settings.
   */
  it('refuses to show the key on a phone with no screen lock', async () => {
    jest
      .mocked(getEnrolledLevelAsync)
      .mockResolvedValue(jest.requireActual('expo-local-authentication').SecurityLevel.NONE);
    render(<RecoveryKeyScreen />);

    expect(await screen.findByTestId('recovery-key-no-screen-lock')).toHaveTextContent(
      'backup.recoveryKeyNeedsScreenLock'
    );
    expect(screen.getByTestId('recovery-key-open-settings')).toBeTruthy();
    expect(screen.queryByTestId('recovery-key-groups')).toBeNull();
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
    fireEvent.press(screen.getByTestId('recovery-key-check'));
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
   * Scenario: on Android the credential manager confirms the save of the key.
   *
   * Expected behaviour: the key is marked saved with no further tap, the waiting
   * backup is released and the screen says so. On iPhone the same answer only
   * means the form was submitted, so nothing is marked until the athlete says so.
   */
  it('marks the key saved when the Android credential manager confirms, and not on iPhone', async () => {
    const { performBackup } = jest.requireMock('@/features/settings/lib/autobackup');
    const autobackup = jest.requireMock('@/features/settings/lib/autobackup');
    const original = Platform.OS;
    try {
      Platform.OS = 'ios';
      render(<RecoveryKeyScreen />);
      await waitFor(() => expect(shownGroups()).toBe(SHOWN_FIRST));
      fireEvent.press(screen.getByTestId('recovery-key-password-manager'));
      await waitFor(() => expect(savePasswordCredential).toHaveBeenCalledTimes(1));
      expect(await backupKey.recoveryStatus()).toEqual({ saved: false });
      expect(screen.getByTestId('recovery-key-saved')).toBeTruthy();

      Platform.OS = 'android';
      autobackup.isAutoBackupEnabled = () => true;
      fireEvent.press(screen.getByTestId('recovery-key-password-manager'));
      await waitFor(() => expect(screen.getByTestId('recovery-key-saved-note')).toBeTruthy());
      expect(await backupKey.recoveryStatus()).toMatchObject({ saved: true });
      expect(screen.getByTestId('recovery-key-saved-note')).toHaveTextContent(
        'backup.recoveryKeySavedBackupsOn'
      );
      expect(screen.queryByTestId('recovery-key-saved')).toBeNull();
      expect(performBackup).toHaveBeenCalledWith(true);
    } finally {
      Platform.OS = original;
      autobackup.isAutoBackupEnabled = () => false;
    }
  });

  /**
   * Scenario: the athlete saved the key somewhere and taps I've saved it.
   *
   * Expected behaviour: the key is marked saved at once, with nothing typed back;
   * Check my copy stays as an optional step.
   */
  it("marks the key saved at once on I've saved it", async () => {
    render(<RecoveryKeyScreen />);
    await waitFor(() => expect(shownGroups()).toBe(SHOWN_FIRST));

    fireEvent.press(screen.getByTestId('recovery-key-saved'));

    await waitFor(() => expect(screen.getByTestId('recovery-key-saved-note')).toBeTruthy());
    expect(await backupKey.recoveryStatus()).toMatchObject({ saved: true });
    expect(screen.queryByTestId('recovery-key-confirm-0')).toBeNull();
    expect(screen.getByTestId('recovery-key-check')).toBeTruthy();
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
      expect(Clipboard.setStringAsync).toHaveBeenLastCalledWith(
        'STUV WXYZ 2345 6789',
        expect.any(Object)
      )
    );

    fireEvent.press(screen.getByTestId('recovery-key-file'));
    await waitFor(() => expect(shareSecretText).toHaveBeenCalled());
    const file = jest.mocked(shareSecretText).mock.calls[0]?.[0];
    expect(file?.content).toContain('STUV WXYZ 2345 6789');
    expect(file?.content).not.toContain('ABCD');
  });

  /**
   * Scenario: the athlete taps Change and confirms it, and the keychain refuses the new key.
   *
   * Expected behaviour: the screen says the phone could not store the key, and keeps the key it
   * held on screen rather than showing one that was never kept.
   */
  it('says the phone could not store a new key when the keychain refuses Change', async () => {
    render(<RecoveryKeyScreen />);
    await waitFor(() => expect(shownGroups()).toBe(SHOWN_FIRST));
    mockVaultWrites.fails = true;

    fireEvent.press(screen.getByTestId('recovery-key-change'));

    await waitFor(() =>
      expect(inform).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'backup.recoveryKeyNotStoredTitle' })
      )
    );
    expect(shownGroups()).toBe(SHOWN_FIRST);
  });

  /**
   * Scenario: Change made a new key that is not saved, and the athlete leaves the screen.
   *
   * Expected behaviour: the leave is held and asks Save key or Keep current key. Keep current
   * key lets go of the new key, so the held key still seals backups, and the leave goes
   * through.
   */
  it('asks on leaving with a pending key, and Keep current key discards it', async () => {
    render(<RecoveryKeyScreen />);
    await waitFor(() => expect(shownGroups()).toBe(SHOWN_FIRST));
    expect(jest.mocked(useBackIntercept).mock.lastCall?.[0]).toBe(false);

    fireEvent.press(screen.getByTestId('recovery-key-change'));
    await waitFor(() => expect(shownGroups()).toBe(SHOWN_AFTER_CHANGE));
    await waitFor(() => expect(jest.mocked(useBackIntercept).mock.lastCall?.[0]).toBe(true));
    expect(await backupKey.pendingKeyId()).not.toBeNull();

    const carryOut = jest.fn();
    jest.mocked(useBackIntercept).mock.lastCall?.[1](carryOut);
    const prompt = jest.mocked(chooseAction).mock.calls[0]?.[0];
    expect(prompt?.title).toBe('backup.recoveryKeyPendingTitle');
    expect(prompt?.message).toBe('backup.recoveryKeyPendingMessage');
    expect(prompt?.actions.map((a) => a.label)).toEqual([
      'backup.recoveryKeyKeepCurrent',
      'backup.recoveryKeySaveKey',
    ]);

    await act(async () => {
      prompt?.actions[0]?.onPress();
    });
    await waitFor(() => expect(carryOut).toHaveBeenCalled());
    expect(await backupKey.pendingKeyId()).toBeNull();
  });

  /**
   * Scenario: the same leave, answered with Save key.
   *
   * Expected behaviour: the new key is promoted and marked saved, then the leave goes through.
   * With no pending key a leave is not held at all.
   */
  it('Save key promotes the pending key before leaving', async () => {
    render(<RecoveryKeyScreen />);
    await waitFor(() => expect(shownGroups()).toBe(SHOWN_FIRST));
    fireEvent.press(screen.getByTestId('recovery-key-change'));
    await waitFor(() => expect(shownGroups()).toBe(SHOWN_AFTER_CHANGE));
    await waitFor(() => expect(jest.mocked(useBackIntercept).mock.lastCall?.[0]).toBe(true));

    const carryOut = jest.fn();
    jest.mocked(useBackIntercept).mock.lastCall?.[1](carryOut);
    const prompt = jest.mocked(chooseAction).mock.calls[0]?.[0];
    await act(async () => {
      prompt?.actions[1]?.onPress();
    });
    await waitFor(() => expect(carryOut).toHaveBeenCalled());
    expect(await backupKey.pendingKeyId()).toBeNull();
    expect((await backupKey.recoveryStatus())?.saved).toBe(true);

    const second = jest.fn();
    jest.mocked(useBackIntercept).mock.lastCall?.[1](second);
    expect(second).toHaveBeenCalled();
    expect(chooseAction).toHaveBeenCalledTimes(1);
  });

  /**
   * Scenario: the athlete copies the key to move it into a password manager.
   *
   * Expected behaviour: the copy is marked sensitive on Android, so the preview
   * and keyboards do not show it, and on iOS it stays on this device and expires
   * two minutes after it is copied.
   */
  it('copies the key as sensitive on Android, and local only with a two minute expiry on iOS', async () => {
    const now = 1_800_000_000_000;
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
    try {
      render(<RecoveryKeyScreen />);
      await waitFor(() => expect(shownGroups()).toBe(SHOWN_FIRST));

      fireEvent.press(screen.getByTestId('recovery-key-copy'));

      await waitFor(() =>
        expect(Clipboard.setStringAsync).toHaveBeenLastCalledWith('ABCD EFGH JKLM NPQR', {
          android: { isSensitive: true },
          ios: { localOnly: true, expiresAt: new Date(now + 2 * 60 * 1000) },
        })
      );
    } finally {
      clock.mockRestore();
    }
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
    fireEvent.press(screen.getByTestId('recovery-key-check'));
    fireEvent.press(screen.getByTestId('recovery-key-skip'));

    await waitFor(() => expect(shownGroups()).toBe(SHOWN_AFTER_CHANGE));
    expect(await backupKey.recoveryStatus()).toEqual({ saved: false });
    expect(screen.getByTestId('recovery-key-consequence')).toBeTruthy();
    expect(goBack).not.toHaveBeenCalled();
  });

  /**
   * Scenario: the athlete opens the recovery key before marking it saved, and has
   * not yet been told what losing the phone would mean.
   *
   * Expected behaviour: the unsaved key says that Veloq cannot reset or recover it,
   * that this phone can always make a new one, and that losing both the phone and
   * the key leaves nobody able to open the backup.
   */
  vaultIt(
    'states on an unsaved key that it cannot be reset and that losing the phone and the key is final',
    async () => {
      render(<RecoveryKeyScreen />);
      await waitFor(() => expect(shownGroups()).toBe(SHOWN_FIRST));

      expect(screen.getByTestId('recovery-key-cannot-reset')).toHaveTextContent(
        'backup.recoveryKeyCannotReset'
      );
    }
  );

  /**
   * Scenario: the athlete opens Recovery key with the app lock off and switches to a password
   * manager to save it.
   *
   * Expected behaviour: the screen holds its reason to hide the app's picture for as long as it is
   * mounted, so the task switcher never shows the key, and lets it go when it closes.
   */
  it('hides the app picture while mounted and releases it on unmount', async () => {
    const { unmount } = render(<RecoveryKeyScreen />);
    await waitFor(() => expect(shownGroups()).toBe(SHOWN_FIRST));
    expect(hideAppPicture).toHaveBeenCalledWith('recoveryKey', true);
    expect(hideAppPicture).not.toHaveBeenCalledWith('recoveryKey', false);

    unmount();

    expect(hideAppPicture).toHaveBeenLastCalledWith('recoveryKey', false);
  });

  /**
   * Scenario: the athlete opens Recovery key on Android 13 or later and another app records the
   * screen while the key is drawn.
   *
   * Expected behaviour: the screen takes a secure hold once a key is drawn and releases it when
   * the screen goes, so no capture shows the key.
   */
  it('holds the screen secure while a key is drawn and releases it on unmount', async () => {
    const { unmount } = render(<RecoveryKeyScreen />);
    expect(holdAppSecure).not.toHaveBeenCalledWith('recoveryKey', true);
    await waitFor(() => expect(shownGroups()).toBe(SHOWN_FIRST));
    expect(holdAppSecure).toHaveBeenCalledWith('recoveryKey', true);
    expect(holdAppSecure).not.toHaveBeenCalledWith('recoveryKey', false);

    unmount();

    expect(holdAppSecure).toHaveBeenLastCalledWith('recoveryKey', false);
  });

  /**
   * Scenario: the key is on screen and the athlete leaves the app, which drops the key.
   *
   * Expected behaviour: the secure hold is released once no key is drawn.
   */
  it('releases the secure hold when the key leaves the screen', async () => {
    render(<RecoveryKeyScreen />);
    await waitFor(() => expect(shownGroups()).toBe(SHOWN_FIRST));
    expect(holdAppSecure).toHaveBeenCalledWith('recoveryKey', true);
    jest.mocked(holdAppSecure).mockClear();

    leaveAndReturn();

    expect(screen.getByTestId('recovery-key-unlock')).toBeTruthy();
    expect(holdAppSecure).toHaveBeenLastCalledWith('recoveryKey', false);
  });

  /**
   * Scenario: the athlete makes a key on one day, changes it on the next, and saves
   * each one to a password manager and as a file.
   *
   * Expected behaviour: each saved copy carries the day its key was made, in the
   * account name, the file name and the file body, so the two keys are told apart.
   */
  it('names each saved copy with the day its key was made', async () => {
    render(<RecoveryKeyScreen />);
    await waitFor(() => expect(shownGroups()).toBe(SHOWN_FIRST));

    fireEvent.press(screen.getByTestId('recovery-key-password-manager'));
    fireEvent.press(screen.getByTestId('recovery-key-file'));
    await waitFor(() => expect(shareSecretText).toHaveBeenCalled());
    expect(savePasswordCredential).toHaveBeenLastCalledWith(
      'Veloq recovery key 2026-12-21',
      'ABCD EFGH JKLM NPQR'
    );
    expect(jest.mocked(shareSecretText).mock.calls[0]?.[0]).toMatchObject({
      name: 'veloq-recovery-key-2026-12-21',
      content: expect.stringContaining('2026-12-21'),
    });

    mockNow.current = new Date('2026-12-22T09:00:00');
    fireEvent.press(screen.getByTestId('recovery-key-change'));
    await waitFor(() => expect(shownGroups()).toBe(SHOWN_AFTER_CHANGE));

    fireEvent.press(screen.getByTestId('recovery-key-password-manager'));
    await waitFor(() => expect(savePasswordCredential).toHaveBeenCalledTimes(2));
    expect(savePasswordCredential).toHaveBeenLastCalledWith(
      'Veloq recovery key 2026-12-22',
      'STUV WXYZ 2345 6789'
    );
  });

  /**
   * Scenario: the athlete opens Recovery key, passes the device lock, and switches to a password
   * manager to save the key. Coming back shows the key again with no unlock.
   *
   * Expected behaviour: leaving the app takes the key off the screen, so the return shows Unlock,
   * and the key is read again only once the athlete taps it.
   */
  it('takes the key off the screen when Veloq leaves, and asks the device lock on return', async () => {
    const show = jest.spyOn(backupKey, 'showRecoveryKey');
    try {
      render(<RecoveryKeyScreen />);
      await waitFor(() => expect(shownGroups()).toBe(SHOWN_FIRST));
      expect(show).toHaveBeenCalledTimes(1);

      leaveAndReturn();

      expect(screen.queryByTestId('recovery-key-groups')).toBeNull();
      expect(screen.getByTestId('recovery-key-unlock')).toBeTruthy();
      expect(show).toHaveBeenCalledTimes(1);

      fireEvent.press(screen.getByTestId('recovery-key-unlock'));

      await waitFor(() => expect(shownGroups()).toBe(SHOWN_FIRST));
      expect(show).toHaveBeenCalledTimes(2);
    } finally {
      show.mockRestore();
    }
  });

  /**
   * Scenario: a saved key exists, the athlete taps Change, leaves the app and unlocks again.
   *
   * Expected behaviour: the new key is still unsaved, so the screen offers "I've saved it" and
   * the consequence, and never the saved note.
   */
  it('keeps a pending key unsaved through an absence and Unlock', async () => {
    render(<RecoveryKeyScreen />);
    await waitFor(() => expect(shownGroups()).toBe(SHOWN_FIRST));
    fireEvent.press(screen.getByTestId('recovery-key-change'));
    await waitFor(() => expect(shownGroups()).toBe(SHOWN_AFTER_CHANGE));

    leaveAndReturn();
    fireEvent.press(screen.getByTestId('recovery-key-unlock'));

    await waitFor(() => expect(shownGroups()).toBe(SHOWN_AFTER_CHANGE));
    expect(screen.getByTestId('recovery-key-saved')).toBeTruthy();
    expect(screen.queryByTestId('recovery-key-saved-note')).toBeNull();
    expect(screen.getByTestId('recovery-key-consequence')).toBeTruthy();
  });

  /**
   * Scenario: the athlete taps Save as file, and Android opens the share sheet, which takes Veloq
   * out of the foreground until the athlete chooses where the file goes.
   *
   * Expected behaviour: the share sheet is a system screen Veloq opened, so it is not an absence
   * and the key stays on the screen when Veloq comes back from it.
   */
  it('keeps the key on screen through the system share sheet opened to save it', async () => {
    jest.mocked(shareSecretText).mockImplementationOnce(async () => {
      leaveAndReturn();
    });
    render(<RecoveryKeyScreen />);
    await waitFor(() => expect(shownGroups()).toBe(SHOWN_FIRST));

    fireEvent.press(screen.getByTestId('recovery-key-file'));

    await waitFor(() => expect(shareSecretText).toHaveBeenCalledTimes(1));
    expect(shownGroups()).toBe(SHOWN_FIRST);
  });

  /**
   * Scenario: the athlete taps Check my copy, types the first group, switches to a password manager
   * to copy the rest, and comes back to finish typing.
   *
   * Expected behaviour: the type-back fields survive the return with what was typed, the key is
   * not drawn, and Confirm checks the typed groups against the held key, so the save goes through.
   * Show the key again then asks the device lock.
   */
  it('keeps the type-back step through a return with the key off the screen, and confirms against the held key', async () => {
    render(<RecoveryKeyScreen />);
    await waitFor(() => expect(shownGroups()).toBe(SHOWN_FIRST));
    fireEvent.press(screen.getByTestId('recovery-key-check'));
    fireEvent.changeText(screen.getByTestId('recovery-key-confirm-0'), 'ABCD');

    leaveAndReturn();

    expect(screen.queryByTestId('recovery-key-groups')).toBeNull();
    expect(screen.getByTestId('recovery-key-confirm-0').props.value).toBe('ABCD');

    fireEvent.changeText(screen.getByTestId('recovery-key-confirm-1'), 'EFGH');
    fireEvent.press(screen.getByTestId('recovery-key-confirm'));

    await waitFor(() => expect(goBack).toHaveBeenCalledTimes(1));
    expect(await backupKey.recoveryStatus()).toMatchObject({ saved: true });
  });

  it('asks the device lock again on Show the key again after a return during the type-back step', async () => {
    render(<RecoveryKeyScreen />);
    await waitFor(() => expect(shownGroups()).toBe(SHOWN_FIRST));
    fireEvent.press(screen.getByTestId('recovery-key-check'));

    leaveAndReturn();
    fireEvent.press(screen.getByTestId('recovery-key-back-to-key'));

    expect(screen.queryByTestId('recovery-key-groups')).toBeNull();
    expect(screen.getByTestId('recovery-key-unlock')).toBeTruthy();
  });

  /**
   * Scenario: the phone has lost its key and the keychain refuses to write a new one.
   *
   * Expected behaviour: Make a new key says the phone could not store it, rather than doing nothing.
   */
  it('says the phone could not store a new key when the keychain refuses the write', async () => {
    mockMarker.keyId = 'abababababababab';
    render(<RecoveryKeyScreen />);
    await waitFor(() => expect(screen.getByTestId('recovery-key-lost')).toBeTruthy());
    mockVaultWrites.fails = true;

    fireEvent.press(screen.getByTestId('recovery-key-make-new'));

    await waitFor(() =>
      expect(inform).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'backup.recoveryKeyNotStoredTitle' })
      )
    );
    expect(screen.queryByTestId('recovery-key-groups')).toBeNull();
  });

  /**
   * Scenario: the athlete types the groups of their key correctly and the keychain then fails.
   *
   * Expected behaviour: the screen says the phone could not store the result, keeps what was typed
   * and never says the groups do not match.
   */
  it('does not call correct groups wrong when the keychain write fails', async () => {
    render(<RecoveryKeyScreen />);
    await waitFor(() => expect(shownGroups()).toBe(SHOWN_FIRST));
    fireEvent.press(screen.getByTestId('recovery-key-check'));
    fireEvent.changeText(screen.getByTestId('recovery-key-confirm-0'), 'ABCD');
    fireEvent.changeText(screen.getByTestId('recovery-key-confirm-1'), 'EFGH');
    mockVaultWrites.fails = true;

    fireEvent.press(screen.getByTestId('recovery-key-confirm'));

    await waitFor(() =>
      expect(inform).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'backup.recoveryKeyNotStoredTitle' })
      )
    );
    expect(screen.queryByText('backup.recoveryKeyConfirmWrong')).toBeNull();
    expect(screen.getByTestId('recovery-key-confirm-0').props.value).toBe('ABCD');
    expect(goBack).not.toHaveBeenCalled();
  });

  it('still says a typed group that does not match is wrong', async () => {
    render(<RecoveryKeyScreen />);
    await waitFor(() => expect(shownGroups()).toBe(SHOWN_FIRST));
    fireEvent.press(screen.getByTestId('recovery-key-check'));
    fireEvent.changeText(screen.getByTestId('recovery-key-confirm-0'), 'ABCD');
    fireEvent.changeText(screen.getByTestId('recovery-key-confirm-1'), 'XXXX');

    fireEvent.press(screen.getByTestId('recovery-key-confirm'));

    expect(await screen.findByText('backup.recoveryKeyConfirmWrong')).toBeTruthy();
    expect(inform).not.toHaveBeenCalled();
  });
});
