import React from 'react';
import { Platform, View } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import type { LibraryOrigin } from '@/shared/app/source/libraryOrigin';
import { Row, SwitchRow, Txt, SectionTitle, textStyle } from '@/shared/ui';
import { Icon } from '@/shared/ui/Icon';
import { RowDivider, RowGroup } from '@/shared/ui/RowGroup';
import { useTheme } from '@/shared/app';
import { colors, darkColors, iconSize } from '@/theme';
import { destinationActions } from '@/features/settings/lib/backup/backupDestinationActions';
import { SettingsCard } from '../SettingsCard';
import { settingsStyles } from '../settingsStyles';
import { objectFailureId } from '@/features/settings/lib/autobackup';
import { CarrierFailure } from './CarrierFailure';
import { DestinationActionsControl } from './DestinationActionsControl';
import { DestinationLastBackup } from './DestinationLastBackup';
import { RetiredKeyHolds } from './RetiredKeyHolds';
import { backupStyles as styles } from './backupStyles';
import { useBackupDestinations, type BackupDestinationsState } from './useBackupSectionState';

/**
 * What the always-backed-up caption says about rides: which connected source sends them again,
 * named, and how many it does not hold while activity data is off. A library with no such source
 * promises nothing.
 */
function metadataCaption(
  t: TFunction,
  origin: LibraryOrigin,
  activityOn: boolean,
  ridesNotOnIntervals: number
): string {
  const source = origin.intervals
    ? t('sources.kind.intervals')
    : origin.garmin
      ? t('sources.kind.garmin')
      : null;
  const lost = !activityOn && ridesNotOnIntervals > 0;
  if (source === null) {
    return lost
      ? t('backup.scopeMetadataCaptionLostNone', { count: ridesNotOnIntervals })
      : t('backup.scopeMetadataCaption');
  }
  return lost
    ? t('backup.scopeMetadataCaptionLost', { count: ridesNotOnIntervals, source })
    : t('backup.scopeMetadataCaptionFrom', { source });
}

/** The folder, Google Drive and WebDAV rows, each with its last backup and failure. */
export function BackupDestinationsView({
  destinations,
}: {
  destinations: BackupDestinationsState;
}) {
  const { isDark } = useTheme();
  const { t } = useTranslation();
  const iconColor = isDark ? darkColors.textSecondary : colors.textSecondary;
  const labelStyle = [textStyle('body', 'primary', isDark), settingsStyles.actionRowFill];
  const {
    folderName,
    driveSupported,
    driveAccount,
    signingInToDrive,
    webdavSet,
    webdavUnread,
    carrierFailures,
    destinationStamps,
    scopes,
    origin,
    metadataOnly,
    wellnessListed,
    icloudListed,
    icloudOn,
    backupStatus,
    onScopeChange,
    onIcloudChange,
    handlers,
  } = destinations;
  // A destination's record failure is shown first, else what stopped its objects.
  const shown = {
    folder: carrierFailures.folder ?? carrierFailures[objectFailureId('folder')],
    googleDrive: carrierFailures.googleDrive ?? carrierFailures[objectFailureId('googleDrive')],
    webdav: carrierFailures.webdav ?? carrierFailures[objectFailureId('webdav')],
  };
  const ridesNotOnIntervals = backupStatus?.ridesNotOnIntervals ?? 0;

  return (
    <>
      <SectionTitle level="group" style={settingsStyles.groupLabel}>
        {t('backup.sectionWhat')}
      </SectionTitle>
      <SettingsCard>
        <RowGroup>
          <Row>
            <View style={styles.fill} testID="backup-scope-metadata">
              <Text style={labelStyle}>{t('backup.scopeMetadata')}</Text>
              <Txt testID="backup-scope-metadata-caption" role="caption" tone="secondary">
                {metadataCaption(t, origin, scopes.activity, ridesNotOnIntervals)}
              </Txt>
            </View>
          </Row>
          <SwitchRow
            testID="backup-scope-activity"
            title={t('backup.scopeActivity')}
            description={t('backup.scopeActivityCaption')}
            value={scopes.activity}
            onValueChange={(on) => onScopeChange('activity', on)}
          />
          {wellnessListed ? (
            <SwitchRow
              testID="backup-scope-wellness"
              title={t('backup.scopeWellness')}
              description={t('backup.scopeWellnessCaption')}
              value={scopes.wellness}
              onValueChange={(on) => onScopeChange('wellness', on)}
            />
          ) : null}
        </RowGroup>
      </SettingsCard>
      <SettingsCard>
        {icloudListed ? (
          <>
            <SwitchRow
              testID="backup-carrier-icloud"
              icon="cloud-outline"
              title={t('backupDestinations.icloud')}
              description={metadataOnly ? undefined : t('backup.icloudReason')}
              descriptionTestID="backup-icloud-reason"
              value={metadataOnly ? icloudOn : false}
              disabled={!metadataOnly}
              onValueChange={onIcloudChange}
            />
            <RowDivider />
          </>
        ) : null}
        <View testID="backup-carrier-folder">
          <Row>
            <Icon name="folder-outline" size={iconSize.lg} color={iconColor} />
            <View style={styles.fill}>
              <Text style={labelStyle}>{t('backupDestinations.folder')}</Text>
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
            <DestinationActionsControl
              carrier="folder"
              actions={destinationActions({
                carrier: 'folder',
                set: folderName !== null,
                platform: Platform.OS === 'ios' ? 'ios' : 'android',
              })}
              handlers={handlers}
            />
          </Row>
          {shown.folder ? (
            <View style={styles.failure}>
              <CarrierFailure
                failure={shown.folder}
                testID="backup-carrier-failure-folder"
              />
            </View>
          ) : null}
        </View>
        {driveSupported ? (
          <>
            <RowDivider />
            <View testID="backup-carrier-google-drive">
              <Row>
                <Icon name="google-drive" size={iconSize.lg} color={iconColor} />
                <View style={styles.fill}>
                  <Text style={labelStyle}>{t('backupDestinations.googleDrive')}</Text>
                  <Txt testID="backup-google-drive-account" role="caption" tone="secondary">
                    {driveAccount ?? t('backup.carrierGoogleDriveDescription')}
                  </Txt>
                  {driveAccount ? (
                    <DestinationLastBackup
                      at={destinationStamps.googleDrive}
                      testID="backup-carrier-last-google-drive"
                    />
                  ) : null}
                </View>
                <DestinationActionsControl
                  carrier="googleDrive"
                  actions={destinationActions({
                    carrier: 'googleDrive',
                    set: driveAccount !== null,
                    signInFailed: carrierFailures.googleDrive?.kind === 'signin',
                  })}
                  handlers={handlers}
                  busy={signingInToDrive}
                />
              </Row>
              {driveAccount && shown.googleDrive ? (
                <View style={styles.failure}>
                  <CarrierFailure
                    failure={shown.googleDrive}
                    testID="backup-carrier-failure-google-drive"
                  />
                </View>
              ) : null}
            </View>
          </>
        ) : null}
        <RowDivider />
        <View testID="backup-carrier-webdav">
          <Row>
            <Icon name="server-network" size={iconSize.lg} color={iconColor} />
            <View style={styles.fill}>
              <Text style={labelStyle}>{t('backupDestinations.webdav')}</Text>
              {webdavSet ? (
                <DestinationLastBackup
                  at={destinationStamps.webdav}
                  testID="backup-carrier-last-webdav"
                />
              ) : (
                <Txt testID="backup-webdav-status" role="caption" tone="secondary">
                  {webdavUnread
                    ? t('backupDestinations.webdavChecking')
                    : t('backupDestinations.webdavNotSetUp')}
                </Txt>
              )}
            </View>
            <DestinationActionsControl
              carrier="webdav"
              actions={destinationActions({
                carrier: 'webdav',
                set: webdavSet,
                unread: webdavUnread,
              })}
              handlers={handlers}
            />
          </Row>
          {shown.webdav ? (
            <View style={styles.failure}>
              <CarrierFailure
                failure={shown.webdav}
                testID="backup-carrier-failure-webdav"
              />
            </View>
          ) : null}
        </View>
        <RetiredKeyHolds />
      </SettingsCard>
    </>
  );
}

export function BackupDestinations() {
  // No run is on this page, so the engine reads are keyed on a run that is never in progress.
  const destinations = useBackupDestinations(false);
  return <BackupDestinationsView destinations={destinations} />;
}
