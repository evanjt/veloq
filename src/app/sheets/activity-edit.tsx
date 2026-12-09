import React, { useState } from 'react';
import { StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import { activities } from 'veloqrs';

import { useTheme } from '@/shared/app';
import { goBack } from '@/shared/app/navigation';
import { useSheetOpener, useSheetRequest } from '@/shared/app/sheetRequest';
import { Button, Row, SheetActions, SheetHeader, TextField } from '@/shared/ui';
import { SheetScrollView } from '@/shared/ui/SheetScrollView';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import { colors, darkColors, layout, spacing, typography } from '@/theme';
import { toActivityType, type ActivityType } from '@/types';
import {
  activityEditForm,
  activityEditOf,
  isActivityEdited,
  type ActivityEditSheetInput,
} from '@/features/activity';
import { RpeSlider } from '@/features/recording';
import type { ActivityTypeSheetInput } from './activity-type';

/** The middle of the effort scale, where a first rating starts. */
const FIRST_EFFORT = 5;

/**
 * The athlete's edit of an activity's name, sport, description and effort. Done stores the
 * edit through the engine, which keeps it over every later sync; Restore original clears it, so
 * each field shows the source's value again. Nothing is sent to the source.
 */
function ActivityEditSheetContent() {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const { input, resolve } = useSheetRequest<ActivityEditSheetInput, true>();
  const openSheet = useSheetOpener();
  const [form, setForm] = useState(() => (input ? activityEditForm(input.edits) : null));
  const [error, setError] = useState<string | null>(null);
  if (!input || !form) return null;

  const textSecondary = isDark ? darkColors.textSecondary : colors.textSecondary;
  const store = (edit: Parameters<typeof activities.setActivityEdit>[1]) => {
    if (activities.setActivityEdit(input.activityId, edit)) {
      resolve(true);
      return;
    }
    setError(t('activityDetail.edit.failed'));
  };

  const chooseSport = async () => {
    const result = await openSheet<ActivityTypeSheetInput, ActivityType>('sheets/activity-type', {
      selectedType: toActivityType(form.sport ?? ''),
    });
    if (result.kind === 'selected') setForm({ ...form, sport: result.value });
  };

  const actions = {
    onCancel: () => goBack(),
    cancelTestID: 'activity-edit-cancel',
    confirm: {
      label: t('common.done'),
      onPress: () => store(activityEditOf(form, input.edits.source)),
      testID: 'activity-edit-save',
    },
  };

  return (
    <SheetScrollView
      testID="activity-edit-sheet"
      contentContainerStyle={styles.body}
      footer={<SheetActions {...actions} />}
    >
      <SheetHeader title={t('activityDetail.edit.title')} {...actions} />
      <TextField
        testID="activity-edit-name"
        label={t('recording.activityName')}
        value={form.name}
        {...(input.edits.source.name !== undefined && { placeholder: input.edits.source.name })}
        onChangeText={(name) => {
          setForm({ ...form, name });
          setError(null);
        }}
        maxLength={200}
        returnKeyType="done"
        error={error}
      />
      <Row
        testID="activity-edit-sport"
        behaviour="navigate"
        accessibilityLabel={t('recording.activityType')}
        accessibilityValue={form.sport ? t(`activityTypes.${form.sport}`, form.sport) : undefined}
        value={form.sport ? t(`activityTypes.${form.sport}`, form.sport) : undefined}
        onPress={() => void chooseSport()}
        inset="none"
      >
        <Text style={styles.label}>{t('recording.activityType')}</Text>
      </Row>
      <TextField
        testID="activity-edit-description"
        label={t('activityDetail.edit.description')}
        value={form.description}
        placeholder={t('recording.notesPlaceholder')}
        onChangeText={(description) => setForm({ ...form, description })}
        multiline
        style={styles.field}
      />
      <Text style={[styles.label, styles.field]}>{t('recording.rpe')}</Text>
      {form.rpe === undefined ? (
        <Button
          testID="activity-edit-rate"
          label={t('activityDetail.edit.rateEffort')}
          variant="secondary"
          onPress={() => setForm({ ...form, rpe: FIRST_EFFORT })}
          style={styles.start}
        />
      ) : (
        <RpeSlider
          value={form.rpe}
          onValueChange={(rpe) => setForm({ ...form, rpe })}
          textSecondary={textSecondary}
        />
      )}
      <Text style={[styles.note, { color: textSecondary }]}>{t('activityDetail.edit.kept')}</Text>
      {isActivityEdited(input.edits) ? (
        <Button
          testID="activity-edit-restore"
          label={t('activityDetail.edit.restore')}
          variant="ghost"
          onPress={() => store({})}
          style={styles.start}
        />
      ) : null}
    </SheetScrollView>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: layout.screenPadding, paddingBottom: spacing.lg },
  field: { marginTop: spacing.md },
  label: { ...typography.body, flex: 1 },
  note: { ...typography.caption, marginTop: spacing.md },
  start: { marginTop: spacing.sm, alignSelf: 'flex-start' },
});

export default withScreenBoundary(ActivityEditSheetContent, 'ActivityEdit');
