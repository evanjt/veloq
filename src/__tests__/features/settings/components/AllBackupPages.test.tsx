import React from 'react';
import { exportRecordBackupResult as mockExportRecordBackupResult } from '@/__tests__/__shared__/exportRecordBackupResult';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { AccessibilityInfo, Alert, Platform, StyleSheet } from 'react-native';
import * as Notice from '@/shared/ui/Notice';
import {
  SyncState,
  FfiSyncStep,
  FfiBackupScope,
  FfiSourceKind,
  FfiRecordAccount,
  sync,
} from 'veloqrs';
import {
  BackupDestinations,
  BackupDestinationsView,
} from '@/features/settings/components/backup/BackupDestinations';
import { BackupExport } from '@/features/settings/components/backup/BackupExport';
import {
  BackupRestore,
  BackupRestoreView,
} from '@/features/settings/components/backup/BackupRestore';
import {
  BackupSummary,
  BackupSummaryView,
} from '@/features/settings/components/backup/BackupSummary';
import { useBackupSectionState } from '@/features/settings/components/backup/useBackupSectionState';
import { BackupHistoryScreen } from '@/features/settings/components/BackupHistoryScreen';
import * as restorePackOffer from '@/features/settings/lib/backup/restorePackOffer';
import { layout } from '@/theme';
import { formatDateTime } from '@/shared/format/format';
import type { TFunction } from 'i18next';
import {
  performBackup,
  turnOnAutoBackup,
  type BackupRowDate,
} from '@/features/settings/lib/autobackup';
import { destinationNames } from '@/features/settings/lib/backup/destinationNames';
import {
  discardRecordImport,
  discardUnplacedRecords,
  restoreRecordBackup,
  resumeRecordImport,
} from '@/features/settings/lib/backup/backup';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { bumpWebdavConfig } from '@/__tests__/__shared__/webdavConfigVersion';
import { router } from 'expo-router';
import { inform, confirmAction } from '@/shared/ui/dialog';
import { jobPath } from '@/features/settings/components/BackgroundJobsActivityBar';

/**
 * Which page of the backup screen to render: the summary, or one page behind a
 * row. `all` renders every page together so one test can drive every control.
 */
type BackupPart = 'summary' | 'destinations' | 'export' | 'restore' | 'all';

/** Every page together, over one copy of the state the pages share. */
function BackupAll() {
  const { run, destinations, restore } = useBackupSectionState();
  return (
    <>
      <BackupSummaryView run={run} destinations={destinations} />
      <BackupDestinationsView destinations={destinations} />
      <BackupExport />
      <BackupRestoreView restore={restore} />
    </>
  );
}

function BackupSection({ part = 'summary' }: { part?: BackupPart } = {}) {
  switch (part) {
    case 'summary':
      return <BackupSummary />;
    case 'destinations':
      return <BackupDestinations />;
    case 'export':
      return <BackupExport />;
    case 'restore':
      return <BackupRestore />;
    case 'all':
      return <BackupAll />;
  }
}

jest.mock('@/features/settings/lib/autobackup/backends/googleDriveBackend', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/lib/autobackup/backends/googleDriveBackend',
    [
      () => ({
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
      }),
      () => jest.requireActual('@/features/settings/lib/autobackup/backends/googleDriveBackend'),
    ]
  )
);

jest.mock('@/features/settings/lib/autobackup/autoBackup', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/lib/autobackup/autoBackup',
    [
      () => ({
        onBackupCarrierSignedIn: (id: string) => mockCarrierSignedIn(id),
      }),
      () => jest.requireActual('@/features/settings/lib/autobackup/autoBackup'),
    ]
  )
);

// The overflow's popup draws its rows only once a timer has run; the rows are what is under test.
jest.mock('@/shared/ui/ContextMenu', () => {
  const { Pressable, View } = require('react-native');
  return {
    ...jest.requireActual('@/shared/ui/ContextMenu'),
    MenuPopup: ({
      entries,
      visible,
      children,
    }: {
      entries: { key: string; testID?: string; onPress: () => void }[];
      visible: boolean;
      children: React.ReactNode;
    }) => (
      <View>
        {children}
        {visible
          ? entries.map((entry) => (
              <Pressable key={entry.key} testID={entry.testID} onPress={entry.onPress} />
            ))
          : null}
      </View>
    ),
  };
});

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysWithValues());

jest.mock('veloqrs', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('veloqrs', [
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides({
        settings: {
          ...require('@/__tests__/__shared__/veloqrsStub').settings,
          getBackupScreenData: () => mockScreen(),
          getLibrarySources: () => mockSources,
          getWellnessSource: () => mockWellnessSource,
          setBackupScope: (scope: unknown, on: boolean) => mockSetScope(scope, on),
        },
      }),
    () =>
      require('@/__tests__/__shared__/veloqrsStub').withOverrides({
        settings: require('@/__tests__/__shared__/veloqrsStub').namespacesOver(() =>
          require('@/shared/native/engine').getEngine()
        ).settings,
      }),
    () => require('@/__tests__/__shared__/veloqrsStub').withOverrides(),
    () => {
      const stub = require('@/__tests__/__shared__/veloqrsStub');
      return stub.withOverrides({
        settings: { ...stub.settings, getBackupScreenData: () => mockStatus },
      });
    },
  ])
);

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app', [
    () => ({ useTheme: () => ({ isDark: mockIsDark }) }),
    () => ({ useTheme: () => ({ isDark: false }) }),
  ])
);

jest.mock('expo-router', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-router', [
    () => ({
      ...jest.requireActual('expo-router'),
      router: {
        push: (...a: unknown[]) => mockPush(...a),
        navigate: jest.fn(),
        back: jest.fn(),
        canGoBack: () => true,
      },
      useFocusEffect: (effect: () => void | (() => void)) => mockUseFocusEffect(effect),
      useIsFocused: () => true,
    }),
    () => ({
      ...jest.requireActual('expo-router'),
      useFocusEffect: (effect: () => void | (() => void)) =>
        require('react').useEffect(effect, [effect]),
      useIsFocused: () => true,
    }),
    () => {
      const router = {
        push: jest.fn(),
        replace: jest.fn(),
        back: jest.fn(),
        navigate: jest.fn(),
        dismiss: jest.fn(),
        dismissAll: jest.fn(),
        dismissTo: jest.fn(),
        setParams: jest.fn(),
        canGoBack: () => false,
      };
      function Stack() {
        return null;
      }
      Stack.Screen = function Screen() {
        return null;
      };
      return {
        ...jest.requireActual('expo-router'),
        router,
        useRouter: () => router,
        useLocalSearchParams: () => ({}),
        useGlobalSearchParams: () => ({}),
        usePathname: () => '/',
        useSegments: () => [],
        useFocusEffect: () => undefined,
        useIsFocused: () => true,
        Stack,
      };
    },
  ])
);

jest.mock('@/shared/app/explainer', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/explainer', [
    () => ({
      openExplainer: (...a: unknown[]) => mockOpenExplainer(...a),
    }),
    () => jest.requireActual('@/shared/app/explainer'),
  ])
);

jest.mock('@/shared/native/useSyncStatus', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/useSyncStatus', [
    () => ({
      useSyncStatus: () => mockSyncStatus,
      useSyncState: () => mockSyncStatus?.state ?? null,
    }),
    () => ({ useSyncStatus: () => null, useSyncState: () => null }),
  ])
);

jest.mock('@/shared/native/useActivityCount', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/native/useActivityCount', [
    () => ({ useActivityCount: () => 402 }),
    () => jest.requireActual('@/shared/native/useActivityCount'),
  ])
);

jest.mock('@/shared/native/useEngineSubscription', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/native/useEngineSubscription',
    [
      () => ({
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
      }),
      () => ({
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
      }),
      () => ({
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
      }),
    ]
  )
);

jest.mock('expo-file-system/legacy', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-file-system/legacy', [
    () => ({
      ...jest.requireActual('expo-file-system/legacy'),
      cacheDirectory: 'file:///cache/',
      getInfoAsync: jest.fn(async () => ({ exists: true, size: 4096 })),
      deleteAsync: jest.fn(async () => {}),
    }),
    () => jest.requireActual('expo-file-system/legacy'),
    () => ({
      ...jest.requireActual('expo-file-system/legacy'),
      documentDirectory: 'file:///docs/',
      cacheDirectory: 'file:///cache/',
      getInfoAsync: jest.fn(async () => ({ exists: false, isDirectory: false })),
      makeDirectoryAsync: jest.fn(async () => undefined),
      writeAsStringAsync: jest.fn(async () => undefined),
      readAsStringAsync: jest.fn(async () => ''),
      readDirectoryAsync: jest.fn(async () => []),
      deleteAsync: jest.fn(async () => undefined),
      copyAsync: jest.fn(async () => undefined),
      moveAsync: jest.fn(async () => undefined),
      downloadAsync: jest.fn(),
      uploadAsync: jest.fn(),
    }),
  ])
);

jest.mock('@/features/settings/lib/backup/backup', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/lib/backup/backup',
    [
      () => ({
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
      }),
      () => jest.requireActual('@/features/settings/lib/backup/backup'),
    ]
  )
);

jest.mock('@/features/settings/components/ExportPrivacyRow', () => ({
  ExportPrivacyRow: () => null,
  HomePrivacyRow: () => null,
}));

jest.mock('@/features/settings/components/NextcloudQrScanner', () => ({
  NextcloudQrScanner: () => null,
}));

jest.mock('@/features/settings/hooks/exportIndex', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/hooks/exportIndex',
    [
      () => ({
        useExportRecordBackup: () => mockExportRecordBackupResult(),
        useImportDatabaseBackup: () => ({
          importDatabaseBackup: () => mockImportBackup(),
          importing: mockImporting,
        }),
      }),
      () => jest.requireActual('@/features/settings/hooks/exportIndex'),
      () => ({
        useExportRecordBackup: () =>
          mockExportRecordBackupResult({ exportRecordBackup: mockExportRecordBackup }),
        useImportDatabaseBackup: () => ({ importDatabaseBackup: jest.fn(), importing: false }),
      }),
      () => ({
        useExportRecordBackup: () => mockExportRecordBackupResult(),
        useImportDatabaseBackup: () => ({ importDatabaseBackup: jest.fn(), importing: false }),
      }),
    ]
  )
);

jest.mock('@/features/settings/lib/autobackup', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/features/settings/lib/autobackup', [
    () => ({
      readRetirementHolds: () => [],
      backupRowDate: () => mockRowDate,
      destinationHoldsObjects: () => mockDestinationHoldsObjects(),
      isAutoBackupEnabled: () => mockAutoEnabled,
      isBackupPausedForRecoveryKey: () => false,
      subscribeBackupPausedForKey: () => () => {},
      isBackupRunning: () => mockRunningElsewhere,
      subscribeBackupRunning: (listener: (running: boolean) => void) => {
        mockRunningListeners.add(listener);
        return () => mockRunningListeners.delete(listener);
      },
      setAutoBackupEnabled: (value: boolean) => mockSetAutoEnabled(value),
      turnOnAutoBackup: jest.fn(async () => {
        mockSetAutoEnabled(true);
        return { wroteZip: true, carriers: {} };
      }),
      getLastBackupTimestamp: () => null,
      pruneStaleDestinationStamps: () => mockPruneStamps(),
      hasEarlierIcloudBackups: () => false,
      getUnplacedBackupRecords: async () => mockUnplaced(),
      getLastBackupFailure: () => null,
      getBackupFailures: () => mockFailures,
      objectFailureId: (id: string) => `${id}:objects`,
      pickBackupFolder: () => mockPickFolder(),
      getBackupFolderName: () => mockFolderName,
      forgetBackupFolder: () => {
        mockForgetFolder();
        mockFolderName = null;
      },
      isSharedBackupFolder: () => mockSharedFolder,
      isBackupFolderOnPhone: () => mockSharedFolder,
      stopBackupFolder: () => {
        mockStopFolder();
        mockFolderName = null;
        mockSharedFolder = false;
        mockFolderStopped = true;
      },
      startBackupFolder: () => {
        if (mockStartFolder() === false) return false;
        mockFolderStopped = false;
        mockFolderName = 'Documents/Veloq';
        mockSharedFolder = true;
        return true;
      },
      isDeviceCopyStopped: () => mockFolderStopped,
      folderBackend: {
        id: 'folder',
        name: 'Folder',
        isAvailable: async () => mockFolderName !== null,
        listBackups: async () => mockFolderBackups,
        download: (id: string, path: string) => mockDownload(id, path),
      },
      failureMessageKeyFor: (_slot: string, kind: string) =>
        kind === 'auth'
          ? 'backup.backupFailedAuth'
          : kind === 'icloud_unavailable'
            ? 'backup.backupFailedIcloud'
            : kind === 'device'
              ? 'backup.backupFailedDevice'
              : 'backup.backupFailedFolder',
      isIcloudSupported: () => mockIcloudSupported,
      isIcloudSwitchOn: () => true,
      setIcloudSwitch: jest.fn(),
      icloudBackend: {
        id: 'icloud',
        name: 'iCloud Drive',
        isAvailable: async () => true,
        listBackups: () => mockIcloudList(),
        download: (id: string, path: string) => mockDownload(id, path),
      },
      performBackup: jest.fn(async () => ({ wroteZip: true, carriers: {} })),
      getRidePackProgress: () => null,
      subscribeRidePackProgress: () => () => {},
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
        deleteBackup: (id: string) => mockDeleteBackup(id),
      },
      getWebdavConfig: () =>
        mockWebdavUrl ? { url: mockWebdavUrl, username: 'athlete', password: 'secret' } : null,
      useWebdavConfigState: () => {
        require('@/__tests__/__shared__/webdavConfigVersion').useWebdavConfigVersion();
        return {
          config: mockWebdavUrl
            ? { url: mockWebdavUrl, username: 'athlete', password: 'secret' }
            : null,
          unread: mockWebdavUnread,
        };
      },
      setWebdavConfig: jest.fn(),
      testWebdavConnection: jest.fn(),
      webdavUrlProblem: () => null,
    }),
    () => ({
      readRetirementHolds: () => [],
      backupRowDate: () => mockRowDate,
      destinationHoldsObjects: () => mockDestinationHoldsObjects(),
      isAutoBackupEnabled: () => false,
      isBackupPausedForRecoveryKey: () => false,
      subscribeBackupPausedForKey: () => () => {},
      isBackupRunning: () => mockRunningElsewhere,
      subscribeBackupRunning: (listener: (running: boolean) => void) => {
        mockRunningListeners.add(listener);
        return () => mockRunningListeners.delete(listener);
      },
      setAutoBackupEnabled: jest.fn(),
      getLastBackupTimestamp: () => null,
      pruneStaleDestinationStamps: jest.fn(),
      hasEarlierIcloudBackups: () => false,
      getUnplacedBackupRecords: async () => [],
      getBackupFailures: () => ({}),
      objectFailureId: (id: string) => `${id}:objects`,
      getBackupFolderName: () => null,
      pickBackupFolder: jest.fn(),
      forgetBackupFolder: jest.fn(),
      isSharedBackupFolder: () => false,
      isBackupFolderOnPhone: () => false,
      stopBackupFolder: jest.fn(),
      startBackupFolder: jest.fn(),
      isDeviceCopyStopped: () => false,
      folderBackend: { id: 'folder', name: 'Folder' },
      failureMessageKeyFor: () => 'backup.backupFailedMessage',
      performBackup: () => mockPerformBackup(),
      localBackend: { id: 'local', name: 'Local' },
      webdavBackend: { id: 'webdav', name: 'WebDAV' },
      getWebdavConfig: () => null,
      useWebdavConfigState:
        require('@/__tests__/__shared__/webdavConfigVersion').settledWebdavState(() => null),
      setWebdavConfig: jest.fn(),
      testWebdavConnection: jest.fn(),
      webdavUrlProblem: () => null,
      isIcloudSupported: () => false,
      isIcloudSwitchOn: () => true,
      setIcloudSwitch: jest.fn(),
      icloudBackend: { id: 'icloud', name: 'iCloud Drive' },
    }),
    () => ({
      readRetirementHolds: () => [],
      backupRowDate: () => mockRowDate,
      destinationHoldsObjects: () => mockDestinationHoldsObjects(),
      isAutoBackupEnabled: () => mockAutoBackupOn(),
      isBackupPausedForRecoveryKey: () => mockPausedForKey(),
      subscribeBackupPausedForKey: () => () => {},
      isBackupRunning: () => mockRunningElsewhere,
      subscribeBackupRunning: (listener: (running: boolean) => void) => {
        mockRunningListeners.add(listener);
        return () => mockRunningListeners.delete(listener);
      },
      setAutoBackupEnabled: jest.fn(),
      getLastBackupTimestamp: () => null,
      pruneStaleDestinationStamps: jest.fn(),
      hasEarlierIcloudBackups: () => false,
      getUnplacedBackupRecords: async () => [],
      getBackupFailures: () => ({}),
      objectFailureId: (id: string) => `${id}:objects`,
      getBackupFolderName: () => null,
      pickBackupFolder: jest.fn(),
      forgetBackupFolder: jest.fn(),
      isSharedBackupFolder: () => false,
      isBackupFolderOnPhone: () => false,
      stopBackupFolder: jest.fn(),
      startBackupFolder: jest.fn(),
      isDeviceCopyStopped: () => false,
      folderBackend: { id: 'folder', name: 'Folder' },
      failureMessageKeyFor: () => 'backup.backupFailedMessage',
      performBackup: jest.fn(),
      localBackend: { id: 'local', name: 'Local' },
      webdavBackend: { id: 'webdav', name: 'WebDAV' },
      getWebdavConfig: () => null,
      useWebdavConfigState:
        require('@/__tests__/__shared__/webdavConfigVersion').settledWebdavState(() => null),
      setWebdavConfig: jest.fn(),
      testWebdavConnection: jest.fn(),
      webdavUrlProblem: () => null,
      isIcloudSupported: () => false,
      isIcloudSwitchOn: () => true,
      setIcloudSwitch: jest.fn(),
      icloudBackend: { id: 'icloud', name: 'iCloud Drive' },
    }),
    () => ({
      readRetirementHolds: () => [],
      backupRowDate: () => mockRowDate,
      destinationHoldsObjects: () => mockDestinationHoldsObjects(),
      isAutoBackupEnabled: () => false,
      isBackupPausedForRecoveryKey: () => false,
      subscribeBackupPausedForKey: () => () => {},
      isBackupRunning: () => mockRunningElsewhere,
      subscribeBackupRunning: (listener: (running: boolean) => void) => {
        mockRunningListeners.add(listener);
        return () => mockRunningListeners.delete(listener);
      },
      setAutoBackupEnabled: jest.fn(),
      turnOnAutoBackup: jest.fn(),
      pruneStaleDestinationStamps: jest.fn(),
      hasEarlierIcloudBackups: () => false,
      getUnplacedBackupRecords: async () => [],
      getBackupFailures: () => ({}),
      objectFailureId: (id: string) => `${id}:objects`,
      getBackupFolderName: () => null,
      pickBackupFolder: jest.fn(),
      forgetBackupFolder: jest.fn(),
      isSharedBackupFolder: () => false,
      stopBackupFolder: jest.fn(),
      startBackupFolder: jest.fn(),
      isDeviceCopyStopped: () => false,
      failureMessageKeyFor: () => 'backup.backupFailedMessage',
      performBackup: jest.fn(),
      getWebdavConfig: () => null,
      useWebdavConfigState:
        require('@/__tests__/__shared__/webdavConfigVersion').settledWebdavState(() => null),
      isIcloudSupported: () => false,
      isIcloudSwitchOn: () => true,
      setIcloudSwitch: jest.fn(),
    }),
  ])
);

jest.mock('@/shared/native/engine', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/native/engine',
    [
      () => jest.requireActual('@/shared/native/engine'),
      () => ({
        isEngineReady: () => true,
        getEngine: () => ({
          getUnplacedBackupRecords: async () => [],
          getBackupScreenData: () => ({}),
          getRunningBackupRun: () => mockRecordRun,
          cancelRun: (run: number) => mockCancelRun(run),
          getWellnessSource: () => undefined,
          getLibrarySources: () => undefined,
          // The page's catch-up control reads the jobs list, which listens on the engine's channels.
          subscribe: () => () => {},
        }),
        getRouteDbPath: () => '/data/veloq.db',
        getNativeModule: () => ({}),
      }),
    ],
    1
  )
);

jest.mock('@/shared/native/shareFile', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/native/shareFile',
    [
      () => jest.requireActual('@/shared/native/shareFile'),
      () => ({
        shareExistingFile: jest.fn(),
      }),
    ],
    1
  )
);

jest.mock('@/shared/app/sheetRequest', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/app/sheetRequest',
    [
      () => jest.requireActual('@/shared/app/sheetRequest'),
      () => ({ useSheetOpener: () => mockOpenSheet }),
    ],
    1
  )
);

jest.mock('@/shared/ui/dialog', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/ui/dialog',
    [
      () => jest.requireActual('@/shared/ui/dialog'),
      () => ({
        inform: jest.fn(),
        confirmAction: jest.fn(),
      }),
      () => ({ inform: jest.fn(), confirmAction: jest.fn() }),
    ],
    1
  )
);

jest.mock('@/features/settings/lib/backup/backupKey', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/features/settings/lib/backup/backupKey',
    [
      () => jest.requireActual('@/features/settings/lib/backup/backupKey'),
      () => ({
        backupKey: {
          recoverySetupDue: async () => true,
          recoveryStatus: () => mockRecoveryStatus(),
          showRecoveryKey: () => mockShowRecoveryKey(),
          changeRecoveryKey: () => mockChangeRecoveryKey(),
          onRecoveryStatusChanged: () => () => {},
        },
      }),
      () => ({
        backupKey: {
          recoveryStatus: () => mockRecoveryStatus(),
          onRecoveryStatusChanged: () => () => {},
        },
      }),
    ],
    1
  )
);

const mockUnplaced = jest.fn((): { kind: string; name: string | null; reason: string }[] => [
  { kind: 'section_pins', name: 'Alpine climb', reason: 'activity_unavailable' },
  { kind: 'legacy_section_name', name: 'River bend', reason: 'ground_not_detected' },
]);

const mockScreen = jest.fn((): Record<string, unknown> => ({
  notRestored: 0,
  namesNotRestored: 0,
  destinations: Object.entries(mockDestinationStamps).map(([id, lastAt]) => ({
    id,
    lastAt,
    behind: false,
  })),
}));

const mockPruneStamps = jest.fn();

const mockSetScope = jest.fn();
let mockSources: unknown[] | undefined;
let mockWellnessSource:
  { available: boolean; kind?: string; selfReport: boolean; fitnessHeld: boolean } | undefined;

const mockDownload = jest.fn(async (_id: string, _path: string) => {});
const mockDeleteBackup = jest.fn(async (_id: string) => {});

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

/** Whether a folder, a server or a Google Drive account is set up: the destinations that hold objects. */
const mockDestinationHoldsObjects = async () =>
  mockWebdavUrl !== null || mockFolderName !== null || mockDriveAccount !== null;
let mockWebdavUnread = false;

let mockFolderName: string | null = null;

let mockSharedFolder = false;

/** What the settings row reads for the last backup: `phoneOnly` when no place off the phone is set up. */
let mockRowDate: BackupRowDate = { kind: 'never' };

const mockStopFolder = jest.fn();

const mockStartFolder = jest.fn();

let mockFolderStopped = false;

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

const mockIcloudList = jest.fn(async (): Promise<unknown[]> => ICLOUD_BACKUPS);

const ICLOUD_BACKUPS = [
  {
    id: 'veloq-2026-10-03T06-00-00-000Z.zip',
    timestamp: '2026-10-03T06:00:00.000Z',
    sizeBytes: 2048,
    appVersion: '',
  },
];

// A focus effect runs on mount, and again each time a test fires focus, as a screen does when the
// screen above it is popped.
const mockFocusEffects = new Set<() => void | (() => void)>();
// The `mock` prefix lets a `jest.mock` factory reach it, so the hook is called through an alias.
const mockEffect = React.useEffect;
function mockUseFocusEffect(effect: () => void | (() => void)) {
  mockEffect(() => {
    mockFocusEffects.add(effect);
    const cleanup = effect();
    return () => {
      mockFocusEffects.delete(effect);
      if (typeof cleanup === 'function') cleanup();
    };
  }, [effect]);
}
function fireFocus() {
  act(() => {
    for (const effect of [...mockFocusEffects]) effect();
  });
}

let mockIsDark = false;

const mockOpenExplainer = jest.fn();

const mockPush = jest.fn();

let mockSyncStatus: Record<string, unknown> | null = null;

const mockCheckRecordBackup = jest.fn(async (_uri: string) => ({
  writtenAt: '2026-09-30T10:00:00.000Z',
  account: FfiRecordAccount.Matched,
  accountKinds: [FfiSourceKind.Intervals],
  names: 1,
  settings: 4,
  decisions: 2,
}));

const PAUSED = { kind: 'import', name: null, reason: 'import_paused' };

async function openHistory() {
  await render(<BackupHistoryScreen />);
  for (let turn = 0; turn < 5; turn++) {
    await act(async () => {});
  }
}

function restorePointRowIds(): string[] {
  return screen
    .queryAllByTestId(/^backup-entry-/)
    .map((node) => String(node.props.testID))
    .filter((id) => !/-(icon|title|kind|spinner|delete)$/.test(id));
}

function acceptReplacement(alert: jest.SpyInstance) {
  alert.mockImplementation((_title, _message, buttons) => {
    (buttons as AlertButtons | undefined)?.find((b) => b.style === 'destructive')?.onPress?.();
  });
}

type AlertButtons = { text?: string; style?: string; onPress?: () => void }[];

function discardButtons(alert: jest.SpyInstance): AlertButtons {
  const call = alert.mock.calls.find(([title]) => title === 'backup.discardImportTitle');
  expect(call).toBeDefined();
  return call![2] as AlertButtons;
}

function discardWaitingButtons(alert: jest.SpyInstance): AlertButtons {
  const call = alert.mock.calls.find(([title]) => title === 'backup.discardWaitingTitle');
  expect(call).toBeDefined();
  return call![2] as AlertButtons;
}

const mockPerformBackup = jest.fn();

// A run another trigger started, as the auto-backup publishes it.
let mockRunningElsewhere = false;
const mockRunningListeners = new Set<(running: boolean) => void>();
function mockPublishRunning(running: boolean) {
  mockRunningElsewhere = running;
  for (const listener of mockRunningListeners) listener(running);
}

const mockCancelRun = jest.fn();

let mockRecordRun: number | undefined;

const cancelled = () => Object.assign(new Error('Cancelled'), { tag: 'Cancelled' });

const mockExportRecordBackup = jest.fn();

const mockAutoBackupOn = jest.fn(() => false);

const mockPausedForKey = jest.fn(() => false);

const mockOpenSheet = jest.fn();

const mockRecoveryStatus = jest.fn(
  async () =>
    ({ saved: true, savedOn: '2026-12-01' }) as {
      saved: boolean;
      savedOn?: string;
      madeOn?: string;
    }
);

const mockShowRecoveryKey = jest.fn();

const mockChangeRecoveryKey = jest.fn();

async function renderScreen() {
  await render(<BackupSection part="all" />);
  await act(async () => {});
}

const mockStatus = {
  notRestored: 0,
  namesNotRestored: 0,
  lastBackupAt: Date.UTC(2026, 11, 1, 12),
  destinations: [
    { id: 'device', lastAt: Date.UTC(2026, 11, 1, 12), ridesBackedUp: 0, behind: false },
  ],
  sealed: true,
  ridesTotal: 12,
  ridesBackedUp: 12,
  monthsPending: 0,
  monthsTotal: 10,
  resealing: false,
  wellnessWrittenAt: null,
  wellnessHeld: false,
  wellnessUnprotected: [],
  scopes: [FfiBackupScope.Metadata, FfiBackupScope.Activity],
};

afterAll(settleVariants);

/** Opens a destination row's overflow and presses one of its actions. */
async function pressOverflowAction(carrier: string, testID: string) {
  await act(async () => {
    await fireEvent.press(screen.getByTestId(`backup-destination-more-${carrier}`));
  });
  await act(async () => {
    await fireEvent.press(await screen.findByTestId(testID));
  });
}

describe('BackupSection', () => {
  beforeAll(() => {
    useVariant('@/features/settings/lib/autobackup/backends/googleDriveBackend', 0);
    useVariant('@/features/settings/lib/autobackup/autoBackup', 0);
    useVariant('veloqrs', 0);
    useVariant('@/shared/app', 0);
    useVariant('expo-router', 0);
    useVariant('@/shared/app/explainer', 0);
    useVariant('@/shared/native/useSyncStatus', 0);
    useVariant('@/shared/native/useActivityCount', 0);
    useVariant('@/shared/native/useEngineSubscription', 0);
    useVariant('expo-file-system/legacy', 0);
    useVariant('@/features/settings/lib/backup/backup', 0);
    useVariant('@/features/settings/hooks/exportIndex', 0);
    useVariant('@/features/settings/lib/autobackup', 0);
    useVariant('@/shared/native/engine', 1);
    useVariant('@/shared/native/shareFile', 1);
    useVariant('@/shared/app/sheetRequest', 0);
    useVariant('@/shared/ui/dialog', 0);
    useVariant('@/features/settings/lib/backup/backupKey', 2);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  describe('BackupSection', () => {
    beforeAll(() => {
      useVariant('@/features/settings/lib/autobackup/backends/googleDriveBackend', 0);
      useVariant('@/features/settings/lib/autobackup/autoBackup', 0);
      useVariant('veloqrs', 0);
      useVariant('@/shared/app', 0);
      useVariant('expo-router', 0);
      useVariant('@/shared/app/explainer', 0);
      useVariant('@/shared/native/useSyncStatus', 0);
      useVariant('@/shared/native/useEngineSubscription', 0);
      useVariant('expo-file-system/legacy', 0);
      useVariant('@/features/settings/lib/backup/backup', 0);
      useVariant('@/features/settings/hooks/exportIndex', 0);
      useVariant('@/features/settings/lib/autobackup', 0);
      useVariant('@/shared/native/engine', 0);
      useVariant('@/shared/native/shareFile', 0);
    });

    beforeEach(() => {
      jest.spyOn(Notice, 'showNotice');
      mockPush.mockClear();
      mockIcloudSupported = false;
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
      mockWebdavUnread = false;
      mockFolderName = null;
      mockSharedFolder = false;
      mockRowDate = { kind: 'never' };
      mockStopFolder.mockClear();
      mockStartFolder.mockClear();
      mockFolderStopped = false;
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
      mockSources = undefined;
      mockWellnessSource = undefined;
      mockScreen.mockImplementation(() => ({
        notRestored: 0,
        namesNotRestored: 0,
        destinations: Object.entries(mockDestinationStamps).map(([id, lastAt]) => ({
          id,
          lastAt,
          behind: false,
        })),
      }));
      mockUnplaced.mockReturnValue([
        { kind: 'section_pins', name: 'Alpine climb', reason: 'activity_unavailable' },
        { kind: 'legacy_section_name', name: 'River bend', reason: 'ground_not_detected' },
        { kind: 'sections', name: 'Old quarry', reason: 'activity_pending' },
      ]);
      mockDownload.mockClear();
      mockDeleteBackup.mockClear();
      mockImportBackup.mockClear();
      mockListBackups.mockClear();
      (performBackup as jest.Mock).mockReset();
      (performBackup as jest.Mock).mockResolvedValue({ wroteZip: true, carriers: {} });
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

    describe('catch-up section', () => {
      const catchUp = {
        total: 400,
        owed: 100,
        losslessPercent: 75,
        bytes: 12_000_000,
        perDay: 100,
        daysLeft: 3,
        canGoFaster: true,
      };

      it('shows what is stored in full and what is still owed, and no section when nothing is', async () => {
        mockScreen.mockReturnValue({ notRestored: 0, namesNotRestored: 0, destinations: [] });
        await render(<BackupSection part="all" />);
        expect(screen.queryByTestId('backup-catch-up-stored')).toBeNull();
        screen.unmount();

        mockScreen.mockReturnValue({
          notRestored: 0,
          namesNotRestored: 0,
          destinations: [],
          catchUp,
        });
        await render(<BackupSection part="all" />);

        expect(screen.getByTestId('backup-catch-up-stored')).toHaveTextContent(
          'backup.catchUpStored:{"percent":"75%"}'
        );
        expect(screen.getByTestId('backup-catch-up-owed')).toHaveTextContent(
          'backup.catchUpOwed:{"count":100,"size":"12.0 MB"}'
        );
        expect(screen.getByTestId('backup-catch-up-days')).toHaveTextContent(
          'backup.catchUpDays:{"count":3}'
        );
        expect(screen.getByTestId('backup-catch-up-purpose')).toHaveTextContent(
          'backgroundJobs.page.purpose.originalFiles'
        );
      });

      it('opening the backup summary makes one backup screen read', async () => {
        await render(<BackupSection part="summary" />);

        expect(mockScreen).toHaveBeenCalledTimes(1);
      });

      it('links to the pages of the two jobs that fetch what is owed', async () => {
        mockScreen.mockReturnValue({
          notRestored: 0,
          namesNotRestored: 0,
          destinations: [],
          catchUp,
        });
        await render(<BackupSection part="all" />);

        void fireEvent.press(screen.getByTestId('backup-catch-up-job-rederive'));
        expect(mockPush).toHaveBeenLastCalledWith(jobPath('rederive'));
        void fireEvent.press(screen.getByTestId('backup-catch-up-job-originalFiles'));
        expect(mockPush).toHaveBeenLastCalledWith(jobPath('originalFiles'));
      });

      it('asks the engine for the faster pace and reads the figures again', async () => {
        mockScreen.mockReturnValue({
          notRestored: 0,
          namesNotRestored: 0,
          destinations: [],
          catchUp,
        });
        await render(<BackupSection part="all" />);
        mockScreen.mockReturnValue({
          notRestored: 0,
          namesNotRestored: 0,
          destinations: [],
          catchUp: { ...catchUp, perDay: 800, daysLeft: undefined, canGoFaster: false },
        });

        await act(async () => {
          await fireEvent.press(screen.getByTestId('backup-catch-up-faster'));
        });

        expect(sync.setCatchUpFaster).toHaveBeenCalledWith(true);
        expect(screen.queryByTestId('backup-catch-up-faster')).toBeNull();
        expect(screen.getByTestId('backup-catch-up-days')).toHaveTextContent('backup.catchUpToday');
      });
    });

    it('reports the archive destination and an import path after Back Up Now', async () => {
      await render(<BackupSection part="all" />);

      await act(async () => {
        await fireEvent.press(screen.getByTestId('backup-now-button'));
      });

      expect(screen.getByTestId('backup-success-message')).toHaveTextContent(
        'backup.recordSavedLocal'
      );
      expect(screen.getByTestId('backup-import-button')).toBeTruthy();
      expect(screen.getByTestId('backup-export-button')).toBeTruthy();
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
      (resumeRecordImport as jest.Mock).mockRejectedValueOnce(
        new Error('database or disk is full')
      );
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

    /** The restore point rows on screen, in the order they are drawn, without their parts. */

    /** The buttons of the one confirmation Discard raised. */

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

    it('insets the history card from the screen edges', async () => {
      await openHistory();
      const root = screen.toJSON() as unknown as { props: { style: object } };
      expect(StyleSheet.flatten(root.props.style as never).marginHorizontal).toBe(
        layout.screenPadding
      );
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
      expect(restoreRecordBackup).toHaveBeenCalledWith(mockDownload.mock.calls[0][1], {
        newest: true,
        writtenAt: '2026-09-30T10:00:00.000Z',
      });
    });

    it('offers the rides the carrier holds beside a record restored from history', async () => {
      mockWebdavUrl = 'https://dav.example.org/remote.php/dav/files/athlete';
      const offer = jest.spyOn(restorePackOffer, 'offerRestoredPacks').mockResolvedValue({
        seal: {} as never,
        offer: { rides: 3, bytes: 4096, packs: [], activity: undefined } as never,
      });
      acceptReplacement(jest.spyOn(Alert, 'alert').mockImplementation(() => {}));
      await openHistory();
      expect(screen.queryByTestId('pack-restore-card')).toBeNull();

      await act(async () => {
        await fireEvent.press(screen.getByTestId('backup-entry-webdav-veloq-2026-09-30.zip'));
      });

      expect(offer).toHaveBeenCalledWith(
        expect.objectContaining({ entryId: 'veloq-2026-09-30.zip' })
      );
      expect(screen.getByTestId('pack-restore-card')).toBeTruthy();
      // The mocked `t` prints the values it was given, filled here into the shipped sentence.
      const [, values] = /^backup\.packOfferBody:(.*)$/.exec(
        String(screen.getByTestId('pack-restore-offer').props.children)
      )!;
      const sentence = require('@/i18n/locales/en-GB.json').backup.packOfferBody.replace(
        /\{\{(\w+)\}\}/g,
        (placeholder: string, name: string) => JSON.parse(values)[name] ?? placeholder
      );
      expect(sentence).toContain('Activities: 3 (');
      expect(sentence).not.toContain('{{');
      offer.mockRestore();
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

    describe("a database snapshot not shown to be this library's", () => {
      const snapshot = {
        id: 'older.veloqdb',
        timestamp: '2026-09-30T10:00:00.000Z',
        sizeBytes: 4096,
        appVersion: '0.3.0',
      };
      const openWith = async (entries: (typeof snapshot & { athleteId?: string })[]) => {
        mockWebdavUrl = 'https://dav.example.org/remote.php/dav/files/athlete';
        mockListBackups.mockResolvedValueOnce(entries);
        await openHistory();
      };

      const pressDelete = async () => {
        await act(async () => {
          await fireEvent.press(screen.getByTestId('backup-entry-webdav-older.veloqdb-delete'));
        });
      };

      it('offers a delete action that deletes it through its carrier once confirmed', async () => {
        const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
        await openWith([snapshot]);
        await pressDelete();
        expect(mockDeleteBackup).not.toHaveBeenCalled();
        const buttons = alert.mock.calls.at(-1)?.[2] as AlertButtons;
        await act(async () => {
          buttons.find((b) => b.style === 'destructive')?.onPress?.();
        });
        expect(mockDeleteBackup).toHaveBeenCalledWith('older.veloqdb');
      });

      it('deletes nothing when the confirm is cancelled', async () => {
        const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
        await openWith([snapshot]);
        await pressDelete();
        const buttons = alert.mock.calls.at(-1)?.[2] as AlertButtons;
        buttons.find((b) => b.style === 'cancel')?.onPress?.();
        expect(mockDeleteBackup).not.toHaveBeenCalled();
      });

      it('offers a delete action on a record zip and none on a sealed copy', async () => {
        await openWith([
          { ...snapshot, id: 'veloq-2026-09-30.zip' },
          { ...snapshot, id: 'veloq-2026-09-30.sealed' },
        ]);
        expect(screen.getByTestId('backup-entry-webdav-veloq-2026-09-30.zip-delete')).toBeTruthy();
        expect(
          screen.queryByTestId('backup-entry-webdav-veloq-2026-09-30.sealed-delete')
        ).toBeNull();
      });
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

    it.each([
      ['older.veloqdb', true],
      ['veloq-2026-09-30.zip', false],
    ])('says in the question whether %s is a database copy', async (id, databaseCopy) => {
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

      const message = alert.mock.calls[0][1] as string;
      if (databaseCopy) {
        expect(message).toContain('backup.checkedDatabaseCopy');
      } else {
        expect(message).not.toContain('backup.checkedDatabaseCopy');
      }
    });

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
    });

    describe('the history screen', () => {
      vaultIt(
        'lists the WebDAV server once a late read of its config lands while the history is open',
        async () => {
          mockWebdavUnread = true;
          await openHistory();
          expect(screen.queryByTestId('backup-group-webdav')).toBeNull();

          await act(async () => {
            mockWebdavUrl = 'https://dav.example.org/remote.php/dav/files/athlete';
            mockWebdavUnread = false;
            bumpWebdavConfig();
          });
          for (let turn = 0; turn < 5; turn++) {
            await act(async () => {});
          }

          expect(screen.getByTestId('backup-group-webdav')).toBeTruthy();
        }
      );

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

      vaultIt(
        'shows WebDAV as pending, with no Set up action, until the stored server is read',
        async () => {
          mockWebdavUnread = true;

          await render(<BackupSection part="destinations" />);

          expect(screen.getByTestId('backup-webdav-status')).toHaveTextContent(
            /^backupDestinations\.webdavChecking/
          );
          expect(screen.queryByTestId('backup-webdav-setup')).toBeNull();
        }
      );

      it('shows WebDAV as set up once a late read of the server lands, without a remount', async () => {
        mockWebdavUnread = true;
        await render(<BackupSection part="destinations" />);

        await act(async () => {
          mockWebdavUrl = 'https://dav.example.org/remote.php/dav/files/athlete';
          mockWebdavUnread = false;
          bumpWebdavConfig();
        });

        expect(screen.queryByTestId('backup-webdav-status')).toBeNull();
        expect(screen.getByTestId('backup-webdav-setup')).toHaveTextContent(
          'backupDestinations.webdavEdit'
        );
      });

      it('shows WebDAV as one row with no fields, a status line and a Set up action', async () => {
        await render(<BackupSection part="destinations" />);

        expect(screen.queryByTestId('backup-webdav-url')).toBeNull();
        expect(screen.queryByText('webdav-form')).toBeNull();
        expect(screen.getByTestId('backup-webdav-status')).toHaveTextContent(
          'backupDestinations.webdavNotSetUp'
        );
        expect(screen.getByTestId('backup-webdav-setup')).toHaveTextContent(
          'backupDestinations.webdavSetUp'
        );
      });

      describe('the WebDAV sheet', () => {
        beforeAll(() => {
          useVariant('@/shared/app/sheetRequest', 1);
        });
        afterAll(() => {
          useVariant('@/shared/app/sheetRequest', 0);
        });

        it('opens the WebDAV sheet from the action and reads the stored server when it closes', async () => {
          mockOpenSheet.mockReset().mockImplementation(async () => {
            mockWebdavUrl = 'https://dav.example.org/remote.php/dav/files/athlete';
            bumpWebdavConfig();
            return { kind: 'selected', value: undefined };
          });
          await render(<BackupSection part="destinations" />);

          await act(async () => {
            await fireEvent.press(screen.getByTestId('backup-webdav-setup'));
          });

          expect(mockOpenSheet).toHaveBeenCalledWith('sheets/webdav', null);
          expect(screen.getByTestId('backup-webdav-setup')).toHaveTextContent(
            'backupDestinations.webdavEdit'
          );
          expect(screen.getByTestId('backup-carrier-last-webdav')).toBeTruthy();
        });

        it('reads the stored server again when the sheet is dismissed after removing it', async () => {
          mockWebdavUrl = 'https://dav.example.org/remote.php/dav/files/athlete';
          mockOpenSheet.mockReset().mockImplementation(async () => {
            mockWebdavUrl = null;
            bumpWebdavConfig();
            return { kind: 'cancelled' };
          });
          await render(<BackupSection part="destinations" />);
          expect(screen.getByTestId('backup-webdav-setup')).toHaveTextContent(
            'backupDestinations.webdavEdit'
          );

          await act(async () => {
            await fireEvent.press(screen.getByTestId('backup-webdav-setup'));
          });

          expect(screen.getByTestId('backup-webdav-setup')).toHaveTextContent(
            'backupDestinations.webdavSetUp'
          );
          expect(screen.queryByTestId('backup-carrier-last-webdav')).toBeNull();
        });
      });

      it('names this device first among the destinations', async () => {
        mockFolderName = 'Records';
        await render(<BackupSection part="all" />);

        expect(screen.getByTestId('backup-destinations-row')).toHaveTextContent(
          /backupDestinations\.deviceTitle, backupDestinations\.folder/
        );
      });

      it('names the automatic backup switch', async () => {
        await render(<BackupSection part="all" />);

        expect(screen.getByRole('switch', { name: 'backup.autoBackup' })).toBeTruthy();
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

        await pressOverflowAction('folder', 'backup-folder-remove');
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

    describe('the status line names each destination by its own date', () => {
      const DAY = 24 * 60 * 60 * 1000;
      const dayOf = (at: number) =>
        new Intl.DateTimeFormat('en-GB', {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
        }).format(new Date(at));

      /** The text as a substring, since toHaveTextContent matches a string whole. */
      const containing = (text: string) => new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));

      it('dates the line by the newest copy and gives a place behind its own date', async () => {
        const now = Date.now();
        const behindSince = now - 60 * DAY;
        mockFolderName = 'Records';
        mockWebdavUrl = 'https://dav.example.org/remote.php/dav/files/athlete';
        mockScreen.mockImplementation(() => ({
          ...mockStatus,
          lastBackupAt: now,
          destinations: [
            { id: 'folder', lastAt: now, ridesBackedUp: 0, behind: false },
            { id: 'webdav', lastAt: behindSince, ridesBackedUp: 0, behind: true },
          ],
        }));
        await render(<BackupSection part="summary" />);

        const line = screen.getByTestId('backup-last-run-text');
        expect(line).toHaveTextContent(containing(`backup.statusBackedUp:{"date":"${dayOf(now)}"`));
        expect(line).not.toHaveTextContent(containing(dayOf(behindSince)));
        expect(screen.getByTestId('backup-last-run-text-behind-webdav')).toHaveTextContent(
          containing(`backup.statusBehind:{"destination":`)
        );
        expect(screen.getByTestId('backup-last-run-text-behind-webdav')).toHaveTextContent(
          containing(`"date":"${dayOf(behindSince)}"`)
        );
      });

      it('says nothing about a place a night behind', async () => {
        const now = Date.now();
        mockFolderName = 'Records';
        mockWebdavUrl = 'https://dav.example.org/remote.php/dav/files/athlete';
        mockScreen.mockImplementation(() => ({
          ...mockStatus,
          lastBackupAt: now,
          destinations: [
            { id: 'folder', lastAt: now, ridesBackedUp: 0, behind: false },
            { id: 'webdav', lastAt: now - DAY, ridesBackedUp: 0, behind: false },
          ],
        }));
        await render(<BackupSection part="summary" />);

        expect(screen.queryByTestId('backup-last-run-text-behind-webdav')).toBeNull();
      });

      it('follows the engine flag, not its own reading of the dates', async () => {
        const now = Date.now();
        mockFolderName = 'Records';
        mockWebdavUrl = 'https://dav.example.org/remote.php/dav/files/athlete';
        mockScreen.mockImplementation(() => ({
          ...mockStatus,
          lastBackupAt: now,
          destinations: [
            { id: 'folder', lastAt: now, ridesBackedUp: 0, behind: false },
            { id: 'webdav', lastAt: now - 4 * DAY, ridesBackedUp: 0, behind: false },
          ],
        }));
        await render(<BackupSection part="summary" />);
        expect(screen.queryByTestId('backup-last-run-text-behind-webdav')).toBeNull();
        screen.unmount();

        mockScreen.mockImplementation(() => ({
          ...mockStatus,
          lastBackupAt: now,
          destinations: [
            { id: 'folder', lastAt: now, ridesBackedUp: 0, behind: false },
            { id: 'webdav', lastAt: now - DAY, ridesBackedUp: 0, behind: true },
          ],
        }));
        await render(<BackupSection part="summary" />);
        expect(screen.getByTestId('backup-last-run-text-behind-webdav')).toBeTruthy();
      });
    });

    describe('the wellness days no source gives back', () => {
      it('names each source by the one table that names every kind, never files for an account', async () => {
        mockFolderName = 'Records';
        mockScreen.mockImplementation(() => ({
          ...mockStatus,
          wellnessUnprotected: [
            { source: 'intervals', days: 4, oldestDate: '2025-01-02' },
            { source: 'garmin', days: 2, oldestDate: '2025-02-03' },
            { source: 'files', days: 1, oldestDate: '2025-03-04' },
          ],
        }));
        await render(<BackupSection part="summary" />);

        const line = screen.getByTestId('backup-last-run-text-wellness');
        expect(line).toHaveTextContent(
          /sources\.kind\.intervals, sources\.kind\.garmin, sources\.kind\.files/
        );
        expect(line).not.toHaveTextContent('backup.wellnessSourceFiles');
      });
    });

    describe('the months still to send', () => {
      const showStatus = (extra: Record<string, unknown>) =>
        mockScreen.mockImplementation(() => ({ ...mockStatus, ...extra }));

      // Months are sent to a destination, so each case has a folder set up to send them.
      beforeEach(() => {
        mockFolderName = 'Records';
      });

      it('reads a key change as months encrypted again, counting those every destination holds', async () => {
        showStatus({ monthsTotal: 60, monthsPending: 48, resealing: true });
        await render(<BackupSection part="summary" />);
        await act(async () => {});

        expect(screen.getByTestId('backup-last-run-text-months-label')).toHaveTextContent(
          'backup.statusResealing'
        );
        expect(screen.getByTestId('backup-last-run-text-months-counts')).toHaveTextContent(
          'backup.statusMonthsSent:{"done":12,"total":60}'
        );
      });

      it('names months owed with no key change plainly, while no run is going', async () => {
        showStatus({ monthsTotal: 24, monthsPending: 3, resealing: false });
        await render(<BackupSection part="summary" />);
        await act(async () => {});

        expect(screen.getByTestId('backup-last-run-text-months-label')).toHaveTextContent(
          'backup.statusMonthsOwed'
        );
        expect(screen.getByTestId('backup-last-run-text-months-counts')).toHaveTextContent(
          'backup.statusMonthsSent:{"done":21,"total":24}'
        );
      });

      it('names a full destination with the months it was not sent, and a press tries again', async () => {
        mockWebdavUrl = 'https://dav.example.org/remote.php/dav/files/athlete';
        mockFailures = { 'webdav:objects': { kind: 'quota', status: 507, at: Date.now() } };
        showStatus({ monthsTotal: 24, monthsPending: 3, resealing: false });
        await render(<BackupSection part="summary" />);
        await act(async () => {});

        expect(screen.getByTestId('backup-last-run-text-full-webdav')).toHaveTextContent(
          /backup\.statusDestinationFull:\{"destination":.*"done":21,"total":24\}/
        );
        expect(screen.getByTestId('backup-last-run-text-full-webdav-retry')).toBeTruthy();
      });

      it('hides Try again while the run it started is going, so a second press cannot cancel it', async () => {
        mockWebdavUrl = 'https://dav.example.org/remote.php/dav/files/athlete';
        mockFailures = { 'webdav:objects': { kind: 'quota', status: 507, at: Date.now() } };
        showStatus({ monthsTotal: 24, monthsPending: 3, resealing: false });
        (performBackup as jest.Mock).mockImplementationOnce(() => new Promise(() => {}));
        await render(<BackupSection part="summary" />);
        await act(async () => {});

        void fireEvent.press(screen.getByTestId('backup-last-run-text-full-webdav-retry'));
        await act(async () => {});

        expect(screen.queryByTestId('backup-last-run-text-full-webdav-retry')).toBeNull();
        expect(performBackup).toHaveBeenCalledTimes(1);
      });

      it('names no full destination for a failure that passes on its own', async () => {
        mockWebdavUrl = 'https://dav.example.org/remote.php/dav/files/athlete';
        mockFailures = { 'webdav:objects': { kind: 'network', status: null, at: Date.now() } };
        showStatus({ monthsTotal: 24, monthsPending: 3, resealing: false });
        await render(<BackupSection part="summary" />);
        await act(async () => {});

        expect(screen.queryByTestId('backup-last-run-text-full-webdav')).toBeNull();
        expect(screen.getByTestId('backup-last-run-text-months-counts')).toHaveTextContent(
          'backup.statusMonthsSent:{"done":21,"total":24}'
        );
      });

      it('shows no progress once every month is held', async () => {
        showStatus({ monthsTotal: 24, monthsPending: 0, resealing: false });
        await render(<BackupSection part="summary" />);
        await act(async () => {});

        expect(screen.queryByTestId('backup-last-run-text-months-label')).toBeNull();
      });

      it('shows no progress before the first backup while no run is going', async () => {
        showStatus({ lastBackupAt: undefined, monthsTotal: 24, monthsPending: 24 });
        await render(<BackupSection part="summary" />);
        await act(async () => {});

        expect(screen.queryByTestId('backup-last-run-text-months-label')).toBeNull();
      });
    });

    describe('what is backed up', () => {
      const ONE_DAY_MS = 24 * 60 * 60 * 1000;
      const withScopes = (scopes: FfiBackupScope[], extra: Record<string, unknown> = {}) =>
        mockScreen.mockImplementation(() => ({
          notRestored: 0,
          namesNotRestored: 0,
          destinations: [],
          scopes,
          ...extra,
        }));

      beforeAll(() => {
        useVariant('@/shared/ui/dialog', 1);
      });

      afterAll(() => {
        useVariant('@/shared/ui/dialog', 0);
      });

      beforeEach(() => {
        mockSetScope.mockReset();
        (confirmAction as jest.Mock).mockReset();
      });

      it('on iOS offers iCloud Drive while the backup holds names, sections and settings only', async () => {
        mockIcloudSupported = true;
        withScopes([FfiBackupScope.Metadata]);
        await render(<BackupSection part="destinations" />);

        expect(screen.getByTestId('backup-carrier-icloud').props.accessibilityState.disabled).toBe(
          false
        );
        expect(screen.queryByTestId('backup-icloud-reason')).toBeNull();
        expect(screen.queryByTestId('backup-icloud-earlier')).toBeNull();
      });

      it('on iOS says iCloud Drive holds plain copies beside its sealed one', async () => {
        mockIcloudSupported = true;
        mockIcloudList.mockResolvedValue([
          ...ICLOUD_BACKUPS,
          { ...ICLOUD_BACKUPS[0], id: 'veloq-2026-10-04T06-00-00-000Z.zip' },
          { ...ICLOUD_BACKUPS[0], id: 'veloq-2026-10-05T06-00-00-000Z.sealed' },
        ]);
        withScopes([FfiBackupScope.Metadata]);
        await render(<BackupSection part="destinations" />);

        expect(await screen.findByTestId('backup-plain-copies-icloud')).toBeTruthy();
      });

      it.each([
        ['activity data', [FfiBackupScope.Metadata, FfiBackupScope.Activity]],
        ['wellness', [FfiBackupScope.Metadata, FfiBackupScope.Wellness]],
      ])('on iOS disables iCloud Drive and says why when %s is on', async (_name, scopes) => {
        mockIcloudSupported = true;
        withScopes(scopes);
        await render(<BackupSection part="destinations" />);

        expect(screen.getByTestId('backup-carrier-icloud').props.accessibilityState.disabled).toBe(
          true
        );
        expect(screen.getByTestId('backup-icloud-reason')).toHaveTextContent('backup.icloudReason');
      });

      it('on iOS shows an iCloud Drive failure and its last backup on the iCloud row', async () => {
        mockIcloudSupported = true;
        const stamp = Date.UTC(2026, 11, 20, 8);
        mockFailures = { icloud: { kind: 'quota', status: null, at: Date.now() } };
        withScopes([FfiBackupScope.Metadata], {
          destinations: [{ id: 'icloud', lastAt: stamp, ridesBackedUp: 0, behind: false }],
        });
        await render(<BackupSection part="destinations" />);

        expect(screen.getByTestId('backup-carrier-failure-icloud')).toBeTruthy();
        expect(screen.getByTestId('backup-carrier-last-icloud')).not.toHaveTextContent(
          /backup\.lastBackupNever/
        );
      });

      it('on iOS names iCloud Drive in the saved text and the destinations subtitle', async () => {
        mockIcloudSupported = true;
        withScopes([FfiBackupScope.Metadata]);
        (performBackup as jest.Mock).mockResolvedValueOnce({
          wroteZip: true,
          carriers: { icloud: { status: 'written' } },
        });
        await render(<BackupSection part="all" />);
        expect(screen.getByTestId('backup-destinations-row')).toHaveTextContent(
          /backupDestinations\.icloud/
        );

        await act(async () => {
          await fireEvent.press(screen.getByTestId('backup-now-button'));
        });

        expect(screen.getByTestId('backup-success-message')).toHaveTextContent(
          /backup\.recordSavedIcloud/
        );
      });

      it('on iOS leaves iCloud Drive off the subtitle once activity data is on', async () => {
        mockIcloudSupported = true;
        withScopes([FfiBackupScope.Metadata, FfiBackupScope.Activity]);
        await render(<BackupSection part="all" />);

        expect(screen.getByTestId('backup-destinations-row')).not.toHaveTextContent(
          /backupDestinations\.icloud/
        );
        expect(screen.queryByTestId('backup-carrier-failure-icloud')).toBeNull();
      });

      it('on Android has no iCloud row and both switches', async () => {
        mockIcloudSupported = false;
        withScopes([FfiBackupScope.Metadata]);
        await render(<BackupSection part="destinations" />);

        expect(screen.queryByTestId('backup-carrier-icloud')).toBeNull();
        expect(screen.getByTestId('backup-scope-activity')).toBeTruthy();
        expect(screen.getByTestId('backup-scope-wellness')).toBeTruthy();
      });

      it.each([
        ['holds', true, true],
        ['holds none', false, false],
      ])(
        'lists the wellness switch with no wellness source when the backup %s wellness',
        async (_name, held, listed) => {
          mockIcloudSupported = false;
          mockWellnessSource = { available: false, selfReport: false, fitnessHeld: false };
          withScopes([FfiBackupScope.Metadata], { wellnessHeld: held });
          await render(<BackupSection part="destinations" />);

          if (listed) {
            expect(screen.getByTestId('backup-scope-wellness')).toBeTruthy();
          } else {
            expect(screen.queryByTestId('backup-scope-wellness')).toBeNull();
          }
        }
      );

      it('sends one engine command when the activity switch is turned on', async () => {
        mockIcloudSupported = false;
        withScopes([FfiBackupScope.Metadata]);
        await render(<BackupSection part="destinations" />);

        await fireEvent.press(screen.getByTestId('backup-scope-activity'));

        expect(mockSetScope).toHaveBeenCalledTimes(1);
        expect(mockSetScope).toHaveBeenCalledWith(FfiBackupScope.Activity, true);
        expect(confirmAction).not.toHaveBeenCalled();
      });

      it('asks before a scope stops the iCloud Drive backups, and saves it only once confirmed', async () => {
        mockIcloudSupported = true;
        withScopes([FfiBackupScope.Metadata]);
        await render(<BackupSection part="destinations" />);

        await fireEvent.press(screen.getByTestId('backup-scope-wellness'));

        expect(confirmAction).toHaveBeenCalledTimes(1);
        expect(mockSetScope).not.toHaveBeenCalled();
        await act(async () => {
          await (confirmAction as jest.Mock).mock.calls[0][0].onConfirm();
        });
        expect(mockSetScope).toHaveBeenCalledTimes(1);
        expect(mockSetScope).toHaveBeenCalledWith(FfiBackupScope.Wellness, true);
      });

      it('says nothing leaves the phone in the iCloud warning when no folder or server is set up', async () => {
        mockIcloudSupported = true;
        withScopes([FfiBackupScope.Metadata]);
        await render(<BackupSection part="destinations" />);
        await act(async () => {});

        await fireEvent.press(screen.getByTestId('backup-scope-activity'));

        expect(confirmAction).toHaveBeenCalledTimes(1);
        expect((confirmAction as jest.Mock).mock.calls[0][0].message).toContain(
          'backup.scopeIcloudStopsMessageNothing'
        );
      });

      it('leaves that line out of the iCloud warning when a folder is set up', async () => {
        mockIcloudSupported = true;
        mockFolderName = 'Records';
        withScopes([FfiBackupScope.Metadata]);
        await render(<BackupSection part="destinations" />);
        await act(async () => {});

        await fireEvent.press(screen.getByTestId('backup-scope-activity'));

        expect(confirmAction).toHaveBeenCalledTimes(1);
        expect((confirmAction as jest.Mock).mock.calls[0][0].message).not.toContain(
          'backup.scopeIcloudStopsMessageNothing'
        );
      });

      it('turns a scope off without asking', async () => {
        mockIcloudSupported = true;
        withScopes([FfiBackupScope.Metadata, FfiBackupScope.Activity]);
        await render(<BackupSection part="destinations" />);

        await fireEvent.press(screen.getByTestId('backup-scope-activity'));

        expect(confirmAction).not.toHaveBeenCalled();
        expect(mockSetScope).toHaveBeenCalledWith(FfiBackupScope.Activity, false);
      });

      it('says how many rides no connected source holds while activity data is off', async () => {
        mockIcloudSupported = false;
        mockSources = [{ kind: FfiSourceKind.Intervals, enabled: true }];
        withScopes([FfiBackupScope.Metadata], { ridesNoSourceReturns: 7 });
        await render(<BackupSection part="destinations" />);

        expect(screen.getByTestId('backup-scope-metadata-caption')).toHaveTextContent(
          'backup.scopeMetadataCaptionLost:{"count":7,"source":"sources.kind.intervals"}'
        );
      });

      it('names Garmin as the source that returns rides when only a Garmin key is connected', async () => {
        mockIcloudSupported = false;
        mockSources = [{ kind: FfiSourceKind.Garmin, enabled: true }];
        withScopes([FfiBackupScope.Metadata], { ridesNoSourceReturns: 3 });
        await render(<BackupSection part="destinations" />);

        expect(screen.getByTestId('backup-scope-metadata-caption')).toHaveTextContent(
          'backup.scopeMetadataCaptionLost:{"count":3,"source":"sources.kind.garmin"}'
        );
      });

      it('names no source that returns rides when the library holds only files', async () => {
        mockIcloudSupported = false;
        mockSources = [{ kind: FfiSourceKind.Files, enabled: true }];
        withScopes([FfiBackupScope.Metadata], { ridesNoSourceReturns: 7 });
        await render(<BackupSection part="destinations" />);

        expect(screen.getByTestId('backup-scope-metadata-caption')).toHaveTextContent(
          /^backup\.scopeMetadataCaptionLostNone:\{"count":7\}$/
        );
      });

      it('promises no return of rides when the library holds only files and none are left out', async () => {
        mockIcloudSupported = false;
        mockSources = [{ kind: FfiSourceKind.Files, enabled: true }];
        withScopes([FfiBackupScope.Metadata]);
        await render(<BackupSection part="destinations" />);

        expect(screen.getByTestId('backup-scope-metadata-caption')).toHaveTextContent(
          /^backup\.scopeMetadataCaption$/
        );
      });

      it('says the automatic backup leaves out the rides no connected source returns', async () => {
        mockSources = [{ kind: FfiSourceKind.Files, enabled: true }];
        withScopes([FfiBackupScope.Metadata], { ridesNoSourceReturns: 12 });
        await render(<BackupSection part="all" />);

        expect(screen.getByTestId('backup-holds')).toHaveTextContent(
          /^backup\.autoBackupScopeMetadataLeaves:\{"count":12\}$/
        );
      });

      it('says the automatic backup holds the rides when activity data is on and a folder is set up', async () => {
        mockSources = [{ kind: FfiSourceKind.Files, enabled: true }];
        mockFolderName = 'Records';
        withScopes([FfiBackupScope.Metadata, FfiBackupScope.Activity], {
          ridesNoSourceReturns: 12,
        });
        await render(<BackupSection part="all" />);
        await act(async () => {});

        expect(screen.getByTestId('backup-holds')).toHaveTextContent(
          /^backup\.autoBackupScopeRides$/
        );
      });

      /**
       * Scenario: activity data is on and no folder or server is set up. iCloud Drive takes the
       * record alone, so nothing else holds the activities.
       * Expected behaviour: the switch says the activities are not backed up, and the months still to
       * send are not shown, since no destination is sending them.
       */
      it('says the activities are not backed up when activity data is on and no folder or server is set up', async () => {
        mockSources = [{ kind: FfiSourceKind.Files, enabled: true }];
        withScopes([FfiBackupScope.Metadata, FfiBackupScope.Activity]);
        await render(<BackupSection part="summary" />);
        await act(async () => {});

        expect(screen.getByTestId('backup-holds')).toHaveTextContent(
          /^backup\.autoBackupScopeNone$/
        );
      });

      it('shows no months still to send when activity data is on and no folder or server is set up', async () => {
        withScopes([FfiBackupScope.Metadata, FfiBackupScope.Activity], {
          lastBackupAt: Date.now() - ONE_DAY_MS,
          monthsTotal: 24,
          monthsPending: 3,
        });
        await render(<BackupSection part="summary" />);
        await act(async () => {});

        expect(screen.queryByTestId('backup-last-run-text-months-label')).toBeNull();
      });

      it('shows the months still to send when activity data is on and a folder is set up', async () => {
        mockFolderName = 'Records';
        withScopes([FfiBackupScope.Metadata, FfiBackupScope.Activity], {
          lastBackupAt: Date.now() - ONE_DAY_MS,
          monthsTotal: 24,
          monthsPending: 3,
        });
        await render(<BackupSection part="summary" />);
        await act(async () => {});

        expect(screen.getByTestId('backup-last-run-text-months-label')).toBeTruthy();
      });

      it('says the automatic backup holds names and settings when no ride is left out', async () => {
        mockSources = [{ kind: FfiSourceKind.Intervals, enabled: true }];
        withScopes([FfiBackupScope.Metadata]);
        await render(<BackupSection part="all" />);

        expect(screen.getByTestId('backup-holds')).toHaveTextContent(/^backup\.autoBackupScope$/);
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
          'backup.carrierGoogleDriveDescription'
        );

        await act(async () => {
          await fireEvent.press(screen.getByTestId('backup-google-drive-sign-in'));
        });

        expect(screen.getByTestId('backup-google-drive-account')).toHaveTextContent(
          'rider@example.org'
        );
        expect(mockCarrierSignedIn).toHaveBeenCalledWith('googleDrive');
        expect(screen.getByTestId('backup-destination-more-googleDrive')).toBeTruthy();
        expect(screen.queryByTestId('backup-google-drive-sign-in')).toBeNull();
      });

      it('keeps the row signed out when the athlete dismisses the picker', async () => {
        mockDriveSupported = true;
        await render(<BackupSection part="all" />);

        await act(async () => {
          await fireEvent.press(screen.getByTestId('backup-google-drive-sign-in'));
        });

        expect(screen.getByTestId('backup-google-drive-account')).toHaveTextContent(
          'backup.carrierGoogleDriveDescription'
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
        expect(screen.getByTestId('backup-destination-more-googleDrive')).toBeTruthy();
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

        await pressOverflowAction('googleDrive', 'backup-google-drive-sign-out');

        expect(mockDriveForget).toHaveBeenCalledTimes(1);
        expect(screen.getByTestId('backup-google-drive-account')).toHaveTextContent(
          'backup.carrierGoogleDriveDescription'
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

    describe('the earlier iCloud Drive backups', () => {
      it('has no device backup row on iPhone', async () => {
        mockIcloudSupported = true;
        await render(<BackupSection part="all" />);

        expect(screen.queryByTestId('backup-carrier-device')).toBeNull();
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

      it('does not report a listing that failed, since the athlete did not ask for it', async () => {
        mockIcloudSupported = true;
        mockIcloudList.mockRejectedValue(new Error('iCloud is not available'));
        const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
        await openHistory();
        expect(alert).not.toHaveBeenCalled();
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

      it('names Documents/Veloq on the Folder row, with a switch on and Change beside it, before anything is picked', async () => {
        await render(<BackupSection part="all" />);

        const row = screen.getByTestId('backup-carrier-folder');
        expect(row).toHaveTextContent(/Documents\/Veloq/);
        expect(row).not.toHaveTextContent(/backup\.carrierFolderNone/);
        expect(
          within(row).getByRole('button', { name: 'backup.carrierFolderChange' })
        ).toBeTruthy();
        expect(screen.getByTestId('backup-carrier-folder-switch')).toBeChecked();
        expect(screen.queryByTestId('backup-destination-more-folder')).toBeNull();
        expect(screen.queryByTestId('backup-folder-remove')).toBeNull();
      });

      it('turns the device copy off with the switch, and the Backup page no longer names this phone', async () => {
        await render(<BackupSection part="all" />);

        await act(async () => {
          await fireEvent.press(screen.getByTestId('backup-carrier-folder-switch'));
        });

        expect(mockStopFolder).toHaveBeenCalledTimes(1);
        expect(mockForgetFolder).not.toHaveBeenCalled();
        const row = screen.getByTestId('backup-carrier-folder');
        expect(row).toHaveTextContent(/backup\.carrierFolderNone/);
        expect(screen.getByTestId('backup-carrier-folder-switch')).not.toBeChecked();
        expect(screen.getByTestId('backup-destinations-row')).toHaveTextContent(
          /backup\.noPlaceSet/
        );
        expect(screen.getByTestId('backup-destinations-row')).not.toHaveTextContent(
          /backupDestinations\.device/
        );
      });

      it('turns the device copy back on with the switch', async () => {
        mockFolderName = null;
        mockSharedFolder = false;
        mockFolderStopped = true;
        await render(<BackupSection part="all" />);

        await act(async () => {
          await fireEvent.press(screen.getByTestId('backup-carrier-folder-switch'));
        });

        expect(mockStartFolder).toHaveBeenCalledTimes(1);
        expect(screen.getByTestId('backup-carrier-folder')).toHaveTextContent(/Documents\/Veloq/);
      });

      it('leaves the device copy off when the choice cannot be saved', async () => {
        mockFolderName = null;
        mockSharedFolder = false;
        mockFolderStopped = true;
        mockStartFolder.mockReturnValueOnce(false);
        await render(<BackupSection part="all" />);

        await act(async () => {
          await fireEvent.press(screen.getByTestId('backup-carrier-folder-switch'));
        });

        expect(screen.getByTestId('backup-carrier-folder')).toHaveTextContent(
          /backup\.carrierFolderNone/
        );
        expect(screen.getByTestId('backup-carrier-folder-switch')).not.toBeChecked();
      });

      it('does not name this phone when the device copy is off and a server is set up', async () => {
        mockFolderName = null;
        mockSharedFolder = false;
        mockFolderStopped = true;
        mockWebdavUrl = 'https://dav.example.org/files/rower';
        await render(<BackupSection part="all" />);

        const row = screen.getByTestId('backup-destinations-row');
        expect(row).toHaveTextContent(/backupDestinations\.webdav/);
        expect(row).not.toHaveTextContent(/backupDestinations\.device/);
        expect(row).not.toHaveTextContent(/backup\.noPlaceSet/);
      });

      it('stops a picked folder too, rather than removing it back to the default', async () => {
        mockFolderName = 'Records';
        mockSharedFolder = false;
        await render(<BackupSection part="all" />);

        await act(async () => {
          await fireEvent.press(screen.getByTestId('backup-carrier-folder-switch'));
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

      it("says an earlier install's backups are in Documents/Veloq and opens the folder picker", async () => {
        mockFolderBackups = [];
        await openHistory();

        expect(screen.getByTestId('backup-shared-folder-hint')).toHaveTextContent(
          /backup\.sharedFolderRestoreHint/
        );
        await act(async () => {
          await fireEvent.press(screen.getByTestId('backup-shared-folder-choose'));
        });
        expect(mockPickFolder).toHaveBeenCalledTimes(1);
        expect(mockImportBackup).not.toHaveBeenCalled();
      });

      it('lists the earlier backups once the folder is picked, and drops the hint', async () => {
        mockFolderBackups = [];
        mockPickFolder.mockImplementationOnce(async (): Promise<string | null> => {
          mockSharedFolder = false;
          mockFolderName = 'Documents/Veloq';
          mockFolderBackups = FOLDER_BACKUPS;
          return 'Documents/Veloq';
        });
        await openHistory();

        await act(async () => {
          await fireEvent.press(screen.getByTestId('backup-shared-folder-choose'));
        });
        for (let turn = 0; turn < 5; turn++) {
          await act(async () => {});
        }

        expect(screen.queryByTestId('backup-shared-folder-hint')).toBeNull();
        expect(screen.getByTestId('backup-group-folder')).toBeTruthy();
      });

      it('gives no shared folder hint for a picked folder', async () => {
        mockFolderName = 'Records';
        mockSharedFolder = false;
        await openHistory();

        expect(screen.queryByTestId('backup-shared-folder-hint')).toBeNull();
      });

      it('says the copy is only on this phone, with no folder named beside the device', async () => {
        mockRowDate = { kind: 'phoneOnly' };
        await render(<BackupSection part="all" />);

        const row = screen.getByTestId('backup-destinations-row');
        expect(row).toHaveTextContent(/backup\.onPhoneOnly/);
        expect(row).not.toHaveTextContent(/backupDestinations\.folder/);
      });

      it('names this device once in the status line, not the folder beside it', async () => {
        const now = Date.now();
        mockRowDate = { kind: 'phoneOnly' };
        mockScreen.mockImplementation(() => ({
          ...mockStatus,
          lastBackupAt: now,
          destinations: [
            { id: 'device', lastAt: now, ridesBackedUp: 0 },
            { id: 'folder', lastAt: now, ridesBackedUp: 0 },
          ],
        }));
        await render(<BackupSection part="summary" />);

        const line = screen.getByTestId('backup-last-run-text');
        expect(line).toHaveTextContent(/"destinations":"backupDestinations\.device"/);
        expect(line).not.toHaveTextContent(/backupDestinations\.folder/);
      });

      it('names Google Drive on the row once a Drive account is set up', async () => {
        mockDriveSupported = true;
        mockDriveAccount = 'athlete@example.org';
        await render(<BackupSection part="all" />);

        const row = screen.getByTestId('backup-destinations-row');
        expect(row).toHaveTextContent(/backupDestinations\.googleDrive/);
        expect(row).not.toHaveTextContent(/backup\.onPhoneOnly/);
      });
    });

    describe('the summary after a change on Destinations', () => {
      it('drops a stopped folder and the activity hold it left when the summary is focused again', async () => {
        let scopes = [FfiBackupScope.Metadata, FfiBackupScope.Activity];
        mockScreen.mockImplementation(() => ({
          notRestored: 0,
          namesNotRestored: 0,
          destinations: [],
          scopes,
        }));
        mockFolderName = 'Records';
        await render(<BackupSection part="summary" />);
        await act(async () => {});

        expect(screen.getByTestId('backup-destinations-row')).toHaveTextContent(
          /backupDestinations\.folder/
        );
        expect(screen.getByTestId('backup-holds')).toHaveTextContent(
          /^backup\.autoBackupScopeRides$/
        );

        // Destinations stops the folder and the athlete turns activity data off, on the screen above.
        mockFolderName = null;
        scopes = [FfiBackupScope.Metadata];
        fireFocus();
        await act(async () => {});

        expect(screen.getByTestId('backup-destinations-row')).not.toHaveTextContent(
          /backupDestinations\.folder/
        );
        expect(screen.getByTestId('backup-holds')).toHaveTextContent(/^backup\.autoBackupScope$/);
      });
    });

    describe('the names of the places a backup is on', () => {
      const TRANSLATE = ((key: string) => key) as unknown as TFunction;

      it.each([
        ['the device alone', ['device'], false, 'backupDestinations.device'],
        [
          'a folder on this phone beside the device',
          ['device', 'folder'],
          true,
          'backupDestinations.device',
        ],
        ['a folder on this phone with no device', ['folder'], true, 'backupDestinations.device'],
        [
          'a folder off this phone beside the device',
          ['device', 'folder'],
          false,
          'backupDestinations.device, backupDestinations.folder',
        ],
        [
          'a folder on this phone beside Drive and a server',
          ['device', 'folder', 'googleDrive', 'webdav'],
          true,
          'backupDestinations.device, backupDestinations.googleDrive, backupDestinations.webdav',
        ],
        [
          'iCloud Drive beside the device',
          ['device', 'icloud'],
          false,
          'backupDestinations.device, backupDestinations.icloud',
        ],
      ])('names %s', (_label, ids, folderOnPhone, expected) => {
        mockSharedFolder = folderOnPhone;
        expect(destinationNames(TRANSLATE, ids)).toBe(expected);
      });
    });
  });

  describe('BackupSectionCancel', () => {
    beforeAll(() => {
      useVariant('@/features/settings/lib/autobackup/backends/googleDriveBackend', 1);
      useVariant('@/features/settings/lib/autobackup/autoBackup', 1);
      useVariant('veloqrs', 1);
      useVariant('@/shared/app', 1);
      useVariant('expo-router', 1);
      useVariant('@/shared/app/explainer', 1);
      useVariant('@/shared/native/useSyncStatus', 1);
      useVariant('@/shared/native/useEngineSubscription', 1);
      useVariant('expo-file-system/legacy', 1);
      useVariant('@/features/settings/lib/backup/backup', 1);
      useVariant('@/features/settings/hooks/exportIndex', 1);
      useVariant('@/features/settings/lib/autobackup', 1);
      useVariant('@/shared/native/engine', 1);
      useVariant('@/shared/native/shareFile', 1);
    });

    // Mock split: autobackup, veloqrs and @/shared/native/engine are mocked differently
    /**
     * Scenario: the athlete stops a Back Up Now while it runs.
     *
     * Expected behaviour: Back Up Now is swapped for Cancel, the stop
     * names that run's own id, and a stopped run reads as cancelled rather than
     * failed.
     */

    // Rows owned elsewhere, which reach the map and the camera.

    beforeEach(() => {
      jest.useFakeTimers();
      mockCancelRun.mockReset().mockReturnValue(true);
      mockPerformBackup.mockReset();
      mockRecordRun = undefined;
      mockRunningElsewhere = false;
      mockRunningListeners.clear();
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

    it('shows Cancel on opening mid-run for a backup another trigger started, then Back Up Now when it ends', async () => {
      mockRunningElsewhere = true;
      await render(<BackupSection part="all" />);
      expect(screen.getByTestId('backup-now-button')).toHaveTextContent('common.cancel');
      expect(mockPerformBackup).not.toHaveBeenCalled();

      act(() => mockPublishRunning(false));
      expect(screen.getByTestId('backup-now-button')).toHaveTextContent('backup.backupNow');
    });
  });
});

describe('BackupSectionParts', () => {
  beforeAll(() => {
    useVariant('@/features/settings/lib/autobackup/backends/googleDriveBackend', 1);
    useVariant('@/features/settings/lib/autobackup/autoBackup', 1);
    useVariant('veloqrs', 2);
    useVariant('@/shared/app', 1);
    useVariant('expo-router', 2);
    useVariant('@/shared/app/explainer', 1);
    useVariant('@/shared/native/useSyncStatus', 1);
    useVariant('@/shared/native/useActivityCount', 1);
    useVariant('@/shared/native/useEngineSubscription', 1);
    useVariant('expo-file-system/legacy', 2);
    useVariant('@/features/settings/lib/backup/backup', 1);
    useVariant('@/features/settings/hooks/exportIndex', 2);
    useVariant('@/features/settings/lib/autobackup', 2);
    useVariant('@/shared/native/engine', 0);
    useVariant('@/shared/native/shareFile', 0);
    useVariant('@/shared/app/sheetRequest', 1);
    useVariant('@/shared/ui/dialog', 1);
    useVariant('@/features/settings/lib/backup/backupKey', 1);
  });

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

  beforeEach(() => {
    mockAutoBackupOn.mockReset().mockReturnValue(false);
    mockPausedForKey.mockReset().mockReturnValue(false);
    mockRecoveryStatus.mockReset().mockResolvedValue({ saved: false });
    mockShowRecoveryKey.mockReset().mockResolvedValue({
      keyId: '0102030405060708',
      groups: ['ABCD', 'EFGH', 'IJKL', 'MNOP', 'QRST', 'UVWX', 'YZ'],
    });
    mockChangeRecoveryKey.mockReset().mockResolvedValue({
      keyId: '1616161616161616',
      groups: ['MADE', 'ANEW', 'KEYM', 'ADEA', 'NEWK', 'EYAB'],
    });
    (inform as jest.Mock).mockClear();
    (confirmAction as jest.Mock).mockReset();
  });

  it('has no whole-library ride export', async () => {
    await renderScreen();

    expect(screen.queryByTestId('backup-export-gpx')).toBeNull();
    expect(screen.queryByTestId('backup-export-geojson')).toBeNull();
  });

  it('opens the export form sheet on the Export tap, and exports the form it hands back', async () => {
    mockExportRecordBackup.mockClear();
    mockOpenSheet.mockReset().mockResolvedValue({ kind: 'selected', value: 'decrypted' });
    mockRecoveryStatus.mockResolvedValue({ saved: true, savedOn: '2026-12-01' });
    await renderScreen();

    await act(async () => fireEvent.press(screen.getByTestId('backup-export-button')));
    expect(mockOpenSheet).toHaveBeenCalledWith('sheets/export-form', { keySaved: true });
    expect(mockExportRecordBackup).toHaveBeenCalledTimes(1);
    expect(mockExportRecordBackup).toHaveBeenCalledWith('decrypted');
  });

  it('writes nothing when the export sheet is dismissed', async () => {
    mockExportRecordBackup.mockClear();
    mockOpenSheet.mockReset().mockResolvedValue({ kind: 'cancelled' });
    mockRecoveryStatus.mockResolvedValue({ saved: true, savedOn: '2026-12-01' });
    await renderScreen();

    await act(async () => fireEvent.press(screen.getByTestId('backup-export-button')));
    expect(mockOpenSheet).toHaveBeenCalledTimes(1);
    expect(mockExportRecordBackup).not.toHaveBeenCalled();
  });

  it('leads the export with Export while the key is unsaved, and the form sheet offers the plain file only', async () => {
    mockExportRecordBackup.mockClear();
    mockOpenSheet.mockReset().mockResolvedValue({ kind: 'selected', value: 'decrypted' });
    mockRecoveryStatus.mockResolvedValue({ saved: false });
    await renderScreen();

    expect(
      within(screen.getByTestId('backup-export-button')).getByText('backup.exportBackup')
    ).toBeTruthy();
    await act(async () => fireEvent.press(screen.getByTestId('backup-export-button')));
    expect(mockOpenSheet).toHaveBeenCalledWith('sheets/export-form', { keySaved: false });
    expect(mockExportRecordBackup).toHaveBeenCalledWith('decrypted');
  });

  it('renders Back up now, the switch, and the export, import and history controls', async () => {
    await renderScreen();

    expect(screen.getByTestId('backup-save-key-button')).toBeTruthy();
    expect(screen.getByTestId('backup-auto-switch')).toBeTruthy();
    expect(screen.getByTestId('backup-export-button')).toBeTruthy();
    expect(screen.getByTestId('backup-import-button')).toBeTruthy();
    expect(screen.getByTestId('backup-history-button')).toBeTruthy();
  });

  it('shows the key row as one target that states whether the key is saved', async () => {
    await renderScreen();
    expect(screen.getByTestId('backup-recovery-key')).toHaveTextContent(
      /backup\.recoveryKeyNotSaved$/
    );
    expect(screen.queryByTestId('backup-recovery-key-change')).toBeNull();
    screen.unmount();

    mockRecoveryStatus.mockResolvedValue({ saved: true, savedOn: '2026-12-01' });
    await renderScreen();
    expect(screen.getByTestId('backup-recovery-key')).toHaveTextContent(
      /backup\.recoveryKeySavedOn:\{"date":"1 Dec 2026"\}$/
    );
  });

  it('shows the day the key was made beside the day it was saved', async () => {
    mockRecoveryStatus.mockResolvedValue({
      saved: true,
      savedOn: '2026-12-01',
      madeOn: '2026-11-20',
    });
    await renderScreen();
    expect(screen.getByTestId('backup-recovery-key')).toHaveTextContent(
      /backup\.recoveryKeySavedOn:\{"date":"1 Dec 2026"\}.*backup\.recoveryKeyMadeOn:\{"date":"20 Nov 2026"\}$/
    );
  });

  it('opens the recovery key screen from the row', async () => {
    await renderScreen();

    await act(async () => {
      fireEvent.press(screen.getByTestId('backup-recovery-key'));
    });
    expect(router.push).toHaveBeenCalledWith('/recovery-key');
  });

  it('leads with Save key and no Back up now while the key is unsaved', async () => {
    await renderScreen();
    expect(screen.getByTestId('backup-recovery-key-consequence')).toHaveTextContent(
      'backup.recoveryKeyConsequence'
    );
    expect(screen.queryByTestId('backup-now-button')).toBeNull();
    await act(async () => {
      fireEvent.press(screen.getByTestId('backup-save-key-button'));
    });
    expect(router.push).toHaveBeenCalledWith('/recovery-key');
    screen.unmount();

    mockRecoveryStatus.mockResolvedValue({ saved: true, savedOn: '2026-12-01' });
    await renderScreen();
    expect(screen.queryByTestId('backup-recovery-key-consequence')).toBeNull();
    expect(screen.queryByTestId('backup-save-key-button')).toBeNull();
    expect(screen.getByTestId('backup-now-button')).toBeTruthy();
  });

  it('shows the pause on the backup status while automatic backup is on and a run waited on the key', async () => {
    mockAutoBackupOn.mockReturnValue(true);
    mockPausedForKey.mockReturnValue(true);
    await renderScreen();

    expect(screen.getByTestId('backup-paused-for-key')).toHaveTextContent('backup.pausedForKey');
    await act(async () => {
      fireEvent.press(screen.getByTestId('backup-save-key-button'));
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
});
