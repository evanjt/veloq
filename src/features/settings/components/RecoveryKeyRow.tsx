import React, { useCallback, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';

import { Button, Row } from '@/shared/ui';
import { Icon } from '@/shared/ui/Icon';
import { useTheme } from '@/shared/app';
import { colors, darkColors, iconSize, spacing } from '@/theme';
import { confirmAction, inform } from '@/shared/ui/dialog';
import { formatFullDate } from '@/shared/format/format';
import { backupKey, type RecoveryStatus } from '@/features/settings/lib/backupKey';
import { settingsStyles } from './settingsStyles';

/**
 * The recovery key as the key owner holds it: whether the athlete has saved
 * it, Show behind the device's authentication, and Change for a new one.
 */
export function RecoveryKeyRow() {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const [status, setStatus] = useState<RecoveryStatus>({ saved: false });

  const readStatus = useCallback(async () => {
    setStatus(await backupKey.recoveryStatus());
  }, []);

  useEffect(() => {
    let active = true;
    backupKey.recoveryStatus().then((read) => {
      if (active) setStatus(read);
    });
    return () => {
      active = false;
    };
  }, []);

  const handleShow = useCallback(async () => {
    const key = await backupKey.showRecoveryKey();
    if (key === null) {
      inform({
        title: t('backup.recoveryKeyNotShownTitle'),
        message: t('backup.recoveryKeyNotShownMessage'),
      });
      return;
    }
    inform({ title: t('backup.sectionRecoveryKey'), message: key });
  }, [t]);

  const handleChange = useCallback(() => {
    confirmAction({
      title: t('backup.recoveryKeyChangeTitle'),
      message: t('backup.recoveryKeyChangeMessage'),
      confirmLabel: t('backup.recoveryKeyChange'),
      cancelLabel: t('common.cancel'),
      onConfirm: async () => {
        await backupKey.changeRecoveryKey();
        await readStatus();
      },
    });
  }, [t, readStatus]);

  const iconColor = isDark ? darkColors.textSecondary : colors.textSecondary;
  return (
    <Row testID="backup-recovery-key">
      <Icon name="key-outline" size={iconSize.lg} color={iconColor} />
      <View style={styles.fill}>
        <Text
          testID="backup-recovery-key-status"
          style={[settingsStyles.actionRowText, isDark && settingsStyles.textLight]}
        >
          {status.saved
            ? t('backup.recoveryKeySavedOn', { date: formatFullDate(new Date(status.savedOn)) })
            : t('backup.recoveryKeyNotSaved')}
        </Text>
      </View>
      <View style={styles.actions}>
        <Button
          testID="backup-recovery-key-show"
          label={t('backup.recoveryKeyShow')}
          variant="secondary"
          size="sm"
          onPress={handleShow}
        />
        <Button
          testID="backup-recovery-key-change"
          label={t('backup.recoveryKeyChange')}
          variant="ghost"
          size="sm"
          onPress={handleChange}
        />
      </View>
    </Row>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  actions: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
});
