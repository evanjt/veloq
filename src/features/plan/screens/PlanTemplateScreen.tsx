import React, { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Stack as RouterStack, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { fitness, strength, type FfiPlanTemplateWeek, type FfiWeekPlanLine } from 'veloqrs';

import { lineName, useWeekPlanActions, useWeekPlanVersion, weekOf } from '@/features/fitness';
import { useTheme } from '@/shared/app';
import { goBack } from '@/shared/app/navigation';
import { useSheetOpener } from '@/shared/app/sheetRequest';
import { formatDuration, formatWeekdayName } from '@/shared/format/format';
import { engineErrorMessage } from '@/shared/native/engineError';
import { formatLocalDate } from '@/shared/time/localDay';
import {
  Button,
  Divider,
  EmptyState,
  IconButton,
  NameText,
  Row,
  Stack,
  textStyle,
  Txt,
} from '@/shared/ui';
import { MenuPopup, type MenuPopupAction } from '@/shared/ui/ContextMenu';
import { confirmAction } from '@/shared/ui/dialog';
import { showNotice } from '@/shared/ui/Notice';
import { ScreenSafeAreaView } from '@/shared/ui/ScreenSafeAreaView';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import { iconSize, layout, spacing } from '@/theme';

/**
 * A saved plan's weeks, "Week 2 of 8" with no dates, each entry edited with the same sheet as an
 * entry of the plan. Changing the plan changes the plan alone: no dated entry moves.
 */
function strengthWorkouts() {
  return strength
    .getStrengthStartData(Math.floor(Date.now() / 1000))
    .workouts.map((w) => ({ id: w.id, name: w.name }));
}

function PlanTemplateScreen() {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const openSheet = useSheetOpener();
  const { id } = useLocalSearchParams<{ id: string }>();
  const today = formatLocalDate(new Date());
  const [version, refresh] = useWeekPlanVersion();
  const { applyCommands } = useWeekPlanActions({ monday: weekOf(today).monday, today, refresh });

  // `version` moves on every plan change, so the plan is read again after each write.
  const plan = useMemo(() => {
    void version;
    return id ? fitness.getPlanTemplate(id) : null;
  }, [id, version]);

  if (!plan) {
    return (
      <ScreenSafeAreaView testID="plan-template-screen">
        <EmptyState
          icon="calendar-blank-outline"
          title={t('planLibrary.planGone')}
          testID="plan-template-gone"
        />
      </ScreenSafeAreaView>
    );
  }

  const count = plan.weeks.length;
  const notSaved = t('weekPlan.notSaved');
  const write = (change: () => unknown) => {
    try {
      change();
    } catch (error) {
      showNotice({ message: engineErrorMessage(error) || notSaved });
    }
    refresh();
  };

  const openEntry = async (week: FfiPlanTemplateWeek, line: FfiWeekPlanLine | null) => {
    if (!plan.readable) return;
    const workouts = strengthWorkouts();
    const answer = await openSheet('sheets/plan-line', {
      week: week.monday,
      line,
      workouts,
      usualSport: null,
      template: true,
    });
    if (answer.kind !== 'selected' || answer.value.length === 0) return;
    write(() => fitness.changePlanTemplateWeek(plan.id, week.number, answer.value));
    // The plan keeps its own copy of a built workout, so the one it was built as is dropped.
    answer.value
      .flatMap((c) =>
        (c.tag === 'Add' || c.tag === 'Edit') && c.inner.draft.workoutId != null
          ? [c.inner.draft.workoutId]
          : []
      )
      .forEach((workoutId) => strength.discardUnusedPlanWorkout(workoutId));
  };

  const beginPlan = async () => {
    const answer = await openSheet('sheets/plan-use', { id: plan.id, name: plan.name, today });
    if (answer.kind !== 'selected') return;
    applyCommands([answer.value], t('planLibrary.planLaid', { name: plan.name }));
  };

  const menu: MenuPopupAction[] = [
    ...(plan.readable
      ? [
          {
            key: 'use',
            label: t('planLibrary.beginPlan'),
            testID: 'plan-template-menu-use',
            onPress: () => void beginPlan(),
          },
          {
            key: 'remove-week',
            label: t('planLibrary.removeLastWeek'),
            disabled: count <= 1,
            testID: 'plan-template-menu-remove-week',
            onPress: () =>
              write(() => fitness.setPlanTemplateWeeks(plan.id, Math.max(1, count - 1))),
          },
        ]
      : []),
    {
      key: 'rename',
      label: t('planLibrary.rename'),
      testID: 'plan-template-menu-rename',
      onPress: () =>
        void openSheet('sheets/rename', {
          title: t('planLibrary.renamePlan'),
          label: t('planLibrary.name'),
          initial: plan.name,
          save: async (name) => {
            try {
              fitness.renamePlanTemplate(plan.id, name.trim());
              refresh();
              return { saved: true };
            } catch (error) {
              return { saved: false, reason: engineErrorMessage(error) || notSaved };
            }
          },
        }),
    },
    {
      key: 'duplicate',
      label: t('planLibrary.duplicate'),
      testID: 'plan-template-menu-duplicate',
      onPress: () =>
        write(() =>
          fitness.duplicatePlanTemplate(plan.id, t('planLibrary.copyOf', { name: plan.name }))
        ),
    },
    {
      key: 'delete',
      label: t('planLibrary.delete'),
      destructive: true,
      testID: 'plan-template-menu-delete',
      onPress: () =>
        confirmAction({
          title: t('planLibrary.deletePlanTitle', { name: plan.name }),
          message: t('planLibrary.deletePlanMessage'),
          confirmLabel: t('planLibrary.delete'),
          cancelLabel: t('common.cancel'),
          destructive: true,
          onConfirm: () => {
            write(() => fitness.deletePlanTemplate(plan.id));
            goBack();
          },
        }),
    },
  ];

  const dayOf = (line: FfiWeekPlanLine) =>
    line.day ? formatWeekdayName(line.day, 'short') : t('weekPlan.anyDay');

  return (
    <ScreenSafeAreaView testID="plan-template-screen">
      <RouterStack.Screen
        options={{ title: plan.name, headerRight: () => <TemplateMenu entries={menu} /> }}
      />
      {plan.readable ? null : (
        <Txt role="caption" tone="secondary" style={styles.notice} testID="plan-template-newer">
          {t('planLibrary.newerPlan')}
        </Txt>
      )}
      <ScrollView style={styles.fill} contentContainerStyle={styles.list}>
        {plan.weeks.map((week) => (
          <View key={week.number} testID={`plan-template-week-${week.number}`}>
            <Stack row justify="between" align="center" style={styles.weekHead}>
              <Txt role="bodyBold" fit>
                {t('planLibrary.weekOf', { number: week.number, count })}
              </Txt>
              {plan.readable ? (
                <Button
                  testID={`plan-template-add-${week.number}`}
                  label={t('weekPlan.add')}
                  variant="ghost"
                  onPress={() => void openEntry(week, null)}
                />
              ) : null}
            </Stack>
            {week.lines.length === 0 ? (
              <Txt role="caption" tone="secondary" style={styles.entry}>
                {t('planLibrary.emptyWeek')}
              </Txt>
            ) : (
              week.lines.map((line) => {
                const time = line.plannedSeconds != null ? formatDuration(line.plannedSeconds) : '';
                return (
                  <Row
                    key={line.id}
                    testID={`plan-template-entry-${line.id}`}
                    behaviour="navigate"
                    inset="none"
                    disabled={!plan.readable}
                    accessibilityLabel={[dayOf(line), lineName(line, t), time]
                      .filter(Boolean)
                      .join(', ')}
                    onPress={() => void openEntry(week, line)}
                  >
                    <Txt role="caption" tone="secondary" fit style={styles.day}>
                      {dayOf(line)}
                    </Txt>
                    <NameText style={[textStyle('body', 'primary', isDark), styles.fill]}>
                      {lineName(line, t)}
                    </NameText>
                    <Txt role="caption" tone="secondary" fit>
                      {time}
                    </Txt>
                  </Row>
                );
              })
            )}
            <Divider />
          </View>
        ))}
      </ScrollView>
      {plan.readable ? (
        <Stack row gap="sm" style={styles.bar}>
          <Button
            testID="plan-template-add-week"
            label={t('planLibrary.addWeek')}
            variant="secondary"
            onPress={() => write(() => fitness.setPlanTemplateWeeks(plan.id, count + 1))}
          />
          <Button
            testID="plan-template-use"
            label={t('planLibrary.beginPlan')}
            onPress={() => void beginPlan()}
          />
        </Stack>
      ) : null}
    </ScreenSafeAreaView>
  );
}

/** The saved plan's header menu. */
function TemplateMenu({ entries }: { entries: MenuPopupAction[] }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <MenuPopup
      title={t('activity.moreActions')}
      entries={entries}
      visible={open}
      onDismiss={() => setOpen(false)}
    >
      <IconButton
        testID="plan-template-menu"
        accessibilityLabel={t('activity.moreActions')}
        onPress={() => setOpen(true)}
      >
        <IconButton.Glyph name="dots-vertical" size={iconSize.lg} />
      </IconButton>
    </MenuPopup>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  notice: { paddingHorizontal: layout.screenPadding, paddingTop: spacing.sm },
  list: { paddingHorizontal: layout.screenPadding, paddingBottom: spacing.md },
  weekHead: { minHeight: layout.minTapTarget },
  entry: { minHeight: layout.minTapTarget, justifyContent: 'center' },
  day: { width: layout.minTapTarget },
  bar: {
    alignItems: 'center',
    paddingHorizontal: layout.screenPadding,
    paddingVertical: spacing.xs,
  },
});

export default withScreenBoundary(PlanTemplateScreen, 'PlanTemplate');
