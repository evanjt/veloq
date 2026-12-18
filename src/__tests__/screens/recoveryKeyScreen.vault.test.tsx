/**
 * Scenario: the athlete opens the recovery key, saves it, and types two
 * groups back.
 *
 * Expected behaviour: the key shows only after the device lock agrees, a
 * wrong group keeps the typed text and says so, the right groups mark the key
 * saved, start the waiting backup and go back.
 */
import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { router } from 'expo-router';

import { RecoveryKeyScreen, keyLines } from '@/features/settings/components/RecoveryKeyScreen';
import { performBackup } from '@/features/settings/lib/autobackup';
import { shareText } from '@/shared/native/shareFile';
import { savePasswordCredential } from '@/shared/native/passwordManager';
import { confirmAction } from '@/shared/ui/dialog';

const mockDimensions = jest.fn();
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  ...jest.requireActual('react-native/Libraries/Utilities/useWindowDimensions'),
  __esModule: true,
  default: () => mockDimensions(),
}));
jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysOnly());
jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));
jest.mock('@/shared/ui/dialog', () => ({
  ...jest.requireActual('@/shared/ui/dialog'),
  confirmAction: jest.fn(),
}));
jest.mock('@/features/settings/lib/autobackup', () => ({
  isAutoBackupEnabled: () => true,
  performBackup: jest.fn(async () => ({ wroteZip: true, carriers: {} })),
}));
jest.mock('expo-clipboard', () => ({
  ...jest.requireActual('expo-clipboard'),
  setStringAsync: jest.fn(async () => true),
}));

jest.mock('@/shared/native/passwordManager', () => ({
  RECOVERY_KEY_USERNAME: 'Veloq recovery key',
  savePasswordCredential: jest.fn(),
}));
jest.mock('@/shared/native/shareFile', () => ({
  shareFile: jest.fn(),
  shareText: jest.fn(async () => undefined),
}));

const mockShow = jest.fn();
const mockConfirm = jest.fn();
const mockStatus = jest.fn();
const mockChange = jest.fn();
jest.mock('@/features/settings/lib/backup/backupKey', () => ({
  ...jest.requireActual('@/features/settings/lib/backup/backupKey'),
  backupKey: {
    showRecoveryKey: () => mockShow(),
    confirmRecoverySaved: (typed: unknown) => mockConfirm(typed),
    recoveryStatus: () => mockStatus(),
    changeRecoveryKey: () => mockChange(),
  },
}));

beforeEach(() => {
  mockDimensions.mockReturnValue({ width: 360, height: 800, scale: 3, fontScale: 1 });
  mockShow.mockReset().mockResolvedValue('ABCD EFGH IJKL');
  mockConfirm.mockReset();
  mockChange.mockReset().mockResolvedValue(null);
  mockStatus.mockReset().mockResolvedValue({ saved: false });
  (router.replace as jest.Mock).mockClear();
  (savePasswordCredential as jest.Mock).mockReset();
  (shareText as jest.Mock).mockClear();
  jest.spyOn(Math, 'random').mockReturnValueOnce(0).mockReturnValueOnce(0.9);
});

afterEach(() => {
  jest.restoreAllMocks();
});

async function open() {
  await render(<RecoveryKeyScreen />);
  await act(async () => {});
}

it('shows nothing of the key while the device lock refuses, and asks again on Unlock', async () => {
  mockShow.mockResolvedValueOnce(null);
  await open();
  expect(screen.queryByTestId('recovery-key-groups')).toBeNull();
  expect(screen.getByTestId('recovery-key-consequence')).toHaveTextContent(
    'backup.recoveryKeyConsequence'
  );

  await act(async () => {
    fireEvent.press(screen.getByTestId('recovery-key-unlock'));
  });
  expect(screen.getByTestId('recovery-key-groups')).toHaveTextContent('ABCD EFGH IJKL');
});

it('keeps a wrong group and says so, then marks the key saved on the right ones', async () => {
  await open();

  await act(async () => {
    fireEvent.press(screen.getByTestId('recovery-key-saved'));
  });
  fireEvent.changeText(screen.getByTestId('recovery-key-confirm-0'), 'ABCD');
  fireEvent.changeText(screen.getByTestId('recovery-key-confirm-1'), 'XXXX');
  mockConfirm.mockResolvedValueOnce(false);
  await act(async () => {
    fireEvent.press(screen.getByTestId('recovery-key-confirm'));
  });
  expect(mockConfirm).toHaveBeenLastCalledWith([
    { index: 0, text: 'ABCD' },
    { index: 2, text: 'XXXX' },
  ]);
  expect(screen.getByText('backup.recoveryKeyConfirmWrong')).toBeTruthy();
  expect(router.replace).not.toHaveBeenCalled();

  fireEvent.changeText(screen.getByTestId('recovery-key-confirm-1'), 'IJKL');
  mockConfirm.mockResolvedValueOnce(true);
  await act(async () => {
    fireEvent.press(screen.getByTestId('recovery-key-confirm'));
  });
  expect(mockConfirm).toHaveBeenLastCalledWith([
    { index: 0, text: 'ABCD' },
    { index: 2, text: 'IJKL' },
  ]);
  expect(performBackup).toHaveBeenCalledWith(true);
  expect(router.replace).toHaveBeenCalledTimes(1);
});

describe('Save to password manager', () => {
  it('hands the key to the credential module under the fixed username and does not share', async () => {
    (savePasswordCredential as jest.Mock).mockResolvedValueOnce('saved');
    await open();

    await act(async () => {
      fireEvent.press(screen.getByTestId('recovery-key-password-manager'));
    });

    expect(savePasswordCredential).toHaveBeenCalledWith('Veloq recovery key', 'ABCD EFGH IJKL');
    expect(shareText).not.toHaveBeenCalled();
  });

  it('opens nothing when the athlete dismisses the prompt', async () => {
    (savePasswordCredential as jest.Mock).mockResolvedValueOnce('cancelled');
    await open();

    await act(async () => {
      fireEvent.press(screen.getByTestId('recovery-key-password-manager'));
    });

    expect(savePasswordCredential).toHaveBeenCalledTimes(1);
    expect(shareText).not.toHaveBeenCalled();
  });

  it('opens the share sheet only when the credential module refuses', async () => {
    (savePasswordCredential as jest.Mock).mockResolvedValueOnce('refused');
    await open();

    await act(async () => {
      fireEvent.press(screen.getByTestId('recovery-key-password-manager'));
    });

    expect(savePasswordCredential).toHaveBeenCalledTimes(1);
    expect(shareText).toHaveBeenCalledTimes(1);
  });
});

describe('keyLines', () => {
  const groups = (count: number) => Array.from({ length: count }, (_, at) => `G${at + 1}`);

  it('splits seven groups as four then three', () => {
    expect(keyLines(groups(7))).toEqual([
      ['G1', 'G2', 'G3', 'G4'],
      ['G5', 'G6', 'G7'],
    ]);
  });

  it('splits eight groups as four then four', () => {
    expect(keyLines(groups(8))).toEqual([
      ['G1', 'G2', 'G3', 'G4'],
      ['G5', 'G6', 'G7', 'G8'],
    ]);
  });

  it('keeps one group on one line', () => {
    expect(keyLines(groups(1))).toEqual([['G1']]);
  });

  it('gives no line for no groups', () => {
    expect(keyLines([])).toEqual([]);
  });

  it('spreads seven groups over three lines of at most three, never leaving one alone', () => {
    expect(keyLines(groups(7), 3)).toEqual([
      ['G1', 'G2', 'G3'],
      ['G4', 'G5'],
      ['G6', 'G7'],
    ]);
  });

  it('spreads eight groups over three lines of at most three', () => {
    expect(keyLines(groups(8), 3)).toEqual([
      ['G1', 'G2', 'G3'],
      ['G4', 'G5', 'G6'],
      ['G7', 'G8'],
    ]);
  });

  it('keeps two lines when the cap already fits them', () => {
    expect(keyLines(groups(8), 4)).toEqual(keyLines(groups(8)));
  });
});

it('draws the key on balanced lines at large text', async () => {
  mockShow.mockResolvedValueOnce('AAAA BBBB CCCC DDDD EEEE FFFF GGGG');
  mockDimensions.mockReturnValue({ width: 360, height: 800, scale: 3, fontScale: 2 });
  await open();
  expect(screen.getByTestId('recovery-key-groups').props.children).toBe(
    'AAAA BBBB CCCC\nDDDD EEEE\nFFFF GGGG'
  );
});

it('changes the key from the showing phase behind the same confirm as the row', async () => {
  (confirmAction as jest.Mock).mockClear();
  await open();

  fireEvent.press(screen.getByTestId('recovery-key-change'));
  expect(mockChange).not.toHaveBeenCalled();

  const confirm = (confirmAction as jest.Mock).mock.calls[0][0];
  expect(confirm.title).toBe('backup.recoveryKeyChangeTitle');
  await act(async () => {
    await confirm.onConfirm();
  });
  expect(mockChange).toHaveBeenCalledTimes(1);
});
