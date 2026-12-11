import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, View, type ViewInstance } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import * as Clipboard from 'expo-clipboard';

import { Button, Card, SectionTitle, Spinner, TextField } from '@/shared/ui';
import { useTheme } from '@/shared/app';
import { goBack } from '@/shared/app/navigation';
import { colors, darkColors, spacing, typography } from '@/theme';
import { informShareFailed } from '@/shared/ui/shareFailure';
import {
  backupKey,
  pickConfirmGroups,
  type RecoveryStatus,
} from '@/features/settings/lib/backupKey';
import { RECOVERY_KEY_USERNAME, savePasswordCredential } from '@/shared/native/passwordManager';
import { shareFile, shareText } from '@/features/settings/lib/shareFile';
import { isAutoBackupEnabled, performBackup } from '@/features/settings/lib/autobackup';

type Phase =
  | { kind: 'unlocking' }
  | { kind: 'locked' }
  | { kind: 'showing'; groups: string[] }
  | { kind: 'confirming'; groups: string[]; asked: number[] };

/**
 * The recovery key behind the device lock: the key in groups, Copy, Save to
 * password manager and Save as file, then two groups typed back to mark it
 * saved. Opened from the Recovery key row, and wherever a backup or export
 * waits on the key. Once it is saved, the waiting backup runs.
 */
export function RecoveryKeyScreen() {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const [phase, setPhase] = useState<Phase>({ kind: 'unlocking' });
  const [status, setStatus] = useState<RecoveryStatus | null>(null);
  const [typed, setTyped] = useState<string[]>([]);
  const [wrong, setWrong] = useState(false);
  const [copied, setCopied] = useState(false);
  const saveAnchor = useRef<ViewInstance>(null);
  const fileAnchor = useRef<ViewInstance>(null);

  // Each unlock asks the device lock again: a refusal leaves Unlock to retry.
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    const read = async () => {
      const key = await backupKey.showRecoveryKey().catch(() => null);
      const next = await backupKey.recoveryStatus().catch(() => null);
      if (!active) return;
      setStatus(next);
      setPhase(key === null ? { kind: 'locked' } : { kind: 'showing', groups: key.split(' ') });
    };
    void read();
    return () => {
      active = false;
    };
  }, [attempt]);

  const unlock = () => {
    setPhase({ kind: 'unlocking' });
    setAttempt((n) => n + 1);
  };

  const secondary = isDark ? darkColors.textSecondary : colors.textSecondary;
  const primary = isDark ? darkColors.textPrimary : colors.textPrimary;

  const consequence = status && !status.saved ? t('backup.recoveryKeyConsequence') : null;

  const header = (
    <View style={styles.intro}>
      <Text testID="recovery-key-purpose" style={[styles.body, { color: primary }]}>
        {t('backup.recoveryKeyPurpose')}
      </Text>
      {consequence ? (
        <Text testID="recovery-key-consequence" style={[styles.body, { color: secondary }]}>
          {consequence}
        </Text>
      ) : null}
    </View>
  );

  if (phase.kind === 'unlocking') {
    return (
      <View testID="recovery-key-screen" style={styles.screen}>
        <Spinner label={t('common.loading')} testID="recovery-key-unlocking" />
      </View>
    );
  }

  if (phase.kind === 'locked') {
    return (
      <View testID="recovery-key-screen" style={styles.screen}>
        {header}
        <Text testID="recovery-key-locked" style={[styles.body, { color: secondary }]}>
          {t('backup.recoveryKeyNotShownMessage')}
        </Text>
        <Button
          testID="recovery-key-unlock"
          label={t('backup.recoveryKeyUnlock')}
          variant="primary"
          onPress={unlock}
        />
      </View>
    );
  }

  const keyText = phase.groups.join(' ');

  if (phase.kind === 'confirming') {
    const { asked } = phase;
    const confirm = async () => {
      const ok = await backupKey
        .confirmRecoverySaved(asked.map((index, at) => ({ index, text: typed[at] ?? '' })))
        .catch(() => false);
      if (ok) {
        if (isAutoBackupEnabled()) void performBackup(true).catch(() => undefined);
        goBack();
        return;
      }
      setWrong(true);
    };
    const complete = asked.every((_, at) => (typed[at] ?? '').trim() !== '');
    return (
      <View testID="recovery-key-screen" style={styles.screen}>
        <SectionTitle>{t('backup.recoveryKeyConfirmTitle')}</SectionTitle>
        <Text style={[styles.body, { color: secondary }]}>
          {t('backup.recoveryKeyConfirmBody')}
        </Text>
        {asked.map((index, at) => (
          <TextField
            key={index}
            testID={`recovery-key-confirm-${at}`}
            label={t('backup.recoveryKeyGroupLabel', { n: index + 1 })}
            value={typed[at] ?? ''}
            onChangeText={(next) => {
              setTyped((before) => {
                const after = [...before];
                after[at] = next;
                return after;
              });
              setWrong(false);
            }}
            autoCapitalize="characters"
            autoCorrect={false}
            autoComplete="off"
            error={wrong && at === asked.length - 1 ? t('backup.recoveryKeyConfirmWrong') : null}
          />
        ))}
        <View style={styles.actions}>
          <Button
            testID="recovery-key-confirm"
            label={t('backup.recoveryKeyConfirm')}
            variant="primary"
            disabled={!complete}
            onPress={() => void confirm()}
          />
          <Button
            testID="recovery-key-back-to-key"
            label={t('backup.recoveryKeyShowAgain')}
            variant="ghost"
            onPress={() => {
              setWrong(false);
              setPhase({ kind: 'showing', groups: phase.groups });
            }}
          />
        </View>
      </View>
    );
  }

  const copy = async () => {
    await Clipboard.setStringAsync(keyText);
    setCopied(true);
  };

  const fileBody = t('backup.recoveryKeyFileBody', { key: keyText });

  const saveToPasswordManager = async () => {
    try {
      const result = await savePasswordCredential(RECOVERY_KEY_USERNAME, keyText);
      if (result !== 'refused') return;
      await shareText(
        { message: fileBody, title: t('backup.sectionRecoveryKey') },
        { subject: t('backup.sectionRecoveryKey'), anchor: saveAnchor }
      );
    } catch (error) {
      informShareFailed(error, t);
    }
  };

  const saveAsFile = async () => {
    try {
      await shareFile({
        content: fileBody,
        name: 'veloq-recovery-key',
        kind: 'text',
        anchor: fileAnchor,
      });
    } catch (error) {
      informShareFailed(error, t);
    }
  };

  return (
    <View testID="recovery-key-screen" style={styles.screen}>
      {header}
      <Card variant="flat">
        <Text
          testID="recovery-key-groups"
          selectable
          accessibilityLabel={phase.groups.join(', ')}
          style={[styles.key, { color: primary }]}
        >
          {keyText}
        </Text>
      </Card>
      <View style={styles.actions}>
        <Button
          testID="recovery-key-copy"
          label={copied ? t('backup.recoveryKeyCopied') : t('backup.recoveryKeyCopy')}
          variant="secondary"
          onPress={() => void copy()}
        />
        <View ref={saveAnchor} collapsable={false}>
          <Button
            testID="recovery-key-password-manager"
            label={t('backup.recoveryKeySavePasswordManager')}
            variant="secondary"
            onPress={() => void saveToPasswordManager()}
          />
        </View>
        <View ref={fileAnchor} collapsable={false}>
          <Button
            testID="recovery-key-file"
            label={t('backup.recoveryKeySaveFile')}
            variant="secondary"
            onPress={() => void saveAsFile()}
          />
        </View>
      </View>
      <View style={styles.actions}>
        <Button
          testID="recovery-key-saved"
          label={t('backup.recoveryKeyIveSaved')}
          variant="primary"
          onPress={() => {
            setTyped([]);
            setWrong(false);
            setPhase({
              kind: 'confirming',
              groups: phase.groups,
              asked: pickConfirmGroups(phase.groups.length, Math.random),
            });
          }}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    gap: spacing.md,
    padding: spacing.md,
  },
  intro: { gap: spacing.sm },
  body: { ...typography.body },
  key: {
    ...typography.bodyBold,
    fontFamily: typography.code.fontFamily,
    padding: spacing.md,
    textAlign: 'center',
  },
  actions: { gap: spacing.sm },
});
