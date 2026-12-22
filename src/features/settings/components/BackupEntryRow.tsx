/**
 * One backup a restore can pick, as a row: when it was made, to the minute, and
 * beneath it the size, version and activity count it knows. Every restore list
 * draws its entries through this row, so an entry reads the same wherever it is
 * offered, and the entry being restored is busy on every screen. The restore
 * glyph and the title in the action colour mark it as the thing to tap, apart
 * from the plain account and status lines a list sets around it.
 */
import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';

import { Icon, IconButton, Row, Spinner, Txt } from '@/shared/ui';
import { composeAccessibilityLabel } from '@/shared/ui/accessibilityLabel';
import { useTheme } from '@/shared/app';
import { colors, darkColors, iconSize, typography } from '@/theme';

import type { BackupEntry } from '../lib/autobackup/backends';
import { backupEntryParts } from '../lib/backup/backupEntryLabel';
import { isSealedBackupName } from '../lib/backup/backupFileKind';

interface BackupEntryRowProps {
  entry: BackupEntry;
  testID: string;
  onPress: () => void;
  /** This entry is being restored. */
  busy: boolean;
  /** Another restore holds every entry. */
  disabled: boolean;
  /** Offers deleting this entry, beside the row's own target. */
  onDelete?: (() => void) | undefined;
  /** `none` inside a container that already pads its edges. */
  inset?: 'row' | 'none';
}

export function BackupEntryRow({
  entry,
  testID,
  onPress,
  busy,
  disabled,
  onDelete,
  inset = 'row',
}: BackupEntryRowProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const { when, details } = backupEntryParts(entry, t);
  const title = t('backup.restoreDatedBackup', { date: when });
  const kind = isSealedBackupName(entry.id)
    ? t('backup.entryEncrypted')
    : t('backup.entryNotEncrypted');
  const action = isDark ? darkColors.actionLink : colors.actionLink;

  return (
    <Row
      testID={testID}
      behaviour="act"
      onPress={onPress}
      accessibilityLabel={composeAccessibilityLabel(title, kind, details)}
      busy={busy}
      disabled={disabled}
      inset={inset}
      accessory={
        onDelete ? (
          <IconButton
            testID={`${testID}-delete`}
            accessibilityLabel={t('backup.deleteDatedBackup', { date: when })}
            variant="secondary"
            compact
            disabled={disabled}
            onPress={onDelete}
          >
            <IconButton.Glyph name="trash-can-outline" size={iconSize.md} />
          </IconButton>
        ) : null
      }
    >
      <Icon testID={`${testID}-icon`} name="backup-restore" size={iconSize.lg} color={action} />
      <View style={styles.fill}>
        <Text testID={`${testID}-title`} style={[styles.title, { color: action }]}>
          {title}
        </Text>
        <Txt testID={`${testID}-kind`} role="caption" tone="secondary">
          {kind}
        </Txt>
        {details ? (
          <Txt role="caption" tone="secondary">
            {details}
          </Txt>
        ) : null}
      </View>
      {busy ? <Spinner label={title} testID={`${testID}-spinner`} /> : null}
    </Row>
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
  },
  title: {
    ...typography.body,
  },
});
