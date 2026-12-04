/**
 * Scenario: the athlete opens the backup screen.
 *
 * Expected behaviour: it has four parts in order, Status, Destinations,
 * Recovery key and More. The recovery key row states whether the key is saved
 * and, while unsaved, what that costs. A tap opens the key screen, and Change
 * goes through the key owner. More holds Export, Import and History, and no whole-library GPX or GeoJSON row remains.
 */

import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { BackupSection } from '@/features/settings/components/BackupSection';
import { router } from 'expo-router';

import { inform, confirmAction } from '@/shared/ui/dialog';

jest.mock('react-i18next', () => require('../../__shared__/i18nMock').keysWithValues());
jest.mock('veloqrs', () => require('../../__shared__/veloqrsStub').withOverrides());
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
jest.mock('@/features/settings/hooks/exportIndex', () => ({
  useExportRecordBackup: () => ({ exportRecordBackup: jest.fn(), exporting: false }),
  useImportDatabaseBackup: () => ({ importDatabaseBackup: jest.fn(), importing: false }),
}));
jest.mock('@/features/settings/lib/autobackup', () => ({
  isAutoBackupEnabled: () => false,
  setAutoBackupEnabled: jest.fn(),
  getLastBackupTimestamp: () => null,
  pruneStaleDestinationStamps: jest.fn(),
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
  isIcloudBackupOn: () => false,
  setIcloudBackupOn: jest.fn(),
  icloudBackupState: async () => 'unsupported',
  icloudBackend: { id: 'icloud', name: 'iCloud Drive' },
}));
jest.mock('@/features/settings/components/ExportPrivacyRow', () => ({
  ExportPrivacyRow: () => null,
}));
jest.mock('@/features/settings/components/NextcloudQrScanner', () => ({
  NextcloudQrScanner: () => null,
}));
jest.mock('@/shared/ui/dialog', () => ({
  inform: jest.fn(),
  confirmAction: jest.fn(),
}));

const mockRecoveryStatus = jest.fn();
const mockShowRecoveryKey = jest.fn();
const mockChangeRecoveryKey = jest.fn();
jest.mock('@/features/settings/lib/backupKey', () => ({
  backupKey: {
    recoveryStatus: () => mockRecoveryStatus(),
    showRecoveryKey: () => mockShowRecoveryKey(),
    changeRecoveryKey: () => mockChangeRecoveryKey(),
    onRecoveryStatusChanged: () => () => {},
  },
}));

beforeEach(() => {
  mockRecoveryStatus.mockReset().mockResolvedValue({ saved: false });
  mockShowRecoveryKey.mockReset().mockResolvedValue('ABCD EFGH IJKL MNOP QRST UVWX YZ');
  mockChangeRecoveryKey.mockReset().mockResolvedValue({});
  (inform as jest.Mock).mockClear();
  (confirmAction as jest.Mock).mockReset();
});

async function renderScreen() {
  await render(<BackupSection />);
  await act(async () => {});
}

it('has four parts in order and no whole-library ride export', async () => {
  await renderScreen();

  const headers = screen.getAllByRole('header').map((h) => h.props.children);
  expect(headers).toEqual([
    'backup.sectionStatus',
    'backup.sectionDestinations',
    'backup.sectionRecoveryKey',
    'backup.sectionMore',
  ]);
  expect(screen.queryByTestId('backup-export-gpx')).toBeNull();
  expect(screen.queryByTestId('backup-export-geojson')).toBeNull();
});

it('keeps Back up now under Status and Export, Import and History under More', async () => {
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
