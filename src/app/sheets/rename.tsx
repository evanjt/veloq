import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { useSheetRequest } from '@/shared/app/sheetRequest';
import { SheetActions, SheetHeader, TextField } from '@/shared/ui';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import { layout } from '@/theme';
import type { RenameSheetInput } from '@/features/routes';
import { goBack } from '@/shared/app/navigation';

function RenameSheetContent() {
  const { t } = useTranslation();
  const { input, resolve } = useSheetRequest<RenameSheetInput, void>();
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
    <View testID="rename-sheet" style={styles.sheet}>
      <SheetHeader title={input.label} {...actions} />
      <View style={styles.body}>
        <TextField
          testID="rename-input"
          label={input.label}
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
      </View>
      <SheetActions {...actions} />
    </View>
  );
}

const styles = StyleSheet.create({
  sheet: { flex: 1 },
  body: { flex: 1, paddingHorizontal: layout.screenPadding },
});

export default withScreenBoundary(RenameSheetContent, 'Rename');
