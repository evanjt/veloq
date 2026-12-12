import React, { useCallback, useRef } from 'react';
import { View, type ViewInstance } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Button, Row, StatusLine, Txt } from '@/shared/ui';
import { RowDivider } from '@/shared/ui/RowGroup';
import { useExportRecordBackup } from '@/features/settings/hooks/exportIndex';
import { useSheetOpener } from '@/shared/app/sheetRequest';
import { backupLeadAction } from '@/features/settings/lib/backup/backupLeadAction';
import { openRecoverySetupStep } from '@/features/settings/lib/backup/recoverySetup';
import { SettingsCard } from '../SettingsCard';
import { HomePrivacyRow } from '../ExportPrivacyRow';
import { ExportUnreadableOriginals } from '../ExportUnreadableOriginals';
import { backupStyles as styles } from './backupStyles';
import { useRecoveryKeyStatus } from './useBackupSectionState';

/** The export button, its progress and cancel, and the privacy choice that goes with it. */
export function BackupExport() {
  const { t } = useTranslation();
  const keyStatus = useRecoveryKeyStatus();
  const exportAnchor = useRef<ViewInstance>(null);
  const {
    exportRecordBackup,
    cancel: cancelRecordExport,
    cancelled: recordExportCancelled,
    exporting: dbExporting,
    stillRunning: exportStillRunning,
    unreadableOriginals,
  } = useExportRecordBackup(exportAnchor);
  const openSheet = useSheetOpener();
  const chooseExportForm = useCallback(async () => {
    const chosen = await openSheet('sheets/export-form', null);
    if (chosen.kind === 'selected') void exportRecordBackup(chosen.value);
  }, [openSheet, exportRecordBackup]);

  const exportLead = backupLeadAction({
    keySaved: keyStatus?.saved ?? true,
    running: dbExporting,
    kind: 'export',
  });

  return (
    <SettingsCard>
      <Row>
        <View style={styles.fill}>
          <Txt testID="backup-export-info" role="caption" tone="secondary">
            {t('backup.exportInfo')}
          </Txt>
        </View>
      </Row>
      <Row>
        <View style={styles.fill}>
          <Button
            ref={exportAnchor}
            testID="backup-export-button"
            label={
              exportLead === 'exporting'
                ? t('backup.exporting')
                : exportLead === 'saveKey'
                  ? t('backup.exportSaveKeyFirst')
                  : t('backup.exportBackup')
            }
            variant="primary"
            loading={exportLead === 'exporting'}
            disabled={exportLead === 'exporting'}
            onPress={() =>
              exportLead === 'saveKey' ? void openRecoverySetupStep() : void chooseExportForm()
            }
          />
        </View>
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
      {unreadableOriginals.length > 0 && !dbExporting ? (
        <Row>
          <ExportUnreadableOriginals unreadable={unreadableOriginals} />
        </Row>
      ) : null}
      <RowDivider />
      <HomePrivacyRow />
    </SettingsCard>
  );
}
