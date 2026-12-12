import React, { useState } from 'react';
import { View, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { useTranslation } from 'react-i18next';

import { useMetricSystem } from '@/shared/app/useMetricSystem';
import { formatDuration } from '@/shared/format/format';
import {
  colors,
  darkColors,
  iconSize,
  layout,
  MIN_TAP_TARGET,
  spacing,
  slopToMinTapTarget,
  stroke,
  themePalette,
  typography,
} from '@/theme';

import { useExerciseSets } from '../hooks/useExerciseSets';
import { formatBestSet, formatReps, strengthSessionLine } from '../lib/formatting';
import { formatWeight } from '@/shared/format/weight';
import { ABSENT, absentLabel } from '@/shared/format/absent';
import { denseExtent } from '@/shared/ui/DenseText';
import { RowDivider } from '@/shared/ui/RowGroup';
import type { FfiExerciseGroup } from 'veloqrs';
import {
  Button,
  Card,
  ErrorState,
  IconButton,
  PressTarget,
  Shimmer,
  SkeletonGroup,
  Txt,
} from '@/shared/ui';
import { MenuPopup, type MenuPopupAction } from '@/shared/ui/ContextMenu';
import { Icon } from '@/shared/ui/Icon';
import { navigateTo } from '@/shared/app/navigation';
import { useSheetOpener } from '@/shared/app/sheetRequest';

import { useCorrectExercise } from '../hooks/useCorrectExercise';
import type { JustDone } from '../hooks/useExercisePicker';

/** Set rows the placeholder draws, about one exercise's worth. */
const PLACEHOLDER_SET_ROWS = 3;

interface ExerciseTableProps {
  activityId: string;
  activityType: string;
  isDark: boolean;
  athleteSex?: string | undefined;
  exerciseGroups?: FfiExerciseGroup[] | undefined;
}

export function ExerciseTable({
  activityId,
  activityType,
  isDark,
  athleteSex,
  exerciseGroups,
}: ExerciseTableProps) {
  const { t } = useTranslation();
  const isMetric = useMetricSystem();
  const { session, isLoading, isError, error, refetch, outcome } = useExerciseSets(
    activityId,
    activityType
  );

  const { correct, revert } = useCorrectExercise(activityId);
  // Sets chosen by long-press, by set order. Empty means no selection is under way.
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set());
  const openSheet = useSheetOpener();
  const primary = themePalette(isDark).actionPrimary;

  const groups = session.groups.map((group) => {
    const fromDetail = exerciseGroups?.find(
      (candidate) =>
        candidate.name === group.name &&
        candidate.exerciseCategory === group.exerciseCategory &&
        candidate.sets.length === group.sets.length &&
        candidate.sets.every((set, index) => {
          const current = group.sets[index];
          return (
            set.setOrder === current?.setOrder &&
            set.weightKg === current.weightKg &&
            set.repetitions === current.repetitions &&
            set.durationSecs === current.durationSecs &&
            set.startTime === current.startTime
          );
        })
    );
    return fromDetail ?? group;
  });

  if (isLoading) {
    return (
      <View style={styles.frame}>
        <Card variant="flat">
          <SkeletonGroup testID="exercise-table-skeleton">
            <View style={styles.header}>
              <Shimmer
                width="40%"
                height={typography.body.lineHeight}
                borderRadius={layout.borderRadiusXs}
              />
            </View>
            <Shimmer
              width="50%"
              height={typography.bodySmall.lineHeight}
              borderRadius={layout.borderRadiusXs}
              style={styles.exerciseNamePlaceholder}
            />
            {Array.from({ length: PLACEHOLDER_SET_ROWS }, (_, row) => (
              <View key={row} style={styles.setRow}>
                <Shimmer
                  height={typography.tableValue.lineHeight}
                  borderRadius={layout.borderRadiusXs}
                />
              </View>
            ))}
          </SkeletonGroup>
        </Card>
      </View>
    );
  }

  if (isError) {
    return (
      <View style={styles.frame}>
        <ErrorState
          variant="inline"
          testID="exercise-table-error"
          error={error}
          fallbackKey="engine.failure.database"
          onRetry={() => void refetch()}
        />
      </View>
    );
  }

  // No sets and no verdict from the engine: the FIT file is still owed, which
  // is not the same as a session logged without sets. Both drew nothing, so a
  // failed download read as an honest empty session with no way to tell.
  if (groups.length === 0 && outcome === 'pending') {
    return (
      <View style={styles.frame}>
        <Card variant="flat" padding="none">
          <View style={styles.loadingContainer}>
            <Txt role="caption" tone="secondary">
              {t('strength.setsNotDownloaded')}
            </Txt>
          </View>
        </Card>
      </View>
    );
  }

  if (groups.length === 0) return null;

  // A session recorded on the phone is edited through its own session, and the engine refuses a
  // correction there, so the actions are drawn for watch sessions only.
  const editable = !session.phoneRecorded;
  const selecting = selected.size > 0;

  const exerciseBefore = (groupIdx: number): JustDone | null => {
    const last = groups[groupIdx - 1]?.sets.at(-1);
    return last?.exerciseName == null
      ? null
      : { category: last.exerciseCategory, name: last.exerciseName };
  };

  const openPicker = (groupIdx: number) => {
    const group = groups[groupIdx];
    if (!group) return Promise.resolve();
    return pickFor(
      group.sets.map((set) => set.setOrder),
      exerciseBefore(groupIdx)
    );
  };

  const openSelectionPicker = () => {
    const first = groups.findIndex((g) => g.sets.some((set) => selected.has(set.setOrder)));
    return pickFor(
      [...selected].sort((x, y) => x - y),
      exerciseBefore(first)
    );
  };

  const pickFor = async (orders: number[], after: JustDone | null) => {
    const result = await openSheet('sheets/exercise-picker', {
      gender: athleteSex === 'F' ? 'female' : 'male',
      after,
    });
    if (result.kind !== 'selected') return;
    correct.mutate({ setOrders: orders, category: result.value.category, name: result.value.name });
    setSelected(new Set());
  };

  const toggle = (setOrder: number) =>
    setSelected((held) => {
      const next = new Set(held);
      if (!next.delete(setOrder)) next.add(setOrder);
      return next;
    });

  return (
    <View style={styles.frame}>
      <Txt role="bodyBold" testID="exercise-session-line">
        {strengthSessionLine(groups.length, session, isMetric, t)}
      </Txt>

      {selecting ? (
        <View style={styles.selectionBar} testID="exercise-selection-bar">
          <Button
            testID="exercise-selection-change"
            label={t('strength.changeSets', { count: selected.size })}
            size="sm"
            onPress={() => void openSelectionPicker()}
          />
          <Button
            testID="exercise-selection-cancel"
            label={t('strength.cancelSelection')}
            variant="ghost"
            size="sm"
            onPress={() => setSelected(new Set())}
          />
        </View>
      ) : null}

      {correct.isError || revert.isError ? (
        <ErrorState
          variant="inline"
          testID="exercise-correction-error"
          error={correct.error ?? revert.error}
          fallbackKey="engine.failure.database"
          onRetry={() => {
            correct.reset();
            revert.reset();
          }}
        />
      ) : null}

      {groups.map((group, groupIdx) => {
        const revertable = group.sets.filter((s) => s.recordedDisplayName != null);
        return (
          <View key={`${group.name}-${groupIdx}`}>
            {groupIdx > 0 && <RowDivider inset="none" space="sm" />}
            <ExerciseHeading
              groupIdx={groupIdx}
              name={group.name}
              isDark={isDark}
              onOpenHistory={() => navigateTo(`/exercise/${group.exerciseCategory}`)}
              onChange={editable ? () => void openPicker(groupIdx) : undefined}
              onRevert={
                editable && revertable.length > 0
                  ? () => revert.mutate({ setOrders: revertable.map((s) => s.setOrder) })
                  : undefined
              }
            />
            {group.bestSet && group.bestSetStandsOut ? (
              <Txt role="caption" tone="secondary">
                {t('strength.bestSet')}: {formatBestSet(group.bestSet, isMetric, t)}
              </Txt>
            ) : null}
            {group.restSeconds.length > 0 && (
              <Txt role="caption" tone="secondary">
                {t('strength.restBetweenSets')}: {group.restSeconds.map(formatDuration).join(' · ')}
              </Txt>
            )}

            <View style={styles.headerRow}>
              <Txt role="label" tone="secondary" dense style={styles.colSet}>
                {t('strength.setColumn')}
              </Txt>
              {group.hasReps ? (
                <Txt role="label" tone="secondary" dense style={styles.colReps}>
                  {t('strength.repsColumn')}
                </Txt>
              ) : null}
              {group.hasWeight ? (
                <Txt role="label" tone="secondary" dense style={styles.colWeight}>
                  {t('strength.weightColumn')}
                </Txt>
              ) : null}
              {group.hasWeight ? null : <View style={styles.colFill} />}
              {group.hasTime ? (
                <Txt role="label" tone="secondary" dense style={styles.colTime}>
                  {t('strength.timeColumn')}
                </Txt>
              ) : null}
            </View>

            {group.sets.map((set, setIdx) => {
              const reps = formatReps(set.repetitions);
              const weight = set.weightKg != null ? formatWeight(set.weightKg, isMetric) : ABSENT;
              const time = set.durationSecs != null ? formatDuration(set.durationSecs) : ABSENT;
              const isSelected = selected.has(set.setOrder);
              return (
                <View key={set.setOrder}>
                  {/* press-area: a table row that selects sets on a long press */}
                  <PressTarget
                    testID={`exercise-set-${set.setOrder}`}
                    disabled={!editable}
                    accessibilityRole={editable ? 'button' : undefined}
                    onLongPress={editable ? () => toggle(set.setOrder) : undefined}
                    onPress={editable && selecting ? () => toggle(set.setOrder) : undefined}
                    accessibilityLabel={editable ? t('strength.selectSets') : undefined}
                    accessibilityState={editable ? { selected: isSelected } : undefined}
                    hitSlop={editable ? SET_ROW_SLOP : undefined}
                    style={[
                      styles.setRow,
                      setIdx > 0 && styles.setRowBorder,
                      setIdx > 0 && isDark && styles.setRowBorderDark,
                    ]}
                  >
                    {isSelected ? <Icon name="check" size={iconSize.sm} color={primary} /> : null}
                    <Txt role="tableValue" dense style={styles.colSet}>
                      {setIdx + 1}
                    </Txt>
                    {group.hasReps ? (
                      <Txt
                        role="tableValue"
                        dense
                        style={styles.colReps}
                        accessibilityLabel={absentLabel(reps, t)}
                      >
                        {reps}
                      </Txt>
                    ) : null}
                    {group.hasWeight ? (
                      <Txt
                        role="tableValue"
                        dense
                        style={styles.colWeight}
                        accessibilityLabel={absentLabel(weight, t)}
                      >
                        {weight}
                      </Txt>
                    ) : null}
                    {group.hasWeight ? null : <View style={styles.colFill} />}
                    {group.hasTime ? (
                      <Txt
                        role="tableValue"
                        tone="secondary"
                        dense
                        style={styles.colTime}
                        accessibilityLabel={absentLabel(time, t)}
                      >
                        {time}
                      </Txt>
                    ) : null}
                  </PressTarget>
                  {set.recordedDisplayName != null ? (
                    <Txt role="caption" tone="secondary">
                      {t('strength.recordedAs', { name: set.recordedDisplayName })}
                    </Txt>
                  ) : null}
                </View>
              );
            })}
          </View>
        );
      })}
    </View>
  );
}

interface ExerciseHeadingProps {
  groupIdx: number;
  name: string;
  isDark: boolean;
  onOpenHistory: () => void;
  /** Absent on a session recorded on the phone, which is edited through its own session. */
  onChange?: (() => void) | undefined;
  /** Absent when no set of the group carries a correction. */
  onRevert?: (() => void) | undefined;
}

/** One exercise's heading: the whole row opens its history, a trailing overflow holds the edits. */
function ExerciseHeading({
  groupIdx,
  name,
  isDark,
  onOpenHistory,
  onChange,
  onRevert,
}: ExerciseHeadingProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const ink = isDark ? darkColors.textSecondary : colors.textSecondary;

  const entries: MenuPopupAction[] = [];
  if (onChange) {
    entries.push({
      key: 'change',
      testID: `exercise-change-${groupIdx}`,
      label: t('strength.changeExercise'),
      icon: 'swap-horizontal',
      onPress: onChange,
    });
  }
  if (onRevert) {
    entries.push({
      key: 'revert',
      testID: `exercise-revert-${groupIdx}`,
      label: t('strength.revertCorrection'),
      icon: 'undo',
      onPress: onRevert,
    });
  }

  return (
    <View style={styles.heading}>
      {/* press-area: the heading row opens the exercise's history */}
      <PressTarget
        testID={`exercise-history-${groupIdx}`}
        accessibilityRole="button"
        accessibilityLabel={t('strength.openExerciseHistory', { exercise: name })}
        onPress={onOpenHistory}
        style={styles.headingRow}
      >
        <Text style={[styles.exerciseName, isDark && styles.textDark]}>{name}</Text>
        <Icon name="chevron-right" size={iconSize.md} color={ink} />
      </PressTarget>
      {entries.length > 0 ? (
        <MenuPopup
          title={name}
          entries={entries}
          visible={open}
          closeOnSelect
          onDismiss={() => setOpen(false)}
        >
          <IconButton
            testID={`exercise-overflow-${groupIdx}`}
            accessibilityLabel={t('strength.exerciseActions')}
            onPress={() => setOpen(true)}
          >
            <Icon name="dots-vertical" size={iconSize.md} color={ink} />
          </IconButton>
        </MenuPopup>
      ) : null}
    </View>
  );
}

/** Column widths in ems of a set row's figures: a set number, a rep count, a time such as "1:30". */
// The least height a set row is drawn at; an editable row reaches the tap minimum through slop.
const SET_ROW_MIN_HEIGHT = 40;
const SET_ROW_SLOP = slopToMinTapTarget(SET_ROW_MIN_HEIGHT);
const SET_COLUMN_EMS = 2;
const REPS_COLUMN_EMS = 2.75;
const TIME_COLUMN_EMS = 3.3;

const styles = StyleSheet.create({
  heading: { flexDirection: 'row', alignItems: 'center' },
  headingRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: MIN_TAP_TARGET.android,
  },
  selectionBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: spacing.xs,
  },
  frame: {
    marginBottom: spacing.sm,
  },
  loadingContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing.xl,
    paddingHorizontal: spacing.md,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    marginBottom: spacing.sm,
  },
  exerciseNamePlaceholder: {
    marginVertical: spacing.xs,
  },
  exerciseName: {
    ...typography.bodySmallBold,
    color: colors.textPrimary,
    paddingVertical: spacing.xs,
  },
  headerRow: {
    flexDirection: 'row',
    paddingBottom: spacing.xs,
  },
  setRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: SET_ROW_MIN_HEIGHT,
  },
  setRowBorder: {
    borderTopWidth: stroke.hairline,
    borderTopColor: colors.border,
  },
  setRowBorderDark: {
    borderTopColor: darkColors.border,
  },
  colSet: {
    width: denseExtent(typography.tableValue.fontSize, SET_COLUMN_EMS),
    textAlign: 'center',
  },
  colReps: {
    width: denseExtent(typography.tableValue.fontSize, REPS_COLUMN_EMS),
    textAlign: 'center',
  },
  colFill: {
    flex: 1,
  },
  colWeight: {
    flex: 1,
    textAlign: 'right',
    paddingRight: spacing.md,
  },
  colTime: {
    width: denseExtent(typography.tableValue.fontSize, TIME_COLUMN_EMS),
    textAlign: 'right',
  },
  textDark: {
    color: darkColors.textPrimary,
  },
});
