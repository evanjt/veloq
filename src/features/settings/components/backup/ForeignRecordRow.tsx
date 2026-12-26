import React, { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useFocusEffect } from 'expo-router';

import { Button, Row, Txt } from '@/shared/ui';
import { Icon } from '@/shared/ui/Icon';
import { confirmAction, inform } from '@/shared/ui/dialog';
import { useTheme } from '@/shared/app';
import { colors, darkColors, iconSize } from '@/theme';
import {
  holdsForeignRecord,
  replaceForeignRecord,
  restoreForeignRecord,
} from '@/features/settings/lib/backup/foreignRecord';
import { describeBackupFailure } from '@/features/settings/lib/backup/backupFailure';
import { showRestoreNotice } from '@/features/settings/lib/backup/restoreNotice';
import { backupStyles as styles } from './backupStyles';

/**
 * Whether the record another library left on this phone is holding backups. Read on focus, so an
 * answer made elsewhere clears it.
 */
export function useHoldsForeignRecord(): [boolean, (held: boolean) => void] {
  const [held, setHeld] = useState(false);
  const read = useCallback(() => {
    let live = true;
    holdsForeignRecord()
      .then((value) => live && setHeld(value))
      // empty-on-error: a record that cannot be read is not shown as foreign.
      .catch(() => live && setHeld(false));
    return () => {
      live = false;
    };
  }, []);
  useFocusEffect(read);
  useEffect(() => read(), [read]);
  return [held, setHeld];
}

/** The record itself, with Restore and Replace it. Nothing opens or overwrites without a tap. */
export function ForeignRecordRow({ onAnswered }: { onAnswered: () => void }) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const [busy, setBusy] = useState(false);

  const restore = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const outcome = await restoreForeignRecord(t);
      if (outcome === 'declined') return;
      showRestoreNotice(outcome, t);
      onAnswered();
    } catch (error) {
      const described = describeBackupFailure(error, 'restore');
      inform({
        title: t('backup.notRestoredTitle'),
        message: described.kind === 'key' ? t(described.key) : described.message,
      });
    } finally {
      setBusy(false);
    }
  };

  const replace = () =>
    confirmAction({
      title: t('backup.foreignRecordReplaceTitle'),
      message: t('backup.foreignRecordReplaceMessage'),
      confirmLabel: t('backup.foreignRecordReplace'),
      cancelLabel: t('common.cancel'),
      destructive: true,
      onConfirm: () => {
        replaceForeignRecord();
        onAnswered();
      },
    });

  return (
    <Row testID="backup-foreign-record-row">
      <Icon
        name="file-lock-outline"
        size={iconSize.lg}
        color={isDark ? darkColors.textSecondary : colors.textSecondary}
      />
      <View style={styles.fill}>
        <Txt role="body">{t('backup.foreignRecordTitle')}</Txt>
        <View>
          <Button
            testID="backup-foreign-restore"
            label={t('backup.foreignRecordRestore')}
            variant="secondary"
            size="sm"
            onPress={() => void restore()}
          />
          <Button
            testID="backup-foreign-replace"
            label={t('backup.foreignRecordReplace')}
            variant="secondary"
            size="sm"
            onPress={replace}
          />
        </View>
      </View>
    </Row>
  );
}
