import React from 'react';
import { Platform, View } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import { Row, Txt } from '@/shared/ui';
import { Icon } from '@/shared/ui/Icon';
import { RowDivider } from '@/shared/ui/RowGroup';
import { useTheme } from '@/shared/app';
import { colors, darkColors, iconSize } from '@/theme';
import { hasEarlierIcloudBackups } from '@/features/settings/lib/autobackup';
import { destinationActions } from '@/features/settings/lib/backup/backupDestinationActions';
import { SettingsCard } from '../SettingsCard';
import { settingsStyles } from '../settingsStyles';
import { CarrierFailure } from './CarrierFailure';
import { DestinationActionsControl } from './DestinationActionsControl';
import { DestinationLastBackup } from './DestinationLastBackup';
import { backupStyles as styles } from './backupStyles';
import { useBackupDestinations, type BackupDestinationsState } from './useBackupSectionState';

/** The folder, Google Drive and WebDAV rows, each with its last backup and failure. */
export function BackupDestinationsView({
  destinations,
}: {
  destinations: BackupDestinationsState;
}) {
  const { isDark } = useTheme();
  const { t } = useTranslation();
  const iconColor = isDark ? darkColors.textSecondary : colors.textSecondary;
  const labelStyle = [settingsStyles.actionRowText, isDark && settingsStyles.textLight];
  const {
    folderName,
    driveSupported,
    driveAccount,
    signingInToDrive,
    webdavSet,
    carrierFailures,
    destinationStamps,
    handlers,
  } = destinations;

  return (
    <>
      {/* Neither platform's own backup gets a row: Android's is off for the app, and
          iPhone's iCloud Drive folder is only read for a restore. */}
      {Platform.OS === 'ios' && hasEarlierIcloudBackups() ? (
        <Txt role="caption" tone="secondary" testID="backup-icloud-earlier">
          {t('backup.icloudEarlierCopies')}
        </Txt>
      ) : null}
      <SettingsCard>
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
              {driveAccount && carrierFailures.googleDrive ? (
                <View style={styles.failure}>
                  <CarrierFailure
                    failure={carrierFailures.googleDrive}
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
                  {t('backupDestinations.webdavNotSetUp')}
                </Txt>
              )}
            </View>
            <DestinationActionsControl
              carrier="webdav"
              actions={destinationActions({ carrier: 'webdav', set: webdavSet })}
              handlers={handlers}
            />
          </Row>
          {carrierFailures.webdav ? (
            <View style={styles.failure}>
              <CarrierFailure
                failure={carrierFailures.webdav}
                testID="backup-carrier-failure-webdav"
              />
            </View>
          ) : null}
        </View>
      </SettingsCard>
    </>
  );
}

export function BackupDestinations() {
  // No run is on this page, so the engine reads are keyed on a run that is never in progress.
  const destinations = useBackupDestinations(false);
  return <BackupDestinationsView destinations={destinations} />;
}
