import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Linking, Platform, StyleSheet, View, type ViewInstance } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import * as Clipboard from 'expo-clipboard';

import { useLargeText } from '@/shared/ui/useLargeText';
import { Button, Row, RowGroup, SectionTitle, Spinner, TextField, Txt } from '@/shared/ui';
import { useTheme } from '@/shared/app';
import { goBack } from '@/shared/app/navigation';
import { hideAppPicture, holdAppSecure, onAbsence, withoutLocking } from '@/shared/app/appLock';
import { useBackIntercept } from '@/shared/app/useBackIntercept';
import { chooseAction } from '@/shared/ui/dialog';
import { colors, darkColors, layout, spacing, typography } from '@/theme';
import { SettingsCard } from './SettingsCard';
import { informShareFailed } from '@/shared/ui/shareFailure';
import {
  backupKey,
  isBackupKeyLost,
  pickConfirmGroups,
  type RecoveryStatus,
  type ShownRecoveryKey,
} from '@/features/settings/lib/backup/backupKey';
import { recoveryKeyUsername, savePasswordCredential } from '@/shared/native/passwordManager';
import { shareSecretText, shareText } from '@/shared/native/shareFile';
import { isAutoBackupEnabled, performBackup } from '@/features/settings/lib/autobackup';
import { useEngineRead } from '@/shared/native/useEngineSubscription';
import { informKeyNotStored, useConfirmChangeRecoveryKey } from './RecoveryKeyRow';
import { useScreenLock } from '../hooks/useScreenLock';
import { RetiredKeyDestinations } from './RetiredKeyDestinations';

/**
 * The key on screen travels with its id, so Confirm and Skip save only the key
 * shown: the owner refuses a save of any other.
 */
type Phase =
  | { kind: 'unlocking' }
  | { kind: 'locked' }
  | { kind: 'unreadable' }
  /** The keychain lost the key it held: no key is shown until the athlete makes a new one. */
  | { kind: 'lost' }
  | { kind: 'showing'; key: ShownRecoveryKey }
  /**
   * The type-back step. Its `key` is held only while the key is on screen: leaving the app drops
   * it, and the step keeps the id it confirms against and the groups it asked for.
   */
  | { kind: 'confirming'; keyId: string; asked: number[]; key: ShownRecoveryKey | null };

/** The groups a line of the key holds past the dense text cap, where four no longer fit. */
const LARGE_TEXT_GROUPS_PER_LINE = 3;

/** How long a copied key stays on the iOS clipboard before the system removes it. */
const KEY_CLIPBOARD_LIFE_MS = 2 * 60 * 1000;

/** When a copied key leaves the clipboard on iOS. */
function clipboardExpiry(): Date {
  return new Date(Date.now() + KEY_CLIPBOARD_LIFE_MS);
}

/** Once the key is saved, the backup that waited on it runs, when automatic backup is on. */
function releaseWaitingBackup(): void {
  if (isAutoBackupEnabled()) void performBackup(true).catch(() => undefined);
}

/**
 * The key's groups on two lines, the first holding the rounded-up half: seven
 * groups read as four then three, eight as four then four, and none gives no
 * line. A line holds at most `maxPerLine` groups, so a larger text size adds
 * lines, shared out evenly with the longer ones first, and a key of two or more
 * groups never leaves one alone on a line.
 */
function keyLines(groups: string[], maxPerLine = Infinity): string[][] {
  if (groups.length === 0) return [];
  const count = Math.max(Math.min(2, groups.length), Math.ceil(groups.length / maxPerLine));
  const base = Math.floor(groups.length / count);
  const longer = groups.length % count;
  const lines: string[][] = [];
  let at = 0;
  for (let line = 0; line < count; line += 1) {
    const size = base + (line < longer ? 1 : 0);
    lines.push(groups.slice(at, at + size));
    at += size;
  }
  return lines;
}

/** The phone's security page, where a screen lock is set; the app's own settings elsewhere. */
async function openSecuritySettings(): Promise<void> {
  if (Platform.OS === 'android') {
    try {
      await Linking.sendIntent('android.settings.SECURITY_SETTINGS');
      return;
    } catch {
      // Falls through to the app's settings.
    }
  }
  await Linking.openSettings().catch(() => undefined);
}

/**
 * The recovery key behind the device lock: the key in groups, Copy, Save to
 * password manager and Save as file, then two groups typed back to mark it
 * saved. Opened from the Recovery key row, and wherever a backup or export
 * waits on the key. Once it is saved, the waiting backup runs.
 */
export function RecoveryKeyScreen() {
  const screenLock = useScreenLock();
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const [phase, setPhase] = useState<Phase>({ kind: 'unlocking' });
  const [status, setStatus] = useState<RecoveryStatus | null>(null);
  const [typed, setTyped] = useState<string[]>([]);
  const [wrong, setWrong] = useState(false);
  const [copied, setCopied] = useState(false);
  // The key on screen is a pending one from Change: backups still use the held key until it is saved.
  const [pending, setPendingState] = useState(false);
  const pendingNow = useRef(false);
  const setPending = (next: boolean) => {
    pendingNow.current = next;
    setPendingState(next);
  };
  const saveAnchor = useRef<ViewInstance>(null);
  const fileAnchor = useRef<ViewInstance>(null);
  // The device has just agreed to the change, so the new key is shown without another unlock.
  const confirmChange = useConfirmChangeRecoveryKey((key) => {
    setTyped([]);
    setWrong(false);
    setCopied(false);
    setStatus({ saved: false });
    setPending(true);
    setPhase({ kind: 'showing', key });
  });

  // The key is on this screen, so the task switcher never shows the app while it is open.
  useEffect(() => {
    hideAppPicture('recoveryKey', true);
    return () => hideAppPicture('recoveryKey', false);
  }, []);

  // A screenshot or recording is blocked only while a key is drawn: the showing phase and the
  // type-back step that still holds it.
  const keyDrawn = phase.kind === 'showing' || (phase.kind === 'confirming' && phase.key !== null);
  useEffect(() => {
    if (!keyDrawn) return undefined;
    holdAppSecure('recoveryKey', true);
    return () => holdAppSecure('recoveryKey', false);
  }, [keyDrawn]);

  // Leaving the app takes the key off the screen, so the return shows Unlock and the device lock is
  // asked again on the athlete's tap. The type-back step stays, with the groups it asked for only.
  useEffect(
    () =>
      onAbsence(() =>
        setPhase((before) => {
          if (before.kind === 'showing') return { kind: 'locked' };
          if (before.kind === 'confirming') return { ...before, key: null };
          return before;
        })
      ),
    []
  );

  // Each unlock asks the device lock again: a refusal leaves Unlock to retry.
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    const read = async () => {
      let key: ShownRecoveryKey | null;
      try {
        key = await backupKey.showRecoveryKey();
      } catch (error) {
        // A throw is the keychain failing, which Unlock would only repeat.
        if (active) setPhase({ kind: isBackupKeyLost(error) ? 'lost' : 'unreadable' });
        return;
      }
      const next = await backupKey.recoveryStatus().catch(() => null);
      const waiting = key ? await backupKey.pendingKeyId().catch(() => null) : null;
      if (!active) return;
      const isPending = key !== null && waiting === key.keyId;
      setPending(isPending);
      // The held key's saved date belongs to the old key, so a pending key is never saved.
      setStatus(isPending ? { saved: false } : next);
      setPhase(key === null ? { kind: 'locked' } : { kind: 'showing', key });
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

  // A write the keychain refused is not a refused device prompt: the first answers nothing and
  // the athlete must be told, the second is their own choice and needs no word.
  const informNotStored = () => informKeyNotStored(t);

  const makeNew = async () => {
    let key: ShownRecoveryKey | null;
    try {
      key = await backupKey.makeNewKeyForUnreadable();
    } catch {
      informNotStored();
      return;
    }
    if (!key) return;
    setTyped([]);
    setWrong(false);
    setCopied(false);
    setStatus({ saved: false });
    setPending(false);
    setPhase({ kind: 'showing', key });
  };

  // The athlete's word is enough: the key on screen is marked saved with nothing typed back.
  // A key that is no longer the one held marks nothing, and the held key is read again. With the
  // key off the screen, saving it leaves the screen at Unlock, where the athlete reads it again.
  const markSaved = async (keyId: string, shown: ShownRecoveryKey | null): Promise<boolean> => {
    let next: Awaited<ReturnType<typeof backupKey.markRecoverySaved>>;
    try {
      next = await backupKey.markRecoverySaved(keyId);
    } catch {
      informNotStored();
      return false;
    }
    if (!next) {
      unlock();
      return false;
    }
    releaseWaitingBackup();
    setPending(false);
    setStatus(next);
    setWrong(false);
    setPhase(shown ? { kind: 'showing', key: shown } : { kind: 'locked' });
    return true;
  };

  // The key the screen holds, while it is drawn or the type-back step still needs its id.
  const heldKey = (): { keyId: string; shown: ShownRecoveryKey | null } | null => {
    if (phase.kind === 'showing') return { keyId: phase.key.keyId, shown: phase.key };
    if (phase.kind === 'confirming') return { keyId: phase.keyId, shown: phase.key };
    return null;
  };

  // Leaving with a pending key asks first; once it is saved or discarded the leave goes through.
  useBackIntercept(pending, (carryOut) => {
    const held = heldKey();
    if (!pendingNow.current || !held) {
      carryOut();
      return;
    }
    chooseAction({
      title: t('backup.recoveryKeyPendingTitle'),
      message: t('backup.recoveryKeyPendingMessage'),
      actions: [
        {
          label: t('backup.recoveryKeyKeepCurrent'),
          onPress: () => {
            void backupKey
              .discardPendingKey()
              .catch(() => undefined)
              .then(() => {
                setPending(false);
                carryOut();
              });
          },
        },
        {
          label: t('backup.recoveryKeySaveKey'),
          onPress: () => {
            void markSaved(held.keyId, held.shown).then((saved) => {
              if (saved) carryOut();
            });
          },
        },
      ],
    });
  });

  const largeText = useLargeText();
  const secondary = isDark ? darkColors.textSecondary : colors.textSecondary;
  const primary = isDark ? darkColors.textPrimary : colors.textPrimary;
  const readEngine = useEngineRead(['settings']);
  const saved = status?.saved ?? false;
  // The note is drawn once the key is saved, so the setting is read again then and not only at mount.
  const autoBackupOn = useMemo(
    () => (saved ? readEngine(isAutoBackupEnabled) : false),
    [readEngine, saved]
  );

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
      {consequence ? (
        <Text testID="recovery-key-cannot-reset" style={[styles.body, { color: primary }]}>
          {t('backup.recoveryKeyCannotReset')}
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

  if (phase.kind === 'locked' && screenLock === 'none') {
    return (
      <View testID="recovery-key-screen" style={styles.screen}>
        {header}
        <Text testID="recovery-key-no-screen-lock" style={[styles.body, { color: secondary }]}>
          {t('backup.recoveryKeyNeedsScreenLock')}
        </Text>
        <Button
          testID="recovery-key-open-settings"
          label={t('common.openSettings')}
          variant="primary"
          onPress={() => void openSecuritySettings()}
        />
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

  if (phase.kind === 'unreadable') {
    return (
      <View testID="recovery-key-screen" style={styles.screen}>
        {header}
        <Text testID="recovery-key-unreadable" style={[styles.body, { color: secondary }]}>
          {t('backup.recoveryKeyUnreadableMessage')}
        </Text>
        <Button
          testID="recovery-key-try-again"
          label={t('backup.recoveryKeyTryAgain')}
          variant="secondary"
          onPress={unlock}
        />
        <Button
          testID="recovery-key-make-new"
          label={t('backup.recoveryKeyMakeNew')}
          variant="primary"
          onPress={makeNew}
        />
      </View>
    );
  }

  if (phase.kind === 'lost') {
    return (
      <View testID="recovery-key-screen" style={styles.screen}>
        {header}
        <Text testID="recovery-key-lost" style={[styles.body, { color: primary }]}>
          {t('backup.recoveryKeyLostMessage')}
        </Text>
        <Button
          testID="recovery-key-make-new"
          label={t('backup.recoveryKeyMakeNew')}
          variant="primary"
          onPress={makeNew}
        />
      </View>
    );
  }

  if (phase.kind === 'confirming') {
    const { asked, keyId, key } = phase;
    const confirm = async () => {
      let ok: boolean;
      try {
        ok = await backupKey.confirmRecoverySaved(
          asked.map((index, at) => ({ index, text: typed[at] ?? '' })),
          keyId
        );
      } catch {
        // The groups may be right: the key could not be read or written, so they are kept.
        informNotStored();
        return;
      }
      if (ok) {
        releaseWaitingBackup();
        setPending(false);
        goBack();
        return;
      }
      setWrong(true);
    };
    const skip = () => markSaved(keyId, key);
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
          <Text testID="recovery-key-skip-note" style={[styles.body, { color: secondary }]}>
            {t('backup.recoveryKeySkipNote')}
          </Text>
          <Button
            testID="recovery-key-skip"
            label={t('backup.recoveryKeySkip')}
            variant="ghost"
            onPress={() => void skip()}
          />
          <Button
            testID="recovery-key-back-to-key"
            label={t('backup.recoveryKeyShowAgain')}
            variant="ghost"
            onPress={() => {
              setWrong(false);
              // With the key off the screen, showing it again goes to Unlock, which asks the lock.
              setPhase(key ? { kind: 'showing', key } : { kind: 'locked' });
            }}
          />
        </View>
      </View>
    );
  }

  const keyText = phase.key.groups.join(' ');

  const copy = async () => {
    await Clipboard.setStringAsync(keyText, {
      android: { isSensitive: true },
      ios: { localOnly: true, expiresAt: clipboardExpiry() },
    });
    setCopied(true);
  };

  const { madeOn } = phase.key;
  const fileBody = [
    t('backup.recoveryKeyFileBody', { key: keyText }),
    madeOn ? t('backup.recoveryKeyMadeOn', { date: madeOn }) : null,
  ]
    .filter((line) => line !== null)
    .join('\n\n');

  // The credential manager and the share sheet are system screens Veloq opens, so they are held
  // rather than read as the athlete leaving: the key stays on screen when they close.
  const saveToPasswordManager = async () => {
    try {
      const result = await withoutLocking(() =>
        savePasswordCredential(recoveryKeyUsername(madeOn), keyText)
      );
      // Only the Android credential manager answers for the save itself: on iPhone `saved` means
      // the form was submitted, so the athlete's own word still marks the key.
      if (result === 'saved' && Platform.OS === 'android') {
        await markSaved(phase.key.keyId, phase.key);
        return;
      }
      if (result !== 'refused') return;
      await withoutLocking(() =>
        shareText(
          { message: fileBody, title: t('backup.sectionRecoveryKey') },
          { subject: t('backup.sectionRecoveryKey'), anchor: saveAnchor }
        )
      );
    } catch (error) {
      informShareFailed(error, t);
    }
  };

  const saveAsFile = async () => {
    try {
      await withoutLocking(() =>
        shareSecretText({
          content: fileBody,
          name: madeOn ? `veloq-recovery-key-${madeOn}` : 'veloq-recovery-key',
          anchor: fileAnchor,
        })
      );
    } catch (error) {
      informShareFailed(error, t);
    }
  };

  return (
    <View testID="recovery-key-screen" style={styles.cardScreen}>
      <View style={styles.inset}>{header}</View>
      <SettingsCard padding="md">
        <Text
          testID="recovery-key-groups"
          selectable
          accessibilityLabel={phase.key.groups.join(', ')}
          style={[styles.key, { color: primary }]}
        >
          {keyLines(phase.key.groups, largeText ? LARGE_TEXT_GROUPS_PER_LINE : undefined)
            .map((line) => line.join(' '))
            .join('\n')}
        </Text>
      </SettingsCard>
      <SettingsCard>
        <RowGroup>
          <Row
            testID="recovery-key-copy"
            icon="content-copy"
            behaviour="act"
            onPress={() => void copy()}
            accessibilityLabel={
              copied ? t('backup.recoveryKeyCopied') : t('backup.recoveryKeyCopy')
            }
          >
            <Txt role="body">
              {copied ? t('backup.recoveryKeyCopied') : t('backup.recoveryKeyCopy')}
            </Txt>
          </Row>
          <Row
            ref={saveAnchor}
            testID="recovery-key-password-manager"
            icon="lock-outline"
            behaviour="act"
            onPress={() => void saveToPasswordManager()}
            accessibilityLabel={t('backup.recoveryKeySavePasswordManager')}
          >
            <Txt role="body">{t('backup.recoveryKeySavePasswordManager')}</Txt>
          </Row>
          <Row
            ref={fileAnchor}
            testID="recovery-key-file"
            icon="file-export-outline"
            behaviour="act"
            onPress={() => void saveAsFile()}
            accessibilityLabel={t('backup.recoveryKeySaveFile')}
          >
            <Txt role="body">{t('backup.recoveryKeySaveFile')}</Txt>
          </Row>
        </RowGroup>
      </SettingsCard>
      <View style={[styles.actions, styles.inset]}>
        {status?.saved ? (
          <Text testID="recovery-key-saved-note" style={[styles.body, { color: primary }]}>
            {autoBackupOn
              ? t('backup.recoveryKeySavedBackupsOn')
              : t('backup.recoveryKeySavedNote')}
          </Text>
        ) : (
          <Button
            testID="recovery-key-saved"
            label={t('backup.recoveryKeyIveSaved')}
            variant="primary"
            onPress={() => void markSaved(phase.key.keyId, phase.key)}
          />
        )}
        <Button
          testID="recovery-key-check"
          label={t('backup.recoveryKeyCheckCopy')}
          variant="ghost"
          onPress={() => {
            setTyped([]);
            setWrong(false);
            setPhase({
              kind: 'confirming',
              keyId: phase.key.keyId,
              key: phase.key,
              asked: pickConfirmGroups(phase.key.groups.length, Math.random),
            });
          }}
        />
        <Button
          testID="recovery-key-change"
          label={t('backup.recoveryKeyChange')}
          variant="ghost"
          onPress={confirmChange}
        />
        <RetiredKeyDestinations />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    gap: spacing.md,
    padding: spacing.md,
  },
  cardScreen: {
    paddingTop: spacing.md,
  },
  inset: {
    marginHorizontal: layout.screenPadding,
    marginBottom: spacing.md,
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
