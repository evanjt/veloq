import { useMemo, useState, useCallback, useEffect, useRef } from 'react';
import { Platform } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { SyncState, FfiSyncStep, FfiBackupScope, settings } from 'veloqrs';
import type { FfiUnplacedRecord } from 'veloqrs';
import { useSyncStatus } from '@/shared/native/useSyncStatus';
import { useEngineRead, useEngineSubscription } from '@/shared/native/useEngineSubscription';
import {
  isAutoBackupEnabled,
  isBackupPausedForRecoveryKey,
  subscribeBackupPausedForKey,
  setAutoBackupEnabled,
  turnOnAutoBackup,
  pruneStaleDestinationStamps,
  getUnplacedBackupRecords,
  getBackupFailures,
  performBackup,
  isBackupRunning,
  subscribeBackupRunning,
  pickBackupFolder,
  getBackupFolderName,
  forgetBackupFolder,
  isBackupFolderOnPhone,
  startBackupFolder,
  stopBackupFolder,
  isDeviceCopyStopped,
  isIcloudSupported,
  isIcloudSwitchOn,
  setIcloudSwitch,
  useWebdavConfigState,
  clearWebdavConfig,
  type BackupFailure,
  type BackupRunResult,
  getRidePackProgress,
  subscribeRidePackProgress,
  destinationHoldsObjects,
} from '@/features/settings/lib/autobackup';
import {
  cancelRecordBackup,
  discardRecordImport,
  discardUnplacedRecords,
  resumeRecordImport,
} from '@/features/settings/lib/backup/backup';
import { runSettingCommand } from '@/shared/storage/settingsStorage';
import { engineErrorTag } from '@/shared/native/engineError';
import { setBackupScope } from '@/features/settings/lib/autobackup/backupScopes';
import { setCatchUpFaster } from '@/features/settings/lib/backfillCap';
import { useHasWellnessSource } from '@/features/wellness';
import { useLibraryOrigin } from '@/shared/app/source/useLibraryOrigin';
import {
  forgetGoogleDrive,
  getGoogleDriveAccount,
  isGoogleDriveSupported,
  loadGoogleDriveAccount,
  signInToGoogleDrive,
} from '@/features/settings/lib/autobackup/backends/googleDriveBackend';
import { onBackupCarrierSignedIn } from '@/features/settings/lib/autobackup/autoBackup';
import { askHealthBackupNotice } from '@/features/settings/lib/autobackup/healthNotice';
import { useSheetOpener } from '@/shared/app/sheetRequest';
import { clearOwedRestoreFor } from '@/features/settings/lib/backup/restorePackOffer';
import { backupKey, type RecoveryStatus } from '@/features/settings/lib/backup/backupKey';
import { openRecoverySetupStep } from '@/features/settings/lib/backup/recoverySetup';
import { describeBackupFailure } from '@/features/settings/lib/backup/backupFailure';
import { confirmAction, inform } from '@/shared/ui/dialog';
import { restoreDropLines, showRestoreNotice } from '@/features/settings/lib/backup/restoreNotice';
import { useImportDatabaseBackup } from '@/features/settings/hooks/exportIndex';

/** Back Up Now: every carrier, whatever the schedule says. */
const forcedBackup = () => performBackup(true);

/** The athlete-facing words for a backup error, from the engine's own or a message key. */
function useDescribeBackupError() {
  const { t } = useTranslation();
  return useCallback(
    (error: unknown): string => {
      const described = describeBackupFailure(error);
      return described.kind === 'key' ? t(described.key) : described.message;
    },
    [t]
  );
}

/**
 * The key's status is read once for the lead action and the key row, and read
 * again on every write of the key.
 */
export function useRecoveryKeyStatus(): RecoveryStatus | null {
  const [keyStatus, setKeyStatus] = useState<RecoveryStatus | null>(null);
  useEffect(() => {
    let active = true;
    const read = () => {
      backupKey
        .recoveryStatus()
        .then((status) => {
          if (active) setKeyStatus(status);
        })
        .catch(() => {});
    };
    read();
    const unsubscribe = backupKey.onRecoveryStatusChanged(read);
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);
  return keyStatus;
}

/**
 * How many months the running upload has carried, read again each time one lands, so the counts
 * read from the engine move with it. Zero while nothing is carried.
 */
export function useCarriedMonths(running: boolean): number {
  const [done, setDone] = useState(0);
  useEffect(() => {
    if (!running) return undefined;
    return subscribeRidePackProgress(() => setDone(getRidePackProgress()?.done ?? 0));
  }, [running]);
  return running ? done : 0;
}

/** The running of Back Up Now and the auto-backup switch, for the summary. */
export function useBackupRun() {
  const { t } = useTranslation();
  const describeBackupError = useDescribeBackupError();
  const [autoEnabled, setAutoEnabled] = useState(() => isAutoBackupEnabled());
  // A scheduled run that waits on the recovery key has no caller to report to,
  // so the screen reads the pause whenever it may have started or lifted.
  const [pausedForKey, setPausedForKey] = useState(() => isBackupPausedForRecoveryKey());
  useEffect(
    () => subscribeBackupPausedForKey(() => setPausedForKey(isBackupPausedForRecoveryKey())),
    []
  );
  const keyStatus = useRecoveryKeyStatus();
  const [runningHere, setRunningHere] = useState(false);
  // A run another trigger started, such as a settled sync, is followed to its end, so the screen
  // opened mid-run shows Cancel rather than a button that starts a second one.
  const [runningElsewhere, setRunningElsewhere] = useState(() => isBackupRunning());
  useEffect(() => subscribeBackupRunning(setRunningElsewhere), []);
  const backingUp = runningHere || runningElsewhere;
  const [backupResult, setBackupResult] = useState<'success' | 'error' | null>(null);
  const [backupError, setBackupError] = useState<string | null>(null);
  // The athlete stopped the last Back Up Now. Kept until the next one starts.
  const [backupCancelled, setBackupCancelled] = useState(false);
  // The athlete stopped the month upload part way: what was unsent stays owed.
  const [backupStopped, setBackupStopped] = useState(false);
  const [runResult, setRunResult] = useState<BackupRunResult | null>(null);

  const stopAskedRef = useRef(false);
  const runBackup = useCallback(
    async (start = forcedBackup) => {
      setRunningHere(true);
      setBackupResult(null);
      setBackupError(null);
      setBackupCancelled(false);
      setBackupStopped(false);
      setRunResult(null);
      stopAskedRef.current = false;
      try {
        const result = await start();
        // The month upload ended on the athlete's stop: what was unsent stays owed and goes later.
        if (stopAskedRef.current) {
          setBackupStopped(true);
          return;
        }
        // Nothing leaves the phone until the recovery key is saved, which is
        // not a failure: the key screen opens and the run waits on it.
        if (result.waitingOnRecoveryKey) {
          await openRecoverySetupStep();
          return;
        }
        const success = result.wroteZip;
        setRunResult(result);
        setBackupResult(success ? 'success' : 'error');
        if (!success) setBackupError(t('backup.backupFailedMessage'));
      } catch (error) {
        // A stop the athlete asked for wrote nothing and is not a failure.
        if (engineErrorTag(error) === 'Cancelled') {
          setBackupCancelled(true);
          return;
        }
        setBackupResult('error');
        setBackupError(describeBackupError(error));
      } finally {
        setRunningHere(false);
      }
    },
    [describeBackupError, t]
  );

  const handleToggleAutoBackup = useCallback(
    async (value: boolean) => {
      setAutoEnabled(value);
      if (!value) {
        if (!setAutoBackupEnabled(false)) setAutoEnabled(true);
        return;
      }
      await runBackup(turnOnAutoBackup);
    },
    [runBackup]
  );

  // While a backup runs the button is its Cancel. The outcome arrives as the
  // run's own rejection.
  const handleBackupNow = useCallback(async () => {
    if (backingUp) {
      if (cancelRecordBackup()) stopAskedRef.current = true;
      return;
    }
    await runBackup();
  }, [backingUp, runBackup]);

  return {
    autoEnabled,
    pausedForKey,
    keyStatus,
    backingUp,
    backupResult,
    backupError,
    backupCancelled,
    backupStopped,
    runResult,
    handleToggleAutoBackup,
    handleBackupNow,
  };
}

/**
 * Where backups go: the folder, the Google Drive account and the WebDAV
 * server, with the failures and last-backup stamps read for them. `backingUp`
 * is a key of the engine reads, since a run moves the stamps.
 */
export function useBackupDestinations(backingUp: boolean, carriedMonths = 0) {
  const { t } = useTranslation();
  const describeBackupError = useDescribeBackupError();
  // The stored server is read through the owner's subscription, so a read that lands after
  // mount is shown without a remount. Until it settles the server is pending, not absent.
  const webdav = useWebdavConfigState();
  const webdavSet = webdav.config !== null;
  const [folderName, setFolderName] = useState(() => getBackupFolderName());
  const [sharedFolder, setSharedFolder] = useState(() => isBackupFolderOnPhone());
  const [deviceCopyStopped, setDeviceCopyStopped] = useState(() => isDeviceCopyStopped());
  const [autoBackupOn] = useState(() => isAutoBackupEnabled());
  const driveSupported = isGoogleDriveSupported();
  const [driveAccount, setDriveAccount] = useState(() =>
    driveSupported ? getGoogleDriveAccount() : null
  );
  const [signingInToDrive, setSigningInToDrive] = useState(false);
  const [icloudOn, setIcloudOn] = useState(() => isIcloudSwitchOn());
  // Moves when the athlete turns a scope on or off, which changes what the engine reads back.
  const [scopeGeneration, setScopeGeneration] = useState(0);
  const [catchUpGeneration, setCatchUpGeneration] = useState(0);
  // Moves when a sign-in clears a carrier's failure or pays a copy it was owed,
  // which no backup on this screen did.
  const [carrierGeneration, setCarrierGeneration] = useState(0);
  // The Destinations page sits above this one while it is open, so each focus after the first
  // reads the destinations again: the copy taken at mount is stale after a change there.
  const [focusGeneration, setFocusGeneration] = useState(0);
  const focusedBefore = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (!focusedBefore.current) {
        focusedBefore.current = true;
        return;
      }
      setFolderName(getBackupFolderName());
      setSharedFolder(isBackupFolderOnPhone());
      setDriveAccount(driveSupported ? getGoogleDriveAccount() : null);
      setIcloudOn(isIcloudSwitchOn());
      setFocusGeneration((generation) => generation + 1);
    }, [driveSupported])
  );
  // Whether a set-up destination holds the activities and wellness. Until the read lands, any set-up
  // folder, server or account is taken to hold them; the read then clears an iCloud Drive folder,
  // which takes the record alone. It is read again when a destination is set up or removed.
  const webdavUrl = webdav.config?.url ?? null;
  const [objectsHeld, setObjectsHeld] = useState(
    () => folderName !== null || webdavSet || driveAccount !== null
  );
  useEffect(() => {
    let active = true;
    destinationHoldsObjects()
      .then((held) => {
        if (active) setObjectsHeld(held);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [webdavSet, webdavUrl, folderName, driveAccount, carrierGeneration]);
  // A backup on this screen, a sign-in that clears a failure or pays an owed
  // copy, a carrier set up or removed (which changes which stamps apply), or a
  // focus that re-reads the destinations is what moves either value, so those
  // are the keys both reads are taken on.
  const readBackupState = useEngineRead(
    [],
    [
      backingUp,
      carriedMonths,
      carrierGeneration,
      scopeGeneration,
      catchUpGeneration,
      focusGeneration,
      webdavSet,
      folderName,
      driveAccount,
    ]
  );
  const openSheet = useSheetOpener();
  // A failure the user has to act on survives leaving the screen, so an
  // unattended backup that was rejected is not invisible.
  const carrierFailures = useMemo<Record<string, BackupFailure>>(
    () => readBackupState(() => getBackupFailures()) ?? {},
    [readBackupState]
  );
  useEffect(() => {
    let active = true;
    if (driveSupported) {
      loadGoogleDriveAccount().then((account) => {
        if (active) setDriveAccount(account);
      });
    }
    return () => {
      active = false;
    };
  }, [driveSupported]);

  const handleChooseFolder = useCallback(async () => {
    try {
      const picked = await pickBackupFolder();
      if (picked !== null) {
        setFolderName(picked);
        setDeviceCopyStopped(false);
        setSharedFolder(isBackupFolderOnPhone());
        void askHealthBackupNotice(t);
      }
    } catch (error) {
      inform({ title: t('backup.folderNotChosenTitle'), message: describeBackupError(error) });
    }
  }, [describeBackupError, t]);

  const handleGoogleDriveSignIn = useCallback(async () => {
    setSigningInToDrive(true);
    try {
      let account: string | null;
      try {
        account = await signInToGoogleDrive();
      } catch {
        inform({
          title: t('backup.driveNotSetUpTitle'),
          message: t('backup.carrierGoogleDriveSignInFailed'),
        });
        return;
      }
      if (account === null) return;
      setDriveAccount(account);
      void askHealthBackupNotice(t);
      const paid = onBackupCarrierSignedIn('googleDrive');
      setCarrierGeneration((generation) => generation + 1);
      await paid;
      setCarrierGeneration((generation) => generation + 1);
    } catch (error) {
      inform({ title: t('backup.driveNotSetUpTitle'), message: describeBackupError(error) });
    } finally {
      setSigningInToDrive(false);
    }
  }, [describeBackupError, t]);

  const handleGoogleDriveSignOut = useCallback(() => {
    forgetGoogleDrive().catch(() => {});
    clearOwedRestoreFor('googleDrive');
    setDriveAccount(null);
  }, []);

  // On Android the folder row stops the device copy outright, since forgetting
  // a picked folder would only hand the runs back to Documents/Veloq.
  const handleRemoveFolder = useCallback(() => {
    if (Platform.OS !== 'android') forgetBackupFolder();
    else if (stopBackupFolder() === false) return;
    clearOwedRestoreFor('folder');
    setFolderName(null);
    setSharedFolder(false);
    setDeviceCopyStopped(true);
  }, []);

  // On is the shared Documents/Veloq, and a phone that cannot write there asks for a folder.
  const handleFolderSwitch = useCallback(
    (on: boolean) => {
      if (!on) {
        handleRemoveFolder();
        return;
      }
      startBackupFolder();
      setDeviceCopyStopped(false);
      const name = getBackupFolderName();
      setFolderName(name);
      setSharedFolder(isBackupFolderOnPhone());
      if (name === null) void handleChooseFolder();
    },
    [handleRemoveFolder, handleChooseFolder]
  );

  // The stored server is the owner's state, so removing it re-renders the row by itself.
  const handleRemoveWebdav = useCallback(async () => {
    await clearWebdavConfig();
    clearOwedRestoreFor('webdav');
  }, []);

  // The sheet saves or removes the server itself. Removing one carrier leaves the switch and the
  // other carriers as they were.
  const handleOpenWebdav = useCallback(async () => {
    await openSheet('sheets/webdav', null);
  }, [openSheet]);

  // The engine lists the destinations that took a backup. The target each was
  // written to is held here, so a stamp for a server, folder or account no
  // longer set up is dropped before the read. A carrier set up or removed
  // changes which stamps apply.
  const backupStatus = useMemo(
    () =>
      readBackupState(() => {
        pruneStaleDestinationStamps();
        return settings.getBackupScreenData();
      }),
    [readBackupState]
  );
  const icloudListed = isIcloudSupported();
  const destinationStamps = useMemo(() => {
    const at = (id: string) => backupStatus?.destinations?.find((d) => d.id === id)?.lastAt ?? null;
    return {
      webdav: webdavSet ? at('webdav') : null,
      folder: folderName ? at('folder') : null,
      googleDrive: driveAccount ? at('googleDrive') : null,
      icloud: icloudListed ? at('icloud') : null,
    };
  }, [backupStatus, webdavSet, folderName, driveAccount, icloudListed]);

  const scopes = useMemo(
    () => ({
      activity: backupStatus?.scopes?.includes(FfiBackupScope.Activity) ?? false,
      wellness: backupStatus?.scopes?.includes(FfiBackupScope.Wellness) ?? false,
    }),
    [backupStatus]
  );
  const origin = useLibraryOrigin();
  const hasWellnessSource = useHasWellnessSource();
  // A scope that is on stays listed, so it can be turned off whatever the source says. The engine
  // also lists it while a file or a profile value holds wellness a backup would carry.
  const wellnessListed =
    hasWellnessSource || scopes.wellness || (backupStatus?.wellnessHeld ?? false);
  const metadataOnly = !scopes.activity && !scopes.wellness;
  // iCloud Drive takes a backup only while the switch is on and nothing but metadata is backed up.
  const icloudActive = icloudListed && icloudOn && metadataOnly;

  // The catch-up's pace is the engine's; the page asks for the faster one and reads the figures again.
  const handleCatchUpFaster = useCallback(() => {
    setCatchUpFaster(true);
    setCatchUpGeneration((generation) => generation + 1);
  }, []);

  // iCloud Drive takes names, sections and settings only, so a scope turned on stops its backups.
  // The athlete is asked once, before the choice is saved.
  const handleScopeChange = useCallback(
    (scope: 'activity' | 'wellness', on: boolean) => {
      const save = () => {
        if (!runSettingCommand(() => setBackupScope(scope, on))) return;
        setScopeGeneration((generation) => generation + 1);
        // A scope turned on can be what first sends health data to a destination.
        if (on) void askHealthBackupNotice(t);
      };
      if (!on || !icloudListed || !icloudOn) {
        save();
        return;
      }
      // With no folder or server holding objects, nothing else takes the scope once iCloud stops.
      const message = objectsHeld
        ? t('backup.scopeIcloudStopsMessage')
        : t('backup.scopeIcloudStopsMessageNothing');
      confirmAction({
        title: t('backup.scopeIcloudStopsTitle'),
        message,
        confirmLabel: t('backup.scopeTurnOn'),
        cancelLabel: t('common.cancel'),
        onConfirm: save,
      });
    },
    [icloudListed, icloudOn, objectsHeld, t]
  );

  const handleIcloudChange = useCallback((on: boolean) => {
    if (setIcloudSwitch(on)) setIcloudOn(on);
  }, []);

  return {
    webdavSet,
    webdavUnread: webdav.unread,
    webdavUrl: webdav.config?.url ?? null,
    folderName,
    sharedFolder,
    deviceCopyStopped,
    autoBackupOn,
    onFolderSwitch: handleFolderSwitch,
    scopes,
    objectsHeld,
    origin,
    metadataOnly,
    wellnessListed,
    icloudListed,
    icloudOn,
    icloudActive,
    onScopeChange: handleScopeChange,
    onIcloudChange: handleIcloudChange,
    driveSupported,
    driveAccount,
    signingInToDrive,
    carrierFailures,
    backupStatus,
    destinationStamps,
    onCatchUpFaster: handleCatchUpFaster,
    handlers: {
      folderChoose: () => void handleChooseFolder(),
      folderChange: () => void handleChooseFolder(),
      folderRemove: handleRemoveFolder,
      driveSignIn: () => void handleGoogleDriveSignIn(),
      driveSignOut: handleGoogleDriveSignOut,
      webdavSetUp: () => void handleOpenWebdav(),
      webdavEdit: () => void handleOpenWebdav(),
      webdavRemove: () => void handleRemoveWebdav(),
    },
  };
}

/** The import, the records it left waiting and what the last restore gave up on. */
export function useBackupRestore() {
  const { t } = useTranslation();
  const restoreRunning = useRef(false);
  const unplacedGeneration = useEngineSubscription(['sections', 'detectionApplied']);
  const [restoreGeneration, setRestoreGeneration] = useState(0);
  const [unplacedRecords, setUnplacedRecords] = useState<FfiUnplacedRecord[]>([]);
  const [unplacedReadError, setUnplacedReadError] = useState(false);
  // What the latest restore gave up on stays told after its notice has gone,
  // since a later pass can add to it.
  const readRestoreDrops = useEngineRead(['sections', 'detectionApplied'], [restoreGeneration]);
  const restoreDrops = useMemo(() => {
    const data = readRestoreDrops(() => settings.getBackupScreenData());
    return data ? restoreDropLines(data, t) : [];
  }, [readRestoreDrops, t]);
  const [resumingImport, setResumingImport] = useState(false);
  // The engine lists a paused import with the waiting records, and it is
  // shown apart from them because Try again is its action, not theirs.
  const importPaused = unplacedRecords.some((record) => record.reason === 'import_paused');
  const waitingRecords = useMemo(
    () =>
      unplacedRecords.filter(
        (record) => record.reason !== 'import_paused' && record.reason !== 'activity_pending'
      ),
    [unplacedRecords]
  );
  // Records waiting on an activity are one fetch, reported once through the
  // shared sync status rather than as a line per record.
  const fetchingActivities = unplacedRecords.some((record) => record.reason === 'activity_pending');
  const syncStatus = useSyncStatus();
  const fetchTotal =
    syncStatus?.state === SyncState.Syncing && syncStatus.step === FfiSyncStep.RecordActivities
      ? syncStatus.stepItemsTotal
      : 0;
  const fetchDone = Math.min(syncStatus?.stepItemsDone ?? 0, fetchTotal);
  useEffect(() => {
    let active = true;
    getUnplacedBackupRecords()
      .then((records) => {
        if (active) {
          setUnplacedRecords(records);
          setUnplacedReadError(false);
        }
      })
      .catch(() => {
        if (active) setUnplacedReadError(true);
      });
    return () => {
      active = false;
    };
  }, [unplacedGeneration, restoreGeneration]);

  const handleResumeImport = useCallback(async () => {
    if (restoreRunning.current) return;
    restoreRunning.current = true;
    setResumingImport(true);
    try {
      const result = await resumeRecordImport();
      if (result) {
        showRestoreNotice(result, t);
      }
    } catch {
      inform({ title: t('backup.notRestoredTitle'), message: t('backup.importPausedError') });
    } finally {
      restoreRunning.current = false;
      setResumingImport(false);
      setRestoreGeneration((generation) => generation + 1);
    }
  }, [t]);

  const handleDiscardImport = useCallback(() => {
    confirmAction({
      title: t('backup.discardImportTitle'),
      message: t('backup.discardImportMessage'),
      confirmLabel: t('backup.discardImport'),
      cancelLabel: t('common.cancel'),
      destructive: true,
      onConfirm: async () => {
        if (restoreRunning.current) return;
        restoreRunning.current = true;
        try {
          await discardRecordImport();
        } catch {
          inform({
            title: t('backup.importNotDiscardedTitle'),
            message: t('backup.discardImportError'),
          });
        } finally {
          restoreRunning.current = false;
          setRestoreGeneration((generation) => generation + 1);
        }
      },
    });
  }, [t]);

  const handleDiscardWaiting = useCallback(() => {
    confirmAction({
      title: t('backup.discardWaitingTitle'),
      message: t('backup.discardWaitingMessage'),
      confirmLabel: t('backup.discardImport'),
      cancelLabel: t('common.cancel'),
      destructive: true,
      onConfirm: async () => {
        if (restoreRunning.current) return;
        restoreRunning.current = true;
        try {
          await discardUnplacedRecords();
        } catch {
          inform({
            title: t('backup.importNotDiscardedTitle'),
            message: t('backup.discardWaitingError'),
          });
        } finally {
          restoreRunning.current = false;
          setRestoreGeneration((generation) => generation + 1);
        }
      },
    });
  }, [t]);

  const { importDatabaseBackup, importing: dbImporting } = useImportDatabaseBackup();
  const handleImportBackup = useCallback(async () => {
    await importDatabaseBackup();
    // Read either way: an import that failed part way is paused, and shows here.
    setRestoreGeneration((generation) => generation + 1);
  }, [importDatabaseBackup]);

  return {
    importPaused,
    waitingRecords,
    fetchingActivities,
    fetchTotal,
    fetchDone,
    unplacedReadError,
    restoreDrops,
    resumingImport,
    dbImporting,
    handleResumeImport,
    handleDiscardImport,
    handleDiscardWaiting,
    handleImportBackup,
  };
}

/** Every part's state together, for the one render that draws all four parts. */
export function useBackupSectionState() {
  const run = useBackupRun();
  const destinations = useBackupDestinations(run.backingUp);
  const restore = useBackupRestore();
  return { run, destinations, restore };
}

export type BackupRunState = ReturnType<typeof useBackupRun>;
export type BackupDestinationsState = ReturnType<typeof useBackupDestinations>;
export type BackupRestoreState = ReturnType<typeof useBackupRestore>;
