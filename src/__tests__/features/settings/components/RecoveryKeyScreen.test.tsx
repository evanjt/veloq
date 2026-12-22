import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { RecoveryKeyScreen } from '@/features/settings/components/RecoveryKeyScreen';
import { goBack } from '@/shared/app/navigation';

const mockShowRecoveryKey = jest.fn();
const mockRecoveryStatus = jest.fn();
const mockConfirmRecoverySaved = jest.fn();
const mockMarkRecoverySaved = jest.fn();

jest.mock('@/features/settings/lib/backup/backupKey', () => ({
  backupKey: {
    showRecoveryKey: () => mockShowRecoveryKey(),
    recoveryStatus: () => mockRecoveryStatus(),
    confirmRecoverySaved: (typed: unknown) => mockConfirmRecoverySaved(typed),
    markRecoverySaved: () => mockMarkRecoverySaved(),
    onRecoveryStatusChanged: () => () => undefined,
  },
  pickConfirmGroups: () => [0, 1],
}));

jest.mock('@/shared/app/navigation', () => ({ navigateTo: jest.fn(), goBack: jest.fn() }));

jest.mock('@/features/settings/lib/autobackup', () => ({
  isAutoBackupEnabled: () => false,
  performBackup: jest.fn(async () => undefined),
}));

jest.mock('@/features/settings/components/RecoveryKeyRow', () => ({
  useConfirmChangeRecoveryKey: () => jest.fn(),
}));

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysOnly());

const KEY = 'ABCD EFGH IJKL MNOP QRST UVWX YZ';

describe('RecoveryKeyScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockShowRecoveryKey.mockResolvedValue(KEY);
    mockRecoveryStatus.mockResolvedValue({ saved: false });
  });

  /**
   * Scenario: the athlete has saved the recovery key and is asked to type two
   * groups back, but would rather not.
   *
   * Expected behaviour: Skip marks the key saved on the athlete's word, with no
   * group typed, and returns to the key read as saved.
   */
  it('marks the key saved on Skip and returns to the key, with no groups typed', async () => {
    mockMarkRecoverySaved.mockResolvedValue({ saved: true, savedOn: '2026-12-21' });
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

    await waitFor(() => expect(screen.getByTestId('recovery-key-groups')).toBeTruthy());
    expect(mockMarkRecoverySaved).toHaveBeenCalledTimes(1);
    expect(mockConfirmRecoverySaved).not.toHaveBeenCalled();
    expect(screen.queryByTestId('recovery-key-confirm-0')).toBeNull();
    expect(screen.queryByTestId('recovery-key-consequence')).toBeNull();
    expect(goBack).not.toHaveBeenCalled();
  });
});
