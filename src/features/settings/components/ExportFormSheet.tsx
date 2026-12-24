import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';

import { useTheme } from '@/shared/app';
import { VELOQ_OPEN_EXPORT_URL } from '@/shared/app/supportLinks';
import { ExternalLinkRow, InlineNotice, Row, RowGroup, TextLink } from '@/shared/ui';
import { SheetActions, SheetHeader } from '@/shared/ui/SheetHeader';
import { colors, darkColors, layout, spacing, typography } from '@/theme';
import type { ExportForm } from '../lib/backup/backup';
import { openRecoverySetupStep } from '../lib/backup/recoverySetup';

interface ExportFormSheetProps {
  /**
   * Whether the recovery key is saved. Until it is, an encrypted file would be
   * sealed under a key nobody holds, so only the decrypted file is offered.
   */
  keySaved: boolean;
  /** Runs when the athlete confirms, with the form they chose. */
  onExport: (form: ExportForm) => void;
  /** Runs when the athlete leaves the sheet with nothing chosen. */
  onCancel: () => void;
}

/**
 * The choice between an encrypted export and a decrypted one, the body of the
 * export form sheet route. With the recovery key saved, encrypted is selected
 * each time the sheet opens, since each opening mounts it afresh. With it
 * unsaved, only decrypted is offered and selected. Decrypted carries a warning
 * that keeping the files safe is the athlete's, and a link to the page on
 * opening an export.
 */
export function ExportFormSheet({ keySaved, onExport, onCancel }: ExportFormSheetProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const palette = isDark ? darkColors : colors;
  const forms: readonly ExportForm[] = keySaved ? ['encrypted', 'decrypted'] : ['decrypted'];
  const [form, setForm] = useState<ExportForm>(keySaved ? 'encrypted' : 'decrypted');

  const confirm = {
    label: t('backup.exportConfirm'),
    onPress: () => onExport(form),
    testID: 'export-form-confirm',
  };

  return (
    <View style={styles.sheet} testID="export-form-sheet">
      <SheetHeader
        title={t('backup.exportFormTitle')}
        onCancel={onCancel}
        cancelTestID="export-form-cancel"
        confirm={confirm}
      />
      <View style={styles.body}>
        <RowGroup>
          {forms.map((choice) => (
            <Row
              key={choice}
              testID={`export-form-${choice}`}
              behaviour="act"
              selected={form === choice}
              onPress={() => setForm(choice)}
              accessibilityLabel={t(
                choice === 'encrypted' ? 'backup.exportEncrypted' : 'backup.exportDecrypted'
              )}
            >
              <View style={styles.choice}>
                <Text style={[styles.name, { color: palette.textPrimary }]}>
                  {t(choice === 'encrypted' ? 'backup.exportEncrypted' : 'backup.exportDecrypted')}
                </Text>
                {choice === 'encrypted' ? (
                  <Text style={[styles.tag, { color: palette.actionLink }]}>
                    {t('backup.exportRecommended')}
                  </Text>
                ) : null}
                <Text style={[styles.detail, { color: palette.textSecondary }]}>
                  {t(
                    choice === 'encrypted'
                      ? 'backup.exportEncryptedDetail'
                      : 'backup.exportDecryptedDetail'
                  )}
                </Text>
              </View>
            </Row>
          ))}
        </RowGroup>
        {keySaved ? null : (
          <View style={styles.afterKey}>
            <Text style={[styles.detail, { color: palette.textSecondary }]}>
              {t('backup.exportEncryptedAfterKey')}
            </Text>
            <TextLink
              testID="export-form-save-key"
              label={t('backup.pausedForKeyAction')}
              size="caption"
              onPress={() => void openRecoverySetupStep()}
            />
          </View>
        )}
        {form === 'decrypted' ? (
          <>
            <InlineNotice
              testID="export-form-warning"
              tone="warning"
              icon="alert-outline"
              title={t('backup.exportDecryptedWarning')}
            />
            <ExternalLinkRow
              testID="export-form-guide"
              url={VELOQ_OPEN_EXPORT_URL}
              label={t('backup.exportOpenGuide')}
              icon="open-in-new"
            />
          </>
        ) : null}
      </View>
      <SheetActions onCancel={onCancel} cancelTestID="export-form-cancel" confirm={confirm} />
    </View>
  );
}

const styles = StyleSheet.create({
  sheet: {
    flex: 1,
  },
  body: {
    gap: spacing.md,
    paddingHorizontal: layout.screenPadding,
    paddingTop: spacing.md,
  },
  choice: {
    flex: 1,
    gap: spacing.xs,
  },
  afterKey: {
    gap: spacing.xs,
  },
  name: {
    ...typography.body,
  },
  tag: {
    ...typography.captionBold,
  },
  detail: {
    ...typography.caption,
  },
});
