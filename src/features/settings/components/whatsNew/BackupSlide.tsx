/**
 * The tour's backup slide: where a backup goes, and the one place outside
 * Settings that asks for automatic backup.
 *
 * Turn on goes the way the Settings switch does, so the first backup is written
 * at once. Never remind me again records the answer alone, so neither this
 * slide nor the tour's leftover card asks again. Swiping past records nothing.
 */

import React, { useCallback, useState } from 'react';
import { Platform, View, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import { useTheme } from '@/shared/app';
import { isAutoBackupEnabled, turnOnAutoBackup } from '@/features/settings/lib/autobackup';
import { useBackupKeyUnsaved } from '@/features/settings/hooks/useBackupKeyUnsaved';
import { useWhatsNewStore } from '@/features/settings/stores/WhatsNewStore';
import { openRecoverySetupStep } from '@/features/settings/lib/backup/recoverySetup';
import { Card } from '@/shared/ui';
import { ButtonRow } from '@/shared/ui/ButtonRow';
import { Icon } from '@/shared/ui/Icon';
import { colors, darkColors, iconSize, spacing, typography } from '@/theme';

const panelLayout = { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm } as const;

export function BackupSlide() {
  const { isDark } = useTheme();
  const { t } = useTranslation();
  const [autoEnabled, setAutoEnabled] = useState(() => isAutoBackupEnabled());
  // A run that the turn-on starts can report the key is still owed before the key read changes.
  const [keyWaiting, setKeyWaiting] = useState(false);
  const keyUnsaved = useBackupKeyUnsaved();
  const answered = useWhatsNewStore((s) => s.tourOffer.answers.backup);
  const answerSetup = useWhatsNewStore((s) => s.answerSetup);
  const palette = isDark ? darkColors : colors;

  // The run goes on after the tour moves on, and Settings, Backup reports how it went.
  const turnOn = useCallback(() => {
    setAutoEnabled(true);
    answerSetup('backup', 'on');
    turnOnAutoBackup()
      .then((result) => {
        if (!result.waitingOnRecoveryKey) return;
        setKeyWaiting(true);
        void openRecoverySetupStep();
      })
      .catch(() => undefined);
  }, [answerSetup]);

  const never = useCallback(() => answerSetup('backup', 'never'), [answerSetup]);
  const saveKey = useCallback(() => {
    void openRecoverySetupStep();
  }, []);

  // Backups wait on the key until it is saved, so the line says so rather than that backup is on.
  const awaitingKey = autoEnabled && (keyWaiting || keyUnsaved === true);

  // In place of the buttons, the one line that says why there is nothing to answer.
  const status = awaitingKey
    ? t('whatsNew.tutorial.backupAwaitingKey')
    : autoEnabled
      ? t('whatsNew.tutorial.backupOn')
      : answered === 'never'
        ? t('whatsNew.tutorial.backupLater')
        : null;

  return (
    <View style={styles.container}>
      <Card variant="tinted" padding="sm" style={panelLayout}>
        <Icon name="cloud-sync-outline" size={iconSize.md} color={palette.actionPrimary} />
        <Text style={[styles.panelText, { color: palette.textPrimary }]} testID="tour-backup-where">
          {t(
            Platform.OS === 'android'
              ? 'whatsNew.tutorial.backupWhereAndroid'
              : 'whatsNew.tutorial.backupWhere'
          )}
        </Text>
      </Card>

      {status ? (
        <Text style={[styles.status, { color: palette.textSecondary }]}>{status}</Text>
      ) : null}
      {awaitingKey ? (
        <ButtonRow
          actions={[
            {
              testID: 'tour-backup-save-key',
              label: t('whatsNew.tutorial.saveKey'),
              variant: 'primary',
              size: 'sm',
              onPress: saveKey,
            },
          ]}
        />
      ) : null}
      {status ? null : (
        <ButtonRow
          actions={[
            {
              testID: 'tour-backup-never',
              label: t('whatsNew.tutorial.neverRemind'),
              variant: 'ghost',
              size: 'sm',
              onPress: never,
            },
            {
              testID: 'tour-backup-turn-on',
              label: t('whatsNew.tutorial.turnOn'),
              variant: 'primary',
              size: 'sm',
              onPress: turnOn,
            },
          ]}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
    alignItems: 'stretch',
    paddingVertical: spacing.sm,
    gap: spacing.sm,
  },
  panelText: {
    ...typography.bodySmall,
    flex: 1,
  },
  status: {
    ...typography.bodySmall,
    textAlign: 'center',
  },
});
