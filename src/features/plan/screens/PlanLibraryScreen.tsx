import React, { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import {
  fitness,
  FfiWeekPlanCommand,
  type FfiPlanLibraryEntry,
  type FfiPlanTemplateSummary,
} from 'veloqrs';

import {
  itemsFromBody,
  sportName,
  useWeekPlanActions,
  useWeekPlanVersion,
  weekOf,
} from '@/features/fitness';
import { useAthlete, useTheme } from '@/shared/app';
import { navigateTo } from '@/shared/app/navigation';
import { useSheetOpener } from '@/shared/app/sheetRequest';
import { formatShortDate } from '@/shared/format/format';
import { engineErrorMessage } from '@/shared/native/engineError';
import { formatLocalDate } from '@/shared/time/localDay';
import {
  Button,
  EmptyState,
  NameText,
  PressTarget,
  SegmentedSwitch,
  Stack,
  textStyle,
  Txt,
} from '@/shared/ui';
import { MenuPopup, type MenuPopupAction } from '@/shared/ui/ContextMenu';
import { confirmAction } from '@/shared/ui/dialog';
import { showNotice } from '@/shared/ui/Notice';
import { ScreenSafeAreaView } from '@/shared/ui/ScreenSafeAreaView';
import { withScreenBoundary } from '@/shared/ui/withScreenBoundary';
import { layout, spacing } from '@/theme';

import { pickWorkoutFile } from '../lib/workoutFile';

/** How long a new plan is, in weeks, before the athlete adds or takes off weeks. */
const NEW_PLAN_WEEKS = 4;

type List = 'workouts' | 'plans';

/** Writes through the engine, or tells the athlete why it refused, in its own words. */
function attempt<T>(write: () => T, fallback: string): T | null {
  try {
    return write();
  } catch (error) {
    showNotice({ message: engineErrorMessage(error) || fallback });
    return null;
  }
}

/**
 * Workouts and plans: the saved workouts, endurance and strength together, and the saved plans.
 * A workout opens its own builder and a plan its weeks. Each offers new, rename, duplicate and
 * delete, and a plan is laid on the calendar with one Undo.
 */
function PlanLibraryScreen() {
  const { t } = useTranslation();
  const openSheet = useSheetOpener();
  const { data: athlete } = useAthlete();
  const params = useLocalSearchParams<{ list?: string }>();
  const [list, setList] = useState<List>(params.list === 'plans' ? 'plans' : 'workouts');
  const today = formatLocalDate(new Date());
  const [version, refresh] = useWeekPlanVersion();
  const { applyCommands } = useWeekPlanActions({ monday: weekOf(today).monday, today, refresh });
  const gender = athlete?.sex === 'F' ? 'female' : 'male';

  // `version` moves on every plan change, so both lists are read again after a write.
  const workouts = useMemo(() => {
    void version;
    return fitness.getPlanLibrary();
  }, [version]);
  const plans = useMemo(() => {
    void version;
    return fitness.getPlanTemplates();
  }, [version]);

  const notSaved = t('weekPlan.notSaved');

  const openWorkout = async (entry: FfiPlanLibraryEntry) => {
    if (entry.shape === 'sets') {
      const result = await openSheet('sheets/strength-build', {
        mode: 'saved',
        savedId: entry.id,
        gender,
      });
      if (result.kind === 'selected') refresh();
      return;
    }
    const held = fitness.getPlanLibraryWorkout(entry.id);
    const items = held ? itemsFromBody(held.body) : null;
    if (!held || !items) {
      showNotice({ message: t('planLibrary.cannotOpen') });
      return;
    }
    // The sheet writes the steps and offers the coming copies the change.
    const answer = await openSheet('sheets/plan-steps', {
      sport: held.sport,
      items,
      saved: { id: entry.id, name: entry.name, today },
    });
    refresh();
    if (answer.kind === 'selected')
      showNotice({ message: t('planLibrary.workoutChanged', { name: entry.name }) });
  };

  const newWorkout = async () => {
    const result = await openSheet('sheets/strength-build', { mode: 'saved', gender });
    if (result.kind === 'selected') refresh();
  };

  /** Pick a workout file, preview it, then add it to a day or keep it. Each is one change with its Undo. */
  const addFromFile = async () => {
    let picked: Awaited<ReturnType<typeof pickWorkoutFile>>;
    try {
      picked = await pickWorkoutFile();
    } catch {
      showNotice({ message: t('planLibrary.fileUnreadable') });
      return;
    }
    if (!picked) return;
    const answer = await openSheet('sheets/plan-file', { ...picked, today });
    if (answer.kind !== 'selected') return;
    const { action, sport, name, day } = answer.value;
    const body = picked.read.steps;
    if (action === 'add') {
      applyCommands(
        [
          FfiWeekPlanCommand.AddSteps.new({
            draft: { week: weekOf(day).monday, day, sport, text: name },
            body,
          }) as never,
        ],
        t('planLibrary.fileAdded', { name })
      );
      return;
    }
    const saved = attempt(() => fitness.saveStepsForReuse(sport, name, body), notSaved);
    refresh();
    if (!saved) return;
    showNotice({
      message: t('planLibrary.fileSaved', { name }),
      action: {
        label: t('common.undo'),
        onPress: () => {
          attempt(() => fitness.deletePlanLibraryWorkout(saved.id), notSaved);
          refresh();
        },
      },
    });
  };

  const rename = (current: string, title: string, write: (name: string) => void) =>
    void openSheet('sheets/rename', {
      title,
      label: t('planLibrary.name'),
      initial: current,
      save: async (name) => {
        try {
          write(name.trim());
          refresh();
          return { saved: true };
        } catch (error) {
          return { saved: false, reason: engineErrorMessage(error) || notSaved };
        }
      },
    });

  const copyName = (name: string) => t('planLibrary.copyOf', { name });

  const workoutMenu = (entry: FfiPlanLibraryEntry): MenuPopupAction[] => [
    {
      key: 'rename',
      label: t('planLibrary.rename'),
      testID: 'plan-library-workout-rename',
      onPress: () =>
        rename(entry.name, t('planLibrary.renameWorkout'), (name) =>
          fitness.renamePlanLibraryWorkout(entry.id, name)
        ),
    },
    {
      key: 'duplicate',
      label: t('planLibrary.duplicate'),
      testID: 'plan-library-workout-duplicate',
      onPress: () => {
        attempt(
          () => fitness.duplicatePlanLibraryWorkout(entry.id, copyName(entry.name)),
          notSaved
        );
        refresh();
      },
    },
    {
      key: 'delete',
      label: t('planLibrary.delete'),
      destructive: true,
      testID: 'plan-library-workout-delete',
      onPress: () =>
        confirmAction({
          title: t('planLibrary.deleteWorkoutTitle', { name: entry.name }),
          message: t('planLibrary.deleteWorkoutMessage'),
          confirmLabel: t('planLibrary.delete'),
          cancelLabel: t('common.cancel'),
          destructive: true,
          onConfirm: () => {
            attempt(() => fitness.deletePlanLibraryWorkout(entry.id), notSaved);
            refresh();
          },
        }),
    },
  ];

  const beginPlan = async (plan: FfiPlanTemplateSummary) => {
    const answer = await openSheet('sheets/plan-use', { id: plan.id, name: plan.name, today });
    if (answer.kind !== 'selected') return;
    applyCommands([answer.value], t('planLibrary.planLaid', { name: plan.name }));
  };

  const newPlan = () =>
    void openSheet('sheets/rename', {
      title: t('planLibrary.newPlan'),
      label: t('planLibrary.name'),
      initial: '',
      save: async (name) => {
        try {
          const made = fitness.createPlanTemplate(name.trim(), NEW_PLAN_WEEKS);
          refresh();
          if (made) navigateTo({ pathname: '/plan-template', params: { id: made.id } });
          return { saved: true };
        } catch (error) {
          return { saved: false, reason: engineErrorMessage(error) || notSaved };
        }
      },
    });

  const planMenu = (plan: FfiPlanTemplateSummary): MenuPopupAction[] => [
    ...(plan.readable
      ? [
          {
            key: 'use',
            label: t('planLibrary.beginPlan'),
            testID: 'plan-library-plan-use',
            onPress: () => void beginPlan(plan),
          },
        ]
      : []),
    {
      key: 'rename',
      label: t('planLibrary.rename'),
      testID: 'plan-library-plan-rename',
      onPress: () =>
        rename(plan.name, t('planLibrary.renamePlan'), (name) =>
          fitness.renamePlanTemplate(plan.id, name)
        ),
    },
    {
      key: 'duplicate',
      label: t('planLibrary.duplicate'),
      testID: 'plan-library-plan-duplicate',
      onPress: () => {
        attempt(() => fitness.duplicatePlanTemplate(plan.id, copyName(plan.name)), notSaved);
        refresh();
      },
    },
    {
      key: 'delete',
      label: t('planLibrary.delete'),
      destructive: true,
      testID: 'plan-library-plan-delete',
      onPress: () =>
        confirmAction({
          title: t('planLibrary.deletePlanTitle', { name: plan.name }),
          message: t('planLibrary.deletePlanMessage'),
          confirmLabel: t('planLibrary.delete'),
          cancelLabel: t('common.cancel'),
          destructive: true,
          onConfirm: () => {
            attempt(() => fitness.deletePlanTemplate(plan.id), notSaved);
            refresh();
          },
        }),
    },
  ];

  const workoutRows =
    workouts.length === 0 ? (
      <EmptyState
        variant="inline"
        title={t('planLibrary.noWorkouts')}
        description={t('planLibrary.noWorkoutsHint')}
        testID="plan-library-workouts-empty"
      />
    ) : (
      workouts.map((entry, index) => (
        <LibraryRow
          key={entry.id}
          testID={`plan-library-workout-${index}`}
          title={entry.name || sportName(entry.sport, t)}
          detail={[
            sportName(entry.sport, t),
            t(entry.shape === 'sets' ? 'planLibrary.shapeSets' : 'planLibrary.shapeSteps'),
            t('planLibrary.lastUsed', {
              // true-instant: when the athlete last used it
              day: formatShortDate(formatLocalDate(new Date(entry.lastUsedAt * 1000))), // true-instant: last use
            }),
          ].join(' · ')}
          menu={workoutMenu(entry)}
          onPress={() => void openWorkout(entry)}
        />
      ))
    );

  const planRows =
    plans.length === 0 ? (
      <EmptyState
        variant="inline"
        title={t('planLibrary.noPlans')}
        description={t('planLibrary.noPlansHint')}
        testID="plan-library-plans-empty"
      />
    ) : (
      plans.map((plan, index) => (
        <LibraryRow
          key={plan.id}
          testID={`plan-library-plan-${index}`}
          title={plan.name}
          detail={
            plan.readable
              ? [
                  t('planLibrary.weeks', { count: plan.weeks }),
                  t('planLibrary.entries', { count: plan.entries }),
                ].join(' · ')
              : t('planLibrary.newerPlan')
          }
          menu={planMenu(plan)}
          onPress={() => navigateTo({ pathname: '/plan-template', params: { id: plan.id } })}
        />
      ))
    );

  return (
    <ScreenSafeAreaView testID="plan-library-screen">
      <View style={styles.switcher}>
        <SegmentedSwitch
          testID="plan-library-switch"
          value={list}
          onChange={setList}
          options={[
            { value: 'workouts', label: t('planLibrary.workouts') },
            { value: 'plans', label: t('planLibrary.plans') },
          ]}
        />
      </View>
      <ScrollView style={styles.fill} contentContainerStyle={styles.list}>
        {list === 'workouts' ? workoutRows : planRows}
      </ScrollView>
      <Stack row gap="sm" style={styles.bar}>
        {list === 'workouts' ? (
          <>
            <Button
              testID="plan-library-new-workout"
              label={t('planLibrary.newWorkout')}
              variant="secondary"
              onPress={() => void newWorkout()}
            />
            <Button
              testID="plan-library-from-file"
              label={t('planLibrary.addFromFile')}
              variant="secondary"
              onPress={() => void addFromFile()}
            />
          </>
        ) : (
          <Button
            testID="plan-library-new-plan"
            label={t('planLibrary.newPlan')}
            variant="secondary"
            onPress={newPlan}
          />
        )}
      </Stack>
    </ScreenSafeAreaView>
  );
}

/** One saved workout or plan: a name and one line of detail, a tap to open, a hold for the menu. */
function LibraryRow({
  title,
  detail,
  menu,
  onPress,
  testID,
}: {
  title: string;
  detail: string;
  menu: MenuPopupAction[];
  onPress: () => void;
  testID: string;
}) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const [open, setOpen] = useState(false);
  return (
    <MenuPopup
      title={t('activity.moreActions')}
      entries={menu}
      visible={open}
      onDismiss={() => setOpen(false)}
    >
      {/* press-area: a library row whose hold opens its menu, which Row does not take */}
      <PressTarget
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={`${title}, ${detail}`}
        accessibilityActions={menu.map((entry) => ({ name: entry.key, label: entry.label }))}
        onAccessibilityAction={(event) =>
          menu.find((entry) => entry.key === event.nativeEvent.actionName)?.onPress()
        }
        onPress={onPress}
        onLongPress={() => setOpen(true)}
        style={styles.row}
      >
        <NameText style={textStyle('bodyBold', 'primary', isDark)}>{title}</NameText>
        <Txt role="caption" tone="secondary" fit>
          {detail}
        </Txt>
      </PressTarget>
    </MenuPopup>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  switcher: { paddingHorizontal: layout.screenPadding, paddingTop: spacing.sm },
  list: { paddingHorizontal: layout.screenPadding, paddingVertical: spacing.sm },
  row: {
    minHeight: layout.minTapTarget,
    justifyContent: 'center',
    paddingVertical: spacing.xs,
  },
  bar: {
    alignItems: 'center',
    paddingHorizontal: layout.screenPadding,
    paddingVertical: spacing.xs,
  },
});

export default withScreenBoundary(PlanLibraryScreen, 'PlanLibrary');
