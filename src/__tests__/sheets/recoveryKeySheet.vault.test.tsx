/**
 * Scenario: a restore asks for the recovery key and the athlete types one
 * that does not open the backup, then corrects it.
 *
 * Expected behaviour: the wrong key leaves the sheet open with the typed text
 * and says the key does not open the backup, and the right key closes it.
 */
import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';

import RecoveryKeySheet from '@/app/sheets/recovery-key';
import { askRecoveryKey } from '@/features/settings/lib/recoveryKeySheet';

const mockPush = jest.fn();
const mockBack = jest.fn();
let mockParams: { request?: string } = {};

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub').withOverrides());
jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysOnly());
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  router: {
    push: (...args: unknown[]) => mockPush(...args),
    canGoBack: () => true,
    back: () => mockBack(),
  },
  useLocalSearchParams: () => mockParams,
}));

it('keeps the sheet open on a wrong key and closes on the right one', async () => {
  const tried: string[] = [];
  const asked = askRecoveryKey(async (typed) => {
    tried.push(typed);
    return typed === 'right key';
  });
  const pushed = mockPush.mock.calls[0]![0] as { params: { request: string } };
  mockParams = { request: pushed.params.request };

  await render(<RecoveryKeySheet />);
  fireEvent.changeText(screen.getByTestId('recovery-key-input'), 'wrong key');
  await act(async () => fireEvent.press(screen.getByTestId('recovery-key-open')));

  expect(screen.getByText('backup.recoveryKeyWrong')).toBeTruthy();
  expect(screen.getByTestId('recovery-key-input').props.value).toBe('wrong key');
  expect(mockBack).not.toHaveBeenCalled();

  fireEvent.changeText(screen.getByTestId('recovery-key-input'), 'right key');
  await act(async () => fireEvent.press(screen.getByTestId('recovery-key-open')));

  await expect(asked).resolves.toBe(true);
  expect(tried).toEqual(['wrong key', 'right key']);
  expect(mockBack).toHaveBeenCalled();
});
