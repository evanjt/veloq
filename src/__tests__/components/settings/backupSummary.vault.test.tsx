/**
 * Scenario: the athlete opens the backup screen.
 *
 * Expected behaviour: it shows the status block with Back up now, the automatic
 * backup switch and the recovery key, then one row each for Restore,
 * Destinations and Export. Each row opens its own page, and no destination,
 * export, import or history control is drawn on the screen itself.
 */

import { exportRecordBackupResult as mockExportRecordBackupResult } from '../../__shared__/exportRecordBackupResult';
import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { BackupSection } from '@/features/settings/components/BackupSection';
import { router } from 'expo-router';

jest.mock('react-i18next', () => require('../../__shared__/i18nMock').keysWithValues());
jest.mock('veloqrs', () => {
  const stub = require('../../__shared__/veloqrsStub');
  return stub.withOverrides({
    settings: { ...stub.settings, getBackupScreenData: () => mockStatus },
  });
});
jest.mock('@/shared/native/useSyncStatus', () => ({ useSyncStatus: () => null }));
jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));

const mockStatus = {
  notRestored: 0,
  namesNotRestored: 0,
  lastBackupAt: Date.UTC(2026, 11, 1, 12),
  destinations: [{ id: 'device', lastAt: Date.UTC(2026, 11, 1, 12) }],
  sealed: true,
  ridesTotal: 12,
  ridesBackedUp: 12,
  monthsPending: 0,
};
jest.mock('@/shared/native/useEngineSubscription', () => ({
  useEngineRead:
    () =>
    (
      read: (engine: {
        getUnplacedBackupRecords: () => unknown[];
        getBackupScreenData: () => unknown;
      }) => unknown
    ) =>
      read({ getUnplacedBackupRecords: () => [], getBackupScreenData: () => mockStatus }),
  useEngineSubscription: () => 0,
}));
jest.mock('@/features/settings/hooks/exportIndex', () => ({
  useExportRecordBackup: () => mockExportRecordBackupResult(),
  useImportDatabaseBackup: () => ({ importDatabaseBackup: jest.fn(), importing: false }),
}));
jest.mock('@/features/settings/lib/autobackup', () => ({
  isAutoBackupEnabled: () => false,
  isBackupPausedForRecoveryKey: () => false,
  subscribeBackupPausedForKey: () => () => {},
  setAutoBackupEnabled: jest.fn(),
  turnOnAutoBackup: jest.fn(),
  pruneStaleDestinationStamps: jest.fn(),
  hasEarlierIcloudBackups: () => false,
  getUnplacedBackupRecords: async () => [],
  getBackupFailures: () => ({}),
  getBackupFolderName: () => null,
  pickBackupFolder: jest.fn(),
  forgetBackupFolder: jest.fn(),
  isSharedBackupFolder: () => false,
  stopBackupFolder: jest.fn(),
  failureMessageKey: () => 'backup.backupFailedMessage',
  performBackup: jest.fn(),
  getWebdavConfig: () => null,
  isIcloudSupported: () => false,
}));
jest.mock('@/features/settings/components/ExportPrivacyRow', () => ({
  ExportPrivacyRow: () => null,
}));
jest.mock('@/features/settings/components/NextcloudQrScanner', () => ({
  NextcloudQrScanner: () => null,
}));
jest.mock('@/shared/ui/dialog', () => ({ inform: jest.fn(), confirmAction: jest.fn() }));
jest.mock('@/features/settings/lib/backupKey', () => ({
  backupKey: {
    recoveryStatus: async () => ({ saved: true, savedOn: '2026-12-01' }),
    onRecoveryStatusChanged: () => () => {},
  },
}));

async function renderPart(part?: 'destinations' | 'export' | 'restore') {
  await render(<BackupSection {...(part ? { part } : {})} />);
  await act(async () => {});
}

it('shows the status block, the automatic backup switch and the recovery key', async () => {
  await renderPart();

  expect(screen.getByTestId('backup-last-run-text')).toHaveTextContent(/backup.statusEncrypted/);
  expect(screen.getByTestId('backup-now-button')).toBeTruthy();
  expect(screen.getByTestId('backup-auto-switch')).toBeTruthy();
  expect(screen.getByTestId('backup-recovery-key')).toBeTruthy();
});

it('lists Restore, Destinations and Export as rows, each its own page', async () => {
  await renderPart();

  expect(screen.getByTestId('backup-restore-row')).toHaveTextContent(/^backup\.sectionRestore$/);
  expect(screen.getByTestId('backup-destinations-row')).toHaveTextContent(
    /backup\.sectionDestinations/
  );
  expect(screen.getByTestId('backup-export-row')).toHaveTextContent(/^backup\.sectionExport$/);
  expect(screen.queryByTestId('backup-more-row')).toBeNull();
});

it('draws no destination form, export, import or history control on the summary', async () => {
  await renderPart();

  for (const id of [
    'backup-folder-choose',
    'backup-carrier-webdav',
    'backup-carrier-icloud',
    'backup-export-button',
    'backup-import-button',
    'backup-history-button',
  ]) {
    expect(screen.queryByTestId(id)).toBeNull();
  }
});

it('opens the restore, destinations and export pages from their rows', async () => {
  await renderPart();

  await act(async () => {
    fireEvent.press(screen.getByTestId('backup-restore-row'));
  });
  expect(router.push).toHaveBeenCalledWith('/backup-restore');
  await act(async () => {
    fireEvent.press(screen.getByTestId('backup-destinations-row'));
  });
  expect(router.push).toHaveBeenCalledWith('/backup-destinations');
  await act(async () => {
    fireEvent.press(screen.getByTestId('backup-export-row'));
  });
  expect(router.push).toHaveBeenCalledWith('/backup-export');
});

it('holds the destinations on their page, with no schedule switch and no status block', async () => {
  await renderPart('destinations');

  expect(screen.getByTestId('backup-carrier-webdav')).toBeTruthy();
  expect(screen.queryByTestId('backup-auto-switch')).toBeNull();
  expect(screen.queryByTestId('backup-now-button')).toBeNull();
});

it('holds export on the export page, with no import or history', async () => {
  await renderPart('export');

  expect(screen.getByTestId('backup-export-button')).toBeTruthy();
  expect(screen.queryByTestId('backup-import-button')).toBeNull();
});

it('holds import and history on the restore page, with no export', async () => {
  await renderPart('restore');

  expect(screen.getByTestId('backup-import-button')).toBeTruthy();
  expect(screen.getByTestId('backup-history-button')).toBeTruthy();
  expect(screen.queryByTestId('backup-export-button')).toBeNull();
});
