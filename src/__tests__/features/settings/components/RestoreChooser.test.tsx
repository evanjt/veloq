import React from 'react';
import { Platform } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { RestoreChooser } from '@/features/settings/components/RestoreChooser';
import { BackupTransferError } from '@/features/settings/lib/autobackup/backends/errors';
import { formatDateTime } from '@/shared/format/format';
import { initialiseI18n } from '@/i18n';
import { inform } from '@/shared/ui/dialog';

const mockSignIn = jest.fn<Promise<string | null>, []>();
const mockList = jest.fn();
const mockRestore = jest.fn();
let mockFinishRestore: () => void = () => {};

jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));
jest.mock('@/shared/ui/dialog', () => ({
  ...jest.requireActual('@/shared/ui/dialog'),
  inform: jest.fn(),
}));
jest.mock('@/features/settings/hooks/useBackup', () => ({
  useImportDatabaseBackup: () => ({ importDatabaseBackup: jest.fn(), importing: false }),
  confirmLegacyImport: async () => true,
}));
jest.mock('@/features/settings/components/WebdavConfigForm', () => ({
  WebdavConfigForm: () => null,
}));
jest.mock('@/features/settings/lib/autobackup/backends/googleDriveBackend', () => ({
  googleDriveBackend: {
    id: 'googleDrive',
    isAvailable: async () => true,
    listBackups: () => mockList(),
  },
  signInToGoogleDrive: () => mockSignIn(),
  isGoogleDriveSupported: () => jest.requireActual('react-native').Platform.OS === 'android',
}));
jest.mock('@/features/settings/lib/autobackup/backends/icloudBackend', () => ({
  icloudBackend: {
    id: 'icloud',
    isAvailable: async () => true,
    listBackups: () => mockList(),
  },
  isIcloudSupported: () => jest.requireActual('react-native').Platform.OS === 'ios',
}));
jest.mock('@/features/settings/lib/backup/restoreBackendEntry', () => ({
  restoreBackendEntry: (...args: unknown[]) => mockRestore(...args),
}));
jest.mock('@/features/settings/lib/backup/restoreNotice', () => ({ showRestoreNotice: jest.fn() }));

const os = Platform.OS;

function onPlatform(platform: 'ios' | 'android'): void {
  Object.defineProperty(Platform, 'OS', { value: platform, configurable: true });
}

beforeAll(async () => {
  await initialiseI18n();
});

beforeEach(() => {
  mockSignIn.mockReset();
  mockList.mockReset();
  mockRestore.mockReset();
  jest.mocked(inform).mockReset();
});

afterEach(() => {
  Object.defineProperty(Platform, 'OS', { value: os, configurable: true });
});

/**
 * Scenario: the restore choices list two Google Drive backups made on one day,
 * and the athlete restores one of them.
 *
 * Expected behaviour: each entry reads with its own time, size and version,
 * and while the restore runs only the entry being restored is busy.
 */
describe('restore entry labels', () => {
  const DAWN = {
    id: 'veloq-2026-03-14T06-30-00-000Z.zip',
    timestamp: '2026-03-14T06:30:00.000Z',
    sizeBytes: 2_400_000,
    appVersion: '0.4.0',
  };
  const EVENING = {
    id: 'veloq-2026-03-14T18-10-00-000Z.zip',
    timestamp: '2026-03-14T18:10:00.000Z',
    sizeBytes: 2_450_000,
    appVersion: '0.4.0',
  };
  const entryId = (id: string) => `restore-chooser-entry-googleDrive-${id}`;

  beforeEach(() => {
    onPlatform('android');
    mockSignIn.mockResolvedValue('rider@example.org');
    mockList.mockResolvedValue([EVENING, DAWN]);
    mockRestore.mockImplementation(
      () =>
        new Promise((resolve) => {
          mockFinishRestore = () => resolve({ title: 'done', message: 'restored' });
        })
    );
  });

  async function listDrive() {
    await render(<RestoreChooser />);
    await fireEvent.press(screen.getByTestId('restore-chooser-google-drive'));
    await waitFor(() => expect(screen.getByTestId(entryId(DAWN.id))).toBeTruthy());
  }

  it('labels two backups from one day apart, by time and size', async () => {
    await listDrive();

    const dawn = screen.getByTestId(entryId(DAWN.id)).props.accessibilityLabel as string;
    const evening = screen.getByTestId(entryId(EVENING.id)).props.accessibilityLabel as string;
    expect(dawn).not.toBe(evening);
    expect(dawn).toContain(formatDateTime(DAWN.timestamp));
    expect(evening).toContain(formatDateTime(EVENING.timestamp));
    expect(dawn).toContain('2.4 MB');
    expect(evening).toContain('2.5 MB');
    expect(screen.getByText(new RegExp(formatDateTime(DAWN.timestamp)))).toBeTruthy();
    expect(screen.getByText(new RegExp(formatDateTime(EVENING.timestamp)))).toBeTruthy();
  });

  vaultIt('marks only the entry being restored busy while the restore runs', async () => {
    await listDrive();

    await act(async () => {
      fireEvent.press(screen.getByTestId(entryId(DAWN.id)));
    });

    expect(screen.getByTestId(entryId(DAWN.id)).props.accessibilityState).toMatchObject({
      busy: true,
    });
    expect(screen.getByTestId(entryId(EVENING.id)).props.accessibilityState?.busy).toBeFalsy();
    expect(screen.getByTestId(entryId(EVENING.id)).props.accessibilityState).toMatchObject({
      disabled: true,
    });

    await act(async () => {
      mockFinishRestore();
    });
    expect(screen.getByTestId(entryId(DAWN.id)).props.accessibilityState?.busy).toBeFalsy();
  });
});

/**
 * Scenario: Veloq was deleted and installed again on an Android phone, and the athlete opens the
 * restore choices on the login screen before signing in to intervals.icu.
 *
 * Expected behaviour: Google Drive is offered. Tapping it signs in to Google and lists the
 * backups Veloq's own app data folder holds, each one restorable. A dismissed sign-in lists
 * nothing. On iOS there is no Google Drive choice.
 */
describe('restoring from Google Drive', () => {
  it('signs in and lists the backups in the app data folder on Android', async () => {
    onPlatform('android');
    mockSignIn.mockResolvedValue('rider@example.org');
    mockList.mockResolvedValue([
      { id: 'veloq-2026-06-16T08-00-00-000Z.zip', timestamp: '2026-06-16T08:00:00.000Z' },
      { id: 'veloq-2026-06-10T08-00-00-000Z.zip', timestamp: '2026-06-10T08:00:00.000Z' },
    ]);
    mockRestore.mockResolvedValue({ title: 'done', message: 'restored' });

    await render(<RestoreChooser />);
    await fireEvent.press(screen.getByTestId('restore-chooser-google-drive'));

    await waitFor(() =>
      expect(
        screen.getByTestId('restore-chooser-entry-googleDrive-veloq-2026-06-16T08-00-00-000Z.zip')
      ).toBeTruthy()
    );
    expect(
      screen.getByTestId('restore-chooser-entry-googleDrive-veloq-2026-06-10T08-00-00-000Z.zip')
    ).toBeTruthy();
    expect(screen.getByText('rider@example.org')).toBeTruthy();

    await fireEvent.press(
      screen.getByTestId('restore-chooser-entry-googleDrive-veloq-2026-06-10T08-00-00-000Z.zip')
    );
    await waitFor(() => expect(mockRestore).toHaveBeenCalledTimes(1));
    expect(mockRestore.mock.calls[0][0].id).toBe('googleDrive');
    expect(mockRestore.mock.calls[0][1].id).toBe('veloq-2026-06-10T08-00-00-000Z.zip');
  });

  it('lists nothing when the athlete dismisses the Google sign-in', async () => {
    onPlatform('android');
    mockSignIn.mockResolvedValue(null);

    await render(<RestoreChooser />);
    await fireEvent.press(screen.getByTestId('restore-chooser-google-drive'));

    await waitFor(() => expect(mockSignIn).toHaveBeenCalledTimes(1));
    expect(mockList).not.toHaveBeenCalled();
    expect(screen.queryByTestId('restore-chooser-none')).toBeNull();
  });

  vaultIt('offers no Google Drive choice on iOS', async () => {
    onPlatform('ios');
    await render(<RestoreChooser />);
    expect(screen.queryByTestId('restore-chooser-google-drive')).toBeNull();
  });
});

/**
 * Scenario: Veloq was deleted and installed again on an iPhone, and the athlete opens the restore
 * choices on the login screen before signing in to intervals.icu.
 *
 * Expected behaviour: iCloud Drive is offered with nothing to sign in to. Tapping it lists the
 * backups in Veloq's own iCloud folder, each one restorable. An iPhone signed out of iCloud is
 * told why nothing lists. iCloud Drive is the one cloud backup named on iPhone: the phone's own
 * backup gets no row. On Android there is no iCloud choice.
 */
const NEWER = 'veloq-2026-06-16T08-00-00-000Z.zip';
const OLDER = 'veloq-2026-06-10T08-00-00-000Z.zip';

describe('restoring from iCloud Drive', () => {
  it('lists the backups in Veloq’s iCloud folder on iPhone and restores the one chosen', async () => {
    onPlatform('ios');
    mockList.mockResolvedValue([
      { id: NEWER, timestamp: '2026-06-16T08:00:00.000Z' },
      { id: OLDER, timestamp: '2026-06-10T08:00:00.000Z' },
    ]);
    mockRestore.mockResolvedValue({ title: 'done', message: 'restored' });

    await render(<RestoreChooser />);
    await fireEvent.press(screen.getByTestId('restore-chooser-icloud'));

    await waitFor(() =>
      expect(screen.getByTestId(`restore-chooser-entry-icloud-${NEWER}`)).toBeTruthy()
    );
    expect(screen.getByTestId(`restore-chooser-entry-icloud-${OLDER}`)).toBeTruthy();

    await fireEvent.press(screen.getByTestId(`restore-chooser-entry-icloud-${OLDER}`));
    await waitFor(() => expect(mockRestore).toHaveBeenCalledTimes(1));
    expect(mockRestore.mock.calls[0][0].id).toBe('icloud');
    expect(mockRestore.mock.calls[0][1].id).toBe(OLDER);
  });

  vaultIt('says so when the folder holds no backup', async () => {
    onPlatform('ios');
    mockList.mockResolvedValue([]);

    await render(<RestoreChooser />);
    await fireEvent.press(screen.getByTestId('restore-chooser-icloud'));

    await waitFor(() => expect(screen.getByTestId('restore-chooser-icloud-none')).toBeTruthy());
  });

  it('tells an iPhone signed out of iCloud why nothing lists', async () => {
    onPlatform('ios');
    mockList.mockRejectedValue(
      new BackupTransferError('List backups', 'icloud_unavailable', 'iCloud is not available')
    );

    await render(<RestoreChooser />);
    await fireEvent.press(screen.getByTestId('restore-chooser-icloud'));

    await waitFor(() => expect(inform).toHaveBeenCalledTimes(1));
    expect(jest.mocked(inform).mock.calls[0][0].message).toMatch(/iCloud/);
    expect(screen.queryByTestId('restore-chooser-icloud-none')).toBeNull();
  });

  vaultIt('names no device backup beside iCloud Drive on iPhone', async () => {
    onPlatform('ios');
    await render(<RestoreChooser />);

    expect(screen.getByTestId('restore-chooser-icloud')).toBeTruthy();
    expect(screen.queryByTestId('restore-chooser-device-backup')).toBeNull();
  });

  vaultIt('offers no iCloud choice on Android', async () => {
    onPlatform('android');
    await render(<RestoreChooser />);
    expect(screen.queryByTestId('restore-chooser-icloud')).toBeNull();
  });
});
