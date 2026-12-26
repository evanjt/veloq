import React, { useEffect, useState } from 'react';
import { StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import { FfiSourceKind } from 'veloqrs';

import { useTheme } from '@/shared/app';
import { goBack } from '@/shared/app/navigation';
import { useSheetOpener, useSheetRequest } from '@/shared/app/sheetRequest';
import { useDiscardGuard } from '@/shared/app/useDiscardGuard';
import { Button, Row, SheetActions, SheetHeader, Stack, TextField } from '@/shared/ui';
import { SheetScrollView } from '@/shared/ui/SheetScrollView';
import { colors, darkColors, layout, spacing, typography } from '@/theme';
import { toActivityType } from '@/types';
import { SOURCE_NAME_KEY } from '@/shared/format/syncErrorReason';
import { formatEpochDayUtc } from '@/shared/format/format';
import {
  activityEditChangeLine,
  activityEditForm,
  activityEditOf,
  activityEditSourceForm,
  changedActivityEditFields,
  isActivityEdited,
  saveActivityEdit,
} from '@/features/activity';
import { RpeSlider } from '@/features/recording';

/** The middle of the effort scale, where a first rating starts. */
const FIRST_EFFORT = 5;

/** The source's value under a field that differs from it, with a control to use it. */
function SourceValue({
  field,
  name,
  value,
  color,
  onUse,
}: {
  field: string;
  name: string;
  value: string;
  color: string;
  onUse: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Stack row>
      <Text testID={`activity-edit-${field}-source`} style={[styles.source, { color }]}>
        {t('activityDetail.edit.source', { name, value })}
      </Text>
      <Button
        testID={`activity-edit-${field}-use`}
        label={t('activityDetail.edit.useSource')}
        variant="ghost"
        onPress={onUse}
      />
    </Stack>
  );
}

/**
 * The athlete's edit of an activity's name, sport, description and effort. Done stores the
 * edit through the engine, which keeps it over every later sync; Restore original puts the source's
 * values in the form, so Done stores them and Cancel leaves the stored edit. Nothing is sent to the source.
 */
export function ActivityEditSheet() {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const { input, resolve } = useSheetRequest<'sheets/activity-edit'>();
  const openSheet = useSheetOpener();
  const [form, setForm] = useState(() => (input ? activityEditForm(input.edits) : null));
  const [error, setError] = useState<string | null>(null);
  // Done stores the edit and then leaves. The hold comes off first, because leaving is a go-back
  // and a held one would ask about changes that were just kept.
  const [stored, setStored] = useState(false);
  // The save runs off the JS thread, so Done waits on it rather than freezing the sheet.
  const [saving, setSaving] = useState(false);
  const typed =
    !!input && !!form && changedActivityEditFields(form, activityEditForm(input.edits)).length > 0;
  useDiscardGuard(typed && !stored);
  useEffect(() => {
    if (stored) resolve(true);
  }, [stored, resolve]);
  if (!input || !form) return null;

  const textSecondary = isDark ? darkColors.textSecondary : colors.textSecondary;
  const store = (edit: Parameters<typeof saveActivityEdit>[1]) => {
    const changed = changedActivityEditFields(form, activityEditForm(input.edits));
    if (saving) return;
    setSaving(true);
    void saveActivityEdit(input.activityId, edit, changed).then((ok) => {
      setSaving(false);
      if (ok) setStored(true);
      else setError(t('activityDetail.edit.failed'));
    });
  };

  const sourceName = t(SOURCE_NAME_KEY[input.sourceKind ?? FfiSourceKind.Intervals]);
  const source = input.edits.source;
  const sourceForm = activityEditSourceForm(source);
  const nameDiffers = source.name !== undefined && form.name.trim() !== sourceForm.name.trim();
  const sportDiffers = source.sport !== undefined && form.sport !== sourceForm.sport;
  const descriptionDiffers = form.description !== sourceForm.description;
  const edited = isActivityEdited(input.edits);
  // A sport a paired lift set is the pairing's, until the athlete picks another.
  const pairedSport =
    input.edits.joined &&
    input.edits.edited.sport != null &&
    form.sport === input.edits.edited.sport;
  const changes = input.edits.changes ?? [];

  const chooseSport = async () => {
    const result = await openSheet('sheets/activity-type', {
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
      disabled: saving,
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
      {nameDiffers ? (
        <SourceValue
          name={sourceName}
          field="name"
          value={sourceForm.name}
          color={textSecondary}
          onUse={() => setForm({ ...form, name: sourceForm.name })}
        />
      ) : null}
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
      {sportDiffers && sourceForm.sport ? (
        <SourceValue
          name={sourceName}
          field="sport"
          value={t(`activityTypes.${sourceForm.sport}`, sourceForm.sport)}
          color={textSecondary}
          onUse={() => setForm({ ...form, sport: sourceForm.sport })}
        />
      ) : null}
      {pairedSport ? (
        <Text
          testID="activity-edit-sport-pairing"
          style={[styles.source, { color: textSecondary }]}
        >
          {t('activityDetail.edit.setByPairing')}
        </Text>
      ) : null}
      <TextField
        testID="activity-edit-description"
        label={t('activityDetail.edit.description')}
        value={form.description}
        placeholder={t('recording.notesPlaceholder')}
        onChangeText={(description) => setForm({ ...form, description })}
        multiline
        style={styles.field}
      />
      {descriptionDiffers ? (
        <SourceValue
          name={sourceName}
          field="description"
          value={sourceForm.description}
          color={textSecondary}
          onUse={() => setForm({ ...form, description: sourceForm.description })}
        />
      ) : null}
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
      <Text style={[styles.note, { color: textSecondary }]}>
        {t('activityDetail.edit.kept', { name: sourceName })}
      </Text>
      {input.edits.editedAt != null ? (
        <Text testID="activity-edit-edited-at" style={[styles.note, { color: textSecondary }]}>
          {t('activityDetail.edit.editedOn', { day: formatEpochDayUtc(input.edits.editedAt) })}
        </Text>
      ) : null}
      {changes.length > 0 ? (
        <Stack gap="xs" testID="activity-edit-changes" style={styles.field}>
          <Text style={styles.label}>{t('activityDetail.edit.changes.title')}</Text>
          {changes.map((change) => (
            <Text
              key={`${change.at}-${change.field}-${change.actor}-${change.after ?? ''}`}
              style={[styles.source, { color: textSecondary }]}
            >
              {activityEditChangeLine(change, t)}
            </Text>
          ))}
        </Stack>
      ) : null}
      {edited ? (
        <Button
          testID="activity-edit-restore"
          label={t('activityDetail.edit.restore')}
          variant="ghost"
          onPress={() => setForm(sourceForm)}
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
  source: { ...typography.caption, flex: 1 },
  note: { ...typography.caption, marginTop: spacing.md },
  start: { marginTop: spacing.sm, alignSelf: 'flex-start' },
});
