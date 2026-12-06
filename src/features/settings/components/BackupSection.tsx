import React, { useMemo, useState, useCallback, useEffect, useRef } from 'react';
import { Platform, View, StyleSheet, type ViewInstance } from 'react-native';
import { Text } from 'react-native-paper';
import {
  Button,
  Card,
  NavRow,
  ProgressRow,
  Row,
  SectionTitle,
  StatusLine,
  SwitchRow,
  Txt,
  textStyle,
} from '@/shared/ui';
import { ButtonRow } from '@/shared/ui/ButtonRow';
import { Icon } from '@/shared/ui/Icon';
import { RowDivider, RowGroup } from '@/shared/ui/RowGroup';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { SyncState, FfiSyncStep, settings } from 'veloqrs';
import type { FfiUnplacedRecord } from 'veloqrs';
import {
  useExportRecordBackup,
  useImportDatabaseBackup,
} from '@/features/settings/hooks/exportIndex';
import { useTheme } from '@/shared/app';
import { useSyncStatus } from '@/shared/native/useSyncStatus';
import { useEngineRead, useEngineSubscription } from '@/shared/native/useEngineSubscription';
import {
  isAutoBackupEnabled,
  setAutoBackupEnabled,
  turnOnAutoBackup,
  pruneStaleDestinationStamps,
  getUnplacedBackupRecords,
  getBackupFailures,
  failureMessageKey,
  performBackup,
  pickBackupFolder,
  getBackupFolderName,
  forgetBackupFolder,
  isSharedBackupFolder,
  stopBackupFolder,
  getWebdavConfig,
  icloudBackupState,
  isIcloudBackupOn,
  isIcloudSupported,
  setIcloudBackupOn,
  type BackupFailure,
  type BackupRunResult,
  type IcloudBackupState,
} from '@/features/settings/lib/autobackup';
import {
  cancelRecordBackup,
  discardRecordImport,
  discardUnplacedRecords,
  resumeRecordImport,
  type ExportForm,
} from '@/features/settings/lib/backup';
import { engineErrorTag } from '@/shared/native/engineError';
import {
  forgetGoogleDrive,
  getGoogleDriveAccount,
  isGoogleDriveSupported,
  loadGoogleDriveAccount,
  signInToGoogleDrive,
} from '@/features/settings/lib/autobackup/backends/googleDriveBackend';
import { onBackupCarrierSignedIn } from '@/features/settings/lib/autobackup/autoBackup';
import { colors, darkColors, iconSize, spacing } from '@/theme';
import { settingsStyles } from './settingsStyles';
import { useSheetOpener } from '@/shared/app/sheetRequest';
import { InfoButton } from './InfoButton';
import { RecoveryKeyRow } from './RecoveryKeyRow';
import { openRecoverySetupStep } from '@/features/settings/lib/recoverySetup';
import { ExportPrivacyRow } from './ExportPrivacyRow';
import {
  WebdavConfigForm,
  type WebdavCommit,
  type WebdavConfigFormHandle,
} from './WebdavConfigForm';
import { describeBackupFailure } from '@/features/settings/lib/backupFailure';
import { formatFullDate } from '@/shared/format/format';
import { confirmAction, inform } from '@/shared/ui/dialog';
import { restoreDropLines, showRestoreNotice } from '@/features/settings/lib/restoreNotice';
import { BackupStatusLine } from './BackupStatusLine';
import { carrierName } from '@/features/settings/lib/restorePoints';
import { router } from 'expo-router';

/** Back Up Now: every carrier, whatever the schedule says. */
const forcedBackup = () => performBackup(true);

interface BackupRunStatus {
  tone: 'error' | 'success';
  spoken: (string | null)[];
  saved: string[] | null;
  carriers: { id: string; state: 'failed' | 'owed'; lines: string[] }[];
  error: string | null;
}

/**
 * What the last Back Up Now left to say: where it was saved, each carrier it
 * did not reach, or the error. One announcement for the lot, assertive when
 * any part of it failed.
 */
function describeBackupRun(
  t: TFunction,
  result: 'success' | 'error' | null,
  error: string | null,
  run: BackupRunResult | null,
  destinations: { webdav: string; folder: string; googleDrive: string; sharedFolder: boolean }
): BackupRunStatus | null {
  if (result === 'error') {
    return { tone: 'error', spoken: [error], saved: null, carriers: [], error };
  }
  if (result !== 'success') return null;
  const carriers = run?.carriers;
  const folderWritten = carriers?.folder?.status === 'written';
  // On Android the folder is the device copy, so a zip it took is named there
  // rather than as Veloq's own storage, which the platform deletes with the app.
  const savedLocally = Platform.OS !== 'android' || !folderWritten;
  const saved = [
    ...(savedLocally ? [t('backup.recordSavedLocal')] : []),
    ...(carriers?.webdav?.status === 'written'
      ? [t('backup.recordSavedWebdav', { destination: destinations.webdav })]
      : []),
    ...(folderWritten
      ? [
          t(
            destinations.sharedFolder
              ? 'backup.recordSavedSharedFolder'
              : 'backup.recordSavedFolder',
            { destination: destinations.folder }
          ),
        ]
      : []),
    ...(carriers?.googleDrive?.status === 'written'
      ? [t('backup.recordSavedGoogleDrive', { destination: destinations.googleDrive })]
      : []),
    ...(carriers?.icloud?.status === 'written' ? [t('backup.recordSavedIcloud')] : []),
  ];
  const missed: BackupRunStatus['carriers'] = [];
  for (const [id, outcome] of Object.entries(carriers ?? {})) {
    const notWritten = t('backup.carrierNotWritten', { destination: carrierName(t, id) });
    if (outcome.status === 'failed') {
      const kind = outcome.kind === 'unknown' ? 'transport' : outcome.kind;
      missed.push({ id, state: 'failed', lines: [notWritten, t(failureMessageKey(kind))] });
    } else if (outcome.status === 'skipped' && outcome.reason === 'no-radio') {
      missed.push({ id, state: 'owed', lines: [notWritten, t('backup.carrierSentWhenOnline')] });
    }
  }
  return {
    tone: missed.length > 0 ? 'error' : 'success',
    spoken: [...saved, ...missed.flatMap((carrier) => carrier.lines)],
    saved,
    carriers: missed,
    error: null,
  };
}

/** The failure a carrier's last run left, in words the athlete can act on. */
function CarrierFailure({
  failure,
  testID,
}: {
  failure: BackupFailure | undefined;
  testID: string;
}) {
  const { t } = useTranslation();
  if (!failure) return null;
  return (
    <Txt testID={testID} role="caption" tone="danger">
      {t('backup.lastAttemptFailed', {
        date: formatFullDate(new Date(failure.at)),
      })}
      {'\n'}
      {t(failureMessageKey(failure.kind))}
    </Txt>
  );
}

/** When one destination last took a backup, or that it has not yet. */
function DestinationLastBackup({ at, testID }: { at: number | null; testID: string }) {
  const { t } = useTranslation();
  return (
    <Txt testID={testID} role="caption" tone="secondary">
      {at === null
        ? t('backup.lastBackupNever')
        : t('backup.lastBackup', { date: formatFullDate(new Date(at)) })}
    </Txt>
  );
}

/**
 * Which page of the backup screen to render: the summary, or one page behind a
 * row. `all` renders every page together so one test can drive every control.
 */
type BackupPart = 'summary' | 'destinations' | 'export' | 'restore' | 'all';

export function BackupSection({ part = 'summary' }: { part?: BackupPart } = {}) {
  const { isDark } = useTheme();
  const { t } = useTranslation();

  // Auto-backup state
  const [autoEnabled, setAutoEnabled] = useState(() => isAutoBackupEnabled());
  const [backingUp, setBackingUp] = useState(false);
  const [backupResult, setBackupResult] = useState<'success' | 'error' | null>(null);
  const [backupError, setBackupError] = useState<string | null>(null);
  // The athlete stopped the last Back Up Now. Kept until the next one starts.
  const [backupCancelled, setBackupCancelled] = useState(false);
  const [webdavSet, setWebdavSet] = useState(() => getWebdavConfig() !== null);
  const [folderName, setFolderName] = useState(() => getBackupFolderName());
  const [sharedFolder, setSharedFolder] = useState(() => isSharedBackupFolder());
  const driveSupported = isGoogleDriveSupported();
  const [driveAccount, setDriveAccount] = useState(() =>
    driveSupported ? getGoogleDriveAccount() : null
  );
  const [signingInToDrive, setSigningInToDrive] = useState(false);
  const icloudSupported = isIcloudSupported();
  const [icloudOn, setIcloudOn] = useState(() => icloudSupported && isIcloudBackupOn());
  const [icloudState, setIcloudState] = useState<IcloudBackupState | null>(null);
  // Moves when a sign-in clears a carrier's failure or pays a copy it was owed,
  // which no backup on this screen did.
  const [carrierGeneration, setCarrierGeneration] = useState(0);
  const [runResult, setRunResult] = useState<BackupRunResult | null>(null);
  const restoreRunning = useRef(false);
  // A backup on this screen, a sign-in that clears a failure or pays an owed
  // copy, or a carrier set up or removed (which changes which stamps apply) is
  // the only thing that moves either value, so those are the keys both reads
  // are taken on.
  const readBackupState = useEngineRead(
    [],
    [backingUp, carrierGeneration, webdavSet, folderName, driveAccount, icloudOn]
  );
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
  // Whether iCloud can be written to is the phone's to say, and is read again
  // whenever the athlete turns the destination back on.
  useEffect(() => {
    let active = true;
    if (icloudSupported) {
      icloudBackupState().then((state) => {
        if (active) setIcloudState(state);
      });
    }
    return () => {
      active = false;
    };
  }, [icloudSupported, icloudOn]);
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

  // Every action that reads the WebDAV details stores what the form shows
  // first, since a tap that leaves a field with focus skips its blur.
  const webdavForm = useRef<WebdavConfigFormHandle>(null);
  const commitWebdav = useCallback(
    async (): Promise<WebdavCommit> => (await webdavForm.current?.commit()) ?? { kind: 'empty' },
    []
  );

  const describeBackupError = useCallback(
    (error: unknown): string => {
      const described = describeBackupFailure(error);
      return described.kind === 'key' ? t(described.key) : described.message;
    },
    [t]
  );

  const runBackup = useCallback(
    async (start = forcedBackup) => {
      setBackingUp(true);
      setBackupResult(null);
      setBackupError(null);
      setBackupCancelled(false);
      setRunResult(null);
      try {
        // A half-typed server is a destination the athlete meant to include, so
        // its refusal stops the run rather than leaving WebDAV quietly out.
        const committed = await commitWebdav();
        if (committed.kind === 'refused') {
          setBackupResult('error');
          setBackupError(committed.message);
          // A switch turned on that never reached the run left the setting as it was.
          setAutoEnabled(isAutoBackupEnabled());
          return;
        }
        const result = await start();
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
        setBackingUp(false);
      }
    },
    [commitWebdav, describeBackupError, t]
  );

  const handleToggleAutoBackup = useCallback(
    async (value: boolean) => {
      setAutoEnabled(value);
      if (!value) {
        setAutoBackupEnabled(false);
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
      cancelRecordBackup();
      return;
    }
    await runBackup();
  }, [backingUp, runBackup]);

  // The history screen lists what each destination holds, so the WebDAV details
  // the form shows are stored first. A refusal keeps the athlete on this screen.
  const handleOpenHistory = useCallback(async () => {
    const committed = await commitWebdav();
    if (committed.kind === 'refused') {
      inform({ title: t('backup.notListedTitle'), message: committed.message });
      return;
    }
    router.push('/backup-history');
  }, [commitWebdav, t]);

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

  // Removing one carrier leaves the switch and the other carriers as they were.
  const handleWebdavChanged = useCallback(() => {
    setWebdavSet(getWebdavConfig() !== null);
  }, []);

  const handleChooseFolder = useCallback(async () => {
    try {
      const picked = await pickBackupFolder();
      if (picked !== null) {
        setFolderName(picked);
        setSharedFolder(false);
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
    setDriveAccount(null);
  }, []);

  // Turning iCloud off leaves its backups where they are.
  const handleToggleIcloud = useCallback((value: boolean) => {
    setIcloudBackupOn(value);
    setIcloudOn(value);
  }, []);

  // On Android the folder row stops the device copy outright, since forgetting
  // a picked folder would only hand the runs back to Documents/Veloq.
  const handleRemoveFolder = useCallback(() => {
    if (Platform.OS === 'android') stopBackupFolder();
    else forgetBackupFolder();
    setFolderName(null);
    setSharedFolder(false);
  }, []);

  const exportAnchor = useRef<ViewInstance>(null);
  const {
    exportRecordBackup,
    cancel: cancelRecordExport,
    cancelled: recordExportCancelled,
    exporting: dbExporting,
    stillRunning: exportStillRunning,
  } = useExportRecordBackup(exportAnchor);
  const openSheet = useSheetOpener();
  const chooseExportForm = useCallback(async () => {
    const chosen = await openSheet<null, ExportForm>('sheets/export-form', null);
    if (chosen.kind === 'selected') void exportRecordBackup(chosen.value);
  }, [openSheet, exportRecordBackup]);
  const { importDatabaseBackup, importing: dbImporting } = useImportDatabaseBackup();
  const handleImportBackup = useCallback(async () => {
    await importDatabaseBackup();
    // Read either way: an import that failed part way is paused, and shows here.
    setRestoreGeneration((generation) => generation + 1);
  }, [importDatabaseBackup]);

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
  const destinationStamps = useMemo(() => {
    const at = (id: string) => backupStatus?.destinations?.find((d) => d.id === id)?.lastAt ?? null;
    return {
      webdav: webdavSet ? at('webdav') : null,
      folder: folderName ? at('folder') : null,
      googleDrive: driveAccount ? at('googleDrive') : null,
      icloud: icloudOn ? at('icloud') : null,
    };
  }, [backupStatus, webdavSet, folderName, driveAccount, icloudOn]);

  const iconColor = isDark ? darkColors.textSecondary : colors.textSecondary;
  const labelStyle = [settingsStyles.actionRowText, isDark && settingsStyles.textLight];
  const detailStyle = textStyle('caption', 'secondary', isDark);
  const divider = <RowDivider />;

  const destinationNames = [
    t('backup.statusDevice'),
    ...(icloudOn ? [carrierName(t, 'icloud')] : []),
    ...(folderName ? [carrierName(t, 'folder')] : []),
    ...(driveAccount ? [carrierName(t, 'googleDrive')] : []),
    ...(webdavSet ? [carrierName(t, 'webdav')] : []),
  ].join(', ');

  const runStatus = describeBackupRun(t, backupResult, backupError, runResult, {
    webdav: getWebdavConfig()?.url ?? '',
    folder: folderName ?? '',
    googleDrive: driveAccount ?? '',
    sharedFolder,
  });

  return (
    <>
      {part === 'summary' || part === 'all' ? (
        <>
          <SectionTitle level="group">{t('backup.sectionStatus')}</SectionTitle>
          <Card variant="flat" padding="none">
            <Row>
              <Icon name="history" size={iconSize.lg} color={iconColor} />
              <View style={styles.fill}>
                <BackupStatusLine
                  testID="backup-last-run-text"
                  status={backupStatus}
                  running={backingUp}
                />
                {carrierFailures.device ? (
                  <CarrierFailure failure={carrierFailures.device} testID="backup-device-failure" />
                ) : null}
                {backupCancelled ? (
                  <StatusLine tone="info" message={t('common.cancelled')}>
                    <Txt testID="backup-cancelled" role="caption" tone="secondary">
                      {t('common.cancelled')}
                    </Txt>
                  </StatusLine>
                ) : null}
                {runStatus ? (
                  <StatusLine tone={runStatus.tone} message={runStatus.spoken}>
                    {runStatus.saved ? (
                      <Txt
                        testID="backup-success-message"
                        role="caption"
                        style={[styles.success, isDark && styles.successDark]}
                      >
                        {runStatus.saved.join('\n')}
                      </Txt>
                    ) : null}
                    {runStatus.carriers.map((carrier) => (
                      <Txt
                        key={carrier.id}
                        testID={`backup-carrier-${carrier.state}-${carrier.id}`}
                        role="caption"
                        tone="danger"
                      >
                        {carrier.lines.join('\n')}
                      </Txt>
                    ))}
                    {runStatus.error !== null && (
                      <Txt testID="backup-error-message" role="caption" tone="danger">
                        {runStatus.error}
                      </Txt>
                    )}
                  </StatusLine>
                ) : null}
              </View>
              <Button
                testID="backup-now-button"
                label={backingUp ? t('common.cancel') : t('backup.backupNow')}
                variant="secondary"
                size="sm"
                onPress={handleBackupNow}
              />
            </Row>
          </Card>

          <Card variant="flat" padding="none">
            <RowGroup>
              <SwitchRow
                icon="cloud-sync-outline"
                title={t('backup.autoBackup')}
                description={t('backup.autoBackupScope')}
                descriptionTestID="backup-holds"
                value={autoEnabled}
                onValueChange={handleToggleAutoBackup}
                testID="backup-auto-switch"
              />
              <RecoveryKeyRow />
            </RowGroup>
          </Card>

          <Card variant="flat" padding="none">
            <RowGroup>
              <NavRow
                testID="backup-restore-row"
                icon="backup-restore"
                title={t('backup.sectionRestore')}
                onPress={() => router.push('/backup-restore')}
              />
              <NavRow
                testID="backup-destinations-row"
                icon="cloud-sync-outline"
                title={t('backup.sectionDestinations')}
                subtitle={destinationNames}
                onPress={() => router.push('/backup-destinations')}
              />
              <NavRow
                testID="backup-export-row"
                icon="database-export-outline"
                title={t('backup.sectionExport')}
                onPress={() => router.push('/backup-export')}
              />
            </RowGroup>
          </Card>
        </>
      ) : null}

      {part === 'destinations' || part === 'all' ? (
        <>
          {/* Neither platform's own backup gets a row: Android's is off for the app, and on
          iPhone the cloud backup named is iCloud Drive, which Veloq writes and can list. */}
          <Card variant="flat" padding="none">
            {icloudSupported ? (
              <>
                <View testID="backup-carrier-icloud">
                  <SwitchRow
                    icon="apple-icloud"
                    title={t('backup.carrierIcloud')}
                    description={t('backup.carrierIcloudDescription')}
                    value={icloudOn}
                    onValueChange={handleToggleIcloud}
                    testID="backup-icloud-switch"
                  />
                  {icloudOn ? (
                    <View style={styles.failure}>
                      {icloudState === 'unavailable' ? (
                        <Txt testID="backup-icloud-unavailable" role="caption" tone="danger">
                          {t(failureMessageKey('icloud_unavailable'))}
                        </Txt>
                      ) : (
                        <DestinationLastBackup
                          at={destinationStamps.icloud}
                          testID="backup-carrier-last-icloud"
                        />
                      )}
                      <CarrierFailure
                        failure={carrierFailures.icloud}
                        testID="backup-carrier-failure-icloud"
                      />
                    </View>
                  ) : null}
                </View>
              </>
            ) : null}
            {icloudSupported ? divider : null}
            <View testID="backup-carrier-folder">
              <Row>
                <Icon name="folder-outline" size={iconSize.lg} color={iconColor} />
                <View style={styles.fill}>
                  <Text style={labelStyle}>{t('backup.carrierFolder')}</Text>
                  <Txt role="caption" tone="secondary">
                    {folderName ?? t('backup.carrierFolderNone')}
                  </Txt>
                  {folderName ? (
                    <DestinationLastBackup
                      at={destinationStamps.folder}
                      testID="backup-carrier-last-folder"
                    />
                  ) : null}
                </View>
                {folderName ? (
                  <Button
                    testID={
                      Platform.OS === 'android' ? 'backup-folder-stop' : 'backup-folder-remove'
                    }
                    label={
                      Platform.OS === 'android'
                        ? t('backup.carrierFolderStop')
                        : t('backup.carrierFolderRemove')
                    }
                    variant="ghost"
                    size="sm"
                    onPress={handleRemoveFolder}
                  />
                ) : null}
                <Button
                  testID="backup-folder-choose"
                  label={
                    folderName ? t('backup.carrierFolderChange') : t('backup.carrierFolderChoose')
                  }
                  variant="secondary"
                  size="sm"
                  onPress={handleChooseFolder}
                />
              </Row>
              {carrierFailures.folder ? (
                <View style={styles.failure}>
                  <CarrierFailure
                    failure={carrierFailures.folder}
                    testID="backup-carrier-failure-folder"
                  />
                </View>
              ) : null}
            </View>
            {driveSupported ? (
              <>
                {divider}
                <View testID="backup-carrier-google-drive">
                  <Row>
                    <Icon name="google-drive" size={iconSize.lg} color={iconColor} />
                    <View style={styles.fill}>
                      <Text style={labelStyle}>{t('backup.carrierGoogleDrive')}</Text>
                      <Txt testID="backup-google-drive-account" role="caption" tone="secondary">
                        {driveAccount ?? t('backup.carrierGoogleDriveNone')}
                      </Txt>
                      {driveAccount ? (
                        <DestinationLastBackup
                          at={destinationStamps.googleDrive}
                          testID="backup-carrier-last-google-drive"
                        />
                      ) : null}
                    </View>
                    {driveAccount ? (
                      <Button
                        testID="backup-google-drive-sign-out"
                        label={t('backup.carrierGoogleDriveSignOut')}
                        variant="ghost"
                        size="sm"
                        onPress={handleGoogleDriveSignOut}
                        disabled={signingInToDrive}
                      />
                    ) : null}
                    {(!driveAccount || carrierFailures.googleDrive?.kind === 'signin') && (
                      <Button
                        testID="backup-google-drive-sign-in"
                        label={t('backup.carrierGoogleDriveSignIn')}
                        variant="secondary"
                        size="sm"
                        onPress={handleGoogleDriveSignIn}
                        loading={signingInToDrive}
                      />
                    )}
                  </Row>
                  {driveAccount && carrierFailures.googleDrive ? (
                    <View style={styles.failure}>
                      <CarrierFailure
                        failure={carrierFailures.googleDrive}
                        testID="backup-carrier-failure-google-drive"
                      />
                    </View>
                  ) : null}
                  <View style={styles.failure}>
                    <Txt role="caption" tone="secondary">
                      {t('backup.carrierGoogleDriveDescription')}
                    </Txt>
                  </View>
                </View>
              </>
            ) : null}
            {divider}
            <View testID="backup-carrier-webdav">
              <Row>
                <Icon name="server-network" size={iconSize.lg} color={iconColor} />
                <View style={styles.fill}>
                  <Text style={labelStyle}>{t('backup.backendWebdav')}</Text>
                  {webdavSet ? (
                    <DestinationLastBackup
                      at={destinationStamps.webdav}
                      testID="backup-carrier-last-webdav"
                    />
                  ) : null}
                </View>
              </Row>
              {carrierFailures.webdav ? (
                <View style={styles.failure}>
                  <CarrierFailure
                    failure={carrierFailures.webdav}
                    testID="backup-carrier-failure-webdav"
                  />
                </View>
              ) : null}
              <WebdavConfigForm
                ref={webdavForm}
                onConfigChange={handleWebdavChanged}
                onRemoved={handleWebdavChanged}
              />
            </View>
          </Card>
        </>
      ) : null}

      {part === 'export' || part === 'all' ? (
        <>
          <Card variant="flat" padding="none">
            <Row
              ref={exportAnchor}
              testID="backup-export-button"
              behaviour="act"
              onPress={() => void chooseExportForm()}
              accessibilityLabel={dbExporting ? t('backup.exporting') : t('backup.exportBackup')}
              disabled={dbExporting}
              accessory={
                <InfoButton
                  testID="backup-info-export"
                  title={t('backup.exportBackup')}
                  message={t('backup.exportInfo')}
                />
              }
            >
              <Icon name="database-export-outline" size={iconSize.lg} color={iconColor} />
              <Text style={labelStyle}>
                {dbExporting ? t('backup.exporting') : t('backup.exportBackup')}
              </Text>
            </Row>
            {exportStillRunning ? (
              <Row>
                <View style={styles.fill}>
                  <StatusLine tone="pending" message={t('settings.stillRunning')}>
                    <Txt testID="backup-export-still-running" role="caption" tone="secondary">
                      {t('settings.stillRunning')}
                    </Txt>
                  </StatusLine>
                </View>
                <Button
                  testID="backup-export-cancel"
                  label={t('common.cancel')}
                  variant="secondary"
                  size="sm"
                  onPress={cancelRecordExport}
                />
              </Row>
            ) : null}
            {recordExportCancelled && !dbExporting ? (
              <Row>
                <StatusLine tone="info" message={t('common.cancelled')}>
                  <Txt testID="backup-export-cancelled" role="caption" tone="secondary">
                    {t('common.cancelled')}
                  </Txt>
                </StatusLine>
              </Row>
            ) : null}
            {divider}
            <ExportPrivacyRow />
          </Card>
        </>
      ) : null}

      {part === 'restore' || part === 'all' ? (
        <>
          <Card variant="flat" padding="none">
            <Row
              testID="backup-import-button"
              behaviour="act"
              onPress={handleImportBackup}
              accessibilityLabel={dbImporting ? t('backup.importing') : t('backup.importBackup')}
              disabled={dbImporting}
              busy={dbImporting}
            >
              <Icon name="database-import-outline" size={iconSize.lg} color={iconColor} />
              <Text style={labelStyle}>
                {dbImporting ? t('backup.importing') : t('backup.importBackup')}
              </Text>
            </Row>
            {importPaused ? (
              <>
                {divider}
                <Row>
                  <Icon name="pause-circle-outline" size={iconSize.lg} color={iconColor} />
                  <View style={styles.fill}>
                    <Text testID="backup-import-paused" style={labelStyle}>
                      {t('backup.importPaused')}
                    </Text>
                    <ButtonRow
                      actions={[
                        {
                          testID: 'backup-import-resume-button',
                          label: t('common.retry'),
                          variant: 'secondary',
                          size: 'sm',
                          onPress: handleResumeImport,
                          loading: resumingImport,
                        },
                        {
                          testID: 'backup-import-discard-button',
                          label: t('backup.discardImport'),
                          variant: 'ghost',
                          size: 'sm',
                          onPress: handleDiscardImport,
                          disabled: resumingImport,
                        },
                      ]}
                    />
                  </View>
                </Row>
              </>
            ) : null}
            {fetchingActivities ? (
              <>
                {divider}
                <Row testID="backup-restore-fetch">
                  <Icon name="download-outline" size={iconSize.lg} color={iconColor} />
                  <ProgressRow
                    label={t('backup.unplacedActivityPending')}
                    done={fetchDone}
                    total={fetchTotal}
                    counts={`${fetchDone}/${fetchTotal}`}
                    countsTestID="backup-restore-fetch-counts"
                    barTestID="backup-restore-fetch-progress"
                    labelStyle={labelStyle}
                    detailStyle={detailStyle}
                  />
                </Row>
              </>
            ) : null}
            {waitingRecords.length > 0 && (
              <>
                {divider}
                <Row testID="backup-unplaced-records">
                  <Icon name="timer-sand" size={iconSize.lg} color={iconColor} />
                  <View style={styles.fill}>
                    <Text style={labelStyle}>
                      {t('backup.unplacedRecords', { count: waitingRecords.length })}
                    </Text>
                    <View style={styles.actions}>
                      <Button
                        testID="backup-unplaced-discard-button"
                        label={t('backup.discardImport')}
                        variant="ghost"
                        size="sm"
                        onPress={handleDiscardWaiting}
                      />
                    </View>
                  </View>
                </Row>
              </>
            )}
            {restoreDrops.length > 0 && (
              <>
                {divider}
                <Row testID="backup-restore-drops">
                  <Icon name="information-outline" size={iconSize.lg} color={iconColor} />
                  <View style={styles.fill}>
                    {restoreDrops.map((line) => (
                      <Text key={line} style={labelStyle}>
                        {line}
                      </Text>
                    ))}
                  </View>
                </Row>
              </>
            )}
            {unplacedReadError ? (
              <Row>
                <Txt testID="backup-unplaced-read-error" role="caption" tone="danger">
                  {t('backup.unplacedReadError')}
                </Txt>
              </Row>
            ) : null}
            {divider}
            <Row
              testID="backup-history-button"
              behaviour="act"
              onPress={handleOpenHistory}
              accessibilityLabel={t('backup.history')}
              accessory={
                <InfoButton
                  testID="backup-info-restore"
                  title={t('backup.history')}
                  message={t('backup.restoreInfo')}
                />
              }
            >
              <Icon name="cloud-download-outline" size={iconSize.lg} color={iconColor} />
              <Text style={labelStyle}>{t('backup.history')}</Text>
            </Row>
          </Card>
        </>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
  },
  actions: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  failure: {
    paddingHorizontal: spacing.md,
    paddingBottom: spacing.sm,
  },
  success: {
    color: colors.successText,
  },
  successDark: {
    color: darkColors.successText,
  },
});
