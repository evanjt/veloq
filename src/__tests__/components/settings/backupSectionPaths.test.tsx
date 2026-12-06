import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { AccessibilityInfo, Alert, Platform, StyleSheet } from 'react-native';
import * as Notice from '@/shared/ui/Notice';
import { SyncState, FfiSyncStep } from 'veloqrs';

import { BackupSection } from '@/features/settings/components/BackupSection';
import { BackupHistoryScreen } from '@/features/settings/components/BackupHistoryScreen';
import { darkColors } from '@/theme';
import { formatDateTime } from '@/shared/format/format';
import { performBackup, turnOnAutoBackup } from '@/features/settings/lib/autobackup';
import {
  discardRecordImport,
  discardUnplacedRecords,
  restoreRecordBackup,
  resumeRecordImport,
} from '@/features/settings/lib/backup';

const mockUnplaced = jest.fn((): { kind: string; name: string | null; reason: string }[] => [
  { kind: 'section_pins', name: 'Alpine climb', reason: 'activity_unavailable' },
  { kind: 'legacy_section_name', name: 'River bend', reason: 'ground_not_detected' },
]);
const mockScreen = jest.fn((): Record<string, unknown> => ({
  notRestored: 0,
  namesNotRestored: 0,
  destinations: Object.entries(mockDestinationStamps).map(([id, lastAt]) => ({ id, lastAt })),
}));
const mockPruneStamps = jest.fn();
const mockDownload = jest.fn(async (_id: string, _path: string) => {});
const mockImportBackup = jest.fn(async () => ({ success: true }));
const mockListBackups = jest.fn(async () => [
  {
    id: 'veloq-2026-09-30.zip',
    timestamp: '2026-09-30T10:00:00.000Z',
    sizeBytes: 4096,
    appVersion: '0.4.0',
  },
]);
let mockGeneration = 0;
let mockImporting = false;
let mockWebdavUrl: string | null = null;
let mockFolderName: string | null = null;
let mockSharedFolder = false;
const mockStopFolder = jest.fn();
let mockFailures: Record<string, { kind: string; status: number | null; at: number }> = {};
let mockAutoEnabled = true;
let mockDestinationStamps: Record<string, number> = {};
let mockLocalBackups: unknown[] = [];
const FOLDER_BACKUPS = [
  {
    id: 'veloq-2026-10-01T06-00-00-000Z.zip',
    timestamp: '2026-10-01T06:00:00.000Z',
    sizeBytes: 2048,
    appVersion: '',
  },
];
let mockFolderBackups: unknown[] = FOLDER_BACKUPS;
const mockSetAutoEnabled = jest.fn();
const mockPickFolder = jest.fn(async (): Promise<string | null> => null);
const mockForgetFolder = jest.fn();

let mockDriveSupported = false;
let mockDriveAccount: string | null = null;
const DRIVE_BACKUPS = [
  {
    id: 'veloq-2026-10-02T06-00-00-000Z.zip',
    timestamp: '2026-10-02T06:00:00.000Z',
    sizeBytes: 2048,
    appVersion: '',
  },
];
const mockDriveSignIn = jest.fn(async (): Promise<string | null> => null);
const mockDriveForget = jest.fn(async () => {});
const mockCarrierSignedIn = jest.fn(async (_id: string) => ({ wroteZip: false, carriers: {} }));

let mockIcloudSupported = false;
let mockIcloudOn = true;
let mockIcloudState = 'ready';
const mockSetIcloudOn = jest.fn((on: boolean) => {
  mockIcloudOn = on;
});
const mockIcloudList = jest.fn(async (): Promise<unknown[]> => ICLOUD_BACKUPS);
const ICLOUD_BACKUPS = [
  {
    id: 'veloq-2026-10-03T06-00-00-000Z.zip',
    timestamp: '2026-10-03T06:00:00.000Z',
    sizeBytes: 2048,
    appVersion: '',
  },
];

jest.mock('@/features/settings/lib/autobackup/backends/googleDriveBackend', () => ({
  googleDriveBackend: {
    id: 'googleDrive',
    name: 'Google Drive',
    isAvailable: async () => mockDriveAccount !== null,
    listBackups: async () => DRIVE_BACKUPS,
    download: (id: string, path: string) => mockDownload(id, path),
  },
  isGoogleDriveSupported: () => mockDriveSupported,
  getGoogleDriveAccount: () => mockDriveAccount,
  loadGoogleDriveAccount: async () => mockDriveAccount,
  signInToGoogleDrive: () => mockDriveSignIn(),
  forgetGoogleDrive: () => mockDriveForget(),
}));
jest.mock('@/features/settings/lib/autobackup/autoBackup', () => ({
  onBackupCarrierSignedIn: (id: string) => mockCarrierSignedIn(id),
}));
jest.mock('react-i18next', () => require('../../__shared__/i18nMock').keysWithValues());
jest.mock('veloqrs', () =>
  require('../../__shared__/veloqrsStub').withOverrides({
    settings: {
      ...require('../../__shared__/veloqrsStub').settings,
      getBackupScreenData: () => mockScreen(),
    },
  })
);
let mockIsDark = false;
jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: mockIsDark }) }));
const mockOpenExplainer = jest.fn();
const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  router: {
    push: (...a: unknown[]) => mockPush(...a),
    navigate: jest.fn(),
    back: jest.fn(),
    canGoBack: () => true,
  },
}));
jest.mock('@/shared/app/explainer', () => ({
  openExplainer: (...a: unknown[]) => mockOpenExplainer(...a),
}));
let mockSyncStatus: Record<string, unknown> | null = null;
jest.mock('@/shared/native/useSyncStatus', () => ({ useSyncStatus: () => mockSyncStatus }));
jest.mock('@/shared/native/useActivityCount', () => ({ useActivityCount: () => 402 }));
jest.mock('@/shared/native/useEngineSubscription', () => ({
  useEngineRead:
    () =>
    (
      read: (engine: {
        getUnplacedBackupRecords: () => unknown;
        getBackupScreenData: () => unknown;
      }) => unknown
    ) =>
      read({
        getUnplacedBackupRecords: () => mockUnplaced(),
        getBackupScreenData: () => mockScreen(),
      }),
  useEngineSubscription: () => mockGeneration,
}));
jest.mock('expo-file-system/legacy', () => ({
  ...jest.requireActual('expo-file-system/legacy'),
  cacheDirectory: 'file:///cache/',
  getInfoAsync: jest.fn(async () => ({ exists: true, size: 4096 })),
  deleteAsync: jest.fn(async () => {}),
}));
const mockCheckRecordBackup = jest.fn(async (_uri: string) => ({
  writtenAt: '2026-09-30T10:00:00.000Z',
  namesAccount: true,
  names: 1,
  settings: 4,
  decisions: 2,
}));

jest.mock('@/features/settings/lib/backup', () => ({
  restoreRecordBackup: jest.fn(async () => ({
    placed: 2,
    unplaced: 1,
    missingActivityIds: [],
    notRestored: 0,
    namesNotRestored: 0,
  })),
  checkRecordBackup: (uri: string) => mockCheckRecordBackup(uri),
  convertLegacyDatabaseFile: jest.fn(async () => {}),
  resumeRecordImport: jest.fn(async () => ({
    placed: 2,
    unplaced: 0,
    missingActivityIds: [],
    notRestored: 0,
    namesNotRestored: 0,
  })),
  discardRecordImport: jest.fn(async () => {}),
  // Settings is reached signed in, so nothing is held for a sign-in.
  importWaitsForSignIn: () => false,
  discardUnplacedRecords: jest.fn(async () => {}),
  cancelRecordBackup: jest.fn(() => true),
}));
jest.mock('@/features/settings/components/ExportPrivacyRow', () => ({
  ExportPrivacyRow: () => null,
}));
const mockCommit = jest.fn(async (): Promise<{ kind: string; message?: string }> => ({
  kind: 'empty',
}));
jest.mock('@/features/settings/components/WebdavConfigForm', () => ({
  WebdavConfigForm: ({
    onRemoved,
    ref,
  }: {
    onRemoved: () => void;
    ref?: React.Ref<{ commit: () => Promise<unknown> }>;
  }) => {
    const { Pressable, Text } = require('react-native');
    const { useImperativeHandle } = require('react');
    useImperativeHandle(ref, () => ({ commit: () => mockCommit() }));
    return (
      <Pressable
        testID="webdav-remove"
        onPress={() => {
          mockWebdavUrl = null;
          onRemoved();
        }}
      >
        <Text>webdav-form</Text>
      </Pressable>
    );
  },
}));
jest.mock('@/features/settings/components/NextcloudQrScanner', () => ({
  NextcloudQrScanner: () => null,
}));
jest.mock('@/features/settings/hooks/exportIndex', () => ({
  useExportRecordBackup: () => ({ exportRecordBackup: jest.fn(), exporting: false }),
  useImportDatabaseBackup: () => ({
    importDatabaseBackup: () => mockImportBackup(),
    importing: mockImporting,
  }),
}));
jest.mock('@/features/settings/lib/autobackup', () => ({
  isAutoBackupEnabled: () => mockAutoEnabled,
  setAutoBackupEnabled: (value: boolean) => mockSetAutoEnabled(value),
  turnOnAutoBackup: jest.fn(async () => {
    mockSetAutoEnabled(true);
    return { wroteZip: true, carriers: {} };
  }),
  getLastBackupTimestamp: () => null,
  pruneStaleDestinationStamps: () => mockPruneStamps(),
  getUnplacedBackupRecords: async () => mockUnplaced(),
  getLastBackupFailure: () => null,
  getBackupFailures: () => mockFailures,
  pickBackupFolder: () => mockPickFolder(),
  getBackupFolderName: () => mockFolderName,
  forgetBackupFolder: () => {
    mockForgetFolder();
    mockFolderName = null;
  },
  isSharedBackupFolder: () => mockSharedFolder,
  stopBackupFolder: () => {
    mockStopFolder();
    mockFolderName = null;
    mockSharedFolder = false;
  },
  folderBackend: {
    id: 'folder',
    name: 'Folder',
    isAvailable: async () => mockFolderName !== null,
    listBackups: async () => mockFolderBackups,
    download: (id: string, path: string) => mockDownload(id, path),
  },
  failureMessageKey: (kind: string) =>
    kind === 'auth'
      ? 'backup.backupFailedAuth'
      : kind === 'icloud_unavailable'
        ? 'backup.backupFailedIcloud'
        : kind === 'device'
          ? 'backup.backupFailedDevice'
          : 'backup.backupFailedFolder',
  isIcloudSupported: () => mockIcloudSupported,
  isIcloudBackupOn: () => mockIcloudOn,
  setIcloudBackupOn: (on: boolean) => mockSetIcloudOn(on),
  icloudBackupState: async () => (mockIcloudOn ? mockIcloudState : 'off'),
  icloudBackend: {
    id: 'icloud',
    name: 'iCloud Drive',
    isAvailable: async () => mockIcloudOn && mockIcloudState === 'ready',
    listBackups: () => mockIcloudList(),
    download: (id: string, path: string) => mockDownload(id, path),
  },
  performBackup: jest.fn(async () => ({ wroteZip: true, carriers: {} })),
  localBackend: {
    id: 'local',
    name: 'Local',
    isAvailable: async () => true,
    listBackups: async () => mockLocalBackups,
    download: (id: string, path: string) => mockDownload(id, path),
  },
  webdavBackend: {
    id: 'webdav',
    name: 'WebDAV',
    isAvailable: async () => true,
    listBackups: () => mockListBackups(),
    download: (id: string, path: string) => mockDownload(id, path),
  },
  getWebdavConfig: () =>
    mockWebdavUrl ? { url: mockWebdavUrl, username: 'athlete', password: 'secret' } : null,
  setWebdavConfig: jest.fn(),
  testWebdavConnection: jest.fn(),
  webdavUrlProblem: () => null,
}));

beforeEach(() => {
  jest.spyOn(Notice, 'showNotice');
  mockPush.mockClear();
  mockIcloudSupported = false;
  mockIcloudOn = true;
  mockIcloudState = 'ready';
  mockSetIcloudOn.mockClear();
  mockIcloudList.mockReset();
  mockIcloudList.mockResolvedValue(ICLOUD_BACKUPS);
  mockDriveSupported = false;
  mockDriveAccount = null;
  mockDriveSignIn.mockReset();
  mockDriveSignIn.mockResolvedValue(null);
  mockDriveForget.mockClear();
  mockCarrierSignedIn.mockClear();
  mockGeneration = 0;
  mockImporting = false;
  mockWebdavUrl = null;
  mockFolderName = null;
  mockSharedFolder = false;
  mockStopFolder.mockClear();
  mockFailures = {};
  mockIsDark = false;
  mockAutoEnabled = true;
  mockDestinationStamps = {};
  mockLocalBackups = [];
  mockFolderBackups = FOLDER_BACKUPS;
  mockSetAutoEnabled.mockClear();
  mockPickFolder.mockReset();
  mockPickFolder.mockResolvedValue(null);
  mockForgetFolder.mockClear();
  mockSyncStatus = null;
  mockUnplaced.mockReset();
  mockPruneStamps.mockReset();
  mockScreen.mockReset();
  mockScreen.mockImplementation(() => ({
    notRestored: 0,
    namesNotRestored: 0,
    destinations: Object.entries(mockDestinationStamps).map(([id, lastAt]) => ({ id, lastAt })),
  }));
  mockUnplaced.mockReturnValue([
    { kind: 'section_pins', name: 'Alpine climb', reason: 'activity_unavailable' },
    { kind: 'legacy_section_name', name: 'River bend', reason: 'ground_not_detected' },
    { kind: 'sections', name: 'Old quarry', reason: 'activity_pending' },
  ]);
  mockDownload.mockClear();
  mockImportBackup.mockClear();
  mockListBackups.mockClear();
  mockCommit.mockReset();
  mockCommit.mockResolvedValue({ kind: 'empty' });
  (performBackup as jest.Mock).mockClear();
  (restoreRecordBackup as jest.Mock).mockClear();
  mockCheckRecordBackup.mockClear();
  (resumeRecordImport as jest.Mock).mockClear();
  (discardRecordImport as jest.Mock).mockClear();
  (discardUnplacedRecords as jest.Mock).mockClear();
});

afterEach(() => {
  jest.restoreAllMocks();
});

it('holds the backup action as Cancel until its run finishes, starting no second run', async () => {
  let finishBackup:
    ((result: { wroteZip: boolean; carriers: Record<string, never> }) => void) | undefined;
  (performBackup as jest.Mock).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishBackup = resolve;
      })
  );
  await render(<BackupSection part="all" />);

  void fireEvent.press(screen.getByRole('button', { name: 'backup.backupNow' }));
  void fireEvent.press(screen.getByRole('button', { name: 'common.cancel' }));
  await act(async () => {});
  expect(performBackup).toHaveBeenCalledTimes(1);

  await act(async () => finishBackup?.({ wroteZip: true, carriers: {} }));
  expect(screen.getByRole('button', { name: 'backup.backupNow' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'common.cancel' })).toBeNull();
});

it('reports the archive destination and an import path after Back Up Now', async () => {
  await render(<BackupSection part="all" />);

  await act(async () => {
    await fireEvent.press(screen.getByTestId('backup-now-button'));
  });

  expect(screen.getByTestId('backup-success-message')).toHaveTextContent('backup.recordSavedLocal');
  expect(screen.getByTestId('backup-import-button')).toBeTruthy();
  expect(screen.getByTestId('backup-export-button')).toBeTruthy();
});

it('stores the WebDAV details the form shows before Back Up Now runs', async () => {
  const order: string[] = [];
  mockCommit.mockImplementationOnce(async () => {
    order.push('commit');
    mockWebdavUrl = 'https://dav.example.org/remote.php/dav/files/athlete';
    return { kind: 'stored' };
  });
  (performBackup as jest.Mock).mockImplementationOnce(async () => {
    order.push('backup');
    return { wroteZip: true, carriers: { webdav: { status: 'written' } } };
  });
  await render(<BackupSection part="all" />);

  await act(async () => {
    await fireEvent.press(screen.getByTestId('backup-now-button'));
  });

  expect(order).toEqual(['commit', 'backup']);
});

it("shows the form's refusal and runs no backup when the WebDAV details cannot be stored", async () => {
  mockCommit.mockResolvedValueOnce({ kind: 'refused', message: 'backup.webdavSchemeRequired' });
  await render(<BackupSection part="all" />);

  await act(async () => {
    await fireEvent.press(screen.getByTestId('backup-now-button'));
  });

  expect(performBackup).not.toHaveBeenCalled();
  expect(screen.getByTestId('backup-error-message')).toHaveTextContent(
    'backup.webdavSchemeRequired'
  );
});

it('stores the WebDAV details the form shows before the history opens', async () => {
  mockCommit.mockImplementationOnce(async () => {
    mockWebdavUrl = 'https://dav.example.org/remote.php/dav/files/athlete';
    return { kind: 'stored' };
  });
  await render(<BackupSection part="all" />);

  await act(async () => {
    await fireEvent.press(screen.getByTestId('backup-history-button'));
  });

  expect(mockCommit).toHaveBeenCalledTimes(1);
  expect(mockPush).toHaveBeenCalledWith('/backup-history');
});

it('names the WebDAV server as the destination after Back Up Now', async () => {
  mockWebdavUrl = 'https://dav.example.org/remote.php/dav/files/athlete';
  (performBackup as jest.Mock).mockResolvedValueOnce({
    wroteZip: true,
    carriers: { webdav: { status: 'written' } },
  });
  await render(<BackupSection part="all" />);

  await act(async () => {
    await fireEvent.press(screen.getByTestId('backup-now-button'));
  });

  expect(screen.getByTestId('backup-success-message')).toHaveTextContent(
    /backup\.recordSavedWebdav:\{"destination":"https:\/\/dav\.example\.org\/remote\.php\/dav\/files\/athlete"\}/
  );
});

it('shows records still waiting for placement as one line with their count', async () => {
  mockUnplaced.mockReturnValue(
    Array.from({ length: 114 }, () => ({
      kind: 'section_history',
      name: null,
      reason: 'ground_not_detected',
    }))
  );
  await render(<BackupSection part="all" />);

  expect(await screen.findByTestId('backup-unplaced-records')).toBeTruthy();
  expect(screen.getAllByText('backup.unplacedRecords:{"count":114}')).toHaveLength(1);
  expect(screen.queryAllByText(/backup.unplacedGroundNotDetected/)).toHaveLength(0);
  expect(screen.queryAllByText(/backup.unplacedHistory/)).toHaveLength(0);
});

it('says what the latest restore gave up on after its notice has gone', async () => {
  mockScreen.mockReturnValue({ notRestored: 26, namesNotRestored: 19 });
  await render(<BackupSection part="all" />);

  const row = await screen.findByTestId('backup-restore-drops');
  expect(within(row).getByText('backup.namesNotRestored:{"count":19}')).toBeTruthy();
  expect(within(row).getByText('backup.historyNotRestored:{"count":26}')).toBeTruthy();
});

it('shows no restore drops line when the latest restore gave up on nothing', async () => {
  await render(<BackupSection part="all" />);

  expect(await screen.findByTestId('backup-unplaced-records')).toBeTruthy();
  expect(screen.queryByTestId('backup-restore-drops')).toBeNull();
});

it('names no waiting record on its own line', async () => {
  await render(<BackupSection part="all" />);

  expect(await screen.findByTestId('backup-unplaced-records')).toBeTruthy();
  expect(screen.getAllByText('backup.unplacedRecords:{"count":2}')).toHaveLength(1);
  expect(screen.queryByText(/Alpine climb/)).toBeNull();
  expect(screen.queryByText(/River bend/)).toBeNull();
});

it('collapses restored records waiting on an activity into one line, never one per record', async () => {
  mockUnplaced.mockReturnValue([
    { kind: 'sections', name: 'Old quarry', reason: 'activity_pending' },
    { kind: 'sections', name: 'Mill road', reason: 'activity_pending' },
    { kind: 'sections', name: null, reason: 'activity_pending' },
  ]);
  await render(<BackupSection part="all" />);

  expect(await screen.findByTestId('backup-restore-fetch')).toHaveTextContent(
    'backup.unplacedActivityPending'
  );
  expect(screen.getAllByText(/backup.unplacedActivityPending/)).toHaveLength(1);
  expect(screen.queryByText(/Old quarry/)).toBeNull();
  expect(screen.queryByText(/Mill road/)).toBeNull();
  expect(screen.queryByTestId('backup-unplaced-records')).toBeNull();
});

it('shows the shared sync step count as a progress bar while the restore fetch runs', async () => {
  mockSyncStatus = {
    state: SyncState.Syncing,
    step: FfiSyncStep.RecordActivities,
    stepItemsDone: 3,
    stepItemsTotal: 40,
  };
  await render(<BackupSection part="all" />);

  const bar = await screen.findByTestId('backup-restore-fetch-progress');
  expect(bar.props.accessibilityValue).toEqual({ min: 0, max: 40, now: 3 });
  expect(screen.getByTestId('backup-restore-fetch-counts')).toHaveTextContent('3/40');
});

it('shows no bar when the sync is on another step', async () => {
  mockSyncStatus = {
    state: SyncState.Syncing,
    step: FfiSyncStep.Curves,
    stepItemsDone: 3,
    stepItemsTotal: 40,
  };
  await render(<BackupSection part="all" />);

  await screen.findByTestId('backup-restore-fetch');
  expect(screen.queryByTestId('backup-restore-fetch-progress')).toBeNull();
});

it('clears the waiting list after detection places the records', async () => {
  const view = await render(<BackupSection part="all" />);
  expect(await screen.findByTestId('backup-unplaced-records')).toBeTruthy();

  mockUnplaced.mockReturnValue([]);
  mockGeneration += 1;
  await view.rerender(<BackupSection part="all" />);

  await act(async () => {
    await Promise.resolve();
  });
  expect(screen.queryByTestId('backup-unplaced-records')).toBeNull();
});

it('reports when the waiting list cannot be read', async () => {
  mockUnplaced.mockImplementationOnce(() => {
    throw new Error('read failed');
  });
  await render(<BackupSection part="all" />);

  expect(await screen.findByTestId('backup-unplaced-read-error')).toHaveTextContent(
    'backup.unplacedReadError'
  );
});

it('refreshes the waiting list after importing a record archive', async () => {
  await render(<BackupSection part="all" />);
  expect(await screen.findByTestId('backup-unplaced-records')).toBeTruthy();
  expect(mockUnplaced).toHaveBeenCalledTimes(1);

  await act(async () => {
    await fireEvent.press(screen.getByTestId('backup-import-button'));
  });

  expect(mockUnplaced).toHaveBeenCalledTimes(2);
});

it('refreshes the waiting list after an import that failed', async () => {
  mockImportBackup.mockResolvedValueOnce(null as never);
  await render(<BackupSection part="all" />);
  expect(await screen.findByTestId('backup-unplaced-records')).toBeTruthy();

  await act(async () => {
    await fireEvent.press(screen.getByTestId('backup-import-button'));
  });

  expect(mockUnplaced).toHaveBeenCalledTimes(2);
});

const PAUSED = { kind: 'import', name: null, reason: 'import_paused' };

it('shows a paused import apart from the waiting records, with Try again', async () => {
  mockUnplaced.mockReturnValue([
    PAUSED,
    { kind: 'section_pins', name: 'Alpine climb', reason: 'activity_unavailable' },
  ]);
  await render(<BackupSection part="all" />);

  expect(await screen.findByTestId('backup-import-paused')).toHaveTextContent(
    'backup.importPaused'
  );
  expect(screen.getByText('backup.unplacedRecords:{"count":1}')).toBeTruthy();
  expect(screen.getByTestId('backup-import-resume-button')).toBeTruthy();
});

it('resumes the paused import on Try again and reads the list again', async () => {
  mockUnplaced.mockReturnValue([PAUSED]);
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await render(<BackupSection part="all" />);
  expect(await screen.findByTestId('backup-import-paused')).toBeTruthy();
  expect(screen.queryByTestId('backup-unplaced-records')).toBeNull();

  mockUnplaced.mockReturnValue([]);
  await act(async () => {
    await fireEvent.press(screen.getByTestId('backup-import-resume-button'));
  });

  expect(resumeRecordImport).toHaveBeenCalledTimes(1);
  expect(alert).not.toHaveBeenCalled();
  expect(Notice.showNotice).toHaveBeenCalledWith(
    expect.objectContaining({ message: 'backup.recordRestored' })
  );
  expect(screen.queryByTestId('backup-import-paused')).toBeNull();
});

it('keeps the import paused when Try again fails', async () => {
  mockUnplaced.mockReturnValue([PAUSED]);
  (resumeRecordImport as jest.Mock).mockRejectedValueOnce(new Error('database or disk is full'));
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await render(<BackupSection part="all" />);
  expect(await screen.findByTestId('backup-import-paused')).toBeTruthy();

  await act(async () => {
    await fireEvent.press(screen.getByTestId('backup-import-resume-button'));
  });

  expect(alert).toHaveBeenCalledWith(
    'backup.notRestoredTitle',
    'backup.importPausedError',
    undefined,
    expect.objectContaining({ cancelable: true })
  );
  expect(screen.getByTestId('backup-import-paused')).toBeTruthy();
});

/** Accept the replacement confirmation every record restore asks first. */
/** Opens the history screen and lets its listing settle, as the History row does. */
async function openHistory() {
  await render(<BackupHistoryScreen />);
  for (let turn = 0; turn < 5; turn++) {
    await act(async () => {});
  }
}

/** The restore point rows on screen, in the order they are drawn, without their parts. */
function restorePointRowIds(): string[] {
  return screen
    .queryAllByTestId(/^backup-entry-/)
    .map((node) => String(node.props.testID))
    .filter((id) => !/-(icon|title|kind|spinner)$/.test(id));
}

function acceptReplacement(alert: jest.SpyInstance) {
  alert.mockImplementation((_title, _message, buttons) => {
    (buttons as AlertButtons | undefined)?.find((b) => b.style === 'destructive')?.onPress?.();
  });
}

type AlertButtons = { text?: string; style?: string; onPress?: () => void }[];

/** The buttons of the one confirmation Discard raised. */
function discardButtons(alert: jest.SpyInstance): AlertButtons {
  const call = alert.mock.calls.find(([title]) => title === 'backup.discardImportTitle');
  expect(call).toBeDefined();
  return call![2] as AlertButtons;
}

it('discards the paused import only once the athlete confirms', async () => {
  mockUnplaced.mockReturnValue([PAUSED]);
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await render(<BackupSection part="all" />);
  expect(await screen.findByTestId('backup-import-paused')).toBeTruthy();

  await act(async () => {
    await fireEvent.press(screen.getByTestId('backup-import-discard-button'));
  });
  expect(discardRecordImport).not.toHaveBeenCalled();
  const buttons = discardButtons(alert);
  expect(buttons.map((button) => button.style)).toEqual(['cancel', 'destructive']);

  mockUnplaced.mockReturnValue([]);
  await act(async () => {
    buttons[1].onPress?.();
  });
  expect(discardRecordImport).toHaveBeenCalledTimes(1);
  expect(resumeRecordImport).not.toHaveBeenCalled();
  expect(screen.queryByTestId('backup-import-paused')).toBeNull();
});

it('keeps the paused import when Discard is declined', async () => {
  mockUnplaced.mockReturnValue([PAUSED]);
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await render(<BackupSection part="all" />);
  expect(await screen.findByTestId('backup-import-paused')).toBeTruthy();

  await act(async () => {
    await fireEvent.press(screen.getByTestId('backup-import-discard-button'));
  });
  await act(async () => {
    discardButtons(alert)[0].onPress?.();
  });
  expect(discardRecordImport).not.toHaveBeenCalled();
  expect(screen.getByTestId('backup-import-paused')).toBeTruthy();
});

it('says so when the discard fails, and keeps the import paused', async () => {
  mockUnplaced.mockReturnValue([PAUSED]);
  (discardRecordImport as jest.Mock).mockRejectedValueOnce(new Error('disk I/O error'));
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await render(<BackupSection part="all" />);
  expect(await screen.findByTestId('backup-import-paused')).toBeTruthy();

  await act(async () => {
    await fireEvent.press(screen.getByTestId('backup-import-discard-button'));
  });
  await act(async () => {
    discardButtons(alert)[1].onPress?.();
  });
  expect(alert).toHaveBeenCalledWith(
    'backup.importNotDiscardedTitle',
    'backup.discardImportError',
    undefined,
    expect.objectContaining({ cancelable: true })
  );
  expect(screen.getByTestId('backup-import-paused')).toBeTruthy();
});

/** The buttons of the one confirmation discarding the waiting records raised. */
function discardWaitingButtons(alert: jest.SpyInstance): AlertButtons {
  const call = alert.mock.calls.find(([title]) => title === 'backup.discardWaitingTitle');
  expect(call).toBeDefined();
  return call![2] as AlertButtons;
}

it('discards the waiting records only once the athlete confirms, then reads the list again', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await render(<BackupSection part="all" />);
  expect(await screen.findByTestId('backup-unplaced-records')).toBeTruthy();

  await act(async () => {
    await fireEvent.press(screen.getByTestId('backup-unplaced-discard-button'));
  });
  expect(discardUnplacedRecords).not.toHaveBeenCalled();
  const buttons = discardWaitingButtons(alert);
  expect(buttons.map((button) => button.style)).toEqual(['cancel', 'destructive']);

  mockUnplaced.mockReturnValue([]);
  await act(async () => {
    buttons[1].onPress?.();
  });
  expect(discardUnplacedRecords).toHaveBeenCalledTimes(1);
  expect(discardRecordImport).not.toHaveBeenCalled();
  expect(screen.queryByTestId('backup-unplaced-records')).toBeNull();
});

it('keeps the waiting records when their discard is declined', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await render(<BackupSection part="all" />);
  expect(await screen.findByTestId('backup-unplaced-records')).toBeTruthy();

  await act(async () => {
    await fireEvent.press(screen.getByTestId('backup-unplaced-discard-button'));
  });
  await act(async () => {
    discardWaitingButtons(alert)[0].onPress?.();
  });
  expect(discardUnplacedRecords).not.toHaveBeenCalled();
  expect(screen.getByTestId('backup-unplaced-records')).toBeTruthy();
});

it('says so when discarding the waiting records fails, and keeps them', async () => {
  (discardUnplacedRecords as jest.Mock).mockRejectedValueOnce(new Error('disk I/O error'));
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await render(<BackupSection part="all" />);
  expect(await screen.findByTestId('backup-unplaced-records')).toBeTruthy();

  await act(async () => {
    await fireEvent.press(screen.getByTestId('backup-unplaced-discard-button'));
  });
  await act(async () => {
    discardWaitingButtons(alert)[1].onPress?.();
  });
  expect(alert).toHaveBeenCalledWith(
    'backup.importNotDiscardedTitle',
    'backup.discardWaitingError',
    undefined,
    expect.objectContaining({ cancelable: true })
  );
  expect(screen.getByTestId('backup-unplaced-records')).toBeTruthy();
});

it('downloads and restores a selected archive from WebDAV', async () => {
  mockWebdavUrl = 'https://dav.example.org/remote.php/dav/files/athlete';
  acceptReplacement(jest.spyOn(Alert, 'alert').mockImplementation(() => {}));
  await openHistory();
  expect(screen.getByTestId('backup-entry-webdav-veloq-2026-09-30.zip')).toBeTruthy();

  await act(async () => {
    await fireEvent.press(screen.getByTestId('backup-entry-webdav-veloq-2026-09-30.zip'));
  });

  expect(mockDownload).toHaveBeenCalledWith(
    'veloq-2026-09-30.zip',
    expect.stringMatching(/^file:\/\/\/cache\/restores\/restore-selected-\d+\.zip$/)
  );
  expect(restoreRecordBackup).toHaveBeenCalledWith(mockDownload.mock.calls[0][1]);
});

it('starts one restore when a selected archive is tapped twice', async () => {
  mockWebdavUrl = 'https://dav.example.org/remote.php/dav/files/athlete';
  acceptReplacement(jest.spyOn(Alert, 'alert').mockImplementation(() => {}));
  await openHistory();

  await act(async () => {
    const entry = screen.getByTestId('backup-entry-webdav-veloq-2026-09-30.zip');
    await Promise.all([fireEvent.press(entry), fireEvent.press(entry)]);
  });

  expect(mockDownload).toHaveBeenCalledTimes(1);
  expect(restoreRecordBackup).toHaveBeenCalledTimes(1);
});

it('marks only the entry being restored busy, and labels each by its time and size', async () => {
  mockWebdavUrl = 'https://dav.example.org/remote.php/dav/files/athlete';
  mockListBackups.mockResolvedValueOnce([
    {
      id: 'veloq-2026-09-30T18-10.zip',
      timestamp: '2026-09-30T18:10:00.000Z',
      sizeBytes: 2_450_000,
      appVersion: '0.4.0',
    },
    {
      id: 'veloq-2026-09-30T06-30.zip',
      timestamp: '2026-09-30T06:30:00.000Z',
      sizeBytes: 2_400_000,
      appVersion: '0.4.0',
    },
  ]);
  let finish: () => void = () => {};
  (restoreRecordBackup as jest.Mock).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = () => resolve({ placed: 2, unplaced: 0, missingActivityIds: [] });
      })
  );
  acceptReplacement(jest.spyOn(Alert, 'alert').mockImplementation(() => {}));
  await openHistory();
  const dawn = () => screen.getByTestId('backup-entry-webdav-veloq-2026-09-30T06-30.zip');
  const evening = () => screen.getByTestId('backup-entry-webdav-veloq-2026-09-30T18-10.zip');

  expect(dawn().props.accessibilityLabel).not.toBe(evening().props.accessibilityLabel);
  expect(dawn().props.accessibilityLabel).toContain(formatDateTime('2026-09-30T06:30:00.000Z'));
  expect(evening().props.accessibilityLabel).toContain('2.5 MB');

  await act(async () => {
    fireEvent.press(dawn());
  });

  expect(dawn().props.accessibilityState).toMatchObject({ busy: true });
  expect(evening().props.accessibilityState?.busy).toBeFalsy();
  expect(evening().props.accessibilityState).toMatchObject({ disabled: true });

  await act(async () => {
    finish();
  });
});

it('shows an account warning when a selected legacy database belongs to another athlete', async () => {
  mockWebdavUrl = 'https://dav.example.org/remote.php/dav/files/athlete';
  mockListBackups.mockResolvedValueOnce([
    {
      id: 'older.veloqdb',
      timestamp: '2026-09-30T10:00:00.000Z',
      sizeBytes: 4096,
      appVersion: '0.3.0',
    },
  ]);
  mockCheckRecordBackup.mockRejectedValueOnce(
    Object.assign(new Error('Record belongs to another athlete'), { tag: 'Database' })
  );
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  acceptReplacement(alert);
  await openHistory();
  await act(async () => {
    await fireEvent.press(screen.getByTestId('backup-entry-webdav-older.veloqdb'));
  });

  expect(alert).toHaveBeenCalledWith(
    'backup.notRestoredTitle',
    'backup.backupDifferentAccount',
    undefined,
    expect.objectContaining({ cancelable: true })
  );
});

it.each(['veloq-2026-09-30.zip', 'older.veloqdb'])(
  'downloads and checks %s before asking, and restores nothing when the replacement is declined',
  async (id) => {
    mockWebdavUrl = 'https://dav.example.org/remote.php/dav/files/athlete';
    mockListBackups.mockResolvedValueOnce([
      { id, timestamp: '2026-09-30T10:00:00.000Z', sizeBytes: 4096, appVersion: '0.3.0' },
    ]);
    const alert = jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, buttons) => {
      (buttons as AlertButtons | undefined)?.find((b) => b.style === 'cancel')?.onPress?.();
    });
    await openHistory();
    await act(async () => {
      await fireEvent.press(screen.getByTestId(`backup-entry-webdav-${id}`));
    });

    expect(alert).toHaveBeenCalledWith(
      'backup.importBackup',
      expect.stringContaining('backup.legacyImportMessage'),
      expect.any(Array),
      expect.anything()
    );
    expect(mockDownload).toHaveBeenCalledTimes(1);
    expect(mockCheckRecordBackup.mock.invocationCallOrder[0]).toBeLessThan(
      alert.mock.invocationCallOrder.at(-1) ?? 0
    );
    expect(restoreRecordBackup).not.toHaveBeenCalled();
  }
);

describe('the restore history', () => {
  it('has a History row on the backup screen, with no restore point listed inline', async () => {
    mockWebdavUrl = 'https://dav.example.org/remote.php/dav/files/athlete';
    await render(<BackupSection part="all" />);

    expect(screen.getByTestId('backup-history-button')).toHaveTextContent(/^backup\.history$/);
    expect(restorePointRowIds()).toEqual([]);
    expect(mockListBackups).not.toHaveBeenCalled();
  });

  it('opens the history screen from its row', async () => {
    await render(<BackupSection part="all" />);

    await act(async () => {
      await fireEvent.press(screen.getByTestId('backup-history-button'));
    });

    expect(mockPush).toHaveBeenCalledWith('/backup-history');
  });

  it('opens no history while the WebDAV details it was given are refused', async () => {
    mockCommit.mockResolvedValueOnce({ kind: 'refused', message: 'backup.webdavSchemeRequired' });
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    await render(<BackupSection part="all" />);

    await act(async () => {
      await fireEvent.press(screen.getByTestId('backup-history-button'));
    });

    expect(mockPush).not.toHaveBeenCalled();
    expect(alert.mock.calls[0]?.[0]).toBe('backup.notListedTitle');
    expect(alert.mock.calls[0]?.[1]).toBe('backup.webdavSchemeRequired');
  });
});

describe('the history screen', () => {
  it('lists three restore points under two carrier names, newest first in each', async () => {
    mockWebdavUrl = 'https://dav.example.org/remote.php/dav/files/athlete';
    mockListBackups.mockResolvedValueOnce([
      {
        id: 'veloq-2026-09-30T06-30.zip',
        timestamp: '2026-09-30T06:30:00.000Z',
        sizeBytes: 2_400_000,
        appVersion: '0.4.0',
      },
      {
        id: 'veloq-2026-09-30T18-10.zip',
        timestamp: '2026-09-30T18:10:00.000Z',
        sizeBytes: 2_450_000,
        appVersion: '0.4.0',
      },
    ]);
    mockFolderName = 'Records';
    mockFolderBackups = [
      {
        id: 'veloq-2026-10-01T06-00-00-000Z.zip',
        timestamp: '2026-10-01T06:00:00.000Z',
        sizeBytes: 2048,
        appVersion: '',
      },
    ];

    await openHistory();

    expect(screen.getByTestId('backup-group-webdav')).toBeTruthy();
    expect(screen.getByTestId('backup-group-folder')).toBeTruthy();
    expect(restorePointRowIds()).toEqual([
      'backup-entry-webdav-veloq-2026-09-30T18-10.zip',
      'backup-entry-webdav-veloq-2026-09-30T06-30.zip',
      'backup-entry-folder-veloq-2026-10-01T06-00-00-000Z.zip',
    ]);
  });
});

describe('the history screen', () => {
  it('marks each restore point encrypted or not encrypted, from the file it is', async () => {
    mockWebdavUrl = 'https://dav.example.org/remote.php/dav/files/athlete';
    mockListBackups.mockResolvedValueOnce([
      {
        id: 'veloq-2026-09-30T18-10.sealed',
        timestamp: '2026-09-30T18:10:00.000Z',
        sizeBytes: 2048,
        appVersion: '0.5.0',
      },
      {
        id: 'veloq-2026-09-30T06-30.zip',
        timestamp: '2026-09-30T06:30:00.000Z',
        sizeBytes: 2048,
        appVersion: '0.4.0',
      },
    ]);

    await openHistory();

    expect(
      screen.getByTestId('backup-entry-webdav-veloq-2026-09-30T18-10.sealed-kind')
    ).toHaveTextContent(/^backup\.entryEncrypted$/);
    expect(
      screen.getByTestId('backup-entry-webdav-veloq-2026-09-30T06-30.zip-kind')
    ).toHaveTextContent(/^backup\.entryNotEncrypted$/);
  });
});

describe('carriers', () => {
  it('shows the WebDAV and folder rows with no destination picker and no device backup row', async () => {
    await render(<BackupSection part="all" />);

    expect(screen.queryByText('backup.selectBackend')).toBeNull();
    expect(screen.queryByTestId('backup-carrier-device')).toBeNull();
    expect(screen.getByTestId('backup-carrier-webdav')).toBeTruthy();
    expect(screen.getByTestId('backup-carrier-folder')).toBeTruthy();
  });

  it('names the automatic backup switch', async () => {
    await render(<BackupSection part="all" />);

    expect(screen.getByRole('switch', { name: 'backup.autoBackup' })).toBeTruthy();
  });

  it('leaves the switch on when WebDAV is removed', async () => {
    mockWebdavUrl = 'https://dav.example.org/remote.php/dav/files/athlete';
    await render(<BackupSection part="all" />);

    await act(async () => {
      await fireEvent.press(screen.getByTestId('webdav-remove'));
    });

    expect(mockSetAutoEnabled).not.toHaveBeenCalled();
    expect(screen.getByTestId('backup-auto-switch')).toBeChecked();
  });

  it('turns automatic backup on through the path that writes the first backup at once', async () => {
    mockAutoEnabled = false;
    await render(<BackupSection part="all" />);

    await act(async () => {
      await fireEvent.press(screen.getByTestId('backup-auto-switch'));
    });

    expect(turnOnAutoBackup).toHaveBeenCalledTimes(1);
    expect(mockSetAutoEnabled).toHaveBeenCalledWith(true);
    expect(screen.getByTestId('backup-success-message')).toBeTruthy();
  });

  it('names every destination a Back Up Now run wrote', async () => {
    mockWebdavUrl = 'https://dav.example.org/remote.php/dav/files/athlete';
    mockFolderName = 'Records';
    (performBackup as jest.Mock).mockResolvedValueOnce({
      wroteZip: true,
      carriers: { webdav: { status: 'written' }, folder: { status: 'written' } },
    });
    await render(<BackupSection part="all" />);

    await act(async () => {
      await fireEvent.press(screen.getByTestId('backup-now-button'));
    });

    const text = screen.getByTestId('backup-success-message');
    expect(text).toHaveTextContent(/backup\.recordSavedWebdav/);
    expect(text).toHaveTextContent(/backup\.recordSavedFolder:\{"destination":"Records"\}/);
  });

  it('names a destination that failed beside the ones that wrote', async () => {
    mockWebdavUrl = 'https://dav.example.org/remote.php/dav/files/athlete';
    mockFolderName = 'Records';
    (performBackup as jest.Mock).mockResolvedValueOnce({
      wroteZip: true,
      carriers: {
        webdav: { status: 'written' },
        folder: { status: 'failed', kind: 'folder_unavailable' },
      },
    });
    await render(<BackupSection part="all" />);

    await act(async () => {
      await fireEvent.press(screen.getByTestId('backup-now-button'));
    });

    expect(screen.getByTestId('backup-success-message')).toHaveTextContent(
      /backup\.recordSavedWebdav/
    );
    expect(screen.getByTestId('backup-carrier-failed-folder')).toBeTruthy();
  });

  it('speaks a run with a failed WebDAV copy once, from an assertive live region', async () => {
    mockWebdavUrl = 'https://dav.example.org/remote.php/dav/files/athlete';
    (performBackup as jest.Mock).mockResolvedValueOnce({
      wroteZip: true,
      carriers: { webdav: { status: 'failed', kind: 'auth' } },
    });
    const os = Platform.OS;
    Platform.OS = 'ios';
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
    announce.mockClear();
    try {
      await render(<BackupSection part="all" />);
      await act(async () => {
        await fireEvent.press(screen.getByTestId('backup-now-button'));
      });

      let node: { props: Record<string, unknown>; parent: unknown } | null = screen.getByTestId(
        'backup-carrier-failed-webdav'
      );
      let region: unknown;
      while (node && region === undefined) {
        region = node.props.accessibilityLiveRegion;
        node = node.parent as typeof node;
      }
      expect(region).toBe('assertive');
      expect(announce).toHaveBeenCalledTimes(1);
      expect(announce).toHaveBeenCalledWith(
        expect.stringMatching(/backup\.recordSavedLocal[\s\S]*backup\.backupFailedAuth/)
      );
    } finally {
      Platform.OS = os;
    }
  });

  it('says a WebDAV copy skipped offline was not written and goes once the device is online', async () => {
    mockWebdavUrl = 'https://dav.example.org/remote.php/dav/files/athlete';
    mockAutoEnabled = false;
    (performBackup as jest.Mock).mockResolvedValueOnce({
      wroteZip: true,
      carriers: { webdav: { status: 'skipped', reason: 'no-radio' } },
    });
    await render(<BackupSection part="all" />);

    await act(async () => {
      await fireEvent.press(screen.getByTestId('backup-now-button'));
    });

    expect(screen.getByTestId('backup-success-message')).not.toHaveTextContent(
      /backup\.recordSavedWebdav/
    );
    const owed = screen.getByTestId('backup-carrier-owed-webdav');
    expect(owed).toHaveTextContent(/backup\.carrierNotWritten/);
    expect(owed).toHaveTextContent(/backup\.carrierSentWhenOnline/);
  });

  it('says nothing about a carrier that is not set up', async () => {
    (performBackup as jest.Mock).mockResolvedValueOnce({
      wroteZip: true,
      carriers: { folder: { status: 'skipped', reason: 'unavailable' } },
    });
    await render(<BackupSection part="all" />);

    await act(async () => {
      await fireEvent.press(screen.getByTestId('backup-now-button'));
    });

    expect(screen.queryByTestId('backup-carrier-owed-folder')).toBeNull();
    expect(screen.queryByTestId('backup-carrier-failed-folder')).toBeNull();
  });

  it('shows the chosen folder, and Remove clears only the folder', async () => {
    mockPickFolder.mockImplementation(async () => {
      mockFolderName = 'Records';
      return 'Records';
    });
    await render(<BackupSection part="all" />);

    await act(async () => {
      await fireEvent.press(screen.getByTestId('backup-folder-choose'));
    });
    expect(screen.getByTestId('backup-carrier-folder')).toHaveTextContent(/Records/);

    await act(async () => {
      await fireEvent.press(screen.getByTestId('backup-folder-remove'));
    });
    expect(mockForgetFolder).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('backup-carrier-folder')).not.toHaveTextContent(/Records/);
    expect(mockSetAutoEnabled).not.toHaveBeenCalled();
  });

  it('keeps the folder when the picker is dismissed', async () => {
    await render(<BackupSection part="all" />);

    await act(async () => {
      await fireEvent.press(screen.getByTestId('backup-folder-choose'));
    });

    expect(screen.queryByTestId('backup-folder-remove')).toBeNull();
  });

  it('shows each carrier its own failure', async () => {
    mockWebdavUrl = 'https://dav.example.org/remote.php/dav/files/athlete';
    mockFolderName = 'Records';
    mockFailures = {
      webdav: { kind: 'auth', status: 401, at: Date.now() },
      folder: { kind: 'folder_unavailable', status: null, at: Date.now() },
    };
    await render(<BackupSection part="all" />);

    expect(screen.getByTestId('backup-carrier-webdav')).toHaveTextContent(
      /backup\.backupFailedAuth/
    );
    expect(screen.getByTestId('backup-carrier-folder')).toHaveTextContent(
      /backup\.backupFailedFolder/
    );
  });

  vaultIt('draws a carrier failure in the dark error tone in the dark theme', async () => {
    mockIsDark = true;
    mockFolderName = 'Records';
    mockFailures = { folder: { kind: 'folder_unavailable', status: null, at: Date.now() } };
    await render(<BackupSection part="all" />);

    const failure = screen.getByTestId('backup-carrier-failure-folder');
    expect(StyleSheet.flatten(failure.props.style).color).toBe(darkColors.errorText);
  });

  it('shows the device failure on the headline row beside the last backup', async () => {
    mockFailures = { device: { kind: 'device', status: null, at: Date.now() } };
    await render(<BackupSection part="all" />);

    expect(screen.getByTestId('backup-device-failure')).toHaveTextContent(
      /backup\.backupFailedDevice/
    );
  });

  it('groups the restore list by carrier and restores from the carrier of the entry', async () => {
    mockWebdavUrl = 'https://dav.example.org/remote.php/dav/files/athlete';
    mockFolderName = 'Records';
    acceptReplacement(jest.spyOn(Alert, 'alert').mockImplementation(() => {}));
    await openHistory();

    expect(screen.getByTestId('backup-group-webdav')).toBeTruthy();
    expect(screen.getByTestId('backup-group-folder')).toBeTruthy();
    await act(async () => {
      await fireEvent.press(
        screen.getByTestId('backup-entry-folder-veloq-2026-10-01T06-00-00-000Z.zip')
      );
    });
    expect(mockDownload).toHaveBeenCalledWith(
      'veloq-2026-10-01T06-00-00-000Z.zip',
      expect.stringMatching(/restore-selected-\d+\.zip$/)
    );
  });
});

describe('restoring with only the device backup', () => {
  it('says the device backup comes back on a new phone rather than that nothing was found', async () => {
    await openHistory();

    const message = screen.getByTestId('backup-none-found');
    expect(message).toHaveTextContent(/^backup\.noBrowsableDestination/);
    expect(message).not.toHaveTextContent(/backup\.noBackupsAtDestination/);
    expect(mockListBackups).not.toHaveBeenCalled();
  });

  it('still lists older backups kept on this device', async () => {
    mockLocalBackups = [
      { id: 'older.zip', timestamp: '2026-03-01T10:00:00.000Z', sizeBytes: 1, appVersion: '' },
    ];
    await openHistory();

    expect(screen.getByTestId('backup-entry-local-older.zip')).toBeTruthy();
    expect(screen.queryByTestId('backup-none-found')).toBeNull();
  });

  it.each([
    ['WebDAV', () => (mockWebdavUrl = 'https://dav.example.org/remote.php/dav/files/athlete')],
    ['a folder', () => (mockFolderName = 'Records')],
  ])('reports nothing found when %s is set up and empty', async (_name, setUp) => {
    setUp();
    mockListBackups.mockResolvedValueOnce([]);
    mockFolderBackups = [];
    await openHistory();

    expect(screen.getByTestId('backup-none-found')).toHaveTextContent(
      /^backup\.noBackupsAtDestination/
    );
  });
});

describe('each destination shows when it last received a backup', () => {
  it('dates every destination that has received one', async () => {
    mockWebdavUrl = 'https://dav.example.org/remote.php/dav/files/athlete';
    mockFolderName = 'Records';
    mockDestinationStamps = {
      webdav: Date.parse('2026-05-03T06:30:00Z'),
      folder: Date.parse('2026-05-02T06:30:00Z'),
    };
    await render(<BackupSection part="all" />);

    const stamps = { webdav: '2026-05-03T06:30:00Z', folder: '2026-05-02T06:30:00Z' };
    for (const id of ['webdav', 'folder'] as const) {
      const day = new Intl.DateTimeFormat('en-GB', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      }).format(new Date(stamps[id]));
      expect(screen.getByTestId(`backup-carrier-last-${id}`)).toHaveTextContent(
        `backup.lastBackup:{"date":"${day}"}`
      );
    }
  });

  it('drops the stamps of a changed target before the engine is read', async () => {
    mockWebdavUrl = 'https://dav.example.org/remote.php/dav/files/athlete';
    const order: string[] = [];
    mockPruneStamps.mockImplementation(() => order.push('prune'));
    mockScreen.mockImplementation(() => {
      order.push('read');
      return { notRestored: 0, namesNotRestored: 0, destinations: [] };
    });
    await render(<BackupSection part="all" />);

    expect(order).toContain('prune');
    expect(order[order.indexOf('prune') + 1]).toBe('read');
    expect(screen.getByTestId('backup-carrier-last-webdav')).toHaveTextContent(
      'backup.lastBackupNever'
    );
  });

  it('says a set up destination has not received one yet', async () => {
    mockWebdavUrl = 'https://dav.example.org/remote.php/dav/files/athlete';
    mockFolderName = 'Records';
    await render(<BackupSection part="all" />);

    for (const id of ['webdav', 'folder']) {
      expect(screen.getByTestId(`backup-carrier-last-${id}`)).toHaveTextContent(
        'backup.lastBackupNever'
      );
    }
  });

  it('shows no date on a destination that is not set up', async () => {
    await render(<BackupSection part="all" />);

    expect(screen.queryByTestId('backup-carrier-last-webdav')).toBeNull();
    expect(screen.queryByTestId('backup-carrier-last-folder')).toBeNull();
  });
});

describe('on Android, where the app carries nothing in the device backup', () => {
  const originalOS = Platform.OS;

  beforeEach(() => {
    Platform.OS = 'android';
  });

  afterEach(() => {
    Platform.OS = originalOS;
  });

  it('shows no device backup row among the destinations', async () => {
    mockDestinationStamps = { device: Date.parse('2026-05-04T06:30:00Z') };
    await render(<BackupSection part="all" />);

    expect(screen.queryByTestId('backup-carrier-device')).toBeNull();
    expect(screen.queryByTestId('backup-carrier-last-device')).toBeNull();
    expect(screen.queryByText(/backup\.carrierDevice/)).toBeNull();
    expect(screen.getByTestId('backup-carrier-folder')).toBeTruthy();
    expect(screen.getByTestId('backup-carrier-webdav')).toBeTruthy();
  });

  it('says nothing is set up to restore from, without pointing at a device backup', async () => {
    await openHistory();

    expect(screen.getByTestId('backup-none-found')).toHaveTextContent(
      /^backup\.noDestinationSetUp$/
    );
  });

  vaultIt('has no explanation sheet on the automatic switch, its line sits under it', async () => {
    await render(<BackupSection part="all" />);

    expect(screen.queryByTestId('backup-info-auto')).toBeNull();
    expect(screen.getByTestId('backup-holds')).toHaveTextContent(/^backup\.autoBackupScope$/);
  });

  vaultIt('has no destinations explanation on any row', async () => {
    await render(<BackupSection part="all" />);

    expect(screen.queryByTestId('backup-info-destinations')).toBeNull();
  });
});

describe('one layout', () => {
  const explanations = ['backup.restoreInfo', 'backup.exportInfo'];

  vaultIt('draws no explanation inline, only labels and states', async () => {
    await render(<BackupSection part="all" />);

    for (const key of explanations) {
      expect(screen.queryByText(new RegExp(`^${key}`))).toBeNull();
    }
    expect(screen.queryByTestId('backup-not-encrypted-notice')).toBeNull();
    expect(screen.queryByTestId('backup-automatic-restore-path')).toBeNull();
    expect(screen.queryByTestId('backup-manual-restore-path')).toBeNull();
  });

  vaultIt(
    'says at the top of the section what automatic backup keeps, under the switch',
    async () => {
      await render(<BackupSection part="all" />);

      expect(screen.getByTestId('backup-holds')).toHaveTextContent(/^backup\.autoBackupScope$/);
      expect(screen.getByTestId('backup-auto-switch').props.accessibilityHint).toBe(
        'backup.autoBackupScope'
      );
    }
  );

  vaultIt.each([
    ['backup-info-restore', ['backup.restoreInfo']],
    ['backup-info-export', ['backup.exportInfo']],
  ])('keeps the explanation behind %s', async (testID, keys) => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    mockOpenExplainer.mockClear();
    await render(<BackupSection part="all" />);

    await fireEvent.press(screen.getByTestId(testID));

    expect(alert).not.toHaveBeenCalled();
    expect(mockOpenExplainer).toHaveBeenCalledTimes(1);
    const message = String(mockOpenExplainer.mock.calls[0]?.[0].body);
    for (const key of keys) expect(message).toContain(key);
  });

  vaultIt('names every info button after its topic, each one a control of its own', async () => {
    await render(<BackupSection part="all" />);

    const names = ['restore', 'export'].map((id) => {
      const name = screen.getByTestId(`backup-info-${id}`).props.accessibilityLabel as string;
      expect(name).toMatch(/^backup\.aboutTopic/);
      expect(screen.getByRole('button', { name })).toBeTruthy();
      return name;
    });
    expect(new Set(names).size).toBe(names.length);

    for (const [row, info] of [
      ['backup-history-button', 'backup-info-restore'],
      ['backup-export-button', 'backup-info-export'],
    ] as const) {
      expect(within(screen.getByTestId(row)).queryByTestId(info)).toBeNull();
    }
  });
});

describe('the Google Drive destination', () => {
  it('is not offered where the build cannot reach Google Drive', async () => {
    await render(<BackupSection part="all" />);
    expect(screen.queryByTestId('backup-carrier-google-drive')).toBeNull();
  });

  it('signs in from its row, names the account and sends a copy it was owed', async () => {
    mockDriveSupported = true;
    mockDriveSignIn.mockResolvedValue('rider@example.org');
    await render(<BackupSection part="all" />);
    expect(screen.getByTestId('backup-google-drive-account')).toHaveTextContent(
      'backup.carrierGoogleDriveNone'
    );

    await act(async () => {
      await fireEvent.press(screen.getByTestId('backup-google-drive-sign-in'));
    });

    expect(screen.getByTestId('backup-google-drive-account')).toHaveTextContent(
      'rider@example.org'
    );
    expect(mockCarrierSignedIn).toHaveBeenCalledWith('googleDrive');
    expect(screen.getByTestId('backup-google-drive-sign-out')).toBeTruthy();
    expect(screen.queryByTestId('backup-google-drive-sign-in')).toBeNull();
  });

  it('keeps the row signed out when the athlete dismisses the picker', async () => {
    mockDriveSupported = true;
    await render(<BackupSection part="all" />);

    await act(async () => {
      await fireEvent.press(screen.getByTestId('backup-google-drive-sign-in'));
    });

    expect(screen.getByTestId('backup-google-drive-account')).toHaveTextContent(
      'backup.carrierGoogleDriveNone'
    );
    expect(mockCarrierSignedIn).not.toHaveBeenCalled();
  });

  it('offers a sign-in beside the failure when the sign-in lapsed', async () => {
    mockDriveSupported = true;
    mockDriveAccount = 'rider@example.org';
    mockFailures = { googleDrive: { kind: 'signin', status: 401, at: Date.now() } };
    await render(<BackupSection part="all" />);

    expect(await screen.findByTestId('backup-carrier-failure-google-drive')).toBeTruthy();
    expect(screen.getByTestId('backup-google-drive-sign-in')).toBeTruthy();
    expect(screen.getByTestId('backup-google-drive-sign-out')).toBeTruthy();
  });

  it('lists its backups among the restore choices once signed in, and restores one', async () => {
    mockDriveSupported = true;
    mockDriveAccount = 'rider@example.org';
    acceptReplacement(jest.spyOn(Alert, 'alert').mockImplementation(() => {}));
    await openHistory();
    expect(screen.getByTestId('backup-group-googleDrive')).toBeTruthy();

    await act(async () => {
      await fireEvent.press(
        screen.getByTestId('backup-entry-googleDrive-veloq-2026-10-02T06-00-00-000Z.zip')
      );
    });
    expect(mockDownload).toHaveBeenCalledWith(
      'veloq-2026-10-02T06-00-00-000Z.zip',
      expect.stringMatching(/restore-selected-\d+\.zip$/)
    );
  });

  it('signs out and forgets the account, which leaves the row signed out', async () => {
    mockDriveSupported = true;
    mockDriveAccount = 'rider@example.org';
    await render(<BackupSection part="all" />);
    await act(async () => {});

    await act(async () => {
      await fireEvent.press(screen.getByTestId('backup-google-drive-sign-out'));
    });

    expect(mockDriveForget).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('backup-google-drive-account')).toHaveTextContent(
      'backup.carrierGoogleDriveNone'
    );
  });
});

it('marks the legacy import row busy while it imports', async () => {
  mockImporting = true;
  await render(<BackupSection part="all" />);

  expect(screen.getByTestId('backup-import-button').props.accessibilityState).toEqual(
    expect.objectContaining({ disabled: true, busy: true })
  );
});

it('leaves the legacy import row neither busy nor disabled at rest', async () => {
  await render(<BackupSection part="all" />);

  const state = screen.getByTestId('backup-import-button').props.accessibilityState;
  expect(state?.busy).toBeFalsy();
  expect(state?.disabled).toBeFalsy();
});

describe('the iCloud Drive destination', () => {
  it('is not offered off iPhone', async () => {
    await render(<BackupSection part="all" />);
    expect(screen.queryByTestId('backup-carrier-icloud')).toBeNull();
  });

  it('is on with nothing set up, and shows when it last took a backup', async () => {
    mockIcloudSupported = true;
    mockDestinationStamps = { icloud: Date.parse('2026-10-03T06:00:00.000Z') };
    await render(<BackupSection part="all" />);
    await act(async () => {});

    expect(screen.getByTestId('backup-icloud-switch').props.accessibilityState.checked).toBe(true);
    expect(screen.getByTestId('backup-carrier-last-icloud')).toHaveTextContent(
      /backup\.lastBackup:/
    );
    expect(screen.queryByTestId('backup-icloud-unavailable')).toBeNull();
  });

  it('says why when the iPhone cannot write to iCloud, rather than skipping in silence', async () => {
    mockIcloudSupported = true;
    mockIcloudState = 'unavailable';
    await render(<BackupSection part="all" />);

    expect(await screen.findByTestId('backup-icloud-unavailable')).toHaveTextContent(
      'backup.backupFailedIcloud'
    );
  });

  it('turns off from its switch and leaves the backups to be listed', async () => {
    mockIcloudSupported = true;
    acceptReplacement(jest.spyOn(Alert, 'alert').mockImplementation(() => {}));
    await render(<BackupSection part="all" />);

    await act(async () => {
      await fireEvent.press(screen.getByTestId('backup-icloud-switch'));
    });
    expect(mockSetIcloudOn).toHaveBeenCalledWith(false);
    expect(screen.getByTestId('backup-icloud-switch').props.accessibilityState.checked).toBe(false);
    expect(screen.queryByTestId('backup-carrier-last-icloud')).toBeNull();

    await openHistory();
    expect(screen.getByTestId('backup-group-icloud')).toBeTruthy();
  });

  it('lists its backups among the restore choices, and restores one', async () => {
    mockIcloudSupported = true;
    acceptReplacement(jest.spyOn(Alert, 'alert').mockImplementation(() => {}));
    await openHistory();
    expect(screen.getByTestId('backup-group-icloud')).toBeTruthy();

    await act(async () => {
      await fireEvent.press(
        screen.getByTestId('backup-entry-icloud-veloq-2026-10-03T06-00-00-000Z.zip')
      );
    });
    expect(mockDownload).toHaveBeenCalledWith(
      'veloq-2026-10-03T06-00-00-000Z.zip',
      expect.stringMatching(/restore-selected-\d+\.zip$/)
    );
  });

  it.each([
    [true, 1],
    [false, 0],
  ])('with the destination on %s, reports a listing that failed %i times', async (on, times) => {
    mockIcloudSupported = true;
    mockIcloudOn = on;
    mockIcloudList.mockRejectedValue(new Error('iCloud is not available'));
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    await openHistory();
    expect(alert).toHaveBeenCalledTimes(times);
  });

  it("names iCloud Drive as the one cloud backup, with no row for the phone's own backup", async () => {
    mockIcloudSupported = true;
    await render(<BackupSection part="all" />);

    expect(screen.queryByTestId('backup-carrier-device')).toBeNull();
    expect(screen.queryByText(/^backup\.carrierDevice/)).toBeNull();
    expect(screen.getByTestId('backup-carrier-icloud')).toBeTruthy();
  });

  vaultIt('puts no explanation on the iCloud Drive row', async () => {
    mockIcloudSupported = true;
    await render(<BackupSection part="all" />);

    expect(
      within(screen.getByTestId('backup-carrier-icloud')).queryByTestId('backup-info-destinations')
    ).toBeNull();
  });

  it('names iCloud Drive among the destinations a Back Up Now run wrote', async () => {
    mockIcloudSupported = true;
    (performBackup as jest.Mock).mockResolvedValueOnce({
      wroteZip: true,
      carriers: { icloud: { status: 'written' } },
    });
    await render(<BackupSection part="all" />);

    await act(async () => {
      await fireEvent.press(screen.getByTestId('backup-now-button'));
    });

    expect(screen.getByTestId('backup-success-message')).toHaveTextContent(
      /backup\.recordSavedIcloud/
    );
  });
});

describe('on Android the device copy goes to Documents/Veloq', () => {
  const originalOS = Platform.OS;

  beforeEach(() => {
    Platform.OS = 'android';
    mockFolderName = 'Documents/Veloq';
    mockSharedFolder = true;
  });

  afterEach(() => {
    Platform.OS = originalOS;
  });

  it('names Documents/Veloq on the Folder row, with Change and Stop, before anything is picked', async () => {
    await render(<BackupSection part="all" />);

    const row = screen.getByTestId('backup-carrier-folder');
    expect(row).toHaveTextContent(/Documents\/Veloq/);
    expect(row).not.toHaveTextContent(/backup\.carrierFolderNone/);
    expect(within(row).getByRole('button', { name: 'backup.carrierFolderChange' })).toBeTruthy();
    expect(within(row).getByRole('button', { name: 'backup.carrierFolderStop' })).toBeTruthy();
    expect(screen.queryByTestId('backup-folder-remove')).toBeNull();
  });

  it('turns the device copy off with Stop and offers Choose in its place', async () => {
    await render(<BackupSection part="all" />);

    await act(async () => {
      await fireEvent.press(screen.getByTestId('backup-folder-stop'));
    });

    expect(mockStopFolder).toHaveBeenCalledTimes(1);
    expect(mockForgetFolder).not.toHaveBeenCalled();
    const row = screen.getByTestId('backup-carrier-folder');
    expect(row).toHaveTextContent(/backup\.carrierFolderNone/);
    expect(within(row).getByRole('button', { name: 'backup.carrierFolderChoose' })).toBeTruthy();
    expect(screen.queryByTestId('backup-folder-stop')).toBeNull();
  });

  it('stops a picked folder too, rather than removing it back to the default', async () => {
    mockFolderName = 'Records';
    mockSharedFolder = false;
    await render(<BackupSection part="all" />);

    await act(async () => {
      await fireEvent.press(screen.getByTestId('backup-folder-stop'));
    });

    expect(mockStopFolder).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('backup-carrier-folder')).toHaveTextContent(
      /backup\.carrierFolderNone/
    );
  });

  it('names the folder after Back Up Now rather than Veloq storage', async () => {
    (performBackup as jest.Mock).mockResolvedValueOnce({
      wroteZip: true,
      carriers: { folder: { status: 'written' } },
    });
    await render(<BackupSection part="all" />);

    await act(async () => {
      await fireEvent.press(screen.getByTestId('backup-now-button'));
    });

    const saved = screen.getByTestId('backup-success-message');
    expect(saved).toHaveTextContent(
      'backup.recordSavedSharedFolder:{"destination":"Documents/Veloq"}'
    );
    expect(saved).not.toHaveTextContent(/backup\.recordSavedLocal/);
    expect(saved).not.toHaveTextContent(/backup\.recordSavedFolder:/);
  });

  it('names a picked folder as a folder once it has taken the zip', async () => {
    mockFolderName = 'Records';
    mockSharedFolder = false;
    (performBackup as jest.Mock).mockResolvedValueOnce({
      wroteZip: true,
      carriers: { folder: { status: 'written' } },
    });
    await render(<BackupSection part="all" />);

    await act(async () => {
      await fireEvent.press(screen.getByTestId('backup-now-button'));
    });

    const saved = screen.getByTestId('backup-success-message');
    expect(saved).toHaveTextContent('backup.recordSavedFolder:{"destination":"Records"}');
    expect(saved).not.toHaveTextContent(/backup\.recordSavedLocal/);
  });

  it('says the zip stayed in Veloq storage when no destination took it', async () => {
    mockFolderName = null;
    mockSharedFolder = false;
    (performBackup as jest.Mock).mockResolvedValueOnce({
      wroteZip: true,
      carriers: { folder: { status: 'skipped', reason: 'unavailable' } },
    });
    await render(<BackupSection part="all" />);

    await act(async () => {
      await fireEvent.press(screen.getByTestId('backup-now-button'));
    });

    expect(screen.getByTestId('backup-success-message')).toHaveTextContent(
      'backup.recordSavedLocal'
    );
  });

  it("says an earlier install's backups are in Documents/Veloq and opens Import backup", async () => {
    mockFolderBackups = [];
    await openHistory();

    expect(screen.getByTestId('backup-shared-folder-hint')).toHaveTextContent(
      /backup\.sharedFolderRestoreHint/
    );
    await act(async () => {
      await fireEvent.press(screen.getByTestId('backup-shared-folder-import'));
    });
    expect(mockImportBackup).toHaveBeenCalledTimes(1);
  });

  it('gives no shared folder hint for a picked folder', async () => {
    mockFolderName = 'Records';
    mockSharedFolder = false;
    await openHistory();

    expect(screen.queryByTestId('backup-shared-folder-hint')).toBeNull();
  });
});
