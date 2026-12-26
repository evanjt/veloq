import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { useSheetRequest } from '@/shared/app/sheetRequest';
import { SheetActions, SheetHeader, TextField, Txt } from '@/shared/ui';
import { layout, spacing } from '@/theme';
import { goBack } from '@/shared/app/navigation';

export function RenameSheet() {
  const { t } = useTranslation();
  const { input, resolve } = useSheetRequest<'sheets/rename'>();
  const [text, setText] = useState(input?.initial ?? '');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  if (!input) return null;

  // An unchanged name is not a rename: writing it would fix a shown number as typed text.
  const trimmed = text.trim();
  const unchanged = trimmed === input.initial.trim();
  const canSave = trimmed !== '' && !unchanged && !saving;

  const save = async () => {
    if (!canSave) return;
    setSaving(true);
    const outcome = await input.save(text);
    setSaving(false);
    if (outcome.saved) {
      resolve();
      return;
    }
    setError(outcome.reason);
  };

  const actions = {
    onCancel: () => goBack(),
    cancelTestID: 'rename-cancel',
    confirm: {
      label: t('common.done'),
      onPress: () => void save(),
      disabled: !canSave,
      testID: 'rename-save',
    },
  };

  return (
    <View testID="rename-sheet">
      <SheetHeader title={input.title} {...actions} />
      <View style={styles.body}>
        <TextField
          testID="rename-input"
          label={input.label}
          hideLabel
          value={text}
          onChangeText={(next) => {
            setText(next);
            setError(null);
          }}
          onSubmitEditing={() => void save()}
          returnKeyType="done"
          maxLength={255}
          autoFocus
          selectTextOnFocus
          error={error}
        />
        {input.help ? (
          <Txt role="caption" tone="secondary" style={styles.help} testID="rename-help">
            {input.help}
          </Txt>
        ) : null}
      </View>
      <SheetActions {...actions} />
    </View>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: layout.screenPadding },
  help: { paddingTop: spacing.xs },
});
