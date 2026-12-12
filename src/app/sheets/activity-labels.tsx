import React, { useState } from 'react';
import { StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { useTheme } from '@/shared/app';
import { goBack } from '@/shared/app/navigation';
import { useSheetRequest } from '@/shared/app/sheetRequest';
import { Row, SheetActions, SheetHeader, TextField, ToggleButton } from '@/shared/ui';
import { SheetScrollView } from '@/shared/ui/SheetScrollView';
import { Stack } from '@/shared/ui/Stack';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import { colors, darkColors, layout, spacing, typography } from '@/theme';
import {
  applyActivityLabels,
  labelSheetModel,
  refreshLibraryLabels,
  useLibraryLabels,
} from '@/features/activity';

/**
 * The labels on one activity. Each add or remove is the engine's one write for it, so a label shows
 * here only once it is stored, and a refusal shows the engine's sentence under the field.
 */
function ActivityLabelsSheetContent() {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const queryClient = useQueryClient();
  const { input, resolve } = useSheetRequest<'sheets/activity-labels'>();
  const { data: library = [] } = useLibraryLabels();
  const [carried, setCarried] = useState<string[] | null>(null);
  const [typed, setTyped] = useState('');
  const [error, setError] = useState<string | null>(null);
  if (!input) return null;

  const labels = carried ?? input.labels;
  const model = labelSheetModel(typed, library, labels);
  const quiet = isDark ? darkColors.textSecondary : colors.textSecondary;

  const write = (add: string[], remove: string[]) => {
    const answer = applyActivityLabels(input.activityId, add, remove);
    if (!answer.ok) {
      setError(answer.reason || t('activityDetail.labels.failed'));
      return;
    }
    setError(null);
    setTyped('');
    setCarried([...labels.filter((label) => !remove.includes(label)), ...add]);
    void refreshLibraryLabels(queryClient);
  };

  const actions = {
    onCancel: () => goBack(),
    cancelTestID: 'activity-labels-cancel',
    confirm: {
      label: t('common.done'),
      onPress: () => resolve(true),
      testID: 'activity-labels-done',
    },
  };

  return (
    <SheetScrollView
      testID="activity-labels-sheet"
      contentContainerStyle={styles.body}
      footer={<SheetActions {...actions} />}
    >
      <SheetHeader title={t('activityDetail.labels.title')} {...actions} />
      <Stack row wrap gap="xs" paddingV="xs">
        {labels.map((label) => (
          <ToggleButton
            key={label}
            testID={`activity-labels-chip-${label.toLowerCase()}`}
            label={label}
            selected
            accessibilityLabel={t('activityDetail.labels.remove', { label })}
            onPress={() => write([], [label])}
          />
        ))}
      </Stack>
      <TextField
        testID="activity-labels-field"
        label={t('activityDetail.labels.field')}
        value={typed}
        onChangeText={(text) => {
          setTyped(text);
          setError(null);
        }}
        maxLength={40}
        autoCapitalize="none"
        returnKeyType="done"
        onSubmitEditing={() => {
          if (model.newLabel) write([model.newLabel], []);
        }}
        error={error}
      />
      {model.newLabel ? (
        <Row
          testID="activity-labels-new"
          behaviour="act"
          icon="plus"
          accessibilityLabel={t('activityDetail.labels.add', { label: model.newLabel })}
          onPress={() => write([model.newLabel as string], [])}
          inset="none"
        >
          <Text style={styles.label}>
            {t('activityDetail.labels.add', { label: model.newLabel })}
          </Text>
        </Row>
      ) : null}
      {model.suggestions.map(({ label, activityCount }) => (
        <Row
          key={label}
          testID={`activity-labels-suggestion-${label.toLowerCase()}`}
          behaviour="act"
          accessibilityLabel={label}
          accessibilityValue={String(activityCount)}
          value={String(activityCount)}
          onPress={() => write([label], [])}
          inset="none"
        >
          <Text style={styles.label}>{label}</Text>
        </Row>
      ))}
      {model.suggestions.length === 0 && !model.newLabel && typed.trim() === '' ? (
        <Text style={[styles.note, { color: quiet }]}>{t('activityDetail.labels.none')}</Text>
      ) : null}
    </SheetScrollView>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: layout.screenPadding, paddingBottom: spacing.lg },
  label: { ...typography.body, flex: 1 },
  note: { ...typography.caption, marginTop: spacing.md },
});

export default withScreenBoundary(ActivityLabelsSheetContent, 'ActivityLabels');
