import { useMemo } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { ButtonRow } from '@/shared/ui/ButtonRow';
import { PressTarget } from '@/shared/ui/PressTarget';
import type { ExtendedBodyPart } from 'react-native-body-highlighter';
import { Text } from 'react-native-paper';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { runOnJS } from 'react-native-reanimated';
import { useTranslation } from 'react-i18next';
import { FfiFocusPhase, FfiWeightUnit, type FfiFocusNeighbour, type FfiFocusState } from 'veloqrs';

import { useTheme } from '@/shared/app';
import { useBackDismiss } from '@/shared/app/useBackDismiss';
import { StrengthCardBodies } from '@/features/strength';
import { ABSENT } from '@/shared/format/absent';
import { StepperControl } from '@/shared/ui/Stepper';
import { FitText } from '@/shared/ui/FitText';
import { Stack } from '@/shared/ui/Stack';
import { Button } from '@/shared/ui/Button';
import { IconButton } from '@/shared/ui/IconButton';
import { useGestureCallback } from '@/shared/ui/useGestureCallback';
import { useBottomClearance } from '@/shared/ui/tabBarClearance';
import { formatDecimalTrimmed } from '@/shared/format/number';
import type { FocusListRow, FocusNames } from '@/features/recording/lib/strengthFocus';
import { holdClock } from '@/features/recording/lib/strengthSetColumns';
import { colors, darkColors, layout, spacing, typography } from '@/theme';

import { StrengthEquipmentDrawing } from './StrengthEquipmentDrawing';
import { RestAdjust } from './StrengthNowBar';

/** How far a horizontal swipe has to travel to move on. */
const SWIPE_DISTANCE = 80;

const clock = (seconds: number) => holdClock(Math.max(0, Math.ceil(seconds)));

/** The scale of the body pair beside the set in hand. */
const BODY_SCALE = 0.25;
/** The scale of the body that accumulates the session's effort, under the set in hand's. */
const SESSION_BODY_SCALE = 0.2;
/** From this engine shade up, a muscle takes the primary colour of the two the body draws. */
const SESSION_PRIMARY_SHADE = 3;

/** How many exercise rows the list shows at once; the rest scroll inside its fixed height. */
const LIST_ROWS = 3;

/** The value a stepper changes: the load, the repetitions or the length of a hold. */
export type FocusStepField = 'weight' | 'reps' | 'time';

interface StrengthFocusViewProps {
  /** The engine's focus read. The view keeps none of it. */
  focus: FfiFocusState;
  names: FocusNames;
  /** Every exercise of the session, in order, for the list under the focus. */
  exercises: FocusListRow[];
  /** A row of the list was tapped: move the focus to that exercise's set. Nothing is marked done. */
  onFocusSet: (exercise: number, set: number) => void;
  /** How the lift in hand is measured, as the session says it. */
  lift: { weighted: boolean; timed: boolean };
  /** Which body figure the muscles are drawn on. */
  gender: 'male' | 'female';
  /** The clock the rest is read against, ms. The owner re-renders it once a second. */
  nowMs: number;
  /** The set is done, or the rest is over: move on. */
  onAdvance: () => void;
  /** One press of a stepper on the set in hand, up (1) or down (-1). */
  onStep: (field: FocusStepField, direction: 1 | -1) => void;
  /** Lengthen (1) or shorten (-1) the running timed rest. */
  onAdjustRest: (direction: 1 | -1) => void;
  /** The set in hand is done, so the main action reopens it rather than ending it. */
  setDone?: boolean;
  /** Go back to the set before the one in hand, marking nothing done. */
  onPreviousSet: () => void;
  /** Skip to the next set still to do, marking nothing done. */
  onNextSet: () => void;
  /** Skip to the next exercise with a set still to do, marking nothing done. */
  onNextExercise: () => void;
  onFinish: () => void;
  onAddExercise: () => void;
  /** Back, or the collapse button, was pressed: show the full lift again. */
  onClose: () => void;
}

function Neighbour({
  testID,
  label,
  name,
  neighbour,
}: {
  testID: string;
  label: string;
  name: string;
  neighbour: FfiFocusNeighbour;
}) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const palette = isDark ? darkColors : colors;
  const progress = t('strength.focus.progress', {
    done: neighbour.setsDone,
    total: neighbour.setCount,
  });
  return (
    <FitText testID={testID} style={[styles.neighbour, { color: palette.textSecondary }]}>
      {`${label}: ${name} · ${progress}`}
    </FitText>
  );
}

/**
 * The session read at arm's length: the exercise and set in hand large with a stepper for each of
 * its values, the rest counting down where it can be read from a distance, and the exercises either
 * side small. A swipe to the left moves on, as does the button, which is the way for anyone who
 * cannot swipe. With no set left it offers the finish, and with none listed the first exercise.
 * Back, and the collapse button at the bottom corner, return to the full lift.
 */
export function StrengthFocusView({
  focus,
  names,
  exercises,
  onFocusSet,
  lift,
  gender,
  nowMs,
  onAdvance,
  onStep,
  onAdjustRest,
  onNextSet,
  onPreviousSet,
  setDone = false,
  onNextExercise,
  onFinish,
  onAddExercise,
  onClose,
}: StrengthFocusViewProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const palette = isDark ? darkColors : colors;
  const bottomClearance = useBottomClearance();
  const advance = useGestureCallback(onAdvance);
  useBackDismiss(true, onClose);

  const swipe = useMemo(
    () =>
      Gesture.Pan()
        .withTestId('strength-focus-swipe')
        .activeOffsetX([-20, 20])
        .onEnd((event) => {
          if (event.translationX < -SWIPE_DISTANCE) runOnJS(advance)();
        }),
    [advance]
  );

  const set = focus.phase === FfiFocusPhase.Finished ? undefined : focus.current;
  const resting = focus.phase === FfiFocusPhase.Rest;
  // The list opens with the exercise in hand at its top, or at its first row with none in hand.
  const openRow = exercises.findIndex((row) => row.current);
  const muscles = useMemo<ExtendedBodyPart[]>(
    () =>
      (set?.muscles ?? []).map((m) => ({
        slug: m.slug as NonNullable<ExtendedBodyPart['slug']>,
        intensity: m.intensity,
      })),
    [set?.muscles]
  );
  const sessionMuscles = useMemo<ExtendedBodyPart[]>(
    () =>
      focus.sessionVolumes.map((m) => ({
        slug: m.slug as NonNullable<ExtendedBodyPart['slug']>,
        intensity: m.shade >= SESSION_PRIMARY_SHADE ? 2 : 1,
      })),
    [focus.sessionVolumes]
  );
  const remaining =
    focus.restEndsAt != null
      ? clock(focus.restEndsAt - nowMs / 1000)
      : focus.restStartedAt != null
        ? clock(nowMs / 1000 - focus.restStartedAt)
        : null;

  const stepper = (field: FocusStepField, label: string, reading: string) => (
    <View style={styles.stepper}>
      <Text style={[styles.label, { color: palette.textSecondary }]}>{label}</Text>
      <StepperControl
        large
        testID={`strength-focus-${field}`}
        accessibilityLabel={label}
        decrementLabel={t('strength.recorder.decrease', { what: label })}
        incrementLabel={t('strength.recorder.increase', { what: label })}
        reading={reading}
        onStep={(direction) => onStep(field, direction)}
      />
    </View>
  );

  const action = !set
    ? focus.phase === FfiFocusPhase.Empty
      ? {
          testID: 'strength-focus-add',
          label: t('strength.recorder.addExercise'),
          onPress: onAddExercise,
        }
      : { testID: 'strength-focus-finish', label: t('strength.recorder.finish'), onPress: onFinish }
    : {
        testID: 'strength-focus-advance',
        label: resting
          ? t('strength.nowBar.startSet')
          : setDone
            ? t('strength.nowBar.reopenSet')
            : t('strength.nowBar.endSet'),
        onPress: onAdvance,
      };

  const view = (
    <View testID="strength-focus" style={[styles.view, { backgroundColor: palette.surfacePage }]}>
      {set && focus.previous && names.previous ? (
        <Neighbour
          testID="strength-focus-previous"
          label={t('strength.focus.previous')}
          name={names.previous}
          neighbour={focus.previous}
        />
      ) : null}

      {/* Scrolls when large text makes the set in hand taller than the space it has. */}
      <ScrollView style={styles.fill} contentContainerStyle={styles.center}>
        {set ? (
          <>
            {resting && remaining != null ? (
              <>
                <Text style={[styles.label, { color: palette.textSecondary }]}>
                  {t('strength.focus.rest')}
                </Text>
                <Stack row gap="md">
                  {/* A rest that is off has no end to move, so it takes no pair. */}
                  {focus.restEndsAt != null ? (
                    <RestAdjust testID="strength-focus-rest" onAdjust={onAdjustRest} />
                  ) : null}
                  <Text
                    testID="strength-focus-rest"
                    style={[styles.restClock, { color: palette.textPrimary }]}
                  >
                    {remaining}
                  </Text>
                </Stack>
                <Text style={[styles.label, { color: palette.textSecondary }]}>
                  {t('strength.focus.upNext')}
                </Text>
              </>
            ) : null}
            <Stack row gap="md">
              <View style={styles.inHandText}>
                <Text
                  testID="strength-focus-exercise"
                  style={[styles.exercise, { color: palette.textPrimary }]}
                >
                  {names.current}
                </Text>
                <Text
                  testID="strength-focus-set"
                  style={[styles.set, { color: palette.textPrimary }]}
                >
                  {set.warmUp
                    ? t('strength.recorder.warmUp')
                    : t('strength.focus.setOf', { n: set.setNumber, total: set.setCount })}
                </Text>
              </View>
              {muscles.length > 0 ? (
                <StrengthCardBodies
                  testID="strength-focus-muscles"
                  muscles={muscles}
                  gender={gender}
                  scale={BODY_SCALE}
                  neutralUntrained
                />
              ) : null}
            </Stack>
            {sessionMuscles.length > 0 ? (
              <StrengthCardBodies
                testID="strength-focus-session-muscles"
                muscles={sessionMuscles}
                gender={gender}
                scale={SESSION_BODY_SCALE}
                neutralUntrained
              />
            ) : null}
            {set.loading && set.displayWeight != null ? (
              <StrengthEquipmentDrawing
                loading={set.loading}
                weight={set.displayWeight}
                unit={set.weightUnit}
              />
            ) : null}
            {lift.weighted || set.weightKg != null
              ? stepper(
                  'weight',
                  t('strength.recorder.setFieldWeight'),
                  set.displayWeight == null
                    ? ABSENT
                    : t(
                        set.weightUnit === FfiWeightUnit.Pound
                          ? 'strength.recorder.weightLb'
                          : 'strength.recorder.weightKg',
                        {
                          value: formatDecimalTrimmed(
                            set.displayWeight,
                            set.weightUnit === FfiWeightUnit.Pound ? 1 : 2
                          ),
                        }
                      )
                )
              : null}
            {lift.timed
              ? stepper(
                  'time',
                  t('strength.recorder.setFieldTime'),
                  set.durationSecs == null ? ABSENT : holdClock(set.durationSecs)
                )
              : stepper(
                  'reps',
                  t('strength.recorder.setFieldReps'),
                  set.reps == null ? ABSENT : String(set.reps)
                )}
          </>
        ) : (
          <Text style={[styles.exercise, { color: palette.textPrimary }]}>
            {focus.phase === FfiFocusPhase.Empty
              ? t('strength.recorder.noSets')
              : t('strength.nowBar.allDone')}
          </Text>
        )}
      </ScrollView>

      {set && focus.next && names.next ? (
        <Neighbour
          testID="strength-focus-next"
          label={t('strength.focus.next')}
          name={names.next}
          neighbour={focus.next}
        />
      ) : null}

      {/* Fixed height: the content above does not move as the list scrolls or the session changes. */}
      {exercises.length > 0 ? (
        <ScrollView
          testID="strength-focus-list"
          style={styles.list}
          contentOffset={{ x: 0, y: Math.max(0, openRow) * layout.minTapTarget }}
        >
          {exercises.map((row) => {
            const progress = t('strength.focus.progress', {
              done: row.setsDone,
              total: row.setCount,
            });
            const text = `${row.name} · ${progress}`;
            return (
              <PressTarget
                key={row.exercise}
                testID={`strength-focus-list-row-${row.exercise}`}
                accessibilityRole="button"
                accessibilityLabel={text}
                accessibilityState={{ selected: row.current }}
                onPress={() => onFocusSet(row.exercise, row.set)}
                style={styles.listRow}
              >
                <FitText
                  style={[
                    row.current ? styles.listCurrent : styles.listText,
                    { color: row.current ? palette.textPrimary : palette.textSecondary },
                  ]}
                >
                  {text}
                </FitText>
              </PressTarget>
            );
          })}
        </ScrollView>
      ) : null}

      <View style={{ paddingBottom: bottomClearance, gap: spacing.sm }}>
        {set && (focus.canPreviousSet || focus.canNextSet || focus.canNextExercise) ? (
          <ButtonRow
            actions={[
              ...(focus.canPreviousSet
                ? [
                    {
                      testID: 'strength-focus-previous-set',
                      label: t('strength.focus.movePreviousSet'),
                      variant: 'secondary' as const,
                      onPress: onPreviousSet,
                    },
                  ]
                : []),
              ...(focus.canNextSet
                ? [
                    {
                      testID: 'strength-focus-next-set',
                      label: t('strength.focus.moveNextSet'),
                      variant: 'secondary' as const,
                      onPress: onNextSet,
                    },
                  ]
                : []),
              ...(focus.canNextExercise
                ? [
                    {
                      testID: 'strength-focus-next-exercise',
                      label: t('strength.focus.moveNextExercise'),
                      variant: 'secondary' as const,
                      onPress: onNextExercise,
                    },
                  ]
                : []),
            ]}
          />
        ) : null}
        {/* Where the bar's expand button sits: the same corner opens and closes the view. */}
        <Stack row gap="sm">
          <IconButton
            testID="strength-focus-collapse"
            accessibilityLabel={t('strength.focus.close')}
            onPress={onClose}
          >
            <IconButton.Glyph name="arrow-collapse" />
          </IconButton>
          <View style={styles.fill}>
            <Button {...action} style={styles.action} />
          </View>
        </Stack>
      </View>
    </View>
  );

  // Nothing is left to move on from without a set in hand.
  return set ? <GestureDetector gesture={swipe}>{view}</GestureDetector> : view;
}

const styles = StyleSheet.create({
  view: { flex: 1, padding: spacing.md, gap: spacing.md },
  fill: { flex: 1 },
  center: { flexGrow: 1, justifyContent: 'center', alignItems: 'center', gap: spacing.sm },
  label: { ...typography.label },
  restClock: { ...typography.heroNumber },
  inHandText: { flexShrink: 1, alignItems: 'center', gap: spacing.sm },
  exercise: { ...typography.screenTitle, textAlign: 'center' },
  set: { ...typography.headlineNumber, textAlign: 'center' },
  neighbour: { ...typography.bodySmall },
  list: { height: layout.minTapTarget * LIST_ROWS, flexGrow: 0 },
  listRow: { minHeight: layout.minTapTarget, justifyContent: 'center' },
  listText: { ...typography.bodySmall },
  listCurrent: { ...typography.bodySmallBold },
  stepper: { alignItems: 'center', gap: spacing.xs },
  action: { minHeight: layout.largeControl },
});
