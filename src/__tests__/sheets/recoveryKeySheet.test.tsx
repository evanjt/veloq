/**
 * Scenario: a restore asks for the recovery key of a sealed backup the athlete no longer has.
 *
 * Expected behaviour: "I don't have this key" says where to look and that nothing opens the backup
 * without the key, Veloq included. Cancelling sends no key, so the restore is refused and the
 * backup is left as it was.
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';

import RecoveryKeySheet from '@/app/sheets/recovery-key';
import { goBack } from '@/shared/app/navigation';
import { openSheet } from '@/shared/app/sheetRequest';
import { openExternal } from '@/shared/app/openExternal';
import { VELOQ_LOST_PHONE_URL } from '@/shared/app/supportLinks';

jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));

jest.mock('@/shared/app/openExternal', () => ({ openExternal: jest.fn() }));

jest.mock('@/shared/app/navigation', () => ({ navigateTo: jest.fn(), goBack: jest.fn() }));

const mockPush = jest.fn();
let mockParams: { request?: string } = {};
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  router: { push: (...a: unknown[]) => mockPush(...a), canGoBack: () => true, back: jest.fn() },
  useLocalSearchParams: () => mockParams,
}));

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysWithValues());

describe('RecoveryKeySheet', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockParams = {};
  });

  it('explains a lost key and refuses the restore without sending a key', () => {
    const attempt = jest.fn(async () => false);
    void openSheet('sheets/recovery-key', { attempt });
    mockParams = { request: mockPush.mock.calls.at(-1)?.[0].params.request };
    render(<RecoveryKeySheet />);

    fireEvent.press(screen.getByTestId('recovery-key-lost'));

    expect(screen.getByTestId('recovery-key-lost-steps')).toHaveTextContent(
      'backup.recoveryKeyLostSteps'
    );
    expect(screen.getByTestId('recovery-key-lost-final')).toHaveTextContent(
      'backup.recoveryKeyLostFinal'
    );
    expect(screen.queryByTestId('recovery-key-input')).toBeNull();

    fireEvent.press(screen.getByTestId('recovery-key-cancel'));

    expect(goBack).toHaveBeenCalled();
    expect(attempt).not.toHaveBeenCalled();
  });

  it('offers Start without it on a first-launch restore, which refuses the restore and sends no key', () => {
    const attempt = jest.fn(async () => false);
    void openSheet('sheets/recovery-key', { attempt, startWithout: true });
    const request = mockPush.mock.calls.at(-1)?.[0].params.request;
    mockParams = { request };
    render(<RecoveryKeySheet />);

    fireEvent.press(screen.getByTestId('recovery-key-lost'));
    expect(screen.getByTestId('recovery-key-start-without-note')).toHaveTextContent(
      'backup.recoveryKeyStartWithoutNote'
    );
    fireEvent.press(screen.getByTestId('recovery-key-start-without'));

    expect(goBack).toHaveBeenCalled();
    expect(attempt).not.toHaveBeenCalled();
  });

  it('shows no Start without it for a restore begun in Settings', () => {
    void openSheet('sheets/recovery-key', { attempt: jest.fn(async () => false) });
    mockParams = { request: mockPush.mock.calls.at(-1)?.[0].params.request };
    render(<RecoveryKeySheet />);

    fireEvent.press(screen.getByTestId('recovery-key-lost'));

    expect(screen.queryByTestId('recovery-key-start-without')).toBeNull();
  });

  vaultIt('links to the lost-phone page from the lost-key view', () => {
    void openSheet('sheets/recovery-key', { attempt: jest.fn(async () => false) });
    mockParams = { request: mockPush.mock.calls.at(-1)?.[0].params.request };
    render(<RecoveryKeySheet />);

    fireEvent.press(screen.getByTestId('recovery-key-lost'));
    fireEvent.press(screen.getByTestId('recovery-key-lost-guide'));

    expect(openExternal).toHaveBeenCalledWith(VELOQ_LOST_PHONE_URL);
  });
});
