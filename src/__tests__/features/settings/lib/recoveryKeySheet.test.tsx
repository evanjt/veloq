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
import { hideAppPicture } from '@/shared/app/appLock';
import {
  askRecoveryKey,
  offerFirstLaunchRestore,
} from '@/features/settings/lib/backup/recoveryKeySheet';
import { RestoreRefusedError } from '@/features/settings/lib/backup/restoreRefusal';

jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));

jest.mock('@/shared/app/sheetRequest', () => {
  const actual = jest.requireActual<typeof import('@/shared/app/sheetRequest')>(
    '@/shared/app/sheetRequest'
  );
  return { ...actual, openSheet: jest.fn(actual.openSheet) };
});

const realOpenSheet = jest.requireActual<typeof import('@/shared/app/sheetRequest')>(
  '@/shared/app/sheetRequest'
).openSheet;

jest.mock('@/shared/app/openExternal', () => ({ openExternal: jest.fn() }));

jest.mock('@/shared/app/navigation', () => ({ navigateTo: jest.fn(), goBack: jest.fn() }));

jest.mock('@/shared/app/appLock', () => ({
  ...jest.requireActual('@/shared/app/appLock'),
  hideAppPicture: jest.fn(),
}));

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
    jest.mocked(openSheet).mockImplementation(realOpenSheet);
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

  it('names the day the backup was written, and leaves the line out when it is not known', () => {
    void openSheet('sheets/recovery-key', {
      attempt: jest.fn(async () => false),
      writtenAt: '2026-11-20T08:00:00Z',
    });
    mockParams = { request: mockPush.mock.calls.at(-1)?.[0].params.request };
    render(<RecoveryKeySheet />);
    expect(screen.getByTestId('recovery-key-written')).toHaveTextContent(
      /backup\.recoveryKeyWrittenOn:\{"date":"20 Nov 2026"\}$/
    );
    screen.unmount();

    void openSheet('sheets/recovery-key', { attempt: jest.fn(async () => false) });
    mockParams = { request: mockPush.mock.calls.at(-1)?.[0].params.request };
    render(<RecoveryKeySheet />);
    expect(screen.queryByTestId('recovery-key-written')).toBeNull();
  });

  /**
   * Scenario: the athlete opens the restore's recovery key sheet and types the key, then switches
   * apps before it is opened.
   *
   * Expected behaviour: the sheet holds a reason to hide the app's picture while it is mounted, so
   * the task switcher does not show the typed key, and lets go when the sheet closes.
   */
  it('holds the app picture while the key is typed, and lets it go when the sheet closes', () => {
    void openSheet('sheets/recovery-key', { attempt: jest.fn(async () => false) });
    mockParams = { request: mockPush.mock.calls.at(-1)?.[0].params.request };
    const { unmount } = render(<RecoveryKeySheet />);
    expect(hideAppPicture).toHaveBeenCalledWith('recoveryKeyEntry', true);
    expect(hideAppPicture).not.toHaveBeenCalledWith('recoveryKeyEntry', false);

    unmount();

    expect(hideAppPicture).toHaveBeenLastCalledWith('recoveryKeyEntry', false);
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

/**
 * Scenario: the first-launch restore asks for the key of a sealed backup the athlete does not have.
 *
 * Expected behaviour: the sheet is opened with Start without it, and choosing it is reported to
 * the caller apart from a refusal. A restore begun elsewhere never offers it.
 */
describe('offerFirstLaunchRestore', () => {
  const attempt = jest.fn(async () => false);

  beforeEach(() => jest.clearAllMocks());

  it('opens the sheet with Start without it, and reports that choice', async () => {
    (openSheet as jest.Mock).mockResolvedValue({ kind: 'selected', value: 'startWithout' });
    const outcome = await offerFirstLaunchRestore(async () => {
      await askRecoveryKey(attempt);
      throw new RestoreRefusedError('recoveryKeyNeeded');
    });

    expect(outcome).toEqual({ startedWithout: true });
    expect(openSheet).toHaveBeenCalledWith('sheets/recovery-key', {
      attempt,
      startWithout: true,
    });
  });

  it('rethrows a refusal when the athlete only cancelled', async () => {
    (openSheet as jest.Mock).mockResolvedValue({ kind: 'cancelled' });
    await expect(
      offerFirstLaunchRestore(async () => {
        await askRecoveryKey(attempt);
        throw new RestoreRefusedError('recoveryKeyNeeded');
      })
    ).rejects.toBeInstanceOf(RestoreRefusedError);
  });

  it('returns the restore result when it finishes, and leaves later sheets without the option', async () => {
    (openSheet as jest.Mock).mockResolvedValue({ kind: 'selected', value: 'opened' });
    expect(await offerFirstLaunchRestore(async () => 'restored')).toEqual({ result: 'restored' });

    await askRecoveryKey(attempt);
    expect(openSheet).toHaveBeenCalledWith('sheets/recovery-key', { attempt });
  });
});
