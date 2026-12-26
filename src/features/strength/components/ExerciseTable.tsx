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
  spacing,
  slopToMinTapTarget,
  stroke,
  themePalette,
  typography,
} from '@/theme';

import { useExerciseSets } from '../hooks/useExerciseSets';
import { exerciseHistoryPath } from '../lib/exerciseHistoryPath';
import { formatBestSet, formatReps, strengthSessionLine } from '../lib/formatting';
import { formatWeight } from '@/shared/format/weight';
import { ABSENT, absentLabel } from '@/shared/format/absent';
import { composeAccessibilityLabel } from '@/shared/ui/accessibilityLabel';
import { denseExtent } from '@/shared/ui/DenseText';
import { RowDivider } from '@/shared/ui/RowGroup';
import type { FfiExerciseGroup, FfiExerciseSet } from 'veloqrs';
import {
  Button,
  Card,
  chromeMenuIcon,
  ErrorState,
  IconButton,
  PressTarget,
  Row,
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

const SELECT_ACTION = 'select';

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

  const { correct, revert, edit } = useCorrectExercise(activityId);
  // Sets chosen by long-press, by set order. Empty means no selection is under way.
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set());
  // The set of a phone-recorded lift whose actions are open, by set order.
  const [actionsFor, setActionsFor] = useState<number | null>(null);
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

  // A watch session's exercise is corrected over its file. A lift recorded on the phone is edited
  // through its own session: its sets' values too, and a set added or removed.
  const phone = session.phoneRecorded;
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
    const { category, name } = result.value;
    if (phone) edit.mutate({ kind: 'Exercise', setOrders: orders, category, name });
    else correct.mutate({ setOrders: orders, category, name });
    setSelected(new Set());
  };

  const editValues = async (set: FfiExerciseSet, title: string) => {
    const result = await openSheet('sheets/recorded-set', {
      title,
      reps: set.repetitions,
      weightKg: set.weightKg,
      durationSecs: set.durationSecs,
      side: set.side,
      isMetric,
    });
    if (result.kind !== 'selected') return;
    edit.mutate({ kind: 'Values', setOrder: set.setOrder, ...result.value });
  };

  const setActions = (set: FfiExerciseSet, title: string): MenuPopupAction[] => {
    const actions: MenuPopupAction[] = [
      {
        key: 'edit',
        testID: `exercise-set-edit-${set.setOrder}`,
        label: t('strength.editSet.edit'),
        icon: 'pencil',
        onPress: () => void editValues(set, title),
      },
      {
        key: 'add',
        testID: `exercise-set-add-${set.setOrder}`,
        label: t('strength.editSet.add'),
        icon: 'plus',
        onPress: () => edit.mutate({ kind: 'Add', after: set.setOrder }),
      },
    ];
    // A lift keeps one set: the engine refuses the last one's removal, so it is not offered.
    if (session.activeSetCount > 1) {
      actions.push({
        key: 'remove',
        testID: `exercise-set-remove-${set.setOrder}`,
        label: t('strength.editSet.remove'),
        ...chromeMenuIcon('delete'),
        destructive: true,
        onPress: () => edit.mutate({ kind: 'Remove', setOrder: set.setOrder }),
      });
    }
    return actions;
  };

  // The watch file's reps and weight for a set, taken as the one recorded edit that carries only
  // the offered fields.
  const offerFor = (set: FfiExerciseSet) =>
    phone ? session.watchOffers.find((offer) => offer.setOrder === set.setOrder) : undefined;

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

      <Txt role="caption" tone="secondary" testID="exercise-edit-destination">
        {t(phone && session.uploaded ? 'strength.editsToIntervals' : 'strength.editsStayLocal')}
      </Txt>
      {session.replacementOwed ? (
        <Txt role="caption" tone="secondary" testID="exercise-edit-pending">
          {t('strength.editsPending')}
        </Txt>
      ) : null}
      {session.replacementParked ? (
        <Txt role="caption" tone="secondary" testID="exercise-edit-parked">
          {t('strength.editsParked', { reason: session.replacementParked })}
        </Txt>
      ) : null}

      {correct.isError || revert.isError || edit.isError ? (
        <ErrorState
          variant="inline"
          testID="exercise-correction-error"
          error={correct.error ?? revert.error ?? edit.error}
          fallbackKey="engine.failure.database"
          onRetry={() => {
            correct.reset();
            revert.reset();
            edit.reset();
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
              onOpenHistory={() =>
                navigateTo(exerciseHistoryPath(group.exerciseCategory, group.sets[0]?.exerciseName))
              }
              onChange={() => void openPicker(groupIdx)}
              onRevert={
                revertable.length > 0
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
              const setTitle = t('strength.recorder.setTitle', {
                exercise: group.name,
                n: setIdx + 1,
              });
              const onPress = selecting
                ? () => toggle(set.setOrder)
                : phone
                  ? () => setActionsFor(set.setOrder)
                  : undefined;
              const row = (
                <PressTarget
                  testID={`exercise-set-${set.setOrder}`}
                  accessibilityRole="button"
                  onLongPress={() => toggle(set.setOrder)}
                  onPress={onPress}
                  accessibilityLabel={composeAccessibilityLabel(
                    phone && !selecting
                      ? t('strength.editSet.actions', { n: setIdx + 1 })
                      : setTitle,
                    set.repetitions != null && t('strength.repsCount', { count: set.repetitions }),
                    set.weightKg != null && weight,
                    set.durationSecs != null && time
                  )}
                  accessibilityActions={[{ name: SELECT_ACTION, label: t('strength.selectSets') }]}
                  onAccessibilityAction={(event) => {
                    if (event.nativeEvent.actionName === SELECT_ACTION) toggle(set.setOrder);
                  }}
                  accessibilityState={{ selected: isSelected }}
                  hitSlop={SET_ROW_SLOP}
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
              );
              return (
                <View key={set.setOrder}>
                  {/* press-area: a table row that selects sets on a long press, and on a lift
                      the phone recorded opens the set's edits on a tap */}
                  {phone ? (
                    <MenuPopup
                      title={setTitle}
                      entries={setActions(set, setTitle)}
                      visible={actionsFor === set.setOrder}
                      closeOnSelect
                      onDismiss={() => setActionsFor(null)}
                    >
                      {row}
                    </MenuPopup>
                  ) : (
                    row
                  )}
                  {(() => {
                    const offer = offerFor(set);
                    if (!offer) return null;
                    const parts = [
                      offer.reps != null ? t('strength.repsCount', { count: offer.reps }) : null,
                      offer.weightKg != null ? formatWeight(offer.weightKg, isMetric) : null,
                    ].filter((part) => part != null);
                    const value = parts.join(' · ');
                    return (
                      <PressTarget
                        testID={`exercise-set-offer-${set.setOrder}`}
                        accessibilityRole="button"
                        accessibilityLabel={t('strength.watchOffer', { value })}
                        onPress={() =>
                          edit.mutate({
                            kind: 'Values',
                            setOrder: set.setOrder,
                            ...(offer.reps != null ? { reps: offer.reps } : {}),
                            ...(offer.weightKg != null ? { weightKg: offer.weightKg } : {}),
                          })
                        }
                        hitSlop={SET_ROW_SLOP}
                      >
                        <Txt role="caption" tone="secondary" numberOfLines={1}>
                          {t('strength.watchOffer', { value })}
                        </Txt>
                      </PressTarget>
                    );
                  })()}
                  {set.side === 'left' || set.side === 'right' ? (
                    <Txt
                      role="caption"
                      tone="secondary"
                      testID={`exercise-set-side-${set.setOrder}`}
                    >
                      {t(
                        set.side === 'left'
                          ? 'strength.recorder.sideLeft'
                          : 'strength.recorder.sideRight'
                      )}
                    </Txt>
                  ) : null}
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
    <Row
      behaviour="navigate"
      inset="none"
      dense
      testID={`exercise-history-${groupIdx}`}
      accessibilityLabel={t('strength.openExerciseHistory', { exercise: name })}
      onPress={onOpenHistory}
      accessory={
        entries.length > 0 ? (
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
        ) : undefined
      }
    >
      <Text style={[styles.exerciseName, isDark && styles.textDark]}>{name}</Text>
    </Row>
  );
}

/** Column widths in ems of a set row's figures: a set number, a rep count, a time such as "1:30". */
// The least height a set row is drawn at; a row reaches the tap minimum through slop.
const SET_ROW_MIN_HEIGHT = 40;
const SET_ROW_SLOP = slopToMinTapTarget(SET_ROW_MIN_HEIGHT);
const SET_COLUMN_EMS = 2;
const REPS_COLUMN_EMS = 2.75;
const TIME_COLUMN_EMS = 3.3;

const styles = StyleSheet.create({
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
