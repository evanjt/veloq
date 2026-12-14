import React, { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { useSheetRequest } from '@/shared/app/sheetRequest';
import { Button, SheetActions, SheetHeader, TextField } from '@/shared/ui';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import { layout, spacing } from '@/theme';
import { goBack } from '@/shared/app/navigation';

function ThresholdEditorContent() {
  const { t } = useTranslation();
  const { input, resolve } = useSheetRequest<'sheets/threshold-editor'>();
  const [text, setText] = useState(input?.initial ?? '');
  const [day, setDay] = useState(input?.initialDay ?? '');
  const [errors, setErrors] = useState<{ value: string | null; day: string | null }>({
    value: null,
    day: null,
  });
  const [saving, setSaving] = useState(false);
  if (!input) return null;

  // Text left as it opened is the figure already in force, so there is nothing to write.
  const canSave = text !== input.initial && !saving;

  const save = async (force = false) => {
    if (!(canSave || (force && !saving))) return;
    setSaving(true);
    const outcome = await input.save(text, day);
    setSaving(false);
    if (outcome.saved) {
      resolve();
      return;
    }
    setErrors({
      value: outcome.field === 'value' ? outcome.reason : null,
      day: outcome.field === 'day' ? outcome.reason : null,
    });
  };

  const actions = {
    onCancel: () => goBack(),
    cancelTestID: 'threshold-editor-cancel',
    confirm: {
      label: t('common.done'),
      onPress: () => void save(),
      disabled: !canSave,
      testID: 'threshold-editor-done',
    },
  };

  return (
    <View testID="threshold-editor">
      <SheetHeader title={input.label} {...actions} />
      <View style={styles.body}>
        <TextField
          testID="threshold-editor-input"
          label={input.label}
          unit={input.unit}
          value={text}
          onChangeText={(next) => {
            setText(next);
            setErrors((current) => ({ ...current, value: null }));
          }}
          keyboardType={input.keyboardType}
          hint={input.hint}
          error={errors.value}
          autoFocus
          selectTextOnFocus
        />
        {input.keepLabel !== undefined && text === input.initial ? (
          <Button
            testID="threshold-editor-keep"
            label={input.keepLabel}
            variant="primary"
            disabled={saving}
            onPress={() => void save(true)}
          />
        ) : null}
        {input.initialDay === undefined ? null : (
          <TextField
            testID="threshold-editor-day"
            label={t('thresholds.holdsFrom')}
            value={day}
            onChangeText={(next) => {
              setDay(next);
              setErrors((current) => ({ ...current, day: null }));
            }}
            keyboardType="numbers-and-punctuation"
            hint={t('thresholds.holdsFromHint')}
            error={errors.day}
          />
        )}
      </View>
      <SheetActions {...actions} />
    </View>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: layout.screenPadding, gap: spacing.md },
});

export default withScreenBoundary(ThresholdEditorContent, 'ThresholdEditor');
