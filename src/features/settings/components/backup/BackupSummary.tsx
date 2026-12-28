import React from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Button, NavRow, Row, SectionTitle, StatusLine, SwitchRow, Txt } from '@/shared/ui';
import { Icon } from '@/shared/ui/Icon';
import { RowGroup } from '@/shared/ui/RowGroup';
import { useTheme } from '@/shared/app';
import { colors, darkColors, iconSize } from '@/theme';
import { useBackupRowDate } from '@/features/settings/hooks/useLastBackupTimestamp';
import { backupLeadAction } from '@/features/settings/lib/backup/backupLeadAction';
import { destinationNames } from '@/features/settings/lib/backup/destinationNames';
import { openRecoverySetupStep } from '@/features/settings/lib/backup/recoverySetup';
import { SettingsCard } from '../SettingsCard';
import { settingsStyles } from '../settingsStyles';
import { RecoveryKeyRow } from '../RecoveryKeyRow';
import { BackupStatusLine } from '../BackupStatusLine';
import { CarrierFailure } from './CarrierFailure';
import { CatchUpSection } from './CatchUpSection';
import { ForeignRecordRow, useHoldsForeignRecord } from './ForeignRecordRow';
import { describeBackupRun } from './describeBackupRun';
import { backupStyles as styles } from './backupStyles';
import {
  useBackupDestinations,
  useBackupRun,
  useCarriedMonths,
  type BackupDestinationsState,
  type BackupRunState,
} from './useBackupSectionState';

/** The status of the last run, the switch, the key and the rows to the other pages. */
export function BackupSummaryView({
  run,
  destinations,
}: {
  run: BackupRunState;
  destinations: BackupDestinationsState;
}) {
  const { isDark } = useTheme();
  const { t } = useTranslation();
  const iconColor = isDark ? darkColors.textSecondary : colors.textSecondary;
  const {
    folderName,
    driveAccount,
    webdavSet,
    webdavUrl,
    sharedFolder,
    deviceCopyStopped,
    backupStatus,
    carrierFailures,
    icloudActive,
  } = destinations;

  // Read on focus, so coming back from Destinations or a backup refreshes the row.
  const rowDate = useBackupRowDate();
  const [foreignHeld, setForeignHeld] = useHoldsForeignRecord();
  // An iCloud Drive copy may not have run yet, so an iPhone with it active names its places.
  const onlyOnPhone = rowDate?.kind === 'phoneOnly' && !icloudActive;
  const otherPlaces = icloudActive || driveAccount !== null || webdavSet || folderName !== null;
  // A stopped device copy writes nothing on the phone, so it is no place, and with nothing else set
  // up the page says so and leads to Destinations.
  const destinationsSubtitle =
    deviceCopyStopped && !otherPlaces
      ? t('backup.noPlaceSet')
      : onlyOnPhone
        ? t('backup.onPhoneOnly')
        : destinationNames(
            t,
            [
              ...(deviceCopyStopped ? [] : ['device']),
              ...(icloudActive ? ['icloud'] : []),
              ...(folderName ? ['folder'] : []),
              ...(driveAccount ? ['googleDrive'] : []),
              ...(webdavSet ? ['webdav'] : []),
            ],
            true
          );

  const runStatus = describeBackupRun(t, run.backupResult, run.backupError, run.runResult, {
    webdav: webdavUrl ?? '',
    folder: folderName ?? '',
    googleDrive: driveAccount ?? '',
    sharedFolder,
  });

  const ridesLeftOut = backupStatus?.ridesNoSourceReturns ?? 0;
  // With activity data on and no folder or server set up to hold it, nothing sends the activities.
  const activitiesUnsent = destinations.scopes.activity && !destinations.objectsHeld;
  const autoBackupScope = activitiesUnsent
    ? t('backup.autoBackupScopeNone')
    : destinations.scopes.activity
      ? t('backup.autoBackupScopeRides')
      : ridesLeftOut > 0
        ? t('backup.autoBackupScopeMetadataLeaves', { count: ridesLeftOut })
        : t('backup.autoBackupScope');

  // Until the key's status is read, the lead is Back up now: a run that finds
  // the key unsaved opens the key step itself.
  const lead = backupLeadAction({
    keySaved: run.keyStatus?.saved ?? true,
    running: run.backingUp,
    kind: 'backup',
  });

  return (
    <>
      <SectionTitle level="group" style={settingsStyles.groupLabel}>
        {t('backup.sectionStatus')}
      </SectionTitle>
      <SettingsCard>
        <RowGroup>
          <Row
            action={
              lead === 'saveKey' ? (
                <Button
                  testID="backup-save-key-button"
                  label={t('backup.pausedForKeyAction')}
                  variant="primary"
                  size="sm"
                  onPress={() => void openRecoverySetupStep()}
                />
              ) : (
                <Button
                  testID="backup-now-button"
                  label={lead === 'cancel' ? t('common.cancel') : t('backup.backupNow')}
                  variant="secondary"
                  size="sm"
                  onPress={run.handleBackupNow}
                />
              )
            }
          >
            <Icon name="history" size={iconSize.lg} color={iconColor} />
            <View style={styles.fill}>
              <BackupStatusLine
                testID="backup-last-run-text"
                status={backupStatus}
                failures={carrierFailures}
                onTryAgain={run.handleBackupNow}
                running={run.backingUp}
                monthsShown={!activitiesUnsent}
              />
              {lead === 'saveKey' ? (
                run.autoEnabled && run.pausedForKey ? (
                  <StatusLine tone="info" message={t('backup.pausedForKey')}>
                    <Txt testID="backup-paused-for-key" role="caption" tone="danger">
                      {t('backup.pausedForKey')}
                    </Txt>
                  </StatusLine>
                ) : (
                  <Txt testID="backup-recovery-key-consequence" role="caption" tone="secondary">
                    {t('backup.recoveryKeyConsequence')}
                  </Txt>
                )
              ) : null}
              {foreignHeld ? (
                <StatusLine tone="info" message={t('backup.foreignRecordHeld')}>
                  <Txt testID="backup-foreign-held" role="caption" tone="danger">
                    {t('backup.foreignRecordHeld')}
                  </Txt>
                </StatusLine>
              ) : carrierFailures.device ? (
                <CarrierFailure
                  failure={carrierFailures.device}
                  slot="device"
                  testID="backup-device-failure"
                />
              ) : null}
              {carrierFailures.key ? (
                <CarrierFailure
                  failure={carrierFailures.key}
                  slot="key"
                  testID="backup-key-read-failure"
                />
              ) : null}
              {run.backupStopped ? (
                <StatusLine tone="info" message={t('backup.stoppedForNow')}>
                  <Txt testID="backup-stopped" role="caption" tone="secondary">
                    {t('backup.stoppedForNow')}
                  </Txt>
                </StatusLine>
              ) : null}
              {run.backupCancelled ? (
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
          </Row>
          <SwitchRow
            icon="cloud-sync-outline"
            title={t('backup.autoBackup')}
            description={autoBackupScope}
            descriptionTestID="backup-holds"
            value={run.autoEnabled}
            onValueChange={run.handleToggleAutoBackup}
            testID="backup-auto-switch"
          />
          {foreignHeld ? <ForeignRecordRow onAnswered={() => setForeignHeld(false)} /> : null}
          <RecoveryKeyRow status={run.keyStatus} />
        </RowGroup>
      </SettingsCard>

      <CatchUpSection catchUp={backupStatus?.catchUp} onFaster={destinations.onCatchUpFaster} />

      <SettingsCard>
        <RowGroup>
          <NavRow
            testID="backup-destinations-row"
            icon="cloud-sync-outline"
            title={t('backup.sectionDestinations')}
            subtitle={destinationsSubtitle}
            onPress={() => router.push('/backup-destinations')}
          />
          <NavRow
            testID="backup-restore-row"
            icon="backup-restore"
            title={t('backup.sectionRestore')}
            onPress={() => router.push('/backup-restore')}
          />
          <NavRow
            testID="backup-export-row"
            icon="database-export-outline"
            title={t('backup.sectionExport')}
            onPress={() => router.push('/backup-export')}
          />
        </RowGroup>
      </SettingsCard>
    </>
  );
}

export function BackupSummary() {
  const run = useBackupRun();
  const destinations = useBackupDestinations(run.backingUp, useCarriedMonths(run.backingUp));
  return <BackupSummaryView run={run} destinations={destinations} />;
}
