// Mock split: autobackup, dialog, backupKey and sheetRequest are mocked, and the router is real
/**
 * Scenario: the athlete opens the backup screen.
 *
 * Expected behaviour: the summary holds Status with Back up now, the automatic
 * backup switch and the recovery key, then Restore, Destinations and Export as
 * rows. The recovery key row states whether the key is saved and, while unsaved,
 * what that costs. A tap opens the key screen, and Change goes through the key
 * owner. Export holds the export row, Restore holds import and history, and no
 * whole-library GPX or GeoJSON row remains.
 */

import { exportRecordBackupResult as mockExportRecordBackupResult } from '../../__shared__/exportRecordBackupResult';
import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { BackupSection } from '@/features/settings/components/BackupSection';
import { router } from 'expo-router';

import { inform, confirmAction } from '@/shared/ui/dialog';

jest.mock('react-i18next', () => require('../../__shared__/i18nMock').keysWithValues());
jest.mock('@/shared/native/useSyncStatus', () => ({ useSyncStatus: () => null }));
jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));
jest.mock('@/shared/native/useEngineSubscription', () => ({
  useEngineRead:
    () =>
    (
      read: (engine: {
        getUnplacedBackupRecords: () => unknown[];
        getBackupScreenData: () => unknown;
      }) => unknown
    ) =>
      read({ getUnplacedBackupRecords: () => [], getBackupScreenData: () => undefined }),
  useEngineSubscription: () => 0,
}));
const mockExportRecordBackup = jest.fn();
jest.mock('@/features/settings/hooks/exportIndex', () => ({
  useExportRecordBackup: () =>
    mockExportRecordBackupResult({ exportRecordBackup: mockExportRecordBackup }),
  useImportDatabaseBackup: () => ({ importDatabaseBackup: jest.fn(), importing: false }),
}));
const mockAutoBackupOn = jest.fn(() => false);
const mockPausedForKey = jest.fn(() => false);
jest.mock('@/features/settings/lib/autobackup', () => ({
  isAutoBackupEnabled: () => mockAutoBackupOn(),
  isBackupPausedForRecoveryKey: () => mockPausedForKey(),
  subscribeBackupPausedForKey: () => () => {},
  setAutoBackupEnabled: jest.fn(),
  getLastBackupTimestamp: () => null,
  pruneStaleDestinationStamps: jest.fn(),
  hasEarlierIcloudBackups: () => false,
  getUnplacedBackupRecords: async () => [],
  getBackupFailures: () => ({}),
  getBackupFolderName: () => null,
  pickBackupFolder: jest.fn(),
  forgetBackupFolder: jest.fn(),
  isSharedBackupFolder: () => false,
  stopBackupFolder: jest.fn(),
  folderBackend: { id: 'folder', name: 'Folder' },
  failureMessageKey: () => 'backup.backupFailedMessage',
  performBackup: jest.fn(),
  localBackend: { id: 'local', name: 'Local' },
  webdavBackend: { id: 'webdav', name: 'WebDAV' },
  getWebdavConfig: () => null,
  setWebdavConfig: jest.fn(),
  testWebdavConnection: jest.fn(),
  webdavUrlProblem: () => null,
  isIcloudSupported: () => false,
  icloudBackend: { id: 'icloud', name: 'iCloud Drive' },
}));
jest.mock('@/features/settings/components/ExportPrivacyRow', () => ({
  ExportPrivacyRow: () => null,
}));
jest.mock('@/features/settings/components/NextcloudQrScanner', () => ({
  NextcloudQrScanner: () => null,
}));
const mockOpenSheet = jest.fn();
jest.mock('@/shared/app/sheetRequest', () => ({ useSheetOpener: () => mockOpenSheet }));
jest.mock('@/shared/ui/dialog', () => ({
  inform: jest.fn(),
  confirmAction: jest.fn(),
}));

const mockRecoveryStatus = jest.fn();
const mockShowRecoveryKey = jest.fn();
const mockChangeRecoveryKey = jest.fn();
jest.mock('@/features/settings/lib/backupKey', () => ({
  backupKey: {
    recoverySetupDue: async () => true,
    recoveryStatus: () => mockRecoveryStatus(),
    showRecoveryKey: () => mockShowRecoveryKey(),
    changeRecoveryKey: () => mockChangeRecoveryKey(),
    onRecoveryStatusChanged: () => () => {},
  },
}));

beforeEach(() => {
  mockAutoBackupOn.mockReset().mockReturnValue(false);
  mockPausedForKey.mockReset().mockReturnValue(false);
  mockRecoveryStatus.mockReset().mockResolvedValue({ saved: false });
  mockShowRecoveryKey.mockReset().mockResolvedValue('ABCD EFGH IJKL MNOP QRST UVWX YZ');
  mockChangeRecoveryKey.mockReset().mockResolvedValue({});
  (inform as jest.Mock).mockClear();
  (confirmAction as jest.Mock).mockReset();
});

async function renderScreen() {
  await render(<BackupSection part="all" />);
  await act(async () => {});
}

it('has no whole-library ride export', async () => {
  await renderScreen();

  expect(screen.queryByTestId('backup-export-gpx')).toBeNull();
  expect(screen.queryByTestId('backup-export-geojson')).toBeNull();
});

it('opens the export form sheet on the Export tap, and exports the form it hands back', async () => {
  mockExportRecordBackup.mockClear();
  mockOpenSheet.mockReset().mockResolvedValue({ kind: 'selected', value: 'decrypted' });
  await renderScreen();

  await act(async () => fireEvent.press(screen.getByTestId('backup-export-button')));
  expect(mockOpenSheet).toHaveBeenCalledWith('sheets/export-form', null);
  expect(mockExportRecordBackup).toHaveBeenCalledTimes(1);
  expect(mockExportRecordBackup).toHaveBeenCalledWith('decrypted');
});

it('writes nothing when the export sheet is dismissed', async () => {
  mockExportRecordBackup.mockClear();
  mockOpenSheet.mockReset().mockResolvedValue({ kind: 'cancelled' });
  await renderScreen();

  await act(async () => fireEvent.press(screen.getByTestId('backup-export-button')));
  expect(mockOpenSheet).toHaveBeenCalledTimes(1);
  expect(mockExportRecordBackup).not.toHaveBeenCalled();
});

it('renders Back up now, the switch, and the export, import and history controls', async () => {
  await renderScreen();

  expect(screen.getByTestId('backup-now-button')).toBeTruthy();
  expect(screen.getByTestId('backup-auto-switch')).toBeTruthy();
  expect(screen.getByTestId('backup-export-button')).toBeTruthy();
  expect(screen.getByTestId('backup-import-button')).toBeTruthy();
  expect(screen.getByTestId('backup-history-button')).toBeTruthy();
});

it('says the recovery key is not saved when the owner holds no saved date', async () => {
  await renderScreen();

  expect(screen.getByTestId('backup-recovery-key-status')).toHaveTextContent(
    'backup.recoveryKeyNotSaved'
  );
});

it('says when the recovery key was saved', async () => {
  mockRecoveryStatus.mockResolvedValue({
    saved: true,
    savedOn: '2026-12-01',
  });
  await renderScreen();

  expect(screen.getByTestId('backup-recovery-key-status')).toHaveTextContent(
    'backup.recoveryKeySavedOn:{"date":"1 Dec 2026"}'
  );
});

it('opens the recovery key screen from the row', async () => {
  await renderScreen();

  await act(async () => {
    fireEvent.press(screen.getByTestId('backup-recovery-key'));
  });
  expect(router.push).toHaveBeenCalledWith('/recovery-key');
});

it('says backups wait on an unsaved key, and nothing once it is saved', async () => {
  await renderScreen();
  expect(screen.getByTestId('backup-recovery-key-consequence')).toHaveTextContent(
    'backup.recoveryKeyConsequence'
  );
  screen.unmount();

  mockRecoveryStatus.mockResolvedValue({ saved: true, savedOn: '2026-12-01' });
  await renderScreen();
  expect(screen.queryByTestId('backup-recovery-key-consequence')).toBeNull();
});

it('changes the key only once the athlete confirms', async () => {
  await renderScreen();

  await act(async () => {
    fireEvent.press(screen.getByTestId('backup-recovery-key-change'));
  });
  expect(mockChangeRecoveryKey).not.toHaveBeenCalled();

  const confirm = (confirmAction as jest.Mock).mock.calls[0][0];
  await act(async () => {
    await confirm.onConfirm();
  });
  expect(mockChangeRecoveryKey).toHaveBeenCalledTimes(1);
});

it('shows the pause on the backup status while automatic backup is on and a run waited on the key', async () => {
  mockAutoBackupOn.mockReturnValue(true);
  mockPausedForKey.mockReturnValue(true);
  await renderScreen();

  expect(screen.getByTestId('backup-paused-for-key')).toHaveTextContent('backup.pausedForKey');
  await act(async () => {
    fireEvent.press(screen.getByTestId('backup-paused-key-action'));
  });
  expect(router.push).toHaveBeenCalledWith('/recovery-key');
});

it('does not show the pause while automatic backup is off', async () => {
  mockAutoBackupOn.mockReturnValue(false);
  mockPausedForKey.mockReturnValue(true);
  await renderScreen();

  expect(screen.queryByTestId('backup-paused-for-key')).toBeNull();
});

it('does not show the pause once a sealed run has cleared it', async () => {
  mockAutoBackupOn.mockReturnValue(true);
  mockPausedForKey.mockReturnValue(false);
  await renderScreen();

  expect(screen.queryByTestId('backup-paused-for-key')).toBeNull();
});
