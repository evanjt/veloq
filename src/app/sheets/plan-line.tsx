import React, { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import {
  DEFAULT_LINE_SPORT,
  STRENGTH_SPORT,
  WEEK_PLAN_TEXT_LIMIT,
  followShown,
  lineForm,
  lineHasContent,
  savedWeek,
  sportName,
  saveCommands,
  type LineForm,
} from '@/features/fitness';
import { PLAN_LINE_SPORTS } from '@/shared/activity/planLineSports';
import { goBack } from '@/shared/app/navigation';
import { useSheetRequest } from '@/shared/app/sheetRequest';
import { useMetricSystem } from '@/shared/app/useMetricSystem';
import { formatDistance, formatDuration, formatShortDateWithWeekday } from '@/shared/format/format';
import { useEngineRead } from '@/shared/native/useEngineSubscription';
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
import { SheetScrollView } from '@/shared/ui/SheetScrollView';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import { layout, spacing } from '@/theme';
import { fitness, FfiWeekPlanCommand, type FfiWeekPlanStep } from 'veloqrs';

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

function stepLabel(step: FfiWeekPlanStep, isMetric: boolean, restLabel: string): string {
  const measure =
    step.seconds != null
      ? formatDuration(step.seconds)
      : step.metres != null
        ? formatDistance(step.metres, isMetric)
        : '';
  return [step.rest ? restLabel : '', measure, step.text].filter((part) => part !== '').join(' · ');
}

function PlanLineSheetContent() {
  const { t } = useTranslation();
  const isMetric = useMetricSystem();
  const { input, resolve } = useSheetRequest<'sheets/plan-line'>();
  const [form, setForm] = useState<LineForm>(() =>
    input ? lineForm(input.week, input.line, input.day) : lineForm('', null)
  );
  const days = useMemo(
    () => (input ? dayLabels(savedWeek(input.week, form.nextWeek)) : []),
    [input, form.nextWeek]
  );
  const readSteps = useEngineRead(['settings']);
  const steps = useMemo(
    () => readSteps(() => fitness.readWeekPlanSteps(form.sport || DEFAULT_LINE_SPORT, form.text)),
    [form.sport, form.text, readSteps]
  );
  if (!input) return null;

  const { line, week, workouts } = input;
  const set = (patch: Partial<LineForm>) => setForm((prev) => ({ ...prev, ...patch }));
  const commands = saveCommands(week, line, form);
  const canSave = lineHasContent(form) && commands.length > 0;
  const sports =
    line && !PLAN_LINE_SPORTS.some((s) => s === line.sport)
      ? [line.sport, ...PLAN_LINE_SPORTS]
      : PLAN_LINE_SPORTS;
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
    <SheetScrollView testID="plan-line-sheet" footer={<SheetActions {...actions} />}>
      <SheetHeader title={t(line ? 'weekPlan.editLine' : 'weekPlan.addLine')} {...actions} />
      <View style={styles.body}>
        <Stack gap="md">
          <TextField
            testID="plan-line-text"
            label={t('weekPlan.lineText')}
            value={form.text}
            onChangeText={(text) => set({ text })}
            maxLength={WEEK_PLAN_TEXT_LIMIT}
            autoFocus={!line}
          />
          {steps.length > 0 && form.savedWorkoutId == null ? (
            <>
              <Stack gap="xs" testID="plan-line-steps">
                {steps.map((step, i) => (
                  <Txt key={i} role="caption" tone="secondary" testID={`plan-line-step-${i}`}>
                    {stepLabel(step, isMetric, t('weekPlan.stepRest'))}
                  </Txt>
                ))}
              </Stack>
              <SwitchRow
                testID="plan-line-follow"
                title={t('weekPlan.followSteps')}
                value={followShown(line, form, steps)}
                onValueChange={(follow) => set({ follow })}
              />
            </>
          ) : null}
          <Txt role="captionBold" tone="secondary">
            {t('weekPlan.sport')}
          </Txt>
          <ToggleButtonRow
            layout="hug"
            testID="plan-line-sport"
            value={form.sport || DEFAULT_LINE_SPORT}
            onValueChange={(sport) => set({ sport })}
            options={sports.map((sport) => ({ value: sport, label: sportName(sport, t) }))}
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
                  set(
                    value === NO_WORKOUT
                      ? { savedWorkoutId: null }
                      : { savedWorkoutId: value, sport: STRENGTH_SPORT }
                  )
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
    </SheetScrollView>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: layout.screenPadding, paddingBottom: spacing.md },
});

export default withScreenBoundary(PlanLineSheetContent, 'PlanLine');
