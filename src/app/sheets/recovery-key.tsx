/**
 * Asks for the recovery key when a restore opens a sealed backup that no key
 * on this phone opens. A wrong key says so under the field and the sheet stays
 * open with what was typed, so a slip can be corrected. Cancel refuses the
 * restore. "I don't have this key" says where the key may still be, and that a
 * lost key opens nothing, then Cancel refuses the restore the same way. On the
 * first-launch restore it also offers Start without it, which refuses the
 * restore too and deletes nothing.
 */
import React, { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';

import { formatFullDate } from '@/shared/format/format';
import { useSheetRequest } from '@/shared/app/sheetRequest';
import { goBack } from '@/shared/app/navigation';
import { useTheme } from '@/shared/app';
import { hideAppPicture } from '@/shared/app/appLock';
import { VELOQ_LOST_PHONE_URL } from '@/shared/app/supportLinks';
import { Button, ExternalLinkRow, SheetActions, SheetHeader, TextField } from '@/shared/ui';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import { colors, darkColors, layout, spacing, typography } from '@/theme';

function RecoveryKeySheetContent() {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const { input, resolve } = useSheetRequest<'sheets/recovery-key'>();
  const [text, setText] = useState('');
  const [wrong, setWrong] = useState(false);
  const [opening, setOpening] = useState(false);
  const [lost, setLost] = useState(false);
  // The typed key is on this sheet, so the task switcher does not show the app while it is open.
  useEffect(() => {
    hideAppPicture('recoveryKeyEntry', true);
    return () => hideAppPicture('recoveryKeyEntry', false);
  }, []);
  if (!input) return null;

  const writtenOn =
    input.writtenAt && !Number.isNaN(Date.parse(input.writtenAt)) ? input.writtenAt : null;

  const canOpen = text.trim() !== '' && !opening && !lost;

  const open = async () => {
    if (!canOpen) return;
    setOpening(true);
    const settled = await input.attempt(text);
    setOpening(false);
    if (settled) {
      resolve('opened');
      return;
    }
    setWrong(true);
  };

  const actions = {
    onCancel: () => goBack(),
    cancelTestID: 'recovery-key-cancel',
    confirm: {
      label: t('backup.recoveryKeyOpen'),
      onPress: () => void open(),
      disabled: !canOpen,
      testID: 'recovery-key-open',
    },
  };

  const secondary = isDark ? darkColors.textSecondary : colors.textSecondary;

  if (lost) {
    return (
      <View testID="recovery-key-sheet" style={styles.sheet}>
        <SheetHeader title={t('backup.recoveryKeyPromptTitle')} {...actions} />
        <View style={styles.body}>
          <Text testID="recovery-key-lost-steps" style={[styles.intro, { color: secondary }]}>
            {t('backup.recoveryKeyLostSteps')}
          </Text>
          <Text testID="recovery-key-lost-final" style={[styles.intro, { color: secondary }]}>
            {t('backup.recoveryKeyLostFinal')}
          </Text>
          <ExternalLinkRow
            testID="recovery-key-lost-guide"
            url={VELOQ_LOST_PHONE_URL}
            label={t('backup.recoveryKeyLostGuide')}
            icon="open-in-new"
          />
          {input.startWithout ? (
            <>
              <Text
                testID="recovery-key-start-without-note"
                style={[styles.intro, { color: secondary }]}
              >
                {t('backup.recoveryKeyStartWithoutNote')}
              </Text>
              <Button
                testID="recovery-key-start-without"
                label={t('backup.recoveryKeyStartWithout')}
                onPress={() => resolve('startWithout')}
              />
            </>
          ) : null}
          <Button
            testID="recovery-key-lost-back"
            label={t('common.back')}
            variant="ghost"
            onPress={() => setLost(false)}
          />
        </View>
      </View>
    );
  }

  return (
    <View testID="recovery-key-sheet" style={styles.sheet}>
      <SheetHeader title={t('backup.recoveryKeyPromptTitle')} {...actions} />
      <View style={styles.body}>
        <Text style={[styles.intro, { color: secondary }]}>
          {t('backup.recoveryKeyPromptBody')}
        </Text>
        {writtenOn ? (
          <Text testID="recovery-key-written" style={[styles.intro, { color: secondary }]}>
            {t('backup.recoveryKeyWrittenOn', { date: formatFullDate(writtenOn) })}
          </Text>
        ) : null}
        <TextField
          testID="recovery-key-input"
          label={t('backup.recoveryKeyLabel')}
          value={text}
          onChangeText={(next) => {
            setText(next);
            setWrong(false);
          }}
          onSubmitEditing={() => void open()}
          returnKeyType="done"
          autoCapitalize="characters"
          autoCorrect={false}
          autoComplete="off"
          autoFocus
          error={wrong ? t('backup.recoveryKeyWrong') : null}
        />
        <Button
          testID="recovery-key-lost"
          label={t('backup.recoveryKeyNoKey')}
          variant="ghost"
          onPress={() => setLost(true)}
        />
      </View>
      <SheetActions {...actions} />
    </View>
  );
}

const styles = StyleSheet.create({
  sheet: { flex: 1 },
  body: { flex: 1, paddingHorizontal: layout.screenPadding, gap: spacing.md },
  intro: { ...typography.body },
});

export default withScreenBoundary(RecoveryKeySheetContent, 'RecoveryKey');
