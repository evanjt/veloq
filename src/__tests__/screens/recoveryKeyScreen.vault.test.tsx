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

import { RecoveryKeyScreen } from '@/features/settings/components/RecoveryKeyScreen';
import { performBackup } from '@/features/settings/lib/autobackup';

jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysOnly());
jest.mock('veloqrs', () => require('../__shared__/veloqrsStub').withOverrides());
jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));
jest.mock('@/features/settings/lib/autobackup', () => ({
  isAutoBackupEnabled: () => true,
  performBackup: jest.fn(async () => ({ wroteZip: true, carriers: {} })),
}));
jest.mock('expo-clipboard', () => ({
  ...jest.requireActual('expo-clipboard'),
  setStringAsync: jest.fn(async () => true),
}));

const mockShow = jest.fn();
const mockConfirm = jest.fn();
const mockStatus = jest.fn();
jest.mock('@/features/settings/lib/backupKey', () => ({
  ...jest.requireActual('@/features/settings/lib/backupKey'),
  backupKey: {
    showRecoveryKey: () => mockShow(),
    confirmRecoverySaved: (typed: unknown) => mockConfirm(typed),
    recoveryStatus: () => mockStatus(),
  },
}));

beforeEach(() => {
  mockShow.mockReset().mockResolvedValue('ABCD EFGH IJKL');
  mockConfirm.mockReset();
  mockStatus.mockReset().mockResolvedValue({ saved: false });
  (router.replace as jest.Mock).mockClear();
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
