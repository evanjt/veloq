import React, { useCallback, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import { router } from 'expo-router';

import { Button, Row } from '@/shared/ui';
import { Icon } from '@/shared/ui/Icon';
import { useTheme } from '@/shared/app';
import { colors, darkColors, iconSize } from '@/theme';
import { confirmAction } from '@/shared/ui/dialog';
import { formatFullDate } from '@/shared/format/format';
import { backupKey, type RecoveryStatus } from '@/features/settings/lib/backupKey';
import { settingsStyles } from './settingsStyles';

/**
 * The recovery key as the key owner holds it: Not saved or Saved on its date,
 * and while unsaved that backups wait on it. A tap opens the key behind the
 * device lock, and Change makes a new one.
 */
export function RecoveryKeyRow() {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const [status, setStatus] = useState<RecoveryStatus | null>(null);

  const readStatus = useCallback(() => {
    let active = true;
    backupKey
      .recoveryStatus()
      .then((read) => {
        if (active) setStatus(read);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  // Read again on every write of the key, so a key just confirmed reads Saved.
  useEffect(() => {
    let release = readStatus();
    const unsubscribe = backupKey.onRecoveryStatusChanged(() => {
      release();
      release = readStatus();
    });
    return () => {
      release();
      unsubscribe();
    };
  }, [readStatus]);

  const handleChange = useCallback(() => {
    confirmAction({
      title: t('backup.recoveryKeyChangeTitle'),
      message: t('backup.recoveryKeyChangeMessage'),
      confirmLabel: t('backup.recoveryKeyChange'),
      cancelLabel: t('common.cancel'),
      onConfirm: async () => {
        await backupKey.changeRecoveryKey();
      },
    });
  }, [t]);

  const state = status?.saved
    ? t('backup.recoveryKeySavedOn', { date: formatFullDate(new Date(status.savedOn)) })
    : t('backup.recoveryKeyNotSaved');
  const consequence = status && !status.saved ? t('backup.recoveryKeyConsequence') : null;
  const iconColor = isDark ? darkColors.textSecondary : colors.textSecondary;

  return (
    <Row
      testID="backup-recovery-key"
      onPress={() => router.push('/recovery-key')}
      behaviour="navigate"
      accessibilityLabel={t('backup.sectionRecoveryKey')}
      accessibilityValue={consequence ? `${state}. ${consequence}` : state}
      accessory={
        <Button
          testID="backup-recovery-key-change"
          label={t('backup.recoveryKeyChange')}
          variant="ghost"
          size="sm"
          onPress={handleChange}
        />
      }
    >
      <Icon name="key-outline" size={iconSize.lg} color={iconColor} />
      <View style={styles.fill}>
        <Text
          testID="backup-recovery-key-status"
          style={[settingsStyles.actionRowText, isDark && settingsStyles.textLight]}
        >
          {state}
        </Text>
        {consequence ? (
          <Text
            testID="backup-recovery-key-consequence"
            style={[settingsStyles.scopeText, isDark && settingsStyles.textSecondary]}
          >
            {consequence}
          </Text>
        ) : null}
      </View>
    </Row>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
});
