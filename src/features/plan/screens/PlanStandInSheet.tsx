import React, { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';

import { shiftWeek, weekRange } from '@/features/fitness';
import { useTheme } from '@/shared/app';
import { goBack } from '@/shared/app/navigation';
import { useSheetRequest } from '@/shared/app/sheetRequest';
import { ABSENT } from '@/shared/format/absent';
import { formatDuration, formatShortDateWithWeekday } from '@/shared/format/format';
import { addLocalDays, formatLocalDate } from '@/shared/time/localDay';
import {
  Button,
  NameText,
  SheetActions,
  SheetHeader,
  Stack,
  Stepper,
  TextField,
  textStyle,
  ToggleButton,
  Txt,
} from '@/shared/ui';
import { SheetScrollView } from '@/shared/ui/SheetScrollView';
import { layout, spacing } from '@/theme';

import {
  standInChangeCommand,
  standInForm,
  standInMoveCommand,
  type StandInForm,
} from '../lib/standIn';

const DAYS_IN_WEEK = 7;
const TIME_SCALE = { perStored: 1 / 60, step: 5 } as const;
const MAX_SECONDS = 24 * 3600;
const NAME_LIMIT = 200;
const TIME_OF_DAY = /^([01]\d|2[0-3]):[0-5]\d$/;

function daysOf(monday: string): string[] {
  const start = new Date(`${monday}T12:00:00`);
  return Array.from({ length: DAYS_IN_WEEK }, (_, i) => formatLocalDate(addLocalDays(start, i)));
}

/**
 * Move or change an entry a source sent, in Veloq only: the source keeps its own, and the change
 * is drawn in its place. One command, so one Undo.
 */
export function PlanStandInSheet() {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const { input, resolve } = useSheetRequest<'sheets/plan-stand-in'>();
  const [week, setWeek] = useState(input?.week ?? '');
  const [day, setDay] = useState<string | null>(input?.day ?? null);
  const opened = useMemo<StandInForm | null>(
    () => (input ? standInForm(input.entry) : null),
    [input]
  );
  const [form, setForm] = useState<StandInForm | null>(opened);
  const days = useMemo(() => (week ? daysOf(week) : []), [week]);

  if (!input || !opened || !form) return null;
  const { entry, mode } = input;
  const moving = mode === 'move';
  const set = (patch: Partial<StandInForm>) => setForm((was) => (was ? { ...was, ...patch } : was));
  const timeValid = form.startsAt === '' || TIME_OF_DAY.test(form.startsAt);
  const command = moving
    ? day != null && day !== input.day
      ? standInMoveCommand(entry, day)
      : null
    : timeValid
      ? standInChangeCommand(entry, opened, form)
      : null;
  const originalDay = entry.changedHere?.originalDay ?? input.day;

  const actions = {
    onCancel: () => goBack(),
    cancelTestID: 'plan-stand-in-cancel',
    confirm: {
      label: t(moving ? 'weekPlan.moveConfirm' : 'common.save'),
      onPress: () => {
        if (command) resolve(command);
      },
      disabled: command == null,
      testID: 'plan-stand-in-confirm',
    },
  };

  return (
    <SheetScrollView testID="plan-stand-in-sheet" footer={<SheetActions {...actions} />}>
      <SheetHeader
        title={t(moving ? 'weekPlan.standInMove' : 'weekPlan.standInChange')}
        {...actions}
      />
      <View style={styles.body}>
        <Stack gap="sm">
          <NameText style={textStyle('bodyBold', 'primary', isDark)}>{entry.name}</NameText>
          {/* Held at one line so the sheet does not move as the choice changes. */}
          <Txt role="caption" tone="secondary" fit testID="plan-stand-in-help">
            {originalDay
              ? t('weekPlan.standInMoveHelp', { day: formatShortDateWithWeekday(originalDay) })
              : ' '}
          </Txt>
          {moving ? (
            <>
              <Stack row gap="sm">
                <Button
                  testID="plan-stand-in-earlier"
                  label={t('weekPlan.earlierWeek')}
                  variant="ghost"
                  onPress={() => setWeek(shiftWeek(week, -1))}
                />
                <Txt role="body" testID="plan-stand-in-week">
                  {weekRange(week, t)}
                </Txt>
                <Button
                  testID="plan-stand-in-later"
                  label={t('weekPlan.laterWeek')}
                  variant="ghost"
                  onPress={() => setWeek(shiftWeek(week, 1))}
                />
              </Stack>
              <Stack row wrap gap="sm">
                {days.map((d) => (
                  <ToggleButton
                    key={d}
                    testID={`plan-stand-in-day-${d}`}
                    label={formatShortDateWithWeekday(d)}
                    selected={day === d}
                    onPress={() => setDay(d)}
                  />
                ))}
              </Stack>
            </>
          ) : (
            <Stack gap="md">
              <TextField
                testID="plan-stand-in-name"
                label={t('weekPlan.standInName')}
                value={form.name}
                onChangeText={(name) => set({ name })}
                maxLength={NAME_LIMIT}
              />
              <Txt role="captionBold" tone="secondary">
                {t('weekPlan.time')}
              </Txt>
              <Stepper
                testID="plan-stand-in-time"
                accessibilityLabel={t('weekPlan.time')}
                decrementLabel={t('weekPlan.timeLess')}
                incrementLabel={t('weekPlan.timeMore')}
                value={form.seconds ?? 0}
                min={0}
                max={MAX_SECONDS}
                scale={TIME_SCALE}
                format={(v) => (v > 0 ? formatDuration(v) : ABSENT)}
                onChange={(v) => set({ seconds: v > 0 ? v : null })}
              />
              <TextField
                testID="plan-stand-in-starts-at"
                label={t('weekPlan.startsAt')}
                value={form.startsAt}
                onChangeText={(startsAt) => set({ startsAt })}
                maxLength={5}
                placeholder="06:30"
                error={timeValid ? null : t('weekPlan.startsAtInvalid')}
              />
              <TextField
                testID="plan-stand-in-words"
                label={t('weekPlan.standInWords')}
                value={form.words}
                onChangeText={(words) => set({ words })}
                multiline
              />
            </Stack>
          )}
        </Stack>
      </View>
    </SheetScrollView>
  );
}

const styles = StyleSheet.create({
  body: { paddingHorizontal: layout.screenPadding, paddingBottom: spacing.md },
});
