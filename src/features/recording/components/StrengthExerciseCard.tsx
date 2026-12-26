import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import type { LiveStrengthEdit, FfiLiveStrengthExercise, FfiWeightUnit } from 'veloqrs';

import { useTheme } from '@/shared/app';
import { Button } from '@/shared/ui/Button';
import { MenuPopup, type MenuPopupAction } from '@/shared/ui/ContextMenu';
import { EmptyState } from '@/shared/ui/EmptyState';
import { Icon } from '@/shared/ui/Icon';
import { COMPACT_ICON_BUTTON_GAP, IconButton } from '@/shared/ui/IconButton';
import { PressTarget } from '@/shared/ui/PressTarget';
import { Stack } from '@/shared/ui/Stack';
import { DENSE_HEADING_MIN_FONT_SCALE, DENSE_TEXT_SCALE } from '@/shared/ui/DenseText';
import { FitText } from '@/shared/ui/FitText';
import { Txt, textStyle } from '@/shared/ui/Txt';
import { colors, darkColors, iconSize, layout, spacing, typography } from '@/theme';

import {
  STRENGTH_HEADING_HEIGHT,
  STRENGTH_SET_GAP,
  strengthSetColumns,
} from '../lib/strengthSetColumns';
import { restClock, restOptions } from '../lib/strengthRest';
import { removeWithUndo } from '../lib/strengthRemoval';
import { StrengthSetRow } from './StrengthSetRow';

/** The rest presets as menu rows, the current one checked. Off sends 0. */
function restEntries(
  idPrefix: string,
  current: number | undefined,
  t: TFunction,
  onPick: (secs: number) => void
): MenuPopupAction[] {
  const stored = current ?? 0;
  return restOptions(current).map((secs) => ({
    key: `rest-${secs}`,
    testID: `${idPrefix}-${secs}`,
    label:
      secs === 0
        ? t('strength.recorder.restOff')
        : t('strength.recorder.setRest', { time: restClock(secs) }),
    checked: secs === stored,
    onPress: () => onPick(secs),
  }));
}

interface GroupHeaderProps {
  testID: string;
  label: string;
  secs: number | undefined;
  onChange: (secs: number) => void;
}

/** The group header: a tap opens the rest presets of the group. */
export function StrengthGroupHeader({ testID, label, secs, onChange }: GroupHeaderProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <MenuPopup
      title={t('strength.recorder.groupRestTitle')}
      entries={restEntries(testID, secs, t, onChange)}
      visible={open}
      onDismiss={() => setOpen(false)}
      closeOnSelect
    >
      <Button
        testID={testID}
        variant="ghost"
        size="compact"
        label={label}
        opensMenu
        onPress={() => setOpen(true)}
        style={styles.groupHeader}
      />
    </MenuPopup>
  );
}

interface StrengthExerciseCardProps {
  index: number;
  exercise: FfiLiveStrengthExercise;
  /** The unit the athlete reads and enters weight in. */
  weightUnit: FfiWeightUnit;
  /** The set the session is at, when it is in this exercise. */
  currentSet: number | undefined;
  /** Whether an exercise sits above and below, for the menu's group and reorder entries. */
  hasPrevious: boolean;
  hasNext: boolean;
  /** The group of the exercise below, so a lift already grouped with it offers no regroup. */
  nextGroupNo?: number | undefined;
  edit: (change: LiveStrengthEdit) => unknown;
  toggleDone: (set: number) => void;
  editValue: (set: number, field: 'weight' | 'reps' | 'time') => void;
  /** The menu asked to turn the list into its reorder mode. */
  onReorder: () => void;
}

/**
 * An exercise with its sets and its rest. Moving and dragging to group happen in the list's reorder
 * mode, which the menu opens.
 */
export function StrengthExerciseCard({
  index,
  exercise,
  weightUnit,
  currentSet,
  hasPrevious,
  hasNext,
  nextGroupNo,
  edit,
  toggleDone,
  editValue,
  onReorder,
}: StrengthExerciseCardProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const palette = isDark ? darkColors : colors;
  const id = `strength-exercise-${index}`;
  const [menuOpen, setMenuOpen] = useState(false);
  const grouped = exercise.groupNo != null;
  const lastAgo =
    exercise.lastDaysAgo == null
      ? t('strength.recorder.firstTime')
      : t('strength.recorder.lastAgo', { count: exercise.lastDaysAgo });
  const caption = grouped
    ? lastAgo
    : t('strength.recorder.captionJoin', {
        last: lastAgo,
        rest:
          exercise.restAfterSecs == null
            ? t('strength.recorder.restOff')
            : t('strength.recorder.setRest', { time: restClock(exercise.restAfterSecs) }),
      });

  const menu: MenuPopupAction[] = [
    ...(grouped
      ? []
      : restEntries(`${id}-rest`, exercise.restSecs, t, (secs) =>
          edit({ kind: 'ExerciseRest', exercise: index, value: secs })
        )),
    ...(hasNext && (exercise.groupNo == null || nextGroupNo !== exercise.groupNo)
      ? [
          {
            key: 'group-next',
            testID: `${id}-group-next`,
            label: t('strength.recorder.groupWithNext'),
            onPress: () => edit({ kind: 'Group', exercise: index + 1, to: index }),
          },
        ]
      : []),
    ...(grouped
      ? [
          {
            key: 'ungroup',
            testID: `${id}-ungroup`,
            label: t('strength.recorder.ungroup'),
            onPress: () => edit({ kind: 'Ungroup', exercise: index }),
          },
        ]
      : []),
    ...(hasPrevious || hasNext
      ? [
          {
            key: 'reorder',
            testID: `${id}-reorder`,
            label: t('strength.recorder.reorderExercises'),
            onPress: onReorder,
          },
        ]
      : []),
    {
      key: 'remove',
      testID: `${id}-remove`,
      label: t('strength.recorder.removeExercise'),
      destructive: true,
      onPress: () =>
        removeWithUndo(
          edit,
          { kind: 'RemoveExercise', exercise: index },
          t('strength.recorder.exerciseRemoved', { name: exercise.displayName }),
          t
        ),
    },
  ];

  return (
    <View testID={id} style={styles.section}>
      <Stack row gap="xs" style={styles.header}>
        <View style={styles.title}>
          {/* press-area: the title, which makes the exercise the one in hand */}
          <PressTarget
            testID={`${id}-title`}
            accessibilityRole="button"
            accessibilityLabel={exercise.displayName}
            disabled={exercise.sets.length === 0}
            onPress={() => {
              const undone = exercise.sets.findIndex((s) => !s.done);
              edit({ kind: 'Focus', exercise: index, set: undone < 0 ? 0 : undone });
            }}
          >
            <Text numberOfLines={2} style={[styles.name, { color: palette.textPrimary }]}>
              {exercise.displayName}
            </Text>
          </PressTarget>
          <Txt dense role="label" tone="secondary">
            {caption}
          </Txt>
        </View>
        <Stack row style={styles.actions}>
          <Button
            testID={`${id}-add-set`}
            size="sm"
            variant="ghost"
            label={t('strength.recorder.addSetShort')}
            onPress={() => edit({ kind: 'AddSet', exercise: index })}
          />
          <MenuPopup
            title={t('strength.recorder.moreOnExercise', { name: exercise.displayName })}
            entries={menu}
            visible={menuOpen}
            onDismiss={() => setMenuOpen(false)}
            closeOnSelect
          >
            <IconButton
              testID={`${id}-menu`}
              compact
              variant="ghost"
              accessibilityLabel={t('strength.recorder.moreOnExercise', {
                name: exercise.displayName,
              })}
              onPress={() => setMenuOpen(true)}
            >
              <Icon name="dots-vertical" size={iconSize.md} color={palette.textSecondary} />
            </IconButton>
          </MenuPopup>
        </Stack>
      </Stack>

      {exercise.sets.length === 0 ? (
        <EmptyState variant="inline" testID={`${id}-empty`} title={t('strength.recorder.noSets')} />
      ) : null}
      {exercise.sets.length > 0 ? (
        <View testID={`${id}-columns`} style={styles.columns}>
          {strengthSetColumns({ timed: exercise.timed, unit: weightUnit }).map((column) => (
            <View key={column.key} style={{ width: column.width }}>
              <FitText
                maxFontSizeMultiplier={DENSE_TEXT_SCALE}
                minimumFontScale={DENSE_HEADING_MIN_FONT_SCALE}
                style={[textStyle('label', 'secondary', isDark), styles.heading]}
              >
                {t(column.labelKey)}
              </FitText>
            </View>
          ))}
        </View>
      ) : null}
      {exercise.sets.map((set, setIndex) => (
        <StrengthSetRow
          // A set has no id of its own; its place is its identity.
          key={setIndex}
          exerciseIndex={index}
          setIndex={setIndex}
          exercise={exercise}
          set={set}
          weightUnit={weightUnit}
          current={currentSet === setIndex}
          edit={edit}
          toggleDone={() => toggleDone(setIndex)}
          editValue={(field) => editValue(setIndex, field)}
        />
      ))}
    </View>
  );
}

/** The group header's height, in dp. */
const GROUP_HEADER_HEIGHT = 32;

const styles = StyleSheet.create({
  title: { flex: 1 },
  columns: { flexDirection: 'row', gap: STRENGTH_SET_GAP, height: STRENGTH_HEADING_HEIGHT },
  heading: { textAlign: 'center' },
  name: { ...typography.bodyCompactBold },
  section: { gap: spacing.xs },
  header: { alignItems: 'center', minHeight: layout.minTapTarget },
  actions: { gap: COMPACT_ICON_BUTTON_GAP },
  groupHeader: { minHeight: GROUP_HEADER_HEIGHT, justifyContent: 'center' },
});
