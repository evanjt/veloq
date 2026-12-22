import React, { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import {
  DEFAULT_LINE_SPORT,
  lineForm,
  lineHasContent,
  saveCommands,
  type LineForm,
} from '@/features/fitness/lib/weekPlanSheet';
import { goBack } from '@/shared/app/navigation';
import { useSheetRequest } from '@/shared/app/sheetRequest';
import { formatShortDateWithWeekday } from '@/shared/format/format';
import { addLocalDays, formatLocalDate, parseDay } from '@/shared/time/localDay';
import {
  Button,
  SheetActions,
  SheetHeader,
  Stack,
  SwitchRow,
  TextField,
  ToggleButtonRow,
  Txt,
} from '@/shared/ui';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import { layout, spacing } from '@/theme';
import { FfiWeekPlanCommand } from 'veloqrs';

const SPORTS = ['Ride', 'Run', 'Swim', 'WeightTraining', 'Walk', 'Workout'] as const;
const ANY_DAY = 'any';
const NO_WORKOUT = 'none';

function dayLabels(monday: string): string[] {
  const parts = parseDay(monday);
  if (!parts) return [];
  const start = new Date(parts.year, parts.month - 1, parts.day);
  return Array.from({ length: 7 }, (_, i) =>
    formatShortDateWithWeekday(formatLocalDate(addLocalDays(start, i)))
  );
}

function PlanLineSheetContent() {
  const { t } = useTranslation();
  const { input, resolve } = useSheetRequest<'sheets/plan-line'>();
  const [form, setForm] = useState<LineForm>(() =>
    input ? lineForm(input.week, input.line) : lineForm('', null)
  );
  const days = useMemo(() => (input ? dayLabels(input.week) : []), [input]);
  if (!input) return null;

  const { line, week, workouts } = input;
  const set = (patch: Partial<LineForm>) => setForm((prev) => ({ ...prev, ...patch }));
  const commands = saveCommands(week, line, form);
  const canSave = lineHasContent(form) && commands.length > 0;
  const sports = line && !SPORTS.some((s) => s === line.sport) ? [line.sport, ...SPORTS] : SPORTS;
  const moves = line?.day != null && form.dayOffset != null;

  const save = () => {
    if (canSave) resolve(commands);
  };
  const remove = () => {
    if (line) resolve([FfiWeekPlanCommand.Remove.new({ id: line.id }) as never]);
  };

  const actions = {
    onCancel: () => goBack(),
    cancelTestID: 'plan-line-cancel',
    confirm: {
      label: t('common.done'),
      onPress: save,
      disabled: !canSave,
      testID: 'plan-line-save',
    },
  };

  return (
    <View testID="plan-line-sheet">
      <SheetHeader title={t(line ? 'weekPlan.editLine' : 'weekPlan.addLine')} {...actions} />
      <View style={styles.body}>
        <Stack gap="md">
          <TextField
            testID="plan-line-text"
            label={t('weekPlan.lineText')}
            value={form.text}
            onChangeText={(text) => set({ text })}
            maxLength={255}
            autoFocus={!line}
          />
          <Txt role="captionBold" tone="secondary">
            {t('weekPlan.sport')}
          </Txt>
          <ToggleButtonRow
            layout="hug"
            testID="plan-line-sport"
            value={form.sport || DEFAULT_LINE_SPORT}
            onValueChange={(sport) => set({ sport })}
            options={sports.map((sport) => ({ value: sport, label: sport }))}
          />
          {workouts.length > 0 ? (
            <>
              <Txt role="captionBold" tone="secondary">
                {t('weekPlan.savedWorkout')}
              </Txt>
              <ToggleButtonRow
                layout="hug"
                testID="plan-line-workout"
                value={form.savedWorkoutId ?? NO_WORKOUT}
                onValueChange={(value) =>
                  set({ savedWorkoutId: value === NO_WORKOUT ? null : value })
                }
                options={[
                  { value: NO_WORKOUT, label: t('weekPlan.noWorkout') },
                  ...workouts.map((w) => ({ value: w.id, label: w.name })),
                ]}
              />
            </>
          ) : null}
          <Txt role="captionBold" tone="secondary">
            {t('weekPlan.day')}
          </Txt>
          <ToggleButtonRow
            layout="hug"
            testID="plan-line-day"
            value={form.dayOffset == null ? ANY_DAY : String(form.dayOffset)}
            onValueChange={(value) => set({ dayOffset: value === ANY_DAY ? null : Number(value) })}
            options={[
              ...days.map((label, i) => ({
                value: String(i),
                label,
                testID: `plan-line-day-${i}`,
              })),
              { value: ANY_DAY, label: t('weekPlan.anyDay'), testID: 'plan-line-day-any' },
            ]}
          />
          <SwitchRow
            testID="plan-line-next-week"
            title={t('weekPlan.nextWeek')}
            value={form.nextWeek}
            onValueChange={(nextWeek) =>
              set({ nextWeek, withLater: nextWeek ? false : form.withLater })
            }
          />
          {moves && !form.nextWeek ? (
            <SwitchRow
              testID="plan-line-with-later"
              title={t('weekPlan.withLater')}
              value={form.withLater}
              onValueChange={(withLater) => set({ withLater })}
            />
          ) : null}
          {line ? (
            <Button
              testID="plan-line-remove"
              label={t('weekPlan.remove')}
              variant="ghost"
              onPress={remove}
            />
          ) : (
            <Txt role="caption" tone="secondary" testID="plan-line-help">
              {t('weekPlan.addHelp')}
            </Txt>
          )}
        </Stack>
      </View>
      <SheetActions {...actions} />
    </View>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: layout.screenPadding, paddingBottom: spacing.md },
});

export default withScreenBoundary(PlanLineSheetContent, 'PlanLine');
