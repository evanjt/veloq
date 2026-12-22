import React from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import { Button, ProgressRow, Row, Txt, textStyle } from '@/shared/ui';
import { ButtonRow } from '@/shared/ui/ButtonRow';
import { Icon } from '@/shared/ui/Icon';
import { InfoButton } from '@/shared/ui/InfoButton';
import { RowDivider } from '@/shared/ui/RowGroup';
import { useTheme } from '@/shared/app';
import { colors, darkColors, iconSize } from '@/theme';
import { HeldKeyRow } from '../HeldKeyWaiting';
import { SettingsCard } from '../SettingsCard';
import { settingsStyles } from '../settingsStyles';
import { backupStyles as styles } from './backupStyles';
import { useBackupRestore, type BackupRestoreState } from './useBackupSectionState';

/** The import, what it left waiting, what the last restore gave up on, and the history. */
export function BackupRestoreView({ restore }: { restore: BackupRestoreState }) {
  const { isDark } = useTheme();
  const { t } = useTranslation();
  const iconColor = isDark ? darkColors.textSecondary : colors.textSecondary;
  const labelStyle = [textStyle('body', 'primary', isDark), settingsStyles.actionRowFill];
  const detailStyle = textStyle('caption', 'secondary', isDark);
  const divider = <RowDivider />;
  const {
    dbImporting,
    importPaused,
    resumingImport,
    fetchingActivities,
    fetchDone,
    fetchTotal,
    waitingRecords,
    restoreDrops,
    unplacedReadError,
  } = restore;

  return (
    <SettingsCard>
      <Row
        testID="backup-import-button"
        behaviour="act"
        onPress={restore.handleImportBackup}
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
                    onPress: restore.handleResumeImport,
                    loading: resumingImport,
                  },
                  {
                    testID: 'backup-import-discard-button',
                    label: t('backup.discardImport'),
                    variant: 'ghost',
                    size: 'sm',
                    onPress: restore.handleDiscardImport,
                    disabled: resumingImport,
                  },
                ]}
              />
            </View>
          </Row>
        </>
      ) : null}
      <HeldKeyRow />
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
                  onPress={restore.handleDiscardWaiting}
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
        onPress={() => router.push('/backup-history')}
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
    </SettingsCard>
  );
}

export function BackupRestore() {
  const restore = useBackupRestore();
  return <BackupRestoreView restore={restore} />;
}
