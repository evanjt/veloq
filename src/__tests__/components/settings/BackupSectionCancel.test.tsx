// Mock split: autobackup, veloqrs and @/shared/native/engine are mocked differently
/**
 * Scenario: the athlete stops a Back Up Now while it runs.
 *
 * Expected behaviour: Back Up Now is swapped for Cancel, the stop
 * names that run's own id, and a stopped run reads as cancelled rather than
 * failed.
 */

import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { BackupSection } from '@/features/settings/components/BackupSection';

jest.mock('react-i18next', () => require('../../__shared__/i18nMock').keysWithValues());

jest.mock('veloqrs', () =>
  require('../../__shared__/veloqrsStub').withOverrides({
    settings: require('../../__shared__/veloqrsStub').namespacesOver(() =>
      require('@/shared/native/engine').getEngine()
    ).settings,
  })
);

jest.mock('@/shared/native/useSyncStatus', () => ({ useSyncStatus: () => null }));
jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));

jest.mock('@/shared/native/useActivityCount', () => ({ useActivityCount: () => 402 }));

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

jest.mock('@/features/settings/lib/autobackup', () => ({
  isAutoBackupEnabled: () => false,
  isBackupPausedForRecoveryKey: () => false,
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
  performBackup: () => mockPerformBackup(),
  localBackend: { id: 'local', name: 'Local' },
  webdavBackend: { id: 'webdav', name: 'WebDAV' },
  getWebdavConfig: () => null,
  setWebdavConfig: jest.fn(),
  testWebdavConnection: jest.fn(),
  webdavUrlProblem: () => null,
  isIcloudSupported: () => false,
  icloudBackend: { id: 'icloud', name: 'iCloud Drive' },
}));

// Rows owned elsewhere, which reach the map and the camera.
jest.mock('@/features/settings/components/ExportPrivacyRow', () => ({
  ExportPrivacyRow: () => null,
}));
jest.mock('@/features/settings/components/NextcloudQrScanner', () => ({
  NextcloudQrScanner: () => null,
}));

const mockPerformBackup = jest.fn();
const mockCancelRun = jest.fn();
let mockRecordRun: number | undefined;
jest.mock('@/shared/native/engine', () => ({
  isEngineReady: () => true,
  getEngine: () => ({
    getUnplacedBackupRecords: async () => [],
    getBackupScreenData: () => ({ recordBackupRun: mockRecordRun }),
    cancelRun: (run: number) => mockCancelRun(run),
  }),
  getRouteDbPath: () => '/data/veloq.db',
  getNativeModule: () => ({}),
}));

jest.mock('@/features/settings/lib/shareFile', () => ({
  shareExistingFile: jest.fn(),
}));

const cancelled = () => Object.assign(new Error('Cancelled'), { tag: 'Cancelled' });

beforeEach(() => {
  jest.useFakeTimers();
  mockCancelRun.mockReset().mockReturnValue(true);
  mockPerformBackup.mockReset();
  mockRecordRun = undefined;
});

afterEach(() => {
  jest.useRealTimers();
});

it('swaps Back Up Now for Cancel while the backup runs and stops that run', async () => {
  let rejectBackup: (err: unknown) => void = () => {};
  mockPerformBackup.mockImplementation(
    () =>
      new Promise((_resolve, reject) => {
        rejectBackup = reject;
      })
  );
  mockRecordRun = 33;
  mockCancelRun.mockImplementation(() => {
    rejectBackup(cancelled());
    return true;
  });
  await render(<BackupSection part="all" />);
  expect(screen.getByTestId('backup-now-button')).toHaveTextContent('backup.backupNow');

  await act(async () => {
    fireEvent.press(screen.getByTestId('backup-now-button'));
    await jest.advanceTimersByTimeAsync(10);
  });
  expect(screen.getByTestId('backup-now-button')).toHaveTextContent('common.cancel');

  await act(async () => {
    fireEvent.press(screen.getByTestId('backup-now-button'));
    await jest.advanceTimersByTimeAsync(10);
  });

  expect(mockCancelRun).toHaveBeenCalledWith(33);
  expect(screen.getByTestId('backup-cancelled')).toHaveTextContent('common.cancelled');
  expect(screen.queryByTestId('backup-error-message')).toBeNull();
  expect(screen.getByTestId('backup-now-button')).toHaveTextContent('backup.backupNow');
});
