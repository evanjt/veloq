import { useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { FfiWeightUnit } from 'veloqrs';
import type { LiveStrengthEdit, FfiLiveStrengthExercise, FfiLiveStrengthSet } from 'veloqrs';

import { useTheme } from '@/shared/app';
import { ABSENT } from '@/shared/format/absent';
import { Icon } from '@/shared/ui/Icon';
import { IconButton } from '@/shared/ui/IconButton';
import { markedRowStyle } from '@/shared/ui/Card';
import { accessibleActions, type AccessibleAction } from '@/shared/ui/accessibleActions';
import { MenuPopup, type MenuPopupAction } from '@/shared/ui/ContextMenu';
import { DENSE_TEXT_SCALE } from '@/shared/ui/DenseText';
import { FitText } from '@/shared/ui/FitText';
import { PressTarget } from '@/shared/ui/PressTarget';
import { Txt, textStyle } from '@/shared/ui/Txt';
import { colors, darkColors, iconSize, layout, slopToMinTapTarget, spacing, stroke } from '@/theme';

import {
  holdClock,
  STRENGTH_SET_GAP,
  STRENGTH_SET_HEIGHT,
  strengthSetColumns,
  type StrengthSetColumnKey,
} from '../lib/strengthSetColumns';
import { removeWithUndo } from '../lib/strengthRemoval';

const SIDES = ['left', 'right', 'both'] as const;

/** The drawn size of the set chip and of a value field, inside their column's hit area. */
const CHIP_SIZE = 32;
const FIELD_HEIGHT = 36;
/** The drawn size of the tick. */
const TICK_SIZE = 40;

/** A hold is timed: it has a duration and no reps. */
function isTimed(set: FfiLiveStrengthSet): boolean {
  return set.durationSecs != null && set.reps == null;
}

type Field = 'weight' | 'reps' | 'time';

interface StrengthSetRowProps {
  exerciseIndex: number;
  setIndex: number;
  exercise: FfiLiveStrengthExercise;
  set: FfiLiveStrengthSet;
  /** The unit the athlete reads and enters weight in. */
  weightUnit: FfiWeightUnit;
  /** The set the session is at. */
  current: boolean;
  edit: (change: LiveStrengthEdit) => unknown;
  /** Tick or untick the set; the screen decides what follows a tick. */
  toggleDone: () => void;
  /** A tap on a reading: open the set editor on that field. */
  editValue: (field: Field) => void;
}

/**
 * One set on one line: its chip, its weight, its reps or time and a tick, on the grid of
 * `strengthSetColumns`. The figures are fields that open the set editor; a tap on the chip makes the
 * set the one in hand and a hold opens its menu. The row is one element for a screen reader, a
 * checkbox, with the editor and the menu as its actions. Next, to do and done are states of the
 * one row.
 */
export function StrengthSetRow({
  exerciseIndex,
  setIndex,
  exercise,
  set,
  weightUnit,
  current,
  edit,
  toggleDone,
  editValue,
}: StrengthSetRowProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const palette = isDark ? darkColors : colors;
  const [menuOpen, setMenuOpen] = useState(false);
  const id = `strength-set-${exerciseIndex}-${setIndex}`;
  const where = { exercise: exerciseIndex, set: setIndex };
  const timed = isTimed(set);
  const valueField: Field = timed ? 'time' : 'reps';
  const width = (key: StrengthSetColumnKey) =>
    strengthSetColumns({ timed, unit: weightUnit }).find((column) => column.key === key)?.width ??
    STRENGTH_SET_HEIGHT;

  const pound = weightUnit === FfiWeightUnit.Pound;
  const bodyweight = !exercise.weighted;
  const weightText = bodyweight
    ? t('strength.recorder.bodyweightShort')
    : set.displayWeight == null
      ? ABSENT
      : t(pound ? 'strength.recorder.weightLb' : 'strength.recorder.weightKg', {
          value: set.displayWeight,
        });
  const weightSpoken = bodyweight
    ? t('strength.recorder.bodyweightSpoken')
    : set.displayWeight == null
      ? ABSENT
      : t(pound ? 'strength.recorder.weightSpokenLb' : 'strength.recorder.weightSpokenKg', {
          count: set.displayWeight,
        });
  const valueText = timed
    ? holdClock(set.durationSecs ?? 0)
    : set.reps == null
      ? ABSENT
      : String(set.reps);
  // A set marked done with nothing counted is drawn as one to count, never as a finished one.
  const needsCount = set.done && !timed && set.reps == null;
  const valueLabel = t(timed ? 'strength.recorder.setFieldTime' : 'strength.recorder.setFieldReps');
  // The spoken name of a side: left, right or both.
  const sideLabel = (side: string) =>
    t(
      side === 'left'
        ? 'strength.recorder.sideLeft'
        : side === 'right'
          ? 'strength.recorder.sideRight'
          : 'strength.recorder.sideBoth'
    );
  // The set's name in words, as the chip draws it: its working number, or warm-up, and its side.
  // The number comes from workingNo, since counting rows would number the warm-ups as well.
  const base =
    set.workingNo == null
      ? t('strength.recorder.warmUpSet')
      : t('strength.recorder.setNumber', { n: set.workingNo });
  const setName = set.side
    ? t('strength.recorder.setNameSide', { name: base, side: sideLabel(set.side) })
    : base;
  const rowLabel = t('strength.recorder.setRowLabel', {
    exercise: exercise.displayName,
    set: setName,
    weight: `${t('strength.recorder.setFieldWeight')} ${weightSpoken}`,
    reading: `${valueLabel} ${valueText}`,
    state: t(set.done ? 'strength.recorder.stateDone' : 'strength.recorder.stateNotDone'),
  });

  const tick = toggleDone;
  const rowActions: AccessibleAction[] = [
    {
      name: 'editWeight',
      label: t('strength.recorder.editWeight'),
      run: () => editValue('weight'),
    },
    {
      name: 'editReps',
      label: t(timed ? 'strength.recorder.editTime' : 'strength.recorder.editReps'),
      run: () => editValue(valueField),
    },
    {
      name: 'setOptions',
      label: t('strength.recorder.setOptions'),
      run: () => setMenuOpen(true),
    },
  ];

  const entries: MenuPopupAction[] = [
    {
      key: 'warm-up',
      testID: `${id}-warm-up`,
      label: t('strength.recorder.warmUp'),
      checked: set.warmUp,
      onPress: () => edit({ kind: 'SetWarmUp', ...where, flag: !set.warmUp }),
    },
    ...(exercise.oneSided
      ? SIDES.map((side) => ({
          key: side,
          testID: `${id}-side-${side}`,
          label: sideLabel(side),
          checked: set.side === side,
          onPress: () =>
            edit({ kind: 'SetSide', ...where, ...(set.side === side ? {} : { text: side }) }),
        }))
      : []),
    ...(current
      ? []
      : [
          {
            key: 'select',
            testID: `${id}-select`,
            label: t('strength.recorder.doNext', { set: setName }),
            onPress: () => edit({ kind: 'Focus', ...where }),
          },
        ]),
    {
      key: 'add',
      testID: `${id}-add`,
      label: t('strength.recorder.addSet', { set: setName }),
      onPress: () => edit({ kind: 'AddSet', exercise: exerciseIndex, set: setIndex }),
    },
    {
      key: 'remove',
      testID: `${id}-remove`,
      label: t('strength.recorder.removeSet'),
      destructive: true,
      onPress: () =>
        removeWithUndo(edit, { kind: 'RemoveSet', ...where }, t('strength.recorder.setRemoved'), t),
    },
  ];

  const tickStyle = set.done
    ? undefined
    : {
        borderColor: current ? palette.actionPrimary : palette.border,
        borderWidth: stroke.two,
      };

  return (
    <View
      testID={id}
      accessible
      accessibilityRole="checkbox"
      accessibilityLabel={rowLabel}
      accessibilityState={{ checked: set.done, selected: current }}
      {...accessibleActions(rowActions, tick)}
      style={[
        styles.row,
        current && !set.done && markedRowStyle,
        // An outline is a shape, so the row in hand reads without its colour.
        current && {
          borderWidth: stroke.two,
          borderColor: palette.actionPrimary,
          borderRadius: layout.borderRadiusSm,
        },
        set.done && { backgroundColor: palette.successBg, borderRadius: layout.borderRadiusSm },
      ]}
    >
      <View style={[styles.column, { width: width('set') }]}>
        <MenuPopup
          title={t('strength.recorder.moreOnSet', { set: setName })}
          entries={entries}
          visible={menuOpen}
          onDismiss={() => setMenuOpen(false)}
          closeOnSelect
        >
          {/* press-area: the set number chip, which holds the set's menu and is drawn as a chip */}
          <PressTarget
            testID={`${id}-chip`}
            accessible={false}
            accessibilityRole="none"
            importantForAccessibility="no"
            onPress={() => edit({ kind: 'Focus', ...where })}
            onLongPress={() => setMenuOpen(true)}
            style={styles.chipHit}
          >
            <View
              style={[
                styles.chip,
                { backgroundColor: set.warmUp ? palette.warningBg : palette.fillNeutral },
              ]}
            >
              <Txt dense role="bodyCompactBold" tone={set.warmUp ? 'primary' : 'secondary'}>
                {set.workingNo == null ? t('strength.recorder.warmUpShort') : String(set.workingNo)}
              </Txt>
            </View>
          </PressTarget>
        </MenuPopup>
      </View>

      <ValueField
        testID={`${id}-weight`}
        width={width('weight')}
        text={weightText}
        muted={bodyweight}
        fill={palette.fillNeutral}
        onPress={() => editValue('weight')}
      />
      <ValueField
        testID={`${id}-${timed ? 'duration' : 'reps'}`}
        width={width('value')}
        text={valueText}
        label={`${valueLabel} ${valueText}`}
        fill={needsCount ? palette.warningBg : palette.fillNeutral}
        onPress={() => editValue(valueField)}
      />

      {/* On Android the row is the one stop and its activate ticks the set: hide the tick. */}
      <View
        style={[styles.column, { width: width('done') }]}
        importantForAccessibility={Platform.OS === 'android' ? 'no-hide-descendants' : 'auto'}
      >
        <IconButton
          testID={`${id}-done`}
          round={TICK_SIZE}
          variant="secondary"
          {...(set.done ? { ground: palette.successFill, ink: palette.textOnBright } : {})}
          style={tickStyle}
          accessibilityLabel={t(
            set.done ? 'strength.recorder.markNotDone' : 'strength.recorder.markDone',
            { set: setName }
          )}
          accessibilityState={{ checked: set.done }}
          onPress={tick}
        >
          <Icon
            name="check"
            size={iconSize.sm}
            color={
              set.done
                ? palette.textOnBright
                : current
                  ? palette.actionPrimary
                  : palette.textSecondary
            }
          />
        </IconButton>
      </View>
    </View>
  );
}

function ValueField({
  testID,
  width,
  text,
  label,
  muted = false,
  fill,
  onPress,
}: {
  testID: string;
  width: number;
  text: string;
  label?: string;
  muted?: boolean;
  fill: string;
  onPress: () => void;
}) {
  const { isDark } = useTheme();
  return (
    // press-area: an inline value cell of the set grid, which opens the value editor
    <PressTarget
      testID={testID}
      accessible={false}
      accessibilityRole="none"
      importantForAccessibility="no"
      {...(label === undefined ? {} : { accessibilityLabel: label })}
      hitSlop={slopToMinTapTarget(FIELD_HEIGHT)}
      onPress={onPress}
      style={[styles.field, { width, backgroundColor: fill }]}
    >
      <FitText
        testID={`${testID}-text`}
        maxFontSizeMultiplier={DENSE_TEXT_SCALE}
        style={textStyle('bodyCompactBold', muted ? 'secondary' : 'primary', isDark)}
      >
        {text}
      </FitText>
    </PressTarget>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    height: STRENGTH_SET_HEIGHT,
    gap: STRENGTH_SET_GAP,
  },
  column: { alignItems: 'center', justifyContent: 'center' },
  chipHit: {
    width: STRENGTH_SET_HEIGHT,
    height: STRENGTH_SET_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chip: {
    width: CHIP_SIZE,
    height: CHIP_SIZE,
    borderRadius: layout.borderRadiusFull,
    alignItems: 'center',
    justifyContent: 'center',
  },
  field: {
    height: FIELD_HEIGHT,
    borderRadius: layout.borderRadiusMd,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.xs,
  },
});
